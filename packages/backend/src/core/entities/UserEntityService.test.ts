/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { In } from 'typeorm';
import { describe, expect, test, vi } from 'vitest';
import type { MiUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import { NoteEntityService } from './NoteEntityService.js';
import { UserEntityService } from './UserEntityService.js';

function createQuery(rows: Record<string, string>[] = []) {
	return {
		select: vi.fn().mockReturnThis(),
		where: vi.fn().mockReturnThis(),
		andWhere: vi.fn().mockReturnThis(),
		innerJoinAndSelect: vi.fn().mockReturnThis(),
		orderBy: vi.fn().mockReturnThis(),
		getRawMany: vi.fn().mockResolvedValue(rows),
		getMany: vi.fn().mockResolvedValue([]),
	};
}

function createService() {
	const followed = createQuery([{ f_followerId: 'follower' }]);
	const requestsFromYou = createQuery([{ f_followeeId: 'request-to' }]);
	const requestsToYou = createQuery([{ f_followerId: 'request-from' }]);
	const blocking = createQuery([{ b_blockeeId: 'blocked-by-me' }]);
	const blocked = createQuery([{ b_blockerId: 'blocking-me' }]);
	const muted = createQuery([{ m_muteeId: 'muted' }]);
	const renoteMuted = createQuery([{ m_muteeId: 'renote-muted' }]);
	const pinQuery = createQuery();
	const following = { followerId: 'me', followeeId: 'followee', notify: 'normal', withReplies: true };
	const users = { findBy: vi.fn().mockResolvedValue([]) };
	const followings = {
		findBy: vi.fn().mockResolvedValue([following]),
		createQueryBuilder: vi.fn().mockReturnValue(followed),
	};
	const followRequests = {
		createQueryBuilder: vi.fn().mockReturnValueOnce(requestsFromYou).mockReturnValueOnce(requestsToYou),
	};
	const blockings = {
		createQueryBuilder: vi.fn().mockReturnValueOnce(blocking).mockReturnValueOnce(blocked),
	};
	const mutings = { createQueryBuilder: vi.fn().mockReturnValue(muted) };
	const renoteMutings = { createQueryBuilder: vi.fn().mockReturnValue(renoteMuted) };
	const pins = { createQueryBuilder: vi.fn().mockReturnValue(pinQuery) };
	const profiles = { findBy: vi.fn().mockResolvedValue([]), findOneByOrFail: vi.fn() };
	const memos = { findBy: vi.fn().mockResolvedValue([]), findOneBy: vi.fn() };
	const notePacking = { packMany: vi.fn().mockResolvedValue([]) };
	const services: Record<string, unknown> = {
		RoleService: {
			isModerator: vi.fn().mockResolvedValue(false),
			getUserBadgeRoles: vi.fn().mockResolvedValue([]),
			getUserPolicies: vi.fn().mockResolvedValue({ canPublicNote: true, chatAvailability: 'available' }),
			getUserRoles: vi.fn().mockResolvedValue([]),
		},
		CustomEmojiService: { populateEmojis: vi.fn().mockResolvedValue({}), prefetchEmojis: vi.fn().mockResolvedValue(undefined) },
		IdService: { parse: vi.fn().mockReturnValue({ date: new Date('2026-01-01T00:00:00Z') }) },
		NoteEntityService: notePacking,
	};
	const service = new UserEntityService(
		{ get: (name: string) => services[name] } as never,
		{ url: 'https://example.com', host: 'example.com' } as never,
		{} as never,
		{} as never,
		users as never,
		{} as never,
		followings as never,
		followRequests as never,
		blockings as never,
		mutings as never,
		renoteMutings as never,
		pins as never,
		profiles as never,
		memos as never,
	);
	service.onModuleInit();

	return {
		service, users, followings, followRequests, blockings, mutings, renoteMutings, pins, profiles, memos, following, pinQuery, notePacking, services,
		queries: { followed, requestsFromYou, requestsToYou, blocking, blocked, muted, renoteMuted },
	};
}

const user = {
	id: 'target',
	username: 'alice',
	name: 'Alice',
	host: null,
	avatarId: null,
	avatarDecorations: [],
	emojis: [],
	requireSigninToViewContents: false,
	followingCount: 2,
	followersCount: 4,
} as unknown as MiUser;

describe(UserEntityService, () => {
	describe('UserLite packing', () => {
		test.each([undefined, {}, { schema: undefined }, { schema: 'UserLite' as const }])('defaults to lightweight output without detail queries: %j', async options => {
			const { service, profiles, memos, pins, followings, followRequests, blockings, mutings, renoteMutings } = createService();
			const me = { id: 'me' };

			const expected = await service.pack(user, me, { schema: 'UserLite' });
			await expect(service.pack(user, me, options)).resolves.toEqual(expected);
			await expect(service.packMany([user], me, options)).resolves.toEqual([expected]);

			expect(profiles.findBy).not.toHaveBeenCalled();
			expect(profiles.findOneByOrFail).not.toHaveBeenCalled();
			expect(memos.findBy).not.toHaveBeenCalled();
			expect(memos.findOneBy).not.toHaveBeenCalled();
			expect(pins.createQueryBuilder).not.toHaveBeenCalled();
			expect(followings.findBy).not.toHaveBeenCalled();
			for (const repository of [followings, followRequests, blockings, mutings, renoteMutings]) {
				expect(repository.createQueryBuilder).not.toHaveBeenCalled();
			}
		});

		test('anonymous batches do not fetch profiles', async () => {
			const { service, profiles } = createService();

			await expect(service.packMany([user])).resolves.toEqual([await service.pack(user)]);
			expect(profiles.findBy).not.toHaveBeenCalled();
		});

		test('empty batches perform no database reads even for detailed output', async () => {
			const { service, users, profiles, memos, pins, followings } = createService();

			await expect(service.packMany([], { id: 'me' }, { schema: 'UserDetailed' })).resolves.toEqual([]);
			expect(users.findBy).not.toHaveBeenCalled();
			expect(profiles.findBy).not.toHaveBeenCalled();
			expect(memos.findBy).not.toHaveBeenCalled();
			expect(pins.createQueryBuilder).not.toHaveBeenCalled();
			expect(followings.findBy).not.toHaveBeenCalled();
		});
	});

	test('detailed packing keeps profile and memo output while fetching only target memos', async () => {
		const { service, profiles, memos } = createService();
		profiles.findBy.mockResolvedValue([{
			userId: user.id,
			description: 'About Alice',
			followingVisibility: 'public',
			followersVisibility: 'public',
		}]);
		memos.findBy.mockResolvedValue([{ targetUserId: user.id, memo: 'Remember Alice' }]);

		const result = await service.packMany([user], { id: 'me' }, { schema: 'UserDetailed' });

		expect(result[0]).toMatchObject({ id: user.id, description: 'About Alice', memo: 'Remember Alice', followingCount: 2, followersCount: 4 });
		expect(profiles.findBy).toHaveBeenCalledWith({ userId: In([user.id]) });
		expect(memos.findBy).toHaveBeenCalledWith({ userId: 'me', targetUserId: In([user.id]) });
		expect(profiles.findOneByOrFail).not.toHaveBeenCalled();
		expect(memos.findOneBy).not.toHaveBeenCalled();
	});

	test.each([null, { id: 'me' }])('batches and sorts detailed users\' pinned notes for viewer %j', async me => {
		const { service, profiles, pins, pinQuery, notePacking } = createService();
		const otherUser = { ...user, id: 'other' };
		profiles.findBy.mockResolvedValue([user, otherUser].map(u => ({ userId: u.id })));
		const older = { id: 'older-note' };
		const newer = { id: 'newer-note' };
		const other = { id: 'other-note' };
		pinQuery.getMany.mockResolvedValue([
			{ id: '01', userId: user.id, noteId: older.id, note: older },
			{ id: '02', userId: otherUser.id, noteId: other.id, note: other },
			{ id: '03', userId: user.id, noteId: newer.id, note: newer },
		]);
		notePacking.packMany.mockImplementation(async notes => notes);

		const packed = await service.packMany([user, otherUser], me, { schema: 'UserDetailed' });

		expect(packed.map(u => u.pinnedNoteIds)).toEqual([[newer.id, older.id], [other.id]]);
		expect(packed.map(u => u.pinnedNotes)).toEqual([[newer, older], [other]]);
		expect(pins.createQueryBuilder).toHaveBeenCalledExactlyOnceWith('pin');
		expect(pinQuery.where).toHaveBeenCalledExactlyOnceWith('pin.userId IN (:...userIds)', { userIds: [user.id, otherUser.id] });
		expect(pinQuery.innerJoinAndSelect).toHaveBeenCalledExactlyOnceWith('pin.note', 'note');
		expect(notePacking.packMany).toHaveBeenCalledWith([newer, older], me, { detail: true });
		expect(notePacking.packMany).toHaveBeenCalledWith([other], me, { detail: true });
	});

	test('anonymous detailed packing still hides followers-only pinned note contents', async () => {
		const { service, services, users, profiles, pinQuery } = createService();
		profiles.findBy.mockResolvedValue([{ userId: user.id }]);
		users.findBy.mockResolvedValue([user]);
		const publicNote = {
			id: 'public-note', userId: user.id, userHost: null, visibility: 'public', text: 'Public content',
			fileIds: [], tags: [], mentions: [], emojis: [], reactions: {}, reactionAndUserPairCache: [],
		} as unknown as MiNote;
		const privateNote = { ...publicNote, id: 'private-note', visibility: 'followers', text: 'Private content' } as MiNote;
		pinQuery.getMany.mockResolvedValue([
			{ id: '01', userId: user.id, noteId: publicNote.id, note: publicNote },
			{ id: '02', userId: user.id, noteId: privateNote.id, note: privateNote },
		]);
		services.UserEntityService = service;
		services.ReactionService = { convertLegacyReactions: (reactions: Record<string, number>) => reactions };
		services.ReactionsBufferingService = { mergeReactions: (reactions: Record<string, number>) => reactions };
		const noteService = new NoteEntityService(
			{ get: (name: string) => services[name] } as never,
			{ enableReactionsBuffering: false } as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
		);
		services.NoteEntityService = noteService;
		noteService.onModuleInit();
		service.onModuleInit();

		const [packed] = await service.packMany([user], null, { schema: 'UserDetailed' });

		expect(packed.pinnedNoteIds).toEqual([privateNote.id, publicNote.id]);
		expect(packed.pinnedNotes[0]).toMatchObject({ id: privateNote.id, text: null, isHidden: true, files: [] });
		expect(packed.pinnedNotes[1]).toMatchObject({ id: publicNote.id, text: 'Public content' });
	});

	describe('getRelations', () => {
		test('scopes all queries to targets and preserves relationship directions, order, and self results', async () => {
			const { service, followings, following, queries } = createService();
			const targets = ['followee', 'follower', 'request-to', 'request-from', 'blocked-by-me', 'blocking-me', 'muted', 'renote-muted', 'stranger', 'me', 'followee'];

			const result = await service.getRelations('me', targets);

			expect([...result.keys()]).toEqual([...new Set(targets)]);
			const expectedFlags = new Map([
				['followee', 'isFollowing'],
				['follower', 'isFollowed'],
				['request-to', 'hasPendingFollowRequestFromYou'],
				['request-from', 'hasPendingFollowRequestToYou'],
				['blocked-by-me', 'isBlocking'],
				['blocking-me', 'isBlocked'],
				['muted', 'isMuted'],
				['renote-muted', 'isRenoteMuted'],
			]);
			for (const target of new Set(targets)) {
				const expected = {
					id: target,
					following: target === 'followee' ? following : null,
					isFollowing: false,
					isFollowed: false,
					hasPendingFollowRequestFromYou: false,
					hasPendingFollowRequestToYou: false,
					isBlocking: false,
					isBlocked: false,
					isMuted: false,
					isRenoteMuted: false,
				};
				const trueFlag = expectedFlags.get(target);
				expect(result.get(target)).toEqual({ ...expected, ...(trueFlag ? { [trueFlag]: true } : {}) });
			}
			expect(followings.findBy).toHaveBeenCalledWith({ followerId: 'me', followeeId: In(targets) });
			for (const [query, targetColumn] of [
				[queries.followed, 'f.followerId'],
				[queries.requestsFromYou, 'f.followeeId'],
				[queries.requestsToYou, 'f.followerId'],
				[queries.blocking, 'b.blockeeId'],
				[queries.blocked, 'b.blockerId'],
				[queries.muted, 'm.muteeId'],
				[queries.renoteMuted, 'm.muteeId'],
			] as const) {
				expect(query.andWhere).toHaveBeenCalledWith(`${targetColumn} IN (:...targets)`, { targets });
			}
		});

		test('returns an empty map without querying when there are no targets', async () => {
			const { service, followings, followRequests, blockings, mutings, renoteMutings } = createService();

			await expect(service.getRelations('me', [])).resolves.toEqual(new Map());
			expect(followings.findBy).not.toHaveBeenCalled();
			for (const repository of [followings, followRequests, blockings, mutings, renoteMutings]) {
				expect(repository.createQueryBuilder).not.toHaveBeenCalled();
			}
		});
	});

	test('exposes pendingReceivedFollowRequestsCount and hasPendingReceivedFollowRequest from one count query', async () => {
		const followRequests = { countBy: vi.fn().mockResolvedValue(4) };
		const services: Record<string, unknown> = {
			RoleService: {
				isModerator: vi.fn().mockResolvedValue(false),
				isAdministrator: vi.fn().mockResolvedValue(false),
				getUserBadgeRoles: vi.fn().mockResolvedValue([]),
				getUserPolicies: vi.fn().mockResolvedValue({ canPublicNote: true, chatAvailability: 'available' }),
				getUserRoles: vi.fn().mockResolvedValue([]),
			},
			CustomEmojiService: { populateEmojis: vi.fn().mockResolvedValue({}), prefetchEmojis: vi.fn().mockResolvedValue(undefined) },
			IdService: { parse: vi.fn().mockReturnValue({ date: new Date('2026-01-01T00:00:00Z') }) },
			NoteEntityService: { packMany: vi.fn().mockResolvedValue([]) },
			AnnouncementService: { getUnreadAnnouncements: vi.fn().mockResolvedValue([]) },
			ChatService: {
				getUnreadFlags: vi.fn().mockResolvedValue({ hasUnreadChatMessages: true, hasUnreadDirectMessages: false }),
			},
			AvatarDecorationService: { getAll: vi.fn().mockResolvedValue([]) },
		};
		const redis = { get: vi.fn().mockResolvedValue(null), xlen: vi.fn().mockResolvedValue(0) };
		const service = new UserEntityService(
			{ get: (name: string) => services[name] } as never,
			{ url: 'https://example.com', host: 'example.com' } as never,
			{} as never,
			redis as never,
			{} as never,
			{} as never,
			{} as never,
			followRequests as never,
			{} as never,
			{} as never,
			{} as never,
			{ createQueryBuilder: vi.fn().mockReturnValue(createQuery()) } as never,
			{ findOneByOrFail: vi.fn().mockResolvedValue({
				userId: user.id,
				description: null,
				location: null,
				birthday: null,
				lang: 'ja',
				fields: [],
				verifiedLinks: [],
				pinnedPageId: null,
				publicReactions: true,
				followersVisibility: 'public',
				followingVisibility: 'public',
				twoFactorEnabled: false,
				usePasswordLessLogin: false,
				followedMessage: null,
				injectFeaturedNote: false,
				receiveAnnouncementEmail: false,
				alwaysMarkNsfw: false,
				autoSensitive: false,
				carefulBot: false,
				autoAcceptFollowed: false,
				followApprovalLocalSeconds: null,
				followApprovalRemoteSeconds: null,
				noCrawle: false,
				preventAiLearning: false,
				mutedWords: [],
				hardMutedWords: [],
				mutedInstances: [],
				notificationRecieveConfig: {},
				emailNotificationTypes: [],
				achievements: [],
				loggedInDates: [],
			}) } as never,
			{ findOneBy: vi.fn().mockResolvedValue(null) } as never,
		);
		service.onModuleInit();

		const packed = await service.pack(user, { id: user.id }, { schema: 'MeDetailed' });
		expect(packed.hasPendingReceivedFollowRequest).toBe(true);
		expect(packed.pendingReceivedFollowRequestsCount).toBe(4);
		expect(followRequests.countBy).toHaveBeenCalledExactlyOnceWith({ followeeId: user.id });
		expect(packed.hasUnreadChatMessages).toBe(true);
		expect(packed.hasUnreadDirectMessages).toBe(false);
		const chatMock = services.ChatService as { getUnreadFlags: ReturnType<typeof vi.fn> };
		expect(chatMock.getUnreadFlags).toHaveBeenCalledExactlyOnceWith(user.id);
	});

	test('getNotificationsInfo separates total unread count from non-direct unread count', async () => {
		const streamEntries: [string, string[]][] = [
			['300-0', ['data', JSON.stringify({ id: 'n3', type: 'mention', noteId: 'dm-1', isDirectMessage: true })]],
			['200-0', ['data', JSON.stringify({ id: 'n2', type: 'reaction', noteId: 'pub-1', isDirectMessage: false })]],
			['100-0', ['data', JSON.stringify({ id: 'n1', type: 'follow' })]],
		];
		const redis = {
			get: vi.fn().mockResolvedValue('100-0'),
			xrevrange: vi.fn().mockResolvedValue(streamEntries),
		};
		const service = new UserEntityService(
			{ get: () => ({}) } as never,
			{ url: 'https://example.com', host: 'example.com' } as never,
			{} as never,
			redis as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
		);

		const info = await service.getNotificationsInfo('alice');
		expect(info).toEqual({
			hasUnread: true,
			unreadCount: 2,
			unreadNonDirectCount: 1,
		});

		redis.get.mockResolvedValueOnce('200-0');
		redis.xrevrange.mockResolvedValueOnce([streamEntries[0], streamEntries[1]]);
		const dmOnly = await service.getNotificationsInfo('alice');
		expect(dmOnly).toEqual({
			hasUnread: true,
			unreadCount: 1,
			unreadNonDirectCount: 0,
		});
	});

	test('caps read user emojis at MAX_USER_EMOJIS (128) in pack and packMany', async () => {
		const { service, services } = createService();
		const customEmoji = services.CustomEmojiService as {
			populateEmojis: ReturnType<typeof vi.fn>;
			prefetchEmojis: ReturnType<typeof vi.fn>;
			parseEmojiStr?: (e: string, host: string | null) => { name: string; host: string };
		};
		customEmoji.parseEmojiStr = vi.fn((name: string) => ({ name, host: 'example.com' }));
		const manyEmojis = Array.from({ length: 200 }, (_, i) => `emoji_${i}`);
		const overLimitUser = { ...user, emojis: manyEmojis } as unknown as MiUser;

		await service.pack(overLimitUser, null, { schema: 'UserLite' });
		expect(customEmoji.populateEmojis).toHaveBeenCalledWith(manyEmojis.slice(0, 128), null);

		await service.packMany([overLimitUser], null, { schema: 'UserLite' });
		expect(customEmoji.prefetchEmojis).toHaveBeenCalledWith(
			manyEmojis.slice(0, 128).map(name => ({ name, host: 'example.com' })),
		);
	});

	test('skipCardExtras skips pinned notes/pages and remote movedTo resolution while prefetching remote roles and preserving input order', async () => {
		const { service, services, users, profiles, pins, notePacking } = createService();
		const roleMock = services.RoleService as { prefetchUserAssigns?: ReturnType<typeof vi.fn> };
		roleMock.prefetchUserAssigns = vi.fn().mockResolvedValue(undefined);
		const apPerson = {
			resolvePerson: vi.fn().mockRejectedValue(new Error('should not hit remote AP')),
			fetchPerson: vi.fn().mockRejectedValue(new Error('should not fetch aliases')),
		};
		services.ApPersonService = apPerson;
		services.PageEntityService = { pack: vi.fn().mockRejectedValue(new Error('should not pack pinned page')) };
		services.FederatedInstanceService = {
			prefetchHosts: vi.fn().mockResolvedValue(undefined),
			federatedInstanceCache: { getFromMemory: () => null, fetch: vi.fn().mockResolvedValue(null) },
		};
		service.onModuleInit();

		const remoteA = {
			...user,
			id: 'u-remote-a',
			host: 'remote.example',
			movedToUri: 'https://dead.example/users/moved',
			alsoKnownAs: ['https://other.example/users/aka'],
		} as unknown as MiUser;
		const localB = { ...user, id: 'u-local-b', host: null } as unknown as MiUser;
		users.findBy.mockResolvedValue([localB, remoteA]);
		profiles.findBy.mockResolvedValue([
			{ userId: remoteA.id, description: 'Remote bio', pinnedPageId: 'page-1', followingVisibility: 'public', followersVisibility: 'public', fields: [], verifiedLinks: [] },
			{ userId: localB.id, description: 'Local bio', pinnedPageId: null, followingVisibility: 'public', followersVisibility: 'public', fields: [], verifiedLinks: [] },
		]);

		const packed = await service.packMany(['u-remote-a', 'u-local-b'], { id: 'me' }, {
			schema: 'UserDetailed',
			skipCardExtras: true,
		});

		expect(packed.map(u => u.id)).toEqual(['u-remote-a', 'u-local-b']);
		expect(packed[0]).toMatchObject({
			id: 'u-remote-a',
			description: 'Remote bio',
			movedTo: null,
			alsoKnownAs: null,
			pinnedNoteIds: [],
			pinnedNotes: [],
			pinnedPageId: null,
			pinnedPage: null,
		});
		expect(roleMock.prefetchUserAssigns).toHaveBeenCalledWith(['u-remote-a', 'u-local-b']);
		expect(pins.createQueryBuilder).not.toHaveBeenCalled();
		expect(notePacking.packMany).not.toHaveBeenCalled();
		expect(apPerson.resolvePerson).not.toHaveBeenCalled();
		expect(apPerson.fetchPerson).not.toHaveBeenCalled();
	});

	test('rewrites legacy internal /proxy/ avatarUrl and bannerUrl only when externalMediaProxyEnabled is true', async () => {
		const makeWithConfig = (cfg: Record<string, unknown>) => {
			const profiles = {
				findBy: vi.fn().mockResolvedValue([{ userId: 'u-legacy', followingVisibility: 'public', followersVisibility: 'public' }]),
				findOneByOrFail: vi.fn().mockResolvedValue({ userId: 'u-legacy', followingVisibility: 'public', followersVisibility: 'public' }),
			};
			const pins = { createQueryBuilder: vi.fn().mockReturnValue(createQuery()) };
			const services: Record<string, unknown> = {
				RoleService: {
					isModerator: vi.fn().mockResolvedValue(false),
					getUserBadgeRoles: vi.fn().mockResolvedValue([]),
					getUserPolicies: vi.fn().mockResolvedValue({ canPublicNote: true, chatAvailability: 'available' }),
					getUserRoles: vi.fn().mockResolvedValue([]),
				},
				CustomEmojiService: { populateEmojis: vi.fn().mockResolvedValue({}), prefetchEmojis: vi.fn().mockResolvedValue(undefined) },
				IdService: { parse: vi.fn().mockReturnValue({ date: new Date('2026-01-01T00:00:00Z') }) },
				NoteEntityService: { packMany: vi.fn().mockResolvedValue([]) },
			};
			const service = new UserEntityService(
				{ get: (name: string) => services[name] } as never,
				cfg as never,
				{} as never,
				{} as never,
				{} as never,
				{} as never,
				{} as never,
				{} as never,
				{} as never,
				{} as never,
				{} as never,
				pins as never,
				profiles as never,
				{ findBy: vi.fn().mockResolvedValue([]) } as never,
			);
			service.onModuleInit();
			return service;
		};

		const legacyUser = {
			...user,
			id: 'u-legacy',
			avatarId: 'av-1',
			avatarUrl: 'HTTPS://pari.cafe/proxy/image.webp?url=https%3A%2F%2Fremote.example%2Fa.png',
			bannerId: 'bn-1',
			bannerUrl: 'https://pari.cafe/proxy/avatar.webp?url=https%3A%2F%2Fremote.example%2Fb.png',
		} as unknown as MiUser;
		const originUser = {
			...user,
			id: 'u-origin',
			avatarId: 'av-2',
			avatarUrl: 'https://pari.cafe/proxy/image.webp?url=https%3A%2F%2Fremote.example%2Fa.png&origin=1',
			bannerId: 'bn-2',
			bannerUrl: 'https://eu-federal-media.pari.network/files/banner.webp',
		} as unknown as MiUser;
		const localPathUser = {
			...user,
			id: 'u-local-path',
			avatarId: 'av-3',
			avatarUrl: 'https://pari.cafe/files/avatar.webp',
			bannerId: null,
			bannerUrl: null,
		} as unknown as MiUser;
		const identiconUser = {
			...user,
			id: 'u-identicon',
			avatarId: null,
			avatarUrl: 'https://pari.cafe/proxy/unused.webp',
		} as unknown as MiUser;

		const enabledSvc = makeWithConfig({
			url: 'https://pari.cafe/',
			host: 'pari.cafe',
			externalMediaProxyEnabled: true,
			mediaProxy: 'https://resp.pari.network/',
		});
		const packedLite = await enabledSvc.pack(legacyUser, null, { schema: 'UserLite' });
		expect(packedLite.avatarUrl).toBe('https://resp.pari.network/image.webp?url=https%3A%2F%2Fremote.example%2Fa.png');

		const [packedDetailed] = await enabledSvc.packMany([legacyUser], null, { schema: 'UserDetailed' });
		expect(packedDetailed.avatarUrl).toBe('https://resp.pari.network/image.webp?url=https%3A%2F%2Fremote.example%2Fa.png');
		expect(packedDetailed.bannerUrl).toBe('https://resp.pari.network/avatar.webp?url=https%3A%2F%2Fremote.example%2Fb.png');

		const [packedOrigin] = await enabledSvc.packMany([originUser], null, { schema: 'UserDetailed' });
		expect(packedOrigin.avatarUrl).toBe(originUser.avatarUrl);
		expect(packedOrigin.bannerUrl).toBe(originUser.bannerUrl);

		const packedLocalPath = await enabledSvc.pack(localPathUser, null, { schema: 'UserLite' });
		expect(packedLocalPath.avatarUrl).toBe('https://pari.cafe/files/avatar.webp');

		const packedIdenticon = await enabledSvc.pack(identiconUser, null, { schema: 'UserLite' });
		expect(packedIdenticon.avatarUrl).toBe(enabledSvc.getIdenticonUrl(identiconUser));

		const disabledSvc = makeWithConfig({
			url: 'https://pari.cafe',
			host: 'pari.cafe',
			externalMediaProxyEnabled: false,
			mediaProxy: 'https://resp.pari.network',
		});
		const disabledLite = await disabledSvc.pack(legacyUser, null, { schema: 'UserLite' });
		expect(disabledLite.avatarUrl).toBe(legacyUser.avatarUrl);
	});
});
