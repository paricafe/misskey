/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, In } from 'typeorm';
import type { Packed } from '@/misc/json-schema.js';
import { canTokenReadDirectMessages, excludeDirectMessages, getSpecifiedOtherRecipientIds, isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { isNoteHiddenFromVisitor, resolveEffectiveNoteVisibilityByTime, shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import type { MiNote } from '@/models/Note.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import { ApiError } from '@/server/api/error.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';
import type { ApiErrorSpec } from '@/server/api/endpoint-helpers.js';
import { getNoteOr } from '@/server/api/endpoint-helpers.js';

export type NoteDetailParams = {
	noteId: string;
	conversationLimit: number;
	childrenLimit: number;
	childrenPreviewLimit: number;
	includeClips: boolean;
	forceClips: boolean;
};

export type NoteDetailErrors = {
	readonly noSuchNote: ApiErrorSpec;
	readonly contentRestrictedByUser: ApiErrorSpec;
	readonly contentRestrictedByServer: ApiErrorSpec;
};

export type NoteDetailState = {
	isFavorited: boolean;
	isMutedThread: boolean;
	myRenoteId: string | null;
};

export type NoteDetailResult = {
	note: Packed<'Note'>;
	conversation: Packed<'Note'>[];
	children: Packed<'Note'>[];
	childrenPreviews: Record<string, Packed<'Note'>[]>;
	hasChildrenNoteIds: string[];
	clips: Packed<'Clip'>[] | null;
	state: NoteDetailState | null;
};

export type NotesChildrenPreviewsParams = {
	noteIds: string[];
	limitPerNote: number;
};

export type NotesChildrenPreviewsResult = {
	childrenPreviews: Record<string, Packed<'Note'>[]>;
	hasChildrenNoteIds: string[];
};

type EdgeRow = {
	parentId: string;
	childId: string;
};

function canTokenReadAccount(token?: { permission?: readonly string[] } | null): boolean {
	return token == null || (token.permission?.includes('read:account') ?? false);
}

function collectRawNotes(note: MiNote | null | undefined, map: Map<string, MiNote>): void {
	if (!note) return;
	if (!map.has(note.id)) {
		map.set(note.id, note);
	}
	if (note.reply && !map.has(note.reply.id)) {
		collectRawNotes(note.reply, map);
	}
	if (note.renote && !map.has(note.renote.id)) {
		collectRawNotes(note.renote, map);
	}
}

export function sanitizePackedNoteTreeForViewer(
	packed: Packed<'Note'>,
	rawMap: ReadonlyMap<string, MiNote>,
	opts: {
		canReadDm: boolean;
		meId: string | null;
		ugcVisibilityForVisitor: string;
		blockedSet: ReadonlySet<string> | null;
		hideNote: (note: Packed<'Note'>) => void;
	},
	visited = new WeakSet<object>(),
): void {
	if (visited.has(packed)) return;
	visited.add(packed);
	const raw = rawMap.get(packed.id);
	const visibleUserIds = raw?.visibleUserIds ?? packed.visibleUserIds;
	const isRestrictedDm = !opts.canReadDm && (
		raw != null
			? isDirectMessageNote(raw)
			: (packed.visibility === 'specified'
				&& packed.channelId == null
				&& getSpecifiedOtherRecipientIds({ userId: packed.userId, visibleUserIds }).length >= 1)
	);
	const isVisitorRestrictedRemote = opts.meId == null
		&& opts.ugcVisibilityForVisitor === 'local'
		&& packed.user.host != null;
	const isBlockedAuthor = opts.meId != null && packed.userId !== opts.meId && (opts.blockedSet?.has(packed.userId) ?? false);
	if ((isRestrictedDm || isVisitorRestrictedRemote || isBlockedAuthor) && !packed.isHidden) {
		opts.hideNote(packed);
	}
	if (packed.isHidden === true) {
		packed.reply = undefined;
		packed.renote = undefined;
		packed.threadRoot = undefined;
	} else {
		if (packed.reply) sanitizePackedNoteTreeForViewer(packed.reply, rawMap, opts, visited);
		if (packed.renote) sanitizePackedNoteTreeForViewer(packed.renote, rawMap, opts, visited);
		if (packed.threadRoot) sanitizePackedNoteTreeForViewer(packed.threadRoot, rawMap, opts, visited);
	}
	const maybePinnedNotes = (packed.user as { pinnedNotes?: Packed<'Note'>[] } | undefined)?.pinnedNotes;
	if (Array.isArray(maybePinnedNotes)) {
		for (const pinned of maybePinnedNotes) {
			sanitizePackedNoteTreeForViewer(pinned, rawMap, opts, visited);
		}
	}
}

export async function fetchNoteState(
	ctx: Pick<BackendContext, 'noteFavoritesRepository' | 'noteThreadMutingsRepository' | 'notesRepository'>,
	meId: string,
	note: Pick<MiNote, 'id' | 'threadId'>,
): Promise<{ isFavorited: boolean; isMutedThread: boolean; myRenoteId: string | null }> {
	const [favorite, threadMuting, myRenote] = await Promise.all([
		ctx.noteFavoritesRepository.count({ where: { userId: meId, noteId: note.id }, take: 1 }),
		ctx.noteThreadMutingsRepository.count({ where: { userId: meId, threadId: note.threadId ?? note.id }, take: 1 }),
		ctx.notesRepository.createQueryBuilder('renote').select('renote.id')
			.where('renote.userId = :userId', { userId: meId }).andWhere('renote.renoteId = :noteId', { noteId: note.id })
			.andWhere('renote.replyId IS NULL').andWhere('renote.text IS NULL').andWhere('renote.cw IS NULL')
			.andWhere('renote.hasPoll = FALSE').andWhere('renote.fileIds = \'{}\'').orderBy('renote.id', 'DESC').limit(1).getOne(),
	]);
	return { isFavorited: favorite !== 0, isMutedThread: threadMuting !== 0, myRenoteId: myRenote?.id ?? null };
}

export async function sanitizePackedNotesForViewer(
	packedNotes: Packed<'Note'>[],
	rawNotes: readonly MiNote[],
	me: { id: string } | null,
	ctx: Pick<BackendContext, 'serverSettings' | 'cacheService' | 'noteEntityService'>,
	token?: { permission?: readonly string[] } | null,
): Promise<Packed<'Note'>[]> {
	if (packedNotes.length === 0) return packedNotes;
	const canReadDm = canTokenReadDirectMessages(token);
	const restrictVisitorRemote = me == null && ctx.serverSettings.ugcVisibilityForVisitor === 'local';
	const blockedSet = me != null ? await ctx.cacheService.userBlockedCache.fetch(me.id) : null;
	if (canReadDm && !restrictVisitorRemote && (!blockedSet || blockedSet.size === 0)) return packedNotes;
	const rawMap = new Map<string, MiNote>();
	for (const n of rawNotes) collectRawNotes(n, rawMap);
	const opts = {
		canReadDm,
		meId: me?.id ?? null,
		ugcVisibilityForVisitor: ctx.serverSettings.ugcVisibilityForVisitor,
		blockedSet,
		hideNote: (target: Packed<'Note'>) => ctx.noteEntityService.hideNote(target),
	};
	for (const packed of packedNotes) {
		sanitizePackedNoteTreeForViewer(packed, rawMap, opts);
	}
	return packedNotes;
}

function buildChildEdgeQueryForViewer(
	ctx: BackendContext,
	me: MiLocalUser | null,
	canReadDm: boolean,
	parentIds: string[],
	limitPerParent: number | null,
): { sql: string; params: unknown[] } {
	const eligibleQb = ctx.notesRepository.createQueryBuilder('note')
		.select('note.id', 'id')
		.addSelect('note.replyId', 'replyId')
		.addSelect('note.renoteId', 'renoteId')
		.addSelect('("note"."text" IS NOT NULL OR "note"."fileIds" != \'{}\' OR "note"."hasPoll" = TRUE)', 'isQuoteLike')
		.innerJoin('note.user', 'user')
		.leftJoin('note.reply', 'reply')
		.leftJoin('note.renote', 'renote')
		.leftJoin('reply.user', 'replyUser')
		.leftJoin('renote.user', 'renoteUser')
		.where(new Brackets(qb => {
			qb.where('note.replyId IN (:...edgeParentIds)', { edgeParentIds: parentIds })
				.orWhere(new Brackets(qb2 => {
					qb2.where('note.renoteId IN (:...edgeParentIds)', { edgeParentIds: parentIds })
						.andWhere(new Brackets(qb3 => {
							qb3.where('note.text IS NOT NULL')
								.orWhere('note.fileIds != \'{}\'')
								.orWhere('note.hasPoll = TRUE');
						}));
				}));
		}));
	ctx.queryService.generateVisibilityQuery(eligibleQb, me);
	ctx.queryService.generateBaseNoteFilteringQuery(eligibleQb, me);
	if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(eligibleQb);
	if (!canReadDm) excludeDirectMessages(eligibleQb, 'note');
	const [eligibleSql, eligibleParams] = eligibleQb.getQueryAndParameters();
	const parentParamIdx = eligibleParams.length + 1;
	if (limitPerParent == null) {
		const sql = `WITH eligible AS (${eligibleSql}), edges AS (SELECT e."replyId" AS "parentId", e."id" AS "childId" FROM eligible e WHERE e."replyId" = ANY($${parentParamIdx}::varchar[]) UNION SELECT e."renoteId" AS "parentId", e."id" AS "childId" FROM eligible e WHERE e."renoteId" = ANY($${parentParamIdx}::varchar[]) AND e."isQuoteLike" = TRUE) SELECT DISTINCT "parentId" FROM edges`;
		return { sql, params: [...eligibleParams, parentIds] };
	}
	const limitParamIdx = eligibleParams.length + 2;
	const sql = `WITH eligible AS (${eligibleSql}), edges AS (SELECT e."replyId" AS "parentId", e."id" AS "childId" FROM eligible e WHERE e."replyId" = ANY($${parentParamIdx}::varchar[]) UNION SELECT e."renoteId" AS "parentId", e."id" AS "childId" FROM eligible e WHERE e."renoteId" = ANY($${parentParamIdx}::varchar[]) AND e."isQuoteLike" = TRUE), ranked AS (SELECT "parentId", "childId", ROW_NUMBER() OVER (PARTITION BY "parentId" ORDER BY "childId" DESC) AS rn FROM edges) SELECT "parentId", "childId" FROM ranked WHERE rn <= $${limitParamIdx}::int ORDER BY "parentId", "childId" DESC`;
	return { sql, params: [...eligibleParams, parentIds, limitPerParent] };
}

export async function executeNotesChildrenPreviews(
	ps: NotesChildrenPreviewsParams,
	me: MiLocalUser | null,
	ctx: BackendContext,
	ext: { token: { permission?: readonly string[] } | null },
): Promise<NotesChildrenPreviewsResult> {
	const uniqueIds = [...new Set(ps.noteIds)];
	const emptyPreviews = (): Record<string, Packed<'Note'>[]> => Object.fromEntries(uniqueIds.map(id => [id, []]));
	if (uniqueIds.length === 0 || ps.limitPerNote <= 0) {
		return { childrenPreviews: emptyPreviews(), hasChildrenNoteIds: [] };
	}
	if (me == null && ctx.serverSettings.ugcVisibilityForVisitor === 'none') {
		return { childrenPreviews: emptyPreviews(), hasChildrenNoteIds: [] };
	}

	const canReadDm = canTokenReadDirectMessages(ext.token);
	const parentQb = ctx.notesRepository.createQueryBuilder('note')
		.innerJoinAndSelect('note.user', 'user')
		.leftJoin('note.reply', 'reply')
		.leftJoin('note.renote', 'renote')
		.leftJoin('reply.user', 'replyUser')
		.leftJoin('renote.user', 'renoteUser')
		.where('note.id IN (:...targetParentIds)', { targetParentIds: uniqueIds });
	if (me == null) {
		parentQb.andWhere('user.requireSigninToViewContents = FALSE');
		ctx.queryService.generateUgcVisibilityQueryForVisitor(parentQb);
	}
	ctx.queryService.generateVisibilityQuery(parentQb, me);
	ctx.queryService.generateBaseNoteFilteringQuery(parentQb, me);
	if (!canReadDm) excludeDirectMessages(parentQb, 'note');
	const candidateParents = await parentQb.getMany();
	if (candidateParents.length === 0) {
		return { childrenPreviews: emptyPreviews(), hasChildrenNoteIds: [] };
	}

	const needBlockCheck = me != null && candidateParents.some(p => p.userId !== me.id);
	const blockedSet = needBlockCheck ? await ctx.cacheService.userBlockedCache.fetch(me!.id) : null;
	const accessibleParentIds: string[] = [];
	for (const parent of candidateParents) {
		if (me?.id !== parent.userId) {
			const createdIso = ctx.idService.parse(parent.id).date.toISOString();
			if (shouldHideNoteByTime(parent.user?.makeNotesHiddenBefore, createdIso)) continue;
			if (me != null && blockedSet?.has(parent.userId)) continue;
			if (
				resolveEffectiveNoteVisibilityByTime(parent.visibility, parent.user?.makeNotesFollowersOnlyBefore, createdIso) === 'followers'
				&& parent.visibility !== 'followers'
			) {
				if (me == null) continue;
				if (parent.replyUserId !== me.id && !parent.mentions?.includes(me.id)) {
					const visibleAsFollower = await ctx.noteEntityService.isVisibleForMe(
						{ ...parent, visibility: 'followers' } as MiNote,
						me.id,
					);
					if (!visibleAsFollower) continue;
				}
			}
		}
		accessibleParentIds.push(parent.id);
	}
	if (accessibleParentIds.length === 0) {
		return { childrenPreviews: emptyPreviews(), hasChildrenNoteIds: [] };
	}

	const { sql, params } = buildChildEdgeQueryForViewer(ctx, me, canReadDm, accessibleParentIds, ps.limitPerNote);
	const edgeRows = await ctx.db.query<EdgeRow[]>(sql, params);
	if (edgeRows.length === 0) {
		return { childrenPreviews: emptyPreviews(), hasChildrenNoteIds: [] };
	}

	const previewIdsByParent = new Map<string, string[]>(uniqueIds.map(id => [id, []]));
	const previewChildIdSet = new Set<string>();
	for (const row of edgeRows) {
		const bucket = previewIdsByParent.get(row.parentId);
		if (bucket) bucket.push(row.childId);
		previewChildIdSet.add(row.childId);
	}

	const previewChildIds = [...previewChildIdSet];
	const [rawChildren, hasChildrenRows] = await Promise.all([
		previewChildIds.length > 0
			? ctx.notesRepository.createQueryBuilder('note')
				.where('note.id IN (:...previewChildIds)', { previewChildIds })
				.innerJoinAndSelect('note.user', 'user')
				.leftJoinAndSelect('note.reply', 'reply')
				.leftJoinAndSelect('note.renote', 'renote')
				.leftJoinAndSelect('reply.user', 'replyUser')
				.leftJoinAndSelect('renote.user', 'renoteUser')
				.getMany()
			: Promise.resolve([]),
		previewChildIds.length > 0
			? (() => {
				const sub = buildChildEdgeQueryForViewer(ctx, me, canReadDm, previewChildIds, null);
				return ctx.db.query<{ parentId: string }[]>(sub.sql, sub.params);
			})()
			: Promise.resolve([]),
	]);

	const packedList = rawChildren.length > 0
		? await sanitizePackedNotesForViewer(
			await ctx.noteEntityService.packMany(rawChildren, me, { detail: true }),
			rawChildren,
			me,
			ctx,
			ext.token,
		)
		: [];
	const packedById = new Map<string, Packed<'Note'>>(packedList.map(n => [n.id, n]));

	const childrenPreviews: Record<string, Packed<'Note'>[]> = {};
	for (const id of uniqueIds) {
		const childIds = previewIdsByParent.get(id) ?? [];
		childrenPreviews[id] = childIds
			.map(cid => packedById.get(cid))
			.filter((item): item is Packed<'Note'> => item != null);
	}

	return {
		childrenPreviews,
		hasChildrenNoteIds: hasChildrenRows.map(r => r.parentId),
	};
}

export async function executeNoteDetail(
	ps: NoteDetailParams,
	me: MiLocalUser | null,
	ctx: BackendContext,
	ext: { token: { permission?: readonly string[] } | null; errors: NoteDetailErrors },
): Promise<NoteDetailResult> {
	const canReadDm = canTokenReadDirectMessages(ext.token);
	const note = await getNoteOr(ctx, ps.noteId, ext.errors.noSuchNote, true);
	if (isDirectMessageNote(note) && !canReadDm) {
		throw new ApiError(ext.errors.noSuchNote);
	}
	if (me == null) {
		if (note.user!.requireSigninToViewContents) {
			throw new ApiError(ext.errors.contentRestrictedByUser);
		}
		if (ctx.serverSettings.ugcVisibilityForVisitor === 'none' || (ctx.serverSettings.ugcVisibilityForVisitor === 'local' && note.userHost != null)) {
			throw new ApiError(ext.errors.contentRestrictedByServer);
		}
	}

	const outerIsPureRenote = isRenote(note) && !isQuote(note);
	const rawAppear = outerIsPureRenote ? note.renote : note;
	if (rawAppear != null && rawAppear.user == null) {
		rawAppear.user = await ctx.usersRepository.findOneBy({ id: rawAppear.userId }) ?? undefined as never;
	}

	const blockedSet = me != null ? await ctx.cacheService.userBlockedCache.fetch(me.id) : null;

	const canAccessContextTarget = async (target: MiNote, targetUser: MiUser | null | undefined): Promise<boolean> => {
		if (isDirectMessageNote(target) && !canReadDm) return false;
		if (me == null && isNoteHiddenFromVisitor(ctx.serverSettings.ugcVisibilityForVisitor, target.userHost, targetUser?.requireSigninToViewContents)) {
			return false;
		}
		const createdIso = ctx.idService.parse(target.id).date.toISOString();
		if (me?.id !== target.userId) {
			if (shouldHideNoteByTime(targetUser?.makeNotesHiddenBefore, createdIso)) return false;
			if (me != null && blockedSet?.has(target.userId)) return false;
			const effectiveVisibility = resolveEffectiveNoteVisibilityByTime(
				target.visibility,
				targetUser?.makeNotesFollowersOnlyBefore,
				createdIso,
			);
			if (effectiveVisibility === 'specified') {
				return me != null && target.visibleUserIds.includes(me.id);
			}
			if (effectiveVisibility === 'followers') {
				if (me == null) return false;
				if (target.replyUserId === me.id || target.mentions?.includes(me.id)) return true;
				return await ctx.noteEntityService.isVisibleForMe({ ...target, visibility: 'followers' } as MiNote, me.id);
			}
		}
		return true;
	};

	const outerAllowed = await canAccessContextTarget(note, note.user);
	const appearAllowed = outerAllowed && rawAppear != null && (
		rawAppear.id === note.id ? true : await canAccessContextTarget(rawAppear, rawAppear.user)
	);

	const sanitizePackedNoteTree = (
		packed: Packed<'Note'>,
		rawMap: ReadonlyMap<string, MiNote>,
	): void => {
		sanitizePackedNoteTreeForViewer(packed, rawMap, {
			canReadDm,
			meId: me?.id ?? null,
			ugcVisibilityForVisitor: ctx.serverSettings.ugcVisibilityForVisitor,
			blockedSet,
			hideNote: (target: Packed<'Note'>) => ctx.noteEntityService.hideNote(target),
		});
	};

	if (!appearAllowed || rawAppear == null) {
		const packedNote = await ctx.noteEntityService.pack(note, me, { detail: true });
		if (!outerAllowed && !packedNote.isHidden) {
			ctx.noteEntityService.hideNote(packedNote);
		}
		if (outerAllowed && rawAppear != null && !appearAllowed && packedNote.renote != null && !packedNote.renote.isHidden) {
			ctx.noteEntityService.hideNote(packedNote.renote);
		}
		const rawMap = new Map<string, MiNote>();
		collectRawNotes(note, rawMap);
		sanitizePackedNoteTree(packedNote, rawMap);
		return {
			note: packedNote,
			conversation: [],
			children: [],
			childrenPreviews: {},
			hasChildrenNoteIds: [],
			clips: null,
			state: null,
		};
	}

	const buildChildEdgeQuery = (parentIds: string[], limitPerParent: number | null) =>
		buildChildEdgeQueryForViewer(ctx, me, canReadDm, parentIds, limitPerParent);

	const loadAncestors = async (): Promise<string[]> => {
		if (ps.conversationLimit <= 0 || rawAppear.replyId == null) return [];
		const rows = await ctx.db.query<{ id: string }[]>(
			`WITH RECURSIVE ancestors AS (SELECT n."id", n."replyId", 1 AS depth, ARRAY[n."id"::varchar] AS path FROM "note" n WHERE n."id" = $1 UNION ALL SELECT p."id", p."replyId", a.depth + 1, a.path || p."id"::varchar FROM "note" p INNER JOIN ancestors a ON p."id" = a."replyId" WHERE a.depth < $2 AND NOT (p."id"::varchar = ANY(a.path))) SELECT "id" FROM ancestors ORDER BY depth ASC`,
			[rawAppear.replyId, ps.conversationLimit],
		);
		return rows.map(row => row.id);
	};

	const loadChildren = async (): Promise<MiNote[]> => {
		if (ps.childrenLimit <= 0) return [];
		const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), null, null, null, null)
			.andWhere(new Brackets(qb => {
				qb.where('note.replyId = :noteId', { noteId: rawAppear.id })
					.orWhere(new Brackets(qb2 => {
						qb2.where('note.renoteId = :noteId', { noteId: rawAppear.id })
							.andWhere(new Brackets(qb3 => {
								qb3.where('note.text IS NOT NULL')
									.orWhere('note.fileIds != \'{}\'')
									.orWhere('note.hasPoll = TRUE');
							}));
					}));
			}))
			.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser');
		ctx.queryService.generateVisibilityQuery(query, me);
		ctx.queryService.generateBaseNoteFilteringQuery(query, me);
		if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(query);
		if (!canReadDm) excludeDirectMessages(query, 'note');
		return await query.limit(ps.childrenLimit).getMany();
	};

	const loadClips = async (): Promise<Packed<'Clip'>[] | null> => {
		const appearCreatedMs = ctx.idService.parse(rawAppear.id).date.getTime();
		const shouldLoad = ps.includeClips && (
			ps.forceClips
			|| (rawAppear.clippedCount ?? 0) > 0
			|| appearCreatedMs < Date.UTC(2023, 9, 1)
		);
		if (!shouldLoad) return null;
		const clipNotes = await ctx.clipNotesRepository.findBy({ noteId: rawAppear.id });
		if (clipNotes.length === 0) return [];
		const publicClips = await ctx.clipsRepository.findBy({ id: In(clipNotes.map(x => x.clipId)), isPublic: true });
		return await ctx.clipEntityService.packMany(publicClips, me);
	};

	const loadState = async (): Promise<NoteDetailState | null> => {
		if (me == null || !canTokenReadAccount(ext.token)) return null;
		return await fetchNoteState(ctx, me.id, rawAppear);
	};

	const [ancestorIds, childrenRaw, clips, state] = await Promise.all([
		loadAncestors(),
		loadChildren(),
		loadClips(),
		loadState(),
	]);

	const previewIdsByParent = new Map<string, string[]>(childrenRaw.map(c => [c.id, []]));
	const previewChildIdSet = new Set<string>();
	if (childrenRaw.length > 0 && ps.childrenPreviewLimit > 0) {
		const { sql, params } = buildChildEdgeQuery(childrenRaw.map(c => c.id), ps.childrenPreviewLimit);
		const edgeRows = await ctx.db.query<EdgeRow[]>(sql, params);
		for (const row of edgeRows) {
			const bucket = previewIdsByParent.get(row.parentId);
			if (bucket) bucket.push(row.childId);
			previewChildIdSet.add(row.childId);
		}
	}
	const previewChildIds = [...previewChildIdSet];

	const loadedById = new Map<string, MiNote>();
	loadedById.set(note.id, note);
	for (const child of childrenRaw) {
		loadedById.set(child.id, child);
	}

	const missingIdsSet = new Set<string>();
	for (const id of ancestorIds) {
		if (!loadedById.has(id)) missingIdsSet.add(id);
	}
	for (const id of previewChildIds) {
		if (!loadedById.has(id)) missingIdsSet.add(id);
	}
	if (outerIsPureRenote && rawAppear.id !== note.id && (rawAppear.reply === undefined || rawAppear.renote === undefined)) {
		missingIdsSet.add(rawAppear.id);
	}
	const missingIds = [...missingIdsSet];

	const [hydratedMissing, hasChildrenRows] = await Promise.all([
		missingIds.length > 0
			? ctx.notesRepository.createQueryBuilder('note')
				.where('note.id IN (:...missingIds)', { missingIds })
				.innerJoinAndSelect('note.user', 'user')
				.leftJoinAndSelect('note.reply', 'reply')
				.leftJoinAndSelect('note.renote', 'renote')
				.leftJoinAndSelect('reply.user', 'replyUser')
				.leftJoinAndSelect('renote.user', 'renoteUser')
				.getMany()
			: Promise.resolve([]),
		previewChildIds.length > 0
			? (() => {
				const { sql, params } = buildChildEdgeQuery(previewChildIds, null);
				return ctx.db.query<{ parentId: string }[]>(sql, params);
			})()
			: Promise.resolve([]),
	]);

	for (const item of hydratedMissing) {
		loadedById.set(item.id, item);
		if (outerIsPureRenote && item.id === rawAppear.id) {
			note.renote = item;
		}
	}

	const uniqueNotesToPack: MiNote[] = [];
	const queuedIds = new Set<string>();
	const enqueuePack = (target: MiNote | undefined) => {
		if (!target || queuedIds.has(target.id)) return;
		queuedIds.add(target.id);
		uniqueNotesToPack.push(target);
	};
	enqueuePack(note);
	for (const id of ancestorIds) enqueuePack(loadedById.get(id));
	for (const child of childrenRaw) enqueuePack(child);
	for (const id of previewChildIds) enqueuePack(loadedById.get(id));

	const rawMap = new Map<string, MiNote>();
	for (const n of uniqueNotesToPack) {
		collectRawNotes(n, rawMap);
	}

	const packedList = await ctx.noteEntityService.packMany(uniqueNotesToPack, me, { detail: true });
	const packedById = new Map<string, Packed<'Note'>>();
	for (const packed of packedList) {
		sanitizePackedNoteTree(packed, rawMap);
		packedById.set(packed.id, packed);
	}

	const childrenPreviews: Record<string, Packed<'Note'>[]> = {};
	for (const child of childrenRaw) {
		const ids = previewIdsByParent.get(child.id) ?? [];
		childrenPreviews[child.id] = ids
			.map(id => packedById.get(id))
			.filter((item): item is Packed<'Note'> => item != null);
	}

	return {
		note: packedById.get(note.id)!,
		conversation: ancestorIds
			.map(id => packedById.get(id))
			.filter((item): item is Packed<'Note'> => item != null),
		children: childrenRaw
			.map(child => packedById.get(child.id))
			.filter((item): item is Packed<'Note'> => item != null),
		childrenPreviews,
		hasChildrenNoteIds: hasChildrenRows.map(row => row.parentId),
		clips,
		state,
	};
}
