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
import { executeUserDetail, executeUserFeaturedNotes } from './user-detail.js';
import { QueryService } from '@/core/QueryService.js';
import { entities } from '@/postgres.js';
import { MiNote } from '@/models/Note.js';
import { MiUser } from '@/models/User.js';
import { MiBlocking, MiFollowing, MiMuting } from '@/models/social-models.js';
import { MiUserProfile } from '@/models/UserProfile.js';

const ERRORS = {
	noSuchUser: { message: 'No such user.', code: 'NO_SUCH_USER', id: '3a1b0cf3-61a9-48b5-9c76-f3ac7422e408' },
	failedToResolveRemoteUser: { message: 'Failed to resolve remote user.', code: 'FAILED_TO_RESOLVE_REMOTE_USER', id: '19623241-36da-4abf-a12b-d189f651fc26' },
};

const PG_INITDB = '/opt/homebrew/bin/initdb';
const PG_CTL = '/opt/homebrew/bin/pg_ctl';
const HAS_LOCAL_PG = existsSync(PG_INITDB) && existsSync(PG_CTL);

function makeSimpleMockNote(note: MiNote) {
	return {
		id: note.id,
		userId: note.userId,
		text: note.text,
		visibility: note.visibility,
		visibleUserIds: note.visibleUserIds,
		channelId: note.channelId ?? null,
		isHidden: false,
		user: {
			id: note.userId,
			username: note.user?.username ?? note.userId,
			host: note.userHost ?? null,
		},
		reply: note.reply ? {
			id: note.reply.id,
			userId: note.reply.userId,
			text: note.reply.text,
			visibility: note.reply.visibility,
			visibleUserIds: note.reply.visibleUserIds,
			channelId: note.reply.channelId ?? null,
			isHidden: false,
			user: {
				id: note.reply.userId,
				username: note.reply.user?.username ?? note.reply.userId,
				host: note.reply.userHost ?? null,
			},
		} : undefined,
	};
}

describe('executeUserDetail', () => {
	test('rejects suspended users for non-moderators and allows them for moderators', async () => {
		const suspended = { id: 'u-susp', username: 'susp', usernameLower: 'susp', host: null, isSuspended: true };
		const ctx = {
			roleService: {
				isModerator: vi.fn(async (me: { isMod?: boolean } | null) => Boolean(me?.isMod)),
			},
			serverSettings: {
				ugcVisibilityForVisitor: 'all',
				enableFanoutTimeline: false,
			},
			usersRepository: {
				findOneBy: vi.fn(async () => suspended),
			},
			perUserPvChart: { commitByVisitor: vi.fn(), commitByUser: vi.fn() },
			userEntityService: {
				pack: vi.fn(async () => ({ id: suspended.id, username: 'susp', pinnedNotes: [] })),
			},
			cacheService: {
				userBlockedCache: { fetch: vi.fn(async () => new Set<string>()) },
			},
			channelMutingService: {
				mutingChannelsCache: { fetch: vi.fn(async () => new Set<string>()) },
			},
		};

		await expect(executeUserDetail(
			{ username: 'susp', host: null, notesLimit: 0, filesLimit: 0, includeFeatured: false, featuredLimit: 0 },
			null,
			ctx as never,
			{ token: null, ip: '127.0.0.1', errors: ERRORS },
		)).rejects.toMatchObject({ code: 'NO_SUCH_USER' });

		const modRes = await executeUserDetail(
			{ username: 'susp', host: null, notesLimit: 0, filesLimit: 0, includeFeatured: false, featuredLimit: 0 },
			{ id: 'u-mod', isMod: true } as never,
			ctx as never,
			{ token: null, ip: null, errors: ERRORS },
		);
		expect(modRes.user.id).toBe('u-susp');
		expect(modRes.notes).toEqual([]);
		expect(modRes.mediaNotes).toBeNull();
		expect(modRes.featuredNotes).toBeNull();
	});

	test('blocks remote lookup for visitors when ugcVisibilityForVisitor is local', async () => {
		const resolveUser = vi.fn();
		const ctx = {
			roleService: { isModerator: vi.fn(async () => false) },
			serverSettings: { ugcVisibilityForVisitor: 'local', enableFanoutTimeline: false },
			remoteUserResolveService: { resolveUser },
			apiLoggerService: { logger: { warn: vi.fn() } },
		};

		await expect(executeUserDetail(
			{ username: 'bob', host: 'remote.example', notesLimit: 10, filesLimit: 0, includeFeatured: false, featuredLimit: 0 },
			null,
			ctx as never,
			{ token: null, ip: '127.0.0.1', errors: ERRORS },
		)).rejects.toMatchObject({ code: 'NO_SUCH_USER' });
		expect(resolveUser).not.toHaveBeenCalled();
	});

	test('returns empty notes and mediaNotes when target user blocks viewer', async () => {
		const target = { id: 'u-alice', username: 'alice', usernameLower: 'alice', host: null, isSuspended: false };
		const ctx = {
			roleService: { isModerator: vi.fn(async () => false) },
			serverSettings: { ugcVisibilityForVisitor: 'all', enableFanoutTimeline: false },
			usersRepository: { findOneBy: vi.fn(async () => target) },
			perUserPvChart: { commitByVisitor: vi.fn(), commitByUser: vi.fn() },
			userEntityService: {
				pack: vi.fn(async () => ({ id: target.id, username: 'alice', pinnedNotes: [] })),
			},
			cacheService: {
				userBlockedCache: { fetch: vi.fn(async () => new Set<string>(['u-alice'])) },
			},
		};

		const res = await executeUserDetail(
			{ username: 'alice', host: null, notesLimit: 10, filesLimit: 10, includeFeatured: true, featuredLimit: 5 },
			{ id: 'u-viewer' } as never,
			ctx as never,
			{ token: null, ip: null, errors: ERRORS },
		);
		expect(res.user.id).toBe('u-alice');
		expect(res.notes).toEqual([]);
		expect(res.mediaNotes).toEqual([]);
		expect(res.featuredNotes).toEqual([]);
	});

	test('sanitizes remote reply text for visitors on the fanout timeline branch', async () => {
		const target = { id: 'u-alice', username: 'alice', usernameLower: 'alice', host: null, isSuspended: false };
		const ctx = {
			roleService: { isModerator: vi.fn(async () => false) },
			serverSettings: { ugcVisibilityForVisitor: 'local', enableFanoutTimeline: true },
			usersRepository: { findOneBy: vi.fn(async () => target) },
			perUserPvChart: { commitByVisitor: vi.fn(), commitByUser: vi.fn() },
			userEntityService: {
				pack: vi.fn(async () => ({ id: target.id, username: 'alice', host: null, pinnedNotes: [] })),
			},
			noteEntityService: {
				hideNote: (note: Record<string, unknown>) => {
					note.isHidden = true;
					note.text = null;
				},
			},
			cacheService: {
				userBlockedCache: { fetch: vi.fn(async () => new Set<string>()) },
				userFollowingsCache: { fetch: vi.fn(async () => ({})) },
			},
			fanoutTimelineEndpointService: {
				timeline: vi.fn(async () => [{
					id: 'n-local-reply',
					userId: 'u-alice',
					text: 'hello remote',
					visibility: 'public',
					visibleUserIds: [],
					channelId: null,
					isHidden: false,
					user: { id: 'u-alice', username: 'alice', host: null },
					reply: {
						id: 'n-remote-parent',
						userId: 'u-remote',
						text: 'should be hidden',
						visibility: 'public',
						visibleUserIds: [],
						channelId: null,
						isHidden: false,
						user: { id: 'u-remote', username: 'remote', host: 'remote.example' },
					},
				}]),
			},
		};

		const res = await executeUserDetail(
			{ username: 'alice', host: null, notesLimit: 10, filesLimit: 0, includeFeatured: false, featuredLimit: 0 },
			null,
			ctx as never,
			{ token: null, ip: '127.0.0.1', errors: ERRORS },
		);
		expect(res.notes[0]?.reply?.isHidden).toBe(true);
		expect(res.notes[0]?.reply?.text).toBeNull();
	});
});

describe.skipIf(!HAS_LOCAL_PG)('executeUserDetail real PostgreSQL integration', () => {
	let pgDir = '';
	let dataSource: DataSource | null = null;

	beforeAll(async () => {
		pgDir = mkdtempSync(join(tmpdir(), 'mk-p3a-pg-'));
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
			{ id: 'u-alice', username: 'alice', usernameLower: 'alice', host: null, isSuspended: false, isBot: false, requireSigninToViewContents: false } as never,
			{ id: 'u-bob', username: 'bob', usernameLower: 'bob', host: null, isSuspended: false, isBot: false, requireSigninToViewContents: false } as never,
			{ id: 'u-follower', username: 'follower', usernameLower: 'follower', host: null, isSuspended: false, isBot: false, requireSigninToViewContents: false } as never,
			{ id: 'u-remote', username: 'remote', usernameLower: 'remote', host: 'remote.example', isSuspended: false, isBot: false, requireSigninToViewContents: false } as never,
		]);
		await dataSource.getRepository(MiUserProfile).insert([
			{ userId: 'u-alice', mutedInstances: [] } as never,
			{ userId: 'u-bob', mutedInstances: [] } as never,
			{ userId: 'u-follower', mutedInstances: [] } as never,
		]);
		await dataSource.getRepository(MiFollowing).insert([
			{ id: 'f-1', followerId: 'u-follower', followeeId: 'u-alice', followerHost: null, followeeHost: null } as never,
		]);
		await dataSource.getRepository(MiNote).insert([
			{ id: 'n-001', userId: 'u-alice', userHost: null, text: 'public note', visibility: 'public', replyId: null, renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-002', userId: 'u-alice', userHost: null, text: 'followers note', visibility: 'followers', replyId: null, renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-003', userId: 'u-alice', userHost: null, text: 'secret dm', visibility: 'specified', visibleUserIds: ['u-bob'], replyId: null, renoteId: null, fileIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-004', userId: 'u-alice', userHost: null, text: 'media note', visibility: 'public', replyId: null, renoteId: null, fileIds: ['file-1'], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: ['image/png'], reactions: {}, hasPoll: false } as never,
			{ id: 'n-005', userId: 'u-remote', userHost: 'remote.example', text: 'remote parent', visibility: 'public', replyId: null, renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
			{ id: 'n-006', userId: 'u-alice', userHost: null, text: 'reply to remote', visibility: 'public', replyId: 'n-005', replyUserId: 'u-remote', renoteId: null, fileIds: [], visibleUserIds: [], mentions: [], tags: [], reactionAndUserPairCache: [], emojis: [], attachedFileTypes: [], reactions: {}, hasPoll: false } as never,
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

	test('filters followers-only, DMs, media notes, and visitor-restricted nested replies on real PostgreSQL', async () => {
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
		const ctx = {
			roleService: { isModerator: vi.fn(async () => false) },
			serverSettings: { ugcVisibilityForVisitor: 'local', enableFanoutTimeline: false },
			usersRepository: ds.getRepository(MiUser),
			notesRepository: ds.getRepository(MiNote),
			queryService,
			perUserPvChart: { commitByVisitor: vi.fn(), commitByUser: vi.fn() },
			idService: { gen: (ts: number) => String(ts) },
			channelMutingService: { mutingChannelsCache: { fetch: vi.fn(async () => new Set<string>()) } },
			cacheService: {
				userBlockedCache: { fetch: vi.fn(async () => new Set<string>()) },
				userBlockingCache: { fetch: vi.fn(async () => new Set<string>()) },
				userMutingsCache: { fetch: vi.fn(async () => new Set<string>()) },
				renoteMutingsCache: { fetch: vi.fn(async () => new Set<string>()) },
				userFollowingsCache: {
					fetch: vi.fn(async (id: string) => {
						const rows = await ds.getRepository(MiFollowing).findBy({ followerId: id });
						return Object.fromEntries(rows.map(row => [row.followeeId, true]));
					}),
				},
				userProfileCache: { fetch: vi.fn(async (id: string) => await ds.getRepository(MiUserProfile).findOneByOrFail({ userId: id })) },
			},
			userEntityService: {
				pack: vi.fn(async (user: MiUser) => ({ id: user.id, username: user.username, host: user.host, pinnedNotes: [] })),
			},
			noteEntityService: {
				packMany: vi.fn(async (notes: MiNote[]) => notes.map(makeSimpleMockNote)),
				hideNote: (note: Record<string, unknown>) => {
					note.isHidden = true;
					note.text = null;
				},
			},
		};

		const visitorRes = await executeUserDetail(
			{ username: 'alice', host: null, notesLimit: 10, filesLimit: 10, includeFeatured: false, featuredLimit: 0 },
			null,
			ctx as never,
			{ token: null, ip: '1.2.3.4', errors: ERRORS },
		);
		expect(visitorRes.notes.map(n => n.id)).toEqual(['n-006', 'n-004', 'n-001']);
		expect(visitorRes.mediaNotes?.map(n => n.id)).toEqual(['n-004']);
		expect(visitorRes.notes[0]?.reply?.isHidden).toBe(true);
		expect(ctx.perUserPvChart.commitByVisitor).toHaveBeenCalledTimes(1);

		const followerRes = await executeUserDetail(
			{ username: 'alice', host: null, notesLimit: 10, filesLimit: 10, includeFeatured: false, featuredLimit: 0 },
			{ id: 'u-follower' } as never,
			ctx as never,
			{ token: { permission: ['read:account', 'read:notes'] }, ip: null, errors: ERRORS },
		);
		expect(followerRes.notes.map(n => n.id)).toEqual(['n-006', 'n-004', 'n-002', 'n-001']);
		expect(followerRes.notes.some(n => n.id === 'n-003')).toBe(false);
		expect(followerRes.notes[0]?.reply?.isHidden).toBe(false);
	});

	test('executeUserFeaturedNotes excludes narrowed non-public, channel, and time-restricted notes', async () => {
		const capturedWhere: string[] = [];
		const rows = [
			{
				id: 'n-pub',
				userId: 'alice',
				visibility: 'public',
				channelId: null,
				user: { id: 'alice', username: 'alice', makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: null },
			},
			{
				id: 'n-narrowed-time',
				userId: 'alice',
				visibility: 'public',
				channelId: null,
				user: { id: 'alice', username: 'alice', makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: 1800000000 },
			},
			{
				id: 'n-followers',
				userId: 'alice',
				visibility: 'followers',
				channelId: null,
				user: { id: 'alice', username: 'alice', makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: null },
			},
			{
				id: 'n-channel',
				userId: 'alice',
				visibility: 'public',
				channelId: 'ch-1',
				user: { id: 'alice', username: 'alice', makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: null },
			},
		];
		const qb: Record<string, any> = {};
		const chain = () => qb;
		qb.where = vi.fn(chain);
		qb.andWhere = vi.fn((sql: string) => {
			capturedWhere.push(sql);
			return qb;
		});
		qb.innerJoinAndSelect = vi.fn(chain);
		qb.leftJoinAndSelect = vi.fn(chain);
		qb.getMany = vi.fn(async () => rows);

		const generateUgcVisibilityQueryForVisitor = vi.fn();
		const res = await executeUserFeaturedNotes(
			{ userId: 'alice', limit: 10 },
			null,
			{
				featuredService: { getPerUserNotesRanking: vi.fn(async () => rows.map(r => r.id)) },
				notesRepository: { createQueryBuilder: vi.fn(() => qb) },
				queryService: {
					generateBlockedHostQueryForNote: vi.fn(),
					generateSuspendedUserQueryForNote: vi.fn(),
					generateUgcVisibilityQueryForVisitor,
				},
				idService: { parse: () => ({ date: new Date('2026-01-01T00:00:00.000Z') }) },
				serverSettings: { ugcVisibilityForVisitor: 'all' },
				cacheService: {
					userBlockedCache: { fetch: vi.fn(async () => new Set<string>()) },
					userMutingsCache: { fetch: vi.fn(async () => new Set<string>()) },
				},
				noteEntityService: {
					packMany: vi.fn(async (notes: any[]) => notes.map(n => ({ id: n.id, userId: n.userId, visibility: n.visibility, isHidden: false, user: { id: n.userId, host: null } }))),
					hideNote: vi.fn(),
				},
			} as never,
			null,
		);

		expect(capturedWhere).toContain("note.visibility = 'public'");
		expect(capturedWhere).toContain('note.channelId IS NULL');
		expect(generateUgcVisibilityQueryForVisitor).toHaveBeenCalledTimes(1);
		expect(res.map(n => n.id)).toEqual(['n-pub']);
	});
});
