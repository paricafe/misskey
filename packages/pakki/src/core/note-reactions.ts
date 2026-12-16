/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { entities } from 'misskey-js';

export function normalizeReactionKey(raw: string): string {
	return raw.replace(/^:([^:@]+):$/, ':$1@.:');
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
