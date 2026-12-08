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

function createHarness(findOneByImpl: (where: Record<string, unknown>) => Promise<any>) {
	const redisStore = new Map<string, string>();
	const redisClient = {
		get: async (key: string) => redisStore.get(key) ?? null,
		set: async (key: string, val: string) => {
			redisStore.set(key, val);
			return 'OK';
		},
		del: async (key: string) => {
			redisStore.delete(key);
			return 1;
		},
		eval: async () => 1,
	};
	const redisForSub = new EventEmitter() as EventEmitter & { subscribe: () => void };
	redisForSub.subscribe = () => {};
	const usersRepo = {
		findOneBy: findOneByImpl,
		findOneByOrFail: async (where: Record<string, unknown>) => {
			const row = await findOneByImpl(where);
			if (!row) throw new Error(`Entity not found: ${JSON.stringify(where)}`);
			return row;
		},
	};
	const emptyRepo = { find: async () => [], findOneByOrFail: async () => ({}) };

	const cacheService = new CacheService(
		redisClient as any,
		redisForSub as any,
		usersRepo as any,
		emptyRepo as any,
		emptyRepo as any,
		emptyRepo as any,
		emptyRepo as any,
		emptyRepo as any,
		{ isLocalUser: () => true } as any,
	);
	const authService = new AuthenticateService(
		usersRepo as any,
		{ findOne: async () => null, update: async () => ({}) } as any,
		{ findOneByOrFail: async () => ({ permission: [] }) } as any,
		cacheService,
	);
	const emitInternal = (type: string, body: Record<string, unknown>) => {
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

async function testSoloRotationEviction() {
	let dbToken = TOKEN_OLD;
	const harness = createHarness(async (where) => {
		if (where.id === 'u1') {
			return { id: 'u1', host: null, token: dbToken, isSuspended: false, isDeleted: false };
		}
		if (where.token) {
			return where.token === dbToken
				? { id: 'u1', host: null, token: dbToken, isSuspended: false, isDeleted: false }
				: null;
		}
		return null;
	});

	try {
		await harness.authService.authenticate(TOKEN_OLD);
		dbToken = TOKEN_NEW;
		harness.emitInternal('userTokenRegenerated', { id: 'u1', oldToken: TOKEN_OLD, newToken: TOKEN_NEW });
		await new Promise((r) => setTimeout(r, 20));

		const oldEntry = harness.cacheService.localUserByNativeTokenCache.get(TOKEN_OLD);
		const newEntry = harness.cacheService.localUserByNativeTokenCache.get(TOKEN_NEW);

		let postRotationRejected = false;
		try {
			await harness.authService.authenticate(TOKEN_OLD);
		} catch (err) {
			if (err instanceof AuthenticationError) postRotationRejected = true;
		}

		return {
			guardHeld: oldEntry === undefined && newEntry?.token === TOKEN_NEW && postRotationRejected,
			oldCached: oldEntry !== undefined,
			newCached: newEntry?.token === TOKEN_NEW,
			postRotationRejected,
		};
	} finally {
		harness.cleanup();
	}
}

async function testInFlightFetchResurrection() {
	let dbToken = TOKEN_OLD;
	let firstTokenRead = true;
	let releaseSlowRead!: () => void;
	const slowReadStarted = new Promise<void>((r) => { releaseSlowRead = r; });
	let finishSlowRead!: () => void;
	const slowReadDone = new Promise<void>((r) => { finishSlowRead = r; });

	const harness = createHarness(async (where) => {
		if (where.token === TOKEN_OLD && firstTokenRead) {
			firstTokenRead = false;
			releaseSlowRead();
			await slowReadDone;
			return { id: 'u1', host: null, token: TOKEN_OLD, isSuspended: false, isDeleted: false };
		}
		if (where.id === 'u1') {
			return { id: 'u1', host: null, token: dbToken, isSuspended: false, isDeleted: false };
		}
		if (where.token) {
			return where.token === dbToken
				? { id: 'u1', host: null, token: dbToken, isSuspended: false, isDeleted: false }
				: null;
		}
		return null;
	});

	try {
		const inFlightAuth = harness.authService.authenticate(TOKEN_OLD);
		await slowReadStarted;

		dbToken = TOKEN_NEW;
		harness.emitInternal('userTokenRegenerated', { id: 'u1', oldToken: TOKEN_OLD, newToken: TOKEN_NEW });
		await new Promise((r) => setTimeout(r, 20));

		finishSlowRead();
		await inFlightAuth;

		let authedUser: { id: string } | null = null;
		let rejected = false;
		try {
			const [user] = await harness.authService.authenticate(TOKEN_OLD);
			authedUser = user;
		} catch (err) {
			if (err instanceof AuthenticationError) rejected = true;
			else throw err;
		}

		return {
			reproduced: !rejected && authedUser?.id === 'u1',
			rejected,
			authedUserId: authedUser?.id ?? null,
		};
	} finally {
		harness.cleanup();
	}
}

async function testUpdateEventResurrectsRevokedToken() {
	let dbToken = TOKEN_OLD;
	let releaseUpdateRead!: () => void;
	const updateReadStarted = new Promise<void>((r) => { releaseUpdateRead = r; });
	let finishUpdateRead!: () => void;
	const updateReadDone = new Promise<void>((r) => { finishUpdateRead = r; });
	let firstIdRead = true;

	const harness = createHarness(async (where) => {
		if (where.id === 'u1') {
			if (firstIdRead) {
				firstIdRead = false;
				releaseUpdateRead();
				await updateReadDone;
				return { id: 'u1', host: null, token: TOKEN_OLD, isSuspended: false, isDeleted: false };
			}
			return { id: 'u1', host: null, token: dbToken, isSuspended: false, isDeleted: false };
		}
		if (where.token) {
			return where.token === dbToken
				? { id: 'u1', host: null, token: dbToken, isSuspended: false, isDeleted: false }
				: null;
		}
		return null;
	});

	try {
		harness.emitInternal('localUserUpdated', { id: 'u1' });
		await updateReadStarted;

		dbToken = TOKEN_NEW;
		harness.emitInternal('userTokenRegenerated', { id: 'u1', oldToken: TOKEN_OLD, newToken: TOKEN_NEW });
		await new Promise((r) => setTimeout(r, 20));

		finishUpdateRead();
		await new Promise((r) => setTimeout(r, 20));

		let authedUser: { id: string } | null = null;
		let rejected = false;
		try {
			const [user] = await harness.authService.authenticate(TOKEN_OLD);
			authedUser = user;
		} catch (err) {
			if (err instanceof AuthenticationError) rejected = true;
			else throw err;
		}

		return {
			reproduced: !rejected && authedUser?.id === 'u1',
			rejected,
			authedUserId: authedUser?.id ?? null,
		};
	} finally {
		harness.cleanup();
	}
}

async function testUpdateEventOverwritesSuspension() {
	let releaseFirstUpdate!: () => void;
	const firstUpdateStarted = new Promise<void>((r) => { releaseFirstUpdate = r; });
	let finishFirstUpdate!: () => void;
	const firstUpdateDone = new Promise<void>((r) => { finishFirstUpdate = r; });
	let callIndex = 0;

	const harness = createHarness(async (where) => {
		if (where.id === 'u1') {
			callIndex += 1;
			if (callIndex === 1) {
				releaseFirstUpdate();
				await firstUpdateDone;
				return { id: 'u1', host: null, token: TOKEN_OLD, isSuspended: false, isDeleted: false };
			}
			return { id: 'u1', host: null, token: TOKEN_OLD, isSuspended: true, isDeleted: false };
		}
		if (where.token === TOKEN_OLD) {
			return { id: 'u1', host: null, token: TOKEN_OLD, isSuspended: true, isDeleted: false };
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
			reproduced: authedUser?.isSuspended === false,
			finalCachedIsSuspended: authedUser?.isSuspended ?? null,
		};
	} finally {
		harness.cleanup();
	}
}

async function testHardDeleteLeavesNativeTokenCached() {
	let dbExists = true;
	const harness = createHarness(async (where) => {
		if (!dbExists) return null;
		if (where.id === 'u1' || where.token === TOKEN_OLD) {
			return { id: 'u1', host: null, token: TOKEN_OLD, isSuspended: false, isDeleted: false };
		}
		return null;
	});

	try {
		await harness.authService.authenticate(TOKEN_OLD);
		harness.cacheService.localUserByIdCache.set('u1', {
			id: 'u1',
			host: null,
			token: TOKEN_OLD,
			isSuspended: false,
			isDeleted: false,
		} as any);

		dbExists = false;
		harness.emitInternal('userChangeDeletedState', { id: 'u1', isDeleted: true });
		await new Promise((r) => setTimeout(r, 20));

		const idCached = harness.cacheService.localUserByIdCache.get('u1');
		let authedUser: { id: string } | null = null;
		let rejected = false;
		try {
			const [user] = await harness.authService.authenticate(TOKEN_OLD);
			authedUser = user;
		} catch (err) {
			if (err instanceof AuthenticationError) rejected = true;
			else throw err;
		}

		return {
			reproduced: !rejected && authedUser?.id === 'u1' && idCached === undefined,
			idCacheEvicted: idCached === undefined,
			rejected,
			authedUserId: authedUser?.id ?? null,
		};
	} finally {
		harness.cleanup();
	}
}

const results = {
	soloRotationEviction: await testSoloRotationEviction(),
	inFlightFetchResurrection: await testInFlightFetchResurrection(),
	staleUpdateTokenResurrection: await testUpdateEventResurrectsRevokedToken(),
	staleUpdateSuspensionOverwrite: await testUpdateEventOverwritesSuspension(),
	hardDeleteMissingTokenEviction: await testHardDeleteLeavesNativeTokenCached(),
};

process.stdout.write(JSON.stringify(results, null, 2) + '\n');
