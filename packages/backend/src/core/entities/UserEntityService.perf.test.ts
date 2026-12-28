/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { UserEntityService } from './UserEntityService.js';

function createMockCache(data: Record<string, string[]>) {
	return {
		isInitialized: () => true,
		fetch: vi.fn(async (key: string) => new Set(data[key] ?? [])),
		getFromMemory: vi.fn((key: string) => new Set(data[key] ?? [])),
	};
}

function makeRawQb() {
	const qb: any = {
		select: () => qb,
		where: () => qb,
		andWhere: () => qb,
		getRawMany: vi.fn(async () => []),
	};
	return qb;
}

function createHarness() {
	const redisStore = new Map<string, string>();
	const redisClient: any = new EventEmitter();
	redisClient.get = vi.fn(async (k: string) => redisStore.get(k) ?? null);
	redisClient.mget = vi.fn(async (...keys: string[]) => keys.map(k => redisStore.get(k) ?? null));
	redisClient.set = vi.fn(async () => 'OK');
	redisClient.del = vi.fn(async () => 1);
	redisClient.incr = vi.fn(async () => 1);
	redisClient.eval = vi.fn(async () => 1);
	redisClient.xlen = vi.fn(async () => 0);
	redisClient.xrevrange = vi.fn(async () => []);

	const blockingsRepository: any = {
		findBy: vi.fn(async () => []),
		findOneBy: vi.fn(async () => null),
	};
	const mutingsRepository: any = {
		findBy: vi.fn(async () => []),
		findOneBy: vi.fn(async () => null),
	};
	const renoteMutingsRepository: any = {
		findBy: vi.fn(async () => []),
		findOneBy: vi.fn(async () => null),
	};
	const followingsRepository: any = {
		findBy: vi.fn(async () => []),
		findOneBy: vi.fn(async () => null),
		createQueryBuilder: vi.fn(() => makeRawQb()),
	};
	const followRequestsRepository: any = {
		findBy: vi.fn(async () => []),
		findOneBy: vi.fn(async () => null),
		countBy: vi.fn(async () => 0),
		createQueryBuilder: vi.fn(() => makeRawQb()),
	};
	const findOneProfile = vi.fn(async () => ({
		userId: 'u1',
		description: 'bio',
		fields: [],
		verifiedLinks: [],
		location: null,
		birthday: null,
		lang: null,
		publicReactions: false,
		followingVisibility: 'public',
		followersVisibility: 'public',
		chatScope: 'everyone',
		pinnedPageId: null,
		url: null,
		uri: null,
		email: null,
		emailVerified: false,
		twoFactorEnabled: false,
		usePasswordLessLogin: false,
		securityKeysAvailable: false,
		mutingNotificationTypes: [],
		mutedWords: [],
		hardMutedWords: [],
		mutedInstances: [],
		notificationRecieveConfig: {},
		emailNotificationTypes: [],
		achievements: [],
		loggedInDates: [],
		followedMessage: null,
		injectFeaturedNote: false,
		carefulBot: false,
		autoAcceptFollowed: false,
		followApprovalLocalSeconds: null,
		followApprovalRemoteSeconds: null,
		noCrawle: false,
		moderationNote: '',
		alwaysMarkNsfw: false,
		autoSensitive: false,
		receiveAnnouncementEmail: false,
		preventAiLearning: true,
	}));
	const userProfilesRepository: any = {
		findBy: vi.fn(async () => []),
		findOneBy: findOneProfile,
		findOneByOrFail: findOneProfile,
	};
	const userMemosRepository: any = {
		findBy: vi.fn(async () => []),
		findOneBy: vi.fn(async () => null),
	};
	const userNotePiningsRepository: any = {
		createQueryBuilder: vi.fn(() => {
			const qb: any = {
				innerJoinAndSelect: () => qb,
				where: () => qb,
				orderBy: () => qb,
				getMany: async () => [],
			};
			return qb;
		}),
	};

	const cacheService: any = {
		userBlockingCache: createMockCache({ viewer: ['u2'] }),
		userBlockedCache: createMockCache({ viewer: [] }),
		userMutingsCache: createMockCache({ viewer: ['u1'] }),
		renoteMutingsCache: createMockCache({ viewer: [] }),
		userFollowingsCache: createMockCache({ viewer: ['u1'] }),
	};
	const roleService: any = {
		prefetchUserAssigns: vi.fn(async () => {}),
		getUserBadgeRoles: vi.fn(async () => []),
		getUserRoles: vi.fn(async () => []),
		isModerator: vi.fn(async () => false),
		isAdministrator: vi.fn(async () => false),
		getUserPolicies: vi.fn(async () => ({
			gtlAvailable: true,
			ltlAvailable: true,
			canPublicNote: true,
			canInvite: false,
			canManageCustomEmojis: false,
			canManageAvatarDecorations: false,
			canSearchNotes: true,
			canUseTranslator: false,
			canHideAds: false,
			driveCapacityMb: 100,
			maxFileSizeMb: 10,
			alwaysMarkNsfw: false,
			canUpdateBioMedia: true,
			pinLimit: 5,
			antennaLimit: 5,
			wordMuteLimit: 200,
			webhookLimit: 3,
			clipLimit: 10,
			noteEachClipsLimit: 200,
			userListLimit: 10,
			userEachUserListsLimit: 50,
			rateLimitFactor: 1,
			avatarDecorationLimit: 1,
			canImportAntennas: false,
			canImportBlocking: false,
			canImportFollowing: false,
			canImportMuting: false,
			canImportUserLists: false,
			chatAvailability: 'available',
			noteDraftLimit: 10,
			scheduledNoteLimit: 0,
			watermarkPresetLimit: 0,
			scheduleNoteMaxDays: 0,
			canUseFetchNotesTool: false,
		})),
	};
	const federatedInstanceService: any = {
		prefetchHosts: vi.fn(async () => {}),
		fetch: vi.fn(async (host: string) => ({ host, isBlocked: false, isSilenced: false })),
		getCached: vi.fn(() => undefined),
		federatedInstanceCache: {
			getFromMemory: vi.fn((host: string) => ({
				name: host,
				softwareName: 'misskey',
				softwareVersion: '1.0.0',
				iconUrl: null,
				faviconUrl: null,
				themeColor: null,
			})),
			fetch: vi.fn(async (host: string) => ({
				name: host,
				softwareName: 'misskey',
				softwareVersion: '1.0.0',
				iconUrl: null,
				faviconUrl: null,
				themeColor: null,
			})),
		},
	};
	const customEmojiService: any = {
		parseEmojiStr: vi.fn((str: string, defaultHost: string | null) => {
			const [name, host] = str.split('@');
			return { name, host: host ?? defaultHost };
		}),
		prefetchEmojis: vi.fn(async () => {}),
		populateEmojis: vi.fn(async () => ({})),
	};
	const avatarDecorationService: any = {
		getAll: vi.fn(async () => []),
		getAllMap: vi.fn(async () => new Map()),
	};

	const services: Record<string, any> = {
		CacheService: cacheService,
		RoleService: roleService,
		FederatedInstanceService: federatedInstanceService,
		CustomEmojiService: customEmojiService,
		AvatarDecorationService: avatarDecorationService,
		DriveFileEntityService: { pack: async () => null, packManyByIdsMap: async () => new Map() },
		NoteEntityService: { packMany: async () => [] },
		PageEntityService: { pack: async () => null },
		AnnouncementService: { getUnreadAnnouncements: async () => [] },
		ChatService: { getUnreadFlags: async () => ({ hasUnreadChatMessages: false, hasUnreadDirectMessages: false }) },
		UtilityService: {},
		IdService: { parse: () => ({ date: new Date('2025-01-01T00:00:00Z') }) },
	};

	const service = new UserEntityService(
		{ get: (name: string) => services[name] } as any,
		{ host: 'local.example', url: 'https://local.example', mediaProxy: 'https://media.local.example' } as any,
		{ enableUrlPreview: true, showRoleBadgesOfRemoteUsers: true } as any,
		redisClient,
		{ findBy: vi.fn(async () => []), findOneBy: vi.fn(async () => null) } as any,
		{ countBy: vi.fn(async () => 0) } as any,
		followingsRepository,
		followRequestsRepository,
		blockingsRepository,
		mutingsRepository,
		renoteMutingsRepository,
		userNotePiningsRepository,
		userProfilesRepository,
		userMemosRepository,
	);
	service.onModuleInit();

	return {
		service,
		cacheService,
		roleService,
		federatedInstanceService,
		customEmojiService,
		blockingsRepository,
		mutingsRepository,
		renoteMutingsRepository,
	};
}

function makeUser(id: string, host: string | null, emojis: string[] = []) {
	return {
		id,
		username: id,
		host,
		name: id,
		isBot: false,
		isCat: false,
		isSuspended: false,
		isDeleted: false,
		isRoot: false,
		isAdmin: false,
		isModerator: false,
		isLocked: false,
		isExplorable: true,
		requireSigninToViewContents: false,
		makeNotesFollowersOnlyBefore: null,
		makeNotesHiddenBefore: null,
		avatarId: null,
		avatarUrl: null,
		avatarBlurhash: null,
		avatarDecorations: [],
		bannerId: null,
		bannerUrl: null,
		bannerBlurhash: null,
		emojis,
		followersCount: 0,
		followingCount: 0,
		notesCount: 0,
		lastActiveDate: null,
		hideOnlineStatus: true,
		createdAt: new Date('2025-01-01T00:00:00Z'),
		updatedAt: new Date('2025-01-01T00:00:00Z'),
		token: 'secret-token',
	};
}

describe('UserEntityService.packMany & relation batching', () => {
	const cleanups: (() => void)[] = [];
	afterEach(() => {
		while (cleanups.length > 0) cleanups.pop()?.();
	});

	test('packMany batches prefetchUserAssigns, prefetchHosts, prefetchEmojis once per batch', async () => {
		const {
			service,
			roleService,
			federatedInstanceService,
			customEmojiService,
		} = createHarness();

		const users = [
			makeUser('u1', null, ['wave']),
			makeUser('u2', 'remote-a.example', ['cat@remote-a.example']),
			makeUser('u3', 'remote-b.example', []),
			makeUser('u4', 'remote-a.example', ['wave']),
		];

		const packed = await service.packMany(users as any, { id: 'viewer' } as any, { schema: 'UserLite' });

		expect(packed).toHaveLength(4);
		expect(roleService.prefetchUserAssigns).toHaveBeenCalledTimes(1);
		expect(roleService.prefetchUserAssigns).toHaveBeenCalledWith(['u1', 'u2', 'u3', 'u4']);
		expect(federatedInstanceService.prefetchHosts).toHaveBeenCalledTimes(1);
		expect(new Set(federatedInstanceService.prefetchHosts.mock.calls[0][0])).toEqual(
			new Set(['remote-a.example', 'remote-b.example']),
		);
		expect(customEmojiService.prefetchEmojis).toHaveBeenCalledTimes(1);
	});

	test('getRelations uses initialized CacheService sets without querying relation repositories', async () => {
		const {
			service,
			cacheService,
			blockingsRepository,
			mutingsRepository,
			renoteMutingsRepository,
		} = createHarness();

		const relations = await service.getRelations('viewer', ['u1', 'u2']);

		expect(relations.get('u1')?.isMuted).toBe(true);
		expect(relations.get('u2')?.isBlocking).toBe(true);
		expect(cacheService.userBlockingCache.fetch).toHaveBeenCalledWith('viewer');
		expect(cacheService.userMutingsCache.fetch).toHaveBeenCalledWith('viewer');
		expect(blockingsRepository.findBy).not.toHaveBeenCalled();
		expect(mutingsRepository.findBy).not.toHaveBeenCalled();
		expect(renoteMutingsRepository.findBy).not.toHaveBeenCalled();
	});

	test('detailed pack evaluates getUserPolicies once per user', async () => {
		const { service, roleService } = createHarness();
		const user = makeUser('u1', null, []);

		const packed = await service.pack(user as any, { id: 'u1' } as any, { schema: 'MeDetailed' });

		expect((packed as any).id).toBe('u1');
		expect(roleService.getUserPolicies).toHaveBeenCalledTimes(1);
	});
});
