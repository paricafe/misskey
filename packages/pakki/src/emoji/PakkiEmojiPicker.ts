/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from 'react';
import { DEFAULT_EMOJIS } from '@@/js/const.js';
import {
	VIRTUAL_EMOJI_THRESHOLD,
	computeVirtualEmojiGridWindow,
	computeVirtualHorizontalStripWindow,
	createEmojiPickerScrollController,
	measureEmojiGridMetrics,
} from '@@/js/emoji-picker-viewport.js';
import type { EmojiGridMetrics, VirtualEmojiGridWindow } from '@@/js/emoji-picker-viewport.js';
import { emojiCharByCategory, emojilist, getEmojiName, unicodeEmojiCategories } from '@@/js/emojilist.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiTouchClick, playPakkiHaptic } from '../core/pakki-haptics.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../mfm/PakkiMfmEmojiNodes.js';
import { PakkiTooltip } from '../overlays/PakkiTooltip.js';
import { cx, h } from '../shell/h.js';
import { PakkiEmojiPickerSection, PakkiEmojiScrollContext } from './PakkiEmojiPickerSection.js';
import {
	buildPakkiCustomEmojiCatalog,
	buildPakkiRandomEmojiPool,
	checkPakkiReactionPermissions,
	createPakkiRandomEmojiDeck,
	getPakkiEmojiDef,
	getPakkiEmojiKey,
	readPersistedPakkiRecentlyUsedEmojis,
	recordPakkiRecentlyUsedEmoji,
	resolvePakkiExactPick,
	searchPakkiEmojis,
	usePakkiEmojiPickerRuntime,
} from './emoji-catalog.js';
import type { PakkiRandomEmojiEntry, PakkiRandomPickerEmoji } from './emoji-catalog.js';
import type { StagingEmojiDeck } from '@@/js/random-emoji-staging.js';
import { pakkiPlayRippleEffect } from './emoji-picker-controller.js';
import {
	acquirePakkiInitialRandomBatch,
	ensurePakkiPickerSessionOpen,
	getPakkiEmojiListVersion,
	notifyPakkiPickerClosed,
} from './pakki-emoji-warmup.js';
import styles from './pakki-emoji-picker.module.scss';
import type { PakkiViewportMode } from '../core/types.js';
import type { UnicodeEmojiDef } from '@@/js/emojilist.js';
import type * as Misskey from 'misskey-js';
import type {
	CSSProperties,
	ClipboardEvent as ReactClipboardEvent,
	KeyboardEvent as ReactKeyboardEvent,
	MouseEvent as ReactMouseEvent,
	PointerEvent as ReactPointerEvent,
} from 'react';

export type PakkiEmojiPickerHandle = {
	focus: () => void;
	reset: () => void;
};

export type PakkiEmojiPickerProps = {
	showPinned?: boolean;
	inNoteDrawer?: boolean;
	pinnedEmojis?: readonly string[];
	maxHeight?: number;
	asDrawer?: boolean;
	asWindow?: boolean;
	asReactionPicker?: boolean;
	targetNote?: Misskey.entities.Note | null;
	className?: string;
	style?: CSSProperties;
	onChosen?: (emoji: string) => void;
	isClosing?: () => boolean;
	onEsc?: () => void;
};

export const INITIAL_CUSTOM_CATEGORY_RENDER_BUDGET = 16;
const EMPTY_EMOJI_LIST: string[] = [];
const APPEND_RANDOM_BATCH = 24;
const MAX_RANDOM_APPEND_BATCH = 48;
const RANDOM_VISIBLE_PRIORITY_COUNT = 8;
const RANDOM_LOOKAHEAD_MIN_PX = 720;
const RANDOM_LOOKAHEAD_VIEWPORTS = 2.75;
const MAX_RANDOM_SESSION_ITEMS = 1200;

function computeRandomLookaheadCount(sl: number, cw: number, sw: number, currentCount: number): number {
	if (cw <= 0 || sw <= 0) return 0;
	const lookaheadPx = Math.max(RANDOM_LOOKAHEAD_MIN_PX, cw * RANDOM_LOOKAHEAD_VIEWPORTS);
	const remainingPx = sw - (sl + cw);
	if (remainingPx >= lookaheadPx) return 0;
	const estItemWidth = Math.max(32, sw / Math.max(1, currentCount));
	const deficitItems = Math.ceil((lookaheadPx - remainingPx) / estItemWidth);
	return Math.min(MAX_RANDOM_APPEND_BATCH, Math.max(APPEND_RANDOM_BATCH, deficitItems + 8));
}

function isMobileOrTouchEnvironment(viewport?: PakkiViewportMode): boolean {
	if (viewport === 'mobile') return true;
	if (typeof window === 'undefined') return false;
	if (window.matchMedia?.('(pointer: coarse)')?.matches) return true;
	if ('ontouchstart' in window && (window.navigator?.maxTouchPoints ?? 0) > 0) return true;
	const ua = window.navigator?.userAgent?.toLowerCase() ?? '';
	return /mobile|iphone|ipad|android/.test(ua);
}

function resolveCustomEmojiUrl(
	emoji: string | Misskey.entities.EmojiSimple | UnicodeEmojiDef,
	customEmojisMap: ReadonlyMap<string, Misskey.entities.EmojiSimple>,
): string | undefined {
	if (typeof emoji === 'string') {
		return customEmojisMap.get(emoji.replaceAll(':', ''))?.url;
	}
	if ('url' in emoji) {
		return emoji.url;
	}
	return undefined;
}

export const PakkiEmojiPicker = forwardRef<PakkiEmojiPickerHandle, PakkiEmojiPickerProps>(({
	showPinned = true,
	inNoteDrawer = false,
	pinnedEmojis: pinnedEmojisProp,
	maxHeight,
	asDrawer = false,
	asWindow = false,
	asReactionPicker = false,
	targetNote = null,
	className,
	style,
	onChosen,
	isClosing,
	onEsc,
}, ref) => {
	const runtime = usePakkiEmojiPickerRuntime();
	const snapshot = useOptionalPakkiSnapshot();
	const bridge = useOptionalPakkiBridge();

	const searchElRef = useRef<HTMLInputElement | null>(null);
	const emojisElRef = useRef<HTMLDivElement | null>(null);
	const randomTrackElRef = useRef<HTMLDivElement | null>(null);
	const searchCustomBodyElRef = useRef<HTMLDivElement | null>(null);
	const searchUnicodeBodyElRef = useRef<HTMLDivElement | null>(null);
	const lastCustomSearchMetricsRef = useRef<EmojiGridMetrics | null>(null);
	const lastUnicodeSearchMetricsRef = useRef<EmojiGridMetrics | null>(null);
	const randomScrollRafRef = useRef<number | null>(null);
	const configBtnRef = useRef<HTMLButtonElement | null>(null);
	const settingsTipTimerRef = useRef<number | null>(null);

	const [scrollController] = useState(() => createEmojiPickerScrollController());
	const [isFastScrolling, setIsFastScrolling] = useState(false);
	const [scrollTick, setScrollTick] = useState(0);

	const [inputValue, setInputValue] = useState('');
	const [tab, setTab] = useState<'index' | 'custom' | 'unicode' | 'tags'>('index');
	const [settingsTipRendered, setSettingsTipRendered] = useState(false);
	const [settingsTipShowing, setSettingsTipShowing] = useState(false);
	const [randomFadeLeft, setRandomFadeLeft] = useState(0);
	const [randomCanScrollPrev, setRandomCanScrollPrev] = useState(false);
	const [randomScrollLeft, setRandomScrollLeft] = useState(0);
	const [randomViewportWidth, setRandomViewportWidth] = useState(0);
	const [randomItemStridePx, setRandomItemStridePx] = useState(36);

	useEffect(() => {
		scrollController.setActive(true);
		scrollController.attachScroller(emojisElRef.current);
		const unsubscribe = scrollController.subscribe(() => {
			setIsFastScrolling(scrollController.isFastScrolling());
			setScrollTick((tick) => tick + 1);
		});
		return () => {
			unsubscribe();
			scrollController.attachScroller(null);
			scrollController.setActive(false);
		};
	}, [scrollController]);

	const q = inputValue.trim();

	const size = runtime.emojiPickerScale ?? 2;
	const width = runtime.emojiPickerWidth ?? 2;
	const height = runtime.emojiPickerHeight ?? 4;
	const showRandomSection = runtime.emojiPickerShowRandom ?? true;
	const animationEnabled = (runtime.animation ?? snapshot?.animation ?? true) && shouldAnimatePakki();
	const enableHapticFeedback = runtime.enableHapticFeedback ?? true;

	const pinned = useMemo(() => {
		if (pinnedEmojisProp !== undefined) return pinnedEmojisProp;
		if (asReactionPicker) return runtime.pinnedEmojisForReaction ?? DEFAULT_EMOJIS;
		return runtime.pinnedEmojisForMain ?? DEFAULT_EMOJIS;
	}, [asReactionPicker, pinnedEmojisProp, runtime.pinnedEmojisForMain, runtime.pinnedEmojisForReaction]);

	const persistedRecentFallback = useMemo(
		() => (runtime.recentlyUsedEmojis === undefined ? readPersistedPakkiRecentlyUsedEmojis() : EMPTY_EMOJI_LIST),
		[runtime.recentlyUsedEmojis],
	);
	const recentlyUsedEmojis = runtime.recentlyUsedEmojis ?? persistedRecentFallback;
	const [showDefaults] = useState(() => inNoteDrawer && showPinned && pinned.length === 0 && recentlyUsedEmojis.length === 0);

	const customEmojiCatalog = useMemo(
		() => buildPakkiCustomEmojiCatalog(runtime.customEmojis),
		[runtime.customEmojis],
	);
	const allCustomFolders = customEmojiCatalog.customEmojiFolderRoot.children;
	const needsProgressiveCustomReveal = allCustomFolders.length > INITIAL_CUSTOM_CATEGORY_RENDER_BUDGET;
	const [revealedFolderSource, setRevealedFolderSource] = useState<typeof allCustomFolders | null>(() => (
		needsProgressiveCustomReveal ? null : allCustomFolders
	));
	const showAllCustomCategories = !needsProgressiveCustomReveal || revealedFolderSource === allCustomFolders || tab === 'custom';

	useEffect(() => {
		if (showAllCustomCategories) return;
		if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
			const rafId = window.requestAnimationFrame(() => {
				setRevealedFolderSource(allCustomFolders);
			});
			return () => window.cancelAnimationFrame(rafId);
		}
		const timerId = globalThis.setTimeout(() => {
			setRevealedFolderSource(allCustomFolders);
		}, 0);
		return () => globalThis.clearTimeout(timerId);
	}, [allCustomFolders, showAllCustomCategories]);

	const handleEmojisScroll = useCallback(() => {
		if (!showAllCustomCategories) {
			setRevealedFolderSource(allCustomFolders);
		}
	}, [allCustomFolders, showAllCustomCategories]);

	const visibleCustomFolders = showAllCustomCategories
		? allCustomFolders
		: allCustomFolders.slice(0, INITIAL_CUSTOM_CATEGORY_RENDER_BUDGET);

	const canReact = useCallback((emoji: Misskey.entities.EmojiSimple | UnicodeEmojiDef | string): boolean => {
		return !targetNote || checkPakkiReactionPermissions(runtime.currentUser, targetNote, emoji);
	}, [runtime.currentUser, targetNote]);

	const sessionTokenRef = useRef<number | null>(null);
	const poolVersion = `${getPakkiEmojiListVersion(runtime.customEmojis)}:${(runtime.mutingEmojis ?? EMPTY_EMOJI_LIST).join('\0')}`;

	const [{ deck: randomDeck, usingCustomPool: randomUsingCustomPool, items: randomEmojis }, setRandomState] = useState<{
		deck: StagingEmojiDeck<PakkiRandomPickerEmoji>;
		usingCustomPool: boolean;
		items: PakkiRandomEmojiEntry[];
	}>(() => {
		sessionTokenRef.current = ensurePakkiPickerSessionOpen();
		if (!showRandomSection) {
			return acquirePakkiInitialRandomBatch<PakkiRandomPickerEmoji>({
				showRandom: false,
				targetNoteId: targetNote?.id ?? null,
				poolVersion,
				fullPool: [],
				isUnicodeItem: (emoji) => 'char' in emoji,
				createDeck: (items) => createPakkiRandomEmojiDeck(items),
			});
		}
		return acquirePakkiInitialRandomBatch<PakkiRandomPickerEmoji>({
			showRandom: true,
			targetNoteId: targetNote?.id ?? null,
			poolVersion,
			fullPool: () => buildPakkiRandomEmojiPool({
				customEmojis: runtime.customEmojis,
				unicodeEmojis: emojilist,
				mutingEmojis: runtime.mutingEmojis,
				canReact: (emoji) => !targetNote || checkPakkiReactionPermissions(runtime.currentUser, targetNote, emoji),
			}),
			isUnicodeItem: (emoji) => 'char' in emoji,
			createDeck: (items) => createPakkiRandomEmojiDeck(items),
		});
	});

	const resetRandomEmojis = useCallback(() => {
		if (randomScrollRafRef.current != null && typeof window !== 'undefined') {
			window.cancelAnimationFrame(randomScrollRafRef.current);
			randomScrollRafRef.current = null;
		}
		setRandomFadeLeft(0);
		setRandomCanScrollPrev(false);
		setRandomScrollLeft(0);
		if (randomTrackElRef.current) {
			randomTrackElRef.current.scrollLeft = 0;
			setRandomViewportWidth(randomTrackElRef.current.clientWidth);
		}
		if (!showRandomSection) {
			setRandomState(acquirePakkiInitialRandomBatch<PakkiRandomPickerEmoji>({
				showRandom: false,
				targetNoteId: targetNote?.id ?? null,
				poolVersion,
				fullPool: [],
				isUnicodeItem: (emoji) => 'char' in emoji,
				createDeck: (items) => createPakkiRandomEmojiDeck(items),
			}));
			return;
		}
		setRandomState(acquirePakkiInitialRandomBatch<PakkiRandomPickerEmoji>({
			showRandom: true,
			targetNoteId: targetNote?.id ?? null,
			poolVersion,
			fullPool: () => buildPakkiRandomEmojiPool({
				customEmojis: runtime.customEmojis,
				unicodeEmojis: emojilist,
				mutingEmojis: runtime.mutingEmojis,
				canReact,
			}),
			isUnicodeItem: (emoji) => 'char' in emoji,
			createDeck: (items) => createPakkiRandomEmojiDeck(items),
		}));
	}, [canReact, poolVersion, runtime.customEmojis, runtime.mutingEmojis, showRandomSection, targetNote?.id]);

	const appendRandomEmojis = useCallback((count = APPEND_RANDOM_BATCH) => {
		if (!showRandomSection || randomEmojis.length >= MAX_RANDOM_SESSION_ITEMS) return;
		const budget = Math.min(count, MAX_RANDOM_SESSION_ITEMS - randomEmojis.length);
		const more = randomDeck.draw(budget);
		if (more.length === 0) return;
		setRandomState((prev) => ({
			...prev,
			items: [...prev.items, ...more],
		}));
	}, [randomDeck, randomEmojis.length, showRandomSection]);

	const syncRandomTrackScrollState = useCallback(() => {
		randomScrollRafRef.current = null;
		const track = randomTrackElRef.current;
		if (!track) return;
		const sl = track.scrollLeft;
		const cw = track.clientWidth;
		const sw = track.scrollWidth;
		const sampleItem = track.querySelector<HTMLElement>(`.${styles.randomItem}`);
		if (sampleItem && sampleItem.offsetWidth > 0) {
			setRandomItemStridePx(sampleItem.offsetWidth);
		}
		setRandomScrollLeft(sl);
		setRandomViewportWidth(cw);
		setRandomFadeLeft(Math.round(Math.min(1, sl / 26) * 30));
		setRandomCanScrollPrev(sl > 6);
		const needed = computeRandomLookaheadCount(sl, cw, sw, randomEmojis.length);
		if (needed > 0) {
			appendRandomEmojis(needed);
		}
	}, [appendRandomEmojis, randomEmojis.length]);

	const randomStripWindow = useMemo(() => computeVirtualHorizontalStripWindow({
		itemCount: randomEmojis.length,
		itemStridePx: randomItemStridePx,
		scrollLeft: randomScrollLeft,
		viewportWidth: randomViewportWidth,
		overscan: 8,
	}), [randomEmojis.length, randomItemStridePx, randomScrollLeft, randomViewportWidth]);

	const handleRandomTrackScroll = useCallback(() => {
		if (randomScrollRafRef.current != null || typeof window === 'undefined') return;
		randomScrollRafRef.current = window.requestAnimationFrame(syncRandomTrackScrollState);
	}, [syncRandomTrackScrollState]);

	const handleRandomItemFocus = useCallback((idx: number) => {
		if (idx >= randomEmojis.length - 12) {
			appendRandomEmojis();
		}
	}, [appendRandomEmojis, randomEmojis.length]);

	const scrollRandomTrack = useCallback((direction: -1 | 1) => {
		const track = randomTrackElRef.current;
		if (!track) return;
		const cw = track.clientWidth;
		const step = Math.max(120, Math.round(cw * 0.65));
		if (direction > 0) {
			const needed = computeRandomLookaheadCount(track.scrollLeft + step, cw, track.scrollWidth, randomEmojis.length);
			if (needed > 0) {
				appendRandomEmojis(needed);
			}
		}
		const smooth = animationEnabled && !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
		const delta = direction * step;
		if (typeof track.scrollBy === 'function') {
			track.scrollBy({ left: delta, behavior: smooth ? 'smooth' : 'auto' });
		} else {
			track.scrollLeft += delta;
			syncRandomTrackScrollState();
		}
	}, [animationEnabled, appendRandomEmojis, syncRandomTrackScrollState]);

	const resetKey = `${showRandomSection ? 1 : 0}:${targetNote?.id ?? ''}`;
	const prevResetKeyRef = useRef(resetKey);
	useEffect(() => {
		if (prevResetKeyRef.current !== resetKey) {
			prevResetKeyRef.current = resetKey;
			resetRandomEmojis();
		}
	}, [resetKey, resetRandomEmojis]);

	const requestedEmojiCatalogRef = useRef(false);
	useEffect(() => {
		if (runtime.customEmojis.length === 0 && !requestedEmojiCatalogRef.current) {
			requestedEmojiCatalogRef.current = true;
			void runtime.ensureCustomEmojis?.();
		}
	}, [runtime.customEmojis.length, runtime.ensureCustomEmojis]);

	useEffect(() => {
		if (showRandomSection && !randomUsingCustomPool && runtime.customEmojis.length > 0 && randomFadeLeft === 0) {
			const pool = buildPakkiRandomEmojiPool({
				customEmojis: runtime.customEmojis,
				unicodeEmojis: emojilist,
				mutingEmojis: runtime.mutingEmojis,
				canReact,
			});
			if (pool.length > 0 && !('char' in pool[0]!)) {
				resetRandomEmojis();
			}
		}
	}, [canReact, randomFadeLeft, randomUsingCustomPool, resetRandomEmojis, runtime.customEmojis, runtime.mutingEmojis, showRandomSection]);

	useEffect(() => {
		const track = randomTrackElRef.current;
		if (!track) return;
		const onWheel = (ev: WheelEvent) => {
			if (ev.ctrlKey || ev.metaKey) return;
			if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
				ev.preventDefault();
				track.scrollLeft += ev.deltaY;
				handleRandomTrackScroll();
			}
		};
		track.addEventListener('wheel', onWheel, { passive: false });
		return () => {
			track.removeEventListener('wheel', onWheel);
		};
	}, [handleRandomTrackScroll, randomEmojis.length, showRandomSection, tab]);

	const canReactEmojiKey = useCallback((emojiKey: string): boolean => {
		return !targetNote || canReact(getPakkiEmojiDef(emojiKey, customEmojiCatalog.customEmojisMap));
	}, [canReact, customEmojiCatalog.customEmojisMap, targetNote]);

	const recentlyUsedEmojisDef = useMemo(
		() => recentlyUsedEmojis.map((emoji) => getPakkiEmojiDef(emoji, customEmojiCatalog.customEmojisMap)),
		[customEmojiCatalog.customEmojisMap, recentlyUsedEmojis],
	);

	const pinnedEmojisDef = useMemo(
		() => (showDefaults ? DEFAULT_EMOJIS : pinned).map((emoji) => getPakkiEmojiDef(emoji, customEmojiCatalog.customEmojisMap)),
		[customEmojiCatalog.customEmojisMap, pinned, showDefaults],
	);

	const hasWorkerSupport = typeof Worker === 'function';
	const syncSearchResult = useMemo(() => {
		if (hasWorkerSupport || q === '') {
			return { custom: [] as Misskey.entities.EmojiSimple[], unicode: [] as UnicodeEmojiDef[] };
		}
		return searchPakkiEmojis(q, {
			customEmojis: runtime.customEmojis,
			customEmojisMap: customEmojiCatalog.customEmojisMap,
			additionalUnicodeEmojiIndexes: runtime.additionalUnicodeEmojiIndexes,
		});
	}, [customEmojiCatalog.customEmojisMap, hasWorkerSupport, q, runtime.additionalUnicodeEmojiIndexes, runtime.customEmojis]);

	const currentExtraIndexes = useMemo(
		() => Object.values(runtime.additionalUnicodeEmojiIndexes ?? {}),
		[runtime.additionalUnicodeEmojiIndexes],
	);
	const rawNormalizedQ = q.replace(/:/g, '');
	const normalizedQ = rawNormalizedQ.toLowerCase();

	const [workerSearchState, setWorkerSearchState] = useState<{
		custom: Misskey.entities.EmojiSimple[];
		unicode: UnicodeEmojiDef[];
		query: string;
		customRef: readonly Misskey.entities.EmojiSimple[] | null;
		extraRef: readonly Record<string, readonly string[]>[];
	}>({ custom: [], unicode: [], query: '', customRef: null, extraRef: [] });
	const searchRequestTokenRef = useRef(0);

	useEffect(() => {
		if (!hasWorkerSupport) return;
		if (normalizedQ === '') {
			searchRequestTokenRef.current += 1;
			setWorkerSearchState((prev) => (prev.custom.length === 0 && prev.unicode.length === 0 && prev.query === ''
				? prev
				: { custom: [], unicode: [], query: '', customRef: null, extraRef: [] }));
			return;
		}
		const reqToken = ++searchRequestTokenRef.current;
		const currentCustom = runtime.customEmojis;
		const customVersion = getPakkiEmojiListVersion(currentCustom);
		const timer = typeof window !== 'undefined'
			? window.setTimeout(() => {
				void getSharedOffthreadComputeClient().searchEmojis({
					query: rawNormalizedQ,
					max: 100,
					customVersion,
					customEmojis: currentCustom,
					unicodeBase: emojilist,
					additionalUnicodeIndexes: currentExtraIndexes,
				}).then((res) => {
					if (!res || reqToken !== searchRequestTokenRef.current) return;
					const customOut: Misskey.entities.EmojiSimple[] = [];
					for (let i = 0; i < res.customIndices.length; i++) {
						const emoji = currentCustom[res.customIndices[i]!];
						if (emoji) customOut.push(emoji);
					}
					const unicodeOut: UnicodeEmojiDef[] = [];
					for (let i = 0; i < res.unicodeIndices.length; i++) {
						const emoji = emojilist[res.unicodeIndices[i]!];
						if (emoji) unicodeOut.push(emoji);
					}
					setWorkerSearchState({
						custom: customOut,
						unicode: unicodeOut,
						query: rawNormalizedQ,
						customRef: currentCustom,
						extraRef: currentExtraIndexes,
					});
				});
			}, 40)
			: null;
		return () => {
			searchRequestTokenRef.current += 1;
			if (timer !== null && typeof window !== 'undefined') {
				window.clearTimeout(timer);
			}
		};
	}, [currentExtraIndexes, hasWorkerSupport, normalizedQ, rawNormalizedQ, runtime.customEmojis]);

	const isWorkerResultFresh = workerSearchState.query === rawNormalizedQ
		&& workerSearchState.customRef === runtime.customEmojis
		&& workerSearchState.extraRef === currentExtraIndexes;
	const searchResultCustom = hasWorkerSupport
		? (isWorkerResultFresh ? workerSearchState.custom : [])
		: syncSearchResult.custom;
	const searchResultUnicode = hasWorkerSupport
		? (isWorkerResultFresh ? workerSearchState.unicode : [])
		: syncSearchResult.unicode;
	const completedSearchQuery = hasWorkerSupport
		? (isWorkerResultFresh ? workerSearchState.query : '')
		: rawNormalizedQ;

	const isCustomSearchVirtualized = searchResultCustom.length > VIRTUAL_EMOJI_THRESHOLD;
	const isUnicodeSearchVirtualized = searchResultUnicode.length > VIRTUAL_EMOJI_THRESHOLD;

	useEffect(() => {
		if (isCustomSearchVirtualized || isUnicodeSearchVirtualized) {
			setScrollTick((tick) => tick + 1);
		}
	}, [isCustomSearchVirtualized, isUnicodeSearchVirtualized, searchResultCustom.length, searchResultUnicode.length]);

	const customSearchWindow = useMemo<VirtualEmojiGridWindow>(() => {
		void scrollTick;
		if (!isCustomSearchVirtualized) {
			return { startIndex: 0, endIndex: searchResultCustom.length, topPadPx: 0, bottomPadPx: 0, totalRows: 0 };
		}
		const bodyEl = searchCustomBodyElRef.current;
		const scroller = scrollController.getScroller();
		const measured = bodyEl
			? measureEmojiGridMetrics(bodyEl, lastCustomSearchMetricsRef.current?.columns, lastCustomSearchMetricsRef.current?.rowHeight)
			: null;
		const firstBtn = bodyEl?.querySelector<HTMLElement>(':scope > button');
		const hasMeasured = Boolean(firstBtn && firstBtn.offsetHeight > 0);
		const metrics = (hasMeasured ? measured : null) ?? lastCustomSearchMetricsRef.current ?? measured ?? { columns: 7, rowHeight: 45, padTop: 8 };
		if (hasMeasured && measured) {
			lastCustomSearchMetricsRef.current = measured;
		}
		const bodyRect = bodyEl?.getBoundingClientRect();
		const scrollerRect = scroller?.getBoundingClientRect();
		return computeVirtualEmojiGridWindow({
			totalItems: searchResultCustom.length,
			columns: metrics.columns,
			rowHeight: metrics.rowHeight,
			padTop: metrics.padTop,
			bodyTop: bodyRect?.top ?? 0,
			scrollerTop: scrollerRect?.top ?? 0,
			scrollerHeight: scroller?.clientHeight ?? 0,
		});
	}, [isCustomSearchVirtualized, scrollController, scrollTick, searchResultCustom.length]);

	const unicodeSearchWindow = useMemo<VirtualEmojiGridWindow>(() => {
		void scrollTick;
		if (!isUnicodeSearchVirtualized) {
			return { startIndex: 0, endIndex: searchResultUnicode.length, topPadPx: 0, bottomPadPx: 0, totalRows: 0 };
		}
		const bodyEl = searchUnicodeBodyElRef.current;
		const scroller = scrollController.getScroller();
		const measured = bodyEl
			? measureEmojiGridMetrics(bodyEl, lastUnicodeSearchMetricsRef.current?.columns, lastUnicodeSearchMetricsRef.current?.rowHeight)
			: null;
		const firstBtn = bodyEl?.querySelector<HTMLElement>(':scope > button');
		const hasMeasured = Boolean(firstBtn && firstBtn.offsetHeight > 0);
		const metrics = (hasMeasured ? measured : null) ?? lastUnicodeSearchMetricsRef.current ?? measured ?? { columns: 7, rowHeight: 45, padTop: 8 };
		if (hasMeasured && measured) {
			lastUnicodeSearchMetricsRef.current = measured;
		}
		const bodyRect = bodyEl?.getBoundingClientRect();
		const scrollerRect = scroller?.getBoundingClientRect();
		return computeVirtualEmojiGridWindow({
			totalItems: searchResultUnicode.length,
			columns: metrics.columns,
			rowHeight: metrics.rowHeight,
			padTop: metrics.padTop,
			bodyTop: bodyRect?.top ?? 0,
			scrollerTop: scrollerRect?.top ?? 0,
			scrollerHeight: scroller?.clientHeight ?? 0,
		});
	}, [isUnicodeSearchVirtualized, scrollController, scrollTick, searchResultUnicode.length]);

	const visibleSearchResultCustom = isCustomSearchVirtualized
		? searchResultCustom.slice(customSearchWindow.startIndex, customSearchWindow.endIndex)
		: searchResultCustom;
	const visibleSearchResultUnicode = isUnicodeSearchVirtualized
		? searchResultUnicode.slice(unicodeSearchWindow.startIndex, unicodeSearchWindow.endIndex)
		: searchResultUnicode;

	useEffect(() => {
		if (emojisElRef.current) {
			emojisElRef.current.scrollTop = 0;
		}
		scrollController.reset();
	}, [q, scrollController]);

	const focus = useCallback(() => {
		if (!isMobileOrTouchEnvironment(snapshot?.viewport)) {
			searchElRef.current?.focus({ preventScroll: true });
		}
	}, [snapshot?.viewport]);

	const reset = useCallback(() => {
		if (emojisElRef.current) {
			emojisElRef.current.scrollTop = 0;
		}
		scrollController.reset();
		setInputValue('');
		resetRandomEmojis();
	}, [resetRandomEmojis, scrollController]);

	useImperativeHandle(ref, () => ({
		focus,
		reset,
	}), [focus, reset]);

	useEffect(() => {
		focus();
	}, [focus]);

	useEffect(() => {
		sessionTokenRef.current = ensurePakkiPickerSessionOpen();
		return () => {
			if (settingsTipTimerRef.current != null && typeof window !== 'undefined') {
				window.clearTimeout(settingsTipTimerRef.current);
				settingsTipTimerRef.current = null;
			}
			if (randomScrollRafRef.current != null && typeof window !== 'undefined') {
				window.cancelAnimationFrame(randomScrollRafRef.current);
				randomScrollRafRef.current = null;
			}
			if (sessionTokenRef.current != null) {
				notifyPakkiPickerClosed({ superseded: false, sessionToken: sessionTokenRef.current });
				sessionTokenRef.current = null;
			}
		};
	}, []);

	const getCategoryEmojiNames = useCallback((category: string): readonly string[] => {
		return customEmojiCatalog.customEmojiNamesByCategory.get(category) ?? EMPTY_EMOJI_LIST;
	}, [customEmojiCatalog.customEmojiNamesByCategory]);

	const computeButtonTitle = useCallback((ev: ReactPointerEvent<HTMLButtonElement> | ReactMouseEvent<HTMLButtonElement>) => {
		const elm = ev.currentTarget;
		const emoji = elm.dataset.emoji ?? '';
		elm.title = getEmojiName(emoji);
	}, []);

	const chosen = useCallback((
		emoji: string | Misskey.entities.EmojiSimple | UnicodeEmojiDef,
		ev?: ReactMouseEvent<HTMLElement>,
	) => {
		if (isClosing?.() || !canReact(emoji)) return;

		const el = ev ? ((ev.currentTarget ?? ev.target) as HTMLElement | null | undefined) : null;
		if (el && animationEnabled) {
			const rect = el.getBoundingClientRect();
			const x = rect.left + ((el.offsetWidth || rect.width) / 2);
			const y = rect.top + ((el.offsetHeight || rect.height) / 2);
			pakkiPlayRippleEffect(x, y);
		}

		const key = getPakkiEmojiKey(emoji);
		if (ev && isPakkiTouchClick(ev.nativeEvent)) {
			playPakkiHaptic('confirm', enableHapticFeedback);
		}
		onChosen?.(key);

		if (!pinned.includes(key)) {
			recordPakkiRecentlyUsedEmoji(key, pinned, runtime);
		}
	}, [animationEnabled, canReact, enableHapticFeedback, isClosing, onChosen, pinned, runtime]);

	const done = useCallback((query?: string): boolean => {
		const effectiveQuery = query ?? q;
		if (typeof effectiveQuery !== 'string' || effectiveQuery === '') return false;
		const rawEffective = effectiveQuery.replace(/:/g, '');
		const allowCompleted = query === undefined && completedSearchQuery === rawEffective;

		let picked = resolvePakkiExactPick(
			effectiveQuery,
			allowCompleted ? searchResultCustom : [],
			allowCompleted ? searchResultUnicode : [],
			customEmojiCatalog.customEmojisMap,
		);
		if (!picked && query === undefined && !allowCompleted) {
			const fallback = searchPakkiEmojis(effectiveQuery, {
				customEmojis: runtime.customEmojis,
				customEmojisMap: customEmojiCatalog.customEmojisMap,
				additionalUnicodeEmojiIndexes: runtime.additionalUnicodeEmojiIndexes,
				max: 1,
			});
			picked = fallback.custom[0] ?? fallback.unicode[0] ?? null;
		}
		if (!picked || !canReact(picked)) return false;

		chosen(picked);
		return true;
	}, [canReact, chosen, completedSearchQuery, customEmojiCatalog.customEmojisMap, q, runtime.additionalUnicodeEmojiIndexes, runtime.customEmojis, searchResultCustom, searchResultUnicode]);

	const handlePaste = useCallback((ev: ReactClipboardEvent<HTMLInputElement>) => {
		ev.stopPropagation();
		const pasted = ev.clipboardData?.getData('text') ?? '';
		if (done(pasted)) {
			ev.preventDefault();
		}
	}, [done]);

	const handleKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLInputElement>) => {
		if (ev.nativeEvent.isComposing || ev.key === 'Process' || ev.keyCode === 229) return;
		if (ev.key === 'Enter') {
			ev.preventDefault();
			ev.stopPropagation();
			done();
		}
		if (ev.key === 'Escape') {
			ev.preventDefault();
			ev.stopPropagation();
			onEsc?.();
		}
	}, [done, onEsc]);

	const closeSettingsTooltip = useCallback(() => {
		if (settingsTipTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(settingsTipTimerRef.current);
			settingsTipTimerRef.current = null;
		}
		setSettingsTipShowing(false);
	}, []);

	const openSettingsTooltip = useCallback(() => {
		if (typeof window === 'undefined') return;
		if (settingsTipTimerRef.current != null) {
			window.clearTimeout(settingsTipTimerRef.current);
		}
		settingsTipTimerRef.current = window.setTimeout(() => {
			settingsTipTimerRef.current = null;
			setSettingsTipRendered(true);
			setSettingsTipShowing(true);
		}, 100);
	}, []);

	const handleSettings = useCallback(() => {
		closeSettingsTooltip();
		onEsc?.();
		if (runtime.onNavigateSettings) {
			runtime.onNavigateSettings('/settings/emoji-palette');
		} else {
			bridge?.actions.navigate('/settings/emoji-palette');
		}
	}, [bridge, closeSettingsTooltip, onEsc, runtime]);

	const renderEmojiGlyph = (
		emoji: string | Misskey.entities.EmojiSimple | UnicodeEmojiDef,
		normal: boolean,
		fallbackToImage: boolean,
		preloadOpts?: { eager?: boolean; deferLoad?: boolean; fetchPriority?: 'high' | 'low' },
	) => {
		const key = getPakkiEmojiKey(emoji);
		const isCustom = typeof emoji === 'string' ? emoji.includes(':') : !('char' in emoji);
		if (isCustom) {
			return h(PakkiCustomEmoji, {
				className: styles.emoji,
				name: key,
				normal,
				fallbackToImage,
				eager: preloadOpts?.eager,
				deferLoad: preloadOpts?.deferLoad,
				fetchPriority: preloadOpts?.fetchPriority,
				url: resolveCustomEmojiUrl(emoji, customEmojiCatalog.customEmojisMap),
			});
		}
		return h(PakkiEmoji, {
			className: styles.emoji,
			emoji: key,
			noStyle: false,
			eager: preloadOpts?.eager,
			fetchPriority: preloadOpts?.fetchPriority,
		});
	};

	const sizeClass = styles[`s${size}`];
	const widthClass = styles[`w${width}`];
	const heightClass = styles[`h${height}`];

	const rootStyle: CSSProperties = {
		...style,
		...(maxHeight ? { maxHeight: `${maxHeight}px` } : undefined),
	};

	return h(PakkiEmojiScrollContext.Provider, { value: scrollController },
	h('div', {
		className: cx(
			styles.omfetrab,
			sizeClass,
			widthClass,
			heightClass,
			asDrawer && styles.asDrawer,
			inNoteDrawer && styles.notePicker,
			asWindow && styles.asWindow,
			className,
		),
		style: rootStyle,
	},
	inNoteDrawer && h('i', { className: cx('ti ti-search', styles.noteSearchIcon), 'aria-hidden': true }),
	h('input', {
		ref: searchElRef,
		value: inputValue,
		className: cx(styles.search, q !== '' && styles.filled),
		'data-prevent-emoji-insert': '',
		placeholder: pakkiI18n.ts.search,
		'aria-label': pakkiI18n.ts.search,
		type: 'search',
		autoCapitalize: 'off',
		onChange: (ev) => setInputValue(ev.target.value),
		onPaste: handlePaste,
		onKeyDown: handleKeyDown,
	}),
	h('div', {
		ref: emojisElRef,
		className: styles.emojis,
		tabIndex: -1,
		onScroll: handleEmojisScroll,
	},
	h('section', { className: cx(styles.section, styles.result) },
		searchResultCustom.length > 0 && h('div', {
			ref: searchCustomBodyElRef,
			className: cx(styles.body, isCustomSearchVirtualized && styles.virtualized),
		},
			isCustomSearchVirtualized && customSearchWindow.topPadPx > 0 && h('div', {
				className: styles.virtualSpacer,
				style: { gridColumn: '1 / -1', width: '100%', height: `${customSearchWindow.topPadPx}px` },
			}),
			visibleSearchResultCustom.map((emoji) => h('button', {
				key: emoji.name,
				type: 'button',
				className: cx('_button', styles.item),
				disabled: !canReact(emoji),
				title: emoji.name,
				tabIndex: 0,
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => chosen(emoji, ev),
			},
			h(PakkiCustomEmoji, {
				className: styles.emoji,
				name: emoji.name,
				url: emoji.url,
				fallbackToImage: true,
				eager: true,
				deferLoad: isFastScrolling,
				cancelOnUnmount: true,
			}),
			)),
			isCustomSearchVirtualized && h('div', {
				className: styles.virtualSpacer,
				style: { gridColumn: '1 / -1', width: '100%', height: `${customSearchWindow.bottomPadPx}px` },
			}),
		),
		searchResultUnicode.length > 0 && h('div', {
			ref: searchUnicodeBodyElRef,
			className: cx(styles.body, isUnicodeSearchVirtualized && styles.virtualized),
		},
			isUnicodeSearchVirtualized && unicodeSearchWindow.topPadPx > 0 && h('div', {
				className: styles.virtualSpacer,
				style: { gridColumn: '1 / -1', width: '100%', height: `${unicodeSearchWindow.topPadPx}px` },
			}),
			visibleSearchResultUnicode.map((emoji) => h('button', {
				key: emoji.name,
				type: 'button',
				className: cx('_button', styles.item),
				title: emoji.name,
				tabIndex: 0,
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => chosen(emoji, ev),
			},
			h(PakkiEmoji, {
				className: styles.emoji,
				emoji: emoji.char,
			}),
			)),
			isUnicodeSearchVirtualized && h('div', {
				className: styles.virtualSpacer,
				style: { gridColumn: '1 / -1', width: '100%', height: `${unicodeSearchWindow.bottomPadPx}px` },
			}),
		),
	),
	tab === 'index' && h('div', { className: cx(styles.group, styles.index) },
		showPinned && pinnedEmojisDef.length > 0 && h('section', { className: styles.section },
			h('div', { className: styles.body },
				pinnedEmojisDef.map((emoji, idx) => {
					const key = getPakkiEmojiKey(emoji);
					return h('button', {
						key: `${idx}:${key}`,
						type: 'button',
						'data-emoji': key,
						'aria-label': getEmojiName(key),
						className: cx('_button', styles.item),
						disabled: !canReact(emoji),
						tabIndex: 0,
						onPointerEnter: computeButtonTitle,
						onMouseEnter: computeButtonTitle,
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => chosen(emoji, ev),
					}, renderEmojiGlyph(emoji, true, true));
				}),
				h('button', {
					ref: configBtnRef,
					type: 'button',
					className: cx('_button', styles.config),
					'aria-label': pakkiI18n.ts.settings,
					onMouseEnter: openSettingsTooltip,
					onMouseLeave: closeSettingsTooltip,
					onTouchStart: openSettingsTooltip,
					onTouchEnd: closeSettingsTooltip,
					onClick: handleSettings,
				}, h('i', { className: 'ti ti-settings' })),
				settingsTipRendered && configBtnRef.current && h(PakkiTooltip, {
					showing: settingsTipShowing,
					anchorElement: configBtnRef.current,
					text: pakkiI18n.ts.settings,
					onClosed: () => setSettingsTipRendered(false),
				}),
			),
		),
		showRandomSection && !showDefaults && randomEmojis.length > 0 && h('section', {
			className: cx(styles.section, styles.randomSection),
			'aria-label': pakkiI18n.ts._emojiPalette.showRandomEmojis,
		},
			h('div', { className: styles.randomShell },
				h('div', { className: styles.randomAnchor, 'aria-hidden': true },
					h('i', { className: 'ti ti-dice-5' }),
				),
				h('div', { className: styles.randomTrackWrap },
					h('button', {
						type: 'button',
						className: cx('_button', styles.randomStep, styles.prev, randomCanScrollPrev && styles.visible),
						tabIndex: randomCanScrollPrev ? 0 : -1,
						'aria-label': pakkiI18n.ts.goBack,
						onClick: () => scrollRandomTrack(-1),
					}, h('i', { className: 'ti ti-chevron-left' })),
					h('div', {
						ref: randomTrackElRef,
						className: styles.randomTrack,
						style: { '--fade-left': `${randomFadeLeft}px` } as CSSProperties,
						onScroll: handleRandomTrackScroll,
					},
						randomStripWindow.leadingSpacerPx > 0 && h('div', {
							'aria-hidden': true,
							style: {
								flex: `0 0 ${randomStripWindow.leadingSpacerPx}px`,
								width: `${randomStripWindow.leadingSpacerPx}px`,
								pointerEvents: 'none',
							},
						}),
						randomEmojis.slice(randomStripWindow.startIndex, randomStripWindow.endIndex).map((entry, offset) => {
							const idx = randomStripWindow.startIndex + offset;
							const key = getPakkiEmojiKey(entry.emoji);
							return h('button', {
								key: entry.seq,
								type: 'button',
								className: cx('_button', styles.randomItem),
								disabled: !canReact(entry.emoji),
								'data-emoji': key,
								'aria-label': getEmojiName(key),
								onPointerEnter: computeButtonTitle,
								onMouseEnter: computeButtonTitle,
								onFocus: () => handleRandomItemFocus(idx),
								onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => chosen(entry.emoji, ev),
							}, renderEmojiGlyph(entry.emoji, true, true, {
								eager: true,
								fetchPriority: idx >= RANDOM_VISIBLE_PRIORITY_COUNT ? 'low' : undefined,
							}));
						}),
						randomStripWindow.trailingSpacerPx > 0 && h('div', {
							'aria-hidden': true,
							style: {
								flex: `0 0 ${randomStripWindow.trailingSpacerPx}px`,
								width: `${randomStripWindow.trailingSpacerPx}px`,
								pointerEvents: 'none',
							},
						}),
					),
					h('button', {
						type: 'button',
						className: cx('_button', styles.randomStep, styles.next, styles.visible),
						'aria-label': pakkiI18n.ts.more,
						onClick: () => scrollRandomTrack(1),
					}, h('i', { className: 'ti ti-chevron-right' })),
				),
			),
		),
		(!inNoteDrawer || (!showDefaults && recentlyUsedEmojisDef.length > 0)) && h('section', { className: styles.section },
			h('header', { className: cx('_acrylic', styles.sectionHeader) },
				h('i', { className: 'ti ti-clock ti-fw' }),
				' ',
				pakkiI18n.ts.recentUsed,
			),
			h('div', { className: styles.body },
				recentlyUsedEmojisDef.map((emoji, idx) => {
					const key = getPakkiEmojiKey(emoji);
					return h('button', {
						key: `${idx}:${key}`,
						type: 'button',
						className: cx('_button', styles.item),
						disabled: !canReact(emoji),
						'data-emoji': key,
						'aria-label': getEmojiName(key),
						onPointerEnter: computeButtonTitle,
						onMouseEnter: computeButtonTitle,
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => chosen(emoji, ev),
					}, renderEmojiGlyph(emoji, true, true));
				}),
			),
		),
	),
	(!inNoteDrawer || customEmojiCatalog.customEmojisMap.size > 0) && h('div', { className: styles.group },
		h('header', { className: cx('_acrylic', styles.groupHeader) }, pakkiI18n.ts.customEmojis),
		visibleCustomFolders.map((child) => (
			!inNoteDrawer || child.children.length > 0 || getCategoryEmojiNames(child.category).length > 0
		) && h(PakkiEmojiPickerSection, {
			key: `custom:${child.category || child.value}`,
			initialShown: false,
			emojis: getCategoryEmojiNames(child.category),
			canReactKey: targetNote ? canReactEmojiKey : undefined,
			hasChildSection: child.children.length !== 0,
			customEmojiTree: child.children,
			customEmojisMap: customEmojiCatalog.customEmojisMap,
			getCategoryEmojiNames,
			onChosen: chosen,
		}, child.value || pakkiI18n.ts.other)),
	),
	h('div', { className: styles.group },
		h('header', { className: cx('_acrylic', styles.groupHeader) }, pakkiI18n.ts.emoji),
		unicodeEmojiCategories.map((category) => h(PakkiEmojiPickerSection, {
			key: category,
			emojis: emojiCharByCategory.get(category) ?? EMPTY_EMOJI_LIST,
			hasChildSection: false,
			onChosen: chosen,
		}, category)),
	),
	),
	h('div', { className: styles.tabs },
		h('button', {
			type: 'button',
			className: cx('_button', styles.tab, tab === 'index' && styles.active),
			onClick: () => setTab('index'),
		}, h('i', { className: 'ti ti-asterisk ti-fw' })),
		h('button', {
			type: 'button',
			className: cx('_button', styles.tab, tab === 'custom' && styles.active),
			onClick: () => setTab('custom'),
		}, h('i', { className: 'ti ti-mood-happy ti-fw' })),
		h('button', {
			type: 'button',
			className: cx('_button', styles.tab, tab === 'unicode' && styles.active),
			onClick: () => setTab('unicode'),
		}, h('i', { className: 'ti ti-leaf ti-fw' })),
		h('button', {
			type: 'button',
			className: cx('_button', styles.tab, tab === 'tags' && styles.active),
			onClick: () => setTab('tags'),
		}, h('i', { className: 'ti ti-hash ti-fw' })),
	),
	),
	);
});
