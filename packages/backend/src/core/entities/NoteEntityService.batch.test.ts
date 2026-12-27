/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiChannel } from '@/models/social-models.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';
import Connection from '@/server/api/stream/Connection.js';
import { NoteStreamingHidingService } from '@/server/api/stream/NoteStreamingHidingService.js';
import { NoteEntityService } from './NoteEntityService.js';

function makeNote(overrides: Partial<MiNote> = {}): MiNote {
	return {
		id: 'note-1',
		userId: 'author-1',
		userHost: null,
		user: null,
		text: 'hello',
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		clippedCount: 0,
		pageCount: 0,
		reactions: {},
		reactionAndUserPairCache: [],
		lastReactionsBufferId: null,
		emojis: [],
		tags: [],
		fileIds: [],
		attachedFileTypes: [],
		visibleUserIds: [],
		mentions: [],
		mentionedRemoteUsers: '[]',
		hasPoll: false,
		replyId: null,
		reply: null,
		replyUserId: null,
		replyUserHost: null,
		renoteId: null,
		renote: null,
		renoteUserId: null,
		renoteUserHost: null,
		renoteChannelId: null,
		channelId: null,
		channel: null,
		threadId: null,
		uri: null,
		url: null,
		name: null,
		updatedAt: null,
		history: null,
		...overrides,
	} as MiNote;
}

function createService(overrides: {
	usersRepository?: Record<string, unknown>;
	notesRepository?: Record<string, unknown>;
	followingsRepository?: Record<string, unknown>;
	noteReactionsRepository?: Record<string, unknown>;
	channelsRepository?: Record<string, unknown>;
	userEntityService?: Record<string, unknown>;
	customEmojiService?: Record<string, unknown>;
	cacheService?: Record<string, unknown>;
} = {}) {
	const services: Record<string, unknown> = {
		UserEntityService: overrides.userEntityService ?? { packMany: vi.fn().mockResolvedValue([]) },
		DriveFileEntityService: { packManyByIdsMap: vi.fn().mockResolvedValue(new Map()) },
		CacheService: overrides.cacheService ?? {
			userBlockingCache: { fetch: vi.fn() },
			userBlockedCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
		},
		CustomEmojiService: overrides.customEmojiService ?? {
			prefetchEmojis: vi.fn().mockResolvedValue(new Set()),
			parseEmojiStr: vi.fn().mockReturnValue({ name: null, host: null }),
		},
		ReactionService: {
			convertLegacyReaction: (r: string) => r,
			decodeReaction: vi.fn().mockReturnValue({}),
		},
		ReactionsBufferingService: {
			getMany: vi.fn().mockResolvedValue(new Map()),
			getDeltas: vi.fn(),
			mergeReactions: (r: Record<string, number>) => r,
			getPairs: (note: MiNote) => note.reactionAndUserPairCache,
		},
		IdService: {
			gen: () => 'old-id',
			parse: () => ({ date: new Date(Date.now() - 60_000) }),
		},
	};
	const moduleRef = { get: (name: string) => services[name] };

	const service = new NoteEntityService(
		moduleRef as never,
		{ enableReactionsBuffering: false } as never,
		(overrides.usersRepository ?? { findOneByOrFail: vi.fn().mockResolvedValue({ id: 'viewer' }) }) as never,
		(overrides.notesRepository ?? {}) as never,
		(overrides.followingsRepository ?? { exists: vi.fn().mockResolvedValue(true), count: vi.fn() }) as never,
		{ findBy: vi.fn().mockResolvedValue([]) } as never,
		{ findBy: vi.fn().mockResolvedValue([]) } as never,
		(overrides.noteReactionsRepository ?? { findOneBy: vi.fn(), findBy: vi.fn().mockResolvedValue([]) }) as never,
		(overrides.channelsRepository ?? { findBy: vi.fn().mockResolvedValue([]), findOneBy: vi.fn() }) as never,
	);
	service.onModuleInit();
	return service;
}

describe('NoteEntityService batching and visibility optimizations', () => {
	test('coalesces concurrent DB-fallback populateMyReaction calls for the same note into one findBy query', async () => {
		const noteReactionsRepository = {
			findOneBy: vi.fn(),
			findBy: vi.fn().mockResolvedValue([
				{ noteId: 'renote-1', userId: 'u1', reaction: '👍' },
				{ noteId: 'renote-1', userId: 'u25', reaction: '❤' },
			]),
		};
		const service = createService({ noteReactionsRepository });

		const renote = {
			id: 'renote-1',
			reactions: { '👍': 20, '❤': 10 },
		};
		const results = await Promise.all(
			Array.from({ length: 50 }, (_, i) => service.populateMyReaction(renote, `u${i}`)),
		);

		expect(noteReactionsRepository.findBy).toHaveBeenCalledTimes(1);
		expect(noteReactionsRepository.findOneBy).not.toHaveBeenCalled();
		expect(results[0]).toBeUndefined();
		expect(results[1]).toBe('👍');
		expect(results[25]).toBe('❤');
		expect(results[49]).toBeUndefined();
	});

	test('packMany reuses loaded reply/renote users, batches channels without fallback, and passes intra-batch missingEmojiKeys', async () => {
		const author = { id: 'u-author', host: null, emojis: [] } as unknown as MiUser;
		const replyUser = { id: 'u-reply', host: null, emojis: [] } as unknown as MiUser;
		const renoteUser = { id: 'u-renote', host: null, emojis: [] } as unknown as MiUser;
		const channelA = { id: 'ch-1', name: 'Channel A', color: '#000', isSensitive: false, allowRenoteToExternal: true, userId: 'u-author' } as unknown as MiChannel;

		const replyNote = makeNote({ id: 'n-reply', userId: 'u-reply', user: replyUser, channelId: 'ch-missing' });
		const renoteNote = makeNote({ id: 'n-renote', userId: 'u-renote', user: renoteUser, channelId: 'ch-1' });
		const topNote = makeNote({
			id: 'n-top',
			userId: 'u-author',
			user: author,
			replyId: 'n-reply',
			reply: replyNote,
			replyUserId: 'u-reply',
			renoteId: 'n-renote',
			renote: renoteNote,
			renoteUserId: 'u-renote',
			channelId: 'ch-1',
		});

		const channelsRepository = {
			findBy: vi.fn().mockResolvedValue([channelA]),
			findOneBy: vi.fn(),
		};
		const userEntityService = {
			packMany: vi.fn().mockResolvedValue([
				{ id: 'u-author' },
				{ id: 'u-reply' },
				{ id: 'u-renote' },
			]),
		};
		const missingSet = new Set(['missing remote.example']);
		const customEmojiService = {
			prefetchEmojis: vi.fn().mockResolvedValue(missingSet),
			parseEmojiStr: vi.fn().mockReturnValue({ name: null, host: null }),
		};

		const service = createService({ channelsRepository, userEntityService, customEmojiService });
		const packSpy = vi.fn().mockResolvedValue({ id: 'packed' });
		Object.defineProperty(service, 'pack', { value: packSpy });

		await service.packMany([replyNote, topNote], { id: 'viewer' });

		expect(channelsRepository.findBy).toHaveBeenCalledTimes(1);
		expect(channelsRepository.findOneBy).not.toHaveBeenCalled();

		const packedUsersArg = userEntityService.packMany.mock.calls[0][0] as Array<MiUser | string>;
		expect(packedUsersArg).toEqual(expect.arrayContaining([author, replyUser, renoteUser]));
		expect(packedUsersArg.every(u => typeof u === 'object')).toBe(true);

		const hint = packSpy.mock.calls[0][2]._hint_;
		expect(hint.channels.has('ch-missing')).toBe(true);
		expect(hint.channels.get('ch-missing')).toBeNull();
		expect(hint.channels.get('ch-1')).toBe(channelA);
		expect(hint.missingEmojiKeys).toBe(missingSet);
	});

	test('isVisibleForMe skips dead userBlockingCache lookup and uses followingsRepository.exists', async () => {
		const userBlockingCache = { fetch: vi.fn() };
		const userBlockedCache = { fetch: vi.fn().mockResolvedValue(new Set()) };
		const followingsRepository = {
			exists: vi.fn().mockResolvedValue(true),
			count: vi.fn(),
		};
		const service = createService({
			cacheService: { userBlockingCache, userBlockedCache },
			followingsRepository,
		});

		const visible = await service.isVisibleForMe(makeNote({ visibility: 'followers' }), 'viewer');

		expect(visible).toBe(true);
		expect(userBlockingCache.fetch).not.toHaveBeenCalled();
		expect(followingsRepository.exists).toHaveBeenCalledTimes(1);
		expect(followingsRepository.count).not.toHaveBeenCalled();
	});

	test('batch-fetches threadRoot once in packMany when threadId differs from replyId', async () => {
		const rootUser = { id: 'u-root' } as MiUser;
		const midUser = { id: 'u-mid' } as MiUser;
		const childUser = { id: 'u-child' } as MiUser;
		const rootNote = makeNote({ id: 'root-1', userId: 'u-root', user: rootUser });
		const directParent = makeNote({ id: 'mid-1', userId: 'u-mid', user: midUser, replyId: 'root-1', threadId: 'root-1' });
		const deepReply = makeNote({
			id: 'child-1',
			userId: 'u-child',
			user: childUser,
			replyId: 'mid-1',
			reply: directParent,
			threadId: 'root-1',
		});
		const shallowReply = makeNote({
			id: 'child-direct',
			userId: 'u-child',
			user: childUser,
			replyId: 'root-1',
			reply: rootNote,
			threadId: 'root-1',
		});
		const notesRepository = {
			findBy: vi.fn().mockResolvedValue([rootNote]),
		};
		const userEntityService = {
			packMany: vi.fn().mockResolvedValue([
				{ id: 'u-child' },
				{ id: 'u-mid' },
				{ id: 'u-root' },
			]),
		};
		const service = createService({ notesRepository, userEntityService });
		const packSpy = vi.fn().mockResolvedValue({ id: 'packed' });
		Object.defineProperty(service, 'pack', { value: packSpy });

		await service.packMany([deepReply, shallowReply], { id: 'viewer' });

		expect(notesRepository.findBy).toHaveBeenCalledTimes(1);
		const hint = packSpy.mock.calls[0][2]._hint_;
		expect(hint.threadRoots.get('root-1')).toBe(rootNote);
	});

	function createPerfNoteHarness(notesInDb: any[] = []) {
		const followingsMap = { 'author-1': { withReplies: true } };
		const cacheService = {
			userFollowingsCache: {
				isInitialized: () => true,
				fetch: vi.fn(async () => followingsMap),
				getFromMemory: vi.fn(() => followingsMap),
			},
			userBlockingCache: { isInitialized: () => true, fetch: vi.fn(async () => new Set<string>()), getFromMemory: vi.fn(() => new Set<string>()) },
			userBlockedCache: { isInitialized: () => true, fetch: vi.fn(async () => new Set<string>()), getFromMemory: vi.fn(() => new Set<string>()) },
			userMutingsCache: { isInitialized: () => true, fetch: vi.fn(async () => new Set<string>()), getFromMemory: vi.fn(() => new Set<string>()) },
			renoteMutingsCache: { isInitialized: () => true, fetch: vi.fn(async () => new Set<string>()), getFromMemory: vi.fn(() => new Set<string>()) },
		};
		const customEmojiService = {
			parseEmojiStr: vi.fn((str: string, defaultHost: string | null) => {
				const [name, host] = str.split('@');
				return { name, host: host ?? defaultHost };
			}),
			prefetchEmojis: vi.fn(async () => new Set<string>()),
			populateEmojis: vi.fn(async (_names: string[], _defaultHost?: string | null, _missingKeys?: Set<string>): Promise<Record<string, string>> => ({})),
		};
		const driveFileEntityService = {
			pack: vi.fn(async () => null),
			packManyByIdsMap: vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, { id }]))),
		};
		const userEntityService = {
			pack: vi.fn(async (u: any) => ({ id: typeof u === 'string' ? u : u.id })),
			packMany: vi.fn(async (users: any[]) => users.map(u => ({ id: u.id }))),
			packManyAsMap: vi.fn(async (users: any[]) => new Map(users.map(u => [u.id, { id: u.id }]))),
		};
		const federatedInstanceService = {
			prefetchHosts: vi.fn(async () => {}),
			fetch: vi.fn(async () => null),
			getCached: vi.fn(() => undefined),
		};
		const reactionsBufferingService = {
			get: vi.fn(async () => ({ deltas: {}, pairs: [], pairChanges: new Map() })),
			getMany: vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, { deltas: {}, pairs: [], pairChanges: new Map() }]))),
			getDeltas: vi.fn(() => ({})),
			mergeReactions: vi.fn((src: Record<string, number>) => src),
			getPairs: vi.fn((note: any) => note.reactionAndUserPairCache ?? []),
		};
		const reactionService = {
			convertLegacyReaction: (r: string) => r,
			convertLegacyReactions: (r: Record<string, number>) => r,
			decodeReaction: (str: string) => {
				const m = str.match(/^:([\w+-]+)(?:@([\w.-]+))?:$/);
				return m ? { reaction: `:${m[1]}@${m[2] ?? '.'}:`, name: m[1], host: m[2] ?? null } : { reaction: str };
			},
		};
		const services: Record<string, any> = {
			UserEntityService: userEntityService,
			DriveFileEntityService: driveFileEntityService,
			CacheService: cacheService,
			CustomEmojiService: customEmojiService,
			FederatedInstanceService: federatedInstanceService,
			IdService: { parse: () => ({ date: new Date() }), gen: vi.fn((t: number) => String(t)) },
			ReactionService: reactionService,
			ReactionsBufferingService: reactionsBufferingService,
			RoleService: { getUserBadgeRoles: vi.fn(async () => []) },
		};
		const notesRepository = {
			find: vi.fn(async () => notesInDb),
			findBy: vi.fn(async () => notesInDb),
			findOneBy: vi.fn(async ({ id }: any) => notesInDb.find(n => n.id === id) ?? null),
		};
		const followingsRepository = {
			findBy: vi.fn(async () => []),
			findOneBy: vi.fn(async () => null),
		};
		const pollsRepository = {
			findBy: vi.fn(async () => []),
			findOneBy: vi.fn(async () => null),
		};
		const pollVotesRepository = {
			findBy: vi.fn(async () => []),
			findOneBy: vi.fn(async () => null),
		};
		const noteReactionsRepository = {
			findBy: vi.fn(async () => []),
			findOneBy: vi.fn(async () => null),
		};
		const channelsRepository = {
			findBy: vi.fn(async () => []),
			findOneBy: vi.fn(async () => null),
		};

		const svc = new NoteEntityService(
			{ get: (name: string) => services[name] } as any,
			{} as any,
			{ findBy: vi.fn(async () => []), findOneBy: vi.fn(async () => null) } as any,
			notesRepository as any,
			followingsRepository as any,
			pollsRepository as any,
			pollVotesRepository as any,
			noteReactionsRepository as any,
			channelsRepository as any,
		);
		svc.onModuleInit();

		return {
			svc,
			followingsMap,
			cacheService,
			customEmojiService,
			driveFileEntityService,
			followingsRepository,
			noteReactionsRepository,
		};
	}

	function makeSampleNote(overrides: Record<string, any>) {
		return {
			id: 'n1',
			createdAt: new Date('2025-01-01T00:00:00Z'),
			userId: 'author-1',
			userHost: null,
			user: { id: 'author-1', username: 'author1', host: null },
			text: 'hello',
			cw: null,
			visibility: 'public',
			localOnly: false,
			reactionAcceptance: null,
			renoteCount: 0,
			repliesCount: 0,
			clippedCount: 0,
			reactions: {},
			reactionAndUserPairCache: [],
			lastReactionsBufferId: null,
			emojis: [],
			tags: [],
			fileIds: [],
			visibleUserIds: [],
			mentions: [],
			mentionedRemoteUsers: '[]',
			hasPoll: false,
			replyId: null,
			reply: null,
			replyUserId: null,
			replyUserHost: null,
			renoteId: null,
			renote: null,
			renoteUserId: null,
			renoteUserHost: null,
			channelId: null,
			channel: null,
			threadId: null,
			uri: null,
			url: null,
			updatedAt: null,
			...overrides,
		};
	}

	test('packMany deduplicates repeated fileIds passed to driveFileEntityService.packManyByIdsMap', async () => {
		const { svc, driveFileEntityService } = createPerfNoteHarness();
		const notes = [
			makeSampleNote({ id: 'n1', fileIds: ['file-a', 'file-b'] }),
			makeSampleNote({ id: 'n2', fileIds: ['file-b', 'file-c', 'file-a'] }),
		];

		await svc.packMany(notes as any, { id: 'viewer' } as any);

		expect(driveFileEntityService.packManyByIdsMap).toHaveBeenCalledTimes(1);
		const passedIds = driveFileEntityService.packManyByIdsMap.mock.calls[0][0];
		expect(passedIds).toHaveLength(3);
		expect(new Set(passedIds)).toEqual(new Set(['file-a', 'file-b', 'file-c']));
	});

	test('packMany preloads myFollowings once for shouldHideNote without per-note cache lookups', async () => {
		const { svc, followingsMap, cacheService, followingsRepository } = createPerfNoteHarness();
		const shouldHideSpy = vi.spyOn(svc, 'shouldHideNote');
		const notes = [
			makeSampleNote({ id: 'n1', visibility: 'followers', userId: 'author-1' }),
			makeSampleNote({ id: 'n2', visibility: 'followers', userId: 'author-2', user: { id: 'author-2', username: 'author2', host: null } }),
			makeSampleNote({ id: 'n3', visibility: 'followers', userId: 'author-1' }),
			makeSampleNote({ id: 'n4', visibility: 'specified', userId: 'author-2', visibleUserIds: ['viewer'], user: { id: 'author-2', username: 'author2', host: null } }),
		];

		await svc.packMany(notes as any, { id: 'viewer' } as any);

		expect(cacheService.userFollowingsCache.fetch).toHaveBeenCalledTimes(1);
		expect(followingsRepository.findBy).not.toHaveBeenCalled();
		expect(shouldHideSpy).toHaveBeenCalledTimes(4);
		for (const call of shouldHideSpy.mock.calls) {
			expect(call[2]).toBe(followingsMap);
		}
	});

	test('fetchDiffs batches emoji prefetching once, resolves reactionEmojis instead of Promises, and avoids serial isVisibleForMe lookups', async () => {
		const n1 = makeSampleNote({ id: 'd1', visibility: 'public', reactions: { ':wave@remote.example:': 1 } });
		const n2 = makeSampleNote({ id: 'd2', visibility: 'public', reactions: { ':cat@remote.example:': 2 } });
		const { svc, cacheService, customEmojiService } = createPerfNoteHarness([n1, n2]);
		customEmojiService.populateEmojis.mockImplementation(async (names: string[]) => {
			const map: Record<string, string> = {};
			for (const n of names) map[n] = `https://remote.example/emoji/${n}.png`;
			return map;
		});
		const visibleSpy = vi.spyOn(svc, 'isVisibleForMe').mockResolvedValue(true);

		const diffs = await svc.fetchDiffs(['d1', 'd2'], 'viewer');

		expect(diffs).toHaveLength(2);
		expect(visibleSpy).not.toHaveBeenCalled();
		expect(cacheService.userBlockedCache.fetch).toHaveBeenCalledTimes(1);
		expect(customEmojiService.prefetchEmojis).toHaveBeenCalledTimes(1);
		expect(diffs[0].reactionEmojis).not.toBeInstanceOf(Promise);
		expect(JSON.parse(JSON.stringify(diffs[0])).reactionEmojis).toEqual({
			'wave@remote.example': 'https://remote.example/emoji/wave@remote.example.png',
		});
		expect(JSON.parse(JSON.stringify(diffs[1])).reactionEmojis).toEqual({
			'cat@remote.example': 'https://remote.example/emoji/cat@remote.example.png',
		});
	});

	test('pack hides blocked author note content, updatedAt, and edit history when withHistory is requested', async () => {
		const editedNote = makeSampleNote({
			id: 'n-blocked-edit',
			userId: 'u-blocker',
			user: { id: 'u-blocker', username: 'blocker', host: null },
			text: 'latest secret edit',
			updatedAt: new Date('2026-12-25T10:00:00.000Z'),
			history: [{ createdAt: '2026-12-25T09:00:00.000Z', text: 'prior revision', cw: null, fileIds: [] }],
		});
		const { svc, cacheService } = createPerfNoteHarness([editedNote]);
		cacheService.userBlockedCache.fetch.mockResolvedValue(new Set(['u-blocker']));
		const notesRepoFindOne = vi.fn();
		Object.assign(svc['notesRepository'], { findOne: notesRepoFindOne });

		const packed = await svc.pack(editedNote as never, { id: 'viewer' }, { detail: true, withHistory: true });

		expect(packed.isHidden).toBe(true);
		expect(packed.text).toBeNull();
		expect(packed.updatedAt).toBeUndefined();
		expect(packed.history).toBeUndefined();
		expect(notesRepoFindOne).not.toHaveBeenCalled();
	});

	test('NoteStreamingHidingService hides narrowed or blocked threadRoot and Connection blocks noteStream updates for blocked viewers', async () => {
		const { svc, cacheService } = createPerfNoteHarness();
		cacheService.userBlockedCache.fetch.mockResolvedValue(new Set(['u-root-blocker']));
		const hidingSvc = new NoteStreamingHidingService({ ugcVisibilityForVisitor: 'all' } as never, svc);

		const streamedNote: Record<string, any> = {
			id: 'n-leaf',
			userId: 'u-leaf',
			createdAt: '2026-12-25T12:00:00.000Z',
			visibility: 'public',
			text: 'public reply',
			user: { id: 'u-leaf', host: null },
			reply: {
				id: 'n-mid',
				userId: 'u-mid',
				createdAt: '2026-12-25T11:00:00.000Z',
				visibility: 'public',
				text: 'public mid',
				user: { id: 'u-mid', host: null },
			},
			threadRoot: {
				id: 'n-root',
				userId: 'u-root-blocker',
				createdAt: '2026-12-25T10:00:00.000Z',
				visibility: 'public',
				text: 'secret blocked root',
				updatedAt: '2026-12-25T10:30:00.000Z',
				user: { id: 'u-root-blocker', host: null },
			},
		};

		const filtered = await hidingSvc.filter(streamedNote as never, 'viewer');
		expect(filtered).not.toBeNull();
		expect(filtered!.text).toBe('public reply');
		expect(filtered!.threadRoot?.isHidden).toBe(true);
		expect(filtered!.threadRoot?.text).toBeNull();
		expect(filtered!.threadRoot?.updatedAt).toBeUndefined();

		const conn = Object.create(Connection.prototype) as Connection;
		const sendMessageToWs = vi.fn();
		Object.assign(conn, {
			user: { id: 'viewer' },
			token: null,
			meta: { ugcVisibilityForVisitor: 'all' },
			userIdsWhoBlockingMe: new Set(['u-root-blocker']),
			following: {},
		});
		Object.defineProperty(conn, 'sendMessageToWs', { value: sendMessageToWs });
		await conn['onNoteStreamMessage']({
			type: 'updated',
			body: {
				id: 'n-root',
				userId: 'u-root-blocker',
				userHost: null,
				channelId: null,
				visibility: 'public',
				visibleUserIds: [],
				body: { text: 'edited secret' },
			},
		} as never);
		expect(sendMessageToWs).not.toHaveBeenCalled();
	});

	test('hides nested remote reply, renote, and threadRoot for anonymous visitors under ugcVisibilityForVisitor=local while keeping signed-in views unhidden', async () => {
		const { svc } = createPerfNoteHarness();
		Object.assign(svc['meta'], { ugcVisibilityForVisitor: 'local' });
		const hidingSvc = new NoteStreamingHidingService({ ugcVisibilityForVisitor: 'local' } as never, svc);

		const localReplyWithRemoteContext = {
			id: 'n-local-leaf',
			userId: 'u-local',
			createdAt: '2026-12-26T12:00:00.000Z',
			visibility: 'public',
			text: 'local comment',
			user: { id: 'u-local', host: null },
			reply: {
				id: 'n-remote-reply',
				userId: 'u-remote-1',
				createdAt: '2026-12-26T11:00:00.000Z',
				visibility: 'public',
				text: 'remote parent body',
				user: { id: 'u-remote-1', host: 'remote.example' },
			},
			renote: {
				id: 'n-remote-quote',
				userId: 'u-remote-2',
				createdAt: '2026-12-26T10:00:00.000Z',
				visibility: 'public',
				text: 'remote quoted body',
				hasPoll: true,
				clippedCount: 3,
				reactions: { '❤️': 1 },
				reactionEmojis: { custom: 'https://other.example/custom.png' },
				reactionCount: 1,
				myReaction: '❤️',
				reactionAndUserPairCache: ['u-reactor/❤️'],
				user: { id: 'u-remote-2', host: 'other.example' },
			},
			threadRoot: {
				id: 'n-remote-root',
				userId: 'u-remote-3',
				createdAt: '2026-12-26T09:00:00.000Z',
				visibility: 'public',
				text: 'remote thread root body',
				reactionAndUserPairCache: ['u-root-reactor/👍'],
				reactions: { '👍': 1 },
				reactionCount: 1,
				user: { id: 'u-remote-3', host: 'root.example' },
			},
		};

		const visitorStreamed = await hidingSvc.filter(localReplyWithRemoteContext as never, null);
		expect(visitorStreamed?.text).toBe('local comment');
		expect(visitorStreamed?.reply?.isHidden).toBe(true);
		expect(visitorStreamed?.reply?.text).toBeNull();
		expect(visitorStreamed?.renote?.isHidden).toBe(true);
		expect(visitorStreamed?.renote?.text).toBeNull();
		expect(visitorStreamed?.renote?.reactionAndUserPairCache).toBeUndefined();
		expect(visitorStreamed?.renote?.reactions).toEqual({});
		expect(visitorStreamed?.renote?.reactionEmojis).toEqual({});
		expect(visitorStreamed?.renote?.reactionCount).toBe(0);
		expect(visitorStreamed?.renote?.myReaction).toBeUndefined();
		expect(visitorStreamed?.renote?.hasPoll).toBeUndefined();
		expect(visitorStreamed?.renote?.clippedCount).toBeUndefined();
		expect(visitorStreamed?.threadRoot?.isHidden).toBe(true);
		expect(visitorStreamed?.threadRoot?.text).toBeNull();
		expect(visitorStreamed?.threadRoot?.reactionAndUserPairCache).toBeUndefined();
		expect(visitorStreamed?.threadRoot?.reactions).toEqual({});
		expect(visitorStreamed?.threadRoot?.reactionCount).toBe(0);

		const signedInStreamed = await hidingSvc.filter(localReplyWithRemoteContext as never, 'viewer');
		expect(signedInStreamed?.reply?.isHidden).toBeUndefined();
		expect(signedInStreamed?.reply?.text).toBe('remote parent body');
		expect(signedInStreamed?.renote?.text).toBe('remote quoted body');
		expect(signedInStreamed?.renote?.reactionAndUserPairCache).toEqual(['u-reactor/❤️']);
		expect(signedInStreamed?.threadRoot?.text).toBe('remote thread root body');
	});

	test('fetchDiffs enforces block checks across specified and followers notes, token DM read scope, visitor local mode, and author visibility policies', async () => {
		const dmNote = makeSampleNote({
			id: 'dm-1',
			userId: 'author-open',
			visibility: 'specified',
			channelId: null,
			visibleUserIds: ['viewer'],
			reactions: { '👍': 1 },
		});
		const blockedSpecified = makeSampleNote({
			id: 'spec-blocked',
			userId: 'author-blocker',
			visibility: 'specified',
			channelId: null,
			visibleUserIds: ['viewer'],
		});
		const blockedFollowersMention = makeSampleNote({
			id: 'foll-blocked',
			userId: 'author-blocker',
			visibility: 'followers',
			mentions: ['viewer'],
		});
		const remotePublic = makeSampleNote({
			id: 'remote-pub',
			userId: 'author-remote',
			userHost: 'remote.example',
			visibility: 'public',
		});
		const signinOnlyPublic = makeSampleNote({
			id: 'signin-pub',
			userId: 'author-signin',
			visibility: 'public',
		});
		const followersDowngradedPublic = makeSampleNote({
			id: 'downgraded-pub',
			userId: 'author-downgrade',
			visibility: 'public',
		});
		const hiddenByTimePublic = makeSampleNote({
			id: 'hidden-pub',
			userId: 'author-hidden',
			visibility: 'public',
		});

		const { svc, cacheService } = createPerfNoteHarness([
			dmNote,
			blockedSpecified,
			blockedFollowersMention,
			remotePublic,
			signinOnlyPublic,
			followersDowngradedPublic,
			hiddenByTimePublic,
		]);
		Object.assign(svc['meta'], { ugcVisibilityForVisitor: 'local' });
		Object.assign(svc['idService'], { parse: () => ({ date: new Date(Date.now() - 60_000) }) });
		cacheService.userBlockedCache.fetch.mockResolvedValue(new Set(['author-blocker']));
		cacheService.userFollowingsCache.fetch.mockResolvedValue({} as never);
		Object.assign(svc['usersRepository'], {
			find: vi.fn(async () => [
				{ id: 'author-open', requireSigninToViewContents: false, makeNotesFollowersOnlyBefore: null, makeNotesHiddenBefore: null },
				{ id: 'author-blocker', requireSigninToViewContents: false, makeNotesFollowersOnlyBefore: null, makeNotesHiddenBefore: null },
				{ id: 'author-remote', requireSigninToViewContents: false, makeNotesFollowersOnlyBefore: null, makeNotesHiddenBefore: null },
				{ id: 'author-signin', requireSigninToViewContents: true, makeNotesFollowersOnlyBefore: null, makeNotesHiddenBefore: null },
				{ id: 'author-downgrade', requireSigninToViewContents: false, makeNotesFollowersOnlyBefore: -1, makeNotesHiddenBefore: null },
				{ id: 'author-hidden', requireSigninToViewContents: false, makeNotesFollowersOnlyBefore: null, makeNotesHiddenBefore: -1 },
			]),
			findOneByOrFail: vi.fn(async () => ({ id: 'viewer', host: null })),
		});

		const restrictedTokenDiffs = await svc.fetchDiffs(
			['dm-1', 'spec-blocked', 'foll-blocked', 'remote-pub', 'signin-pub', 'downgraded-pub', 'hidden-pub'],
			'viewer',
			{ permission: ['write:reactions'] },
		);
		expect(restrictedTokenDiffs.map(d => d.id)).toEqual(['remote-pub', 'signin-pub']);

		const fullTokenDiffs = await svc.fetchDiffs(
			['dm-1', 'spec-blocked', 'foll-blocked', 'remote-pub', 'signin-pub', 'downgraded-pub', 'hidden-pub'],
			'viewer',
			{ permission: ['read:account'] },
		);
		expect(fullTokenDiffs.map(d => d.id)).toEqual(['dm-1', 'remote-pub', 'signin-pub']);

		cacheService.userFollowingsCache.fetch.mockResolvedValue({ 'author-downgrade': true } as never);
		const followerDiffs = await svc.fetchDiffs(
			['dm-1', 'spec-blocked', 'foll-blocked', 'remote-pub', 'signin-pub', 'downgraded-pub', 'hidden-pub'],
			'viewer',
			null,
		);
		expect(followerDiffs.map(d => d.id)).toEqual(['dm-1', 'remote-pub', 'signin-pub', 'downgraded-pub']);

		const visitorDiffs = await svc.fetchDiffs(
			['dm-1', 'spec-blocked', 'foll-blocked', 'remote-pub', 'signin-pub', 'downgraded-pub', 'hidden-pub'],
			null,
			null,
		);
		expect(visitorDiffs).toEqual([]);
	});
});

