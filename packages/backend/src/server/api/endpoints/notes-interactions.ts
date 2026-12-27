/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Brackets, In } from 'typeorm';
import { MAX_NOTE_TEXT_LENGTH } from '@/const.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID } from '@/core/ChannelFederationService.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { type ApiErrorSpec, catchIds, getNoteOr } from '@/server/api/endpoint-helpers.js';
import type { MiNoteDraft } from '@/models/_.js';

const baseDraftErrors = (errors: Record<string, ApiErrorSpec>) => ({
	'04da457d-b083-4055-9082-955525eda5a5': errors.cannotCreateAlreadyExpiredPoll,
	'b6992544-63e7-67f0-fa7f-32444b1b5306': errors.noSuchFile,
	'075ca298-e6e7-485a-b570-51a128bb5168': errors.youHaveBeenBlocked,
	'81eb8188-aea1-4e35-9a8f-3334a3be9855': errors.cannotRenoteDueToVisibility,
	'6815399a-6f13-4069-b60d-ed5156249d12': errors.noSuchChannel,
	'ed1952ac-2d26-4957-8b30-2deda76bedf7': errors.cannotRenoteToExternal,
	'e6c10b57-2c09-4da3-bd4d-eda05d51d140': errors.cannotReplyToPureRenote,
	'593c323c-6b6a-4501-a25c-2f36bd2a93d6': errors.cannotReplyToInvisibleNote,
	'215dbc76-336c-4d2a-9605-95766ba7dab0': errors.cannotReplyToSpecifiedVisibilityNoteWithExtendedVisibility,
	'33510210-8452-094c-6227-4a6c05d99f00': errors.cannotRenoteOutsideOfChannel,
	'aa6e01d3-a85c-669d-758a-76aab43af334': errors.containsProhibitedWords,
	'4de0363a-3046-481b-9b0f-feff3e211025': errors.containsTooManyMentions,
	'94a89a43-3591-400a-9c17-dd166e71fdfa': errors.scheduledAtRequired,
	'b34d0c1b-996f-4e34-a428-c636d98df457': errors.scheduledAtMustBeInFuture,
	[CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID]: {
		message: 'Channel notes only support public or home visibility.',
		code: 'INVALID_CHANNEL_VISIBILITY',
		id: CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID,
		httpStatusCode: 400,
	},
});

async function runDraftOp<T>(op: Promise<T>, map: Record<string, ApiErrorSpec>): Promise<T> {
	try { return await op; } catch (e) {
		if (e instanceof IdentifiableError && e.id in map) throw new ApiError(map[e.id]);
		throw e;
	}
}

export const notesInteractionsEndpoints = {
	'notes/clips': defineEndpoint({
		tags: ['clips', 'notes'], requireCredential: false, res: s.arr(s.ref('Clip')),
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '47db1a1c-b0af-458d-8fb4-986e4efafe1e') },
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		const clipNotes = await ctx.clipNotesRepository.findBy({ noteId: note.id });
		return await ctx.clipEntityService.packMany(await ctx.clipsRepository.findBy({ id: In(clipNotes.map(x => x.clipId)), isPublic: true }), me);
	}),
	'notes/drafts/count': defineEndpoint({
		tags: ['notes', 'drafts'], requireCredential: true, prohibitMoved: true, kind: 'read:account',
		res: s.num({ description: 'The number of drafts' }), errors: {},
	}, p.obj({}, []), (_ps, me, ctx) => ctx.noteDraftsRepository.createQueryBuilder('drafts').where('drafts.userId = :meId', { meId: me.id }).getCount()),
	'notes/drafts/create': defineEndpoint({
		tags: ['notes', 'drafts'], requireCredential: true, prohibitMoved: true, kind: 'write:notes',
		res: s.obj({ createdDraft: s.ref('NoteDraft') }),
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
			tooManyDrafts: err('TOO_MANY_DRAFTS', 'You cannot create drafts any more.', '9ee33bbe-fde3-4c71-9b51-e50492c6b9c8'),
			tooManyScheduledNotes: err('TOO_MANY_SCHEDULED_NOTES', 'You cannot create scheduled notes any more.', '22ae69eb-09e3-4541-a850-773cfa45e693'),
			cannotRenoteToExternal: err('CANNOT_RENOTE_TO_EXTERNAL', 'Cannot Renote to External.', 'ed1952ac-2d26-4957-8b30-2deda76bedf7'),
			scheduledAtRequired: err('SCHEDULED_AT_REQUIRED', 'scheduledAt is required when isActuallyScheduled is true.', '15e28a55-e74c-4d65-89b7-8880cdaaa87d'),
			scheduledAtMustBeInFuture: err('SCHEDULED_AT_MUST_BE_IN_FUTURE', 'scheduledAt must be in the future.', 'e4bed6c9-017e-4934-aed0-01c22cc60ec1'),
		},
		limit: { duration: ms('1hour'), max: 300 },
	}, p.obj({
		visibility: p.en(['public', 'home', 'followers', 'specified'], { default: 'public' }),
		visibleUserIds: p.arr(p.id(), { uniqueItems: true }),
		cw: p.strN({ minLength: 1, maxLength: 100 }),
		hashtag: p.strN({ maxLength: 200 }),
		localOnly: p.bool({ default: false }),
		reactionAcceptance: p.enN([null, 'likeOnly', 'likeOnlyForRemote', 'nonSensitiveOnly', 'nonSensitiveOnlyForLocalLikeOnlyForRemote'], { default: null }),
		replyId: p.idN(), renoteId: p.idN(), channelId: p.idN(),
		text: p.strN({ minLength: 0, maxLength: MAX_NOTE_TEXT_LENGTH }),
		fileIds: p.arr(p.id(), { uniqueItems: true, minItems: 0, maxItems: 16 }),
		poll: { type: 'object', nullable: true, properties: { choices: p.arr(p.str({ minLength: 1, maxLength: 50 }), { uniqueItems: true, minItems: 0, maxItems: 10 }), multiple: p.bool(), expiresAt: p.intN(), expiredAfter: p.intN({ minimum: 1 }) }, required: ['choices'] },
		scheduledAt: p.intN(), isActuallyScheduled: p.bool({ default: false }),
	}, []), async (ps, me, ctx, ext) => {
		const draft = await runDraftOp(ctx.noteDraftService.create(me, {
			fileIds: ps.fileIds ?? [], hasPoll: ps.poll != null, pollChoices: ps.poll?.choices ?? [], pollMultiple: ps.poll?.multiple ?? false,
			pollExpiresAt: ps.poll?.expiresAt ? new Date(ps.poll.expiresAt) : null, pollExpiredAfter: ps.poll?.expiredAfter ?? null,
			text: ps.text ?? null, replyId: ps.replyId ?? null, renoteId: ps.renoteId ?? null, cw: ps.cw ?? null, hashtag: ps.hashtag ?? null,
			localOnly: ps.localOnly, reactionAcceptance: ps.reactionAcceptance, visibility: ps.visibility, visibleUserIds: ps.visibleUserIds ?? [],
			channelId: ps.channelId ?? null, scheduledAt: ps.scheduledAt ? new Date(ps.scheduledAt) : null, isActuallyScheduled: ps.isActuallyScheduled,
		}), {
			...baseDraftErrors(ext.errors),
			'9ee33bbe-fde3-4c71-9b51-e50492c6b9c8': ext.errors.tooManyDrafts,
			'64929870-2540-4d11-af41-3b484d78c956': ext.errors.noSuchRenoteTarget,
			'76cc5583-5a14-4ad3-8717-0298507e32db': ext.errors.cannotReRenote,
			'c4721841-22fc-4bb7-ad3d-897ef1d375b5': ext.errors.noSuchReplyTarget,
			'c3275f19-4558-4c59-83e1-4f684b5fab66': ext.errors.tooManyScheduledNotes,
		});
		return { createdDraft: await ctx.noteDraftEntityService.pack(draft, me) };
	}),
	'notes/drafts/delete': defineEndpoint({
		tags: ['notes', 'drafts'], requireCredential: true, prohibitMoved: true, kind: 'write:notes',
		errors: {
			noSuchNoteDraft: err('NO_SUCH_NOTE_DRAFT', 'No such note draft.', '49cd6b9d-848e-41ee-b0b9-adaca711a6b1'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '56f35758-7dd5-468b-8439-5d6fb8ec9b8e'),
		},
	}, p.obj({ draftId: { type: 'string', nullable: false, format: 'misskey:id' } }, ['draftId']), async (ps, me, ctx, ext) => {
		const draft = await ctx.noteDraftService.get(me, ps.draftId);
		if (draft == null) throw new ApiError(ext.errors.noSuchNoteDraft);
		if (draft.userId !== me.id) throw new ApiError(ext.errors.accessDenied);
		await ctx.noteDraftService.delete(me, draft.id);
	}),
	'notes/drafts/list': defineEndpoint({
		tags: ['notes', 'drafts'], requireCredential: true, prohibitMoved: true, kind: 'read:account',
		res: s.arr(s.ref('NoteDraft')), errors: {},
	}, p.paged({ scheduled: p.boolN() }, [], 30), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery<MiNoteDraft>(ctx.noteDraftsRepository.createQueryBuilder('drafts'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('drafts.userId = :meId', { meId: me.id });
		if (ps.scheduled === true) query.andWhere('drafts.isActuallyScheduled = true');
		else if (ps.scheduled === false) query.andWhere('drafts.isActuallyScheduled = false');
		return await ctx.noteDraftEntityService.packMany(await query.limit(ps.limit).getMany(), me);
	}),
	'notes/drafts/update': defineEndpoint({
		tags: ['notes', 'drafts'], requireCredential: true, prohibitMoved: true, kind: 'write:notes',
		res: s.obj({ updatedDraft: s.ref('NoteDraft') }),
		errors: {
			noSuchRenoteTarget: err('NO_SUCH_RENOTE_TARGET', 'No such renote target.', 'b5c90186-4ab0-49c8-9bba-a1f76c282ba4'),
			cannotReRenote: err('CANNOT_RENOTE_TO_A_PURE_RENOTE', 'You can not Renote a pure Renote.', 'fd4cc33e-2a37-48dd-99cc-9b806eb2031a'),
			cannotRenoteDueToVisibility: err('CANNOT_RENOTE_DUE_TO_VISIBILITY', 'You can not Renote due to target visibility.', 'be9529e9-fe72-4de0-ae43-0b363c4938af'),
			noSuchReplyTarget: err('NO_SUCH_REPLY_TARGET', 'No such reply target.', '749ee0f6-d3da-459a-bf02-282e2da4292c'),
			cannotReplyToInvisibleNote: err('CANNOT_REPLY_TO_AN_INVISIBLE_NOTE', 'You cannot reply to an invisible Note.', 'b98980fa-3780-406c-a935-b6d0eeee10d1'),
			cannotReplyToPureRenote: err('CANNOT_REPLY_TO_A_PURE_RENOTE', 'You can not reply to a pure Renote.', '3ac74a84-8fd5-4bb0-870f-01804f82ce15'),
			cannotReplyToSpecifiedNoteWithExtendedVisibility: err('CANNOT_REPLY_TO_SPECIFIED_NOTE_WITH_EXTENDED_VISIBILITY', 'You cannot reply to a specified visibility note with extended visibility.', 'ed940410-535c-4d5e-bfa3-af798671e93c'),
			cannotCreateAlreadyExpiredPoll: err('CANNOT_CREATE_ALREADY_EXPIRED_POLL', 'Poll is already expired.', '04da457d-b083-4055-9082-955525eda5a5'),
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', 'b1653923-5453-4edc-b786-7c4f39bb0bbb'),
			youHaveBeenBlocked: err('YOU_HAVE_BEEN_BLOCKED', 'You have been blocked by this user.', 'b390d7e1-8a5e-46ed-b625-06271cafd3d3'),
			noSuchFile: err('NO_SUCH_FILE', 'Some files are not found.', 'b6992544-63e7-67f0-fa7f-32444b1b5306'),
			cannotRenoteOutsideOfChannel: err('CANNOT_RENOTE_OUTSIDE_OF_CHANNEL', 'Cannot renote outside of channel.', '33510210-8452-094c-6227-4a6c05d99f00'),
			containsProhibitedWords: err('CONTAINS_PROHIBITED_WORDS', 'Cannot post because it contains prohibited words.', 'aa6e01d3-a85c-669d-758a-76aab43af334'),
			containsTooManyMentions: err('CONTAINS_TOO_MANY_MENTIONS', 'Cannot post because it exceeds the allowed number of mentions.', '4de0363a-3046-481b-9b0f-feff3e211025'),
			noSuchNoteDraft: err('NO_SUCH_NOTE_DRAFT', 'No such note draft.', '49cd6b9d-848e-41ee-b0b9-adaca711a6b1'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '56f35758-7dd5-468b-8439-5d6fb8ec9b8e'),
			noSuchRenote: err('NO_SUCH_RENOTE', 'No such renote.', '64929870-2540-4d11-af41-3b484d78c956'),
			cannotRenote: err('CANNOT_RENOTE', 'Cannot renote.', '76cc5583-5a14-4ad3-8717-0298507e32db'),
			cannotRenoteToExternal: err('CANNOT_RENOTE_TO_EXTERNAL', 'Cannot Renote to External.', 'ed1952ac-2d26-4957-8b30-2deda76bedf7'),
			noSuchReply: err('NO_SUCH_REPLY', 'No such reply.', 'c4721841-22fc-4bb7-ad3d-897ef1d375b5'),
			cannotReplyToSpecifiedVisibilityNoteWithExtendedVisibility: err('CANNOT_REPLY_TO_SPECIFIED_VISIBILITY_NOTE_WITH_EXTENDED_VISIBILITY', 'You cannot reply to a specified visibility note with extended visibility.', '215dbc76-336c-4d2a-9605-95766ba7dab0'),
			tooManyScheduledNotes: err('TOO_MANY_SCHEDULED_NOTES', 'You cannot create scheduled notes any more.', '02f5df79-08ae-4a33-8524-f1503c8f6212'),
			scheduledAtRequired: err('SCHEDULED_AT_REQUIRED', 'scheduledAt is required when isActuallyScheduled is true.', 'fe9737d5-cc41-498c-af9d-149207307530'),
			scheduledAtMustBeInFuture: err('SCHEDULED_AT_MUST_BE_IN_FUTURE', 'scheduledAt must be in the future.', 'ed1a6673-d0d1-4364-aaae-9bf3f139cbc5'),
		},
		limit: { duration: ms('1hour'), max: 300 },
	}, p.obj({
		draftId: { type: 'string', nullable: false, format: 'misskey:id' },
		visibility: p.en(['public', 'home', 'followers', 'specified']),
		visibleUserIds: p.arr(p.id(), { uniqueItems: true }),
		cw: p.strN({ minLength: 1, maxLength: 100 }),
		hashtag: p.strN({ maxLength: 200 }),
		localOnly: p.bool(),
		reactionAcceptance: p.enN([null, 'likeOnly', 'likeOnlyForRemote', 'nonSensitiveOnly', 'nonSensitiveOnlyForLocalLikeOnlyForRemote']),
		replyId: p.idN(), renoteId: p.idN(), channelId: p.idN(),
		text: p.strN({ minLength: 0, maxLength: MAX_NOTE_TEXT_LENGTH }),
		fileIds: p.arr(p.id(), { uniqueItems: true, minItems: 0, maxItems: 16 }),
		poll: { type: 'object', nullable: true, properties: { choices: p.arr(p.str({ minLength: 1, maxLength: 50 }), { uniqueItems: true, minItems: 0, maxItems: 10 }), multiple: p.bool(), expiresAt: p.intN(), expiredAfter: p.intN({ minimum: 1 }) }, required: ['choices'] },
		scheduledAt: p.intN(), isActuallyScheduled: p.bool(),
	}, ['draftId']), async (ps, me, ctx, ext) => {
		const draft = await runDraftOp(ctx.noteDraftService.update(me, ps.draftId, {
			fileIds: ps.fileIds, pollChoices: ps.poll?.choices, pollMultiple: ps.poll?.multiple,
			pollExpiresAt: ps.poll?.expiresAt ? new Date(ps.poll.expiresAt) : null, pollExpiredAfter: ps.poll?.expiredAfter,
			text: ps.text, replyId: ps.replyId, renoteId: ps.renoteId, cw: ps.cw, hashtag: ps.hashtag,
			localOnly: ps.localOnly, reactionAcceptance: ps.reactionAcceptance, visibility: ps.visibility,
			visibleUserIds: ps.visibleUserIds, channelId: ps.channelId,
			scheduledAt: ps.scheduledAt ? new Date(ps.scheduledAt) : null, isActuallyScheduled: ps.isActuallyScheduled,
		}), {
			...baseDraftErrors(ext.errors),
			'49cd6b9d-848e-41ee-b0b9-adaca711a6b1': ext.errors.noSuchNoteDraft,
			'64929870-2540-4d11-af41-3b484d78c956': ext.errors.noSuchRenote,
			'76cc5583-5a14-4ad3-8717-0298507e32db': ext.errors.cannotRenote,
			'c4721841-22fc-4bb7-ad3d-897ef1d375b5': ext.errors.noSuchReply,
			'215dbc76-336c-4d2a-9605-95766ba7dab0': ext.errors.cannotReplyToSpecifiedNoteWithExtendedVisibility,
			'b5c90186-4ab0-49c8-9bba-a1f76c282ba4': ext.errors.noSuchRenoteTarget,
			'fd4cc33e-2a37-48dd-99cc-9b806eb2031a': ext.errors.cannotReRenote,
			'749ee0f6-d3da-459a-bf02-282e2da4292c': ext.errors.noSuchReplyTarget,
			'bacdf856-5c51-4159-b88a-804fa5103be5': ext.errors.tooManyScheduledNotes,
		});
		return { updatedDraft: await ctx.noteDraftEntityService.pack(draft, me) };
	}),
	'notes/favorites/create': defineEndpoint({
		tags: ['notes', 'favorites'], requireCredential: true, prohibitMoved: true, kind: 'write:favorites',
		limit: { duration: ms('1hour'), max: 20 },
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '6dd26674-e060-4816-909a-45ba3f4da458'),
			alreadyFavorited: err('ALREADY_FAVORITED', 'The note has already been marked as a favorite.', 'a402c12b-34dd-41d2-97d8-4d2ffd96a1a6'),
		},
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		if (!await ctx.noteEntityService.isVisibleForMe(note, me.id)) throw new ApiError(ext.errors.noSuchNote);
		if (await ctx.noteFavoritesRepository.exists({ where: { noteId: note.id, userId: me.id } })) throw new ApiError(ext.errors.alreadyFavorited);
		await ctx.noteFavoritesRepository.insert({ id: ctx.idService.gen(), noteId: note.id, userId: me.id });
		if (note.userHost == null && note.userId !== me.id) ctx.achievementService.create(note.userId, 'myNoteFavorited1');
	}),
	'notes/favorites/delete': defineEndpoint({
		tags: ['notes', 'favorites'], requireCredential: true, kind: 'write:favorites',
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '80848a2c-398f-4343-baa9-df1d57696c56'),
			notFavorited: err('NOT_FAVORITED', 'You have not marked that note a favorite.', 'b625fc69-635e-45e9-86f4-dbefbef35af5'),
		},
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		const exist = await ctx.noteFavoritesRepository.findOneBy({ noteId: note.id, userId: me.id });
		if (exist == null) throw new ApiError(ext.errors.notFavorited);
		await ctx.noteFavoritesRepository.delete(exist.id);
	}),
	'notes/polls/recommendation': defineEndpoint({
		tags: ['notes'], requireCredential: true, kind: 'read:account', res: s.arr(s.ref('Note')),
	}, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }), offset: p.int({ default: 0 }), excludeChannels: p.bool({ default: false }) }, []), async (ps, me, ctx) => {
		const query = ctx.pollsRepository.createQueryBuilder('poll')
			.where('poll.userHost IS NULL').andWhere('poll.userId != :meId', { meId: me.id }).andWhere('poll.noteVisibility = \'public\'')
			.andWhere(new Brackets(qb => { qb.where('poll.expiresAt IS NULL').orWhere('poll.expiresAt > :now', { now: new Date() }); }));
		const votedQuery = ctx.pollVotesRepository.createQueryBuilder('vote').select('vote.noteId').where('vote.userId = :meId', { meId: me.id });
		const mutingQuery = ctx.mutingsRepository.createQueryBuilder('muting').select('muting.muteeId').where('muting.muterId = :muterId', { muterId: me.id });
		query.andWhere(`poll.noteId NOT IN (${votedQuery.getQuery()})`).setParameters(votedQuery.getParameters())
			.andWhere(`poll.userId NOT IN (${mutingQuery.getQuery()})`).setParameters(mutingQuery.getParameters());
		if (ps.excludeChannels) query.andWhere('poll.channelId IS NULL');
		const polls = await query.orderBy('poll.noteId', 'DESC').limit(ps.limit).offset(ps.offset).getMany();
		if (polls.length === 0) return [];
		const notes = await ctx.notesRepository.find({ where: { id: In(polls.map(poll => poll.noteId)) }, order: { id: 'DESC' } });
		return await ctx.noteEntityService.packMany(notes, me, { detail: true, polls });
	}),
	'notes/polls/vote': defineEndpoint({
		tags: ['notes'], requireCredential: true, prohibitMoved: true, kind: 'write:votes',
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'ecafbd2e-c283-4d6d-aecb-1a0a33b75396'),
			noPoll: err('NO_POLL', 'The note does not attach a poll.', '5f979967-52d9-4314-a911-1c673727f92f'),
			invalidChoice: err('INVALID_CHOICE', 'Choice ID is invalid.', 'e0cc9a04-f2e8-41e4-a5f1-4127293260cc'),
			alreadyVoted: err('ALREADY_VOTED', 'You have already voted.', '0963fc77-efac-419b-9424-b391608dc6d8'),
			alreadyExpired: err('ALREADY_EXPIRED', 'The poll is already expired.', '1022a357-b085-4054-9083-8f8de358337e'),
			youHaveBeenBlocked: err('YOU_HAVE_BEEN_BLOCKED', 'You cannot vote this poll because you have been blocked by this user.', '85a5377e-b1e9-4617-b0b9-5bea73331e49'),
		},
	}, {
		type: 'object',
		properties: {
			noteId: p.id(),
			choice: p.int(),
			choices: p.arr(p.int(), { minItems: 1, maxItems: 10, uniqueItems: true }),
			choiceText: p.str(),
			choiceTexts: p.arr(p.str(), { minItems: 1, maxItems: 10 }),
		},
		required: ['noteId'],
		oneOf: [p.obj({ choice: p.int() }, ['choice']), p.obj({ choices: p.arr(p.int(), { minItems: 1, maxItems: 10, uniqueItems: true }) }, ['choices'])],
	}, async (ps, me, ctx) => {
		const expectedChoiceTexts = ps.choiceTexts ?? (ps.choiceText !== undefined ? [ps.choiceText] : undefined);
		await ctx.pollVoteService.vote(ps.noteId, ps.choices ?? [ps.choice!], me, expectedChoiceTexts);
	}),
	'notes/reactions': defineEndpoint({
		tags: ['notes', 'reactions'], requireCredential: false, res: s.arr(s.ref('NoteReaction')),
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '263fff3d-d0e1-4af4-bea7-8408059b451a') },
	}, p.paged({ noteId: p.id(), type: p.strN() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		if (!await ctx.noteEntityService.isVisibleForMe(note, me ? me.id : null)) throw new ApiError(ext.errors.noSuchNote);
		const query = ctx.queryService.makePaginationQuery(ctx.noteReactionsRepository.createQueryBuilder('reaction'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('reaction.noteId = :noteId', { noteId: note.id }).leftJoinAndSelect('reaction.user', 'user').leftJoinAndSelect('reaction.note', 'note');
		if (ps.type) {
			const suffix = '@.:';
			const type = ps.type.endsWith(suffix) ? ps.type.slice(0, ps.type.length - suffix.length) + ':' : ps.type;
			if (type === '❤' || type === '❤️') query.andWhere('reaction.reaction IN (:...heartTypes)', { heartTypes: ['❤', '❤️'] });
			else query.andWhere('reaction.reaction = :type', { type });
		}
		return await ctx.noteReactionEntityService.packMany(await query.limit(ps.limit).getMany(), me);
	}),
	'notes/reactions/create': defineEndpoint({
		tags: ['reactions', 'notes'], requireCredential: true, prohibitMoved: true, kind: 'write:reactions',
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '033d0620-5bfe-4027-965d-980b0c85a3ea'),
			alreadyReacted: err('ALREADY_REACTED', 'You are already reacting to that note.', '71efcf98-86d6-4e2b-b2ad-9d032369366b'),
			youHaveBeenBlocked: err('YOU_HAVE_BEEN_BLOCKED', 'You cannot react this note because you have been blocked by this user.', '20ef5475-9f38-4e4c-bd33-de6d979498ec'),
			cannotReactToRenote: err('CANNOT_REACT_TO_RENOTE', 'You cannot react to Renote.', 'eaccdc08-ddef-43fe-908f-d108faad57f5'),
		},
	}, p.obj({ noteId: p.id(), reaction: p.str(), replaceExisting: p.bool({ default: true }) }, ['noteId', 'reaction']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		await catchIds(ctx.reactionService.create(me, note, ps.reaction, { replaceExisting: ps.replaceExisting }), {
			'51c42bb4-931a-456b-bff7-e5a8a70dd298': ext.errors.alreadyReacted,
			'e70412a4-7197-4726-8e74-f3e0deb92aa7': ext.errors.youHaveBeenBlocked,
			'12c35529-3c79-4327-b1cc-e2cf63a71925': ext.errors.cannotReactToRenote,
		});
	}),
	'notes/reactions/delete': defineEndpoint({
		tags: ['reactions', 'notes'], requireCredential: true, kind: 'write:reactions',
		limit: { duration: ms('1hour'), max: 60, minInterval: ms('3sec') },
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '764d9fce-f9f2-4a0e-92b1-6ceac9a7ad37'),
			notReacted: err('NOT_REACTED', 'You are not reacting to that note.', '92f4426d-4196-4125-aa5b-02943e2ec8fc'),
		},
	}, p.obj({ noteId: p.id(), expectedReaction: p.str() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		await catchIds(ctx.reactionService.delete(me, note, ps.expectedReaction), { '60527ec9-b4cb-4a88-a6bd-32d3ad26817d': ext.errors.notReacted });
	}),
	'notes/renotes': defineEndpoint({
		tags: ['notes'], requireCredential: false, res: s.arr(s.ref('Note')),
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '12908022-2e21-46cd-ba6a-3edaf6093f46') },
	}, p.paged({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('note.renoteId = :renoteId', { renoteId: note.id })
			.innerJoinAndSelect('note.user', 'user').leftJoinAndSelect('note.reply', 'reply').leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser').leftJoinAndSelect('renote.user', 'renoteUser');
		ctx.queryService.generateVisibilityQuery(query, me);
		ctx.queryService.generateBaseNoteFilteringQuery(query, me);
		return await ctx.noteEntityService.packMany(await query.limit(ps.limit).getMany(), me);
	}),
	'notes/show-partial-bulk': defineEndpoint({
		tags: ['notes'], requireCredential: false,
		res: s.arr(s.obj({ id: s.str(), reactions: s.rec(s.num()), reactionEmojis: s.rec(s.str()), repliesCount: s.int(), renoteCount: s.int(), updatedAt: s.dateON(), myReaction: s.strON(), hasPoll: s.boolO() })),
		errors: {},
	}, p.obj({ noteIds: p.arr(p.id(), { maxItems: 100, minItems: 1 }) }, ['noteIds']), (ps, me, ctx, ext) => ctx.noteEntityService.fetchDiffs(ps.noteIds, me?.id ?? null, ext.token)),
	'notes/thread-muting/create': defineEndpoint({
		tags: ['notes'], requireCredential: true, kind: 'write:account', limit: { duration: ms('1hour'), max: 10 },
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '5ff67ada-ed3b-2e71-8e87-a1a421e177d2'),
			alreadyMuting: err('ALREADY_MUTING', 'You are already muting that thread.', 'c146e22d-1141-4b31-b28d-176371014d18'),
		},
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		const threadId = note.threadId ?? note.id;
		if (await ctx.noteThreadMutingsRepository.exists({ where: { threadId, userId: me.id } })) throw new ApiError(ext.errors.alreadyMuting);
		await ctx.noteThreadMutingsRepository.insert({ id: ctx.idService.gen(), threadId, userId: me.id });
	}),
	'notes/thread-muting/delete': defineEndpoint({
		tags: ['notes'], requireCredential: true, kind: 'write:account',
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'bddd57ac-ceb3-b29d-4334-86ea5fae481a') },
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		await ctx.noteThreadMutingsRepository.delete({ threadId: note.threadId ?? note.id, userId: me.id });
	}),
	'notes/unrenote': defineEndpoint({
		tags: ['notes'], requireCredential: true, kind: 'write:notes', limit: { duration: ms('1hour'), max: 300, minInterval: ms('1sec') },
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'efd4a259-2442-496b-8dd7-b255aa1a160f') },
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote);
		const pureRenotes = (await ctx.notesRepository.findBy({ userId: me.id, renoteId: note.id }))
			.filter(i => i.replyId == null && i.text == null && i.cw == null && (i.fileIds == null || i.fileIds.length === 0) && !i.hasPoll);
		if (pureRenotes.length > 0) {
			const actor = await ctx.usersRepository.findOneByOrFail({ id: me.id });
			for (const renote of pureRenotes) await ctx.noteDeleteService.delete(actor, renote);
		}
	}),
};
