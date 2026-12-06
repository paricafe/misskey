/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const flashEndpoints = {
	'flash/create': defineEndpoint({
		tags: ['flash'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:flash',
		limit: {
			duration: ms('1hour'),
			max: 10,
		},
		errors: {},
		res: s.ref('Flash'),
	}, p.obj({
		title: p.str(),
		summary: p.str(),
		script: p.str(),
		permissions: p.arr(p.str()),
		visibility: p.en(['public', 'private'], { default: 'public' }),
	}, ['title', 'summary', 'script', 'permissions']), async (ps, me, ctx) => {
		const flash = await ctx.flashsRepository.insertOne({
			id: ctx.idService.gen(),
			userId: me.id,
			updatedAt: new Date(),
			title: ps.title,
			summary: ps.summary,
			script: ps.script,
			permissions: ps.permissions,
			visibility: ps.visibility,
		});

		return await ctx.flashEntityService.pack(flash);
	}),
	'flash/delete': defineEndpoint({
		tags: ['flashs'],
		requireCredential: true,
		kind: 'write:flash',
		errors: {
			noSuchFlash: err('NO_SUCH_FLASH', 'No such flash.', 'de1623ef-bbb3-4289-a71e-14cfa83d9740'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '1036ad7b-9f92-4fff-89c3-0e50dc941704'),
		},
	}, p.obj({ flashId: p.id() }, ['flashId']), async (ps, me, ctx, ext) => {
		const flash = await ctx.flashsRepository.findOneBy({ id: ps.flashId });

		if (flash == null) {
			throw new ApiError(ext.errors.noSuchFlash);
		}

		if (!await ctx.roleService.isModerator(me) && flash.userId !== me.id) {
			throw new ApiError(ext.errors.accessDenied);
		}

		await ctx.flashsRepository.delete(flash.id);

		if (flash.userId !== me.id) {
			const user = await ctx.usersRepository.findOneByOrFail({ id: flash.userId });
			ctx.moderationLogService.log(me, 'deleteFlash', {
				flashId: flash.id,
				flashUserId: flash.userId,
				flashUserUsername: user.username,
				flash,
			});
		}
	}),
	'flash/featured': defineEndpoint({ tags: ['flash'], requireCredential: false, res: s.arr(s.ref('Flash')) }, p.obj({
		offset: p.int({ minimum: 0, default: 0 }),
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
	}, []), async (ps, me, ctx) => {
		const result = await ctx.flashService.featured({
			offset: ps.offset,
			limit: ps.limit,
		});
		return await ctx.flashEntityService.packMany(result, me);
	}),
	'flash/like': defineEndpoint({
		tags: ['flash'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:flash-likes',
		errors: {
			noSuchFlash: err('NO_SUCH_FLASH', 'No such flash.', 'c07c1491-9161-4c5c-9d75-01906f911f73'),
			yourFlash: err('YOUR_FLASH', 'You cannot like your flash.', '3fd8a0e7-5955-4ba9-85bb-bf3e0c30e13b'),
			alreadyLiked: err('ALREADY_LIKED', 'The flash has already been liked.', '010065cf-ad43-40df-8067-abff9f4686e3'),
		},
	}, p.obj({ flashId: p.id() }, ['flashId']), async (ps, me, ctx, ext) => {
		const flash = await ctx.flashsRepository.findOneBy({ id: ps.flashId });
		if (flash == null) {
			throw new ApiError(ext.errors.noSuchFlash);
		}

		if (flash.userId === me.id) {
			throw new ApiError(ext.errors.yourFlash);
		}

		const exist = await ctx.flashLikesRepository.exists({
			where: {
				flashId: flash.id,
				userId: me.id,
			},
		});

		if (exist) {
			throw new ApiError(ext.errors.alreadyLiked);
		}

		await ctx.flashLikesRepository.insert({
			id: ctx.idService.gen(),
			flashId: flash.id,
			userId: me.id,
		});

		ctx.flashsRepository.increment({ id: flash.id }, 'likedCount', 1);
	}),
	'flash/my-likes': defineEndpoint({
		tags: ['account', 'flash'],
		requireCredential: true,
		kind: 'read:flash-likes',
		res: s.arr(s.bareObj({ id: s.id(), flash: s.ref('Flash') })),
	}, p.paged({ search: p.strN({ minLength: 1, maxLength: 100 }) }, []), async (ps, me, ctx) => {
		const likes = await ctx.flashService.myLikes(me.id, {
			sinceId: ps.sinceId,
			untilId: ps.untilId,
			sinceDate: ps.sinceDate,
			untilDate: ps.untilDate,
			limit: ps.limit,
			search: ps.search,
		});

		return ctx.flashLikeEntityService.packMany(likes, me);
	}),
	'flash/my': defineEndpoint({
		tags: ['account', 'flash'],
		requireCredential: true,
		kind: 'read:flash',
		res: s.arr(s.ref('Flash')),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.flashsRepository.createQueryBuilder('flash'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('flash.userId = :meId', { meId: me.id });

		const flashs = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.flashEntityService.packMany(flashs);
	}),
	'flash/search': defineEndpoint({ tags: ['flash'], requireCredential: false, res: s.arr(s.ref('Flash')) }, p.paged({ query: p.str({ minLength: 1, maxLength: 100 }) }, ['query'], 5), async (ps, me, ctx) => {
		const result = await ctx.flashService.search(ps.query, {
			sinceId: ps.sinceId,
			untilId: ps.untilId,
			sinceDate: ps.sinceDate,
			untilDate: ps.untilDate,
			limit: ps.limit,
		});

		return await ctx.flashEntityService.packMany(result, me);
	}),
	'flash/show': defineEndpoint({
		tags: ['flashs'],
		requireCredential: false,
		res: s.ref('Flash'),
		errors: {
			noSuchFlash: err('NO_SUCH_FLASH', 'No such flash.', 'f0d34a1a-d29a-401d-90ba-1982122b5630'),
		},
	}, p.obj({ flashId: p.id() }, ['flashId']), async (ps, me, ctx, ext) => {
		const flash = await ctx.flashsRepository.findOneBy({ id: ps.flashId });

		if (flash == null) {
			throw new ApiError(ext.errors.noSuchFlash);
		}

		return await ctx.flashEntityService.pack(flash, me);
	}),
	'flash/unlike': defineEndpoint({
		tags: ['flash'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:flash-likes',
		errors: {
			noSuchFlash: err('NO_SUCH_FLASH', 'No such flash.', 'afe8424a-a69e-432d-a5f2-2f0740c62410'),
			notLiked: err('NOT_LIKED', 'You have not liked that flash.', '755f25a7-9871-4f65-9f34-51eaad9ae0ac'),
		},
	}, p.obj({ flashId: p.id() }, ['flashId']), async (ps, me, ctx, ext) => {
		const flash = await ctx.flashsRepository.findOneBy({ id: ps.flashId });
		if (flash == null) {
			throw new ApiError(ext.errors.noSuchFlash);
		}

		const exist = await ctx.flashLikesRepository.findOneBy({
			flashId: flash.id,
			userId: me.id,
		});

		if (exist == null) {
			throw new ApiError(ext.errors.notLiked);
		}

		await ctx.flashLikesRepository.delete(exist.id);

		ctx.flashsRepository.decrement({ id: flash.id }, 'likedCount', 1);
	}),
	'flash/update': defineEndpoint({
		tags: ['flash'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:flash',
		limit: {
			duration: ms('1hour'),
			max: 300,
		},
		errors: {
			noSuchFlash: err('NO_SUCH_FLASH', 'No such flash.', '611e13d2-309e-419a-a5e4-e0422da39b02'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '08e60c88-5948-478e-a132-02ec701d67b2'),
		},
	}, p.obj({
		flashId: p.id(),
		title: p.str(),
		summary: p.str(),
		script: p.str(),
		permissions: p.arr(p.str()),
		visibility: p.en(['public', 'private']),
	}, ['flashId']), async (ps, me, ctx, ext) => {
		const flash = await ctx.flashsRepository.findOneBy({ id: ps.flashId });
		if (flash == null) {
			throw new ApiError(ext.errors.noSuchFlash);
		}
		if (flash.userId !== me.id) {
			throw new ApiError(ext.errors.accessDenied);
		}

		await ctx.flashsRepository.update(flash.id, {
			updatedAt: new Date(),
			...Object.fromEntries(
				Object.entries(ps).filter(
					([key]) => ['title', 'summary', 'script', 'permissions', 'visibility'].includes(key),
				),
			),
		});
	}),
};
