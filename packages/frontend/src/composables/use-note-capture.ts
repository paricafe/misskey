/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { effectScope, inject, onUnmounted, reactive, watch } from 'vue';
import type { EffectScope, Reactive } from 'vue';
import * as Misskey from 'misskey-js';
import { EventEmitter } from 'eventemitter3';
import { isNavigatorOnline } from '@@/js/network.js';
import { detectNetClass } from '@@/js/telemetry/index.js';
import {
	applyOverlayNoteReaction,
	areNoteReactionsEqual,
	canonicalizeNoteReaction,
	createNoteReactionOutbox,
	readStoredCurrentAccountId,
} from '@@/js/note-reaction-outbox.js';
import type { NoteUpdatedEvent } from 'misskey-js/streaming.types.js';
import { useStream } from '@/stream.js';
import { $i } from '@/i.js';
import { store } from '@/store.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { prefer } from '@/preferences.js';
import { globalEvents } from '@/events.js';
import type { NoteStreamUpdatedPayload } from '@/events.js';
import { DI } from '@/di.js';

function normalizeReactionName(name: string): string {
	return canonicalizeNoteReaction(name) ?? '';
}

export const noteEvents = new EventEmitter<{
	[ev: `reacted:${string}`]: (ctx: { userId: Misskey.entities.User['id']; reaction: string; emoji?: { name: string; url: string; } | null; }) => void;
	[ev: `unreacted:${string}`]: (ctx: { userId: Misskey.entities.User['id']; reaction: string; emoji?: { name: string; url: string; } | null; forceOwnClear?: boolean; }) => void;
	[ev: `pollVoted:${string}`]: (ctx: { userId: Misskey.entities.User['id']; choice: number; }) => void;
	[ev: `repliesCountChanged:${string}`]: (ctx: { delta: 1 | -1 }) => void;
	[ev: `renoteCountChanged:${string}`]: (ctx: { delta: 1 | -1 }) => void;
	[ev: `childrenChanged:${string}`]: (ctx: { action: 'added' | 'removed'; childId: Misskey.entities.Note['id'] }) => void;
	[ev: `deleted:${string}`]: () => void;
	[ev: `updated:${string}`]: (ctx: {
		cw: string | null;
		text: string;
		updatedAt: string;
		visibility?: Misskey.entities.Note['visibility'];
		tags?: string[];
		emojis?: Record<string, string>;
		fileIds?: string[];
		files?: Misskey.entities.DriveFile[];
		poll?: Misskey.entities.Note['poll'];
		pollVotesReset?: boolean;
	}) => void;
	[ev: `refreshed:${string}`]: (ctx: { source: Reactive<ReactiveNoteData>; data: ReactiveNoteData; hasPoll: boolean }) => void;
}>();

const LAST_REACTION_MUTATION_MAX = 256;
const CONFIRMED_REACTION_MAX = 512;
const RECENT_DELETED_NOTES_MAX = 1000;
let reactionMutationSeq = 0;
let contentMutationSeq = 0;
const lastReactionMutationSeq = new Map<string, number>();
const lastPollMutationSeq = new Map<string, number>();
const lastEditMutationSeq = new Map<string, number>();
const confirmedReactionsByNoteId = new Map<string, string | null>();
const recentlyDeletedNoteIds = new Set<string>();

function recordBoundedSeq(map: Map<string, number>, noteId: string, seq: number): void {
	if (map.has(noteId)) {
		map.delete(noteId);
	} else if (map.size >= LAST_REACTION_MUTATION_MAX) {
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}
	map.set(noteId, seq);
}

function recordReactionMutation(noteId: string): void {
	recordBoundedSeq(lastReactionMutationSeq, noteId, ++reactionMutationSeq);
}

function recordPollMutation(noteId: string): void {
	recordBoundedSeq(lastPollMutationSeq, noteId, ++contentMutationSeq);
}

function recordEditMutation(noteId: string): void {
	recordBoundedSeq(lastEditMutationSeq, noteId, ++contentMutationSeq);
}

function markRecentlyDeletedNoteId(noteId: string): void {
	recentlyDeletedNoteIds.delete(noteId);
	recentlyDeletedNoteIds.add(noteId);
	while (recentlyDeletedNoteIds.size > RECENT_DELETED_NOTES_MAX) {
		const oldest = recentlyDeletedNoteIds.values().next().value;
		if (oldest === undefined) break;
		recentlyDeletedNoteIds.delete(oldest);
	}
}

function isDeletedNestedNote(note: Misskey.entities.Note): boolean {
	if (recentlyDeletedNoteIds.has(note.id)) return true;
	return Misskey.note.isPureRenote(note) && recentlyDeletedNoteIds.has(note.renoteId);
}

function setConfirmedReactionBaseline(noteId: string, reaction: string | null): void {
	if (confirmedReactionsByNoteId.has(noteId)) {
		confirmedReactionsByNoteId.delete(noteId);
	} else if (confirmedReactionsByNoteId.size >= CONFIRMED_REACTION_MAX) {
		const oldest = confirmedReactionsByNoteId.keys().next().value;
		if (oldest !== undefined) confirmedReactionsByNoteId.delete(oldest);
	}
	confirmedReactionsByNoteId.set(noteId, reaction);
}

const noteReactionOutbox = createNoteReactionOutbox({
	getAccountId: () => $i?.id ?? readStoredCurrentAccountId(),
	sendCreate: async ({ noteId, reaction, idempotencyKey, timeoutMs, keepalive, signal }) => {
		await misskeyApi('notes/reactions/create', { noteId, reaction }, undefined, signal, {
			idempotencyKey,
			timeoutMs,
			keepalive,
			silent: true,
		});
	},
	sendDelete: async ({ noteId, idempotencyKey, timeoutMs, keepalive, signal }) => {
		await misskeyApi('notes/reactions/delete', { noteId }, undefined, signal, {
			idempotencyKey,
			timeoutMs,
			keepalive,
			silent: true,
		});
	},
	onSettled: ({ noteId, outcome, desired }) => {
		if (outcome === 'converged') {
			setConfirmedReactionBaseline(noteId, desired);
			return;
		}
		if (outcome === 'terminal') {
			reconcileOwnReactionToConfirmed(noteId);
		}
	},
	onRemoteUpdate: ({ noteId, desired, hasEntry, meta }) => {
		if (!hasEntry) {
			reconcileOwnReactionToConfirmed(noteId);
			return;
		}
		if (!$i) return;
		recordReactionMutation(noteId);
		if (desired !== null) {
			noteEvents.emit(`reacted:${noteId}`, { userId: $i.id, reaction: desired, emoji: meta?.emoji });
		} else {
			noteEvents.emit(`unreacted:${noteId}`, { userId: $i.id, reaction: '', forceOwnClear: true });
		}
	},
});

export function isReactionPending(noteId: string): boolean {
	return noteReactionOutbox.isPending(noteId, $i?.id ?? undefined);
}

export function resetNoteReactionOutboxForTest(): void {
	noteReactionOutbox.clearAccount($i?.id ?? readStoredCurrentAccountId());
	confirmedReactionsByNoteId.clear();
	recentCaptureSnapshots.clear();
	lastReactionMutationSeq.clear();
	lastPollMutationSeq.clear();
	lastEditMutationSeq.clear();
	recentlyDeletedNoteIds.clear();
	pendingRevalidationIds.clear();
	inFlightRevalidationIds.clear();
	lastRevalidatedAtByNoteId.clear();
	if (scheduledRevalidationTimer != null) {
		window.clearTimeout(scheduledRevalidationTimer);
		scheduledRevalidationTimer = null;
	}
	pollingQueue.clear();
	if (pollingTimer != null) {
		window.clearTimeout(pollingTimer);
		pollingTimer = null;
	}
	pollingWakeScheduled = false;
	pollInFlight = false;
	consecutiveUnchangedPolls = 0;
	activeRealtimeConnection = null;
	syncExpirySweepTimer();
}

export async function submitNoteReaction(
	noteId: string,
	previous: Misskey.entities.Note['myReaction'],
	reaction: string | null,
	emoji?: { name: string; url: string },
): Promise<void> {
	if (!$i) return;
	const prevNormalized = previous == null ? null : normalizeReactionName(previous);
	const nextNormalized = reaction == null ? null : normalizeReactionName(reaction);
	if (areNoteReactionsEqual(prevNormalized, nextNormalized)) return;

	const knownConfirmed = confirmedReactionsByNoteId.get(noteId);
	const currentConfirmed = knownConfirmed !== undefined
		? knownConfirmed
		: prevNormalized;
	if (knownConfirmed === undefined) {
		setConfirmedReactionBaseline(noteId, prevNormalized);
	}

	const userId = $i.id;
	recordReactionMutation(noteId);
	if (reaction != null) {
		noteEvents.emit(`reacted:${noteId}`, { userId, reaction, emoji });
	} else {
		noteEvents.emit(`unreacted:${noteId}`, { userId, reaction: previous ?? '', forceOwnClear: true });
	}

	noteReactionOutbox.enqueue({
		targetKey: noteId,
		currentConfirmed,
		desired: reaction,
		meta: {
			...(reaction != null ? { wireReaction: reaction } : {}),
			...(emoji ? { emoji } : {}),
		},
		accountId: userId,
	});
}

type EditedNoteSnapshotPatch = {
	cw: string | null;
	text: string | null;
	updatedAt: string;
	visibility?: Misskey.entities.Note['visibility'];
	tags?: string[];
	emojis?: Record<string, string>;
	fileIds?: string[];
	files?: Misskey.entities.DriveFile[];
	poll?: Misskey.entities.Note['poll'];
	pollVotesReset?: boolean;
};

export function mergeEditedNotePoll(
	prevPoll: Misskey.entities.Note['poll'] | undefined,
	incomingPoll: Misskey.entities.Note['poll'] | undefined,
	pollVotesReset?: boolean,
): Misskey.entities.Note['poll'] | undefined {
	if (incomingPoll === undefined) return prevPoll;
	if (incomingPoll === null) return null;
	const choicesMatch = !pollVotesReset
		&& prevPoll != null
		&& prevPoll.multiple === incomingPoll.multiple
		&& prevPoll.choices.length === incomingPoll.choices.length
		&& prevPoll.choices.every((c, idx) => c.text === incomingPoll.choices[idx]?.text);
	return {
		...incomingPoll,
		choices: incomingPoll.choices.map((c, idx) => ({
			...c,
			isVoted: choicesMatch ? Boolean(c.isVoted || prevPoll!.choices[idx]?.isVoted) : Boolean(c.isVoted),
		})),
	};
}

export function applyNoteStreamEditPatch(
	note: Misskey.entities.Note,
	payload: NoteStreamUpdatedPayload,
): Misskey.entities.Note {
	if (payload.updatedAt == null) return note;
	if (note.updatedAt != null && payload.updatedAt < note.updatedAt) return note;
	const nextPoll = payload.poll != null
		? mergeEditedNotePoll(note.poll, payload.poll, payload.pollVotesReset)
		: note.poll;
	return {
		...note,
		cw: payload.cw ?? null,
		text: payload.text === '' ? null : (payload.text ?? null),
		updatedAt: payload.updatedAt,
		...(payload.visibility !== undefined ? { visibility: payload.visibility } : {}),
		...(payload.tags !== undefined ? { tags: [...payload.tags] } : {}),
		...(payload.emojis !== undefined ? { emojis: { ...payload.emojis } } : {}),
		...(payload.fileIds !== undefined ? { fileIds: [...payload.fileIds] } : {}),
		...(payload.files !== undefined ? { files: payload.files.map(file => ({ ...file })) } : {}),
		...(payload.poll != null ? { poll: nextPoll } : {}),
	};
}

type CaptureSnapshotPatch = Partial<ReactiveNoteData> & {
	editedNote?: EditedNoteSnapshotPatch;
};

type LiveCaptureEntry = {
	$note: Reactive<ReactiveNoteData>;
	patch: CaptureSnapshotPatch;
	hasPatch: boolean;
	knownUpdatedAt: string | null;
};

const liveCaptures = new Map<string, Set<LiveCaptureEntry>>();
const RECENT_CAPTURE_SNAPSHOT_MAX = 256;
const RECENT_CAPTURE_SNAPSHOT_TTL_MS = 1000 * 60 * 5;
const REVALIDATION_BATCH_WINDOW_MS = 100;
const REVALIDATION_WAKE_DEBOUNCE_MS = 300;
const REVALIDATION_COOLDOWN_MS = 20_000;
const REVALIDATION_SLOW_COOLDOWN_MS = 45_000;
const REVALIDATION_CACHE_MAX = 1024;
const REVALIDATION_BATCH_MAX = 100;
const recentCaptureSnapshots = new Map<string, { data: CaptureSnapshotPatch; updatedAt: number }>();
const pendingRevalidationIds = new Set<string>();
const inFlightRevalidationIds = new Set<string>();
const lastRevalidatedAtByNoteId = new Map<string, number>();
let scheduledRevalidationTimer: number | null = null;
let revalidationListenersBound = false;
let activeRealtimeConnection: Misskey.IStream | null = null;

function isPageHidden(): boolean {
	return typeof window !== 'undefined' && window.document.visibilityState === 'hidden';
}

function isSlowNetwork(): boolean {
	return detectNetClass() === 'slow';
}

function isNoteCoveredByConnectedRealtime(noteId: string): boolean {
	if (!$i || !store.s.realtimeMode || activeRealtimeConnection == null) return false;
	if (activeRealtimeConnection.state !== 'connected') return false;
	return (realtimeCaptures.get(activeRealtimeConnection)?.referenceCounts.get(noteId) ?? 0) > 0;
}

function recordLastRevalidatedAt(noteId: string, timestamp: number): void {
	if (lastRevalidatedAtByNoteId.has(noteId)) {
		lastRevalidatedAtByNoteId.delete(noteId);
	} else if (lastRevalidatedAtByNoteId.size >= REVALIDATION_CACHE_MAX) {
		const oldest = lastRevalidatedAtByNoteId.keys().next().value;
		if (oldest !== undefined) lastRevalidatedAtByNoteId.delete(oldest);
	}
	lastRevalidatedAtByNoteId.set(noteId, timestamp);
}

function clearScheduledRevalidationTimer(): void {
	if (scheduledRevalidationTimer != null) {
		window.clearTimeout(scheduledRevalidationTimer);
		scheduledRevalidationTimer = null;
	}
}

function flushScheduledRevalidation(): void {
	scheduledRevalidationTimer = null;
	if (isPageHidden() || !isNavigatorOnline() || pendingRevalidationIds.size === 0) return;
	const batch: string[] = [];
	for (const id of [...pendingRevalidationIds]) {
		pendingRevalidationIds.delete(id);
		if (inFlightRevalidationIds.has(id)) continue;
		batch.push(id);
		if (batch.length >= REVALIDATION_BATCH_MAX) break;
	}
	if (pendingRevalidationIds.size > 0) {
		scheduleRevalidationFlush(REVALIDATION_BATCH_WINDOW_MS);
	}
	if (batch.length > 0) {
		void revalidateUnsubscribedNotes(batch);
	}
}

function scheduleRevalidationFlush(delayMs: number): void {
	if (scheduledRevalidationTimer != null || isPageHidden() || !isNavigatorOnline()) return;
	scheduledRevalidationTimer = window.setTimeout(flushScheduledRevalidation, delayMs);
}

function handleRevalidationVisibilityOrOnline(): void {
	if (isPageHidden() || !isNavigatorOnline()) {
		clearScheduledRevalidationTimer();
		return;
	}
	if (pendingRevalidationIds.size > 0) {
		clearScheduledRevalidationTimer();
		scheduleRevalidationFlush(REVALIDATION_WAKE_DEBOUNCE_MS);
	}
}

function ensureRevalidationVisibilityListeners(): void {
	if (revalidationListenersBound || typeof window === 'undefined') return;
	revalidationListenersBound = true;
	window.document.addEventListener('visibilitychange', handleRevalidationVisibilityOrOnline);
	window.addEventListener('online', handleRevalidationVisibilityOrOnline);
	window.addEventListener('offline', handleRevalidationVisibilityOrOnline);
}

function reconcileOwnReactionToConfirmed(noteId: string): void {
	const confirmed = confirmedReactionsByNoteId.get(noteId) ?? null;
	const existing = recentCaptureSnapshots.get(noteId);
	if (existing) {
		const {
			reactions: _reactions,
			reactionCount: _reactionCount,
			reactionEmojis: _reactionEmojis,
			myReaction: _myReaction,
			...rest
		} = existing.data;
		if (Object.keys(rest).length === 0) {
			recentCaptureSnapshots.delete(noteId);
		} else {
			recentCaptureSnapshots.set(noteId, { data: rest, updatedAt: existing.updatedAt });
		}
	}
	if (!$i) return;
	recordReactionMutation(noteId);
	if (confirmed !== null) {
		noteEvents.emit(`reacted:${noteId}`, { userId: $i.id, reaction: confirmed });
	} else {
		noteEvents.emit(`unreacted:${noteId}`, { userId: $i.id, reaction: '', forceOwnClear: true });
	}
}

function cloneCapturePatch(patch: CaptureSnapshotPatch): CaptureSnapshotPatch {
	return {
		...patch,
		...(patch.reactions !== undefined ? { reactions: { ...patch.reactions } } : {}),
		...(patch.reactionEmojis !== undefined ? { reactionEmojis: { ...patch.reactionEmojis } } : {}),
		...(patch.pollChoices !== undefined ? { pollChoices: patch.pollChoices.map(choice => ({ ...choice })) } : {}),
		...(patch.editedNote !== undefined ? {
			editedNote: {
				...patch.editedNote,
				...(patch.editedNote.tags !== undefined ? { tags: [...patch.editedNote.tags] } : {}),
				...(patch.editedNote.emojis !== undefined ? { emojis: { ...patch.editedNote.emojis } } : {}),
				...(patch.editedNote.fileIds !== undefined ? { fileIds: [...patch.editedNote.fileIds] } : {}),
				...(patch.editedNote.files !== undefined ? { files: patch.editedNote.files.map(file => ({ ...file })) } : {}),
				...(patch.editedNote.poll != null ? {
					poll: {
						...patch.editedNote.poll,
						choices: patch.editedNote.poll.choices.map(choice => ({ ...choice })),
					},
				} : {}),
			},
		} : {}),
	};
}

function patchRecentCaptureSnapshot(noteId: string, patch: CaptureSnapshotPatch): void {
	const now = Date.now();
	const existing = recentCaptureSnapshots.get(noteId);
	const base = existing && now - existing.updatedAt <= RECENT_CAPTURE_SNAPSHOT_TTL_MS ? existing.data : {};
	const next: CaptureSnapshotPatch = {
		...base,
		...cloneCapturePatch(patch),
	};
	if (recentCaptureSnapshots.has(noteId)) {
		recentCaptureSnapshots.delete(noteId);
	} else if (recentCaptureSnapshots.size >= RECENT_CAPTURE_SNAPSHOT_MAX) {
		const oldest = recentCaptureSnapshots.keys().next().value;
		if (oldest !== undefined) recentCaptureSnapshots.delete(oldest);
	}
	recentCaptureSnapshots.set(noteId, {
		data: next,
		updatedAt: now,
	});
}

function getRecentCaptureSnapshot(noteId: string): CaptureSnapshotPatch | null {
	let merged: CaptureSnapshotPatch | null = null;
	const recent = recentCaptureSnapshots.get(noteId);
	if (recent != null) {
		if (Date.now() - recent.updatedAt <= RECENT_CAPTURE_SNAPSHOT_TTL_MS) {
			merged = { ...recent.data };
		} else {
			recentCaptureSnapshots.delete(noteId);
		}
	}
	const active = liveCaptures.get(noteId);
	if (active && active.size > 0) {
		for (const item of active) {
			if (item.hasPatch) {
				merged = merged != null ? Object.assign({}, merged, item.patch) : { ...item.patch };
			}
		}
	}
	return merged;
}

export function mergeLiveNoteCapture(note: Misskey.entities.Note): Misskey.entities.Note {
	if (note.isHidden === true) {
		recentCaptureSnapshots.delete(note.id);
		return note;
	}
	const accountId = $i?.id ?? undefined;
	const pending = noteReactionOutbox.getPending(note.id, accountId);
	const hasAuthoritativeDetail = note.myReaction !== undefined
		|| typeof note.clippedCount === 'number';
	if (!pending && hasAuthoritativeDetail && !confirmedReactionsByNoteId.has(note.id)) {
		setConfirmedReactionBaseline(note.id, note.myReaction == null ? null : normalizeReactionName(note.myReaction));
	}
	const live = getRecentCaptureSnapshot(note.id);
	const knownConfirmed = !pending ? confirmedReactionsByNoteId.get(note.id) : undefined;
	const mergedRenote = note.renote
		? (isDeletedNestedNote(note.renote) ? undefined : mergeLiveNoteCapture(note.renote))
		: note.renote;
	const mergedReply = note.reply
		? (isDeletedNestedNote(note.reply) ? null : mergeLiveNoteCapture(note.reply))
		: note.reply;
	const mergedThreadRoot = note.threadRoot
		? (isDeletedNestedNote(note.threadRoot) ? null : mergeLiveNoteCapture(note.threadRoot))
		: note.threadRoot;
	let merged: Misskey.entities.Note;
	if (live == null && (knownConfirmed === undefined || knownConfirmed === (note.myReaction ?? null))) {
		merged = (mergedRenote !== note.renote || mergedReply !== note.reply || mergedThreadRoot !== note.threadRoot)
			? {
				...note,
				renote: mergedRenote,
				reply: mergedReply,
				...(note.threadRoot !== undefined ? { threadRoot: mergedThreadRoot } : {}),
			}
			: note;
	} else {
		const shouldApplyEdited = live?.editedNote != null && (
			note.updatedAt == null || live.editedNote.updatedAt >= note.updatedAt
		);
		const editedPoll = shouldApplyEdited && live?.editedNote?.poll != null
			? mergeEditedNotePoll(note.poll, live.editedNote.poll, live.editedNote.pollVotesReset)
			: note.poll;
		const resolvedPoll = editedPoll
			&& live?.pollChoices
			&& live.pollChoices.length === editedPoll.choices.length
			&& live.pollChoices.every((choice, idx) => choice.text === editedPoll.choices[idx]?.text)
			? {
				...editedPoll,
				choices: live.pollChoices.map(choice => ({ ...choice })),
			}
			: editedPoll;
		const resolvedMyReaction = live?.myReaction !== undefined
			? live.myReaction
			: (knownConfirmed !== undefined ? knownConfirmed : note.myReaction);
		merged = {
			...note,
			renote: mergedRenote,
			reply: mergedReply,
			...(note.threadRoot !== undefined ? { threadRoot: mergedThreadRoot } : {}),
			...(shouldApplyEdited && live?.editedNote ? {
				cw: live.editedNote.cw,
				text: live.editedNote.text,
				updatedAt: live.editedNote.updatedAt,
				...(live.editedNote.visibility !== undefined ? { visibility: live.editedNote.visibility } : {}),
				...(live.editedNote.tags !== undefined ? { tags: [...live.editedNote.tags] } : {}),
				...(live.editedNote.emojis !== undefined ? { emojis: { ...live.editedNote.emojis } } : {}),
				...(live.editedNote.fileIds !== undefined ? { fileIds: [...live.editedNote.fileIds] } : {}),
				...(live.editedNote.files !== undefined ? { files: live.editedNote.files.map(file => ({ ...file })) } : {}),
			} : {}),
			...(live?.reactions !== undefined ? { reactions: { ...live.reactions } } : {}),
			...(live?.reactionCount !== undefined ? { reactionCount: live.reactionCount } : {}),
			...(live?.reactionEmojis !== undefined ? { reactionEmojis: { ...live.reactionEmojis } } : {}),
			...(resolvedMyReaction !== note.myReaction ? { myReaction: resolvedMyReaction } : {}),
			...(live?.repliesCount !== undefined ? { repliesCount: live.repliesCount } : {}),
			...(live?.renoteCount !== undefined ? { renoteCount: live.renoteCount } : {}),
			...(resolvedPoll !== note.poll ? { poll: resolvedPoll } : {}),
		};
	}
	return pending ? applyOverlayNoteReaction(merged, pending.desired, pending.meta) : merged;
}

export async function revalidateUnsubscribedNotes(
	noteIds: readonly string[],
	knownUpdatedAtById?: ReadonlyMap<string, string | null | undefined>,
	versionSkewIds?: ReadonlySet<string>,
): Promise<void> {
	if (!$i || !store.s.realtimeMode || noteIds.length === 0) return;
	const expectedAccountId = $i.id;
	const uniqueIds: string[] = [];
	const seen = new Set<string>();
	for (const id of noteIds) {
		if (!id || seen.has(id) || inFlightRevalidationIds.has(id)) continue;
		seen.add(id);
		uniqueIds.push(id);
	}
	if (uniqueIds.length === 0) return;
	for (const id of uniqueIds) inFlightRevalidationIds.add(id);
	try {
		for (let offset = 0; offset < uniqueIds.length; offset += 100) {
			const chunk = uniqueIds.slice(offset, offset + 100);
			const reqSeq = reactionMutationSeq;
			const contentSeq = contentMutationSeq;
			const items = await misskeyApi('notes/show-partial-bulk', {
				noteIds: chunk,
			}, undefined, undefined, { silent: true }).catch(() => null);
			if (!Array.isArray(items) || $i?.id !== expectedAccountId) continue;
			const completedAt = Date.now();
			for (const id of chunk) {
				recordLastRevalidatedAt(id, completedAt);
			}
			const foundById = new Map(items.map((item) => [item.id, item]));
			for (const id of chunk) {
				if (!foundById.has(id)) {
					globalEvents.emit('noteDeleted', id);
				}
			}
			const fullRefreshIds: string[] = [];
			const editedRefreshIds = new Set<string>();
			for (const item of items) {
				const rawPartial = item as typeof item & {
					updatedAt?: string | null;
					myReaction?: string | null;
					hasPoll?: boolean;
				};
				const preserveReactions = noteReactionOutbox.isPending(item.id, expectedAccountId)
					|| (lastReactionMutationSeq.get(item.id) ?? 0) > reqSeq;
				const normalizedMyReaction = !preserveReactions && rawPartial.myReaction !== undefined
					? (rawPartial.myReaction == null ? null : normalizeReactionName(rawPartial.myReaction))
					: undefined;
				if (normalizedMyReaction !== undefined) {
					setConfirmedReactionBaseline(item.id, normalizedMyReaction);
				}
				const diff: NoteCaptureDiff = {
					reactions: item.reactions,
					reactionEmojis: item.reactionEmojis,
					repliesCount: item.repliesCount,
					renoteCount: item.renoteCount,
				};
				const entries = liveCaptures.get(item.id);
				const hasVersionSkew = versionSkewIds?.has(item.id) === true;
				const callerUpdatedAt = knownUpdatedAtById?.get(item.id) ?? null;
				const snapshotUpdatedAt = getRecentCaptureSnapshot(item.id)?.editedNote?.updatedAt ?? null;
				let knownUpdatedAt: string | null = callerUpdatedAt;
				if (!hasVersionSkew && snapshotUpdatedAt != null && (knownUpdatedAt == null || snapshotUpdatedAt > knownUpdatedAt)) {
					knownUpdatedAt = snapshotUpdatedAt;
				}
				if (entries && entries.size > 0) {
					for (const entry of entries) {
						if (!hasVersionSkew && entry.knownUpdatedAt != null && (knownUpdatedAt == null || entry.knownUpdatedAt > knownUpdatedAt)) {
							knownUpdatedAt = entry.knownUpdatedAt;
						}
						applyNoteCaptureDiff(entry.$note, diff, { preserveReactions });
						if (normalizedMyReaction !== undefined) {
							entry.$note.myReaction = normalizedMyReaction;
						}
						const patch: CaptureSnapshotPatch = {
							...(preserveReactions
								? { reactionEmojis: entry.$note.reactionEmojis }
								: {
									reactions: entry.$note.reactions,
									reactionCount: entry.$note.reactionCount,
									reactionEmojis: entry.$note.reactionEmojis,
									...(normalizedMyReaction !== undefined ? { myReaction: normalizedMyReaction } : {}),
								}),
							repliesCount: entry.$note.repliesCount,
							renoteCount: entry.$note.renoteCount,
						};
						Object.assign(entry.patch, cloneCapturePatch(patch));
						entry.hasPatch = true;
						patchRecentCaptureSnapshot(item.id, patch);
					}
				} else if (!preserveReactions) {
					const reactions: Misskey.entities.Note['reactions'] = {};
					let total = 0;
					for (const k in diff.reactions) {
						if (!Object.prototype.hasOwnProperty.call(diff.reactions, k)) continue;
						const normalizedName = normalizeReactionName(k);
						const count = diff.reactions[k];
						reactions[normalizedName] = (reactions[normalizedName] ?? 0) + count;
						total += count;
					}
					patchRecentCaptureSnapshot(item.id, {
						reactions,
						reactionCount: total,
						reactionEmojis: { ...diff.reactionEmojis },
						...(normalizedMyReaction !== undefined ? { myReaction: normalizedMyReaction } : {}),
						repliesCount: diff.repliesCount,
						renoteCount: diff.renoteCount,
					});
				}
				const wasEdited = rawPartial.updatedAt != null && (hasVersionSkew || knownUpdatedAt == null || rawPartial.updatedAt > knownUpdatedAt);
				if (wasEdited) {
					editedRefreshIds.add(item.id);
				}
				if (wasEdited || rawPartial.hasPoll === true) {
					fullRefreshIds.push(item.id);
				}
			}
			if (fullRefreshIds.length > 0) {
				await Promise.all(fullRefreshIds.map(async (id) => {
					const fresh = await misskeyApi('notes/show', { noteId: id }, undefined, undefined, { silent: true }).catch(() => null);
					if ($i?.id !== expectedAccountId) return;
					if (!fresh) return;
					const entries = liveCaptures.get(id);
					const pollMutatedWhileLoading = (lastPollMutationSeq.get(id) ?? 0) > contentSeq;
					if (fresh.poll != null && !pollMutatedWhileLoading) {
						const freshChoices = fresh.poll.choices.map((choice) => ({ ...choice }));
						if (entries) {
							for (const entry of entries) {
								entry.$note.pollChoices = freshChoices.map((choice) => ({ ...choice }));
								entry.patch.pollChoices = freshChoices.map((choice) => ({ ...choice }));
								entry.hasPatch = true;
							}
						}
						patchRecentCaptureSnapshot(id, { pollChoices: freshChoices });
					}
					if (editedRefreshIds.has(id) && fresh.updatedAt != null && (lastEditMutationSeq.get(id) ?? 0) <= contentSeq) {
						if (entries) {
							for (const entry of entries) {
								entry.knownUpdatedAt = fresh.updatedAt ?? null;
							}
						}
						const liveChoices = pollMutatedWhileLoading
							? (entries?.values().next().value?.$note.pollChoices ?? getRecentCaptureSnapshot(id)?.pollChoices)
							: undefined;
						const effectivePoll = fresh.poll != null
							&& liveChoices != null
							&& liveChoices.length === fresh.poll.choices.length
							&& liveChoices.every((choice, idx) => choice.text === fresh.poll!.choices[idx]?.text)
							? {
								...fresh.poll,
								choices: liveChoices.map((choice) => ({ ...choice })),
							}
							: fresh.poll;
						noteEvents.emit(`updated:${id}`, {
							cw: fresh.cw ?? null,
							text: fresh.text ?? '',
							updatedAt: fresh.updatedAt,
							visibility: fresh.visibility,
							tags: fresh.tags,
							emojis: fresh.emojis,
							fileIds: fresh.fileIds,
							files: fresh.files,
							poll: effectivePoll,
						});
						globalEvents.emit('noteUpdated', effectivePoll !== fresh.poll ? { ...fresh, poll: effectivePoll } : fresh);
					}
				}));
			}
		}
	} finally {
		for (const id of uniqueIds) inFlightRevalidationIds.delete(id);
	}
}

export function scheduleUnsubscribedNoteRevalidation(noteId: string): void {
	if (!noteId || !$i || !store.s.realtimeMode || inFlightRevalidationIds.has(noteId)) return;
	if (isNoteCoveredByConnectedRealtime(noteId)) return;
	const lastAt = lastRevalidatedAtByNoteId.get(noteId);
	const cooldownMs = isSlowNetwork() ? REVALIDATION_SLOW_COOLDOWN_MS : REVALIDATION_COOLDOWN_MS;
	if (lastAt !== undefined && (Date.now() - lastAt) < cooldownMs) return;
	pendingRevalidationIds.add(noteId);
	ensureRevalidationVisibilityListeners();
	if (isPageHidden() || !isNavigatorOnline()) return;
	scheduleRevalidationFlush(REVALIDATION_BATCH_WINDOW_MS);
}

globalEvents.on('noteUpdated', (updatedNote) => {
	if (!updatedNote?.id || updatedNote.updatedAt == null) return;
	recordEditMutation(updatedNote.id);
	patchRecentCaptureSnapshot(updatedNote.id, {
		editedNote: {
			cw: updatedNote.cw ?? null,
			text: updatedNote.text ?? null,
			updatedAt: updatedNote.updatedAt,
			visibility: updatedNote.visibility,
			tags: updatedNote.tags,
			emojis: updatedNote.emojis,
			fileIds: updatedNote.fileIds,
			files: updatedNote.files,
			...(updatedNote.poll != null ? { poll: updatedNote.poll } : {}),
		},
	});
});

globalEvents.on('noteDeleted', (noteId) => {
	markRecentlyDeletedNoteId(noteId);
	recentCaptureSnapshots.delete(noteId);
	lastReactionMutationSeq.delete(noteId);
	lastPollMutationSeq.delete(noteId);
	lastEditMutationSeq.delete(noteId);
	confirmedReactionsByNoteId.delete(noteId);
	pendingRevalidationIds.delete(noteId);
	lastRevalidatedAtByNoteId.delete(noteId);
	noteReactionOutbox.dropTarget(noteId, $i?.id ?? undefined);
	noteEvents.emit(`deleted:${noteId}`);
});

const fetchEvent = new EventEmitter<{
	[id: string]: { diff: NoteCaptureDiff; preserveReactions: boolean };
}>();

type PollingQueueEntry = {
	referenceCount: number;
	lastAddedAt: number;
	createdAtMs: number;
	signature: string | null;
};

const pollingQueue = new Map<string, PollingQueueEntry>();

const AUTO_CAPTURE_TTL_MS = 1000 * 60 * 5;
const EXPIRY_SWEEP_INTERVAL_MS = 30_000;
const CAPTURE_MAX = 30;
const POLLING_BASE_MIN_MS = 20_000;
const POLLING_BASE_MID_MS = 30_000;
const POLLING_BASE_SLOW_MS = 45_000;
const POLLING_OLD_NOTE_AGE_MS = 120_000;
const POLLING_MIN_RELAXED_MS = 30_000;
const POLLING_MAX_INTERVAL_MS = 90_000;
const POLLING_WAKE_DEBOUNCE_MS = 1_500;
const autoSubscribedExpirations = new Set<() => void>();
let expirySweepTimer: number | null = null;
let pollingTimer: number | null = null;
let pollingWakeScheduled = false;
let pollInFlight = false;
let consecutiveUnchangedPolls = 0;
let pollingListenersBound = false;

function resolveBasePollingIntervalMs(): number {
	return prefer.s.pollingInterval === 1 ? POLLING_BASE_SLOW_MS :
		prefer.s.pollingInterval === 2 ? POLLING_BASE_MID_MS :
		POLLING_BASE_MIN_MS;
}

function getActivePollingEntries(now: number): Array<[string, PollingQueueEntry]> {
	return [...pollingQueue.entries()]
		.filter(([id, entry]) => (now - entry.lastAddedAt < AUTO_CAPTURE_TTL_MS) && !isNoteCoveredByConnectedRealtime(id))
		.sort(([a], [b]) => (a > b ? -1 : 1))
		.slice(0, CAPTURE_MAX);
}

function computeNextPollingDelayMs(now: number, entries: Array<[string, PollingQueueEntry]>): number {
	let interval = resolveBasePollingIntervalMs();
	if (isSlowNetwork()) {
		interval = Math.max(POLLING_MIN_RELAXED_MS, Math.round(interval * 1.5));
	}
	if (entries.length > 0 && entries.every(([, entry]) => (now - entry.createdAtMs) > POLLING_OLD_NOTE_AGE_MS)) {
		interval = Math.max(POLLING_MIN_RELAXED_MS, interval);
	}
	if (consecutiveUnchangedPolls > 0) {
		interval = Math.round(interval * Math.min(3, 1.5 ** consecutiveUnchangedPolls));
	}
	return Math.min(POLLING_MAX_INTERVAL_MS, interval);
}

function clearPollingTimer(): void {
	if (pollingTimer != null) {
		window.clearTimeout(pollingTimer);
		pollingTimer = null;
	}
	pollingWakeScheduled = false;
}

function executePollingTick(): void {
	pollingTimer = null;
	pollingWakeScheduled = false;
	if (isPageHidden() || !isNavigatorOnline() || pollInFlight || pollingQueue.size === 0) return;

	const now = Date.now();
	const activeEntries = getActivePollingEntries(now);
	if (activeEntries.length === 0) {
		if (pollingQueue.size > 0) scheduleNextPoll();
		return;
	}
	const ids = activeEntries.map(([id]) => id);
	const pollSeq = reactionMutationSeq;
	pollInFlight = true;
	misskeyApi('notes/show-partial-bulk', {
		noteIds: ids,
	}, undefined, undefined, {
		silent: true,
		priority: 'low',
	}).then((items) => {
		if (!Array.isArray(items)) return;
		let sawBaseline = false;
		let anyChanged = false;
		for (const item of items) {
			const rawPartial = item as typeof item & { updatedAt?: string | null };
			const sig = `${item.repliesCount}:${item.renoteCount}:${rawPartial.updatedAt ?? ''}:${JSON.stringify(item.reactions)}`;
			const entry = pollingQueue.get(item.id);
			if (entry) {
				if (entry.signature !== null) {
					sawBaseline = true;
					if (entry.signature !== sig) {
						anyChanged = true;
					}
				}
				entry.signature = sig;
			}
			const preserveReactions = noteReactionOutbox.isPending(item.id, $i?.id ?? undefined) || (lastReactionMutationSeq.get(item.id) ?? 0) > pollSeq;
			fetchEvent.emit(item.id, {
				diff: {
					reactions: item.reactions,
					reactionEmojis: item.reactionEmojis,
					repliesCount: item.repliesCount,
					renoteCount: item.renoteCount,
				},
				preserveReactions,
			});
		}
		if (anyChanged) {
			consecutiveUnchangedPolls = 0;
		} else if (sawBaseline) {
			consecutiveUnchangedPolls += 1;
		}
	}).catch(() => null).finally(() => {
		pollInFlight = false;
		if (pollingQueue.size > 0 && !isPageHidden() && isNavigatorOnline()) {
			scheduleNextPoll();
		}
	});
}

function scheduleNextPoll(delayOverrideMs?: number): void {
	if (pollingQueue.size === 0 || isPageHidden() || !isNavigatorOnline() || pollInFlight) return;
	if (delayOverrideMs === undefined && pollingTimer != null) return;
	clearPollingTimer();
	const now = Date.now();
	const delayMs = delayOverrideMs ?? computeNextPollingDelayMs(now, getActivePollingEntries(now));
	pollingWakeScheduled = delayOverrideMs !== undefined;
	pollingTimer = window.setTimeout(executePollingTick, delayMs);
}

function handlePollingVisibilityOrOnline(): void {
	if (isPageHidden() || !isNavigatorOnline()) {
		clearPollingTimer();
		return;
	}
	if (pollingQueue.size > 0 && !pollInFlight && !pollingWakeScheduled) {
		scheduleNextPoll(POLLING_WAKE_DEBOUNCE_MS);
	}
}

function ensurePollingVisibilityListeners(): void {
	if (pollingListenersBound || typeof window === 'undefined') return;
	pollingListenersBound = true;
	window.document.addEventListener('visibilitychange', handlePollingVisibilityOrOnline);
	window.addEventListener('online', handlePollingVisibilityOrOnline);
	window.addEventListener('offline', handlePollingVisibilityOrOnline);
}

function runExpirySweep(): void {
	const now = Date.now();
	for (const expire of Array.from(autoSubscribedExpirations)) {
		expire();
	}
	for (const [id, entry] of pollingQueue) {
		if (entry.referenceCount <= 0 || now - entry.lastAddedAt >= AUTO_CAPTURE_TTL_MS) {
			pollingQueue.delete(id);
		}
	}
	if (pollingQueue.size === 0) {
		clearPollingTimer();
		consecutiveUnchangedPolls = 0;
	}
	syncExpirySweepTimer();
}

function syncExpirySweepTimer(): void {
	if (autoSubscribedExpirations.size > 0 || pollingQueue.size > 0) {
		if (expirySweepTimer == null) {
			expirySweepTimer = window.setInterval(runExpirySweep, EXPIRY_SWEEP_INTERVAL_MS);
		}
	} else if (expirySweepTimer != null) {
		window.clearInterval(expirySweepTimer);
		expirySweepTimer = null;
	}
}

function pollingEnqueue(note: Pick<Misskey.entities.Note, 'id' | 'createdAt'>) {
	ensurePollingVisibilityListeners();
	const existing = pollingQueue.get(note.id);
	if (existing) {
		pollingQueue.set(note.id, {
			...existing,
			referenceCount: existing.referenceCount + 1,
			lastAddedAt: Date.now(),
		});
	} else {
		const parsedCreatedAt = Date.parse(note.createdAt);
		pollingQueue.set(note.id, {
			referenceCount: 1,
			lastAddedAt: Date.now(),
			createdAtMs: Number.isFinite(parsedCreatedAt) ? parsedCreatedAt : Date.now(),
			signature: null,
		});
		consecutiveUnchangedPolls = 0;
	}
	syncExpirySweepTimer();
	scheduleNextPoll();
}

function pollingDequeue(note: Pick<Misskey.entities.Note, 'id' | 'createdAt'>) {
	const data = pollingQueue.get(note.id);
	if (data == null) return;

	if (data.referenceCount === 1) {
		pollingQueue.delete(note.id);
	} else {
		pollingQueue.set(note.id, {
			...data,
			referenceCount: data.referenceCount - 1,
		});
	}
	if (pollingQueue.size === 0) {
		clearPollingTimer();
		consecutiveUnchangedPolls = 0;
	}
	syncExpirySweepTimer();
}

function pollingSubscribe(props: {
	note: Pick<Misskey.entities.Note, 'id' | 'createdAt'>;
	$note: ReactiveNoteData;
	onApplied?: (preserveReactions: boolean) => void;
}): () => void {
	const { note, $note, onApplied } = props;

	function onFetched(payload: { diff: NoteCaptureDiff; preserveReactions: boolean }): void {
		applyNoteCaptureDiff($note, payload.diff, { preserveReactions: payload.preserveReactions });
		onApplied?.(payload.preserveReactions);
	}

	pollingEnqueue(note);
	fetchEvent.on(note.id, onFetched);

	return () => {
		pollingDequeue(note);
		fetchEvent.off(note.id, onFetched);
	};
}

function emitNoteUpdated(noteData: NoteUpdatedEvent): void {
	const { type, id, body } = noteData;

	switch (type) {
		case 'reacted': {
			recordReactionMutation(id);
			if ($i && body.userId === $i.id) {
				if (noteReactionOutbox.isPending(id, $i.id)) break;
				setConfirmedReactionBaseline(id, normalizeReactionName(body.reaction));
			}
			noteEvents.emit(`reacted:${id}`, {
				userId: body.userId,
				reaction: body.reaction,
				emoji: body.emoji,
			});
			break;
		}

		case 'unreacted': {
			recordReactionMutation(id);
			if ($i && body.userId === $i.id) {
				if (noteReactionOutbox.isPending(id, $i.id)) break;
				setConfirmedReactionBaseline(id, null);
			}
			noteEvents.emit(`unreacted:${id}`, {
				userId: body.userId,
				reaction: body.reaction,
			});
			break;
		}

		case 'pollVoted': {
			recordPollMutation(id);
			noteEvents.emit(`pollVoted:${id}`, {
				userId: body.userId,
				choice: body.choice,
			});
			break;
		}

		case 'repliesCountChanged': {
			noteEvents.emit(`repliesCountChanged:${id}`, body);
			break;
		}

		case 'renoteCountChanged': {
			noteEvents.emit(`renoteCountChanged:${id}`, body);
			break;
		}

		case 'childrenChanged': {
			noteEvents.emit(`childrenChanged:${id}`, body);
			break;
		}

		case 'updated': {
			recordEditMutation(id);
			if (body.poll != null) {
				recordPollMutation(id);
			}
			const normalizedText = body.text === '' ? null : body.text;
			patchRecentCaptureSnapshot(id, {
				...(body.poll != null && body.pollVotesReset ? {
					pollChoices: body.poll.choices.map(choice => ({ ...choice })),
				} : {}),
				editedNote: {
					cw: body.cw,
					text: normalizedText,
					updatedAt: body.updatedAt,
					...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
					tags: body.tags,
					emojis: body.emojis,
					fileIds: body.fileIds,
					files: body.files,
					...(body.poll != null ? {
						poll: body.poll,
						pollVotesReset: body.pollVotesReset,
					} : {}),
				},
			});
			noteEvents.emit(`updated:${id}`, {
				cw: body.cw,
				text: body.text,
				updatedAt: body.updatedAt,
				visibility: body.visibility,
				tags: body.tags,
				emojis: body.emojis,
				fileIds: body.fileIds,
				files: body.files,
				poll: body.poll,
				pollVotesReset: body.pollVotesReset,
			});
			globalEvents.emit('noteStreamUpdated', {
				id,
				hasFiles: (body.files?.length ?? 0) > 0 || (body.fileIds?.length ?? 0) > 0,
				cw: body.cw ?? null,
				text: normalizedText,
				updatedAt: body.updatedAt,
				visibility: body.visibility,
				tags: body.tags,
				emojis: body.emojis,
				fileIds: body.fileIds,
				files: body.files,
				poll: body.poll,
				pollVotesReset: body.pollVotesReset,
			});
			break;
		}

		case 'deleted': {
			globalEvents.emit('noteDeleted', id);
			break;
		}
	}
}

type RealtimeCapture = {
	referenceCounts: Map<Misskey.entities.Note['id'], number>;
	onNoteUpdated: (noteData: NoteUpdatedEvent) => void;
	onConnected: () => void;
};

const realtimeCaptures = new WeakMap<Misskey.IStream, RealtimeCapture>();

function realtimeSubscribe(props: {
	note: Pick<Misskey.entities.Note, 'id' | 'createdAt'>;
}): () => void {
	const id = props.note.id;
	const connection = useStream();
	activeRealtimeConnection = connection;
	let capture = realtimeCaptures.get(connection);
	if (capture == null) {
		const referenceCounts = new Map<Misskey.entities.Note['id'], number>();
		capture = {
			referenceCounts,
			onNoteUpdated: noteData => {
				if (referenceCounts.has(noteData.id)) emitNoteUpdated(noteData);
			},
			onConnected: () => {
				for (const noteId of referenceCounts.keys()) connection.send('sr', { id: noteId });
			},
		};
		realtimeCaptures.set(connection, capture);
	}

	const { referenceCounts, onNoteUpdated, onConnected } = capture;
	if (referenceCounts.size === 0) {
		connection.on('noteUpdated', onNoteUpdated);
		connection.on('_connected_', onConnected);
	}
	const count = referenceCounts.get(id) ?? 0;
	referenceCounts.set(id, count + 1);
	if (count === 0 && connection.state === 'connected') connection.send('sr', { id });

	return () => {
		const remaining = referenceCounts.get(id)! - 1;
		if (remaining > 0) {
			referenceCounts.set(id, remaining);
			return;
		}
		referenceCounts.delete(id);
		if (connection.state === 'connected') connection.send('un', { id });
		if (referenceCounts.size === 0) {
			connection.off('noteUpdated', onNoteUpdated);
			connection.off('_connected_', onConnected);
		}
	};
}

export type ReactiveNoteData = {
	reactions: Misskey.entities.Note['reactions'];
	reactionCount: Misskey.entities.Note['reactionCount'];
	reactionEmojis: Misskey.entities.Note['reactionEmojis'];
	repliesCount: Misskey.entities.Note['repliesCount'];
	renoteCount: Misskey.entities.Note['renoteCount'];
	myReaction: Misskey.entities.Note['myReaction'];
	pollChoices: NonNullable<Misskey.entities.Note['poll']>['choices'];
};

type NoteCaptureDiff = Pick<
	Misskey.entities.Note,
	'reactions' | 'reactionEmojis' | 'repliesCount' | 'renoteCount'
>;

export function applyNoteCaptureDiff(
	$note: ReactiveNoteData,
	data: NoteCaptureDiff,
	options?: { preserveReactions?: boolean },
): void {
	if (!options?.preserveReactions) {
		const reactions: Misskey.entities.Note['reactions'] = {};
		let total = 0;
		for (const k in data.reactions) {
			if (!Object.prototype.hasOwnProperty.call(data.reactions, k)) continue;
			const normalizedName = normalizeReactionName(k);
			const count = data.reactions[k];
			reactions[normalizedName] = (reactions[normalizedName] ?? 0) + count;
			total += count;
		}
		$note.reactions = reactions;
		$note.reactionCount = total;
		$note.reactionEmojis = { ...data.reactionEmojis };
	} else {
		$note.reactionEmojis = { ...data.reactionEmojis, ...$note.reactionEmojis };
	}
	$note.repliesCount = data.repliesCount;
	$note.renoteCount = data.renoteCount;
}

function snapshotNoteData(note: Misskey.entities.Note, applyOutboxOverlay = false, authoritativeBaseline = false): ReactiveNoteData {
	const reactions: Misskey.entities.Note['reactions'] = {};
	for (const name in note.reactions) {
		if (!Object.prototype.hasOwnProperty.call(note.reactions, name)) continue;
		const normalizedName = normalizeReactionName(name);
		const count = note.reactions[name];
		reactions[normalizedName] = (reactions[normalizedName] ?? 0) + count;
	}

	const rawMyReaction = note.myReaction == null ? note.myReaction : normalizeReactionName(note.myReaction);
	const base: ReactiveNoteData = {
		reactions,
		reactionCount: note.reactionCount,
		reactionEmojis: { ...note.reactionEmojis },
		repliesCount: note.repliesCount,
		renoteCount: note.renoteCount,
		myReaction: rawMyReaction,
		pollChoices: note.poll?.choices ?? [],
	};
	if (!applyOutboxOverlay) return base;
	const pending = noteReactionOutbox.getPending(note.id, $i?.id ?? undefined);
	if (!pending) {
		if (authoritativeBaseline || !confirmedReactionsByNoteId.has(note.id)) {
			setConfirmedReactionBaseline(note.id, rawMyReaction ?? null);
		}
		return base;
	}
	return applyOverlayNoteReaction(base, pending.desired, pending.meta);
}

const noReaction = Symbol();

export type NoteCapture = {
	$note: Reactive<ReactiveNoteData>;
	refresh: (snapshot: Misskey.entities.Note) => void;
	subscribe: () => void;
	dispose: () => void;
	needsRevalidation?: () => boolean;
};

export function useNoteCapture(props: {
	note: Misskey.entities.Note;
	parentNote: Misskey.entities.Note | null;
	mock?: boolean;
	onChildrenChanged?: (event: { action: 'added' | 'removed'; childId: Misskey.entities.Note['id'] }) => void;
	forceCapture?: boolean;
	retain?: boolean;
}): NoteCapture {
	const { note, parentNote, mock } = props;
	let unsubscribeCapture: (() => void) | null = null;
	let manuallySubscribed = false;
	let panelWatchScope: EffectScope | null = null;
	const targetCreatedAtMs = new Date((parentNote ?? note).createdAt).getTime();
	const isWithinAutoCaptureWindow = () => Boolean(props.forceCapture) || (Date.now() - targetCreatedAtMs <= AUTO_CAPTURE_TTL_MS);

	const expireAutoCaptureIfNeeded = () => {
		if (manuallySubscribed || props.forceCapture) {
			autoSubscribedExpirations.delete(expireAutoCaptureIfNeeded);
			return;
		}
		if (unsubscribeCapture != null && !isWithinAutoCaptureWindow()) {
			unsubscribeCapture();
			unsubscribeCapture = null;
			autoSubscribedExpirations.delete(expireAutoCaptureIfNeeded);
		} else if (unsubscribeCapture == null) {
			autoSubscribedExpirations.delete(expireAutoCaptureIfNeeded);
		}
	};

	const $note = reactive(snapshotNoteData(note, !mock, false));
	let lastSnapshotReaction = note.myReaction == null ? note.myReaction : normalizeReactionName(note.myReaction);
	const liveEntry: LiveCaptureEntry = {
		$note,
		patch: {},
		hasPatch: false,
		knownUpdatedAt: note.updatedAt ?? null,
	};
	const syncRecentSnapshot = (patch: CaptureSnapshotPatch) => {
		if (mock) return;
		if (patch.editedNote?.updatedAt != null) {
			liveEntry.knownUpdatedAt = patch.editedNote.updatedAt;
		}
		Object.assign(liveEntry.patch, cloneCapturePatch(patch));
		liveEntry.hasPatch = true;
		patchRecentCaptureSnapshot(note.id, patch);
	};
	if (!mock) {
		let entries = liveCaptures.get(note.id);
		if (entries == null) {
			entries = new Set();
			liveCaptures.set(note.id, entries);
		}
		entries.add(liveEntry);
	}

	noteEvents.on(`reacted:${note.id}`, onReacted);
	noteEvents.on(`unreacted:${note.id}`, onUnreacted);
	noteEvents.on(`pollVoted:${note.id}`, onPollVoted);
	noteEvents.on(`repliesCountChanged:${note.id}`, onRepliesCountChanged);
	noteEvents.on(`renoteCountChanged:${note.id}`, onRenoteCountChanged);
	noteEvents.on(`childrenChanged:${note.id}`, onChildrenChanged);
	noteEvents.on(`updated:${note.id}`, onUpdated);
	noteEvents.on(`refreshed:${note.id}`, onRefreshed);

	const reactionUserMap = new Map<Misskey.entities.User['id'], string | typeof noReaction>();
	let latestPollVotedKey: string | null = null;

	function onRefreshed(ctx: { source: Reactive<ReactiveNoteData>; data: ReactiveNoteData; hasPoll: boolean }): void {
		if (ctx.source === $note) return;
		Object.assign($note, {
			reactions: { ...ctx.data.reactions },
			reactionCount: ctx.data.reactionCount,
			reactionEmojis: { ...ctx.data.reactionEmojis },
			repliesCount: ctx.data.repliesCount,
			renoteCount: ctx.data.renoteCount,
			myReaction: ctx.data.myReaction,
			pollChoices: ctx.data.pollChoices.map(choice => ({ ...choice })),
		});
		reactionUserMap.clear();
		latestPollVotedKey = null;
		lastSnapshotReaction = $note.myReaction;
		syncRecentSnapshot({
			reactions: $note.reactions,
			reactionCount: $note.reactionCount,
			reactionEmojis: $note.reactionEmojis,
			repliesCount: $note.repliesCount,
			renoteCount: $note.renoteCount,
			myReaction: $note.myReaction ?? null,
			...(ctx.hasPoll ? { pollChoices: $note.pollChoices } : {}),
		});
	}

	function refresh(snapshot: Misskey.entities.Note): void {
		const rawSnapshotReaction = snapshot.myReaction == null ? snapshot.myReaction : normalizeReactionName(snapshot.myReaction);
		const mine = $note.myReaction;
		const changedWhileLoading = !areNoteReactionsEqual(mine, lastSnapshotReaction);
		const data = snapshotNoteData(snapshot, !mock, true);
		if (changedWhileLoading) data.reactionEmojis = { ...$note.reactionEmojis, ...data.reactionEmojis };
		Object.assign($note, data);
		reactionUserMap.clear();
		latestPollVotedKey = null;

		// Replay only the viewer's change on top of the server counts, including an undo.
		if (changedWhileLoading && $i) {
			if (mine != null) onReacted({ userId: $i.id, reaction: mine });
			else if ($note.myReaction != null) onUnreacted({ userId: $i.id, reaction: $note.myReaction });
		}
		lastSnapshotReaction = rawSnapshotReaction;
		const hasPoll = snapshot.poll != null;
		syncRecentSnapshot({
			reactions: $note.reactions,
			reactionCount: $note.reactionCount,
			reactionEmojis: $note.reactionEmojis,
			repliesCount: $note.repliesCount,
			renoteCount: $note.renoteCount,
			myReaction: $note.myReaction ?? null,
			...(hasPoll ? { pollChoices: $note.pollChoices } : {}),
		});
		if (!mock) {
			noteEvents.emit(`refreshed:${note.id}`, {
				source: $note,
				data: {
					reactions: { ...$note.reactions },
					reactionCount: $note.reactionCount,
					reactionEmojis: { ...$note.reactionEmojis },
					repliesCount: $note.repliesCount,
					renoteCount: $note.renoteCount,
					myReaction: $note.myReaction,
					pollChoices: $note.pollChoices.map(choice => ({ ...choice })),
				},
				hasPoll,
			});
		}
	}

	function onReacted(ctx: { userId: Misskey.entities.User['id']; reaction: string; emoji?: { name: string; url: string; } | null; }): void {
		const normalizedName = normalizeReactionName(ctx.reaction);
		if (ctx.emoji && !(ctx.emoji.name in $note.reactionEmojis)) {
			$note.reactionEmojis[ctx.emoji.name] = ctx.emoji.url;
		}

		if (ctx.userId === $i?.id) {
			if ($note.myReaction != null) {
				if ($note.myReaction === normalizedName) return;
				onUnreacted({ userId: ctx.userId, reaction: $note.myReaction });
			}
			$note.myReaction = normalizedName;
		} else {
			if (reactionUserMap.get(ctx.userId) === normalizedName) return;
			reactionUserMap.set(ctx.userId, normalizedName);
		}

		const currentCount = $note.reactions[normalizedName] || 0;

		$note.reactions[normalizedName] = currentCount + 1;
		$note.reactionCount += 1;
		if (!mock) recordReactionMutation(note.id);
		syncRecentSnapshot({
			reactions: $note.reactions,
			reactionCount: $note.reactionCount,
			reactionEmojis: $note.reactionEmojis,
			...(ctx.userId === $i?.id ? { myReaction: $note.myReaction ?? null } : {}),
		});
	}

	function onUnreacted(ctx: { userId: Misskey.entities.User['id']; reaction: string; emoji?: { name: string; url: string; } | null; forceOwnClear?: boolean; }): void {
		let normalizedName = ctx.reaction ? normalizeReactionName(ctx.reaction) : '';

		if (ctx.userId === $i?.id) {
			if (ctx.forceOwnClear && $note.myReaction != null) {
				normalizedName = $note.myReaction;
			}
			// A replacement echoes the removal of the old reaction after we already switched.
			if (!normalizedName || $note.myReaction !== normalizedName) return;
			$note.myReaction = null;
		} else {
			if (!normalizedName) return;
			if (reactionUserMap.get(ctx.userId) === noReaction) return;
			reactionUserMap.set(ctx.userId, noReaction);
		}

		const currentCount = $note.reactions[normalizedName] || 0;

		$note.reactions[normalizedName] = Math.max(0, currentCount - 1);
		$note.reactionCount = Math.max(0, $note.reactionCount - 1);
		if ($note.reactions[normalizedName] === 0) delete $note.reactions[normalizedName];
		if (!mock) recordReactionMutation(note.id);
		syncRecentSnapshot({
			reactions: $note.reactions,
			reactionCount: $note.reactionCount,
			reactionEmojis: $note.reactionEmojis,
			...(ctx.userId === $i?.id ? { myReaction: $note.myReaction ?? null } : {}),
		});
	}

	function onPollVoted(ctx: { userId: Misskey.entities.User['id']; choice: number; }): void {
		if (ctx.choice < 0 || ctx.choice >= $note.pollChoices.length) return;
		const targetChoice = $note.pollChoices[ctx.choice];
		if ($i && ctx.userId === $i.id && targetChoice.isVoted) return;
		const newPollVotedKey = `${ctx.userId}:${ctx.choice}`;
		if (newPollVotedKey === latestPollVotedKey) return;
		latestPollVotedKey = newPollVotedKey;

		const choices = [...$note.pollChoices];
		choices[ctx.choice] = {
			...targetChoice,
			votes: targetChoice.votes + 1,
			...($i && (ctx.userId === $i.id) ? {
				isVoted: true,
			} : {}),
		};

		$note.pollChoices = choices;
		if (!mock) recordPollMutation(note.id);
		syncRecentSnapshot({ pollChoices: $note.pollChoices });
	}

	function onRepliesCountChanged(ctx: { delta: 1 | -1 }): void {
		$note.repliesCount = Math.max(0, $note.repliesCount + ctx.delta);
		syncRecentSnapshot({ repliesCount: $note.repliesCount });
	}

	function onRenoteCountChanged(ctx: { delta: 1 | -1 }): void {
		$note.renoteCount = Math.max(0, $note.renoteCount + ctx.delta);
		syncRecentSnapshot({ renoteCount: $note.renoteCount });
	}

	function onChildrenChanged(ctx: { action: 'added' | 'removed'; childId: Misskey.entities.Note['id'] }): void {
		props.onChildrenChanged?.(ctx);
	}

	function onUpdated(ctx: {
		cw: string | null;
		text: string;
		updatedAt: string;
		visibility?: Misskey.entities.Note['visibility'];
		tags?: string[];
		emojis?: Record<string, string>;
		fileIds?: string[];
		files?: Misskey.entities.DriveFile[];
		poll?: Misskey.entities.Note['poll'];
		pollVotesReset?: boolean;
	}): void {
		const normalizedText = ctx.text === '' ? null : ctx.text;
		note.updatedAt = ctx.updatedAt;
		note.cw = ctx.cw;
		note.text = normalizedText;
		if (ctx.visibility != null) note.visibility = ctx.visibility;
		note.tags = ctx.tags;
		note.emojis = ctx.emojis;
		note.fileIds = ctx.fileIds;
		note.files = ctx.files;
		if (ctx.poll != null) {
			const currentPoll = note.poll
				? { ...note.poll, choices: $note.pollChoices }
				: note.poll;
			const nextPoll = mergeEditedNotePoll(currentPoll, ctx.poll, ctx.pollVotesReset);
			note.poll = nextPoll;
			if (nextPoll) {
				if (ctx.pollVotesReset) latestPollVotedKey = null;
				$note.pollChoices = nextPoll.choices.map(choice => ({ ...choice }));
			}
		}
		if (!mock) {
			recordEditMutation(note.id);
			if (ctx.poll != null) recordPollMutation(note.id);
		}
		syncRecentSnapshot({
			...(note.poll != null && ctx.poll != null ? { pollChoices: $note.pollChoices } : {}),
			editedNote: {
				cw: ctx.cw,
				text: normalizedText,
				updatedAt: ctx.updatedAt,
				...(ctx.visibility != null ? { visibility: ctx.visibility } : {}),
				tags: ctx.tags,
				emojis: ctx.emojis,
				fileIds: ctx.fileIds,
				files: ctx.files,
				...(note.poll != null && ctx.poll != null ? {
					poll: note.poll,
					pollVotesReset: ctx.pollVotesReset,
				} : {}),
			},
		});
	}

	function subscribeInternal() {
		if (mock || unsubscribeCapture != null) {
			return;
		}

		if ($i && store.s.realtimeMode) {
			unsubscribeCapture = realtimeSubscribe({
				note,
			});
		} else {
			unsubscribeCapture = pollingSubscribe({
				note,
				$note,
				onApplied: (preserveReactions) => {
					syncRecentSnapshot({
						...(preserveReactions
							? { reactionEmojis: $note.reactionEmojis }
							: {
								reactions: $note.reactions,
								reactionCount: $note.reactionCount,
								reactionEmojis: $note.reactionEmojis,
							}),
						repliesCount: $note.repliesCount,
						renoteCount: $note.renoteCount,
					});
				},
			});
		}
		if (!manuallySubscribed && !props.forceCapture) {
			autoSubscribedExpirations.add(expireAutoCaptureIfNeeded);
			syncExpirySweepTimer();
		}
	}

	function subscribe() {
		manuallySubscribed = true;
		autoSubscribedExpirations.delete(expireAutoCaptureIfNeeded);
		syncExpirySweepTimer();
		subscribeInternal();
	}

	function dispose(): void {
		autoSubscribedExpirations.delete(expireAutoCaptureIfNeeded);
		if (!mock) {
			const entries = liveCaptures.get(note.id);
			if (entries != null) {
				entries.delete(liveEntry);
				if (entries.size === 0) liveCaptures.delete(note.id);
			}
		}
		panelWatchScope?.stop();
		panelWatchScope = null;
		unsubscribeCapture?.();
		unsubscribeCapture = null;
		syncExpirySweepTimer();
		noteEvents.off(`reacted:${note.id}`, onReacted);
		noteEvents.off(`unreacted:${note.id}`, onUnreacted);
		noteEvents.off(`pollVoted:${note.id}`, onPollVoted);
		noteEvents.off(`repliesCountChanged:${note.id}`, onRepliesCountChanged);
		noteEvents.off(`renoteCountChanged:${note.id}`, onRenoteCountChanged);
		noteEvents.off(`childrenChanged:${note.id}`, onChildrenChanged);
		noteEvents.off(`updated:${note.id}`, onUpdated);
		noteEvents.off(`refreshed:${note.id}`, onRefreshed);
	}

	if (!props.retain) onUnmounted(dispose);

	const capture: NoteCapture = {
		$note,
		refresh,
		subscribe,
		dispose,
		needsRevalidation: () => !mock && Boolean($i && store.s.realtimeMode) && unsubscribeCapture == null,
	};
	if (!isWithinAutoCaptureWindow()) return capture;

	const panelVisible = inject(DI.timelinePanelVisible, null);
	if (panelVisible != null) {
		const setupPanelWatch = () => {
			watch(panelVisible, (visible) => {
				if (visible) {
					if (manuallySubscribed || isWithinAutoCaptureWindow()) {
						subscribeInternal();
					}
				} else if (unsubscribeCapture != null) {
					unsubscribeCapture();
					unsubscribeCapture = null;
					autoSubscribedExpirations.delete(expireAutoCaptureIfNeeded);
					syncExpirySweepTimer();
				}
			}, { immediate: true });
		};
		if (props.retain) {
			panelWatchScope = effectScope(true);
			panelWatchScope.run(setupPanelWatch);
		} else {
			setupPanelWatch();
		}
	} else {
		subscribeInternal();
	}

	return capture;
}
