/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import WebSocket from 'ws';
import type { IncomingMessage } from 'node:http';
import {
	api,
	castAsError,
	connectStream,
	createAppToken,
	host,
	port,
	post,
	relativeFetch,
	signup,
	waitFire,
} from '../utils.js';
import type * as misskey from 'misskey-js';

const WAIT_OPTS = { timeout: 5000, interval: 40 };

describe('Pre-refactor backend behavioral contract baseline', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let carol: misskey.entities.SignupResponse;
	let dave: misskey.entities.SignupResponse;
	const sockets: WebSocket[] = [];

	beforeAll(async () => {
		alice = await signup({ username: 'contract_alice' });
		bob = await signup({ username: 'contract_bob' });
		carol = await signup({ username: 'contract_carol' });
		dave = await signup({ username: 'contract_dave' });
	}, 1000 * 60 * 2);

	afterEach(() => {
		for (const ws of sockets.splice(0)) {
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				ws.terminate();
			}
		}
	});

	describe('1. Auth, MiAuth atomicity, suspension, and token revocation', () => {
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

		test('claims a MiAuth session at most once across concurrent checks and revokes the issued token cleanly', async () => {
			const session = randomUUID();
			const gen = await api('miauth/gen-token', {
				session,
				permission: ['read:account', 'write:notes'],
				name: 'Contract MiAuth Client',
			}, bob);
			assert.equal(gen.status, 200);

			const checks = await Promise.all(
				Array.from({ length: 5 }, () => relativeFetch(`api/miauth/${session}/check`, { method: 'POST' })),
			);
			const payloads = await Promise.all(checks.map(async (res) => ({
				status: res.status,
				body: await res.json() as { ok: boolean; token?: string; user?: { id: string } },
			})));

			for (const entry of payloads) {
				assert.equal(entry.status, 200);
			}
			const successes = payloads.filter((entry) => entry.body.ok === true);
			const failures = payloads.filter((entry) => entry.body.ok === false);
			assert.equal(successes.length, 1);
			assert.equal(failures.length, 4);

			const claimedToken = successes[0].body.token;
			assert.ok(claimedToken);
			assert.equal(successes[0].body.user?.id, bob.id);

			const repeatCheck = await relativeFetch(`api/miauth/${session}/check`, { method: 'POST' });
			assert.equal(repeatCheck.status, 200);
			assert.deepEqual(await repeatCheck.json(), { ok: false });

			const authed = await api('i', {}, { token: claimedToken });
			assert.equal(authed.status, 200);
			assert.equal(authed.body.id, bob.id);

			const revoked = await api('i/revoke-token', { token: claimedToken }, { token: claimedToken });
			assert.equal(revoked.status, 204);

			const afterRevoke = await api('i', {}, { token: claimedToken });
			assert.equal(afterRevoke.status, 401);
		});

		test('blocks suspended user actions while allowing app token revocation', async () => {
			const daveAppToken = await createAppToken(dave, ['read:account', 'write:notes']);

			const suspendRes = await api('admin/suspend-user', { userId: dave.id }, alice);
			assert.equal(suspendRes.status, 204);

			const blockedPost = await api('notes/create', { text: 'should be blocked' }, { token: daveAppToken });
			assert.equal(blockedPost.status, 403);
			assert.equal(castAsError(blockedPost.body as unknown as Record<string, unknown>).error.code, 'YOUR_ACCOUNT_SUSPENDED');

			const revokeWhileSuspended = await api('i/revoke-token', { token: daveAppToken }, { token: daveAppToken });
			assert.equal(revokeWhileSuspended.status, 204);

			const afterRevoke = await api('i/revoke-token', { token: daveAppToken }, { token: daveAppToken });
			assert.equal(afterRevoke.status, 401);
		});
	});

	describe('2. Note lifecycle, visibility isolation, reactions, polls, and deletion', () => {
		test('enforces public, followers, and specified visibility across show and timelines', async () => {
			const pub = await post(alice, { text: 'contract-pub', visibility: 'public' });
			const fol = await post(alice, { text: 'contract-fol', visibility: 'followers' });
			const spe = await post(alice, { text: 'contract-spe', visibility: 'specified', visibleUserIds: [bob.id] });

			const carolFol = await api('notes/show', { noteId: fol.id }, carol);
			assert.equal(carolFol.status, 200);
			assert.equal(carolFol.body.isHidden, true);
			assert.equal(carolFol.body.text, null);

			const carolSpe = await api('notes/show', { noteId: spe.id }, carol);
			assert.equal(carolSpe.status, 200);
			assert.equal(carolSpe.body.isHidden, true);
			assert.equal(carolSpe.body.text, null);

			const bobSpe = await api('notes/show', { noteId: spe.id }, bob);
			assert.equal(bobSpe.status, 200);
			assert.equal(bobSpe.body.isHidden, undefined);
			assert.equal(bobSpe.body.id, spe.id);
			assert.equal(bobSpe.body.text, 'contract-spe');

			await vi.waitFor(async () => {
				const ltl = await api('notes/local-timeline', { limit: 30 }, carol);
				assert.equal(ltl.status, 200);
				const ids = new Set((ltl.body as misskey.entities.Note[]).map((n) => n.id));
				assert.equal(ids.has(pub.id), true);
				assert.equal(ids.has(fol.id), false);
				assert.equal(ids.has(spe.id), false);
			}, WAIT_OPTS);

			const gtl = await api('notes/global-timeline', { limit: 30 }, carol);
			assert.equal(gtl.status, 200);
			const gtlIds = new Set((gtl.body as misskey.entities.Note[]).map((n) => n.id));
			assert.equal(gtlIds.has(fol.id), false);
			assert.equal(gtlIds.has(spe.id), false);
		});

		test('tracks reactions, single-choice poll votes, and note deletion end-to-end', async () => {
			const note = await post(alice, {
				text: 'contract-poll-and-react',
				poll: {
					choices: ['Alpha', 'Beta'],
					multiple: false,
				},
			});

			const reactRes = await api('notes/reactions/create', { noteId: note.id, reaction: '❤️' }, bob);
			assert.equal(reactRes.status, 204);

			const voteRes = await api('notes/polls/vote', { noteId: note.id, choice: 0 }, bob);
			assert.equal(voteRes.status, 204);

			const dupVote = await api('notes/polls/vote', { noteId: note.id, choice: 1 }, bob);
			assert.equal(dupVote.status, 400);
			assert.equal(castAsError(dupVote.body as unknown as Record<string, unknown>).error.code, 'ALREADY_VOTED');

			const shownAfterActions = await api('notes/show', { noteId: note.id }, bob);
			assert.equal(shownAfterActions.status, 200);
			assert.equal(shownAfterActions.body.reactions['\u2764'], 1);
			assert.equal(shownAfterActions.body.poll?.choices[0].votes, 1);
			assert.equal(shownAfterActions.body.poll?.choices[1].votes, 0);

			const unreactRes = await api('notes/reactions/delete', { noteId: note.id }, bob);
			assert.equal(unreactRes.status, 204);

			const shownAfterUnreact = await api('notes/show', { noteId: note.id }, bob);
			assert.equal(shownAfterUnreact.status, 200);
			assert.equal(shownAfterUnreact.body.reactions['\u2764'], undefined);

			const delRes = await api('notes/delete', { noteId: note.id }, alice);
			assert.equal(delRes.status, 204);

			const afterDelete = await api('notes/show', { noteId: note.id }, alice);
			assert.equal(afterDelete.status, 400);
			assert.equal(castAsError(afterDelete.body as unknown as Record<string, unknown>).error.code, 'NO_SUCH_NOTE');

			const userNotes = await api('users/notes', { userId: alice.id, limit: 30 }, alice);
			assert.equal(userNotes.status, 200);
			assert.equal((userNotes.body as misskey.entities.Note[]).some((n) => n.id === note.id), false);
		});
	});

	describe('3. Relations, follow approval, blocking, and muting isolation', () => {
		test('enforces locked follow requests, reject/accept transitions, blocking, and muting', async () => {
			const followersOnly = await post(alice, { text: 'contract-locked-followers-note', visibility: 'followers' });

			const lockRes = await api('i/update', { isLocked: true }, alice);
			assert.equal(lockRes.status, 200);

			const reqRes = await api('following/create', { userId: alice.id }, carol);
			assert.equal(reqRes.status, 200);

			const pendingProfile = await api('users/show', { userId: alice.id }, carol);
			assert.equal(pendingProfile.status, 200);
			assert.equal(pendingProfile.body.isFollowing, false);
			assert.equal(pendingProfile.body.hasPendingFollowRequestFromYou, true);

			const deniedBeforeAccept = await api('notes/show', { noteId: followersOnly.id }, carol);
			assert.equal(deniedBeforeAccept.status, 200);
			assert.equal(deniedBeforeAccept.body.isHidden, true);
			assert.equal(deniedBeforeAccept.body.text, null);

			const rejectRes = await api('following/requests/reject', { userId: carol.id }, alice);
			assert.equal(rejectRes.status, 204);

			const afterRejectProfile = await api('users/show', { userId: alice.id }, carol);
			assert.equal(afterRejectProfile.status, 200);
			assert.equal(afterRejectProfile.body.isFollowing, false);
			assert.equal(afterRejectProfile.body.hasPendingFollowRequestFromYou, false);

			assert.equal((await api('following/create', { userId: alice.id }, carol)).status, 200);
			assert.equal((await api('following/requests/accept', { userId: carol.id }, alice)).status, 204);

			const afterAcceptNote = await api('notes/show', { noteId: followersOnly.id }, carol);
			assert.equal(afterAcceptNote.status, 200);
			assert.equal(afterAcceptNote.body.id, followersOnly.id);

			const blockRes = await api('blocking/create', { userId: carol.id }, alice);
			assert.equal(blockRes.status, 200);

			const followAfterBlock = await api('following/create', { userId: alice.id }, carol);
			assert.equal(followAfterBlock.status, 400);
			assert.equal(castAsError(followAfterBlock.body as unknown as Record<string, unknown>).error.code, 'BLOCKED');

			const notesWhenBlocked = await api('users/notes', { userId: alice.id, limit: 20 }, carol);
			assert.equal(notesWhenBlocked.status, 200);
			assert.deepEqual(notesWhenBlocked.body, []);

			const hiddenAfterBlock = await api('notes/show', { noteId: followersOnly.id }, carol);
			assert.equal(hiddenAfterBlock.status, 200);
			assert.equal(hiddenAfterBlock.body.isHidden, true);
			assert.equal(hiddenAfterBlock.body.text, null);

			assert.equal((await api('i/update', { isLocked: false }, alice)).status, 200);
			assert.equal((await api('following/create', { userId: alice.id }, bob)).status, 200);
			assert.equal((await api('mute/create', { userId: alice.id }, bob)).status, 204);

			const mutedNote = await post(alice, { text: 'contract-muted-note', visibility: 'public' });
			await vi.waitFor(async () => {
				const ltl = await api('notes/local-timeline', { limit: 20 }, alice);
				assert.equal((ltl.body as misskey.entities.Note[]).some((n) => n.id === mutedNote.id), true);
			}, WAIT_OPTS);

			const bobTimeline = await api('notes/timeline', { limit: 20 }, bob);
			assert.equal(bobTimeline.status, 200);
			assert.equal((bobTimeline.body as misskey.entities.Note[]).some((n) => n.id === mutedNote.id), false);

			const stillFollowing = await api('users/show', { userId: alice.id }, bob);
			assert.equal(stillFollowing.status, 200);
			assert.equal(stillFollowing.body.isFollowing, true);

			assert.equal((await api('mute/delete', { userId: alice.id }, bob)).status, 204);
		});
	});

	describe('4. WebSocket /streaming realtime delivery and authorization lifecycle', () => {
		test('delivers homeTimeline notes, rejects missing read:account scope, and disconnects on token revocation', async () => {
			const author = await signup({ username: 'stream_author' });
			const viewer = await signup({ username: 'stream_viewer' });
			assert.equal((await api('following/create', { userId: author.id }, viewer)).status, 200);

			let createdNoteId = '';
			const received = await waitFire(
				viewer,
				'homeTimeline',
				async () => {
					const created = await post(author, { text: 'contract-streaming-hello' });
					createdNoteId = created.id;
				},
				(msg) => msg.type === 'note' && msg.body?.id === createdNoteId && msg.body?.text === 'contract-streaming-hello',
			);
			assert.equal(received, true);

			const writeOnlyToken = await createAppToken(viewer, ['write:notes']);
			await assert.rejects(
				connectStream({ token: writeOnlyToken }, 'homeTimeline', () => {}),
				(err: IncomingMessage) => {
					assert.equal(err.statusCode, 401);
					return true;
				},
			);

			const revokableToken = await createAppToken(viewer, ['read:account']);
			const ws = new WebSocket(`ws://127.0.0.1:${port}/streaming?i=${encodeURIComponent(revokableToken)}`);
			sockets.push(ws);
			await once(ws, 'open');

			const closedPromise = once(ws, 'close');
			assert.equal((await api('i/revoke-token', { token: revokableToken }, viewer)).status, 204);
			await Promise.race([
				closedPromise,
				new Promise((_, reject) => setTimeout(() => reject(new Error('WebSocket did not close after token revocation')), 5000)),
			]);
		});
	});

	describe('5. Mastodon-compat gateway and token isolation', () => {
		test('completes OAuth flow, publishes/reads status, and enforces Misskey/Mastodon token isolation', async () => {
			const appRes = await relativeFetch('api/v1/apps', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					client_name: 'Contract Mastodon Gateway',
					redirect_uris: 'contract-test://oauth',
					scopes: 'read write follow',
				}),
			});
			assert.equal(appRes.status, 200);
			const app = await appRes.json() as { client_id: string; client_secret: string };

			const authParams = new URLSearchParams({
				client_id: app.client_id,
				response_type: 'code',
				redirect_uri: 'contract-test://oauth',
				scope: 'read write follow',
				state: 'contract-state',
			});
			const authRes = await relativeFetch(`oauth/authorize?${authParams.toString()}`, { redirect: 'manual' });
			assert.equal(authRes.status, 302);
			const miauthUrl = new URL(authRes.headers.get('location')!);

			const session = miauthUrl.pathname.split('/').at(-1)!;
			const permission = miauthUrl.searchParams.get('permission')!.split(',');
			const gen = await api('miauth/gen-token', { session, permission, name: 'Contract Mastodon Gateway' }, bob);
			assert.equal(gen.status, 200);

			const callbackUrl = new URL(miauthUrl.searchParams.get('callback')!);
			const callbackRes = await relativeFetch(callbackUrl.pathname + callbackUrl.search, { redirect: 'manual' });
			assert.equal(callbackRes.status, 302);
			const redirectDest = new URL(callbackRes.headers.get('location')!);
			assert.equal(redirectDest.searchParams.get('state'), 'contract-state');
			const code = redirectDest.searchParams.get('code')!;
			assert.ok(code);

			const tokenForm = new URLSearchParams({
				grant_type: 'authorization_code',
				client_id: app.client_id,
				client_secret: app.client_secret,
				code,
				redirect_uri: 'contract-test://oauth',
			});
			const tokenRes = await relativeFetch('oauth/token', {
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: tokenForm.toString(),
			});
			assert.equal(tokenRes.status, 200);
			const tokenData = await tokenRes.json() as { access_token: string };
			const mastodonToken = tokenData.access_token;
			assert.ok(mastodonToken);

			const verifyRes = await relativeFetch('api/v1/accounts/verify_credentials', {
				headers: { authorization: `Bearer ${mastodonToken}` },
			});
			assert.equal(verifyRes.status, 200);
			const account = await verifyRes.json() as { id: string };
			assert.equal(account.id, bob.id);

			const statusRes = await relativeFetch('api/v1/statuses', {
				method: 'POST',
				headers: {
					authorization: `Bearer ${mastodonToken}`,
					'content-type': 'application/json',
				},
				body: JSON.stringify({ status: 'contract-mastodon-status', visibility: 'public' }),
			});
			assert.equal(statusRes.status, 200);
			const status = await statusRes.json() as { id: string; content: string };
			assert.ok(status.id);

			const nativeShow = await api('notes/show', { noteId: status.id }, bob);
			assert.equal(nativeShow.status, 200);
			assert.equal(nativeShow.body.text, 'contract-mastodon-status');

			const homeRes = await relativeFetch('api/v1/timelines/home?limit=20', {
				headers: { authorization: `Bearer ${mastodonToken}` },
			});
			assert.equal(homeRes.status, 200);
			const home = await homeRes.json() as Array<{ id: string }>;
			assert.equal(home.some((item) => item.id === status.id), true);

			const mastodonOnNative = await api('i', {}, { token: mastodonToken, bearer: true });
			assert.equal(mastodonOnNative.status, 401);

			const nativeOnMastodon = await relativeFetch('api/v1/accounts/verify_credentials', {
				headers: { authorization: `Bearer ${bob.token}` },
			});
			assert.equal(nativeOnMastodon.status, 401);
		});
	});

	describe('6. Public protocol, OpenAPI, and ETag contract', () => {
		test('serves OpenAPI api.json, NodeInfo 2.0, WebFinger, and ETag 304 on /api/emojis', async () => {
			const apiJsonRes = await relativeFetch('api.json');
			assert.equal(apiJsonRes.status, 200);
			const spec = await apiJsonRes.json() as { openapi: string; paths: Record<string, unknown> };
			assert.match(spec.openapi, /^3\./);
			assert.ok(Object.keys(spec.paths).length >= 440);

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

			const emojisFirst = await relativeFetch('api/emojis');
			assert.equal(emojisFirst.status, 200);
			const etag = emojisFirst.headers.get('etag');
			assert.ok(etag);

			const emojisCached = await relativeFetch('api/emojis', {
				headers: { 'if-none-match': etag },
			});
			assert.equal(emojisCached.status, 304);
		});
	});
});
