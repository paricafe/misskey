/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { colorizeEmoji } from '@@/js/emojilist.js';
import { i18n } from '@/core/i18n.js';
import { closeReactionPicker, useOverlaySnapshot } from '@/core/overlay.js';
import { usePref, useStoreVal } from '@/core/preferences.js';
import { getCustomEmojis, useSession } from '@/core/session.js';
import {
	FALLBACK_PINNED_EMOJIS,
	UNICODE_CATEGORY_META,
	buildCustomEmojiFolderTree,
	getUnicodeCategoryChars,
	getUnicodeCategoryLabel,
	recordRecentlyUsedEmoji,
	searchEmojiCatalog,
	type CustomEmojiEntry,
	type CustomEmojiFolderNode,
	type EmojiPickerMode,
	type UnicodeCategoryKey,
} from '@/modals/emoji-catalog.js';
import styles from '@/modals/reaction-picker.module.scss';
import { claimZIndex, measureSafeContentBounds, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { Spring1D, SPRING_PRESETS, hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input } from '@/ui/index.js';

const FolderAccordion = memo(({
	node,
	depth,
	expandedSet,
	onToggle,
	renderEmojiButton,
}: {
	node: CustomEmojiFolderNode;
	depth: number;
	expandedSet: ReadonlySet<string>;
	onToggle: (id: string) => void;
	renderEmojiButton: (value: string, label?: string, customEntry?: CustomEmojiEntry) => React.ReactNode;
}) => {
	const folderKey = `custom:${node.id}`;
	const expanded = expandedSet.has(folderKey);
	const hasChildren = node.children.length > 0;
	return (
		<section className={cx(styles.folderCard, depth > 0 && styles.folderCardNested)}>
			<button
				type="button"
				className={styles.folderHead}
				aria-expanded={expanded}
				data-pakki-emoji-folder={folderKey}
				onClick={() => onToggle(folderKey)}
			>
				<Icon
					name={expanded ? 'chevron-down' : 'chevron-right'}
					size={15}
					className={styles.folderChevron}
				/>
				{node.preview ? (
					<img
						src={node.preview.url}
						alt=""
						className={styles.folderPreviewImg}
						loading="lazy"
						decoding="async"
					/>
				) : (
					<Icon name="folder" size={16} className={styles.folderIconFallback} />
				)}
				<span className={styles.folderLabel}>{node.label}</span>
				<span className={styles.folderMeta}>
					{hasChildren && (
						<span className={styles.folderSubCount}>
							<Icon name="folder" size={12} />
							{node.children.length}
						</span>
					)}
					<span className={styles.sectionCount}>{node.totalCount}</span>
				</span>
			</button>
			{expanded && (
				<div className={styles.folderBody}>
					{hasChildren && (
						<div className={styles.folderChildren}>
							{node.children.map((child) => (
								<FolderAccordion
									key={child.id}
									node={child}
									depth={depth + 1}
									expandedSet={expandedSet}
									onToggle={onToggle}
									renderEmojiButton={renderEmojiButton}
								/>
							))}
						</div>
					)}
					{node.emojis.length > 0 && (
						<div className={styles.grid}>
							{node.emojis.map((entry) => renderEmojiButton(`:${entry.name}:`, `:${entry.name}:`, entry))}
						</div>
					)}
				</div>
			)}
		</section>
	);
});

const ReactionPickerLayer = memo(({
	anchorEl,
	onChosen,
	mode,
	entered,
	open,
}: {
	anchorEl: HTMLElement | null;
	onChosen: (emoji: string) => void;
	mode: 'reaction' | 'emoji';
	entered: boolean;
	open: boolean;
}) => {
	const [query, setQuery] = useState('');
	const [pickerMode, setPickerMode] = useState<EmojiPickerMode>('index');
	const [expandedFolders, setExpandedFolders] = useState<ReadonlySet<string>>(() => new Set());
	const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
	const cardRef = useRef<HTMLDivElement | null>(null);
	const handleRef = useRef<HTMLDivElement | null>(null);
	const scrollBodyRef = useRef<HTMLDivElement | null>(null);
	const unicodeSectionRefs = useRef<Partial<Record<UnicodeCategoryKey, HTMLElement | null>>>({});

	const emojiPalettes = usePref('emojiPalettes');
	const reactionPaletteId = usePref('emojiPaletteForReaction');
	const mainPaletteId = usePref('emojiPaletteForMain');
	const recentlyUsedEmojis = useStoreVal('recentlyUsedEmojis');
	const { emojiVersion } = useSession();
	const customEmojis = useMemo(() => getCustomEmojis(), [emojiVersion]);

	const zIndex = useMemo(() => claimZIndex('popover', anchorEl), [anchorEl]);
	const [coords, setCoords] = useState<{ left: number; top: number; flipUp: boolean }>(() => ({
		left: 16,
		top: 80,
		flipUp: false,
	}));

	const isNarrow = viewportWidth < 720 || !anchorEl;

	useEffect(() => {
		const onResize = () => setViewportWidth(window.innerWidth);
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	useEffect(() => {
		if (!open) return;
		return registerDismissableLayer(zIndex, closeReactionPicker);
	}, [open, zIndex]);

	useLayoutEffect(() => {
		if (isNarrow || !anchorEl) return;
		const updatePosition = () => {
			if (!anchorEl.isConnected) {
				closeReactionPicker();
				return;
			}
			const rect = anchorEl.getBoundingClientRect();
			const bounds = measureSafeContentBounds(anchorEl, 10);
			const el = cardRef.current;
			const popW = el ? el.offsetWidth || 384 : 384;
			const popH = el ? el.offsetHeight || 468 : 468;
			const left = Math.max(bounds.left, Math.min(bounds.right - popW, rect.left));
			const spaceBelow = bounds.bottom - rect.bottom;
			const flipUp = spaceBelow < popH + 10 && rect.top - bounds.top > spaceBelow;
			const rawTop = flipUp ? rect.top - popH - 8 : rect.bottom + 8;
			const top = Math.max(bounds.top, Math.min(bounds.bottom - popH, rawTop));
			setCoords({ left, top, flipUp });
		};
		updatePosition();
		window.addEventListener('resize', updatePosition);
		window.addEventListener('scroll', updatePosition, true);
		return () => {
			window.removeEventListener('resize', updatePosition);
			window.removeEventListener('scroll', updatePosition, true);
		};
	}, [anchorEl, isNarrow]);

	useEffect(() => {
		if (!isNarrow) return;
		const sheet = cardRef.current;
		const handle = handleRef.current;
		if (!sheet || !handle) return;
		const spring = new Spring1D(0);
		let dragging = false;
		let pointerId = -1;
		let startY = 0;
		let lastY = 0;
		let lastT = 0;
		let velY = 0;

		const onDown = (ev: PointerEvent) => {
			if (ev.pointerType === 'mouse' && ev.button !== 0) return;
			spring.stop();
			dragging = true;
			pointerId = ev.pointerId;
			startY = ev.clientY;
			lastY = ev.clientY;
			lastT = window.performance.now();
			velY = 0;
			sheet.style.transition = 'none';
			try {
				handle.setPointerCapture(ev.pointerId);
			} catch {
			}
		};

		const onMove = (ev: PointerEvent) => {
			if (!dragging || ev.pointerId !== pointerId) return;
			const dy = Math.max(0, ev.clientY - startY);
			const now = window.performance.now();
			const dt = Math.max(0.008, (now - lastT) / 1000);
			velY = velY * 0.4 + ((ev.clientY - lastY) / dt) * 0.6;
			lastY = ev.clientY;
			lastT = now;
			spring.setImmediate(dy);
			sheet.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
		};

		const onUp = (ev: PointerEvent) => {
			if (!dragging || ev.pointerId !== pointerId) return;
			dragging = false;
			const dy = Math.max(0, ev.clientY - startY);
			const stale = window.performance.now() - lastT > 110;
			const effectiveVel = stale ? 0 : velY;
			if (dy > 96 || (dy > 28 && effectiveVel > 460)) {
				hapticTick('tap');
				sheet.style.transition = '';
				sheet.style.transform = '';
				closeReactionPicker();
			} else {
				spring.animateTo({
					to: 0,
					velocity: Math.max(-1200, Math.min(1200, effectiveVel)),
					config: SPRING_PRESETS.sheet,
					onWrite: (v) => {
						sheet.style.transform = `translate3d(0, ${Math.max(0, v).toFixed(1)}px, 0)`;
					},
					onComplete: () => {
						sheet.style.transition = '';
						sheet.style.transform = '';
					},
				});
			}
		};

		handle.addEventListener('pointerdown', onDown);
		handle.addEventListener('pointermove', onMove);
		handle.addEventListener('pointerup', onUp);
		handle.addEventListener('pointercancel', onUp);
		return () => {
			spring.stop();
			sheet.style.transition = '';
			sheet.style.transform = '';
			handle.removeEventListener('pointerdown', onDown);
			handle.removeEventListener('pointermove', onMove);
			handle.removeEventListener('pointerup', onUp);
			handle.removeEventListener('pointercancel', onUp);
		};
	}, [isNarrow]);

	const pinnedEmojis = useMemo(() => {
		const targetPaletteId = mode === 'emoji' ? mainPaletteId : reactionPaletteId;
		const palette = Array.isArray(emojiPalettes)
			? (emojiPalettes.find((p) => p.id === targetPaletteId) ?? emojiPalettes[0])
			: null;
		const list = palette?.emojis?.length ? palette.emojis : FALLBACK_PINNED_EMOJIS;
		return Array.from(new Set(list));
	}, [emojiPalettes, mainPaletteId, mode, reactionPaletteId]);

	const customMap = useMemo(() => {
		const m = new Map<string, CustomEmojiEntry>();
		for (const emoji of customEmojis) {
			m.set(`:${emoji.name}:`, emoji);
		}
		return m;
	}, [customEmojis]);

	const customFolderTree = useMemo(
		() => buildCustomEmojiFolderTree(customEmojis, i18n.ts.other),
		[customEmojis],
	);

	const recentVisible = useMemo(
		() => recentlyUsedEmojis.filter((item) => !pinnedEmojis.includes(item) && (item[0] !== ':' || customMap.has(item))),
		[customMap, pinnedEmojis, recentlyUsedEmojis],
	);

	const searchResults = useMemo(
		() => (query.trim().length > 0 ? searchEmojiCatalog(query, customEmojis, 120) : null),
		[customEmojis, query],
	);

	const chooseEmoji = useCallback((emoji: string) => {
		recordRecentlyUsedEmoji(emoji, pinnedEmojis);
		hapticTick('tap');
		onChosen(emoji);
		closeReactionPicker();
	}, [onChosen, pinnedEmojis]);

	const toggleFolder = useCallback((key: string) => {
		setExpandedFolders((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	}, []);

	const switchMode = useCallback((next: EmojiPickerMode) => {
		setPickerMode(next);
		if (scrollBodyRef.current) {
			scrollBodyRef.current.scrollTop = 0;
		}
	}, []);

	const jumpToUnicodeCategory = useCallback((key: UnicodeCategoryKey) => {
		const folderKey = `unicode:${key}`;
		setExpandedFolders((prev) => {
			const next = new Set(prev);
			next.add(folderKey);
			return next;
		});
		window.requestAnimationFrame(() => {
			const body = scrollBodyRef.current;
			const target = unicodeSectionRefs.current[key];
			if (!body || !target) return;
			const top = body.scrollTop + (target.getBoundingClientRect().top - body.getBoundingClientRect().top);
			body.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
		});
	}, []);

	const renderEmojiButton = useCallback((value: string, label?: string, customEntry?: CustomEmojiEntry) => {
		const entry = customEntry ?? (value[0] === ':' ? customMap.get(value) : undefined);
		const title = label ?? (entry ? `:${entry.name}:` : value);
		return (
			<button
				key={value}
				type="button"
				className={styles.emojiBtn}
				title={title}
				aria-label={title}
				data-pakki-emoji-choice={value}
				onClick={() => chooseEmoji(value)}
			>
				{entry ? <img src={entry.url} alt={title} loading="lazy" decoding="async" /> : colorizeEmoji(value)}
			</button>
		);
	}, [chooseEmoji, customMap]);

	const renderUnicodeCollapsibleList = () => (
		<div className={styles.folderList}>
			{UNICODE_CATEGORY_META.map((cat) => {
				const folderKey = `unicode:${cat.key}`;
				const expanded = expandedFolders.has(folderKey);
				const chars = getUnicodeCategoryChars(cat.key);
				const label = getUnicodeCategoryLabel(cat.key);
				return (
					<section
						key={cat.key}
						ref={(el) => { unicodeSectionRefs.current[cat.key] = el; }}
						className={styles.folderCard}
					>
						<button
							type="button"
							className={styles.folderHead}
							aria-expanded={expanded}
							data-pakki-emoji-folder={folderKey}
							onClick={() => toggleFolder(folderKey)}
						>
							<Icon
								name={expanded ? 'chevron-down' : 'chevron-right'}
								size={15}
								className={styles.folderChevron}
							/>
							<span className={styles.folderPreviewEmoji} aria-hidden="true">{colorizeEmoji(cat.preview)}</span>
							<span className={styles.folderLabel}>{label}</span>
							<span className={styles.folderMeta}>
								<span className={styles.sectionCount}>{chars.length}</span>
							</span>
						</button>
						{expanded && (
							<div className={styles.folderBody}>
								<div className={styles.grid}>
									{chars.map((ch) => renderEmojiButton(ch))}
								</div>
							</div>
						)}
					</section>
				);
			})}
		</div>
	);

	const titleText = mode === 'emoji' ? i18n.ts.emoji : i18n.ts.reaction;

	const content = (
		<>
			<div className={styles.header}>
				<div className={styles.headRow}>
					<h3 className={styles.title}>{titleText}</h3>
					<Button size="sm" variant="ghost" icon="x" iconOnly aria-label={i18n.ts.close} onClick={closeReactionPicker} />
				</div>
				<Input
					value={query}
					onChange={setQuery}
					placeholder={i18n.ts.search}
					icon="search"
					clearable
					size="sm"
					autoFocus={!isNarrow}
					onKeyDown={(ev) => {
						if (ev.key === 'Enter' && searchResults) {
							const first = searchResults.custom[0]
								? `:${searchResults.custom[0].name}:`
								: searchResults.unicode[0]?.char;
							if (first) {
								ev.preventDefault();
								chooseEmoji(first);
							}
						}
					}}
				/>
			</div>

			{!searchResults && (
				<div
					className={styles.modeBar}
					role="tablist"
					aria-label={i18n.ts.emojiPicker}
					data-pakki-no-swipe="true"
					data-pakki-emoji-categories="true"
				>
					<button
						type="button"
						role="tab"
						aria-selected={pickerMode === 'index'}
						className={cx(styles.modeTab, pickerMode === 'index' && styles.modeTabActive)}
						data-pakki-emoji-mode="index"
						onClick={() => switchMode('index')}
					>
						<Icon name="clock" size={15} />
						<span>{i18n.ts.recentUsed}</span>
					</button>
					{customEmojis.length > 0 && (
						<button
							type="button"
							role="tab"
							aria-selected={pickerMode === 'custom'}
							className={cx(styles.modeTab, pickerMode === 'custom' && styles.modeTabActive)}
							data-pakki-emoji-mode="custom"
							onClick={() => switchMode('custom')}
						>
							<Icon name="star" size={15} />
							<span>{i18n.ts.customEmojis}</span>
						</button>
					)}
					<button
						type="button"
						role="tab"
						aria-selected={pickerMode === 'unicode'}
						className={cx(styles.modeTab, pickerMode === 'unicode' && styles.modeTabActive)}
						data-pakki-emoji-mode="unicode"
						onClick={() => switchMode('unicode')}
					>
						<Icon name="mood-happy" size={15} />
						<span>{i18n.ts.emoji}</span>
					</button>
				</div>
			)}

			{!searchResults && pickerMode === 'unicode' && (
				<div className={styles.categoryBar} data-pakki-no-swipe="true">
					{UNICODE_CATEGORY_META.map((cat) => {
						const label = getUnicodeCategoryLabel(cat.key);
						const isExpanded = expandedFolders.has(`unicode:${cat.key}`);
						return (
							<button
								key={cat.key}
								type="button"
								className={cx(styles.categoryBtn, isExpanded && styles.categoryBtnActive)}
								title={label}
								aria-label={label}
								data-pakki-emoji-tab={cat.key}
								onClick={() => jumpToUnicodeCategory(cat.key)}
							>
								<Icon name={cat.icon} size={17} />
							</button>
						);
					})}
				</div>
			)}

			<div ref={scrollBodyRef} className={styles.scrollBody} data-pakki-no-swipe="true">
				{searchResults ? (
					searchResults.custom.length === 0 && searchResults.unicode.length === 0 ? (
						<div className={styles.emptyState}>
							<Icon name="search" size={22} />
							<span>{i18n.ts.nothing}</span>
						</div>
					) : (
						<>
							{searchResults.custom.length > 0 && (
								<section className={styles.section}>
									<header className={styles.sectionHead}>
										<span>{i18n.ts.customEmojis}</span>
										<span className={styles.sectionCount}>{searchResults.custom.length}</span>
									</header>
									<div className={styles.grid}>
										{searchResults.custom.map((entry) => renderEmojiButton(`:${entry.name}:`, `:${entry.name}:`, entry))}
									</div>
								</section>
							)}
							{searchResults.unicode.length > 0 && (
								<section className={styles.section}>
									<header className={styles.sectionHead}>
										<span>{i18n.ts.emoji}</span>
										<span className={styles.sectionCount}>{searchResults.unicode.length}</span>
									</header>
									<div className={styles.grid}>
										{searchResults.unicode.map((entry) => renderEmojiButton(entry.char, entry.name))}
									</div>
								</section>
							)}
						</>
					)
				) : pickerMode === 'index' ? (
					<>
						{pinnedEmojis.length > 0 && (
							<section className={styles.section}>
								<header className={styles.sectionHead}>
									<span>{i18n.ts.pinned}</span>
									<span className={styles.sectionCount}>{pinnedEmojis.length}</span>
								</header>
								<div className={styles.grid}>
									{pinnedEmojis.map((item) => renderEmojiButton(item))}
								</div>
							</section>
						)}
						{recentVisible.length > 0 && (
							<section className={styles.section}>
								<header className={styles.sectionHead}>
									<span>{i18n.ts.recentUsed}</span>
									<span className={styles.sectionCount}>{recentVisible.length}</span>
								</header>
								<div className={styles.grid}>
									{recentVisible.map((item) => renderEmojiButton(item))}
								</div>
							</section>
						)}
						{customFolderTree.length > 0 && (
							<section className={styles.section}>
								<header className={styles.sectionHead}>
									<span>{i18n.ts.customEmojis}</span>
									<span className={styles.sectionCount}>{customEmojis.length}</span>
								</header>
								<div className={styles.folderList}>
									{customFolderTree.map((node) => (
										<FolderAccordion
											key={node.id}
											node={node}
											depth={0}
											expandedSet={expandedFolders}
											onToggle={toggleFolder}
											renderEmojiButton={renderEmojiButton}
										/>
									))}
								</div>
							</section>
						)}
						<section className={styles.section}>
							<header className={styles.sectionHead}>
								<span>{i18n.ts.emoji}</span>
								<span className={styles.sectionCount}>{UNICODE_CATEGORY_META.length}</span>
							</header>
							{renderUnicodeCollapsibleList()}
						</section>
					</>
				) : pickerMode === 'custom' ? (
					customFolderTree.length === 0 ? (
						<div className={styles.emptyState}>
							<span>{i18n.ts.nothing}</span>
						</div>
					) : (
						<div className={styles.folderList}>
							{customFolderTree.map((node) => (
								<FolderAccordion
									key={node.id}
									node={node}
									depth={0}
									expandedSet={expandedFolders}
									onToggle={toggleFolder}
									renderEmojiButton={renderEmojiButton}
								/>
							))}
						</div>
					)
				) : (
					renderUnicodeCollapsibleList()
				)}
			</div>
		</>
	);

	if (isNarrow) {
		return (
			<div
				className={cx(styles.sheetOverlay, entered && styles.sheetOverlayEntered)}
				data-pakki-layer-z={zIndex}
				style={{ zIndex, pointerEvents: open ? undefined : 'none' }}
				onClick={closeReactionPicker}
			>
				<div
					ref={cardRef}
					className={styles.sheet}
					role="dialog"
					aria-modal="true"
					aria-label={titleText}
					data-pakki-reaction-picker="true"
					onClick={(ev) => ev.stopPropagation()}
				>
					<div ref={handleRef} className={styles.sheetHandleArea}>
						<div className={styles.sheetHandlePill} />
					</div>
					{content}
				</div>
			</div>
		);
	}

	return (
		<div
			className={styles.backdrop}
			data-pakki-layer-z={zIndex}
			style={{ zIndex, pointerEvents: open ? undefined : 'none' }}
			onPointerDown={(ev) => {
				if (ev.target === ev.currentTarget) closeReactionPicker();
			}}
		>
			<div
				ref={cardRef}
				className={cx(styles.popover, entered && styles.popoverEntered)}
				role="dialog"
				aria-label={titleText}
				data-pakki-reaction-picker="true"
				style={{
					left: `${coords.left}px`,
					top: `${coords.top}px`,
					transformOrigin: coords.flipUp ? 'bottom left' : 'top left',
				}}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => ev.stopPropagation()}
			>
				{content}
			</div>
		</div>
	);
});

export const ReactionPickerPopover = memo(() => {
	const { modals } = useOverlaySnapshot();
	const picker = modals.reactionPicker;
	const lastRef = useRef<{ anchorEl: HTMLElement | null; onChosen: (emoji: string) => void; mode: 'reaction' | 'emoji' } | null>(null);
	if (picker) {
		lastRef.current = {
			anchorEl: picker.anchorEl,
			onChosen: picker.onChosen,
			mode: picker.mode ?? 'reaction',
		};
	}
	const active = picker
		? { anchorEl: picker.anchorEl, onChosen: picker.onChosen, mode: picker.mode ?? 'reaction' }
		: lastRef.current;

	useEffect(() => {
		if (picker) return;
		const timer = window.setTimeout(() => {
			lastRef.current = null;
		}, 220);
		return () => window.clearTimeout(timer);
	}, [picker]);

	return (
		<Presence present={Boolean(picker)} exitDurationMs={180}>
			{(stage) => active && createPortal(
				<ReactionPickerLayer
					anchorEl={active.anchorEl}
					onChosen={active.onChosen}
					mode={active.mode}
					entered={stage === 'entered'}
					open={Boolean(picker)}
				/>,
				window.document.body,
			)}
		</Presence>
	);
});
