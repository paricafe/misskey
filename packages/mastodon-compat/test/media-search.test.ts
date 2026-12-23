/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { EntityConverter } from '../src/entities.js';
import { registerMediaSearch } from '../src/media-search.js';
import { NativeClient, NativeError } from '../src/native-client.js';
import { formParameters, parameters } from '../src/parameters.js';
import { Routes } from '../src/routes.js';
import { CompatStore } from '../src/store.js';
import type { Json, NativeTransportRequest } from '../src/types.js';

const alice = { id: 'alice', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00Z' };
const note = (id = 'opaque-note', extra: Json = {}): Json => ({ id, userId: 'alice', user: alice, text: 'Current text', createdAt: '2026-01-01T00:00:00Z', visibility: 'public', files: [], ...extra });
const file = (extra: Json = {}): Json => ({ id: 'opaque-file', userId: 'alice', type: 'image/png', url: 'https://social.example/file.png', properties: { width: 20, height: 10 }, comment: null, ...extra });

async function fixture(t: TestContext, handler: (endpoint: string, body: Json, request: NativeTransportRequest) => unknown | Promise<unknown>, scopes = ['read', 'write']) {
	const app = Fastify();
	await app.register(multipart, { limits: { fileSize: 1024, files: 2 } });
	app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => {
		try { done(null, formParameters(String(body))); } catch (error) { done(error as Error); }
	});
	app.addHook('preValidation', async request => {
		request.query = parameters(request.query);
		if (!request.isMultipart()) request.body = parameters(request.body);
	});
	app.setErrorHandler((error, _request, reply) => {
		const status = error instanceof NativeError ? error.status === 400 ? 422 : error.status : (error as { statusCode?: number }).statusCode ?? 500;
		reply.code(status).send({ error: (error as Error).message });
	});
	const store = new CompatStore(':memory:');
	const { client } = await store.createClient({ name: 'Client', scopes, redirectUris: ['client://callback'] });
	const { token } = await store.createGrant({ clientId: client.id, scopes, kind: 'user', userId: 'alice', nativeToken: 'native-secret' });
	const calls: Array<{ endpoint: string; body: Json; request: NativeTransportRequest }> = [];
	const native = new NativeClient({ baseUrl: 'http://native.example', publicUrl: 'https://social.example', transport: async request => {
		const endpoint = new URL(request.url).pathname.slice(5);
		if (endpoint === 'ping') return { status: 200, body: '{"pong":0}' };
		const body: Json = request.headers['content-type']?.startsWith('multipart/') ? {} : JSON.parse(String(request.body));
		if (endpoint === 'notes/states') {
			assert.equal(Array.isArray(body.noteIds), true);
			return {
				status: 200,
				body: JSON.stringify(Object.fromEntries(body.noteIds.map((id: string) => [id, { isFavorited: false, isMutedThread: false, myRenoteId: null }]))),
			};
		}
		if (endpoint === 'notes/state') {
			assert.equal(typeof body.noteId, 'string');
			return { status: 200, body: JSON.stringify({ isFavorited: false, isMutedThread: false }) };
		}
		if (endpoint === 'users/show' && body.userId === alice.id) {
			return { status: 200, body: JSON.stringify({ ...alice, pinnedNoteIds: [], pinnedNotes: [] }) };
		}
		if (endpoint === 'users/show' && Array.isArray(body.userIds)) {
			return { status: 200, body: JSON.stringify(body.userIds.includes(alice.id) ? [{ ...alice, pinnedNoteIds: [], pinnedNotes: [] }] : []) };
		}
		calls.push({ endpoint, body, request });
		const result = await handler(endpoint, body, request);
		return result === undefined ? { status: 204, body: '' } : { status: 200, body: JSON.stringify(result) };
	} });
	registerMediaSearch(new Routes(app, { native, entities: new EntityConverter('https://social.example'), store, publicUrl: 'https://social.example' }));
	t.after(async () => { await app.close(); await store.close(); });
	return { app, store, calls, authorization: `Bearer ${token}` };
}

async function encoded(data: FormData): Promise<{ payload: Buffer; headers: Record<string, string> }> {
	const request = new Request('https://gateway.example', { method: 'POST', body: data });
	return { payload: Buffer.from(await request.arrayBuffer()), headers: { 'content-type': request.headers.get('content-type')! } };
}

test('multipart upload accepts binary bytes and trailing metadata through the public native API', async t => {
	let nativeForm: FormData | undefined;
	const f = await fixture(t, async (endpoint, _body, request) => {
		assert.equal(endpoint, 'drive/files/create');
		assert.equal(request.headers.authorization, 'Bearer native-secret');
		nativeForm = await new Request(request.url, { method: 'POST', headers: request.headers, body: Buffer.from(request.body) }).formData();
		return file({ comment: nativeForm.get('comment') });
	});
	const data = new FormData();
	const bytes = new Uint8Array([0, 255, 13, 10]);
	data.set('file', new Blob([bytes], { type: 'image/png' }), 'sample.png');
	data.set('description', 'A useful caption');
	data.set('focus', '-0.5,0.7');
	const multi = await encoded(data);
	const response = await f.app.inject({ method: 'POST', url: '/api/v2/media', ...multi, headers: { ...multi.headers, authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.equal(response.json().description, 'A useful caption');
	assert.deepEqual(response.json().meta.focus, { x: -0.5, y: 0.7 });
	assert.equal(nativeForm?.get('force'), 'true');
	assert.deepEqual(new Uint8Array(await (nativeForm?.get('file') as File).arrayBuffer()), bytes);
	assert.deepEqual(await f.store.get('media', 'alice', 'opaque-file'), { focus: { x: -0.5, y: 0.7 } });
});

test('invalid trailing upload fields and custom thumbnails fail before the first native mutation', async t => {
	const f = await fixture(t, () => assert.fail('No native operation should run'));
	for (const focus of ['2,0', 'NaN,0', '0', ',0']) {
		const data = new FormData(); data.set('file', new Blob(['file'], { type: 'image/png' }), 'sample.png'); data.set('focus', focus);
		const multi = await encoded(data);
		const response = await f.app.inject({ method: 'POST', url: '/api/v1/media', ...multi, headers: { ...multi.headers, authorization: f.authorization } });
		assert.equal(response.statusCode, 422, response.body);
	}
	const data = new FormData(); data.set('file', new Blob(['file']), 'sample.png'); data.set('thumbnail', new Blob(['thumb']), 'thumbnail.png');
	const multi = await encoded(data);
	assert.equal((await f.app.inject({ method: 'POST', url: '/api/v1/media', ...multi, headers: { ...multi.headers, authorization: f.authorization } })).statusCode, 422);
	assert.equal(f.calls.length, 0);
});

test('media reads and updates enforce ownership even when native moderator access succeeds', async t => {
	const f = await fixture(t, () => file({ userId: 'someone-else' }));
	for (const method of ['GET', 'PUT'] as const) {
		const response = await f.app.inject({ method, url: '/api/v1/media/opaque-file', headers: { authorization: f.authorization }, ...(method === 'PUT' ? { payload: { description: 'overwrite' } } : {}) });
		assert.equal(response.statusCode, 404, response.body);
	}
	assert.ok(f.calls.every(call => call.endpoint === 'drive/files/show'));
});

test('media update preserves omitted descriptions and persists focus across later reads', async t => {
	const f = await fixture(t, endpoint => { assert.equal(endpoint, 'drive/files/show'); return file({ comment: 'Keep this' }); });
	const updated = await f.app.inject({ method: 'PUT', url: '/api/v1/media/opaque-file', headers: { authorization: f.authorization }, payload: { focus: '0.1,-0.2' } });
	assert.equal(updated.statusCode, 200, updated.body);
	assert.equal(updated.json().description, 'Keep this');
	const read = await f.app.inject({ method: 'GET', url: '/api/v1/media/opaque-file', headers: { authorization: f.authorization } });
	assert.deepEqual(read.json().meta.focus, { x: 0.1, y: -0.2 });
});

test('media operations require the media scope before uploading', async t => {
	const f = await fixture(t, () => assert.fail('No native operation should run'), ['read']);
	const response = await f.app.inject({ method: 'POST', url: '/api/v1/media', headers: { authorization: f.authorization }, payload: {} });
	assert.equal(response.statusCode, 403);
	assert.equal(f.calls.length, 0);
});

test('profile updates decode bracket fields and map native preferences plus isolated source defaults', async t => {
	const f = await fixture(t, (endpoint, body) => { assert.equal(endpoint, 'i/update'); return { ...alice, ...body }; });
	const response = await f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', headers: { authorization: f.authorization, 'content-type': 'application/x-www-form-urlencoded' }, payload: 'display_name=Updated&locked=false&bot=true&fields_attributes%5B0%5D%5Bname%5D=Site&fields_attributes%5B0%5D%5Bvalue%5D=https%3A%2F%2Fexample.com&source%5Bprivacy%5D=private&source%5Bsensitive%5D=true&source%5Blanguage%5D=ja' });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(f.calls[0].body, { name: 'Updated', isLocked: false, isBot: true, fields: [{ name: 'Site', value: 'https://example.com' }], alwaysMarkNsfw: true, lang: 'ja' });
	assert.equal(response.json().source.privacy, 'private');
	assert.equal(response.json().source.sensitive, true);
	assert.equal(response.json().source.language, 'ja');
	assert.deepEqual(await f.store.get('account-source', 'alice', 'defaults'), { privacy: 'private', sensitive: true, language: 'ja' });
});

test('profile multipart uploads both images and applies their native IDs in a single profile update', async t => {
	let uploads = 0;
	const f = await fixture(t, (endpoint, body) => {
		if (endpoint === 'drive/files/create') return file({ id: `image-${++uploads}` });
		assert.equal(endpoint, 'i/update');
		assert.deepEqual(body, { name: 'Updated', avatarId: 'image-1', bannerId: 'image-2' });
		return { ...alice, name: body.name };
	});
	const data = new FormData();
	data.set('avatar', new Blob(['avatar'], { type: 'image/png' }), 'avatar.png');
	data.set('header', new Blob(['header'], { type: 'image/jpeg' }), 'header.jpg');
	data.set('display_name', 'Updated');
	const multi = await encoded(data);
	const response = await f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', ...multi, headers: { ...multi.headers, authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(f.calls.map(call => call.endpoint), ['drive/files/create', 'drive/files/create', 'i/update']);
});

test('invalid profile preferences reject a multipart request before uploading an avatar', async t => {
	const f = await fixture(t, () => assert.fail('No native operation should run'));
	const data = new FormData(); data.set('avatar', new Blob(['avatar'], { type: 'image/png' }), 'avatar.png'); data.set('source[privacy]', 'wrong');
	const multi = await encoded(data);
	assert.equal((await f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', ...multi, headers: { ...multi.headers, authorization: f.authorization } })).statusCode, 422);
	assert.equal(f.calls.length, 0);
});

test('concurrent profile preference updates merge source fields without losing private visibility', async t => {
	let calls = 0;
	let release!: () => void;
	const gate = new Promise<void>(resolve => { release = resolve; });
	const f = await fixture(t, async (endpoint, body) => {
		if (endpoint === 'i' || endpoint === 'i/update') {
			if (++calls === 2) release();
			await gate;
			return { ...alice, ...body };
		}
		return alice;
	});
	const [first, second] = await Promise.all([
		f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', headers: { authorization: f.authorization }, payload: { source: { privacy: 'private' } } }),
		f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', headers: { authorization: f.authorization }, payload: { source: { language: 'fr' } } }),
	]);
	assert.equal(first.statusCode, 200, first.body);
	assert.equal(second.statusCode, 200, second.body);
	assert.deepEqual(await f.store.get('account-source', 'alice', 'defaults'), { privacy: 'private', language: 'fr' });
});

test('search returns the requested category and the correct hashtag entity version', async t => {
	const f = await fixture(t, (endpoint, body) => { assert.equal(endpoint, 'hashtags/search'); assert.equal(body.query, 'tag'); return ['tag', 'tag2']; });
	for (const version of [1, 2]) {
		const response = await f.app.inject({ method: 'GET', url: `/api/v${version}/search?q=%23tag&type=hashtags`, headers: { authorization: f.authorization } });
		assert.equal(response.statusCode, 200, response.body);
		assert.deepEqual(response.json().accounts, []);
		assert.deepEqual(response.json().statuses, []);
		assert.deepEqual(response.json().hashtags[0], version === 1 ? 'tag' : { name: 'tag', url: 'https://social.example/tags/tag', history: [] });
	}
});

test('anonymous search allows known accounts but prevents resolution, offset and full text search', async t => {
	const f = await fixture(t, (endpoint) => endpoint === 'users/search' ? [alice] : []);
	const result = await f.app.inject({ method: 'GET', url: '/api/v2/search?q=alice' });
	assert.equal(result.statusCode, 200);
	assert.equal(result.json().accounts[0].id, 'alice');
	assert.ok(f.calls.every(call => call.endpoint !== 'notes/search'));
	for (const query of ['resolve=true', 'offset=1&type=accounts', 'following=true']) assert.equal((await f.app.inject({ method: 'GET', url: `/api/v2/search?q=alice&${query}` })).statusCode, 401);
});

test('status search applies opaque cursor offsets and removes invisible results', async t => {
	const f = await fixture(t, (endpoint, body) => {
		assert.equal(endpoint, 'notes/search');
		assert.equal(body.userId, 'alice');
		assert.equal(body.sinceId, 'lower-opaque');
		assert.equal(body.offset, undefined);
		if (body.untilId === 'upper-opaque') return [note('n5'), note('n4', { isHidden: true }), note('n3')];
		assert.equal(body.untilId, 'n3');
		return [note('n2')];
	});
	const response = await f.app.inject({ method: 'GET', url: '/api/v2/search?q=text&type=statuses&offset=1&limit=2&max_id=upper-opaque&min_id=lower-opaque&account_id=alice', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.equal(response.json().statuses.map((status: Json) => status.id).length, 2);
	assert.deepEqual(response.json().statuses.map((status: Json) => status.id), ['n3', 'n2']);
	assert.equal(f.calls.length, 2);
});

test('status search continues paging after a filtered short page from native search', async t => {
	const f = await fixture(t, (endpoint, body) => {
		assert.equal(endpoint, 'notes/search');
		if (!body.untilId) return [note('n4')];
		if (body.untilId === 'n4') return [note('n3'), note('n2')];
		return [];
	});
	const response = await f.app.inject({ method: 'GET', url: '/api/v2/search?q=text&type=statuses&limit=2', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(response.json().statuses.map((status: Json) => status.id), ['n4', 'n3']);
	assert.equal(f.calls.length, 2);
});

test('status search continues paging after an entirely hidden page with min_id and bounded cursor advancement', async t => {
	const f = await fixture(t, (endpoint, body) => {
		assert.equal(endpoint, 'notes/search');
		if (body.sinceId === 'n1' && !body.untilId) return [note('n2', { isHidden: true }), note('n3', { isHidden: true })];
		if (body.sinceId === 'n3' && !body.untilId) return [note('n4'), note('n5')];
		return [];
	});
	const response = await f.app.inject({ method: 'GET', url: '/api/v2/search?q=text&type=statuses&limit=2&min_id=n1', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(response.json().statuses.map((status: Json) => status.id), ['n4', 'n5']);
	assert.equal(f.calls.length, 2);
});

test('URL resolution uses the native resolver and respects result type and visibility', async t => {
	const f = await fixture(t, (endpoint, body) => { assert.equal(endpoint, 'ap/show'); assert.equal(body.uri, 'https://remote.example/note'); return { type: 'Note', object: note('remote', { isHidden: true }) }; });
	const response = await f.app.inject({ method: 'GET', url: '/api/v2/search?q=https%3A%2F%2Fremote.example%2Fnote&resolve=true', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(response.json(), { accounts: [], statuses: [], hashtags: [] });
});

test('edit history converts native snapshots without replacing old media, poll or warning values', async t => {
	const f = await fixture(t, () => note('edited', { updatedAt: '2026-01-02T00:00:00Z', cw: 'Current warning', history: [{ createdAt: '2026-01-01T00:00:00Z', text: 'Old text', cw: 'Old warning', sensitive: true, files: [file({ comment: 'Old caption' })], emojiUrls: { wave: 'https://social.example/wave.png' }, poll: { multiple: false, choices: [{ text: 'Old option', votes: 1 }] } }] }));
	const response = await f.app.inject({ method: 'GET', url: '/api/v1/statuses/edited/history', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	const revisions = response.json();
	assert.equal(revisions.length, 2);
	assert.match(revisions[0].content, /Old text/u);
	assert.equal(revisions[0].spoiler_text, 'Old warning');
	assert.equal(revisions[0].sensitive, true);
	assert.equal(revisions[0].media_attachments[0].description, 'Old caption');
	assert.deepEqual(revisions[0].poll, { options: [{ title: 'Old option' }] });
	assert.equal(revisions[0].emojis[0].shortcode, 'wave');
	assert.equal(revisions[1].created_at, '2026-01-02T00:00:00.000Z');
	assert.ok(f.calls.some(call => call.endpoint === 'notes/show' && call.body.withHistory === true), 'edit history must be requested from the native API');
	assert.deepEqual(revisions[1].media_attachments, []);
	assert.equal(revisions[1].poll, null);
});

test('translation converts native text safely and separates the native warning delimiter', async t => {
	const f = await fixture(t, (endpoint, body) => {
		if (endpoint === 'notes/show') return note('translated', { cw: '元の警告' });
		assert.equal(endpoint, 'notes/translate');
		assert.deepEqual(body, { noteId: 'translated', targetLang: 'en' });
		return { sourceLang: 'JA', text: 'Translated warning\n-----\nHello <script>bad()</script>' };
	});
	const response = await f.app.inject({ method: 'POST', url: '/api/v1/statuses/translated/translate', headers: { authorization: f.authorization }, payload: { lang: 'en' } });
	assert.equal(response.statusCode, 200, response.body);
	assert.equal(response.json().spoiler_text, 'Translated warning');
	assert.match(response.json().content, /&lt;script&gt;/u);
	assert.doesNotMatch(response.json().content, /<script>/u);
	assert.equal(response.json().detected_source_language, 'ja');
});

test('status search with min_id keeps paging backward after a single-item descending page', async t => {
	const f = await fixture(t, (endpoint, body) => {
		assert.equal(endpoint, 'notes/search');
		if (!body.untilId) return [note('n5')];
		if (body.untilId === 'n5') return [note('n3')];
		return [];
	});
	const response = await f.app.inject({ method: 'GET', url: '/api/v2/search?q=text&type=statuses&limit=2&min_id=n1', headers: { authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(response.json().statuses.map((status: Json) => status.id), ['n5', 'n3']);
});

test('translation accepts BCP-47 numeric region codes from Accept-Language', async t => {
	const f = await fixture(t, (endpoint, body) => {
		if (endpoint === 'notes/show') return note('translated');
		assert.equal(endpoint, 'notes/translate');
		assert.deepEqual(body, { noteId: 'translated', targetLang: 'es-419' });
		return { sourceLang: 'EN', text: 'Hola' };
	});
	const response = await f.app.inject({
		method: 'POST',
		url: '/api/v1/statuses/translated/translate',
		headers: { authorization: f.authorization, 'accept-language': 'es-419,es;q=0.9' },
		payload: {},
	});
	assert.equal(response.statusCode, 200, response.body);
	assert.equal(response.json().language, 'es-419');
});

test('profile update accepts unindexed multipart fields_attributes and falls back when i/update rejects an unsupported language', async t => {
	const f = await fixture(t, (endpoint, body) => {
		if (endpoint === 'i/update') {
			if (body.lang === 'xx-YY') throw new NativeError(400, 'INVALID_PARAM', 'Invalid lang');
			return { ...alice, ...body };
		}
		return alice;
	});
	const data = new FormData();
	data.append('display_name', 'Fallback User');
	data.append('source[language]', 'xx-yy');
	data.append('fields_attributes[][name]', 'Blog');
	data.append('fields_attributes[][value]', 'https://blog.example');
	data.append('fields_attributes[][name]', 'Repo');
	data.append('fields_attributes[][value]', 'https://code.example');
	const multi = await encoded(data);
	const response = await f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', ...multi, headers: { ...multi.headers, authorization: f.authorization } });
	assert.equal(response.statusCode, 200, response.body);
	assert.equal(response.json().source.language, 'xx-yy');
	assert.deepEqual(f.calls.map(call => call.endpoint), ['i/update', 'i/update']);
	assert.equal(f.calls[0].body.lang, 'xx-YY');
	assert.equal(f.calls[1].body.lang, undefined);
	assert.deepEqual(f.calls[1].body.fields, [
		{ name: 'Blog', value: 'https://blog.example' },
		{ name: 'Repo', value: 'https://code.example' },
	]);
});

test('media update clears stored focus on empty string or null and preserves it when omitted', async t => {
	const f = await fixture(t, endpoint => { assert.equal(endpoint, 'drive/files/show'); return file({ comment: 'Caption' }); });
	const set = await f.app.inject({ method: 'PUT', url: '/api/v1/media/opaque-file', headers: { authorization: f.authorization }, payload: { focus: '0.25,-0.5' } });
	assert.equal(set.statusCode, 200, set.body);
	assert.deepEqual(set.json().meta.focus, { x: 0.25, y: -0.5 });

	const clearedEmpty = await f.app.inject({ method: 'PUT', url: '/api/v1/media/opaque-file', headers: { authorization: f.authorization }, payload: { focus: '' } });
	assert.equal(clearedEmpty.statusCode, 200, clearedEmpty.body);
	assert.equal(clearedEmpty.json().meta.focus, undefined);
	assert.equal(await f.store.get('media', 'alice', 'opaque-file'), undefined);

	await f.store.put('media', 'alice', 'opaque-file', { focus: { x: 0.1, y: 0.2 } });
	const clearedNull = await f.app.inject({ method: 'PUT', url: '/api/v1/media/opaque-file', headers: { authorization: f.authorization }, payload: { focus: null } });
	assert.equal(clearedNull.statusCode, 200, clearedNull.body);
	assert.equal(clearedNull.json().meta.focus, undefined);
});

test('write:accounts grants read native account for source-only updates and fallback languages yield to native changes', async t => {
	const { toNativePermissions } = await import('../src/scopes.js');
	assert.ok(toNativePermissions(['write:accounts']).includes('read:account'));
	let nativeLang: string | null = 'ja';
	let nativeSensitive = false;
	const f = await fixture(t, (endpoint, body) => {
		if (endpoint === 'i') return { ...alice, lang: nativeLang, alwaysMarkNsfw: nativeSensitive };
		if (endpoint === 'i/update') {
			if (body.lang === 'xx-YY') throw new NativeError(400, 'INVALID_PARAM', 'Invalid lang');
			if (body.lang !== undefined) nativeLang = body.lang;
			if (typeof body.alwaysMarkNsfw === 'boolean') nativeSensitive = body.alwaysMarkNsfw;
			return { ...alice, lang: nativeLang, alwaysMarkNsfw: nativeSensitive };
		}
		return alice;
	}, ['write:accounts']);

	const privacyOnly = await f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', headers: { authorization: f.authorization }, payload: { source: { privacy: 'private' } } });
	assert.equal(privacyOnly.statusCode, 200, privacyOnly.body);
	assert.equal(privacyOnly.json().source.privacy, 'private');
	assert.equal(privacyOnly.json().source.language, 'ja');

	const fallback = await f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', headers: { authorization: f.authorization }, payload: { source: { language: 'xx-yy' } } });
	assert.equal(fallback.statusCode, 200, fallback.body);
	assert.equal(fallback.json().source.language, 'xx-yy');

	nativeLang = 'en';
	const afterWebChange = await f.app.inject({ method: 'PATCH', url: '/api/v1/accounts/update_credentials', headers: { authorization: f.authorization }, payload: {} });
	assert.equal(afterWebChange.statusCode, 200, afterWebChange.body);
	assert.equal(afterWebChange.json().source.language, 'en');
});

test('status edit history backfills UserDetailed on revision accounts', async t => {
	const liteAlice = { id: 'alice', username: 'alice', name: 'Alice' };
	const detailedAlice = { id: 'alice', username: 'alice', name: 'Alice', createdAt: '2024-08-09T10:11:12.000Z', isLocked: true, followersCount: 15, pinnedNoteIds: [], pinnedNotes: [] };
	const app = Fastify();
	app.addHook('preValidation', async request => { request.query = parameters(request.query); request.body = parameters(request.body); });
	const store = new CompatStore(':memory:');
	const { client } = await store.createClient({ name: 'History', scopes: ['read'], redirectUris: ['client://cb'] });
	const { token } = await store.createGrant({ clientId: client.id, scopes: ['read'], kind: 'user', userId: 'alice', nativeToken: 'native-alice' });
	const native = new NativeClient({ baseUrl: 'http://native.example', publicUrl: 'https://social.example', transport: async request => {
		const endpoint = new URL(request.url).pathname.slice(5);
		if (endpoint === 'ping') return { status: 200, body: '{"pong":0}' };
		if (endpoint === 'notes/state') return { status: 200, body: '{"isFavorited":false,"isMutedThread":false}' };
		if (endpoint === 'notes/show') return { status: 200, body: JSON.stringify({ id: 'h1', userId: 'alice', user: liteAlice, text: 'New', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', visibility: 'public', files: [], history: [{ createdAt: '2026-01-01T00:00:00Z', text: 'Old', sensitive: false }] }) };
		if (endpoint === 'users/show') {
			const body = JSON.parse(String(request.body));
			return { status: 200, body: JSON.stringify(Array.isArray(body.userIds) ? [detailedAlice] : detailedAlice) };
		}
		return { status: 404, body: '{}' };
	} });
	registerMediaSearch(new Routes(app, { native, entities: new EntityConverter('https://social.example'), store, publicUrl: 'https://social.example' }));
	t.after(async () => { await app.close(); await store.close(); });

	await store.put('status', 'alice', 'h1', { sensitive: true });
	const res = await app.inject({ method: 'GET', url: '/api/v1/statuses/h1/history', headers: { authorization: `Bearer ${token}` } });
	assert.equal(res.statusCode, 200, res.body);
	const items = res.json();
	assert.equal(items.length, 2);
	for (const rev of items) {
		assert.equal(rev.account.created_at, '2024-08-09T10:11:12.000Z');
		assert.equal(rev.account.locked, true);
		assert.equal(rev.followers_count !== undefined ? rev.followers_count : rev.account.followers_count, 15);
		assert.equal(rev.sensitive, true);
	}
});

test('status search batches state hydration through notes/states and drops deleted statuses omitted from batch state', async t => {
	let batchStateCalls = 0;
	let singleStateCalls = 0;
	const app = Fastify();
	app.addHook('preValidation', async request => { request.query = parameters(request.query); request.body = parameters(request.body); });
	const store = new CompatStore(':memory:');
	const { client } = await store.createClient({ name: 'BatchSearch', scopes: ['read'], redirectUris: ['client://cb'] });
	const { token } = await store.createGrant({ clientId: client.id, scopes: ['read'], kind: 'user', userId: 'alice', nativeToken: 'native-alice' });
	const native = new NativeClient({ baseUrl: 'http://native.example', publicUrl: 'https://social.example', transport: async request => {
		const endpoint = new URL(request.url).pathname.slice(5);
		if (endpoint === 'ping') return { status: 200, body: '{"pong":0}' };
		const body = JSON.parse(String(request.body));
		if (endpoint === 'notes/search') {
			return { status: 200, body: JSON.stringify([note('n3'), note('n2-deleted'), note('n1')]) };
		}
		if (endpoint === 'notes/states') {
			batchStateCalls++;
			return {
				status: 200,
				body: JSON.stringify({
					n3: { isFavorited: true, isMutedThread: false, myRenoteId: 'r3' },
					n1: { isFavorited: false, isMutedThread: true, myRenoteId: null },
				}),
			};
		}
		if (endpoint === 'notes/state') {
			singleStateCalls++;
			return { status: 200, body: '{"isFavorited":false,"isMutedThread":false}' };
		}
		if (endpoint === 'users/show') {
			const detailed = { ...alice, pinnedNoteIds: [], pinnedNotes: [] };
			return { status: 200, body: JSON.stringify(Array.isArray(body.userIds) ? [detailed] : detailed) };
		}
		return { status: 404, body: '{}' };
	} });
	registerMediaSearch(new Routes(app, { native, entities: new EntityConverter('https://social.example'), store, publicUrl: 'https://social.example' }));
	t.after(async () => { await app.close(); await store.close(); });

	const res = await app.inject({ method: 'GET', url: '/api/v2/search?q=hello&type=statuses&limit=20', headers: { authorization: `Bearer ${token}` } });
	assert.equal(res.statusCode, 200, res.body);
	const statuses = res.json().statuses;
	assert.deepEqual(statuses.map((s: Json) => s.id), ['n3', 'n1']);
	assert.equal(statuses[0].bookmarked, true);
	assert.equal(statuses[0].reblogged, true);
	assert.equal(statuses[1].muted, true);
	assert.equal(batchStateCalls, 1);
	assert.equal(singleStateCalls, 0);
});
