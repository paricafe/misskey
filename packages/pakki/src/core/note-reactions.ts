/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { normalizeLocalReaction } from '@@/js/emoji-name.js';
import {
	applyOverlayNoteReaction,
	areNoteReactionsEqual,
	canonicalizeNoteReaction,
	createNoteReactionOutbox,
	readStoredCurrentAccountId,
} from '@@/js/note-reaction-outbox.js';
import { onPakkiApiRuntimeReset, pakkiApi } from './api-client.js';
import type { NoteReactionOutboxMeta } from '@@/js/note-reaction-outbox.js';
import type { PersistedIntentRecord } from '@@/js/persistent-intent-outbox.js';
import type { entities } from 'misskey-js';

export function normalizeReactionKey(raw: string): string {
	return normalizeLocalReaction(raw);
}

export function reactionComparisonKey(raw: string): string {
	const stripped = normalizeReactionKey(raw).replace(/@\./g, '');
	return stripped.includes('\u200d') ? stripped : stripped.replace(/\ufe0f/g, '');
}

export function sameReactionKey(a: string | null | undefined, b: string | null | undefined): boolean {
	if (a == null || b == null) return a === b;
	return reactionComparisonKey(a) === reactionComparisonKey(b);
}

function findExistingReactionKey(map: Readonly<Record<string, number>>, raw: string): string {
	if (raw in map) return raw;
	const norm = normalizeReactionKey(raw);
	if (norm in map) return norm;
	const cmp = reactionComparisonKey(raw);
	for (const key of Object.keys(map)) {
		if (reactionComparisonKey(key) === cmp) {
			return key;
		}
	}
	return norm;
}

export type PakkiReactionChange = {
	reaction: string;
	remove: boolean;
	own: boolean;
	userId?: string;
	emoji?: { name: string; url: string } | null;
};

// A fresh server snapshot replaces the aggregate and invalidates the observed per-user choices.
const observed = new WeakMap<entities.Note['reactions'], Map<string, string | null>>();
const inFlightReactionLocks = new Map<string, number>();
let nextReactionLockToken = 0;

export function acquirePakkiReactionLock(noteId: string): number | null {
	if (!noteId || inFlightReactionLocks.has(noteId)) return null;
	const token = ++nextReactionLockToken;
	inFlightReactionLocks.set(noteId, token);
	return token;
}

export function isPakkiReactionLockActive(noteId: string, token: number): boolean {
	return inFlightReactionLocks.get(noteId) === token;
}

export function releasePakkiReactionLock(noteId: string, token: number): void {
	if (inFlightReactionLocks.get(noteId) === token) {
		inFlightReactionLocks.delete(noteId);
	}
}

export function clearPakkiReactionLocks(): void {
	inFlightReactionLocks.clear();
}

const CONFIRMED_REACTION_MAX = 512;
const confirmedReactionsByNoteId = new Map<string, string | null>();
type PakkiReactionSyncListener = (noteId: string, desired: string | null, meta?: NoteReactionOutboxMeta) => void;

let activeAccountIdOverride: string | null = null;
let remoteReactionSyncHandler: PakkiReactionSyncListener | null = null;
const reactionSyncListeners = new Set<PakkiReactionSyncListener>();

function notifyPakkiReactionSync(noteId: string, desired: string | null, meta?: NoteReactionOutboxMeta): void {
	remoteReactionSyncHandler?.(noteId, desired, meta);
	for (const listener of reactionSyncListeners) {
		listener(noteId, desired, meta);
	}
}

function resolvePakkiReactionAccountId(explicit?: string | null): string | null {
	if (typeof explicit === 'string' && explicit.length > 0) {
		activeAccountIdOverride = explicit;
		return explicit;
	}
	return readStoredCurrentAccountId() ?? activeAccountIdOverride;
}

export function setPakkiReactionRemoteSyncHandler(
	handler: PakkiReactionSyncListener | null,
): void {
	remoteReactionSyncHandler = handler;
}

export function subscribePakkiReactionSync(listener: PakkiReactionSyncListener): () => void {
	reactionSyncListeners.add(listener);
	return () => {
		reactionSyncListeners.delete(listener);
	};
}

export function recordPakkiConfirmedNoteReaction(noteId: string, reaction: string | null | undefined): void {
	if (!noteId) return;
	const normalized = canonicalizeNoteReaction(reaction);
	if (confirmedReactionsByNoteId.has(noteId)) {
		confirmedReactionsByNoteId.delete(noteId);
	} else if (confirmedReactionsByNoteId.size >= CONFIRMED_REACTION_MAX) {
		const oldest = confirmedReactionsByNoteId.keys().next().value;
		if (oldest !== undefined) confirmedReactionsByNoteId.delete(oldest);
	}
	confirmedReactionsByNoteId.set(noteId, normalized);
}

const pakkiNoteReactionOutbox = createNoteReactionOutbox({
	getAccountId: () => resolvePakkiReactionAccountId(),
	sendCreate: async ({ accountId, noteId, reaction, idempotencyKey, timeoutMs, keepalive }) => {
		await pakkiApi('notes/reactions/create', { noteId, reaction }, undefined, undefined, {
			idempotencyKey,
			timeoutMs,
			keepalive,
			expectedAccountId: accountId,
		});
	},
	sendDelete: async ({ accountId, noteId, idempotencyKey, timeoutMs, keepalive }) => {
		await pakkiApi('notes/reactions/delete', { noteId }, undefined, undefined, {
			idempotencyKey,
			timeoutMs,
			keepalive,
			expectedAccountId: accountId,
		});
	},
	onSettled: ({ noteId, outcome, desired }) => {
		if (outcome === 'converged') {
			recordPakkiConfirmedNoteReaction(noteId, desired);
			return;
		}
		if (outcome === 'terminal') {
			const confirmed = confirmedReactionsByNoteId.get(noteId) ?? null;
			notifyPakkiReactionSync(noteId, confirmed, undefined);
		}
	},
	onRemoteUpdate: ({ noteId, desired, hasEntry, meta }) => {
		if (hasEntry) {
			notifyPakkiReactionSync(noteId, desired, meta);
			return;
		}
		const confirmed = confirmedReactionsByNoteId.get(noteId) ?? null;
		notifyPakkiReactionSync(noteId, confirmed, undefined);
	},
});

export function getPendingPakkiNoteReaction(
	noteId: string,
	accountId?: string | null,
): PersistedIntentRecord<string | null, NoteReactionOutboxMeta> | undefined {
	if (!noteId) return undefined;
	return pakkiNoteReactionOutbox.getPending(noteId, resolvePakkiReactionAccountId(accountId));
}

export function isPakkiNoteReactionPending(noteId: string, accountId?: string | null): boolean {
	if (!noteId) return false;
	return pakkiNoteReactionOutbox.isPending(noteId, resolvePakkiReactionAccountId(accountId));
}

export function overlayPendingPakkiNoteReaction(
	note: entities.Note,
	accountId?: string | null,
): entities.Note {
	const pending = getPendingPakkiNoteReaction(note.id, accountId);
	return pending ? applyOverlayNoteReaction(note, pending.desired, pending.meta) : note;
}

export function dropPakkiNoteReactionOutboxTarget(noteId: string, accountId?: string | null): void {
	if (!noteId) return;
	confirmedReactionsByNoteId.delete(noteId);
	pakkiNoteReactionOutbox.dropTarget(noteId, resolvePakkiReactionAccountId(accountId));
}

export function resetPakkiNoteReactionOutbox(accountId?: string | null): void {
	const resolved = resolvePakkiReactionAccountId(accountId);
	if (resolved) {
		pakkiNoteReactionOutbox.clearAccount(resolved);
	}
	activeAccountIdOverride = null;
	confirmedReactionsByNoteId.clear();
}

onPakkiApiRuntimeReset(() => {
	resetPakkiNoteReactionOutbox();
});

export function enqueuePakkiNoteReaction(params: {
	noteId: string;
	previousReaction: string | null | undefined;
	nextReaction: string | null;
	emoji?: { name: string; url: string };
	accountId?: string | null;
}): void {
	if (!params.noteId) return;
	const accountId = resolvePakkiReactionAccountId(params.accountId);
	if (!accountId) return;

	const prevCanonical = canonicalizeNoteReaction(params.previousReaction);
	const nextCanonical = canonicalizeNoteReaction(params.nextReaction);
	if (areNoteReactionsEqual(prevCanonical, nextCanonical)) return;

	const knownConfirmed = confirmedReactionsByNoteId.get(params.noteId);
	const currentConfirmed = knownConfirmed !== undefined
		? knownConfirmed
		: prevCanonical;
	if (knownConfirmed === undefined) {
		recordPakkiConfirmedNoteReaction(params.noteId, prevCanonical);
	}

	pakkiNoteReactionOutbox.enqueue({
		targetKey: params.noteId,
		currentConfirmed,
		desired: params.nextReaction,
		meta: {
			...(params.nextReaction != null ? { wireReaction: params.nextReaction } : {}),
			...(params.emoji ? { emoji: params.emoji } : {}),
		},
		accountId,
	});
}

export function reactionTotal(note: entities.Note): number {
	return Object.values(note.reactions ?? {}).reduce((sum, count) => sum + count, 0) || note.reactionCount || 0;
}

export function updateNoteReaction(note: entities.Note, change: PakkiReactionChange): entities.Note {
	const { reaction, remove, own, userId, emoji } = change;
	if (!reaction) return note;
	const users = observed.get(note.reactions);
	const previous = own ? note.myReaction ?? null : userId ? users?.get(userId) : undefined;
	const next = remove ? null : findExistingReactionKey(note.reactions, reaction);
	const withEmoji = emoji?.name && emoji.url && note.reactionEmojis?.[emoji.name] !== emoji.url
		? { ...note, reactionEmojis: { ...note.reactionEmojis, [emoji.name]: emoji.url } }
		: note;
	if (sameReactionKey(previous, next) || (remove && previous && !sameReactionKey(previous, reaction))) return withEmoji;

	const reactions = { ...note.reactions };
	const old = previous ?? (remove ? reaction : null);
	if (old) {
		const key = findExistingReactionKey(reactions, old);
		if (reactions[key] > 1) reactions[key]--;
		else if (reactions[key]) delete reactions[key];
		else if (remove && !own) return withEmoji;
	}
	if (next) reactions[next] = (reactions[next] ?? 0) + 1;

	const delta = remove ? -1 : previous ? 0 : 1;
	const choices = !own && userId ? new Map(users).set(userId, next) : users;
	if (choices) observed.set(reactions, choices);
	return {
		...withEmoji,
		reactions,
		myReaction: own ? next : note.myReaction,
		reactionCount: Math.max(0, reactionTotal(note) + delta),
	};
}
