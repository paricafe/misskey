/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getEmojiName } from '@@/js/emojilist.js';
import { normalizeCustomEmojiName } from '@@/js/emoji-name.js';
import { resolveCustomEmojiRenderUrl } from '@@/js/emoji-render-url.js';
import {
	VIRTUAL_EMOJI_THRESHOLD,
	computeVirtualEmojiGridWindow,
	isEmojiImageKnownLoaded,
	measureEmojiGridMetrics,
} from '@@/js/emoji-picker-viewport.js';
import type {
	EmojiGridMetrics,
	EmojiPickerScrollController,
	VirtualEmojiGridWindow,
} from '@@/js/emoji-picker-viewport.js';
import { pakkiI18n } from '../core/runtime.js';
import { usePakkiMfmContext } from '../mfm/mfm-context.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../mfm/PakkiMfmEmojiNodes.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-emoji-picker.module.scss';
import type { PakkiCustomEmojiFolderNode } from './emoji-catalog.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react';

const EMPTY_EMOJI_LIST: readonly string[] = [];

export const PakkiEmojiScrollContext = createContext<EmojiPickerScrollController | null>(null);

export type PakkiEmojiPickerSectionProps = {
	emojis: readonly string[];
	disabledEmojis?: ReadonlySet<string>;
	canReactKey?: (emoji: string) => boolean;
	initialShown?: boolean;
	hasChildSection?: boolean;
	customEmojiTree?: readonly PakkiCustomEmojiFolderNode[];
	customEmojisMap?: ReadonlyMap<string, Misskey.entities.EmojiSimple>;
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
	canReactKey,
	initialShown = false,
	hasChildSection = false,
	customEmojiTree,
	customEmojisMap,
	getCategoryEmojiNames,
	onChosen,
	depth = 0,
	children,
}: PakkiEmojiPickerSectionProps): ReactElement {
	const scrollController = useContext(PakkiEmojiScrollContext);
	const mfmCtx = usePakkiMfmContext();
	const [shown, setShown] = useState(Boolean(initialShown));
	const [headerIconRevealed, setHeaderIconRevealed] = useState(scrollController == null);
	const [scrollTick, setScrollTick] = useState(0);
	const [isFastScrolling, setIsFastScrolling] = useState(false);
	const headerElRef = useRef<HTMLButtonElement | null>(null);
	const bodyElRef = useRef<HTMLDivElement | null>(null);
	const lastMetricsRef = useRef<EmojiGridMetrics | null>(null);
	const hasMountedRef = useRef(false);
	const emojiExample = emojis[0];

	const headerExampleUrl = useMemo(() => {
		if (!emojiExample || emojiExample[0] !== ':') return undefined;
		const name = normalizeCustomEmojiName(emojiExample);
		const rawUrl = customEmojisMap?.get(name)?.url ?? mfmCtx?.getLocalCustomEmojiUrl?.(name) ?? null;
		return resolveCustomEmojiRenderUrl({
			rawUrl,
			isLocal: true,
			disableShowingAnimatedImages: mfmCtx?.disableShowingAnimatedImages,
			getProxiedImageUrl: mfmCtx?.getProxiedImageUrl,
			getStaticImageUrl: mfmCtx?.getStaticImageUrl,
		});
	}, [customEmojisMap, emojiExample, mfmCtx]);

	const shouldRenderHeaderExample = Boolean(
		emojiExample
		&& (emojiExample[0] !== ':' || headerIconRevealed || isEmojiImageKnownLoaded(headerExampleUrl)),
	);

	useEffect(() => {
		if (!scrollController) {
			setHeaderIconRevealed(true);
			return;
		}
		if (hasChildSection || !emojiExample || emojiExample[0] !== ':' || headerIconRevealed || isEmojiImageKnownLoaded(headerExampleUrl)) {
			return;
		}
		const el = headerElRef.current;
		if (!el) return;
		return scrollController.observeHeader(el, () => {
			setHeaderIconRevealed(true);
		});
	}, [emojiExample, hasChildSection, headerExampleUrl, headerIconRevealed, scrollController]);

	const isVirtualized = shown && emojis.length > VIRTUAL_EMOJI_THRESHOLD;

	useEffect(() => {
		if (!isVirtualized || !scrollController) {
			setIsFastScrolling(false);
			return;
		}
		setIsFastScrolling(scrollController.isFastScrolling());
		return scrollController.subscribe(() => {
			setIsFastScrolling(scrollController.isFastScrolling());
			setScrollTick((tick) => tick + 1);
		});
	}, [isVirtualized, scrollController]);

	useEffect(() => {
		if (!hasMountedRef.current) {
			hasMountedRef.current = true;
			return;
		}
		scrollController?.notifyLayoutChanged();
	}, [emojis.length, scrollController, shown]);

	const virtualWindow = useMemo<VirtualEmojiGridWindow>(() => {
		void scrollTick;
		if (!isVirtualized) {
			return { startIndex: 0, endIndex: emojis.length, topPadPx: 0, bottomPadPx: 0, totalRows: 0 };
		}
		const bodyEl = bodyElRef.current;
		const scroller = scrollController?.getScroller() ?? null;
		const measured = bodyEl
			? measureEmojiGridMetrics(bodyEl, lastMetricsRef.current?.columns, lastMetricsRef.current?.rowHeight)
			: null;
		const firstBtn = bodyEl?.querySelector<HTMLElement>(':scope > button');
		const hasMeasuredLayout = Boolean(firstBtn && firstBtn.offsetHeight > 0);
		const metrics = (hasMeasuredLayout ? measured : null) ?? lastMetricsRef.current ?? measured ?? { columns: 7, rowHeight: 45, padTop: 8 };
		if (hasMeasuredLayout && measured) {
			lastMetricsRef.current = measured;
		}
		const bodyRect = bodyEl?.getBoundingClientRect();
		const scrollerRect = scroller?.getBoundingClientRect();
		return computeVirtualEmojiGridWindow({
			totalItems: emojis.length,
			columns: metrics.columns,
			rowHeight: metrics.rowHeight,
			padTop: metrics.padTop,
			bodyTop: bodyRect?.top ?? 0,
			scrollerTop: scrollerRect?.top ?? 0,
			scrollerHeight: scroller?.clientHeight ?? 0,
		});
	}, [emojis.length, isVirtualized, scrollController, scrollTick]);

	const visibleEmojis = isVirtualized
		? emojis.slice(virtualWindow.startIndex, virtualWindow.endIndex)
		: emojis;

	const isDisabled = useCallback((emoji: string): boolean => {
		return (disabledEmojis?.has(emoji) ?? false) || (canReactKey != null && !canReactKey(emoji));
	}, [canReactKey, disabledEmojis]);

	const computeButtonTitle = useCallback((ev: ReactPointerEvent<HTMLButtonElement> | ReactMouseEvent<HTMLButtonElement>) => {
		const elm = ev.currentTarget;
		const emoji = elm.dataset.emoji ?? '';
		elm.title = getEmojiName(emoji);
	}, []);

	const renderEmojiButton = (emoji: string, key: string, fallbackToImage: boolean) => {
		const disabled = isDisabled(emoji);
		return h('button', {
			key,
			type: 'button',
			'data-emoji': emoji,
			'aria-label': getEmojiName(emoji),
			className: cx('_button', styles.item),
			disabled,
			onPointerEnter: computeButtonTitle,
			onMouseEnter: computeButtonTitle,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				if (disabled) return;
				onChosen(emoji, ev);
			},
		},
		emoji[0] === ':'
			? h(PakkiCustomEmoji, {
				className: styles.emoji,
				name: emoji,
				normal: true,
				fallbackToImage,
				url: resolveCustomUrl(emoji, customEmojisMap),
				eager: isVirtualized,
				deferLoad: isVirtualized && isFastScrolling,
				cancelOnUnmount: isVirtualized,
			})
			: h(PakkiEmoji, {
				className: styles.emoji,
				emoji,
			}),
		);
	};

	const renderBody = (fallbackToImage: boolean) => h('div', {
		ref: bodyElRef,
		className: cx(styles.body, isVirtualized && styles.virtualized),
	},
	isVirtualized && virtualWindow.topPadPx > 0 && h('div', {
		className: styles.virtualSpacer,
		style: { gridColumn: '1 / -1', width: '100%', height: `${virtualWindow.topPadPx}px` },
	}),
	visibleEmojis.map((emoji, offset) => renderEmojiButton(emoji, `${virtualWindow.startIndex + offset}:${emoji}`, fallbackToImage)),
	isVirtualized && h('div', {
		className: styles.virtualSpacer,
		style: { gridColumn: '1 / -1', width: '100%', height: `${virtualWindow.bottomPadPx}px` },
	}),
	);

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
		h('button', { ...toggleProps, ref: headerElRef },
		h('i', {
			className: cx('toggle ti-fw', shown ? 'ti ti-chevron-down' : 'ti ti-chevron-up'),
		}),
		emojiExample && h('span', { className: styles.emojiExample },
			emojiExample[0] === ':'
				? (shouldRenderHeaderExample
					? h(PakkiCustomEmoji, {
						className: styles.emoji,
						name: emojiExample,
						normal: true,
						fallbackToImage: true,
						url: resolveCustomUrl(emojiExample, customEmojisMap),
					})
					: h('span', { className: styles.emojiExamplePlaceholder, 'aria-hidden': true }))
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
		shown && renderBody(true),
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
			canReactKey,
			hasChildSection: child.children.length !== 0,
			customEmojiTree: child.children,
			customEmojisMap,
			getCategoryEmojiNames,
			depth: depth + 1,
			onChosen,
		}, child.value || pakkiI18n.ts.other)),
	),
	shown && renderBody(true),
	);
}
