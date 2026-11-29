/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CompatStore, StoreEntry, StoreKey } from './store.js';
import type { Json } from './types.js';
import { NativeError } from './native-client.js';

export type StatusStore = Pick<CompatStore, 'get' | 'list' | 'delete'>;
const storeKey = (key: StoreKey): string => JSON.stringify([key.namespace, key.owner, key.key]);

export function collectNoteUserIds(notes: Json[]): { authors: string[]; mentions: string[] } {
	const authors = new Set<string>();
	const mentions = new Set<string>();
	const seen = new Set<string>();
	const visit = (note: unknown, depth: number) => {
		if (!note || typeof note !== 'object' || Array.isArray(note) || depth > 8) return;
		const item = note as Json;
		if (item.isHidden === true || item.isDeleted === true || item.deletedAt != null) return;
		const noteId = typeof item.id === 'string' ? item.id : '';
		if (noteId) {
			if (seen.has(noteId)) return;
			seen.add(noteId);
		}
		if (item.user && typeof item.user === 'object' && typeof item.user.id === 'string' && item.user.id) authors.add(item.user.id);
		if (Array.isArray(item.mentions)) {
			for (const id of item.mentions) if (typeof id === 'string' && id) mentions.add(id);
		}
		if (item.renote) visit(item.renote, depth + 1);
	};
	for (const note of notes) visit(note, 0);
	return { authors: [...authors], mentions: [...mentions] };
}

export function statusStoreKeys(statuses: Json[], userId: string | undefined): { keys: StoreKey[]; authors: string[] } {
	const keys = new Map<string, StoreKey>();
	const authors = new Set<string>();
	const add = (namespace: string, owner: string, key: string) => {
		const lookup = { namespace, owner, key }; keys.set(storeKey(lookup), lookup);
	};
	const collect = (status: Json) => {
		const owner = String(status.account.id);
		authors.add(owner);
		add('status', owner, status.id);
		if (userId) add('reblog', userId, status.id);
		for (const file of status.media_attachments) add('media', owner, file.id);
		if (status.reblog) collect(status.reblog);
		if (status.quote?.quoted_status) collect(status.quote.quoted_status);
	};
	statuses.forEach(collect);
	return { keys: [...keys.values()], authors: [...authors] };
}

export function preloadedStatusStore(store: Pick<CompatStore, 'delete'>, entries: StoreEntry[], filters: Array<{ key: string; value: unknown }>): StatusStore {
	const values = new Map(entries.map(entry => [storeKey(entry), entry.value]));
	return {
		get: async <T>(namespace: string, owner: string, key: string) => values.get(storeKey({ namespace, owner, key })) as T | undefined,
		list: async <T>() => filters as Array<{ key: string; value: T }>,
		delete: async (namespace, owner, key) => {
			values.delete(storeKey({ namespace, owner, key }));
			return store.delete(namespace, owner, key);
		},
	};
}

export async function decorateStatus(store: Pick<CompatStore, 'get'>, status: Json, userId?: string): Promise<Json> {
	const result = { ...status };
	const owner = String(status.account.id);
	const metadata = await store.get<Json>('status', owner, status.id);
	if (metadata) Object.assign(result, { language: metadata.language ?? null, sensitive: status.sensitive || metadata.sensitive === true });
	result.media_attachments = await Promise.all(status.media_attachments.map(async (file: Json) => {
		const media = await store.get<Json>('media', owner, file.id);
		return media?.focus ? { ...file, meta: { ...file.meta, focus: media.focus } } : file;
	}));
	if (status.reblog) result.reblog = await decorateStatus(store, status.reblog, userId);
	if (status.quote?.quoted_status) result.quote = { ...status.quote, quoted_status: await decorateStatus(store, status.quote.quoted_status, userId) };
	return result;
}

type NativeRead = (endpoint: string, body: Json) => Promise<Json>;

export async function liveReblog(store: Pick<CompatStore, 'get' | 'delete'>, userId: string, noteId: string, call: NativeRead): Promise<string | undefined> {
	const hint = await store.get<string>('reblog', userId, noteId);
	if (!hint) return undefined;
	let note: Json;
	try { note = await call('notes/show', { noteId: hint }); } catch (error) {
		if (!(error instanceof NativeError && (error.status === 404 || error.code === 'NO_SUCH_NOTE'))) throw error;
		await store.delete('reblog', userId, noteId);
		return undefined;
	}
	if (note.isHidden !== true && (note.userId ?? note.user?.id) === userId && note.renoteId === noteId && !note.text && !note.cw && !note.replyId && !note.poll && !(note.files?.length || note.fileIds?.length)) return hint;
	await store.delete('reblog', userId, noteId);
	return undefined;
}

export async function hydrateStatus(store: Pick<CompatStore, 'get' | 'delete'>, status: Json, userId: string | undefined, canReadAccount: boolean, call: NativeRead): Promise<Json> {
	const result = { ...status };
	let nativeRenoteState: 'yes' | 'no' | 'unknown' = 'unknown';
	if (userId && canReadAccount) {
		try {
			const state = await call('notes/state', { noteId: status.id });
			result.bookmarked = state.isFavorited === true;
			result.muted = state.isMutedThread === true;
			if (typeof state.myRenoteId === 'string' && state.myRenoteId) nativeRenoteState = 'yes';
			else if (state.myRenoteId === null) nativeRenoteState = 'no';
		} catch (error) {
			if (!(error instanceof NativeError && error.code === 'PERMISSION_DENIED')) throw error;
			delete result.bookmarked;
			delete result.muted;
		}
	} else {
		delete result.bookmarked;
		delete result.muted;
	}
	if (userId) {
		if (nativeRenoteState === 'yes') {
			result.reblogged = true;
		} else if (nativeRenoteState === 'no') {
			if (await store.get('reblog', userId, status.id) !== undefined) await store.delete('reblog', userId, status.id);
			result.reblogged = false;
		} else {
			const reblog = await liveReblog(store, userId, status.id, call);
			if (reblog || status.reblogged === true) result.reblogged = true;
			else delete result.reblogged;
		}
	} else delete result.reblogged;
	let author: Json | undefined;
	try {
		author = await call('users/show', { userId: status.account.id });
	} catch (error) {
		if (!(error instanceof NativeError && (error.status === 404 || error.code === 'NO_SUCH_USER'))) throw error;
	}
	if (Array.isArray(author?.pinnedNoteIds)) result.pinned = author.pinnedNoteIds.includes(status.id);
	else if (Array.isArray(author?.pinnedNotes)) result.pinned = author.pinnedNotes.some((note: Json) => note.id === status.id);
	else delete result.pinned;
	if (status.reblog) result.reblog = await hydrateStatus(store, status.reblog, userId, canReadAccount, call);
	if (status.quote?.quoted_status) result.quote = { ...status.quote, quoted_status: await hydrateStatus(store, status.quote.quoted_status, userId, canReadAccount, call) };
	return result;
}
