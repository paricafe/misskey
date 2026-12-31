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
	isPakkiReactRoute,
	matchPakkiReactRoute,
	pakkiI18n,
	registerPakkiBatch4Routes,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { extractLazyRouteDescriptors, isPakkiRouteReadySync } from '../src/pages/shared/lazy-route.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type { PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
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
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		alwaysConfirmFollow: false,
		defaultFollowWithReplies: true,
		devMode: false,
		...overrides,
	};
}

function createBridge(initialSnapshot: PakkiSnapshot): {
	bridge: PakkiBridge;
	setPath: (nextPath: string, viewport?: PakkiSnapshot['viewport']) => void;
} {
	let current = initialSnapshot;
	const listeners = new Set<() => void>();
	const notify = () => {
		for (const listener of [...listeners]) listener();
	};
	const actions = {
		navigate: vi.fn((path: string) => {
			current = { ...current, fullPath: path, isTimelineRoute: false };
			notify();
		}),
		goBack: vi.fn(),
		openCompose: vi.fn(async () => {}),
		publishQuickNote: vi.fn(async () => true),
		uploadFiles: vi.fn(async () => []),
		pickDriveFiles: vi.fn(async () => []),
		switchUserAccount: vi.fn(),
		openAccountMenu: vi.fn(),
		reorderNavItem: vi.fn(),
		reorderDrawerItem: vi.fn(),
		setTimelineSrc: vi.fn(),
		setTimelineFilter: vi.fn(),
		openUrl: vi.fn(),
		openSearch: vi.fn(),
		openInstanceMenu: vi.fn(),
		openThemeToggle: vi.fn(),
		setPakkiFont: vi.fn(),
		setPakkiContrast: vi.fn(),
		openSignin: vi.fn(),
		openSignup: vi.fn(),
		loadTrends: vi.fn(async () => []),
		setPageMetadata: vi.fn(),
		subscribeGlobalEvent: vi.fn(() => () => {}),
		emitGlobalEvent: vi.fn(),
		playSfx: vi.fn(),
		refreshCurrentAccount: vi.fn(),
		markAnnouncementReadLocally: vi.fn(),
		markChatMessagesReadLocally: vi.fn(),
		openAbuseReport: vi.fn(),
		openEmbedCode: vi.fn(),
		openPleaseLogin: vi.fn(async () => false),
		openPostWithHashtag: vi.fn(),
		pickUserWithOptions: vi.fn(async () => null),
		getServerContextNote: vi.fn(() => null),
		getServerContextUser: vi.fn(() => null),
		openUserMenu: vi.fn(async () => {}),
		triggerConfetti: vi.fn(),
		claimAchievement: vi.fn(),
		clearCache: vi.fn(async () => {}),
		toggleDarkMode: vi.fn(async () => {}),
	} as unknown as PakkiBridgeActions;

	return {
		bridge: {
			subscribe: (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			getSnapshot: () => current,
			dispose: () => listeners.clear(),
			actions,
		},
		setPath: (nextPath, viewport) => {
			current = {
				...current,
				fullPath: nextPath,
				isTimelineRoute: false,
				...(viewport ? { viewport } : {}),
			};
			notify();
		},
	};
}

function createMockSettingsBridge(): PakkiSettingsHostBridge {
	const account = {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		description: 'Bio',
		avatarUrl: '/avatar.png',
		bannerUrl: null,
		isBot: false,
		isCat: false,
		speakAsCat: false,
		alwaysMarkNsfw: false,
		autoSensitive: false,
		isLocked: false,
		autoAcceptFollowed: false,
		noCrawle: false,
		preventAiLearning: false,
		isExplorable: true,
		hideOnlineStatus: false,
		publicReactions: true,
		followingVisibility: 'public',
		followersVisibility: 'public',
		chatScope: 'everyone',
		fields: [],
		avatarDecorations: [],
		securityKeysList: [],
		twoFactorEnabled: false,
		usePasswordLessLogin: false,
		email: 'alice@example.com',
		emailVerified: true,
		receiveAnnouncementEmail: true,
		emailNotificationTypes: [],
		mutedWords: [],
		hardMutedWords: [],
		mutedInstances: [],
		alsoKnownAs: [],
		notificationRecieveConfig: {},
	} as unknown as Misskey.entities.MeDetailed;

	const prefs = new Map<string, unknown>([
		['pakkiFont', 'serif'],
		['pakkiContrast', 'medium'],
	]);
	const store = new Map<string, unknown>([
		['darkMode', false],
		['syncDeviceDarkMode', false],
		['customCss', ''],
		['menu', ['home', 'notifications']],
	]);

	return {
		prefs: {
			get: <T = unknown>(key: string) => prefs.get(key) as T,
			commit: (key, value) => { prefs.set(key, value); },
			reset: (key) => { prefs.delete(key); },
			getDefault: () => undefined as never,
			subscribe: () => () => {},
			isLocked: () => false,
			getMeta: () => ({ isAccountOverrided: false, isSyncEnabled: false }),
			setAccountOverride: () => {},
			setSyncEnabled: async () => false,
			openPerPrefMenu: () => {},
			openProfileMenu: () => {},
			enableAutoBackup: async () => {},
			forceCloudBackup: async () => {},
			listCloudBackups: async () => [],
			deleteCloudBackup: async () => {},
		},
		store: {
			get: <T = unknown>(key: string) => store.get(key) as T,
			set: async (key, value) => { store.set(key, value); },
			subscribe: () => () => {},
		},
		account: {
			get: () => account,
			subscribe: () => () => {},
			updateLocally: () => {},
			replaceLocally: () => {},
		},
		instanceInfo: {
			name: 'Misskey',
			hostname: 'example.com',
			port: '443',
			enableEmail: true,
			enableUrlPreview: true,
			federation: 'all',
			swPublickey: null,
		},
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['ja-JP', '日本語'], ['en-US', 'English']],
		loadSettingsSearchIndex: async () => [],
		suggestReload: () => {},
		unisonReload: () => {},
		signout: async () => {},
		authenticate: async () => ({ canceled: true }),
		cropImageFile: async (file) => file,
		renderQrCodeSvg: async () => '<svg></svg>',
		webauthn: {
			isSupported: () => true,
			startRegistration: async () => ({}),
		},
		triggerConfetti: () => {},
		claimAchievement: () => {},
		storagePersistence: {
			supported: false,
			getPersisted: async () => true,
			enable: async () => true,
			skip: () => {},
		},
		downloadEmojiIndex: async () => {},
		removeEmojiIndex: async () => {},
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
				supported: true,
				permission: 'default',
				registered: false,
				sendReadMessage: false,
				endpoint: null,
			}),
			subscribe: async () => true,
			unsubscribe: async () => true,
			updateSendReadMessage: async () => true,
		},
		drivePresets: {
			editWatermarkPreset: async () => null,
			editImageFramePreset: async () => null,
		},
	};
}

function createMockRuntime(): PakkiApiRuntime {
	const userCaro = {
		id: 'u_carol',
		username: 'carol',
		host: 'remote.example',
		name: 'Carol Remote',
		avatarUrl: '/carol.png',
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'online',
		url: 'https://remote.example/@carol',
		description: 'Remote user bio',
		followersCount: 10,
		followingCount: 5,
		notesCount: 12,
		createdAt: '2025-01-01T00:00:00.000Z',
		updatedAt: '2025-01-02T00:00:00.000Z',
		isLocked: false,
		isBot: false,
		isCat: false,
		isFollowing: false,
		isFollowed: false,
		pinnedNotes: [],
		fields: [],
		verifiedLinks: [],
		roles: [],
	};

	const channel: PakkiChannelConnection = {
		dispose: () => {},
		on: () => {},
		off: () => {},
		send: () => {},
	};

	return {
		request: vi.fn(async (endpoint: string) => {
			switch (endpoint) {
				case 'users/show':
					return userCaro;
				case 'users/following':
				case 'users/followers':
				case 'users/notes':
				case 'users/reactions':
				case 'users/clips':
				case 'users/lists/list':
				case 'i/signin-history':
				case 'i/apps':
				case 'i/webhooks/list':
				case 'mute/list':
				case 'renote-mute/list':
				case 'blocking/list':
				case 'drive/files':
					return [];
				case 'drive':
					return { capacity: 1024 * 1024 * 100, usage: 1024 * 512 };
				case 'get-avatar-decorations':
					return [];
				default:
					return {};
			}
		}) as PakkiApiRuntime['request'],
		requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
		uploadFile: vi.fn(),
		connectChannel: () => channel,
		subscribeNote: () => () => {},
	};
}

async function flushUi() {
	await act(async () => {
		await Promise.resolve();
		await new Promise((resolve) => {
			window.setTimeout(resolve, 20);
		});
	});
}

describe('Pakki Batch 4 Route Registration', () => {
	let container: HTMLDivElement | null = null;
	let root: Root | null = null;
	let disposeRoutes: (() => void) | null = null;
	const savedI18n = { ts: pakkiI18n.ts, tsx: pakkiI18n.tsx };

	beforeEach(() => {
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		setPakkiI18n(createTestPakkiI18n());
		setPakkiApiRuntime(createMockRuntime());
	});

	afterEach(async () => {
		if (disposeRoutes) {
			disposeRoutes();
			disposeRoutes = null;
		}
		if (root) {
			await act(async () => {
				root!.unmount();
			});
			root = null;
		}
		container?.remove();
		container = null;
		resetPakkiApiRuntime();
		setPakkiI18n(savedI18n);
		vi.restoreAllMocks();
	});

	it('matches Batch 4 user and settings routes accurately, skips 3-segment Vue pages, and cleans up on dispose', () => {
		let signedIn = false;
		disposeRoutes = registerPakkiBatch4Routes({
			isSignedIn: () => signedIn,
		});

		// User routes work whether signed in or out
		const followingMatch = matchPakkiReactRoute('/@alice/following');
		expect(followingMatch?.entry.id).toBe('pakki-batch4-user-following');
		expect(followingMatch?.params).toEqual({ acct: 'alice' });

		const followersMatch = matchPakkiReactRoute('/@carol%40remote.example/followers');
		expect(followersMatch?.entry.id).toBe('pakki-batch4-user-followers');
		expect(followersMatch?.params).toEqual({ acct: 'carol@remote.example' });

		const remoteUserMatch = matchPakkiReactRoute('/@carol@remote.example');
		expect(remoteUserMatch?.entry.id).toBe('pakki-batch4-user-profile');
		expect(remoteUserMatch?.params).toEqual({ acct: 'carol@remote.example' });

		const tabMatch = matchPakkiReactRoute('/@alice/reactions');
		expect(tabMatch?.entry.id).toBe('pakki-batch4-user-profile');
		expect(tabMatch?.params).toEqual({ acct: 'alice', page: 'reactions' });

		// Must fall through to Vue pages/page.vue for /@username/pages/pageName
		expect(isPakkiReactRoute('/@alice/pages/my-custom-page')).toBe(false);

		// Settings routes require sign-in
		expect(isPakkiReactRoute('/settings')).toBe(false);
		expect(isPakkiReactRoute('/settings/profile')).toBe(false);
		expect(isPakkiReactRoute('/settings/webhook/edit/wh1')).toBe(false);

		signedIn = true;
		expect(isPakkiReactRoute('/settings')).toBe(true);
		expect(isPakkiReactRoute('/settings/')).toBe(true);
		expect(isPakkiReactRoute('/settings/profile')).toBe(true);
		expect(matchPakkiReactRoute('/settings/webhook/edit/wh1')?.params).toEqual({
			subpath: 'webhook/edit/wh1',
		});

		disposeRoutes();
		disposeRoutes = null;
		expect(isPakkiReactRoute('/@alice')).toBe(false);
		expect(isPakkiReactRoute('/@alice/following')).toBe(false);
		expect(isPakkiReactRoute('/settings/profile')).toBe(false);
	});

	it('keeps the settings rail, header and search index mounted across desktop subpages', async () => {
		vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 920, 800));
		const { bridge, setPath } = createBridge(createSnapshot({ fullPath: '/settings', isTimelineRoute: false }));
		disposeRoutes = registerPakkiBatch4Routes({ onNavigate: bridge.actions.navigate });
		const settings = createMockSettingsBridge();
		const loadIndex = vi.spyOn(settings, 'loadSettingsSearchIndex').mockResolvedValue([
			{ id: 'pari', path: '/settings/theme', label: 'Appearance', keywords: [] },
		]);
		root = createRoot(container!);
		await act(async () => {
			root!.render(createElement(PakkiSettingsProvider, { value: settings }, createElement(PakkiApp, { bridge })));
		});
		await flushUi();
		const shell = container!.querySelector('[data-pakki-settings]')!;
		const menu = shell.querySelector('nav');
		const search = shell.querySelector<HTMLInputElement>('input[type="search"]')!;
		const header = shell.querySelector('[data-pakki-settings-header]');
		expect(search).not.toBeNull();
		expect(menu?.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/settings/profile');
		const measure = vi.spyOn(shell, 'appendChild');
		act(() => setPath('/settings/theme'));
		await vi.waitFor(() => {
			expect(shell.querySelector('[data-pakki-page="appearance"]')).not.toBeNull();
		});
		const appearance = shell.querySelector('[data-pakki-page="appearance"]');
		expect(appearance).not.toBeNull();
		act(() => setPath('/settings/theme#pari'));
		expect(shell.querySelector('[data-pakki-page="appearance"]')).toBe(appearance);
		act(() => setPath('/settings/preferences'));
		await vi.waitFor(() => {
			expect(shell.querySelector('[data-pakki-page="preferences"]')).not.toBeNull();
		});
		expect(shell.querySelector('nav')).toBe(menu);
		expect(shell.querySelector('input[type="search"]')).toBe(search);
		expect(shell.querySelector('[data-pakki-settings-header]')).toBe(header);
		expect(menu?.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/settings/preferences');
		act(() => {
			Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Appearance');
			search.dispatchEvent(new Event('input', { bubbles: true }));
		});
		act(() => shell.querySelector<HTMLAnchorElement>('a[role="option"]')!.click());
		const highlighted = '[data-in-app-search-marker-id="pari"][data-pakki-search-highlighted]';
		expect(shell.querySelector(highlighted)).not.toBeNull();
		act(() => setPath('/settings/preferences'));
		act(() => setPath('/settings/theme'));
		expect(shell.querySelector(highlighted)).toBeNull();
		expect(loadIndex).toHaveBeenCalledTimes(1);
		expect(measure).not.toHaveBeenCalled();
	});

	it.each([true, false])('keeps mobile settings mounted on entry and return with animation=%s', async (animation) => {
		const { bridge } = createBridge(createSnapshot({ fullPath: '/settings', isTimelineRoute: false, viewport: 'mobile', animation }));
		disposeRoutes = registerPakkiBatch4Routes({ onNavigate: bridge.actions.navigate });
		const settings = createMockSettingsBridge();
		const loadIndex = vi.spyOn(settings, 'loadSettingsSearchIndex');
		root = createRoot(container!);
		await act(async () => {
			root!.render(createElement(PakkiSettingsProvider, { value: settings }, createElement(PakkiApp, { bridge })));
		});
		await flushUi();
		const shell = container!.querySelector('[data-pakki-settings]')!;
		const cancel = vi.fn();
		const animate = vi.fn((_frames: Keyframe[]) => ({ cancel }));
		Object.assign(shell, { animate });
		act(() => shell.querySelector<HTMLAnchorElement>('a[href="/settings/preferences"]')!.click());
		await vi.waitFor(() => {
			expect(shell.querySelector('[data-pakki-page="preferences"]')).not.toBeNull();
		});
		act(() => shell.querySelector<HTMLAnchorElement>('[data-pakki-settings-back]')!.click());
		expect(shell.querySelector('[data-pakki-settings-nav-grid]')).not.toBeNull();
		expect(loadIndex).toHaveBeenCalledTimes(1);
		expect(animate).toHaveBeenCalledTimes(animation ? 2 : 0);
		expect(cancel).toHaveBeenCalledTimes(animation ? 1 : 0);
		if (animation) {
			const offsets = animate.mock.calls.map(([frames]) => parseFloat(String(frames[0].translate)));
			expect(offsets[0]).toBeGreaterThan(0);
			expect(offsets[1]).toBe(-offsets[0]);
		}
	});

	it('mounts Batch 4 routes in PakkiApp and redirects Pakki-removed settings subpaths', async () => {
		const onNavigate = vi.fn();
		disposeRoutes = registerPakkiBatch4Routes({
			isSignedIn: () => true,
			onNavigate,
		});

		const { bridge, setPath } = createBridge(createSnapshot({ fullPath: '/@carol@remote.example' }));
		const settingsBridge = createMockSettingsBridge();
		root = createRoot(container!);
		await act(async () => {
			root!.render(
				createElement(PakkiSettingsProvider, {
					value: settingsBridge,
					children: createElement(PakkiApp, {
						bridge,
					}),
				}),
			);
		});
		await flushUi();

		expect(container!.querySelector('[data-pakki-react-route]')?.children.length).toBeGreaterThan(0);

		const routeChecks = [
			'/@alice/following',
			'/settings/profile',
			'/settings/theme',
			'/settings/drive',
			'/settings/webhook/edit/wh1',
		];

		for (const nextPath of routeChecks) {
			act(() => {
				setPath(nextPath);
			});
			await flushUi();
			const reactSlot = container!.querySelector('[data-pakki-react-route]');
			expect(reactSlot).not.toBeNull();
			expect(reactSlot!.children.length).toBeGreaterThan(0);
		}

		act(() => {
			setPath('/settings/pari');
		});
		await vi.waitFor(() => {
			expect(onNavigate).toHaveBeenCalledWith('/settings/theme#pari', { mode: 'replace' });
		});
		expect(container!.querySelector('[data-in-app-search-marker-id="pari"][data-pakki-search-highlighted]')).not.toBeNull();

		act(() => {
			setPath('/settings/navbar');
		});
		await vi.waitFor(() => {
			expect(onNavigate).toHaveBeenCalledWith('/settings/preferences', { mode: 'replace' });
		});
		expect(container!.querySelector('[data-pakki-page="preferences"]')).not.toBeNull();
		onNavigate.mockClear();

		act(() => {
			setPath('/settings/sounds');
		});
		await vi.waitFor(() => {
			expect(onNavigate).toHaveBeenCalledWith('/settings/preferences', { mode: 'replace' });
		});

		act(() => {
			setPath('/settings/theme/install');
		});
		await vi.waitFor(() => {
			expect(onNavigate).toHaveBeenCalledWith('/settings/theme', { mode: 'replace' });
		});
	});

	it('reports unloaded settings subpages as not ready synchronously even after PakkiSettingsRouteHost is loaded', async () => {
		disposeRoutes = registerPakkiBatch4Routes({ isSignedIn: () => true });
		const hostMatch = matchPakkiReactRoute('/settings/profile');
		expect(hostMatch).not.toBeNull();
		for (const desc of extractLazyRouteDescriptors(hostMatch!.entry.render(hostMatch!.params, hostMatch!.context))) {
			await desc.preload();
		}
		expect(isPakkiRouteReadySync(hostMatch)).toBe(true);

		const accountDataMatch = matchPakkiReactRoute('/settings/account-data');
		expect(accountDataMatch).not.toBeNull();
		expect(isPakkiRouteReadySync(accountDataMatch)).toBe(false);
		const descriptors = extractLazyRouteDescriptors(accountDataMatch!.entry.render(accountDataMatch!.params, accountDataMatch!.context));
		expect(descriptors.length).toBeGreaterThanOrEqual(2);
		for (const desc of descriptors) {
			await desc.preload();
		}
		expect(isPakkiRouteReadySync(accountDataMatch)).toBe(true);
	});
});
