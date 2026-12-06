/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import * as Redis from 'ioredis';
import { ModuleRef } from '@nestjs/core';
import { reversiUpdateKeys } from 'misskey-js';
import * as Reversi from 'misskey-reversi';
import { LessThan, MoreThan } from 'typeorm';
import type { MiReversiGame, ReversiGamesRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { IdService } from '@/core/IdService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { Serialized } from '@/types.js';
import { ReversiGameEntityService } from './entities/creative-content-entities.js';

const INVITATION_TIMEOUT_MS = 1000 * 20;

@Injectable()
export class ReversiService implements OnApplicationShutdown, OnModuleInit {
	private notificationService: NotificationService;

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.reversiGamesRepository) private reversiGamesRepository: ReversiGamesRepository,
		private cacheService: CacheService,
		private userEntityService: UserEntityService,
		private globalEventService: GlobalEventService,
		private reversiGameEntityService: ReversiGameEntityService,
		private idService: IdService,
	) {}

	async onModuleInit() {
		this.notificationService = this.moduleRef.get(NotificationService.name);
	}

	private async cacheGame(game: MiReversiGame) {
		await this.redisClient.setex(`reversi:game:cache:${game.id}`, 60 * 60, JSON.stringify(game));
	}

	private getBakeProps(game: MiReversiGame): Partial<MiReversiGame> {
		return {
			startedAt: game.startedAt, endedAt: game.endedAt, user1Ready: game.user1Ready, user2Ready: game.user2Ready,
			black: game.black, isStarted: game.isStarted, isEnded: game.isEnded, winnerId: game.winnerId,
			surrenderedUserId: game.surrenderedUserId, timeoutUserId: game.timeoutUserId,
			isLlotheo: game.isLlotheo, canPutEverywhere: game.canPutEverywhere, loopedBoard: game.loopedBoard,
			timeLimitForEachTurn: game.timeLimitForEachTurn, logs: game.logs, map: game.map, bw: game.bw,
			crc32: game.crc32, noIrregularRules: game.noIrregularRules,
		};
	}

	private async getGameOrThrow(gameId: MiReversiGame['id']): Promise<MiReversiGame> {
		const game = await this.get(gameId);
		if (game == null) throw new Error('game not found');
		return game;
	}

	private restoreEngine(game: MiReversiGame) {
		return Reversi.Serializer.restoreGame({
			map: game.map, isLlotheo: game.isLlotheo, canPutEverywhere: game.canPutEverywhere,
			loopedBoard: game.loopedBoard, logs: game.logs,
		});
	}

	private winnerIdFromBool(game: MiReversiGame, winner: boolean | null, bw = game.black): MiUser['id'] | null {
		if (winner === true) return bw === 1 ? game.user1Id : game.user2Id;
		if (winner === false) return bw === 1 ? game.user2Id : game.user1Id;
		return null;
	}

	private async updateAndCacheGame(game: MiReversiGame, patch: Partial<MiReversiGame>): Promise<MiReversiGame> {
		const updatedGame = await this.reversiGamesRepository.createQueryBuilder().update()
			.set({ ...this.getBakeProps(game), ...patch })
			.where('id = :id', { id: game.id })
			.returning('*')
			.execute()
			.then(r => r.raw[0]);
		updatedGame.user1 = game.user1;
		updatedGame.user2 = game.user2;
		this.cacheGame(updatedGame);
		return updatedGame;
	}

	private hydrateCachedUser(u: Serialized<MiUser> | null | undefined): MiUser | null {
		if (u == null) return null;
		return {
			...u,
			avatar: null,
			banner: null,
			updatedAt: u.updatedAt != null ? new Date(u.updatedAt) : null,
			lastActiveDate: u.lastActiveDate != null ? new Date(u.lastActiveDate) : null,
			lastFetchedAt: u.lastFetchedAt != null ? new Date(u.lastFetchedAt) : null,
			movedAt: u.movedAt != null ? new Date(u.movedAt) : null,
		};
	}

	@bindThis
	public async matchSpecificUser(me: MiUser, targetUser: MiUser, multiple = false): Promise<MiReversiGame | null> {
		if (targetUser.id === me.id) throw new Error('You cannot match yourself.');

		if (!multiple) {
			const since = MoreThan(this.idService.gen(Date.now() - 1000 * 60 * 3));
			const games = await this.reversiGamesRepository.find({
				where: [{ id: since, user1Id: me.id, user2Id: targetUser.id, isStarted: false }, { id: since, user1Id: targetUser.id, user2Id: me.id, isStarted: false }],
				relations: { user1: true, user2: true },
				order: { id: 'DESC' },
			});
			if (games.length > 0) return games[0];
		}

		const invitations = await this.getInvitations(me);
		if (invitations.includes(targetUser.id)) {
			await this.redisClient.zrem(`reversi:matchSpecific:${me.id}`, targetUser.id);
			return await this.matched(targetUser.id, me.id, { noIrregularRules: false });
		}

		const p = this.redisClient.pipeline();
		p.zadd(`reversi:matchSpecific:${targetUser.id}`, Date.now(), me.id);
		p.expire(`reversi:matchSpecific:${targetUser.id}`, 120, 'NX');
		await p.exec();

		this.globalEventService.publishReversiStream(targetUser.id, 'invited', { user: await this.userEntityService.pack(me, targetUser) });
		return null;
	}

	@bindThis
	public async matchAnyUser(me: MiUser, options: { noIrregularRules: boolean }, multiple = false): Promise<MiReversiGame | null> {
		if (!multiple) {
			const since = MoreThan(this.idService.gen(Date.now() - 1000 * 60 * 3));
			const games = await this.reversiGamesRepository.find({
				where: [{ id: since, user1Id: me.id, isStarted: false }, { id: since, user2Id: me.id, isStarted: false }],
				relations: { user1: true, user2: true },
				order: { id: 'DESC' },
			});
			if (games.length > 0) return games[0];
		}

		const invitations = await this.getInvitations(me);
		if (invitations.length > 0) {
			const invitorId = invitations[Math.floor(Math.random() * invitations.length)];
			await this.redisClient.zrem(`reversi:matchSpecific:${me.id}`, invitorId);
			return await this.matched(invitorId, me.id, { noIrregularRules: false });
		}

		const matchings = await this.redisClient.zrange('reversi:matchAny', 0, 2, 'REV');
		const items = matchings.filter(id => !id.startsWith(me.id));
		if (items.length > 0) {
			const [matchedUserId, option] = items[0].split(':');
			await this.redisClient.zrem('reversi:matchAny', me.id, matchedUserId, `${me.id}:noIrregularRules`, `${matchedUserId}:noIrregularRules`);
			return await this.matched(matchedUserId, me.id, { noIrregularRules: options.noIrregularRules || option === 'noIrregularRules' });
		}

		const p = this.redisClient.pipeline();
		p.zadd('reversi:matchAny', Date.now(), options.noIrregularRules ? `${me.id}:noIrregularRules` : me.id);
		p.expire('reversi:matchAny', 15, 'NX');
		await p.exec();
		return null;
	}

	@bindThis public async matchSpecificUserCancel(user: MiUser, targetUserId: MiUser['id']) { await this.redisClient.zrem(`reversi:matchSpecific:${targetUserId}`, user.id); }
	@bindThis public async matchAnyUserCancel(user: MiUser) { await this.redisClient.zrem('reversi:matchAny', user.id, `${user.id}:noIrregularRules`); }
	@bindThis public async cleanOutdatedGames() { await this.reversiGamesRepository.delete({ id: LessThan(this.idService.gen(Date.now() - 1000 * 60 * 10)), isStarted: false }); }

	@bindThis
	public async gameReady(gameId: MiReversiGame['id'], user: MiUser, ready: boolean) {
		const game = await this.getGameOrThrow(gameId);
		if (game.isStarted) return;
		const isU1 = game.user1Id === user.id;
		if (!isU1 && game.user2Id !== user.id) return;

		const updatedGame = { ...game, ...(isU1 ? { user1Ready: ready } : { user2Ready: ready }) };
		this.cacheGame(updatedGame);
		this.globalEventService.publishReversiGameStream(game.id, 'changeReadyStates', { user1: updatedGame.user1Ready, user2: updatedGame.user2Ready });

		if (updatedGame.user1Ready && updatedGame.user2Ready) {
			setTimeout(async () => {
				const fresh = await this.get(game.id);
				if (fresh == null || fresh.isStarted || fresh.isEnded || !fresh.user1Ready || !fresh.user2Ready) return;
				this.startGame(fresh);
			}, 3000);
		}
	}

	@bindThis
	private async matched(parentId: MiUser['id'], childId: MiUser['id'], options: { noIrregularRules: boolean }): Promise<MiReversiGame> {
		const game = await this.reversiGamesRepository.insertOne({
			id: this.idService.gen(), user1Id: parentId, user2Id: childId,
			user1Ready: false, user2Ready: false, isStarted: false, isEnded: false,
			logs: [], map: Reversi.maps.eighteight.data, bw: 'random',
			isLlotheo: false, noIrregularRules: options.noIrregularRules,
		}, { relations: { user1: true, user2: true } });
		this.cacheGame(game);
		this.globalEventService.publishReversiStream(parentId, 'matched', { game: await this.reversiGameEntityService.packDetail(game) });
		return game;
	}

	@bindThis
	private async startGame(game: MiReversiGame) {
		if (!Reversi.isValidMap(game.map)) {
			await this.cacheGame({ ...game, user1Ready: false, user2Ready: false });
			this.globalEventService.publishReversiGameStream(game.id, 'changeReadyStates', { user1: false, user2: false });
			return;
		}

		const bw = game.bw === 'random' ? (Math.random() > 0.5 ? 1 : 2) : parseInt(game.bw, 10);
		const engine = new Reversi.Game(game.map, { isLlotheo: game.isLlotheo, canPutEverywhere: game.canPutEverywhere, loopedBoard: game.loopedBoard });
		const updatedGame = await this.updateAndCacheGame(game, { startedAt: new Date(), isStarted: true, black: bw, map: game.map, crc32: engine.calcCrc32().toString() });

		if (engine.isEnded) {
			await this.endGame(updatedGame, this.winnerIdFromBool(updatedGame, engine.winner, bw), null);
			return;
		}

		this.redisClient.setex(`reversi:game:turnTimer:${game.id}:1`, updatedGame.timeLimitForEachTurn, '');
		this.globalEventService.publishReversiGameStream(game.id, 'started', { game: await this.reversiGameEntityService.packDetail(updatedGame) });
	}

	@bindThis
	private async endGame(game: MiReversiGame, winnerId: MiUser['id'] | null, reason: 'surrender' | 'timeout' | null) {
		const loserId = winnerId === game.user1Id ? game.user2Id : game.user1Id;
		const updatedGame = await this.updateAndCacheGame(game, {
			isEnded: true,
			endedAt: new Date(),
			winnerId,
			surrenderedUserId: reason === 'surrender' ? loserId : null,
			timeoutUserId: reason === 'timeout' ? loserId : null,
		});
		this.globalEventService.publishReversiGameStream(game.id, 'ended', { winnerId, game: await this.reversiGameEntityService.packDetail(updatedGame) });
	}

	@bindThis
	public async getInvitations(user: MiUser): Promise<MiUser['id'][]> {
		return await this.redisClient.zrange(`reversi:matchSpecific:${user.id}`, Date.now() - INVITATION_TIMEOUT_MS, '+inf', 'BYSCORE');
	}

	@bindThis
	public isValidReversiUpdateKey(key: unknown): key is typeof reversiUpdateKeys[number] {
		return typeof key === 'string' && (reversiUpdateKeys as string[]).includes(key);
	}

	@bindThis
	public isValidReversiUpdateValue<K extends typeof reversiUpdateKeys[number]>(key: K, value: unknown): value is MiReversiGame[K] {
		switch (key) {
			case 'map': return Reversi.isValidMap(value);
			case 'bw': return typeof value === 'string' && ['random', '1', '2'].includes(value);
			case 'isLlotheo':
			case 'canPutEverywhere':
			case 'loopedBoard': return typeof value === 'boolean';
			case 'timeLimitForEachTurn': return typeof value === 'number' && value >= 0;
			default: return false;
		}
	}

	@bindThis
	public async updateSettings<K extends typeof reversiUpdateKeys[number]>(gameId: MiReversiGame['id'], user: MiUser, key: K, value: MiReversiGame[K]) {
		const game = await this.getGameOrThrow(gameId);
		if (game.isStarted) return;
		if ((game.user1Id !== user.id && game.user2Id !== user.id) || (game.user1Id === user.id && game.user1Ready) || (game.user2Id === user.id && game.user2Ready)) return;

		this.cacheGame({ ...game, [key]: value });
		this.globalEventService.publishReversiGameStream(game.id, 'updateSettings', { userId: user.id, key, value });
	}

	@bindThis
	public async putStoneToGame(gameId: MiReversiGame['id'], user: MiUser, pos: number, id?: string | null) {
		const game = await this.getGameOrThrow(gameId);
		if (!game.isStarted || game.isEnded || (game.user1Id !== user.id && game.user2Id !== user.id)) return;

		const myColor = (game.user1Id === user.id && game.black === 1) || (game.user2Id === user.id && game.black === 2);
		const engine = this.restoreEngine(game);
		if (engine.turn !== myColor || !engine.canPut(myColor, pos)) return;

		engine.putStone(pos);
		const logs = Reversi.Serializer.deserializeLogs(game.logs);
		const log = { time: Date.now(), player: myColor, operation: 'put', pos } as const;
		logs.push(log);

		const updatedGame = { ...game, crc32: engine.calcCrc32().toString(), logs: Reversi.Serializer.serializeLogs(logs) };
		this.cacheGame(updatedGame);
		this.globalEventService.publishReversiGameStream(game.id, 'log', { ...log, id: id ?? null });

		if (engine.isEnded) {
			await this.endGame(updatedGame, this.winnerIdFromBool(game, engine.winner), null);
		} else {
			this.redisClient.setex(`reversi:game:turnTimer:${game.id}:${engine.turn ? '1' : '0'}`, updatedGame.timeLimitForEachTurn, '');
		}
	}

	@bindThis
	public async surrender(gameId: MiReversiGame['id'], user: MiUser) {
		const game = await this.getGameOrThrow(gameId);
		if (game.isEnded || (game.user1Id !== user.id && game.user2Id !== user.id)) return;
		await this.endGame(game, game.user1Id === user.id ? game.user2Id : game.user1Id, 'surrender');
	}

	@bindThis
	public async checkTimeout(gameId: MiReversiGame['id']) {
		const game = await this.getGameOrThrow(gameId);
		if (game.isEnded) return;
		const engine = this.restoreEngine(game);
		if (engine.turn == null) return;
		if ((await this.redisClient.exists(`reversi:game:turnTimer:${game.id}:${engine.turn ? '1' : '0'}`)) === 0) {
			const winnerId = engine.turn ? (game.black === 1 ? game.user2Id : game.user1Id) : (game.black === 1 ? game.user1Id : game.user2Id);
			await this.endGame(game, winnerId, 'timeout');
		}
	}

	@bindThis
	public async cancelGame(gameId: MiReversiGame['id'], user: MiUser) {
		const game = await this.getGameOrThrow(gameId);
		if (game.isStarted || (game.user1Id !== user.id && game.user2Id !== user.id)) return;
		await this.reversiGamesRepository.delete(game.id);
		await this.redisClient.del(`reversi:game:cache:${game.id}`);
		this.globalEventService.publishReversiGameStream(game.id, 'canceled', { userId: user.id });
	}

	@bindThis
	public async get(id: MiReversiGame['id']): Promise<MiReversiGame | null> {
		const cached = await this.redisClient.get(`reversi:game:cache:${id}`);
		if (cached != null) {
			const parsed = JSON.parse(cached) as Serialized<MiReversiGame>;
			return {
				...parsed,
				startedAt: parsed.startedAt != null ? new Date(parsed.startedAt) : null,
				endedAt: parsed.endedAt != null ? new Date(parsed.endedAt) : null,
				user1: this.hydrateCachedUser(parsed.user1),
				user2: this.hydrateCachedUser(parsed.user2),
			};
		}
		const game = await this.reversiGamesRepository.findOne({ where: { id }, relations: { user1: true, user2: true } });
		if (game == null) return null;
		this.cacheGame(game);
		return game;
	}

	@bindThis
	public async checkCrc(gameId: MiReversiGame['id'], crc32: string | number) {
		const game = await this.getGameOrThrow(gameId);
		return crc32.toString() !== game.crc32 ? game : null;
	}

	@bindThis public dispose(): void {}
	@bindThis public onApplicationShutdown(_signal?: string): void { this.dispose(); }
}
