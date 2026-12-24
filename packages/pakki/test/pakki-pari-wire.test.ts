/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	encodePariWirePayload,
	PARI_WIRE_HEADER,
	PARI_WIRE_VERSION,
} from '@@/js/pari-wire.js';
import { pakkiApi, pakkiApiGet } from '@/runtime/api.js';
import { clearPakkiEntityStore, getPakkiNote, getPakkiUser } from '@/core/entity-store.js';
import { setAccount } from '@/runtime/session.js';

function makePakkiNoteFixture(id: string) {
	return {
		id,
		createdAt: '2026-12-24T10:00:00.000Z',
		userId: 'u-wire-1',
		user: {
			id: 'u-wire-1',
			name: 'Alice Wire',
			username: 'alice_wire',
			host: null,
			avatarUrl: 'https://media.example/avatars/u-wire-1.webp',
			avatarBlurhash: null,
			avatarDecorations: [],
			isBot: false,
			isCat: false,
			approved: true,
			emojis: { cat: 'https://media.example/emojis/custom_cat_smile.webp' },
			onlineStatus: 'online',
		},
		text: `wire note ${id}`,
		cw: null,
		visibility: 'public',
		localOnly: false,
		renoteCount: 0,
		repliesCount: 0,
		reactions: {},
		reactionEmojis: {},
		emojis: { cat: 'https://media.example/emojis/custom_cat_smile.webp' },
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
	};
}

describe('pakkiApi X-Pari-Wire integration', () => {
	const originalFetch = window.fetch;

	beforeEach(() => {
		clearPakkiEntityStore();
		setAccount(null);
		window.localStorage.clear();
	});

	afterEach(() => {
		window.fetch = originalFetch;
		vi.restoreAllMocks();
	});

	it('sends X-Pari-Wire on POST, unpacks before autoIngestValue, and omits header on GET', async () => {
		const rawNotes = Array.from({ length: 6 }, (_, i) => makePakkiNoteFixture(`pw-${i}`));
		const encoded = encodePariWirePayload(rawNotes);
		expect(encoded.encoded).toBe(true);
		const calls: Array<{ url: string; init?: RequestInit }> = [];

		window.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			calls.push({ url, init });
			if (url.endsWith('/notes/timeline')) {
				return new Response(JSON.stringify(encoded.body), {
					status: 200,
					headers: {
						'Content-Type': 'application/json',
						[PARI_WIRE_HEADER]: PARI_WIRE_VERSION,
					},
				});
			}
			return new Response(JSON.stringify({ count: 7 }), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			});
		}) as typeof window.fetch;

		const notes = await pakkiApi<typeof rawNotes>('notes/timeline', { limit: 6 });
		expect((calls[0].init?.headers as Record<string, string>)[PARI_WIRE_HEADER]).toBe(PARI_WIRE_VERSION);
		expect(notes).toEqual(rawNotes);
		expect(getPakkiNote('pw-0')?.user?.username).toBe('alice_wire');
		expect(getPakkiUser('u-wire-1')?.name).toBe('Alice Wire');

		const countRes = await pakkiApiGet<{ count: number }>('get-online-users-count');
		expect(calls[1].init?.headers).toBeUndefined();
		expect(countRes).toEqual({ count: 7 });
	});

	it('throws INVALID_WIRE_PAYLOAD when an encoded response is malformed', async () => {
		window.fetch = vi.fn(async () => new Response(JSON.stringify({
			__pariWire: 1,
			u: [],
			d: [{ $u: 9 }],
		}), {
			status: 200,
			headers: {
				'Content-Type': 'application/json',
				[PARI_WIRE_HEADER]: PARI_WIRE_VERSION,
			},
		})) as typeof window.fetch;

		await expect(pakkiApi('notes/timeline', { limit: 1 })).rejects.toMatchObject({
			code: 'INVALID_WIRE_PAYLOAD',
		});
	});

	it('unpacks X-Pari-Wire responses even when deferIngest is enabled', async () => {
		const rawNotes = Array.from({ length: 6 }, (_, i) => makePakkiNoteFixture(`pw-defer-${i}`));
		const encoded = encodePariWirePayload(rawNotes);
		expect(encoded.encoded).toBe(true);
		window.fetch = vi.fn(async () => new Response(JSON.stringify(encoded.body), {
			status: 200,
			headers: {
				'Content-Type': 'application/json',
				[PARI_WIRE_HEADER]: PARI_WIRE_VERSION,
			},
		})) as typeof window.fetch;

		const notes = await pakkiApi<typeof rawNotes>('notes/timeline', { limit: 6 }, undefined, undefined, { deferIngest: true });
		expect(notes).toEqual(rawNotes);
		expect(getPakkiNote('pw-defer-0')).toBeUndefined();
	});
});
