/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import 'reflect-metadata';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { CacheService } from '@/core/CacheService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { UserFollowingService } from '@/core/UserFollowingService.js';
import { RedisKVCache } from '@/misc/cache.js';
import { generateNativeUserToken } from '@/misc/token.js';
import { AuthenticateService, AuthenticationError } from '@/server/api/AuthenticateService.js';
import { StreamingApiServerService } from '@/server/api/StreamingApiServerService.js';

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function createMemoryRedisWithEval() {
	const store = new Map();
	return {
		store,
		async get(key) {
			return store.get(key) ?? null;
		},
		async set(key, value) {
			store.set(key, String(value));
			return 'OK';
		},
		async del(key) {
			return store.delete(key) ? 1 : 0;
		},
		async incr(key) {
			const next = Number.parseInt(store.get(key) ?? '0', 10) + 1;
			store.set(key, String(next));
			return next;
		},
		async eval(script, _numKeys, versionKey, dataKey, ...args) {
			if (script.includes("redis.call('INCR', KEYS[1])")) {
				await this.incr(versionKey);
				store.delete(dataKey);
				return 1;
			}
			const [expectedVersion, serialized] = args;
			const cur = store.get(versionKey) ?? '0';
			if (cur !== expectedVersion) return 0;
			store.set(dataKey, String(serialized));
			return 1;
		},
	};
}

async function emitInternalEvent(subscriber, type, body) {
	const payload = JSON.stringify({ channel: 'internal', message: { type, body } });
	const listeners = subscriber.listeners('message');
	await Promise.all(listeners.map(fn => fn('internal', payload)));
}

async function replayNoRevokedNativeTokenCached() {
	const T1 = generateNativeUserToken();
	const T2 = generateNativeUserToken();
	const redis = createMemoryRedisWithEval();
	const subscriber = new EventEmitter();
	let dbUser = { id: 'alice', host: null, token: T1, isDeleted: false, isSuspended: false, approved: true };
	let findCount = 0;
	const staleBarrier = deferred();

	const usersRepository = {
		findOneBy: async ({ token, id }) => {
			findCount += 1;
			if (id === 'alice' && findCount === 2) {
				const snapshot = { ...dbUser };
				await staleBarrier.promise;
				return snapshot;
			}
			if (token != null) return dbUser.token === token ? { ...dbUser } : null;
			if (id === 'alice') return { ...dbUser };
			return null;
		},
		findOneByOrFail: async ({ id }) => {
			if (id === 'alice') return { ...dbUser };
			throw new Error('not found');
		},
	};

	const cacheService = new CacheService(
		redis,
		subscriber,
		usersRepository,
		{} ,
		{},
		{},
		{},
		{},
		{},
		{ isLocalUser: u => u.host == null },
		{},
	);
	const authService = new AuthenticateService(usersRepository, {}, {}, cacheService);

	try {
		// Step 0: Warm T1 into localUserByNativeTokenCache
		const [initialUser] = await authService.authenticate(T1);
		assert.equal(initialUser?.token, T1);

		// Step 1: localUserUpdated begins and snapshots T1 before blocking on DB query
		const updatePromise = emitInternalEvent(subscriber, 'localUserUpdated', { id: 'alice' });
		await new Promise(r => setTimeout(r, 15));

		// Step 2-3: Rotate DB token to T2 and process userTokenRegenerated (evicts T1)
		dbUser = { ...dbUser, token: T2 };
		await emitInternalEvent(subscriber, 'userTokenRegenerated', { id: 'alice', oldToken: T1, newToken: T2 });

		// Step 4: Stale localUserUpdated resolves and writes T1 back into cache
		staleBarrier.resolve();
		await updatePromise;

		// Observe user impact: AuthenticateService accepts revoked token T1!
		let resUser = null;
		let rejected = false;
		try {
			[resUser] = await authService.authenticate(T1);
		} catch (e) {
			if (e instanceof AuthenticationError) rejected = true;
			else throw e;
		}

		return {
			id: 'NoRevokedNativeTokenCached',
			kind: 'finding',
			reproduced: !rejected && resUser?.token === T1,
			evidence: `authenticate(T1) after userTokenRegenerated returned ${resUser?.token === T1 ? 'revoked T1' : 'rejected'} while dbToken rotated to T2`,
		};
	} finally {
		authService.dispose();
		cacheService.dispose();
	}
}

async function replayNoDeletedUserResurrectedInTokenCache() {
	const T1 = generateNativeUserToken();
	const redis = createMemoryRedisWithEval();
	const subscriber = new EventEmitter();
	let dbUser = { id: 'alice', host: null, token: T1, isDeleted: false, isSuspended: false, approved: true };
	let findCount = 0;
	const staleBarrier = deferred();

	const usersRepository = {
		findOneBy: async ({ token, id }) => {
			findCount += 1;
			if (id === 'alice' && findCount === 2) {
				const snapshot = { ...dbUser };
				await staleBarrier.promise;
				return snapshot;
			}
			if (token != null) return dbUser.token === token ? { ...dbUser } : null;
			if (id === 'alice') return { ...dbUser };
			return null;
		},
		findOneByOrFail: async ({ id }) => ({ ...dbUser }),
	};

	const cacheService = new CacheService(
		redis,
		subscriber,
		usersRepository,
		{},
		{},
		{},
		{},
		{},
		{},
		{ isLocalUser: u => u.host == null },
		{},
	);
	const authService = new AuthenticateService(usersRepository, {}, {}, cacheService);

	try {
		await authService.authenticate(T1);
		const updatePromise = emitInternalEvent(subscriber, 'localUserUpdated', { id: 'alice' });
		await new Promise(r => setTimeout(r, 15));

		dbUser = { ...dbUser, isDeleted: true };
		await emitInternalEvent(subscriber, 'userChangeDeletedState', { id: 'alice', isDeleted: true });

		staleBarrier.resolve();
		await updatePromise;

		const [resUser] = await authService.authenticate(T1);
		return {
			id: 'NoDeletedUserResurrectedInTokenCache',
			kind: 'finding',
			reproduced: resUser?.isDeleted === false && dbUser.isDeleted === true,
			evidence: `authenticate(T1) after userChangeDeletedState returned isDeleted=${String(resUser?.isDeleted)} while dbDeleted=${String(dbUser.isDeleted)}`,
		};
	} finally {
		authService.dispose();
		cacheService.dispose();
	}
}

async function replayNoStaleRedisOverwrite() {
	const redis = createMemoryRedisWithEval();
	const fetchBarrier = deferred();
	const workerA = new RedisKVCache(redis, 'replay', {
		lifetime: 30_000,
		memoryCacheLifetime: 1_000,
		fetcher: async () => {
			await fetchBarrier.promise;
			return 'v0_stale';
		},
		toRedisConverter: v => JSON.stringify(v),
		fromRedisConverter: v => JSON.parse(v),
	});
	const workerB = new RedisKVCache(redis, 'replay', {
		lifetime: 30_000,
		memoryCacheLifetime: 1_000,
		fetcher: async () => 'unused',
		toRedisConverter: v => JSON.stringify(v),
		fromRedisConverter: v => JSON.parse(v),
	});

	try {
		// Step 1: Worker A starts slow miss fetch at version=0
		const fetchPromise = workerA.fetch('k');
		await new Promise(r => setTimeout(r, 15));

		// Step 2: Worker B calls direct set('k', 'v1_fresh') (does NOT increment kvcache:v:replay:k)
		await workerB.set('k', 'v1_fresh');
		const versionAfterSet = await redis.get('kvcache:v:replay:k');

		// Step 3: Release Worker A slow miss fetch -> casSet sees version still null/'0' and overwrites Redis dataKey!
		fetchBarrier.resolve();
		await fetchPromise;

		const finalRedisRaw = await redis.get('kvcache:replay:k');
		return {
			id: 'NoStaleRedisOverwrite',
			kind: 'finding',
			reproduced: finalRedisRaw === JSON.stringify('v0_stale'),
			evidence: `Cross-worker Redis dataKey became ${finalRedisRaw} after Worker B set("v1_fresh") (versionKey=${String(versionAfterSet)})`,
		};
	} finally {
		workerA.dispose();
		workerB.dispose();
	}
}

async function replayBlockFollowExclusion() {
	let dbBlocked = false;
	let dbFollowing = true;
	let followersCount = 1;
	const followInsertGate = deferred();
	let blockReadyResolve;
	const blockStartedUnfollow = new Promise(r => { blockReadyResolve = r; });

	const users = {
		alice: { id: 'alice', host: null, uri: null, inbox: null, sharedInbox: null, isLocked: false, movedToUri: null },
		bob: { id: 'bob', host: null, uri: null, inbox: null, sharedInbox: null, isLocked: false, movedToUri: null },
	};

	const cacheService = {
		userBlockingCache: {
			fetch: async blockerId => (blockerId === 'alice' && dbBlocked ? new Set(['bob']) : new Set()),
			refresh: async () => {},
		},
		userBlockedCache: {
			fetch: async blockeeId => (blockeeId === 'bob' && dbBlocked ? new Set(['alice']) : new Set()),
			refresh: async () => {},
		},
		userFollowingsCache: {
			delete: async () => {},
		},
		userProfileCache: {
			fetch: async () => ({ followedMessage: null }),
		},
	};

	const blockingsRepository = {
		exists: async ({ where }) => dbBlocked && where.blockerId === 'alice' && where.blockeeId === 'bob',
		insert: async () => { dbBlocked = true; },
	};

	const followingsRepository = {
		exists: async () => dbFollowing,
		findOne: async () => (dbFollowing ? { id: 'f-1', follower: users.bob, followee: users.alice, requestId: null } : null),
		delete: async () => {
			if (dbFollowing) {
				dbFollowing = false;
				return { affected: 1 };
			}
			return { affected: 0 };
		},
		insert: async () => {
			await followInsertGate.promise;
			dbFollowing = true;
		},
	};

	const usersRepository = {
		findOneByOrFail: async ({ id }) => users[id],
		increment: async (_criteria, field, delta) => {
			if (field === 'followersCount') followersCount += delta;
		},
		decrement: async (_criteria, field, delta) => {
			if (field === 'followersCount') followersCount -= delta;
		},
	};

	const refs = new Map();
	const moduleRef = { get: key => refs.get(key) };

	const blockingService = new UserBlockingService(
		moduleRef,
		{ findOneBy: async () => null, delete: async () => {} },
		blockingsRepository,
		{ find: async () => [] },
		{ delete: async () => {} },
		cacheService,
		{ isLocalUser: () => true, isRemoteUser: () => false, pack: async () => ({}) },
		{ removeMemberFromAllLists: async () => {} },
		{ gen: () => 'gen-id' },
		{ deliver: () => {} },
		{ publishInternalEvent: () => {}, publishMainStream: () => {} },
		{ enqueueUserWebhook: () => {} },
		{ addContext: x => x, renderBlock: () => ({}) },
		{ getLogger: () => ({ warn: () => {}, info: () => {}, error: () => {} }) },
	);

	const followingService = new UserFollowingService(
		moduleRef,
		{},
		{ enableStatsForFederatedInstances: false },
		usersRepository,
		{ findOneByOrFail: async () => ({ carefulBot: false, requireFollowApprovalByAccountAge: null }) },
		followingsRepository,
		{ findOneBy: async () => null, exists: async () => false, delete: async () => {} },
		{},
		cacheService,
		{ isSilencedHost: () => false },
		{ isLocalUser: () => true, isRemoteUser: () => false, pack: async () => ({}) },
		{ gen: () => 'gen-id-2', parse: () => ({ date: new Date(0) }) },
		{ deliver: () => {} },
		{ publishInternalEvent: () => {}, publishMainStream: () => {} },
		{ createNotification: () => {} },
		{},
		{ enqueueUserWebhook: () => {} },
		{ addContext: x => x, renderFollow: () => ({}) },
		{},
		{ update: () => {} },
		{},
	);

	refs.set('UserBlockingService', blockingService);
	refs.set('UserFollowingService', followingService);
	blockingService.onModuleInit();
	followingService.onModuleInit();

	// Part A: Block vs Follow exclusion race
	// Unfollow first so follow passes checkBlocked while dbBlocked=false, then block runs, then follow inserts
	await followingService.unfollow(users.bob, users.alice, true);
	assert.equal(dbFollowing, false);
	assert.equal(followersCount, 0);

	const followPromise = followingService.follow(users.bob, users.alice, { silent: true });
	await new Promise(r => setTimeout(r, 15));
	await blockingService.block(users.alice, users.bob, true);
	followInsertGate.resolve();
	await followPromise;
	void blockStartedUnfollow;
	void blockReadyResolve;

	const raceABlocked = dbBlocked;
	const raceAFollowing = dbFollowing;
	const blockWhileFollowing = raceABlocked && raceAFollowing;

	// Part B: Concurrent unfollow double-decrement race
	dbBlocked = false;
	dbFollowing = true;
	followersCount = 1;
	const findBarrier = deferred();
	let findCalls = 0;
	const origFindOne = followingsRepository.findOne;
	followingsRepository.findOne = async () => {
		findCalls += 1;
		const row = await origFindOne();
		if (findCalls <= 2) await findBarrier.promise;
		return row;
	};

	const u1 = followingService.unfollow(users.bob, users.alice, true);
	const u2 = followingService.unfollow(users.bob, users.alice, true);
	await new Promise(r => setTimeout(r, 15));
	findBarrier.resolve();
	await Promise.all([u1, u2]);

	const negativeCounter = followersCount < 0;

	return {
		id: 'BlockFollowExclusion',
		kind: 'finding',
		reproduced: blockWhileFollowing && negativeCounter,
		evidence: `raceA: dbBlocked=${raceABlocked} dbFollowing=${raceAFollowing}; raceB: concurrent unfollow left followersCount=${followersCount}`,
	};
}

async function replayNoRevokedWsSurvives() {
	const T1 = generateNativeUserToken();
	const T2 = generateNativeUserToken();
	const redis = createMemoryRedisWithEval();
	const wsSub = new EventEmitter();
	const stream = {
		init: async () => {},
		listen: async () => {},
		dispose: () => {},
	};
	const service = new StreamingApiServerService(
		wsSub,
		{ registerRequestByContextId: () => {}, create: async () => stream },
		{ authenticate: async () => [{ id: 'alice', isSuspended: false, isDeleted: false, approved: true }, null] },
		{ updateLastActiveDate: () => {} },
	);

	const server = createServer();
	service.attach(server);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const addr = server.address();
	const client = new WebSocket(`ws://127.0.0.1:${addr.port}/streaming?i=${encodeURIComponent(T1)}`);
	client.on('error', () => {});

	try {
		await once(client, 'open');
		const closedPromise = Promise.race([
			once(client, 'close').then(() => true),
			new Promise(r => setTimeout(() => r(false), 1500)),
		]);

		await emitInternalEvent(wsSub, 'userTokenRegenerated', {
			id: 'alice',
			oldToken: T1,
			newToken: T2,
		});

		const closed = await closedPromise;
		return {
			id: 'NoRevokedWsSurvives',
			kind: 'invariant',
			passed: closed && client.readyState !== WebSocket.OPEN,
			evidence: `WebSocket closed=${closed}, readyState=${client.readyState}`,
		};
	} finally {
		await service.detach();
		client.terminate();
		await new Promise(resolveClose => server.close(() => resolveClose()));
	}
}

async function main() {
	const jsonOut = process.argv[2] || '';
	const results = [];
	results.push(await replayNoRevokedNativeTokenCached());
	results.push(await replayNoDeletedUserResurrectedInTokenCache());
	results.push(await replayNoStaleRedisOverwrite());
	results.push(await replayBlockFollowExclusion());
	results.push(await replayNoRevokedWsSurvives());

	const invariantFailed = results.some(r => r.kind === 'invariant' && !r.passed);
	const findingsMissed = results.some(r => r.kind === 'finding' && !r.reproduced);

	const report = {
		schemaVersion: 1,
		passed: !invariantFailed && !findingsMissed,
		results,
	};

	if (jsonOut) {
		mkdirSync(dirname(resolve(jsonOut)), { recursive: true });
		writeFileSync(resolve(jsonOut), JSON.stringify(report, null, 2) + '\n', 'utf8');
	}

	for (const r of results) {
		const tag = r.kind === 'invariant' ? (r.passed ? 'VERIFIED' : 'FAILED') : (r.reproduced ? 'REPRODUCED_FINDING' : 'MISSED');
		console.log(`[${tag}] ${r.id}: ${r.evidence}`);
	}

	if (!report.passed) {
		process.exit(1);
	}
}

main().catch(err => {
	console.error(err);
	process.exit(1);
});
