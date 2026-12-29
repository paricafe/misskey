/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	PakkiHostProvider,
	PakkiMfmProvider,
	PakkiNoteProvider,
	PakkiOverlayHost,
	PakkiSettingsProvider,
	clearPakkiEntityStore,
	clearPakkiOverlaysForTest,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { resetPakkiDriveLaunchersForTest } from '../src/drive/drive-launchers.js';
import {
	PakkiAboutMisskeyPage,
	PakkiAboutPage,
	PakkiAdsPage,
	PakkiChannelEditorPage,
	PakkiChannelPage,
	PakkiChannelsPage,
	PakkiContactPage,
	PakkiInstanceInfoPage,
	PakkiInvitePage,
	PakkiRolePage,
	PakkiUserTagPage,
} from '../src/pages/community/index.js';
import { resetPakkiInstanceMetaCache } from '../src/pages/shared/use-pakki-instance-meta.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type {
	PakkiAccountDetails,
	PakkiApiRuntime,
	PakkiBridge,
	PakkiBridgeActions,
	PakkiSettingsHostBridge,
	PakkiSnapshot,
} from '../src/index.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';
import type { ReactElement } from 'react';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_EMOJI_PALETTES = [{ emojis: ['😀', '🎉'] }];
const DEFAULT_POLICIES = {
	gtlAvailable: true, ltlAvailable: true, canPublicNote: true, mentionLimit: 10, canInvite: false,
	inviteLimit: 5, inviteLimitCycle: 120, inviteExpirationTime: 0, canManageCustomEmojis: false,
	canManageAvatarDecorations: false, canSearchNotes: true, canSearchUsers: true, canUseTranslator: false,
	canHideAds: false, canCreateChannel: true, driveCapacityMb: 100, maxFileSizeMb: 10,
	uploadableFileTypes: [], alwaysMarkNsfw: false, canUpdateBioMedia: true, pinLimit: 5,
	antennaLimit: 5, wordMuteLimit: 100, webhookLimit: 3, clipLimit: 10, noteEachClipsLimit: 20,
	userListLimit: 10, userEachUserListsLimit: 50, rateLimitFactor: 1, avatarDecorationLimit: 3,
	canImportNotes: true, canImportAntennas: true, canImportBlocking: true, canImportFollowing: true,
	canImportMuting: true, canImportUserLists: true, canEditNote: true, chatAvailability: 'available',
	noteDraftLimit: 10, scheduledNoteLimit: 10, watermarkAvailable: true,
};

function flushPromises(): Promise<void> {
	return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function makeUser(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: 'https://example.com/a.png',
		avatarBlurhash: null, avatarDecorations: [], isCat: false, isBot: false, onlineStatus: 'online',
		badgeRoles: [], createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
		followersCount: 1, followingCount: 1, notesCount: 1, pinnedNoteIds: [], pinnedNotes: [],
		roles: [], fields: [], verifiedLinks: [],
		...overrides,
	} as unknown as Misskey.entities.UserDetailed;
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'note-1', createdAt: '2026-01-01T00:00:00.000Z', text: 'Channel note text', cw: null,
		userId: 'u1', user: makeUser(), visibility: 'public', localOnly: false, renoteCount: 0,
		repliesCount: 0, reactions: {}, reactionEmojis: {}, emojis: {}, files: [], fileIds: [], tags: [],
		...overrides,
	} as unknown as Misskey.entities.Note;
}

function makeChannel(overrides: Partial<Misskey.entities.Channel> = {}): Misskey.entities.Channel {
	return {
		id: 'ch-1', createdAt: '2026-01-01T00:00:00.000Z', lastNotedAt: '2026-02-01T12:00:00.000Z',
		name: 'General', description: 'Welcome to general channel', userId: 'u1', bannerUrl: null,
		bannerId: null, avatarUrl: null, avatarId: null, pinnedNoteIds: [], pinnedNotes: [], color: '#000', isArchived: false,
		usersCount: 12, notesCount: 34, isSensitive: false, allowRenoteToExternal: true,
		broadcastToPublicTimeline: false, federationEnabled: false, handle: null, postPolicy: 'followers', federatedAddress: null,
		isFollowing: false, isFavorited: false, isMuting: false,
		...overrides,
	};
}

function makeAccount(overrides: Partial<PakkiAccountDetails> = {}): PakkiAccountDetails {
	return {
		...makeUser({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
		isAdmin: false, isModerator: false, mutedWords: [], hardMutedWords: [],
		achievements: [], policies: DEFAULT_POLICIES,
		...overrides,
	} as unknown as PakkiAccountDetails;
}

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/', isTimelineRoute: false, pageNeedWideArea: false, darkMode: false, animation: false,
		viewport: 'desktop', uiMode: 'pakki',
		user: {
			id: 'me-1', username: 'viewer', name: 'Viewer', avatarUrl: '/avatar.png', followingCount: 1,
			followersCount: 1, chatAvailable: true, hasUnreadNotification: false, unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Misskey', instanceIconUrl: '/favicon.ico', localHost: 'example.com', federation: 'all',
		noteSearchableScope: 'local', notesSearchAvailable: true, usersSearchAvailable: true, maxNoteTextLength: 3000,
		timelineSrc: 'home', timelineTabs: [], pinnedListIds: [], pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: true, defaultVisibility: 'public', defaultLocalOnly: false, realtimeMode: true,
		pollingInterval: 60_000, enablePullToRefresh: false, enableInfiniteScroll: false, enableHorizontalSwipe: false,
		navPrimary: [], navSecondary: [], navMobileDrawer: [], hasSecondaryUnread: false, themePreviewMode: false,
		allowSignup: true, pakkiFont: 'sans', pakkiContrast: 'medium',
		...overrides,
	};
}

function createTestBridge(snapshot: PakkiSnapshot, actionOverrides: Partial<PakkiBridgeActions> = {}) {
	const actions: PakkiBridgeActions = {
		navigate: vi.fn(), goBack: vi.fn(), openCompose: vi.fn(async () => {}),
		publishQuickNote: vi.fn(async () => true), uploadFiles: vi.fn(async () => []),
		pickDriveFiles: vi.fn(async () => []), toggleFileSensitive: vi.fn(async () => true),
		editFileCaption: vi.fn(async () => null), pickEmoji: vi.fn(), pickUser: vi.fn(async () => null),
		switchUi: vi.fn(), toggleDarkMode: vi.fn(async () => {}), setPakkiContrast: vi.fn(),
		toggleTimelineFilter: vi.fn(), setTimelineSrc: vi.fn(), reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
		togglePinnedList: vi.fn(async () => {}), togglePinnedAntenna: vi.fn(async () => {}),
		openListsMenu: vi.fn(async () => {}), openAntennasMenu: vi.fn(async () => {}),
		loadStoredAccounts: vi.fn(async () => []), switchStoredAccount: vi.fn(async () => {}),
		addExistingAccount: vi.fn(async () => {}), createAdditionalAccount: vi.fn(async () => {}),
		openInstanceMenu: vi.fn(), clearCache: vi.fn(async () => {}),
		openSignin: vi.fn(async () => {}), openSignup: vi.fn(async () => {}),
		loadTrends: vi.fn(async () => []), reorderNavPrimary: vi.fn(), addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(), reorderDrawerNav: vi.fn(),
		claimAchievement: vi.fn(), invalidateCache: vi.fn(), setPageMetadata: vi.fn(),
		...actionOverrides,
	};
	return {
		bridge: { subscribe: () => () => {}, getSnapshot: () => snapshot, actions, dispose: () => {} } as PakkiBridge,
		actions,
	};
}

function createMockSettingsBridge(account: PakkiAccountDetails | null = makeAccount()): PakkiSettingsHostBridge {
	const storeValues: Record<string, unknown> = { mutedAds: [] };
	const storeListeners = new Map<string, Set<() => void>>();
	return {
		prefs: {
			get: <T>(key: string) => (key === 'emojiPalettes' ? TEST_EMOJI_PALETTES : false) as T,
			commit: vi.fn(), reset: vi.fn(), getDefault: <T>() => false as T, subscribe: () => () => {},
			isLocked: () => false, getMeta: () => ({ isAccountOverrided: false, isSyncEnabled: false }),
			setAccountOverride: vi.fn(), setSyncEnabled: vi.fn(async () => true), openPerPrefMenu: vi.fn(),
			openProfileMenu: vi.fn(), enableAutoBackup: vi.fn(async () => {}), forceCloudBackup: vi.fn(async () => {}),
			listCloudBackups: vi.fn(async () => []), deleteCloudBackup: vi.fn(async () => {}),
		},
		store: {
			get: <T>(key: string) => storeValues[key] as T,
			set: async (key: string, val: unknown) => {
				storeValues[key] = val;
				for (const fn of storeListeners.get(key) ?? []) fn();
			},
			subscribe: (key: string, fn: () => void) => {
				let set = storeListeners.get(key);
				if (!set) {
					set = new Set();
					storeListeners.set(key, set);
				}
				set.add(fn);
				return () => set?.delete(fn);
			},
		},
		account: { get: () => account, subscribe: () => () => {}, updateLocally: vi.fn(), replaceLocally: vi.fn() },
		instanceInfo: {
			name: 'Misskey', hostname: 'example.com', port: '', enableEmail: false,
			enableUrlPreview: true, federation: 'all', swPublickey: null,
		},
		isPakkiUi: true, isSafeMode: false, langs: [['en-US', 'English']],
		loadSettingsSearchIndex: async () => [], suggestReload: vi.fn(), unisonReload: vi.fn(),
		signout: vi.fn(async () => {}), authenticate: vi.fn(async () => ({ canceled: true as const })),
		cropImageFile: vi.fn(async (f) => f), renderQrCodeSvg: vi.fn(async () => '<svg/>'),
		webauthn: { isSupported: () => false, startRegistration: vi.fn(async () => ({})) },
		triggerConfetti: vi.fn(), claimAchievement: vi.fn(),
		storagePersistence: { supported: false, getPersisted: async () => false, enable: async () => false, skip: vi.fn() },
		downloadEmojiIndex: vi.fn(async () => {}), removeEmojiIndex: vi.fn(async () => {}),
		triggerTestNotification: vi.fn(),
		accounts: {
			listStored: async () => [], switchAccount: vi.fn(async () => {}), removeAccount: vi.fn(async () => {}),
			addExisting: vi.fn(async () => {}), createNew: vi.fn(async () => {}),
		},
		pushNotification: {
			getStatus: async () => ({ supported: false, permission: 'unsupported', registered: false, sendReadMessage: false, endpoint: null }),
			subscribe: async () => false, unsubscribe: async () => false, updateSendReadMessage: async () => false,
		},
		drivePresets: { editWatermarkPreset: async () => null, editImageFramePreset: async () => null },
	};
}

function expectApiCalled(
	spy: ReturnType<typeof vi.fn>,
	endpoint: string,
	paramsMatcher?: Record<string, unknown>,
) {
	const matched = spy.mock.calls.some(([ep, params]) => {
		if (ep !== endpoint) return false;
		if (!paramsMatcher) return true;
		const actual = (params ?? {}) as Record<string, unknown>;
		return Object.entries(paramsMatcher).every(([k, v]) => JSON.stringify(actual[k]) === JSON.stringify(v));
	});
	expect(matched, `Expected API ${endpoint} with ${JSON.stringify(paramsMatcher)}, got ${JSON.stringify(spy.mock.calls.map(([e, p]) => [e, p]))}`).toBe(true);
}

describe('Pakki Batch 5.2 community, channels & server pages', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n({
			_channel: {
				create: 'Create channel', edit: 'Edit channel', setBanner: 'Set banner', removeBanner: 'Remove banner',
				featured: 'Featured', owned: 'Owned', following: 'Following', usersCount: '{n} users', notesCount: '{n} notes',
				nameAndDescription: 'Name and description', nameOnly: 'Name only', allowRenoteToExternal: 'Allow external renote',
			},
			_aboutMisskey: {
				about: 'About Misskey text', contributors: 'Contributors', allContributors: 'All contributors',
				source: 'Source code', original: 'Original', translation: 'Translate', donate: 'Donate',
				morePatrons: 'More patrons', patrons: 'Patrons', projectMembers: 'Project members',
			},
			_charts: {
				federation: 'Federation', apRequest: 'AP Request', usersIncDec: 'Users +/-', usersTotal: 'Users total',
				activeUsers: 'Active users', notesIncDec: 'Notes +/-', localNotesIncDec: 'Local notes +/-',
				remoteNotesIncDec: 'Remote notes +/-', notesTotal: 'Notes total', filesIncDec: 'Files +/-',
				filesTotal: 'Files total', storageUsageIncDec: 'Storage +/-', storageUsageTotal: 'Storage total',
			},
			_instanceCharts: {
				requests: 'Requests', users: 'Users', usersTotal: 'Users total', notes: 'Notes', notesTotal: 'Notes total',
				ff: 'FF', ffTotal: 'FF total', cacheSize: 'Cache size', cacheSizeTotal: 'Cache size total',
				files: 'Files', filesTotal: 'Files total',
			},
			_delivery: {
				status: 'Status', stop: 'Stop delivery', resume: 'Resume delivery',
				_type: {
					none: 'Active', manuallySuspended: 'Manually suspended', goneSuspended: 'Gone',
					autoSuspendedForNotResponding: 'Not responding', softwareSuspended: 'Software suspended',
				},
			},
			_ad: { back: 'Back', reduceFrequencyOfThisAd: 'Reduce frequency' },
			pariMisskeyAbout: 'Pari Misskey custom fork notice.',
			youAreAdmin: 'You are admin',
		} as never));

		clearPakkiEntityStore();
		clearPakkiOverlaysForTest();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		resetPakkiDriveLaunchersForTest();
		window.localStorage.clear();
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		resetPakkiDriveLaunchersForTest();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	function mountWithProviders(
		element: ReactElement,
		opts: {
			snapshot?: Partial<PakkiSnapshot>;
			actions?: Partial<PakkiBridgeActions>;
			account?: PakkiAccountDetails | null;
			onEditEmoji?: (name: string) => void;
		} = {},
	) {
		const snap = createSnapshot(opts.snapshot);
		const { bridge, actions } = createTestBridge(snap, opts.actions);
		const settingsBridge = createMockSettingsBridge(opts.account === undefined ? makeAccount() : opts.account);

		act(() => {
			root.render(
				createElement(PakkiHostProvider, { bridge },
					createElement(PakkiSettingsProvider, { value: settingsBridge },
						createElement(PakkiMfmProvider, {
							value: {
								localHost: 'example.com', localUrl: 'https://example.com',
								onEditEmoji: opts.onEditEmoji,
								getProxiedImageUrl: (u) => `/proxy?url=${encodeURIComponent(u)}`,
							},
						},
						createElement(PakkiNoteProvider, {
							value: {
								currentUser: snap.user ? makeUser({ id: snap.user.id ?? 'me-1', username: snap.user.username }) : null,
								localHost: 'example.com',
							},
						}, element, createElement(PakkiOverlayHost)),
						),
					),
				),
			);
		});
		return { actions, settingsBridge };
	}

	function setupApiMock(
		postHandler: (ep: string, params?: Record<string, unknown>) => unknown,
		getHandler?: (ep: string, params?: Record<string, unknown>) => unknown,
	) {
		const request = vi.fn(async (ep: string, params?: Record<string, unknown>) => postHandler(ep, params));
		const requestGet = vi.fn(async (ep: string, params?: Record<string, unknown>) => (
			getHandler ? getHandler(ep, params) : {}
		));
		setPakkiApiRuntime({
			request: request as unknown as PakkiApiRuntime['request'],
			requestGet: requestGet as unknown as PakkiApiRuntime['requestGet'],
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});
		return { request, requestGet };
	}

	function remount(element: ReactElement, opts?: Parameters<typeof mountWithProviders>[1]) {
		act(() => {
			root.unmount();
			root = createRoot(container);
		});
		return mountWithProviders(element, opts);
	}

	it('renders PakkiChannelsPage tabs, unread dot, gated create button, and search', async () => {
		const chUnread = makeChannel({
			id: 'ch-unread', name: 'UnreadCh', userId: 'me-1', isFollowing: true,
			lastNotedAt: '2026-03-01T10:00:00.000Z', description: 'A'.repeat(100),
		});
		const chRead = makeChannel({
			id: 'ch-read', name: 'ReadCh', userId: 'other', isFollowing: true, lastNotedAt: '2026-03-01T10:00:00.000Z',
		});
		window.localStorage.setItem('channelLastReadedAt:ch-read', JSON.stringify(Date.parse('2026-03-02T00:00:00.000Z')));

		const { request } = setupApiMock((ep) => {
			if (ep === 'channels/featured') return [chUnread, chRead];
			if (ep === 'channels/owned') return [chUnread];
			if (ep === 'channels/search') return [chRead];
			return [];
		});

		mountWithProviders(createElement(PakkiChannelsPage, { query: 'music', searchType: 'nameOnly' }), {
			account: makeAccount({ policies: { ...DEFAULT_POLICIES, canCreateChannel: true } } as Partial<PakkiAccountDetails>),
		});
		await act(flushPromises);

		expectApiCalled(request, 'channels/featured', { limit: 10 });
		expect(container.querySelector('[data-pakki-channel-unread="ch-unread"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-channel-unread="ch-read"]')).toBeNull();
		expect(container.textContent).toContain('You are admin');
		expect(container.textContent).toContain(`${'A'.repeat(85)}…`);

		const ownedBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Owned'));
		await act(async () => { ownedBtn?.click(); await flushPromises(); });
		expect(container.querySelector('a[href="/channels/new"]')).not.toBeNull();

		const searchTabBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Search'));
		await act(async () => { searchTabBtn?.click(); await flushPromises(); });
		const searchActionBtn = container.querySelector('[data-pakki-channels-page="search"] button') as HTMLButtonElement | null;
		await act(async () => { searchActionBtn?.click(); await flushPromises(); });
		expectApiCalled(request, 'channels/search', { query: 'music', type: 'nameOnly', limit: 10 });
	});

	it('auto-switches PakkiChannelPage to timeline when followed, updates lastReadedAt, toggles follow & posts', async () => {
		vi.useFakeTimers();
		const ch = makeChannel({
			id: 'ch-live', name: 'LiveRoom', userId: 'me-1', isFollowing: true, isFavorited: false,
			lastNotedAt: '2026-04-01T00:00:00.000Z',
		});

		const { request } = setupApiMock((ep) => {
			if (ep === 'channels/show') return ch;
			if (ep === 'channels/timeline') return [makeNote({ id: 'cn-1', text: 'Hello channel' })];
			return {};
		});

		const { actions } = mountWithProviders(createElement(PakkiChannelPage, { channelId: 'ch-live' }), {
			snapshot: { notesSearchAvailable: false },
		});
		await act(async () => { await vi.advanceTimersByTimeAsync(10); });

		expect(container.querySelector('[data-pakki-streaming-timeline="channel"]')).not.toBeNull();
		expect(container.textContent).toContain('Hello channel');
		const firstWrite = JSON.parse(window.localStorage.getItem('channelLastReadedAt:ch-live') ?? '0') as number;
		expect(firstWrite).toBeGreaterThan(0);

		await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
		expect(JSON.parse(window.localStorage.getItem('channelLastReadedAt:ch-live') ?? '0')).toBeGreaterThanOrEqual(firstWrite);

		act(() => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('postToTheChannel'))?.click();
		});
		expect(actions.openCompose).toHaveBeenCalledWith({ channel: expect.objectContaining({ id: 'ch-live' }) });

		await act(async () => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('overview'))?.click();
			await vi.advanceTimersByTimeAsync(10);
		});

		expect(container.querySelector('button[aria-label="favorite"]')).toBeNull();
		expect(container.querySelector('button[aria-label="unfavorite"]')).toBeNull();

		await act(async () => {
			(container.querySelector('[data-pakki-channel-follow="ch-live"]') as HTMLButtonElement | null)?.click();
			await vi.advanceTimersByTimeAsync(20);
		});
		expectApiCalled(request, 'channels/unfollow', { channelId: 'ch-live' });
		expect(actions.invalidateCache).toHaveBeenCalledWith('followedChannels');

		await act(async () => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Search'))?.click();
			await vi.advanceTimersByTimeAsync(10);
		});
		expect(container.textContent).toContain('Note search unavailable.');
	});

	it('creates, updates, pins notes, and archives via PakkiChannelEditorPage', async () => {
		const { request } = setupApiMock((ep) => {
			if (ep === 'channels/create') return makeChannel({ id: 'ch-new', name: 'Created' });
			if (ep === 'channels/show') {
				return makeChannel({ id: 'ch-edit', name: 'OldName', color: '#000', pinnedNoteIds: ['n-existing'] });
			}
			if (ep === 'notes/show') return makeNote({ id: 'n-added' });
			return {};
		});

		const { actions } = mountWithProviders(createElement(PakkiChannelEditorPage, {}));
		const nameInput = container.querySelector('input:not([type="color"])') as HTMLInputElement;
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
			setter?.call(nameInput, 'MyNewChannel');
			nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		});

		await act(async () => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('create'))?.click();
			await flushPromises();
		});
		expectApiCalled(request, 'channels/create', { name: 'MyNewChannel', color: '#000000' });
		expect(actions.navigate).toHaveBeenCalledWith('/channels/ch-new');

		remount(createElement(PakkiChannelEditorPage, { channelId: 'ch-edit' }));
		await act(flushPromises);
		expect((container.querySelector('input[type="color"]') as HTMLInputElement).value).toBe('#000000');

		await act(async () => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Save'))?.click();
			await flushPromises();
		});
		expectApiCalled(request, 'channels/update', { channelId: 'ch-edit', pinnedNoteIds: ['n-existing'] });

		await act(async () => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('archive'))?.click();
			await flushPromises();
		});
		await act(async () => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement | null)?.click();
			await flushPromises();
		});
		expectApiCalled(request, 'channels/update', { channelId: 'ch-edit', isArchived: true });
	});

	it('reuses banner/avatar URLs from channels/show without extra drive/files/show calls and surfaces/guards blocks list', async () => {
		let failBlocks = true;
		const { request } = setupApiMock((ep) => {
			if (ep === 'channels/show') {
				return makeChannel({
					id: 'ch-media',
					name: 'MediaChannel',
					bannerId: 'f-banner',
					bannerUrl: 'https://example.com/banner.png',
					avatarId: 'f-avatar',
					avatarUrl: 'https://example.com/avatar.png',
				});
			}
			if (ep === 'channels/blocks/list') {
				if (failBlocks) throw new Error('blocks failed');
				return [{ id: 'blk-1', host: 'bad.example', createdAt: '2026-01-01T00:00:00.000Z' }];
			}
			return {};
		});

		mountWithProviders(createElement(PakkiChannelEditorPage, { channelId: 'ch-media' }));
		await act(flushPromises);

		// Must NOT fire redundant drive/files/show when channels/show already returned bannerUrl & avatarUrl.
		expect(request.mock.calls.filter(([ep]) => ep === 'drive/files/show')).toHaveLength(0);

		// Expand blocks folder to verify error state + retry.
		const blocksToggle = Array.from(container.querySelectorAll('button')).find((b) =>
			b.textContent?.includes('federationBlocks'),
		);
		expect(blocksToggle).not.toBeNull();
		await act(async () => {
			blocksToggle?.click();
			await flushPromises();
		});
		expect(container.querySelector('[data-pakki-result="error"]')).not.toBeNull();

		failBlocks = false;
		const retryBtn = Array.from(container.querySelectorAll('[data-pakki-result="error"] button'))[0] as HTMLButtonElement | undefined;
		expect(retryBtn).toBeDefined();
		await act(async () => {
			retryBtn?.click();
			await flushPromises();
		});
		expect(container.querySelector('[data-pakki-result="error"]')).toBeNull();
		expect(container.textContent).toContain('bad.example');
	});

	it('handles PakkiRolePage visibility/errors and PakkiUserTagPage decoding', async () => {
		const { request } = setupApiMock((ep, params) => {
			if (ep === 'roles/show' && params?.roleId === 'missing') {
				throw Object.assign(new Error('NO_SUCH_ROLE'), { code: 'NO_SUCH_ROLE' });
			}
			if (ep === 'roles/show' && params?.roleId === 'hidden') {
				return { id: 'hidden', name: 'Secret', description: 'Private desc', isPublic: false, isExplorable: false };
			}
			if (ep === 'roles/show' && params?.roleId === 'public-role') {
				return { id: 'public-role', name: 'Helpers', description: 'Helpful users', isPublic: true, isExplorable: true };
			}
			if (ep === 'roles/users') return [{ id: 'ru-1', user: makeUser({ id: 'u9', username: 'helper', name: 'Helper User' }) }];
			if (ep === 'hashtags/users') return [makeUser({ id: 'u-tag', username: 'tagger', name: 'Tagged User' })];
			return [];
		});

		mountWithProviders(createElement(PakkiRolePage, { roleId: 'missing' }));
		await act(flushPromises);
		expect(container.querySelector('[data-pakki-result="error"]')?.textContent).toContain('No roles');

		remount(createElement(PakkiRolePage, { roleId: 'hidden' }));
		await act(flushPromises);
		expect(container.querySelector('[data-pakki-result="empty"]')).not.toBeNull();
		expect(container.textContent).toContain('Private desc');

		remount(createElement(PakkiRolePage, { roleId: 'public-role' }));
		await act(flushPromises);
		expect(container.textContent).toContain('Helper User');

		remount(createElement(PakkiUserTagPage, { tag: 'misskey%2Bdev' }));
		await act(flushPromises);
		expectApiCalled(request, 'hashtags/users', { tag: 'misskey+dev', origin: 'combined', sort: '+follower', limit: 30 });
		expect(container.textContent).toContain('Tagged User');
	});

	it('renders PakkiAboutPage tabs, sanitized HTML, emojis modal, federation cards, and charts', async () => {
		window.localStorage.setItem('instance', JSON.stringify({
			name: 'PariInstance', description: '<b>Safe</b><script>evil()</script>', serverRules: ['Rule <i>one</i>'],
			repositoryUrl: 'https://example.com/fork', providesTarball: false, federation: 'all',
			maintainerName: 'AdminName', maintainerEmail: 'admin@example.com', inquiryUrl: 'https://example.com/inquiry',
			ads: [], policies: DEFAULT_POLICIES,
		}));

		const onEditEmoji = vi.fn();
		const { requestGet } = setupApiMock(
			(ep) => {
				if (ep === 'meta') return JSON.parse(window.localStorage.getItem('instance')!);
				if (ep === 'stats') return { originalUsersCount: 42, originalNotesCount: 999 };
				if (ep === 'federation/instances') {
					return [{
						id: 'inst-1', host: 'remote.example', name: 'RemoteInst', softwareName: 'misskey',
						softwareVersion: '2026', isNotResponding: false, isBlocked: false, isSuspended: false,
						isSilenced: false, iconUrl: 'https://remote.example/icon.png', faviconUrl: null,
					}];
				}
				if (ep === 'charts/active-users') return { readWrite: [1, 2, 3, 4, 5, 6, 7] };
				if (ep === 'retention') return [{ createdAt: '2026-01-01T00:00:00.000Z', users: 10, data: { '2026-01-02': 5 } }];
				return {};
			},
			(ep) => {
				if (ep === 'emojis') {
					return { emojis: [{ name: 'blobcat', aliases: ['cat'], category: 'Animals', url: 'https://example.com/blobcat.png' }] };
				}
				if (ep === 'stats') return { originalUsersCount: 42, originalNotesCount: 999 };
				if (ep === 'emoji') {
					return {
						id: 'e1', name: 'blobcat', aliases: ['cat'], category: 'Animals', host: null,
						url: 'https://example.com/blobcat.png', license: 'CC0', isSensitive: false, localOnly: false,
						roleIdsThatCanBeUsedThisEmojiAsReaction: [],
					};
				}
				if (ep === 'charts/instance') return { requests: { received: [0, 3, 5, 8], succeeded: [1, 2], failed: [0, 0] } };
				if (ep === 'charts/active-users') {
					return {
						readWrite: [2, 4], write: [1, 2], read: [1, 2],
						registeredWithinWeek: [0, 1], registeredWithinMonth: [0, 1], registeredWithinYear: [0, 1],
						registeredOutsideWeek: [1, 1], registeredOutsideMonth: [1, 1], registeredOutsideYear: [0, 0],
					};
				}
				if (ep === 'federation/stats') {
					return {
						topSubInstances: [{ id: 's1', host: 'sub.example', followersCount: 20, themeColor: '#ff0000' }],
						otherFollowersCount: 5,
						topPubInstances: [{ id: 'p1', host: 'pub.example', followingCount: 15, themeColor: '#00ff00' }],
						otherFollowingCount: 3,
					};
				}
				return {};
			},
		);

		const { actions } = mountWithProviders(createElement(PakkiAboutPage, {}), {
			account: makeAccount({ isModerator: true }), onEditEmoji,
		});
		await act(flushPromises);

		expect(container.querySelector('script')).toBeNull();
		expect(container.textContent).toContain('Safe');
		expect(container.textContent).toContain('999');
		expect(container.querySelector('a[href="/about-misskey"]')).not.toBeNull();

		const emojisTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Custom emojis'));
		await act(async () => { emojisTab?.click(); await flushPromises(); });
		act(() => { (container.querySelector('[data-testid="folder-header"]') as HTMLButtonElement).click(); });
		const emojiBtn = container.querySelector('[data-pakki-emoji-item="blobcat"]') as HTMLButtonElement;
		act(() => { emojiBtn.click(); });
		act(() => {
			Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('Edit'))?.click();
		});
		expect(onEditEmoji).toHaveBeenCalledWith('blobcat');

		act(() => { emojiBtn.click(); });
		const infoMenuItem = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('Info'));
		await act(async () => { infoMenuItem?.click(); await flushPromises(); });
		expectApiCalled(requestGet, 'emoji', { name: 'blobcat' });
		expect(window.document.body.querySelector('[data-pakki-emoji-detail="blobcat"]')).not.toBeNull();

		const chartsTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('charts'));
		await act(async () => { chartsTab?.click(); await flushPromises(); });
		expect(actions.claimAchievement).toHaveBeenCalledWith('viewInstanceChart');
		expect(container.querySelector('[data-pakki-line-chart="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-matrix-heatmap="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-doughnut-chart="true"]')).not.toBeNull();

		act(() => { Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('sub.example'))?.click(); });
		expect(actions.navigate).toHaveBeenCalledWith('/instance-info/sub.example', { mode: 'peer' });

		remount(createElement(PakkiAboutPage, {}), { snapshot: { federation: 'none' } });
		await act(flushPromises);
		expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent?.includes('federation'))).toBe(false);
	});

	it('renders PakkiAboutMisskeyPage with physics easter egg, treasure claim, and compose button', async () => {
		window.localStorage.setItem('instance', JSON.stringify({
			name: 'ForkedMisskey', repositoryUrl: 'https://example.com/custom-repo', providesTarball: true,
			ads: [], policies: DEFAULT_POLICIES,
		}));
		setupApiMock((ep) => (ep === 'meta' ? JSON.parse(window.localStorage.getItem('instance')!) : {}));

		const { actions } = mountWithProviders(createElement(PakkiAboutMisskeyPage));
		await act(flushPromises);

		expect(container.textContent).toContain('Pari Misskey custom fork notice.');
		expect(container.querySelector('a[href="https://example.com/custom-repo"]')).not.toBeNull();

		act(() => { (container.querySelector('[data-pakki-about-icon="true"]') as HTMLElement).click(); });
		expect(container.querySelectorAll('[data-pakki-falling-emoji]').length).toBe(32);

		act(() => { (container.querySelector('[data-pakki-treasure-btn="true"]') as HTMLButtonElement).click(); });
		expect(actions.claimAchievement).toHaveBeenCalledWith('foundTreasure');
		expect(container.querySelector('[data-pakki-treasure-btn="true"]')).toBeNull();

		act(() => { Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('#Misskey'))?.click(); });
		expect(actions.openCompose).toHaveBeenCalledWith({ initialText: 'I $[jelly ❤] #Misskey', instant: true });
	});

	it('renders PakkiContactPage, PakkiInstanceInfoPage, PakkiInvitePage, and PakkiAdsPage', async () => {
		window.localStorage.setItem('instance', JSON.stringify({
			name: 'TestServer', maintainerName: 'Miku', maintainerEmail: 'miku@example.com',
			inquiryUrl: 'https://example.com/help', disableRegistration: true,
			ads: [{ id: 'ad1', url: 'https://ad.example', place: 'square', ratio: 1, imageUrl: '/ad.png', dayOfWeek: 0 }],
			policies: DEFAULT_POLICIES,
		}));

		const { request } = setupApiMock(
			(ep) => {
				if (ep === 'meta') return JSON.parse(window.localStorage.getItem('instance')!);
				if (ep === 'admin/meta') return { blockedHosts: [], silencedHosts: [], mediaSilencedHosts: [] };
				if (ep === 'federation/show-instance') {
					return {
						id: 'fi-1', host: 'peer.example', name: 'Peer', softwareName: 'misskey', softwareVersion: '2026',
						maintainerName: 'Bob', maintainerEmail: 'bob@peer.example', description: 'Peer server',
						suspensionState: 'none', isBlocked: false, isSilenced: false, isMediaSilenced: false,
						firstRetrievedAt: '2025-01-01T00:00:00.000Z', infoUpdatedAt: '2026-01-01T00:00:00.000Z',
						latestRequestReceivedAt: null, followingCount: 5, followersCount: 8, moderationNote: '',
					};
				}
				if (ep === 'admin/show-users') return [makeUser({ id: 'pu-1', username: 'bob' })];
				if (ep === 'invite/limit') return { remaining: 2 };
				if (ep === 'invite/list') {
					return [{ id: 'inv-1', code: 'CODE123', expiresAt: null, createdAt: '2026-01-01T00:00:00.000Z', createdBy: null, usedBy: null, usedAt: null, used: false }];
				}
				if (ep === 'invite/create') {
					return { id: 'inv-2', code: 'NEWCODE', expiresAt: null, createdAt: '2026-01-02T00:00:00.000Z', createdBy: null, usedBy: null, usedAt: null, used: false };
				}
				return {};
			},
			(ep) => (ep === 'charts/instance'
				? {
					requests: { received: [1, 2], succeeded: [1, 2], failed: [0, 0] },
					users: { total: [1, 2], inc: [1, 1], dec: [0, 0] },
					notes: { total: [1, 2], inc: [1, 1], dec: [0, 0], diffs: { normal: [1, 1], reply: [0, 0], renote: [0, 0], withFile: [0, 0] } },
					following: { total: [1, 1], inc: [0, 0], dec: [0, 0] },
					followers: { total: [1, 1], inc: [0, 0], dec: [0, 0] },
					drive: { totalFiles: [1, 1], incFiles: [0, 0], decFiles: [0, 0], incUsage: [1, 1], decUsage: [0, 0] },
				}
				: {}),
		);

		mountWithProviders(createElement(PakkiContactPage));
		await act(flushPromises);
		expect(container.textContent).toContain('Miku');
		await act(async () => { (container.querySelector('[data-testid="folder-header"]') as HTMLButtonElement).click(); await flushPromises(); });
		expect(container.textContent).toContain('screenWidth');

		remount(createElement(PakkiInstanceInfoPage, { host: 'peer.example' }), {
			account: makeAccount({ isAdmin: true, isModerator: true }),
		});
		await act(flushPromises);
		await act(async () => { (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click(); await flushPromises(); });
		expectApiCalled(request, 'admin/update-meta', { blockedHosts: ['peer.example'] });

		await act(async () => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Stop delivery'))?.click();
			await flushPromises();
		});
		expectApiCalled(request, 'admin/federation/update-instance', { host: 'peer.example', isSuspended: true });

		await act(async () => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Users'))?.click();
			await flushPromises();
		});
		expect(container.textContent).toContain('@bob');

		remount(createElement(PakkiInvitePage), {
			account: makeAccount({ policies: { ...DEFAULT_POLICIES, canInvite: true, inviteLimit: 5, inviteLimitCycle: 120 } } as Partial<PakkiAccountDetails>),
		});
		await act(flushPromises);
		expect(container.textContent).toContain('CODE123');
		await act(async () => {
			Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('createInviteCode'))?.click();
			await flushPromises();
		});
		expectApiCalled(request, 'invite/create', {});
		expect(container.textContent).toContain('NEWCODE');

		remount(createElement(PakkiAdsPage), { snapshot: { uiMode: 'pakki' } });
		await act(flushPromises);
		expect(container.querySelector('[data-pakki-result="empty"]')).not.toBeNull();

		remount(createElement(PakkiAdsPage), { snapshot: { uiMode: 'default' } });
		await act(flushPromises);
		expect(container.querySelector('[data-pakki-ad="ad1"]')).not.toBeNull();
	});
});
