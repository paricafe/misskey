/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	PakkiApp,
	PakkiSettingsProvider,
	clearPakkiReactRoutes,
	isPakkiReactRoute,
	matchPakkiReactRoute,
	registerPakkiBatch3Routes,
	registerPakkiBatch4Routes,
	registerPakkiBatch5Routes,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			id: 'u1',
			username: 'alice',
			name: 'Alice',
			avatarUrl: '/avatar.png',
			followingCount: 1,
			followersCount: 1,
			isAdmin: false,
			isModerator: false,
			chatAvailable: true,
			chatAvailability: 'available',
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
			hasUnreadAnnouncement: false,
			noteEachClipsLimit: 20,
		},
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		noteSearchableScope: 'local',
		notesSearchAvailable: true,
		usersSearchAvailable: true,
		ltlAvailable: true,
		gtlAvailable: true,
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [{ key: 'home', label: 'Home', icon: 'ti ti-home' }],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: false,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: true,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		realtimeMode: false,
		pollingInterval: 60_000,
		enablePullToRefresh: false,
		enableInfiniteScroll: false,
		enableHorizontalSwipe: false,
		useGroupedNotifications: true,
		useStickyIcons: false,
		chatSendOnEnter: true,
		chatShowSenderName: true,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'sans',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function createBridge(snapshot: PakkiSnapshot): PakkiBridge {
	const actions: PakkiBridgeActions = {
		navigate: vi.fn(),
		goBack: vi.fn(),
		openCompose: vi.fn(async () => {}),
		publishQuickNote: vi.fn(async () => true),
		uploadFiles: vi.fn(async () => []),
		pickDriveFiles: vi.fn(async () => []),
		toggleFileSensitive: vi.fn(async () => true),
		editFileCaption: vi.fn(async () => null),
		pickEmoji: vi.fn(),
		pickUser: vi.fn(async () => null),
		switchUi: vi.fn(),
		toggleDarkMode: vi.fn(async () => {}),
		setPakkiContrast: vi.fn(),
		toggleTimelineFilter: vi.fn(),
		setTimelineSrc: vi.fn(),
		reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
		togglePinnedList: vi.fn(async () => {}),
		togglePinnedAntenna: vi.fn(async () => {}),
		openListsMenu: vi.fn(async () => {}),
		openAntennasMenu: vi.fn(async () => {}),
		loadStoredAccounts: vi.fn(async () => []),
		switchStoredAccount: vi.fn(async () => {}),
		addExistingAccount: vi.fn(async () => {}),
		createAdditionalAccount: vi.fn(async () => {}),
		openInstanceMenu: vi.fn(),
		clearCache: vi.fn(async () => {}),
		openSignin: vi.fn(async () => {}),
		openSignup: vi.fn(async () => {}),
		loadTrends: vi.fn(async () => []),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderDrawerNav: vi.fn(),
		loadAuthAccounts: vi.fn(async () => []),
		refreshInstanceMeta: vi.fn(async () => ({}) as never),
	};
	return {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		actions,
		dispose: () => {},
	};
}

function createSettingsBridge(): PakkiSettingsHostBridge {
	return {
		prefs: {
			get: <T = unknown>() => undefined as T,
			commit: () => {},
			reset: () => {},
			getDefault: <T = unknown>() => undefined as T,
			subscribe: () => () => {},
			isLocked: () => false,
			getMeta: () => ({ isAccountOverrided: false, isSyncEnabled: false }),
			setAccountOverride: () => {},
			setSyncEnabled: async () => true,
			openPerPrefMenu: () => {},
			openProfileMenu: () => {},
			enableAutoBackup: async () => {},
			forceCloudBackup: async () => {},
			listCloudBackups: async () => [],
			deleteCloudBackup: async () => {},
		},
		store: {
			get: <T = unknown>() => [] as unknown as T,
			set: async () => {},
			subscribe: () => () => {},
		},
		account: {
			get: () => null,
			subscribe: () => () => {},
			updateLocally: () => {},
			replaceLocally: () => {},
		},
		instanceInfo: {
			name: 'Misskey',
			hostname: 'example.com',
			port: '443',
			enableEmail: false,
			enableUrlPreview: true,
			federation: 'all',
			swPublickey: null,
		},
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['en-US', 'English']],
		navbarItems: {},
		loadSettingsSearchIndex: async () => [],
		suggestReload: () => {},
		unisonReload: () => {},
		signout: async () => {},
		authenticate: async () => ({ canceled: true }),
		cropImageFile: async (file) => file,
		renderQrCodeSvg: async () => '<svg viewBox="0 0 10 10"></svg>',
		webauthn: {
			isSupported: () => false,
			startRegistration: async () => ({}),
			startAuthentication: async () => ({}),
		},
		triggerConfetti: () => {},
		claimAchievement: () => {},
		storagePersistence: {
			supported: false,
			getPersisted: async () => false,
			enable: async () => false,
			skip: () => {},
		},
		downloadEmojiIndex: async () => {},
		removeEmojiIndex: async () => {},
		resetAllTips: () => {},
		hideAllTips: () => {},
		triggerTestNotification: () => {},
		accounts: {
			listStored: async () => [],
			switchAccount: async () => {},
			removeAccount: async () => {},
			addExisting: async () => {},
			createNew: async () => {},
		},
		pushNotification: {
			getStatus: async () => ({
				supported: false,
				permission: 'default',
				registered: false,
				sendReadMessage: false,
				endpoint: null,
			}),
			subscribe: async () => false,
			unsubscribe: async () => false,
			updateSendReadMessage: async () => false,
		},
		drivePresets: {
			editWatermarkPreset: async () => null,
			editImageFramePreset: async () => null,
		},
	};
}

describe('Pakki Batch 5A Route Registration', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		clearPakkiReactRoutes();
		resetPakkiApiRuntime();
		const runtime: PakkiApiRuntime = {
			request: vi.fn(async (endpoint: string) => {
				if (endpoint === 'meta') {
					return { name: 'Misskey', serverRules: [] };
				}
				if (endpoint === 'stats') {
					return { originalUsersCount: 12, originalNotesCount: 34 };
				}
				if (endpoint === 'charts/active-users') {
					return { readWrite: [], read: [], write: [], registeredWithinWeek: [], registeredWithinMonth: [], registeredWithinYear: [] };
				}
				return [];
			}) as unknown as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		};
		setPakkiApiRuntime(runtime);
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		clearPakkiReactRoutes();
		resetPakkiApiRuntime();
		vi.restoreAllMocks();
	});

	it('matches all Batch 5A routes with proper specificity, param decoding, flags, and Vue fallbacks', () => {
		let signedIn = true;
		const d3 = registerPakkiBatch3Routes({ isSignedIn: () => signedIn });
		const d4 = registerPakkiBatch4Routes({ isSignedIn: () => signedIn });
		const d5 = registerPakkiBatch5Routes({ isSignedIn: () => signedIn });

		// 5.1 precedence & decoding
		expect(matchPakkiReactRoute('/my/favorites')?.entry.id).toBe('pakki-batch5-my-favorites');
		expect(matchPakkiReactRoute('/my/drive')?.entry.id).toBe('pakki-batch5-my-drive');
		const driveFolder = matchPakkiReactRoute('/my/drive/folder/fld%2F1');
		expect(driveFolder?.entry.id).toBe('pakki-batch5-my-drive-folder');
		expect(driveFolder?.params.folder).toBe('fld/1');
		const driveFile = matchPakkiReactRoute('/my/drive/file/file%201#notes');
		expect(driveFile?.entry.id).toBe('pakki-batch5-my-drive-file');
		expect(driveFile?.params.fileId).toBe('file 1');
		expect(matchPakkiReactRoute('/my/follow-requests')?.entry.id).toBe('pakki-batch5-my-follow-requests');
		expect(matchPakkiReactRoute('/my/lists')?.entry.id).toBe('pakki-batch5-my-lists');
		expect(matchPakkiReactRoute('/my/lists/list-1')?.entry.id).toBe('pakki-batch5-my-list-detail');
		expect(matchPakkiReactRoute('/list/pub-1')?.entry.id).toBe('pakki-batch5-public-list');
		expect(matchPakkiReactRoute('/my/clips')?.entry.id).toBe('pakki-batch5-my-clips');
		expect(matchPakkiReactRoute('/clips/clip-1')?.entry.id).toBe('pakki-batch5-clip-detail');
		expect(matchPakkiReactRoute('/my/antennas')?.entry.id).toBe('pakki-batch5-my-antennas');
		expect(matchPakkiReactRoute('/my/antennas/create')?.entry.id).toBe('pakki-batch5-my-antenna-create');
		expect(matchPakkiReactRoute('/my/antennas/ant-9')?.entry.id).toBe('pakki-batch5-my-antenna-detail');

		// 5.2 community precedence & decoding
		expect(matchPakkiReactRoute('/channels')?.entry.id).toBe('pakki-batch5-channels');
		expect(matchPakkiReactRoute('/channels/new')?.entry.id).toBe('pakki-batch5-channel-new');
		expect(matchPakkiReactRoute('/channels/ch1/edit')?.entry.id).toBe('pakki-batch5-channel-edit');
		expect(matchPakkiReactRoute('/channels/ch1')?.entry.id).toBe('pakki-batch5-channel-detail');
		expect(matchPakkiReactRoute('/roles/role-1')?.entry.id).toBe('pakki-batch5-role');
		const userTag = matchPakkiReactRoute('/user-tags/%E7%8C%AB');
		expect(userTag?.entry.id).toBe('pakki-batch5-user-tag');
		expect(userTag?.params.tag).toBe('猫');
		expect(matchPakkiReactRoute('/about#charts')?.entry.id).toBe('pakki-batch5-about');
		expect(matchPakkiReactRoute('/about-misskey')?.entry.id).toBe('pakki-batch5-about-misskey');
		expect(matchPakkiReactRoute('/contact')?.entry.id).toBe('pakki-batch5-contact');
		expect(matchPakkiReactRoute('/instance-info/misskey.io')?.entry.id).toBe('pakki-batch5-instance-info');
		expect(matchPakkiReactRoute('/invite')?.entry.id).toBe('pakki-batch5-invite');
		expect(matchPakkiReactRoute('/ads')?.entry.id).toBe('pakki-batch5-ads');

		// 5.4 tools + wide/chromeless + double-slash registry preservation
		expect(matchPakkiReactRoute('/authorize-follow')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/authorize_interaction')?.entry.id).toBe('pakki-batch5-authorize-follow');
		expect(matchPakkiReactRoute('/lookup')?.entry.id).toBe('pakki-batch5-lookup');
		expect(matchPakkiReactRoute('/qr#read')?.entry.id).toBe('pakki-batch5-qr');
		const apiConsole = matchPakkiReactRoute('/api-console');
		expect(apiConsole?.entry.id).toBe('pakki-batch5-api-console');
		expect(apiConsole?.entry.wide).toBe(true);
		expect(matchPakkiReactRoute('/registry')?.entry.id).toBe('pakki-batch5-registry');
		const regKeys = matchPakkiReactRoute('/registry/keys/@/');
		expect(regKeys?.entry.id).toBe('pakki-batch5-registry-keys');
		expect(regKeys?.params.path).toBe('');
		const regVal = matchPakkiReactRoute('/registry/value/@//theme');
		expect(regVal?.entry.id).toBe('pakki-batch5-registry-value');
		expect(regVal?.params.path).toBe('/theme');
		expect(matchPakkiReactRoute('/not-found')?.entry.id).toBe('pakki-batch5-not-found');

		// Signed-in root stays Batch 3 timeline
		expect(matchPakkiReactRoute('/')?.entry.id).toBe('pakki-batch3-home-timeline');

		// Deferred Batch 5B / Batch 6 routes & unmatched paths remain Vue fallback
		expect(isPakkiReactRoute('/admin')).toBe(false);
		expect(isPakkiReactRoute('/admin/users')).toBe(false);
		expect(isPakkiReactRoute('/gallery')).toBe(false);
		expect(isPakkiReactRoute('/pages')).toBe(false);
		expect(isPakkiReactRoute('/reversi')).toBe(false);
		expect(isPakkiReactRoute('/play')).toBe(false);
		expect(isPakkiReactRoute('/install-extensions')).toBe(false);
		expect(isPakkiReactRoute('/@alice/pages/foo')).toBe(false);
		expect(isPakkiReactRoute('/some-unknown-route')).toBe(false);

		// Auth guards when signed out + chromeless routes
		signedIn = false;
		expect(matchPakkiReactRoute('/')?.entry.id).toBe('pakki-batch5-welcome');
		expect(matchPakkiReactRoute('/')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/signup')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/signup-complete/c1')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/verify-email/e1')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/reset-password')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/auth/tok1')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/miauth/s1')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/oauth/authorize')?.entry.chromeless).toBe(true);
		expect(matchPakkiReactRoute('/share')?.entry.chromeless).toBe(true);

		expect(isPakkiReactRoute('/my/favorites')).toBe(false);
		expect(isPakkiReactRoute('/my/drive')).toBe(false);
		expect(isPakkiReactRoute('/my/lists')).toBe(false);
		expect(isPakkiReactRoute('/my/clips')).toBe(false);
		expect(isPakkiReactRoute('/my/antennas')).toBe(false);
		expect(isPakkiReactRoute('/channels/new')).toBe(false);
		expect(isPakkiReactRoute('/channels/c1/edit')).toBe(false);
		expect(isPakkiReactRoute('/registry')).toBe(false);
		// Public clip/list/channel/about routes still work signed out
		expect(isPakkiReactRoute('/list/pub-1')).toBe(true);
		expect(isPakkiReactRoute('/clips/clip-1')).toBe(true);
		expect(isPakkiReactRoute('/channels/c1')).toBe(true);
		expect(isPakkiReactRoute('/about')).toBe(true);

		d5();
		d4();
		d3();
		expect(isPakkiReactRoute('/not-found')).toBe(false);
	});

	it('mounts chromeless Batch 5A guest root and wide /api-console inside PakkiApp', async () => {
		const d5 = registerPakkiBatch5Routes({ isSignedIn: () => false });
		const settings = createSettingsBridge();

		await act(async () => {
			root.render(
				createElement(PakkiSettingsProvider, {
					value: settings,
					children: createElement(PakkiApp, {
						bridge: createBridge(createSnapshot({ fullPath: '/', user: null })),
						onSlotsReady: () => {},
					}),
				}),
			);
			await Promise.resolve();
		});

		expect(container.querySelector('[data-pakki-react-route="pakki-batch5-welcome"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-chromeless="true"]')).not.toBeNull();

		await act(async () => {
			root.render(
				createElement(PakkiSettingsProvider, {
					value: settings,
					children: createElement(PakkiApp, {
						bridge: createBridge(createSnapshot({ fullPath: '/api-console' })),
						onSlotsReady: () => {},
					}),
				}),
			);
			await Promise.resolve();
		});

		expect(container.querySelector('[data-pakki-react-route="pakki-batch5-api-console"]')).not.toBeNull();
		d5();
	});
});
