/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import type * as Misskey from 'misskey-js';

export type PakkiNoteUpdatedEvent =
	| { id: string; type: 'reacted'; body: { reaction: string; emoji?: { name: string; url: string } | null; userId: string } }
	| { id: string; type: 'unreacted'; body: { reaction: string; userId: string } }
	| { id: string; type: 'deleted'; body: { deletedAt?: string } }
	| { id: string; type: 'pollVoted'; body: { choice: number; userId: string } };

const notesById = new Map<string, Misskey.entities.Note>();
const usersById = new Map<string, Misskey.entities.UserLite>();
const deletedNoteIds = new Set<string>();

const noteListeners = new Map<string, Set<() => void>>();
const userListeners = new Map<string, Set<() => void>>();
const deleteListeners = new Set<(noteId: string) => void>();
const unrenoteListeners = new Set<(targetNoteId: string, userId: string) => void>();

function notifyNote(noteId: string): void {
	const set = noteListeners.get(noteId);
	if (!set) return;
	for (const fn of set) fn();
}

function notifyUser(userId: string): void {
	const set = userListeners.get(userId);
	if (!set) return;
	for (const fn of set) fn();
}

export function ingestUser(user: Misskey.entities.UserLite | null | undefined): void {
	if (!user || !user.id) return;
	usersById.set(user.id, { ...usersById.get(user.id), ...user });
	notifyUser(user.id);
}

export function ingestNote(note: Misskey.entities.Note | null | undefined): Misskey.entities.Note | null {
	if (!note || !note.id) return null;
	if (note.user) ingestUser(note.user);
	if (note.reply) ingestNote(note.reply);
	if (note.renote) ingestNote(note.renote);
	const merged = { ...notesById.get(note.id), ...note };
	notesById.set(note.id, merged);
	deletedNoteIds.delete(note.id);
	notifyNote(note.id);
	return merged;
}

export function ingestNotes(notes: readonly Misskey.entities.Note[] | null | undefined): void {
	if (!Array.isArray(notes)) return;
	for (const note of notes) {
		ingestNote(note);
	}
}

export function getNoteEntity(noteId: string | null | undefined): Misskey.entities.Note | undefined {
	if (!noteId) return undefined;
	return notesById.get(noteId);
}

export function getUserEntity(userId: string | null | undefined): Misskey.entities.UserLite | undefined {
	if (!userId) return undefined;
	return usersById.get(userId);
}

export function isNoteDeleted(noteId: string): boolean {
	return deletedNoteIds.has(noteId);
}

export function markNoteDeleted(noteId: string): void {
	applyNoteUpdatedEvent({ id: noteId, type: 'deleted', body: {} });
}

export function markNoteUnrenoted(targetNoteId: string, userId: string): void {
	for (const fn of unrenoteListeners) fn(targetNoteId, userId);
}

export function adjustNoteRenoteCount(noteId: string, delta: number): Misskey.entities.Note | null {
	return updateNoteEntity(noteId, (prev) => ({
		...prev,
		renoteCount: Math.max(0, (prev.renoteCount ?? 0) + delta),
	}));
}

export function updateNoteEntity(
	noteId: string,
	updater: (prev: Misskey.entities.Note) => Misskey.entities.Note,
): Misskey.entities.Note | null {
	const prev = notesById.get(noteId);
	if (!prev) return null;
	const next = updater(prev);
	notesById.set(noteId, next);
	notifyNote(noteId);
	return next;
}

const anyNoteEventListeners = new Set<(event: PakkiNoteUpdatedEvent) => void>();

export function subscribeNoteEvents(listener: (event: PakkiNoteUpdatedEvent) => void): () => void {
	anyNoteEventListeners.add(listener);
	return () => anyNoteEventListeners.delete(listener);
}

export function applyNoteUpdatedEvent(event: PakkiNoteUpdatedEvent, myUserId?: string | null): void {
	for (const fn of anyNoteEventListeners) fn(event);
	if (event.type === 'deleted') {
		deletedNoteIds.add(event.id);
		notesById.delete(event.id);
		notifyNote(event.id);
		for (const fn of deleteListeners) fn(event.id);
		return;
	}

	const prev = notesById.get(event.id);
	if (!prev) return;

	if (event.type === 'reacted') {
		const { reaction, emoji, userId } = event.body;
		const nextReactions = { ...(prev.reactions ?? {}) };
		nextReactions[reaction] = (nextReactions[reaction] ?? 0) + 1;
		const prevReactionCount = typeof prev.reactionCount === 'number'
			? prev.reactionCount
			: Object.values(prev.reactions ?? {}).reduce((sum, count) => sum + count, 0);
		let nextEmojis = prev.reactionEmojis;
		if (emoji?.name && emoji?.url) {
			nextEmojis = { ...(prev.reactionEmojis ?? {}), [emoji.name]: emoji.url };
		}
		notesById.set(event.id, {
			...prev,
			reactions: nextReactions,
			reactionCount: prevReactionCount + 1,
			reactionEmojis: nextEmojis,
			myReaction: myUserId && userId === myUserId ? reaction : prev.myReaction,
		});
		notifyNote(event.id);
		return;
	}

	if (event.type === 'unreacted') {
		const { reaction, userId } = event.body;
		const nextReactions = { ...(prev.reactions ?? {}) };
		const nextCount = (nextReactions[reaction] ?? 0) - 1;
		if (nextCount > 0) {
			nextReactions[reaction] = nextCount;
		} else {
			delete nextReactions[reaction];
		}
		const prevReactionCount = typeof prev.reactionCount === 'number'
			? prev.reactionCount
			: Object.values(prev.reactions ?? {}).reduce((sum, count) => sum + count, 0);
		notesById.set(event.id, {
			...prev,
			reactions: nextReactions,
			reactionCount: Math.max(0, prevReactionCount - 1),
			myReaction: myUserId && userId === myUserId && prev.myReaction === reaction ? null : prev.myReaction,
		});
		notifyNote(event.id);
		return;
	}

	if (event.type === 'pollVoted' && prev.poll) {
		const choiceIdx = event.body.choice;
		const nextChoices = prev.poll.choices.map((c, idx) => {
			if (idx !== choiceIdx) return c;
			return {
				...c,
				votes: c.votes + 1,
				isVoted: myUserId && event.body.userId === myUserId ? true : c.isVoted,
			};
		});
		notesById.set(event.id, {
			...prev,
			poll: {
				...prev.poll,
				choices: nextChoices,
			},
		});
		notifyNote(event.id);
	}
}

export function subscribeNoteEntity(noteId: string, listener: () => void): () => void {
	let set = noteListeners.get(noteId);
	if (!set) {
		set = new Set();
		noteListeners.set(noteId, set);
	}
	set.add(listener);
	return () => {
		set?.delete(listener);
		if (set && set.size === 0) noteListeners.delete(noteId);
	};
}

export function subscribeUserEntity(userId: string, listener: () => void): () => void {
	let set = userListeners.get(userId);
	if (!set) {
		set = new Set();
		userListeners.set(userId, set);
	}
	set.add(listener);
	return () => {
		set?.delete(listener);
		if (set && set.size === 0) userListeners.delete(userId);
	};
}

export function subscribeNoteDeleted(listener: (noteId: string) => void): () => void {
	deleteListeners.add(listener);
	return () => deleteListeners.delete(listener);
}

export function subscribeNoteUnrenoted(listener: (targetNoteId: string, userId: string) => void): () => void {
	unrenoteListeners.add(listener);
	return () => unrenoteListeners.delete(listener);
}

export function useNoteEntity(noteId: string | null | undefined, fallback?: Misskey.entities.Note): Misskey.entities.Note | undefined {
	return useSyncExternalStore(
		(cb) => (noteId ? subscribeNoteEntity(noteId, cb) : () => {}),
		() => (noteId ? (notesById.get(noteId) ?? fallback) : fallback),
		() => (noteId ? (notesById.get(noteId) ?? fallback) : fallback),
	);
}

export function useUserEntity(userId: string | null | undefined, fallback?: Misskey.entities.UserLite): Misskey.entities.UserLite | undefined {
	return useSyncExternalStore(
		(cb) => (userId ? subscribeUserEntity(userId, cb) : () => {}),
		() => (userId ? (usersById.get(userId) ?? fallback) : fallback),
		() => (userId ? (usersById.get(userId) ?? fallback) : fallback),
	);
}

export function clearEntityStore(): void {
	notesById.clear();
	usersById.clear();
	deletedNoteIds.clear();
}
