/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import locales from 'i18n';
import {
	PakkiApp,
	PakkiHostProvider,
	PakkiOverlayHost,
	PakkiSettingsProvider,
	clearPakkiOverlaysForTest,
	clearPakkiReactRoutes,
	pakkiI18n,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { PakkiErrorBoundary } from '../src/shell/PakkiErrorBoundary.js';
import { PakkiRightRail } from '../src/shell/PakkiRightRail.js';
import { PakkiUiSwitcher } from '../src/shell/PakkiUiSwitcher.js';
import { resetPakkiInstanceMetaCache } from '../src/pages/shared/index.js';
import { PakkiAdminOverviewPage, PakkiAdminJobQueuePage } from '../src/pages/admin/overview/index.js';
import { PakkiAdminUserPage } from '../src/pages/admin/moderation/index.js';
import { PakkiAdminModerationPage, PakkiAdminSecurityPage, PakkiAdminSettingsPage } from '../src/pages/admin/config/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import type { PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createZhProdLikeProvider() {
	const zh = locales['zh-CN'];
	return {
		ts: zh,
		tsx: createTestPakkiI18n().tsx,
	};
}

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/admin/overview',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			id: 'admin1',
			username: 'admin',
			name: 'Admin',
			avatarUrl: '/avatar.png',
			followingCount: 0,
			followersCount: 0,
			isAdmin: true,
			isModerator: true,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Pari Misskey',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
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

function createBridge(
	snapshot: PakkiSnapshot,
	actionOverrides: Partial<PakkiBridgeActions> = {},
): PakkiBridge {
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
		loadTrends: vi.fn(async () => [
			{ tag: 'misskey', chart: [1, 3, 5], usersCount: 12 },
		]),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderDrawerNav: vi.fn(),
		setPageMetadata: vi.fn(),
		refreshInstanceMeta: vi.fn(async () => ({}) as Misskey.entities.MetaDetailed),
		...actionOverrides,
	};
	return {
		getSnapshot: () => snapshot,
		subscribe: () => () => {},
		actions,
		dispose: vi.fn(),
	};
}

function createSettingsBridge(overrides: Partial<PakkiSettingsHostBridge> = {}): PakkiSettingsHostBridge {
	return {
		prefs: {
			get: <T = unknown>() => undefined as T,
			commit: vi.fn(),
			reset: vi.fn(),
			getDefault: <T = unknown>() => undefined as T,
			subscribe: () => () => {},
			isLocked: () => false,
			getMeta: () => ({ isAccountOverrided: false, isSyncEnabled: false }),
			setAccountOverride: vi.fn(),
			setSyncEnabled: vi.fn(async () => false),
			openPerPrefMenu: vi.fn(),
			openProfileMenu: vi.fn(),
			enableAutoBackup: vi.fn(async () => {}),
			forceCloudBackup: vi.fn(async () => {}),
			listCloudBackups: vi.fn(async () => []),
			deleteCloudBackup: vi.fn(async () => {}),
		},
		store: { get: <T = unknown>() => undefined as T, set: vi.fn(async () => {}), subscribe: () => () => {} },
		account: { get: () => null, subscribe: () => () => {}, updateLocally: vi.fn(), replaceLocally: vi.fn() },
		instanceInfo: {
			name: 'Pari Misskey',
			hostname: 'example.com',
			port: '443',
			enableEmail: false,
			enableUrlPreview: true,
			federation: 'all',
			swPublickey: null,
		},
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['zh-CN', '简体中文']],
		loadSettingsSearchIndex: async () => [],
		loadAdminSearchIndex: async () => [],
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout: vi.fn(async () => {}),
		authenticate: vi.fn(async () => ({ canceled: true as const })),
		cropImageFile: vi.fn(async (f) => f),
		renderQrCodeSvg: vi.fn(async () => '<svg />'),
		webauthn: { isSupported: () => false, startRegistration: vi.fn(async () => ({})) },
		json5: {
			parse: (text: string) => JSON.parse(text),
			stringify: (v: unknown) => JSON.stringify(v),
		},
		triggerConfetti: vi.fn(),
		claimAchievement: vi.fn(),
		storagePersistence: {
			supported: false,
			getPersisted: vi.fn(async () => false),
			enable: vi.fn(async () => false),
			skip: vi.fn(),
		},
		downloadEmojiIndex: vi.fn(async () => {}),
		removeEmojiIndex: vi.fn(async () => {}),
		triggerTestNotification: vi.fn(),
		accounts: {
			listStored: async () => [],
			switchAccount: async () => {},
			removeAccount: async () => {},
			addExisting: async () => {},
			createNew: async () => {},
		},
		pushNotification: {
			getStatus: async () => ({ supported: false, permission: 'denied', registered: false, sendReadMessage: false, endpoint: null }),
			subscribe: async () => false,
			unsubscribe: async () => false,
			updateSendReadMessage: async () => true,
		},
		drivePresets: { editWatermarkPreset: async () => null, editImageFramePreset: async () => null },
		...overrides,
	};
}

async function flush() {
	for (let i = 0; i < 6; i += 1) {
		await act(async () => {
			await Promise.resolve();
			await new Promise<void>((resolve) => {
				window.setTimeout(resolve, 0);
			});
		});
	}
}

describe('Pakki Batch 5 white-screen, ErrorBoundary, and null-safety hardening', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);
		resetPakkiInstanceMetaCache();
		clearPakkiOverlaysForTest();
		clearPakkiReactRoutes();
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
		resetPakkiApiRuntime();
		setPakkiI18n(null);
	});

	it('renders PakkiRightRail cleanly with zh-CN _widgets.trends and tsx.nUsersMentioned when trends are non-empty', async () => {
		const zh = locales['zh-CN'];
		setPakkiI18n({
			ts: zh,
			tsx: {
				...createTestPakkiI18n().tsx,
				nUsersMentioned: ({ n }: { readonly n: string | number }) => `${n}人投稿`,
			} as unknown as NonNullable<Parameters<typeof setPakkiI18n>[0]>['tsx'],
		});

		const snap = createSnapshot();
		const bridge = createBridge(snap);
		await act(async () => {
			root.render(
				createElement(PakkiRightRail, {
					snapshot: snap,
					actions: bridge.actions,
					hidden: false,
					searchInputRef: () => {},
					onSetOverlay: () => {},
				}),
			);
		});
		await flush();

		expect(container.textContent).toContain('#misskey');
		expect(container.textContent).toContain('12人投稿');
		expect(container.textContent).toContain('趋势');
	});

	it('pauses trend requests in hidden tabs and resumes at the original deadline or immediately when stale', async () => {
		setPakkiI18n(createTestPakkiI18n());
		const snapshot = createSnapshot();
		const loadTrends = vi.fn<PakkiBridgeActions['loadTrends']>().mockResolvedValue([]);
		const { actions } = createBridge(snapshot, { loadTrends });
		const visibility = vi.spyOn(window.document, 'visibilityState', 'get').mockReturnValue('hidden');
		const show = (state: DocumentVisibilityState) => {
			visibility.mockReturnValue(state);
			window.document.dispatchEvent(new window.Event('visibilitychange'));
		};
		vi.useFakeTimers();
		try {
			await act(async () => {
				root.render(createElement(PakkiRightRail, {
					snapshot, actions, hidden: false, searchInputRef: () => {}, onSetOverlay: () => {},
				}));
			});
			vi.advanceTimersByTime(90_000);
			expect(loadTrends).not.toHaveBeenCalled();
			await act(async () => show('visible'));
			expect(loadTrends).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ background: false }));
			vi.advanceTimersByTime(20_000);
			show('hidden');
			vi.advanceTimersByTime(30_000);
			show('visible');
			vi.advanceTimersByTime(9_999);
			expect(loadTrends).toHaveBeenCalledTimes(1);
			await act(async () => { vi.advanceTimersByTime(1); });
			expect(loadTrends).toHaveBeenCalledTimes(2);
			expect(loadTrends).toHaveBeenLastCalledWith(expect.objectContaining({ background: true }));
			show('hidden');
			vi.advanceTimersByTime(180_000);
			expect(loadTrends).toHaveBeenCalledTimes(2);
			await act(async () => show('visible'));
			expect(loadTrends).toHaveBeenCalledTimes(3);
			await act(async () => { vi.advanceTimersByTime(60_000); });
			expect(loadTrends).toHaveBeenCalledTimes(4);
			await act(async () => root.render(null));
			show('visible');
			vi.advanceTimersByTime(60_000);
			expect(loadTrends).toHaveBeenCalledTimes(4);
		} finally {
			visibility.mockRestore();
			vi.useRealTimers();
		}
	});

	it('renders PakkiUiSwitcher with non-empty zh-CN labels across all three options', async () => {
		setPakkiI18n(createZhProdLikeProvider() as unknown as Parameters<typeof setPakkiI18n>[0]);
		await act(async () => {
			root.render(createElement(PakkiUiSwitcher, { currentMode: 'pakki', onSelect: () => {} }));
		});
		const btns = Array.from(container.querySelectorAll('button')).map((b) => b.textContent?.trim());
		expect(btns).toEqual(['默认', 'Deck', 'Pakki']);
	});

	it('isolates subtree render crashes in PakkiErrorBoundary and recovers on resetKey change', async () => {
		setPakkiI18n(createZhProdLikeProvider() as unknown as Parameters<typeof setPakkiI18n>[0]);
		const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

		function ExplodingWidget(): never {
			throw new Error('boom-widget');
		}

		function HealthyWidget() {
			return createElement('div', { 'data-testid': 'recovered' }, 'ok');
		}

		await act(async () => {
			root.render(
				createElement('div', null,
					createElement(PakkiErrorBoundary, { silentFallback: true, resetKey: '/a', label: 'right-rail' },
						createElement(ExplodingWidget),
					),
					createElement(PakkiErrorBoundary, { resetKey: '/a', label: 'route-a' },
						createElement(ExplodingWidget),
					),
					createElement('div', { 'data-testid': 'sibling' }, 'alive'),
				),
			);
		});
		expect(container.querySelector('[data-testid="sibling"]')?.textContent).toBe('alive');
		expect(container.querySelector('[data-pakki-error-boundary="route-a"]')?.textContent).toContain('boom-widget');
		expect(container.querySelector('[data-pakki-error-boundary="right-rail"]')).toBeNull();

		await act(async () => {
			root.render(
				createElement('div', null,
					createElement(PakkiErrorBoundary, { resetKey: '/b', label: 'route-a' },
						createElement(HealthyWidget),
					),
				),
			);
		});
		expect(container.querySelector('[data-pakki-error-boundary="route-a"]')).toBeNull();
		expect(container.querySelector('[data-testid="recovered"]')?.textContent).toBe('ok');
		errSpy.mockRestore();
	});

	it('mounts PakkiApp cleanly even if RightRail is guarded by PakkiErrorBoundary', async () => {
		setPakkiI18n(createZhProdLikeProvider() as unknown as Parameters<typeof setPakkiI18n>[0]);
		const snap = createSnapshot({ fullPath: '/about' });
		const bridge = createBridge(snap, {
			loadTrends: vi.fn(async () => [{ tag: 'boom', chart: [1], usersCount: 1 }]),
		});
		await act(async () => {
			root.render(createElement(PakkiApp, { bridge }));
		});
		await flush();
		expect(container.querySelector('[data-pakki-shell="true"]')).not.toBeNull();
	});

	it('renders the 5 previously crashing Batch 5B admin pages safely when optional API fields are omitted', async () => {
		setPakkiI18n(createZhProdLikeProvider() as unknown as Parameters<typeof setPakkiI18n>[0]);
		const partialAdminMeta = {
			name: 'Pari Misskey',
			enableHcaptcha: false,
			enableMcaptcha: false,
			enableRecaptcha: false,
			enableTurnstile: false,
			enableTestcaptcha: false,
			enableEmail: false,
			enableServiceWorker: false,
			federation: 'all',
			ugcVisibilityForVisitor: 'all',
		};
		const runtime: PakkiApiRuntime = {
			request: vi.fn(async (endpoint: string) => {
				if (endpoint === 'admin/meta') return partialAdminMeta;
				if (endpoint === 'admin/captcha/current') return { provider: 'none' };
				if (endpoint === 'admin/queue/queues') {
					return [{ name: 'deliver', isPaused: false, counts: {} }];
				}
				if (endpoint === 'users/show') {
					return { id: 'u1', name: 'User', host: null, roles: [] } as unknown as Misskey.entities.UserDetailed;
				}
				if (endpoint === 'admin/show-user') {
					return { id: 'u1', isSuspended: false, moderationNote: '', approved: true };
				}
				if (endpoint === 'admin/get-user-ips') return [];
				return [];
			}) as PakkiApiRuntime['request'],
			requestGet: vi.fn(async (endpoint: string) => {
				if (endpoint === 'stats') {
					return {
						notesCount: 1,
						originalNotesCount: 1,
						usersCount: 1,
						originalUsersCount: 1,
						instances: 1,
						driveUsageLocal: 0,
						driveUsageRemote: 0,
					};
				}
				return {};
			}) as PakkiApiRuntime['requestGet'],
			connectChannel: vi.fn(() => ({
				on: vi.fn(),
				off: vi.fn(),
				send: vi.fn(),
				dispose: vi.fn(),
			})),
			subscribeNote: vi.fn(() => () => {}),
		};
		setPakkiApiRuntime(runtime);

		const snap = createSnapshot();
		const bridge = createBridge(snap);
		const settingsBridge = createSettingsBridge();
		const mountPage = async (node: ReturnType<typeof createElement>) => {
			await act(async () => {
				root.render(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiSettingsProvider, { value: settingsBridge },
							node,
							createElement(PakkiOverlayHost),
						),
					),
				);
			});
			await flush();
		};

		await mountPage(createElement(PakkiAdminSettingsPage));
		expect(container.querySelector('[data-pakki-admin-page="settings"]')).not.toBeNull();

		await mountPage(createElement(PakkiAdminModerationPage));
		expect(container.querySelector('[data-pakki-admin-page="moderation"]')).not.toBeNull();

		await mountPage(createElement(PakkiAdminSecurityPage));
		expect(container.querySelector('[data-pakki-admin-page="security"]')).not.toBeNull();

		await mountPage(createElement(PakkiAdminJobQueuePage));
		expect(container.textContent).toContain('deliver');

		await mountPage(createElement(PakkiAdminUserPage, { userId: 'u1', initialTab: 'roles' }));
		expect(container.textContent).toContain(pakkiI18n.ts.assign);

		await mountPage(createElement(PakkiAdminOverviewPage));
		expect(container.querySelector('[data-pakki-admin-overview="true"]')).not.toBeNull();
		expect(container.textContent).toContain('统计');
		expect(container.textContent).toContain('自定义表情符号');
	});
});
