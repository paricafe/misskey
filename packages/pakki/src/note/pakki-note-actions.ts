/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import * as Misskey from 'misskey-js';
import { numberFormat } from '@@/js/intl-const.js';
import { getScrollContainer, getScrollPosition, getStickyBottom, getStickyTop } from '@@/js/scroll.js';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { getPakkiCachedThreadConversation } from '../timeline/thread-lookup.js';
import { checkPakkiWordMute } from './note-context.js';

export const PAKKI_DEFAULT_REACTION = '❤️';
export const PAKKI_LONG_PRESS_MS = 450;
export const PAKKI_MOVE_CANCEL_PX = 10;

type Visibility = (typeof Misskey.noteVisibilities)[number];

export function formatPakkiNumber(n?: number): string {
	return n == null ? 'N/A' : numberFormat.format(n);
}

export function getPakkiAppearNote(note: Misskey.entities.Note): Misskey.entities.Note {
	return Misskey.note.isPureRenote(note) && note.renote != null ? note.renote : note;
}

export function getPakkiNoteSummary(
	note?: Misskey.entities.Note | Misskey.entities.NoteDraft | null,
	opts?: {
		showFiles?: boolean;
		showPoll?: boolean;
		showReply?: boolean;
		showRenote?: boolean;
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
			summary += `\n\nRE: ${getPakkiNoteSummary(note.reply)}`;
		} else {
			summary += '\n\nRE: ...';
		}
	}

	if (resolvedOpts.showRenote && note.renoteId) {
		if (note.renote) {
			summary += `\n\nRN: ${getPakkiNoteSummary(note.renote)}`;
		} else {
			summary += '\n\nRN: ...';
		}
	}

	return summary.trim();
}

export function checkPakkiNoteWordMute(
	noteToCheck: Misskey.entities.Note,
	user: Pick<Misskey.entities.UserLite, 'id'> | null | undefined,
	mutedWords: ReadonlyArray<string | readonly string[]> | null | undefined,
): Array<string | readonly string[]> | false {
	if (user && mutedWords && mutedWords.length > 0) {
		const result = checkPakkiWordMute(noteToCheck, user, mutedWords);
		if (Array.isArray(result)) return result;

		if (noteToCheck.reply) {
			const replyResult = checkPakkiWordMute(noteToCheck.reply, user, mutedWords);
			if (Array.isArray(replyResult)) return replyResult;
		}

		if (noteToCheck.renote) {
			const renoteResult = checkPakkiWordMute(noteToCheck.renote, user, mutedWords);
			if (Array.isArray(renoteResult)) return renoteResult;
		}
	}
	return false;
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

export function isPakkiHeartReaction(reaction: string | null | undefined): boolean {
	if (reaction == null) return false;
	return reaction.replace(/\ufe0f/g, '') === '❤';
}

export type UsePakkiReactButtonOptions = {
	getMyReaction: () => string | null | undefined;
	canPickCustom: () => boolean;
	onQuickHeart: () => void;
	onUndo: () => void;
	onOpenPicker: () => void;
};

export function usePakkiReactButton(options: UsePakkiReactButtonOptions) {
	const optionsRef = useRef(options);
	optionsRef.current = options;

	const timerRef = useRef<number | null>(null);
	const startXRef = useRef(0);
	const startYRef = useRef(0);
	const suppressNextClickRef = useRef(false);

	const clearLongPress = useCallback(() => {
		if (timerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	}, []);

	useEffect(() => clearLongPress, [clearLongPress]);

	const onPointerDown = useCallback((ev: ReactPointerEvent<HTMLElement>) => {
		if (ev.pointerType === 'mouse' && ev.button !== 0) return;
		clearLongPress();
		suppressNextClickRef.current = false;
		startXRef.current = ev.clientX;
		startYRef.current = ev.clientY;
		if (!optionsRef.current.canPickCustom() || typeof window === 'undefined') return;
		timerRef.current = window.setTimeout(() => {
			timerRef.current = null;
			suppressNextClickRef.current = true;
			optionsRef.current.onOpenPicker();
		}, PAKKI_LONG_PRESS_MS);
	}, [clearLongPress]);

	const onPointerMove = useCallback((ev: ReactPointerEvent<HTMLElement>) => {
		if (timerRef.current == null) return;
		if (Math.hypot(ev.clientX - startXRef.current, ev.clientY - startYRef.current) > PAKKI_MOVE_CANCEL_PX) {
			clearLongPress();
		}
	}, [clearLongPress]);

	const onPointerEnd = useCallback(() => {
		clearLongPress();
	}, [clearLongPress]);

	const onContextMenu = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
	}, []);

	const onClick = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		ev.stopPropagation();
		if (suppressNextClickRef.current) {
			suppressNextClickRef.current = false;
			return;
		}
		if (optionsRef.current.getMyReaction() == null) {
			optionsRef.current.onQuickHeart();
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

const myRenotedMap: Record<string, boolean | undefined> = {};
const myRenoteIdMap: Record<string, string | undefined> = {};
const renoteTrackerListeners = new Set<() => void>();

function notifyRenoteTracker(): void {
	for (const listener of renoteTrackerListeners) {
		listener();
	}
}

function subscribeRenoteTracker(listener: () => void): () => void {
	renoteTrackerListeners.add(listener);
	return () => {
		renoteTrackerListeners.delete(listener);
	};
}

export function getPakkiMyRenoted(noteId: string): boolean | undefined {
	return myRenotedMap[noteId];
}

export function setPakkiMyRenoted(noteId: string, value: boolean): void {
	if (myRenotedMap[noteId] === value) return;
	myRenotedMap[noteId] = value;
	notifyRenoteTracker();
}

export function getPakkiMyRenoteId(noteId: string): string | undefined {
	return myRenoteIdMap[noteId];
}

export function setPakkiMyRenoteId(noteId: string, renoteId: string | null | undefined): void {
	if (renoteId == null) {
		delete myRenoteIdMap[noteId];
	} else {
		myRenoteIdMap[noteId] = renoteId;
	}
}

export function resetPakkiRenoteTracker(): void {
	for (const key of Object.keys(myRenotedMap)) {
		delete myRenotedMap[key];
	}
	for (const key of Object.keys(myRenoteIdMap)) {
		delete myRenoteIdMap[key];
	}
	notifyRenoteTracker();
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
		subscribeRenoteTracker,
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

const MAX_CONVERSATION_CACHE_ENTRIES = 200;
const conversationCache = new Map<string, Misskey.entities.Note[]>();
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

export async function fetchPakkiThreadConversation(
	noteId: string,
	customFetcher?: (id: string) => Promise<Misskey.entities.Note[]>,
): Promise<Misskey.entities.Note[]> {
	const cached = conversationCache.get(noteId) ?? getPakkiCachedThreadConversation(noteId);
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
		const ordered = normalizeConversationOrder(res);
		if (conversationCache.size >= MAX_CONVERSATION_CACHE_ENTRIES) {
			const oldestKey = conversationCache.keys().next().value;
			if (oldestKey !== undefined) {
				conversationCache.delete(oldestKey);
			}
		}
		conversationCache.set(noteId, ordered);
		return ordered;
	}).finally(() => {
		inflightConversationRequests.delete(noteId);
	});

	inflightConversationRequests.set(noteId, req);
	return req;
}

export function getPakkiThreadConversation(noteId: string): Misskey.entities.Note[] | null {
	return conversationCache.get(noteId) ?? getPakkiCachedThreadConversation(noteId);
}

export function invalidatePakkiThreadConversationNote(noteId: string): void {
	conversationCache.delete(noteId);
	for (const [key, notes] of conversationCache.entries()) {
		if (notes.some((item) => item.id === noteId)) {
			conversationCache.delete(key);
		}
	}
}

export function clearPakkiThreadConversationCache(): void {
	conversationCache.clear();
	inflightConversationRequests.clear();
}

export function applyPakkiThreadLineDomStyle(el: HTMLElement, scale: number): void {
	const clamped = Math.max(0, Math.min(1, scale));
	if (clamped >= 0.999) {
		el.style.transform = '';
		el.style.opacity = '';
	} else {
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
