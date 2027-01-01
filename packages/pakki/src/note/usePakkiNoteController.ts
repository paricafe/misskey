/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ownsPakkiFocus } from '../overlays/overlay-stack.js';
import { consumeDismissPress } from '../ui/pakki-dismiss-press.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { getEmojiNameFromReaction } from '@@/js/emoji-name.js';
import { resolveNoteMatchedKeywords } from '@@/js/antenna-keyword-highlight.js';
import { applyOverlayNoteReaction } from '@@/js/note-reaction-outbox.js';
import { notePage } from '@@/js/note.js';
import { pakkiApi, subscribePakkiNote } from '../core/api-client.js';
import {
	getPakkiNote,
	markPakkiNoteDeleted,
	markPakkiNoteRetracted,
	mergePakkiEditedNotePoll,
	patchPakkiNote,
	resolvePakkiPollChoices,
	subscribePakkiNote as subscribePakkiEntityNote,
} from '../core/entity-store.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../core/host-context.js';
import {
	acquirePakkiReactionLock,
	enqueuePakkiNoteReaction,
	isPakkiNoteReactionPending,
	isPakkiReactionLockActive,
	overlayPendingPakkiNoteReaction,
	reactionTotal,
	recordPakkiConfirmedNoteReaction,
	releasePakkiReactionLock,
	subscribePakkiReactionSync,
	updateNoteReaction,
} from '../core/note-reactions.js';
import { isPakkiTouchClick, triggerPakkiHold } from '../core/pakki-haptics.js';
import { pakkiI18n } from '../core/runtime.js';
import { usePakkiAntennaHighlightEnabled } from '../runtime/antenna-highlight.js';
import { parseMfmCached, usePakkiMfmContext } from '../mfm/mfm-context.js';
import { pakkiAlert, pakkiConfirm, pakkiPopupMenu, pakkiToast } from '../overlays/PakkiOverlayHost.js';
import {
	extractPakkiPreviewUrls,
	shouldCollapsePakkiNote,
	usePakkiHeightCollapse,
	usePakkiNoteContext,
} from './note-context.js';
import {
	PAKKI_NOTE_MENU_CANCEL_MOVE_PX,
	PAKKI_NOTE_MENU_LONG_PRESS_MS,
	PAKKI_NOTE_MENU_PRESS_HINT_MS,
	acquirePakkiSelectionSuppression,
	canTriggerPakkiNoteContextMenu,
	canTriggerPakkiNoteLongPress,
	clearPakkiWindowSelection,
} from './pakki-note-drawer-utils.js';
import {
	PAKKI_DEFAULT_REACTION,
	applyPakkiThreadLineDomStyle,
	checkPakkiNoteWordMute,
	testPakkiNoteWordMute,
	checkPakkiSensitiveSoftMute,
	focusNextPakkiNote,
	focusPrevPakkiNote,
	getPakkiAppearNote,
	getPakkiMyRenoteId,
	sameReactionKey,
	setPakkiMyRenoteId,
	setPakkiMyRenoted,
	smallerPakkiRenoteVisibility,
	usePakkiReactButton,
	usePakkiRenote,
} from './pakki-note-actions.js';
import type { PakkiReactionChange } from '../core/note-reactions.js';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';

export type UsePakkiNoteControllerParams = {
	note: Misskey.entities.Note;
	pinned: boolean;
	mock: boolean;
	withHardMute: boolean;
	embeddedInThread: boolean;
	isFloatingDrawerCard?: boolean;
	forceNoteCapture?: boolean;
	onChildrenChanged?: (event: { action: 'added' | 'removed'; childId: string }) => void;
	onReaction?: (emoji: string) => void;
	onRemoveReaction?: (emoji: string) => void;
};

type CapturedNotePatch = Partial<
	Pick<Misskey.entities.Note, 'cw' | 'text' | 'updatedAt' | 'visibility' | 'tags' | 'emojis' | 'fileIds' | 'files' | 'poll'>
>;

function isSameShallowMap<T>(
	a: Readonly<Record<string, T>> | undefined,
	b: Readonly<Record<string, T>> | undefined,
): boolean {
	if (a === b) return true;
	if (!a || !b) return !a && !b;
	const keysA = Object.keys(a);
	const keysB = Object.keys(b);
	if (keysA.length !== keysB.length) return false;
	for (const k of keysA) {
		if (!Object.prototype.hasOwnProperty.call(b, k) || !Object.is(a[k], b[k])) {
			return false;
		}
	}
	return true;
}

function extractEditPatchIfNewer(
	base: Misskey.entities.Note,
	candidate: Misskey.entities.Note | undefined,
): CapturedNotePatch | null {
	if (!candidate || candidate.id !== base.id) return null;
	if (candidate.updatedAt != null && base.updatedAt != null && candidate.updatedAt < base.updatedAt) {
		return null;
	}
	const fileIdsChanged = (candidate.fileIds?.join('\0') ?? '') !== (base.fileIds?.join('\0') ?? '');
	const filesMetaChanged = (candidate.files?.length ?? 0) !== (base.files?.length ?? 0)
		|| Boolean(candidate.files?.some((f, idx) => {
			const prev = base.files?.[idx];
			return !prev || prev.id !== f.id || prev.isSensitive !== f.isSensitive || (prev.comment ?? null) !== (f.comment ?? null) || prev.name !== f.name;
		}));
	const pollChanged = Boolean(candidate.poll) !== Boolean(base.poll)
		|| (candidate.poll != null && base.poll != null && (
			candidate.poll.multiple !== base.poll.multiple
			|| (candidate.poll.expiresAt ?? null) !== (base.poll.expiresAt ?? null)
			|| candidate.poll.choices.length !== base.poll.choices.length
			|| candidate.poll.choices.some((c, idx) => {
				const prev = base.poll!.choices[idx];
				return !prev || prev.text !== c.text || prev.votes !== c.votes || prev.isVoted !== c.isVoted;
			})
		));
	const changed = candidate.updatedAt !== base.updatedAt
		|| candidate.visibility !== base.visibility
		|| candidate.text !== base.text
		|| candidate.cw !== base.cw
		|| fileIdsChanged
		|| filesMetaChanged
		|| pollChanged;
	if (!changed) return null;
	return {
		cw: candidate.cw ?? null,
		text: candidate.text ?? null,
		updatedAt: candidate.updatedAt,
		visibility: candidate.visibility,
		tags: candidate.tags,
		emojis: candidate.emojis,
		fileIds: candidate.fileIds,
		files: candidate.files,
		...(candidate.poll !== undefined ? { poll: candidate.poll } : (base.poll !== undefined ? { poll: undefined } : {})),
	};
}

const EMPTY_CONTROLLER_POLL_CHOICES: NonNullable<Misskey.entities.Note['poll']>['choices'] = [];

function areSamePollChoices(
	a: NonNullable<Misskey.entities.Note['poll']>['choices'],
	b: NonNullable<Misskey.entities.Note['poll']>['choices'],
): boolean {
	return a === b || (
		a.length === b.length
		&& a.every((c, idx) => c.text === b[idx]?.text && c.votes === b[idx]?.votes && Boolean(c.isVoted) === Boolean(b[idx]?.isVoted))
	);
}

function hasSameReactionFields(a: Misskey.entities.Note, b: Misskey.entities.Note): boolean {
	return a.id === b.id
		&& (a.myReaction ?? null) === (b.myReaction ?? null)
		&& (a.reactionCount ?? 0) === (b.reactionCount ?? 0)
		&& isSameShallowMap(a.reactions, b.reactions)
		&& isSameShallowMap(a.reactionEmojis, b.reactionEmojis);
}

export function usePakkiNoteController({
	note,
	pinned,
	mock,
	withHardMute,
	embeddedInThread,
	isFloatingDrawerCard = false,
	forceNoteCapture = false,
	onChildrenChanged,
	onReaction,
	onRemoveReaction,
}: UsePakkiNoteControllerParams) {
	const bridge = useOptionalPakkiBridge();
	const uiMode = usePakkiSnapshotField('uiMode');
	const realtimeEnabled = usePakkiSnapshotField('realtimeMode') ?? true;
	const noteCtx = usePakkiNoteContext();
	const mfmCtx = usePakkiMfmContext();

	const isPakkiUi = (uiMode ?? 'pakki') === 'pakki';
	const me = noteCtx?.currentUser ?? null;

	const rawNote = note;
	const isRenote = !rawNote.isHidden && Misskey.note.isPureRenote(rawNote);
	const baseAppearNote = useMemo(() => getPakkiAppearNote(rawNote), [rawNote]);
	const [capturedPatch, setCapturedPatch] = useState<CapturedNotePatch | null>(() => (
		mock || baseAppearNote.isHidden ? null : extractEditPatchIfNewer(baseAppearNote, getPakkiNote(baseAppearNote.id))
	));
	const capturedPatchRef = useRef<CapturedNotePatch | null>(capturedPatch);
	capturedPatchRef.current = capturedPatch;
	const [pollChoices, setPollChoices] = useState<NonNullable<Misskey.entities.Note['poll']>['choices']>(() => {
		if (baseAppearNote.isHidden) return EMPTY_CONTROLLER_POLL_CHOICES;
		if (mock) return baseAppearNote.poll?.choices ?? EMPTY_CONTROLLER_POLL_CHOICES;
		const stored = getPakkiNote(baseAppearNote.id);
		const sourcePoll = capturedPatch?.poll ?? stored?.poll ?? baseAppearNote.poll;
		return sourcePoll ? resolvePakkiPollChoices(baseAppearNote.id, sourcePoll) : EMPTY_CONTROLLER_POLL_CHOICES;
	});
	const appearNote = useMemo<Misskey.entities.Note>(() => {
		if (baseAppearNote.isHidden) return baseAppearNote;
		const merged = capturedPatch ? { ...baseAppearNote, ...capturedPatch } : baseAppearNote;
		if (merged.poll && pollChoices !== merged.poll.choices) {
			return {
				...merged,
				poll: {
					...merged.poll,
					choices: pollChoices,
				},
			};
		}
		return merged;
	}, [baseAppearNote, capturedPatch, pollChoices]);
	const isMyRenote = me != null && me.id === rawNote.userId;

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const articleElRef = useRef<HTMLElement | null>(null);
	const menuButtonRef = useRef<HTMLButtonElement | null>(null);
	const renoteButtonRef = useRef<HTMLButtonElement | null>(null);
	const renoteTimeRef = useRef<HTMLButtonElement | null>(null);
	const reactButtonRef = useRef<HTMLButtonElement | null>(null);
	const reactionPickerButtonRef = useRef<HTMLButtonElement | null>(null);
	const clipButtonRef = useRef<HTMLButtonElement | null>(null);
	const likeButtonRef = useRef<HTMLButtonElement | null>(null);
	const [drawerState, setDrawerState] = useState<{
		originEl: HTMLElement;
		items: readonly PakkiMenuItemInput[];
		anchorX?: number;
	} | null>(null);
	const longContentRef = useRef<HTMLDivElement | null>(null);
	const openGalleryRef = useRef<(() => void) | null>(null);
	const standaloneRootLineRef = useRef<HTMLDivElement | null>(null);

	const [isDeleted, setIsDeleted] = useState(false);
	const [showContent, setShowContent] = useState(false);
	const [translating, setTranslating] = useState(false);
	const [translation, setTranslation] = useState<Misskey.entities.NotesTranslateResponse | null>(null);
	const [inReplyToCollapsed, setInReplyToCollapsed] = useState(() => Boolean(noteCtx?.collapseNotesRepliedTo));
	const [canFoldRenote] = useState(() => Boolean(
		noteCtx?.collapseEverything
		|| (noteCtx?.alwaysCollapseRenotes && isRenote)
		|| (noteCtx?.collapseRenotes && isRenote && (
			(me != null && (me.id === rawNote.userId || me.id === appearNote.userId))
			|| appearNote.myReaction != null
		)),
	));

	const [renoteCollapsed, setRenoteCollapsed] = useState(canFoldRenote);

	const computeSoftMute = useCallback((target: Misskey.entities.Note = baseAppearNote) => {
		if (!me) return false as const;
		const wordMute = checkPakkiNoteWordMute(target, me, noteCtx?.mutedWords);
		if (wordMute) return wordMute;
		return checkPakkiSensitiveSoftMute(target, Boolean(noteCtx?.inTimeline && noteCtx?.timelineWithSensitive === false));
	}, [baseAppearNote, me, noteCtx?.inTimeline, noteCtx?.mutedWords, noteCtx?.timelineWithSensitive]);

	const hardMuted = useMemo(() => (
		withHardMute && me ? testPakkiNoteWordMute(appearNote, me, noteCtx?.hardMutedWords) : false
	), [appearNote, me, noteCtx?.hardMutedWords, withHardMute]);

	const [muted, setMuted] = useState<Array<string | readonly string[]> | 'sensitiveMute' | false>(() => computeSoftMute(baseAppearNote));

	const resolveHydratedReactionNote = useCallback((candidate: Misskey.entities.Note): Misskey.entities.Note => {
		if (mock) return candidate;
		const fromStore = getPakkiNote(candidate.id) ?? candidate;
		return overlayPendingPakkiNoteReaction(fromStore, me?.id);
	}, [me?.id, mock]);

	const [reactionNote, setReactionNote] = useState(() => resolveHydratedReactionNote(baseAppearNote));
	const { myReaction, reactions, reactionEmojis } = reactionNote;
	const myReactionRef = useRef<string | null>(myReaction ?? null);
	myReactionRef.current = myReaction ?? null;
	const reactionCount = useMemo(() => reactionTotal(reactionNote), [reactionNote]);
	const changeReaction = useCallback((change: PakkiReactionChange) => {
		const update = (current: Misskey.entities.Note) => updateNoteReaction(current, change);
		const cached = mock ? null : patchPakkiNote(baseAppearNote.id, update);
		setReactionNote((current) => {
			if (current.id !== baseAppearNote.id) return current;
			const next = cached ?? update(current);
			myReactionRef.current = next.myReaction ?? null;
			return next;
		});
	}, [baseAppearNote.id, mock]);
	const [repliesCount, setRepliesCount] = useState<number>(() => appearNote.repliesCount ?? 0);
	const [renoteCount, setRenoteCount] = useState<number>(() => appearNote.renoteCount ?? 0);
	const [standaloneRootLine, setStandaloneRootLine] = useState<{ connected: boolean; scale: number }>({
		connected: false,
		scale: 0,
	});

	const baseAppearNoteRef = useRef(baseAppearNote);
	baseAppearNoteRef.current = baseAppearNote;
	const computeSoftMuteRef = useRef(computeSoftMute);
	computeSoftMuteRef.current = computeSoftMute;

	useEffect(() => {
		setIsDeleted(false);
		setShowContent(false);
		setTranslation(null);
		setTranslating(false);
		if (baseAppearNote.isHidden) {
			capturedPatchRef.current = null;
			setCapturedPatch((prev) => (prev === null ? prev : null));
			setPollChoices((prev) => (prev.length === 0 ? prev : EMPTY_CONTROLLER_POLL_CHOICES));
		} else {
			const stored = mock ? undefined : getPakkiNote(baseAppearNote.id);
			const nextPatch = mock ? null : extractEditPatchIfNewer(baseAppearNoteRef.current, stored);
			capturedPatchRef.current = nextPatch;
			setCapturedPatch((prev) => (prev === null && nextPatch === null ? prev : nextPatch));
			const sourcePoll = nextPatch?.poll ?? stored?.poll ?? baseAppearNoteRef.current.poll;
			const nextChoices = !sourcePoll
				? EMPTY_CONTROLLER_POLL_CHOICES
				: (mock ? sourcePoll.choices : resolvePakkiPollChoices(baseAppearNote.id, sourcePoll));
			setPollChoices((prev) => (areSamePollChoices(prev, nextChoices) ? prev : nextChoices));
		}
		setStandaloneRootLine(prev => prev.connected ? { connected: false, scale: 0 } : prev);
	}, [baseAppearNote.id, baseAppearNote.isHidden, mock]);

	useEffect(() => {
		setMuted(computeSoftMuteRef.current(baseAppearNoteRef.current));
	}, [
		baseAppearNote.id,
		baseAppearNote.text,
		baseAppearNote.cw,
		baseAppearNote.userId,
		baseAppearNote.files,
		me?.id,
		noteCtx?.inTimeline,
		noteCtx?.mutedWords,
		noteCtx?.timelineWithSensitive,
	]);

	const initializedCounts = useRef(false);
	useEffect(() => {
		if (!initializedCounts.current) {
			initializedCounts.current = true;
			return;
		}
		const stored = mock ? undefined : getPakkiNote(baseAppearNote.id);
		const activePatch = mock ? null : (extractEditPatchIfNewer(baseAppearNoteRef.current, stored) ?? capturedPatchRef.current);
		const sourcePoll = activePatch?.poll ?? stored?.poll ?? baseAppearNote.poll;
		const nextChoices = !sourcePoll
			? EMPTY_CONTROLLER_POLL_CHOICES
			: (mock ? sourcePoll.choices : resolvePakkiPollChoices(baseAppearNote.id, sourcePoll));
		setPollChoices((prev) => (areSamePollChoices(prev, nextChoices) ? prev : nextChoices));
		setRepliesCount(baseAppearNote.repliesCount ?? 0);
		setRenoteCount(baseAppearNote.renoteCount ?? 0);
	}, [
		baseAppearNote.id,
		baseAppearNote.poll?.choices,
		baseAppearNote.renoteCount,
		baseAppearNote.repliesCount,
		mock,
	]);

	useEffect(() => {
		const hydrated = resolveHydratedReactionNote(baseAppearNoteRef.current);
		myReactionRef.current = hydrated.myReaction ?? null;
		setReactionNote((prev) => (hasSameReactionFields(prev, hydrated) ? prev : hydrated));
	}, [
		baseAppearNote.id,
		baseAppearNote.myReaction,
		baseAppearNote.reactionCount,
		baseAppearNote.reactionEmojis,
		baseAppearNote.reactions,
		resolveHydratedReactionNote,
	]);

	useEffect(() => {
		if (mock) return undefined;
		let disposed = false;
		let editSyncScheduled = false;
		const syncPollFromLatest = (latest: Misskey.entities.Note | undefined) => {
			if (!latest || baseAppearNoteRef.current.isHidden) return;
			const nextPatch = extractEditPatchIfNewer(baseAppearNoteRef.current, latest);
			const sourcePoll = nextPatch && 'poll' in nextPatch
				? nextPatch.poll
				: (latest.poll ?? baseAppearNoteRef.current.poll);
			if (!sourcePoll) {
				setPollChoices((prev) => (prev.length === 0 ? prev : EMPTY_CONTROLLER_POLL_CHOICES));
				return;
			}
			const nextChoices = resolvePakkiPollChoices(baseAppearNote.id, sourcePoll);
			setPollChoices((prev) => (areSamePollChoices(prev, nextChoices) ? prev : nextChoices));
		};
		const flushEditPatchFromStore = () => {
			editSyncScheduled = false;
			if (disposed) return;
			const latest = getPakkiNote(baseAppearNote.id);
			const nextPatch = extractEditPatchIfNewer(baseAppearNoteRef.current, latest);
			if (!nextPatch) {
				if (capturedPatchRef.current !== null && latest && latest.updatedAt === baseAppearNoteRef.current.updatedAt && latest.text === baseAppearNoteRef.current.text) {
					capturedPatchRef.current = null;
				}
				syncPollFromLatest(latest);
				return;
			}
			const prev = capturedPatchRef.current;
			if (
				prev
				&& prev.updatedAt === nextPatch.updatedAt
				&& prev.visibility === nextPatch.visibility
				&& prev.text === nextPatch.text
				&& prev.cw === nextPatch.cw
				&& (prev.fileIds?.join('\0') ?? '') === (nextPatch.fileIds?.join('\0') ?? '')
				&& prev.files === nextPatch.files
				&& prev.poll === nextPatch.poll
			) {
				syncPollFromLatest(latest);
				return;
			}
			const prevCw = prev !== null ? prev.cw : baseAppearNoteRef.current.cw;
			capturedPatchRef.current = nextPatch;
			setCapturedPatch(nextPatch);
			if (nextPatch.poll) {
				const nextChoices = resolvePakkiPollChoices(baseAppearNote.id, nextPatch.poll);
				setPollChoices((prev) => (areSamePollChoices(prev, nextChoices) ? prev : nextChoices));
			} else if ('poll' in nextPatch) {
				setPollChoices((prev) => (prev.length === 0 ? prev : EMPTY_CONTROLLER_POLL_CHOICES));
			}
			if (nextPatch.cw != null && nextPatch.cw !== prevCw) {
				setShowContent(false);
			}
			setTranslation(null);
			setMuted(computeSoftMuteRef.current({ ...baseAppearNoteRef.current, ...nextPatch }));
		};
		const syncFromStore = () => {
			const latest = getPakkiNote(baseAppearNote.id);
			if (!latest) return;
			myReactionRef.current = latest.myReaction ?? null;
			setReactionNote((prev) => (hasSameReactionFields(prev, latest) ? prev : latest));
			syncPollFromLatest(latest);
			if (!editSyncScheduled && extractEditPatchIfNewer(baseAppearNoteRef.current, latest) != null) {
				editSyncScheduled = true;
				queueMicrotask(flushEditPatchFromStore);
			}
		};
		const initialLatest = getPakkiNote(baseAppearNote.id);
		if (initialLatest) {
			myReactionRef.current = initialLatest.myReaction ?? null;
			setReactionNote((prev) => (hasSameReactionFields(prev, initialLatest) ? prev : initialLatest));
			flushEditPatchFromStore();
		}
		const unsubEntity = subscribePakkiEntityNote(baseAppearNote.id, syncFromStore);
		const unsubSync = subscribePakkiReactionSync((noteId, desired, meta) => {
			if (noteId !== baseAppearNote.id || getPakkiNote(baseAppearNote.id) != null) return;
			setReactionNote((prev) => {
				if (prev.id !== baseAppearNote.id) return prev;
				const overlaid = applyOverlayNoteReaction(prev, desired, meta);
				myReactionRef.current = overlaid.myReaction ?? null;
				return hasSameReactionFields(prev, overlaid) ? prev : { ...prev, ...overlaid };
			});
		});
		return () => {
			disposed = true;
			unsubEntity();
			unsubSync();
		};
	}, [baseAppearNote.id, mock]);

	const onChildrenChangedRef = useRef(onChildrenChanged);
	onChildrenChangedRef.current = onChildrenChanged;
	const noteCtxRef = useRef(noteCtx);
	noteCtxRef.current = noteCtx;

	useEffect(() => {
		if (mock || typeof window === 'undefined') return undefined;
		const ageMs = Date.now() - new Date(baseAppearNote.createdAt).getTime();
		const withinFreshWindow = !Number.isFinite(ageMs) || ageMs < 5 * 60 * 1000;
		if (!forceNoteCapture && (!realtimeEnabled || !withinFreshWindow)) {
			return undefined;
		}
		const targetNoteId = baseAppearNote.id;
		let latestPollVotedKey: string | null = null;
		const subscribedIds = new Set<string>([targetNoteId]);
		if (isRenote && rawNote.id !== targetNoteId) {
			subscribedIds.add(rawNote.id);
		}
		const unsubs: Array<() => void> = [];

		const handleCapturedUpdate = (type: string, body: unknown) => {
			const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
			switch (type) {
				case 'reacted':
				case 'unreacted': {
					if (typeof payload.reaction !== 'string' || !payload.reaction) return;
					const userId = typeof payload.userId === 'string' ? payload.userId : undefined;
					const isOwn = Boolean(me?.id) && userId === me?.id;
					if (isOwn) {
						if (isPakkiNoteReactionPending(targetNoteId, me?.id)) return;
						recordPakkiConfirmedNoteReaction(targetNoteId, type === 'reacted' ? payload.reaction : null);
					}
					changeReaction({
						reaction: payload.reaction,
						remove: type === 'unreacted',
						own: isOwn,
						userId,
						emoji: payload.emoji as PakkiReactionChange['emoji'],
					});
					break;
				}
				case 'pollVoted': {
					const userId = typeof payload.userId === 'string' ? payload.userId : '';
					const choiceIdx = typeof payload.choice === 'number' ? payload.choice : -1;
					if (choiceIdx < 0) return;
					if (getPakkiNote(targetNoteId)?.poll != null) break;
					const key = `${userId}:${choiceIdx}`;
					if (key === latestPollVotedKey) return;
					latestPollVotedKey = key;
					setPollChoices((prev) => {
						const existing = prev[choiceIdx];
						if (!existing) return prev;
						if (me?.id && userId === me.id && existing.isVoted) return prev;
						const next = [...prev];
						next[choiceIdx] = {
							...existing,
							votes: existing.votes + 1,
							...(me?.id && userId === me.id ? { isVoted: true } : {}),
						};
						return next;
					});
					break;
				}
				case 'repliesCountChanged': {
					const delta = payload.delta === -1 ? -1 : payload.delta === 1 ? 1 : 0;
					if (delta !== 0) {
						setRepliesCount((c) => Math.max(0, c + delta));
					}
					break;
				}
				case 'renoteCountChanged': {
					const delta = payload.delta === -1 ? -1 : payload.delta === 1 ? 1 : 0;
					if (delta !== 0) {
						setRenoteCount((c) => Math.max(0, c + delta));
					}
					break;
				}
				case 'childrenChanged': {
					const action = payload.action;
					const childId = payload.childId;
					if ((action === 'added' || action === 'removed') && typeof childId === 'string') {
						onChildrenChangedRef.current?.({ action, childId });
					}
					break;
				}
				case 'updated': {
					const incomingUpdatedAt = typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined;
					const currentUpdatedAt = capturedPatchRef.current?.updatedAt
						?? getPakkiNote(targetNoteId)?.updatedAt
						?? baseAppearNoteRef.current.updatedAt;
					if (incomingUpdatedAt != null && currentUpdatedAt != null && incomingUpdatedAt < currentUpdatedAt) {
						break;
					}
					const rawText = payload.text as string | null | undefined;
					const rawVisibility = payload.visibility as Misskey.entities.Note['visibility'] | undefined;
					const currentPoll = capturedPatchRef.current?.poll
						?? getPakkiNote(targetNoteId)?.poll
						?? baseAppearNoteRef.current.poll;
					const mergedPoll = payload.poll != null
						? mergePakkiEditedNotePoll(
							currentPoll,
							payload.poll as Misskey.entities.Note['poll'],
							Boolean(payload.pollVotesReset),
						)
						: undefined;
					if (payload.pollVotesReset) {
						latestPollVotedKey = null;
					}
					if (mergedPoll) {
						setPollChoices(mergedPoll.choices);
					}
					const patch: CapturedNotePatch = {
						cw: (payload.cw as string | null | undefined) ?? null,
						text: rawText === '' || rawText == null ? null : rawText,
						updatedAt: incomingUpdatedAt,
						...(rawVisibility != null ? { visibility: rawVisibility } : {}),
						tags: Array.isArray(payload.tags) ? (payload.tags as string[]) : undefined,
						emojis: (payload.emojis as Record<string, string> | undefined) ?? undefined,
						fileIds: Array.isArray(payload.fileIds) ? (payload.fileIds as string[]) : undefined,
						files: Array.isArray(payload.files) ? (payload.files as Misskey.entities.DriveFile[]) : undefined,
						...(mergedPoll !== undefined ? { poll: mergedPoll } : {}),
					};
					const prevCw = capturedPatchRef.current !== null ? capturedPatchRef.current.cw : baseAppearNoteRef.current.cw;
					capturedPatchRef.current = patch;
					setCapturedPatch(patch);
					if (patch.cw != null && patch.cw !== prevCw) {
						setShowContent(false);
					}
					setTranslation(null);
					setMuted(computeSoftMute({ ...baseAppearNote, ...patch }));
					patchPakkiNote(targetNoteId, patch);
					break;
				}
				case 'deleted': {
					if (payload.retracted === true) {
						markPakkiNoteRetracted(targetNoteId);
					} else {
						markPakkiNoteDeleted(targetNoteId);
					}
					setIsDeleted(true);
					noteCtxRef.current?.onNoteDeleted?.(targetNoteId);
					break;
				}
			}
		};

		for (const id of subscribedIds) {
			if (id === rawNote.id && id !== targetNoteId) {
				unsubs.push(subscribePakkiNote(id, (type, rawBody) => {
					if (type === 'deleted') {
						const retracted = rawBody != null && typeof rawBody === 'object' && (rawBody as { retracted?: unknown }).retracted === true;
						if (retracted) {
							markPakkiNoteRetracted(id);
						} else {
							markPakkiNoteDeleted(id);
						}
						setIsDeleted(true);
						noteCtxRef.current?.onNoteDeleted?.(id);
					}
				}));
			} else {
				unsubs.push(subscribePakkiNote(id, handleCapturedUpdate));
			}
		}

		return () => {
			for (const unsub of unsubs) unsub();
		};
	}, [
		baseAppearNote.createdAt,
		baseAppearNote.id,
		changeReaction,
		forceNoteCapture,
		isRenote,
		me?.id,
		mock,
		rawNote.id,
		realtimeEnabled,
	]);

	const urls = useMemo(() => (
		extractPakkiPreviewUrls(appearNote.text).filter((url) => appearNote.renote?.url !== url && appearNote.renote?.uri !== url)
	), [appearNote.renote?.uri, appearNote.renote?.url, appearNote.text]);

	const parsedMfm = useMemo(() => (
		appearNote.text ? parseMfmCached(appearNote.text, false) : null
	), [appearNote.text]);

	const currentAntenna = noteCtx?.currentAntenna ?? null;
	const antennaHighlightEnabled = usePakkiAntennaHighlightEnabled(currentAntenna?.id ?? null);
	const antennaHighlightKeywords = useMemo(() => (
		resolveNoteMatchedKeywords(currentAntenna, appearNote, {
			enabled: antennaHighlightEnabled,
			isRenote,
		})
	), [antennaHighlightEnabled, appearNote.cw, appearNote.text, currentAntenna, isRenote]);
	const antennaHighlightCaseSensitive = currentAntenna?.caseSensitive ?? false;

	const isLong = useMemo(() => shouldCollapsePakkiNote(appearNote, urls), [appearNote, urls]);

	const {
		collapsed,
		setCollapsed,
		isAnimating: longCollapseAnimating,
	} = usePakkiHeightCollapse({
		elRef: longContentRef,
		initialCollapsed: appearNote.cw == null && isLong,
		resetKey: appearNote.id,
	});

	const disableReactionsViewer = Boolean(noteCtx?.disableReactionsViewer);
	const enableTranslateButton = Boolean(noteCtx?.enableTranslateButton);
	const canTranslate = Boolean(me && noteCtx?.canTranslate);
	const isEnabledUrlPreview = (noteCtx?.enableUrlPreview ?? true) && !noteCtx?.disableUrlPreview;
	const canRenote = ['public', 'home'].includes(appearNote.visibility)
		|| (appearNote.visibility === 'followers' && appearNote.userId === me?.id);
	const canPakkiRenote = canRenote && (!appearNote.channel || Boolean(appearNote.channel.allowRenoteToExternal));

	const navigatePath = useCallback((path: string, ev?: ReactMouseEvent<HTMLElement>) => {
		ev?.stopPropagation();
		if (ev && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
		} else if (ev) {
			return;
		}
		if (noteCtx?.onNavigate) {
			noteCtx.onNavigate(path);
		} else if (bridge) {
			bridge.actions.navigate(path);
		}
	}, [bridge, noteCtx]);

	const resolveReactionEmojiMeta = useCallback((reaction: string): { name: string; url: string } | undefined => {
		if (!reaction.startsWith(':')) return undefined;
		const bare = getEmojiNameFromReaction(reaction);
		if (!bare) return undefined;
		const localKey = `${bare}@.`;
		const url = reactionEmojis[bare]
			?? reactionEmojis[localKey]
			?? reactionEmojis[reaction]
			?? appearNote.emojis?.[bare]
			?? appearNote.emojis?.[localKey]
			?? mfmCtx?.getLocalCustomEmojiUrl?.(bare);
		return url ? { name: bare, url } : undefined;
	}, [appearNote.emojis, mfmCtx, reactionEmojis]);

	const applyLocalReactionSet = useCallback((reaction: string, emojiMeta?: { name: string; url: string }) => {
		const prevMine = myReactionRef.current;
		changeReaction({ reaction, own: true, remove: false, emoji: emojiMeta });
		if (prevMine != null) onRemoveReaction?.(prevMine);
		onReaction?.(reaction);
	}, [changeReaction, onReaction, onRemoveReaction]);

	const applyLocalReactionUndo = useCallback((reaction?: string | null) => {
		const target = reaction ?? myReactionRef.current;
		if (target == null) return;
		changeReaction({ reaction: target, own: true, remove: true });
		onRemoveReaction?.(target);
	}, [changeReaction, onRemoveReaction]);

	const handleViewerReactionToggled = useCallback((emoji: string, delta: number) => {
		if (delta < 0) applyLocalReactionUndo(emoji);
		else if (delta > 0) applyLocalReactionSet(emoji);
	}, [applyLocalReactionSet, applyLocalReactionUndo]);

	const pakkiRenote = usePakkiRenote({
		noteId: appearNote.id,
		getRenoteCount: () => renoteCount,
		canRenote: () => canPakkiRenote,
		initialIsMyPureRenote: isPakkiUi && isRenote && isMyRenote,
		checkServerRenoteState: async () => {
			if (mock || !me) return false;
			if (noteCtx?.checkMyRenoteState) {
				return await noteCtx.checkMyRenoteState(appearNote.id);
			}
			try {
				const state = await pakkiApi<{ myRenoteId?: string | null }>('notes/state', { noteId: appearNote.id });
				return state.myRenoteId != null;
			} catch {
				return false;
			}
		},
		onCreateRenote: async () => {
			if (mock) {
				setRenoteCount((c) => c + 1);
				return true;
			}
			if (noteCtx?.onRequireLogin && !(await noteCtx.onRequireLogin(appearNote.id))) {
				return false;
			}
			if (renoteButtonRef.current) noteCtx?.onPlayRipple?.(renoteButtonRef.current);
			if (noteCtx?.onCreateRenote) {
				const ok = await noteCtx.onCreateRenote(appearNote);
				if (ok) setRenoteCount((c) => c + 1);
				return ok;
			}
			try {
				const visibility = smallerPakkiRenoteVisibility(
					appearNote.visibility,
					noteCtx?.defaultNoteVisibility ?? 'public',
				);
				const finalVis = appearNote.channel?.isSensitive
					? smallerPakkiRenoteVisibility(visibility, 'home')
					: visibility;
				const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
					localOnly: noteCtx?.defaultNoteLocalOnly ?? false,
					visibility: finalVis,
					renoteId: appearNote.id,
				});
				setPakkiMyRenoteId(appearNote.id, res.createdNote.id);
				setRenoteCount((c) => c + 1);
				pakkiToast(pakkiI18n.ts.renoted);
				return true;
			} catch (err) {
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
				return false;
			}
		},
		onDeleteRenote: async () => {
			if (mock) {
				setRenoteCount((c) => Math.max(0, c - 1));
				return true;
			}
			if (noteCtx?.onRequireLogin && !(await noteCtx.onRequireLogin(appearNote.id))) {
				return false;
			}
			if (noteCtx?.onDeleteRenote) {
				const ok = await noteCtx.onDeleteRenote(appearNote, rawNote);
				if (ok) setRenoteCount((c) => Math.max(0, c - 1));
				return ok;
			}
			try {
				await pakkiApi('notes/unrenote', { noteId: appearNote.id });
				setRenoteCount((c) => Math.max(0, c - 1));
				const trackedRenoteId = getPakkiMyRenoteId(appearNote.id);
				if (trackedRenoteId) {
					setPakkiMyRenoteId(appearNote.id, null);
					noteCtx?.onNoteDeleted?.(trackedRenoteId);
				}
				if (isRenote && isMyRenote) {
					setIsDeleted(true);
					noteCtx?.onNoteDeleted?.(rawNote.id);
				}
				pakkiToast(pakkiI18n.ts.unrenote);
				return true;
			} catch (err) {
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
				return false;
			}
		},
	});

	const submitReaction = useCallback(async (emoji: string, touch = false) => {
		if (mock) {
			applyLocalReactionSet(emoji);
			return;
		}
		if (noteCtx?.onToggleReaction) {
			const lockToken = acquirePakkiReactionLock(appearNote.id);
			if (lockToken == null) return;
			try {
				if (noteCtx.onRequireLogin && !(await noteCtx.onRequireLogin(appearNote.id))) {
					return;
				}
				if (!isPakkiReactionLockActive(appearNote.id, lockToken)) return;
				if (!myReactionRef.current && noteCtx.confirmOnReact) {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						text: pakkiI18n.tsx.reactAreYouSure({ emoji: emoji.replace('@.', '') }),
					});
					if (canceled || !isPakkiReactionLockActive(appearNote.id, lockToken)) return;
				}
				if (touch) noteCtx.onReactFeedback?.(true);
				const targetBtn = likeButtonRef.current ?? reactButtonRef.current;
				if (targetBtn && (!isPakkiUi || appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer)) {
					noteCtx.onPlayRipple?.(targetBtn);
				}
				await noteCtx.onToggleReaction(appearNote.id, emoji, myReactionRef.current);
				if (!isPakkiReactionLockActive(appearNote.id, lockToken)) return;
				applyLocalReactionSet(emoji);
			} catch (err) {
				if (!isPakkiReactionLockActive(appearNote.id, lockToken)) return;
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
			} finally {
				releasePakkiReactionLock(appearNote.id, lockToken);
			}
			return;
		}

		if (noteCtx?.onRequireLogin && !(await noteCtx.onRequireLogin(appearNote.id))) {
			return;
		}
		const baselineBeforeConfirm = myReactionRef.current;
		if (!baselineBeforeConfirm && noteCtx?.confirmOnReact) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.tsx.reactAreYouSure({ emoji: emoji.replace('@.', '') }),
			});
			if (canceled || myReactionRef.current !== baselineBeforeConfirm) return;
		}
		const previous = myReactionRef.current;
		if (sameReactionKey(previous, emoji)) return;

		// The picker confirms its own tap before its closing animation.
		if (touch) noteCtx?.onReactFeedback?.(true);
		const targetBtn = likeButtonRef.current ?? reactButtonRef.current;
		if (targetBtn && (!isPakkiUi || appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer)) {
			noteCtx?.onPlayRipple?.(targetBtn);
		}
		const emojiMeta = resolveReactionEmojiMeta(emoji);
		applyLocalReactionSet(emoji, emojiMeta);
		enqueuePakkiNoteReaction({
			noteId: appearNote.id,
			previousReaction: previous,
			nextReaction: emoji,
			emoji: emojiMeta,
			accountId: me?.id,
		});
	}, [appearNote.id, appearNote.reactionAcceptance, applyLocalReactionSet, disableReactionsViewer, isPakkiUi, me?.id, mock, noteCtx, resolveReactionEmojiMeta]);

	const getEmojiReactionAction = useCallback((emoji: string) => {
		if (sameReactionKey(myReaction, emoji) || noteCtx?.canReactEmoji?.(emoji) === false) return;
		if (emoji.startsWith(':') && noteCtx?.isLocalEmojiAvailable?.(getEmojiNameFromReaction(emoji), baseAppearNoteRef.current) === false) return;
		return () => submitReaction(emoji);
	}, [myReaction, noteCtx, submitReaction]);

	const undoReaction = useCallback(async () => {
		const currentMine = myReactionRef.current;
		if (currentMine == null) return;
		if (mock) {
			applyLocalReactionUndo(currentMine);
			return;
		}
		if (noteCtx?.onToggleReaction) {
			const lockToken = acquirePakkiReactionLock(appearNote.id);
			if (lockToken == null) return;
			try {
				await noteCtx.onToggleReaction(appearNote.id, currentMine, currentMine);
				if (!isPakkiReactionLockActive(appearNote.id, lockToken)) return;
				applyLocalReactionUndo(currentMine);
			} catch (err) {
				if (!isPakkiReactionLockActive(appearNote.id, lockToken)) return;
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
			} finally {
				releasePakkiReactionLock(appearNote.id, lockToken);
			}
			return;
		}

		applyLocalReactionUndo(currentMine);
		enqueuePakkiNoteReaction({
			noteId: appearNote.id,
			previousReaction: currentMine,
			nextReaction: null,
			accountId: me?.id,
		});
	}, [appearNote.id, applyLocalReactionUndo, me?.id, mock, noteCtx]);

	const openReactionPicker = useCallback((anchorOverrideEl?: HTMLElement | null) => {
		if (appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer) {
			void submitReaction(PAKKI_DEFAULT_REACTION);
			return;
		}
		rootElRef.current?.blur();
		if (noteCtx?.onOpenReactionPicker) {
			const anchorEl = anchorOverrideEl ?? reactionPickerButtonRef.current ?? reactButtonRef.current;
			noteCtx.onOpenReactionPicker(anchorEl, rawNote, (emoji) => {
				void submitReaction(emoji);
			});
			return;
		}
		void submitReaction(PAKKI_DEFAULT_REACTION);
	}, [appearNote.reactionAcceptance, disableReactionsViewer, noteCtx, rawNote, submitReaction]);

	const handleOpenReactionPickerFromFooter = useCallback((anchorEl?: HTMLElement | null) => {
		openReactionPicker(anchorEl ?? reactionPickerButtonRef.current);
	}, [openReactionPicker]);

	const reactBtnHandlers = usePakkiReactButton({
		getMyReaction: () => myReaction,
		canPickCustom: () => appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer,
		onQuickHeart: (event) => { void submitReaction(PAKKI_DEFAULT_REACTION, isPakkiTouchClick(event)); },
		onUndo: () => { void undoReaction(); },
		onOpenPicker: openReactionPicker,
	});

	const handleToggleReact = useCallback(() => {
		if (myReaction == null) {
			openReactionPicker();
		} else {
			void undoReaction();
		}
	}, [myReaction, openReactionPicker, undoReaction]);

	const handleReply = useCallback(() => {
		if (mock) return;
		noteCtx?.onReply?.(appearNote);
	}, [appearNote, mock, noteCtx]);

	const handleQuote = useCallback(() => {
		if (mock) return;
		noteCtx?.onQuote?.(appearNote);
	}, [appearNote, mock, noteCtx]);

	const handleTranslate = useCallback(async () => {
		if (mock || !canTranslate || translating || translation != null) return;
		setCollapsed(false);
		setTranslating(true);
		try {
			const targetLang = noteCtx?.lang ?? 'en-US';
			const result = noteCtx?.onTranslateNote
				? await noteCtx.onTranslateNote(appearNote.id, targetLang)
				: await pakkiApi<Misskey.entities.NotesTranslateResponse>('notes/translate', {
					noteId: appearNote.id,
					targetLang,
				});
			setTranslation(result);
		} catch {
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setTranslating(false);
		}
	}, [appearNote.id, canTranslate, mock, noteCtx, setCollapsed, translating, translation]);

	const buildFallbackDrawerItems = useCallback((): PakkiMenuItemInput[] => {
		const path = notePage(appearNote);
		const items: PakkiMenuItemInput[] = [{
			type: 'link',
			text: pakkiI18n.ts.info,
			icon: 'ti ti-info-circle',
			to: path,
		}, {
			text: pakkiI18n.ts.copy,
			icon: 'ti ti-link',
			action: () => {
				if (typeof window !== 'undefined' && window.navigator?.clipboard?.writeText) {
					void window.navigator.clipboard.writeText(path).catch(() => {});
				}
				pakkiToast(pakkiI18n.ts.copiedToClipboard);
			},
		}];
		if (canTranslate) {
			items.push({
				text: pakkiI18n.ts.translate,
				icon: 'ti ti-language',
				action: () => { void handleTranslate(); },
			});
		}
		return items;
	}, [appearNote, canTranslate, handleTranslate]);

	const closeNoteDrawer = useCallback(() => {
		setDrawerState(null);
	}, []);

	const openPakkiNoteDrawer = useCallback((originOverrideEl?: HTMLElement | null, anchorX?: number) => {
		if (mock) return;
		const helpers = {
			translate: () => { void handleTranslate(); },
			currentClip: noteCtx?.currentClip ?? null,
		};
		const originEl = originOverrideEl ?? (embeddedInThread ? articleElRef.current : rootElRef.current);
		if (originEl && noteCtx?.onOpenNoteDrawer) {
			noteCtx.onOpenNoteDrawer(originEl, rawNote, helpers, anchorX);
			return;
		}
		if (originEl) {
			const items = noteCtx?.getNoteMenuItems
				? noteCtx.getNoteMenuItems(rawNote, helpers)
				: buildFallbackDrawerItems();
			setDrawerState({ originEl, items, anchorX });
			return;
		}
		noteCtx?.onOpenNoteMenu?.(reactionPickerButtonRef.current ?? menuButtonRef.current, rawNote, helpers);
	}, [buildFallbackDrawerItems, embeddedInThread, handleTranslate, mock, noteCtx, rawNote]);

	const handleShowMenu = useCallback(() => {
		if (mock) return;
		if (isPakkiUi) {
			openPakkiNoteDrawer();
			return;
		}
		noteCtx?.onOpenNoteMenu?.(menuButtonRef.current, rawNote, {
			translate: () => { void handleTranslate(); },
			currentClip: noteCtx?.currentClip ?? null,
		});
	}, [handleTranslate, isPakkiUi, mock, noteCtx, openPakkiNoteDrawer, rawNote]);

	const handleClip = useCallback(() => {
		if (mock) return;
		noteCtx?.onOpenClipMenu?.(clipButtonRef.current, rawNote, noteCtx?.currentClip ?? null);
	}, [mock, noteCtx, rawNote]);

	const handleShowRenoteMenu = useCallback(() => {
		if (mock && !noteCtx?.onOpenRenoteMenu) return;
		if (noteCtx?.onOpenRenoteMenu) {
			noteCtx.onOpenRenoteMenu(renoteTimeRef.current, rawNote, appearNote);
			return;
		}
		const items: PakkiMenuItemInput[] = [{
			type: 'link',
			text: pakkiI18n.ts.renoteDetails,
			icon: 'ti ti-info-circle',
			to: notePage(rawNote),
		}, {
			text: pakkiI18n.ts.copyLinkRenote,
			icon: 'ti ti-link',
			action: () => {
				if (typeof window !== 'undefined' && window.navigator?.clipboard?.writeText) {
					void window.navigator.clipboard.writeText(notePage(rawNote)).catch(() => {});
				}
				pakkiToast(pakkiI18n.ts.copiedToClipboard);
			},
		}];
		if (isMyRenote) {
			items.push({ type: 'divider' });
			items.push({
				text: pakkiI18n.ts.unrenote,
				icon: 'ti ti-trash',
				danger: true,
				action: async () => {
					await pakkiApi('notes/delete', { noteId: rawNote.id });
					setPakkiMyRenoted(appearNote.id, false);
					setPakkiMyRenoteId(appearNote.id, null);
					setIsDeleted(true);
					noteCtx?.onNoteDeleted?.(rawNote.id);
				},
			});
		}
		void pakkiPopupMenu(items, renoteTimeRef.current);
	}, [appearNote, isMyRenote, mock, noteCtx, rawNote]);

	const handleContextMenu = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		if (mock || isFloatingDrawerCard) return;
		if (isPakkiUi) {
			if (!canTriggerPakkiNoteContextMenu(ev.target)) return;
			ev.preventDefault();
			ev.stopPropagation();
			openPakkiNoteDrawer(undefined, ev.clientX);
			return;
		}
		if (ev.target instanceof Element && ev.target.closest('a, [href]') != null) return;
		if (typeof window !== 'undefined' && window.getSelection()?.toString() !== '') return;
		ev.stopPropagation();
		if (noteCtx?.useReactionPickerForContextMenu) {
			ev.preventDefault();
			openReactionPicker();
			return;
		}
		noteCtx?.onOpenNoteContextMenu?.(ev, rawNote, {
			translate: () => { void handleTranslate(); },
			currentClip: noteCtx?.currentClip ?? null,
		});
	}, [handleTranslate, isPakkiUi, mock, noteCtx, openPakkiNoteDrawer, openReactionPicker, rawNote]);

	useEffect(() => {
		if (!isPakkiUi || mock || isFloatingDrawerCard || typeof window === 'undefined') return undefined;
		const targetEl = embeddedInThread ? articleElRef.current : rootElRef.current;
		if (!targetEl) return undefined;

		let hintTimer: number | null = null;
		let triggerTimer: number | null = null;
		let activePointerId: number | null = null;
		let startX = 0;
		let startY = 0;
		let blockTouchContextMenu = false;
		let releaseSelectSuppress: (() => void) | null = null;
		let releaseResidualEvents: (() => void) | null = null;
		let releaseHoldFeedback: (() => void) | null = null;

		const releaseSuppression = () => {
			releaseSelectSuppress?.();
			releaseSelectSuppress = null;
		};

		let scrollCancelBound = false;

		const onScrollCancel = () => {
			if (activePointerId != null) {
				clearTimers();
				clearContextBlocker();
			}
		};

		const bindScrollCancel = () => {
			if (scrollCancelBound) return;
			scrollCancelBound = true;
			window.addEventListener('scroll', onScrollCancel, { capture: true, passive: true });
		};

		const unbindScrollCancel = () => {
			if (!scrollCancelBound) return;
			scrollCancelBound = false;
			window.removeEventListener('scroll', onScrollCancel, true);
		};

		const clearTimers = () => {
			if (hintTimer != null) {
				window.clearTimeout(hintTimer);
				hintTimer = null;
			}
			if (triggerTimer != null) {
				window.clearTimeout(triggerTimer);
				triggerTimer = null;
			}
			activePointerId = null;
			unbindScrollCancel();
			releaseSuppression();
			delete targetEl.dataset.pakkiPressHolding;
		};

		const onWindowTouchContextBlock = (ev: MouseEvent) => {
			if (!blockTouchContextMenu) return;
			ev.preventDefault();
			ev.stopPropagation();
			ev.stopImmediatePropagation?.();
		};

		const clearContextBlocker = () => {
			blockTouchContextMenu = false;
			window.removeEventListener('contextmenu', onWindowTouchContextBlock, true);
			releaseResidualEvents?.();
			releaseResidualEvents = null;
		};

		const beginPendingSuppression = () => {
			clearContextBlocker();
			blockTouchContextMenu = true;
			window.addEventListener('contextmenu', onWindowTouchContextBlock, true);
			releaseSuppression();
			releaseSelectSuppress = acquirePakkiSelectionSuppression(targetEl);
		};

		const onPointerDown = (ev: PointerEvent) => {
			if (ev.pointerType === 'mouse' || ev.isPrimary === false) return;
			if (!canTriggerPakkiNoteLongPress(ev.target, ev.clientX, ev.clientY, targetEl)) return;
			clearTimers();
			beginPendingSuppression();
			activePointerId = ev.pointerId;
			bindScrollCancel();
			startX = ev.clientX;
			startY = ev.clientY;
			hintTimer = window.setTimeout(() => {
				hintTimer = null;
				if (activePointerId === ev.pointerId) {
					targetEl.dataset.pakkiPressHolding = 'menu';
				}
			}, PAKKI_NOTE_MENU_PRESS_HINT_MS);
			triggerTimer = window.setTimeout(() => {
				triggerTimer = null;
				hintTimer = null;
				activePointerId = null;
				unbindScrollCancel();
				releaseSuppression();
				clearPakkiWindowSelection();
				delete targetEl.dataset.pakkiPressHolding;
				clearContextBlocker();
				releaseHoldFeedback?.();
				releaseHoldFeedback = triggerPakkiHold(ev, bridge?.actions.triggerHaptic);
				releaseResidualEvents = consumeDismissPress(ev, [
					'pointerup', 'mouseup', 'touchend', 'selectstart', 'click', 'contextmenu',
				]);
				openPakkiNoteDrawer(targetEl, startX);
			}, PAKKI_NOTE_MENU_LONG_PRESS_MS);
		};

		const onTouchStart = (ev: TouchEvent) => {
			if (activePointerId != null || ev.touches.length !== 1) return;
			const touch = ev.touches[0];
			if (!touch) return;
			if (canTriggerPakkiNoteLongPress(ev.target, touch.clientX, touch.clientY, targetEl)) {
				releaseSuppression();
				releaseSelectSuppress = acquirePakkiSelectionSuppression(targetEl);
			}
		};

		const onPointerMove = (ev: PointerEvent) => {
			if (activePointerId == null || ev.pointerId !== activePointerId) return;
			if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > PAKKI_NOTE_MENU_CANCEL_MOVE_PX) {
				clearTimers();
				clearContextBlocker();
			}
		};

		const onPointerEnd = (ev: PointerEvent) => {
			if (activePointerId == null || ev.pointerId !== activePointerId) return;
			clearTimers();
			clearContextBlocker();
		};

		const onContextMenuTarget = (ev: MouseEvent) => {
			if (blockTouchContextMenu) {
				ev.preventDefault();
				ev.stopPropagation();
				return;
			}
			if (ev.defaultPrevented || !canTriggerPakkiNoteContextMenu(ev.target)) return;
			ev.preventDefault();
			ev.stopPropagation();
			openPakkiNoteDrawer(targetEl, ev.clientX);
		};

		targetEl.addEventListener('pointerdown', onPointerDown, { passive: true });
		targetEl.addEventListener('touchstart', onTouchStart, { passive: true });
		targetEl.addEventListener('touchend', releaseSuppression, { passive: true });
		targetEl.addEventListener('touchcancel', releaseSuppression, { passive: true });
		targetEl.addEventListener('pointermove', onPointerMove, { passive: true });
		targetEl.addEventListener('pointerup', onPointerEnd, { passive: true });
		targetEl.addEventListener('pointercancel', onPointerEnd, { passive: true });
		targetEl.addEventListener('contextmenu', onContextMenuTarget);

		return () => {
			clearTimers();
			clearContextBlocker();
			releaseHoldFeedback?.();
			targetEl.removeEventListener('pointerdown', onPointerDown);
			targetEl.removeEventListener('touchstart', onTouchStart);
			targetEl.removeEventListener('touchend', releaseSuppression);
			targetEl.removeEventListener('touchcancel', releaseSuppression);
			targetEl.removeEventListener('pointermove', onPointerMove);
			targetEl.removeEventListener('pointerup', onPointerEnd);
			targetEl.removeEventListener('pointercancel', onPointerEnd);
			targetEl.removeEventListener('contextmenu', onContextMenuTarget);
		};
	}, [bridge, embeddedInThread, isFloatingDrawerCard, isPakkiUi, mock, openPakkiNoteDrawer]);

	const handleNoteClickToOpen = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (mock || !noteCtx?.noteClickToOpen) return;
		ev.stopPropagation();
		if (ev.target instanceof Element && ev.target.closest('a, button, [role="button"], input, textarea, summary, label') != null) {
			return;
		}
		const selection = typeof window !== 'undefined' ? window.document.getSelection() : null;
		if (!selection || selection.toString().length === 0) {
			if (noteCtx.onNoteClick) {
				noteCtx.onNoteClick(appearNote, ev);
			} else {
				navigatePath(`/notes/${appearNote.id}`);
			}
		}
	}, [appearNote, mock, navigatePath, noteCtx]);

	const handleKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLDivElement>) => {
		if (ev.defaultPrevented || ev.nativeEvent.isComposing || ev.keyCode === 229 || !ownsPakkiFocus(ev.currentTarget)) return;
		const target = ev.target instanceof Element ? ev.target : null;
		if (target && target.closest('input, textarea, select, [contenteditable="true"]') != null) {
			return;
		}
		const key = ev.key.toLowerCase();
		if (key === 'r') {
			if (!renoteCollapsed) handleReply();
		} else if (key === 'e' || key === 'a' || ev.key === '+') {
			if (!renoteCollapsed) openReactionPicker();
		} else if (key === 'q') {
			if (!renoteCollapsed && canPakkiRenote) handleQuote();
		} else if (key === 'm') {
			if (!renoteCollapsed) handleShowMenu();
		} else if (key === 'c') {
			if (!renoteCollapsed && noteCtx?.showClipButtonInNoteFooter) handleClip();
		} else if (key === 'o') {
			if (!renoteCollapsed) openGalleryRef.current?.();
		} else if (key === 'v' || ev.key === 'Enter') {
			if (ev.key === 'Enter' && target?.closest('button, a')) return;
			if (renoteCollapsed) {
				setRenoteCollapsed(false);
				setInReplyToCollapsed(false);
			} else if (appearNote.cw != null) {
				setShowContent((v) => !v);
			} else if (isLong) {
				setCollapsed(!collapsed);
			} else if (canFoldRenote) {
				setRenoteCollapsed(true);
			}
		} else if (ev.key === 'Escape') {
			rootElRef.current?.blur();
		} else if (ev.key === 'ArrowUp' || key === 'k' || (ev.key === 'Tab' && ev.shiftKey)) {
			ev.preventDefault();
			focusPrevPakkiNote(rootElRef.current);
		} else if (ev.key === 'ArrowDown' || key === 'j' || (ev.key === 'Tab' && !ev.shiftKey)) {
			ev.preventDefault();
			focusNextPakkiNote(rootElRef.current);
		}
	}, [appearNote.cw, canFoldRenote, canPakkiRenote, collapsed, handleClip, handleQuote, handleReply, handleShowMenu, isLong, noteCtx?.showClipButtonInNoteFooter, openReactionPicker, renoteCollapsed, setCollapsed]);

	const onStandaloneFoldLine = useCallback((payload: { connected: boolean; scale: number }) => {
		const lineEl = standaloneRootLineRef.current;
		if (lineEl) {
			applyPakkiThreadLineDomStyle(lineEl, payload.scale);
			if (payload.scale > 0.001 && payload.scale < 0.999) return;
		}
		setStandaloneRootLine(prev => prev.scale === payload.scale && prev.connected === payload.connected ? prev : payload);
	}, []);

	const isPakkiThreadMode = (
		!embeddedInThread
		&& isPakkiUi
		&& Boolean(appearNote.replyId)
		&& !renoteCollapsed
		&& !inReplyToCollapsed
		&& !isRenote
		&& !pinned
	);

	return {
		noteCtx,
		isPakkiUi,
		rawNote,
		isRenote,
		appearNote,
		rootElRef,
		articleElRef,
		menuButtonRef,
		renoteButtonRef,
		renoteTimeRef,
		reactButtonRef,
		reactionPickerButtonRef,
		clipButtonRef,
		likeButtonRef,
		drawerOpen: drawerState != null,
		drawerOriginEl: drawerState?.originEl ?? null,
		drawerItems: drawerState?.items ?? null,
		drawerAnchorX: drawerState?.anchorX,
		closeNoteDrawer,
		handleOpenReactionPickerFromFooter,
		longContentRef,
		openGalleryRef,
		standaloneRootLineRef,
		isDeleted,
		showContent,
		setShowContent,
		translating,
		translation,
		setTranslation,
		inReplyToCollapsed,
		setInReplyToCollapsed,
		canFoldRenote,
		renoteCollapsed,
		setRenoteCollapsed,
		hardMuted,
		muted,
		setMuted,
		myReaction,
		reactions,
		reactionEmojis,
		repliesCount,
		renoteCount,
		reactionCount,
		standaloneRootLine,
		urls,
		parsedMfm,
		antennaHighlightKeywords,
		antennaHighlightCaseSensitive,
		isLong,
		collapsed,
		setCollapsed,
		longCollapseAnimating,
		disableReactionsViewer,
		enableTranslateButton,
		canTranslate,
		isEnabledUrlPreview,
		canRenote,
		canPakkiRenote,
		isPakkiThreadMode,
		pakkiRenote,
		reactBtnHandlers,
		navigatePath,
		handleViewerReactionToggled,
		submitReaction,
		getEmojiReactionAction: appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer ? undefined : getEmojiReactionAction,
		handleToggleReact,
		handleReply,
		handleQuote,
		handleTranslate,
		handleShowMenu,
		handleClip,
		handleShowRenoteMenu,
		handleContextMenu,
		handleNoteClickToOpen,
		handleKeyDown,
		onStandaloneFoldLine,
	};
}
