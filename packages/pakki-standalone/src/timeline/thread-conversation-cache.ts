/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';

const MAX_CACHE_ENTRIES = 200;

const conversationCache = new Map<string, Misskey.entities.Note[]>();
const inflightRequests = new Map<string, Promise<Misskey.entities.Note[]>>();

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

export async function fetchThreadConversation(noteId: string): Promise<Misskey.entities.Note[]> {
	const cached = conversationCache.get(noteId);
	if (cached) return cached;

	const existing = inflightRequests.get(noteId);
	if (existing) return existing;

	const req = pakkiApi<Misskey.entities.Note[]>('notes/conversation', {
		noteId,
		limit: 100,
	}).then((res) => {
		const ordered = normalizeConversationOrder(res);
		if (conversationCache.size >= MAX_CACHE_ENTRIES) {
			const oldestKey = conversationCache.keys().next().value;
			if (oldestKey !== undefined) {
				conversationCache.delete(oldestKey);
			}
		}
		conversationCache.set(noteId, ordered);
		return ordered;
	}).finally(() => {
		inflightRequests.delete(noteId);
	});

	inflightRequests.set(noteId, req);
	return req;
}

export function getCachedThreadConversation(noteId: string): Misskey.entities.Note[] | null {
	return conversationCache.get(noteId) ?? null;
}

export function invalidateThreadConversationNote(noteId: string): void {
	conversationCache.delete(noteId);
	for (const [key, notes] of conversationCache.entries()) {
		if (notes.some((item) => item.id === noteId)) {
			conversationCache.delete(key);
		}
	}
}

export function clearThreadConversationCache(): void {
	conversationCache.clear();
	inflightRequests.clear();
}
