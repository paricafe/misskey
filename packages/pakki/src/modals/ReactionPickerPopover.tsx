/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { i18n } from '@/core/i18n.js';
import { closeReactionPicker, useOverlaySnapshot } from '@/core/overlay.js';
import { usePref } from '@/core/preferences.js';
import { getCustomEmojis } from '@/core/session.js';
import styles from '@/modals/modals.module.scss';
import polish from '@/modals/overlay-polish.module.scss';
import { claimZIndex, measureSafeContentBounds, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { Spring1D, SPRING_PRESETS, hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input } from '@/ui/index.js';

const DEFAULT_PALETTE = ['👍', '❤️', '😂', '😮', '😢', '🎉', '👀', '🙏', '🔥', '💯'];

const ReactionPickerLayer = memo(({
	anchorEl,
	onChosen,
	entered,
	open,
}: {
	anchorEl: HTMLElement | null;
	onChosen: (emoji: string) => void;
	entered: boolean;
	open: boolean;
}) => {
	const [query, setQuery] = useState('');
	const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
	const cardRef = useRef<HTMLDivElement | null>(null);
	const handleRef = useRef<HTMLDivElement | null>(null);
	const emojiPalettes = usePref('emojiPalettes');
	const reactionPaletteId = usePref('emojiPaletteForReaction');
	const customEmojis = getCustomEmojis();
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
			const bounds = measureSafeContentBounds(anchorEl, 8);
			const el = cardRef.current;
			const popW = el ? el.offsetWidth || 340 : 340;
			const popH = el ? el.offsetHeight || 320 : 320;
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
	}, [anchorEl, isNarrow, query]);

	useEffect(() => {
		if (!isNarrow) return;
		const sheet = cardRef.current;
		const handle = handleRef.current;
		if (!sheet || !handle) return;
		const spring = new Spring1D(0);
		let dragging = false;
		let startY = 0;
		let lastY = 0;
		let lastT = 0;
		let velY = 0;

		const onDown = (ev: PointerEvent) => {
			if (ev.button !== 0) return;
			spring.stop();
			dragging = true;
			startY = ev.clientY;
			lastY = ev.clientY;
			lastT = window.performance.now();
			velY = 0;
			sheet.style.transition = 'none';
			handle.setPointerCapture(ev.pointerId);
		};

		const onMove = (ev: PointerEvent) => {
			if (!dragging) return;
			const dy = Math.max(0, ev.clientY - startY);
			const now = window.performance.now();
			const dt = Math.max(0.004, (now - lastT) / 1000);
			velY = (ev.clientY - lastY) / dt;
			lastY = ev.clientY;
			lastT = now;
			spring.setImmediate(dy);
			sheet.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
		};

		const onUp = (ev: PointerEvent) => {
			if (!dragging) return;
			dragging = false;
			const dy = Math.max(0, ev.clientY - startY);
			if (dy > 96 || velY > 480) {
				hapticTick('tap');
				sheet.style.transition = '';
				sheet.style.transform = '';
				closeReactionPicker();
			} else {
				spring.animateTo({
					to: 0,
					velocity: velY,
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

	const items = useMemo(() => {
		const hit = Array.isArray(emojiPalettes)
			? (emojiPalettes.find((p) => p.id === reactionPaletteId) ?? emojiPalettes[0])
			: null;
		const base: string[] = [...(hit?.emojis ?? []), ...DEFAULT_PALETTE];
		const custom = customEmojis.map((e) => `:${e.name}:`);
		const merged = Array.from(new Set([...base, ...custom]));
		const q = query.trim().toLowerCase();
		return q ? merged.filter((x) => x.toLowerCase().includes(q)) : merged.slice(0, 72);
	}, [customEmojis, emojiPalettes, query, reactionPaletteId]);

	const customMap = useMemo(() => {
		const m = new Map<string, string>();
		for (const emoji of customEmojis) m.set(`:${emoji.name}:`, emoji.url);
		return m;
	}, [customEmojis]);

	const body = (
		<>
			<div className={polish.reactionHeadRow}>
				<h3 className={styles.dialogTitle}>{i18n.ts.reaction}</h3>
				<Button size="sm" variant="ghost" icon="x" iconOnly aria-label={i18n.ts.close} onClick={closeReactionPicker} />
			</div>
			<Input
				value={query}
				onChange={setQuery}
				placeholder={i18n.ts.search}
				icon="search"
				clearable
				size="sm"
			/>
			<div className={styles.pickerGrid}>
				{items.map((item) => {
					const url = customMap.get(item);
					return (
						<button
							key={item}
							type="button"
							className={styles.pickerEmojiBtn}
							title={item}
							onClick={() => {
								hapticTick('tap');
								onChosen(item);
								closeReactionPicker();
							}}
						>
							{url ? <img src={url} alt={item} loading="lazy" /> : item}
						</button>
					);
				})}
			</div>
		</>
	);

	if (isNarrow) {
		return (
			<div
				className={cx(polish.reactionOverlay, entered && polish.reactionOverlayEntered)}
				data-pakki-layer-z={zIndex}
				style={{ zIndex, pointerEvents: open ? undefined : 'none' }}
				onClick={closeReactionPicker}
			>
				<div
					ref={cardRef}
					className={polish.reactionSheet}
					role="dialog"
					aria-modal="true"
					aria-label={i18n.ts.reaction}
					onClick={(ev) => ev.stopPropagation()}
				>
					<div ref={handleRef} className={polish.reactionHandle} />
					{body}
				</div>
			</div>
		);
	}

	return (
		<div
			className={styles.menuBackdrop}
			data-pakki-layer-z={zIndex}
			style={{ zIndex, pointerEvents: open ? undefined : 'none' }}
			onPointerDown={(ev) => {
				if (ev.target === ev.currentTarget) closeReactionPicker();
			}}
		>
			<div
				ref={cardRef}
				className={cx(styles.reactionPopover, entered && styles.reactionPopoverEntered)}
				role="dialog"
				aria-label={i18n.ts.reaction}
				style={{
					left: `${coords.left}px`,
					top: `${coords.top}px`,
					transformOrigin: coords.flipUp ? 'bottom left' : 'top left',
				}}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => ev.stopPropagation()}
			>
				{body}
			</div>
		</div>
	);
});

export const ReactionPickerPopover = memo(() => {
	const { modals } = useOverlaySnapshot();
	const picker = modals.reactionPicker;
	const lastRef = useRef<{ anchorEl: HTMLElement | null; onChosen: (emoji: string) => void } | null>(null);
	if (picker) lastRef.current = picker;
	const active = picker ?? lastRef.current;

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
					entered={stage === 'entered'}
					open={Boolean(picker)}
				/>,
				window.document.body,
			)}
		</Presence>
	);
});
