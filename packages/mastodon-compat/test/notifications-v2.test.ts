/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { EntityConverter } from '../src/entities.js';
import { NativeClient, NativeError } from '../src/native-client.js';
import { registerNotifications } from '../src/notifications-v2.js';
import { parameters } from '../src/parameters.js';
import { Routes } from '../src/routes.js';
import { CompatStore } from '../src/store.js';
import type { Json } from '../src/types.js';

const alice = { id: 'alice', username: 'alice', createdAt: '2026-01-01T00:00:00Z' };
const bob = { id: 'bob', username: 'bob', createdAt: '2026-01-01T00:00:00Z' };
const status = { id: 'opaque-note', userId: 'alice', user: alice, visibility: 'public', createdAt: '2026-01-01T00:00:00Z', text: 'A post', files: [] };
const event = (index: number, extra: Json = {}): Json => ({ id: `notification-${String(index).padStart(4, '0')}`, type: 'follow', user: bob, createdAt: '2026-01-02T00:00:00Z', ...extra });
const ids = (response: { json: () => Json }) => response.json().notification_groups.map((group: Json) => group.most_recent_notification_id);

async function fixture(t: TestContext, events: Json[], groupedEvents?: Json[]) {
	const app = Fastify();
	app.addHook('preValidation', async request => { request.query = parameters(request.query); request.body = parameters(request.body); });
	app.setErrorHandler((error, _request, reply) => reply.code(error instanceof NativeError ? error.status : (error as { statusCode?: number }).statusCode ?? 500).send({ error: (error as Error).message }));
	const store = new CompatStore(':memory:');
	const { client } = await store.createClient({ name: 'Notifications', scopes: ['read', 'write'], redirectUris: ['client://callback'] });
	const token = async (userId = 'alice', scopes = ['read', 'write']) => (await store.createGrant({ clientId: client.id, kind: 'user', userId, scopes, nativeToken: `native-${userId}` })).token;
	const calls: Array<{ endpoint: string; body: Json }> = [];
	let markedRead = 0;
	const native = new NativeClient({ baseUrl: 'http://native.example', publicUrl: 'https://social.example', transport: async request => {
		const endpoint = new URL(request.url).pathname.slice(5);
		if (endpoint === 'ping') return { status: 200, body: '{"pong":0}' };
		const body = JSON.parse(String(request.body));
		calls.push({ endpoint, body });
		if (endpoint === 'notifications/mark-all-as-read') { markedRead++; return { status: 204, body: '' }; }
		if (endpoint === 'notes/state') return { status: 200, body: '{"isFavorited":false,"isMutedThread":false}' };
		if (endpoint === 'users/show') {
			if (Array.isArray(body.userIds)) {
				return { status: 200, body: JSON.stringify(body.userIds.map((id: string) => ({ ...(id === 'alice' ? alice : { ...bob, id, username: id, name: id }), pinnedNoteIds: [] }))) };
			}
			return { status: 200, body: JSON.stringify({ ...(body.userId === 'alice' ? alice : bob), pinnedNoteIds: [] }) };
		}
		assert.ok(endpoint === 'i/notifications' || endpoint === 'i/notifications-grouped', `Unexpected endpoint: ${endpoint}`);
		assert.equal(body.markAsRead, false, 'Listing must not mark native notifications as read');
		assert.ok(body.limit >= 1 && body.limit <= 100);
		const ascending = body.sinceId && !body.untilId;
		const source = endpoint === 'i/notifications-grouped' && groupedEvents ? groupedEvents : events;
		const rows = source.filter(item => {
			const upperId = typeof item.newestId === 'string' && item.newestId > String(item.id) ? item.newestId : String(item.id);
			return (!body.sinceId || upperId > body.sinceId) && (!body.untilId || String(item.id) < body.untilId);
		})
			.sort((a, b) => (ascending ? 1 : -1) * (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, body.limit);
		return { status: 200, body: JSON.stringify(rows) };
	} });
	registerNotifications(new Routes(app, { store, native, entities: new EntityConverter('https://social.example'), publicUrl: 'https://social.example' }));
	t.after(async () => { await app.close(); await store.close(); });
	return { app, store, events, calls, token, authorization: `Bearer ${await token()}`, markedRead: () => markedRead };
}

test('returns stable singleton groups when grouped_types is omitted and groups same-status items when requested', async t => {
	const f = await fixture(t, [event(1, { type: 'reaction', reaction: '❤', note: status }), event(2, { type: 'reaction', reaction: '❤️', note: status }), event(3)]);
	const singletonResponse = await f.app.inject({ url: '/api/v2/notifications?expand_accounts=partial_avatars', headers: { authorization: f.authorization } });
	assert.equal(singletonResponse.statusCode, 200, singletonResponse.body);
	const singletonBody = singletonResponse.json();
	assert.equal(singletonBody.notification_groups.length, 3);
	assert.equal(singletonBody.accounts.length, 1);
	assert.equal(singletonBody.statuses.length, 1);
	assert.deepEqual(singletonBody.partial_accounts, []);
	assert.deepEqual(singletonBody.notification_groups.map((group: Json) => group.group_key), ['ungrouped-notification-0003', 'ungrouped-notification-0002', 'ungrouped-notification-0001']);
	for (const group of singletonBody.notification_groups) {
		assert.equal(group.notifications_count, 1);
		assert.equal(typeof group.most_recent_notification_id, 'string');
		assert.equal(group.page_min_id, group.most_recent_notification_id);
		assert.equal(group.page_max_id, group.most_recent_notification_id);
		assert.deepEqual(group.sample_account_ids, ['bob']);
	}
	assert.equal(singletonBody.notification_groups[0].status_id, undefined);
	assert.equal(f.calls.some(call => call.endpoint === 'i/notifications-grouped'), false);

	const groupedResponse = await f.app.inject({ url: '/api/v2/notifications?expand_accounts=partial_avatars&grouped_types[]=favourite', headers: { authorization: f.authorization } });
	assert.equal(groupedResponse.statusCode, 200, groupedResponse.body);
	const groupedBody = groupedResponse.json();
	assert.equal(groupedBody.notification_groups.length, 2);
	assert.deepEqual(groupedBody.notification_groups.map((group: Json) => group.group_key), ['ungrouped-notification-0003', 'grouped-favourite-notification-0002']);
	assert.equal(groupedBody.notification_groups[1].notifications_count, 2);
	assert.equal(groupedBody.notification_groups[1].page_min_id, 'notification-0001');
	assert.equal(groupedBody.notification_groups[1].page_max_id, 'notification-0002');
	assert.deepEqual(groupedBody.notification_groups[1].sample_account_ids, ['bob']);
	assert.equal(f.markedRead(), 0);
});

test('distinguishes newest since_id pages from immediately newer min_id pages and emits descending links', async t => {
	const f = await fixture(t, Array.from({ length: 20 }, (_, index) => event(index + 1)));
	const request = (query: string) => f.app.inject({ url: `/api/v2/notifications?limit=3&${query}`, headers: { authorization: f.authorization } });
	assert.deepEqual(ids(await request('since_id=notification-0005')), ['notification-0020', 'notification-0019', 'notification-0018']);
	const min = await request('min_id=notification-0005');
	assert.deepEqual(ids(min), ['notification-0008', 'notification-0007', 'notification-0006']);
	assert.match(String(min.headers.link), /max_id=notification-0006[^>]*>; rel="next"/u);
	assert.match(String(min.headers.link), /min_id=notification-0008[^>]*>; rel="prev"/u);
	assert.deepEqual(ids(await request('min_id=notification-0005&max_id=notification-0008')), ['notification-0007', 'notification-0006']);
	assert.deepEqual(ids(await request('since_id=notification-0005&max_id=notification-0010')), ['notification-0009', 'notification-0008', 'notification-0007']);
});

test('fills a page after non-heart reactions, dismissed entries and hidden statuses are removed', async t => {
	const f = await fixture(t, [event(1), event(2), event(3), event(4, { type: 'reaction', reaction: '😀', note: status }), event(5, { type: 'mention', note: { ...status, isHidden: true } }), event(6, { user: alice })]);
	await f.store.put('dismissed-notification', 'alice', 'notification-0003', true);
	const response = await f.app.inject({ url: '/api/v2/notifications?limit=2&types[]=follow&account_id=bob', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(ids(response), ['notification-0002', 'notification-0001']);
	assert.ok(f.calls.length > 1);
	assert.equal(response.json().statuses.length, 0);
});

test('individual groups and account lists remain accessible beyond the latest hundred notifications', async t => {
	const f = await fixture(t, Array.from({ length: 125 }, (_, index) => event(index + 1)));
	const response = await f.app.inject({ url: '/api/v2/notifications/ungrouped-notification-0002', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(ids(response), ['notification-0002']);
	assert.equal(response.json().notification_groups[0].page_min_id, undefined);
	assert.equal(response.headers.link, undefined);
	assert.equal(f.calls.filter(call => call.endpoint === 'i/notifications').length, 2);
	const accounts = await f.app.inject({ url: '/api/v2/notifications/ungrouped-notification-0002/accounts', headers: { authorization: f.authorization } });
	assert.equal(accounts.statusCode, 200, accounts.body);
	assert.equal(accounts.json()[0].id, 'bob');
});

test('missing, malformed, hidden and unsupported individual groups return 404', async t => {
	const f = await fixture(t, [event(1, { type: 'reaction', reaction: '😀', note: status }), event(2, { type: 'mention', note: { ...status, isHidden: true } })]);
	for (const key of ['ungrouped-', 'favourite-other-1', 'ungrouped-notification-9999', 'ungrouped-notification-0001', 'ungrouped-notification-0002']) {
		const response = await f.app.inject({ url: `/api/v2/notifications/${key}`, headers: { authorization: f.authorization } });
		assert.equal(response.statusCode, 404, response.body);
	}
});

test('dismiss uses the same owner-isolated key as v1 and is idempotent', async t => {
	const f = await fixture(t, [event(1)]);
	for (let attempt = 0; attempt < 2; attempt++) {
		const response = await f.app.inject({ method: 'POST', url: '/api/v2/notifications/ungrouped-notification-0001/dismiss', headers: { authorization: f.authorization } });
		assert.equal(response.statusCode, 200, response.body);
	}
	assert.equal(await f.store.get('dismissed-notification', 'alice', 'notification-0001'), true);
	assert.equal(await f.store.get('dismissed-notification', 'bob', 'notification-0001'), undefined);
	assert.deepEqual(ids(await f.app.inject({ url: '/api/v2/notifications', headers: { authorization: f.authorization } })), []);
	assert.deepEqual(ids(await f.app.inject({ url: '/api/v2/notifications', headers: { authorization: `Bearer ${await f.token('bob')}` } })), ['notification-0001']);
	assert.equal(f.markedRead(), 0);
});

test('clear delegates native read state and hides the shared cleared boundary without hiding later arrivals', async t => {
	const f = await fixture(t, [event(1), event(2)]);
	const response = await f.app.inject({ method: 'POST', url: '/api/v2/notifications/clear', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.equal(f.markedRead(), 1);
	assert.equal(await f.store.get('notifications', 'alice', 'cleared'), 'notification-0002');
	f.events.push(event(3));
	assert.deepEqual(ids(await f.app.inject({ url: '/api/v2/notifications', headers: { authorization: f.authorization } })), ['notification-0003']);
	assert.equal((await f.app.inject({ url: '/api/v2/notifications/ungrouped-notification-0002', headers: { authorization: f.authorization } })).statusCode, 404);
});

test('unread count respects the notification marker, dismissal, filters and count cap', async t => {
	const f = await fixture(t, [event(1), event(2), event(3), event(4), event(5), event(6, { type: 'reaction', reaction: '❤', note: status })]);
	await f.store.put('marker', 'alice', 'notifications', { last_read_id: 'notification-0002', version: 1, updated_at: '2026-01-03T00:00:00Z' });
	await f.store.put('dismissed-notification', 'alice', 'notification-0004', true);
	const get = (query = '') => f.app.inject({ url: `/api/v2/notifications/unread_count${query}`, headers: { authorization: f.authorization } });
	assert.deepEqual((await get()).json(), { count: 3 });
	assert.deepEqual((await get('?exclude_types[]=favourite')).json(), { count: 2 });
	assert.deepEqual((await get('?types[]=favourite')).json(), { count: 1 });
	assert.deepEqual((await get('?account_id=alice')).json(), { count: 0 });
	assert.deepEqual((await get('?limit=1')).json(), { count: 1 });
	assert.equal(f.markedRead(), 0);
	assert.equal((await f.store.get<Json>('marker', 'alice', 'notifications'))?.last_read_id, 'notification-0002');
});

test('unread_count supports its documented larger cap independently of the native page maximum', async t => {
	const f = await fixture(t, Array.from({ length: 150 }, (_, index) => event(index + 1)));
	const response = await f.app.inject({ url: '/api/v2/notifications/unread_count?limit=125', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(response.json(), { count: 125 });
	assert.deepEqual(f.calls.map(call => call.body.limit), [100, 25]);
	assert.equal((await f.app.inject({ url: '/api/v2/notifications/unread_count?limit=1001', headers: { authorization: f.authorization } })).statusCode, 422);
});

test('read and write notification scopes are enforced separately for every route family', async t => {
	const f = await fixture(t, [event(1)]);
	const read = `Bearer ${await f.token('alice', ['read:notifications'])}`;
	const write = `Bearer ${await f.token('alice', ['write:notifications'])}`;
	for (const url of ['/api/v2/notifications', '/api/v2/notifications/unread_count', '/api/v2/notifications/ungrouped-notification-0001', '/api/v2/notifications/ungrouped-notification-0001/accounts']) {
		assert.equal((await f.app.inject({ url, headers: { authorization: read } })).statusCode, 200);
		assert.equal((await f.app.inject({ url, headers: { authorization: write } })).statusCode, 403);
		assert.equal((await f.app.inject({ url })).statusCode, 401);
	}
	assert.equal((await f.app.inject({ method: 'POST', url: '/api/v2/notifications/ungrouped-notification-0001/dismiss', headers: { authorization: read } })).statusCode, 403);
	assert.equal((await f.app.inject({ method: 'POST', url: '/api/v2/notifications/ungrouped-notification-0001/dismiss', headers: { authorization: write } })).statusCode, 200);
});

test('v1 finds an older notification across native pages and shares dismissal with v2', async t => {
	const f = await fixture(t, Array.from({ length: 125 }, (_, index) => event(index + 1)));
	const response = await f.app.inject({ url: '/api/v1/notifications/notification-0002', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.equal(response.json().id, 'notification-0002');
	assert.equal(response.json().type, 'follow');
	assert.equal(response.json().account.id, 'bob');
	assert.equal(response.headers.link, undefined);
	assert.equal(f.calls.filter(call => call.endpoint === 'i/notifications').length, 2);
	const page = await f.app.inject({ url: '/api/v1/notifications?limit=2&min_id=notification-0001', headers: { authorization: f.authorization } });
	assert.equal(page.statusCode, 200, page.body);
	assert.deepEqual(page.json().map((item: Json) => item.id), ['notification-0003', 'notification-0002']);
	assert.match(String(page.headers.link), /max_id=notification-0002[^>]*>; rel="next"/u);
	assert.equal((await f.app.inject({ method: 'POST', url: '/api/v1/notifications/notification-0002/dismiss', headers: { authorization: f.authorization } })).statusCode, 200);
	assert.equal((await f.app.inject({ url: '/api/v2/notifications/ungrouped-notification-0002', headers: { authorization: f.authorization } })).statusCode, 404);
	assert.equal(f.markedRead(), 0);
});

test('v1 unread count scans past one page and counts only visible notifications after the marker', async t => {
	const f = await fixture(t, Array.from({ length: 150 }, (_, index) => event(index + 1, index === 49 ? { type: 'reaction', reaction: '😀', note: status } : {})));
	await f.store.put('marker', 'alice', 'notifications', { last_read_id: 'notification-0020', version: 1, updated_at: '2026-01-03T00:00:00Z' });
	await f.store.put('dismissed-notification', 'alice', 'notification-0040', true);
	const response = await f.app.inject({ url: '/api/v1/notifications/unread_count?limit=200', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(response.json(), { count: 128 });
	assert.ok(f.calls.length > 1);
	assert.equal(response.headers.link, undefined);
	const capped = await f.app.inject({ url: '/api/v1/notifications/unread_count?limit=5', headers: { authorization: f.authorization } });
	assert.equal(capped.statusCode, 200, capped.body);
	assert.deepEqual(capped.json(), { count: 5 });
	assert.equal((await f.store.get<Json>('marker', 'alice', 'notifications'))?.last_read_id, 'notification-0020');
	assert.equal(f.markedRead(), 0);
});

test('v1 and v2 detail lookup finds historical ULID notifications beyond 1000 items', async t => {
	const ulid = (index: number) => `01ARZ3NDEKTSV4RRFFQ69G${String(index).padStart(4, '0')}`;
	const events = Array.from({ length: 1050 }, (_, index) => event(index + 1, { id: ulid(index + 1) }));
	const targetId = ulid(5);
	const f = await fixture(t, events);
	const v1 = await f.app.inject({ url: `/api/v1/notifications/${targetId}`, headers: { authorization: f.authorization } });
	assert.equal(v1.statusCode, 200, v1.body);
	assert.equal(v1.json().id, targetId);
	const v2 = await f.app.inject({ url: `/api/v2/notifications/ungrouped-${targetId}`, headers: { authorization: f.authorization } });
	assert.equal(v2.statusCode, 200, v2.body);
	assert.equal(v2.json().notification_groups[0].most_recent_notification_id, targetId);
	const accounts = await f.app.inject({ url: `/api/v2/notifications/ungrouped-${targetId}/accounts`, headers: { authorization: f.authorization } });
	assert.equal(accounts.statusCode, 200, accounts.body);
	assert.equal(accounts.json()[0].id, 'bob');
	assert.equal((await f.app.inject({ method: 'POST', url: `/api/v1/notifications/${targetId}/dismiss`, headers: { authorization: f.authorization } })).statusCode, 200);
	assert.equal((await f.app.inject({ url: `/api/v1/notifications/${targetId}`, headers: { authorization: f.authorization } })).statusCode, 404);
});

test('v1 and v2 detail lookup finds historical MEIDG notifications with hex carry including trailing f and multiple fs', async t => {
	const parseMeidg = (id: string) => {
		if (!/^g[0-9a-f]{23}$/u.test(id)) return null;
		return { date: parseInt(id.slice(1, 12), 16), additional: BigInt(`0x${id.slice(12, 24)}`) };
	};
	const compareMeidg = (a: string, b: string) => {
		const pa = parseMeidg(a);
		const pb = parseMeidg(b);
		if (!pa || !pb) return 0;
		if (pa.date !== pb.date) return pa.date < pb.date ? -1 : 1;
		return pa.additional < pb.additional ? -1 : pa.additional > pb.additional ? 1 : 0;
	};
	const mkMeidg = (date: number, additional: bigint) => `g${date.toString(16).padStart(11, '0')}${additional.toString(16).padStart(12, '0')}`;
	const trailingF = mkMeidg(0x19500000001, 0x00000000000fn);
	const multiF = mkMeidg(0x19500000002, 0xffffffffffffn);
	const events: Json[] = [
		event(1, { id: trailingF }),
		event(2, { id: multiF }),
		...Array.from({ length: 1050 }, (_, index) => event(index + 3, { id: mkMeidg(0x19500000010 + index, 1n) })),
	];

	const app = Fastify();
	app.addHook('preValidation', async request => { request.query = parameters(request.query); request.body = parameters(request.body); });
	app.setErrorHandler((error, _request, reply) => reply.code(error instanceof NativeError ? error.status : (error as { statusCode?: number }).statusCode ?? 500).send({ error: (error as Error).message }));
	const store = new CompatStore(':memory:');
	const { client } = await store.createClient({ name: 'MEIDG', scopes: ['read', 'write'], redirectUris: ['client://callback'] });
	const token = (await store.createGrant({ clientId: client.id, kind: 'user', userId: 'alice', scopes: ['read', 'write'], nativeToken: 'native-alice' })).token;
	const authorization = `Bearer ${token}`;
	const calls: Array<{ endpoint: string; body: Json }> = [];
	const native = new NativeClient({ baseUrl: 'http://native.example', publicUrl: 'https://social.example', transport: async request => {
		const endpoint = new URL(request.url).pathname.slice(5);
		if (endpoint === 'ping') return { status: 200, body: '{"pong":0}' };
		const body = JSON.parse(String(request.body));
		calls.push({ endpoint, body });
		if (endpoint === 'notes/state') return { status: 200, body: '{"isFavorited":false,"isMutedThread":false}' };
		if (endpoint === 'users/show') {
			if (Array.isArray(body.userIds)) {
				return { status: 200, body: JSON.stringify(body.userIds.map((id: string) => ({ ...bob, id, pinnedNoteIds: [] }))) };
			}
			return { status: 200, body: JSON.stringify({ ...bob, pinnedNoteIds: [] }) };
		}
		assert.equal(endpoint, 'i/notifications');
		if (body.untilId && !parseMeidg(body.untilId)) return { status: 200, body: '[]' };
		if (body.sinceId && !parseMeidg(body.sinceId)) return { status: 200, body: '[]' };
		const ascending = body.sinceId && !body.untilId;
		const rows = events
			.filter(item => (!body.sinceId || compareMeidg(item.id, body.sinceId) > 0) && (!body.untilId || compareMeidg(item.id, body.untilId) < 0))
			.sort((a, b) => (ascending ? 1 : -1) * compareMeidg(a.id, b.id))
			.slice(0, body.limit);
		return { status: 200, body: JSON.stringify(rows) };
	} });
	registerNotifications(new Routes(app, { store, native, entities: new EntityConverter('https://social.example'), publicUrl: 'https://social.example' }));
	t.after(async () => { await app.close(); await store.close(); });

	const listed = await app.inject({ url: `/api/v1/notifications?limit=2&max_id=${mkMeidg(0x19500000010, 1n)}`, headers: { authorization } });
	assert.equal(listed.statusCode, 200, listed.body);
	const listedIds = listed.json().map((item: Json) => item.id);
	assert.deepEqual(listedIds, [multiF, trailingF]);

	for (const targetId of listedIds) {
		const beforeCalls = calls.filter(call => call.endpoint === 'i/notifications').length;
		const v1 = await app.inject({ url: `/api/v1/notifications/${targetId}`, headers: { authorization } });
		assert.equal(v1.statusCode, 200, v1.body);
		assert.equal(v1.json().id, targetId);
	assert.equal(calls.filter(call => call.endpoint === 'i/notifications').length - beforeCalls, 1, 'MEIDG probe must locate target in a single bounded call');

		const v2 = await app.inject({ url: `/api/v2/notifications/ungrouped-${targetId}`, headers: { authorization } });
		assert.equal(v2.statusCode, 200, v2.body);
		assert.equal(v2.json().notification_groups[0].most_recent_notification_id, targetId);

		const accounts = await app.inject({ url: `/api/v2/notifications/ungrouped-${targetId}/accounts`, headers: { authorization } });
		assert.equal(accounts.statusCode, 200, accounts.body);
		assert.equal(accounts.json()[0].id, 'bob');
	}

	assert.equal((await app.inject({ method: 'POST', url: `/api/v1/notifications/${trailingF}/dismiss`, headers: { authorization } })).statusCode, 200);
	assert.equal((await app.inject({ url: `/api/v1/notifications/${trailingF}`, headers: { authorization } })).statusCode, 404);
});

test('filtered unread_count with limit=1 scans beyond 10 non-matching native notifications', async t => {
	const items = [
		event(1, { type: 'mention', note: status }),
		...Array.from({ length: 12 }, (_, index) => event(index + 2)),
	];
	const f = await fixture(t, items);
	const response = await f.app.inject({ url: '/api/v1/notifications/unread_count?limit=1&types[]=mention', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(response.json(), { count: 1 });
});

test('batches status hydration across multiple distinct notes in a single notification page', async t => {
	const carol = { id: 'carol', username: 'carol', createdAt: '2026-01-01T00:00:00Z' };
	const dave = { id: 'dave', username: 'dave', createdAt: '2026-01-01T00:00:00Z' };
	const f = await fixture(t, [
		event(1, { type: 'mention', user: bob, note: { ...status, id: 'note-1', userId: 'bob', user: bob } }),
		event(2, { type: 'mention', user: carol, note: { ...status, id: 'note-2', userId: 'carol', user: carol } }),
		event(3, { type: 'mention', user: dave, note: { ...status, id: 'note-3', userId: 'dave', user: dave } }),
	]);
	const response = await f.app.inject({ url: '/api/v1/notifications?limit=10', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.equal(response.json().length, 3);
	const userShowCalls = f.calls.filter(call => call.endpoint === 'users/show');
	assert.equal(userShowCalls.length, 1);
	assert.deepEqual([...userShowCalls[0].body.userIds].sort(), ['bob', 'carol', 'dave']);
});

test('notifications backfill UserDetailed accounts and unwrap renote notifications to the target status', async t => {
	const liteBob = { id: 'bob', username: 'bob', name: 'Bob', host: null };
	const detailedBob = { ...liteBob, createdAt: '2024-07-08T09:10:11.000Z', isLocked: true, followersCount: 21, followingCount: 9, notesCount: 55, pinnedNoteIds: [] };
	const detailedAlice = { ...alice, createdAt: '2023-01-01T00:00:00.000Z', followersCount: 3, pinnedNoteIds: [] };
	const app = Fastify();
	app.addHook('preValidation', async request => { request.query = parameters(request.query); request.body = parameters(request.body); });
	app.setErrorHandler((error, _request, reply) => reply.code(error instanceof NativeError ? error.status : (error as { statusCode?: number }).statusCode ?? 500).send({ error: (error as Error).message }));
	const store = new CompatStore(':memory:');
	const { client } = await store.createClient({ name: 'Notifications', scopes: ['read', 'write'], redirectUris: ['client://callback'] });
	const token = (await store.createGrant({ clientId: client.id, kind: 'user', userId: 'alice', scopes: ['read', 'write'], nativeToken: 'native-alice' })).token;
	const original = { ...status, id: 'original-note', text: 'Original target', userId: 'alice', user: { id: 'alice', username: 'alice' } };
	const wrapper = { id: 'renote-wrapper', userId: 'bob', user: liteBob, visibility: 'public', text: null, renoteId: original.id, renote: original, createdAt: '2026-01-02T00:00:00Z', files: [] };
	const rows = [
		{ id: 'notif-2', type: 'follow', user: liteBob, createdAt: '2026-01-03T00:00:00Z' },
		{ id: 'notif-1', type: 'renote', user: liteBob, note: wrapper, createdAt: '2026-01-02T00:00:00Z' },
	];
	const native = new NativeClient({ baseUrl: 'http://native.example', publicUrl: 'https://social.example', transport: async request => {
		const endpoint = new URL(request.url).pathname.slice(5);
		if (endpoint === 'ping') return { status: 200, body: '{"pong":0}' };
		const body = JSON.parse(String(request.body));
		if (endpoint === 'notes/state') return { status: 200, body: '{"isFavorited":false,"isMutedThread":false}' };
		if (endpoint === 'users/show') {
			const mapUser = (id: string) => id === 'bob' ? detailedBob : detailedAlice;
			return { status: 200, body: JSON.stringify(Array.isArray(body.userIds) ? body.userIds.map(mapUser) : mapUser(body.userId)) };
		}
		if (endpoint === 'i/notifications') return { status: 200, body: JSON.stringify(rows) };
		return { status: 404, body: '{}' };
	} });
	registerNotifications(new Routes(app, { store, native, entities: new EntityConverter('https://social.example'), publicUrl: 'https://social.example' }));
	t.after(async () => { await app.close(); await store.close(); });

	const v1 = await app.inject({ url: '/api/v1/notifications', headers: { authorization: `Bearer ${token}` } });
	assert.equal(v1.statusCode, 200, v1.body);
	const items = v1.json();
	assert.equal(items.length, 2);
	assert.equal(items[0].account.created_at, '2024-07-08T09:10:11.000Z');
	assert.equal(items[0].account.locked, true);
	assert.equal(items[0].account.followers_count, 21);
	assert.equal(items[1].type, 'reblog');
	assert.equal(items[1].account.id, 'bob');
	assert.equal(items[1].status.id, 'original-note');
	assert.equal(items[1].status.account.followers_count, 3);

	const v2 = await app.inject({ url: '/api/v2/notifications', headers: { authorization: `Bearer ${token}` } });
	assert.equal(v2.statusCode, 200, v2.body);
	const grouped = v2.json();
	assert.equal(grouped.notification_groups.find((item: Json) => item.type === 'reblog').status_id, 'original-note');
	assert.equal(grouped.statuses[0].id, 'original-note');
	assert.equal(grouped.accounts.find((item: Json) => item.id === 'bob').followers_count, 21);
});

test('v2 notifications consume native reaction:grouped and renote:grouped, filter custom reactions, unwrap target notes, and support detail/accounts/dismiss/unread_count', async t => {
	const carol = { id: 'carol', username: 'carol', createdAt: '2026-01-01T00:00:00Z' };
	const dave = { id: 'dave', username: 'dave', createdAt: '2026-01-01T00:00:00Z' };
	const renoteTarget = { ...status, id: 'renote-target', text: 'Reblog target' };
	const renoteWrapper = { id: 'wrapper-1', userId: 'bob', user: bob, visibility: 'public', text: null, renoteId: 'renote-target', renote: renoteTarget, createdAt: '2026-01-02T00:00:00Z', files: [] };
	const groupedRows: Json[] = [
		{
			id: 'notif-only-custom',
			type: 'reaction:grouped',
			createdAt: '2026-01-05T00:00:00Z',
			note: status,
			reactions: [{ user: bob, reaction: '🎉' }, { user: carol, reaction: '👍' }],
		},
		{
			id: 'notif-mixed-fav',
			type: 'reaction:grouped',
			createdAt: '2026-01-04T00:00:00Z',
			note: status,
			reactions: [
				{ user: dave, reaction: '❤' },
				{ user: bob, reaction: '🎉' },
				{ user: carol, reaction: '❤️' },
			],
		},
		{
			id: 'notif-renotes',
			type: 'renote:grouped',
			createdAt: '2026-01-03T00:00:00Z',
			note: renoteWrapper,
			users: [bob, carol],
		},
	];
	const f = await fixture(t, [], groupedRows);
	const list = await f.app.inject({
		url: '/api/v2/notifications?grouped_types[]=favourite&grouped_types[]=reblog',
		headers: { authorization: f.authorization },
	});
	assert.equal(list.statusCode, 200, list.body);
	const body = list.json();
	assert.equal(body.notification_groups.length, 2);

	const favGroup = body.notification_groups[0];
	assert.equal(favGroup.type, 'favourite');
	assert.equal(favGroup.group_key, 'grouped-favourite-notif-mixed-fav');
	assert.equal(favGroup.notifications_count, 2);
	assert.deepEqual(favGroup.sample_account_ids, ['dave', 'carol']);
	assert.equal(favGroup.status_id, status.id);

	const reblogGroup = body.notification_groups[1];
	assert.equal(reblogGroup.type, 'reblog');
	assert.equal(reblogGroup.group_key, 'grouped-reblog-notif-renotes');
	assert.equal(reblogGroup.notifications_count, 2);
	assert.deepEqual(reblogGroup.sample_account_ids, ['bob', 'carol']);
	assert.equal(reblogGroup.status_id, 'renote-target');
	assert.ok(body.statuses.some((item: Json) => item.id === 'renote-target'));

	const unread = await f.app.inject({
		url: '/api/v2/notifications/unread_count?grouped_types[]=favourite&grouped_types[]=reblog',
		headers: { authorization: f.authorization },
	});
	assert.equal(unread.statusCode, 200, unread.body);
	assert.deepEqual(unread.json(), { count: 2 });

	const detail = await f.app.inject({
		url: `/api/v2/notifications/${favGroup.group_key}`,
		headers: { authorization: f.authorization },
	});
	assert.equal(detail.statusCode, 200, detail.body);
	assert.equal(detail.json().notification_groups[0].notifications_count, 2);
	assert.equal(detail.json().notification_groups[0].page_min_id, undefined);
	assert.deepEqual(detail.json().accounts.map((a: Json) => a.id), ['dave', 'carol']);

	const groupAccounts = await f.app.inject({
		url: `/api/v2/notifications/${reblogGroup.group_key}/accounts`,
		headers: { authorization: f.authorization },
	});
	assert.equal(groupAccounts.statusCode, 200, groupAccounts.body);
	assert.deepEqual(groupAccounts.json().map((a: Json) => a.id), ['bob', 'carol']);

	const dismissed = await f.app.inject({
		method: 'POST',
		url: `/api/v2/notifications/${favGroup.group_key}/dismiss`,
		headers: { authorization: f.authorization },
	});
	assert.equal(dismissed.statusCode, 200, dismissed.body);
	assert.equal((await f.app.inject({ url: `/api/v2/notifications/${favGroup.group_key}`, headers: { authorization: f.authorization } })).statusCode, 404);
	const afterDismiss = await f.app.inject({
		url: '/api/v2/notifications?grouped_types[]=favourite&grouped_types[]=reblog',
		headers: { authorization: f.authorization },
	});
	assert.deepEqual(afterDismiss.json().notification_groups.map((g: Json) => g.group_key), ['grouped-reblog-notif-renotes']);
});

test('v2 grouped notifications use newestId for ascending min_id cursors, page_max_id, and most_recent_notification_id', async t => {
	const carol = { id: 'carol', username: 'carol', createdAt: '2026-01-01T00:00:00Z' };
	const groupedRows: Json[] = [
		{
			id: 'notif-0101',
			newestId: 'notif-0102',
			type: 'reaction:grouped',
			createdAt: '2026-01-04T00:00:05Z',
			note: status,
			reactions: [
				{ user: bob, reaction: '❤️' },
				{ user: carol, reaction: '❤' },
			],
		},
	];
	const f = await fixture(t, [], groupedRows);
	const page1 = await f.app.inject({
		url: '/api/v2/notifications?grouped_types[]=favourite&min_id=notif-0100',
		headers: { authorization: f.authorization },
	});
	assert.equal(page1.statusCode, 200, page1.body);
	const body1 = page1.json();
	assert.equal(body1.notification_groups.length, 1);
	const grp = body1.notification_groups[0];
	assert.equal(grp.most_recent_notification_id, 'notif-0102');
	assert.equal(grp.page_min_id, 'notif-0101');
	assert.equal(grp.page_max_id, 'notif-0102');
	assert.equal(grp.group_key, 'grouped-favourite-notif-0102');

	const linkHeader = String(page1.headers.link ?? '');
	assert.match(linkHeader, /min_id=notif-0102[^>]*>; rel="prev"/u);
	assert.match(linkHeader, /max_id=notif-0101[^>]*>; rel="next"/u);

	const page2 = await f.app.inject({
		url: '/api/v2/notifications?grouped_types[]=favourite&min_id=notif-0102',
		headers: { authorization: f.authorization },
	});
	assert.equal(page2.statusCode, 200, page2.body);
	assert.equal(page2.json().notification_groups.length, 0);
});

test('v2 grouped notifications split straddling native groups across since_id and cleared boundaries without leaking older favourites', async t => {
	const carol = { id: 'carol', username: 'carol', createdAt: '2026-01-01T00:00:00Z' };
	const rawEvents: Json[] = [
		{
			id: 'notif-0101',
			type: 'reaction',
			createdAt: '2026-01-04T00:00:01Z',
			user: carol,
			note: status,
			reaction: '❤️',
		},
		{
			id: 'notif-0102',
			type: 'reaction',
			createdAt: '2026-01-04T00:00:05Z',
			user: bob,
			note: status,
			reaction: '🎉',
		},
	];
	const groupedRows: Json[] = [
		{
			id: 'notif-0101',
			newestId: 'notif-0102',
			type: 'reaction:grouped',
			createdAt: '2026-01-04T00:00:05Z',
			note: status,
			reactions: [
				{ user: bob, reaction: '🎉' },
				{ user: carol, reaction: '❤️' },
			],
		},
	];
	const f = await fixture(t, rawEvents, groupedRows);
	const sinceRes = await f.app.inject({
		url: '/api/v2/notifications?grouped_types[]=favourite&since_id=notif-0101',
		headers: { authorization: f.authorization },
	});
	assert.equal(sinceRes.statusCode, 200, sinceRes.body);
	assert.equal(sinceRes.json().notification_groups.length, 0);

	await f.store.put('notifications', 'alice', 'cleared', 'notif-0101');
	const clearedRes = await f.app.inject({
		url: '/api/v2/notifications?grouped_types[]=favourite',
		headers: { authorization: f.authorization },
	});
	assert.equal(clearedRes.statusCode, 200, clearedRes.body);
	assert.equal(clearedRes.json().notification_groups.length, 0);

	const dave = { id: 'dave', username: 'dave', createdAt: '2026-01-01T00:00:00Z' };
	const dismissRaw: Json[] = [
		{ id: 'notif-0201', type: 'reaction', createdAt: '2026-01-04T00:01:01Z', user: carol, note: status, reaction: '❤️' },
		{ id: 'notif-0202', type: 'reaction', createdAt: '2026-01-04T00:01:02Z', user: bob, note: status, reaction: '❤️' },
		{ id: 'notif-0203', type: 'reaction', createdAt: '2026-01-04T00:01:03Z', user: dave, note: status, reaction: '❤️' },
	];
	const dismissGrouped: Json[] = [
		{
			id: 'notif-0201',
			newestId: 'notif-0203',
			type: 'reaction:grouped',
			createdAt: '2026-01-04T00:01:03Z',
			note: status,
			reactions: [
				{ user: dave, reaction: '❤️' },
				{ user: bob, reaction: '❤️' },
				{ user: carol, reaction: '❤️' },
			],
		},
	];
	const f2 = await fixture(t, dismissRaw, dismissGrouped);
	await f2.store.put('notifications', 'alice', 'cleared', 'notif-0201');
	const beforeDismiss = await f2.app.inject({
		url: '/api/v2/notifications?grouped_types[]=favourite',
		headers: { authorization: f2.authorization },
	});
	assert.equal(beforeDismiss.statusCode, 200, beforeDismiss.body);
	assert.equal(beforeDismiss.json().notification_groups.length, 1);
	assert.equal(beforeDismiss.json().notification_groups[0].group_key, 'grouped-favourite-notif-0203');
	assert.equal(beforeDismiss.json().notification_groups[0].notifications_count, 2);

	const dismissRes = await f2.app.inject({
		method: 'POST',
		url: '/api/v2/notifications/grouped-favourite-notif-0203/dismiss',
		headers: { authorization: f2.authorization },
	});
	assert.equal(dismissRes.statusCode, 200, dismissRes.body);

	const afterGroupDismiss = await f2.app.inject({
		url: '/api/v2/notifications?grouped_types[]=favourite',
		headers: { authorization: f2.authorization },
	});
	assert.equal(afterGroupDismiss.statusCode, 200, afterGroupDismiss.body);
	assert.equal(afterGroupDismiss.json().notification_groups.length, 0);

	const unreadAfterDismiss = await f2.app.inject({
		url: '/api/v2/notifications/unread_count?grouped_types[]=favourite',
		headers: { authorization: f2.authorization },
	});
	assert.deepEqual(unreadAfterDismiss.json(), { count: 0 });
});
