/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import WebSocket, { WebSocketServer } from 'ws';
import { EntityConverter } from '../src/entities.js';
import { NativeClient } from '../src/native-client.js';
import { CompatStore } from '../src/store.js';
import { attachStreaming } from '../src/streaming.js';
import type { Json } from '../src/types.js';

class Inbox {
	readonly received: Json[] = [];
	private readonly pending: Json[] = [];
	private readonly listeners = new Set<() => void>();

	constructor(socket: WebSocket) {
		socket.on('message', data => {
			const message: Json = JSON.parse(data.toString());
			this.received.push(message);
			this.pending.push(message);
			for (const listener of this.listeners) listener();
		});
	}

	take(predicate: (message: Json) => boolean, timeout = 2000): Promise<Json> {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => { this.listeners.delete(check); reject(new Error(`No matching WebSocket frame: ${JSON.stringify(this.received)}`)); }, timeout);
			const check = () => {
				const index = this.pending.findIndex(predicate);
				if (index < 0) return;
				clearTimeout(timer);
				this.listeners.delete(check);
				resolve(this.pending.splice(index, 1)[0]!);
			};
			this.listeners.add(check);
			check();
		});
	}
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(accept => { resolve = accept; });
	return { promise, resolve };
}

const alice = { id: 'alice', username: 'alice', name: 'Alice', host: null, createdAt: '2026-09-01T00:00:00.000Z' };
const bob = { id: 'bob', username: 'bob', name: 'Bob', host: null, createdAt: '2026-09-01T00:00:00.000Z' };

function note(id: string, overrides: Json = {}): Json {
	return {
		id, user: bob, userId: bob.id, createdAt: '2026-09-11T00:00:00.000Z', text: `Native ${id}`,
		visibility: 'public', cw: null, fileIds: [], files: [], tags: [], reactions: {}, renote: null,
		...overrides,
	};
}

type NativeSession = {
	socket: WebSocket;
	commands: Inbox;
	channels: Map<string, { name: string; params: Json }>;
};

async function fixture(options: { heartbeatMs?: number } = {}) {
	const store = new CompatStore(':memory:');
	const { client } = await store.createClient({ name: 'Streaming test', redirectUris: ['https://client.example/callback'], scopes: ['read', 'write'] });
	const grant = (scopes = ['read'], userId = alice.id, nativeToken = 'native-alice') => store.createGrant({ clientId: client.id, kind: 'user', userId, nativeToken, scopes });
	const { token } = await grant();
	const notes = new Map<string, Json>();
	const states = new Map<string, { isFavorited: boolean; isMutedThread: boolean }>();
	const users = new Map<string, Json>([[alice.id, { ...alice, pinnedNoteIds: [] }], [bob.id, { ...bob, pinnedNoteIds: [] }]]);
	const calls: Array<{ endpoint: string; body: Json; authorization?: string }> = [];
	const nativeSessions: NativeSession[] = [];
	let validNativeToken = true;
	let beforeCall: ((endpoint: string, body: Json) => Promise<void>) | undefined;
	const nativeServer = createServer((request, response) => {
		void (async () => {
			let raw = '';
			for await (const chunk of request) raw += chunk.toString();
			const body: Json = raw ? JSON.parse(raw) : {};
			const endpoint = new URL(request.url!, 'http://native.test').pathname.slice('/api/'.length);
			calls.push({ endpoint, body, authorization: request.headers.authorization });
			if (beforeCall) await beforeCall(endpoint, body);
			response.setHeader('content-type', 'application/json');
			if (!validNativeToken || request.headers.authorization !== 'Bearer native-alice') {
				response.statusCode = 401;
				response.end(JSON.stringify({ error: { code: 'AUTHENTICATION_FAILED', message: 'Invalid credential' } }));
				return;
			}
			let result: unknown;
			if (endpoint === 'i') result = alice;
			else if (endpoint === 'ping') result = { pong: 1 };
			else if (endpoint === 'notes/show') result = notes.get(body.noteId);
			else if (endpoint === 'notes/state') result = notes.has(body.noteId) ? states.get(body.noteId) ?? { isFavorited: false, isMutedThread: false } : undefined;
			else if (endpoint === 'users/lists/show') result = body.listId === 'foreign' ? undefined : { id: body.listId, userId: alice.id };
			else if (endpoint === 'users/show') result = Array.isArray(body.userIds) ? [...users.values()].filter(user => body.userIds.includes(user.id)) : users.get(body.userId);
			else if (endpoint === 'notes/conversation') {
				const ancestors: Json[] = [];
				let current = notes.get(body.noteId);
				while (current?.replyId && ancestors.length < 100) {
					current = notes.get(current.replyId);
					if (current) ancestors.push(current);
				}
				result = ancestors;
			} else if (endpoint === 'notes/direct-messages') {
				result = [...notes.values()]
					.filter(value => value.visibility === 'specified' && Array.isArray(value.visibleUserIds) && value.visibleUserIds.some((id: string) => id && id !== value.userId) && (value.userId === alice.id || value.visibleUserIds.includes(alice.id)) && (!body.untilId || value.id < body.untilId))
					.sort((a, b) => b.id.localeCompare(a.id))
					.slice(0, body.limit ?? 100);
			} else if (endpoint === 'notes/mentions' || endpoint === 'users/notes') result = [];
			if (result == null) {
				response.statusCode = endpoint === 'users/lists/show' ? 400 : 404;
				response.end(JSON.stringify({ error: { code: endpoint === 'notes/show' ? 'NO_SUCH_NOTE' : 'NO_SUCH_LIST', message: 'Not found' } }));
			} else response.end(JSON.stringify(result));
		})().catch(() => { response.statusCode = 500; response.end('{}'); });
	});
	const nativeWss = new WebSocketServer({ server: nativeServer, path: '/streaming' });
	nativeWss.on('connection', (socket, request) => {
		assert.equal(new URL(request.url!, 'http://native.test').searchParams.get('i'), 'native-alice');
		const session: NativeSession = { socket, commands: new Inbox(socket), channels: new Map() };
		nativeSessions.push(session);
		socket.on('message', data => {
			const frame: Json = JSON.parse(data.toString());
			if (frame.type === 'connect') {
				session.channels.set(frame.body.id, { name: frame.body.channel, params: frame.body.params });
				socket.send(JSON.stringify({ type: 'connected', body: { id: frame.body.id } }));
			} else if (frame.type === 'disconnect') session.channels.delete(frame.body.id);
		});
	});
	nativeServer.listen(0, '127.0.0.1');
	await once(nativeServer, 'listening');
	const nativeUrl = `http://127.0.0.1:${(nativeServer.address() as AddressInfo).port}`;
	const gateway = createServer((_request, response) => { response.statusCode = 404; response.end(); });
	const bridge = attachStreaming(gateway, { native: new NativeClient({ baseUrl: nativeUrl, publicUrl: 'https://social.example' }), entities: new EntityConverter('https://social.example'), store, publicUrl: 'https://social.example', ...(options.heartbeatMs !== undefined ? { heartbeatMs: options.heartbeatMs } : {}) });
	gateway.listen(0, '127.0.0.1');
	await once(gateway, 'listening');
	const gatewayUrl = `ws://127.0.0.1:${(gateway.address() as AddressInfo).port}/api/v1/streaming`;
	const clients: WebSocket[] = [];
	const connect = async (query: Json = {}, credential = token, header = false) => {
		const url = new URL(gatewayUrl);
		if (!header) url.searchParams.set('access_token', credential);
		for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
		const socket = new WebSocket(url, header ? { headers: { authorization: `Bearer ${credential}` } } : {});
		clients.push(socket);
		const messages = new Inbox(socket);
		await once(socket, 'open');
		return { socket, messages, native: nativeSessions.at(-1)! };
	};
	const failedUpgrade = async (query: Json = {}, credential?: string, authorization?: string) => {
		const url = new URL(gatewayUrl);
		if (credential != null) url.searchParams.set('access_token', credential);
		for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
		const socket = new WebSocket(url, { headers: authorization ? { authorization } : {} });
		clients.push(socket);
		socket.on('error', () => undefined);
		return await new Promise<number>((resolve, reject) => {
			const timeout = setTimeout(() => reject(new Error('Expected a rejected upgrade')), 2000);
			socket.once('unexpected-response', (_request, response) => {
				clearTimeout(timeout);
				response.resume();
				socket.terminate();
				resolve(response.statusCode!);
			});
			socket.once('open', () => { clearTimeout(timeout); reject(new Error('Unexpected successful upgrade')); });
		});
	};
	return {
		store, client, token, grant, notes, states, users, calls, connect, failedUpgrade, gateway, gatewayUrl, nativeUrl, nativeSessions, bridge,
		setBeforeCall(callback: typeof beforeCall) { beforeCall = callback; },
		revokeNative() { validNativeToken = false; },
		async close() {
			for (const socket of clients) socket.terminate();
			await bridge.close();
			await new Promise<void>(resolve => gateway.close(() => resolve()));
			for (const socket of nativeWss.clients) socket.terminate();
			await new Promise<void>(resolve => nativeWss.close(() => resolve()));
			nativeServer.closeAllConnections();
			await new Promise<void>(resolve => nativeServer.close(() => resolve()));
			await store.close();
		},
	};
}

async function channel(session: NativeSession, name: string, matches: (params: Json) => boolean = () => true): Promise<string> {
	const frame = await session.commands.take(message => message.type === 'connect' && message.body.channel === name && matches(message.body.params));
	return frame.body.id;
}

function emit(session: NativeSession, channelId: string, type: string, body: Json): void {
	session.socket.send(JSON.stringify({ type: 'channel', body: { id: channelId, type, body } }));
}

function change(session: NativeSession, id: string, type: 'updated' | 'deleted'): void {
	session.socket.send(JSON.stringify({ type: 'noteUpdated', body: { id, type, body: { text: 'An untrusted stale event body' } } }));
}

test('rejects missing, app, mismatched, revoked, and insufficiently scoped grants before upgrading', async t => {
	const f = await fixture();
	t.after(() => f.close());
	assert.equal(await f.failedUpgrade(), 401);
	assert.equal(await f.failedUpgrade({}, 'unknown-token'), 401);
	const app = await f.store.createGrant({ clientId: f.client.id, kind: 'app', scopes: ['read'] });
	assert.equal(await f.failedUpgrade({}, app.token), 401);
	assert.equal(await f.failedUpgrade({}, (await f.grant(['write'])).token), 403);
	assert.equal(await f.failedUpgrade({}, (await f.grant(['read'], bob.id)).token), 401);
	assert.equal(await f.failedUpgrade({}, f.token, 'Basic unsupported'), 401);
	assert.equal(await f.failedUpgrade({}, f.token, 'Bearer other-token'), 401);
	assert.equal(await f.failedUpgrade({ stream: 'unknown' }, f.token), 400);
	assert.equal(await f.failedUpgrade({ stream: 'hashtag' }, f.token), 400);
	assert.equal(await f.failedUpgrade({ stream: 'list', list: 'foreign' }, f.token), 404);
	f.revokeNative();
	assert.equal(await f.failedUpgrade({}, f.token), 401);
});

test('uses the native user token over real HTTP and WebSocket and emits fresh status entities', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'user' }, f.token, true);
	const home = await channel(c.native, 'homeTimeline');
	f.notes.set('first', note('first', { text: 'Fresh native content' }));
	emit(c.native, home, 'note', note('first', { text: 'Stale streaming content' }));
	const received = await c.messages.take(message => message.event === 'update');
	assert.deepEqual(received.stream, ['user']);
	assert.equal(typeof received.payload, 'string');
	assert.equal(JSON.parse(received.payload).content, '<p>Fresh native content</p>');
	assert.ok(f.calls.every(call => call.authorization === 'Bearer native-alice'));
	assert.ok(f.calls.every(call => !Object.hasOwn(call.body, 'i')));
	await c.native.commands.take(message => message.type === 'subNote' && message.body.id === 'first');
});

test('shares compatibility metadata and context filters with REST and signals filter revisions', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'user' });
	const home = await channel(c.native, 'homeTimeline');
	const main = await channel(c.native, 'main');
	await f.store.put('status', bob.id, 'filtered', { language: 'ja', sensitive: true });
	await f.store.put('bookmark', alice.id, 'filtered', true);
	await f.store.put('thread-mute', alice.id, 'filtered', false);
	await f.store.put('pin', alice.id, 'filtered', false);
	await f.store.put('reblog', alice.id, 'filtered', 'deleted-boost');
	f.states.set('filtered', { isFavorited: false, isMutedThread: true });
	f.users.get(bob.id)!.pinnedNoteIds = ['filtered'];
	await f.store.put('filter', alice.id, 'home-filter', { id: 'home-filter', title: 'Home rule', context: ['home'], expires_at: null, filter_action: 'warn', keywords: [{ id: 'keyword', keyword: 'Native', whole_word: true }], statuses: [] });
	await f.store.put('filter-revision', alice.id, 'current', 'updated');
	f.notes.set('filtered', note('filtered'));
	emit(c.native, home, 'note', { id: 'filtered' });
	const revision = await c.messages.take(message => message.event === 'filters_changed');
	assert.deepEqual(revision, { stream: ['user'], event: 'filters_changed' });
	const status = JSON.parse((await c.messages.take(message => message.event === 'update')).payload);
	assert.equal(status.language, 'ja');
	assert.equal(status.sensitive, true);
	assert.equal(status.bookmarked, false);
	assert.equal(status.muted, true);
	assert.equal(status.pinned, true);
	assert.equal(status.reblogged, undefined);
	assert.equal(await f.store.get('reblog', alice.id, 'filtered'), undefined);
	assert.deepEqual(status.filtered.map((match: Json) => match.filter.id), ['home-filter']);
	f.states.set('filtered', { isFavorited: true, isMutedThread: false });
	f.users.get(bob.id)!.pinnedNoteIds = [];
	emit(c.native, main, 'notification', { id: 'mention-filtered', type: 'mention', user: bob, note: { id: 'filtered' }, createdAt: '2026-09-11T00:00:00.000Z' });
	const notification = JSON.parse((await c.messages.take(message => message.event === 'notification')).payload);
	assert.equal(notification.status.language, 'ja');
	assert.equal(notification.status.bookmarked, true);
	assert.equal(notification.status.muted, false);
	assert.equal(notification.status.pinned, false);
	assert.deepEqual(notification.status.filtered, []);
	assert.equal(c.messages.received.filter(message => message.event === 'filters_changed').length, 1);
});

test('keeps notification-only grants scoped when subscribing and receiving native events', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const token = (await f.grant(['read:notifications'])).token;
	const c = await f.connect({ stream: 'user' }, token);
	const main = await channel(c.native, 'main');
	c.socket.send(JSON.stringify({ type: 'subscribe', stream: 'public' }));
	assert.equal((await c.messages.take(message => message.status === 403)).status, 403);
	f.notes.set('private', note('private'));
	f.notes.set('dm-restricted', note('dm-restricted', { visibility: 'specified', visibleUserIds: [alice.id], text: '@alice restricted dm' }));
	emit(c.native, main, 'mention', note('private'));
	emit(c.native, main, 'mention', { id: 'dm-restricted', visibility: 'specified' });
	emit(c.native, main, 'notification', { id: 'follow-notification', type: 'follow', user: bob, createdAt: '2026-09-11T00:00:00.000Z' });
	const received = await c.messages.take(message => message.event === 'notification');
	assert.deepEqual(received.stream, ['user']);
	assert.equal(JSON.parse(received.payload).type, 'follow');
	assert.equal(c.messages.received.filter(message => message.event === 'update' || message.event === 'conversation').length, 0);
	assert.equal([...c.native.channels.values()].some(value => value.name === 'homeTimeline'), false);
});

test('preserves full hashtag and list identities while sharing native public channels safely', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect();
	for (const target of [{ stream: 'hashtag', tag: 'foo' }, { stream: 'hashtag', tag: 'bar' }, { stream: 'list', list: 'list-one' }, { stream: 'public' }, { stream: 'public:remote' }]) {
		c.socket.send(JSON.stringify({ type: 'subscribe', ...target }));
	}
	const foo = await channel(c.native, 'hashtag', params => params.q[0][0] === 'foo');
	const bar = await channel(c.native, 'hashtag', params => params.q[0][0] === 'bar');
	const list = await channel(c.native, 'userList');
	const global = await channel(c.native, 'globalTimeline');
	f.notes.set('tag-foo', note('tag-foo', { tags: ['foo'] }));
	f.notes.set('tag-bar', note('tag-bar', { tags: ['bar'] }));
	f.notes.set('list-note', note('list-note'));
	emit(c.native, foo, 'note', { id: 'tag-foo' });
	emit(c.native, bar, 'note', { id: 'tag-bar' });
	emit(c.native, list, 'note', { id: 'list-note' });
	assert.deepEqual((await c.messages.take(message => JSON.parse(message.payload ?? '{}').id === 'tag-foo')).stream, ['hashtag', 'foo']);
	assert.deepEqual((await c.messages.take(message => JSON.parse(message.payload ?? '{}').id === 'tag-bar')).stream, ['hashtag', 'bar']);
	assert.deepEqual((await c.messages.take(message => JSON.parse(message.payload ?? '{}').id === 'list-note')).stream, ['list', 'list-one']);
	c.socket.send(JSON.stringify({ type: 'unsubscribe', stream: 'public' }));
	c.socket.send(JSON.stringify({ type: 'subscribe', stream: 'hashtag', tag: 'barrier' }));
	await channel(c.native, 'hashtag', params => params.q[0][0] === 'barrier');
	f.notes.set('remote', note('remote', { user: { ...bob, host: 'remote.example' } }));
	emit(c.native, global, 'note', { id: 'remote' });
	assert.deepEqual((await c.messages.take(message => JSON.parse(message.payload ?? '{}').id === 'remote')).stream, ['public:remote']);
	assert.equal(c.messages.received.some(message => message.stream?.[0] === 'public'), false);
	c.socket.send(JSON.stringify({ type: 'unsubscribe', stream: 'public:remote' }));
	await c.native.commands.take(message => message.type === 'disconnect' && message.body.id === global);
});

test('reads compatibility state once per streamed note for all matching subscriptions', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect();
	for (const target of [{ stream: 'public' }, { stream: 'public:remote' }, { stream: 'hashtag', tag: 'barrier' }]) {
		c.socket.send(JSON.stringify({ type: 'subscribe', ...target }));
	}
	const global = await channel(c.native, 'globalTimeline');
	await channel(c.native, 'hashtag', params => params.q[0][0] === 'barrier');
	const reads: string[] = [];
	const spied = f.store as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
	for (const method of ['get', 'getMany', 'list', 'getGrant']) {
		const original = spied[method]!.bind(f.store);
		spied[method] = (...args: unknown[]) => {
			reads.push(method === 'get' || method === 'list' ? `${method}:${String(args[0])}` : method);
			return original(...args);
		};
	}
	const remote = { ...bob, host: 'remote.example' };
	const file = { id: 'file', type: 'image/png', url: 'https://remote.example/file.png', thumbnailUrl: null, isSensitive: false, properties: {} };
	for (const id of ['first-remote', 'second-remote']) {
		reads.length = 0;
		f.notes.set(id, note(id, { user: remote, fileIds: [file.id], files: [file] }));
		emit(c.native, global, 'note', { id });
		for (const stream of ['public', 'public:remote']) {
			await c.messages.take(message => message.stream?.[0] === stream && JSON.parse(message.payload ?? '{}').id === id);
		}
		const expected = ['getMany', ...(id === 'first-remote' ? ['list:filter'] : []), 'getGrant'];
		assert.deepEqual(reads.filter(read => read !== 'get:filter-revision').sort(), expected.sort());
	}
});

test('reloads edited notes, sends deletes only for delivered IDs, and suppresses hidden notifications', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'user' });
	const home = await channel(c.native, 'homeTimeline');
	const main = await channel(c.native, 'main');
	f.notes.set('editable', note('editable'));
	emit(c.native, home, 'note', { id: 'editable' });
	await c.messages.take(message => message.event === 'update');
	f.notes.set('editable', note('editable', { text: 'Edited content', updatedAt: '2026-09-11T00:01:00.000Z' }));
	change(c.native, 'editable', 'updated');
	const edited = await c.messages.take(message => message.event === 'status.update');
	assert.equal(JSON.parse(edited.payload).content, '<p>Edited content</p>');
	f.notes.set('editable', note('editable', { isHidden: true, text: 'Secret' }));
	change(c.native, 'editable', 'updated');
	assert.equal((await c.messages.take(message => message.event === 'delete')).payload, 'editable');
	change(c.native, 'never-delivered', 'deleted');
	emit(c.native, main, 'notification', { id: 'hidden-notification', type: 'mention', user: bob, note: { id: 'editable', text: 'Secret from stale frame' } });
	emit(c.native, main, 'notification', { id: 'safe-follow', type: 'follow', user: bob, createdAt: '2026-09-11T00:00:00.000Z' });
	await c.messages.take(message => message.event === 'notification');
	assert.equal(c.messages.received.some(message => String(message.payload).includes('Secret')), false);
	assert.equal(c.messages.received.some(message => message.payload === 'never-delivered'), false);
	f.notes.set('deletable', note('deletable'));
	emit(c.native, home, 'note', { id: 'deletable' });
	await c.messages.take(message => message.event === 'update');
	f.notes.delete('deletable');
	change(c.native, 'deletable', 'deleted');
	assert.equal((await c.messages.take(message => message.event === 'delete')).payload, 'deletable');
});

test('refreshes delivered boosts when their nested native note changes or disappears', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'public' });
	const global = await channel(c.native, 'globalTimeline');
	let nested = note('original');
	f.notes.set('original', nested);
	f.notes.set('boost', note('boost', { text: null, renote: nested, renoteId: nested.id }));
	emit(c.native, global, 'note', { id: 'boost' });
	await c.messages.take(message => message.event === 'update');
	await c.native.commands.take(message => message.type === 'subNote' && message.body.id === 'original');
	nested = note('original', { text: 'Updated nested content' });
	f.notes.set('original', nested);
	f.notes.set('boost', note('boost', { text: null, renote: nested, renoteId: nested.id }));
	change(c.native, 'original', 'updated');
	assert.equal(JSON.parse((await c.messages.take(message => message.event === 'status.update')).payload).reblog.content, '<p>Updated nested content</p>');
	f.notes.set('boost', note('boost', { text: null, renote: { ...nested, isHidden: true }, renoteId: nested.id }));
	change(c.native, 'original', 'deleted');
	assert.equal((await c.messages.take(message => message.event === 'delete')).payload, 'boost');
});

test('cancels an in-flight list subscription before native channel registration', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect();
	const started = deferred<void>();
	const resume = deferred<void>();
	f.setBeforeCall(async endpoint => {
		if (endpoint === 'users/lists/show') { started.resolve(); await resume.promise; }
	});
	c.socket.send(JSON.stringify({ type: 'subscribe', stream: 'list', list: 'pending-list' }));
	await started.promise;
	c.socket.send(JSON.stringify({ type: 'unsubscribe', stream: 'list', list: 'pending-list' }));
	c.socket.send(JSON.stringify({ type: 'subscribe', stream: 'public' }));
	await new Promise(resolve => setTimeout(resolve, 10));
	resume.resolve();
	await channel(c.native, 'globalTimeline');
	assert.equal([...c.native.channels.values()].some(value => value.name === 'userList'), false);
});

test('closes an active connection before emitting after compatibility grant revocation', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'public' });
	const global = await channel(c.native, 'globalTimeline');
	assert.equal(await f.store.revokeGrant(f.token, f.client.id), true);
	const closed = once(c.socket, 'close');
	f.notes.set('after-revocation', note('after-revocation'));
	emit(c.native, global, 'note', { id: 'after-revocation' });
	assert.equal((await closed)[0], 1008);
	assert.equal(c.messages.received.length, 0);
});

test('emits direct conversations from main channel without subscribing homeTimeline and deduplicates native channels', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'direct' });
	const main = await channel(c.native, 'main');
	assert.equal([...c.native.channels.values()].some(value => value.name === 'homeTimeline'), false);
	c.socket.send(JSON.stringify({ type: 'subscribe', stream: 'user' }));
	await channel(c.native, 'homeTimeline');
	assert.equal([...c.native.channels.values()].filter(value => value.name === 'main').length, 1);
	f.notes.set('100', note('100', { visibility: 'specified', visibleUserIds: [alice.id] }));
	f.notes.set('200', note('200', { visibility: 'specified', visibleUserIds: [alice.id], replyId: '100' }));
	emit(c.native, main, 'mention', { id: '200', visibility: 'specified' });
	const directMsg = await c.messages.take(message => message.event === 'conversation' && message.stream[0] === 'direct');
	const userMsg = await c.messages.take(message => message.event === 'conversation' && message.stream[0] === 'user');
	assert.equal(JSON.parse(directMsg.payload).id, '100');
	assert.equal(JSON.parse(userMsg.payload).last_status.id, '200');
	assert.deepEqual(JSON.parse(directMsg.payload).accounts.map((account: Json) => account.id), [bob.id]);
	f.notes.set('300', note('300', { visibility: 'specified', visibleUserIds: [alice.id], replyId: '100' }));
	emit(c.native, main, 'reply', { id: '300', visibility: 'specified' });
	await c.messages.take(message => message.event === 'conversation' && message.stream[0] === 'direct');
	await c.messages.take(message => message.event === 'conversation' && message.stream[0] === 'user');
	assert.equal(c.messages.received.filter(message => message.event === 'update').length, 0);
	assert.equal(c.messages.received.filter(message => message.stream[0] === 'direct' && message.event === 'conversation' && JSON.parse(message.payload).last_status.id === '200').length, 1);
});

test('keeps the newest direct status after older edits and refreshes its visible predecessor on deletion', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'direct' });
	const main = await channel(c.native, 'main');
	for (const id of ['100', '200', '300']) f.notes.set(id, note(id, { visibility: 'specified', visibleUserIds: [alice.id], ...(id === '100' ? {} : { replyId: '100' }) }));
	f.states.set('300', { isFavorited: true, isMutedThread: true });
	f.users.get(bob.id)!.pinnedNoteIds = ['300'];
	emit(c.native, main, 'mention', { id: '100', visibility: 'specified' });
	await c.messages.take(message => message.event === 'conversation');
	emit(c.native, main, 'reply', { id: '300', visibility: 'specified' });
	await c.messages.take(message => message.event === 'conversation');
	f.notes.set('100', note('100', { visibility: 'specified', visibleUserIds: [alice.id], text: 'Older status edited' }));
	change(c.native, '100', 'updated');
	const afterOldEdit = JSON.parse((await c.messages.take(message => message.event === 'conversation')).payload).last_status;
	assert.equal(afterOldEdit.id, '300');
	assert.equal(afterOldEdit.bookmarked, true);
	assert.equal(afterOldEdit.muted, true);
	assert.equal(afterOldEdit.pinned, true);
	f.notes.delete('300');
	change(c.native, '300', 'deleted');
	const refreshed = JSON.parse((await c.messages.take(message => message.event === 'conversation')).payload);
	assert.equal(refreshed.id, '100');
	assert.equal(refreshed.last_status.id, '200');
	assert.equal(refreshed.last_status.bookmarked, false);
	assert.equal(refreshed.last_status.muted, false);
	assert.equal(refreshed.last_status.pinned, false);
	assert.equal((await f.store.get<Json>('conversation', alice.id, '100'))?.latestId, '200');
	await c.native.commands.take(message => message.type === 'subNote' && message.body.id === '200');
	f.notes.delete('200');
	change(c.native, '200', 'deleted');
	assert.equal(JSON.parse((await c.messages.take(message => message.event === 'conversation')).payload).last_status.id, '100');
	f.notes.delete('100');
	change(c.native, '100', 'deleted');
	assert.equal(JSON.parse((await c.messages.take(message => message.event === 'conversation')).payload).last_status, null);
});

test('propagates native disconnects and releases gateway listeners and sockets on close', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'public' });
	await channel(c.native, 'globalTimeline');
	const closed = once(c.socket, 'close');
	c.native.socket.close();
	assert.equal((await closed)[0], 1012);
	await f.bridge.close();
	assert.equal(f.gateway.listenerCount('upgrade'), 0);
});

test('awaits the final asynchronous grant check and rejects revocation before the WebSocket handshake', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const started = deferred<void>();
	const resume = deferred<void>();
	t.after(() => resume.resolve());
	const getGrant = f.store.getGrant.bind(f.store);
	let reads = 0;
	t.mock.method(f.store, 'getGrant', async (token: string) => {
		if (++reads === 2) { started.resolve(); await resume.promise; }
		return getGrant(token);
	});
	const result = f.failedUpgrade({ stream: 'public' }, f.token);
	await started.promise;
	assert.equal(await f.store.revokeGrant(f.token, f.client.id), true);
	resume.resolve();
	assert.equal(await result, 401);
});

test('does not upgrade a socket after shutdown while the final database authorization is pending', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const started = deferred<void>();
	const resume = deferred<void>();
	t.after(() => resume.resolve());
	const getGrant = f.store.getGrant.bind(f.store);
	let reads = 0;
	t.mock.method(f.store, 'getGrant', async (token: string) => {
		if (++reads === 2) { started.resolve(); await resume.promise; }
		return getGrant(token);
	});
	const socket = new WebSocket(`${f.gatewayUrl}?access_token=${encodeURIComponent(f.token)}&stream=public`);
	socket.on('error', () => undefined);
	let opened = false;
	socket.once('open', () => { opened = true; });
	const closed = new Promise<void>(resolve => socket.once('close', () => resolve()));
	await started.promise;
	await f.bridge.close();
	resume.resolve();
	await closed;
	assert.equal(opened, false);
	assert.equal(f.gateway.listenerCount('upgrade'), 0);
});

test('rechecks authorization after an in-flight native read before emitting an event', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'public' });
	const global = await channel(c.native, 'globalTimeline');
	const started = deferred<void>();
	const resume = deferred<void>();
	t.after(() => resume.resolve());
	f.setBeforeCall(async endpoint => {
		if (endpoint === 'notes/show') { started.resolve(); await resume.promise; }
	});
	f.notes.set('revoked-during-read', note('revoked-during-read'));
	emit(c.native, global, 'note', { id: 'revoked-during-read' });
	await started.promise;
	assert.equal(await f.store.revokeGrant(f.token, f.client.id), true);
	const closed = once(c.socket, 'close');
	resume.resolve();
	assert.equal((await closed)[0], 1008);
	assert.equal(c.messages.received.length, 0);
});

test('authenticates via Sec-WebSocket-Protocol and rejects conflicting or multiple subprotocols', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const socket = new WebSocket(`${f.gatewayUrl}?stream=public`, [f.token]);
	t.after(() => socket.terminate());
	await once(socket, 'open');
	assert.equal(socket.protocol, f.token);

	const mismatch = new WebSocket(`${f.gatewayUrl}?access_token=${encodeURIComponent(f.token)}&stream=public`, ['other-token']);
	mismatch.on('error', () => undefined);
	t.after(() => mismatch.terminate());
	const [, mismatchResponse] = await once(mismatch, 'unexpected-response');
	assert.equal(mismatchResponse.statusCode, 401);

	const multiple = new WebSocket(`${f.gatewayUrl}?stream=public`, [f.token, 'extra']);
	multiple.on('error', () => undefined);
	t.after(() => multiple.terminate());
	const [, multipleResponse] = await once(multiple, 'unexpected-response');
	assert.equal(multipleResponse.statusCode, 401);
});

test('HTTP SSE streaming endpoints authenticate, emit events, and close on shutdown', async t => {
	const { default: Fastify } = await import('fastify');
	const f = await fixture();
	t.after(() => f.close());
	const sseApp = Fastify();
	const native = new NativeClient({ baseUrl: f.nativeUrl, publicUrl: 'https://social.example' });
	const controller = attachStreaming(sseApp.server, { native, entities: new EntityConverter('https://social.example'), store: f.store, publicUrl: 'https://social.example' });
	controller.registerHttp(sseApp);
	await sseApp.listen({ host: '127.0.0.1', port: 0 });
	t.after(async () => { await controller.close(); await sseApp.close(); });
	const base = `http://127.0.0.1:${(sseApp.server.address() as AddressInfo).port}`;

	const unauth = await fetch(`${base}/api/v1/streaming/user`);
	assert.equal(unauth.status, 401);

	const abort = new AbortController();
	t.after(() => abort.abort());
	const res = await fetch(`${base}/api/v1/streaming/public`, {
		headers: { authorization: `Bearer ${f.token}` },
		signal: abort.signal,
	});
	assert.equal(res.status, 200);
	assert.match(res.headers.get('content-type') ?? '', /^text\/event-stream/u);
	const reader = res.body!.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	const readUntil = async (pattern: string) => {
		while (!buffer.includes(pattern)) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
		}
	};
	await readUntil(':thump\n\n');
	const nativeSession = f.nativeSessions.at(-1)!;
	const global = await channel(nativeSession, 'globalTimeline');
	f.notes.set('sse-note', note('sse-note'));
	emit(nativeSession, global, 'note', { id: 'sse-note' });
	await readUntil('event: update\n');
	assert.ok(buffer.includes('"id":"sse-note"'));
	abort.abort();

	const statusesToken = (await f.grant(['read:statuses'])).token;
	const listsOnlyToken = (await f.grant(['read:lists'])).token;
	const listDenied = await fetch(`${base}/api/v1/streaming/list?list=list-one`, {
		headers: { authorization: `Bearer ${statusesToken}` },
	});
	assert.equal(listDenied.status, 403);
	const listAbort = new AbortController();
	t.after(() => listAbort.abort());
	const listAllowed = await fetch(`${base}/api/v1/streaming/list?list=list-one`, {
		headers: { authorization: `Bearer ${listsOnlyToken}` },
		signal: listAbort.signal,
	});
	assert.equal(listAllowed.status, 200);
	const listReader = listAllowed.body!.getReader();
	let listBuffer = '';
	const readListUntil = async (pattern: string) => {
		while (!listBuffer.includes(pattern)) {
			const { value, done } = await listReader.read();
			if (done) break;
			listBuffer += decoder.decode(value, { stream: true });
		}
	};
	await readListUntil(':thump\n\n');
	const listNative = f.nativeSessions.at(-1)!;
	const listChannel = await channel(listNative, 'userList');
	f.notes.set('list-scope-note', note('list-scope-note'));
	emit(listNative, listChannel, 'note', { id: 'list-scope-note' });
	await readListUntil('event: update\n');
	assert.ok(listBuffer.includes('"id":"list-scope-note"'));
	listAbort.abort();
});

test('user stream emits main DMs as conversation without timeline updates and echoes sent DMs to sender streams', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'user' });
	const home = await channel(c.native, 'homeTimeline');
	const main = await channel(c.native, 'main');
	f.notes.set('dm-main', note('dm-main', { visibility: 'specified', visibleUserIds: [alice.id], text: '@alice direct via main' }));
	emit(c.native, main, 'mention', { id: 'dm-main', visibility: 'specified' });
	const convFrame = await c.messages.take(message => message.event === 'conversation');
	assert.deepEqual(convFrame.stream, ['user']);
	const conv = JSON.parse(convFrame.payload);
	assert.equal(conv.last_status.id, 'dm-main');
	assert.equal(conv.unread, true);
	// Even if a DM arrives via homeTimeline or a public mention arrives on main, neither emits an update on user
	f.notes.set('dm-unexpected-home', note('dm-unexpected-home', { visibility: 'specified', visibleUserIds: [alice.id], text: '@alice home dm' }));
	emit(c.native, home, 'note', { id: 'dm-unexpected-home', visibility: 'specified' });
	f.notes.set('pub-mention', note('pub-mention', { visibility: 'public', text: '@alice hello' }));
	emit(c.native, main, 'mention', { id: 'pub-mention', visibility: 'public' });
	await c.messages.take(message => message.event === 'conversation' && JSON.parse(message.payload).last_status.id === 'dm-unexpected-home');
	assert.equal(c.messages.received.filter(message => message.event === 'update').length, 0);

	// Sender echo via POST /api/v1/statuses through installGateway
	const { default: Fastify } = await import('fastify');
	const { installGateway } = await import('../src/index.js');
	const gatewayApp = Fastify();
	const createdDm = note('dm-sent', { userId: alice.id, user: alice, visibility: 'specified', visibleUserIds: [bob.id], text: '@bob sent dm' });
	installGateway(gatewayApp, {
		publicUrl: 'https://social.example',
		nativeUrl: f.nativeUrl,
		store: f.store,
		transport: async request => {
			const endpoint = new URL(request.url).pathname.slice('/api/'.length);
			const body: Json = JSON.parse(String(request.body));
			if (endpoint === 'ping') return { status: 200, body: '{"pong":1}' };
			if (endpoint === 'i') return { status: 200, body: JSON.stringify(alice) };
			if (endpoint === 'users/show') {
				if (body.username === 'bob') return { status: 200, body: JSON.stringify(bob) };
				return { status: 200, body: JSON.stringify(Array.isArray(body.userIds) ? body.userIds.map((id: string) => f.users.get(id) ?? bob) : f.users.get(body.userId) ?? alice) };
			}
			if (endpoint === 'notes/create') {
				f.notes.set(createdDm.id, createdDm);
				return { status: 200, body: JSON.stringify({ createdNote: createdDm }) };
			}
			if (endpoint === 'notes/state') return { status: 200, body: JSON.stringify({ isFavorited: false, isMutedThread: false }) };
			return { status: 404, body: '{}' };
		},
	});
	await gatewayApp.listen({ host: '127.0.0.1', port: 0 });
	t.after(() => gatewayApp.close());
	const writeToken = (await f.grant(['read', 'write'])).token;
	const senderWs = new WebSocket(`ws://127.0.0.1:${(gatewayApp.server.address() as AddressInfo).port}/api/v1/streaming?access_token=${encodeURIComponent(writeToken)}&stream=user`);
	t.after(() => senderWs.terminate());
	const senderInbox = new Inbox(senderWs);
	await once(senderWs, 'open');
	await channel(f.nativeSessions.at(-1)!, 'main');
	const postRes = await gatewayApp.inject({
		method: 'POST',
		url: '/api/v1/statuses',
		headers: { authorization: `Bearer ${writeToken}` },
		payload: { status: '@bob sent dm', visibility: 'direct' },
	});
	assert.equal(postRes.statusCode, 200, postRes.body);
	const echo = await senderInbox.take(message => message.event === 'conversation');
	assert.deepEqual(echo.stream, ['user']);
	const echoPayload = JSON.parse(echo.payload);
	assert.equal(echoPayload.last_status.id, 'dm-sent');
	assert.equal(echoPayload.unread, false);
	assert.equal(senderInbox.received.filter(message => message.event === 'update').length, 0);
});

test('native note subscriptions never exceed Misskey 1536 cap when tracking boosted notes', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const c = await f.connect({ stream: 'public' });
	const global = await channel(c.native, 'globalTimeline');
	const active = new Set<string>();
	let peak = 0;
	let sentUnsubBeforeSubAtCap = true;
	const origReceived = c.native.commands.received;
	let processed = 0;
	const checkFrames = () => {
		for (; processed < origReceived.length; processed++) {
			const msg = origReceived[processed];
			if (msg.type === 'subNote' && msg.body?.id) {
				active.add(msg.body.id);
				if (active.size > peak) peak = active.size;
				if (active.size > 1536) sentUnsubBeforeSubAtCap = false;
			} else if (msg.type === 'unsubNote' && msg.body?.id) {
				active.delete(msg.body.id);
			}
		}
	};
	for (let i = 0; i < 800; i++) {
		const inner = note(`inner-${i}`);
		const outer = note(`outer-${i}`, { text: null, renoteId: inner.id, renote: inner });
		f.notes.set(inner.id, inner);
		f.notes.set(outer.id, outer);
		emit(c.native, global, 'note', { id: outer.id });
		if ((i + 1) % 32 === 0 || i === 799) {
			await c.messages.take(message => message.event === 'update' && JSON.parse(message.payload).id === `outer-${i}`, 10000);
		}
	}
	await c.native.commands.take(message => message.type === 'subNote' && message.body?.id === 'inner-799', 5000);
	checkFrames();
	assert.ok(peak <= 1536, `Expected peak native note subscriptions <= 1536, got ${peak}`);
	assert.equal(sentUnsubBeforeSubAtCap, true);
	assert.ok(active.has('outer-799') && active.has('inner-799'));
	assert.equal(active.has('outer-0'), false);
});

test('streaming updates and renote notifications backfill UserDetailed accounts and unwrap reblogged status', async t => {
	const f = await fixture();
	t.after(() => f.close());
	const liteBob = { id: 'bob', username: 'bob', name: 'Bob', host: null };
	const detailedBob = { ...bob, createdAt: '2024-03-04T05:06:07.000Z', isLocked: true, followersCount: 88, followingCount: 12, notesCount: 44, pinnedNoteIds: [] };
	f.users.set('bob', detailedBob);
	const c = await f.connect({ stream: 'user' });
	const home = await channel(c.native, 'homeTimeline');
	const main = await channel(c.native, 'main');
	const original = note('orig-1', { userId: alice.id, user: { id: 'alice', username: 'alice' }, text: 'Original post' });
	const renoteWrapper = note('renote-1', { userId: bob.id, user: liteBob, text: null, renoteId: original.id, renote: original });
	f.notes.set(original.id, original);
	f.notes.set(renoteWrapper.id, renoteWrapper);
	f.notes.set('lite-post', note('lite-post', { user: liteBob }));

	emit(c.native, home, 'note', { id: 'lite-post' });
	const updateFrame = await c.messages.take(message => message.event === 'update');
	const updatePayload = JSON.parse(updateFrame.payload);
	assert.equal(updatePayload.account.created_at, '2024-03-04T05:06:07.000Z');
	assert.equal(updatePayload.account.locked, true);
	assert.equal(updatePayload.account.followers_count, 88);

	emit(c.native, main, 'notification', { id: 'notif-rn-1', type: 'renote', user: liteBob, note: { id: renoteWrapper.id }, createdAt: '2026-09-11T00:00:00.000Z' });
	const notifFrame = await c.messages.take(message => message.event === 'notification');
	const notifPayload = JSON.parse(notifFrame.payload);
	assert.equal(notifPayload.type, 'reblog');
	assert.equal(notifPayload.account.followers_count, 88);
	assert.equal(notifPayload.status.id, 'orig-1');
	assert.equal(notifPayload.status.content, '<p>Original post</p>');
});

test('heartbeat validates sessions with lightweight ping instead of i and closes with 1008 on 401/403', async t => {
	const f = await fixture({ heartbeatMs: 40 });
	t.after(() => f.close());
	const c = await f.connect({ stream: 'public' });
	const initialICount = f.calls.filter(call => call.endpoint === 'i').length;
	assert.equal(initialICount, 1);

	const started = Date.now();
	while (f.calls.filter(call => call.endpoint === 'ping').length < 2 && Date.now() - started < 1500) {
		await new Promise(resolve => setTimeout(resolve, 15));
	}
	assert.ok(f.calls.filter(call => call.endpoint === 'ping').length >= 2);
	assert.equal(f.calls.filter(call => call.endpoint === 'i').length, initialICount);

	const closed = once(c.socket, 'close') as Promise<[number, Buffer]>;
	f.revokeNative();
	const [code] = await closed;
	assert.equal(code, 1008);
});
