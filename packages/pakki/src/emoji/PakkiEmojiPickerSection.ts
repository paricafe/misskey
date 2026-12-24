/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getEmojiName } from '@@/js/emojilist.js';
import { resolveCustomEmojiRenderUrl } from '@@/js/emoji-render-url.js';
import { getEmojiSpriteCssPosition } from '@@/js/emoji-sprite-layout.js';
import type { EmojiSpriteCellEntry, EmojiSpriteLayout } from '@@/js/emoji-sprite-layout.js';
import {
	getEmojiSpriteSheetStatus,
	preloadEmojiSpriteSheet,
	subscribeEmojiSpriteFailures,
	subscribeEmojiSpriteLoaded,
} from '@@/js/emoji-sprite-loader.js';
import { pakkiI18n } from '../core/runtime.js';
import { usePakkiMfmContext } from '../mfm/mfm-context.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../mfm/PakkiMfmEmojiNodes.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-emoji-picker.module.scss';
import type { PakkiCustomEmojiFolderNode } from './emoji-catalog.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react';

const EMPTY_EMOJI_LIST: readonly string[] = [];

export type PakkiEmojiPickerSectionProps = {
	emojis: readonly string[];
	disabledEmojis?: ReadonlySet<string>;
	initialShown?: boolean;
	hasChildSection?: boolean;
	customEmojiTree?: readonly PakkiCustomEmojiFolderNode[];
	customEmojisMap?: ReadonlyMap<string, Misskey.entities.EmojiSimple>;
	spriteLayout?: EmojiSpriteLayout;
	mutingEmojis?: readonly string[];
	getCategoryEmojiNames?: (category: string) => readonly string[];
	onChosen: (emoji: string, ev: ReactMouseEvent<HTMLButtonElement>) => void;
	depth?: number;
	children?: ReactNode;
};

function resolveCustomUrl(
	emojiKey: string,
	customEmojisMap?: ReadonlyMap<string, Misskey.entities.EmojiSimple>,
): string | undefined {
	if (!customEmojisMap) return undefined;
	return customEmojisMap.get(emojiKey.replaceAll(':', ''))?.url;
}

export function PakkiEmojiPickerSection({
	emojis,
	disabledEmojis,
	initialShown = false,
	hasChildSection = false,
	customEmojiTree,
	customEmojisMap,
	spriteLayout,
	mutingEmojis,
	getCategoryEmojiNames,
	onChosen,
	depth = 0,
	children,
}: PakkiEmojiPickerSectionProps): ReactElement {
	const mfmCtx = usePakkiMfmContext();
	const [shown, setShown] = useState(Boolean(initialShown));
	const [, setSpriteFailureEpoch] = useState(0);
	const [hoveredAnimatedKey, setHoveredAnimatedKey] = useState<string | null>(null);
	const [focusedAnimatedKey, setFocusedAnimatedKey] = useState<string | null>(null);
	const [loadedAnimatedKeys, setLoadedAnimatedKeys] = useState<ReadonlySet<string>>(() => new Set());
	const hoveredRef = useRef<string | null>(null);
	const focusedRef = useRef<string | null>(null);
	const loadedUnsubsRef = useRef<Map<string, () => void>>(new Map());
	const emojiExample = emojis[0];

	const clearLoadedUnsub = useCallback((emoji: string) => {
		const unsub = loadedUnsubsRef.current.get(emoji);
		if (unsub) {
			loadedUnsubsRef.current.delete(emoji);
			unsub();
		}
	}, []);

	const clearAllLoadedUnsubs = useCallback(() => {
		for (const unsub of loadedUnsubsRef.current.values()) {
			unsub();
		}
		loadedUnsubsRef.current.clear();
	}, []);

	useEffect(() => clearAllLoadedUnsubs, [clearAllLoadedUnsubs]);

	const mutedSet = useMemo(
		() => (mutingEmojis && mutingEmojis.length > 0 ? new Set(mutingEmojis) : null),
		[mutingEmojis],
	);

	useEffect(() => {
		if (!shown) {
			hoveredRef.current = null;
			focusedRef.current = null;
			setHoveredAnimatedKey(null);
			setFocusedAnimatedKey(null);
			setLoadedAnimatedKeys(new Set());
			clearAllLoadedUnsubs();
			return;
		}
		if (!spriteLayout || typeof Image !== 'function') return;
		const seen = new Set<string>();
		for (let i = 0; i < emojis.length; i++) {
			const key = emojis[i]!;
			if (key[0] !== ':' || key.length < 3) continue;
			const name = key.slice(1, -1);
			if (mutedSet?.has(key) || mutedSet?.has(name) || mfmCtx?.isEmojiMuted?.(name)) continue;
			const entry = spriteLayout.entriesByName.get(name);
			if (!entry || seen.has(entry.sheetUrl)) continue;
			seen.add(entry.sheetUrl);
			preloadEmojiSpriteSheet(entry.sheetUrl);
		}
		if (seen.size === 0) return;
		return subscribeEmojiSpriteFailures(seen, () => {
			setSpriteFailureEpoch((prev) => prev + 1);
		});
	}, [emojis, mfmCtx, mutedSet, shown, spriteLayout]);

	const isDisabled = useCallback((emoji: string): boolean => {
		return disabledEmojis?.has(emoji) ?? false;
	}, [disabledEmojis]);

	const computeButtonTitle = useCallback((ev: ReactPointerEvent<HTMLButtonElement> | ReactMouseEvent<HTMLButtonElement>) => {
		const elm = ev.currentTarget;
		const emoji = elm.dataset.emoji ?? '';
		elm.title = getEmojiName(emoji);
	}, []);

	const getSpriteTile = useCallback((emoji: string): EmojiSpriteCellEntry | null => {
		if (!spriteLayout || typeof Image !== 'function') return null;
		if (emoji[0] !== ':' || emoji.length < 3) return null;
		const name = emoji.slice(1, -1);
		if (mutedSet?.has(emoji) || mutedSet?.has(name) || mfmCtx?.isEmojiMuted?.(name)) {
			return null;
		}
		const entry = spriteLayout.entriesByName.get(name);
		if (!entry) return null;
		return getEmojiSpriteSheetStatus(entry.sheetUrl) === 'failed' ? null : entry;
	}, [mfmCtx, mutedSet, spriteLayout]);

	const disableAnim = Boolean(mfmCtx?.disableShowingAnimatedImages);

	const setLoadedAnimated = useCallback((emoji: string, loaded: boolean) => {
		setLoadedAnimatedKeys((prev) => {
			if (loaded ? prev.has(emoji) : !prev.has(emoji)) return prev;
			const next = new Set(prev);
			if (loaded) {
				next.add(emoji);
			} else {
				next.delete(emoji);
			}
			return next;
		});
	}, []);

	const isAnimatedActive = useCallback((emoji: string) => {
		return hoveredAnimatedKey === emoji || focusedAnimatedKey === emoji;
	}, [focusedAnimatedKey, hoveredAnimatedKey]);

	const shouldKeepLiveMounted = useCallback((emoji: string, sheetUrl: string) => {
		if (isAnimatedActive(emoji)) return true;
		return loadedAnimatedKeys.has(emoji) && getEmojiSpriteSheetStatus(sheetUrl) !== 'loaded';
	}, [isAnimatedActive, loadedAnimatedKeys]);

	const releaseAnimatedIfInactive = useCallback((emoji: string) => {
		if (hoveredRef.current === emoji || focusedRef.current === emoji) return;
		const entry = getSpriteTile(emoji);
		if (!entry || getEmojiSpriteSheetStatus(entry.sheetUrl) === 'loaded') {
			clearLoadedUnsub(emoji);
			setLoadedAnimated(emoji, false);
			return;
		}
		if (loadedUnsubsRef.current.has(emoji)) return;
		const unsub = subscribeEmojiSpriteLoaded(entry.sheetUrl, () => {
			loadedUnsubsRef.current.delete(emoji);
			if (hoveredRef.current !== emoji && focusedRef.current !== emoji) {
				setLoadedAnimated(emoji, false);
			}
		});
		loadedUnsubsRef.current.set(emoji, unsub);
	}, [clearLoadedUnsub, getSpriteTile, setLoadedAnimated]);

	const activateHover = useCallback((emoji: string) => {
		if (emoji[0] !== ':' || disableAnim) return;
		clearLoadedUnsub(emoji);
		hoveredRef.current = emoji;
		setHoveredAnimatedKey(emoji);
	}, [clearLoadedUnsub, disableAnim]);

	const deactivateHover = useCallback((emoji: string) => {
		if (hoveredRef.current === emoji) {
			hoveredRef.current = null;
		}
		setHoveredAnimatedKey((prev) => (prev === emoji ? null : prev));
		releaseAnimatedIfInactive(emoji);
	}, [releaseAnimatedIfInactive]);

	const activateFocus = useCallback((emoji: string) => {
		if (emoji[0] !== ':' || disableAnim) return;
		clearLoadedUnsub(emoji);
		focusedRef.current = emoji;
		setFocusedAnimatedKey(emoji);
	}, [clearLoadedUnsub, disableAnim]);

	const deactivateFocus = useCallback((emoji: string) => {
		if (focusedRef.current === emoji) {
			focusedRef.current = null;
		}
		setFocusedAnimatedKey((prev) => (prev === emoji ? null : prev));
		releaseAnimatedIfInactive(emoji);
	}, [releaseAnimatedIfInactive]);

	const resolveLiveUrl = useCallback((emoji: string): string | undefined => {
		const rawUrl = resolveCustomUrl(emoji, customEmojisMap);
		return resolveCustomEmojiRenderUrl({
			rawUrl,
			isLocal: true,
			disableShowingAnimatedImages: disableAnim,
			getProxiedImageUrl: mfmCtx?.getProxiedImageUrl,
			getStaticImageUrl: mfmCtx?.getStaticImageUrl,
		});
	}, [customEmojisMap, disableAnim, mfmCtx]);

	const renderEmojiButton = (emoji: string, idx: number, fallbackToImage: boolean) => {
		const disabled = isDisabled(emoji);
		const spriteEntry = getSpriteTile(emoji);
		const keepLive = spriteEntry != null && shouldKeepLiveMounted(emoji, spriteEntry.sheetUrl);
		const isLoaded = loadedAnimatedKeys.has(emoji);
		const liveUrl = spriteEntry && !disableAnim && keepLive
			? resolveLiveUrl(emoji)
			: undefined;
		const pos = spriteEntry ? getEmojiSpriteCssPosition(spriteEntry) : null;

		return h('button', {
			key: `${idx}:${emoji}`,
			type: 'button',
			'data-emoji': emoji,
			'aria-label': getEmojiName(emoji),
			className: cx('_button', styles.item),
			disabled,
			onPointerEnter: (ev: ReactPointerEvent<HTMLButtonElement>) => {
				computeButtonTitle(ev);
				if (spriteEntry) activateHover(emoji);
			},
			onMouseEnter: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				computeButtonTitle(ev);
				if (spriteEntry) activateHover(emoji);
			},
			onPointerLeave: () => {
				if (spriteEntry) deactivateHover(emoji);
			},
			onMouseLeave: () => {
				if (spriteEntry) deactivateHover(emoji);
			},
			onFocus: () => {
				if (spriteEntry) activateFocus(emoji);
			},
			onBlur: () => {
				if (spriteEntry) deactivateFocus(emoji);
			},
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				if (disabled) return;
				onChosen(emoji, ev);
			},
		},
		spriteEntry && pos
			? h('span', { className: cx(styles.emoji, styles.emojiSpriteWrap) },
				h('span', {
					className: styles.emojiSpriteTile,
					style: {
						backgroundImage: `url("${spriteEntry.sheetUrl}")`,
						backgroundSize: pos.backgroundSize,
						backgroundPosition: pos.backgroundPosition,
						opacity: keepLive && isLoaded ? 0 : 1,
					},
				}),
				liveUrl && h('img', {
					className: styles.emojiSpriteLive,
					src: liveUrl,
					alt: emoji,
					style: {
						opacity: isLoaded ? 1 : 0,
					},
					decoding: 'async',
					draggable: false,
					onLoad: () => {
						setLoadedAnimated(emoji, true);
					},
					onError: () => {
						setLoadedAnimated(emoji, false);
					},
				}),
			)
			: emoji[0] === ':'
				? h(PakkiCustomEmoji, {
					className: styles.emoji,
					name: emoji,
					normal: true,
					fallbackToImage,
					url: resolveCustomUrl(emoji, customEmojisMap),
				})
				: h(PakkiEmoji, {
					className: styles.emoji,
					emoji,
				}),
		);
	};

	const sectionBg = depth % 2 === 0 ? 'var(--MI_THEME-panel)' : 'var(--MI_THEME-bg)';
	const sectionStyle = {
		borderBottom: '0.5px solid var(--MI_THEME-divider)',
		backgroundColor: sectionBg,
	};
	const toggleProps = {
		type: 'button' as const,
		className: cx('_button', styles.sectionHeader),
		style: { backgroundColor: sectionBg },
		'aria-expanded': shown,
		onClick: () => setShown((prev) => !prev),
	};

	if (!hasChildSection) {
		return h('section', {
			className: styles.section,
			style: sectionStyle,
		},
		h('button', toggleProps,
		h('i', {
			className: cx('toggle ti-fw', shown ? 'ti ti-chevron-down' : 'ti ti-chevron-up'),
		}),
		emojiExample && h('span', { className: styles.emojiExample },
			emojiExample[0] === ':'
				? h(PakkiCustomEmoji, {
					className: styles.emoji,
					name: emojiExample,
					normal: true,
					fallbackToImage: true,
					url: resolveCustomUrl(emojiExample, customEmojisMap),
				})
				: h(PakkiEmoji, {
					className: styles.emoji,
					emoji: emojiExample,
				}),
		),
		children,
		' (',
		h('i', { className: 'ti ti-mood-smile' }),
		`:${emojis.length})`,
		),
		shown && h('div', { className: styles.body },
			emojis.map((emoji, idx) => renderEmojiButton(emoji, idx, true)),
		),
		);
	}

	return h('section', {
		className: styles.section,
		style: sectionStyle,
	},
	h('button', toggleProps,
	h('i', {
		className: cx('toggle ti-fw', shown ? 'ti ti-chevron-down' : 'ti ti-chevron-up'),
	}),
	' ',
	children,
	' (',
	h('i', { className: 'ti ti-folder ti-fw' }),
	`:${customEmojiTree?.length ?? 0} `,
	h('i', { className: 'ti ti-icons ti-fw' }),
	`:${emojis.length})`,
	),
	shown && h('div', { style: { paddingLeft: '9px' } },
		(customEmojiTree ?? []).map((child) => h(PakkiEmojiPickerSection, {
			key: `custom:${child.category || child.value}`,
			initialShown,
			emojis: getCategoryEmojiNames?.(child.category) ?? EMPTY_EMOJI_LIST,
			disabledEmojis,
			hasChildSection: child.children.length !== 0,
			customEmojiTree: child.children,
			customEmojisMap,
			spriteLayout,
			mutingEmojis,
			getCategoryEmojiNames,
			depth: depth + 1,
			onChosen,
		}, child.value || pakkiI18n.ts.other)),
	),
	shown && h('div', { className: styles.body },
		emojis.map((emoji, idx) => renderEmojiButton(emoji, idx, true)),
	),
	);
}
