/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterEach, beforeAll, describe, test } from 'vitest';
import WebSocket from 'ws';
import { api, port, relativeFetch, sendEnvResetRequest, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

type Json = Record<string, any>;

describe('Mastodon gateway against real Misskey HTTP and streaming APIs', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let carol: misskey.entities.SignupResponse;
	let aliceToken: string;
	let bobToken: string;
	let carolToken: string;
	const sockets: WebSocket[] = [];

	async function request(path: string, token?: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
		const response = await relativeFetch(path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }), redirect: 'manual' });
		const text = await response.text();
		let data: any;
		try { data = JSON.parse(text); } catch { data = text; }
		return { response, status: response.status, body: data };
	}

	async function ok(path: string, token?: string, method = 'GET', body?: unknown, headers?: Record<string, string>): Promise<any> {
		const result = await request(path, token, method, body, headers);
		assert.ok(result.status >= 200 && result.status < 300, `${method} ${path}: ${result.status} ${JSON.stringify(result.body)}`);
		return result.body;
	}

	async function authorize(user: misskey.entities.SignupResponse, scope = 'read write follow push') {
		const application = await ok('/api/v1/apps', undefined, 'POST', { client_name: 'Gateway integration', redirect_uris: 'gateway-test://oauth', scopes: scope });
		const params = new URLSearchParams({ client_id: application.client_id, response_type: 'code', redirect_uri: 'gateway-test://oauth', scope, state: 'client-state' });
		const response = await relativeFetch(`/oauth/authorize?${params}`, { redirect: 'manual' });
		assert.equal(response.status, 302, await response.clone().text());
		const miauth = new URL(response.headers.get('location')!);
		assert.match(miauth.pathname, /^\/miauth\//u);
		const native = await api('miauth/gen-token', { session: miauth.pathname.split('/').at(-1)!, permission: miauth.searchParams.get('permission')!.split(','), name: 'Gateway integration' }, user);
		assert.equal(native.status, 200, JSON.stringify(native.body));
		const callback = new URL(miauth.searchParams.get('callback')!);
		const callbackResponse = await relativeFetch(callback.pathname + callback.search, { redirect: 'manual' });
		assert.equal(callbackResponse.status, 302, await callbackResponse.clone().text());
		const destination = new URL(callbackResponse.headers.get('location')!);
		assert.equal(destination.searchParams.get('state'), 'client-state');
		assert.ok(destination.searchParams.get('code'), destination.toString());
		const form = new URLSearchParams({ grant_type: 'authorization_code', client_id: application.client_id, client_secret: application.client_secret, code: destination.searchParams.get('code')!, redirect_uri: 'gateway-test://oauth' });
		const token = await ok('/oauth/token', undefined, 'POST', form.toString(), { 'content-type': 'application/x-www-form-urlencoded' });
		return { token: token.access_token as string, nativeToken: native.body.token, application };
	}

	beforeAll(async () => {
		alice = await signup({ username: 'gateway_alice' });
		bob = await signup({ username: 'gateway_bob' });
		carol = await signup({ username: 'gateway_carol' });
		assert.ok(alice.id); assert.ok(bob.id); assert.ok(carol.id);
		aliceToken = (await authorize(alice)).token;
		bobToken = (await authorize(bob)).token;
		carolToken = (await authorize(carol)).token;
	});
	afterEach(() => { for (const socket of sockets.splice(0)) socket.terminate(); });

	test('serves usable bootstrap entities and keeps native OAuth/token isolation', async () => {
		const account = await ok('/api/v1/accounts/verify_credentials', aliceToken);
		assert.equal(account.id, alice.id); assert.ok(account.source); assert.equal(typeof account.avatar, 'string');
		for (const version of [1, 2]) {
			const instance = await ok(`/api/v${version}/instance`);
			assert.ok(instance.version); assert.ok(instance.configuration.statuses.max_characters > 0);
		}
		assert.ok(Array.isArray(await ok('/api/v1/custom_emojis')));
		assert.equal((await request('/api/v1/accounts/verify_credentials', alice.token)).status, 401);
		assert.equal((await api('i', {}, { token: aliceToken, bearer: true })).status, 401);
		const native = await api('i', {}, alice); assert.equal(native.status, 200); assert.equal(native.body.id, alice.id);
		assert.equal((await request('/api/v1/statuses', aliceToken, 'POST', { status: 'invalid visibility', visibility: 'everyone' })).status, 422);
	});

	test('posts JSON/form/multipart, preserves idempotency, edits, and returns real history', async () => {
		const body = { status: 'JSON gateway text <script>alert(1)</script>', visibility: 'public', language: 'zh', quote_approval_policy: 'public' };
		const first = await ok('/api/v1/statuses', aliceToken, 'POST', body, { 'idempotency-key': 'test-post-once' });
		const replay = await ok('/api/v1/statuses', aliceToken, 'POST', body, { 'idempotency-key': 'test-post-once' });
		assert.equal(replay.id, first.id); assert.ok(!first.content.includes('<script>'));
		assert.equal(first.language, 'zh');
		assert.equal((await api('notes/show', { noteId: first.id }, alice)).body.text, body.status);
		const form = await ok('/api/v1/statuses', aliceToken, 'POST', 'status=URL+encoded+post&visibility=unlisted&quote_approval_policy=public', { 'content-type': 'application/x-www-form-urlencoded' });
		assert.equal(form.visibility, 'unlisted');
		const parts = new FormData(); parts.append('status', 'multipart post'); parts.append('visibility', 'public'); parts.append('quote_approval_policy', 'public');
		const multipart = await relativeFetch('/api/v1/statuses', { method: 'POST', headers: { authorization: `Bearer ${aliceToken}` }, body: parts });
		assert.equal(multipart.status, 200, await multipart.clone().text());
		const edited = await ok(`/api/v1/statuses/${first.id}`, aliceToken, 'PUT', { status: 'edited through gateway', spoiler_text: 'CW' });
		assert.match(edited.content, /edited through gateway/u); assert.equal(edited.spoiler_text, 'CW');
		const history = await ok(`/api/v1/statuses/${first.id}/history`, aliceToken); assert.ok(history.length >= 2);
		const source = await ok(`/api/v1/statuses/${first.id}/source`, aliceToken); assert.equal(source.text, 'edited through gateway');
		await ok(`/api/v1/statuses/${first.id}`, aliceToken, 'DELETE');
		assert.equal((await request(`/api/v1/statuses/${first.id}`, aliceToken)).status, 404);
	});

	test('creates native quotes with and without comments and preserves visibility restrictions', async () => {
		const original = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'Quote target', quote_approval_policy: 'public' });
		const payload = { status: 'Quoted comment', quoted_status_id: original.id, quote_approval_policy: 'public' };
		const quoted = await ok('/api/v1/statuses', bobToken, 'POST', payload, { 'idempotency-key': 'quoted-comment' });
		assert.equal(quoted.quote.quoted_status.id, original.id); assert.equal(quoted.quote.state, 'accepted'); assert.equal(quoted.reblog, null);
		const native = await api('notes/show', { noteId: quoted.id }, bob);
		assert.equal(native.body.renoteId, original.id); assert.equal(native.body.text, payload.status);
		assert.equal((await ok('/api/v1/statuses', bobToken, 'POST', payload, { 'idempotency-key': 'quoted-comment' })).id, quoted.id);
		const bare = await ok('/api/v1/statuses', bobToken, 'POST', { quoted_status_id: original.id, quote_approval_policy: 'public' });
		assert.equal(bare.quote.quoted_status.id, original.id); assert.equal(bare.reblog, null);
		assert.equal((await api('notes/show', { noteId: bare.id }, bob)).body.text, original.url);
		const boost = await api('notes/create', { renoteId: original.id }, bob); assert.equal(boost.status, 200);
		const unwrapped = await ok('/api/v1/statuses', bobToken, 'POST', { quoted_status_id: boost.body.createdNote.id, quote_approval_policy: 'public' });
		assert.equal(unwrapped.quote.quoted_status.id, original.id);
		const cleared = await ok(`/api/v1/statuses/${quoted.id}`, bobToken, 'PUT', { status: '', quote_approval_policy: 'public' });
		assert.equal(cleared.quote.quoted_status.id, original.id);
		assert.equal((await api('notes/show', { noteId: quoted.id }, bob)).body.text, original.url);
		const direct = await ok('/api/v1/statuses', bobToken, 'POST', { status: '@gateway_alice Direct quote', quoted_status_id: original.id, visibility: 'direct', quote_approval_policy: 'nobody' });
		assert.equal(direct.visibility, 'direct'); assert.equal((await ok(`/api/v1/statuses/${direct.id}`, aliceToken)).quote.quoted_status.id, original.id);
		const privateNote = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'Private quote target', visibility: 'private', quote_approval_policy: 'nobody' });
		assert.equal((await request('/api/v1/statuses', bobToken, 'POST', { status: 'Cannot quote private target', quoted_status_id: privateNote.id, quote_approval_policy: 'public' })).status, 404);
		assert.equal((await request('/api/v1/statuses', aliceToken, 'POST', { status: 'Cannot enforce restrictive public policy', quote_approval_policy: 'nobody' })).status, 422);
		const notes = await api('users/notes', { userId: alice.id, limit: 100 }, alice);
		assert.ok(!notes.body.some(note => note.text === 'Cannot enforce restrictive public policy'));
	});

	test('accepts quote_id in JSON, form and multipart as a native Misskey quote', async () => {
		const original = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'quote_id target', quote_approval_policy: 'public' });
		const quoted = await ok('/api/v1/statuses', bobToken, 'POST', { status: 'JSON quote_id comment', quote_id: original.id, quote_approval_policy: 'public' });
		const form = new URLSearchParams({ status: 'Form quote_id comment', quote_id: original.id, quote_approval_policy: 'public' });
		const formQuote = await ok('/api/v1/statuses', bobToken, 'POST', form.toString(), { 'content-type': 'application/x-www-form-urlencoded' });
		const parts = new FormData(); parts.append('status', 'Multipart quote_id comment'); parts.append('quote_id', original.id); parts.append('quote_approval_policy', 'public');
		const multipart = await relativeFetch('/api/v1/statuses', { method: 'POST', headers: { authorization: `Bearer ${bobToken}` }, body: parts });
		assert.equal(multipart.status, 200, await multipart.clone().text());
		const multipartQuote = await multipart.json() as Json;
		const bare = await ok('/api/v1/statuses', bobToken, 'POST', { quote_id: original.id, quote_approval_policy: 'public' });
		const matchingAliases = await ok('/api/v1/statuses', bobToken, 'POST', { status: 'Matching quote aliases', quote_id: original.id, quoted_status_id: original.id, quote_approval_policy: 'public' });
		for (const [note, text] of [[quoted, 'JSON quote_id comment'], [formQuote, 'Form quote_id comment'], [multipartQuote, 'Multipart quote_id comment'], [bare, original.url], [matchingAliases, 'Matching quote aliases']]) {
			assert.equal(note.quote.quoted_status.id, original.id); assert.equal(note.quote.state, 'accepted'); assert.equal(note.reblog, null);
			const native = await api('notes/show', { noteId: note.id }, bob);
			assert.equal(native.status, 200); assert.equal(native.body.renoteId, original.id); assert.equal(native.body.text, text);
			assert.equal((await ok(`/api/v1/statuses/${note.id}`, bobToken)).quote.quoted_status.id, original.id);
		}
	});

	test('rejects hidden quote_id targets and conflicting aliases before publishing', async () => {
		const hidden = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'Hidden quote_id target', visibility: 'private', quote_approval_policy: 'nobody' });
		const hiddenText = 'Must never publish a hidden quote_id target';
		assert.equal((await request('/api/v1/statuses', bobToken, 'POST', { status: hiddenText, quote_id: hidden.id, quote_approval_policy: 'public' })).status, 404);
		const original = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'First quote alias target' });
		const other = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'Second quote alias target' });
		const conflictText = 'Must never publish conflicting quote aliases';
		assert.equal((await request('/api/v1/statuses', bobToken, 'POST', { status: conflictText, quote_id: original.id, quoted_status_id: other.id, quote_approval_policy: 'public' })).status, 422);
		const notes = await api('users/notes', { userId: bob.id, limit: 100 }, bob);
		assert.equal(notes.status, 200); assert.ok(!notes.body.some(note => [hiddenText, conflictText].includes(note.text ?? '')));
	});

	test('loads paginated timelines and does not expose follower-only or direct notes', async () => {
		const a = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'timeline older', visibility: 'public' });
		const b = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'timeline newer', visibility: 'public' });
		const page = await request('/api/v1/timelines/public?local=true&limit=1', aliceToken);
		assert.equal(page.status, 200, JSON.stringify(page.body)); assert.equal(page.body[0].id, b.id);
		assert.match(page.response.headers.get('link') ?? '', /rel="next"/u);
		const older = await ok(`/api/v1/timelines/public?local=true&limit=1&max_id=${b.id}`, aliceToken); assert.equal(older[0].id, a.id);
		const newest = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'timeline newest' });
		assert.equal((await ok(`/api/v1/timelines/public?local=true&limit=1&since_id=${a.id}`, aliceToken))[0].id, newest.id);
		assert.equal((await ok(`/api/v1/timelines/public?local=true&limit=1&min_id=${a.id}`, aliceToken))[0].id, b.id);
		const privateNote = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'followers only secret', visibility: 'private' });
		assert.equal((await request(`/api/v1/statuses/${privateNote.id}`, bobToken)).status, 404);
		assert.equal((await request(`/api/v1/statuses/${privateNote.id}`)).status, 404);
		const direct = await ok('/api/v1/statuses', aliceToken, 'POST', { status: '@gateway_bob direct secret', visibility: 'direct' });
		assert.equal((await ok(`/api/v1/statuses/${direct.id}`, bobToken)).visibility, 'direct');
		assert.equal((await request(`/api/v1/statuses/${direct.id}`)).status, 404);
		const publicNotes = await ok('/api/v1/timelines/public?local=true&limit=80', bobToken);
		assert.ok(!publicNotes.some((item: Json) => [privateNote.id, direct.id].includes(item.id)));
	});

	test('follows, bookmarks and favourites use native state without replacing an emoji', async () => {
		const followed = await ok(`/api/v1/accounts/${alice.id}/follow`, bobToken, 'POST', {}); assert.equal(followed.following, true);
		const note = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'native actions' });
		const fav = await ok(`/api/v1/statuses/${note.id}/favourite`, bobToken, 'POST', {}); assert.equal(fav.favourited, true);
		await ok(`/api/v1/statuses/${note.id}/unfavourite`, bobToken, 'POST', {});
		const reaction = await api('notes/reactions/create', { noteId: note.id, reaction: '🎉' }, bob); assert.equal(reaction.status, 204);
		assert.equal((await request(`/api/v1/statuses/${note.id}/favourite`, bobToken, 'POST', {})).status, 409);
		await ok(`/api/v1/statuses/${note.id}/unfavourite`, bobToken, 'POST', {});
		assert.equal((await api('notes/show', { noteId: note.id }, bob)).body.myReaction, '🎉');
		const saved = await ok(`/api/v1/statuses/${note.id}/bookmark`, bobToken, 'POST', {}); assert.equal(saved.bookmarked, true);
		assert.equal((await api('notes/state', { noteId: note.id }, bob)).body.isFavorited, true);
		assert.ok((await ok('/api/v1/bookmarks', bobToken)).some((item: Json) => item.id === note.id));
		await ok(`/api/v1/statuses/${note.id}/unbookmark`, bobToken, 'POST', {});
		assert.equal((await api('notes/state', { noteId: note.id }, bob)).body.isFavorited, false);
		const boosted = await ok(`/api/v1/statuses/${note.id}/reblog`, bobToken, 'POST', {}); assert.equal(boosted.reblog?.reblogged, true);
		await ok(`/api/v1/statuses/${note.id}/unreblog`, bobToken, 'POST', {});
	});

	test('accepts bracketed poll choices, validates them before writing, and votes atomically', async () => {
		const post = await ok('/api/v1/statuses', aliceToken, 'POST', 'status=poll&poll[options][]=one&poll[options][]=two&poll[options][]=three&poll[multiple]=true&poll[expires_in]=3600', { 'content-type': 'application/x-www-form-urlencoded' });
		assert.equal(post.poll.options.length, 3);
		assert.equal((await request(`/api/v1/polls/${post.id}/votes`, bobToken, 'POST', { choices: [0, 99] })).status, 422);
		assert.equal((await ok(`/api/v1/polls/${post.id}`, bobToken)).votes_count, 0);
		const voted = await ok(`/api/v1/polls/${post.id}/votes`, bobToken, 'POST', { choices: [0, 2] });
		assert.deepEqual(voted.own_votes, [0, 2]); assert.equal(voted.votes_count, 2);
	});

	test('uploads real media and creates a status with the returned drive file', async () => {
		const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzBkAAAAASUVORK5CYII=', 'base64');
		const form = new FormData(); form.append('file', new Blob([png], { type: 'image/png' }), 'pixel.png'); form.append('description', 'one pixel');
		const response = await relativeFetch('/api/v2/media', { method: 'POST', headers: { authorization: `Bearer ${aliceToken}` }, body: form });
		assert.equal(response.status, 200, await response.clone().text());
		const file = await response.json() as Json; assert.equal(file.type, 'image'); assert.equal(file.description, 'one pixel');
		const note = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'image attached', media_ids: [file.id], sensitive: true });
		assert.equal(note.media_attachments[0].id, file.id); assert.equal(note.sensitive, true);
	});

	test('lists, filters, markers and notifications return usable persisted entities', async () => {
		const list = await ok('/api/v1/lists', bobToken, 'POST', { title: 'People' });
		await ok(`/api/v1/lists/${list.id}/accounts`, bobToken, 'POST', { account_ids: [alice.id] });
		assert.ok((await ok(`/api/v1/lists/${list.id}/accounts`, bobToken)).some((item: Json) => item.id === alice.id));
		const filter = await ok('/api/v2/filters', bobToken, 'POST', { title: 'Muted phrase', context: ['home'], filter_action: 'warn', keywords_attributes: [{ keyword: 'native actions', whole_word: false }] });
		assert.ok(filter.id); assert.ok((await ok('/api/v2/filters', bobToken)).some((item: Json) => item.id === filter.id));
		const markers = await ok('/api/v1/markers', bobToken, 'POST', { home: { last_read_id: list.id } });
		assert.equal(markers.home.version, 1); assert.equal((await ok('/api/v1/markers?timeline[]=home', bobToken)).home.last_read_id, list.id);
		await ok('/api/v1/statuses', aliceToken, 'POST', { status: '@gateway_bob notification mention' });
		let notifications: Json[] = [];
		for (let attempt = 0; attempt < 20; attempt++) { notifications = await ok('/api/v1/notifications', bobToken); if (notifications.some(item => item.type === 'mention')) break; await new Promise(resolve => setTimeout(resolve, 100)); }
		assert.ok(notifications.some(item => item.type === 'mention'));
		const grouped = await ok('/api/v2/notifications', bobToken);
		assert.ok(grouped.notification_groups.some((item: Json) => item.type === 'mention'));
		assert.ok(grouped.accounts.some((item: Json) => item.id === alice.id));
		const group = grouped.notification_groups[0];
		assert.equal((await ok(`/api/v2/notifications/${group.group_key}`, bobToken)).notification_groups[0].group_key, group.group_key);
	});

	test('streams public updates through a real native WebSocket subscription', async () => {
		const socket = new WebSocket(`ws://127.0.0.1:${port}/api/v1/streaming?access_token=${encodeURIComponent(bobToken)}&stream=public:local`);
		sockets.push(socket); await once(socket, 'open');
		const event = new Promise<Json>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('Missing streaming update')), 10000);
			socket.on('message', data => { const frame = JSON.parse(data.toString()); if (frame.event === 'update' && JSON.parse(frame.payload).content.includes('real streaming event')) { clearTimeout(timer); resolve(frame); } });
		});
		await new Promise(resolve => setTimeout(resolve, 150));
		const note = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'real streaming event' });
		const frame = await event; assert.deepEqual(frame.stream, ['public:local']); assert.equal(JSON.parse(frame.payload).id, note.id);
	});

	test('validates before writing, atomically claims direct idempotency, and traverses reply context', async () => {
		const invalid = await request('/api/v1/statuses', aliceToken, 'POST', { status: 'must never publish invalid sensitivity', sensitive: 'invalid' });
		assert.equal(invalid.status, 422);
		const notes = await api('users/notes', { userId: alice.id, limit: 100 }, alice);
		assert.ok(!notes.body.some(note => note.text === 'must never publish invalid sensitivity'));
		const body = { status: '@gateway_bob only one direct write', visibility: 'direct' };
		const requests = await Promise.all([request('/api/v1/statuses', aliceToken, 'POST', body, { 'idempotency-key': 'parallel-direct' }), request('/api/v1/statuses', aliceToken, 'POST', body, { 'idempotency-key': 'parallel-direct' })]);
		assert.ok(requests.some(item => item.status === 200)); assert.ok(requests.every(item => [200, 409].includes(item.status)));
		const directNotes = await api('notes/direct-messages', { userId: bob.id, limit: 100 }, alice); assert.equal(directNotes.body.filter((note: Json) => note.text === body.status).length, 1);
		const root = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'context root' });
		const child = await ok('/api/v1/statuses', bobToken, 'POST', { status: 'context reply', in_reply_to_id: root.id });
		const grandchild = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'context nested reply', in_reply_to_id: child.id });
		const quoted = await api('notes/create', { text: 'context quote excluded', renoteId: root.id }, bob); assert.equal(quoted.status, 200);
		const context = await ok(`/api/v1/statuses/${root.id}/context`, aliceToken);
		assert.ok(context.descendants.some((item: Json) => item.id === grandchild.id));
		assert.ok(!context.descendants.some((item: Json) => item.id === quoted.body.createdNote.id));
		await ok(`/api/v1/statuses/${root.id}/bookmark`, bobToken, 'POST', {});
		assert.equal((await api('notes/favorites/delete', { noteId: root.id }, bob)).status, 204);
		assert.equal((await ok(`/api/v1/statuses/${root.id}`, bobToken)).bookmarked, false);
	});

	test('honours narrow scopes, app tokens, OAuth revoke, and native grant revocation', async () => {
		const scoped = await authorize(bob, 'read:filters write:filters');
		assert.ok(Array.isArray(await ok('/api/v2/filters', scoped.token)));
		assert.equal((await request('/api/v1/statuses', scoped.token, 'POST', { status: 'not authorized' })).status, 403);
		const revoked = await api('i/revoke-token', { token: scoped.nativeToken }, bob); assert.equal(revoked.status, 204);
		assert.equal((await request('/api/v2/filters', scoped.token)).status, 401);
		const application = await ok('/api/v1/apps', undefined, 'POST', { client_name: 'Application only', redirect_uris: 'gateway-test://oauth', scopes: 'read' });
		const appToken = await ok('/oauth/token', undefined, 'POST', { grant_type: 'client_credentials', client_id: application.client_id, client_secret: application.client_secret, scope: 'read' });
		assert.equal((await request('/api/v1/accounts/verify_credentials', appToken.access_token)).status, 401);
		await ok('/oauth/revoke', undefined, 'POST', { client_id: application.client_id, client_secret: application.client_secret, token: appToken.access_token });
		assert.equal((await request('/api/v1/apps/verify_credentials', appToken.access_token)).status, 401);
	});

	test('handles DM conversations, streaming conversation events, sender echo, and force_login=true end-to-end', async () => {
		const app = await ok('/api/v1/apps', undefined, 'POST', { client_name: 'OAuth Params', redirect_uris: 'gateway-test://oauth', scopes: 'read' });
		assert.equal(app.client_secret_expires_at, 0);
		assert.equal(typeof app.vapid_key, 'string');
		const forceParams = new URLSearchParams({ client_id: app.client_id, response_type: 'code', redirect_uri: 'gateway-test://oauth', scope: 'read', force_login: 'true' });
		const forceRes = await relativeFetch(`/oauth/authorize?${forceParams}`, { redirect: 'manual' });
		assert.equal(forceRes.status, 302);
		const forceLocation = forceRes.headers.get('location');
		assert.ok(forceLocation);
		assert.match(new URL(forceLocation).pathname, /^\/miauth\//u);
		const invalidParams = new URLSearchParams({ client_id: app.client_id, response_type: 'code', redirect_uri: 'gateway-test://oauth', scope: 'read', force_login: 'maybe' });
		assert.equal((await relativeFetch(`/oauth/authorize?${invalidParams}`, { redirect: 'manual' })).status, 400);

		const collect = (socket: WebSocket): Json[] => {
			const frames: Json[] = [];
			socket.on('message', data => {
				try { frames.push(JSON.parse(data.toString())); } catch { return; }
			});
			return frames;
		};
		const bobUserWs = new WebSocket(`ws://127.0.0.1:${port}/api/v1/streaming?access_token=${encodeURIComponent(bobToken)}&stream=user`);
		const bobDirectWs = new WebSocket(`ws://127.0.0.1:${port}/api/v1/streaming?access_token=${encodeURIComponent(bobToken)}&stream=direct`);
		const aliceUserWs = new WebSocket(`ws://127.0.0.1:${port}/api/v1/streaming?access_token=${encodeURIComponent(aliceToken)}&stream=user`);
		sockets.push(bobUserWs, bobDirectWs, aliceUserWs);
		const bobUserFrames = collect(bobUserWs);
		const bobDirectFrames = collect(bobDirectWs);
		const aliceUserFrames = collect(aliceUserWs);
		await Promise.all([once(bobUserWs, 'open'), once(bobDirectWs, 'open'), once(aliceUserWs, 'open')]);
		await new Promise(resolve => setTimeout(resolve, 200));

		const dmText = 'gateway-e2e-dm-conversation';
		const dm = await ok('/api/v1/statuses', aliceToken, 'POST', { status: `@gateway_bob ${dmText}`, visibility: 'direct' });
		const waitConversation = async (frames: Json[], label: string) => {
			for (let i = 0; i < 40; i++) {
				const hit = frames.find(frame => frame.event === 'conversation' && JSON.parse(frame.payload).last_status?.id === dm.id);
				if (hit) return JSON.parse(hit.payload) as Json;
				await new Promise(resolve => setTimeout(resolve, 100));
			}
			throw new Error(`Timed out waiting for conversation frame on ${label}: ${JSON.stringify(frames)}`);
		};
		const [bobUserConv, bobDirectConv, aliceUserConv] = await Promise.all([
			waitConversation(bobUserFrames, 'bob user'),
			waitConversation(bobDirectFrames, 'bob direct'),
			waitConversation(aliceUserFrames, 'alice user echo'),
		]);
		assert.equal(bobUserConv.id, dm.id);
		assert.equal(bobUserConv.unread, true);
		assert.equal(bobDirectConv.id, dm.id);
		assert.equal(aliceUserConv.id, dm.id);
		await new Promise(resolve => setTimeout(resolve, 150));
		for (const frames of [bobUserFrames, bobDirectFrames, aliceUserFrames]) {
			assert.equal(frames.some(frame => frame.event === 'update' && JSON.parse(frame.payload).id === dm.id), false);
		}

		const bobConvs = await ok('/api/v1/conversations', bobToken) as Json[];
		const targetConv = bobConvs.find(item => item.last_status?.id === dm.id);
		assert.ok(targetConv);
		assert.equal(targetConv.unread, true);
		const readConv = await ok(`/api/v1/conversations/${targetConv.id}/read`, bobToken, 'POST', {});
		assert.equal(readConv.unread, false);
		await ok(`/api/v1/conversations/${targetConv.id}`, bobToken, 'DELETE');
		assert.equal(((await ok('/api/v1/conversations', bobToken)) as Json[]).some(item => item.id === targetConv.id), false);
		const aliceConvs = await ok('/api/v1/conversations', aliceToken) as Json[];
		assert.ok(aliceConvs.some(item => item.id === targetConv.id && item.unread === false));
	});

	test('backfills UserDetailed, unwraps reblog notifications, populates local emojis, and serves complete instance/list metadata', async () => {
		await ok('/api/v1/accounts/update_credentials', carolToken, 'PATCH', { locked: true, display_name: 'Carol Locked' });
		const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzBkAAAAASUVORK5CYII=', 'base64');
		const emojiForm = new FormData();
		emojiForm.append('file', new Blob([png], { type: 'image/png' }), 'emoji.png');
		const uploadedRes = await relativeFetch('/api/v2/media', { method: 'POST', headers: { authorization: `Bearer ${aliceToken}` }, body: emojiForm });
		assert.equal(uploadedRes.status, 200, await uploadedRes.clone().text());
		const uploaded = await uploadedRes.json() as Json;
		const emojiAdded = await api('admin/emoji/add', { name: 'pari_e2e_cat', fileId: uploaded.id, category: 'E2E' }, alice);
		assert.equal(emojiAdded.status, 200, JSON.stringify(emojiAdded.body));

		await ok('/api/v1/accounts/update_credentials', aliceToken, 'PATCH', {
			display_name: 'Alice :pari_e2e_cat:',
			note: 'Bio :pari_e2e_cat:',
		});
		const emojiPost = await ok('/api/v1/statuses', aliceToken, 'POST', {
			status: 'Emoji check :pari_e2e_cat:',
			poll: { options: ['Yes :pari_e2e_cat:', 'No'], expires_in: 3600 },
		});
		assert.ok(emojiPost.emojis.some((e: Json) => e.shortcode === 'pari_e2e_cat'));
		assert.ok(emojiPost.account.emojis.some((e: Json) => e.shortcode === 'pari_e2e_cat'));
		assert.ok(emojiPost.poll.emojis.some((e: Json) => e.shortcode === 'pari_e2e_cat'));

		await ok(`/api/v1/accounts/${bob.id}/follow`, aliceToken, 'POST', {});
		await ok(`/api/v1/statuses/${emojiPost.id}/favourite`, bobToken, 'POST', {});
		await ok(`/api/v1/statuses/${emojiPost.id}/reblog`, bobToken, 'POST', {});
		await ok(`/api/v1/statuses/${emojiPost.id}`, aliceToken, 'PUT', { status: 'Edited emoji :pari_e2e_cat:', sensitive: true });
		await ok(`/api/v1/accounts/${carol.id}/follow`, aliceToken, 'POST', {});

		const assertDetailedAccount = (account: Json) => {
			assert.notEqual(account.created_at, '1970-01-01T00:00:00.000Z');
			assert.equal(typeof account.statuses_count, 'number');
		};
		const favBy = await ok(`/api/v1/statuses/${emojiPost.id}/favourited_by`, aliceToken) as Json[];
		const bobFav = favBy.find(acc => acc.id === bob.id);
		assert.ok(bobFav);
		assertDetailedAccount(bobFav);

		const requests = await ok('/api/v1/follow_requests', carolToken) as Json[];
		const aliceReq = requests.find(acc => acc.id === alice.id);
		assert.ok(aliceReq);
		assertDetailedAccount(aliceReq);

		const history = await ok(`/api/v1/statuses/${emojiPost.id}/history`, aliceToken) as Json[];
		assert.ok(history.length >= 2);
		for (const rev of history) {
			assertDetailedAccount(rev.account);
			assert.equal(rev.sensitive, true);
		}

		let reblogNotif: Json | undefined;
		for (let i = 0; i < 30; i++) {
			const notifs = await ok('/api/v1/notifications', aliceToken) as Json[];
			reblogNotif = notifs.find(item => item.type === 'reblog' && item.status?.id === emojiPost.id);
			if (reblogNotif) break;
			await new Promise(resolve => setTimeout(resolve, 100));
		}
		assert.ok(reblogNotif);
		assert.equal(reblogNotif.account.id, bob.id);
		assertDetailedAccount(reblogNotif.account);
		assert.equal(reblogNotif.status.id, emojiPost.id);
		assert.equal(reblogNotif.status.reblog, null);

		const v2Instance = await ok('/api/v2/instance');
		assert.deepEqual(v2Instance.api_versions, { mastodon: 2 });
		assert.equal(v2Instance.configuration.media_attachments.description_limit, 512);
		assert.ok(v2Instance.configuration.media_attachments.supported_mime_types.includes('video/quicktime'));
		assert.ok(v2Instance.configuration.media_attachments.supported_mime_types.includes('image/avif'));
		assert.equal(typeof v2Instance.configuration.translation.enabled, 'boolean');
		const transLangs = await ok('/api/v1/instance/translation_languages');
		assert.equal(typeof transLangs, 'object');

		const list = await ok('/api/v1/lists', aliceToken, 'POST', { title: 'LimitZero' });
		await ok(`/api/v1/lists/${list.id}/accounts`, aliceToken, 'POST', { account_ids: [bob.id] });
		const allListRes = await relativeFetch(`/api/v1/lists/${list.id}/accounts?limit=0`, { headers: { authorization: `Bearer ${aliceToken}` } });
		assert.equal(allListRes.status, 200);
		assert.equal(allListRes.headers.get('link'), null);
		const allList = await allListRes.json() as Json[];
		assert.ok(allList.some(acc => acc.id === bob.id));
	});

	test('supports grouped v2 notifications, multi-tag filters, self/inherited DMs, followed tags, exclusive lists, and strict scopes', async () => {
		const carolId = carol.id;

		const targetNote = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'Group notification target e2e' });
		await ok(`/api/v1/statuses/${targetNote.id}/favourite`, bobToken, 'POST', {});
		await ok(`/api/v1/statuses/${targetNote.id}/favourite`, carolToken, 'POST', {});
		await ok(`/api/v1/statuses/${targetNote.id}/reblog`, bobToken, 'POST', {});
		await ok(`/api/v1/statuses/${targetNote.id}/reblog`, carolToken, 'POST', {});

		let favGroup: Json | undefined;
		let reblogGroup: Json | undefined;
		for (let i = 0; i < 30; i++) {
			const v2 = await ok('/api/v2/notifications?grouped_types[]=favourite&grouped_types[]=reblog', aliceToken);
			favGroup = v2.notification_groups.find((g: Json) => g.type === 'favourite' && g.status_id === targetNote.id && g.notifications_count >= 2);
			reblogGroup = v2.notification_groups.find((g: Json) => g.type === 'reblog' && g.status_id === targetNote.id && g.notifications_count >= 2);
			if (favGroup && reblogGroup) break;
			await new Promise(resolve => setTimeout(resolve, 100));
		}
		assert.ok(favGroup && favGroup.group_key.startsWith('grouped-favourite-'));
		assert.ok(favGroup.sample_account_ids.includes(bob.id) && favGroup.sample_account_ids.includes(carolId));
		assert.ok(reblogGroup && reblogGroup.group_key.startsWith('grouped-reblog-'));
		const favGroupAccounts = await ok(`/api/v2/notifications/${favGroup.group_key}/accounts`, aliceToken) as Json[];
		assert.ok(favGroupAccounts.some(a => a.id === bob.id) && favGroupAccounts.some(a => a.id === carolId));

		const tagA = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'Tag match A #e2etag_a #e2etag_req' });
		const tagB = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'Tag match B #e2etag_b #e2etag_req' });
		const tagSkip = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'Tag skip #e2etag_a #e2etag_req #e2etag_skip' });
		const tagged = await ok('/api/v1/timelines/tag/e2etag_a?any[]=e2etag_b&all[]=e2etag_req&none[]=e2etag_skip', aliceToken) as Json[];
		assert.ok(tagged.some(item => item.id === tagA.id));
		assert.ok(tagged.some(item => item.id === tagB.id));
		assert.equal(tagged.some(item => item.id === tagSkip.id), false);

		const selfDm = await ok('/api/v1/statuses', aliceToken, 'POST', { status: 'E2E self note without recipients', visibility: 'direct' });
		assert.equal(selfDm.visibility, 'direct');
		const multiDm = await ok('/api/v1/statuses', aliceToken, 'POST', { status: '@gateway_bob @gateway_carol group DM root', visibility: 'direct' });
		const inheritedReply = await ok('/api/v1/statuses', bobToken, 'POST', { status: 'Reply without explicit carol mention', in_reply_to_id: multiDm.id, visibility: 'direct' });
		assert.equal((await ok(`/api/v1/statuses/${inheritedReply.id}`, carolToken)).id, inheritedReply.id);

		const followedTag = await ok('/api/v1/tags/e2efollow/follow', aliceToken, 'POST', {});
		assert.equal(followedTag.following, true);
		assert.equal((await ok('/api/v1/tags/e2efollow', aliceToken)).following, true);
		assert.ok(((await ok('/api/v1/followed_tags', aliceToken)) as Json[]).some(t => t.name.toLowerCase() === 'e2efollow'));
		const unfollowedTag = await ok('/api/v1/tags/e2efollow/unfollow', aliceToken, 'POST', {});
		assert.equal(unfollowedTag.following, false);

		await ok(`/api/v1/accounts/${carolId}/follow`, bobToken, 'POST', {});
		await ok(`/api/v1/follow_requests/${bob.id}/authorize`, carolToken, 'POST', {});
		await ok(`/api/v1/accounts/${bob.id}/follow`, carolToken, 'POST', {});
		const exclList = await ok('/api/v1/lists', bobToken, 'POST', { title: 'Exclusive', exclusive: true, replies_policy: 'followed' });
		assert.equal(exclList.exclusive, true);
		assert.equal(exclList.replies_policy, 'followed');
		await ok(`/api/v1/lists/${exclList.id}/accounts`, bobToken, 'POST', { account_ids: [carolId] });
		const carolPost = await ok('/api/v1/statuses', carolToken, 'POST', { status: 'Exclusive hidden from home timeline' });
		assert.ok(((await ok(`/api/v1/timelines/list/${exclList.id}`, bobToken)) as Json[]).some(item => item.id === carolPost.id));
		assert.equal(((await ok('/api/v1/timelines/home', bobToken)) as Json[]).some(item => item.id === carolPost.id), false);

		const profileScoped = await authorize(alice, 'profile');
		assert.equal((await ok('/api/v1/accounts/verify_credentials', profileScoped.token)).id, alice.id);
		assert.equal((await request('/api/v1/preferences', profileScoped.token)).status, 403);
		assert.equal((await request(`/api/v1/accounts/${bob.id}`, profileScoped.token)).status, 403);

		const statusesOnly = await authorize(bob, 'read:statuses');
		const listsOnly = await authorize(bob, 'read:lists');
		const deniedListWs = new WebSocket(`ws://127.0.0.1:${port}/api/v1/streaming?access_token=${encodeURIComponent(statusesOnly.token)}&stream=list&list=${exclList.id}`);
		sockets.push(deniedListWs);
		deniedListWs.on('error', () => undefined);
		const deniedCode = await new Promise<number>(resolve => {
			deniedListWs.once('unexpected-response', (_req, res) => { res.resume(); resolve(res.statusCode ?? 0); });
		});
		assert.equal(deniedCode, 403);
		const allowedListWs = new WebSocket(`ws://127.0.0.1:${port}/api/v1/streaming?access_token=${encodeURIComponent(listsOnly.token)}&stream=list&list=${exclList.id}`);
		sockets.push(allowedListWs);
		await once(allowedListWs, 'open');
	});

	test('restarts the embedded host with an active compatibility stream', async () => {
		const socket = new WebSocket(`ws://127.0.0.1:${port}/api/v1/streaming?access_token=${encodeURIComponent(bobToken)}&stream=user`);
		sockets.push(socket); await once(socket, 'open');
		const closed = once(socket, 'close');
		await sendEnvResetRequest();
		await closed;
		assert.equal(socket.readyState, WebSocket.CLOSED);
		assert.ok((await ok('/api/v1/instance')).version);
	});
});
