/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import type * as Misskey from 'misskey-js';

export type PakkiStoredUser = Misskey.entities.UserLite | Misskey.entities.UserDetailed;

const notesById = new Map<string, Misskey.entities.Note>();
const usersById = new Map<string, PakkiStoredUser>();
const deletedNoteIds = new Set<string>();

const noteListeners = new Map<string, Set<() => void>>();
const userListeners = new Map<string, Set<() => void>>();
const noteDeletedListeners = new Set<(noteId: string) => void>();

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

function ingestSingleUser(user: PakkiStoredUser | null | undefined): void {
	if (!user?.id) return;
	const merged = { ...usersById.get(user.id), ...user };
	usersById.set(user.id, merged);
	notifyUser(user.id);
}

function ingestSingleNote(note: Misskey.entities.Note | null | undefined): Misskey.entities.Note | null {
	if (!note?.id) return null;
	if (note.user) ingestSingleUser(note.user);
	if (note.reply) ingestSingleNote(note.reply);
	if (note.renote) ingestSingleNote(note.renote);
	const merged = { ...notesById.get(note.id), ...note };
	notesById.set(note.id, merged);
	deletedNoteIds.delete(note.id);
	notifyNote(note.id);
	return merged;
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
		ingestSingleNote(note);
	}
}

export function getPakkiNote(noteId: string | null | undefined): Misskey.entities.Note | undefined {
	if (!noteId || deletedNoteIds.has(noteId)) return undefined;
	return notesById.get(noteId);
}

export function getPakkiUser(userId: string | null | undefined): PakkiStoredUser | undefined {
	if (!userId) return undefined;
	return usersById.get(userId);
}

export function isPakkiNoteDeleted(noteId: string): boolean {
	return deletedNoteIds.has(noteId);
}

export function patchPakkiNote(
	noteId: string,
	updater: ((prev: Misskey.entities.Note) => Misskey.entities.Note) | Partial<Misskey.entities.Note>,
): Misskey.entities.Note | null {
	const prev = notesById.get(noteId);
	if (!prev) return null;
	const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
	if (next.user) ingestSingleUser(next.user);
	if (next.reply) ingestSingleNote(next.reply);
	if (next.renote) ingestSingleNote(next.renote);
	notesById.set(noteId, next);
	notifyNote(noteId);
	return next;
}

export function markPakkiNoteDeleted(noteId: string): void {
	deletedNoteIds.add(noteId);
	notesById.delete(noteId);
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

export function usePakkiNote(
	noteId: string | null | undefined,
	fallback?: Misskey.entities.Note,
): Misskey.entities.Note | undefined {
	return useSyncExternalStore(
		(cb) => (noteId ? subscribePakkiNote(noteId, cb) : () => {}),
		() => {
			if (!noteId) return fallback;
			if (deletedNoteIds.has(noteId)) return undefined;
			return notesById.get(noteId) ?? fallback;
		},
		() => (noteId && !deletedNoteIds.has(noteId) ? (notesById.get(noteId) ?? fallback) : fallback),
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

export function clearPakkiEntityStore(): void {
	notesById.clear();
	usersById.clear();
	deletedNoteIds.clear();
}
