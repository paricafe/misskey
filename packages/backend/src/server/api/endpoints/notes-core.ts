/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Brackets, In } from 'typeorm';
import { MAX_NOTE_FILES, MAX_NOTE_TEXT_LENGTH } from '@/const.js';
import {
	CHANNEL_FEDERATION_BLOCKED_ERROR_ID,
	CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID,
} from '@/core/ChannelFederationService.js';
import { canNarrowLocalNoteVisibility, NOTE_CANNOT_CHANGE_VISIBILITY_ERROR_ID, NOTE_CANNOT_EDIT_POLL_ERROR_ID, NOTE_CANNOT_EDIT_RENOTE_ERROR_ID, NOTE_FILE_NOT_FOUND_ERROR_ID, NOTE_HISTORY_LIMIT_ERROR_ID, NOTE_NO_CONTENT_ERROR_ID, NOTE_NOT_FOUND_ERROR_ID, NOTE_POLL_ALREADY_EXPIRED_ERROR_ID, NOTE_PROHIBITED_WORDS_ERROR_ID, NOTE_RESTRICTED_BY_ROLE_ERROR_ID, NOTE_SENSITIVE_WORDS_ERROR_ID, NOTE_TOO_MANY_MENTIONS_ERROR_ID } from '@/core/NoteUpdateService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { canTokenReadDirectMessages, excludeDirectMessages, isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { type ApiErrorSpec, catchIds, getNoteOr } from '@/server/api/endpoint-helpers.js';
import { executeNoteDetail, executeNotesChildrenPreviews, sanitizePackedNotesForViewer } from '@/server/api/note-detail.js';
import type { MiDriveFile } from '@/models/_.js';
import type { MiNote } from '@/models/Note.js';

export const notesCoreEndpoints = {
	'notes/children': defineEndpoint({ tags: ['notes'], requireCredential: false, res: s.arr(s.ref('Note')) }, p.paged({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere(new Brackets(qb => {
				qb.where('note.replyId = :noteId', { noteId: ps.noteId }).orWhere(new Brackets(qb2 => {
					qb2.where('note.renoteId = :noteId', { noteId: ps.noteId }).andWhere(new Brackets(qb3 => { qb3.where('note.text IS NOT NULL').orWhere('note.fileIds != \'{}\'').orWhere('note.hasPoll = TRUE'); }));
				}));
			}))
			.innerJoinAndSelect('note.user', 'user').leftJoinAndSelect('note.reply', 'reply').leftJoinAndSelect('note.renote', 'renote').leftJoinAndSelect('reply.user', 'replyUser').leftJoinAndSelect('renote.user', 'renoteUser');
		ctx.queryService.generateVisibilityQuery(query, me);
		ctx.queryService.generateBaseNoteFilteringQuery(query, me);
		if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(query);
		if (!canTokenReadDirectMessages(ext.token)) excludeDirectMessages(query, 'note');
		const rawNotes = await query.limit(ps.limit).getMany();
		const packedNotes = await ctx.noteEntityService.packMany(rawNotes, me);
		return await sanitizePackedNotesForViewer(packedNotes, rawNotes, me, ctx, ext.token);
	}),
	'notes/children-previews': defineEndpoint({
		tags: ['notes'],
		requireCredential: false,
		res: s.obj({
			childrenPreviews: s.rec(s.arr(s.ref('Note'))),
			hasChildrenNoteIds: s.arr(s.str()),
		}),
	}, p.obj({
		noteIds: p.arr(p.id(), { maxItems: 60 }),
		limitPerNote: p.int({ minimum: 1, maximum: 10, default: 5 }),
	}, ['noteIds']), (ps, me, ctx, ext) => executeNotesChildrenPreviews(ps, me, ctx, ext)),
	'notes/conversation': defineEndpoint({
		tags: ['notes'], requireCredential: false, res: s.arr(s.ref('Note')),
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'e1035875-9551-45ec-afa8-1ded1fcb53c8') },
	}, p.obj({ noteId: p.id(), limit: p.int({ minimum: 1, maximum: 100, default: 10 }), offset: p.int({ default: 0 }) }, ['noteId']), async (ps, me, ctx, ext) => {
		if (me == null && ctx.serverSettings.ugcVisibilityForVisitor === 'none') return [];
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		const conversation: MiNote[] = [];
		let curId = note.replyId, i = 0;
		while (curId && conversation.length < ps.limit) {
			i++;
			const parent = await ctx.notesRepository.findOneBy({ id: curId });
			if (parent == null) break;
			if (i > ps.offset!) conversation.push(parent);
			curId = parent.replyId;
		}
		return await ctx.noteEntityService.packMany(conversation, me);
	}),
	'notes/detail': defineEndpoint({
		tags: ['notes'],
		requireCredential: false,
		res: s.obj({
			note: s.ref('Note'),
			conversation: s.arr(s.ref('Note')),
			children: s.arr(s.ref('Note')),
			childrenPreviews: s.rec(s.arr(s.ref('Note'))),
			hasChildrenNoteIds: s.arr(s.str()),
			clips: s.arrN(s.ref('Clip')),
			state: s.objN({
				isFavorited: s.bool(),
				isMutedThread: s.bool(),
				myRenoteId: s.strON({ format: 'misskey:id' }),
			}),
		}),
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '7c4e9a12-5b38-4d6f-9a21-8e3f1c5d7b90'),
			contentRestrictedByUser: err('CONTENT_RESTRICTED_BY_USER', 'Content restricted by user. Please sign in to view.', '3a8d5f24-9c61-4b7e-8d42-6f1a9c3e5b74'),
			contentRestrictedByServer: err('CONTENT_RESTRICTED_BY_SERVER', 'Content restricted by server settings. Please sign in to view.', '9e2b7c46-1d83-4f5a-b390-4c6e8a2d9f18'),
		},
	}, p.obj({
		noteId: p.id(),
		conversationLimit: p.int({ minimum: 0, maximum: 100, default: 20 }),
		childrenLimit: p.int({ minimum: 0, maximum: 100, default: 30 }),
		childrenPreviewLimit: p.int({ minimum: 0, maximum: 10, default: 5 }),
		includeClips: p.bool({ default: true }),
		forceClips: p.bool({ default: false }),
	}, ['noteId']), (ps, me, ctx, ext) => executeNoteDetail(ps, me, ctx, ext)),
	'notes/create': defineEndpoint({
		tags: ['notes'], requireCredential: true, prohibitMoved: true, limit: { duration: ms('1hour'), max: 300 },
		kind: 'write:notes', res: s.obj({ createdNote: s.ref('Note') }),
		errors: {
			noSuchRenoteTarget: err('NO_SUCH_RENOTE_TARGET', 'No such renote target.', 'b5c90186-4ab0-49c8-9bba-a1f76c282ba4'),
			cannotReRenote: err('CANNOT_RENOTE_TO_A_PURE_RENOTE', 'You can not Renote a pure Renote.', 'fd4cc33e-2a37-48dd-99cc-9b806eb2031a'),
			cannotRenoteDueToVisibility: err('CANNOT_RENOTE_DUE_TO_VISIBILITY', 'You can not Renote due to target visibility.', 'be9529e9-fe72-4de0-ae43-0b363c4938af'),
			noSuchReplyTarget: err('NO_SUCH_REPLY_TARGET', 'No such reply target.', '749ee0f6-d3da-459a-bf02-282e2da4292c'),
			cannotReplyToInvisibleNote: err('CANNOT_REPLY_TO_AN_INVISIBLE_NOTE', 'You cannot reply to an invisible Note.', 'b98980fa-3780-406c-a935-b6d0eeee10d1'),
			cannotReplyToPureRenote: err('CANNOT_REPLY_TO_A_PURE_RENOTE', 'You can not reply to a pure Renote.', '3ac74a84-8fd5-4bb0-870f-01804f82ce15'),
			cannotReplyToSpecifiedVisibilityNoteWithExtendedVisibility: err('CANNOT_REPLY_TO_SPECIFIED_VISIBILITY_NOTE_WITH_EXTENDED_VISIBILITY', 'You cannot reply to a specified visibility note with extended visibility.', 'ed940410-535c-4d5e-bfa3-af798671e93c'),
			cannotCreateAlreadyExpiredPoll: err('CANNOT_CREATE_ALREADY_EXPIRED_POLL', 'Poll is already expired.', '04da457d-b083-4055-9082-955525eda5a5'),
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', 'b1653923-5453-4edc-b786-7c4f39bb0bbb'),
			youHaveBeenBlocked: err('YOU_HAVE_BEEN_BLOCKED', 'You have been blocked by this user.', 'b390d7e1-8a5e-46ed-b625-06271cafd3d3'),
			noSuchFile: err('NO_SUCH_FILE', 'Some files are not found.', 'b6992544-63e7-67f0-fa7f-32444b1b5306'),
			cannotRenoteOutsideOfChannel: err('CANNOT_RENOTE_OUTSIDE_OF_CHANNEL', 'Cannot renote outside of channel.', '33510210-8452-094c-6227-4a6c05d99f00'),
			containsProhibitedWords: err('CONTAINS_PROHIBITED_WORDS', 'Cannot post because it contains prohibited words.', 'aa6e01d3-a85c-669d-758a-76aab43af334'),
			containsTooManyMentions: err('CONTAINS_TOO_MANY_MENTIONS', 'Cannot post because it exceeds the allowed number of mentions.', '4de0363a-3046-481b-9b0f-feff3e211025'),
		},
	}, p.obj({
		visibility: p.en(['public', 'home', 'followers', 'specified'], { default: 'public' }),
		visibleUserIds: p.arr(p.id(), { uniqueItems: true }), cw: p.strN({ minLength: 1, maxLength: 100 }), localOnly: p.bool({ default: false }),
		reactionAcceptance: p.enN([null, 'likeOnly', 'likeOnlyForRemote', 'nonSensitiveOnly', 'nonSensitiveOnlyForLocalLikeOnlyForRemote'], { default: null }),
		noExtractMentions: p.bool({ default: false }), noExtractHashtags: p.bool({ default: false }), noExtractEmojis: p.bool({ default: false }),
		replyId: p.idN(), renoteId: p.idN(), channelId: p.idN(), text: p.strN({ minLength: 1, maxLength: MAX_NOTE_TEXT_LENGTH }),
		fileIds: p.arr(p.id(), { uniqueItems: true, minItems: 1, maxItems: 16 }), mediaIds: p.arr(p.id(), { uniqueItems: true, minItems: 1, maxItems: 16 }),
		poll: { type: 'object', nullable: true, properties: { choices: p.arr(p.str({ minLength: 1, maxLength: 50 }), { uniqueItems: true, minItems: 2, maxItems: 10 }), multiple: p.bool(), expiresAt: p.intN(), expiredAfter: p.intN({ minimum: 1 }) }, required: ['choices'] },
	}, undefined, {
		if: { properties: { renoteId: { type: 'null' }, fileIds: { type: 'null' }, mediaIds: { type: 'null' }, poll: { type: 'null' } } },
		then: { properties: { text: { type: 'string', minLength: 1, maxLength: MAX_NOTE_TEXT_LENGTH, pattern: '[^\\s]+' } }, required: ['text'] },
	}), async (ps, me, ctx, ext) => {
		const errMap: Record<string, ApiErrorSpec> = {
			'689ee33f-f97c-479a-ac49-1b9f8140af99': ext.errors.containsProhibitedWords, '9f466dab-c856-48cd-9e65-ff90ff750580': ext.errors.containsTooManyMentions,
			'801c046c-5bf5-4234-ad2b-e78fc20a2ac7': ext.errors.noSuchFile, '53983c56-e163-45a6-942f-4ddc485d4290': ext.errors.noSuchRenoteTarget,
			'bde24c37-121f-4e7d-980d-cec52f599f02': ext.errors.cannotReRenote, '2b4fe776-4414-4a2d-ae39-f3418b8fd4d3': ext.errors.youHaveBeenBlocked,
			'90b9d6f0-893a-4fef-b0f1-e9a33989f71a': ext.errors.cannotRenoteDueToVisibility, '48d7a997-da5c-4716-b3c3-92db3f37bf7d': ext.errors.cannotRenoteDueToVisibility,
			'b060f9a6-8909-4080-9e0b-94d9fa6f6a77': ext.errors.noSuchChannel, '7e435f4a-780d-4cfc-a15a-42519bd6fb67': ext.errors.cannotRenoteOutsideOfChannel,
			'60142edb-1519-408e-926d-4f108d27bee0': ext.errors.noSuchReplyTarget, 'f089e4e2-c0e7-4f60-8a23-e5a6bf786b36': ext.errors.cannotReplyToPureRenote,
			'11cd37b3-a411-4f77-8633-c580ce6a8dce': ext.errors.cannotReplyToInvisibleNote, 'ced780a1-2012-4caf-bc7e-a95a291294cb': ext.errors.cannotReplyToSpecifiedVisibilityNoteWithExtendedVisibility,
			'b0df6025-f2e8-44b4-a26a-17ad99104612': ext.errors.youHaveBeenBlocked, '0c11c11e-0c8d-48e7-822c-76ccef660068': ext.errors.cannotCreateAlreadyExpiredPoll,
			'bfa3905b-25f5-4894-b430-da331a490e4b': ext.errors.noSuchChannel,
			[CHANNEL_FEDERATION_BLOCKED_ERROR_ID]: ext.errors.youHaveBeenBlocked,
			[CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID]: {
				message: 'Only public and home visibility are allowed in channels.',
				code: 'INVALID_CHANNEL_VISIBILITY',
				id: CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID,
				kind: 'client',
				httpStatusCode: 400,
			},
		};
		try {
			const note = await ctx.noteCreateService.fetchAndCreate(me, {
				createdAt: new Date(), fileIds: ps.fileIds ?? ps.mediaIds ?? [],
				poll: ps.poll ? { choices: ps.poll.choices, multiple: ps.poll.multiple ?? false, expiresAt: ps.poll.expiredAfter ? new Date(Date.now() + ps.poll.expiredAfter) : ps.poll.expiresAt ? new Date(ps.poll.expiresAt) : null } : null,
				text: ps.text ?? null, replyId: ps.replyId ?? null, renoteId: ps.renoteId ?? null, cw: ps.cw ?? null, localOnly: ps.localOnly,
				reactionAcceptance: ps.reactionAcceptance, visibility: ps.visibility, visibleUserIds: ps.visibleUserIds ?? [], channelId: ps.channelId ?? null,
				apMentions: ps.noExtractMentions ? [] : undefined, apHashtags: ps.noExtractHashtags ? [] : undefined, apEmojis: ps.noExtractEmojis ? [] : undefined,
			});
			return { createdNote: await ctx.noteEntityService.pack(note, me) };
		} catch (e) {
			if (e instanceof IdentifiableError && e.id in errMap) throw new ApiError(errMap[e.id]);
			throw e;
		}
	}),
	'notes/delete': defineEndpoint({
		tags: ['notes'], requireCredential: true, kind: 'write:notes', limit: { duration: ms('1hour'), max: 300, minInterval: ms('1sec') },
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '490be23f-8c1f-4796-819f-94cb4f9d1630'), accessDenied: err('ACCESS_DENIED', 'Access denied.', 'fe8d7103-0ea8-4ec3-814d-f8b401dc69e9') },
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		if (!await ctx.roleService.isModerator(me) && note.userId !== me.id) throw new ApiError(ext.errors.accessDenied);
		await ctx.noteDeleteService.delete(await ctx.usersRepository.findOneByOrFail({ id: note.userId }), note, false, me);
	}),
	'notes/replies': defineEndpoint({ tags: ['notes'], requireCredential: false, res: s.arr(s.ref('Note')) }, p.paged({ noteId: p.id() }, ['noteId']), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate).andWhere('note.replyId = :replyId', { replyId: ps.noteId })
			.innerJoinAndSelect('note.user', 'user').leftJoinAndSelect('note.reply', 'reply').leftJoinAndSelect('note.renote', 'renote').leftJoinAndSelect('reply.user', 'replyUser').leftJoinAndSelect('renote.user', 'renoteUser');
		ctx.queryService.generateVisibilityQuery(query, me);
		ctx.queryService.generateBaseNoteFilteringQuery(query, me);
		return await ctx.noteEntityService.packMany(await query.limit(ps.limit).getMany(), me);
	}),
	'notes/show': defineEndpoint({
		tags: ['notes'], requireCredential: false, res: s.ref('Note'),
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '24fcbfc6-2e37-42b6-8388-c29b3861a08d'),
			contentRestrictedByUser: err('CONTENT_RESTRICTED_BY_USER', 'Content restricted by user. Please sign in to view.', 'fbcc002d-37d9-4944-a6b0-d9e29f2d33ab'),
			contentRestrictedByServer: err('CONTENT_RESTRICTED_BY_SERVER', 'Content restricted by server settings. Please sign in to view.', '145f88d2-b03d-4087-8143-a78928883c4b'),
		},
	}, p.obj({ noteId: p.id(), withHistory: p.bool({ default: false }) }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote, true);
		if (isDirectMessageNote(note) && !canTokenReadDirectMessages(ext.token)) throw new ApiError(ext.errors.noSuchNote);
		if (me == null) {
			if (note.user!.requireSigninToViewContents) throw new ApiError(ext.errors.contentRestrictedByUser);
			if (ctx.serverSettings.ugcVisibilityForVisitor === 'none' || (ctx.serverSettings.ugcVisibilityForVisitor === 'local' && note.userHost != null)) throw new ApiError(ext.errors.contentRestrictedByServer);
		}
		const packed = await ctx.noteEntityService.pack(note, me, { detail: true, withHistory: ps.withHistory });
		const [sanitized] = await sanitizePackedNotesForViewer([packed], [note], me, ctx, ext.token);
		return sanitized;
	}),
	'notes/state': defineEndpoint({
		tags: ['notes'], requireCredential: true, kind: 'read:account',
		res: s.obj({ isFavorited: s.bool(), isMutedThread: s.bool(), myRenoteId: s.strON({ format: 'misskey:id' }) }),
		errors: { noSuchNote: { message: 'No such note.', code: 'NO_SUCH_NOTE', id: 'f4b8c3d1-7e29-4a15-9c6b-8e4a2d1f7c30', httpStatusCode: 404 } },
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await ctx.notesRepository.findOneBy({ id: ps.noteId });
		if (note == null) throw new ApiError(ext.errors.noSuchNote);
		const [favorite, threadMuting, myRenote] = await Promise.all([
			ctx.noteFavoritesRepository.count({ where: { userId: me.id, noteId: note.id }, take: 1 }),
			ctx.noteThreadMutingsRepository.count({ where: { userId: me.id, threadId: note.threadId ?? note.id }, take: 1 }),
			ctx.notesRepository.createQueryBuilder('renote').select('renote.id')
				.where('renote.userId = :userId', { userId: me.id }).andWhere('renote.renoteId = :noteId', { noteId: note.id })
				.andWhere('renote.replyId IS NULL').andWhere('renote.text IS NULL').andWhere('renote.cw IS NULL')
				.andWhere('renote.hasPoll = FALSE').andWhere('renote.fileIds = \'{}\'').orderBy('renote.id', 'DESC').limit(1).getOne(),
		]);
		return { isFavorited: favorite !== 0, isMutedThread: threadMuting !== 0, myRenoteId: myRenote?.id ?? null };
	}),
	'notes/states': defineEndpoint({
		tags: ['notes'], requireCredential: true, kind: 'read:account',
		res: s.rec(s.obj({ isFavorited: s.bool(), isMutedThread: s.bool(), myRenoteId: s.strON({ format: 'misskey:id' }) })),
	}, p.obj({ noteIds: p.arr(p.id(), { uniqueItems: true, minItems: 1, maxItems: 100 }) }, ['noteIds']), async (ps, me, ctx) => {
		const notes = await ctx.notesRepository.find({
			where: { id: In(ps.noteIds) },
			select: { id: true, threadId: true },
		});
		if (notes.length === 0) return {};
		const foundIds = notes.map(n => n.id);
		const threadIds = [...new Set(notes.map(n => n.threadId ?? n.id))];
		const [favorites, threadMutings, myRenotes] = await Promise.all([
			ctx.noteFavoritesRepository.find({ where: { userId: me.id, noteId: In(foundIds) }, select: { noteId: true } }),
			ctx.noteThreadMutingsRepository.find({ where: { userId: me.id, threadId: In(threadIds) }, select: { threadId: true } }),
			ctx.notesRepository.createQueryBuilder('renote')
				.select('DISTINCT ON (renote.renoteId) renote.renoteId', 'renoteId')
				.addSelect('renote.id', 'id')
				.where('renote.userId = :userId', { userId: me.id })
				.andWhere('renote.renoteId IN (:...noteIds)', { noteIds: foundIds })
				.andWhere('renote.replyId IS NULL')
				.andWhere('renote.text IS NULL')
				.andWhere('renote.cw IS NULL')
				.andWhere('renote.hasPoll = FALSE')
				.andWhere('renote.fileIds = \'{}\'')
				.orderBy('renote.renoteId', 'ASC')
				.addOrderBy('renote.id', 'DESC')
				.getRawMany<{ renoteId: string; id: string }>(),
		]);
		const favSet = new Set(favorites.map(f => f.noteId));
		const mutedSet = new Set(threadMutings.map(m => m.threadId));
		const renoteMap = new Map(myRenotes.map(r => [r.renoteId, r.id]));
		const result: Record<string, { isFavorited: boolean; isMutedThread: boolean; myRenoteId: string | null }> = {};
		for (const note of notes) {
			result[note.id] = {
				isFavorited: favSet.has(note.id),
				isMutedThread: mutedSet.has(note.threadId ?? note.id),
				myRenoteId: renoteMap.get(note.id) ?? null,
			};
		}
		return result;
	}),
	'notes/update': defineEndpoint({
		tags: ['notes'], requireCredential: true, requiredRolePolicy: 'canEditNote', prohibitMoved: true, kind: 'write:notes',
		limit: { duration: ms('1hour'), max: 10, minInterval: ms('1sec') }, res: s.obj({ updatedNote: s.ref('Note') }),
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'a6584e14-6e01-4ad3-b566-851e7bf0d474'),
			noSuchFile: err('NO_SUCH_FILE', 'Some files are not found.', 'fe168dbf-8ce6-4451-8325-979f385d4142'),
			accessDenied: { message: 'Access denied.', code: 'ACCESS_DENIED', id: '5c1f8a92-4e7b-4b3e-9a2d-7e8c1b4f6a30', kind: 'client', httpStatusCode: 403 },
			restrictedByRole: { message: 'This feature is restricted by your role.', code: 'RESTRICTED_BY_ROLE', id: '3e9a2c71-8d4f-4a6b-b5c2-9f1e4d7a8b20', kind: 'client', httpStatusCode: 403 },
			historyLimitExceeded: { message: 'Note edit history limit exceeded.', code: 'NOTE_HISTORY_LIMIT_EXCEEDED', id: '8a2c5b6f-8e2b-4f1d-a5d9-f2b96c5b0d34', kind: 'client', httpStatusCode: 422 },
			containsProhibitedWords: err('CONTAINS_PROHIBITED_WORDS', 'Cannot update because it contains prohibited words.', 'b2f1c6a4-7d3e-4e8b-9c5a-1f6d2e8a4b70'),
			containsSensitiveWords: err('CONTAINS_SENSITIVE_WORDS', 'Cannot add sensitive words to a public note.', 'c4e7a2b9-1f5d-4a3c-8e6b-2d9f7a1c5e38'),
			noContent: { message: 'A note must have text, files, or a poll.', code: 'NO_CONTENT', id: '0bee35b5-4dfa-4a0b-a9b7-34d69c4938e1', kind: 'client', httpStatusCode: 400 },
			cannotEditRenote: { message: 'Cannot edit a pure renote.', code: 'CANNOT_EDIT_RENOTE', id: 'a1b94f1c-4d23-4b88-9c10-2c3f6a7d8e11', kind: 'client', httpStatusCode: 400 },
			cannotChangeVisibility: { message: 'Note visibility can only be narrowed.', code: 'CANNOT_CHANGE_VISIBILITY', id: 'e7a14c29-9b3d-4f6a-8c5e-1d2f3a4b5c6d', kind: 'client', httpStatusCode: 400 },
			cannotEditPoll: { message: 'Cannot add or remove a poll when editing a note.', code: 'CANNOT_EDIT_POLL', id: 'f2c63d84-7a1e-4b9c-8e3f-5a1b9c2d4e6f', kind: 'client', httpStatusCode: 400 },
			cannotCreateAlreadyExpiredPoll: err('CANNOT_CREATE_ALREADY_EXPIRED_POLL', 'Poll is already expired.', '9b4e7c12-6d3a-4f8b-a2e5-7c1d9f3a8b46'),
			tooManyMentions: { message: 'Too many mentions.', code: 'TOO_MANY_MENTIONS', id: 'b7e34a90-2e12-4a61-8f5d-9b0c1d2e3f44', kind: 'client', httpStatusCode: 400 },
		},
	}, p.obj({
		noteId: p.id(), text: p.strN({ minLength: 1, maxLength: MAX_NOTE_TEXT_LENGTH }),
		fileIds: p.arr(p.id(), { uniqueItems: true, minItems: 0, maxItems: MAX_NOTE_FILES }), mediaIds: p.arr(p.id(), { uniqueItems: true, minItems: 0, maxItems: MAX_NOTE_FILES }),
		cw: p.strN({ minLength: 1, maxLength: 100 }),
		visibility: p.en(['public', 'home', 'followers']),
		poll: {
			type: 'object',
			nullable: true,
			properties: {
				choices: p.arr(p.str({ minLength: 1, maxLength: 50, pattern: '[^\\s]+' }), { uniqueItems: true, minItems: 2, maxItems: 10 }),
				multiple: p.bool(),
				expiresAt: p.intN(),
				expiredAfter: p.intN({ minimum: 1 }),
			},
			required: ['choices'],
		},
		fileComments: p.arr(p.obj({ fileId: p.id(), comment: p.strN({ maxLength: 512 }) }, ['fileId', 'comment']), { minItems: 0, maxItems: MAX_NOTE_FILES }),
		fileSensitives: p.arr(p.obj({ fileId: p.id(), isSensitive: p.bool() }, ['fileId', 'isSensitive']), { minItems: 0, maxItems: MAX_NOTE_FILES }),
	}, ['noteId', 'text', 'cw']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		if (note.userId !== me.id) throw new ApiError(ext.errors.noSuchNote);
		if (isRenote(note) && !isQuote(note)) throw new ApiError(ext.errors.cannotEditRenote);
		if (ps.visibility !== undefined && !canNarrowLocalNoteVisibility(note.visibility, ps.visibility, note.channelId)) {
			throw new ApiError(ext.errors.cannotChangeVisibility);
		}
		if (ps.poll !== undefined && ((ps.poll === null && note.hasPoll) || (ps.poll !== null && !note.hasPoll))) {
			throw new ApiError(ext.errors.cannotEditPoll);
		}
		let resolvedPoll: { choices: string[]; multiple: boolean; expiresAt: Date | null } | undefined;
		let pollChanged = false;
		const now = new Date();
		if (ps.poll != null) {
			if (
				ps.poll.choices.length < 2
				|| ps.poll.choices.length > 10
				|| ps.poll.choices.some(choice => choice.trim().length === 0 || choice.length > 50)
				|| new Set(ps.poll.choices).size !== ps.poll.choices.length
			) {
				throw new ApiError(ext.errors.cannotEditPoll);
			}
			const existingPoll = await ctx.pollsRepository.findOneBy({ noteId: note.id });
			if (existingPoll == null) throw new ApiError(ext.errors.cannotEditPoll);
			const nextMultiple = ps.poll.multiple ?? existingPoll.multiple;
			const nextExpiresAt = ps.poll.expiredAfter != null
				? new Date(now.getTime() + ps.poll.expiredAfter)
				: ps.poll.expiresAt != null
					? new Date(ps.poll.expiresAt)
					: null;
			const choicesChanged = existingPoll.choices.length !== ps.poll.choices.length
				|| existingPoll.choices.some((choice, idx) => choice !== ps.poll!.choices[idx]);
			const multipleChanged = existingPoll.multiple !== nextMultiple;
			const expiresAtChanged = (existingPoll.expiresAt?.getTime() ?? null) !== (nextExpiresAt?.getTime() ?? null);
			pollChanged = choicesChanged || multipleChanged || expiresAtChanged;
			if (pollChanged) {
				if (nextExpiresAt != null && nextExpiresAt.getTime() <= now.getTime()) {
					throw new ApiError(ext.errors.cannotCreateAlreadyExpiredPoll);
				}
				resolvedPoll = {
					choices: ps.poll.choices,
					multiple: nextMultiple,
					expiresAt: nextExpiresAt,
				};
			}
		}
		let files: MiDriveFile[] | undefined;
		const fileIds = ps.fileIds ?? ps.mediaIds ?? null;
		if (fileIds != null) {
			files = fileIds.length === 0 ? [] : await ctx.driveFilesRepository.createQueryBuilder('file')
				.where('file.userId = :userId AND file.id IN (:...fileIds)', { userId: me.id, fileIds }).orderBy('array_position(ARRAY[:...fileIds], "id"::text)').setParameters({ fileIds }).getMany();
			if (files.length !== fileIds.length) throw new ApiError(ext.errors.noSuchFile);
		}
		const normalizedText = ps.text?.trim() ? ps.text.trim() : null;
		const normalizedCw = ps.cw != null && ps.cw.length > 0 ? ps.cw : null;
		const finalFileIds = fileIds ?? note.fileIds;
		if (normalizedText == null && finalFileIds.length === 0 && !note.hasPoll) throw new ApiError(ext.errors.noContent);

		let changedFileComments: Array<{ fileId: MiDriveFile['id']; comment: string | null }> = [];
		let changedFileSensitives: Array<{ fileId: MiDriveFile['id']; isSensitive: boolean }> = [];
		const hasFileComments = ps.fileComments != null && ps.fileComments.length > 0;
		const hasFileSensitives = ps.fileSensitives != null && ps.fileSensitives.length > 0;
		if (hasFileComments || hasFileSensitives) {
			const commentFileIds = ps.fileComments?.map(e => e.fileId) ?? [];
			const sensitiveFileIds = ps.fileSensitives?.map(e => e.fileId) ?? [];
			if (new Set(commentFileIds).size !== commentFileIds.length || commentFileIds.some(id => !finalFileIds.includes(id))) throw new ApiError(ext.errors.noSuchFile);
			if (new Set(sensitiveFileIds).size !== sensitiveFileIds.length || sensitiveFileIds.some(id => !finalFileIds.includes(id))) throw new ApiError(ext.errors.noSuchFile);
			const metaFileIds = [...new Set([...commentFileIds, ...sensitiveFileIds])];
			const targetFiles = files ?? await ctx.driveFilesRepository.createQueryBuilder('file').where('file.userId = :userId AND file.id IN (:...metaFileIds)', { userId: me.id, metaFileIds }).getMany();
			const fileById = new Map(targetFiles.map(f => [f.id, f]));
			if (metaFileIds.some(id => !fileById.has(id))) throw new ApiError(ext.errors.noSuchFile);
			if (hasFileComments) {
				changedFileComments = ps.fileComments!.map(e => ({ fileId: e.fileId, comment: e.comment != null && e.comment.length > 0 ? e.comment : null })).filter(e => (fileById.get(e.fileId)!.comment ?? null) !== e.comment);
			}
			if (hasFileSensitives) {
				changedFileSensitives = ps.fileSensitives!.filter(e => Boolean(fileById.get(e.fileId)!.isSensitive) !== e.isSensitive);
				if (changedFileSensitives.length > 0) {
					if (ext.token != null && !ext.token.permission?.includes('write:drive')) {
						throw new ApiError(ext.errors.accessDenied);
					}
					if (changedFileSensitives.some(e => !e.isSensitive) && (await ctx.roleService.getUserPolicies(me.id)).alwaysMarkNsfw) {
						throw new ApiError(ext.errors.restrictedByRole);
					}
				}
			}
		}
		const visibilityChanged = ps.visibility !== undefined && ps.visibility !== note.visibility;
		if (note.text === normalizedText && note.cw === normalizedCw && note.fileIds.length === finalFileIds.length && note.fileIds.every((id, idx) => id === finalFileIds[idx]) && changedFileComments.length === 0 && changedFileSensitives.length === 0 && !visibilityChanged && !pollChanged) {
			return { updatedNote: await ctx.noteEntityService.pack(note, me) };
		}
		const updatedNote = await catchIds(ctx.noteUpdateService.update(await ctx.usersRepository.findOneByOrFail({ id: note.userId }), note, {
			text: normalizedText, cw: normalizedCw, updatedAt: now, files,
			...(visibilityChanged ? { visibility: ps.visibility } : {}),
			...(resolvedPoll != null ? { poll: resolvedPoll } : {}),
			...(changedFileComments.length > 0 ? { fileComments: changedFileComments } : {}),
			...(changedFileSensitives.length > 0 ? { fileSensitives: changedFileSensitives } : {}),
		}, false, me), {
			[NOTE_HISTORY_LIMIT_ERROR_ID]: ext.errors.historyLimitExceeded, [NOTE_PROHIBITED_WORDS_ERROR_ID]: ext.errors.containsProhibitedWords,
			[NOTE_SENSITIVE_WORDS_ERROR_ID]: ext.errors.containsSensitiveWords, [NOTE_NOT_FOUND_ERROR_ID]: ext.errors.noSuchNote,
			[NOTE_NO_CONTENT_ERROR_ID]: ext.errors.noContent, [NOTE_CANNOT_EDIT_RENOTE_ERROR_ID]: ext.errors.cannotEditRenote,
			[NOTE_TOO_MANY_MENTIONS_ERROR_ID]: ext.errors.tooManyMentions, [NOTE_FILE_NOT_FOUND_ERROR_ID]: ext.errors.noSuchFile,
			[NOTE_RESTRICTED_BY_ROLE_ERROR_ID]: ext.errors.restrictedByRole,
			[NOTE_CANNOT_CHANGE_VISIBILITY_ERROR_ID]: ext.errors.cannotChangeVisibility,
			[NOTE_CANNOT_EDIT_POLL_ERROR_ID]: ext.errors.cannotEditPoll,
			[NOTE_POLL_ALREADY_EXPIRED_ERROR_ID]: ext.errors.cannotCreateAlreadyExpiredPoll,
		});
		return { updatedNote: await ctx.noteEntityService.pack(updatedNote, me) };
	}),
};
