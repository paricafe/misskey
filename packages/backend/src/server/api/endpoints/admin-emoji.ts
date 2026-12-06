/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { FILE_TYPE_IMAGE } from '@/const.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiEmoji } from '@/models/moderation-models.js';

export const adminEmojiEndpoints = {
	'admin/emoji/add-aliases-bulk': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
	}, p.obj({ ids: p.arr(p.id()), aliases: p.arr(p.str()) }, ['ids', 'aliases']), async (ps, _me, ctx) => {
		await ctx.customEmojiService.addAliasesBulk(ps.ids, ps.aliases);
	}),
	'admin/emoji/add': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'fc46b5a4-6b92-4c33-ac66-b806659bb5cf'),
			unsupportedFileType: err('UNSUPPORTED_FILE_TYPE', 'Unsupported file type.', 'f7599d96-8750-af68-1633-9575d625c1a7'),
			duplicateName: err('DUPLICATE_NAME', 'Duplicate name.', 'f7a3462c-4e6e-4069-8421-b9bd4f4c3975'),
		},
		res: { type: 'object', ref: 'EmojiDetailed' },
	}, p.obj({
		name: p.str({ pattern: '^[a-zA-Z0-9_]+$' }),
		fileId: p.id(),
		category: p.strN({ description: 'Use `null` to reset the category.' }),
		aliases: p.arr(p.str()),
		license: p.strN(),
		isSensitive: p.bool(),
		localOnly: p.bool(),
		roleIdsThatCanBeUsedThisEmojiAsReaction: p.arr(p.str()),
	}, ['name', 'fileId']), async (ps, me, ctx, ext) => {
		const driveFile = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId });
		if (driveFile == null) throw new ApiError(ext.errors.noSuchFile);
		const isDuplicate = await ctx.customEmojiService.checkDuplicate(ps.name);
		if (isDuplicate) throw new ApiError(ext.errors.duplicateName);
		if (!FILE_TYPE_IMAGE.includes(driveFile.type)) throw new ApiError(ext.errors.unsupportedFileType);

		const emoji = await ctx.customEmojiService.add({
			originalUrl: driveFile.url,
			publicUrl: driveFile.webpublicUrl ?? driveFile.url,
			fileType: driveFile.webpublicType ?? driveFile.type,
			name: ps.name,
			category: ps.category ?? null,
			aliases: ps.aliases ?? [],
			host: null,
			license: ps.license ?? null,
			isSensitive: ps.isSensitive ?? false,
			localOnly: ps.localOnly ?? false,
			roleIdsThatCanBeUsedThisEmojiAsReaction: ps.roleIdsThatCanBeUsedThisEmojiAsReaction ?? [],
		}, me);

		return ctx.emojiEntityService.packDetailed(emoji);
	}),
	'admin/emoji/copy': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
		errors: {
			noSuchEmoji: err('NO_SUCH_EMOJI', 'No such emoji.', 'e2785b66-dca3-4087-9cac-b93c541cc425'),
			duplicateName: err('DUPLICATE_NAME', 'Duplicate name.', 'f7a3462c-4e6e-4069-8421-b9bd4f4c3975'),
		},
		res: s.obj({ id: s.id() }),
	}, p.obj({ emojiId: p.id() }, ['emojiId']), async (ps, me, ctx, ext) => {
		const emoji = await ctx.emojisRepository.findOneBy({ id: ps.emojiId });
		if (emoji == null) {
			throw new ApiError(ext.errors.noSuchEmoji);
		}

		let driveFile: MiDriveFile;

		try {
			driveFile = await ctx.driveService.uploadFromUrl({ url: emoji.originalUrl, user: null, force: true });
		} catch (_) {
			throw new ApiError();
		}

		const isDuplicate = await ctx.customEmojiService.checkDuplicate(emoji.name);
		if (isDuplicate) throw new ApiError(ext.errors.duplicateName);

		const addedEmoji = await ctx.customEmojiService.add({
			originalUrl: driveFile.url,
			publicUrl: driveFile.webpublicUrl ?? driveFile.url,
			fileType: driveFile.webpublicType ?? driveFile.type,
			name: emoji.name,
			category: emoji.category,
			aliases: emoji.aliases,
			host: null,
			license: emoji.license,
			isSensitive: emoji.isSensitive,
			localOnly: emoji.localOnly,
			roleIdsThatCanBeUsedThisEmojiAsReaction: emoji.roleIdsThatCanBeUsedThisEmojiAsReaction,
		}, me);

		return ctx.emojiEntityService.packDetailed(addedEmoji);
	}),
	'admin/emoji/delete-bulk': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
	}, p.obj({ ids: p.arr(p.id()) }, ['ids']), async (ps, me, ctx) => {
		await ctx.customEmojiService.deleteBulk(ps.ids, me);
	}),
	'admin/emoji/delete': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
		errors: {
			noSuchEmoji: err('NO_SUCH_EMOJI', 'No such emoji.', 'be83669b-773a-44b7-b1f8-e5e5170ac3c2'),
		},
	}, p.obj({ id: p.id() }, ['id']), async (ps, me, ctx) => {
		await ctx.customEmojiService.delete(ps.id, me);
	}),
	'admin/emoji/import-zip': defineEndpoint({ secure: true, requireCredential: true, requireAdmin: true }, p.obj({ fileId: p.id() }, ['fileId']), async (ps, me, ctx) => {
		ctx.queueService.createImportCustomEmojisJob(me, ps.fileId);
	}),
	'admin/emoji/list-remote': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'read:admin:emoji',
		res: s.arr({ type: 'object', ref: 'EmojiDetailed' }),
	}, p.paged({
		query: p.strN({ default: null }),
		host: p.strN({ default: null, description: 'Use `null` to represent the local host.' }),
	}, []), async (ps, _me, ctx) => {
		const q = ctx.queryService.makePaginationQuery(ctx.emojisRepository.createQueryBuilder('emoji'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate);

		if (ps.host == null) {
			q.andWhere('emoji.host IS NOT NULL');
		} else {
			q.andWhere('emoji.host = :host', { host: ctx.utilityService.toPuny(ps.host) });
		}

		if (ps.query) {
			q.andWhere('emoji.name like :query', { query: '%' + sqlLikeEscape(ps.query) + '%' });
		}

		const emojis = await q
			.orderBy('emoji.id', 'DESC')
			.limit(ps.limit)
			.getMany();

		return ctx.emojiEntityService.packDetailedMany(emojis);
	}),
	'admin/emoji/list': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'read:admin:emoji',
		res: s.arr({ type: 'object', ref: 'EmojiDetailed' }),
	}, p.paged({ query: p.strN({ default: null }) }, []), async (ps, _me, ctx) => {
		const q = ctx.queryService.makePaginationQuery(ctx.emojisRepository.createQueryBuilder('emoji'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('emoji.host IS NULL');

		let emojis: MiEmoji[];

		if (ps.query) {
			emojis = await q.getMany();
			const queryarry = ps.query.match(/\:([a-z0-9_]*)\:/g);

			if (queryarry) {
				emojis = emojis.filter(emoji =>
					queryarry.includes(`:${emoji.name}:`),
				);
			} else {
				emojis = emojis.filter(emoji =>
					emoji.name.includes(ps.query!) ||
						emoji.aliases.some(a => a.includes(ps.query!)) ||
						emoji.category?.includes(ps.query!));
			}
			emojis.splice(ps.limit + 1);
		} else {
			emojis = await q.limit(ps.limit).getMany();
		}

		return ctx.emojiEntityService.packDetailedMany(emojis);
	}),
	'admin/emoji/remove-aliases-bulk': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
	}, p.obj({ ids: p.arr(p.id()), aliases: p.arr(p.str()) }, ['ids', 'aliases']), async (ps, _me, ctx) => {
		await ctx.customEmojiService.removeAliasesBulk(ps.ids, ps.aliases);
	}),
	'admin/emoji/set-aliases-bulk': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
	}, p.obj({ ids: p.arr(p.id()), aliases: p.arr(p.str()) }, ['ids', 'aliases']), async (ps, _me, ctx) => {
		await ctx.customEmojiService.setAliasesBulk(ps.ids, ps.aliases);
	}),
	'admin/emoji/set-category-bulk': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
	}, p.obj({
		ids: p.arr(p.id()),
		category: p.strN({ description: 'Use `null` to reset the category.' }),
	}, ['ids']), async (ps, _me, ctx) => {
		await ctx.customEmojiService.setCategoryBulk(ps.ids, ps.category ?? null);
	}),
	'admin/emoji/set-license-bulk': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
	}, p.obj({ ids: p.arr(p.id()), license: p.strN({ description: 'Use `null` to reset the license.' }) }, ['ids']), async (ps, _me, ctx) => {
		await ctx.customEmojiService.setLicenseBulk(ps.ids, ps.license ?? null);
	}),
	'admin/emoji/update': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'write:admin:emoji',
		errors: {
			noSuchEmoji: err('NO_SUCH_EMOJI', 'No such emoji.', '684dec9d-a8c2-4364-9aa8-456c49cb1dc8'),
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', '14fb9fd9-0731-4e2f-aeb9-f09e4740333d'),
			sameNameEmojiExists: err('SAME_NAME_EMOJI_EXISTS', 'Emoji that have same name already exists.', '7180fe9d-1ee3-bff9-647d-fe9896d2ffb8'),
		},
	}, {
		allOf: [
			{
				anyOf: [
					p.obj({ id: p.id() }, ['id']),
					p.obj({ name: p.str({ pattern: '^[a-zA-Z0-9_]+$' }) }, ['name']),
				],
			},
			p.obj({
				fileId: p.id(),
				category: p.strN({ description: 'Use `null` to reset the category.' }),
				aliases: p.arr(p.str()),
				license: p.strN(),
				isSensitive: p.bool(),
				localOnly: p.bool(),
				roleIdsThatCanBeUsedThisEmojiAsReaction: p.arr(p.str()),
			}),
		],
	}, async (ps, me, ctx, ext) => {
		let driveFile;
		if (ps.fileId) {
			driveFile = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId });
			if (driveFile == null) throw new ApiError(ext.errors.noSuchFile);
		}

		const required = 'id' in ps
			? { id: ps.id, name: 'name' in ps ? ps.name as string : undefined }
			: { name: ps.name };

		const error = await ctx.customEmojiService.update({
			...required,
			originalUrl: driveFile != null ? driveFile.url : undefined,
			publicUrl: driveFile != null ? (driveFile.webpublicUrl ?? driveFile.url) : undefined,
			fileType: driveFile != null ? (driveFile.webpublicType ?? driveFile.type) : undefined,
			category: ps.category,
			aliases: ps.aliases,
			license: ps.license,
			isSensitive: ps.isSensitive,
			localOnly: ps.localOnly,
			roleIdsThatCanBeUsedThisEmojiAsReaction: ps.roleIdsThatCanBeUsedThisEmojiAsReaction,
		}, me);

		switch (error) {
			case null: return;
			case 'NO_SUCH_EMOJI': throw new ApiError(ext.errors.noSuchEmoji);
			case 'SAME_NAME_EMOJI_EXISTS': throw new ApiError(ext.errors.sameNameEmojiExists);
		}
		const _mustBeNever: never = error;
	}),
};
