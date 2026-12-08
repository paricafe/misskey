/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterEach, beforeAll, describe, test } from 'vitest';
import WebSocket from 'ws';
import type * as misskey from 'misskey-js';
import { NoteSearchText1789191974803 } from '../../migration/1789191974803-NoteSearchText.js';
import {
	api,
	castAsError,
	createAppToken,
	initTestDb,
	port,
	post,
	relativeFetch,
	role,
	signup,
	waitFire,
} from '../utils.js';

describe('Backend behavior contract baseline (excluding Meilisearch)', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let carol: misskey.entities.SignupResponse;
	const sockets: WebSocket[] = [];

	beforeAll(async () => {
		const db = await initTestDb(true);
		const runner = db.createQueryRunner();
		try {
			await new NoteSearchText1789191974803().up(runner);
		} finally {
			await runner.release();
			await db.destroy();
		}

		alice = await signup({ username: 'contract_alice', password: 'password-alice' });
		bob = await signup({ username: 'contract_bob', password: 'password-bob' });
		carol = await signup({ username: 'contract_carol', password: 'password-carol' });
		assert.ok(alice.id && alice.token);
		assert.ok(bob.id && bob.token);
		assert.ok(carol.id && carol.token);

		const searchRole = await role(alice, { name: 'contract_search_role' }, {
			canSearchNotes: { useDefault: false, priority: 10, value: true },
		});
		const assigned = await api('admin/roles/assign', { userId: carol.id, roleId: searchRole.id }, alice);
		assert.equal(assigned.status, 204);
	}, 1000 * 60 * 2);

	afterEach(() => {
		for (const socket of sockets.splice(0)) {
			socket.terminate();
		}
	});

	test('Contract 1: auth transports, MiAuth single-use atomicity, scope enforcement, revocation & WS disconnect', async () => {
		const viaBody = await api('i', {}, alice);
		assert.equal(viaBody.status, 200);
		assert.equal(viaBody.body.id, alice.id);

		const viaBearer = await api('i', {}, { token: alice.token, bearer: true });
		assert.equal(viaBearer.status, 200);
		assert.equal(viaBearer.body.id, alice.id);

		// MiAuth session must be claimed atomically at most once under concurrency
		const session = `miauth-baseline-${Date.now()}`;
		const genRes = await api('miauth/gen-token', {
			session,
			name: 'Contract App',
			permission: ['read:account'],
		}, bob);
		assert.equal(genRes.status, 200);
		assert.ok(genRes.body.token);

		const [check1, check2] = await Promise.all([
			relativeFetch(`api/miauth/${session}/check`, { method: 'POST' }),
			relativeFetch(`api/miauth/${session}/check`, { method: 'POST' }),
		]);
		const bodies = await Promise.all([check1.json(), check2.json()]) as Array<{ ok: boolean; token?: string }>;
		assert.equal(bodies.filter(b => b.ok === true).length, 1);
		assert.equal(bodies.filter(b => b.ok === false).length, 1);
		assert.equal(bodies.find(b => b.ok === true)?.token, genRes.body.token);

		const check3 = await relativeFetch(`api/miauth/${session}/check`, { method: 'POST' });
		assert.equal(((await check3.json()) as { ok: boolean }).ok, false);

		// Scoped token allows read:account and rejects write:notes with PERMISSION_DENIED
		const readOnlyToken = await createAppToken(bob, ['read:account']);
		const allowed = await api('i', {}, { token: readOnlyToken, bearer: true });
		assert.equal(allowed.status, 200);

		const denied = await api('notes/create', { text: 'forbidden write' }, { token: readOnlyToken, bearer: true });
		assert.equal(denied.status, 403);
		assert.equal(castAsError(denied.body as unknown as Record<string, unknown>).error.code, 'PERMISSION_DENIED');

		// Revoking an app token closes its live WebSocket and fails subsequent REST calls with 401
		const ws = new WebSocket(`ws://127.0.0.1:${port}/streaming?i=${encodeURIComponent(readOnlyToken)}`);
		sockets.push(ws);
		await once(ws, 'open');
		const closedPromise = once(ws, 'close');

		const revokeRes = await api('i/revoke-token', { token: readOnlyToken }, bob);
		assert.equal(revokeRes.status, 204);
		await closedPromise;

		const afterRevoke = await api('i', {}, { token: readOnlyToken, bearer: true });
		assert.equal(afterRevoke.status, 401);
		assert.equal(castAsError(afterRevoke.body as unknown as Record<string, unknown>).error.code, 'AUTHENTICATION_FAILED');

		// Regenerating native token invalidates the previous token and fresh signin yields a working one
		const oldCarolToken = carol.token;
		const regenRes = await api('i/regenerate-token', { password: 'password-carol' }, carol);
		assert.equal(regenRes.status, 204);

		const staleAttempt = await api('i', {}, { token: oldCarolToken });
		assert.equal(staleAttempt.status, 401);

		const signinRes = await relativeFetch('api/signin-flow', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ username: 'contract_carol', password: 'password-carol' }),
		});
		assert.equal(signinRes.status, 200);
		const signedIn = await signinRes.json() as { finished?: boolean; i?: string };
		assert.equal(signedIn.finished, true);
		assert.ok(typeof signedIn.i === 'string' && signedIn.i !== oldCarolToken);
		carol = { ...carol, token: signedIn.i! };

		const freshAttempt = await api('i', {}, carol);
		assert.equal(freshAttempt.status, 200);
		assert.equal(freshAttempt.body.id, carol.id);
	});

	test('Contract 2: notes lifecycle, edit history, polls, reaction replacement/removal & deletion', async () => {
		const specifiedNote = await post(alice, {
			text: 'direct to bob only',
			visibility: 'specified',
			visibleUserIds: [bob.id],
		});
		const bobView = await api('notes/show', { noteId: specifiedNote.id }, bob);
		assert.equal(bobView.status, 200);
		assert.equal(bobView.body.text, 'direct to bob only');

		const carolView = await api('notes/show', { noteId: specifiedNote.id }, carol);
		assert.equal(carolView.status, 200);
		assert.equal(carolView.body.isHidden, true);
		assert.equal(carolView.body.text, null);

		// Create note with poll, edit it, vote once, react/replace/unreact, then delete
		const created = await post(alice, {
			text: 'v1 note with poll',
			visibility: 'public',
			poll: { choices: ['alpha', 'beta'], multiple: false },
		});

		const updated = await api('notes/update', {
			noteId: created.id,
			text: 'v2 note with poll',
			cw: null,
		}, alice);
		assert.equal(updated.status, 200);
		assert.equal(updated.body.updatedNote.text, 'v2 note with poll');

		const withHistory = await api('notes/show', { noteId: created.id, withHistory: true }, bob);
		assert.equal(withHistory.status, 200);
		assert.equal(withHistory.body.text, 'v2 note with poll');
		assert.ok(Array.isArray(withHistory.body.history) && withHistory.body.history.length >= 1);
		assert.equal(withHistory.body.history[0].text, 'v1 note with poll');

		const voteOk = await api('notes/polls/vote', { noteId: created.id, choice: 0 }, bob);
		assert.equal(voteOk.status, 204);
		const voteDup = await api('notes/polls/vote', { noteId: created.id, choice: 1 }, bob);
		assert.equal(voteDup.status, 400);
		assert.equal(castAsError(voteDup.body as unknown as Record<string, unknown>).error.code, 'ALREADY_VOTED');

		const afterVote = await api('notes/show', { noteId: created.id }, bob);
		assert.equal(afterVote.body.poll?.choices[0]?.votes, 1);
		assert.equal(afterVote.body.poll?.choices[1]?.votes, 0);

		const r1 = await api('notes/reactions/create', { noteId: created.id, reaction: '👍' }, bob);
		assert.equal(r1.status, 204);
		const r2 = await api('notes/reactions/create', { noteId: created.id, reaction: '🎉', replaceExisting: true }, bob);
		assert.equal(r2.status, 204);

		const afterReplace = await api('notes/show', { noteId: created.id }, bob);
		assert.equal(afterReplace.body.reactions['🎉'], 1);
		assert.equal(afterReplace.body.reactions['👍'], undefined);
		assert.equal(afterReplace.body.myReaction, '🎉');

		const rDel = await api('notes/reactions/delete', { noteId: created.id }, bob);
		assert.equal(rDel.status, 204);
		const afterUnreact = await api('notes/show', { noteId: created.id }, bob);
		assert.deepEqual(afterUnreact.body.reactions, {});
		assert.equal(afterUnreact.body.myReaction, undefined);

		const delNote = await api('notes/delete', { noteId: created.id }, alice);
		assert.equal(delNote.status, 204);
		const afterDelete = await api('notes/show', { noteId: created.id }, alice);
		assert.equal(afterDelete.status, 400);
		assert.equal(castAsError(afterDelete.body as unknown as Record<string, unknown>).error.code, 'NO_SUCH_NOTE');
	});

	test('Contract 3: locked follow approval, streaming delivery & block exclusion', async () => {
		const lockRes = await api('i/update', { isLocked: true }, alice);
		assert.equal(lockRes.status, 200);

		const followersNote = await post(alice, {
			text: 'followers-only message',
			visibility: 'followers',
		});

		const reqRes = await api('following/create', { userId: alice.id }, bob);
		assert.equal(reqRes.status, 200);
		const beforeAccept = await api('notes/show', { noteId: followersNote.id }, bob);
		assert.equal(beforeAccept.body.isHidden, true);

		const acceptRes = await api('following/requests/accept', { userId: bob.id }, alice);
		assert.equal(acceptRes.status, 204);

		const afterAccept = await api('notes/show', { noteId: followersNote.id }, bob);
		assert.equal(afterAccept.body.text, 'followers-only message');

		// Streaming homeTimeline delivers alice's new note to bob after follow approval
		const streamed = await waitFire(
			bob,
			'homeTimeline',
			() => post(alice, { text: 'streamed to follower bob', visibility: 'followers' }),
			msg => msg.type === 'note' && msg.body?.text === 'streamed to follower bob',
		);
		assert.equal(streamed, true);

		// Blocking bob breaks following and immediately hides followers-only content and blocks interactions
		const blockRes = await api('blocking/create', { userId: bob.id }, alice);
		assert.equal(blockRes.status, 200);

		const afterBlock = await api('notes/show', { noteId: followersNote.id }, bob);
		assert.equal(afterBlock.body.isHidden, true);

		const followAfterBlock = await api('following/create', { userId: alice.id }, bob);
		assert.equal(followAfterBlock.status, 400);

		const relStatus = await api('users/show', { userId: alice.id }, bob);
		assert.equal(relStatus.status, 200);
		assert.equal(relStatus.body.isFollowing, false);
		assert.equal(relStatus.body.isBlocked, true);

		// Clean up block & lock state for isolation
		await api('blocking/delete', { userId: bob.id }, alice);
		await api('i/update', { isLocked: false }, alice);
	});

	test('Contract 4: scheduled note drafts and DB-backed search (sqlLike, excluding Meilisearch)', async () => {
		const futureTime = Date.now() + 3600_000;
		const draftCreated = await api('notes/drafts/create', {
			text: 'scheduled contract v1',
			visibility: 'public',
			scheduledAt: futureTime,
			isActuallyScheduled: true,
		}, alice);
		assert.equal(draftCreated.status, 200);
		const draftId = draftCreated.body.createdDraft.id;

		const draftList = await api('notes/drafts/list', { scheduled: true }, alice);
		assert.equal(draftList.status, 200);
		assert.ok(draftList.body.some(d => d.id === draftId && d.isActuallyScheduled === true));

		const draftUpdated = await api('notes/drafts/update', {
			draftId,
			text: 'scheduled contract v2',
			scheduledAt: futureTime + 60_000,
			isActuallyScheduled: true,
		}, alice);
		assert.equal(draftUpdated.status, 200);
		assert.equal(draftUpdated.body.updatedDraft.text, 'scheduled contract v2');

		const draftDeleted = await api('notes/drafts/delete', { draftId }, alice);
		assert.equal(draftDeleted.status, 204);

		// Search notes via DB backend (sqlLike) while verifying visibility & reply mention filtering
		const parent = await post(alice, { text: 'baseline root parent' });
		const replyMention = await post(bob, { text: '@contract_alice quiet reply body', replyId: parent.id });
		const visibleMatch = await post(bob, { text: 'baseline_unique_token visible match' });
		const secretMatch = await post(alice, {
			text: 'baseline_unique_token private secret',
			visibility: 'specified',
			visibleUserIds: [alice.id],
		});

		const noteSearch = await api('notes/search', { query: 'baseline_unique_token', limit: 20 }, carol);
		assert.equal(noteSearch.status, 200);
		const hitIds = noteSearch.body.map(n => n.id);
		assert.ok(hitIds.includes(visibleMatch.id));
		assert.ok(!hitIds.includes(secretMatch.id));

		const mentionSearch = await api('notes/search', { query: 'contract_alice', limit: 20 }, carol);
		assert.equal(mentionSearch.status, 200);
		assert.ok(!mentionSearch.body.some(n => n.id === replyMention.id));

		const userSearch = await api('users/search', { query: 'contract_bob', limit: 10 }, carol);
		assert.equal(userSearch.status, 200);
		assert.ok(userSearch.body.some(u => u.id === bob.id));
	});

	test('Contract 5: Mastodon compatibility OAuth, token isolation, Idempotency-Key & status history', async () => {
		const appRes = await relativeFetch('api/v1/apps', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				client_name: 'Contract Mastodon Client',
				redirect_uris: 'contract-app://oauth',
				scopes: 'read write follow push',
			}),
		});
		assert.equal(appRes.status, 200);
		const app = await appRes.json() as { client_id: string; client_secret: string };

		const authParams = new URLSearchParams({
			client_id: app.client_id,
			response_type: 'code',
			redirect_uri: 'contract-app://oauth',
			scope: 'read write follow push',
			state: 'contract-state',
		});
		const authRes = await relativeFetch(`oauth/authorize?${authParams.toString()}`, { redirect: 'manual' });
		assert.equal(authRes.status, 302);
		const miauthUrl = new URL(authRes.headers.get('location')!);
		const session = miauthUrl.pathname.split('/').at(-1)!;
		const permissions = miauthUrl.searchParams.get('permission')!.split(',');

		const gen = await api('miauth/gen-token', { session, permission: permissions, name: 'Contract Mastodon Client' }, alice);
		assert.equal(gen.status, 200);

		const cbUrl = new URL(miauthUrl.searchParams.get('callback')!);
		const cbRes = await relativeFetch((cbUrl.pathname + cbUrl.search).replace(/^\//, ''), { redirect: 'manual' });
		assert.equal(cbRes.status, 302);
		const finalRedirect = new URL(cbRes.headers.get('location')!);
		assert.equal(finalRedirect.searchParams.get('state'), 'contract-state');
		const code = finalRedirect.searchParams.get('code')!;
		assert.ok(code);

		const tokenRes = await relativeFetch('oauth/token', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'authorization_code',
				client_id: app.client_id,
				client_secret: app.client_secret,
				code,
				redirect_uri: 'contract-app://oauth',
			}).toString(),
		});
		assert.equal(tokenRes.status, 200);
		const mcToken = ((await tokenRes.json()) as { access_token: string }).access_token;
		assert.ok(mcToken.startsWith('mc_'));

		// Token isolation across native and Mastodon protocols
		const verifyMc = await relativeFetch('api/v1/accounts/verify_credentials', {
			headers: { Authorization: `Bearer ${mcToken}` },
		});
		assert.equal(verifyMc.status, 200);

		const nativeWithMc = await api('i', {}, { token: mcToken, bearer: true });
		assert.equal(nativeWithMc.status, 401);

		const mcWithNative = await relativeFetch('api/v1/accounts/verify_credentials', {
			headers: { Authorization: `Bearer ${alice.token}` },
		});
		assert.equal(mcWithNative.status, 401);

		// Idempotency-Key replays identical status and rejects divergent payload with 422
		const idemKey = `contract-idem-${Date.now()}`;
		const payloadA = JSON.stringify({ status: 'mastodon contract v1', visibility: 'public' });
		const firstPost = await relativeFetch('api/v1/statuses', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${mcToken}`,
				'Content-Type': 'application/json',
				'Idempotency-Key': idemKey,
			},
			body: payloadA,
		});
		assert.equal(firstPost.status, 200);
		const createdStatus = await firstPost.json() as { id: string; content: string };

		const replayPost = await relativeFetch('api/v1/statuses', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${mcToken}`,
				'Content-Type': 'application/json',
				'Idempotency-Key': idemKey,
			},
			body: payloadA,
		});
		assert.equal(replayPost.status, 200);
		assert.equal(((await replayPost.json()) as { id: string }).id, createdStatus.id);

		const mismatchPost = await relativeFetch('api/v1/statuses', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${mcToken}`,
				'Content-Type': 'application/json',
				'Idempotency-Key': idemKey,
			},
			body: JSON.stringify({ status: 'mastodon contract tampered', visibility: 'public' }),
		});
		assert.equal(mismatchPost.status, 422);

		// Edit status and verify history
		const editStatus = await relativeFetch(`api/v1/statuses/${createdStatus.id}`, {
			method: 'PUT',
			headers: {
				Authorization: `Bearer ${mcToken}`,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify({ status: 'mastodon contract v2' }),
		});
		assert.equal(editStatus.status, 200);

		const historyRes = await relativeFetch(`api/v1/statuses/${createdStatus.id}/history`, {
			headers: { Authorization: `Bearer ${mcToken}` },
		});
		assert.equal(historyRes.status, 200);
		const history = await historyRes.json() as unknown[];
		assert.ok(history.length >= 2);

		// OAuth revoke invalidates mc_ token immediately
		const revokeMc = await relativeFetch('oauth/revoke', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				client_id: app.client_id,
				client_secret: app.client_secret,
				token: mcToken,
			}).toString(),
		});
		assert.equal(revokeMc.status, 200);

		const afterRevokeMc = await relativeFetch('api/v1/accounts/verify_credentials', {
			headers: { Authorization: `Bearer ${mcToken}` },
		});
		assert.equal(afterRevokeMc.status, 401);
	});
});
