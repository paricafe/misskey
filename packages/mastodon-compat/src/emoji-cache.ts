/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { NativeClient } from './native-client.js';
import type { Json, NativeRequestContext } from './types.js';

const EMOJI_CACHE_TTL_MS = 5 * 60 * 1000;
const SHORTCODE_TEST_RE = /:[a-zA-Z0-9_+-]+:/u;
export const SHORTCODE_SCAN_RE = /:([a-zA-Z0-9_+-]+):/gu;

function object(value: unknown): value is Json {
	return value != null && typeof value === 'object' && !Array.isArray(value);
}

function safeEmojiUrl(value: unknown, publicOrigin: string): string | null {
	if (typeof value !== 'string' || value === '' || /[\u0000-\u001f\u007f]/u.test(value)) return null;
	try {
		const parsed = new URL(value, publicOrigin);
		return ['https:', 'http:'].includes(parsed.protocol) && parsed.username === '' && parsed.password === '' ? parsed.toString() : null;
	} catch {
		return null;
	}
}

export function hasEmojiShortcode(value: unknown): boolean {
	return typeof value === 'string' && SHORTCODE_TEST_RE.test(value);
}

export function userHasLocalEmojiCandidate(user: unknown): boolean {
	if (!object(user) || (typeof user.host === 'string' && user.host !== '')) return false;
	if (hasEmojiShortcode(user.name) || hasEmojiShortcode(user.description)) return true;
	return Array.isArray(user.fields) && user.fields.some(field => object(field) && (hasEmojiShortcode(field.name) || hasEmojiShortcode(field.value)));
}

export function noteHasLocalEmojiCandidate(note: unknown, depth = 0): boolean {
	if (!object(note) || depth > 8) return false;
	const localAuthor = !object(note.user) || typeof note.user.host !== 'string' || note.user.host === '';
	if (localAuthor) {
		if (hasEmojiShortcode(note.text) || hasEmojiShortcode(note.cw)) return true;
		if (object(note.poll) && Array.isArray(note.poll.choices) && note.poll.choices.some(choice => object(choice) && hasEmojiShortcode(choice.text))) return true;
		if (userHasLocalEmojiCandidate(note.user)) return true;
	}
	return note.renote ? noteHasLocalEmojiCandidate(note.renote, depth + 1) : false;
}

export class LocalEmojiCache {
	private readonly publicOrigin: string;
	private cached?: { expiresAt: number; map: ReadonlyMap<string, Json> };
	private inFlight?: Promise<ReadonlyMap<string, Json>>;

	constructor(
		private readonly native: Pick<NativeClient, 'call'>,
		publicUrl: string,
		private readonly ttlMs = EMOJI_CACHE_TTL_MS,
		private readonly now = () => Date.now(),
	) {
		this.publicOrigin = new URL(publicUrl).origin;
	}

	async get(context?: NativeRequestContext): Promise<ReadonlyMap<string, Json>> {
		if (this.cached && this.now() < this.cached.expiresAt) return this.cached.map;
		if (this.inFlight) return this.inFlight;
		let promise: Promise<ReadonlyMap<string, Json>> | undefined;
		promise = (async (): Promise<ReadonlyMap<string, Json>> => {
			try {
				const response = await this.native.call<Json>('emojis', {}, undefined, context);
				const map = new Map<string, Json>();
				const items = Array.isArray(response?.emojis) ? response.emojis : [];
				for (const item of items) {
					if (!object(item) || typeof item.name !== 'string' || !item.name) continue;
					const url = safeEmojiUrl(item.url, this.publicOrigin);
					if (!url) continue;
					map.set(item.name, {
						shortcode: item.name,
						url,
						static_url: url,
						visible_in_picker: true,
						...(typeof item.category === 'string' && item.category ? { category: item.category } : {}),
					});
				}
				this.cached = { expiresAt: this.now() + this.ttlMs, map };
				return map;
			} catch {
				return this.cached?.map ?? new Map<string, Json>();
			} finally {
				if (this.inFlight === promise) this.inFlight = undefined;
			}
		})();
		this.inFlight = promise;
		return promise;
	}

	async forUsers(users: unknown[], context?: NativeRequestContext): Promise<ReadonlyMap<string, Json> | undefined> {
		return users.some(user => userHasLocalEmojiCandidate(user)) ? this.get(context) : undefined;
	}

	async forNotes(notes: unknown[], users?: Iterable<Json>, context?: NativeRequestContext): Promise<ReadonlyMap<string, Json> | undefined> {
		if (notes.some(note => noteHasLocalEmojiCandidate(note))) return this.get(context);
		if (users) {
			for (const user of users) {
				if (userHasLocalEmojiCandidate(user)) return this.get(context);
			}
		}
		return undefined;
	}
}
