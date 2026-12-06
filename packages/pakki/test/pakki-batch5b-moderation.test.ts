/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import * as Misskey from 'misskey-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	PakkiHostProvider,
	PakkiOverlayHost,
	PakkiSettingsProvider,
	clearPakkiOverlaysForTest,
	pakkiI18n,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiAccountDetails, PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import { pakkiStorage } from '../src/core/storage.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import {
	MODLOG_REGISTRY,
	PakkiAbuseNotificationRecipientPage,
	PakkiAdminAbusesPage,
	PakkiAdminApprovalsPage,
	PakkiAdminFilePage,
	PakkiAdminFilesPage,
	PakkiAdminInvitesPage,
	PakkiAdminModLogPage,
	PakkiAdminUserPage,
	PakkiAdminUsersPage,
} from '../src/pages/admin/moderation/index.js';
import { createTestPakkiI18n } from './test-i18n.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createUser(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		id: 'u1',
		name: 'Alice',
		username: 'alice',
		host: null,
		avatarUrl: '/avatar.png',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		url: null,
		uri: null,
		movedTo: null,
		alsoKnownAs: null,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-02-01T10:00:00.000Z',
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
		roles: [],
		followedMessage: null,
		memo: null,
		...overrides,
	} as unknown as Misskey.entities.UserDetailed;
}

function createAdminUserInfo(overrides: Partial<Misskey.entities.AdminShowUserResponse> = {}): Misskey.entities.AdminShowUserResponse {
	return {
		email: 'alice@example.com',
		emailVerified: true,
		approved: true,
		followedMessage: null,
		signupReason: 'Testing moderation',
		autoAcceptFollowed: false,
		noCrawle: false,
		preventAiLearning: false,
		alwaysMarkNsfw: false,
		autoSensitive: false,
		carefulBot: false,
		injectFeaturedNote: false,
		receiveAnnouncementEmail: false,
		mutedWords: [],
		mutedInstances: [],
		notificationRecieveConfig: {},
		isModerator: false,
		isSilenced: false,
		isSuspended: false,
		isHibernated: false,
		lastActiveDate: '2026-02-01T10:00:00.000Z',
		moderationNote: 'initial note',
		signins: [],
		policies: { gtlAvailable: true, ltlAvailable: true } as Misskey.entities.RolePolicies,
		roles: [],
		roleAssigns: [],
		...overrides,
	} as unknown as Misskey.entities.AdminShowUserResponse;
}

function createDriveFile(overrides: Partial<Misskey.entities.DriveFile> = {}): Misskey.entities.DriveFile {
	return {
		id: 'file-1',
		createdAt: '2026-01-02T00:00:00.000Z',
		name: 'photo.png',
		type: 'image/png',
		md5: 'deadbeef',
		size: 2048,
		isSensitive: false,
		blurhash: null,
		properties: {},
		url: 'https://example.com/files/photo.png',
		thumbnailUrl: 'https://example.com/files/photo-thumb.png',
		comment: null,
		folderId: null,
		folder: null,
		userId: 'u1',
		user: createUser(),
		...overrides,
	} as unknown as Misskey.entities.DriveFile;
}

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/admin/users',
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
		instanceName: 'Misskey',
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
		enablePullToRefresh: false,
		enableInfiniteScroll: false,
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

function createBridge(snapshot: PakkiSnapshot, actions: Partial<PakkiBridgeActions> = {}): PakkiBridge {
	return {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		actions: ({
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
			setPageMetadata: vi.fn(),
			...actions,
		}) as PakkiBridgeActions,
		dispose: vi.fn(),
	};
}

function createSettingsBridge(accountOverride: Partial<PakkiAccountDetails> | null = null): PakkiSettingsHostBridge {
	const account = accountOverride
		? ({
			...createUser({ id: 'admin1', username: 'admin', name: 'Admin' }),
			isAdmin: true,
			isModerator: true,
			mutedWords: [],
			hardMutedWords: [],
			policies: {} as Misskey.entities.RolePolicies,
			...accountOverride,
		} as unknown as PakkiAccountDetails)
		: null;
	return {
		prefs: {
			get: <T = unknown>() => false as T,
			commit: vi.fn(),
			reset: vi.fn(),
			getDefault: <T = unknown>() => false as T,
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
		account: { get: () => account, subscribe: () => () => {}, updateLocally: vi.fn(), replaceLocally: vi.fn() },
		instanceInfo: { name: 'Misskey', hostname: 'example.com', port: '443', enableEmail: true, enableUrlPreview: true, federation: 'all', swPublickey: null },
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['en-US', 'English']],
		navbarItems: {},
		loadSettingsSearchIndex: async () => [],
		loadAdminSearchIndex: async () => [],
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout: vi.fn(async () => {}),
		authenticate: vi.fn(async () => ({ canceled: true as const })),
		cropImageFile: vi.fn(async (f) => f),
		renderQrCodeSvg: vi.fn(async () => '<svg />'),
		webauthn: { isSupported: () => false, startRegistration: vi.fn(async () => ({})) },
		triggerConfetti: vi.fn(),
		claimAchievement: vi.fn(),
		storagePersistence: { supported: false, getPersisted: vi.fn(async () => false), enable: vi.fn(async () => false), skip: vi.fn() },
		downloadEmojiIndex: vi.fn(async () => {}),
		removeEmojiIndex: vi.fn(async () => {}),
		resetAllTips: vi.fn(),
		hideAllTips: vi.fn(),
		triggerTestNotification: vi.fn(),
		accounts: { listStored: async () => [], switchAccount: async () => {}, removeAccount: async () => {}, addExisting: async () => {}, createNew: async () => {} },
		pushNotification: { getStatus: async () => ({ supported: false, permission: 'denied', registered: false, sendReadMessage: false, endpoint: null }), subscribe: async () => false, unsubscribe: async () => false, updateSendReadMessage: async () => true },
		drivePresets: { editWatermarkPreset: async () => null, editImageFramePreset: async () => null },
	};
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
	pakkiStorage.removeItem('admin-users-query');
	setPakkiI18n(createTestPakkiI18n());
	clearPakkiOverlaysForTest();
	container = window.document.createElement('div');
	window.document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	vi.useRealTimers();
	await act(async () => {
		root.unmount();
	});
	clearPakkiOverlaysForTest();
	resetPakkiApiRuntime();
	container.remove();
});

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await new Promise((r) => window.setTimeout(r, 0));
	});
}

function renderWithProviders(
	element: ReturnType<typeof createElement>,
	snapshot: PakkiSnapshot = createSnapshot(),
	actions: Partial<PakkiBridgeActions> = {},
	accountOverride: Partial<PakkiAccountDetails> | null = null,
) {
	const bridge = createBridge(snapshot, actions);
	const settings = createSettingsBridge(accountOverride);
	return act(async () => {
		root.render(createElement(
			PakkiHostProvider,
			{ bridge },
			createElement(
				PakkiSettingsProvider,
				{ value: settings },
				createElement(PakkiOverlayHost),
				element,
			),
		));
	});
}

function setNativeInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
	setter?.call(input, value);
	input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function selectComboboxOption(combobox: HTMLElement, labelText: string): Promise<void> {
	await act(async () => {
		combobox.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
	});
	await flush();
	const options = Array.from(window.document.body.querySelectorAll<HTMLButtonElement>('button[role="option"]'));
	const target = options.find((opt) => opt.textContent?.trim() === labelText);
	expect(target, `Option "${labelText}" should exist`).toBeDefined();
	await act(async () => {
		target?.click();
	});
	await flush();
}

async function clickDialogConfirmOk(): Promise<void> {
	await flush();
	const okBtns = Array.from(window.document.body.querySelectorAll<HTMLButtonElement>('[data-testid="modal-dialog-ok"]'));
	const okBtn = okBtns.at(-1);
	expect(okBtn, 'Dialog OK button should exist').toBeDefined();
	await act(async () => {
		okBtn?.click();
	});
	await flush();
}

describe('Pakki Batch 5B.2 Admin Moderation Pages', () => {
	it('PakkiAdminUsersPage filters users, disables host when local, resets, navigates, and adds user', async () => {
		const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'admin/show-users') {
					return [createUser({ id: 'u1', username: 'alice', name: 'Alice' })] as T;
				}
				if (endpoint === 'admin/accounts/create') {
					return createUser({ id: 'u2', username: String(params.username ?? 'newuser') }) as T;
				}
				return [] as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const navigate = vi.fn();
		await renderWithProviders(createElement(PakkiAdminUsersPage, { onNavigate: navigate }));
		await flush();

		expect(calls.some((c) => c.endpoint === 'admin/show-users' && c.params.origin === 'local')).toBe(true);
		const hostInput = container.querySelectorAll<HTMLInputElement>('input')[1]!;
		expect(hostInput.disabled).toBe(true);

		const comboboxes = Array.from(container.querySelectorAll<HTMLElement>('[role="combobox"]'));
		await selectComboboxOption(comboboxes[2]!, pakkiI18n.ts.remote);
		await flush();
		expect(container.querySelectorAll<HTMLInputElement>('input')[1]!.disabled).toBe(false);
		expect(calls.some((c) => c.endpoint === 'admin/show-users' && c.params.origin === 'remote')).toBe(true);

		const userLink = container.querySelector<HTMLAnchorElement>('[data-pakki-admin-user-link="u1"]')!;
		await act(async () => {
			userLink.click();
		});
		expect(navigate).toHaveBeenCalledWith('/admin/user/u1');

		const resetBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.reset)!;
		await act(async () => {
			resetBtn.click();
		});
		await flush();
		expect(container.querySelectorAll<HTMLInputElement>('input')[1]!.disabled).toBe(true);

		const addBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${pakkiI18n.ts.addUser}"]`)!;
		await act(async () => {
			addBtn.click();
		});
		await flush();
		await act(async () => {
			setNativeInputValue(window.document.body.querySelector<HTMLInputElement>('[role="dialog"] input')!, 'bob');
		});
		await clickDialogConfirmOk();
		await act(async () => {
			setNativeInputValue(window.document.body.querySelector<HTMLInputElement>('[role="dialog"] input[type="password"]')!, 'secret123');
		});
		await clickDialogConfirmOk();
		await flush();

		expect(calls.some((c) => c.endpoint === 'admin/accounts/create' && c.params.username === 'bob' && c.params.password === 'secret123')).toBe(true);
	});

	it('PakkiAdminUserPage gates admin actions/IP/raw info on non-admin moderators and executes admin actions + tabs', async () => {
		const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		const modRuntime: PakkiApiRuntime = {
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'users/show') return createUser({ id: 'u1', username: 'alice' }) as T;
				if (endpoint === 'admin/show-user') return createAdminUserInfo() as T;
				if (endpoint === 'admin/get-user-ips') return [{ ip: '192.0.2.1', createdAt: '2026-01-01T00:00:00.000Z' }] as T;
				if (endpoint === 'admin/reset-password') return { password: 'generated-pw' } as T;
				if (endpoint === 'admin/roles/list') return [{ id: 'r1', name: 'Helper', target: 'manual', isPublic: true, policies: {} }] as T;
				if (endpoint === 'admin/announcements/list') return [] as T;
				if (endpoint === 'admin/announcements/create') return { id: 'ann1' } as T;
				if (endpoint === 'admin/drive/files') return [createDriveFile()] as T;
				return {} as T;
			},
			requestGet: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'charts/user/notes') {
					return {
						total: [1, 2],
						inc: [1, 2],
						dec: [0, 0],
						diffs: { normal: [1, 1], reply: [0, 1], renote: [0, 0], withFile: [0, 0] },
					} as T;
				}
				return {} as T;
			},
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		};
		setPakkiApiRuntime(modRuntime);

		// 1. Non-admin moderator check
		const modSnap = createSnapshot({
			user: {
				id: 'mod1',
				username: 'mod',
				name: 'Mod',
				avatarUrl: '/a.png',
				followingCount: 0,
				followersCount: 0,
				isAdmin: false,
				isModerator: true,
				chatAvailable: true,
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				hasUnreadChatMessages: false,
			},
		});
		await renderWithProviders(createElement(PakkiAdminUserPage, { userId: 'u1' }), modSnap);
		await flush();

		expect(calls.some((c) => c.endpoint === 'admin/get-user-ips')).toBe(false);
		expect(container.textContent).not.toContain(pakkiI18n.ts.deleteAccount);

		const folders = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'));
		await act(async () => {
			folders[1]?.click();
		});
		await flush();
		expect(container.textContent).toContain(pakkiI18n.ts.requireAdminForView);

		const rawTabBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Raw'))!;
		await act(async () => {
			rawTabBtn.click();
		});
		await flush();
		expect(container.textContent).not.toContain('alice@example.com');

		// 2. Full admin mode check
		calls.length = 0;
		await renderWithProviders(createElement(PakkiAdminUserPage, { key: 'admin-mode', userId: 'u1' }), createSnapshot());
		await flush();

		expect(calls.some((c) => c.endpoint === 'admin/get-user-ips')).toBe(true);
		expect(container.textContent).toContain(pakkiI18n.ts.deleteAccount);

		const ipFolder = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'))[1]!;
		await act(async () => {
			ipFolder.click();
		});
		await flush();
		expect(container.textContent).toContain('192.0.2.1');

		// Suspend switch
		const suspendSwitch = container.querySelector<HTMLElement>('[data-testid="switch-toggle"]')!;
		await act(async () => {
			suspendSwitch.click();
		});
		await clickDialogConfirmOk();
		expect(calls.some((c) => c.endpoint === 'admin/suspend-user' && c.params.userId === 'u1')).toBe(true);

		// Chart tab
		const chartTabBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.charts))!;
		await act(async () => {
			chartTabBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'charts/user/notes' && c.params.limit === 90 && c.params.span === 'hour')).toBe(true);
		expect(calls.some((c) => c.endpoint === 'charts/user/notes' && c.params.limit === 90 && c.params.span === 'day')).toBe(true);
		expect(container.querySelectorAll('[data-pakki-line-chart="true"]').length).toBe(2);

		// Announcements tab + dialog
		const annTabBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.announcements))!;
		await act(async () => {
			annTabBtn.click();
		});
		await flush();
		const createAnnBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.createNew))!;
		await act(async () => {
			createAnnBtn.click();
		});
		await flush();
		await act(async () => {
			const dlg = window.document.body.querySelector('[data-pakki-user-announcement-dialog="true"]')!;
			setNativeInputValue(dlg.querySelector('input[type="text"]')!, 'Notice');
			setNativeInputValue(dlg.querySelector('textarea')!, 'Hello user');
		});
		const createSubmitBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.create))!;
		await act(async () => {
			createSubmitBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/announcements/create' && c.params.title === 'Notice' && c.params.userId === 'u1')).toBe(true);

		// Reset password + Delete account
		const overviewTabBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.overview))!;
		await act(async () => {
			overviewTabBtn.click();
		});
		await flush();
		const resetPwBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.resetPassword))!;
		await act(async () => {
			resetPwBtn.click();
		});
		await clickDialogConfirmOk();
		expect(calls.some((c) => c.endpoint === 'admin/reset-password' && c.params.userId === 'u1')).toBe(true);
		await clickDialogConfirmOk();

		// Delete account flow: confirm -> username input -> confirm
		const delAcctBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.deleteAccount)!;
		await act(async () => {
			delAcctBtn.click();
		});
		await clickDialogConfirmOk();
		await act(async () => {
			const inputs = Array.from(window.document.body.querySelectorAll<HTMLInputElement>('[role="dialog"] input'));
			setNativeInputValue(inputs.at(-1)!, 'alice');
		});
		await clickDialogConfirmOk();
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/delete-account' && c.params.userId === 'u1')).toBe(true);

		// Roles tab assign
		const rolesTabBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.roles))!;
		await act(async () => {
			rolesTabBtn.click();
		});
		await flush();
		const assignBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.assign))!;
		await act(async () => {
			assignBtn.click();
		});
		await flush();
		const roleCombobox = window.document.body.querySelector<HTMLElement>('[role="dialog"] [role="combobox"]')!;
		await selectComboboxOption(roleCombobox, 'Helper');
		await clickDialogConfirmOk();
		await clickDialogConfirmOk();
		expect(calls.some((c) => c.endpoint === 'admin/roles/assign' && c.params.roleId === 'r1' && c.params.userId === 'u1')).toBe(true);
	});

	it('PakkiAdminFilesPage filters files and PakkiAdminFilePage toggles sensitive accurately twice + gates IP tab on isAdmin', async () => {
		const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'admin/drive/files') return [createDriveFile()] as T;
				if (endpoint === 'drive/files/show') return createDriveFile({ isSensitive: false }) as T;
				if (endpoint === 'admin/drive/show-file') {
					return {
						...createDriveFile({ isSensitive: false }),
						requestIp: '203.0.113.5',
						requestHeaders: { 'user-agent': 'MisskeyTest' },
					} as T;
				}
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const navigate = vi.fn();
		await renderWithProviders(createElement(PakkiAdminFilesPage, { onNavigate: navigate }));
		await flush();
		const fileLink = container.querySelector<HTMLAnchorElement>('[data-pakki-admin-file-item="file-1"]')!;
		await act(async () => {
			fileLink.click();
		});
		expect(navigate).toHaveBeenCalledWith('/admin/file/file-1');

		// File Inspector: test sensitive toggle TWICE (fixes Vue stale !props.file.isSensitive bug)
		calls.length = 0;
		await renderWithProviders(createElement(PakkiAdminFilePage, { fileId: 'file-1' }));
		await flush();

		const switchToggle = () => container.querySelector<HTMLElement>('[data-testid="switch-toggle"]')!;
		await act(async () => {
			switchToggle().click();
		});
		await clickDialogConfirmOk();
		await act(async () => {
			switchToggle().click();
		});
		await clickDialogConfirmOk();

		const updateCalls = calls.filter((c) => c.endpoint === 'drive/files/update');
		expect(updateCalls).toHaveLength(2);
		expect(updateCalls[0]?.params.isSensitive).toBe(true);
		expect(updateCalls[1]?.params.isSensitive).toBe(false);

		// IP tab gated on non-admin moderator
		const modSnap = createSnapshot({
			user: {
				id: 'mod1',
				username: 'mod',
				name: 'Mod',
				avatarUrl: '/a.png',
				followingCount: 0,
				followersCount: 0,
				isAdmin: false,
				isModerator: true,
				chatAvailable: true,
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				hasUnreadChatMessages: false,
			},
		});
		await renderWithProviders(createElement(PakkiAdminFilePage, { key: 'mod-ip', fileId: 'file-1', initialTab: 'ip' }), modSnap);
		await flush();
		expect(container.textContent).toContain(pakkiI18n.ts.requireAdminForView);
		expect(container.textContent).not.toContain('203.0.113.5');

		// Usage tab (notes + chat) and admin IP view
		await renderWithProviders(createElement(PakkiAdminFilePage, { key: 'admin-usage', fileId: 'file-1', initialTab: 'usage' }), createSnapshot());
		await flush();
		expect(calls.some((c) => c.endpoint === 'drive/files/attached-notes' && c.params.fileId === 'file-1')).toBe(true);
		const chatSubTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Chat')!;
		await act(async () => {
			chatSubTab.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'drive/files/attached-chat-messages' && c.params.fileId === 'file-1')).toBe(true);

		const ipTabBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'IP')!;
		await act(async () => {
			ipTabBtn.click();
		});
		await flush();
		expect(container.textContent).toContain('203.0.113.5');
		expect(container.textContent).toContain('MisskeyTest');
	});

	it('PakkiAdminInvitesPage creates invites and deletes invites', async () => {
		const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		const existingInvite: Misskey.entities.InviteCode = {
			id: 'inv-1',
			code: 'EXISTING1',
			expiresAt: null,
			createdAt: '2026-01-01T00:00:00.000Z',
			createdBy: null,
			usedBy: null,
			usedAt: null,
			used: false,
		};
		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'admin/invite/list') return [existingInvite] as T;
				if (endpoint === 'admin/invite/create') {
					return [{
						id: 'inv-2',
						code: 'CREATED99',
						expiresAt: null,
						createdAt: '2026-02-01T00:00:00.000Z',
						createdBy: null,
						usedBy: null,
						usedAt: null,
						used: false,
					}] as T;
				}
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		await renderWithProviders(createElement(PakkiAdminInvitesPage));
		await flush();
		expect(container.textContent).toContain('EXISTING1');

		const createFolder = container.querySelector<HTMLButtonElement>('[data-testid="folder-header"]')!;
		await act(async () => {
			createFolder.click();
		});
		await flush();

		const createBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.create)!;
		await act(async () => {
			createBtn.click();
		});
		await flush();

		expect(calls.some((c) => c.endpoint === 'admin/invite/create')).toBe(true);
		expect(container.textContent).toContain('CREATED99');

		// Open existing invite folder and delete it
		const inviteHeaders = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'));
		const existingHeader = inviteHeaders.find((el) => el.textContent?.includes('EXISTING1'))!;
		await act(async () => {
			existingHeader.click();
		});
		await flush();

		const delBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.delete))!;
		await act(async () => {
			delBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'invite/delete' && c.params.inviteId === 'inv-1')).toBe(true);
		expect(container.textContent).not.toContain('EXISTING1');
	});

	it('PakkiAdminApprovalsPage lazy-fetches admin/show-user on expand and approves/declines users', async () => {
		const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'admin/show-users') {
					return [
						createUser({ id: 'pend-1', username: 'pending1' }),
						createUser({ id: 'pend-2', username: 'pending2' }),
					] as T;
				}
				if (endpoint === 'admin/show-user') {
					return createAdminUserInfo({ signupReason: 'Friendly community', email: 'pend@example.com' }) as T;
				}
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		await renderWithProviders(createElement(PakkiAdminApprovalsPage));
		await flush();

		expect(calls.some((c) => c.endpoint === 'admin/show-user')).toBe(false);

		const headers = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'));
		await act(async () => {
			headers[0]?.click();
		});
		await flush();

		expect(calls.filter((c) => c.endpoint === 'admin/show-user')).toHaveLength(1);
		expect(container.textContent).toContain('Friendly community');
		expect(container.textContent).toContain('pend@example.com');

		const approveBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.approveAccount)!;
		await act(async () => {
			approveBtn.click();
		});
		await clickDialogConfirmOk();
		expect(calls.some((c) => c.endpoint === 'admin/approve-user' && c.params.userId === 'pend-1')).toBe(true);
		expect(container.textContent).not.toContain('pending1');

		const remainingHeader = container.querySelector<HTMLButtonElement>('[data-testid="folder-header"]')!;
		await act(async () => {
			remainingHeader.click();
		});
		await flush();
		const denyBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.denyAccount)!;
		await act(async () => {
			denyBtn.click();
		});
		await clickDialogConfirmOk();
		expect(calls.some((c) => c.endpoint === 'admin/decline-user' && c.params.userId === 'pend-2')).toBe(true);
		expect(container.textContent).not.toContain('pending2');
	});

	it('PakkiAdminAbusesPage embeds lazy compact user inspector, forwards, resolves, and PakkiAbuseNotificationRecipientPage edits recipients', async () => {
		const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		const reportItem = {
			id: 'rep-1',
			createdAt: '2026-01-10T00:00:00.000Z',
			comment: 'Spam account',
			resolved: false,
			reporterId: 'u2',
			targetUserId: 'u3',
			assigneeId: null,
			reporter: createUser({ id: 'u2', username: 'bob', host: null }),
			targetUser: createUser({ id: 'u3', username: 'mallory', host: 'remote.example' }),
			assignee: null,
			forwarded: false,
			resolvedAs: null,
			moderationNote: '',
		};
		const recipientItem: Misskey.entities.AbuseReportNotificationRecipient = {
			id: 'rec-1',
			isActive: true,
			updatedAt: '2026-01-01T00:00:00.000Z',
			name: 'Admin Mail',
			method: 'email',
			userId: 'mod-1',
			user: createUser({ id: 'mod-1', username: 'mod', name: 'Mod' }),
		};

		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'admin/abuse-user-reports') return [reportItem] as T;
				if (endpoint === 'users/show') return createUser({ id: String(params.userId ?? 'u3'), username: 'mallory', host: 'remote.example' }) as T;
				if (endpoint === 'admin/show-user') return createAdminUserInfo() as T;
				if (endpoint === 'admin/abuse-report/notification-recipient/list') return [recipientItem] as T;
				if (endpoint === 'admin/show-users') return [createUser({ id: 'mod-1', username: 'mod', name: 'Mod' })] as T;
				if (endpoint === 'admin/system-webhook/list') return [{ id: 'wh-1', name: 'Ops Hook', isActive: true, on: ['abuseReport'], url: 'https://h.example', secret: 's', latestSentAt: null, latestStatus: null }] as T;
				if (endpoint === 'admin/abuse-report/notification-recipient/show') return recipientItem as T;
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const navigate = vi.fn();
		await renderWithProviders(createElement(PakkiAdminAbusesPage, { onNavigate: navigate }));
		await flush();

		// Nav link to notification recipient page
		const settingLink = container.querySelector<HTMLAnchorElement>('a[href="/admin/abuse-report-notification-recipient"]')!;
		await act(async () => {
			settingLink.click();
		});
		expect(navigate).toHaveBeenCalledWith('/admin/abuse-report-notification-recipient');

		// Open report folder, then expand target user folder to trigger lazy PakkiAdminUserSummaryCard
		const reportHeader = container.querySelector<HTMLButtonElement>('[data-testid="folder-header"]')!;
		await act(async () => {
			reportHeader.click();
		});
		await flush();

		const targetFolder = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'))[1]!;
		await act(async () => {
			targetFolder.click();
		});
		await flush();
		expect(container.querySelector('[data-pakki-admin-user-summary="u3"]')).not.toBeNull();

		// Forward report
		const forwardBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts._abuseUserReport.forward)) as HTMLButtonElement;
		await act(async () => {
			forwardBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/forward-abuse-user-report' && c.params.reportId === 'rep-1')).toBe(true);
		expect(forwardBtn.disabled).toBe(true);

		// Resolve report (accept)
		const acceptBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts._abuseUserReport.accept))!;
		await act(async () => {
			acceptBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/resolve-abuse-user-report' && c.params.reportId === 'rep-1' && c.params.resolvedAs === 'accept')).toBe(true);
		expect(container.querySelector('[data-pakki-abuse-report="rep-1"]')).toBeNull();

		// Notification Recipient page + editor
		calls.length = 0;
		await renderWithProviders(createElement(PakkiAbuseNotificationRecipientPage));
		await flush();
		expect(container.querySelector('[data-pakki-recipient-item="rec-1"]')).not.toBeNull();

		const createRecBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts._abuseReport._notificationRecipient.createRecipient))!;
		await act(async () => {
			createRecBtn.click();
		});
		await flush();

		await act(async () => {
			const editorEl = window.document.body.querySelector('[data-pakki-recipient-editor="create"]')!;
			setNativeInputValue(editorEl.querySelector('input')!, 'Mod Alert');
		});
		const okBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			okBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/abuse-report/notification-recipient/create' && c.params.name === 'Mod Alert')).toBe(true);

		// Edit existing recipient
		const editBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${pakkiI18n.ts.edit}"]`)!;
		await act(async () => {
			editBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/abuse-report/notification-recipient/show' && c.params.id === 'rec-1')).toBe(true);
		const editOkBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			editOkBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/abuse-report/notification-recipient/update' && c.params.id === 'rec-1')).toBe(true);

		// Delete existing recipient
		const deleteRecBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${pakkiI18n.ts.delete}"]`)!;
		await act(async () => {
			deleteRecBtn.click();
		});
		await clickDialogConfirmOk();
		expect(calls.some((c) => c.endpoint === 'admin/abuse-report/notification-recipient/delete' && c.params.id === 'rec-1')).toBe(true);
	});

	it('covers all 55 Misskey.moderationLogTypes in MODLOG_REGISTRY and renders PakkiAdminModLogPage filters & diffs', async () => {
		const registryKeys = Object.keys(MODLOG_REGISTRY).sort();
		const misskeyKeys = [...Misskey.moderationLogTypes].sort();
		expect(registryKeys).toHaveLength(55);
		expect(registryKeys).toEqual(misskeyKeys);

		const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		const sampleLogs: Misskey.entities.ModerationLog[] = [
			{
				id: 'log-1',
				createdAt: '2026-02-01T12:00:00.000Z',
				userId: 'mod1',
				user: createUser({ id: 'mod1', username: 'mod' }) as unknown as Misskey.entities.UserDetailedNotMe,
				type: 'updateServerSettings',
				info: {
					before: { name: 'Old Server' } as Misskey.entities.MetaDetailed,
					after: { name: 'New Server' } as Misskey.entities.MetaDetailed,
				},
			},
			{
				id: 'log-2',
				createdAt: '2026-02-01T11:00:00.000Z',
				userId: 'mod1',
				user: createUser({ id: 'mod1', username: 'mod' }) as unknown as Misskey.entities.UserDetailedNotMe,
				type: 'updateUserNote',
				info: {
					userId: 'u5',
					userUsername: 'target',
					userHost: null,
					before: 'old memo',
					after: 'new memo',
				},
			},
		];

		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'admin/show-moderation-logs') return sampleLogs as T;
				return [] as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		await renderWithProviders(createElement(PakkiAdminModLogPage));
		await flush();

		expect(calls.some((c) => c.endpoint === 'admin/show-moderation-logs')).toBe(true);
		const folderHeaders = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'));
		expect(folderHeaders).toHaveLength(2);

		await act(async () => {
			folderHeaders[0]?.click();
			folderHeaders[1]?.click();
		});
		await flush();

		const diffs = container.querySelectorAll('[data-pakki-code-diff="true"]');
		expect(diffs.length).toBe(2);
		expect(diffs[0]?.textContent).toContain('Old Server');
		expect(diffs[0]?.textContent).toContain('New Server');
		expect(diffs[1]?.textContent).toContain('old memo');
		expect(diffs[1]?.textContent).toContain('new memo');

		// Open filter panel and filter by type
		const filterBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${pakkiI18n.ts.filter}"]`)!;
		await act(async () => {
			filterBtn.click();
		});
		await flush();
		const comboboxes = Array.from(container.querySelectorAll<HTMLElement>('[role="combobox"]'));
		await selectComboboxOption(comboboxes[1]!, pakkiI18n.ts._moderationLogTypes.suspend);
		expect(calls.some((c) => c.endpoint === 'admin/show-moderation-logs' && c.params.type === 'suspend')).toBe(true);

		// Exercise every one of the 55 registry descriptors' suffix & details renderers
		for (const type of Misskey.moderationLogTypes) {
			const desc = MODLOG_REGISTRY[type];
			expect(desc).toBeDefined();
			expect(['green', 'yellow', 'red', 'default']).toContain(desc.color);
			const mockLog = {
				id: `log-${type}`,
				createdAt: '2026-02-01T12:00:00.000Z',
				userId: 'mod1',
				user: createUser({ id: 'mod1', username: 'mod' }),
				type,
				info: {
					userId: 'u1',
					userUsername: 'alice',
					userHost: null,
					fileId: 'f1',
					fileUserId: 'u1',
					fileUserUsername: 'alice',
					fileUserHost: null,
					noteId: 'n1',
					noteUserId: 'u1',
					noteUserUsername: 'alice',
					noteUserHost: null,
					pageId: 'p1',
					pageUserId: 'u1',
					pageUserUsername: 'alice',
					flashId: 'fl1',
					flashUserId: 'u1',
					flashUserUsername: 'alice',
					postId: 'gp1',
					postUserId: 'u1',
					postUserUsername: 'alice',
					roomId: 'cr1',
					room: { id: 'cr1', name: 'room1' },
					emojiId: 'em1',
					emoji: { name: 'blob' },
					roleId: 'r1',
					roleName: 'Helper',
					role: { id: 'r1', name: 'Helper' },
					announcementId: 'a1',
					announcement: { id: 'a1', title: 'Hi' },
					avatarDecorationId: 'ad1',
					avatarDecoration: { id: 'ad1', name: 'Crown' },
					systemWebhookId: 'wh1',
					webhook: { id: 'wh1', name: 'Hook' },
					recipientId: 'rec1',
					recipient: { id: 'rec1', name: 'Mail' },
					host: 'remote.example',
					reportId: 'rep1',
					before: type.includes('Note') || type.includes('Description') ? 'before text' : { name: 'before', title: 'Before' },
					after: type.includes('Note') || type.includes('Description') ? 'after text' : { name: 'after', title: 'After' },
				},
			};
			expect(() => desc.renderSuffix?.(mockLog as never)).not.toThrow();
			expect(() => desc.renderDetails?.(mockLog as never, { settings: null, navigate: vi.fn() })).not.toThrow();
		}
	});
});
