/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { executeNoteDetail, executeNotesChildrenPreviews, sanitizePackedNotesForViewer } from './note-detail.js';
import { QueryService } from '@/core/QueryService.js';
import { ClipEntityService } from '@/core/entities/social-content-entities.js';
import { entities } from '@/postgres.js';
import { MiNote } from '@/models/Note.js';
import { MiUser } from '@/models/User.js';
import { MiClip, MiClipFavorite, MiClipNote } from '@/models/content-models.js';
import { MiBlocking, MiFollowing, MiMuting } from '@/models/social-models.js';
import { MiUserProfile } from '@/models/UserProfile.js';

const ERRORS = {
	noSuchNote: { message: 'No such note.', code: 'NO_SUCH_NOTE', id: '7c4e9a12-5b38-4d6f-9a21-8e3f1c5d7b90' },
	contentRestrictedByUser: { message: 'Content restricted by user.', code: 'CONTENT_RESTRICTED_BY_USER', id: '3a8d5f24-9c61-4b7e-8d42-6f1a9c3e5b74' },
	contentRestrictedByServer: { message: 'Content restricted by server.', code: 'CONTENT_RESTRICTED_BY_SERVER', id: '9e2b7c46-1d83-4f5a-b390-4c6e8a2d9f18' },
};

function makeUser(id: string, overrides: Record<string, unknown> = {}) {
	return {
		id,
		username: id,
		host: null,
		isBot: false,
		requireSigninToViewContents: false,
		makeNotesHiddenBefore: null,
		makeNotesFollowersOnlyBefore: null,
		...overrides,
	};
}

function makeNote(id: string, overrides: Partial<MiNote> = {}): MiNote {
	const userId = overrides.userId ?? 'alice';
	return {
		id,
		updatedAt: null,
		history: null,
		replyId: null,
		reply: null,
		renoteId: null,
		renote: null,
		threadId: null,
		text: `text:${id}`,
		name: null,
		cw: null,
		userId,
		user: makeUser(userId) as never,
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		clippedCount: 0,
		pageCount: 0,
		reactions: {},
		lastReactionsBufferId: null,
		visibility: 'public',
		uri: null,
		url: null,
		fileIds: [],
		attachedFileTypes: [],
		visibleUserIds: [],
		mentions: [],
		mentionedRemoteUsers: '[]',
		reactionAndUserPairCache: [],
		emojis: [],
		tags: [],
		hasPoll: false,
		channelId: null,
		channel: null,
		userHost: null,
		replyUserId: null,
		replyUserHost: null,
		renoteUserId: null,
		renoteUserHost: null,
		renoteChannelId: null,
		...overrides,
	} as MiNote;
}

function makeQb(rows: MiNote[], captured: { sqls: string[]; excludedDm: boolean; calls: number }) {
	let whereSql = '';
	const qb: Record<string, unknown> = {};
	const chain = () => qb;
	qb.select = vi.fn(chain);
	qb.addSelect = vi.fn(chain);
	qb.innerJoin = vi.fn(chain);
	qb.leftJoin = vi.fn(chain);
	qb.innerJoinAndSelect = vi.fn(chain);
	qb.leftJoinAndSelect = vi.fn(chain);
	qb.orderBy = vi.fn(chain);
	qb.limit = vi.fn(chain);
	qb.where = vi.fn((expr: unknown) => {
		if (typeof expr === 'string') whereSql += ` ${expr}`;
		else if (expr && typeof expr === 'object' && 'whereFactory' in expr) {
			(expr.whereFactory as (sub: typeof qb) => void)(qb);
		}
		return qb;
	});
	qb.andWhere = vi.fn((expr: unknown) => {
		if (typeof expr === 'string') {
			whereSql += ` ${expr}`;
			if (expr.includes('cardinality(array_remove')) captured.excludedDm = true;
		} else if (expr && typeof expr === 'object' && 'whereFactory' in expr) {
			(expr.whereFactory as (sub: typeof qb) => void)(qb);
		}
		return qb;
	});
	qb.orWhere = vi.fn((expr: unknown) => {
		if (typeof expr === 'string') {
			whereSql += ` ${expr}`;
			if (expr.includes('cardinality(array_remove')) captured.excludedDm = true;
		} else if (expr && typeof expr === 'object' && 'whereFactory' in expr) {
			(expr.whereFactory as (sub: typeof qb) => void)(qb);
		}
		return qb;
	});
	qb.setParameters = vi.fn(chain);
	qb.getQueryAndParameters = vi.fn(() => {
		captured.sqls.push(whereSql);
		return ['SELECT "note"."id" AS "id", "note"."replyId" AS "replyId", "note"."renoteId" AS "renoteId", TRUE AS "isQuoteLike" FROM "note" "note"', []];
	});
	qb.getMany = vi.fn(async () => {
		captured.calls += 1;
		return rows;
	});
	qb.getRawMany = vi.fn(async () => rows.map(r => ({ id: r.id })));
	qb.getOne = vi.fn(async () => rows[0] ?? null);
	return qb;
}

function makePacked(note: MiNote): Record<string, any> {
	return {
		id: note.id,
		createdAt: '2026-12-24T00:00:00.000Z',
		userId: note.userId,
		user: {
			id: note.userId,
			name: note.userId,
			username: note.userId,
			host: note.userHost,
			avatarUrl: null,
			avatarBlurhash: null,
			avatarDecorations: [],
			isBot: false,
			isCat: false,
			emojis: {},
			onlineStatus: 'online',
		},
		text: note.text,
		cw: note.cw,
		visibility: note.visibility,
		visibleUserIds: note.visibility === 'specified' ? note.visibleUserIds : undefined,
		localOnly: note.localOnly,
		reactionAcceptance: note.reactionAcceptance,
		renoteCount: note.renoteCount,
		repliesCount: note.repliesCount,
		reactionCount: 0,
		reactions: note.reactions,
		reactionEmojis: {},
		fileIds: note.fileIds,
		files: [],
		replyId: note.replyId,
		renoteId: note.renoteId,
		channelId: note.channelId,
		isHidden: false,
		reply: note.reply ? makePacked(note.reply) : note.reply === null ? null : undefined,
		renote: note.renote ? makePacked(note.renote) : note.renote === null ? null : undefined,
	};
}

function makeBaseCtx(opts: {
	rootNote: MiNote;
	children?: MiNote[];
	hydrated?: MiNote[];
	edgeRows?: Array<{ parentId: string; childId: string }>;
	hasChildRows?: Array<{ parentId: string }>;
	ancestorRows?: Array<{ id: string }>;
	myRenote?: { id: string } | null;
	blockedSet?: Set<string>;
	visibleForMe?: boolean;
	ugcVisibilityForVisitor?: 'all' | 'local' | 'none';
}) {
	const captured = { sqls: [] as string[], excludedDm: false, calls: 0 };
	let qbCount = 0;
	const dbQuery = vi.fn(async (sql: string) => {
		if (sql.includes('WITH RECURSIVE ancestors')) return opts.ancestorRows ?? [];
		if (sql.includes('ROW_NUMBER() OVER')) return opts.edgeRows ?? [];
		if (sql.includes('SELECT DISTINCT "parentId"')) return opts.hasChildRows ?? [];
		return [];
	});
	const hideNote = vi.fn((packed: Record<string, unknown>) => {
		packed.visibleUserIds = undefined;
		packed.fileIds = [];
		packed.files = [];
		packed.text = null;
		packed.poll = undefined;
		packed.cw = null;
		packed.isHidden = true;
	});
	const packMany = vi.fn(async (notes: MiNote[]) => notes.map(n => makePacked(n)));
	const pack = vi.fn(async (note: MiNote) => makePacked(note));
	const renoteGetOne = vi.fn(async () => opts.myRenote ?? null);
	const isVisibleForMe = vi.fn(async () => opts.visibleForMe ?? false);
	const clipPackMany = vi.fn(async (clips: unknown[]) => clips);
	const ctx = {
		serverSettings: { ugcVisibilityForVisitor: opts.ugcVisibilityForVisitor ?? 'all' },
		getterService: { getNoteWithRelations: vi.fn(async () => opts.rootNote) },
		usersRepository: { findOneBy: vi.fn(async ({ id }: { id: string }) => makeUser(id)) },
		cacheService: { userBlockedCache: { fetch: vi.fn(async () => opts.blockedSet ?? new Set<string>()) } },
		idService: { parse: vi.fn(() => ({ date: new Date('2026-12-24T00:00:00.000Z') })) },
		queryService: {
			makePaginationQuery: vi.fn((q: unknown) => q),
			generateVisibilityQuery: vi.fn(),
			generateBaseNoteFilteringQuery: vi.fn(),
		},
		notesRepository: {
			createQueryBuilder: vi.fn((alias: string) => {
				if (alias === 'renote') {
					const rqb = makeQb([], captured);
					rqb.getOne = renoteGetOne;
					return rqb;
				}
				qbCount += 1;
				if (qbCount === 1) return makeQb(opts.children ?? [], captured);
				if (opts.edgeRows && opts.edgeRows.length > 0 && qbCount === 2) return makeQb([], captured);
				return makeQb(opts.hydrated ?? [], captured);
			}),
		},
		noteFavoritesRepository: { count: vi.fn(async () => 0) },
		noteThreadMutingsRepository: { count: vi.fn(async () => 0) },
		clipNotesRepository: { findBy: vi.fn(async () => []) },
		clipsRepository: { findBy: vi.fn(async () => []) },
		clipEntityService: { packMany: clipPackMany },
		noteEntityService: { pack, packMany, hideNote, isVisibleForMe },
		db: { query: dbQuery },
	};
	return { ctx, captured, dbQuery, hideNote, pack, packMany, renoteGetOne, isVisibleForMe };
}

describe('executeNoteDetail', () => {
	test('excludes direct messages across children, previews, and nested trees for restricted OAuth tokens', async () => {
		const nestedDm = makeNote('dm-nested', {
			userId: 'bob',
			visibility: 'specified',
			visibleUserIds: ['alice'],
			text: 'secret dm',
		});
		const root = makeNote('root', { reply: nestedDm, replyId: nestedDm.id });
		const { ctx, captured, hideNote } = makeBaseCtx({ rootNote: root });

		const result = await executeNoteDetail(
			{ noteId: 'root', conversationLimit: 20, childrenLimit: 30, childrenPreviewLimit: 5, includeClips: true, forceClips: false },
			makeUser('alice') as never,
			ctx as never,
			{ token: { permission: ['read:notes'] }, errors: ERRORS },
		);

		expect(captured.excludedDm).toBe(true);
		expect(hideNote).toHaveBeenCalled();
		expect(result.note.reply?.isHidden).toBe(true);
		expect(result.note.reply?.text).toBeNull();
		expect(result.note.reply?.reply).toBeUndefined();
		expect(result.state).toBeNull();
	});

	test('hides followers pure renote of public note and returns empty context', async () => {
		const target = makeNote('public-target', { userId: 'bob', visibility: 'public', text: 'public text' });
		const followersRenote = makeNote('rn-followers', {
			userId: 'carol',
			visibility: 'followers',
			text: null,
			cw: null,
			renoteId: target.id,
			renote: target,
		});
		const { ctx, dbQuery, renoteGetOne } = makeBaseCtx({
			rootNote: followersRenote,
			visibleForMe: false,
		});

		const result = await executeNoteDetail(
			{ noteId: followersRenote.id, conversationLimit: 20, childrenLimit: 30, childrenPreviewLimit: 5, includeClips: true, forceClips: false },
			makeUser('alice') as never,
			ctx as never,
			{ token: null, errors: ERRORS },
		);

		expect(result.note.isHidden).toBe(true);
		expect(result.note.renote).toBeUndefined();
		expect(result.conversation).toEqual([]);
		expect(result.children).toEqual([]);
		expect(result.childrenPreviews).toEqual({});
		expect(result.clips).toBeNull();
		expect(result.state).toBeNull();
		expect(dbQuery).not.toHaveBeenCalled();
		expect(renoteGetOne).not.toHaveBeenCalled();
	});

	test('preserves dual-parent edge attribution and queries myRenoteId even when renoteCount is 0', async () => {
		const root = makeNote('root', { renoteCount: 0, repliesCount: 0 });
		const childA = makeNote('child-a', { replyId: 'root', renoteCount: 0, repliesCount: 0 });
		const childB = makeNote('child-b', { replyId: 'root', renoteCount: 0, repliesCount: 0 });
		const dualChild = makeNote('dual-child', {
			replyId: 'child-a',
			renoteId: 'child-b',
			text: 'replying to A and quoting B',
		});
		const { ctx, packMany, renoteGetOne } = makeBaseCtx({
			rootNote: root,
			children: [childA, childB],
			edgeRows: [
				{ parentId: 'child-a', childId: 'dual-child' },
				{ parentId: 'child-b', childId: 'dual-child' },
			],
			hydrated: [dualChild],
			hasChildRows: [{ parentId: 'dual-child' }],
			myRenote: { id: 'self-rn-1' },
		});

		const result = await executeNoteDetail(
			{ noteId: 'root', conversationLimit: 20, childrenLimit: 30, childrenPreviewLimit: 5, includeClips: true, forceClips: false },
			makeUser('alice') as never,
			ctx as never,
			{ token: null, errors: ERRORS },
		);

		expect(renoteGetOne).toHaveBeenCalledTimes(1);
		expect(result.state?.myRenoteId).toBe('self-rn-1');
		expect(result.childrenPreviews['child-a'].map(n => n.id)).toEqual(['dual-child']);
		expect(result.childrenPreviews['child-b'].map(n => n.id)).toEqual(['dual-child']);
		expect(result.hasChildrenNoteIds).toEqual(['dual-child']);
		expect(packMany).toHaveBeenCalledTimes(1);
		const packedInput = packMany.mock.calls[0]![0] as MiNote[];
		expect(packedInput.filter(n => n.id === 'dual-child')).toHaveLength(1);
	});

	test('executeNotesChildrenPreviews batches direct replies and quote-renotes, caches empty lists for visible parents, and hides private parents', async () => {
		const visibleWithChildren = makeNote('p-with-children', { userId: 'bob', visibility: 'public' });
		const visibleEmpty = makeNote('p-empty', { userId: 'bob', visibility: 'public' });
		const hiddenByTimeParent = makeNote('p-hidden-before', {
			userId: 'bob',
			visibility: 'public',
			user: makeUser('bob', { makeNotesHiddenBefore: Math.floor(Date.parse('2026-12-25T00:00:00.000Z') / 1000) }) as never,
		});
		const followersByTimeParent = makeNote('p-followers-before', {
			userId: 'carol',
			visibility: 'public',
			user: makeUser('carol', { makeNotesFollowersOnlyBefore: Math.floor(Date.parse('2026-12-25T00:00:00.000Z') / 1000) }) as never,
		});
		const privateParent = makeNote('p-private', { userId: 'carol', visibility: 'followers' });
		const childReply = makeNote('c-reply', { replyId: 'p-with-children', text: 'direct reply' });
		const childQuote = makeNote('c-quote', { renoteId: 'p-with-children', text: 'quote renote' });

		const captured = { sqls: [] as string[], excludedDm: false, calls: 0 };
		let qbStep = 0;
		let capturedEdgeParams: unknown[] = [];
		const dbQuery = vi.fn(async (sql: string, params: unknown[]) => {
			if (sql.includes('ROW_NUMBER() OVER')) {
				capturedEdgeParams = params;
				return [
					{ parentId: 'p-with-children', childId: 'c-reply' },
					{ parentId: 'p-with-children', childId: 'c-quote' },
				];
			}
			if (sql.includes('SELECT DISTINCT "parentId"')) {
				return [{ parentId: 'c-quote' }];
			}
			return [];
		});

		const ctx = {
			serverSettings: { ugcVisibilityForVisitor: 'all' },
			usersRepository: { findOneBy: vi.fn(async ({ id }: { id: string }) => makeUser(id)) },
			cacheService: { userBlockedCache: { fetch: vi.fn(async () => new Set<string>()) } },
			idService: { parse: vi.fn(() => ({ date: new Date('2026-12-24T00:00:00.000Z') })) },
			queryService: {
				generateVisibilityQuery: vi.fn(),
				generateBaseNoteFilteringQuery: vi.fn(),
			},
			notesRepository: {
				createQueryBuilder: vi.fn(() => {
					qbStep += 1;
					if (qbStep === 1) return makeQb([visibleWithChildren, visibleEmpty, hiddenByTimeParent, followersByTimeParent], captured);
					if (qbStep === 3) return makeQb([childReply, childQuote], captured);
					return makeQb([], captured);
				}),
			},
			noteEntityService: {
				packMany: vi.fn(async (notes: MiNote[]) => notes.map(n => makePacked(n))),
				hideNote: vi.fn(),
				isVisibleForMe: vi.fn(async (n: MiNote) => n.id !== privateParent.id && n.id !== followersByTimeParent.id),
			},
			db: { query: dbQuery },
		};

		const res = await executeNotesChildrenPreviews(
			{ noteIds: ['p-with-children', 'p-empty', 'p-hidden-before', 'p-followers-before', 'p-private', 'p-missing'], limitPerNote: 5 },
			makeUser('alice') as never,
			ctx as never,
			{ token: null },
		);

		expect(capturedEdgeParams[0]).toEqual(['p-with-children', 'p-empty']);
		expect(Object.keys(res.childrenPreviews).sort()).toEqual([
			'p-empty',
			'p-followers-before',
			'p-hidden-before',
			'p-missing',
			'p-private',
			'p-with-children',
		]);
		expect(res.childrenPreviews['p-with-children'].map(n => n.id)).toEqual(['c-reply', 'c-quote']);
		expect(res.childrenPreviews['p-empty']).toEqual([]);
		expect(res.childrenPreviews['p-hidden-before']).toEqual([]);
		expect(res.childrenPreviews['p-followers-before']).toEqual([]);
		expect(res.childrenPreviews['p-private']).toEqual([]);
		expect(res.childrenPreviews['p-missing']).toEqual([]);
		expect(res.hasChildrenNoteIds).toEqual(['c-quote']);
	});
});

const PG_INITDB = '/opt/homebrew/bin/initdb';
const PG_CTL = '/opt/homebrew/bin/pg_ctl';
const HAS_LOCAL_PG = existsSync(PG_INITDB) && existsSync(PG_CTL);

describe.skipIf(!HAS_LOCAL_PG)('executeNoteDetail real PostgreSQL integration', () => {
	let pgDir = '';
	let dataSource: DataSource | null = null;

	beforeAll(async () => {
		pgDir = mkdtempSync(join(tmpdir(), 'mk-p1b-pg-'));
		const dataDir = join(pgDir, 'data');
		execFileSync(PG_INITDB, ['-D', dataDir, '-U', 'postgres', '--auth=trust', '--no-locale', '--encoding=UTF8'], { stdio: 'ignore' });
		execFileSync(PG_CTL, ['-D', dataDir, '-l', join(pgDir, 'pg.log'), '-o', `-k ${pgDir} -h ""`, 'start'], { stdio: 'ignore' });

		dataSource = new DataSource({
			type: 'postgres',
			host: pgDir,
			port: 5432,
			username: 'postgres',
			database: 'postgres',
			entities,
			synchronize: true,
		});
		await dataSource.initialize();

		const userRepo = dataSource.getRepository(MiUser);
		await userRepo.insert([
			{ id: 'u-local', username: 'local', usernameLower: 'local', host: null, isSuspended: false, isBot: false, requireSigninToViewContents: false } as never,
			{ id: 'u-remote', username: 'remote', usernameLower: 'remote', host: 'remote.example', isSuspended: false, isBot: false, requireSigninToViewContents: false } as never,
			{ id: 'u-viewer', username: 'viewer', usernameLower: 'viewer', host: null, isSuspended: false, isBot: false, requireSigninToViewContents: false } as never,
		]);
		await dataSource.getRepository(MiUserProfile).insert([
			{ userId: 'u-viewer', mutedInstances: [] } as never,
		]);
		const noteRepo = dataSource.getRepository(MiNote);
		await noteRepo.insert([
			{ id: 'n-001', userId: 'u-local', userHost: null, text: 'root ancestor', visibility: 'public', replyId: null, renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-002', userId: 'u-local', userHost: null, text: 'parent', visibility: 'public', replyId: 'n-001', replyUserId: 'u-local', renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-003', userId: 'u-local', userHost: null, text: 'main', visibility: 'public', replyId: 'n-002', replyUserId: 'u-local', renoteId: null, clippedCount: 2, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-010', userId: 'u-local', userHost: null, text: 'child A', visibility: 'public', replyId: 'n-003', replyUserId: 'u-local', renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-011', userId: 'u-local', userHost: null, text: 'child B', visibility: 'public', replyId: 'n-003', replyUserId: 'u-local', renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-020', userId: 'u-local', userHost: null, text: 'dual reply A quote B', visibility: 'public', replyId: 'n-010', replyUserId: 'u-local', renoteId: 'n-011', renoteUserId: 'u-local', fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-021', userId: 'u-remote', userHost: 'remote.example', text: 'remote reply to child A', visibility: 'public', replyId: 'n-010', replyUserId: 'u-local', renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-022', userId: 'u-local', userHost: null, text: 'secret dm reply to child B', visibility: 'specified', visibleUserIds: ['u-viewer'], replyId: 'n-011', replyUserId: 'u-local', renoteId: null, fileIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-030', userId: 'u-remote', userHost: 'remote.example', text: 'remote depth-3 child', visibility: 'public', replyId: 'n-020', replyUserId: 'u-local', renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-032', userId: 'u-local', userHost: null, text: 'child under secret dm', visibility: 'public', replyId: 'n-022', replyUserId: 'u-local', renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
		]);
		await dataSource.getRepository(MiClip).insert([
			{ id: 'c-1', userId: 'u-viewer', name: 'Clip 1', isPublic: true } as never,
			{ id: 'c-2', userId: 'u-local', name: 'Clip 2', isPublic: true } as never,
		]);
		await dataSource.getRepository(MiClipNote).insert([
			{ id: 'cn-1', clipId: 'c-1', noteId: 'n-003' } as never,
			{ id: 'cn-2', clipId: 'c-2', noteId: 'n-003' } as never,
			{ id: 'cn-3', clipId: 'c-1', noteId: 'n-010' } as never,
		]);
		await dataSource.getRepository(MiClipFavorite).insert([
			{ id: 'cf-1', clipId: 'c-1', userId: 'u-viewer' } as never,
			{ id: 'cf-2', clipId: 'c-1', userId: 'u-local' } as never,
			{ id: 'cf-3', clipId: 'c-2', userId: 'u-local' } as never,
		]);
	}, 30_000);

	afterAll(async () => {
		try {
			if (dataSource?.isInitialized) {
				await dataSource.destroy();
			}
		} finally {
			if (pgDir) {
				try {
					execFileSync(PG_CTL, ['-D', join(pgDir, 'data'), 'stop', '-m', 'immediate'], { stdio: 'ignore' });
				} finally {
					rmSync(pgDir, { recursive: true, force: true });
				}
			}
		}
	});

	test('runs CTE, dual-parent ROW_NUMBER, DM/local filtering, and batched ClipEntityService.packMany on real PostgreSQL', async () => {
		const ds = dataSource!;
		const queryService = new QueryService(
			ds.getRepository(MiUserProfile) as never,
			ds.getRepository(MiFollowing) as never,
			{} as never,
			ds.getRepository(MiBlocking) as never,
			{} as never,
			ds.getRepository(MiMuting) as never,
			{} as never,
			{ blockedHosts: [], ugcVisibilityForVisitor: 'local' } as never,
			{ gen: (ts: number) => String(ts) } as never,
		);
		const clipEntityService = new ClipEntityService(
			ds.getRepository(MiClip) as never,
			ds.getRepository(MiClipNote) as never,
			ds.getRepository(MiClipFavorite) as never,
			{ packMany: vi.fn(async (users: MiUser[]) => users.map(u => ({ id: typeof u === 'string' ? u : u.id }))) } as never,
			{ parse: () => ({ date: new Date('2026-12-24T00:00:00.000Z') }) } as never,
		);
		const makeCtx = (ugcVisibilityForVisitor: 'all' | 'local' | 'none') => {
			queryService['meta'].ugcVisibilityForVisitor = ugcVisibilityForVisitor;
			return {
				serverSettings: { ugcVisibilityForVisitor },
				getterService: {
					getNoteWithRelations: async (id: string) => ds.getRepository(MiNote).findOneOrFail({ where: { id }, relations: { user: true, reply: true, renote: true } }),
				},
				usersRepository: ds.getRepository(MiUser),
				cacheService: { userBlockedCache: { fetch: async () => new Set<string>() } },
				idService: { parse: () => ({ date: new Date('2026-12-24T00:00:00.000Z') }) },
				queryService,
				notesRepository: ds.getRepository(MiNote),
				noteFavoritesRepository: { count: async () => 0 },
				noteThreadMutingsRepository: { count: async () => 0 },
				clipNotesRepository: ds.getRepository(MiClipNote),
				clipsRepository: ds.getRepository(MiClip),
				clipEntityService,
				noteEntityService: {
					pack: async (n: MiNote) => makePacked(n),
					packMany: async (notes: MiNote[]) => notes.map(n => makePacked(n)),
					hideNote: (p: Record<string, unknown>) => { p.text = null; p.isHidden = true; },
					isVisibleForMe: async () => true,
				},
				db: ds,
			};
		};

		const visitorLocal = await executeNoteDetail(
			{ noteId: 'n-003', conversationLimit: 10, childrenLimit: 30, childrenPreviewLimit: 5, includeClips: true, forceClips: false },
			null,
			makeCtx('local') as never,
			{ token: null, errors: ERRORS },
		);
		expect(visitorLocal.conversation.map(n => n.id)).toEqual(['n-002', 'n-001']);
		expect(visitorLocal.children.map(n => n.id)).toEqual(['n-011', 'n-010']);
		expect(visitorLocal.childrenPreviews['n-010'].map(n => n.id)).toEqual(['n-020']);
		expect(visitorLocal.childrenPreviews['n-011'].map(n => n.id)).toEqual(['n-020']);
		expect(visitorLocal.hasChildrenNoteIds).toEqual([]);
		expect(visitorLocal.clips).toHaveLength(2);
		expect(visitorLocal.clips?.find(c => c.id === 'c-1')?.favoritedCount).toBe(2);

		const restrictedViewer = await executeNoteDetail(
			{ noteId: 'n-003', conversationLimit: 10, childrenLimit: 30, childrenPreviewLimit: 5, includeClips: true, forceClips: false },
			{ id: 'u-viewer', host: null } as never,
			makeCtx('all') as never,
			{ token: { permission: ['read:notes'] }, errors: ERRORS },
		);
		expect(restrictedViewer.childrenPreviews['n-010'].map(n => n.id)).toEqual(['n-021', 'n-020']);
		expect(restrictedViewer.childrenPreviews['n-011'].map(n => n.id)).toEqual(['n-020']);
		expect(restrictedViewer.hasChildrenNoteIds).toEqual(['n-020']);
		const c1 = restrictedViewer.clips?.find(c => c.id === 'c-1');
		const c2 = restrictedViewer.clips?.find(c => c.id === 'c-2');
		expect(c1?.favoritedCount).toBe(2);
		expect(c1?.isFavorited).toBe(true);
		expect(c1?.notesCount).toBe(2);
		expect(c2?.isFavorited).toBe(false);
		expect(c2?.notesCount).toBeUndefined();

		const batchPreviews = await executeNotesChildrenPreviews(
			{ noteIds: ['n-010', 'n-011', 'n-021', 'n-022', 'n-nonexistent'], limitPerNote: 5 },
			{ id: 'u-viewer', host: null } as never,
			makeCtx('all') as never,
			{ token: { permission: ['read:notes'] } },
		);
		expect(Object.keys(batchPreviews.childrenPreviews).sort()).toEqual(['n-010', 'n-011', 'n-021', 'n-022', 'n-nonexistent']);
		expect(batchPreviews.childrenPreviews['n-010'].map(n => n.id)).toEqual(['n-021', 'n-020']);
		expect(batchPreviews.childrenPreviews['n-011'].map(n => n.id)).toEqual(['n-020']);
		expect(batchPreviews.childrenPreviews['n-021']).toEqual([]);
		expect(batchPreviews.childrenPreviews['n-022']).toEqual([]);
		expect(batchPreviews.childrenPreviews['n-nonexistent']).toEqual([]);
		expect(batchPreviews.hasChildrenNoteIds).toEqual(['n-020']);
	});

	test('sanitizePackedNotesForViewer hides blocked nested threadRoot and pinnedNotes even when canReadDm is true', async () => {
		const hideNote = vi.fn((p: Record<string, unknown>) => {
			p.text = null;
			p.updatedAt = undefined;
			p.isHidden = true;
		});
		const packed: Record<string, any> = {
			id: 'n-outer',
			userId: 'u-clean',
			visibility: 'public',
			isHidden: false,
			text: 'outer body',
			user: {
				id: 'u-clean',
				host: null,
				pinnedNotes: [
					{
						id: 'n-pinned-blocked',
						userId: 'u-blocker',
						visibility: 'public',
						isHidden: false,
						text: 'secret pinned',
						updatedAt: '2026-12-25T00:00:00.000Z',
						user: { id: 'u-blocker', host: null },
					},
				],
			},
			threadRoot: {
				id: 'n-root-blocked',
				userId: 'u-blocker',
				visibility: 'public',
				isHidden: false,
				text: 'secret root',
				updatedAt: '2026-12-25T00:00:00.000Z',
				reply: {
					id: 'n-grand',
					userId: 'u-clean',
					visibility: 'public',
					isHidden: false,
					text: 'grand',
					user: { id: 'u-clean', host: null },
				},
				user: { id: 'u-blocker', host: null },
			},
		};

		await sanitizePackedNotesForViewer(
			[packed as never],
			[],
			{ id: 'u-viewer' },
			{
				serverSettings: { ugcVisibilityForVisitor: 'all' } as never,
				cacheService: {
					userBlockedCache: { fetch: vi.fn(async () => new Set(['u-blocker'])) },
				} as never,
				noteEntityService: { hideNote } as never,
			},
			null,
		);

		expect(packed.isHidden).toBe(false);
		expect(packed.threadRoot.isHidden).toBe(true);
		expect(packed.threadRoot.text).toBeNull();
		expect(packed.threadRoot.reply).toBeUndefined();
		expect(packed.user.pinnedNotes[0].isHidden).toBe(true);
		expect(packed.user.pinnedNotes[0].text).toBeNull();
	});
});
