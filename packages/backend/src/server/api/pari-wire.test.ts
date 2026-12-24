/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ApiCallService } from './ApiCallService.js';
import { ApiServerService } from './ApiServerService.js';
import { ApiError } from './error.js';
import {
	encodePariWirePayload,
	PARI_WIRE_HEADER,
	PARI_WIRE_VERSION,
	unpackPariWirePayload,
} from './pari-wire.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sharedWirePath = path.resolve(__dirname, '../../../../frontend-shared/js/pari-wire.ts');
const backendWirePath = path.resolve(__dirname, './pari-wire.ts');

function makeUserLite(id: string, username: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id,
		name: `User ${username}`,
		username,
		host: id.endsWith('r') ? 'remote.example' : null,
		avatarUrl: `https://media.example/avatars/${id}.webp`,
		avatarBlurhash: 'eGF5?b~q00M{',
		avatarDecorations: [
			{ id: `dec-${id}`, url: `https://media.example/decorations/${id}.png`, angle: 0 },
		],
		isBot: false,
		isCat: true,
		requireSigninToViewContents: undefined,
		makeNotesFollowersOnlyBefore: undefined,
		makeNotesHiddenBefore: undefined,
		approved: true,
		instance: id.endsWith('r')
			? {
				name: 'Remote Example',
				softwareName: 'misskey',
				softwareVersion: '2026.12',
				iconUrl: 'https://remote.example/icon.png',
				faviconUrl: 'https://remote.example/favicon.ico',
				themeColor: '#86b300',
			}
			: undefined,
		emojis: {
			cat: 'https://media.example/emojis/custom_cat_smile.webp',
			sparkle: 'https://media.example/emojis/custom_sparkle_star.webp',
		},
		onlineStatus: 'online',
		badgeRoles: [
			{ name: 'Member', iconUrl: 'https://media.example/badges/member.png', displayOrder: 1 },
		],
		...overrides,
	};
}

function makeNote(
	id: string,
	user: Record<string, unknown>,
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		id,
		createdAt: '2026-12-24T10:00:00.000Z',
		userId: user.id as string,
		user,
		text: `Note content ${id} :custom_cat_smile:`,
		cw: null,
		visibility: 'public',
		localOnly: false,
		renoteCount: 2,
		repliesCount: 1,
		reactions: { ':like@.:': 3, ':cat@.:': 2 },
		reactionEmojis: {
			'like@.': 'https://media.example/emojis/reaction_like_heart.webp',
			'cat@.': 'https://media.example/emojis/custom_cat_smile.webp',
		},
		emojis: {
			custom_cat_smile: 'https://media.example/emojis/custom_cat_smile.webp',
			custom_sparkle_star: 'https://media.example/emojis/custom_sparkle_star.webp',
		},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
		...overrides,
	};
}

function makeTimelinePayload(): Record<string, unknown>[] {
	const authors = [
		makeUserLite('u1', 'alice'),
		makeUserLite('u2r', 'bob'),
		makeUserLite('u3', 'carol'),
		makeUserLite('u4r', 'dave'),
	];
	const notes: Record<string, unknown>[] = [];
	for (let i = 0; i < 30; i++) {
		const author = authors[i % authors.length];
		const renoteTarget = i % 3 === 0
			? makeNote(`rn-${i}`, authors[(i + 1) % authors.length], { text: `Quoted ${i}` })
			: undefined;
		const replyTarget = i % 5 === 0
			? makeNote(`rp-${i}`, authors[(i + 2) % authors.length], { text: `Parent ${i}` })
			: undefined;
		notes.push(makeNote(`n-${String(i).padStart(2, '0')}`, author, {
			...(renoteTarget ? { renoteId: renoteTarget.id, renote: renoteTarget } : {}),
			...(replyTarget ? { replyId: replyTarget.id, reply: replyTarget } : {}),
		}));
	}
	return notes;
}

function wireRoundTrip<T>(raw: T): { encoded: true; decoded: T; wireJson: string; rawJson: string } {
	const rawJson = JSON.stringify(raw);
	const encoded = encodePariWirePayload(raw);
	expect(encoded.encoded).toBe(true);
	if (!encoded.encoded) throw new Error('Expected encoded wire payload');
	const wireJson = JSON.stringify(encoded.body);
	const parsed = JSON.parse(wireJson) as unknown;
	const decoded = unpackPariWirePayload<T>(parsed, PARI_WIRE_VERSION);
	return { encoded: true, decoded, wireJson, rawJson };
}

describe('pari-wire codec', () => {
	test('keeps backend and frontend-shared implementations byte-identical', () => {
		const backendSrc = fs.readFileSync(backendWirePath, 'utf8');
		const sharedSrc = fs.readFileSync(sharedWirePath, 'utf8');
		expect(backendSrc).toBe(sharedSrc);
	});

	test('round-trips a 30-note timeline and notes/detail payload losslessly', () => {
		const timeline = makeTimelinePayload();
		const timelineRes = wireRoundTrip(timeline);
		expect(timelineRes.decoded).toEqual(JSON.parse(timelineRes.rawJson));
		expect(Buffer.byteLength(timelineRes.wireJson)).toBeLessThan(Buffer.byteLength(timelineRes.rawJson));

		const alice = makeUserLite('u1', 'alice');
		const bob = makeUserLite('u2r', 'bob');
		const detail = {
			note: makeNote('root-note', alice),
			conversation: [makeNote('anc-1', bob), makeNote('anc-2', alice)],
			children: Array.from({ length: 12 }, (_, i) => makeNote(`child-${i}`, i % 2 === 0 ? bob : alice)),
			childrenPreviews: {
				'child-0': [makeNote('prev-0', alice)],
				'child-1': [makeNote('prev-1', bob)],
			},
			hasChildrenNoteIds: ['child-0', 'child-1'],
			clips: [],
			state: { myRenoteId: null },
		};
		const detailRes = wireRoundTrip(detail);
		expect(detailRes.decoded).toEqual(JSON.parse(detailRes.rawJson));
	});

	test('preserves UserDetailed fields while deduplicating UserLite in pinnedNotes', () => {
		const lite = makeUserLite('u1', 'alice');
		const detailed = {
			...lite,
			description: 'Full profile bio',
			followersCount: 123,
			followingCount: 45,
			fields: [{ name: 'Site', value: 'https://alice.example' }],
			pinnedNotes: [
				makeNote('pin-1', lite),
				makeNote('pin-2', lite),
				makeNote('pin-3', lite),
			],
		};
		const res = wireRoundTrip(detailed);
		expect(res.decoded).toEqual(JSON.parse(res.rawJson));
		expect((res.decoded as Record<string, unknown>).followersCount).toBe(123);
		expect((res.decoded as Record<string, unknown>).description).toBe('Full profile bio');
	});

	test('allocates distinct user dictionary slots for same user.id with differing snapshots', () => {
		const onlineAlice = makeUserLite('u1', 'alice', { onlineStatus: 'online' });
		const offlineAlice = makeUserLite('u1', 'alice', {
			onlineStatus: 'offline',
			emojis: { alt: 'https://media.example/emojis/custom_alt_wave.webp' },
		});
		const payload = [
			makeNote('n1', onlineAlice),
			makeNote('n2', onlineAlice),
			makeNote('n3', offlineAlice),
			makeNote('n4', offlineAlice),
		];
		const encoded = encodePariWirePayload(payload);
		expect(encoded.encoded).toBe(true);
		if (!encoded.encoded) return;
		expect(encoded.body.u).toHaveLength(2);
		const decoded = unpackPariWirePayload<typeof payload>(JSON.parse(JSON.stringify(encoded.body)), PARI_WIRE_VERSION);
		expect(decoded).toEqual(JSON.parse(JSON.stringify(payload)));
	});

	test('handles awaitAll undefined own keys and literal reserved keys bijectively without prototype pollution', () => {
		const protoObj = Object.defineProperty({}, '__proto__', {
			value: { polluted: true },
			writable: true,
			enumerable: true,
			configurable: true,
		});
		const alice = makeUserLite('u1', 'alice');
		const payload = [
			makeNote('n1', alice, {
				literalU: { $u: 0 },
				literalUWithUndef: { $u: 0, extra: undefined },
				literalE: { $e: { a: 0 } },
				literalEsc: { $esc: { $u: 1 } },
				literalUNestedUser: { $u: alice },
				fakeEmojis: { emojis: { count: 0 } },
				shortEmojiMap: { $u: 'short' },
				protoHolder: protoObj,
			}),
			makeNote('n2', { ...alice, extraUndef: undefined }),
			makeNote('n3', alice),
		];
		const res = wireRoundTrip(payload);
		expect(res.decoded).toEqual(JSON.parse(res.rawJson));
		const decodedFirst = (res.decoded as Array<Record<string, unknown>>)[0];
		expect(decodedFirst.literalU).toEqual({ $u: 0 });
		expect(decodedFirst.literalUWithUndef).toEqual({ $u: 0 });
		expect(decodedFirst.literalE).toEqual({ $e: { a: 0 } });
		expect(decodedFirst.literalEsc).toEqual({ $esc: { $u: 1 } });
		expect(decodedFirst.literalUNestedUser).toEqual({ $u: JSON.parse(JSON.stringify(alice)) });
		expect(decodedFirst.fakeEmojis).toEqual({ emojis: { count: 0 } });
		expect(Object.prototype.hasOwnProperty.call(decodedFirst.protoHolder, '__proto__')).toBe(true);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	test('requires both X-Pari-Wire header and valid envelope shape before unpacking', () => {
		const spoofed = { __pariWire: 1, u: [], d: { ok: true } };
		expect(unpackPariWirePayload(spoofed, null)).toBe(spoofed);
		expect(unpackPariWirePayload(spoofed, '2')).toBe(spoofed);
		expect(unpackPariWirePayload(spoofed, PARI_WIRE_VERSION)).toEqual({ ok: true });
	});

	test('isolates decoded UserLite and emoji map mutations across repeated references', () => {
		const alice = makeUserLite('u1', 'alice');
		const payload = [makeNote('n1', alice), makeNote('n2', alice), makeNote('n3', alice)];
		const { decoded } = wireRoundTrip(payload);
		const notes = decoded as Array<{
			user: {
				name: string;
				emojis: Record<string, string>;
				avatarDecorations: Array<{ url: string }>;
				badgeRoles: Array<{ name: string }>;
			};
			reactionEmojis: Record<string, string>;
		}>;
		notes[0].user.name = 'Mutated';
		notes[0].user.emojis.cat = 'https://evil.example/mutated.png';
		notes[0].user.avatarDecorations[0].url = 'https://evil.example/dec.png';
		notes[0].user.badgeRoles[0].name = 'Changed';
		notes[0].reactionEmojis['like@.'] = 'https://evil.example/like.png';

		expect(notes[1].user.name).toBe('User alice');
		expect(notes[1].user.emojis.cat).toBe('https://media.example/emojis/custom_cat_smile.webp');
		expect(notes[1].user.avatarDecorations[0].url).toBe('https://media.example/decorations/u1.png');
		expect(notes[1].user.badgeRoles[0].name).toBe('Member');
		expect(notes[1].reactionEmojis['like@.']).toBe('https://media.example/emojis/reaction_like_heart.webp');
	});

	test('skips encoding when estimated net savings are below threshold or payload has cycles', () => {
		expect(encodePariWirePayload({ pong: 1 }).encoded).toBe(false);
		expect(encodePariWirePayload(makeNote('single', makeUserLite('u1', 'alice'))).encoded).toBe(false);

		const cyclic: Record<string, unknown> = { items: makeTimelinePayload() };
		cyclic.self = cyclic;
		expect(encodePariWirePayload(cyclic).encoded).toBe(false);
	});

	test('handles literal reserved emoji key when map is not wrapped in $e', () => {
		const alice = makeUserLite('u1', 'alice');
		const payload = [
			makeNote('n1', alice, { emojis: { $u: 'https://x.test/1' } }),
			makeNote('n2', alice),
			makeNote('n3', alice),
		];
		const res = wireRoundTrip(payload);
		expect(res.decoded).toEqual(JSON.parse(res.rawJson));
	});

	test('throws on malformed wire references when header is present', () => {
		expect(() => unpackPariWirePayload({ __pariWire: 1, u: [], d: { $u: 0 } }, PARI_WIRE_VERSION)).toThrow();
		expect(() => unpackPariWirePayload({ __pariWire: 1, u: [{ id: 'u1', x: { $u: 0 } }], d: { $u: 0 } }, PARI_WIRE_VERSION)).toThrow();
		expect(() => unpackPariWirePayload({ __pariWire: 1, u: [{ $u: 0 }], d: { $u: 0 } }, PARI_WIRE_VERSION)).toThrow();
		expect(() => unpackPariWirePayload({ __pariWire: 1, u: [], e: [], d: { $e: { a: 0 } } }, PARI_WIRE_VERSION)).toThrow();
	});

	test('escapes null-prototype reserved objects and falls back on custom toJSON objects', () => {
		const alice = makeUserLite('u1', 'alice');
		const nullProtoReserved = Object.assign(Object.create(null) as Record<string, unknown>, { $u: 0 });
		const withNullProto = [
			makeNote('n1', alice, { nullProtoReserved }),
			makeNote('n2', alice),
			makeNote('n3', alice),
		];
		const res = wireRoundTrip(withNullProto);
		expect(res.decoded).toEqual(JSON.parse(res.rawJson));

		const withCustomToJson = [
			makeNote('n1', alice, { custom: { secret: 'raw', toJSON: () => ({ public: true }) } }),
			makeNote('n2', alice),
			makeNote('n3', alice),
		];
		expect(encodePariWirePayload(withCustomToJson).encoded).toBe(false);

		const nestedCustomToJsonUser = makeUserLite('u1', 'alice', {
			instance: { name: 'x', toJSON: () => ({ public: true }) },
		});
		expect(encodePariWirePayload([
			makeNote('n1', nestedCustomToJsonUser),
			makeNote('n2', nestedCustomToJsonUser),
		]).encoded).toBe(false);

		class CustomBox {
			public $u = 0;
		}
		expect(encodePariWirePayload([
			makeNote('n1', alice, { box: new CustomBox() }),
			makeNote('n2', alice),
		]).encoded).toBe(false);

		class CustomDate extends Date {
			public override toJSON(): string {
				return { $u: 0 } as unknown as string;
			}
		}
		expect(encodePariWirePayload([
			makeNote('n1', alice, { ts: new CustomDate('2026-12-24T00:00:00.000Z') }),
			makeNote('n2', alice),
		]).encoded).toBe(false);

		expect(encodePariWirePayload([
			makeNote('n1', alice, { emojis: { cat: 'raw', toJSON: () => ({ cat: 'public' }) } }),
			makeNote('n2', alice),
		]).encoded).toBe(false);

		const withDate = [
			makeNote('n1', makeUserLite('u1', 'alice', { makeNotesFollowersOnlyBefore: new Date('2026-12-24T00:00:00.000Z') })),
			makeNote('n2', makeUserLite('u1', 'alice', { makeNotesFollowersOnlyBefore: new Date('2026-12-24T00:00:00.000Z') })),
		];
		const dateRes = wireRoundTrip(withDate);
		expect(dateRes.decoded).toEqual(JSON.parse(dateRes.rawJson));
	});

	test('enforces exact 256-byte net plaintext savings including envelope and $esc overhead', () => {
		const makePairWithUrlLen = (urlLen: number, escapedCount = 0) => {
			const prefix = 'https://cdn.example/';
			const url = prefix + 'a'.repeat(urlLen - prefix.length);
			const makeSmallNote = (id: string) => ({
				id,
				userId: 'u1',
				createdAt: '2026-12-24T10:00:00.000Z',
				visibility: 'public',
				emojis: { a: url },
			});
			const escaped = Array.from({ length: escapedCount }, () => ({ $u: 0 }));
			return [makeSmallNote('n1'), makeSmallNote('n2'), ...escaped];
		};

		const below = makePairWithUrlLen(303);
		expect(encodePariWirePayload(below).encoded).toBe(false);

		const atExact = makePairWithUrlLen(305);
		const atExactEncoded = encodePariWirePayload(atExact);
		expect(atExactEncoded.encoded).toBe(true);
		if (atExactEncoded.encoded) {
			const exactSavings = Buffer.byteLength(JSON.stringify(atExact)) - Buffer.byteLength(JSON.stringify(atExactEncoded.body));
			expect(exactSavings).toBe(256);
		}

		const exactMinusOne = makePairWithUrlLen(304);
		expect(encodePariWirePayload(exactMinusOne).encoded).toBe(false);

		const exactPlusOne = makePairWithUrlLen(306);
		expect(encodePariWirePayload(exactPlusOne).encoded).toBe(true);

		const escapedEroded = makePairWithUrlLen(305, 29);
		expect(encodePariWirePayload(escapedEroded).encoded).toBe(false);
	});

	test('never emits nested $u references inside user dictionary entries', () => {
		const inner = makeUserLite('u2', 'inner');
		const outer = makeUserLite('u1', 'outer', { instance: inner });
		const payload = [outer, outer, inner, inner];
		const encoded = encodePariWirePayload(payload);
		expect(encoded.encoded).toBe(true);
		if (!encoded.encoded) return;
		expect(encoded.body.u).toHaveLength(2);
		const decoded = unpackPariWirePayload<typeof payload>(JSON.parse(JSON.stringify(encoded.body)), PARI_WIRE_VERSION);
		expect(decoded).toEqual(JSON.parse(JSON.stringify(payload)));
	});
});

describe('ApiCallService and ApiServerService X-Pari-Wire integration', () => {
	const services: ApiCallService[] = [];

	afterEach(() => {
		while (services.length > 0) services.pop()!.onApplicationShutdown();
	});

	function createService(idempotencyService?: Record<string, unknown>) {
		const service = new ApiCallService(
			{ enableIpLogging: false, rootUserId: 'root' } as never,
			{ enableIpRateLimit: false } as never,
			{} as never,
			{ authenticate: vi.fn().mockResolvedValue([{ id: 'u1', isSuspended: false, isDeleted: false }, null]) } as never,
			{} as never,
			{} as never,
			{ logger: { warn: vi.fn(), write: vi.fn() } } as never,
			{ startSpan: (_name: string, fn: () => unknown) => fn(), captureMessage: vi.fn() } as never,
			idempotencyService as never,
		);
		services.push(service);
		return service;
	}

	function createReply() {
		const state: { statusCode: number; payload: unknown; headers: Record<string, string> } = {
			statusCode: 200,
			payload: undefined,
			headers: {},
		};
		const reply = {
			code(code: number) { state.statusCode = code; return reply; },
			header(name: string, value: string) { state.headers[name] = value; return reply; },
			send(payload: unknown) { state.payload = payload; return reply; },
		};
		return { reply, state };
	}

	test('encodes opted-in POST responses only and skips third-party, GET, excluded, 204, and error responses', async () => {
		const timeline = makeTimelinePayload();
		const service = createService();

		const timelineEp = {
			name: 'notes/timeline',
			meta: { requireCredential: false, allowGet: true },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockResolvedValue(timeline),
		};

		const optInPost = createReply();
		await service.handleRequest(
			timelineEp as never,
			{ method: 'POST', headers: { 'x-pari-wire': '1' }, body: {}, query: {}, ip: '127.0.0.1' } as never,
			optInPost.reply as never,
		);
		expect(optInPost.state.headers[PARI_WIRE_HEADER]).toBe('1');
		expect((optInPost.state.payload as { __pariWire?: number }).__pariWire).toBe(1);
		expect(unpackPariWirePayload(JSON.parse(JSON.stringify(optInPost.state.payload)), '1')).toEqual(JSON.parse(JSON.stringify(timeline)));

		const thirdPartyPost = createReply();
		await service.handleRequest(
			timelineEp as never,
			{ method: 'POST', headers: {}, body: {}, query: {}, ip: '127.0.0.1' } as never,
			thirdPartyPost.reply as never,
		);
		expect(thirdPartyPost.state.headers[PARI_WIRE_HEADER]).toBeUndefined();
		expect(thirdPartyPost.state.payload).toBe(timeline);

		const optInGet = createReply();
		await service.handleRequest(
			timelineEp as never,
			{ method: 'GET', headers: { 'x-pari-wire': '1' }, body: undefined, query: {}, ip: '127.0.0.1' } as never,
			optInGet.reply as never,
		);
		expect(optInGet.state.headers[PARI_WIRE_HEADER]).toBeUndefined();
		expect(optInGet.state.payload).toBe(timeline);

		for (const excludedName of ['i/registry/get-all', 'pages/show', 'flash/show']) {
			const excludedReply = createReply();
			await service.handleRequest(
				{ ...timelineEp, name: excludedName } as never,
				{ method: 'POST', headers: { 'x-pari-wire': '1' }, body: {}, query: {}, ip: '127.0.0.1' } as never,
				excludedReply.reply as never,
			);
			expect(excludedReply.state.headers[PARI_WIRE_HEADER]).toBeUndefined();
			expect(excludedReply.state.payload).toBe(timeline);
		}

		const noContentReply = createReply();
		await service.handleRequest(
			{ ...timelineEp, exec: vi.fn().mockResolvedValue(undefined) } as never,
			{ method: 'POST', headers: { 'x-pari-wire': '1' }, body: {}, query: {}, ip: '127.0.0.1' } as never,
			noContentReply.reply as never,
		);
		expect(noContentReply.state.statusCode).toBe(204);
		expect(noContentReply.state.headers[PARI_WIRE_HEADER]).toBeUndefined();

		const errorReply = createReply();
		await service.handleRequest(
			{ ...timelineEp, exec: vi.fn().mockRejectedValue(new ApiError({ message: 'bad', code: 'BAD', id: '00000000-0000-4000-8000-000000000001' })) } as never,
			{ method: 'POST', headers: { 'x-pari-wire': '1' }, body: {}, query: {}, ip: '127.0.0.1' } as never,
			errorReply.reply as never,
		);
		expect(errorReply.state.statusCode).toBe(400);
		expect(errorReply.state.headers[PARI_WIRE_HEADER]).toBeUndefined();
	});

	test('stores raw payload in ApiIdempotencyService and encodes per replay request header', async () => {
		const timeline = makeTimelinePayload();
		let cached: unknown = null;
		const idempotency = {
			findReplayOrWait: vi.fn().mockImplementation(async () => (
				cached !== null ? { hit: true, value: cached } : { hit: false }
			)),
			claimOrReplay: vi.fn().mockResolvedValue({ kind: 'claimed', flightRaw: 'f1' }),
			complete: vi.fn().mockImplementation(async (_u, _k, _f, _d, value: unknown) => {
				cached = value;
			}),
			release: vi.fn(),
		};
		const service = createService(idempotency);
		const ep = {
			name: 'notes/timeline',
			meta: { requireCredential: false },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockResolvedValue(timeline),
		};

		const first = createReply();
		await service.handleRequest(
			ep as never,
			{ method: 'POST', headers: { 'x-pari-wire': '1', 'idempotency-key': 'idem-key-123456' }, body: {}, query: {}, ip: '127.0.0.1' } as never,
			first.reply as never,
		);
		expect(first.state.headers[PARI_WIRE_HEADER]).toBe('1');
		expect(cached).toBe(timeline);

		const replayPlain = createReply();
		await service.handleRequest(
			ep as never,
			{ method: 'POST', headers: { 'idempotency-key': 'idem-key-123456' }, body: {}, query: {}, ip: '127.0.0.1' } as never,
			replayPlain.reply as never,
		);
		expect(replayPlain.state.headers[PARI_WIRE_HEADER]).toBeUndefined();
		expect(replayPlain.state.payload).toBe(timeline);

		const replayWire = createReply();
		await service.handleRequest(
			ep as never,
			{ method: 'POST', headers: { 'x-pari-wire': '1', 'idempotency-key': 'idem-key-123456' }, body: {}, query: {}, ip: '127.0.0.1' } as never,
			replayWire.reply as never,
		);
		expect(replayWire.state.headers[PARI_WIRE_HEADER]).toBe('1');
		expect((replayWire.state.payload as { __pariWire?: number }).__pariWire).toBe(1);
		expect(ep.exec).toHaveBeenCalledTimes(1);
	});

	test('exposes X-Pari-Wire via CORS headers on ApiServerService', async () => {
		const service = new ApiServerService(
			{ get: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ ok: true }) }) } as never,
			{ maxFileSize: 1024 } as never,
			{} as never,
			{} as never,
			{} as never,
			createService() as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
		);
		const app = Fastify();
		app.register(service.createServer, { prefix: '/api' });
		await app.ready();

		try {
			const res = await app.inject({
				method: 'POST',
				url: '/api/ping',
				headers: { origin: 'https://client.example', 'x-pari-wire': '1' },
			});
			expect(res.headers['access-control-expose-headers']).toContain(PARI_WIRE_HEADER);
		} finally {
			await app.close();
		}
	});
});
