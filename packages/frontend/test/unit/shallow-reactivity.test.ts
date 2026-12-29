/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { computed, isReactive, isShallow, shallowReactive, shallowRef, toRaw, watch, watchEffect } from 'vue';
import type * as Misskey from 'misskey-js';
import { PreferencesManager } from '@/preferences/manager.js';
import type { StorageProvider } from '@/preferences/manager.js';

const osMocks = vi.hoisted(() => ({
	apiWithDialog: vi.fn().mockResolvedValue(undefined),
	select: vi.fn().mockResolvedValue({ canceled: false, result: 'indefinitely' }),
	confirm: vi.fn().mockResolvedValue({ canceled: false }),
}));

const apiMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock('@/os.js', () => ({
	apiWithDialog: osMocks.apiWithDialog,
	select: osMocks.select,
	confirm: osMocks.confirm,
	popupAsyncWithDialog: vi.fn(),
	form: vi.fn().mockResolvedValue({ canceled: true, result: {} }),
	post: vi.fn(),
	waiting: vi.fn(() => () => {}),
	alert: vi.fn(),
}));
vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: apiMock,
}));
vi.mock('@/i.js', () => ({
	$i: {
		id: 'me-1',
		username: 'me',
		policies: { chatAvailability: 'available' },
	},
	iAmModerator: false,
}));
vi.mock('@/instance.js', () => ({
	instance: { federation: 'all' },
}));
vi.mock('@/preferences.js', () => ({
	prefer: { s: { devMode: false } },
}));
vi.mock('@/router.js', () => ({
	mainRouter: { push: vi.fn() },
}));
vi.mock('@/cache.js', () => ({
	antennasCache: { fetch: vi.fn().mockResolvedValue([]), delete: vi.fn() },
	rolesCache: { fetch: vi.fn().mockResolvedValue([]) },
	userListsCache: { fetch: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/plugin.js', () => ({
	getPluginHandlers: vi.fn(() => []),
}));
vi.mock('@/utility/check-permissions.js', () => ({
	notesSearchAvailable: false,
	canSearchNonLocalNotes: false,
}));
vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: new Proxy({}, { get: (_target, prop) => String(prop) }),
	},
}));
vi.mock('@/utility/copy-to-clipboard.js', () => ({
	copyToClipboard: vi.fn(),
}));
vi.mock('@/utility/get-embed-code.js', () => ({
	genEmbedCode: vi.fn(),
}));

import { getUserMenu } from '@/utility/get-user-menu.js';

function createMemoryStorage(): StorageProvider {
	return {
		load: () => null,
		save: vi.fn(),
		cloudGetBulk: vi.fn().mockResolvedValue({}),
		cloudGet: vi.fn().mockResolvedValue(null),
		cloudSet: vi.fn().mockResolvedValue(undefined),
	};
}

function makeDetailedUser(): Misskey.entities.UserDetailed {
	return {
		id: 'u-2',
		name: 'Bob',
		username: 'bob',
		host: null,
		avatarUrl: '',
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: { wave: 'https://example.com/wave.png' },
		onlineStatus: 'online',
		isBot: false,
		isCat: false,
		isLocked: false,
		isAdmin: false,
		isModerator: false,
		isSilenced: false,
		isSuspended: false,
		isRoot: false,
		isDeleted: false,
		isFollowed: true,
		isFollowing: true,
		isMuted: false,
		isRenoteMuted: false,
		isBlocking: false,
		isBlocked: false,
		hasPendingFollowRequestFromYou: false,
		hasPendingFollowRequestToYou: false,
		notify: 'none',
		withReplies: false,
		pinnedNotes: [{ id: 'p-1', createdAt: '2026-01-01T00:00:00Z', text: 'pin' } as Misskey.entities.Note],
		pinnedNoteIds: ['p-1'],
		roles: [{ id: 'r-1', name: 'Role', color: null, iconUrl: null, description: '', isModerator: false, isAdministrator: false, displayOrder: 0 }],
		fields: [{ name: 'Site', value: 'https://example.com' }],
		verifiedLinks: [],
		followersCount: 1,
		followingCount: 1,
		notesCount: 1,
		createdAt: '2026-01-01T00:00:00Z',
		updatedAt: null,
		lastFetchedAt: null,
		bannerUrl: null,
		bannerBlurhash: null,
		description: null,
		location: null,
		birthday: null,
		lang: null,
		url: null,
		uri: null,
		movedTo: null,
		alsoKnownAs: null,
		hideOnlineStatus: false,
		publicReactions: true,
		followingVisibility: 'public',
		followersVisibility: 'public',
		mutualLinkSectionVisibility: 'public',
		ffVisibility: 'public',
		canChat: true,
		chatScope: 'everyone',
		followedMessage: null,
		memo: null,
	} as unknown as Misskey.entities.UserDetailed;
}

describe('P1-5 shallow reactivity contracts', () => {
	test('PreferencesManager.r uses shallowRef and triggers updates on commit without deep proxying objects', async () => {
		const manager = new PreferencesManager(createMemoryStorage(), { id: 'me-1' });
		await manager.cloudReady;

		expect(isShallow(manager.r.mutingEmojis)).toBe(true);
		expect(isReactive(manager.r.mutingEmojis.value)).toBe(false);
		expect(isShallow(manager.r.dataSaver)).toBe(true);
		expect(isReactive(manager.r.dataSaver.value)).toBe(false);

		const seen: number[] = [];
		const model = manager.model('mutingEmojis');
		const stop = watch(manager.r.mutingEmojis, (next) => seen.push(next.length), { flush: 'sync' });
		manager.commit('mutingEmojis', ['a', 'b']);
		stop();

		expect(seen).toEqual([2]);
		expect(model.value).toEqual(['a', 'b']);
		expect(isReactive(manager.r.mutingEmojis.value)).toBe(false);
	});

	test('shallowReactive user preserves getUserMenu in-place mutations and v-model replacement without deep proxying', async () => {
		const toShallowReactiveUser = (target: Misskey.entities.UserDetailed) => (
			isShallow(target) ? target : shallowReactive({ ...toRaw(target) })
		);

		const userState = shallowRef(toShallowReactiveUser(makeDetailedUser()));
		const user = computed<Misskey.entities.UserDetailed>({
			get: () => userState.value,
			set: (next) => {
				userState.value = toShallowReactiveUser(next);
			},
		});

		expect(isShallow(user.value)).toBe(true);
		expect(isReactive(user.value.pinnedNotes)).toBe(false);
		expect(isReactive(user.value.roles)).toBe(false);
		expect(isReactive(user.value.fields)).toBe(false);
		expect(isReactive(user.value.emojis)).toBe(false);

		const snapshots: string[] = [];
		const stop = watchEffect(() => {
			const u = user.value;
			snapshots.push(`${u.isMuted}:${u.isRenoteMuted}:${u.isBlocking}:${u.notify}:${u.withReplies}:${u.isFollowed}`);
		}, { flush: 'sync' });

		const { menu, cleanup } = getUserMenu(user.value, { push: vi.fn() } as never);
		const findAction = (text: string) => {
			const item = menu.find((entry) => 'text' in entry && entry.text === text);
			if (!item || !('action' in item) || typeof item.action !== 'function') {
				throw new Error(`Missing action: ${text}`);
			}
			return item.action as () => Promise<void>;
		};

		await findAction('mute')();
		await Promise.resolve();
		await findAction('renoteMute')();
		await Promise.resolve();
		await findAction('block')();
		await Promise.resolve();
		await findAction('notifyNotes')();
		await Promise.resolve();
		await findAction('breakFollow')();
		await Promise.resolve();

		const withRepliesItem = menu.find((entry) => 'text' in entry && entry.text === 'showRepliesToOthersInTimeline');
		if (!withRepliesItem || !('ref' in withRepliesItem)) {
			throw new Error('Missing withReplies switch');
		}
		withRepliesItem.ref.value = true;
		await Promise.resolve();
		await Promise.resolve();

		cleanup();

		expect(user.value.isMuted).toBe(true);
		expect(user.value.isRenoteMuted).toBe(true);
		expect(user.value.isBlocking).toBe(true);
		expect(user.value.notify).toBe('normal');
		expect(user.value.withReplies).toBe(true);
		expect(user.value.isFollowed).toBe(false);
		expect(snapshots.length).toBeGreaterThanOrEqual(7);

		user.value = { ...user.value, withReplies: false };
		expect(isShallow(user.value)).toBe(true);
		expect(isReactive(user.value.pinnedNotes)).toBe(false);
		expect(user.value.withReplies).toBe(false);

		stop();
	});
});
