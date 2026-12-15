/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Brackets, MoreThan } from 'typeorm';
import { PARI_GAME_IDS } from '@/core/PariGamesService.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const gamesEndpoints = {
	'bubble-game/ranking': defineEndpoint({
		allowGet: true,
		cacheSec: 60,
		errors: {},
		res: s.arr(s.obj({ id: s.str({ format: 'misskey:id' }), score: s.int(), user: s.refO('UserLite') })),
	}, p.obj({ gameMode: p.str() }, ['gameMode']), async (ps, _me, ctx) => {
		const records = await ctx.bubbleGameRecordsRepository.find({
			where: {
				gameMode: ps.gameMode,
				seededAt: MoreThan(new Date(Date.now() - 1000 * 60 * 60 * 24 * 7)),
			},
			order: {
				score: 'DESC',
			},
			take: 10,
			relations: { user: true },
		});

		const users = await ctx.userEntityService.packMany(records.map(r => r.user!), null);

		return records.map(r => ({
			id: r.id,
			score: r.score,
			user: users.find(u => u.id === r.user!.id),
		}));
	}),
	'bubble-game/register': defineEndpoint({
		requireCredential: true,
		kind: 'write:account',
		limit: {
			duration: ms('1hour'),
			max: 120,
			minInterval: ms('30sec'),
		},
		errors: {
			invalidSeed: err('INVALID_SEED', 'Provided seed is invalid.', 'eb627bc7-574b-4a52-a860-3c3eae772b88'),
		},
	}, p.obj({
		score: p.int({ minimum: 0 }),
		seed: p.str({ minLength: 1, maxLength: 1024 }),
		logs: p.arr(p.arr(p.num())),
		gameMode: p.str(),
		gameVersion: p.int(),
	}, ['score', 'seed', 'logs', 'gameMode', 'gameVersion']), async (ps, me, ctx, ext) => {
		const seedDate = new Date(parseInt(ps.seed, 10));
		const now = new Date();

		if (seedDate.getTime() > now.getTime()) {
			throw new ApiError(ext.errors.invalidSeed);
		}

		if (seedDate.getTime() < now.getTime() - 1000 * 60 * 60 * 5) {
			throw new ApiError(ext.errors.invalidSeed);
		}

		await ctx.bubbleGameRecordsRepository.insert({
			id: ctx.idService.gen(now.getTime()),
			seed: ps.seed,
			seededAt: seedDate,
			userId: me.id,
			score: ps.score,
			logs: ps.logs,
			gameMode: ps.gameMode,
			gameVersion: ps.gameVersion,
			isVerified: false,
		});
	}),
	'reversi/cancel-match': defineEndpoint({ requireCredential: true, kind: 'write:account', errors: {} }, p.obj({ userId: p.idN() }, []), async (ps, me, ctx) => {
		if (ps.userId) {
			await ctx.reversiService.matchSpecificUserCancel(me, ps.userId);
			return;
		} else {
			await ctx.reversiService.matchAnyUserCancel(me);
		}
	}),
	'reversi/games': defineEndpoint({ requireCredential: false, res: s.arr({ ref: 'ReversiGameLite' }) }, p.paged({ my: p.bool({ default: false }) }, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.reversiGamesRepository.createQueryBuilder('game'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.innerJoinAndSelect('game.user1', 'user1')
			.innerJoinAndSelect('game.user2', 'user2');

		if (ps.my && me) {
			query.andWhere(new Brackets(qb => {
				qb
					.where('game.user1Id = :userId', { userId: me.id })
					.orWhere('game.user2Id = :userId', { userId: me.id });
			}));
		} else {
			query.andWhere('game.isStarted = TRUE');
		}

		const games = await query.take(ps.limit).getMany();

		return await ctx.reversiGameEntityService.packLiteMany(games);
	}),
	'reversi/invitations': defineEndpoint({ requireCredential: true, kind: 'read:account', res: s.arr({ ref: 'UserLite' }) }, {}, async (_ps, me, ctx) => {
		const invitations = await ctx.reversiService.getInvitations(me);

		return await ctx.userEntityService.packMany(invitations, me);
	}),
	'reversi/match': defineEndpoint({
		requireCredential: true,
		kind: 'write:account',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '0b4f0559-b484-4e31-9581-3f73cee89b28'),
			isYourself: err('TARGET_IS_YOURSELF', 'Target user is yourself.', '96fd7bd6-d2bc-426c-a865-d055dcd2828e'),
		},
		res: { type: 'object', optional: true, ref: 'ReversiGameDetailed' },
	}, p.obj({
		userId: p.idN(),
		noIrregularRules: p.bool({ default: false }),
		multiple: p.bool({ default: false }),
	}, []), async (ps, me, ctx, ext) => {
		if (ps.userId === me.id) throw new ApiError(ext.errors.isYourself);

		const target = ps.userId ? await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		}) : null;

		const game = target
			? await ctx.reversiService.matchSpecificUser(me, target, ps.multiple)
			: await ctx.reversiService.matchAnyUser(me, { noIrregularRules: ps.noIrregularRules }, ps.multiple);

		if (game == null) return;

		return await ctx.reversiGameEntityService.packDetail(game);
	}),
	'reversi/show-game': defineEndpoint({
		requireCredential: false,
		errors: { noSuchGame: err('NO_SUCH_GAME', 'No such game.', 'f13a03db-fae1-46c9-87f3-43c8165419e1') },
		res: s.ref('ReversiGameDetailed'),
	}, p.obj({ gameId: p.id() }, ['gameId']), async (ps, _me, ctx, ext) => {
		const game = await ctx.reversiService.get(ps.gameId);

		if (game == null) {
			throw new ApiError(ext.errors.noSuchGame);
		}

		return await ctx.reversiGameEntityService.packDetail(game);
	}),
	'reversi/surrender': defineEndpoint({
		requireCredential: true,
		kind: 'write:account',
		errors: {
			noSuchGame: err('NO_SUCH_GAME', 'No such game.', 'ace0b11f-e0a6-4076-a30d-e8284c81b2df'),
			alreadyEnded: err('ALREADY_ENDED', 'That game has already ended.', '6c2ad4a6-cbf1-4a5b-b187-b772826cfc6d'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '6e04164b-a992-4c93-8489-2123069973e1'),
		},
	}, p.obj({ gameId: p.id() }, ['gameId']), async (ps, me, ctx, ext) => {
		const game = await ctx.reversiService.get(ps.gameId);

		if (game == null) {
			throw new ApiError(ext.errors.noSuchGame);
		}

		if (game.isEnded) {
			throw new ApiError(ext.errors.alreadyEnded);
		}

		if ((game.user1Id !== me.id) && (game.user2Id !== me.id)) {
			throw new ApiError(ext.errors.accessDenied);
		}

		await ctx.reversiService.surrender(game.id, me);
	}),
	'reversi/verify': defineEndpoint({
		errors: { noSuchGame: err('NO_SUCH_GAME', 'No such game.', '8fb05624-b525-43dd-90f7-511852bdfeee') },
		res: s.obj({ desynced: { type: 'boolean' }, game: s.refON('ReversiGameDetailed') }),
	}, p.obj({ gameId: p.id(), crc32: p.str() }, ['gameId', 'crc32']), async (ps, _me, ctx) => {
		const game = await ctx.reversiService.checkCrc(ps.gameId, ps.crc32);
		if (game) {
			return {
				desynced: true,
				game: await ctx.reversiGameEntityService.packDetail(game),
			};
		} else {
			return {
				desynced: false,
			};
		}
	}),
	'pari-games/start': defineEndpoint({
		requireCredential: true,
		kind: 'write:account',
		limit: { duration: ms('1minute'), max: 60 },
		errors: {},
		res: s.obj({
			runToken: s.str(),
			startedAt: s.date(),
			weekKey: s.str(),
			weekResetAt: s.date(),
		}),
	}, p.obj({
		gameId: p.en(PARI_GAME_IDS),
	}, ['gameId']), async (ps, me, ctx) => {
		return await ctx.pariGamesService.startRun(me, ps.gameId);
	}),
	'pari-games/submit': defineEndpoint({
		requireCredential: true,
		kind: 'write:account',
		limit: { duration: ms('1minute'), max: 30 },
		errors: {
			invalidToken: err('INVALID_TOKEN', 'Provided run token is invalid or expired.', 'f44b08e0-1d4c-4c3c-96f9-26c62b4d6e30'),
			invalidScore: err('INVALID_SCORE', 'Submitted score failed verification.', '30e04f1e-1d06-4417-b84c-8d952f5989b4'),
		},
		res: s.obj({
			recordId: s.idN(),
			score: s.int(),
			nearMisses: s.int(),
			weekKey: s.str(),
			weeklyBest: s.int(),
			allTimeBest: s.int(),
			weeklyRank: s.intN(),
			allTimeRank: s.intN(),
			isNewWeeklyBest: s.bool(),
			isNewAllTimeBest: s.bool(),
		}),
	}, p.obj({
		gameId: p.en(PARI_GAME_IDS),
		runToken: p.str({ minLength: 16, maxLength: 128 }),
		score: p.int({ minimum: 0, maximum: 500_000 }),
		nearMisses: p.int({ minimum: 0, maximum: 10_000, default: 0 }),
		durationMs: p.int({ minimum: 0, maximum: 30 * 60 * 1000 }),
	}, ['gameId', 'runToken', 'score', 'durationMs']), async (ps, me, ctx, ext) => {
		const outcome = await ctx.pariGamesService.submitScore(me, {
			gameId: ps.gameId,
			runToken: ps.runToken,
			score: ps.score,
			nearMisses: ps.nearMisses,
			durationMs: ps.durationMs,
		});
		if (!outcome.ok) {
			throw new ApiError(outcome.code === 'INVALID_TOKEN' ? ext.errors.invalidToken : ext.errors.invalidScore);
		}
		return outcome.result;
	}),
	'pari-games/ranking': defineEndpoint({
		allowGet: true,
		cacheSec: 15,
		errors: {},
		res: s.obj({
			gameId: s.en(PARI_GAME_IDS),
			scope: s.en(['weekly', 'all'] as const),
			weekKey: s.str(),
			weekResetAt: s.date(),
			entries: s.arr(s.obj({
				rank: s.int(),
				recordId: s.id(),
				score: s.int(),
				nearMisses: s.int(),
				playedAt: s.date(),
				user: s.ref('UserLite'),
			})),
			me: {
				type: 'object' as const,
				optional: false,
				nullable: true,
				properties: {
					bestScore: s.int(),
					rank: s.int(),
				},
				required: ['bestScore', 'rank'] as const,
			},
		}),
	}, p.obj({
		gameId: p.en(PARI_GAME_IDS),
		scope: p.en(['weekly', 'all'] as const, { default: 'weekly' }),
		limit: p.int({ minimum: 1, maximum: 50, default: 20 }),
	}, ['gameId']), async (ps, me, ctx) => {
		return await ctx.pariGamesService.getRanking(me, {
			gameId: ps.gameId,
			scope: ps.scope,
			limit: ps.limit,
		});
	}),
};
