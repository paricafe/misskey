/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Brackets } from 'typeorm';
import { ClipService } from '@/core/ClipService.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiClip } from '@/models/_.js';

export const clipsEndpoints = {
	'clips/add-note': defineEndpoint({
		tags: ['account', 'notes', 'clips'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		limit: {
			duration: ms('1hour'),
			max: 20,
		},
		errors: {
			noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', 'd6e76cc0-a1b5-4c7c-a287-73fa9c716dcf'),
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'fc8c0b49-c7a3-4664-a0a6-b418d386bb8b'),
			alreadyClipped: err('ALREADY_CLIPPED', 'The note has already been clipped.', '734806c4-542c-463a-9311-15c512803965'),
			tooManyClipNotes: err('TOO_MANY_CLIP_NOTES', 'You cannot add notes to the clip any more.', 'f0dba960-ff73-4615-8df4-d6ac5d9dc118'),
		},
	}, p.obj({ clipId: p.id(), noteId: p.id() }, ['clipId', 'noteId']), async (ps, me, ctx, ext) => {
		try {
			await ctx.clipService.addNote(me, ps.clipId, ps.noteId);
		} catch (e) {
			if (e instanceof ClipService.NoSuchClipError) {
				throw new ApiError(ext.errors.noSuchClip);
			} else if (e instanceof ClipService.NoSuchNoteError) {
				throw new ApiError(ext.errors.noSuchNote);
			} else if (e instanceof ClipService.AlreadyAddedError) {
				throw new ApiError(ext.errors.alreadyClipped);
			} else if (e instanceof ClipService.TooManyClipNotesError) {
				throw new ApiError(ext.errors.tooManyClipNotes);
			} else {
				throw e;
			}
		}
	}),
	'clips/create': defineEndpoint({
		tags: ['clips'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		res: s.ref('Clip'),
		errors: {
			tooManyClips: err('TOO_MANY_CLIPS', 'You cannot create clip any more.', '920f7c2d-6208-4b76-8082-e632020f5883'),
		},
	}, p.obj({
		name: p.str({ minLength: 1, maxLength: 100 }),
		isPublic: p.bool({ default: false }),
		description: p.strN({ maxLength: 2048 }),
	}, ['name']), async (ps, me, ctx, ext) => {
		let clip: MiClip;
		try {
			// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
			clip = await ctx.clipService.create(me, ps.name, ps.isPublic, ps.description || null);
		} catch (e) {
			if (e instanceof ClipService.TooManyClipsError) {
				throw new ApiError(ext.errors.tooManyClips);
			}
			throw e;
		}
		return await ctx.clipEntityService.pack(clip, me);
	}),
	'clips/delete': defineEndpoint({
		tags: ['clips'],
		requireCredential: true,
		kind: 'write:account',
		errors: { noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', '70ca08ba-6865-4630-b6fb-8494759aa754') },
	}, p.obj({ clipId: p.id() }, ['clipId']), async (ps, me, ctx, ext) => {
		try {
			await ctx.clipService.delete(me, ps.clipId);
		} catch (e) {
			if (e instanceof ClipService.NoSuchClipError) {
				throw new ApiError(ext.errors.noSuchClip);
			}
			throw e;
		}
	}),
	'clips/favorite': defineEndpoint({
		tags: ['clip'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:clip-favorite',
		errors: {
			noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', '4c2aaeae-80d8-4250-9606-26cb1fdb77a5'),
			alreadyFavorited: err('ALREADY_FAVORITED', 'The clip has already been favorited.', '92658936-c625-4273-8326-2d790129256e'),
		},
	}, p.obj({ clipId: p.id() }, ['clipId']), async (ps, me, ctx, ext) => {
		const clip = await ctx.clipsRepository.findOneBy({ id: ps.clipId });
		if (clip == null) {
			throw new ApiError(ext.errors.noSuchClip);
		}
		if ((clip.userId !== me.id) && !clip.isPublic) {
			throw new ApiError(ext.errors.noSuchClip);
		}

		const exist = await ctx.clipFavoritesRepository.exists({
			where: {
				clipId: clip.id,
				userId: me.id,
			},
		});

		if (exist) {
			throw new ApiError(ext.errors.alreadyFavorited);
		}

		await ctx.clipFavoritesRepository.insert({
			id: ctx.idService.gen(),
			clipId: clip.id,
			userId: me.id,
		});
	}),
	'clips/list': defineEndpoint({
		tags: ['clips', 'account'],
		requireCredential: true,
		kind: 'read:account',
		res: s.arr(s.ref('Clip')),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.clipsRepository.createQueryBuilder('clip'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('clip.userId = :userId', { userId: me.id });

		const clips = await query.limit(ps.limit).getMany();

		return await ctx.clipEntityService.packMany(clips, me);
	}),
	'clips/my-favorites': defineEndpoint({
		tags: ['account', 'clip'],
		requireCredential: true,
		kind: 'read:clip-favorite',
		res: s.arr(s.ref('Clip')),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const query = ctx.clipFavoritesRepository.createQueryBuilder('favorite')
			.andWhere('favorite.userId = :meId', { meId: me.id })
			.leftJoinAndSelect('favorite.clip', 'clip');

		const favorites = await query
			.getMany();

		return ctx.clipEntityService.packMany(favorites.map(x => x.clip!), me);
	}),
	'clips/notes': defineEndpoint({
		tags: ['account', 'notes', 'clips'],
		requireCredential: false,
		kind: 'read:account',
		errors: { noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', '1d7645e6-2b6d-4635-b0fe-fe22b0e72e00') },
		res: s.arr(s.ref('Note')),
	}, p.paged({
		clipId: p.id(),
		search: p.strN({ minLength: 1, maxLength: 100 }),
	}, ['clipId']), async (ps, me, ctx, ext) => {
		const clip = await ctx.clipsRepository.findOneBy({
			id: ps.clipId,
		});

		if (clip == null) {
			throw new ApiError(ext.errors.noSuchClip);
		}

		if (!clip.isPublic && (me == null || (clip.userId !== me.id))) {
			throw new ApiError(ext.errors.noSuchClip);
		}

		const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.innerJoin(ctx.clipNotesRepository.metadata.targetName, 'clipNote', 'clipNote.noteId = note.id')
			.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser')
			.andWhere('clipNote.clipId = :clipId', { clipId: clip.id });

		ctx.queryService.generateVisibilityQuery(query, me);
		ctx.queryService.generateBlockedHostQueryForNote(query);
		if (me) {
			ctx.queryService.generateMutedUserQueryForNotes(query, me);
			ctx.queryService.generateBlockedUserQueryForNotes(query, me);
			ctx.queryService.generateMutedUserQueryForNotes(query, me, { noteColumn: 'renote' });
			ctx.queryService.generateBlockedUserQueryForNotes(query, me, { noteColumn: 'renote' });
		}

		if (ps.search != null) {
			for (const word of ps.search.trim().split(' ')) {
				query.andWhere(new Brackets(qb => {
					qb.orWhere('note.text ILIKE :search', { search: `%${sqlLikeEscape(word)}%` });
					qb.orWhere('note.cw ILIKE :search', { search: `%${sqlLikeEscape(word)}%` });
				}));
			}
		}

		const notes = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.noteEntityService.packMany(notes, me);
	}),
	'clips/remove-note': defineEndpoint({
		tags: ['account', 'notes', 'clips'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		errors: {
			noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', 'b80525c6-97f7-49d7-a42d-ebccd49cfd52'),
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'aff017de-190e-434b-893e-33a9ff5049d8'),
		},
	}, p.obj({ clipId: p.id(), noteId: p.id() }, ['clipId', 'noteId']), async (ps, me, ctx, ext) => {
		try {
			await ctx.clipService.removeNote(me, ps.clipId, ps.noteId);
		} catch (e) {
			if (e instanceof ClipService.NoSuchClipError) {
				throw new ApiError(ext.errors.noSuchClip);
			} else if (e instanceof ClipService.NoSuchNoteError) {
				throw new ApiError(ext.errors.noSuchNote);
			}
			throw e;
		}
	}),
	'clips/show': defineEndpoint({
		tags: ['clips', 'account'],
		requireCredential: false,
		kind: 'read:account',
		errors: { noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', 'c3c5fe33-d62c-44d2-9ea5-d997703f5c20') },
		res: s.ref('Clip'),
	}, p.obj({ clipId: p.id() }, ['clipId']), async (ps, me, ctx, ext) => {
		const clip = await ctx.clipsRepository.findOneBy({
			id: ps.clipId,
		});

		if (clip == null) {
			throw new ApiError(ext.errors.noSuchClip);
		}

		if (!clip.isPublic && (me == null || (clip.userId !== me.id))) {
			throw new ApiError(ext.errors.noSuchClip);
		}

		return await ctx.clipEntityService.pack(clip, me);
	}),
	'clips/unfavorite': defineEndpoint({
		tags: ['clip'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:clip-favorite',
		errors: {
			noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', '2603966e-b865-426c-94a7-af4a01241dc1'),
			notFavorited: err('NOT_FAVORITED', 'You have not favorited the clip.', '90c3a9e8-b321-4dae-bf57-2bf79bbcc187'),
		},
	}, p.obj({ clipId: p.id() }, ['clipId']), async (ps, me, ctx, ext) => {
		const clip = await ctx.clipsRepository.findOneBy({ id: ps.clipId });
		if (clip == null) {
			throw new ApiError(ext.errors.noSuchClip);
		}

		const exist = await ctx.clipFavoritesRepository.findOneBy({
			clipId: clip.id,
			userId: me.id,
		});

		if (exist == null) {
			throw new ApiError(ext.errors.notFavorited);
		}

		await ctx.clipFavoritesRepository.delete(exist.id);
	}),
	'clips/update': defineEndpoint({
		tags: ['clips'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		errors: { noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', 'b4d92d70-b216-46fa-9a3f-a8c811699257') },
		res: s.ref('Clip'),
	}, p.obj({
		clipId: p.id(),
		name: p.str({ minLength: 1, maxLength: 100 }),
		isPublic: p.bool(),
		description: p.strN({ maxLength: 2048 }),
	}, ['clipId']), async (ps, me, ctx, ext) => {
		try {
			// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
			await ctx.clipService.update(me, ps.clipId, ps.name, ps.isPublic, ps.description || null);
		} catch (e) {
			if (e instanceof ClipService.NoSuchClipError) {
				throw new ApiError(ext.errors.noSuchClip);
			}
			throw e;
		}

		return await ctx.clipEntityService.pack(ps.clipId, me);
	}),
};
