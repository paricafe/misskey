/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	encodePariWirePayload,
	PARI_WIRE_HEADER,
	PARI_WIRE_VERSION,
} from '@@/js/pari-wire.js';

const mocks = vi.hoisted(() => ({
	account: {
		id: 'me-1',
		token: 'native-token-1',
	},
}));

vi.mock('@@/js/config.js', () => ({
	apiUrl: 'https://pari.example/api',
	host: 'pari.example',
}));

vi.mock('@/i.js', () => ({
	get $i() {
		return mocks.account;
	},
}));

import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';

function makeNoteFixture(id: string) {
	return {
		id,
		createdAt: '2026-12-24T10:00:00.000Z',
		userId: 'u1',
		user: {
			id: 'u1',
			name: 'Alice',
			username: 'alice',
			host: null,
			avatarUrl: 'https://media.example/avatars/u1.webp',
			avatarBlurhash: null,
			avatarDecorations: [],
			isBot: false,
			isCat: false,
			approved: true,
			emojis: { cat: 'https://media.example/emojis/custom_cat_smile.webp' },
			onlineStatus: 'online',
		},
		text: `hello ${id}`,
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

describe('misskeyApi X-Pari-Wire integration', () => {
	const originalFetch = window.fetch;

	afterEach(() => {
		window.fetch = originalFetch;
		vi.restoreAllMocks();
	});

	test('sends X-Pari-Wire on POST, unpacks encoded responses, leaves plain/spoofed/GET untouched', async () => {
		const rawNotes = Array.from({ length: 6 }, (_, i) => makeNoteFixture(`n-${i}`));
		const encoded = encodePariWirePayload(rawNotes);
		expect(encoded.encoded).toBe(true);
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		const spoofed = { __pariWire: 1, u: [], d: { literal: true } };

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
			if (url.endsWith('/meta')) {
				return new Response(JSON.stringify(spoofed), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			}
			return new Response(JSON.stringify({ count: 42 }), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			});
		}) as typeof window.fetch;

		const timelineRes = await misskeyApi('notes/timeline', { limit: 6 });
		expect((calls[0].init?.headers as Record<string, string>)[PARI_WIRE_HEADER]).toBe(PARI_WIRE_VERSION);
		expect(timelineRes).toEqual(rawNotes);

		const spoofedRes = await misskeyApi('meta', {});
		expect((calls[1].init?.headers as Record<string, string>)[PARI_WIRE_HEADER]).toBe(PARI_WIRE_VERSION);
		expect(spoofedRes).toEqual(spoofed);

		const getRes = await misskeyApiGet('get-online-users-count');
		expect(calls[2].init?.headers).toBeUndefined();
		expect(getRes).toEqual({ count: 42 });
	});

	test('rejects malformed X-Pari-Wire responses in misskeyApi', async () => {
		window.fetch = vi.fn(async () => new Response(JSON.stringify({
			__pariWire: 1,
			u: [],
			d: [{ $u: 4 }],
		}), {
			status: 200,
			headers: {
				'Content-Type': 'application/json',
				[PARI_WIRE_HEADER]: PARI_WIRE_VERSION,
			},
		})) as typeof window.fetch;

		await expect(misskeyApi('notes/timeline', { limit: 1 })).rejects.toThrow('Invalid PariWire user reference');
	});
});
