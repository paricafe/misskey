/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	createContext,
	createElement,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import * as mfm from 'mfm-js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import { hostname as configHostname, prefersReducedMotion } from '@@/js/config.js';
import { FILE_TYPE_BROWSERSAFE } from '@@/js/const.js';
import { getScrollContainer } from '@@/js/scroll.js';
import { usePakkiSnapshotField } from '../core/host-context.js';
import { runPakkiTween, shouldAnimatePakki } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { parseMfmCached, usePakkiMfmContext } from '../mfm/mfm-context.js';
import { pakkiConfirm } from '../overlays/PakkiOverlayHost.js';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type { PakkiMotionHandle } from '../core/pakki-motion.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react';

export type PakkiUrlPreviewPlayer = {
	url: string | null;
	width: number | null;
	height: number | null;
	allow?: string[] | null;
};

export type PakkiUrlPreviewSummary = {
	url?: string | null;
	title: string | null;
	icon: string | null;
	description: string | null;
	thumbnail: string | null;
	sitename: string | null;
	sensitive: boolean;
	player: PakkiUrlPreviewPlayer;
	activityPub?: string | null;
};

export type PakkiNoteSimpleRenderer = (props: {
	note: Misskey.entities.Note | null;
	className?: string;
}) => ReactNode;

let registeredNoteSimpleRenderer: PakkiNoteSimpleRenderer | null = null;

export function registerPakkiNoteSimpleRenderer(renderer: PakkiNoteSimpleRenderer): void {
	registeredNoteSimpleRenderer = renderer;
}

export function getPakkiNoteSimpleRenderer(): PakkiNoteSimpleRenderer | null {
	return registeredNoteSimpleRenderer;
}

export type PakkiNoteContextValue = {
	currentUser?: Misskey.entities.UserLite | null;
	localHost?: string;
	nsfw?: 'respect' | 'force' | 'ignore';
	confirmWhenRevealingSensitiveMedia?: boolean;
	highlightSensitiveMedia?: boolean;
	dataSaverMedia?: boolean;
	dataSaverAvatar?: boolean;
	dataSaverUrlPreviewThumbnail?: boolean;
	disableUrlPreview?: boolean;
	enableUrlPreview?: boolean;
	expandUrlPreviewAutomatically?: boolean;
	autoplayEmbededPlayerOfUrlPreview?: boolean;
	enableHighQualityImagePlaceholders?: boolean;
	loadRawImages?: boolean;
	disableShowingAnimatedImages?: boolean;
	imageNewTab?: boolean;
	mediaListLayout?: 'default' | '16_9' | '1_1' | '2_3';
	showMediaListByGridInWideArea?: boolean;
	collapseFiles?: boolean;
	noteClickToOpen?: boolean;
	showDetailTimeWhenHover?: boolean;
	showReactions?: boolean;
	disableReactionsViewer?: boolean;
	showAvailableReactionsFirstInNote?: boolean;
	reactionDisplaySize?: 'small' | 'medium' | 'large';
	limitWidthOfReaction?: boolean;
	confirmWhenReacting?: boolean;
	mutedWords?: ReadonlyArray<string | string[]>;
	useNativeVideoAudioControls?: boolean;
	isModerator?: boolean;
	devMode?: boolean;
	lang?: string;
	canReactEmoji?: (reaction: string) => boolean;
	isLocalEmojiAvailable?: (name: string, note?: Misskey.entities.Note) => boolean;
	onPlayReactionEffect?: (reaction: string, buttonEl: HTMLElement) => void;
	onReactFeedback?: (isChangeOrCreate: boolean) => void;
	renderBlurhash?: (hash: string, canvas: HTMLCanvasElement) => Promise<void> | void;
	getFileMenu?: (file: Misskey.entities.DriveFile, setHidden?: (hidden: boolean) => void) => PakkiMenuItemInput[];
	onOpenLightbox?: (
		files: readonly Misskey.entities.DriveFile[],
		index: number,
		options?: {
			initiallyRevealedIds?: string[];
			sourceElements?: Map<string, HTMLElement>;
		},
	) => void;
	onVotePoll?: (noteId: string, choiceId: number) => Promise<void> | void;
	onToggleReaction?: (noteId: string, reaction: string, oldReaction: string | null | undefined) => Promise<void> | void;
	fetchNoteReactions?: (noteId: string, reaction: string, limit?: number) => Promise<Misskey.entities.NoteReaction[]>;
	fetchUrlPreview?: (url: string, lang?: string) => Promise<PakkiUrlPreviewSummary | null>;
	fetchApNote?: (uri: string) => Promise<Misskey.entities.Note | null>;
	fetchNoteChildren?: (noteId: string, limit?: number) => Promise<Misskey.entities.Note[]>;
	openUrlPreviewPlayerModal?: (summary: PakkiUrlPreviewSummary) => void;
	onNoteClick?: (note: Misskey.entities.Note, ev: ReactMouseEvent<HTMLElement>) => void;
	onUserPreviewEnter?: (userId: string, anchorEl: HTMLElement) => void;
	onUserPreviewLeave?: () => void;
	onNavigate?: (path: string) => void;
	onRequireLogin?: (noteId: string) => Promise<boolean>;
	subscribeRouteChange?: (cb: () => void) => () => void;
	pluginsReady?: boolean;
	showNoteActionsOnlyHover?: boolean;
	skipNoteRender?: boolean;
	showReactionsCount?: boolean;
	enableFallbackReactButton?: boolean;
	defaultLike?: string;
	showClipButtonInNoteFooter?: boolean;
	enableTranslateButton?: boolean;
	canTranslate?: boolean;
	showSoftWordMutedWord?: boolean;
	collapseNotesRepliedTo?: boolean;
	collapseEverything?: boolean;
	alwaysCollapseRenotes?: boolean;
	collapseRenotes?: boolean;
	confirmOnReact?: boolean;
	useReactionPickerForContextMenu?: boolean;
	inTimeline?: boolean;
	timelineWithSensitive?: boolean;
	inChannelId?: string | null;
	currentClip?: Misskey.entities.Clip | null;
	hardMutedWords?: ReadonlyArray<string | string[]>;
	defaultNoteVisibility?: (typeof Misskey.noteVisibilities)[number];
	defaultNoteLocalOnly?: boolean;
	resolveStaticImageUrl?: (url: string) => string;
	fetchNoteRenotes?: (noteId: string, limit?: number) => Promise<Misskey.entities.Note[]>;
	expandedThreads?: Set<string>;
	fetchThreadConversation?: (noteId: string) => Promise<Misskey.entities.Note[]>;
	checkMyRenoteState?: (noteId: string) => Promise<boolean>;
	onCreateRenote?: (note: Misskey.entities.Note) => Promise<boolean>;
	onDeleteRenote?: (note: Misskey.entities.Note, rawNote: Misskey.entities.Note) => Promise<boolean>;
	onReply?: (note: Misskey.entities.Note) => void;
	onQuote?: (note: Misskey.entities.Note) => void;
	onOpenReactionPicker?: (anchorEl: HTMLElement | null, note: Misskey.entities.Note, onPick: (reaction: string) => void) => void;
	onOpenNoteMenu?: (
		anchorEl: HTMLElement | null,
		note: Misskey.entities.Note,
		helpers: { translate: () => void; currentClip?: Misskey.entities.Clip | null },
	) => void;
	onOpenNoteContextMenu?: (
		ev: ReactMouseEvent<HTMLElement>,
		note: Misskey.entities.Note,
		helpers: { translate: () => void; currentClip?: Misskey.entities.Clip | null },
	) => void;
	getNoteMenuItems?: (
		note: Misskey.entities.Note,
		helpers: { translate: () => void; currentClip?: Misskey.entities.Clip | null },
	) => readonly PakkiMenuItemInput[];
	onOpenNoteDrawer?: (
		originEl: HTMLElement,
		note: Misskey.entities.Note,
		helpers: { translate: () => void; currentClip?: Misskey.entities.Clip | null },
		anchorX?: number,
	) => void;
	onOpenClipMenu?: (
		anchorEl: HTMLElement | null,
		note: Misskey.entities.Note,
		currentClip?: Misskey.entities.Clip | null,
	) => void;
	onOpenRenoteMenu?: (anchorEl: HTMLElement | null, rawNote: Misskey.entities.Note, appearNote: Misskey.entities.Note) => void;
	onTranslateNote?: (noteId: string, targetLang: string) => Promise<Misskey.entities.NotesTranslateResponse>;
	onPlayRipple?: (targetEl: HTMLElement) => void;
	onNoteDeleted?: (noteId: string) => void;
};

const PakkiNoteContext = createContext<PakkiNoteContextValue | null>(null);

export function PakkiNoteProvider({
	value,
	children,
}: {
	value: PakkiNoteContextValue;
	children?: ReactNode;
}) {
	return createElement(PakkiNoteContext.Provider, { value }, children);
}

export function usePakkiNoteContext(): PakkiNoteContextValue | null {
	return useContext(PakkiNoteContext);
}

export function formatPakkiBytes(v: number | null | undefined, digits = 0): string {
	if (v == null) return '?';
	const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB', 'RB', 'QB'];
	if (v === 0) return '0';
	const isMinus = v < 0;
	const value = isMinus ? -v : v;
	const i = Math.floor(Math.log(value) / Math.log(1024));
	const scaled = (value / Math.pow(1024, i))
		.toFixed(digits)
		.replace(/(\.[1-9]*)0+$/, '$1')
		.replace(/\.$/, '');
	return `${isMinus ? '-' : ''}${scaled}${sizes[i] ?? `e+${i * 3}B`}`;
}

export function isPakkiPreviewableMime(mime: string): boolean {
	if (mime === 'image/svg+xml') return true;
	const strippedMime = mime.split(';')[0]?.trim() ?? mime;
	return (strippedMime.startsWith('image') || strippedMime.startsWith('video') || strippedMime.startsWith('audio'))
		&& FILE_TYPE_BROWSERSAFE.includes(strippedMime);
}

export function getPakkiMediaType(file: Pick<Misskey.entities.DriveFile, 'type'>): 'image' | 'video' | 'audio' | 'unknown' {
	if (file.type.startsWith('image')) return 'image';
	if (file.type.startsWith('video')) return 'video';
	if (file.type.startsWith('audio')) return 'audio';
	return 'unknown';
}

export function shouldHidePakkiFileByDefault(
	file: Pick<Misskey.entities.DriveFile, 'isSensitive'>,
	ctx: PakkiNoteContextValue | null,
	ignoreDataSaver = false,
): boolean {
	const nsfw = ctx?.nsfw ?? 'respect';
	const dataSaverMedia = ctx?.dataSaverMedia ?? false;
	if (nsfw === 'force' || (!ignoreDataSaver && dataSaverMedia)) {
		return true;
	}
	if (file.isSensitive && nsfw !== 'ignore') {
		return true;
	}
	return false;
}

export async function canRevealPakkiFile(
	file: Pick<Misskey.entities.DriveFile, 'isSensitive'>,
	ctx: PakkiNoteContextValue | null,
): Promise<boolean> {
	if (file.isSensitive && ctx?.confirmWhenRevealingSensitiveMedia) {
		const { canceled } = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.ts.sensitiveMediaRevealConfirm,
		});
		if (canceled) return false;
	}
	return true;
}

export function shouldCollapsePakkiNote(note: Misskey.entities.Note, urls: string[]): boolean {
	return shouldCollapsed(note, urls);
}

const wordMuteRegexCache = new Map<string, RegExp | null>();
const wordMuteKeywordsCache = new WeakMap<readonly string[], string[]>();

function getCompiledMuteRegex(filter: string): RegExp | null {
	let regex = wordMuteRegexCache.get(filter);
	if (regex === undefined) {
		const parts = filter.match(/^\/(.+)\/(.*)$/);
		if (parts == null) {
			regex = null;
		} else {
			try {
				regex = new RegExp(parts[1]!, parts[2]);
			} catch {
				regex = null;
			}
		}
		wordMuteRegexCache.set(filter, regex);
	}
	return regex;
}

function getCleanedMuteKeywords(filter: readonly string[]): string[] {
	let keywords = wordMuteKeywordsCache.get(filter);
	if (keywords === undefined) {
		keywords = filter.filter((keyword) => keyword !== '');
		wordMuteKeywordsCache.set(filter, keywords);
	}
	return keywords;
}

export function checkPakkiWordMute(
	note: Pick<Misskey.entities.Note, 'userId' | 'cw' | 'text'>,
	me: { id?: string | null } | null | undefined,
	mutedWords: ReadonlyArray<string | readonly string[]>,
): Array<string | readonly string[]> | false {
	if (me?.id != null && note.userId === me.id) return false;
	if (mutedWords.length === 0) return false;

	const text = `${note.cw ?? ''}\n${note.text ?? ''}`.trim();
	if (text !== '') {
		const matched = mutedWords.filter((filter) => {
			if (Array.isArray(filter)) {
				const keywords = getCleanedMuteKeywords(filter);
				if (keywords.length === 0) return false;
				return keywords.every((keyword) => text.includes(keyword));
			}
			const regex = getCompiledMuteRegex(filter as string);
			if (regex == null) return false;
			regex.lastIndex = 0;
			return regex.test(text);
		});
		if (matched.length > 0) return matched;
	}
	return false;
}

export function transformPakkiPlayerUrl(
	url: string,
	options?: {
		parentHost?: string;
		autoplay?: boolean;
	},
): string {
	const urlObj = new URL(url);
	if (!['https:', 'http:'].includes(urlObj.protocol)) {
		throw new Error('Invalid protocol');
	}

	const urlParams = new URLSearchParams(urlObj.search);
	const autoplay = options?.autoplay ?? false;
	const parentHost = options?.parentHost ?? configHostname;

	if (urlObj.hostname === 'player.twitch.tv' || urlObj.hostname === 'clips.twitch.tv') {
		urlParams.set('parent', parentHost);
		urlParams.set('allowfullscreen', '');
		urlParams.set('autoplay', autoplay ? 'true' : 'false');
	} else {
		urlParams.set('autoplay', autoplay ? '1' : '0');
		urlParams.set('auto_play', autoplay ? '1' : 'false');
	}
	urlObj.search = urlParams.toString();

	return urlObj.toString();
}

export function extractPakkiPreviewUrls(text: string | null | undefined): string[] {
	if (!text) return [];
	const ast = parseMfmCached(text, false);
	const urls: string[] = [];
	const seen = new Set<string>();
	const visit = (nodes: mfm.MfmNode[]) => {
		for (const node of nodes) {
			if (node.type === 'url') {
				if (!seen.has(node.props.url)) {
					seen.add(node.props.url);
					urls.push(node.props.url);
				}
			} else if (node.type === 'link' && !node.props.silent) {
				if (!seen.has(node.props.url)) {
					seen.add(node.props.url);
					urls.push(node.props.url);
				}
			}
			if ('children' in node && Array.isArray(node.children)) {
				visit(node.children);
			}
		}
	};
	visit(ast);
	return urls;
}

export function usePakkiShouldAnimate(): boolean {
	const animation = usePakkiSnapshotField('animation');
	return animation == null ? shouldAnimatePakki() : animation && !prefersReducedMotion;
}

export type PakkiHeightCollapseOptions = {
	elRef: RefObject<HTMLElement | null>;
	initialCollapsed: boolean;
	resetKey?: string | number;
	collapsedEm?: number;
	expandDurationMs?: number;
	collapseDurationMs?: number;
};

export function usePakkiHeightCollapse({
	elRef,
	initialCollapsed,
	resetKey,
	collapsedEm = 9,
	expandDurationMs = 340,
	collapseDurationMs = 300,
}: PakkiHeightCollapseOptions) {
	const noteCtx = usePakkiNoteContext();
	const mfmCtx = usePakkiMfmContext();
	const useAnimation = usePakkiShouldAnimate();

	const [collapsed, setCollapsedState] = useState(initialCollapsed);
	const [isAnimating, setIsAnimating] = useState(false);

	const activeMotionRef = useRef<PakkiMotionHandle | null>(null);
	const runGenerationRef = useRef(0);
	const currentVisualHeightRef = useRef<number | null>(null);
	const pendingTransitionRef = useRef<{
		toCollapsed: boolean;
		fromHeight: number;
		startTop: number;
	} | null>(null);

	const clearInlineStyles = useCallback((el: HTMLElement | null) => {
		if (!el) return;
		el.style.height = '';
		el.style.maxHeight = '';
		el.style.overflow = '';
	}, []);

	const cancelMotion = useCallback(() => {
		if (activeMotionRef.current) {
			activeMotionRef.current.cancel();
			activeMotionRef.current = null;
		}
	}, []);

	const finishMotion = useCallback(() => {
		runGenerationRef.current += 1;
		cancelMotion();
		pendingTransitionRef.current = null;
		currentVisualHeightRef.current = null;
		setIsAnimating(false);
	}, [cancelMotion]);

	const cancelImmediately = useCallback(() => {
		finishMotion();
		clearInlineStyles(elRef.current);
	}, [clearInlineStyles, elRef, finishMotion]);

	const measureCollapsedHeight = useCallback((el: HTMLElement): number => {
		if (typeof window === 'undefined') return 144;
		const fontSize = Number.parseFloat(window.getComputedStyle(el).fontSize);
		const px = Number.isFinite(fontSize) && fontSize > 0 ? fontSize * collapsedEm : 144;
		return Math.round(px);
	}, [collapsedEm]);

	const setCollapsed = useCallback((nextVal: boolean) => {
		if (nextVal === collapsed && !pendingTransitionRef.current) return;
		const el = elRef.current;
		if (!el || !useAnimation) {
			cancelImmediately();
			setCollapsedState(nextVal);
			return;
		}
		const rect = el.getBoundingClientRect();
		const fromHeight = currentVisualHeightRef.current ?? rect.height;
		pendingTransitionRef.current = {
			toCollapsed: nextVal,
			fromHeight,
			startTop: rect.top,
		};
		runGenerationRef.current += 1;
		cancelMotion();
		setIsAnimating(true);
		// Measure scrollHeight with the visible box pinned, even before React commits the toggle.
		el.style.height = `${fromHeight}px`;
		el.style.maxHeight = 'none';
		el.style.overflow = 'clip';
		setCollapsedState(nextVal);
	}, [cancelImmediately, cancelMotion, collapsed, elRef, useAnimation]);

	useLayoutEffect(() => {
		const pending = pendingTransitionRef.current;
		if (!pending) return;
		pendingTransitionRef.current = null;

		const el = elRef.current;
		if (!el || !useAnimation) {
			cancelImmediately();
			return;
		}

		const token = runGenerationRef.current;
		const { toCollapsed, fromHeight, startTop } = pending;

		if (!toCollapsed) {
			const targetHeight = Math.max(fromHeight, el.scrollHeight);
			if (targetHeight <= fromHeight + 1) {
				cancelImmediately();
				return;
			}
			activeMotionRef.current = runPakkiTween({
				durationMs: expandDurationMs,
				from: fromHeight,
				to: targetHeight,
				onUpdate: (nextH) => {
					const node = elRef.current;
					if (token !== runGenerationRef.current || !node?.isConnected) {
						cancelImmediately();
						return;
					}
					currentVisualHeightRef.current = nextH;
					node.style.height = `${nextH.toFixed(1)}px`;
				},
				onComplete: () => {
					if (token === runGenerationRef.current) {
						finishMotion();
					}
				},
			});
			return;
		}

		const targetHeight = Math.min(fromHeight, measureCollapsedHeight(el));
		if (fromHeight <= targetHeight + 1) {
			cancelImmediately();
			return;
		}

		const scroller = getScrollContainer(el);
		const startScroll = scroller?.scrollTop ?? 0;
		const header = scroller?.querySelector('[data-pakki-topbar]')?.getBoundingClientRect().bottom ?? 0;
		const scrollOffset = Math.min(fromHeight - targetHeight, Math.max(0, header + 28 - startTop));
		let expectedScroll: number | null = startScroll;

		activeMotionRef.current = runPakkiTween({
			durationMs: collapseDurationMs,
			from: fromHeight,
			to: targetHeight,
			onUpdate: (nextH) => {
				const node = elRef.current;
				if (token !== runGenerationRef.current || !node?.isConnected) {
					cancelImmediately();
					return;
				}
				if (scrollOffset > 0 && scroller && expectedScroll !== null) {
					if (Math.abs(scroller.scrollTop - expectedScroll) > 1) {
						expectedScroll = null;
					} else {
						const progress = (fromHeight - nextH) / (fromHeight - targetHeight);
						expectedScroll = Math.max(0, startScroll - scrollOffset * progress);
						scroller.scrollTop = expectedScroll;
					}
				}
				currentVisualHeightRef.current = nextH;
				node.style.height = `${nextH.toFixed(1)}px`;
			},
			onComplete: () => {
				if (token === runGenerationRef.current) {
					finishMotion();
				}
			},
		});
	}, [cancelImmediately, collapsed, collapseDurationMs, elRef, expandDurationMs, finishMotion, measureCollapsedHeight, useAnimation]);

	// Clear pinned inline height/maxHeight only after React commits isAnimating = false,
	// preventing a 1-frame snap back to collapsed max-height at the end of expansion.
	useLayoutEffect(() => {
		if (!isAnimating && !pendingTransitionRef.current) {
			clearInlineStyles(elRef.current);
		}
	}, [clearInlineStyles, collapsed, elRef, isAnimating]);

	const lastResetKeyRef = useRef(resetKey);
	const initialCollapsedRef = useRef(initialCollapsed);
	initialCollapsedRef.current = initialCollapsed;

	useEffect(() => {
		if (lastResetKeyRef.current !== resetKey) {
			lastResetKeyRef.current = resetKey;
			cancelImmediately();
			setCollapsedState(initialCollapsedRef.current);
		}
	}, [cancelImmediately, resetKey]);

	useEffect(() => {
		const unsubscribe = (noteCtx?.subscribeRouteChange ?? mfmCtx?.subscribeRouteChange)?.(cancelImmediately);
		return () => {
			unsubscribe?.();
			cancelImmediately();
		};
	}, [cancelImmediately, mfmCtx?.subscribeRouteChange, noteCtx?.subscribeRouteChange]);

	return {
		collapsed,
		setCollapsed,
		isAnimating,
		cancelImmediately,
	};
}
