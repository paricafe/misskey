/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { IsNull } from 'typeorm';
import { MAX_PAGE_BLOCKS } from '@/const.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { pageNameSchema } from '@/models/content-models.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiDriveFile } from '@/models/_.js';
import type { MiPage } from '@/models/content-models.js';

export const pagesEndpoints = {
	'pages/create': defineEndpoint({
		tags: ['pages'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:pages',
		limit: {
			duration: ms('1hour'),
			max: 10,
		},
		res: s.ref('Page'),
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'b7b97489-0f66-4b12-a5ff-b21bd63f6e1c'),
			nameAlreadyExists: err('NAME_ALREADY_EXISTS', 'Specified name already exists.', '4650348e-301c-499a-83c9-6aa988c66bc1'),
			tooManyBlocks: err('TOO_MANY_BLOCKS', 'The page has too many blocks or they are nested too deeply.', '882bec8b-adc7-4e73-898e-ece40be6a00a'),
			invalidContent: err('INVALID_CONTENT', 'The page content is invalid.', 'eb2230d1-2f65-4bdf-9c18-c40b9ede4216'),
		},
	}, p.obj({
		title: p.str(),
		name: {
			...pageNameSchema,
			minLength: 1,
		},
		summary: p.strN(),
		content: p.arr({ type: 'object', additionalProperties: true }, { maxItems: MAX_PAGE_BLOCKS }),
		variables: p.arr({ type: 'object', additionalProperties: true }),
		script: p.str(),
		eyeCatchingImageId: p.idN(),
		font: p.en(['serif', 'sans-serif'], { default: 'sans-serif' }),
		alignCenter: p.bool({ default: false }),
		hideTitleWhenPinned: p.bool({ default: false }),
	}, ['title', 'name', 'content', 'variables', 'script']), async (ps, me, ctx, ext) => {
		let eyeCatchingImage: MiDriveFile | null = null;
		if (ps.eyeCatchingImageId != null) {
			eyeCatchingImage = await ctx.driveFilesRepository.findOneBy({
				id: ps.eyeCatchingImageId,
				userId: me.id,
			});

			if (eyeCatchingImage == null) {
				throw new ApiError(ext.errors.noSuchFile);
			}
		}

		await ctx.pagesRepository.findBy({
			userId: me.id,
			name: ps.name,
		}).then(result => {
			if (result.length > 0) {
				throw new ApiError(ext.errors.nameAlreadyExists);
			}
		});

		try {
			const page = await ctx.pageService.create(me, {
				...ps,
				eyeCatchingImage,
				summary: ps.summary ?? null,
			});

			return await ctx.pageEntityService.pack(page);
		} catch (err) {
			if (err instanceof IdentifiableError && err.id === '1a79e38e-3d83-4423-845b-a9d83ff93b61') {
				throw new ApiError(ext.errors.nameAlreadyExists);
			}
			if (err instanceof IdentifiableError && err.id === '95fdfd37-1495-4d58-818b-eccec274f999') {
				throw new ApiError(ext.errors.tooManyBlocks);
			}
			if (err instanceof IdentifiableError && err.id === 'd5d17424-9781-4cdc-976e-0768d78d1c96') {
				throw new ApiError(ext.errors.invalidContent);
			}
			throw err;
		}
	}),
	'pages/delete': defineEndpoint({
		tags: ['pages'],
		requireCredential: true,
		kind: 'write:pages',
		errors: {
			noSuchPage: err('NO_SUCH_PAGE', 'No such page.', 'eb0c6e1d-d519-4764-9486-52a7e1c6392a'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '8b741b3e-2c22-44b3-a15f-29949aa1601e'),
		},
	}, p.obj({ pageId: p.id() }, ['pageId']), async (ps, me, ctx, ext) => {
		try {
			await ctx.pageService.delete(me, ps.pageId);
		} catch (err) {
			if (err instanceof IdentifiableError) {
				if (err.id === '66aefd3c-fdb2-4a71-85ae-cc18bea85d3f') throw new ApiError(ext.errors.noSuchPage);
				if (err.id === 'd0017699-8256-46f1-aed4-bc03bed73616') throw new ApiError(ext.errors.accessDenied);
			}
			throw err;
		}
	}),
	'pages/featured': defineEndpoint({ tags: ['pages'], requireCredential: false, res: s.arr(s.ref('Page')) }, p.obj({}, []), async (_ps, me, ctx) => {
		const query = ctx.pagesRepository.createQueryBuilder('page')
			.where('page.visibility = \'public\'')
			.andWhere('page.likedCount > 0')
			.orderBy('page.likedCount', 'DESC');

		const pages = await query.limit(10).getMany();

		return await ctx.pageEntityService.packMany(pages, me);
	}),
	'pages/like': defineEndpoint({
		tags: ['pages'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:page-likes',
		errors: {
			noSuchPage: err('NO_SUCH_PAGE', 'No such page.', 'cc98a8a2-0dc3-4123-b198-62c71df18ed3'),
			yourPage: err('YOUR_PAGE', 'You cannot like your page.', '28800466-e6db-40f2-8fae-bf9e82aa92b8'),
			alreadyLiked: err('ALREADY_LIKED', 'The page has already been liked.', 'd4c1edbe-7da2-4eae-8714-1acfd2d63941'),
		},
	}, p.obj({ pageId: p.id() }, ['pageId']), async (ps, me, ctx, ext) => {
		const page = await ctx.pagesRepository.findOneBy({ id: ps.pageId });
		if (page == null) {
			throw new ApiError(ext.errors.noSuchPage);
		}

		if (page.userId === me.id) {
			throw new ApiError(ext.errors.yourPage);
		}

		const exist = await ctx.pageLikesRepository.exists({
			where: {
				pageId: page.id,
				userId: me.id,
			},
		});

		if (exist) {
			throw new ApiError(ext.errors.alreadyLiked);
		}

		await ctx.pageLikesRepository.insert({
			id: ctx.idService.gen(),
			pageId: page.id,
			userId: me.id,
		});

		ctx.pagesRepository.increment({ id: page.id }, 'likedCount', 1);
	}),
	'pages/show': defineEndpoint({
		tags: ['pages'],
		requireCredential: false,
		res: s.ref('Page'),
		errors: { noSuchPage: err('NO_SUCH_PAGE', 'No such page.', '222120c0-3ead-4528-811b-b96f233388d7') },
	}, {
		anyOf: [
			p.obj({ pageId: p.id() }, ['pageId']),
			p.obj({ name: p.str(), username: p.str() }, ['name', 'username']),
		],
	}, async (ps, me, ctx, ext) => {
		let page: MiPage | null = null;

		if ('pageId' in ps) {
			page = await ctx.pagesRepository.findOneBy({ id: ps.pageId });
		} else {
			const author = await ctx.usersRepository.findOneBy({
				host: IsNull(),
				usernameLower: ps.username.toLowerCase(),
			});
			if (author) {
				page = await ctx.pagesRepository.findOneBy({
					name: ps.name,
					userId: author.id,
				});
			}
		}

		if (page == null) {
			throw new ApiError(ext.errors.noSuchPage);
		}

		return await ctx.pageEntityService.pack(page, me);
	}),
	'pages/unlike': defineEndpoint({
		tags: ['pages'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:page-likes',
		errors: {
			noSuchPage: err('NO_SUCH_PAGE', 'No such page.', 'a0d41e20-1993-40bd-890e-f6e560ae648e'),
			notLiked: err('NOT_LIKED', 'You have not liked that page.', 'f5e586b0-ce93-4050-b0e3-7f31af5259ee'),
		},
	}, p.obj({ pageId: p.id() }, ['pageId']), async (ps, me, ctx, ext) => {
		const page = await ctx.pagesRepository.findOneBy({ id: ps.pageId });
		if (page == null) {
			throw new ApiError(ext.errors.noSuchPage);
		}

		const exist = await ctx.pageLikesRepository.findOneBy({
			pageId: page.id,
			userId: me.id,
		});

		if (exist == null) {
			throw new ApiError(ext.errors.notLiked);
		}

		await ctx.pageLikesRepository.delete(exist.id);

		ctx.pagesRepository.decrement({ id: page.id }, 'likedCount', 1);
	}),
	'pages/update': defineEndpoint({
		tags: ['pages'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:pages',
		limit: {
			duration: ms('1hour'),
			max: 300,
		},
		errors: {
			noSuchPage: err('NO_SUCH_PAGE', 'No such page.', '21149b9e-3616-4778-9592-c4ce89f5a864'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '3c15cd52-3b4b-4274-967d-6456fc4f792b'),
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'cfc23c7c-3887-490e-af30-0ed576703c82'),
			nameAlreadyExists: err('NAME_ALREADY_EXISTS', 'Specified name already exists.', '2298a392-d4a1-44c5-9ebb-ac1aeaa5a9ab'),
			tooManyBlocks: err('TOO_MANY_BLOCKS', 'The page has too many blocks or they are nested too deeply.', 'c39ec121-38e1-4eb2-be34-f706224df4df'),
			invalidContent: err('INVALID_CONTENT', 'The page content is invalid.', 'bf44daaf-4105-438e-868c-7ad10d1ae6ac'),
		},
	}, p.obj({
		pageId: p.id(),
		title: p.str(),
		name: {
			...pageNameSchema,
			minLength: 1,
		},
		summary: p.strN(),
		content: p.arr({ type: 'object', additionalProperties: true }),
		variables: p.arr({ type: 'object', additionalProperties: true }),
		script: p.str(),
		eyeCatchingImageId: p.idN(),
		font: p.en(['serif', 'sans-serif']),
		alignCenter: p.bool(),
		hideTitleWhenPinned: p.bool(),
	}, ['pageId']), async (ps, me, ctx, ext) => {
		try {
			let eyeCatchingImage: MiDriveFile | null | undefined | string = ps.eyeCatchingImageId;
			if (eyeCatchingImage != null) {
				eyeCatchingImage = await ctx.driveFilesRepository.findOneBy({
					id: eyeCatchingImage,
					userId: me.id,
				});

				if (eyeCatchingImage == null) {
					throw new ApiError(ext.errors.noSuchFile);
				}
			}

			await ctx.pageService.update(me, ps.pageId, {
				...ps,
				eyeCatchingImage,
			});
		} catch (err) {
			if (err instanceof IdentifiableError) {
				if (err.id === '66aefd3c-fdb2-4a71-85ae-cc18bea85d3f') throw new ApiError(ext.errors.noSuchPage);
				if (err.id === 'd0017699-8256-46f1-aed4-bc03bed73616') throw new ApiError(ext.errors.accessDenied);
				if (err.id === 'd05bfe24-24b6-4ea2-a3ec-87cc9bf4daa4') throw new ApiError(ext.errors.nameAlreadyExists);
				if (err.id === '95fdfd37-1495-4d58-818b-eccec274f999') throw new ApiError(ext.errors.tooManyBlocks);
				if (err.id === 'd5d17424-9781-4cdc-976e-0768d78d1c96') throw new ApiError(ext.errors.invalidContent);
			}
			throw err;
		}
	}),
};
