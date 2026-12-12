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
import { emojiCharByCategory, getEmojiName, unicodeEmojiCategories } from '@@/js/emojilist.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiTouchClick, playPakkiHaptic } from '../core/pakki-haptics.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../mfm/PakkiMfmEmojiNodes.js';
import { PakkiTooltip } from '../overlays/PakkiTooltip.js';
import { cx, h } from '../shell/h.js';
import { PakkiEmojiPickerSection } from './PakkiEmojiPickerSection.js';
import {
	buildPakkiCustomEmojiCatalog,
	checkPakkiReactionPermissions,
	getPakkiEmojiDef,
	getPakkiEmojiKey,
	readPersistedPakkiRecentlyUsedEmojis,
	recordPakkiRecentlyUsedEmoji,
	resolvePakkiExactPick,
	searchPakkiEmojis,
	usePakkiEmojiPickerRuntime,
} from './emoji-catalog.js';
import { pakkiPlayRippleEffect } from './emoji-picker-controller.js';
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

const EMPTY_EMOJI_LIST: string[] = [];
const EMPTY_DISABLED_SET: ReadonlySet<string> = new Set();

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
	const configBtnRef = useRef<HTMLButtonElement | null>(null);
	const settingsTipTimerRef = useRef<number | null>(null);

	const [inputValue, setInputValue] = useState('');
	const [tab, setTab] = useState<'index' | 'custom' | 'unicode' | 'tags'>('index');
	const [settingsTipRendered, setSettingsTipRendered] = useState(false);
	const [settingsTipShowing, setSettingsTipShowing] = useState(false);

	const q = inputValue.trim();

	const size = runtime.emojiPickerScale ?? 2;
	const width = runtime.emojiPickerWidth ?? 2;
	const height = runtime.emojiPickerHeight ?? 4;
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

	const canReact = useCallback((emoji: Misskey.entities.EmojiSimple | UnicodeEmojiDef | string): boolean => {
		return !targetNote || checkPakkiReactionPermissions(runtime.currentUser, targetNote, emoji);
	}, [runtime.currentUser, targetNote]);

	const disabledCustomEmojis = useMemo<ReadonlySet<string>>(() => {
		if (!targetNote) return EMPTY_DISABLED_SET;
		const disabled = new Set<string>();
		for (const emoji of runtime.customEmojis) {
			if (!canReact(emoji)) {
				disabled.add(`:${emoji.name}:`);
			}
		}
		return disabled;
	}, [canReact, runtime.customEmojis, targetNote]);

	const recentlyUsedEmojisDef = useMemo(
		() => recentlyUsedEmojis.map((emoji) => getPakkiEmojiDef(emoji, customEmojiCatalog.customEmojisMap)),
		[customEmojiCatalog.customEmojisMap, recentlyUsedEmojis],
	);

	const pinnedEmojisDef = useMemo(
		() => (showDefaults ? DEFAULT_EMOJIS : pinned).map((emoji) => getPakkiEmojiDef(emoji, customEmojiCatalog.customEmojisMap)),
		[customEmojiCatalog.customEmojisMap, pinned, showDefaults],
	);

	const { custom: searchResultCustom, unicode: searchResultUnicode } = useMemo(() => {
		if (q === '') {
			return { custom: [], unicode: [] };
		}
		return searchPakkiEmojis(q, {
			customEmojis: runtime.customEmojis,
			customEmojisMap: customEmojiCatalog.customEmojisMap,
			additionalUnicodeEmojiIndexes: runtime.additionalUnicodeEmojiIndexes,
		});
	}, [customEmojiCatalog.customEmojisMap, q, runtime.additionalUnicodeEmojiIndexes, runtime.customEmojis]);

	useEffect(() => {
		if (emojisElRef.current) {
			emojisElRef.current.scrollTop = 0;
		}
	}, [q]);

	const focus = useCallback(() => {
		if (!isMobileOrTouchEnvironment(snapshot?.viewport)) {
			searchElRef.current?.focus({ preventScroll: true });
		}
	}, [snapshot?.viewport]);

	const reset = useCallback(() => {
		if (emojisElRef.current) {
			emojisElRef.current.scrollTop = 0;
		}
		setInputValue('');
	}, []);

	useImperativeHandle(ref, () => ({
		focus,
		reset,
	}), [focus, reset]);

	useEffect(() => {
		focus();
	}, [focus]);

	useEffect(() => () => {
		if (settingsTipTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(settingsTipTimerRef.current);
			settingsTipTimerRef.current = null;
		}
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

		const picked = resolvePakkiExactPick(
			effectiveQuery,
			query === undefined ? searchResultCustom : [],
			query === undefined ? searchResultUnicode : [],
			customEmojiCatalog.customEmojisMap,
		);
		if (!picked || !canReact(picked)) return false;

		chosen(picked);
		return true;
	}, [canReact, chosen, customEmojiCatalog.customEmojisMap, q, searchResultCustom, searchResultUnicode]);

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
	) => {
		const key = getPakkiEmojiKey(emoji);
		const isCustom = typeof emoji === 'string' ? emoji.includes(':') : !('char' in emoji);
		if (isCustom) {
			return h(PakkiCustomEmoji, {
				className: styles.emoji,
				name: key,
				normal,
				fallbackToImage,
				url: resolveCustomEmojiUrl(emoji, customEmojiCatalog.customEmojisMap),
			});
		}
		return h(PakkiEmoji, {
			className: styles.emoji,
			emoji: key,
			noStyle: false,
		});
	};

	const sizeClass = styles[`s${size}`];
	const widthClass = styles[`w${width}`];
	const heightClass = styles[`h${height}`];

	const rootStyle: CSSProperties = {
		...style,
		...(maxHeight ? { maxHeight: `${maxHeight}px` } : undefined),
	};

	return h('div', {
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
	},
	h('section', { className: cx(styles.section, styles.result) },
		searchResultCustom.length > 0 && h('div', { className: styles.body },
			searchResultCustom.map((emoji) => h('button', {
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
			}),
			)),
		),
		searchResultUnicode.length > 0 && h('div', { className: styles.body },
			searchResultUnicode.map((emoji) => h('button', {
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
		customEmojiCatalog.customEmojiFolderRoot.children.map((child) => (
			!inNoteDrawer || child.children.length > 0 || getCategoryEmojiNames(child.category).length > 0
		) && h(PakkiEmojiPickerSection, {
			key: `custom:${child.category || child.value}`,
			initialShown: false,
			emojis: getCategoryEmojiNames(child.category),
			disabledEmojis: disabledCustomEmojis,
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
	);
});
