/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets } from 'typeorm';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiAnnouncement } from '@/models/moderation-models.js';

export const adminContentEndpoints = {
	'admin/ad/create': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:ad',
		res: s.ref('Ad'),
	}, p.obj({
		url: p.str({ minLength: 1 }),
		memo: p.str(),
		place: p.str(),
		priority: p.str(),
		ratio: p.int(),
		expiresAt: p.int(),
		startsAt: p.int(),
		imageUrl: p.str({ minLength: 1 }),
		dayOfWeek: p.int(),
		isSensitive: p.bool(),
	}, [
		'url',
		'memo',
		'place',
		'priority',
		'ratio',
		'expiresAt',
		'startsAt',
		'imageUrl',
		'dayOfWeek',
	]), async (ps, me, ctx) => {
		const ad = await ctx.adsRepository.insertOne({
			id: ctx.idService.gen(),
			expiresAt: new Date(ps.expiresAt),
			startsAt: new Date(ps.startsAt),
			dayOfWeek: ps.dayOfWeek,
			isSensitive: ps.isSensitive,
			url: ps.url,
			imageUrl: ps.imageUrl,
			priority: ps.priority,
			ratio: ps.ratio,
			place: ps.place,
			memo: ps.memo,
		});

		ctx.globalEventService.publishInternalEvent('adUpdated', {});

		ctx.moderationLogService.log(me, 'createAd', {
			adId: ad.id,
			ad: ad,
		});

		return {
			id: ad.id,
			expiresAt: ad.expiresAt.toISOString(),
			startsAt: ad.startsAt.toISOString(),
			dayOfWeek: ad.dayOfWeek,
			isSensitive: ad.isSensitive,
			url: ad.url,
			imageUrl: ad.imageUrl,
			priority: ad.priority,
			ratio: ad.ratio,
			place: ad.place,
			memo: ad.memo,
		};
	}),
	'admin/ad/delete': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:ad',
		errors: { noSuchAd: err('NO_SUCH_AD', 'No such ad.', 'ccac9863-3a03-416e-b899-8a64041118b1') },
	}, p.obj({ id: p.id() }, ['id']), async (ps, me, ctx, ext) => {
		const ad = await ctx.adsRepository.findOneBy({ id: ps.id });

		if (ad == null) throw new ApiError(ext.errors.noSuchAd);

		await ctx.adsRepository.delete(ad.id);
		ctx.globalEventService.publishInternalEvent('adUpdated', {});

		ctx.moderationLogService.log(me, 'deleteAd', {
			adId: ad.id,
			ad: ad,
		});
	}),
	'admin/ad/list': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:ad',
		res: s.arr(s.ref('Ad')),
	}, p.paged({ publishing: p.boolN({ default: null }) }, []), async (ps, _me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.adsRepository.createQueryBuilder('ad'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate);
		if (ps.publishing === true) {
			query.andWhere('ad.expiresAt > :now', { now: new Date() }).andWhere('ad.startsAt <= :now', { now: new Date() });
		} else if (ps.publishing === false) {
			query.andWhere('ad.expiresAt <= :now', { now: new Date() }).orWhere('ad.startsAt > :now', { now: new Date() });
		}
		const ads = await query.limit(ps.limit).getMany();

		return ads.map(ad => ({
			id: ad.id,
			expiresAt: ad.expiresAt.toISOString(),
			startsAt: ad.startsAt.toISOString(),
			dayOfWeek: ad.dayOfWeek,
			isSensitive: ad.isSensitive,
			url: ad.url,
			imageUrl: ad.imageUrl,
			memo: ad.memo,
			place: ad.place,
			priority: ad.priority,
			ratio: ad.ratio,
		}));
	}),
	'admin/ad/update': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:ad',
		errors: { noSuchAd: err('NO_SUCH_AD', 'No such ad.', 'b7aa1727-1354-47bc-a182-3a9c3973d300') },
	}, p.obj({
		id: p.id(),
		memo: p.str(),
		url: p.str({ minLength: 1 }),
		imageUrl: p.str({ minLength: 1 }),
		place: p.str(),
		priority: p.str(),
		ratio: p.int(),
		expiresAt: p.int(),
		startsAt: p.int(),
		dayOfWeek: p.int(),
		isSensitive: p.bool(),
	}, ['id']), async (ps, me, ctx, ext) => {
		const ad = await ctx.adsRepository.findOneBy({ id: ps.id });

		if (ad == null) throw new ApiError(ext.errors.noSuchAd);

		await ctx.adsRepository.update(ad.id, {
			url: ps.url,
			place: ps.place,
			priority: ps.priority,
			ratio: ps.ratio,
			memo: ps.memo,
			imageUrl: ps.imageUrl,
			expiresAt: ps.expiresAt ? new Date(ps.expiresAt) : undefined,
			startsAt: ps.startsAt ? new Date(ps.startsAt) : undefined,
			dayOfWeek: ps.dayOfWeek,
			isSensitive: ps.isSensitive,
		});

		ctx.globalEventService.publishInternalEvent('adUpdated', {});

		const updatedAd = await ctx.adsRepository.findOneByOrFail({ id: ad.id });

		ctx.moderationLogService.log(me, 'updateAd', {
			adId: ad.id,
			before: ad,
			after: updatedAd,
		});
	}),
	'admin/announcements/create': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:announcements',
		errors: {
			invalidAutoArchiveAt: err('INVALID_AUTO_ARCHIVE_AT', 'Invalid auto archive date.', '2a892bd5-487d-46a2-a5fe-3d85ad51defe'),
		},
		res: s.obj({
			id: s.id({ example: 'xxxxxxxxxx' }),
			createdAt: s.date(),
			updatedAt: s.dateN(),
			title: s.str(),
			text: s.str(),
			imageUrl: s.strN(),
		}),
	}, p.obj({
		title: p.str({ minLength: 1 }),
		text: p.str({ minLength: 1 }),
		imageUrl: p.strN({ minLength: 0 }),
		icon: p.en(['info', 'warning', 'error', 'success'], { default: 'info' }),
		display: p.en(['normal', 'banner', 'dialog'], { default: 'normal' }),
		forExistingUsers: p.bool({ default: false }),
		silence: p.bool({ default: false }),
		needConfirmationToRead: p.bool({ default: false }),
		userId: p.idN({ default: null }),
		autoArchiveAt: p.intN({ default: null }),
	}, ['title', 'text', 'imageUrl']), async (ps, me, ctx, ext) => {
		const autoArchiveAt = ps.autoArchiveAt != null ? new Date(ps.autoArchiveAt) : null;
		if (ps.autoArchiveAt != null && (ps.autoArchiveAt <= Date.now() || Number.isNaN(autoArchiveAt?.getTime()))) {
			throw new ApiError(ext.errors.invalidAutoArchiveAt);
		}

		const { packed } = await ctx.announcementService.create({
			updatedAt: null,
			title: ps.title,
			text: ps.text,
			/* eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- 空の文字列の場合、nullを渡すようにするため */
			imageUrl: ps.imageUrl || null,
			icon: ps.icon,
			display: ps.display,
			forExistingUsers: ps.forExistingUsers,
			silence: ps.silence,
			needConfirmationToRead: ps.needConfirmationToRead,
			userId: ps.userId,
			autoArchiveAt,
		}, me);

		return packed;
	}),
	'admin/announcements/delete': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:announcements',
		errors: {
			noSuchAnnouncement: err('NO_SUCH_ANNOUNCEMENT', 'No such announcement.', 'ecad8040-a276-4e85-bda9-015a708d291e'),
		},
	}, p.obj({ id: p.id() }, ['id']), async (ps, me, ctx, ext) => {
		const announcement = await ctx.announcementsRepository.findOneBy({ id: ps.id });

		if (announcement == null) throw new ApiError(ext.errors.noSuchAnnouncement);

		await ctx.announcementService.delete(announcement, me);
	}),
	'admin/announcements/list': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:announcements',
		res: s.arr(s.obj({
			id: s.id({ example: 'xxxxxxxxxx' }),
			createdAt: s.date(),
			updatedAt: s.dateN(),
			text: s.str(),
			title: s.str(),
			icon: s.en(['info', 'warning', 'error', 'success']),
			display: s.en(['normal', 'banner', 'dialog']),
			isActive: s.bool(),
			autoArchiveAt: s.dateN(),
			forExistingUsers: s.bool(),
			silence: s.bool(),
			needConfirmationToRead: s.bool(),
			userId: s.strN(),
			imageUrl: s.strN(),
			reads: s.num(),
		})),
	}, p.paged({
		userId: p.idN(),
		status: p.en(['all', 'active', 'archived'], { default: 'active' }),
	}, []), async (ps, _me, ctx) => {
		const now = new Date();
		const query = ctx.queryService.makePaginationQuery(ctx.announcementsRepository.createQueryBuilder('announcement'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate);

		if (ps.status === 'archived') {
			query.andWhere(new Brackets(qb => {
				qb.where('announcement.isActive = false');
				qb.orWhere('announcement.autoArchiveAt <= :now', { now });
			}));
		} else if (ps.status === 'active') {
			query.andWhere('announcement.isActive = true');
			query.andWhere(new Brackets(qb => {
				qb.where('announcement.autoArchiveAt IS NULL');
				qb.orWhere('announcement.autoArchiveAt > :now', { now });
			}));
		}

		if (ps.userId) {
			query.andWhere('announcement.userId = :userId', { userId: ps.userId });
		} else {
			query.andWhere('announcement.userId IS NULL');
		}

		const announcements = await query.limit(ps.limit).getMany();

		const reads = new Map<MiAnnouncement, number>();

		for (const announcement of announcements) {
			reads.set(announcement, await ctx.announcementReadsRepository.countBy({
				announcementId: announcement.id,
			}));
		}

		return announcements.map(announcement => ({
			id: announcement.id,
			createdAt: ctx.idService.parse(announcement.id).date.toISOString(),
			updatedAt: announcement.updatedAt?.toISOString() ?? null,
			title: announcement.title,
			text: announcement.text,
			imageUrl: announcement.imageUrl,
			icon: announcement.icon,
			display: announcement.display,
			isActive: announcement.isActive && (announcement.autoArchiveAt == null || announcement.autoArchiveAt > now),
			autoArchiveAt: announcement.autoArchiveAt?.toISOString() ?? null,
			forExistingUsers: announcement.forExistingUsers,
			silence: announcement.silence,
			needConfirmationToRead: announcement.needConfirmationToRead,
			userId: announcement.userId,
			reads: reads.get(announcement)!,
		}));
	}),
	'admin/announcements/update': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:announcements',
		errors: {
			noSuchAnnouncement: err('NO_SUCH_ANNOUNCEMENT', 'No such announcement.', 'd3aae5a7-6372-4cb4-b61c-f511ffc2d7cc'),
			invalidAutoArchiveAt: err('INVALID_AUTO_ARCHIVE_AT', 'Invalid auto archive date.', '01b83d7b-2fd5-4d7c-86c4-d03144d16355'),
		},
	}, p.obj({
		id: p.id(),
		title: p.str({ minLength: 1 }),
		text: p.str({ minLength: 1 }),
		imageUrl: p.strN({ minLength: 0 }),
		icon: p.en(['info', 'warning', 'error', 'success']),
		display: p.en(['normal', 'banner', 'dialog']),
		forExistingUsers: p.bool(),
		silence: p.bool(),
		needConfirmationToRead: p.bool(),
		isActive: p.bool(),
		autoArchiveAt: p.intN(),
	}, ['id']), async (ps, me, ctx, ext) => {
		const autoArchiveAt = ps.autoArchiveAt != null ? new Date(ps.autoArchiveAt) : ps.autoArchiveAt;
		if (ps.autoArchiveAt != null && (ps.autoArchiveAt < 0 || Number.isNaN(autoArchiveAt?.getTime()))) {
			throw new ApiError(ext.errors.invalidAutoArchiveAt);
		}

		const announcement = await ctx.announcementsRepository.findOneBy({ id: ps.id });

		if (announcement == null) throw new ApiError(ext.errors.noSuchAnnouncement);

		await ctx.announcementService.update(announcement, {
			updatedAt: new Date(),
			title: ps.title,
			text: ps.text,
			/* eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- 空の文字列の場合、nullを渡すようにするため */
			imageUrl: ps.imageUrl || null,
			display: ps.display,
			icon: ps.icon,
			forExistingUsers: ps.forExistingUsers,
			silence: ps.silence,
			needConfirmationToRead: ps.needConfirmationToRead,
			isActive: ps.isActive,
			autoArchiveAt,
		}, me);
	}),
	'admin/avatar-decorations/create': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageAvatarDecorations',
		kind: 'write:admin:avatar-decorations',
		res: s.obj({
			id: s.id(),
			createdAt: s.date(),
			updatedAt: s.dateN(),
			name: s.str(),
			description: s.str(),
			url: s.str(),
			roleIdsThatCanBeUsedThisDecoration: s.arr(s.id()),
			category: s.strN(),
		}),
	}, p.obj({
		name: p.str({ minLength: 1 }),
		description: p.str(),
		url: p.str({ minLength: 1 }),
		roleIdsThatCanBeUsedThisDecoration: p.arr(p.str()),
		category: p.strN(),
	}, ['name', 'description', 'url']), async (ps, me, ctx) => {
		const created = await ctx.avatarDecorationService.create({
			name: ps.name,
			description: ps.description,
			url: ps.url,
			roleIdsThatCanBeUsedThisDecoration: ps.roleIdsThatCanBeUsedThisDecoration,
			category: ps.category,
		}, me);

		return {
			id: created.id,
			createdAt: ctx.idService.parse(created.id).date.toISOString(),
			updatedAt: null,
			name: created.name,
			description: created.description,
			url: created.url,
			roleIdsThatCanBeUsedThisDecoration: created.roleIdsThatCanBeUsedThisDecoration,
			category: created.category,
		};
	}),
	'admin/avatar-decorations/delete': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageAvatarDecorations',
		kind: 'write:admin:avatar-decorations',
		errors: {},
	}, p.obj({ id: p.id() }, ['id']), async (ps, me, ctx) => {
		await ctx.avatarDecorationService.delete(ps.id, me);
	}),
	'admin/avatar-decorations/list': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageAvatarDecorations',
		kind: 'read:admin:avatar-decorations',
		res: s.arr(s.obj({
			id: s.id({ example: 'xxxxxxxxxx' }),
			createdAt: s.date(),
			updatedAt: s.dateN(),
			name: s.str(),
			description: s.str(),
			url: s.str(),
			roleIdsThatCanBeUsedThisDecoration: s.arr(s.id()),
			category: s.strON(),
		})),
	}, p.paged({ userId: p.idN() }, []), async (_ps, _me, ctx) => {
		const avatarDecorations = await ctx.avatarDecorationService.getAll(true);

		return avatarDecorations.map(avatarDecoration => ({
			id: avatarDecoration.id,
			createdAt: ctx.idService.parse(avatarDecoration.id).date.toISOString(),
			updatedAt: avatarDecoration.updatedAt?.toISOString() ?? null,
			name: avatarDecoration.name,
			description: avatarDecoration.description,
			url: avatarDecoration.url,
			roleIdsThatCanBeUsedThisDecoration: avatarDecoration.roleIdsThatCanBeUsedThisDecoration,
			category: avatarDecoration.category,
		}));
	}),
	'admin/avatar-decorations/update': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageAvatarDecorations',
		kind: 'write:admin:avatar-decorations',
		errors: {},
	}, p.obj({
		id: p.id(),
		name: p.str({ minLength: 1 }),
		description: p.str(),
		url: p.str({ minLength: 1 }),
		roleIdsThatCanBeUsedThisDecoration: p.arr(p.str()),
		category: p.strN(),
	}, ['id']), async (ps, me, ctx) => {
		await ctx.avatarDecorationService.update(ps.id, {
			name: ps.name,
			description: ps.description,
			url: ps.url,
			roleIdsThatCanBeUsedThisDecoration: ps.roleIdsThatCanBeUsedThisDecoration,
			category: ps.category,
		}, me);
	}),
	'admin/promo/create': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:promo',
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'ee449fbe-af2a-453b-9cae-cf2fe7c895fc'),
			alreadyPromoted: err('ALREADY_PROMOTED', 'The note has already promoted.', 'ae427aa2-7a41-484f-a18c-2c1104051604'),
		},
	}, p.obj({ noteId: p.id(), expiresAt: p.int() }, ['noteId', 'expiresAt']), async (ps, _me, ctx, ext) => {
		const note = await ctx.getterService.getNote(ps.noteId).catch(e => {
			if (e.id === '9725d0ce-ba28-4dde-95a7-2cbb2c15de24') throw new ApiError(ext.errors.noSuchNote);
			throw e;
		});

		const exist = await ctx.promoNotesRepository.exists({ where: { noteId: note.id } });

		if (exist) {
			throw new ApiError(ext.errors.alreadyPromoted);
		}

		await ctx.promoNotesRepository.insert({
			noteId: note.id,
			expiresAt: new Date(ps.expiresAt),
			userId: note.userId,
		});
	}),
};
