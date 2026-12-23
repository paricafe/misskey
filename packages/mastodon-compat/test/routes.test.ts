/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import Fastify from 'fastify';
import { EntityConverter } from '../src/entities.js';
import { NativeClient, NativeError } from '../src/native-client.js';
import { compareIds } from '../src/parameters.js';
import { registerRoutes } from '../src/routes.js';
import { registerNotifications } from '../src/notifications-v2.js';
import { toNativePermissions } from '../src/scopes.js';
import { CompatStore } from '../src/store.js';
import type { Json, NativeTransportResponse } from '../src/types.js';

function user(id: string, extra: Json = {}): Json { return { id, username: id, name: id, host: null, createdAt: '2026-01-01T00:00:00Z', ...extra }; }
function note(id: string, extra: Json = {}): Json { return { id, userId: 'alice', user: user('alice'), text: 'Text', visibility: 'public', createdAt: '2026-01-01T00:00:00Z', files: [], reactions: {}, ...extra }; }
const response = (body: unknown, status = 200): NativeTransportResponse => ({ status, body: JSON.stringify(body) });

async function fixture(t: TestContext, options: { store?: CompatStore; handler?: (endpoint: string, body: Json) => Promise<NativeTransportResponse | undefined> } = {}) {

	const store = options.store ?? new CompatStore(':memory:');
	const app = Fastify();
	const calls: Array<{ endpoint: string; body: Json }> = [];
	const notes: Json[] = [], followers: Json[] = [], notifications: Json[] = [];
	const pinned = new Set<string>(), bookmarks = new Set<string>(), muted = new Set<string>();
	const permissions = new Map<string, string[]>();
	let sequence = 1000;
	const nativePage = (rows: Json[], body: Json) => rows.filter(row => (!body.sinceId || compareIds(row.id, body.sinceId) > 0) && (!body.untilId || compareIds(row.id, body.untilId) < 0))
		.sort((a, b) => compareIds(a.id, b.id) * (body.sinceId && !body.untilId ? 1 : -1)).slice(0, body.limit ?? 20);
	const native = new NativeClient({ baseUrl: 'http://native.test', publicUrl: 'https://social.test', transport: async request => {
		const endpoint = new URL(request.url).pathname.replace('/api/', '');
		const body: Json = JSON.parse(String(request.body));
		calls.push({ endpoint, body });
		const permission = ({ 'notes/state': 'read:account', 'notes/thread-muting/create': 'write:account', 'notes/thread-muting/delete': 'write:account', 'i/notifications': 'read:notifications', 'notifications/mark-all-as-read': 'write:account' } as Record<string, string>)[endpoint];
		if (permission && !permissions.get(request.headers.authorization)?.includes(permission)) return response({ error: { code: 'PERMISSION_DENIED', message: permission } }, 403);
		const handled = await options.handler?.(endpoint, body);
		if (handled) return handled;
		if (endpoint === 'ping') return response({ pong: 1 });
		if (endpoint === 'i') return response(user('alice'));
		if (endpoint === 'users/show') {
			const author = (id: string) => user(id, { pinnedNotes: notes.filter(item => pinned.has(item.id) && item.userId === id) });
			return response(Array.isArray(body.userIds) ? body.userIds.map(author) : author(body.userId ?? body.username));
		}
		if (endpoint === 'notes/state') return response({ isFavorited: bookmarks.has(body.noteId), isMutedThread: muted.has(body.noteId) });
		if (endpoint === 'notes/show') {
			const found = notes.find(item => item.id === body.noteId);
			return found ? response(found) : response({ error: { code: 'NO_SUCH_NOTE', message: 'Missing' } }, 404);
		}
		if (endpoint === 'notes/create') {
			const packedPoll = body.poll ? {
				multiple: Boolean(body.poll.multiple),
				expiresAt: body.poll.expiredAfter ? new Date(Date.now() + body.poll.expiredAfter).toISOString() : null,
				choices: body.poll.choices.map((text: string) => ({ text, votes: 0, isVoted: false })),
			} : undefined;
			const created = note(String(++sequence), { ...(body.renoteId && body.text === undefined ? { text: null } : {}), ...body, ...(packedPoll ? { poll: packedPoll } : {}), ...(body.renoteId ? { renote: notes.find(item => item.id === body.renoteId) } : {}), files: (body.fileIds ?? []).map((id: string) => ({ id, type: 'image/png' })) });
			notes.push(created);
			return response({ createdNote: created });
		}
		if (endpoint === 'notes/update') {
			const target = notes.find(item => item.id === body.noteId)!;
			const prevRevision = {
				createdAt: target.updatedAt ?? target.createdAt,
				text: target.text ?? null,
				cw: target.cw ?? null,
				...(target.poll ? {
					poll: {
						...target.poll,
						choices: target.poll.choices.map((c: Json) => ({ ...c })),
					},
				} : {}),
			};
			const packedPoll = body.poll ? {
				multiple: body.poll.multiple === undefined ? Boolean(target.poll?.multiple) : Boolean(body.poll.multiple),
				expiresAt: body.poll.expiredAfter ? new Date(Date.now() + body.poll.expiredAfter).toISOString() : null,
				choices: body.poll.choices.map((text: string) => ({ text, votes: 0, isVoted: false })),
			} : undefined;
			Object.assign(target, body, {
				updatedAt: new Date().toISOString(),
				history: [...(Array.isArray(target.history) ? target.history : []), prevRevision],
			}, ...(packedPoll ? [{ poll: packedPoll }] : []));
			return response({});
		}
		if (endpoint === 'notes/polls/vote') {
			const target = notes.find(item => item.id === body.noteId)!;
			for (const idx of body.choices ?? [body.choice]) {
				target.poll.choices[idx].votes += 1;
				target.poll.choices[idx].isVoted = true;
			}
			return response({});
		}
		if (endpoint === 'notes/unrenote') { for (let index = notes.length - 1; index >= 0; index--) if (notes[index].renoteId === body.noteId && notes[index].text == null && notes[index].cw == null && !notes[index].files?.length && !notes[index].poll && notes[index].replyId == null) notes.splice(index, 1); return response({}); }
		if (endpoint === 'notes/thread-muting/create') { muted.add(body.noteId); return response({}); }
		if (endpoint === 'notes/thread-muting/delete') { muted.delete(body.noteId); return response({}); }
		if (endpoint === 'notifications/mark-all-as-read') return response({});
		if (endpoint === 'i/notifications') return response(nativePage(notifications, body));
		if (endpoint === 'users/followers') return response(nativePage(followers, body));
		if (endpoint === 'notes/conversation') return response([]);
		if (endpoint === 'notes/children') return response(nativePage(notes.filter(item => item.replyId === body.noteId || item.renoteId === body.noteId), body));
		if (endpoint === 'notes/timeline' || endpoint === 'notes/global-timeline' || endpoint === 'users/notes') {
			if (body.withReplies && body.withFiles) return response({ error: { code: 'INVALID_PARAM', message: 'withReplies and withFiles conflict' } }, 400);
			return response(nativePage(notes.filter(item => endpoint !== 'users/notes' || item.userId === body.userId), body));
		}
		return response({ error: { code: 'UNEXPECTED_ENDPOINT', message: endpoint } }, 404);
	} });
	registerNotifications(registerRoutes(app, { store, native, entities: new EntityConverter('https://social.test'), publicUrl: 'https://social.test' }));
	app.setErrorHandler((error, _request, reply) => reply.code(error instanceof NativeError ? error.status : (error as { statusCode?: number }).statusCode ?? 500).send({ error: error instanceof Error ? error.message : String(error) }));
	const { client } = await store.createClient({ name: 'Tests', redirectUris: ['test://callback'], scopes: ['read', 'write'] });
	const token = async (scopes = ['read', 'write']) => {
		const nativeToken = `native-${permissions.size}`;
		permissions.set(`Bearer ${nativeToken}`, toNativePermissions(scopes));
		return (await store.createGrant({ clientId: client.id, kind: 'user', scopes, userId: 'alice', nativeToken })).token;
	};
	const bearer = await token();
	const request = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: Json, accessToken = bearer, key?: string) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${accessToken}`, ...(key ? { 'idempotency-key': key } : {}) } });
	t.after(async () => { await app.close(); if (!options.store) await store.close(); });
	return { app, store, calls, notes, followers, notifications, pinned, bookmarks, muted, token, request };
}

test('both instance endpoints vary the version by the NeoDB user agent', async t => {
	const { app } = await fixture(t, { handler: async endpoint => {
		if (endpoint === 'meta') return response({ version: '2026.11.0-pari.0' });
		if (endpoint === 'stats') return response({});
	} });
	for (const version of [1, 2]) {
		for (const [userAgent, expected] of [
			['NeoDB/1.0 (+https://books.test)', '4.3.0+misskey.2026.11.0-pari.0'],
			['neodb/1.0', '4.3.0+misskey.2026.11.0-pari.0'],
			['ExampleClient/1.0', '4.3.0 (compatible; Misskey 2026.11.0-pari.0)'],
			['ExampleClient NeoDB/1.0', '4.3.0 (compatible; Misskey 2026.11.0-pari.0)'],
		]) {
			const result = await app.inject({ method: 'GET', url: `/api/v${version}/instance`, headers: { 'user-agent': userAgent } });
			assert.equal(result.statusCode, 200, result.body);
			assert.equal(result.json().version, expected);
			assert.match(String(result.headers.vary), /(?:^|,\s*)User-Agent(?:,|$)/i);
		}
	}
});

test('timeline pages batch metadata and authors with bounded state reads and fresh request state', async t => {
	let active = 0, peak = 0;
	const f = await fixture(t, { handler: async endpoint => {
		if (endpoint !== 'notes/state') return;
		peak = Math.max(peak, ++active);
		await nextTurn();
		active--;
	} });
	for (let i = 0; i < 20; i++) f.notes.push(note(String(1000 + i), { userId: `author${i}`, user: user(`author${i}`) }));
	await f.store.put('status', 'author19', '1019', { language: 'ja' });
	const batch = t.mock.method(f.store, 'getMany');
	const single = t.mock.method(f.store, 'get');
	const lists = t.mock.method(f.store, 'list');
	const first = await f.request('GET', '/api/v1/timelines/home?limit=20');
	assert.equal(first.statusCode, 200, first.body);
	assert.deepEqual(first.json().map((item: Json) => item.id), f.notes.map(item => item.id).reverse());
	assert.equal(first.json()[0].language, 'ja');
	assert.equal(batch.mock.callCount(), 1);
	assert.equal(single.mock.callCount(), 0);
	assert.equal(lists.mock.callCount(), 2);
	assert.equal(f.calls.filter(call => call.endpoint === 'users/show').length, 1);
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/state').length, 20);
	assert.equal(f.calls.length, 23);
	assert.ok(peak > 1 && peak <= 4, `peak state concurrency: ${peak}`);

	await f.store.put('status', 'author19', '1019', { language: 'en' });
	f.bookmarks.add('1019');
	f.pinned.add('1019');
	const next = await f.request('GET', '/api/v1/timelines/home?limit=20');
	assert.equal(next.statusCode, 200, next.body);
	assert.equal(next.json()[0].language, 'en');
	assert.equal(next.json()[0].bookmarked, true);
	assert.equal(next.json()[0].pinned, true);
});

test('local hashtag timelines apply the native local filter before pagination', async t => {
	const rows = [note('102', { user: user('remote', { host: 'remote.example' }) }), note('101')];
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint !== 'notes/search-by-tag') return;
		return response(rows.filter(item => !body.localHostOnly || item.user.host == null).slice(0, body.limit));
	} });
	const result = await f.request('GET', '/api/v1/timelines/tag/test?local=true&limit=1');
	assert.equal(result.statusCode, 200, result.body);
	assert.deepEqual(result.json().map((item: Json) => item.id), ['101']);
	assert.equal(f.calls.find(call => call.endpoint === 'notes/search-by-tag')?.body.localHostOnly, true);
	const combined = await f.request('GET', '/api/v1/timelines/tag/test?limit=1');
	assert.deepEqual(combined.json().map((item: Json) => item.id), ['102']);
});

test('batch timeline reads preserve nested boost metadata and filters', async t => {
	const f = await fixture(t);
	const original = note('100', { files: [{ id: 'file', type: 'image/png', url: 'https://social.test/file.png' }] });
	f.notes.push(original, note('101', { text: null, renoteId: original.id, renote: original }));
	await f.store.put('status', 'alice', '100', { language: 'ja', sensitive: true });
	await f.store.put('media', 'alice', 'file', { focus: { x: 0.5, y: -0.5 } });
	await f.store.put('filter', 'alice', 'filter', { id: 'filter', title: 'Text', context: ['home'], expires_at: null, filter_action: 'warn', keywords: [{ id: 'keyword', keyword: 'Text', whole_word: false }], statuses: [] });
	const result = await f.request('GET', '/api/v1/timelines/home');
	assert.equal(result.statusCode, 200, result.body);
	const boost = result.json()[0];
	assert.equal(boost.reblog.id, '100');
	assert.equal(boost.reblog.language, 'ja');
	assert.equal(boost.reblog.sensitive, true);
	assert.deepEqual(boost.reblog.media_attachments[0].meta.focus, { x: 0.5, y: -0.5 });
	assert.equal(boost.reblog.filtered[0].filter.id, 'filter');
});

test('a fatal timeline read stops scheduling the remaining page', async t => {
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint !== 'notes/state') return;
		if (body.noteId === '1019') throw new NativeError(503, 'UNAVAILABLE', 'Unavailable');
		await nextTurn();
	} });
	for (let i = 0; i < 20; i++) f.notes.push(note(String(1000 + i)));
	const result = await f.request('GET', '/api/v1/timelines/home');
	assert.equal(result.statusCode, 503);
	await nextTurn();
	await nextTurn();
	assert.ok(f.calls.filter(call => call.endpoint === 'notes/state').length <= 4);
});

test('all compatibility status inputs validate before creation, editing, metadata writes or idempotency claims', async t => {
	const f = await fixture(t);
	f.notes.push(note('100'));
	const invalid = [
		{ sensitive: 'invalid' }, { language: {} }, { language: 'not a language' }, { status: {} }, { spoiler_text: 'x'.repeat(101) },
		{ poll: { options: ['One'], expires_in: 300 } }, { poll: { options: ['One', 'Two'], expires_in: 1 } },
		{ poll: { options: ['One', 'Two'], expires_in: 300, multiple: 'invalid' } }, { poll: { options: ['One', 'Two'], expires_in: 300, hide_totals: true } },
		{ poll: { options: ['One', 'Two'] } }, { media_ids: ['file', 'file'] }, { scheduled_at: '2027-01-01' }, { quote_id: {} }, { media_attributes: [{ id: 'file' }] },
	];
	for (const patch of invalid) {
		const result = await f.request('POST', '/api/v1/statuses', { status: 'Valid text', ...patch }, undefined, 'invalid');
		assert.equal(result.statusCode, 422, JSON.stringify(patch));
		assert.equal(await f.store.get('idempotency', 'alice', 'invalid'), undefined);
		assert.equal((await f.request('PUT', '/api/v1/statuses/100', { status: 'Changed', ...patch })).statusCode, 422, JSON.stringify(patch));
	}
	assert.equal(f.calls.some(call => ['notes/create', 'notes/update'].includes(call.endpoint)), false);
	assert.equal(f.notes[0].text, 'Text');
	assert.equal(await f.store.get('status', 'alice', '100'), undefined);
	assert.equal((await f.request('POST', '/api/v1/statuses', { status: 'Valid' }, undefined, 'invalid')).statusCode, 200);
});

test('an empty media_ids list creates a text-only note', async t => {
	const f = await fixture(t);
	const result = await f.request('POST', '/api/v1/statuses', { status: 'Text only', media_ids: [] });
	assert.equal(result.statusCode, 200, result.body);
	assert.equal('fileIds' in f.calls.find(call => call.endpoint === 'notes/create')!.body, false);
});

test('posting applies saved source defaults, supports explicit overrides and keeps omitted edit metadata', async t => {
	const f = await fixture(t);
	await f.store.put('account-source', 'alice', 'defaults', { privacy: 'private', sensitive: true, language: 'ja' });
	const first = await f.request('POST', '/api/v1/statuses', { status: 'Default post' });
	assert.equal(first.statusCode, 200);
	assert.equal(first.json().visibility, 'private');
	assert.equal(first.json().sensitive, true);
	assert.equal(first.json().language, 'ja');
	const updated = await f.request('PUT', `/api/v1/statuses/${first.json().id}`, { status: 'Edited' });
	assert.equal(updated.json().language, 'ja');
	assert.equal(updated.json().sensitive, true);
	const second = await f.request('POST', '/api/v1/statuses', { status: 'Override', visibility: 'public', sensitive: false, language: null });
	assert.equal(second.json().visibility, 'public');
	assert.equal(second.json().sensitive, false);
	assert.equal(second.json().language, null);
});

test('concurrent partial status edits retain both metadata updates', async t => {
	let updates = 0;
	let release!: () => void;
	const both = new Promise<void>(resolve => { release = resolve; });
	const f = await fixture(t, { handler: async endpoint => {
		if (endpoint === 'notes/update') { if (++updates === 2) release(); await both; }
		return undefined;
	} });
	f.notes.push(note('100'));
	const results = await Promise.all([
		f.request('PUT', '/api/v1/statuses/100', { language: 'ja' }),
		f.request('PUT', '/api/v1/statuses/100', { sensitive: true }),
	]);
	assert.ok(results.every(result => result.statusCode === 200));
	assert.deepEqual(await f.store.get('status', 'alice', '100'), { language: 'ja', sensitive: true });
});

test('ordinary status creation accepts the public quote policy sent by generic clients', async t => {
	const f = await fixture(t);
	const created = await f.request('POST', '/api/v1/statuses', { status: 'A normal post', quote_approval_policy: 'public' });
	assert.equal(created.statusCode, 200, created.body);
	assert.equal(created.json().content, '<p>A normal post</p>');
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/create').length, 1);
	assert.equal(f.calls.find(call => call.endpoint === 'notes/create')?.body.renoteId, undefined);
	const edited = await f.request('PUT', `/api/v1/statuses/${created.json().id}`, { status: 'Edited normal post', quote_approval_policy: 'public' });
	assert.equal(edited.statusCode, 200, edited.body);
});

test('direct status idempotency is claimed atomically across routes sharing a store after recipient lookup', async t => {
	const store = new CompatStore(':memory:');
	t.after(() => store.close());
	let lookups = 0, writes = 0;
	let release!: () => void;
	const both = new Promise<void>(resolve => { release = resolve; });
	const created = note('500', { text: '@bob Hi', visibility: 'specified', visibleUserIds: ['bob'] });
	const handler = async (endpoint: string, body: Json) => {
		if (endpoint === 'users/show' && body.username === 'bob') { if (++lookups === 2) release(); await both; return response(user('bob')); }
		if (endpoint === 'notes/create') { writes++; await new Promise<void>(resolve => setImmediate(resolve)); return response({ createdNote: created }); }
		if (endpoint === 'notes/show' && body.noteId === created.id) return response(created);
		return undefined;
	};
	const f = await fixture(t, { store, handler });
	const g = await fixture(t, { store, handler });
	const payload = { status: '@bob Hi', visibility: 'direct' };
	const results = await Promise.all([f.request('POST', '/api/v1/statuses', payload, undefined, 'same'), g.request('POST', '/api/v1/statuses', payload, undefined, 'same')]);
	assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409]);
	assert.equal(writes, 1);
	const replay = await g.request('POST', '/api/v1/statuses', { visibility: 'direct', status: '@bob Hi' }, undefined, 'same');
	assert.equal(replay.statusCode, 200);
	assert.equal(replay.json().id, '500');
	assert.equal(writes, 1);
	const [stored] = await store.getMany([{ namespace: 'idempotency', owner: 'alice', key: 'same' }]);
	assert.equal(stored.expiresAt, (stored.value as Json).expiresAt);
	assert.ok(stored.expiresAt! > Date.now());
	assert.equal((await f.request('POST', '/api/v1/statuses', { ...payload, status: '@bob Different' }, undefined, 'same')).statusCode, 422);
});

test('an expired idempotency key can be reused', async t => {
	const f = await fixture(t);
	await f.store.putIdempotency('alice', 'expired', { id: 'old-note', digest: 'old-request', expiresAt: Date.now() - 1 });
	const result = await f.request('POST', '/api/v1/statuses', { status: 'New request' }, undefined, 'expired');
	assert.equal(result.statusCode, 200, result.body);
	const [stored] = await f.store.getMany([{ namespace: 'idempotency', owner: 'alice', key: 'expired' }]);
	assert.equal((stored.value as Json).id, result.json().id);
	assert.equal(stored.expiresAt, (stored.value as Json).expiresAt);
	assert.ok(stored.expiresAt! > Date.now());
	assert.equal((await f.request('POST', '/api/v1/statuses', { status: 'New request' }, undefined, 'expired')).json().id, result.json().id);
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/create').length, 1);
});

test('ambiguous native write failures retain the idempotency reservation', async t => {
	let writes = 0;
	const f = await fixture(t, { handler: async endpoint => { if (endpoint === 'notes/create') { writes++; throw new Error('Connection lost after commit'); } return undefined; } });
	assert.equal((await f.request('POST', '/api/v1/statuses', { status: 'Once' }, undefined, 'ambiguous')).statusCode, 502);
	const [claim] = await f.store.getMany([{ namespace: 'idempotency', owner: 'alice', key: 'ambiguous' }]);
	assert.ok(claim.expiresAt! > Date.now());
	assert.equal((claim.value as Json).id, undefined);
	await f.store.prune();
	assert.equal((await f.request('POST', '/api/v1/statuses', { status: 'Once' }, undefined, 'ambiguous')).statusCode, 409);
	assert.equal(writes, 1);
});

test('concurrent marker writes increment versions and invalid timelines roll back the whole update', async t => {
	const f = await fixture(t);
	const results = await Promise.all(Array.from({ length: 4 }, (_, index) => f.request('POST', '/api/v1/markers', { home: { last_read_id: String(index + 1) } })));
	assert.ok(results.every(result => result.statusCode === 200));
	assert.deepEqual(results.map(result => result.json().home.version).sort(), [1, 2, 3, 4]);
	const before = await f.store.get<Json>('marker', 'alice', 'home');
	const invalid = await f.request('POST', '/api/v1/markers', { home: { last_read_id: '999' }, notifications: { last_read_id: {} } });
	assert.equal(invalid.statusCode, 422);
	assert.deepEqual(await f.store.get('marker', 'alice', 'home'), before);
	assert.equal(await f.store.get('marker', 'alice', 'notifications'), undefined);
	const fetched = await f.request('GET', '/api/v1/markers?timeline=home');
	assert.deepEqual(fetched.json(), { home: before });
});

test('since_id returns the newest newer page, min_id returns the nearest newer page, and links use source IDs', async t => {
	const f = await fixture(t);
	for (let id = 1; id <= 120; id++) f.notes.push(note(String(id).padStart(3, '0')));
	const newest = await f.request('GET', '/api/v1/timelines/home?since_id=050&limit=3');
	assert.deepEqual(newest.json().map((item: Json) => item.id), ['120', '119', '118']);
	assert.deepEqual(f.calls.find(call => call.endpoint === 'notes/timeline')?.body, { limit: 3, withFiles: false, excludeDirectMessages: true });
	assert.deepEqual((await f.request('GET', '/api/v1/timelines/home?min_id=050&limit=3')).json().map((item: Json) => item.id), ['053', '052', '051']);
	assert.deepEqual((await f.request('GET', '/api/v1/timelines/home?max_id=070&since_id=050&limit=3')).json().map((item: Json) => item.id), ['069', '068', '067']);
	for (let id = 1; id <= 6; id++) f.followers.push({ id: `r${id}`, follower: user(`account${7 - id}`) });
	const followers = await f.request('GET', '/api/v1/accounts/alice/followers?min_id=r2&limit=2');
	assert.deepEqual(followers.json().map((item: Json) => item.id), ['account3', 'account4']);
	assert.match(String(followers.headers.link), /max_id=r3/u);
	assert.match(String(followers.headers.link), /min_id=r4/u);
});

test('native state overrides stale compatibility booleans and stale reblog hints are revalidated', async t => {
	const f = await fixture(t);
	f.notes.push(note('100'));
	for (const kind of ['bookmark', 'thread-mute', 'pin']) await f.store.put(kind, 'alice', '100', true);
	await f.store.put('reblog', 'alice', '100', 'deleted-renote');
	const clean = (await f.request('GET', '/api/v1/statuses/100')).json();
	assert.equal(clean.bookmarked, false);
	assert.equal(clean.muted, false);
	assert.equal(clean.pinned, false);
	assert.equal(clean.reblogged, undefined);
	assert.equal(await f.store.get('reblog', 'alice', '100'), undefined);
	f.bookmarks.add('100'); f.muted.add('100'); f.pinned.add('100');
	const changed = (await f.request('GET', '/api/v1/statuses/100')).json();
	assert.equal(changed.bookmarked, true);
	assert.equal(changed.muted, true);
	assert.equal(changed.pinned, true);
	await f.store.put('reblog', 'alice', '100', 'another-deleted-renote');
	const reblogged = await f.request('POST', '/api/v1/statuses/100/reblog', {});
	assert.equal(reblogged.statusCode, 200);
	assert.equal(reblogged.json().reblog?.id, '100');
	assert.equal(reblogged.json().reblog?.reblogged, true);
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/create').length, 1);
});

test('quote policies retain native visibility guarantees and reject unsupported restrictions before writing', async t => {
	const f = await fixture(t);
	for (const policy of [null, '', '  ', 'public']) {
		assert.equal((await f.request('POST', '/api/v1/statuses', { status: 'Default policy', quote_approval_policy: policy })).statusCode, 200);
	}
	for (const visibility of ['private', 'direct']) for (const policy of ['public', 'followers', 'nobody']) {
		const created = await f.request('POST', '/api/v1/statuses', { status: '@bob Restricted visibility', visibility, quote_approval_policy: policy });
		assert.equal(created.statusCode, 200, created.body);
		assert.equal(created.json().visibility, visibility);
		assert.equal((await f.request('PUT', `/api/v1/statuses/${created.json().id}`, { status: 'Edited', quote_approval_policy: policy })).statusCode, 200);
	}
	const writes = f.calls.filter(call => ['notes/create', 'notes/update'].includes(call.endpoint)).length;
	for (const visibility of ['public', 'unlisted']) for (const policy of ['followers', 'nobody', 'invalid', true, {}]) {
		assert.equal((await f.request('POST', '/api/v1/statuses', { status: 'Must not publish', visibility, quote_approval_policy: policy }, undefined, 'invalid-policy')).statusCode, 422);
	}
	assert.equal(f.calls.filter(call => ['notes/create', 'notes/update'].includes(call.endpoint)).length, writes);
	assert.equal(await f.store.get('idempotency', 'alice', 'invalid-policy'), undefined);
});

test('quotes map to native renotes, preserve empty-comment quotes and replay idempotently', async t => {
	const f = await fixture(t);
	f.notes.push(note('100', { userId: 'bob', user: user('bob'), text: 'Original' }));
	f.notes.push(note('101', { text: null, renoteId: '100', renote: f.notes[0] }));
	const payload = { status: 'Comment', quoted_status_id: '100', quote_approval_policy: 'public' };
	const quoted = await f.request('POST', '/api/v1/statuses', payload, undefined, 'quote-once');
	assert.equal(quoted.statusCode, 200, quoted.body);
	assert.equal(quoted.json().quote.state, 'accepted');
	assert.equal(quoted.json().quote.quoted_status.id, '100');
	assert.equal(quoted.json().reblog, null);
	assert.equal(f.calls.find(call => call.endpoint === 'notes/create')?.body.renoteId, '100');
	assert.equal((await f.request('POST', '/api/v1/statuses', payload, undefined, 'quote-once')).json().id, quoted.json().id);
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/create').length, 1);
	const bare = await f.request('POST', '/api/v1/statuses', { quoted_status_id: '100', quote_approval_policy: 'public' });
	assert.equal(bare.statusCode, 200, bare.body);
	assert.equal(bare.json().quote.quoted_status.id, '100');
	assert.equal(bare.json().reblog, null);
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/create').at(-1)?.body.text, 'https://social.test/notes/100');
	const boostedTarget = await f.request('POST', '/api/v1/statuses', { quoted_status_id: '101', quote_approval_policy: 'public' });
	assert.equal(boostedTarget.statusCode, 200, boostedTarget.body);
	assert.equal(boostedTarget.json().quote.quoted_status.id, '100');
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/create').at(-1)?.body.renoteId, '100');
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/create').at(-1)?.body.text, 'https://social.test/notes/100');
	assert.equal((await f.request('PUT', `/api/v1/statuses/${quoted.json().id}`, { status: 'Edited comment', quote_approval_policy: 'public' })).json().quote.quoted_status.id, '100');
	const cleared = await f.request('PUT', `/api/v1/statuses/${quoted.json().id}`, { status: '', quote_approval_policy: 'public' });
	assert.equal(cleared.statusCode, 200, cleared.body);
	assert.equal(cleared.json().quote.quoted_status.id, '100');
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/update').at(-1)?.body.text, 'https://social.test/notes/100');
	assert.equal((await f.request('PUT', `/api/v1/statuses/${quoted.json().id}`, { quoted_status_id: 'other' })).statusCode, 422);
});

test('quote_id aliases the native quote flow, including bare quotes and idempotent retries', async t => {
	const f = await fixture(t);
	f.notes.push(note('100', { userId: 'bob', user: user('bob'), text: 'Original' }));
	f.notes.push(note('101', { text: null, renoteId: '100', renote: f.notes[0] }));
	const payload = { status: 'Alias quote', quote_id: '100' };
	const first = await f.request('POST', '/api/v1/statuses', payload, undefined, 'quote-alias');
	assert.equal(first.statusCode, 200, first.body);
	assert.equal(first.json().quote.quoted_status.id, '100');
	assert.equal(first.json().reblog, null);
	assert.equal((await f.request('POST', '/api/v1/statuses', payload, undefined, 'quote-alias')).json().id, first.json().id);
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/create').length, 1);
	assert.equal(f.notes.at(-1)?.text, 'Alias quote');
	assert.equal(f.notes.at(-1)?.renoteId, '100');
	for (const input of [{ quote_id: '101' }, { quote_id: '100', quoted_status_id: '100' }, { quote_id: '100', quoted_status_id: '' }, { quote_id: null, quoted_status_id: '100' }]) {
		const bare = await f.request('POST', '/api/v1/statuses', input);
		assert.equal(bare.statusCode, 200, bare.body);
		assert.equal(bare.json().quote.quoted_status.id, '100');
		assert.equal(bare.json().reblog, null);
		assert.equal(f.notes.at(-1)?.renoteId, '100');
		assert.equal(f.notes.at(-1)?.text, 'https://social.test/notes/100');
	}
	assert.equal((await f.request('PUT', `/api/v1/statuses/${first.json().id}`, { status: 'Cannot change target', quote_id: '101' })).statusCode, 422);
	assert.equal(f.calls.some(call => call.endpoint === 'notes/update'), false);
});

test('invalid or conflicting quote aliases fail before writing or claiming idempotency', async t => {
	const f = await fixture(t);
	f.notes.push(note('100'), note('101'));
	for (const input of [{ quote_id: {} }, { quote_id: ['100'] }, { quote_id: 100 }, { quote_id: '100', quoted_status_id: {} }, { quote_id: '100', quoted_status_id: '101' }]) {
		const result = await f.request('POST', '/api/v1/statuses', { status: 'Must not publish', ...input }, undefined, 'invalid-alias');
		assert.equal(result.statusCode, 422, result.body);
		assert.equal(await f.store.get('idempotency', 'alice', 'invalid-alias'), undefined);
	}
	assert.equal(f.calls.some(call => call.endpoint === 'notes/create'), false);
});

test('direct quotes require an explicit author mention, including when a reply supplies a recipient', async t => {
	const f = await fixture(t);
	f.notes.push(note('100', { userId: 'bob', user: user('bob') }), note('own'));
	for (const field of ['quoted_status_id', 'quote_id']) for (const input of [{ status: '@carol Comment' }, { status: '@carol Comment', in_reply_to_id: '100' }]) {
		const rejected = await f.request('POST', '/api/v1/statuses', { ...input, [field]: '100', visibility: 'direct', quote_approval_policy: 'nobody' });
		assert.equal(rejected.statusCode, 422, rejected.body);
	}
	assert.equal(f.calls.some(call => call.endpoint === 'notes/create'), false);
	for (const input of [{ status: '@bob Comment', quoted_status_id: '100' }, { status: '@carol My own quote', quoted_status_id: 'own' }]) {
		const created = await f.request('POST', '/api/v1/statuses', { ...input, visibility: 'direct', quote_approval_policy: 'nobody' });
		assert.equal(created.statusCode, 200, created.body);
		assert.equal(created.json().visibility, 'direct');
	}
});

test('hidden, missing and invalid quote targets are rejected before creating a native note', async t => {
	const f = await fixture(t);
	f.notes.push(note('hidden', { isHidden: true }));
	for (const field of ['quoted_status_id', 'quote_id']) for (const target of ['hidden', 'missing', {}]) {
		const result = await f.request('POST', '/api/v1/statuses', { status: 'Must not publish', [field]: target, quote_approval_policy: 'public' }, undefined, 'invalid-quote');
		assert.ok([404, 422].includes(result.statusCode), result.body);
	}
	assert.equal(f.calls.some(call => call.endpoint === 'notes/create'), false);
	assert.equal(await f.store.get('idempotency', 'alice', 'invalid-quote'), undefined);
});

test('narrow write grants cover native mutations without unauthorized viewer-state reads', async t => {
	const f = await fixture(t);
	f.notes.push(note('100'));
	const muted = await f.request('POST', '/api/v1/statuses/100/mute', {}, await f.token(['write:mutes']));
	assert.equal(muted.statusCode, 200);
	assert.equal(muted.json().muted, true);
	assert.equal(muted.json().bookmarked, undefined);
	assert.equal(f.calls.some(call => call.endpoint === 'notes/state'), false);
	assert.equal((await f.request('POST', '/api/v1/notifications/clear', {}, await f.token(['write:notifications']))).statusCode, 200);
	assert.ok(f.calls.some(call => call.endpoint === 'i/notifications'));
	assert.ok(f.calls.some(call => call.endpoint === 'notifications/mark-all-as-read'));
});

test('account only_media does not send conflicting native options, and context contains recursive replies without quotes', async t => {
	const f = await fixture(t);
	f.notes.push(note('100'), note('200', { replyId: '100', files: [{ id: 'file', type: 'image/png' }] }), note('300', { replyId: '200' }), note('400', { renoteId: '100', renote: note('100'), text: 'A quote' }));
	const media = await f.request('GET', '/api/v1/accounts/alice/statuses?only_media=true');
	assert.equal(media.statusCode, 200);
	assert.deepEqual(media.json().map((item: Json) => item.id), ['200']);
	const context = await f.request('GET', '/api/v1/statuses/100/context');
	assert.equal(context.statusCode, 200);
	assert.deepEqual(context.json().descendants.map((item: Json) => item.id), ['200', '300']);
});

test('reads overlap the native token check but never answer before it, while writes wait for it', async t => {
	let releasePing!: () => void;
	let pingGate = new Promise<void>(resolve => { releasePing = resolve; });
	let revoked = false;
	const f = await fixture(t, { handler: async endpoint => {
		if (endpoint !== 'ping') return;
		await pingGate;
		return revoked ? response({ error: { code: 'AUTHENTICATION_FAILED', message: 'Revoked' } }, 401) : undefined;
	} });
	f.notes.push(note('1000'));
	const settled = (promise: Promise<unknown>) => { let done = false; void promise.then(() => { done = true; }); return () => done; };

	const read = f.request('GET', '/api/v1/statuses/1000');
	const readDone = settled(read);
	for (let i = 0; i < 20 && !f.calls.some(call => call.endpoint === 'notes/show'); i++) await nextTurn();
	assert.ok(f.calls.some(call => call.endpoint === 'notes/show'), 'a read should start while the token is being confirmed');
	assert.equal(readDone(), false, 'a read must not answer before the token is confirmed');
	releasePing();
	assert.equal((await read).statusCode, 200);

	pingGate = new Promise<void>(resolve => { releasePing = resolve; });
	const write = f.request('POST', '/api/v1/statuses', { status: 'Hello' });
	for (let i = 0; i < 20; i++) await nextTurn();
	assert.equal(f.calls.some(call => call.endpoint === 'notes/create'), false, 'a write must wait for the token check');
	releasePing();
	assert.equal((await write).statusCode, 200);

	revoked = true;
	pingGate = Promise.resolve();
	assert.equal((await f.request('GET', '/api/v1/statuses/1000')).statusCode, 401);
});

test('direct status mentions preserve hyphenated usernames and normalize the local host', async t => {
	const lookups: { username: string; host: string | null }[] = [];
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint !== 'users/show' || typeof body.username !== 'string') return;
		lookups.push({ username: body.username, host: (body.host as string | null) ?? null });
		if (body.username === 'foo-bar' && body.host === 'remote.example') return response({ id: 'remote-foobar', username: 'foo-bar', host: 'remote.example' });
		if (body.username === 'bob' && body.host === null) return response({ id: 'local-bob', username: 'bob', host: null });
		if (body.username === 'foo' && body.host === null) return response({ id: 'local-foo', username: 'foo', host: null });
		return response({ error: { code: 'NO_SUCH_USER' } }, 404);
	} });
	const res = await f.request('POST', '/api/v1/statuses', {
		status: 'Hi @foo-bar@remote.example. and @bob@social.test',
		visibility: 'direct',
	});
	assert.equal(res.statusCode, 200);
	assert.deepEqual(lookups, [
		{ username: 'foo-bar', host: 'remote.example' },
		{ username: 'bob', host: null },
	]);
	const created = f.calls.find(call => call.endpoint === 'notes/create');
	assert.deepEqual(created?.body.visibleUserIds, ['remote-foobar', 'local-bob']);
});

test('timeline statuses batch-resolve native mentions without dropping implicit reply recipients', async t => {
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/show' && Array.isArray(body.userIds)) {
			const catalog: Record<string, Json> = {
				alice: user('alice', { pinnedNotes: [] }),
				bob: user('bob', { host: 'remote.example', url: 'https://remote.example/@bob', pinnedNotes: [] }),
				carol: user('carol', { pinnedNotes: [] }),
			};
			return response(body.userIds.flatMap((id: string) => catalog[id] ? [catalog[id]] : []));
		}
		return undefined;
	} });
	f.notes.push(note('100', { text: 'Reply to @bob and @nonexistent', mentions: ['bob', 'carol'], replyId: '99', reply: { id: '99', userId: 'carol', user: user('carol') } }));
	const res = await f.request('GET', '/api/v1/timelines/home');
	assert.equal(res.statusCode, 200, res.body);
	assert.deepEqual(res.json()[0].mentions, [
		{ id: 'bob', username: 'bob', acct: 'bob@remote.example', url: 'https://remote.example/@bob' },
		{ id: 'carol', username: 'carol', acct: 'carol', url: 'https://social.test/@carol' },
	]);
	assert.equal(f.calls.filter(call => call.endpoint === 'users/show').length, 1);
});

test('unreblog preserves quote posts of the same target status', async t => {
	const f = await fixture(t);
	const target = note('100', { userId: 'bob', user: user('bob'), text: 'Original' });
	f.notes.push(target);
	const quote = await f.request('POST', '/api/v1/statuses', { status: 'My quote', quoted_status_id: '100' });
	assert.equal(quote.statusCode, 200, quote.body);
	const boost = await f.request('POST', '/api/v1/statuses/100/reblog', {});
	assert.equal(boost.statusCode, 200, boost.body);
	const unboost = await f.request('POST', '/api/v1/statuses/100/unreblog', {});
	assert.equal(unboost.statusCode, 200, unboost.body);
	assert.equal(unboost.json().reblogged, false);
	const stillThere = await f.request('GET', `/api/v1/statuses/${quote.json().id}`);
	assert.equal(stillThere.statusCode, 200, stillThere.body);
	assert.equal(stillThere.json().quote.quoted_status.id, '100');
});

test('editing a media status accepts echoed and updated media_attributes with write:statuses only and keeps edits atomic', async t => {
	const files = new Map<string, Json>([
		['file-1', { id: 'file-1', userId: 'alice', type: 'image/png', url: 'https://social.test/file-1.png', comment: 'Initial alt' }],
	]);
	let failNextUpdate = false;
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'drive/files/show' || endpoint === 'drive/files/update') {
			return response({ error: { code: 'PERMISSION_DENIED', message: 'Drive scope not granted' } }, 403);
		}
		if (endpoint === 'notes/update') {
			if (failNextUpdate) {
				failNextUpdate = false;
				return response({ error: { code: 'NOTE_HISTORY_LIMIT_EXCEEDED', message: 'Limit' } }, 422);
			}
			if (Array.isArray(body.fileIds) && body.fileIds.includes('foreign-file')) {
				return response({ error: { code: 'NO_SUCH_FILE', message: 'Missing' } }, 400);
			}
			const target = f.notes.find(item => item.id === body.noteId)!;
			target.text = body.text;
			target.cw = body.cw;
			if (Array.isArray(body.fileComments)) {
				for (const entry of body.fileComments) {
					const file = files.get(entry.fileId);
					if (file) file.comment = entry.comment;
				}
			}
			return response({ updatedNote: target });
		}
		return undefined;
	} });
	f.notes.push(note('100', { files: [files.get('file-1')!] }));
	const statusOnlyAuth = `Bearer ${await f.token(['read:statuses', 'write:statuses'])}`;

	const updated = await f.app.inject({
		method: 'PUT',
		url: '/api/v1/statuses/100',
		headers: { authorization: statusOnlyAuth },
		payload: {
			status: 'Updated alt and focus',
			visibility: 'public',
			media_ids: ['file-1'],
			media_attributes: [{ id: 'file-1', description: 'Revised alt', focus: '0.25,-0.5' }],
		},
	});
	assert.equal(updated.statusCode, 200, updated.body);
	assert.equal(updated.json().media_attachments[0].description, 'Revised alt');
	assert.deepEqual(updated.json().media_attachments[0].meta.focus, { x: 0.25, y: -0.5 });
	assert.equal(f.calls.some(call => call.endpoint.startsWith('drive/files/')), false);

	failNextUpdate = true;
	const failed = await f.app.inject({
		method: 'PUT',
		url: '/api/v1/statuses/100',
		headers: { authorization: statusOnlyAuth },
		payload: {
			status: 'Should fail',
			media_ids: ['file-1'],
			media_attributes: [{ id: 'file-1', description: 'Must not persist' }],
		},
	});
	assert.equal(failed.statusCode, 422, failed.body);
	assert.equal(files.get('file-1')!.comment, 'Revised alt');

	const foreign = await f.request('PUT', '/api/v1/statuses/100', {
		status: 'Steal',
		media_ids: ['foreign-file'],
		media_attributes: [{ id: 'foreign-file', description: 'Hijack' }],
	});
	assert.equal(foreign.statusCode, 404, foreign.body);

	const changedVisibility = await f.request('PUT', '/api/v1/statuses/100', {
		status: 'Change visibility',
		visibility: 'private',
	});
	assert.equal(changedVisibility.statusCode, 422, changedVisibility.body);
});

test('editing a status with sensitive=true rolls back newly marked drive sensitivity when notes/update fails', async t => {
	const files = new Map<string, Json>([
		['file-plain', { id: 'file-plain', userId: 'alice', type: 'image/png', url: 'https://social.test/file-plain.png', isSensitive: false }],
	]);
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'drive/files/show') {
			const file = files.get(String(body.fileId));
			return file ? response(file) : response({ error: { code: 'NO_SUCH_FILE', message: 'Missing' } }, 404);
		}
		if (endpoint === 'drive/files/update') {
			const file = files.get(String(body.fileId));
			if (file && typeof body.isSensitive === 'boolean') file.isSensitive = body.isSensitive;
			return response(file ?? {});
		}
		if (endpoint === 'notes/update') {
			return response({ error: { code: 'CONTAINS_PROHIBITED_WORDS', message: 'Prohibited' } }, 400);
		}
		return undefined;
	} });
	f.notes.push(note('101', { files: [files.get('file-plain')!] }));

	const failed = await f.request('PUT', '/api/v1/statuses/101', {
		status: 'Forbidden edit',
		media_ids: ['file-plain'],
		sensitive: true,
	});
	assert.equal(failed.statusCode, 400, failed.body);
	assert.equal(files.get('file-plain')!.isSensitive, false);

	files.set('file-added', { id: 'file-added', userId: 'alice', type: 'image/png', url: 'https://social.test/file-added.png', isSensitive: false });
	const accountsAndStatus = await f.token(['write:accounts', 'write:statuses']);
	const missingRead = await f.request('PUT', '/api/v1/statuses/101', {
		status: 'Cannot confirm newly attached file sensitivity without read:drive',
		media_ids: ['file-plain', 'file-added'],
		sensitive: true,
	}, accountsAndStatus);
	assert.equal(missingRead.statusCode, 403, missingRead.body);
	assert.equal(files.get('file-plain')!.isSensitive, false);
	assert.equal(files.get('file-added')!.isSensitive, false);
});

test('directory maps order=new and order=active to descending native sort keys', async t => {
	const sorts: string[] = [];
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users') { sorts.push(body.sort); return response([]); }
		return undefined;
	} });
	assert.equal((await f.request('GET', '/api/v1/directory?order=new')).statusCode, 200);
	assert.equal((await f.request('GET', '/api/v1/directory?order=active')).statusCode, 200);
	assert.deepEqual(sorts, ['+createdAt', '+updatedAt']);
});

test('account search forwards offset, searches combined origin by default, and resolves remote handles', async t => {
	const searchCalls: Json[] = [];
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/search') { searchCalls.push(body); return response([user('alice')]); }
		if (endpoint === 'users/show' && body.username === 'bob' && body.host === 'remote.example') return response(user('bob', { host: 'remote.example' }));
		return undefined;
	} });
	const paged = await f.request('GET', '/api/v1/accounts/search?q=alice&offset=40&limit=10');
	assert.equal(paged.statusCode, 200, paged.body);
	assert.equal(searchCalls[0].offset, 40);
	assert.equal(searchCalls[0].origin, 'combined');
	const resolved = await f.request('GET', '/api/v1/accounts/search?q=%40bob%40remote.example&resolve=true');
	assert.equal(resolved.statusCode, 200, resolved.body);
	assert.equal(resolved.json()[0].id, 'bob');
});

test('account statuses scans across pages for only_media without skipping items across max_id or min_id pagination', async t => {
	const f = await fixture(t);
	for (let i = 1; i <= 40; i++) {
		f.notes.push(note(String(1000 + i), { files: [{ id: `media-${i}`, type: 'image/png', url: `https://social.test/m${i}.png` }] }));
	}
	const first = await f.request('GET', '/api/v1/accounts/alice/statuses?only_media=true&limit=20');
	assert.equal(first.statusCode, 200, first.body);
	const firstIds = first.json().map((item: Json) => item.id);
	assert.equal(firstIds.length, 20);
	assert.equal(firstIds[0], '1040');
	assert.equal(firstIds.at(-1), '1021');
	assert.match(String(first.headers.link), /max_id=1021[^>]*>; rel="next"/u);

	const second = await f.request('GET', '/api/v1/accounts/alice/statuses?only_media=true&limit=20&max_id=1021');
	assert.equal(second.statusCode, 200, second.body);
	const secondIds = second.json().map((item: Json) => item.id);
	assert.equal(secondIds.length, 20);
	assert.equal(secondIds[0], '1020');
	assert.equal(secondIds.at(-1), '1001');

	const forward = await f.request('GET', '/api/v1/accounts/alice/statuses?only_media=true&limit=20&min_id=1000');
	assert.equal(forward.statusCode, 200, forward.body);
	const forwardIds = forward.json().map((item: Json) => item.id);
	assert.equal(forwardIds.length, 20);
	assert.equal(forwardIds[0], '1020');
	assert.equal(forwardIds.at(-1), '1001');
	assert.match(String(forward.headers.link), /min_id=1020[^>]*>; rel="prev"/u);
});

test('following a locked account with explicit notify skips following/update while pending', async t => {
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'following/create') return response({});
		if (endpoint === 'users/show' && body.userId === 'locked') return response(user('locked', { isFollowing: false, hasPendingFollowRequestFromYou: true }));
		if (endpoint === 'following/update') return response({ error: { code: 'NOT_FOLLOWING', message: 'Not following' } }, 400);
		return undefined;
	} });
	const res = await f.request('POST', '/api/v1/accounts/locked/follow', { notify: false });
	assert.equal(res.statusCode, 200, res.body);
	assert.equal(res.json().requested, true);
	assert.equal(f.calls.some(call => call.endpoint === 'following/update'), false);
});

test('list creation and update persist exclusive and replies_policy and validate invalid policies', async t => {
	let listTitle = 'Friends';
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/lists/create') { listTitle = body.name; return response({ id: 'list-1', name: listTitle, userIds: ['bob'] }); }
		if (endpoint === 'users/lists/update') { listTitle = body.name; return response({ id: body.listId, name: listTitle, userIds: ['bob'] }); }
		if (endpoint === 'users/lists/show') return response({ id: body.listId, name: listTitle, userIds: ['bob'] });
		if (endpoint === 'users/lists/list') return response([{ id: 'list-1', name: listTitle, userIds: ['bob'] }]);
		if (endpoint === 'users/lists/delete') return response({}, 204);
		return undefined;
	} });
	const created = await f.request('POST', '/api/v1/lists', { title: 'Friends', exclusive: true, replies_policy: 'followed' });
	assert.equal(created.statusCode, 200, created.body);
	assert.deepEqual(created.json(), { id: 'list-1', title: 'Friends', exclusive: true, replies_policy: 'followed' });

	assert.equal((await f.request('POST', '/api/v1/lists', { title: 'Bad', replies_policy: 'invalid' })).statusCode, 422);

	const patched = await f.request('PUT', '/api/v1/lists/list-1', { replies_policy: 'none' });
	assert.equal(patched.statusCode, 200, patched.body);
	assert.deepEqual(patched.json(), { id: 'list-1', title: 'Friends', exclusive: true, replies_policy: 'none' });

	assert.deepEqual((await f.request('GET', '/api/v1/lists/list-1')).json(), { id: 'list-1', title: 'Friends', exclusive: true, replies_policy: 'none' });
	assert.deepEqual((await f.request('GET', '/api/v1/lists')).json()[0], { id: 'list-1', title: 'Friends', exclusive: true, replies_policy: 'none' });
	assert.deepEqual((await f.request('GET', '/api/v1/accounts/bob/lists')).json()[0], { id: 'list-1', title: 'Friends', exclusive: true, replies_policy: 'none' });

	assert.equal((await f.request('DELETE', '/api/v1/lists/list-1')).statusCode, 200);
	assert.equal(await f.store.get('list-policy', 'alice', 'list-1'), undefined);
});

test('hashtag timeline requests publicOnly and excludes unlisted statuses', async t => {
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint !== 'notes/search-by-tag') return undefined;
		assert.equal(body.publicOnly, true);
		return response([note('102', { visibility: 'home' }), note('101', { visibility: 'public' })]);
	} });
	const res = await f.request('GET', '/api/v1/timelines/tag/news');
	assert.equal(res.statusCode, 200, res.body);
	assert.deepEqual(res.json().map((item: Json) => item.id), ['101']);
});

test('follow reblogs toggles native renote-mute only when state differs', async t => {
	let renoteMuted = false;
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'following/create') return response({});
		if (endpoint === 'renote-mute/create') { renoteMuted = true; return response({}); }
		if (endpoint === 'renote-mute/delete') { renoteMuted = false; return response({}); }
		if (endpoint === 'users/show' && body.userId === 'bob') return response(user('bob', { isFollowing: true, isRenoteMuted: renoteMuted }));
		return undefined;
	} });
	const hide = await f.request('POST', '/api/v1/accounts/bob/follow', { reblogs: false });
	assert.equal(hide.statusCode, 200, hide.body);
	assert.equal(hide.json().showing_reblogs, false);
	assert.equal(f.calls.filter(call => call.endpoint === 'renote-mute/create').length, 1);

	const unchanged = await f.request('POST', '/api/v1/accounts/bob/follow', { reblogs: false });
	assert.equal(unchanged.statusCode, 200, unchanged.body);
	assert.equal(f.calls.filter(call => call.endpoint === 'renote-mute/create').length, 1);

	const show = await f.request('POST', '/api/v1/accounts/bob/follow', { reblogs: true });
	assert.equal(show.statusCode, 200, show.body);
	assert.equal(show.json().showing_reblogs, true);
	assert.equal(f.calls.filter(call => call.endpoint === 'renote-mute/delete').length, 1);
});

test('muting an already-muted thread is idempotent on ALREADY_MUTING', async t => {
	const f = await fixture(t, { handler: async endpoint => {
		if (endpoint === 'notes/thread-muting/create') return response({ error: { code: 'ALREADY_MUTING', message: 'Already muting' } }, 400);
		return undefined;
	} });
	f.notes.push(note('100'));
	const res = await f.request('POST', '/api/v1/statuses/100/mute', {});
	assert.equal(res.statusCode, 200, res.body);
	assert.equal(res.json().muted, true);
});

test('favourited_by and favourites pass heart type filter to native reaction endpoints', async t => {
	const seen: Array<{ endpoint: string; body: Json }> = [];
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'notes/reactions') {
			seen.push({ endpoint, body });
			return response([{ id: 'r1', type: '❤', user: user('bob') }, { id: 'r2', type: '👍', user: user('carol') }]);
		}
		if (endpoint === 'users/reactions') {
			seen.push({ endpoint, body });
			return response([{ id: 'r3', type: '❤️', note: note('100') }]);
		}
		return undefined;
	} });
	f.notes.push(note('100'));
	const by = await f.request('GET', '/api/v1/statuses/100/favourited_by');
	assert.equal(by.statusCode, 200, by.body);
	assert.deepEqual(by.json().map((item: Json) => item.id), ['bob']);
	const favs = await f.request('GET', '/api/v1/favourites');
	assert.equal(favs.statusCode, 200, favs.body);
	assert.deepEqual(favs.json().map((item: Json) => item.id), ['100']);
	assert.equal(seen[0].body.type, '❤');
	assert.equal(seen[1].body.type, '❤');
});

test('notes/state myRenoteId hydrates native boosts, avoids duplicate reblogs, and clears stale hints', async t => {
	let myRenoteId: string | null = 'web-boost-1';
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'notes/state' && body.noteId === '100') return response({ isFavorited: false, isMutedThread: false, myRenoteId });
		return undefined;
	} });
	const original = note('100', { userId: 'bob', user: user('bob'), text: 'Hello' });
	const webBoost = note('web-boost-1', { userId: 'alice', user: user('alice'), text: null, renoteId: '100', renote: original });
	f.notes.push(original, webBoost);

	const read = await f.request('GET', '/api/v1/statuses/100');
	assert.equal(read.statusCode, 200, read.body);
	assert.equal(read.json().reblogged, true);

	const reblog = await f.request('POST', '/api/v1/statuses/100/reblog', {});
	assert.equal(reblog.statusCode, 200, reblog.body);
	assert.equal(reblog.json().id, 'web-boost-1');
	assert.equal(f.calls.some(call => call.endpoint === 'notes/create'), false);

	myRenoteId = null;
	const afterUnboost = await f.request('GET', '/api/v1/statuses/100');
	assert.equal(afterUnboost.statusCode, 200, afterUnboost.body);
	assert.equal(afterUnboost.json().reblogged, false);
	assert.equal(await f.store.get('reblog', 'alice', '100'), undefined);
});

test('accounts/lookup normalizes uppercase local host and direct status tolerates unresolved mentions when a valid recipient exists', async t => {
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/show' && body.username === 'missing') return response({ error: { code: 'NO_SUCH_USER', message: 'Not found' } }, 404);
		if (endpoint === 'users/show' && body.username === 'bob' && body.host === null) return response(user('bob'));
		if (endpoint === 'users/show' && body.username === 'alice' && body.host === null) return response(user('alice'));
		return undefined;
	} });
	const lookup = await f.request('GET', '/api/v1/accounts/lookup?acct=alice@SOCIAL.TEST');
	assert.equal(lookup.statusCode, 200, lookup.body);
	assert.equal(lookup.json().id, 'alice');

	const dm = await f.request('POST', '/api/v1/statuses', { status: '@missing @bob hi', visibility: 'direct' });
	assert.equal(dm.statusCode, 200, dm.body);
	const createCall = f.calls.find(call => call.endpoint === 'notes/create')!;
	assert.deepEqual(createCall.body.visibleUserIds, ['bob']);

	const selfDm = await f.request('POST', '/api/v1/statuses', { status: '@missing self note', visibility: 'direct' });
	assert.equal(selfDm.statusCode, 200, selfDm.body);
	const selfCreateCall = f.calls.filter(call => call.endpoint === 'notes/create').at(-1)!;
	assert.deepEqual(selfCreateCall.body.visibleUserIds, []);
});

test('POST /api/v1/reports returns native report ID and rejects oversized evidence with 422', async t => {
	const reports: Json[] = [];
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/show' && body.userId === 'bob') return response(user('bob'));
		if (endpoint === 'users/report-abuse') { reports.push(body); return response({ id: '9xreport001' }); }
		return undefined;
	} });
	const denied = await f.app.inject({
		method: 'POST',
		url: '/api/v1/reports',
		headers: { authorization: `Bearer ${await f.token(['read'])}` },
		payload: { account_id: 'bob', category: 'spam' },
	});
	assert.equal(denied.statusCode, 403, denied.body);

	const tooLong = await f.request('POST', '/api/v1/reports', { account_id: 'bob', category: 'spam', comment: 'a'.repeat(2050) });
	assert.equal(tooLong.statusCode, 422, tooLong.body);
	assert.equal(reports.length, 0);

	const res = await f.request('POST', '/api/v1/reports', { account_id: 'bob', category: 'spam', comment: 'Sending spam', status_ids: ['100'] });
	assert.equal(res.statusCode, 200, res.body);
	assert.equal(res.json().id, '9xreport001');
	assert.equal(res.json().category, 'spam');
	assert.equal(res.json().target_account.id, 'bob');
	assert.equal(reports.length, 1);
	assert.equal(reports[0].userId, 'bob');
	assert.match(reports[0].comment, /\[spam\]/u);
	assert.match(reports[0].comment, /100/u);
});

test('account notes sync with native users/update-memo and preserve legacy KV fallback until written', async t => {
	const memos = new Map<string, string | null>([['bob', 'From Misskey Web']]);
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/show') {
			const show = (id: string) => user(id, { memo: memos.get(id) ?? null });
			return response(Array.isArray(body.userIds) ? body.userIds.map(show) : show(body.userId));
		}
		if (endpoint === 'users/update-memo') {
			memos.set(body.userId, body.memo);
			return response({}, 204);
		}
		return undefined;
	} });
	await f.store.put('account-note', 'alice', 'carol', 'Legacy Mastodon note');
	const initial = await f.request('GET', '/api/v1/accounts/relationships?id=bob&id=carol');
	assert.equal(initial.statusCode, 200, initial.body);
	assert.deepEqual(initial.json().map((item: Json) => [item.id, item.note]), [['bob', 'From Misskey Web'], ['carol', 'Legacy Mastodon note']]);

	const updated = await f.request('POST', '/api/v1/accounts/carol/note', { comment: 'Synced memo' });
	assert.equal(updated.statusCode, 200, updated.body);
	assert.equal(updated.json().note, 'Synced memo');
	assert.equal(memos.get('carol'), 'Synced memo');
	assert.equal(await f.store.get('account-note', 'alice', 'carol'), undefined);

	const cleared = await f.request('POST', '/api/v1/accounts/carol/note', { comment: '' });
	assert.equal(cleared.statusCode, 200, cleared.body);
	assert.equal(cleared.json().note, '');
	assert.equal(memos.get('carol'), null);
});

test('list membership POST ignores ALREADY_ADDED and DELETE accepts query account_ids', async t => {
	const members = new Set<string>(['bob']);
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/lists/push') {
			if (members.has(body.userId)) return response({ error: { code: 'ALREADY_ADDED', message: 'Already added' } }, 400);
			members.add(body.userId);
			return response({}, 204);
		}
		if (endpoint === 'users/lists/pull') {
			members.delete(body.userId);
			return response({}, 204);
		}
		return undefined;
	} });

	const added = await f.request('POST', '/api/v1/lists/list-1/accounts', { account_ids: ['alice', 'bob', 'carol'] });
	assert.equal(added.statusCode, 200, added.body);
	assert.deepEqual([...members].sort(), ['alice', 'bob', 'carol']);

	const removedByQuery = await f.request('DELETE', '/api/v1/lists/list-1/accounts?account_ids=bob&account_ids=carol');
	assert.equal(removedByQuery.statusCode, 200, removedByQuery.body);
	assert.deepEqual([...members], ['alice']);
});

test('favourite returns 409 when ALREADY_REACTED was caused by a concurrent non-heart reaction', async t => {
	let currentReaction: string | null = null;
	const f = await fixture(t, { handler: async (endpoint) => {
		if (endpoint === 'notes/show') return response(note('100', { myReaction: currentReaction }));
		if (endpoint === 'notes/reactions/create') {
			currentReaction = '🎉';
			return response({ error: { code: 'ALREADY_REACTED', message: 'Already reacted' } }, 400);
		}
		return undefined;
	} });
	const conflict = await f.request('POST', '/api/v1/statuses/100/favourite');
	assert.equal(conflict.statusCode, 409, conflict.body);

	currentReaction = null;
	const heartRace = await fixture(t, { handler: async (endpoint) => {
		if (endpoint === 'notes/show') return response(note('100', { myReaction: currentReaction }));
		if (endpoint === 'notes/reactions/create') {
			currentReaction = '❤';
			return response({ error: { code: 'ALREADY_REACTED', message: 'Already reacted' } }, 400);
		}
		return undefined;
	} });
	const ok = await heartRace.request('POST', '/api/v1/statuses/100/favourite');
	assert.equal(ok.statusCode, 200, ok.body);
	assert.equal(ok.json().favourited, true);
});

test('reblogged_by excludes quote notes and scans across pages for pure boosts', async t => {
	const bobUser = user('bob');
	const carolUser = user('carol');
	const renotes: Json[] = [
		note('300', { userId: 'bob', user: bobUser, renoteId: '100', text: 'Quote comment' }),
		note('200', { userId: 'carol', user: carolUser, renoteId: '100', text: null }),
	];
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'notes/renotes') {
			const rows = renotes.filter(item => !body.untilId || compareIds(item.id, body.untilId) < 0).slice(0, body.limit);
			return response(rows);
		}
		return undefined;
	} });
	f.notes.push(note('100'));
	const res = await f.request('GET', '/api/v1/statuses/100/reblogged_by');
	assert.equal(res.statusCode, 200, res.body);
	assert.deepEqual(res.json().map((item: Json) => item.id), ['carol']);
});

test('verify_credentials and status creation use live native alwaysMarkNsfw and lang over stale KV', async t => {
	const f = await fixture(t, { handler: async endpoint => {
		if (endpoint === 'i') return response(user('alice', { alwaysMarkNsfw: false, lang: 'en', pendingReceivedFollowRequestsCount: 3 }));
		return undefined;
	} });
	await f.store.put('account-source', 'alice', 'defaults', { privacy: 'private', sensitive: true, language: 'ja' });

	const creds = await f.request('GET', '/api/v1/accounts/verify_credentials');
	assert.equal(creds.statusCode, 200, creds.body);
	assert.equal(creds.json().source.privacy, 'private');
	assert.equal(creds.json().source.sensitive, false);
	assert.equal(creds.json().source.language, 'en');
	assert.equal(creds.json().source.follow_requests_count, 3);

	const created = await f.request('POST', '/api/v1/statuses', { status: 'Uses live native defaults' });
	assert.equal(created.statusCode, 200, created.body);
	assert.equal(created.json().visibility, 'private');
	assert.equal(created.json().sensitive, false);
	assert.equal(created.json().language, 'en');
});

test('pre-upgrade write:accounts write:statuses tokens without native read:account can still post and reblog, and write:statuses-only keeps saved sensitive default', async t => {
	const f = await fixture(t, { handler: async (endpoint) => {
		if (endpoint === 'i' || endpoint === 'notes/state') {
			return response({ error: { code: 'PERMISSION_DENIED', message: 'read:account' } }, 403);
		}
		return undefined;
	} });
	await f.store.put('account-source', 'alice', 'defaults', { privacy: 'private', sensitive: true, language: 'ja' });
	const legacyWriteToken = await f.token(['write:accounts', 'write:statuses']);
	const posted = await f.request('POST', '/api/v1/statuses', { status: 'Legacy token post' }, legacyWriteToken);
	assert.equal(posted.statusCode, 200, posted.body);
	assert.equal(posted.json().visibility, 'private');
	assert.equal(posted.json().sensitive, true);
	assert.equal(posted.json().language, 'ja');

	const reblogged = await f.request('POST', `/api/v1/statuses/${posted.json().id}/reblog`, {}, legacyWriteToken);
	assert.equal(reblogged.statusCode, 200, reblogged.body);

	const writeStatusesOnly = await f.token(['write:statuses']);
	const statusesOnlyPost = await f.request('POST', '/api/v1/statuses', { status: 'Write statuses only post' }, writeStatusesOnly);
	assert.equal(statusesOnlyPost.statusCode, 200, statusesOnlyPost.body);
	assert.equal(statusesOnlyPost.json().sensitive, true);
	assert.equal(statusesOnlyPost.json().language, 'ja');
});

test('timeline, status, follow_requests, favourited_by, and reblogged_by backfill UserDetailed over UserLite', async t => {
	const liteBob = { id: 'bob', username: 'bob', name: 'Bob', host: null };
	const detailedBob = { ...liteBob, createdAt: '2024-05-06T07:08:09.000Z', isLocked: true, followersCount: 12, followingCount: 7, notesCount: 34, description: 'Detailed bio', pinnedNotes: [] };
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/show') {
			const resolveUser = (id: string) => id === 'bob' ? detailedBob : user(id, { pinnedNotes: [] });
			return response(Array.isArray(body.userIds) ? body.userIds.map(resolveUser) : resolveUser(body.userId ?? body.username));
		}
		if (endpoint === 'following/requests/list') return response([{ id: 'req-1', follower: liteBob, followee: user('alice') }]);
		if (endpoint === 'notes/reactions') return response([{ id: 'rx-1', type: '❤', user: liteBob }]);
		if (endpoint === 'notes/renotes') return response([{ id: 'rn-1', userId: 'bob', user: liteBob, renoteId: '100', text: null, files: [] }]);
		return undefined;
	} });
	f.notes.push(note('100', { userId: 'bob', user: liteBob }));

	const assertDetailed = (account: Json) => {
		assert.equal(account.id, 'bob');
		assert.equal(account.created_at, '2024-05-06T07:08:09.000Z');
		assert.equal(account.locked, true);
		assert.equal(account.followers_count, 12);
		assert.equal(account.following_count, 7);
		assert.equal(account.statuses_count, 34);
		assert.match(account.note, /Detailed bio/u);
	};

	const timeline = await f.request('GET', '/api/v1/timelines/home');
	assert.equal(timeline.statusCode, 200, timeline.body);
	assertDetailed(timeline.json()[0].account);

	const single = await f.request('GET', '/api/v1/statuses/100');
	assert.equal(single.statusCode, 200, single.body);
	assertDetailed(single.json().account);

	const requests = await f.request('GET', '/api/v1/follow_requests');
	assert.equal(requests.statusCode, 200, requests.body);
	assertDetailed(requests.json()[0]);

	const favedBy = await f.request('GET', '/api/v1/statuses/100/favourited_by');
	assert.equal(favedBy.statusCode, 200, favedBy.body);
	assertDetailed(favedBy.json()[0]);

	const boostedBy = await f.request('GET', '/api/v1/statuses/100/reblogged_by');
	assert.equal(boostedBy.statusCode, 200, boostedBy.body);
	assertDetailed(boostedBy.json()[0]);
});

test('caches local emojis across status, account, and poll responses and skips fetch when no shortcodes exist', async t => {
	let emojiCalls = 0;
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'emojis') {
			emojiCalls++;
			return response({
				emojis: [
					{ name: 'pari_cat', url: '/emoji/pari_cat.webp', category: 'Custom' },
					{ name: 'poll_star', url: 'https://social.test/emoji/poll_star.png', category: null },
				],
			});
		}
		if (endpoint === 'users/show') {
			const makeUser = (id: string) => user(id, {
				name: id === 'emoji_user' ? 'User :pari_cat:' : 'Plain User',
				description: id === 'emoji_user' ? 'Bio :pari_cat:' : 'Plain bio',
				pinnedNotes: [],
			});
			return response(Array.isArray(body.userIds) ? body.userIds.map(makeUser) : makeUser(body.userId ?? body.username));
		}
		return undefined;
	} });
	f.notes.push(
		note('101', { text: 'Plain status without shortcodes', cw: null }),
		note('102', {
			userId: 'emoji_user',
			user: user('emoji_user', { name: 'User :pari_cat:' }),
			text: 'Hello :pari_cat:',
			cw: 'Warning :poll_star:',
			poll: { multiple: false, expiresAt: '2030-01-01T00:00:00Z', choices: [{ text: 'Choice :poll_star:', votes: 2, isVoted: false }] },
		}),
	);

	const plain = await f.request('GET', '/api/v1/statuses/101');
	assert.equal(plain.statusCode, 200, plain.body);
	assert.equal(emojiCalls, 0);

	const first = await f.request('GET', '/api/v1/statuses/102');
	assert.equal(first.statusCode, 200, first.body);
	assert.equal(emojiCalls, 1);
	assert.deepEqual(first.json().emojis.map((e: Json) => e.shortcode).sort(), ['pari_cat', 'poll_star']);
	assert.equal(first.json().emojis[0].url, 'https://social.test/emoji/pari_cat.webp');
	assert.equal(first.json().account.emojis[0].shortcode, 'pari_cat');
	assert.equal(first.json().poll.emojis[0].shortcode, 'poll_star');

	const profile = await f.request('GET', '/api/v1/accounts/emoji_user');
	assert.equal(profile.statusCode, 200, profile.body);
	assert.equal(emojiCalls, 1);
	assert.equal(profile.json().emojis[0].shortcode, 'pari_cat');

	const poll = await f.request('GET', '/api/v1/polls/102');
	assert.equal(poll.statusCode, 200, poll.body);
	assert.equal(emojiCalls, 1);
	assert.equal(poll.json().emojis[0].shortcode, 'poll_star');
});

test('serves instance translation_languages based on translatorAvailable', async t => {
	let enabled = false;
	const { app } = await fixture(t, { handler: async endpoint => {
		if (endpoint === 'meta') return response({ version: '2026.11.0-pari.0', translatorAvailable: enabled });
		return undefined;
	} });
	const disabled = await app.inject({ method: 'GET', url: '/api/v1/instance/translation_languages' });
	assert.equal(disabled.statusCode, 200);
	assert.deepEqual(disabled.json(), {});

	enabled = true;
	const active = await app.inject({ method: 'GET', url: '/api/v1/instance/translation_languages' });
	assert.equal(active.statusCode, 200);
	const body = active.json();
	assert.ok(Array.isArray(body.en) && body.en.includes('ja') && !body.en.includes('en'));
	assert.ok(Array.isArray(body.zh) && body.zh.includes('en') && !body.zh.includes('zh'));
});

test('GET /api/v1/lists/:id/accounts?limit=0 fetches all members in batches without Link header', async t => {
	const memberIds = Array.from({ length: 125 }, (_, i) => `member-${String(i).padStart(3, '0')}`);
	const f = await fixture(t, { handler: async endpoint => {
		if (endpoint === 'users/lists/show') return response({ id: 'list-all', name: 'All', userIds: memberIds });
		return undefined;
	} });
	const all = await f.request('GET', '/api/v1/lists/list-all/accounts?limit=0');
	assert.equal(all.statusCode, 200, all.body);
	assert.equal(all.json().length, 125);
	assert.equal(all.headers.link, undefined);
	assert.equal(all.json()[0].id, 'member-124');
	assert.equal(all.json().at(-1).id, 'member-000');
	assert.equal(f.calls.filter(call => call.endpoint === 'users/show').length, 2);

	const invalid = await f.request('GET', '/api/v1/lists/list-all/accounts?limit=-1');
	assert.equal(invalid.statusCode, 422);
});

test('timelines/public?remote=true scans across local-only pages and rejects local+remote intersection cleanly', async t => {
	const remoteUser = user('bob', { host: 'remote.example' });
	const f = await fixture(t);
	for (let index = 0; index < 45; index++) {
		const id = String(2000 - index);
		f.notes.push(index >= 40 ? note(id, { userId: 'bob', user: remoteUser }) : note(id));
	}
	const combined = await f.request('GET', '/api/v1/timelines/public?local=true&remote=true');
	assert.equal(combined.statusCode, 200);
	assert.deepEqual(combined.json(), []);

	const remote = await f.request('GET', '/api/v1/timelines/public?remote=true&limit=3');
	assert.equal(remote.statusCode, 200, remote.body);
	assert.deepEqual(remote.json().map((item: Json) => item.id), ['1960', '1959', '1958']);
	assert.equal(f.calls.filter(call => call.endpoint === 'notes/global-timeline').length, 2);
	assert.match(String(remote.headers.link), /rel="next"/u);
});

test('timelines/tag/:tag supports any[], all[], and none[] with DNF query and cross-page exclusion', async t => {
	const searchCalls: Json[] = [];
	const rows = Array.from({ length: 45 }, (_, index) => {
		const id = String(3000 - index);
		return index < 42
			? note(id, { tags: ['cats', 'news', 'spoiler'] })
			: note(id, { tags: ['cats', 'news'] });
	});
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint !== 'notes/search-by-tag') return;
		searchCalls.push(body);
		const filtered = rows
			.filter(row => (!body.untilId || compareIds(row.id, body.untilId) < 0) && (!body.sinceId || compareIds(row.id, body.sinceId) > 0))
			.filter(row => {
				if (Array.isArray(body.query)) {
					return body.query.some((andGroup: string[]) => andGroup.every(tName => row.tags.includes(tName)));
				}
				return !body.tag || row.tags.includes(String(body.tag).toLowerCase());
			})
			.sort((a, b) => compareIds(b.id, a.id))
			.slice(0, body.limit ?? 20);
		return response(filtered);
	} });
	const res = await f.request('GET', '/api/v1/timelines/tag/Cats?any[]=dogs&all[]=news&none[]=%23spoiler&limit=2');
	assert.equal(res.statusCode, 200, res.body);
	assert.deepEqual(res.json().map((item: Json) => item.id), ['2958', '2957']);
	assert.deepEqual(searchCalls[0].query, [['cats', 'news'], ['dogs', 'news']]);
	assert.equal(searchCalls.length, 2);

	const invalid = await f.request('GET', '/api/v1/timelines/tag/cats?none[]=bad%20tag');
	assert.equal(invalid.statusCode, 422);
});

test('direct replies inherit original DM participants and author while keeping quote safety', async t => {
	const f = await fixture(t);
	f.notes.push(
		note('100', { userId: 'bob', user: user('bob'), visibility: 'specified', visibleUserIds: ['alice', 'carol'] }),
		note('150', { userId: 'dave', user: user('dave'), visibility: 'public', text: 'Public quote target' }),
	);
	const reply = await f.request('POST', '/api/v1/statuses', {
		status: 'Replying without re-mentioning carol',
		in_reply_to_id: '100',
		visibility: 'direct',
	});
	assert.equal(reply.statusCode, 200, reply.body);
	const created = f.calls.filter(call => call.endpoint === 'notes/create').at(-1)!;
	assert.deepEqual([...created.body.visibleUserIds].sort(), ['bob', 'carol']);

	const unsafeQuote = await f.request('POST', '/api/v1/statuses', {
		status: 'Direct quote reply missing quoted author mention',
		in_reply_to_id: '100',
		quoted_status_id: '150',
		visibility: 'direct',
	});
	assert.equal(unsafeQuote.statusCode, 422);
});

test('home timeline excludes members of exclusive lists across pages and prunes deleted lists', async t => {
	const lists = new Map<string, Json>([
		['list-excl', { id: 'list-excl', name: 'Quiet', userIds: ['bob'] }],
	]);
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'users/lists/show') {
			const found = lists.get(body.listId);
			return found ? response(found) : response({ error: { code: 'NO_SUCH_USER_LIST', message: 'Missing' } }, 404);
		}
		return undefined;
	} });
	await f.store.put('list-policy', 'alice', 'list-excl', { exclusive: true, replies_policy: 'list' });
	await f.store.put('list-policy', 'alice', 'list-deleted', { exclusive: true, replies_policy: 'list' });

	for (let i = 0; i < 45; i++) {
		const id = String(2000 - i);
		f.notes.push(i < 42 ? note(id, { userId: 'bob', user: user('bob') }) : note(id, { userId: 'carol', user: user('carol') }));
	}
	const home = await f.request('GET', '/api/v1/timelines/home?limit=2');
	assert.equal(home.statusCode, 200, home.body);
	assert.deepEqual(home.json().map((item: Json) => item.id), ['1958', '1957']);
	assert.equal(await f.store.get('list-policy', 'alice', 'list-deleted'), undefined);
});

test('profile scope only authorizes GET /api/v1/accounts/verify_credentials', async t => {
	const f = await fixture(t);
	const profileToken = await f.token(['profile']);
	assert.equal((await f.request('GET', '/api/v1/accounts/verify_credentials', undefined, profileToken)).statusCode, 200);
	assert.equal((await f.request('GET', '/api/v1/accounts/alice', undefined, profileToken)).statusCode, 403);
	assert.equal((await f.request('GET', '/api/v1/accounts/search?q=alice', undefined, profileToken)).statusCode, 403);
});

test('propagates sensitive flag to attached drive files before creating or updating statuses and enforces write:drive', async t => {
	const files = new Map<string, Json>([
		['file-sens-1', { id: 'file-sens-1', isSensitive: false }],
		['file-sens-2', { id: 'file-sens-2', isSensitive: false }],
	]);
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'drive/files/show') {
			const entry = files.get(body.fileId);
			return entry ? response(entry) : response({ error: { code: 'NO_SUCH_FILE', message: 'Missing' } }, 404);
		}
		if (endpoint === 'drive/files/update') {
			const entry = files.get(body.fileId);
			if (!entry) return response({ error: { code: 'NO_SUCH_FILE', message: 'Missing' } }, 404);
			if (typeof body.isSensitive === 'boolean') entry.isSensitive = body.isSensitive;
			return response(entry);
		}
		return undefined;
	} });

	const writeStatusesOnly = await f.token(['write:statuses']);
	const denied = await f.request('POST', '/api/v1/statuses', {
		status: 'Needs drive write scope',
		media_ids: ['file-sens-1'],
		sensitive: true,
	}, writeStatusesOnly);
	assert.equal(denied.statusCode, 403, denied.body);
	assert.equal(f.calls.some(call => call.endpoint === 'notes/create'), false);

	const created = await f.request('POST', '/api/v1/statuses', {
		status: 'Sensitive without spoiler text',
		media_ids: ['file-sens-1'],
		sensitive: true,
	});
	assert.equal(created.statusCode, 200, created.body);
	const createEndpoints = f.calls.map(call => call.endpoint);
	const updateIndex = createEndpoints.lastIndexOf('drive/files/update');
	const createIndex = createEndpoints.lastIndexOf('notes/create');
	assert.ok(updateIndex !== -1 && updateIndex < createIndex, `expected drive/files/update before notes/create, got ${JSON.stringify(createEndpoints)}`);
	assert.deepEqual(f.calls[updateIndex].body, { fileId: 'file-sens-1', isSensitive: true });
	assert.equal(files.get('file-sens-1')?.isSensitive, true);

	const beforeEditCount = f.calls.length;
	const edited = await f.request('PUT', `/api/v1/statuses/${created.json().id}`, {
		status: 'Edited sensitive media',
		media_ids: ['file-sens-2'],
		sensitive: true,
	});
	assert.equal(edited.statusCode, 200, edited.body);
	const editCalls = f.calls.slice(beforeEditCount);
	const editEndpoints = editCalls.map(call => call.endpoint);
	const editFileIdx = editEndpoints.indexOf('drive/files/update');
	const editNoteIdx = editEndpoints.indexOf('notes/update');
	assert.ok(editFileIdx !== -1 && editFileIdx < editNoteIdx, `expected drive/files/update before notes/update, got ${JSON.stringify(editEndpoints)}`);
	assert.deepEqual(editCalls[editFileIdx].body, { fileId: 'file-sens-2', isSensitive: true });
	assert.equal(files.get('file-sens-2')?.isSensitive, true);
});

test('status edits preserve sensitivity on swapped media when sensitive is omitted, allow unmarking sensitive, and roll back existing and new media on failure', async t => {
	const files = new Map<string, Json>([
		['file-1', { id: 'file-1', userId: 'alice', type: 'image/png', url: 'https://social.test/file-1.png', isSensitive: false }],
		['file-2', { id: 'file-2', userId: 'alice', type: 'image/png', url: 'https://social.test/file-2.png', isSensitive: false }],
		['file-3', { id: 'file-3', userId: 'alice', type: 'image/png', url: 'https://social.test/file-3.png', isSensitive: false }],
		['file-4', { id: 'file-4', userId: 'alice', type: 'image/png', url: 'https://social.test/file-4.png', isSensitive: true }],
	]);
	let failNextNoteUpdateStatus = 0;
	const f = await fixture(t, { handler: async (endpoint, body) => {
		if (endpoint === 'drive/files/show') {
			const entry = files.get(body.fileId);
			return entry ? response(entry) : response({ error: { code: 'NO_SUCH_FILE', message: 'Missing' } }, 404);
		}
		if (endpoint === 'drive/files/update') {
			const entry = files.get(body.fileId);
			if (!entry) return response({ error: { code: 'NO_SUCH_FILE', message: 'Missing' } }, 404);
			if (typeof body.isSensitive === 'boolean') entry.isSensitive = body.isSensitive;
			return response(entry);
		}
		if (endpoint === 'notes/create') {
			const created = note(String(1000 + f.notes.length), {
				text: body.text ?? null,
				cw: body.cw ?? null,
				files: (body.fileIds ?? []).map((id: string) => files.get(id)).filter(Boolean),
			});
			f.notes.push(created);
			return response({ createdNote: created });
		}
		if (endpoint === 'notes/update') {
			if (failNextNoteUpdateStatus) {
				const status = failNextNoteUpdateStatus;
				failNextNoteUpdateStatus = 0;
				return response({ error: { code: 'INVALID_PARAM', message: 'Rejected update' } }, status);
			}
			const existing = f.notes.find(item => item.id === body.noteId);
			if (!existing) return response({ error: { code: 'NO_SUCH_NOTE', message: 'Missing' } }, 404);
			existing.text = body.text;
			existing.cw = body.cw;
			if (body.fileIds !== undefined) {
				existing.files = body.fileIds.map((id: string) => files.get(id)).filter(Boolean);
			}
			return response({ updatedNote: existing });
		}
		return undefined;
	} });

	// Create sensitive status with file-1.
	const created = await f.request('POST', '/api/v1/statuses', {
		status: 'Sensitive post',
		media_ids: ['file-1'],
		sensitive: true,
	});
	assert.equal(created.statusCode, 200, created.body);
	const id = created.json().id;
	assert.equal(created.json().sensitive, true);
	assert.equal(files.get('file-1')?.isSensitive, true);

	// P1: Swap media_ids while omitting sensitive -> new file-2 must also be marked sensitive.
	const swapped = await f.request('PUT', `/api/v1/statuses/${id}`, {
		status: 'Swapped image without resending sensitive',
		media_ids: ['file-2'],
	});
	assert.equal(swapped.statusCode, 200, swapped.body);
	assert.equal(swapped.json().sensitive, true);
	assert.equal(files.get('file-2')?.isSensitive, true);

	// Failure rollback for newly attached sensitive file-4: 422 restores file-4 to sensitive.
	failNextNoteUpdateStatus = 422;
	const failedNewFileUnmark = await f.request('PUT', `/api/v1/statuses/${id}`, {
		status: 'Attach sensitive file-4 with sensitive=false and fail',
		media_ids: ['file-4'],
		sensitive: false,
	});
	assert.equal(failedNewFileUnmark.statusCode, 422, failedNewFileUnmark.body);
	assert.equal(files.get('file-4')?.isSensitive, true);

	// Failure rollback for existing sensitive file-2: 400 restores file-2 to sensitive.
	failNextNoteUpdateStatus = 400;
	const failedUnmark = await f.request('PUT', `/api/v1/statuses/${id}`, {
		status: 'Failing unmark',
		sensitive: false,
	});
	assert.equal(failedUnmark.statusCode, 400, failedUnmark.body);
	assert.equal(files.get('file-2')?.isSensitive, true);

	// Scope check: write:statuses-only cannot unmark sensitive media; write:accounts+write:statuses lacks read:drive for new media_ids.
	const statusOnly = await f.token(['read:statuses', 'write:statuses']);
	const deniedExisting = await f.request('PUT', `/api/v1/statuses/${id}`, {
		status: 'Missing write:media scope',
		sensitive: false,
	}, statusOnly);
	assert.equal(deniedExisting.statusCode, 403, deniedExisting.body);
	assert.equal(files.get('file-2')?.isSensitive, true);

	const accountsAndStatus = await f.token(['write:accounts', 'write:statuses']);
	const deniedNewFile = await f.request('PUT', `/api/v1/statuses/${id}`, {
		status: 'Missing read:drive for new sensitive file',
		media_ids: ['file-4'],
		sensitive: false,
	}, accountsAndStatus);
	assert.equal(deniedNewFile.statusCode, 403, deniedNewFile.body);
	assert.equal(files.get('file-4')?.isSensitive, true);

	// Explicitly unmarking sensitive clears DriveFile.isSensitive and returns sensitive=false.
	const unmarked = await f.request('PUT', `/api/v1/statuses/${id}`, {
		status: 'No longer sensitive',
		sensitive: false,
	});
	assert.equal(unmarked.statusCode, 200, unmarked.body);
	assert.equal(unmarked.json().sensitive, false);
	assert.equal(files.get('file-2')?.isSensitive, false);

	// Non-sensitive status swapping media_ids while omitting sensitive does not touch drive/files/update.
	const beforeSwapCount = f.calls.length;
	const nonSensitiveSwap = await f.request('PUT', `/api/v1/statuses/${id}`, {
		status: 'Non-sensitive swap',
		media_ids: ['file-3'],
	}, statusOnly);
	assert.equal(nonSensitiveSwap.statusCode, 200, nonSensitiveSwap.body);
	assert.equal(nonSensitiveSwap.json().sensitive, false);
	assert.equal(f.calls.slice(beforeSwapCount).some(call => call.endpoint === 'drive/files/update'), false);
});

test('PUT /api/v1/statuses/:id supports editing existing polls while rejecting adding, removing, or combining polls with media', async t => {
	const f = await fixture(t);
	const plainCreated = await f.request('POST', '/api/v1/statuses', { status: 'Plain status' });
	assert.equal(plainCreated.statusCode, 200, plainCreated.body);
	const addPollAttempt = await f.request('PUT', `/api/v1/statuses/${plainCreated.json().id}`, {
		status: 'Try to add poll',
		poll: { options: ['One', 'Two'], expires_in: 3600 },
	});
	assert.equal(addPollAttempt.statusCode, 422, addPollAttempt.body);

	const pollCreated = await f.request('POST', '/api/v1/statuses', {
		status: 'Initial poll question',
		poll: { options: ['Alpha', 'Beta'], expires_in: 3600, multiple: false },
	});
	assert.equal(pollCreated.statusCode, 200, pollCreated.body);
	const pollStatusId = pollCreated.json().id;
	const initialPollId = pollCreated.json().poll.id;
	assert.equal(initialPollId, pollStatusId);

	const removePollAttempt = await f.request('PUT', `/api/v1/statuses/${pollStatusId}`, {
		status: 'Try to remove poll',
		poll: null,
	});
	assert.equal(removePollAttempt.statusCode, 422, removePollAttempt.body);

	const attachMediaToPollAttempt = await f.request('PUT', `/api/v1/statuses/${pollStatusId}`, {
		status: 'Try media on poll',
		media_ids: ['file-1'],
	});
	assert.equal(attachMediaToPollAttempt.statusCode, 422, attachMediaToPollAttempt.body);

	const editedPoll = await f.request('PUT', `/api/v1/statuses/${pollStatusId}`, {
		status: 'Revised poll question',
		poll: { options: ['Gamma', 'Delta', 'Epsilon'], expires_in: 7200, multiple: true },
	});
	assert.equal(editedPoll.statusCode, 200, editedPoll.body);
	assert.equal(editedPoll.json().poll.multiple, true);
	assert.deepEqual(
		editedPoll.json().poll.options.map((opt: Json) => opt.title),
		['Gamma', 'Delta', 'Epsilon'],
	);
	const lastUpdateCall = f.calls.filter(call => call.endpoint === 'notes/update').at(-1);
	assert.deepEqual(lastUpdateCall?.body.poll, {
		choices: ['Gamma', 'Delta', 'Epsilon'],
		multiple: true,
		expiredAfter: 7200 * 1000,
	});

	const deadlineOnlyPollEdit = await f.request('PUT', `/api/v1/statuses/${pollStatusId}`, {
		status: 'Revised poll question',
		poll: { options: ['Gamma', 'Delta', 'Epsilon'], expires_in: 10800 },
	});
	assert.equal(deadlineOnlyPollEdit.statusCode, 200, deadlineOnlyPollEdit.body);
	assert.equal(deadlineOnlyPollEdit.json().poll.multiple, true);
	const omittedMultipleCall = f.calls.filter(call => call.endpoint === 'notes/update').at(-1);
	assert.deepEqual(omittedMultipleCall?.body.poll, {
		choices: ['Gamma', 'Delta', 'Epsilon'],
		expiredAfter: 10800 * 1000,
	});
	assert.equal(deadlineOnlyPollEdit.json().poll.id, editedPoll.json().poll.id);
	assert.notEqual(editedPoll.json().poll.id, initialPollId);

	const staleVoteAttempt = await f.request('POST', `/api/v1/polls/${initialPollId}/votes`, { choices: ['0'] });
	assert.equal(staleVoteAttempt.statusCode, 404, staleVoteAttempt.body);

	const freshVote = await f.request('POST', `/api/v1/polls/${deadlineOnlyPollEdit.json().poll.id}/votes`, { choices: ['0', '2'] });
	assert.equal(freshVote.statusCode, 200, freshVote.body);
	assert.deepEqual(freshVote.json().own_votes, [0, 2]);
});
