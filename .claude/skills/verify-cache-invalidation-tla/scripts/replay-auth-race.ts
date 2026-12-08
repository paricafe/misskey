/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { CacheService } from '@/core/CacheService.js';
import { AuthenticateService, AuthenticationError } from '@/server/api/AuthenticateService.js';

const TOKEN_OLD = 'native_tok_old_1'; // exact length 16 (isNativeUserToken)
const TOKEN_NEW = 'native_tok_new_2';

function createHarness(findOneByImpl) {
	const redisStore = new Map();
	const redisClient = {
		get: async (key) => redisStore.get(key) ?? null,
		set: async (key, val) => {
			redisStore.set(key, val);
			return 'OK';
		},
		del: async (key) => {
			redisStore.delete(key);
			return 1;
		},
		eval: async () => 1,
	};
	const redisForSub = new EventEmitter();
	redisForSub.subscribe = () => {};
	const usersRepo = { findOneBy: findOneByImpl };
	const emptyRepo = { find: async () => [], findOneByOrFail: async () => ({}) };

	const cacheService = new CacheService(
		redisClient,
		redisForSub,
		usersRepo,
		emptyRepo,
		emptyRepo,
		emptyRepo,
		emptyRepo,
		emptyRepo,
		{},
		{ isLocalUser: () => true },
		{},
	);
	const authService = new AuthenticateService(
		usersRepo,
		{ findOne: async () => null, update: async () => ({}) },
		{ findOneByOrFail: async () => ({ permission: [] }) },
		cacheService,
	);
	const emitInternal = (type, body) => {
		redisForSub.emit('message', 'misskey:internal', JSON.stringify({
			channel: 'internal',
			message: { type, body },
		}));
	};
	const cleanup = () => {
		authService.dispose();
		cacheService.dispose();
	};
	return { cacheService, authService, emitInternal, cleanup };
}

async function testSyncDeleteGuardsInFlightFetch() {
	let dbToken = TOKEN_OLD;
	let firstCall = true;
	let releaseSlowRead;
	const slowReadStarted = new Promise((r) => { releaseSlowRead = r; });
	let finishSlowRead;
	const slowReadDone = new Promise((r) => { finishSlowRead = r; });

	const harness = createHarness(async (where) => {
		if (where.token === TOKEN_OLD && firstCall) {
			firstCall = false;
			releaseSlowRead();
			await slowReadDone;
			return { id: 'u1', token: TOKEN_OLD, isSuspended: false, isDeleted: false };
		}
		if (where.token) {
			return where.token === dbToken
				? { id: 'u1', token: dbToken, isSuspended: false, isDeleted: false }
				: null;
		}
		return null;
	});

	try {
		const inFlightAuth = harness.authService.authenticate(TOKEN_OLD);
		await slowReadStarted;

		// Step 2: synchronous rotation deletes old token and clears pendingFetches
		dbToken = TOKEN_NEW;
		harness.emitInternal('userTokenRegenerated', { id: 'u1', oldToken: TOKEN_OLD, newToken: TOKEN_NEW });

		// Step 3: slow DB read resolves with stale TOKEN_OLD user; MemoryKVCache.delete cleared pendingFetches so cache must stay empty
		finishSlowRead();
		await inFlightAuth;
		const cachedAfterSlowRead = harness.cacheService.localUserByNativeTokenCache.get(TOKEN_OLD);

		// Step 4: subsequent authenticate(TOKEN_OLD) must reject with AuthenticationError
		let postRotationRejected = false;
		try {
			await harness.authService.authenticate(TOKEN_OLD);
		} catch (err) {
			if (err instanceof AuthenticationError) postRotationRejected = true;
		}
		return {
			guardHeld: cachedAfterSlowRead === undefined && postRotationRejected,
			cachedAfterSlowRead: cachedAfterSlowRead ?? null,
			postRotationRejected,
		};
	} finally {
		harness.cleanup();
	}
}

async function testUpdateEventResurrectsRevokedToken() {
	let dbToken = TOKEN_OLD;
	let releaseUpdateRead;
	const updateReadStarted = new Promise((r) => { releaseUpdateRead = r; });
	let finishUpdateRead;
	const updateReadDone = new Promise((r) => { finishUpdateRead = r; });

	const harness = createHarness(async (where) => {
		if (where.id === 'u1') {
			releaseUpdateRead();
			await updateReadDone;
			return { id: 'u1', token: TOKEN_OLD, isSuspended: false, isDeleted: false };
		}
		if (where.token) {
			return where.token === dbToken
				? { id: 'u1', token: dbToken, isSuspended: false, isDeleted: false }
				: null;
		}
		return null;
	});

	try {
		// Step 1: localUserUpdated starts and awaits findOneBy({ id: 'u1' })
		harness.emitInternal('localUserUpdated', { id: 'u1' });
		await updateReadStarted;

		// Step 2: token rotates synchronously before step 1 finishes
		dbToken = TOKEN_NEW;
		harness.emitInternal('userTokenRegenerated', { id: 'u1', oldToken: TOKEN_OLD, newToken: TOKEN_NEW });

		// Step 3: delayed findOneBy resolves and calls localUserByNativeTokenCache.set(TOKEN_OLD, user)
		finishUpdateRead();
		await new Promise((r) => setTimeout(r, 20));

		// Step 4: authenticate(TOKEN_OLD) should fail, but succeeds if cache resurrected TOKEN_OLD
		let authedUser = null;
		let rejected = false;
		try {
			const [user] = await harness.authService.authenticate(TOKEN_OLD);
			authedUser = user;
		} catch (err) {
			if (err instanceof AuthenticationError) rejected = true;
			else throw err;
		}
		return {
			reproducedRevokedTokenAuth: !rejected && authedUser?.id === 'u1',
			rejected,
			authedUserId: authedUser?.id ?? null,
		};
	} finally {
		harness.cleanup();
	}
}

async function testUpdateEventOverwritesSuspension() {
	let releaseFirstUpdate;
	const firstUpdateStarted = new Promise((r) => { releaseFirstUpdate = r; });
	let finishFirstUpdate;
	const firstUpdateDone = new Promise((r) => { finishFirstUpdate = r; });
	let callIndex = 0;

	const harness = createHarness(async (where) => {
		if (where.id === 'u1') {
			callIndex += 1;
			if (callIndex === 1) {
				releaseFirstUpdate();
				await firstUpdateDone;
				return { id: 'u1', token: TOKEN_OLD, isSuspended: false, isDeleted: false };
			}
			return { id: 'u1', token: TOKEN_OLD, isSuspended: true, isDeleted: false };
		}
		if (where.token === TOKEN_OLD) {
			return { id: 'u1', token: TOKEN_OLD, isSuspended: true, isDeleted: false };
		}
		return null;
	});

	try {
		harness.emitInternal('localUserUpdated', { id: 'u1' });
		await firstUpdateStarted;

		harness.emitInternal('userChangeSuspendedState', { id: 'u1', isSuspended: true });
		await new Promise((r) => setTimeout(r, 20));
		const afterSuspend = harness.cacheService.localUserByNativeTokenCache.get(TOKEN_OLD);

		finishFirstUpdate();
		await new Promise((r) => setTimeout(r, 20));

		const [authedUser] = await harness.authService.authenticate(TOKEN_OLD);
		return {
			cachedSuspendedAfterSuspendEvent: afterSuspend?.isSuspended ?? null,
			reproducedStaleActiveAfterUpdate: authedUser?.isSuspended === false,
			finalCachedIsSuspended: authedUser?.isSuspended ?? null,
		};
	} finally {
		harness.cleanup();
	}
}

const results = {
	syncDeleteGuard: await testSyncDeleteGuardsInFlightFetch(),
	revokedTokenResurrection: await testUpdateEventResurrectsRevokedToken(),
	suspensionOverwrite: await testUpdateEventOverwritesSuspension(),
};

process.stdout.write(JSON.stringify(results, null, 2) + '\n');
