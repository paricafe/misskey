/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { buildAdminSearchIndex, buildSettingsSearchIndex } from '../src/host/search-indexes.js';
import { getPakkiFontSize } from '../src/core/font-size.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { pakkiI18n, setPakkiI18n } from '../src/core/runtime.js';
import { validSyncedPreference } from '../src/runtime/syncable-preferences.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const EXPECTED_REMOVED_PATHS = [
	'/settings/navbar',
	'/settings/pari',
	'/settings/sounds',
	'/settings/statusbar',
	'/settings/deck',
	'/settings/plugin',
	'/settings/plugin/install',
	'/settings/theme/install',
	'/settings/theme/manage',
] as const;
import { PakkiSettingsProvider } from '../src/core/settings-context.js';
import { pakkiStorage } from '../src/core/storage.js';
import {
	clearPakkiOverlaysForTest,
	PakkiOverlayHost,
} from '../src/overlays/PakkiOverlayHost.js';
import { PakkiAdminShell } from '../src/pages/admin/shared/PakkiAdminShell.js';
import {
	PakkiSearchMarker,
	PakkiSettingsShell,
	useAdaptiveSplitNav,
} from '../src/pages/settings/shell/index.js';
import {
	PakkiSettingsAppearancePage,
	PakkiSettingsCustomCssPage,
	PakkiSettingsEmojiPalettePage,
	PakkiSettingsMigrationSection,
	PakkiSettingsOtherPage,
	PakkiSettingsPreferencesPage,
} from '../src/pages/settings/general/index.js';
import { h } from '../src/shell/h.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import type {
	PakkiAccountDetails,
	PakkiSettingsHostBridge,
	PakkiSettingsSearchIndexItem,
} from '../src/core/settings-context.js';
import type { ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

function createMockAccount(overrides: Partial<PakkiAccountDetails> = {}): PakkiAccountDetails {
	return {
		id: 'u1',
		name: 'Alice',
		username: 'alice',
		host: null,
		avatarUrl: 'https://example.com/avatar.png',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		instance: undefined,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		url: null,
		uri: null,
		movedTo: null,
		alsoKnownAs: ['@old@example.org'],
		createdAt: '2024-01-01T00:00:00.000Z',
		updatedAt: null,
		lastFetchedAt: null,
		bannerUrl: null,
		bannerBlurhash: null,
		isLocked: false,
		isSilenced: false,
		isSuspended: false,
		description: null,
		location: null,
		birthday: null,
		lang: null,
		fields: [],
		verifiedLinks: [],
		followersCount: 1,
		followingCount: 1,
		notesCount: 1,
		pinnedNoteIds: [],
		pinnedNotes: [],
		pinnedPageId: null,
		pinnedPage: null,
		publicReactions: false,
		followingVisibility: 'public',
		followersVisibility: 'public',
		chatScope: 'everyone',
		roles: [
			{
				id: 'r1',
				name: 'Tester',
				color: '#86b300',
				iconUrl: null,
				description: 'Test role',
				isModerator: false,
				isAdministrator: false,
				displayOrder: 0,
			},
		],
		memo: null,
		moderationNote: '',
		twoFactorEnabled: false,
		usePasswordLessLogin: false,
		securityKeys: false,
		avatarId: null,
		bannerId: null,
		followedMessage: null,
		isModerator: false,
		isAdmin: false,
		injectFeaturedNote: false,
		receiveAnnouncementEmail: false,
		alwaysMarkNsfw: false,
		autoSensitive: false,
		carefulBot: false,
		autoAcceptFollowed: false,
		noCrawle: false,
		preventAiLearning: false,
		isExplorable: true,
		isDeleted: false,
		twoFactorBackupCodesStock: 'none',
		hideOnlineStatus: false,
		hasUnreadSpecifiedNotes: false,
		hasUnreadMentions: false,
		hasUnreadAnnouncement: false,
		unreadAnnouncements: [],
		hasUnreadAntenna: false,
		hasUnreadChannel: false,
		hasUnreadNotification: false,
		hasPendingReceivedFollowRequest: false,
		unreadNotificationsCount: 0,
		mutedWords: [],
		hardMutedWords: [],
		mutedInstances: [],
		notificationRecieveConfig: {},
		emailNotificationTypes: [],
		achievements: [],
		loggedInDays: 1,
		policies: {
			gtlAvailable: true,
			ltlAvailable: true,
			canPublicNote: true,
			mentionLimit: 10,
			canInvite: false,
			inviteLimit: 0,
			inviteLimitCycle: 0,
			inviteExpirationTime: 0,
			canManageCustomEmojis: false,
			canManageAvatarDecorations: false,
			canSearchNotes: true,
			canUseTranslator: false,
			canHideAds: false,
			driveCapacityMb: 100,
			maxFileSizeMb: 10,
			alwaysMarkNsfw: false,
			skipNsfwDetection: false,
			pinLimit: 5,
			antennaLimit: 5,
			wordMuteLimit: 200,
			webhookLimit: 5,
			clipLimit: 10,
			noteEachClipsLimit: 50,
			userListLimit: 10,
			userEachUserListsLimit: 50,
			rateLimitFactor: 1,
			avatarDecorationLimit: 1,
			canCreateContent: false,
			canUpdateContent: false,
			canDeleteContent: false,
			canPurgeAccount: false,
			canUpdateAvatar: true,
			canUpdateBanner: true,
			canUseDriveFile: true,
			canCreatePages: false,
			canCreateGallery: false,
			canCreateClip: true,
			canUseChat: true,
			chatAvailability: 'available',
			uploadableFileTypes: ['*/*'],
		},
		...overrides,
	} as PakkiAccountDetails;
}

function createMockSnapshot(user: PakkiAccountDetails): PakkiSnapshot {
	return {
		host: 'misskey.test',
		url: 'https://misskey.test',
		version: '2026.1.0',
		isPakkiUi: true,
		darkMode: false,
		font: 'serif',
		contrast: 'medium',
		isAuthenticated: true,
		user: user as unknown as Misskey.entities.MeDetailed,
		isModerator: Boolean(user.isModerator),
		isAdmin: Boolean(user.isAdmin),
		instance: {
			name: 'Misskey Test',
			shortName: 'Test',
			description: null,
			iconUrl: null,
			themeColor: '#86b300',
			disableRegistration: false,
			policies: user.policies,
			features: {},
		},
		timelines: {
			activeTimeline: 'home',
			availableTimelines: ['home', 'local'],
			listOptions: [],
			antennaOptions: [],
			pinnedLists: [],
			pinnedAntennas: [],
		},
		nav: {
			primaryOrder: [],
			drawerOrder: [],
			availableItems: [],
		},
		counters: {
			unreadNotificationsCount: 0,
			hasUnreadMentions: false,
			hasUnreadSpecifiedNotes: false,
			hasPendingFollowRequests: false,
			hasUnreadAnnouncement: false,
			hasUnreadAntenna: false,
			hasUnreadChannel: false,
			hasUnreadChatMessages: false,
		},
	} as unknown as PakkiSnapshot;
}

function createMockHostBridge(options: {
	initialPrefs?: Record<string, unknown>;
	initialStore?: Record<string, unknown>;
	account?: Partial<PakkiAccountDetails>;
	searchIndex?: PakkiSettingsSearchIndexItem[];
	persisted?: boolean;
	isSafeMode?: boolean;
} = {}) {
	const prefValues: Record<string, unknown> = { ...(options.initialPrefs ?? {}) };
	const storeValues: Record<string, unknown> = {
		lang: 'ja-JP',
		darkMode: false,
		...(options.initialStore ?? {}),
	};
	const prefListeners = new Map<string, Set<() => void>>();
	const storeListeners = new Map<string, Set<() => void>>();
	const metaListeners = new Map<string, Set<() => void>>();
	let currentAccount = createMockAccount(options.account);
	const accountListeners = new Set<() => void>();
	let persisted = options.persisted ?? false;

	const openPerPrefMenu = vi.fn();
	const suggestReload = vi.fn();
	const unisonReload = vi.fn();
	const signout = vi.fn(async () => undefined);
	const downloadEmojiIndex = vi.fn(async (lang: string) => {
		const prev = (storeValues.additionalUnicodeEmojiIndexes as Record<string, unknown>) ?? {};
		storeValues.additionalUnicodeEmojiIndexes = { ...prev, [lang]: { loaded: true } };
		for (const cb of storeListeners.get('additionalUnicodeEmojiIndexes') ?? []) cb();
	});
	const removeEmojiIndex = vi.fn(async (lang: string) => {
		const prev = { ...((storeValues.additionalUnicodeEmojiIndexes as Record<string, unknown>) ?? {}) };
		delete prev[lang];
		storeValues.additionalUnicodeEmojiIndexes = prev;
		for (const cb of storeListeners.get('additionalUnicodeEmojiIndexes') ?? []) cb();
	});
	const previewEmojiPicker = vi.fn();
	const storageEnable = vi.fn(async () => {
		persisted = true;
		return true;
	});

	const bridge: PakkiSettingsHostBridge = {
		prefs: {
			get: <T = unknown>(key: string) => prefValues[key] as T,
			commit: (key: string, value: unknown) => {
				prefValues[key] = value;
				for (const cb of prefListeners.get(key) ?? []) cb();
			},
			reset: (key: string) => {
				delete prefValues[key];
				for (const cb of prefListeners.get(key) ?? []) cb();
			},
			getDefault: <T = unknown>() => undefined as T,
			subscribe: (key: string, listener: () => void) => {
				let set = prefListeners.get(key);
				if (!set) {
					set = new Set();
					prefListeners.set(key, set);
				}
				set.add(listener);
				return () => set.delete(listener);
			},
			isLocked: () => false,
			getMeta: () => ({ isAccountOverrided: false, isSyncEnabled: false }),
			subscribeMeta: (key: string, listener: () => void) => {
				let set = metaListeners.get(key);
				if (!set) {
					set = new Set();
					metaListeners.set(key, set);
				}
				set.add(listener);
				return () => set.delete(listener);
			},
			setAccountOverride: vi.fn(),
			setSyncEnabled: vi.fn(async () => true),
			openPerPrefMenu,
			openProfileMenu: vi.fn(),
			enableAutoBackup: vi.fn(async () => undefined),
			forceCloudBackup: vi.fn(async () => undefined),
			listCloudBackups: vi.fn(async () => []),
			deleteCloudBackup: vi.fn(async () => undefined),
		},
		store: {
			get: <T = unknown>(key: string) => storeValues[key] as T,
			set: vi.fn(async (key: string, value: unknown) => {
				storeValues[key] = value;
				for (const cb of storeListeners.get(key) ?? []) cb();
			}),
			subscribe: (key: string, listener: () => void) => {
				let set = storeListeners.get(key);
				if (!set) {
					set = new Set();
					storeListeners.set(key, set);
				}
				set.add(listener);
				return () => set.delete(listener);
			},
		},
		account: {
			get: () => currentAccount,
			subscribe: (listener: () => void) => {
				accountListeners.add(listener);
				return () => accountListeners.delete(listener);
			},
			updateLocally: (patch) => {
				currentAccount = { ...currentAccount, ...patch };
				for (const cb of accountListeners) cb();
			},
			replaceLocally: (next) => {
				currentAccount = next as PakkiAccountDetails;
				for (const cb of accountListeners) cb();
			},
		},
		instanceInfo: {
			name: 'Misskey Test',
			hostname: 'misskey.test',
			port: '',
			enableEmail: true,
			enableUrlPreview: true,
			federation: 'all',
			swPublickey: null,
		},
		isPakkiUi: true,
		isSafeMode: Boolean(options.isSafeMode),
		langs: [
			['ja-JP', '日本語'],
			['en-US', 'English'],
		],
		loadSettingsSearchIndex: vi.fn(
			async () =>
				options.searchIndex ?? [
					{
						id: 'pref-theme',
						path: '/settings/theme',
						label: 'Theme Sync',
						keywords: ['syncDeviceDarkMode', 'dark', 'theme'],
					},
					{
						id: 'pref-pari',
						parentId: 'pref-theme',
						label: 'Pari Font',
						keywords: ['pari', 'font', 'contrast'],
					},
					{
						id: 'removed-sounds',
						path: '/settings/sounds',
						label: 'Sounds',
						keywords: ['sounds'],
					},
				],
		),
		suggestReload,
		unisonReload,
		signout,
		authenticate: vi.fn(async () => ({ canceled: false, password: 'pw', token: null })),
		cropImageFile: vi.fn(async (file) => file),
		renderQrCodeSvg: vi.fn(async () => '<svg />'),
		webauthn: {
			isSupported: () => false,
			startRegistration: vi.fn(async () => ({})),
		},
		triggerConfetti: vi.fn(),
		claimAchievement: vi.fn(),
		storagePersistence: {
			supported: true,
			getPersisted: vi.fn(async () => persisted),
			enable: storageEnable,
			skip: vi.fn(),
		},
		downloadEmojiIndex,
		removeEmojiIndex,
		triggerTestNotification: vi.fn(),
		isDeviceDarkMode: () => false,
		previewEmojiPicker,
		accounts: {
			listStored: vi.fn(async () => []),
			switchAccount: vi.fn(async () => undefined),
			removeAccount: vi.fn(async () => undefined),
			addExisting: vi.fn(async () => undefined),
			createNew: vi.fn(async () => undefined),
		},
		pushNotification: {
			getStatus: vi.fn(async () => ({
				supported: false,
				permission: 'unsupported' as const,
				registered: false,
				sendReadMessage: false,
				endpoint: null,
			})),
			subscribe: vi.fn(async () => false),
			unsubscribe: vi.fn(async () => false),
			updateSendReadMessage: vi.fn(async () => false),
		},
		drivePresets: {
			editWatermarkPreset: vi.fn(async () => null),
			editImageFramePreset: vi.fn(async () => null),
		},
	};

	const snapshot = createMockSnapshot(currentAccount);
	const pakkiBridge: PakkiBridge = {
		subscribe: () => () => undefined,
		getSnapshot: () => snapshot,
		actions: {} as PakkiBridgeActions,
		dispose: () => undefined,
	};

	return {
		bridge,
		pakkiBridge,
		prefValues,
		storeValues,
		openPerPrefMenu,
		suggestReload,
		unisonReload,
		signout,
		downloadEmojiIndex,
		removeEmojiIndex,
		previewEmojiPicker,
		storageEnable,
	};
}

let mountedContainer: HTMLElement | null = null;
let mountedRoot: Root | null = null;

function setViewportWidth(width: number) {
	Object.defineProperty(window, 'innerWidth', {
		configurable: true,
		writable: true,
		value: width,
	});
	window.matchMedia = vi.fn((query: string) => {
		const maxMatch = /max-width:\s*(\d+)px/.exec(query);
		const matches = maxMatch ? width <= Number(maxMatch[1]) : false;
		return {
			matches,
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn(() => false),
		} as unknown as MediaQueryList;
	});
}

async function mountTest(
	element: ReactNode,
	hostBridge: PakkiSettingsHostBridge,
	pakkiBridge: PakkiBridge,
) {
	mountedContainer = window.document.createElement('div');
	window.document.body.appendChild(mountedContainer);
	mountedRoot = createRoot(mountedContainer);
	await renderTest(element, hostBridge, pakkiBridge);
	return mountedContainer;
}

async function renderTest(element: ReactNode, hostBridge: PakkiSettingsHostBridge, pakkiBridge: PakkiBridge) {
	await act(async () => {
		mountedRoot!.render(
			h(
				PakkiHostProvider,
				{ bridge: pakkiBridge },
				h(
					PakkiSettingsProvider,
					{ value: hostBridge },
					h(
						'div',
						{ 'data-pakki-settings': 'true' },
						element,
						h(PakkiOverlayHost, null),
					),
				),
			),
		);
	});
}

async function flushUi() {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

async function clickEl(el: Element | null) {
	expect(el).not.toBeNull();
	await act(async () => {
		el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
	});
	await flushUi();
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, next: string) {
	const proto =
		input instanceof HTMLTextAreaElement
			? HTMLTextAreaElement.prototype
			: HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
	setter?.call(input, next);
	input.dispatchEvent(new Event('input', { bubbles: true }));
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

function pressSearchKey(input: HTMLInputElement, key: string, isComposing = false) {
	const event = new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true });
	act(() => { input.dispatchEvent(event); });
	return event.defaultPrevented;
}

async function mountAdminSearch(width: number) {
	vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, 800));
	setPakkiApiRuntime({
		request: async () => [] as never,
		requestGet: async () => ({}) as never,
		connectChannel: vi.fn(),
		subscribeNote: vi.fn(),
	});
	const { bridge, pakkiBridge } = createMockHostBridge({ account: { isAdmin: true } });
	bridge.loadAdminSearchIndex = async () => buildAdminSearchIndex();
	const onNavigate = vi.fn();
	const shell = h(PakkiAdminShell, { activePath: '/admin/overview', onNavigate });
	const container = await mountTest(shell, bridge, pakkiBridge);
	return { container, onNavigate, shell, bridge, pakkiBridge };
}

function findButtonByText(root: ParentNode, substring: string): HTMLButtonElement | null {
	for (const btn of Array.from(root.querySelectorAll('button'))) {
		if ((btn.textContent ?? '').includes(substring)) {
			return btn;
		}
	}
	return null;
}

async function confirmDialog() {
	await flushUi();
	const okBtn = window.document.body.querySelector<HTMLButtonElement>(
		'[data-testid="modal-dialog-ok"]',
	);
	expect(okBtn).not.toBeNull();
	await clickEl(okBtn);
}

describe('Pakki settings shell and general pages', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setViewportWidth(1280);
		pakkiStorage.removeItem('customCss');
		window.localStorage.clear();
		clearPakkiOverlaysForTest();
	});

	afterEach(async () => {
		if (mountedRoot) {
			await act(async () => {
				mountedRoot!.unmount();
			});
			mountedRoot = null;
		}
		mountedContainer?.remove();
		mountedContainer = null;
		vi.restoreAllMocks();
		clearPakkiOverlaysForTest();
		resetPakkiApiRuntime();
		pakkiStorage.removeItem('customCss');
		window.localStorage.clear();
	});

	it('auto-redirects on wide desktop root and renders narrow split-nav grid / back button', async () => {
		const { bridge, pakkiBridge } = createMockHostBridge();
		const onNavigate = vi.fn();
		const width = vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 920, 800));

		await mountTest(
			h(
				PakkiSettingsShell,
				{ activePath: '/settings', onNavigate },
				h('div', { 'data-testid': 'subpage-body' }, 'Body'),
			),
			bridge,
			pakkiBridge,
		);
		await flushUi();
		expect(onNavigate).toHaveBeenCalledWith('/settings/profile', { mode: 'replace' });

		await act(async () => {
			mountedRoot!.unmount();
		});
		mountedRoot = null;
		mountedContainer?.remove();
		mountedContainer = null;

		setViewportWidth(1200);
		width.mockReturnValue(new DOMRect(0, 0, 576, 800));
		onNavigate.mockClear();
		const narrowRootContainer = await mountTest(
			h(
				PakkiSettingsShell,
				{ activePath: '/settings', onNavigate },
				h('div', { 'data-testid': 'subpage-body' }, 'Body'),
			),
			bridge,
			pakkiBridge,
		);
		await flushUi();
		expect(onNavigate).not.toHaveBeenCalled();
		expect(
			narrowRootContainer.querySelector('[data-pakki-settings-nav-grid="true"]'),
		).not.toBeNull();
		expect(narrowRootContainer.querySelector('[data-testid="subpage-body"]')).toBeNull();

		const appearanceLinks = narrowRootContainer.querySelectorAll('a[href="/settings/theme"]');
		expect(appearanceLinks).toHaveLength(1);
		expect(appearanceLinks[0]?.textContent).toContain(pakkiI18n.ts.appearance);

		for (const removed of EXPECTED_REMOVED_PATHS) {
			expect(narrowRootContainer.innerHTML).not.toContain(removed);
		}

		await act(async () => {
			mountedRoot!.render(
				h(
					PakkiHostProvider,
					{ bridge: pakkiBridge },
					h(
						PakkiSettingsProvider,
						{ value: bridge },
						h(
							PakkiSettingsShell,
							{ activePath: '/settings/preferences', title: 'Preferences', onNavigate },
							h('div', { 'data-testid': 'subpage-body' }, 'Preferences Body'),
						),
						h(PakkiOverlayHost, null),
					),
				),
			);
		});
		await flushUi();

		expect(narrowRootContainer.querySelector('[data-testid="subpage-body"]')).not.toBeNull();
		const backLink = narrowRootContainer.querySelector<HTMLAnchorElement>(
			'[data-pakki-settings-back="true"]',
		);
		expect(backLink).not.toBeNull();
		await clickEl(backLink);
		expect(onNavigate).toHaveBeenCalledWith('/settings');
	});

	it('waits for a visible wide container and reuses menu measurements across resizes', async () => {
		const { bridge, pakkiBridge } = createMockHostBridge();
		const onNavigate = vi.fn();
		const observed = vi.spyOn(window.ResizeObserver.prototype, 'observe');
		const resize = vi.spyOn(window, 'ResizeObserver');
		const container = await mountTest(h(PakkiSettingsShell, { activePath: '/settings', onNavigate }), bridge, pakkiBridge);
		const shell = container.querySelector('[data-pakki-split-mode]');
		const targetObserver = observed.mock.contexts[observed.mock.calls.findIndex(([target]) => target === shell)];
		const index = resize.mock.instances.findIndex(instance => instance === targetObserver);
		const observer = resize.mock.instances[index];
		const notify = resize.mock.calls[index]?.[0];
		if (!shell || !notify || !observer) throw new Error('Missing settings resize observer');
		const measure = vi.spyOn(shell, 'appendChild');
		const resizeTo = (inlineSize: number) => {
			const size = [{ inlineSize, blockSize: 800 }];
			act(() => notify([{
				target: shell,
				borderBoxSize: size,
				contentBoxSize: size,
				devicePixelContentBoxSize: size,
				contentRect: new DOMRect(0, 0, inlineSize, 800),
			}], observer));
		};
		resizeTo(599.75);
		expect(onNavigate).not.toHaveBeenCalled();
		expect(measure).not.toHaveBeenCalled();
		resizeTo(900);
		expect(onNavigate).toHaveBeenCalledWith('/settings/profile', { mode: 'replace' });
		expect(measure).toHaveBeenCalled();
		measure.mockClear();
		resizeTo(940);
		expect(measure).not.toHaveBeenCalled();
		expect(onNavigate).toHaveBeenCalledTimes(1);
	});

	it('keeps mobile search and section titles when a landscape container would otherwise use icons', async () => {
		const { bridge, pakkiBridge } = createMockHostBridge();
		pakkiBridge.getSnapshot().viewport = 'mobile';
		const onNavigate = vi.fn();
		vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 620, 800));
		const container = await mountTest(h(PakkiSettingsShell, {
			activePath: '/settings',
			onNavigate,
			groups: [{ title: 'Account settings', items: [{ text: 'Display preferences', to: '/settings/preferences' }] }],
		}), bridge, pakkiBridge);
		expect(onNavigate).not.toHaveBeenCalled();
		expect(container.querySelector('[data-pakki-split-mode="narrow"] input[type="search"]')).not.toBeNull();
		expect(container.textContent).toContain('Account settings');
	});

	it.each([['wide-full', 1050], ['wide-icons', 604]] as const)('resets admin search selection after narrowing a query in %s', async (mode, width) => {
		const { container, onNavigate } = await mountAdminSearch(width);
		expect(container.querySelector('[data-pakki-admin-shell]')?.getAttribute('data-pakki-split-mode')).toBe(mode);
		if (mode === 'wide-icons') await clickEl(container.querySelector(`button[aria-label="${pakkiI18n.ts.search}"]`));
		const input = window.document.querySelector<HTMLInputElement>('input[type="search"]')!;
		act(() => setInputValue(input, 'moderation'));
		pressSearchKey(input, 'ArrowDown');
		pressSearchKey(input, 'ArrowDown');
		act(() => setInputValue(input, 'suspend'));
		expect(pressSearchKey(input, 'Enter', true)).toBe(false);
		expect(onNavigate).not.toHaveBeenCalled();
		pressSearchKey(input, 'Enter');
		expect(onNavigate).toHaveBeenCalledExactlyOnceWith('/admin/users');
		if (mode === 'wide-icons') expect(input.isConnected).toBe(false);
		else expect(input.value).toBe('');
	});

	it('keeps admin Tab navigation, ignores empty results and resets selection when the index is replaced', async () => {
		const { container, onNavigate, shell, bridge, pakkiBridge } = await mountAdminSearch(1050);
		const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
		act(() => setInputValue(input, 'moderation'));
		expect(pressSearchKey(input, 'Tab')).toBe(true);
		pressSearchKey(input, 'Tab');
		pressSearchKey(input, 'Enter');
		expect(onNavigate).toHaveBeenCalledExactlyOnceWith('/admin/modlog');

		act(() => setInputValue(input, 'no-matching-result'));
		expect(pressSearchKey(input, 'Enter')).toBe(false);
		expect(pressSearchKey(input, 'Tab')).toBe(false);
		pressSearchKey(input, 'Escape');
		expect(input.value).toBe('');
		expect(onNavigate).toHaveBeenCalledOnce();

		act(() => setInputValue(input, 'moderation'));
		pressSearchKey(input, 'ArrowUp');
		await renderTest(shell, {
			...bridge,
			loadAdminSearchIndex: async () => [
				{ id: 'users', path: '/admin/users', label: '用户', keywords: [] },
				{ id: 'rule', parentId: 'users', label: '审核', keywords: ['moderation'] },
			],
		}, pakkiBridge);
		expect(input.isConnected).toBe(true);
		expect(container.textContent).toContain('审核');
		pressSearchKey(input, 'Enter');
		expect(onNavigate).toHaveBeenLastCalledWith('/admin/users#rule');
	});

	it('keeps normal Tab focus and arrow wrapping in settings after changing the query', async () => {
		vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1050, 800));
		const { bridge, pakkiBridge } = createMockHostBridge();
		const onNavigate = vi.fn();
		const container = await mountTest(h(PakkiSettingsShell, { activePath: '/settings/theme', onNavigate }), bridge, pakkiBridge);
		const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
		act(() => setInputValue(input, 'i'));
		expect(pressSearchKey(input, 'Tab')).toBe(false);
		pressSearchKey(input, 'ArrowUp');
		expect(container.querySelector('[aria-selected="true"]')?.getAttribute('href')).toBe('/settings/theme#pref-theme');
		pressSearchKey(input, 'ArrowDown');
		expect(container.querySelector('[aria-selected="true"]')?.getAttribute('href')).toBe('/settings/theme#pref-pari');
		act(() => setInputValue(input, 'font'));
		expect(container.querySelector('[aria-selected="true"]')).toBeNull();
		pressSearchKey(input, 'Enter');
		expect(onNavigate).toHaveBeenCalledExactlyOnceWith('/settings/theme#pref-pari');
		pressSearchKey(input, 'Escape');
		expect(input.value).toBe('');
	});

	it('filters out removed paths in settings search, navigates with keyboard, and confirms dark toggle when synced', async () => {
		vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 920, 800));
		const { bridge, pakkiBridge, storeValues, prefValues } = createMockHostBridge({
			initialPrefs: { syncDeviceDarkMode: true },
			initialStore: { syncDeviceDarkMode: true, darkMode: false },
		});
		const onNavigate = vi.fn();

		const container = await mountTest(
			h(
				PakkiSettingsShell,
				{ activePath: '/settings/preferences', onNavigate },
				h(PakkiSearchMarker, {
					markerId: 'pref-pari',
					keywords: ['pari', 'font'],
					children: ({ isParentOfTarget }) =>
						h('span', { 'data-testid': 'marker-state' }, String(isParentOfTarget)),
				}),
			),
			bridge,
			pakkiBridge,
		);
		await flushUi();

		const shellRoot = container.querySelector('[data-pakki-settings="true"] [data-pakki-settings="true"]');
		expect(shellRoot).not.toBeNull();

		const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]');
		expect(searchInput).not.toBeNull();
		await act(async () => {
			setInputValue(searchInput!, 'pari');
		});
		await flushUi();

		expect(container.textContent).toContain('Pari Font');
		expect(container.textContent).not.toContain('Sounds');

		await act(async () => {
			searchInput!.dispatchEvent(
				new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
			);
			searchInput!.dispatchEvent(
				new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
			);
		});
		await flushUi();
		expect(onNavigate).toHaveBeenCalledWith('/settings/theme#pref-pari');

		const darkBtn =
			container.querySelector<HTMLButtonElement>('button[aria-pressed]') ??
			Array.from(container.querySelectorAll('button')).find((b) =>
				b.querySelector('i.ti-moon, i.ti-sun'),
			) ??
			null;
		if (darkBtn) {
			await clickEl(darkBtn);
			await confirmDialog();
			expect(prefValues.syncDeviceDarkMode === false || storeValues.syncDeviceDarkMode === false).toBe(
				true,
			);
		}
	});

	it('covers useAdaptiveSplitNav hook defaults cleanly', async () => {
		const { bridge, pakkiBridge } = createMockHostBridge();
		let observedNarrow = false;
		const ref = { current: null };

		function Probe() {
			const res = useAdaptiveSplitNav(ref, []);
			observedNarrow = res.narrow;
			return h('div', null, String(res.narrow));
		}

		setViewportWidth(640);
		await mountTest(h(Probe), bridge, pakkiBridge);
		expect(observedNarrow).toBe(true);
	});

	it('shows only actionable preference groups and keeps timeline, data saver and emoji dictionary controls', async () => {
		const { bridge, pakkiBridge, prefValues, downloadEmojiIndex, removeEmojiIndex } = createMockHostBridge();
		const container = await mountTest(h(PakkiSettingsPreferencesPage), bridge, pakkiBridge);
		const headers = Array.from(container.querySelectorAll('[data-testid="folder-header"]'));
		expect(headers).toHaveLength(3);
		expect(headers[0]?.textContent).toContain(pakkiI18n.ts.behavior);
		expect(headers[1]?.textContent).toContain(pakkiI18n.ts._settings.timelineAndNote);
		expect(headers[2]?.textContent).toContain(pakkiI18n.ts.performance);
		expect(container.querySelector('[data-pakki-pref-key="defaultNoteVisibility"]')).not.toBeNull();
		await clickEl(headers[1]!);
		const timelineToggle = container.querySelector('[data-pakki-pref-key="showReactionsCount"] [data-testid="switch-toggle"]');
		await clickEl(timelineToggle);
		expect(prefValues.showReactionsCount).toBe(true);
		for (const key of ['advancedMfm', 'overridedDeviceKind', 'confirmOnReact', 'enableInfiniteScroll', 'showFixedPostForm', 'collapseRenotes', 'animatedMfm', 'fontSize']) {
			expect(container.querySelector('[data-pakki-pref-key="' + key + '"]')).toBeNull();
		}
		expect(container.querySelector('[data-pakki-locked]')).toBeNull();
		expect(container.textContent).not.toContain(pakkiI18n.ts.navbar);

		const performanceHeader = Array.from(container.querySelectorAll('[role="button"], button, header')).find(
			(el) => (el.textContent ?? '').includes(pakkiI18n.ts.performance),
		) ?? null;
		await clickEl(performanceHeader);
		expect(container.querySelector('[data-pakki-pref-key="numberOfPageCache"]')).not.toBeNull();
		expect(container.querySelectorAll('[data-pakki-pref-container="dataSaver"]')).toHaveLength(5);

		const jaBtn = findButtonByText(container, '日本語');
		await clickEl(jaBtn);
		expect(downloadEmojiIndex).toHaveBeenCalledWith('ja-JP');

		const removeJaBtn = findButtonByText(container, '日本語');
		await clickEl(removeJaBtn);
		expect(removeEmojiIndex).toHaveBeenCalledWith('ja-JP');
	});

	it('omits sections emptied by the host lock policy', async () => {
		const { bridge, pakkiBridge } = createMockHostBridge();
		bridge.prefs.isLocked = key => key === 'showClipButtonInNoteFooter' || key === 'showReactionsCount';
		const container = await mountTest(h(PakkiSettingsPreferencesPage), bridge, pakkiBridge);
		expect(container.querySelectorAll('[data-testid="folder-header"]')).toHaveLength(2);
		expect(container.textContent).not.toContain(pakkiI18n.ts._settings.timelineAndNote);
	});

	it('resolves display searches to the single appearance page and omits the retired navbar', async () => {
		const { bridge, pakkiBridge } = createMockHostBridge();
		const container = await mountTest(h(PakkiSettingsAppearancePage), bridge, pakkiBridge);
		const index = buildSettingsSearchIndex();
		expect(index.some(item => item.path === '/settings/pari' || item.id === 'navbar')).toBe(false);
		expect(index.find(item => item.id === 'theme')?.path).toBe('/settings/theme');
		for (const term of ['font', '字号', 'contrast', 'animation', 'emojiStyle', '界面切换']) {
			const item = index.find(entry => entry.keywords.includes(term));
			expect(item?.parentId).toBe('theme');
			expect(container.querySelector('[data-in-app-search-marker-id="' + item!.id + '"]')).not.toBeNull();
		}
	});

	it('shows Twemoji in the selector and preview without writing a preference', async () => {
		const { bridge, pakkiBridge, prefValues } = createMockHostBridge();
		const container = await mountTest(h(PakkiSettingsAppearancePage), bridge, pakkiBridge);
		expect(container.querySelector('[data-pakki-pref-key="emojiStyle"] [role="combobox"]')?.textContent).toContain('Twemoji');
		expect(container.querySelectorAll('[data-pakki-emoji-style="twemoji"] img')).toHaveLength(5);
		expect(prefValues.emojiStyle).toBeUndefined();
	});

	it('previews and saves both bundled emoji styles, including when upgrading from the old Fluent key', async () => {
		const { bridge, pakkiBridge, prefValues } = createMockHostBridge({ initialPrefs: { emojiStyle: 'fluentEmoji' } });
		const container = await mountTest(h(PakkiSettingsAppearancePage), bridge, pakkiBridge);
		const control = container.querySelector('[data-pakki-pref-key="emojiStyle"] [role="combobox"]')!;
		expect(control.textContent).toContain('Fluent Emoji');
		for (const [key, label] of [['blobmoji', 'Blobmoji'], ['noto', 'Noto Emoji']]) {
			await act(async () => {
				control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
			});
			const option = Array.from(window.document.querySelectorAll('[role="option"]')).find(item => item.textContent === label);
			await clickEl(option ?? null);
			expect(prefValues.emojiStyle).toBe(key);
			expect(validSyncedPreference('emojiStyle', key)).toBe(true);
			expect(container.querySelectorAll('[data-pakki-emoji-style="' + key + '"] [role="img"]')).toHaveLength(5);
		}
		expect(validSyncedPreference('emojiStyle', 'unknown')).toBe(false);
	});

	it('selects the Pakki palette even if the first saved theme belongs to the original UI', async () => {
		const { bridge, pakkiBridge } = createMockHostBridge({
			initialPrefs: { themes: [{ id: 'saved', name: 'Saved Light', base: 'light', props: { bg: '#fff' } }] },
			initialStore: { darkMode: false },
		});
		const container = await mountTest(h(PakkiSettingsAppearancePage), bridge, pakkiBridge);
		expect(container.textContent).toContain('Pakki Light');
		expect(container.textContent).toContain('pari.cafe');
		expect(container.textContent).not.toContain('Saved Light');
		expect(container.textContent).not.toContain(pakkiI18n.ts._theme.install);
		await clickEl(container.querySelectorAll('[role="tab"]')[1]);
		expect(container.textContent).toContain('Pakki Dark');
		expect(container.textContent).toContain('pari.cafe');
		expect(container.textContent).not.toContain('Misskey Dark');
		expect(container.textContent).not.toContain('Midnight');
	});

	it('combines theme, live font preview, contrast and available display options with a Custom CSS link', async () => {
		const { bridge, pakkiBridge, prefValues, suggestReload, openPerPrefMenu } = createMockHostBridge({
			initialPrefs: { syncDeviceDarkMode: false, emojiStyle: 'twemoji', fontSize: 1 },
			initialStore: { syncDeviceDarkMode: false, darkMode: false },
		});

		const container = await mountTest(h(PakkiSettingsAppearancePage), bridge, pakkiBridge);
		await flushUi();
		expect(container.textContent).not.toContain('Misskey Light');
		expect(container.textContent).toContain('Pari Plus!');
		expect(container.querySelector('a[href="/settings/custom-css"]')).not.toBeNull();
		for (const key of ['fontSize', 'useSystemFont', 'squareAvatars', 'useStickyIcons', 'animation', 'instanceTicker']) {
			expect(container.querySelector('[data-pakki-pref-key="' + key + '"]')).toBeNull();
		}

		const mfm = container.querySelector('[data-pakki-pref-key="animatedMfm"]');
		await clickEl(mfm!.querySelector('[data-testid="switch-toggle"]'));
		expect(prefValues.animatedMfm).toBe(false);
		await clickEl(mfm!.querySelector('button[aria-label]'));
		expect(openPerPrefMenu).toHaveBeenCalledWith('animatedMfm', expect.any(HTMLElement), false);
		expect(container.querySelector('[data-pakki-emoji-style="twemoji"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-font-option="rcmd"]')?.getAttribute('aria-pressed')).toBe('true');
		expect(container.querySelector('[data-pakki-font-preview="rcmd"]')).not.toBeNull();

		const sizeControl = container.querySelector('[role="slider"]');
		expect(sizeControl).not.toBeNull();
		await act(async () => {
			sizeControl!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
		});
		expect(getPakkiFontSize()).toBe(10);
		expect(window.document.documentElement.classList.contains('f-10')).toBe(true);
		expect(container.querySelector<HTMLElement>('[data-pakki-font-preview]')?.style.fontSize).toBe('24px');
		await clickEl(container.querySelector('[data-pakki-font-option="system"]'));
		expect(prefValues.pakkiFont).toBe('system');
		expect(prefValues.useSystemFont).toBeUndefined();

		expect(container.querySelector('[data-pakki-keep-caption="true"]')).not.toBeNull();
		const fontButtons = container.querySelectorAll('[data-pakki-font-option]');
		expect(fontButtons).toHaveLength(4);
		const rcmd = findButtonByText(container, pakkiI18n.ts._pakki.pakkiFontRcmd);
		expect(rcmd?.textContent).toContain('New York + Noto Serif CJK');
		expect(rcmd?.textContent).toContain('Lexend + Noto Sans CJK');
		expect(container.querySelector('[data-pakki-font-option="serif"]')?.textContent).toContain('New York + Noto Serif CJK');
		expect(container.querySelector('[data-pakki-font-option="sans"]')?.textContent).toContain('Lexend + Noto Sans CJK');
		expect(container.querySelector('[data-pakki-font-option="system"]')?.textContent).toContain(pakkiI18n.ts._pakki.pakkiFontSystemStack);
		await clickEl(rcmd);
		expect(prefValues.pakkiFont).toBe('rcmd');
		expect(rcmd?.getAttribute('aria-pressed')).toBe('true');
		expect(container.querySelector('[data-pakki-font-preview="rcmd"]')?.textContent).toContain(pakkiI18n.ts._pakki.pakkiFontSample);
		expect(suggestReload).not.toHaveBeenCalled();
		const sansBtn = findButtonByText(container, pakkiI18n.ts._pakki.pakkiFontSans);
		await clickEl(sansBtn);
		expect(prefValues.pakkiFont).toBe('sans');

		const highContrastBtn = findButtonByText(container, pakkiI18n.ts._pakki.pakkiContrastHigh);
		await clickEl(highContrastBtn);
		expect(prefValues.pakkiContrast).toBe('high');

		const resetBtn = findButtonByText(container, pakkiI18n.ts.reset);
		await clickEl(resetBtn);
		expect(getPakkiFontSize()).toBe(1);

		await act(async () => {
			mountedRoot!.render(
				h(
					PakkiHostProvider,
					{ bridge: pakkiBridge },
					h(
						PakkiSettingsProvider,
						{ value: bridge },
						h('div', { 'data-pakki-settings': 'true' }, h(PakkiSettingsCustomCssPage), h(PakkiOverlayHost, null)),
					),
				),
			);
		});
		await flushUi();

		const textarea = container.querySelector('textarea')!;
		expect(textarea).not.toBeNull();
		await act(async () => {
			setInputValue(textarea, 'body { color: red; }');
		});
		await flushUi();
		const saveCssBtn = findButtonByText(container, pakkiI18n.ts.save);
		await clickEl(saveCssBtn);
		expect(pakkiStorage.getItem('customCss')).toBe('body { color: red; }');
		expect(suggestReload).toHaveBeenCalledTimes(1);
	});

	it('manages emoji palettes including PakkiDraggableList reordering and preview', async () => {
		const { bridge, pakkiBridge, prefValues, previewEmojiPicker } = createMockHostBridge({
			initialPrefs: {
				emojiPalettes: [
					{ id: 'p1', name: 'Main', emojis: ['👍', '🎉'] },
				],
			},
		});

		const container = await mountTest(h(PakkiSettingsEmojiPalettePage), bridge, pakkiBridge);
		await flushUi();

		const previewBtn = findButtonByText(container, pakkiI18n.ts.preview);
		await clickEl(previewBtn);
		expect(previewEmojiPicker).toHaveBeenCalled();

		const randomLabel = Array.from(container.querySelectorAll('span')).find(
			(el) => el.textContent === pakkiI18n.ts._emojiPalette.showRandomEmojis,
		);
		expect(randomLabel).toBeDefined();
		const randomSwitchRoot = randomLabel!.closest('div');
		const randomCheckbox = randomSwitchRoot?.querySelector<HTMLInputElement>('input[type="checkbox"]');
		expect(randomCheckbox?.checked).toBe(true);
		await clickEl(randomSwitchRoot?.querySelector('[data-testid="switch-toggle"]') ?? null);
		expect(prefValues.emojiPickerShowRandom).toBe(false);

		const addEmojiBtn = findButtonByText(container, pakkiI18n.ts.add);
		await clickEl(addEmojiBtn);
		const dialogInput = window.document.body.querySelector<HTMLInputElement>(
			'[role="dialog"] input, .modal input',
		);
		if (dialogInput) {
			await act(async () => {
				setInputValue(dialogInput, '🚀');
			});
			await confirmDialog();
			const updated = prefValues.emojiPalettes as { emojis: string[] }[];
			expect(updated[0]?.emojis).toContain('🚀');
		}

		const draggables = Array.from(container.querySelectorAll('[draggable="true"]'));
		expect(draggables.length).toBeGreaterThanOrEqual(2);
		await act(async () => {
			draggables[0]!.dispatchEvent(new Event('dragstart', { bubbles: true }));
		});
		await act(async () => {
			draggables[1]!.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
		});
		await flushUi();
		expect((prefValues.emojiPalettes as { emojis: string[] }[])[0]?.emojis.slice(0, 2)).toEqual([
			'🎉',
			'👍',
		]);
	});

	it('handles Other page controls and Migration section i/update & i/move with confirmation', async () => {
		const apiCalls: Array<{ endpoint: string; params: unknown }> = [];
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint, params) => {
				apiCalls.push({ endpoint, params });
				return {};
			}) as <T = unknown>(endpoint: string, params?: Record<string, unknown>) => Promise<T>,
			requestGet: vi.fn(async () => ({})) as <T = unknown>() => Promise<T>,
			connectChannel: vi.fn(() => ({
				on: vi.fn(),
				off: vi.fn(),
				send: vi.fn(),
				dispose: vi.fn(),
			})),
			subscribeNote: vi.fn(() => () => undefined),
		});

		const {
			bridge,
			pakkiBridge,
			storeValues,
			prefValues,
			storageEnable,
			unisonReload,
			signout,
		} = createMockHostBridge({ persisted: false });

		const container = await mountTest(
			h('div', null, h(PakkiSettingsOtherPage), h(PakkiSettingsMigrationSection)),
			bridge,
			pakkiBridge,
		);
		await flushUi();

		const devToggle = container.querySelectorAll('[data-testid="switch-toggle"]')[0] ?? null;
		await clickEl(devToggle);
		expect(prefValues.devMode).toBe(true);

		const haptics = container.querySelector('[data-in-app-search-marker-id="haptics"]');
		expect(haptics?.textContent).toContain(pakkiI18n.ts._pakki.hapticFeedback);
		expect(haptics?.textContent).toContain(pakkiI18n.ts._pakki.hapticFeedbackHint);
		expect(haptics!.querySelector('input')?.checked).toBe(true);
		await clickEl(haptics!.querySelector('[data-testid="switch-toggle"]'));
		expect(prefValues['experimental.enableHapticFeedback']).toBe(false);
		expect(haptics!.querySelector('input')?.checked).toBe(false);

		const enablePersistBtn = findButtonByText(container, pakkiI18n.ts.enable);
		await clickEl(enablePersistBtn);
		expect(storageEnable).toHaveBeenCalledTimes(1);

		expect(findButtonByText(container, pakkiI18n.ts.redisplayAllTips)).toBeNull();
		expect(findButtonByText(container, pakkiI18n.ts.hideAllTips)).toBeNull();

		const reloadBtn = findButtonByText(container, pakkiI18n.ts.reload);
		await clickEl(reloadBtn);
		expect(unisonReload).toHaveBeenCalledTimes(1);

		const logoutBtn = findButtonByText(container, pakkiI18n.ts.logout);
		await clickEl(logoutBtn);
		await confirmDialog();
		expect(signout).toHaveBeenCalledTimes(1);

		const migrationEl = container.querySelector('[data-pakki-section="migration"]')!;
		const inputs = Array.from(migrationEl.querySelectorAll('input'));
		expect(inputs.length).toBeGreaterThanOrEqual(2);

		await act(async () => {
			setInputValue(inputs[0]!, '@alias@example.com');
		});
		await flushUi();
		const addAliasBtn = findButtonByText(migrationEl, pakkiI18n.ts.add);
		await clickEl(addAliasBtn);
		await confirmDialog();
		expect(
			apiCalls.some(
				(c) =>
					c.endpoint === 'i/update' &&
					Array.isArray((c.params as { alsoKnownAs?: string[] })?.alsoKnownAs) &&
					(c.params as { alsoKnownAs: string[] }).alsoKnownAs.includes('@alias@example.com'),
			),
		).toBe(true);

		await act(async () => {
			setInputValue(inputs[1]!, '@dest@example.net');
		});
		await flushUi();
		const startMigrationBtn = findButtonByText(
			migrationEl,
			pakkiI18n.ts._accountMigration.startMigration,
		);
		await clickEl(startMigrationBtn);
		await confirmDialog();
		expect(
			apiCalls.some(
				(c) =>
					c.endpoint === 'i/move' &&
					(c.params as { moveToAccount?: string })?.moveToAccount === '@dest@example.net',
			),
		).toBe(true);
		expect(storeValues.lang).toBe('ja-JP');
	});
});
