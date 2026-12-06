/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { GALLERY_POSTS_RANKING_WINDOW } from '@/core/FeaturedService.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { MiGalleryPost } from '@/models/content-models.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiDriveFile } from '@/models/DriveFile.js';

export const galleryEndpoints = {
	'gallery/featured': defineEndpointWith({ tags: ['gallery'], requireCredential: false, res: s.arr(s.ref('GalleryPost')) }, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }), untilId: p.id() }, []), (ctx) => {
		let galleryPostsRankingCache: string[] = [];
		let galleryPostsRankingCacheLastFetchedAt = 0;
		return {
			exec: async (ps, me) => {
				let postIds: string[];
				if (galleryPostsRankingCacheLastFetchedAt !== 0 && (Date.now() - galleryPostsRankingCacheLastFetchedAt < 1000 * 60 * 30)) {
					postIds = galleryPostsRankingCache;
				} else {
					postIds = await ctx.featuredService.getGalleryPostsRanking(100);
					galleryPostsRankingCache = postIds;
					galleryPostsRankingCacheLastFetchedAt = Date.now();
				}

				postIds.sort((a, b) => a > b ? -1 : 1);
				if (ps.untilId) {
					postIds = postIds.filter(id => id < ps.untilId!);
				}
				postIds = postIds.slice(0, ps.limit);

				if (postIds.length === 0) {
					return [];
				}

				const query = ctx.galleryPostsRepository.createQueryBuilder('post')
					.where('post.id IN (:...postIds)', { postIds: postIds });

				const posts = await query.getMany();

				return await ctx.galleryPostEntityService.packMany(posts, me);
			},
		};
	}),
	'gallery/popular': defineEndpoint({ tags: ['gallery'], requireCredential: false, res: s.arr(s.ref('GalleryPost')) }, p.obj({}, []), async (_ps, me, ctx) => {
		const query = ctx.galleryPostsRepository.createQueryBuilder('post')
			.andWhere('post.likedCount > 0')
			.orderBy('post.likedCount', 'DESC');

		const posts = await query.limit(10).getMany();

		return await ctx.galleryPostEntityService.packMany(posts, me);
	}),
	'gallery/posts': defineEndpoint({ tags: ['gallery'], res: s.arr(s.ref('GalleryPost')) }, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.galleryPostsRepository.createQueryBuilder('post'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.innerJoinAndSelect('post.user', 'user');

		const posts = await query.limit(ps.limit).getMany();

		return await ctx.galleryPostEntityService.packMany(posts, me);
	}),
	'gallery/posts/create': defineEndpoint({
		tags: ['gallery'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:gallery',
		limit: {
			duration: ms('1hour'),
			max: 20,
		},
		res: s.ref('GalleryPost'),
		errors: {},
	}, p.obj({
		title: p.str({ minLength: 1 }),
		description: p.strN(),
		fileIds: p.arr(p.id(), { uniqueItems: true, minItems: 1, maxItems: 32 }),
		isSensitive: p.bool({ default: false }),
	}, ['title', 'fileIds']), async (ps, me, ctx) => {
		const files = (await Promise.all(ps.fileIds.map(fileId =>
			ctx.driveFilesRepository.findOneBy({
				id: fileId,
				userId: me.id,
			}),
		))).filter(x => x != null);

		if (files.length === 0) {
			throw new Error();
		}

		const post = await ctx.galleryPostsRepository.insertOne(new MiGalleryPost({
			id: ctx.idService.gen(),
			updatedAt: new Date(),
			title: ps.title,
			description: ps.description,
			userId: me.id,
			isSensitive: ps.isSensitive,
			fileIds: files.map(file => file.id),
		}));

		return await ctx.galleryPostEntityService.pack(post, me);
	}),
	'gallery/posts/delete': defineEndpoint({
		tags: ['gallery'],
		requireCredential: true,
		kind: 'write:gallery',
		errors: {
			noSuchPost: err('NO_SUCH_POST', 'No such post.', 'ae52f367-4bd7-4ecd-afc6-5672fff427f5'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', 'c86e09de-1c48-43ac-a435-1c7e42ed4496'),
		},
	}, p.obj({ postId: p.id() }, ['postId']), async (ps, me, ctx, ext) => {
		const post = await ctx.galleryPostsRepository.findOneBy({ id: ps.postId });

		if (post == null) {
			throw new ApiError(ext.errors.noSuchPost);
		}

		if (!await ctx.roleService.isModerator(me) && post.userId !== me.id) {
			throw new ApiError(ext.errors.accessDenied);
		}

		await ctx.galleryPostsRepository.delete(post.id);

		if (post.userId !== me.id) {
			const user = await ctx.usersRepository.findOneByOrFail({ id: post.userId });
			ctx.moderationLogService.log(me, 'deleteGalleryPost', {
				postId: post.id,
				postUserId: post.userId,
				postUserUsername: user.username,
				post,
			});
		}
	}),
	'gallery/posts/like': defineEndpoint({
		tags: ['gallery'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:gallery-likes',
		errors: {
			noSuchPost: err('NO_SUCH_POST', 'No such post.', '56c06af3-1287-442f-9701-c93f7c4a62ff'),
			yourPost: err('YOUR_POST', 'You cannot like your post.', 'f78f1511-5ebc-4478-a888-1198d752da68'),
			alreadyLiked: err('ALREADY_LIKED', 'The post has already been liked.', '40e9ed56-a59c-473a-bf3f-f289c54fb5a7'),
		},
	}, p.obj({ postId: p.id() }, ['postId']), async (ps, me, ctx, ext) => {
		const post = await ctx.galleryPostsRepository.findOneBy({ id: ps.postId });
		if (post == null) {
			throw new ApiError(ext.errors.noSuchPost);
		}

		if (post.userId === me.id) {
			throw new ApiError(ext.errors.yourPost);
		}

		const exist = await ctx.galleryLikesRepository.exists({
			where: {
				postId: post.id,
				userId: me.id,
			},
		});

		if (exist) {
			throw new ApiError(ext.errors.alreadyLiked);
		}

		await ctx.galleryLikesRepository.insert({
			id: ctx.idService.gen(),
			postId: post.id,
			userId: me.id,
		});

		if (Date.now() - ctx.idService.parse(post.id).date.getTime() < GALLERY_POSTS_RANKING_WINDOW) {
			await ctx.featuredService.updateGalleryPostsRanking(post.id, 1);
		}

		ctx.galleryPostsRepository.increment({ id: post.id }, 'likedCount', 1);
	}),
	'gallery/posts/show': defineEndpoint({
		tags: ['gallery'],
		requireCredential: false,
		errors: { noSuchPost: err('NO_SUCH_POST', 'No such post.', '1137bf14-c5b0-4604-85bb-5b5371b1cd45') },
		res: s.ref('GalleryPost'),
	}, p.obj({ postId: p.id() }, ['postId']), async (ps, me, ctx, ext) => {
		const post = await ctx.galleryPostsRepository.findOneBy({
			id: ps.postId,
		});

		if (post == null) {
			throw new ApiError(ext.errors.noSuchPost);
		}

		return await ctx.galleryPostEntityService.pack(post, me);
	}),
	'gallery/posts/unlike': defineEndpoint({
		tags: ['gallery'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:gallery-likes',
		errors: {
			noSuchPost: err('NO_SUCH_POST', 'No such post.', 'c32e6dd0-b555-4413-925e-b3757d19ed84'),
			notLiked: err('NOT_LIKED', 'You have not liked that post.', 'e3e8e06e-be37-41f7-a5b4-87a8250288f0'),
		},
	}, p.obj({ postId: p.id() }, ['postId']), async (ps, me, ctx, ext) => {
		const post = await ctx.galleryPostsRepository.findOneBy({ id: ps.postId });
		if (post == null) {
			throw new ApiError(ext.errors.noSuchPost);
		}

		const exist = await ctx.galleryLikesRepository.findOneBy({
			postId: post.id,
			userId: me.id,
		});

		if (exist == null) {
			throw new ApiError(ext.errors.notLiked);
		}

		await ctx.galleryLikesRepository.delete(exist.id);

		if (Date.now() - ctx.idService.parse(post.id).date.getTime() < GALLERY_POSTS_RANKING_WINDOW) {
			await ctx.featuredService.updateGalleryPostsRanking(post.id, -1);
		}

		ctx.galleryPostsRepository.decrement({ id: post.id }, 'likedCount', 1);
	}),
	'gallery/posts/update': defineEndpoint({
		tags: ['gallery'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:gallery',
		limit: {
			duration: ms('1hour'),
			max: 300,
		},
		res: s.ref('GalleryPost'),
		errors: {},
	}, p.obj({
		postId: p.id(),
		title: p.str({ minLength: 1 }),
		description: p.strN(),
		fileIds: p.arr(p.id(), { uniqueItems: true, minItems: 1, maxItems: 32 }),
		isSensitive: p.bool({ default: false }),
	}, ['postId']), async (ps, me, ctx) => {
		let files: Array<MiDriveFile> | undefined;

		if (ps.fileIds) {
			files = (await Promise.all(ps.fileIds.map(fileId =>
				ctx.driveFilesRepository.findOneBy({
					id: fileId,
					userId: me.id,
				}),
			))).filter(x => x != null);

			if (files.length === 0) {
				throw new Error();
			}
		}

		await ctx.galleryPostsRepository.update({
			id: ps.postId,
			userId: me.id,
		}, {
			updatedAt: new Date(),
			title: ps.title,
			description: ps.description,
			isSensitive: ps.isSensitive,
			fileIds: files ? files.map(file => file.id) : undefined,
		});

		const post = await ctx.galleryPostsRepository.findOneByOrFail({ id: ps.postId });

		return await ctx.galleryPostEntityService.pack(post, me);
	}),
};
