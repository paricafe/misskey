/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import * as Misskey from 'misskey-js';
import { host as localHost } from '@@/js/config.js';
import { applyOverlayNoteReaction } from '@@/js/note-reaction-outbox.js';
import { clearPakkiDecodedImages } from './decoded-image-cache.js';
import { hasCustomPakkiApiRuntime, pakkiApi } from './api-client.js';
import {
	clearPakkiReactionLocks,
	dropPakkiNoteReactionOutboxTarget,
	getPendingPakkiNoteReaction,
	isPakkiNoteReactionPending,
	recordPakkiConfirmedNoteReaction,
	resetPakkiNoteReactionOutbox,
	setPakkiReactionRemoteSyncHandler,
	updateNoteReaction,
} from './note-reactions.js';

export const PAKKI_MAX_CACHED_NOTES = 2000;
export const PAKKI_MAX_CACHED_USERS = 2000;
export const PAKKI_MAX_DELETED_NOTE_IDS = 1000;

export type PakkiStoredUser = Misskey.entities.UserLite | Misskey.entities.UserDetailed;

export type PakkiNoteUpdatedEvent =
	| { id: string; type: 'reacted'; body: { reaction: string; emoji?: { name: string; url: string } | null; userId: string } }
	| { id: string; type: 'unreacted'; body: { reaction: string; userId: string } }
	| { id: string; type: 'deleted'; body: { deletedAt?: string; retracted?: boolean } }
	| { id: string; type: 'pollVoted'; body: { choice: number; userId: string } }
	| {
		id: string;
		type: 'updated';
		body: {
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
		};
	};

type LocalPollVoteRecord = {
	updatedAt: string | null;
	choiceTextsByIdx: Map<number, string | null>;
};

const notesById = new Map<string, Misskey.entities.Note>();
const rawServerNotesById = new Map<string, Misskey.entities.Note>();
const usersById = new Map<string, PakkiStoredUser>();
const deletedNoteIds = new Set<string>();
const retractedNoteIds = new Set<string>();
const localVotedChoicesByNoteId = new Map<string, LocalPollVoteRecord>();
const lastKnownPollByNoteId = new Map<string, {
	updatedAt: string | null;
	poll: NonNullable<Misskey.entities.Note['poll']>;
}>();
const inFlightPollDetailRefreshes = new Map<string, string>();
const pollDetailRefreshRetryTimers = new Set<ReturnType<typeof globalThis.setTimeout>>();
const pollResetEpochByNoteId = new Map<string, number>();
const PAKKI_MAX_LOCAL_POLL_VOTES = 512;
const channelMutedById = new Map<string, boolean>();
let entityStoreGeneration = 0;

export function getPakkiEntityStoreGeneration(): number {
	return entityStoreGeneration;
}

export function setPakkiChannelMuted(channelId: string, muted: boolean): void {
	if (!channelId) return;
	channelMutedById.set(channelId, muted);
}

export function getPakkiChannelMuted(channelId: string | null | undefined): boolean | undefined {
	return channelId != null ? channelMutedById.get(channelId) : undefined;
}

export function isPakkiChannelMuted(channelId: string | null | undefined): boolean {
	return channelId != null && channelMutedById.get(channelId) === true;
}
let ingestedNotes = new WeakSet<Misskey.entities.Note>();

const noteListeners = new Map<string, Set<() => void>>();
const userListeners = new Map<string, Set<() => void>>();
const noteDeletedListeners = new Set<(noteId: string) => void>();
const noteMutationListeners = new Set<(noteId: string) => void>();
const noteDetailRefreshListeners = new Set<(noteId: string) => void>();

function notifyNoteMutation(noteId: string): void {
	for (const fn of [...noteMutationListeners]) {
		fn(noteId);
	}
}

function notifyNoteDetailRefreshed(noteId: string): void {
	for (const fn of [...noteDetailRefreshListeners]) {
		fn(noteId);
	}
}

function scheduleStalePollNoteRefresh(noteId: string, targetUpdatedAt: string, attempt = 0): void {
	if (!hasCustomPakkiApiRuntime() || isPakkiNoteDeleted(noteId)) return;
	const inFlightKey = `${targetUpdatedAt}#${attempt}`;
	if (inFlightPollDetailRefreshes.get(noteId) === inFlightKey || (attempt === 0 && inFlightPollDetailRefreshes.has(noteId))) return;
	inFlightPollDetailRefreshes.set(noteId, inFlightKey);
	const expectedGeneration = entityStoreGeneration;
	let retryScheduled = false;
	void pakkiApi<Misskey.entities.Note>('notes/show', { noteId })
		.then((fresh) => {
			if (entityStoreGeneration !== expectedGeneration || !fresh?.id || fresh.id !== noteId || isPakkiNoteDeleted(noteId)) {
				return;
			}
			ingestPakkiNotes([fresh]);
			notifyNoteDetailRefreshed(noteId);
		})
		.catch(() => {
			if (
				attempt >= 2
				|| entityStoreGeneration !== expectedGeneration
				|| isPakkiNoteDeleted(noteId)
				|| notesById.get(noteId)?.poll != null
			) {
				return;
			}
			retryScheduled = true;
			const delayMs = attempt === 0 ? 1500 : 3000;
			const timer = globalThis.setTimeout(() => {
				pollDetailRefreshRetryTimers.delete(timer);
				if (inFlightPollDetailRefreshes.get(noteId) === inFlightKey) {
					inFlightPollDetailRefreshes.delete(noteId);
				}
				if (
					entityStoreGeneration !== expectedGeneration
					|| isPakkiNoteDeleted(noteId)
					|| notesById.get(noteId)?.poll != null
				) {
					return;
				}
				scheduleStalePollNoteRefresh(noteId, targetUpdatedAt, attempt + 1);
			}, delayMs);
			pollDetailRefreshRetryTimers.add(timer);
		})
		.finally(() => {
			if (!retryScheduled && inFlightPollDetailRefreshes.get(noteId) === inFlightKey) {
				inFlightPollDetailRefreshes.delete(noteId);
			}
		});
}

const anyNoteEventListeners = new Set<(event: PakkiNoteUpdatedEvent) => void>();
const noteEventListenersById = new Map<string, Set<(event: PakkiNoteUpdatedEvent) => void>>();
const timelineCacheInvalidationListeners = new Set<() => void>();
const timelineCachePurgeHandlers = new Set<() => void>();
let timelineCacheVersion = 0;

export function registerPakkiTimelineCachePurgeHandler(handler: () => void): () => void {
	timelineCachePurgeHandlers.add(handler);
	return () => {
		timelineCachePurgeHandlers.delete(handler);
	};
}

const MAX_ENTITY_COMPARE_DEPTH = 6;

function isPlainObject(value: object): value is Record<string, unknown> {
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function isSameEntityValue(a: unknown, b: unknown, depth = 0): boolean {
	if (Object.is(a, b)) return true;
	if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
	if (depth >= MAX_ENTITY_COMPARE_DEPTH) return false;
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) {
			if (!isSameEntityValue(a[i], b[i], depth + 1)) return false;
		}
		return true;
	}
	if (!isPlainObject(a) || !isPlainObject(b)) return false;
	const keysA = Object.keys(a);
	const keysB = Object.keys(b);
	if (keysA.length !== keysB.length) return false;
	for (const key of keysA) {
		if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
		if (!isSameEntityValue(a[key], b[key], depth + 1)) return false;
	}
	return true;
}

function hasEntityChanges(prev: Record<string, unknown>, incoming: Record<string, unknown>): boolean {
	for (const key of Object.keys(incoming)) {
		if (!Object.prototype.hasOwnProperty.call(prev, key)) return true;
		if (!isSameEntityValue(prev[key], incoming[key], 0)) return true;
	}
	return false;
}

function notifyNote(noteId: string): void {
	const set = noteListeners.get(noteId);
	if (!set) return;
	for (const fn of [...set]) fn();
}

function notifyUser(userId: string): void {
	const set = userListeners.get(userId);
	if (!set) return;
	for (const fn of [...set]) fn();
}

function touchMapEntry<V>(map: Map<string, V>, key: string, value: V): void {
	map.delete(key);
	map.set(key, value);
}

function evictOldestUnpinned<V>(
	map: Map<string, V>,
	limit: number,
	listeners: Map<string, Set<() => void>>,
): void {
	if (map.size <= limit) return;
	for (const key of map.keys()) {
		if (map.size <= limit) break;
		if ((listeners.get(key)?.size ?? 0) > 0) continue;
		map.delete(key);
	}
}

function ingestSingleUser(user: PakkiStoredUser | null | undefined): void {
	if (!user?.id) return;
	const prev = usersById.get(user.id);
	if (prev && !hasEntityChanges(prev as unknown as Record<string, unknown>, user as unknown as Record<string, unknown>)) {
		touchMapEntry(usersById, user.id, prev);
		return;
	}
	const merged = prev ? { ...prev, ...user } : { ...user };
	touchMapEntry(usersById, user.id, merged);
	evictOldestUnpinned(usersById, PAKKI_MAX_CACHED_USERS, userListeners);
	notifyUser(user.id);
}

export function isMisskeyNoteEntity(value: unknown): value is Misskey.entities.Note {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
	const obj = value as Record<string, unknown>;
	return typeof obj.id === 'string'
		&& typeof obj.userId === 'string'
		&& typeof obj.createdAt === 'string'
		&& typeof obj.visibility === 'string'
		&& obj.reactions != null
		&& typeof obj.reactions === 'object'
		&& !Array.isArray(obj.reactions)
		&& typeof obj.repliesCount === 'number'
		&& typeof obj.renoteCount === 'number';
}

export function isPakkiTimelineItemDeleted(item: Misskey.entities.Note, deleted = isPakkiNoteDeleted): boolean {
	return deleted(item.id) || (Misskey.note.isPureRenote(item) && deleted(item.renoteId));
}

export function visiblePakkiNote(note: Misskey.entities.Note): Misskey.entities.Note | null {
	if (!note?.id || typeof note.id !== 'string') return null;
	if (deletedNoteIds.size === 0 && retractedNoteIds.size === 0) return note;
	if (isPakkiTimelineItemDeleted(note)) return null;
	const reply = note.reply && visiblePakkiNote(note.reply);
	const renote = note.renote && visiblePakkiNote(note.renote);
	const threadRoot = note.threadRoot && visiblePakkiNote(note.threadRoot);
	return reply === note.reply && renote === note.renote && threadRoot === note.threadRoot
		? note
		: {
			...note,
			reply,
			renote,
			...(note.threadRoot !== undefined ? { threadRoot } : {}),
		};
}

export function visiblePageItems<T extends { id: string }>(items: T[]): T[] {
	if (deletedNoteIds.size === 0 && retractedNoteIds.size === 0) return items;
	const result: T[] = [];
	for (const item of items) {
		if (isMisskeyNoteEntity(item)) {
			const note = visiblePakkiNote(item);
			if (note) result.push(note === item ? item : { ...item, ...note });
		} else if (item && typeof item === 'object' && 'note' in item && isMisskeyNoteEntity(item.note)) {
			const note = visiblePakkiNote(item.note);
			if (note) result.push(note === item.note ? item : { ...item, note });
		} else {
			result.push(item);
		}
	}
	return result;
}

function isAlreadyFullyIngestedNote(
	incoming: Misskey.entities.Note,
	existing: Misskey.entities.Note | undefined,
): boolean {
	return ingestedNotes.has(incoming)
		&& existing != null
		&& !(existing.hasPoll === true && existing.poll === undefined);
}

function ingestSingleNote(note: Misskey.entities.Note, visible = visiblePakkiNote(note)): void {
	if (!visible) return;
	if (isAlreadyFullyIngestedNote(note, notesById.get(note.id))) return;
	ingestedNotes.add(note);
	if (visible !== note) ingestedNotes.add(visible);
	if (note.user) ingestSingleUser(note.user);
	if (note.reply && visible.reply) ingestSingleNote(note.reply, visible.reply);
	if (note.renote && visible.renote) ingestSingleNote(note.renote, visible.renote);
	if (note.threadRoot && visible.threadRoot) ingestSingleNote(note.threadRoot, visible.threadRoot);
	const prev = notesById.get(note.id);
	const rawPrev = rawServerNotesById.get(note.id);
	const rawPrevForPoll = prev?.poll != null
		? prev
		: (rawPrev?.poll != null
			? rawPrev
			: lastKnownPollByNoteId.get(note.id));
	if (
		rawPrevForPoll?.poll
		&& visible.poll
		&& !visible.isHidden
		&& visible.updatedAt != null
		&& (rawPrevForPoll.updatedAt == null || visible.updatedAt > rawPrevForPoll.updatedAt)
	) {
		const shapeChanged = rawPrevForPoll.poll.multiple !== visible.poll.multiple
			|| rawPrevForPoll.poll.choices.length !== visible.poll.choices.length
			|| rawPrevForPoll.poll.choices.some((c, idx) => c.text !== visible.poll!.choices[idx]?.text);
		const votesCleared = rawPrevForPoll.poll.choices.some((c, idx) => {
			const nextChoice = visible.poll!.choices[idx];
			return (c.isVoted && !nextChoice?.isVoted) || c.votes > (nextChoice?.votes ?? 0);
		});
		if (shapeChanged || votesCleared) {
			localVotedChoicesByNoteId.delete(note.id);
			bumpPollResetEpoch(note.id);
		}
	}
	if (
		!visible.isHidden
		&& visible.poll == null
		&& visible.hasPoll !== true
		&& (
			(visible.myReaction !== undefined || typeof visible.clippedCount === 'number')
			|| (visible.updatedAt != null && (rawPrevForPoll == null || rawPrevForPoll.updatedAt == null || visible.updatedAt > rawPrevForPoll.updatedAt))
		)
	) {
		lastKnownPollByNoteId.delete(note.id);
	} else if (rawPrevForPoll?.poll && !visible.isHidden) {
		touchMapEntry(lastKnownPollByNoteId, note.id, {
			updatedAt: visible.poll ? (visible.updatedAt ?? null) : (rawPrevForPoll.updatedAt ?? null),
			poll: visible.poll ?? rawPrevForPoll.poll,
		});
		evictOldestUnpinned(lastKnownPollByNoteId, PAKKI_MAX_CACHED_NOTES, new Map());
	} else if (visible.poll && !visible.isHidden) {
		touchMapEntry(lastKnownPollByNoteId, note.id, {
			updatedAt: visible.updatedAt ?? null,
			poll: visible.poll,
		});
		evictOldestUnpinned(lastKnownPollByNoteId, PAKKI_MAX_CACHED_NOTES, new Map());
	}
	const pending = getPendingPakkiNoteReaction(note.id);
	const hasAuthoritativeDetail = visible.myReaction !== undefined
		|| typeof visible.clippedCount === 'number';
	const reconciledVisible = reconcileIncomingPollWithLocalVotes(note.id, visible);
	const preserveNewerRawEdit = rawPrev != null
		&& !rawPrev.isHidden
		&& !reconciledVisible.isHidden
		&& rawPrev.updatedAt != null
		&& (reconciledVisible.updatedAt == null || reconciledVisible.updatedAt < rawPrev.updatedAt);
	const baseRawIncoming = rawPrev != null && !rawPrev.isHidden && !reconciledVisible.isHidden && !hasAuthoritativeDetail
		? {
			...reconciledVisible,
			...(reconciledVisible.myReaction === undefined && rawPrev.myReaction !== undefined ? { myReaction: rawPrev.myReaction } : {}),
			...(reconciledVisible.clippedCount === undefined && rawPrev.clippedCount !== undefined ? { clippedCount: rawPrev.clippedCount } : {}),
			...(reconciledVisible.poll === undefined
				&& rawPrev.poll !== undefined
				&& reconciledVisible.hasPoll !== false
				&& (reconciledVisible.updatedAt ?? null) === (rawPrev.updatedAt ?? null)
				? { poll: rawPrev.poll }
				: {}),
			...(reconciledVisible.reply === undefined && rawPrev.reply !== undefined ? { reply: rawPrev.reply && visiblePakkiNote(rawPrev.reply) } : {}),
			...(reconciledVisible.renote === undefined && rawPrev.renote !== undefined ? { renote: (rawPrev.renote && visiblePakkiNote(rawPrev.renote)) ?? undefined } : {}),
			...(reconciledVisible.threadRoot === undefined && rawPrev.threadRoot !== undefined ? { threadRoot: rawPrev.threadRoot && visiblePakkiNote(rawPrev.threadRoot) } : {}),
		}
		: reconciledVisible;
	const nextRawVisible = preserveNewerRawEdit
		? {
			...baseRawIncoming,
			updatedAt: rawPrev.updatedAt,
			visibility: rawPrev.visibility,
			text: rawPrev.text,
			cw: rawPrev.cw,
			files: rawPrev.files,
			fileIds: rawPrev.fileIds,
			tags: rawPrev.tags,
			emojis: rawPrev.emojis,
			hasPoll: rawPrev.hasPoll,
			...(rawPrev.poll !== undefined ? { poll: rawPrev.poll } : {}),
		}
		: baseRawIncoming;
	touchMapEntry(rawServerNotesById, note.id, nextRawVisible);
	evictOldestUnpinned(rawServerNotesById, PAKKI_MAX_CACHED_NOTES, new Map());
	const priorWithPoll = rawPrev?.poll != null
		? rawPrev
		: (prev?.poll != null ? prev : lastKnownPollByNoteId.get(note.id));
	if (
		priorWithPoll != null
		&& !reconciledVisible.isHidden
		&& !hasAuthoritativeDetail
		&& !preserveNewerRawEdit
		&& reconciledVisible.hasPoll === true
		&& reconciledVisible.poll === undefined
		&& (reconciledVisible.updatedAt ?? null) !== (priorWithPoll.updatedAt ?? null)
	) {
		scheduleStalePollNoteRefresh(note.id, reconciledVisible.updatedAt ?? '');
	}
	if (!pending && !reconciledVisible.isHidden && hasAuthoritativeDetail) {
		recordPakkiConfirmedNoteReaction(note.id, reconciledVisible.myReaction ?? null);
	}
	const effectiveVisible = pending ? applyOverlayNoteReaction(reconciledVisible, pending.desired, pending.meta) : reconciledVisible;
	if (effectiveVisible.isHidden === true) {
		const authoritative = { ...effectiveVisible };
		if (prev && !isSameEntityValue(prev, authoritative, 0)) {
			touchMapEntry(notesById, note.id, authoritative);
			evictOldestUnpinned(notesById, PAKKI_MAX_CACHED_NOTES, noteListeners);
			notifyNote(note.id);
			return;
		}
		if (!prev) {
			touchMapEntry(notesById, note.id, authoritative);
			evictOldestUnpinned(notesById, PAKKI_MAX_CACHED_NOTES, noteListeners);
			notifyNote(note.id);
			return;
		}
		touchMapEntry(notesById, note.id, prev);
		return;
	}
	const preserveNewerEdit = prev != null
		&& prev.updatedAt != null
		&& (effectiveVisible.updatedAt == null || effectiveVisible.updatedAt < prev.updatedAt);
	const baseIncoming = prev != null && !prev.isHidden && !hasAuthoritativeDetail
		? {
			...effectiveVisible,
			...(effectiveVisible.myReaction === undefined && prev.myReaction !== undefined ? { myReaction: prev.myReaction } : {}),
			...(effectiveVisible.clippedCount === undefined && prev.clippedCount !== undefined ? { clippedCount: prev.clippedCount } : {}),
			...(effectiveVisible.poll === undefined
				&& prev.poll !== undefined
				&& effectiveVisible.hasPoll !== false
				&& (effectiveVisible.updatedAt ?? null) === (prev.updatedAt ?? null)
				? { poll: prev.poll }
				: (effectiveVisible.poll === undefined ? { poll: undefined } : {})),
			...(effectiveVisible.reply === undefined && prev.reply !== undefined ? { reply: prev.reply && visiblePakkiNote(prev.reply) } : {}),
			...(effectiveVisible.renote === undefined && prev.renote !== undefined ? { renote: (prev.renote && visiblePakkiNote(prev.renote)) ?? undefined } : {}),
			...(effectiveVisible.threadRoot === undefined && prev.threadRoot !== undefined ? { threadRoot: prev.threadRoot && visiblePakkiNote(prev.threadRoot) } : {}),
		}
		: (effectiveVisible.poll === undefined && prev?.poll !== undefined
			? { ...effectiveVisible, poll: undefined }
			: effectiveVisible);
	const incomingForMerge = preserveNewerEdit
		? {
			...baseIncoming,
			updatedAt: prev.updatedAt,
			visibility: prev.visibility,
			text: prev.text,
			cw: prev.cw,
			files: prev.files,
			fileIds: prev.fileIds,
			tags: prev.tags,
			emojis: prev.emojis,
			...(prev.poll !== undefined ? { poll: prev.poll } : {}),
		}
		: baseIncoming;
	if (prev && !hasEntityChanges(prev as unknown as Record<string, unknown>, incomingForMerge as unknown as Record<string, unknown>)) {
		touchMapEntry(notesById, note.id, prev);
		return;
	}
	const merged = prev ? { ...prev, ...incomingForMerge } : { ...incomingForMerge };
	touchMapEntry(notesById, note.id, merged);
	evictOldestUnpinned(notesById, PAKKI_MAX_CACHED_NOTES, noteListeners);
	notifyNote(note.id);
}

export function ingestPakkiUsers(users: readonly (PakkiStoredUser | null | undefined)[] | null | undefined): void {
	if (!Array.isArray(users)) return;
	for (const user of users) {
		ingestSingleUser(user);
	}
}

export function ingestPakkiNotes(notes: readonly (Misskey.entities.Note | null | undefined)[] | null | undefined): void {
	if (!Array.isArray(notes)) return;
	for (const note of notes) {
		if (note?.id) ingestSingleNote(note);
	}
}

export function getPakkiNote(noteId: string | null | undefined): Misskey.entities.Note | undefined {
	if (!noteId || isPakkiNoteDeleted(noteId)) return undefined;
	return notesById.get(noteId);
}

export function getPakkiRawServerNote(noteId: string | null | undefined): Misskey.entities.Note | undefined {
	if (!noteId || isPakkiNoteDeleted(noteId)) return undefined;
	return rawServerNotesById.get(noteId);
}

export function getPakkiHydratedRawServerNote(
	note: Misskey.entities.Note | null | undefined,
	depth = 0,
): Misskey.entities.Note | null {
	if (!note?.id || isPakkiTimelineItemDeleted(note)) return null;
	const base = rawServerNotesById.get(note.id) ?? note;
	if (isPakkiTimelineItemDeleted(base)) return null;
	if (depth >= 2) {
		if (base.reply === undefined && base.renote === undefined && base.threadRoot === undefined) {
			return base;
		}
		const { reply: _reply, renote: _renote, threadRoot: _threadRoot, ...shallowBase } = base;
		return shallowBase as Misskey.entities.Note;
	}
	let nextReply = base.reply;
	let nextRenote = base.renote;
	let nextThreadRoot = base.threadRoot;
	let changed = false;
	if (base.reply != null) {
		const hydratedReply = getPakkiHydratedRawServerNote(base.reply, depth + 1);
		if (hydratedReply !== base.reply) {
			nextReply = hydratedReply;
			changed = true;
		}
	}
	if (base.renote != null) {
		const hydratedRenote = getPakkiHydratedRawServerNote(base.renote, depth + 1);
		const normalizedRenote = hydratedRenote ?? undefined;
		if (normalizedRenote !== base.renote) {
			nextRenote = normalizedRenote;
			changed = true;
		}
	} else if (base.renote === null) {
		nextRenote = undefined;
		changed = true;
	}
	if (base.threadRoot != null) {
		const hydratedThreadRoot = getPakkiHydratedRawServerNote(base.threadRoot, depth + 1);
		if (hydratedThreadRoot !== base.threadRoot) {
			nextThreadRoot = hydratedThreadRoot;
			changed = true;
		}
	}
	if (!changed) return base;
	return {
		...base,
		...(base.reply !== undefined ? { reply: nextReply } : {}),
		...(base.renote !== undefined ? { renote: nextRenote } : {}),
		...(base.threadRoot !== undefined ? { threadRoot: nextThreadRoot } : {}),
	};
}

export function getPakkiUser(userId: string | null | undefined): PakkiStoredUser | undefined {
	if (!userId) return undefined;
	return usersById.get(userId);
}

function normalizeStoredAcctHost(rawHost: string | null | undefined): string | undefined {
	if (!rawHost) return undefined;
	const trimmed = rawHost.trim();
	if (!trimmed) return undefined;
	let ascii: string;
	try {
		ascii = new URL(`https://${trimmed}`).host.toLowerCase();
	} catch {
		ascii = trimmed.toLowerCase();
	}
	if (!ascii) return undefined;
	if (localHost) {
		let localAscii: string;
		try {
			localAscii = new URL(`https://${localHost}`).host.toLowerCase();
		} catch {
			localAscii = localHost.toLowerCase();
		}
		if (ascii === localAscii) return undefined;
	}
	return ascii;
}

export function findPakkiUserByAcct(acct: string): PakkiStoredUser | undefined {
	const [rawUsername = '', rawHost] = acct.split('@');
	const username = rawUsername.toLowerCase();
	const host = normalizeStoredAcctHost(rawHost);
	for (const user of usersById.values()) {
		if (user.username.toLowerCase() === username && normalizeStoredAcctHost(user.host) === host) return user;
	}
	return undefined;
}

export function isPakkiNoteDeleted(noteId: string): boolean {
	return deletedNoteIds.has(noteId) || retractedNoteIds.has(noteId);
}

export function isPakkiNotePermanentlyDeleted(noteId: string): boolean {
	return deletedNoteIds.has(noteId);
}

export function clearPakkiNoteRetracted(noteId: string): void {
	retractedNoteIds.delete(noteId);
}

export function patchPakkiNote(
	noteId: string,
	updater: ((prev: Misskey.entities.Note) => Misskey.entities.Note) | Partial<Misskey.entities.Note>,
): Misskey.entities.Note | null {
	if (isPakkiNoteDeleted(noteId)) return null;
	const prev = notesById.get(noteId);
	if (!prev) return null;
	if (typeof updater !== 'function' && !hasEntityChanges(prev as unknown as Record<string, unknown>, updater as unknown as Record<string, unknown>)) {
		return prev;
	}
	const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
	if (next === prev) return prev;
	touchMapEntry(notesById, noteId, next);
	evictOldestUnpinned(notesById, PAKKI_MAX_CACHED_NOTES, noteListeners);
	notifyNoteMutation(noteId);
	notifyNote(noteId);
	return next;
}

function scrubNestedDeletedNoteFromStoreMaps(): void {
	const notifyIds = new Set<string>();
	for (const [id, entry] of notesById) {
		const scrubbed = visiblePakkiNote(entry);
		if (!scrubbed) {
			notesById.delete(id);
			notifyIds.add(id);
		} else if (scrubbed !== entry) {
			notesById.set(id, scrubbed);
			notifyIds.add(id);
		}
	}
	for (const [id, entry] of rawServerNotesById) {
		const scrubbed = visiblePakkiNote(entry);
		if (!scrubbed) {
			rawServerNotesById.delete(id);
		} else if (scrubbed !== entry) {
			rawServerNotesById.set(id, scrubbed);
		}
	}
	for (const id of notifyIds) {
		notifyNoteMutation(id);
		notifyNote(id);
	}
}

export function markPakkiNoteDeleted(noteId: string): void {
	dropPakkiNoteReactionOutboxTarget(noteId);
	retractedNoteIds.delete(noteId);
	deletedNoteIds.delete(noteId);
	deletedNoteIds.add(noteId);
	while (deletedNoteIds.size > PAKKI_MAX_DELETED_NOTE_IDS) {
		const oldest = deletedNoteIds.values().next().value;
		if (oldest === undefined) break;
		deletedNoteIds.delete(oldest);
	}
	notesById.delete(noteId);
	rawServerNotesById.delete(noteId);
	scrubNestedDeletedNoteFromStoreMaps();
	notifyNote(noteId);
	for (const fn of [...noteDeletedListeners]) {
		fn(noteId);
	}
}

export function markPakkiNoteRetracted(noteId: string): void {
	if (deletedNoteIds.has(noteId)) return;
	dropPakkiNoteReactionOutboxTarget(noteId);
	retractedNoteIds.delete(noteId);
	retractedNoteIds.add(noteId);
	while (retractedNoteIds.size > PAKKI_MAX_DELETED_NOTE_IDS) {
		const oldest = retractedNoteIds.values().next().value;
		if (oldest === undefined) break;
		retractedNoteIds.delete(oldest);
	}
	notesById.delete(noteId);
	rawServerNotesById.delete(noteId);
	scrubNestedDeletedNoteFromStoreMaps();
	notifyNote(noteId);
	for (const fn of [...noteDeletedListeners]) {
		fn(noteId);
	}
}

export function subscribePakkiNote(noteId: string, listener: () => void): () => void {
	let set = noteListeners.get(noteId);
	if (!set) {
		set = new Set();
		noteListeners.set(noteId, set);
	}
	set.add(listener);
	return () => {
		set.delete(listener);
		if (set.size === 0) noteListeners.delete(noteId);
	};
}

export function subscribePakkiUser(userId: string, listener: () => void): () => void {
	let set = userListeners.get(userId);
	if (!set) {
		set = new Set();
		userListeners.set(userId, set);
	}
	set.add(listener);
	return () => {
		set.delete(listener);
		if (set.size === 0) userListeners.delete(userId);
	};
}

export function subscribePakkiNoteDeleted(listener: (noteId: string) => void): () => void {
	noteDeletedListeners.add(listener);
	return () => {
		noteDeletedListeners.delete(listener);
	};
}

export function subscribePakkiNoteMutations(listener: (noteId: string) => void): () => void {
	noteMutationListeners.add(listener);
	return () => {
		noteMutationListeners.delete(listener);
	};
}

export function subscribePakkiNoteDetailRefreshed(listener: (noteId: string) => void): () => void {
	noteDetailRefreshListeners.add(listener);
	return () => {
		noteDetailRefreshListeners.delete(listener);
	};
}

export function usePakkiNote(
	noteId: string | null | undefined,
	fallback?: Misskey.entities.Note,
): Misskey.entities.Note | undefined {
	return useSyncExternalStore(
		(cb) => (noteId ? subscribePakkiNote(noteId, cb) : () => {}),
		() => {
			if (!noteId) return fallback;
			if (isPakkiNoteDeleted(noteId)) return undefined;
			return notesById.get(noteId) ?? fallback;
		},
		() => (noteId && !isPakkiNoteDeleted(noteId) ? (notesById.get(noteId) ?? fallback) : fallback),
	);
}

export function usePakkiUser(
	userId: string | null | undefined,
	fallback?: PakkiStoredUser,
): PakkiStoredUser | undefined {
	return useSyncExternalStore(
		(cb) => (userId ? subscribePakkiUser(userId, cb) : () => {}),
		() => (userId ? (usersById.get(userId) ?? fallback) : fallback),
		() => (userId ? (usersById.get(userId) ?? fallback) : fallback),
	);
}

export function subscribeNoteEvents(listener: (event: PakkiNoteUpdatedEvent) => void): () => void {
	anyNoteEventListeners.add(listener);
	return () => {
		anyNoteEventListeners.delete(listener);
	};
}

export function subscribeNoteEventsForId(noteId: string, listener: (event: PakkiNoteUpdatedEvent) => void): () => void {
	let set = noteEventListenersById.get(noteId);
	if (!set) {
		set = new Set();
		noteEventListenersById.set(noteId, set);
	}
	set.add(listener);
	return () => {
		set.delete(listener);
		if (set.size === 0) noteEventListenersById.delete(noteId);
	};
}

export function subscribePakkiTimelineCacheInvalidation(listener: () => void): () => void {
	timelineCacheInvalidationListeners.add(listener);
	return () => {
		timelineCacheInvalidationListeners.delete(listener);
	};
}

export function getPakkiTimelineCacheVersion(): number {
	return timelineCacheVersion;
}

export function invalidatePakkiTimelineCache(): void {
	retractedNoteIds.clear();
	timelineCacheVersion++;
	for (const purge of [...timelineCachePurgeHandlers]) {
		purge();
	}
	for (const fn of [...timelineCacheInvalidationListeners]) {
		fn();
	}
}

export function mergePakkiEditedNotePoll(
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

function bumpPollResetEpoch(noteId: string): void {
	if (!noteId) return;
	const next = (pollResetEpochByNoteId.get(noteId) ?? 0) + 1;
	if (pollResetEpochByNoteId.has(noteId)) {
		pollResetEpochByNoteId.delete(noteId);
	} else if (pollResetEpochByNoteId.size >= PAKKI_MAX_LOCAL_POLL_VOTES) {
		const oldest = pollResetEpochByNoteId.keys().next().value;
		if (oldest !== undefined) pollResetEpochByNoteId.delete(oldest);
	}
	pollResetEpochByNoteId.set(noteId, next);
}

export function getPakkiPollResetEpoch(noteId: string): number {
	return entityStoreGeneration * 1_000_000 + (pollResetEpochByNoteId.get(noteId) ?? 0);
}

function upsertLocalPollVoteRecord(
	noteId: string,
	choiceIdx: number,
	choiceText: string | null,
	updatedAt: string | null,
): void {
	let record = localVotedChoicesByNoteId.get(noteId);
	if (record) {
		localVotedChoicesByNoteId.delete(noteId);
		if (updatedAt != null && (record.updatedAt == null || updatedAt > record.updatedAt)) {
			record.updatedAt = updatedAt;
		}
	} else {
		if (localVotedChoicesByNoteId.size >= PAKKI_MAX_LOCAL_POLL_VOTES) {
			const oldest = localVotedChoicesByNoteId.keys().next().value;
			if (oldest !== undefined) localVotedChoicesByNoteId.delete(oldest);
		}
		record = {
			updatedAt,
			choiceTextsByIdx: new Map<number, string | null>(),
		};
	}
	const prevText = record.choiceTextsByIdx.get(choiceIdx) ?? null;
	record.choiceTextsByIdx.set(choiceIdx, choiceText ?? prevText);
	localVotedChoicesByNoteId.set(noteId, record);
}

function reconcileIncomingPollWithLocalVotes(
	noteId: string,
	incoming: Misskey.entities.Note,
): Misskey.entities.Note {
	if (!incoming.poll || incoming.isHidden) return incoming;
	const record = localVotedChoicesByNoteId.get(noteId);
	if (!record || record.choiceTextsByIdx.size === 0) return incoming;
	if (incoming.updatedAt != null && (record.updatedAt == null || incoming.updatedAt > record.updatedAt)) {
		let pruned = false;
		for (const [idx, expectedText] of [...record.choiceTextsByIdx]) {
			const choice = incoming.poll.choices[idx];
			if (!choice || (expectedText !== null && choice.text !== expectedText) || !choice.isVoted) {
				record.choiceTextsByIdx.delete(idx);
				pruned = true;
			}
		}
		if (pruned) {
			bumpPollResetEpoch(noteId);
		}
		if (record.choiceTextsByIdx.size === 0) {
			localVotedChoicesByNoteId.delete(noteId);
			return incoming;
		}
		record.updatedAt = incoming.updatedAt;
	}
	const nextChoices = resolvePakkiPollChoices(noteId, incoming.poll);
	if (nextChoices === incoming.poll.choices) return incoming;
	return {
		...incoming,
		poll: {
			...incoming.poll,
			choices: nextChoices,
		},
	};
}

const PAKKI_EMPTY_POLL_CHOICES: NonNullable<Misskey.entities.Note['poll']>['choices'] = [];

export function resolvePakkiPollChoices(
	noteId: string,
	poll: Misskey.entities.Note['poll'] | null | undefined,
): NonNullable<Misskey.entities.Note['poll']>['choices'] {
	if (!poll) return PAKKI_EMPTY_POLL_CHOICES;
	const record = localVotedChoicesByNoteId.get(noteId);
	if (!record || record.choiceTextsByIdx.size === 0) return poll.choices;
	let changed = false;
	const next = poll.choices.map((choice, idx) => {
		if (!record.choiceTextsByIdx.has(idx) || choice.isVoted) return choice;
		const expectedText = record.choiceTextsByIdx.get(idx) ?? null;
		if (expectedText !== null && choice.text !== expectedText) return choice;
		changed = true;
		return {
			...choice,
			isVoted: true,
			votes: choice.votes + 1,
		};
	});
	return changed ? next : poll.choices;
}

export function recordPakkiLocalPollVote(
	noteId: string,
	choiceIdx: number,
	choiceText?: string | null,
	expectedEpoch?: number,
): boolean {
	if (!noteId || choiceIdx < 0 || isPakkiNoteDeleted(noteId)) return false;
	if (expectedEpoch !== undefined && getPakkiPollResetEpoch(noteId) !== expectedEpoch) {
		return false;
	}
	const refNote = notesById.get(noteId) ?? rawServerNotesById.get(noteId);
	if (refNote?.poll) {
		const currentChoice = refNote.poll.choices[choiceIdx];
		if (!currentChoice || (choiceText != null && currentChoice.text !== choiceText)) {
			return false;
		}
	}
	const resolvedText = choiceText ?? refNote?.poll?.choices[choiceIdx]?.text ?? null;
	const resolvedUpdatedAt = refNote?.updatedAt ?? null;
	upsertLocalPollVoteRecord(noteId, choiceIdx, resolvedText, resolvedUpdatedAt);

	const applyLocalVote = (current: Misskey.entities.Note): Misskey.entities.Note => {
		if (!current.poll || choiceIdx >= current.poll.choices.length) return current;
		const existing = current.poll.choices[choiceIdx];
		if (!existing || existing.isVoted) return current;
		if (resolvedText !== null && existing.text !== resolvedText) return current;
		const nextChoices = current.poll.choices.map((c, idx) => (
			idx === choiceIdx ? { ...c, votes: c.votes + 1, isVoted: true } : c
		));
		return {
			...current,
			poll: {
				...current.poll,
				choices: nextChoices,
			},
		};
	};
	const rawPrev = rawServerNotesById.get(noteId);
	if (rawPrev?.poll) {
		const rawNext = applyLocalVote(rawPrev);
		if (rawNext !== rawPrev) {
			touchMapEntry(rawServerNotesById, noteId, rawNext);
		}
	}
	patchPakkiNote(noteId, applyLocalVote);
	return true;
}

export function applyNoteUpdatedEvent(event: PakkiNoteUpdatedEvent, myUserId?: string | null): void {
	const notifyEventListeners = () => {
		const scoped = noteEventListenersById.get(event.id);
		if (scoped) {
			for (const fn of [...scoped]) fn(event);
		}
		if (anyNoteEventListeners.size > 0) {
			for (const fn of [...anyNoteEventListeners]) fn(event);
		}
	};

	if (
		(event.type === 'reacted' || event.type === 'unreacted')
		&& Boolean(myUserId)
		&& event.body.userId === myUserId
	) {
		recordPakkiConfirmedNoteReaction(event.id, event.type === 'reacted' ? event.body.reaction : null);
		if (isPakkiNoteReactionPending(event.id, myUserId)) {
			return;
		}
	}
	if (event.type === 'deleted') {
		localVotedChoicesByNoteId.delete(event.id);
		bumpPollResetEpoch(event.id);
		if (event.body?.retracted === true) {
			markPakkiNoteRetracted(event.id);
		} else {
			markPakkiNoteDeleted(event.id);
		}
		notifyEventListeners();
		return;
	}
	const prev = getPakkiNote(event.id);
	if (event.type === 'updated') {
		if (prev?.updatedAt != null && event.body.updatedAt < prev.updatedAt) {
			return;
		}
		const refForPollEdit = prev ?? rawServerNotesById.get(event.id);
		const pollShapeChangedOnEdit = Boolean(
			refForPollEdit?.poll
			&& event.body.poll
			&& (
				refForPollEdit.poll.multiple !== event.body.poll.multiple
				|| refForPollEdit.poll.choices.length !== event.body.poll.choices.length
				|| refForPollEdit.poll.choices.some((c, idx) => c.text !== event.body.poll!.choices[idx]?.text)
			),
		);
		if (event.body.pollVotesReset || pollShapeChangedOnEdit) {
			localVotedChoicesByNoteId.delete(event.id);
			bumpPollResetEpoch(event.id);
		} else {
			const record = localVotedChoicesByNoteId.get(event.id);
			if (record) {
				if (event.body.poll) {
					for (const [idx, expectedText] of [...record.choiceTextsByIdx]) {
						const incomingChoice = event.body.poll.choices[idx];
						if (!incomingChoice || (expectedText !== null && incomingChoice.text !== expectedText)) {
							record.choiceTextsByIdx.delete(idx);
						}
					}
				}
				if (record.choiceTextsByIdx.size === 0) {
					localVotedChoicesByNoteId.delete(event.id);
				} else {
					record.updatedAt = event.body.updatedAt;
				}
			}
		}
		const applyEditedFields = (current: Misskey.entities.Note): Misskey.entities.Note => {
			if (current.updatedAt != null && event.body.updatedAt < current.updatedAt) {
				return current;
			}
			return {
				...current,
				cw: event.body.cw ?? null,
				text: event.body.text === '' ? null : event.body.text,
				updatedAt: event.body.updatedAt,
				...(event.body.visibility != null ? { visibility: event.body.visibility } : {}),
				tags: event.body.tags,
				emojis: event.body.emojis,
				fileIds: event.body.fileIds,
				files: event.body.files,
				...(event.body.poll != null ? {
					poll: mergePakkiEditedNotePoll(current.poll, event.body.poll, event.body.pollVotesReset),
				} : {}),
			};
		};
		const rawPrev = rawServerNotesById.get(event.id);
		if (rawPrev && !isPakkiNoteDeleted(event.id)) {
			const rawNext = applyEditedFields(rawPrev);
			if (rawNext !== rawPrev) {
				touchMapEntry(rawServerNotesById, event.id, rawNext);
			}
		}
		if (prev) {
			patchPakkiNote(event.id, applyEditedFields);
		}
		notifyEventListeners();
		return;
	}

	if (event.type === 'reacted' || event.type === 'unreacted') {
		if (prev) {
			const rawPrev = rawServerNotesById.get(event.id);
			if (rawPrev) {
				touchMapEntry(rawServerNotesById, event.id, updateNoteReaction(rawPrev, {
					...event.body,
					remove: event.type === 'unreacted',
					own: !!myUserId && event.body.userId === myUserId,
				}));
			}
			patchPakkiNote(event.id, (current) => updateNoteReaction(current, {
				...event.body,
				remove: event.type === 'unreacted',
				own: !!myUserId && event.body.userId === myUserId,
			}));
		}
		notifyEventListeners();
		return;
	}

	if (event.type === 'pollVoted') {
		const choiceIdx = event.body.choice;
		const isOwnVote = Boolean(myUserId) && event.body.userId === myUserId;
		if (isOwnVote && choiceIdx >= 0) {
			const refNote = prev ?? rawServerNotesById.get(event.id);
			upsertLocalPollVoteRecord(
				event.id,
				choiceIdx,
				refNote?.poll?.choices[choiceIdx]?.text ?? null,
				refNote?.updatedAt ?? null,
			);
		}
		if (prev?.poll) {
			const applyVote = (current: Misskey.entities.Note): Misskey.entities.Note => {
				if (!current.poll || choiceIdx < 0 || choiceIdx >= current.poll.choices.length) return current;
				const target = current.poll.choices[choiceIdx];
				if (!target || (isOwnVote && target.isVoted)) return current;
				const nextChoices = current.poll.choices.map((c, idx) => (
					idx !== choiceIdx
						? c
						: {
							...c,
							votes: c.votes + 1,
							isVoted: isOwnVote ? true : c.isVoted,
						}
				));
				return {
					...current,
					poll: {
						...current.poll,
						choices: nextChoices,
					},
				};
			};
			const rawPrev = rawServerNotesById.get(event.id);
			if (rawPrev?.poll && !isPakkiNoteDeleted(event.id)) {
				touchMapEntry(rawServerNotesById, event.id, applyVote(rawPrev));
			}
			patchPakkiNote(event.id, applyVote);
		}
		notifyEventListeners();
	}
}

export function clearPakkiEntityStore(): void {
	entityStoreGeneration += 1;
	notesById.clear();
	rawServerNotesById.clear();
	ingestedNotes = new WeakSet();
	usersById.clear();
	deletedNoteIds.clear();
	retractedNoteIds.clear();
	localVotedChoicesByNoteId.clear();
	lastKnownPollByNoteId.clear();
	inFlightPollDetailRefreshes.clear();
	for (const timer of pollDetailRefreshRetryTimers) {
		globalThis.clearTimeout(timer);
	}
	pollDetailRefreshRetryTimers.clear();
	pollResetEpochByNoteId.clear();
	channelMutedById.clear();
	clearPakkiReactionLocks();
	resetPakkiNoteReactionOutbox();
	clearPakkiDecodedImages();
}

setPakkiReactionRemoteSyncHandler((noteId, desired, meta) => {
	patchPakkiNote(noteId, (current) => applyOverlayNoteReaction(current, desired, meta));
});
