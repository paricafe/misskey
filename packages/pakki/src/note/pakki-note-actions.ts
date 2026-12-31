/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as Misskey from 'misskey-js';
import {
	captureVisibleDomAnchor,
	computeAnchorScrollDelta,
	getViewportBounds,
} from '@@/js/dom-scroll-anchor.js';
import { getScrollContainer, getScrollPosition, getStickyBottom, getStickyTop } from '@@/js/scroll.js';
import { pakkiApi } from '../core/api-client.js';
import {
	getPakkiNote,
	ingestPakkiNotes,
	registerPakkiTimelineCachePurgeHandler,
	subscribePakkiNoteDeleted,
} from '../core/entity-store.js';
import { formatPakkiNumber } from '../core/locale-format.js';
import { pakkiI18n } from '../core/runtime.js';
import { LruCache } from '../runtime/caches.js';
import { getPakkiScrollContainer, getPakkiStickyTop } from '../ui/shared-gesture-state.js';
import { matchNoteWordMute, testNoteWordMute } from '@@/js/word-mute.js';
import type { DomScrollAnchor } from '@@/js/dom-scroll-anchor.js';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

export const PAKKI_DEFAULT_REACTION = '❤️';
export const PAKKI_LONG_PRESS_MS = 450;
export const PAKKI_MOVE_CANCEL_PX = 10;
export const PAKKI_CONVERSATION_STEP_LIMIT = 10;

type Visibility = (typeof Misskey.noteVisibilities)[number];

export { formatPakkiNumber };

export function getPakkiAppearNote(note: Misskey.entities.Note): Misskey.entities.Note {
	return !note.isHidden && Misskey.note.isPureRenote(note) && note.renote != null ? note.renote : note;
}

export function getPakkiNoteSummary(
	note?: Misskey.entities.Note | Misskey.entities.NoteDraft | null,
	opts?: {
		showFiles?: boolean;
		showPoll?: boolean;
		showReply?: boolean;
		showRenote?: boolean;
		isMuted?: (note: Misskey.entities.Note | Misskey.entities.NoteDraft) => boolean;
	},
): string {
	const resolvedOpts = Object.assign({
		showFiles: true,
		showPoll: true,
		showReply: true,
		showRenote: true,
	}, opts);

	if (note == null) {
		return '';
	}

	if ('deletedAt' in note && note.deletedAt) {
		return `(${pakkiI18n.ts.deletedNote})`;
	}

	if ('isHidden' in note && note.isHidden) {
		return `(${pakkiI18n.ts.invisibleNote})`;
	}

	if (resolvedOpts.isMuted != null && resolvedOpts.isMuted(note)) {
		const author = 'user' in note ? note.user : null;
		return pakkiI18n.tsx.userSaysSomething({ name: author?.name ?? author?.username ?? '' });
	}

	let summary = '';

	if (note.cw != null) {
		summary += note.cw;
	} else {
		summary += note.text ? note.text : '';
	}

	if (resolvedOpts.showFiles && (note.files || []).length !== 0) {
		summary += ` (${pakkiI18n.tsx.withNFiles({ n: note.files!.length })})`;
	}

	if (resolvedOpts.showPoll && note.poll) {
		summary += ` (${pakkiI18n.ts.poll})`;
	}

	if (resolvedOpts.showReply && note.replyId) {
		if (note.reply) {
			summary += `\n\nRE: ${getPakkiNoteSummary(note.reply, { isMuted: resolvedOpts.isMuted })}`;
		} else {
			summary += '\n\nRE: ...';
		}
	}

	if (resolvedOpts.showRenote && note.renoteId) {
		if (note.renote) {
			summary += `\n\nRN: ${getPakkiNoteSummary(note.renote, { isMuted: resolvedOpts.isMuted })}`;
		} else {
			summary += '\n\nRN: ...';
		}
	}

	return summary.trim();
}

export function testPakkiNoteWordMute(
	noteToCheck: Misskey.entities.Note,
	user: Pick<Misskey.entities.UserLite, 'id'> | null | undefined,
	mutedWords: ReadonlyArray<string | readonly string[]> | null | undefined,
): boolean {
	return Boolean(user && testNoteWordMute(noteToCheck, user, mutedWords));
}

export function checkPakkiNoteWordMute(
	noteToCheck: Misskey.entities.Note,
	user: Pick<Misskey.entities.UserLite, 'id'> | null | undefined,
	mutedWords: ReadonlyArray<string | readonly string[]> | null | undefined,
): Array<string | readonly string[]> | false {
	return user ? matchNoteWordMute(noteToCheck, user, mutedWords) : false;
}

export function checkPakkiSensitiveSoftMute(
	noteToCheck: Misskey.entities.Note,
	checkForSensitiveMedia: boolean,
): 'sensitiveMute' | false {
	if (checkForSensitiveMedia && noteToCheck.files?.some((v) => v.isSensitive)) {
		return 'sensitiveMute';
	}
	return false;
}

export { normalizeReactionKey, reactionComparisonKey, sameReactionKey } from '../core/note-reactions.js';

export function isPakkiHeartReaction(reaction: string | null | undefined): boolean {
	if (reaction == null) return false;
	return reaction.replace(/\ufe0f/g, '') === '❤';
}

export type UsePakkiReactButtonOptions = {
	getMyReaction: () => string | null | undefined;
	canPickCustom?: () => boolean;
	onQuickHeart: (event: MouseEvent) => void;
	onUndo: () => void;
	onOpenPicker?: () => void;
};

export function usePakkiReactButton(options: UsePakkiReactButtonOptions) {
	const optionsRef = useRef(options);
	optionsRef.current = options;

	const onPointerDown = useCallback((_ev: ReactPointerEvent<HTMLElement>) => {}, []);
	const onPointerMove = useCallback((_ev: ReactPointerEvent<HTMLElement>) => {}, []);
	const onPointerEnd = useCallback(() => {}, []);
	const onContextMenu = useCallback((_ev: ReactMouseEvent<HTMLElement>) => {}, []);

	const onClick = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		ev.stopPropagation();
		if (optionsRef.current.getMyReaction() == null) {
			optionsRef.current.onQuickHeart(ev.nativeEvent);
		} else {
			optionsRef.current.onUndo();
		}
	}, []);

	return useMemo(() => ({
		onPointerDown,
		onPointerMove,
		onPointerEnd,
		onContextMenu,
		onClick,
	}), [onClick, onContextMenu, onPointerDown, onPointerEnd, onPointerMove]);
}

const MAX_TRACKED_RENOTES = 2000;
const myRenotedMap = new Map<string, boolean>();
const myRenoteIdMap = new Map<string, string>();
const renoteMutationVersionMap = new Map<string, number>();
const renoteTrackerListenersByNote = new Map<string, Set<() => void>>();

function notifyRenoteTrackerForNote(noteId: string): void {
	const set = renoteTrackerListenersByNote.get(noteId);
	if (!set) return;
	for (const listener of [...set]) {
		listener();
	}
}

function subscribeRenoteTracker(noteId: string, listener: () => void): () => void {
	let set = renoteTrackerListenersByNote.get(noteId);
	if (!set) {
		set = new Set();
		renoteTrackerListenersByNote.set(noteId, set);
	}
	set.add(listener);
	return () => {
		set.delete(listener);
		if (set.size === 0) renoteTrackerListenersByNote.delete(noteId);
	};
}

function capTrackedMap<V>(map: Map<string, V>): void {
	while (map.size > MAX_TRACKED_RENOTES) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest);
	}
}

export function getPakkiMyRenoted(noteId: string): boolean | undefined {
	return myRenotedMap.get(noteId);
}

function writePakkiMyRenoted(noteId: string, value: boolean): void {
	if (myRenotedMap.get(noteId) === value) return;
	myRenotedMap.delete(noteId);
	myRenotedMap.set(noteId, value);
	capTrackedMap(myRenotedMap);
	notifyRenoteTrackerForNote(noteId);
}

function writePakkiMyRenoteId(noteId: string, renoteId: string | null | undefined): void {
	if (renoteId == null) {
		myRenoteIdMap.delete(noteId);
	} else {
		myRenoteIdMap.delete(noteId);
		myRenoteIdMap.set(noteId, renoteId);
		capTrackedMap(myRenoteIdMap);
	}
}

export function setPakkiMyRenoted(noteId: string, value: boolean): void {
	bumpPakkiRenoteMutationVersion(noteId);
	writePakkiMyRenoted(noteId, value);
}

export function getPakkiMyRenoteId(noteId: string): string | undefined {
	return myRenoteIdMap.get(noteId);
}

export function setPakkiMyRenoteId(noteId: string, renoteId: string | null | undefined): void {
	bumpPakkiRenoteMutationVersion(noteId);
	writePakkiMyRenoteId(noteId, renoteId);
}

export function getPakkiRenoteMutationVersion(noteId: string): number {
	return renoteMutationVersionMap.get(noteId) ?? 0;
}

function bumpPakkiRenoteMutationVersion(noteId: string): number {
	const next = (renoteMutationVersionMap.get(noteId) ?? 0) + 1;
	renoteMutationVersionMap.delete(noteId);
	renoteMutationVersionMap.set(noteId, next);
	capTrackedMap(renoteMutationVersionMap);
	return next;
}

export function seedPakkiServerRenoteState(
	noteId: string,
	myRenoteId: string | null,
	expectedVersion?: number,
): boolean {
	if (expectedVersion !== undefined && getPakkiRenoteMutationVersion(noteId) !== expectedVersion) {
		return false;
	}
	writePakkiMyRenoteId(noteId, myRenoteId);
	writePakkiMyRenoted(noteId, myRenoteId != null);
	return true;
}

export function resetPakkiRenoteTracker(): void {
	myRenotedMap.clear();
	myRenoteIdMap.clear();
	renoteMutationVersionMap.clear();
	for (const set of [...renoteTrackerListenersByNote.values()]) {
		for (const listener of [...set]) {
			listener();
		}
	}
}

export function smallerPakkiRenoteVisibility(a: Visibility, b: Visibility): Visibility {
	if (a === 'specified' || b === 'specified') return 'specified';
	if (a === 'followers' || b === 'followers') return 'followers';
	if (a === 'home' || b === 'home') return 'home';
	return 'public';
}

export type UsePakkiRenoteOptions = {
	noteId: string;
	getRenoteCount: () => number;
	canRenote: () => boolean;
	initialIsMyPureRenote?: boolean;
	checkServerRenoteState: () => Promise<boolean>;
	onCreateRenote: () => Promise<boolean | void>;
	onDeleteRenote: () => Promise<boolean | void>;
};

export function usePakkiRenote(options: UsePakkiRenoteOptions) {
	const optionsRef = useRef(options);
	optionsRef.current = options;

	const { noteId, initialIsMyPureRenote } = options;
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (initialIsMyPureRenote && getPakkiMyRenoted(noteId) === undefined) {
			setPakkiMyRenoted(noteId, true);
		}
	}, [initialIsMyPureRenote, noteId]);

	const trackedState = useSyncExternalStore(
		useCallback((cb) => subscribeRenoteTracker(noteId, cb), [noteId]),
		() => getPakkiMyRenoted(noteId),
		() => getPakkiMyRenoted(noteId),
	);

	const isRenoted = trackedState === true || (trackedState === undefined && Boolean(initialIsMyPureRenote));

	const hydrateServerState = useCallback(async (): Promise<void> => {
		const opts = optionsRef.current;
		if (busy || getPakkiMyRenoted(opts.noteId) !== undefined || opts.getRenoteCount() <= 0) {
			return;
		}
		const state = await opts.checkServerRenoteState();
		if (getPakkiMyRenoted(opts.noteId) === undefined) {
			setPakkiMyRenoted(opts.noteId, state);
		}
	}, [busy]);

	const toggle = useCallback(async (): Promise<void> => {
		const opts = optionsRef.current;
		if (busy || !opts.canRenote()) {
			return;
		}
		bumpPakkiRenoteMutationVersion(opts.noteId);
		setBusy(true);
		try {
			let known = getPakkiMyRenoted(opts.noteId);
			if (known === undefined) {
				if (opts.getRenoteCount() > 0) {
					known = await opts.checkServerRenoteState();
					setPakkiMyRenoted(opts.noteId, known);
				} else {
					known = false;
				}
			}

			if (known) {
				const result = await opts.onDeleteRenote();
				if (result !== false) {
					setPakkiMyRenoted(opts.noteId, false);
				}
			} else {
				const result = await opts.onCreateRenote();
				if (result !== false) {
					setPakkiMyRenoted(opts.noteId, true);
				}
			}
		} finally {
			setBusy(false);
		}
	}, [busy]);

	return {
		isRenoted,
		busy,
		hydrateServerState,
		toggle,
	};
}

const CONVERSATION_CACHE_MAX_ENTRIES = 64;
const conversationIdCache = new LruCache<string, string[]>(CONVERSATION_CACHE_MAX_ENTRIES);
const exhaustedConversationParentCache = new LruCache<string, true>(CONVERSATION_CACHE_MAX_ENTRIES);
const inflightConversationRequests = new Map<string, Promise<Misskey.entities.Note[]>>();

function normalizeConversationOrder(notes: readonly Misskey.entities.Note[]): Misskey.entities.Note[] {
	const seen = new Set<string>();
	const ordered: Misskey.entities.Note[] = [];
	for (let i = notes.length - 1; i >= 0; i--) {
		const item = notes[i];
		if (!seen.has(item.id)) {
			seen.add(item.id);
			ordered.push(item);
		}
	}
	return ordered;
}

function hydrateCachedConversation(noteId: string): Misskey.entities.Note[] | null {
	const ids = conversationIdCache.get(noteId);
	if (!ids) return null;
	const hydrated: Misskey.entities.Note[] = [];
	for (let i = 0; i < ids.length; i++) {
		const note = getPakkiNote(ids[i]!);
		if (!note) {
			conversationIdCache.delete(noteId);
			return null;
		}
		hydrated.push(note);
	}
	return hydrated;
}

export function isPakkiConversationParentExhausted(noteId: string): boolean {
	return exhaustedConversationParentCache.get(noteId) === true;
}

export function markPakkiConversationParentExhausted(noteId: string): void {
	if (noteId) {
		exhaustedConversationParentCache.set(noteId, true);
	}
}

export function seedPakkiThreadConversation(
	noteId: string,
	chronologicalAncestors: readonly Misskey.entities.Note[],
): void {
	if (!noteId) return;
	const seen = new Set<string>([noteId]);
	const deduped: Misskey.entities.Note[] = [];
	for (const item of chronologicalAncestors) {
		if (!item?.id || seen.has(item.id)) continue;
		seen.add(item.id);
		deduped.push(item);
	}
	ingestPakkiNotes(deduped);
	conversationIdCache.set(noteId, deduped.map((item) => item.id));
}

export function prependPakkiThreadConversationAncestors(
	noteId: string,
	olderChronologicalNotes: readonly Misskey.entities.Note[],
): Misskey.entities.Note[] {
	ingestPakkiNotes(olderChronologicalNotes);
	const existingIds = conversationIdCache.get(noteId) ?? [];
	const existingSet = new Set<string>(existingIds);
	existingSet.add(noteId);
	const prefixIds: string[] = [];
	for (const item of olderChronologicalNotes) {
		if (!item?.id || existingSet.has(item.id)) continue;
		existingSet.add(item.id);
		prefixIds.push(item.id);
	}
	const mergedIds = [...prefixIds, ...existingIds];
	if (noteId) {
		conversationIdCache.set(noteId, mergedIds);
	}
	const hydrated: Misskey.entities.Note[] = [];
	for (const id of mergedIds) {
		const note = getPakkiNote(id);
		if (note) hydrated.push(note);
	}
	return hydrated;
}

export async function fetchPakkiThreadConversation(
	noteId: string,
	customFetcher?: (id: string) => Promise<Misskey.entities.Note[]>,
): Promise<Misskey.entities.Note[]> {
	const cached = hydrateCachedConversation(noteId);
	if (cached) return cached;

	const existing = inflightConversationRequests.get(noteId);
	if (existing) return existing;

	const req = (
		customFetcher
			? customFetcher(noteId)
			: pakkiApi<Misskey.entities.Note[]>('notes/conversation', {
				noteId,
				limit: 100,
			})
	).then((res) => {
		const alreadyHydrated = hydrateCachedConversation(noteId);
		if (alreadyHydrated) return alreadyHydrated;
		const ordered = normalizeConversationOrder(res);
		if (ordered.length === 0) {
			markPakkiConversationParentExhausted(noteId);
		}
		ingestPakkiNotes(ordered);
		conversationIdCache.set(noteId, ordered.map((item) => item.id));
		return ordered.map((item) => getPakkiNote(item.id) ?? item);
	}).finally(() => {
		inflightConversationRequests.delete(noteId);
	});

	inflightConversationRequests.set(noteId, req);
	return req;
}

export function getPakkiThreadConversation(noteId: string): Misskey.entities.Note[] | null {
	return hydrateCachedConversation(noteId);
}

export function invalidatePakkiThreadConversationNote(noteId: string): void {
	conversationIdCache.delete(noteId);
	conversationIdCache.deleteWhere((_key, ids) => ids.includes(noteId));
	exhaustedConversationParentCache.clear();
}

export function clearPakkiThreadConversationCache(): void {
	conversationIdCache.clear();
	exhaustedConversationParentCache.clear();
	inflightConversationRequests.clear();
}

subscribePakkiNoteDeleted(invalidatePakkiThreadConversationNote);
registerPakkiTimelineCachePurgeHandler(clearPakkiThreadConversationCache);

export function usePakkiUpwardScrollAnchor(
	getRootEl: () => HTMLElement | null,
	commitDep: unknown,
): () => void {
	const getRootElRef = useRef(getRootEl);
	getRootElRef.current = getRootEl;
	const pendingRef = useRef<{ anchor: DomScrollAnchor; scrollTop: number } | null>(null);

	const captureBeforeUpwardInsert = useCallback(() => {
		const root = getRootElRef.current();
		if (!root) {
			pendingRef.current = null;
			return;
		}
		const container = getPakkiScrollContainer(root);
		const stickyInsetStart = getPakkiStickyTop(root, container);
		let anchor = captureVisibleDomAnchor({ container, root, stickyInsetStart });
		if (anchor == null) {
			const bounds = getViewportBounds(container, stickyInsetStart);
			const candidates = Array.from(root.querySelectorAll<HTMLElement>('[data-scroll-anchor]'));
			for (const el of candidates) {
				const id = el.getAttribute('data-scroll-anchor');
				if (!id) continue;
				const rect = el.getBoundingClientRect();
				if (rect.height > 0) {
					anchor = { id, visualOffset: rect.top - bounds.start };
					break;
				}
			}
		}
		if (anchor != null) {
			const scrollTop = container != null
				? container.scrollTop
				: (typeof window !== 'undefined' ? window.scrollY : 0);
			pendingRef.current = { anchor, scrollTop };
		} else {
			pendingRef.current = null;
		}
	}, []);

	useLayoutEffect(() => {
		const saved = pendingRef.current;
		pendingRef.current = null;
		if (!saved) return;
		const root = getRootElRef.current();
		if (!root) return;
		const container = getPakkiScrollContainer(root);
		const curScrollTop = container != null
			? container.scrollTop
			: (typeof window !== 'undefined' ? window.scrollY : 0);
		if (Math.abs(curScrollTop - saved.scrollTop) > 1) return;
		const stickyInsetStart = getPakkiStickyTop(root, container);
		const delta = computeAnchorScrollDelta({ container, root, stickyInsetStart }, saved.anchor);
		if (Math.abs(delta) <= 0.5) return;
		const virtualItemEl = root.closest<HTMLElement>('[data-virtual-item]');
		if (virtualItemEl && typeof window !== 'undefined') {
			const shiftEv = new window.CustomEvent('virtual-list-anchor-shift', {
				bubbles: true,
				cancelable: true,
				detail: {
					itemId: virtualItemEl.dataset.virtualItem,
					delta,
				},
			});
			virtualItemEl.dispatchEvent(shiftEv);
			if (shiftEv.defaultPrevented) return;
		}
		if (container != null) {
			container.scrollTop += delta;
		} else if (typeof window !== 'undefined') {
			window.scrollBy({ top: delta, behavior: 'instant' });
		}
	}, [commitDep]);

	return captureBeforeUpwardInsert;
}

export function applyPakkiThreadLineDomStyle(el: HTMLElement, scale: number): void {
	const clamped = Math.max(0, Math.min(1, scale));
	if (clamped >= 0.999) {
		el.style.transform = '';
		el.style.opacity = '';
		if (el.style.willChange) el.style.willChange = '';
	} else {
		const nextWillChange = clamped <= 0.005 ? '' : 'transform, opacity';
		if (el.style.willChange !== nextWillChange) el.style.willChange = nextWillChange;
		el.style.transform = `scaleY(${clamped.toFixed(4)})`;
		el.style.opacity = clamped <= 0.005 ? '0' : Math.min(1, clamped / 0.35).toFixed(3);
	}
}

function isFocusableElement(input: Element | null | undefined): input is HTMLElement {
	if (input == null || !(input instanceof HTMLElement)) return false;
	if (input.tabIndex < 0) return false;
	if ('disabled' in input && (input as { disabled?: boolean }).disabled === true) return false;
	if ('readOnly' in input && (input as { readOnly?: boolean }).readOnly === true) return false;
	if (!input.ownerDocument.contains(input)) return false;

	const style = window.getComputedStyle(input);
	if (style.display === 'none') return false;
	if (style.visibility === 'hidden') return false;
	if (style.opacity === '0') return false;
	if (style.pointerEvents === 'none') return false;

	return true;
}

function tryVirtualListFocus(input: Element | null | undefined, direction: -1 | 1, scroll: boolean): boolean {
	if (typeof window === 'undefined' || !input) return false;
	const row = input.closest<HTMLElement>('[data-virtual-item]');
	const fromId = row?.dataset.virtualItem;
	if (!row || !fromId) return false;
	const event = new window.CustomEvent('virtual-list-focus', {
		bubbles: true,
		cancelable: true,
		detail: { fromId, direction, scroll },
	});
	row.dispatchEvent(event);
	return event.defaultPrevented;
}

export function focusPakkiElement(element: HTMLElement, scroll = true): void {
	if (scroll && typeof window !== 'undefined') {
		const scrollContainer = getScrollContainer(element) ?? window.document.documentElement;
		const scrollContainerTop = getScrollPosition(scrollContainer);
		const stickyTop = getStickyTop(element, scrollContainer);
		const stickyBottom = getStickyBottom(element, scrollContainer);
		const top = element.getBoundingClientRect().top;
		const bottom = element.getBoundingClientRect().bottom;

		let scrollTo = scrollContainerTop;
		if (top < stickyTop) {
			scrollTo += top - stickyTop;
		} else if (bottom > window.innerHeight - stickyBottom) {
			scrollTo += bottom - window.innerHeight + stickyBottom;
		}
		if (typeof scrollContainer.scrollTo === 'function') {
			scrollContainer.scrollTo({ top: scrollTo, behavior: 'instant' });
		}
	}

	if (typeof window !== 'undefined' && window.document.activeElement !== element) {
		element.focus({ preventScroll: true });
	}
}

export function focusPrevPakkiNote(input: Element | null | undefined, self = false, scroll = true): void {
	const element = self ? input : input?.previousElementSibling;
	if (element == null) {
		if (!self) tryVirtualListFocus(input, -1, scroll);
		return;
	}
	if (isFocusableElement(element)) {
		focusPakkiElement(element, scroll);
	} else {
		focusPrevPakkiNote(element, false, scroll);
	}
}

export function focusNextPakkiNote(input: Element | null | undefined, self = false, scroll = true): void {
	const element = self ? input : input?.nextElementSibling;
	if (element == null) {
		if (!self) tryVirtualListFocus(input, 1, scroll);
		return;
	}
	if (isFocusableElement(element)) {
		focusPakkiElement(element, scroll);
	} else {
		focusNextPakkiNote(element, false, scroll);
	}
}
