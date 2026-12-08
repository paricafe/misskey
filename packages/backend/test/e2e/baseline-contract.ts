/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import type { IncomingMessage } from 'node:http';
import type WebSocket from 'ws';
import {
	api,
	castAsError,
	connectStream,
	createAppToken,
	host,
	post,
	relativeFetch,
	signup,
	waitFire,
} from '../utils.js';
import type * as misskey from 'misskey-js';

const WAIT_OPTS = { timeout: 5000, interval: 40 };

async function createUser(prefix: string): Promise<misskey.entities.SignupResponse> {
	const username = `${prefix}_${randomUUID().slice(0, 6)}`;
	const user = await signup({ username });
	assert.ok(user?.id && user?.token, `signup failed for ${username}: ${JSON.stringify(user)}`);
	return user;
}

describe('Upstream develop backend behavioral contract baseline', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let carol: misskey.entities.SignupResponse;
	const sockets: WebSocket[] = [];

	beforeAll(async () => {
		alice = await signup({ username: 'contract_alice' });
		bob = await signup({ username: 'contract_bob' });
		carol = await signup({ username: 'contract_carol' });
	}, 1000 * 60 * 2);

	afterEach(() => {
		for (const ws of sockets.splice(0)) {
			if (ws.readyState <= 1) {
				ws.terminate();
			}
		}
	});

	describe('1. Auth, MiAuth claim, suspension, and token revocation', () => {
		test('accepts native token via body and Bearer header and rejects invalid tokens', async () => {
			const viaBody = await api('i', {}, bob);
			assert.equal(viaBody.status, 200);
			assert.equal(viaBody.body.id, bob.id);

			const viaBearer = await api('i', {}, { token: bob.token, bearer: true });
			assert.equal(viaBearer.status, 200);
			assert.equal(viaBearer.body.id, bob.id);

			const invalid = await api('i', {}, { token: 'invalid-native-or-app-token', bearer: true });
			assert.equal(invalid.status, 401);
			assert.equal(castAsError(invalid.body as unknown as Record<string, unknown>).error.code, 'AUTHENTICATION_FAILED');
		});

		test('claims a MiAuth session once sequentially and revokes the issued token cleanly', async () => {
			const session = randomUUID();
			const gen = await api('miauth/gen-token', {
				session,
				permission: ['read:account', 'write:notes'],
				name: 'Contract MiAuth Client',
			}, bob);
			assert.equal(gen.status, 200);

			const firstCheck = await relativeFetch(`api/miauth/${session}/check`, { method: 'POST' });
			assert.equal(firstCheck.status, 200);
			const firstPayload = await firstCheck.json() as { ok: boolean; token?: string; user?: { id: string } };
			assert.equal(firstPayload.ok, true);
			assert.ok(firstPayload.token);
			assert.equal(firstPayload.user?.id, bob.id);

			// ApiServerService persists fetched=true without awaiting, so poll until settled
			await vi.waitFor(async () => {
				const repeatCheck = await relativeFetch(`api/miauth/${session}/check`, { method: 'POST' });
				assert.equal(repeatCheck.status, 200);
				assert.deepEqual(await repeatCheck.json(), { ok: false });
			}, { timeout: 2000, interval: 40 });

			const authed = await api('i', {}, { token: firstPayload.token });
			assert.equal(authed.status, 200);
			assert.equal(authed.body.id, bob.id);

			const revoked = await api('i/revoke-token', { token: firstPayload.token }, { token: firstPayload.token });
			assert.equal(revoked.status, 204);

			const afterRevoke = await api('i', {}, { token: firstPayload.token });
			assert.equal(afterRevoke.status, 401);
		});

		test('blocks suspended user actions while allowing app token revocation', async () => {
			const target = await createUser('c_susp');
			const appToken = await createAppToken(target, ['read:account', 'write:notes']);

			const suspendRes = await api('admin/suspend-user', { userId: target.id }, alice);
			assert.equal(suspendRes.status, 204);

			const blockedPost = await api('notes/create', { text: 'should be blocked' }, { token: appToken });
			assert.equal(blockedPost.status, 403);
			assert.equal(castAsError(blockedPost.body as unknown as Record<string, unknown>).error.code, 'YOUR_ACCOUNT_SUSPENDED');

			const revokeWhileSuspended = await api('i/revoke-token', { token: appToken }, { token: appToken });
			assert.equal(revokeWhileSuspended.status, 204);

			const afterRevoke = await api('i/revoke-token', { token: appToken }, { token: appToken });
			assert.equal(afterRevoke.status, 401);
		});
	});

	describe('2. Note lifecycle, visibility isolation, reactions, and deletion', () => {
		test('enforces public, followers, and specified visibility and cleans up reactions and deleted notes', async () => {
			const followRes = await api('following/create', { userId: alice.id }, bob);
			assert.equal(followRes.status, 200);

			const pubNote = await post(alice, { text: 'contract-public-note', visibility: 'public' });
			const folNote = await post(alice, { text: 'contract-followers-note', visibility: 'followers' });
			const dmNote = await post(alice, {
				text: 'contract-direct-note',
				visibility: 'specified',
				visibleUserIds: [carol.id],
			});

			const bobShowPublic = await api('notes/show', { noteId: pubNote.id }, bob);
			assert.equal(bobShowPublic.status, 200);
			assert.equal(bobShowPublic.body.text, 'contract-public-note');

			const bobShowFollowers = await api('notes/show', { noteId: folNote.id }, bob);
			assert.equal(bobShowFollowers.status, 200);
			assert.equal(bobShowFollowers.body.text, 'contract-followers-note');

			const carolShowFollowers = await api('notes/show', { noteId: folNote.id }, carol);
			assert.equal(carolShowFollowers.status, 200);
			assert.equal(carolShowFollowers.body.isHidden, true);
			assert.equal(carolShowFollowers.body.text, null);

			const bobShowDirect = await api('notes/show', { noteId: dmNote.id }, bob);
			assert.equal(bobShowDirect.status, 200);
			assert.equal(bobShowDirect.body.isHidden, true);
			assert.equal(bobShowDirect.body.text, null);

			const carolShowDirect = await api('notes/show', { noteId: dmNote.id }, carol);
			assert.equal(carolShowDirect.status, 200);
			assert.equal(carolShowDirect.body.text, 'contract-direct-note');

			const reactCreate = await api('notes/reactions/create', { noteId: pubNote.id, reaction: '👍' }, bob);
			assert.equal(reactCreate.status, 204);

			const afterReact = await api('notes/show', { noteId: pubNote.id }, alice);
			assert.equal(afterReact.status, 200);
			assert.equal(afterReact.body.reactions['👍'], 1);

			const reactDelete = await api('notes/reactions/delete', { noteId: pubNote.id }, bob);
			assert.equal(reactDelete.status, 204);

			const afterUnreact = await api('notes/show', { noteId: pubNote.id }, alice);
			assert.equal(afterUnreact.status, 200);
			assert.equal(afterUnreact.body.reactions['👍'] ?? 0, 0);

			const deleteRes = await api('notes/delete', { noteId: pubNote.id }, alice);
			assert.equal(deleteRes.status, 204);

			const afterDelete = await api('notes/show', { noteId: pubNote.id }, alice);
			assert.equal(afterDelete.status, 400);
			assert.equal(castAsError(afterDelete.body as unknown as Record<string, unknown>).error.code, 'NO_SUCH_NOTE');
		});
	});

	describe('3. Relations and timeline filtering', () => {
		test('delivers followed notes to home timeline and hides blocked and muted authors', async () => {
			const author = await createUser('c_rel_a');
			const reader = await createUser('c_rel_b');
			const muted = await createUser('c_rel_m');
			const blocker = await createUser('c_rel_k');

			const followRes = await api('following/create', { userId: author.id }, reader);
			assert.equal(followRes.status, 200);

			const followedNote = await post(author, { text: 'contract-followed-note', visibility: 'followers' });
			await vi.waitFor(async () => {
				const home = await api('notes/timeline', { limit: 20 }, reader);
				assert.equal(home.status, 200);
				assert.equal(home.body.some((n) => n.id === followedNote.id), true);
			}, WAIT_OPTS);

			const muteRes = await api('mute/create', { userId: muted.id }, reader);
			assert.equal(muteRes.status, 204);
			const mutedNote = await post(muted, { text: 'contract-muted-note', visibility: 'public' });
			const visibleNote = await post(author, { text: 'contract-visible-note', visibility: 'public' });

			await vi.waitFor(async () => {
				const ltl = await api('notes/local-timeline', { limit: 30 }, reader);
				assert.equal(ltl.status, 200);
				assert.equal(ltl.body.some((n) => n.id === visibleNote.id), true);
				assert.equal(ltl.body.some((n) => n.id === mutedNote.id), false);
			}, WAIT_OPTS);

			const blockRes = await api('blocking/create', { userId: reader.id }, blocker);
			assert.equal(blockRes.status, 200);
			const blockerNote = await post(blocker, { text: 'contract-blocker-note', visibility: 'public' });

			const blockedFollow = await api('following/create', { userId: blocker.id }, reader);
			assert.equal(blockedFollow.status, 400);

			const blockedReply = await api('notes/create', { replyId: blockerNote.id, text: 'blocked reply' }, reader);
			assert.equal(blockedReply.status, 400);

			await vi.waitFor(async () => {
				const ltl = await api('notes/local-timeline', { limit: 30 }, reader);
				assert.equal(ltl.status, 200);
				assert.equal(ltl.body.some((n) => n.id === blockerNote.id), false);
			}, WAIT_OPTS);
		});
	});

	describe('4. WebSocket streaming realtime', () => {
		test('delivers homeTimeline note events over WebSocket and rejects invalid or suspended tokens', async () => {
			const publisher = await createUser('c_ws_pub');
			const subscriber = await createUser('c_ws_sub');
			const suspended = await createUser('c_ws_sup');

			const followRes = await api('following/create', { userId: publisher.id }, subscriber);
			assert.equal(followRes.status, 200);

			const marker = `contract-ws-${randomUUID().slice(0, 8)}`;
			const fired = await waitFire(
				subscriber,
				'homeTimeline',
				() => post(publisher, { text: marker, visibility: 'public' }),
				(msg) => msg.type === 'note' && msg.body?.text === marker,
			);
			assert.equal(fired, true);

			await assert.rejects(
				connectStream({ token: 'invalid-ws-token', bearer: true }, 'homeTimeline', () => {}),
				(err: IncomingMessage) => {
					assert.equal(err.statusCode, 401);
					return true;
				},
			);

			const suspendRes = await api('admin/suspend-user', { userId: suspended.id }, alice);
			assert.equal(suspendRes.status, 204);

			await assert.rejects(
				connectStream(suspended, 'homeTimeline', () => {}),
				(err: IncomingMessage) => {
					assert.equal(err.statusCode, 403);
					return true;
				},
			);
		});
	});

	describe('5. App token scope and role enforcement', () => {
		test('enforces OAuth-style app scopes and admin role boundaries', async () => {
			const readOnlyToken = await createAppToken(bob, ['read:account']);

			const iRes = await api('i', {}, { token: readOnlyToken });
			assert.equal(iRes.status, 200);
			assert.equal(iRes.body.id, bob.id);

			const forbiddenWrite = await api('notes/create', { text: 'scope denied' }, { token: readOnlyToken });
			assert.equal(forbiddenWrite.status, 403);
			assert.equal(castAsError(forbiddenWrite.body as unknown as Record<string, unknown>).error.code, 'PERMISSION_DENIED');

			const nonAdminStats = await api('admin/get-index-stats', {}, bob);
			assert.equal(nonAdminStats.status, 403);
			assert.equal(castAsError(nonAdminStats.body as unknown as Record<string, unknown>).error.code, 'ROLE_PERMISSION_DENIED');

			const adminStats = await api('admin/get-index-stats', {}, alice);
			assert.equal(adminStats.status, 200);
		});
	});

	describe('6. Public protocol, OpenAPI, and cache headers contract', () => {
		test('serves OpenAPI api.json, NodeInfo 2.0, WebFinger, and public Cache-Control on /api/emojis', async () => {
			const apiJsonRes = await relativeFetch('api.json');
			assert.equal(apiJsonRes.status, 200);
			const spec = await apiJsonRes.json() as { openapi: string; paths: Record<string, unknown> };
			assert.match(spec.openapi, /^3\./);
			assert.ok(Object.keys(spec.paths).length >= 430);

			const disableFed = await api('admin/update-meta', { federation: 'none' }, alice);
			assert.equal(disableFed.status, 204);

			const disabledNodeinfoRes = await relativeFetch('.well-known/nodeinfo');
			assert.equal(disabledNodeinfoRes.status, 403);

			const enableFed = await api('admin/update-meta', { federation: 'all' }, alice);
			assert.equal(enableFed.status, 204);

			const wkNodeinfoRes = await relativeFetch('.well-known/nodeinfo');
			assert.equal(wkNodeinfoRes.status, 200);
			const wkNodeinfo = await wkNodeinfoRes.json() as { links: Array<{ rel: string; href: string }> };
			const link20 = wkNodeinfo.links.find((l) => l.rel.endsWith('/2.0'));
			assert.ok(link20);
			const nodeinfoPath = new URL(link20.href).pathname.replace(/^\//, '');
			const nodeinfoRes = await relativeFetch(nodeinfoPath);
			assert.equal(nodeinfoRes.status, 200);
			const nodeinfo = await nodeinfoRes.json() as { software: { name: string } };
			assert.equal(nodeinfo.software.name, 'misskey');

			const acct = `acct:${alice.username}@${host}`;
			const wfRes = await relativeFetch(`.well-known/webfinger?resource=${encodeURIComponent(acct)}`);
			assert.equal(wfRes.status, 200);
			const wf = await wfRes.json() as { subject: string };
			assert.equal(wf.subject, acct);

			const emojisRes = await relativeFetch('api/emojis');
			assert.equal(emojisRes.status, 200);
			assert.equal(emojisRes.headers.get('cache-control'), 'public, max-age=3600');
			const emojisBody = await emojisRes.json() as { emojis: unknown[] };
			assert.ok(Array.isArray(emojisBody.emojis));
		});
	});
});
