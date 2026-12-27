/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets } from 'typeorm';
import { excludeDirectMessages } from '@/misc/is-direct-message-note.js';
import { trackPromise } from '@/misc/promise-tracker.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { antennaKeywordsSchema, antennaUsersSchema } from '@/models/social-models.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const antennasEndpoints = {
	'antennas/create': defineEndpoint({
		tags: ['antennas'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		errors: {
			noSuchUserList: err('NO_SUCH_USER_LIST', 'No such user list.', '95063e93-a283-4b8b-9aa5-bcdb8df69a7f'),
			tooManyAntennas: err('TOO_MANY_ANTENNAS', 'You cannot create antenna any more.', 'faf47050-e8b5-438c-913c-db2b1576fde4'),
			emptyKeyword: err('EMPTY_KEYWORD', 'Either keywords or excludeKeywords is required.', '53ee222e-1ddd-4f9a-92e5-9fb82ddb463a'),
		},
		res: s.ref('Antenna'),
	}, p.obj({
		name: p.str({ minLength: 1, maxLength: 100 }),
		src: p.en(['home', 'all', 'users', 'list', 'users_blacklist']),
		userListId: p.idN(),
		keywords: antennaKeywordsSchema,
		excludeKeywords: antennaKeywordsSchema,
		users: antennaUsersSchema,
		caseSensitive: p.bool(),
		localOnly: p.bool(),
		excludeBots: p.bool(),
		withReplies: p.bool(),
		withFile: p.bool(),
		excludeNotesInSensitiveChannel: p.bool(),
	}, [
		'name',
		'src',
		'keywords',
		'excludeKeywords',
		'users',
		'caseSensitive',
		'withReplies',
		'withFile',
	]), async (ps, me, ctx, ext) => {
		if (ps.keywords.flat().every(x => x === '') && ps.excludeKeywords.flat().every(x => x === '')) {
			throw new ApiError(ext.errors.emptyKeyword);
		}

		const currentAntennasCount = await ctx.antennasRepository.countBy({
			userId: me.id,
		});
		if (currentAntennasCount >= (await ctx.roleService.getUserPolicies(me.id)).antennaLimit) {
			throw new ApiError(ext.errors.tooManyAntennas);
		}

		let userList;

		if (ps.src === 'list' && ps.userListId) {
			userList = await ctx.userListsRepository.findOneBy({
				id: ps.userListId,
				userId: me.id,
			});

			if (userList == null) {
				throw new ApiError(ext.errors.noSuchUserList);
			}
		}

		const now = new Date();

		const antenna = await ctx.antennasRepository.insertOne({
			id: ctx.idService.gen(now.getTime()),
			lastUsedAt: now,
			userId: me.id,
			name: ps.name,
			src: ps.src,
			userListId: userList ? userList.id : null,
			keywords: ps.keywords,
			excludeKeywords: ps.excludeKeywords,
			users: ps.users,
			caseSensitive: ps.caseSensitive,
			localOnly: ps.localOnly,
			excludeBots: ps.excludeBots,
			withReplies: ps.withReplies,
			withFile: ps.withFile,
			excludeNotesInSensitiveChannel: ps.excludeNotesInSensitiveChannel,
		});

		ctx.globalEventService.publishInternalEvent('antennaCreated', antenna);

		return await ctx.antennaEntityService.pack(antenna);
	}),
	'antennas/delete': defineEndpoint({
		tags: ['antennas'],
		requireCredential: true,
		kind: 'write:account',
		errors: {
			noSuchAntenna: err('NO_SUCH_ANTENNA', 'No such antenna.', 'b34dcf9d-348f-44bb-99d0-6c9314cfe2df'),
		},
	}, p.obj({ antennaId: p.id() }, ['antennaId']), async (ps, me, ctx, ext) => {
		const antenna = await ctx.antennasRepository.findOneBy({
			id: ps.antennaId,
			userId: me.id,
		});

		if (antenna == null) {
			throw new ApiError(ext.errors.noSuchAntenna);
		}

		await ctx.antennasRepository.delete(antenna.id);

		ctx.globalEventService.publishInternalEvent('antennaDeleted', antenna);
	}),
	'antennas/list': defineEndpoint({
		tags: ['antennas', 'account'],
		requireCredential: true,
		kind: 'read:account',
		res: s.arr(s.ref('Antenna')),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const antennas = await ctx.antennasRepository.findBy({
			userId: me.id,
		});

		return await Promise.all(antennas.map(x => ctx.antennaEntityService.pack(x)));
	}),
	'antennas/notes': defineEndpoint({
		tags: ['antennas', 'account', 'notes'],
		requireCredential: true,
		kind: 'read:account',
		errors: {
			noSuchAntenna: err('NO_SUCH_ANTENNA', 'No such antenna.', '850926e0-fd3b-49b6-b69a-b28a5dbd82fe'),
		},
		res: s.arr(s.ref('Note')),
	}, p.paged({ antennaId: p.id(), excludeDirectMessages: p.bool({ default: false }) }, ['antennaId']), async (ps, me, ctx, ext) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

		const antenna = await ctx.antennasRepository.findOneBy({
			id: ps.antennaId,
			userId: me.id,
		});

		if (antenna == null) {
			throw new ApiError(ext.errors.noSuchAntenna);
		}

		const needPublishEvent = !antenna.isActive;

		antenna.isActive = true;
		antenna.lastUsedAt = new Date();
		trackPromise(ctx.antennasRepository.update(antenna.id, antenna));

		if (needPublishEvent) {
			ctx.globalEventService.publishInternalEvent('antennaUpdated', antenna);
		}

		const allNoteIds = await ctx.fanoutTimelineService.get(`antennaTimeline:${antenna.id}`, untilId, sinceId);
		if (allNoteIds.length === 0) {
			return [];
		}

		const mutingChannelIds = await ctx.channelMutingService
			.list({ requestUserId: me.id }, { idOnly: true })
			.then(x => x.map(x => x.id));

		const ascending = sinceId != null && untilId == null;
		const batchSize = Math.max(ps.limit, 32);
		const collected = [];

		for (let offset = 0; offset < allNoteIds.length && collected.length < ps.limit; offset += batchSize) {
			const batchIds = allNoteIds.slice(offset, offset + batchSize);
			const query = ctx.notesRepository.createQueryBuilder('note')
				.where('note.id IN (:...noteIds)', { noteIds: batchIds })
				.innerJoinAndSelect('note.user', 'user')
				.leftJoinAndSelect('note.reply', 'reply')
				.leftJoinAndSelect('note.renote', 'renote')
				.leftJoinAndSelect('reply.user', 'replyUser')
				.leftJoinAndSelect('renote.user', 'renoteUser');

			if (mutingChannelIds.length > 0) {
				query.andWhere(new Brackets(qb => {
					qb.orWhere('note.channelId IS NULL');
					qb.orWhere('note.channelId NOT IN (:...mutingChannelIds)', { mutingChannelIds });
				}));
				query.andWhere(new Brackets(qb => {
					qb.orWhere('note.renoteChannelId IS NULL');
					qb.orWhere('note.renoteChannelId NOT IN (:...mutingChannelIds)', { mutingChannelIds });
				}));
			}

			ctx.queryService.generateVisibilityQuery(query, me);
			if (ps.excludeDirectMessages) excludeDirectMessages(query);
			ctx.queryService.generateBaseNoteFilteringQuery(query, me);

			const batchNotes = await query.getMany();
			batchNotes.sort((a, b) => ascending ? (a.id < b.id ? -1 : 1) : (a.id > b.id ? -1 : 1));
			collected.push(...batchNotes);
		}

		const notes = collected.slice(0, ps.limit);
		return await ctx.noteEntityService.packMany(notes, me);
	}),
	'antennas/remove-note': defineEndpoint({
		tags: ['antennas', 'account', 'notes'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		errors: {
			noSuchAntenna: err('NO_SUCH_ANTENNA', 'No such antenna.', '850926e0-fd3b-49b6-b69a-b28a5dbd82fe'),
		},
	}, p.obj({ antennaId: p.id(), noteId: p.id() }, ['antennaId', 'noteId']), async (ps, me, ctx, ext) => {
		const antenna = await ctx.antennasRepository.findOneBy({
			id: ps.antennaId,
			userId: me.id,
		});

		if (antenna == null) {
			throw new ApiError(ext.errors.noSuchAntenna);
		}

		await ctx.fanoutTimelineService.remove(`antennaTimeline:${antenna.id}`, ps.noteId);
	}),
	'antennas/show': defineEndpoint({
		tags: ['antennas', 'account'],
		requireCredential: true,
		kind: 'read:account',
		errors: {
			noSuchAntenna: err('NO_SUCH_ANTENNA', 'No such antenna.', 'c06569fb-b025-4f23-b22d-1fcd20d2816b'),
		},
		res: s.ref('Antenna'),
	}, p.obj({ antennaId: p.id() }, ['antennaId']), async (ps, me, ctx, ext) => {
		const antenna = await ctx.antennasRepository.findOneBy({
			id: ps.antennaId,
			userId: me.id,
		});

		if (antenna == null) {
			throw new ApiError(ext.errors.noSuchAntenna);
		}

		return await ctx.antennaEntityService.pack(antenna);
	}),
	'antennas/update': defineEndpoint({
		tags: ['antennas'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		errors: {
			noSuchAntenna: err('NO_SUCH_ANTENNA', 'No such antenna.', '10c673ac-8852-48eb-aa1f-f5b67f069290'),
			noSuchUserList: err('NO_SUCH_USER_LIST', 'No such user list.', '1c6b35c9-943e-48c2-81e4-2844989407f7'),
			emptyKeyword: err('EMPTY_KEYWORD', 'Either keywords or excludeKeywords is required.', '721aaff6-4e1b-4d88-8de6-877fae9f68c4'),
		},
		res: s.ref('Antenna'),
	}, p.obj({
		antennaId: p.id(),
		name: p.str({ minLength: 1, maxLength: 100 }),
		src: p.en(['home', 'all', 'users', 'list', 'users_blacklist']),
		userListId: p.idN(),
		keywords: antennaKeywordsSchema,
		excludeKeywords: antennaKeywordsSchema,
		users: antennaUsersSchema,
		caseSensitive: p.bool(),
		localOnly: p.bool(),
		excludeBots: p.bool(),
		withReplies: p.bool(),
		withFile: p.bool(),
		excludeNotesInSensitiveChannel: p.bool(),
	}, ['antennaId']), async (ps, me, ctx, ext) => {
		if (ps.keywords && ps.excludeKeywords) {
			if (ps.keywords.flat().every(x => x === '') && ps.excludeKeywords.flat().every(x => x === '')) {
				throw new ApiError(ext.errors.emptyKeyword);
			}
		}
		const antenna = await ctx.antennasRepository.findOneBy({
			id: ps.antennaId,
			userId: me.id,
		});

		if (antenna == null) {
			throw new ApiError(ext.errors.noSuchAntenna);
		}

		let userList;

		if ((ps.src === 'list' || antenna.src === 'list') && ps.userListId) {
			userList = await ctx.userListsRepository.findOneBy({
				id: ps.userListId,
				userId: me.id,
			});

			if (userList == null) {
				throw new ApiError(ext.errors.noSuchUserList);
			}
		}

		await ctx.antennasRepository.update(antenna.id, {
			name: ps.name,
			src: ps.src,
			userListId: ps.userListId !== undefined ? userList ? userList.id : null : undefined,
			keywords: ps.keywords,
			excludeKeywords: ps.excludeKeywords,
			users: ps.users,
			caseSensitive: ps.caseSensitive,
			localOnly: ps.localOnly,
			excludeBots: ps.excludeBots,
			withReplies: ps.withReplies,
			withFile: ps.withFile,
			excludeNotesInSensitiveChannel: ps.excludeNotesInSensitiveChannel,
			isActive: true,
			lastUsedAt: new Date(),
		});

		ctx.globalEventService.publishInternalEvent('antennaUpdated', await ctx.antennasRepository.findOneByOrFail({ id: antenna.id }));

		return await ctx.antennaEntityService.pack(antenna.id);
	}),
};
