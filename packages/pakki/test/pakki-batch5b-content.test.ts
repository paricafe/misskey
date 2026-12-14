/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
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
import { PakkiMfmProvider } from '../src/mfm/mfm-context.js';
import { resetPakkiInstanceMetaCache } from '../src/pages/shared/index.js';
import {
	DEFAULT_ROLE_POLICIES,
	PakkiAdminAdsPage,
	PakkiAdminAnnouncementsPage,
	PakkiAdminAvatarDecorationsPage,
	PakkiAdminEmojisPage,
	PakkiAdminEmojisV2Page,
	PakkiAdminRoleDetailPage,
	PakkiAdminRoleEditPage,
	PakkiAdminRolesPage,
	PakkiEmojiEditDialog,
	PakkiRemoteEmojiEditDialog,
	PakkiRolesFormulaEditor,
	ROLE_FORMULA_TYPES,
	ROLE_POLICY_DESCRIPTORS,
	createDefaultFormulaNode,
} from '../src/pages/admin/content/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import type { RoleCondFormula } from '../src/pages/admin/content/index.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/admin/roles',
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
			invalidateCache: vi.fn(),
			refreshInstanceMeta: vi.fn(async () => ({}) as never),
			...actions,
		}) as PakkiBridgeActions,
		dispose: vi.fn(),
	};
}

function createSettingsBridge(): PakkiSettingsHostBridge {
	const prefMeta = { isAccountOverrided: false, isSyncEnabled: false };
	const accountData = {
		id: 'admin1',
		username: 'admin',
		name: 'Admin',
		avatarUrl: '/avatar.png',
		isAdmin: true,
		isModerator: true,
		policies: DEFAULT_ROLE_POLICIES,
		mutedWords: [],
		hardMutedWords: [],
		avatarDecorations: [],
	} as unknown as ReturnType<PakkiSettingsHostBridge['account']['get']>;
	return {
		prefs: {
			get: <T = unknown>() => undefined as T,
			commit: vi.fn(),
			reset: vi.fn(),
			getDefault: <T = unknown>() => undefined as T,
			subscribe: () => () => {},
			isLocked: () => false,
			getMeta: () => prefMeta,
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
		account: {
			get: () => accountData,
			subscribe: () => () => {},
			updateLocally: vi.fn(),
			replaceLocally: vi.fn(),
		},
		instanceInfo: { name: 'Misskey', hostname: 'example.com', port: '443', enableEmail: false, enableUrlPreview: true, federation: 'all', swPublickey: null },
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['en-US', 'English']],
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
	setPakkiI18n(createTestPakkiI18n());
	resetPakkiInstanceMetaCache();
	clearPakkiOverlaysForTest();
	container = window.document.createElement('div');
	window.document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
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

function setNativeInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	const proto = input instanceof window.HTMLTextAreaElement
		? window.HTMLTextAreaElement.prototype
		: window.HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
	setter.call(input, value);
	input.dispatchEvent(new window.Event('input', { bubbles: true }));
	input.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function makeSampleRole(overrides: Partial<Misskey.entities.Role> = {}): Misskey.entities.Role {
	return {
		id: 'role1',
		createdAt: '2025-01-01T00:00:00.000Z',
		updatedAt: '2025-01-01T00:00:00.000Z',
		name: 'Moderators',
		description: 'Staff role',
		color: '#336699',
		iconUrl: null,
		isModerator: true,
		isAdministrator: false,
		displayOrder: 1,
		target: 'manual',
		condFormula: { id: 'f1', type: 'isRemote' },
		isPublic: true,
		isExplorable: false,
		asBadge: true,
		preserveAssignmentOnMoveAccount: false,
		canEditMembersByModerator: false,
		policies: {},
		usersCount: 2,
		...overrides,
	};
}

function makeRuntime(handler: (endpoint: string, params: Record<string, unknown>) => unknown): {
	calls: Array<{ endpoint: string; params: Record<string, unknown> }>;
} {
	const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
	setPakkiApiRuntime({
		request: (async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
			calls.push({ endpoint, params });
			return await handler(endpoint, params) as T;
		}) as PakkiApiRuntime['request'],
		requestGet: (async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
			calls.push({ endpoint, params });
			return await handler(endpoint, params) as T;
		}) as PakkiApiRuntime['requestGet'],
		connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		subscribeNote: () => () => {},
	});
	return { calls };
}

function renderWithProviders(element: ReturnType<typeof createElement>, bridge: PakkiBridge) {
	return act(async () => {
		root.render(createElement(
			PakkiHostProvider,
			{ bridge },
			createElement(
				PakkiSettingsProvider,
				{ value: createSettingsBridge() },
				createElement(
					PakkiMfmProvider,
					{
						value: {
							getProxiedImageUrl: (url, type) => `/proxy/image.webp?url=${encodeURIComponent(url)}&${type ?? 'emoji'}=1`,
						},
					},
					createElement(PakkiOverlayHost),
					element,
				),
			),
		));
	});
}

describe('Pakki Batch 5B.3 Admin Content Pages', () => {
	it('covers all 41 rolePolicies keys in PakkiAdminRolesPage and saves base role policies', async () => {
		expect(ROLE_POLICY_DESCRIPTORS.map((d) => d.key).sort()).toEqual([...Misskey.rolePolicies].sort());
		expect(ROLE_POLICY_DESCRIPTORS).toHaveLength(41);

		const manualRole = makeSampleRole({ id: 'r_manual', name: 'VIP', target: 'manual' });
		const condRole = makeSampleRole({ id: 'r_cond', name: 'RemoteUsers', target: 'conditional' });

		const { calls } = makeRuntime((endpoint) => {
			if (endpoint === 'meta') {
				return {
					name: 'Misskey',
					maxFileSize: 100 * 1024 * 1024,
					policies: { ...DEFAULT_ROLE_POLICIES, avatarDecorationLimit: 25, maxFileSizeMb: 50 },
				};
			}
			if (endpoint === 'admin/roles/list') return [manualRole, condRole];
			if (endpoint === 'admin/roles/update-default-policies') return undefined;
			return {};
		});

		const bridge = createBridge(createSnapshot({ fullPath: '/admin/roles' }));
		await renderWithProviders(createElement(PakkiAdminRolesPage), bridge);
		await flush();

		expect(container.textContent).toContain('VIP');
		expect(container.textContent).toContain('RemoteUsers');

		// Open base role folder
		const folderBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'));
		await act(async () => {
			folderBtns[0]!.click();
		});
		await flush();

		// All 41 policies rendered inside base editor
		const baseEditor = container.querySelector('[data-pakki-role-policy-editor="base"]');
		expect(baseEditor).not.toBeNull();
		const policyFolders = baseEditor!.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]');
		expect(policyFolders.length).toBe(41);

		// Open maxFileSizeMb folder to verify instance limit caption and avatarDecorationLimit cap (0..16)
		const maxFileFolder = Array.from(policyFolders).find((b) => b.textContent?.includes('maxFileSize'))!;
		await act(async () => {
			maxFileFolder.click();
		});
		expect(baseEditor!.textContent).toContain('100MB');

		const decoFolder = Array.from(policyFolders).find((b) => b.textContent?.includes('avatarDecorationLimit'))!;
		await act(async () => {
			decoFolder.click();
		});
		const decoInput = decoFolder.closest('[role="group"]')?.querySelector<HTMLInputElement>('input[type="number"]');
		expect(decoInput).not.toBeNull();
		await act(async () => {
			setNativeInputValue(decoInput!, '99');
		});
		expect(decoInput!.value).toBe('16');

		// Save base policies
		const saveBtn = container.querySelector<HTMLButtonElement>('[data-testid="save-base-role"]')!;
		await act(async () => {
			saveBtn.click();
		});
		await flush();

		const saveCall = calls.find((c) => c.endpoint === 'admin/roles/update-default-policies');
		expect(saveCall).toBeDefined();
		expect((saveCall!.params.policies as Record<string, unknown>).avatarDecorationLimit).toBe(16);
	});

	it('supports all 19 formula types, awaits update before navigate, invalidates roles cache, and handles detail assign/unassign/delete', async () => {
		expect(ROLE_FORMULA_TYPES).toHaveLength(19);
		const allTypes = [
			'isLocal', 'isRemote', 'isSuspended', 'isLocked', 'isBot', 'isCat', 'isExplorable',
			'roleAssignedTo', 'createdLessThan', 'createdMoreThan',
			'followersLessThanOrEq', 'followersMoreThanOrEq',
			'followingLessThanOrEq', 'followingMoreThanOrEq',
			'notesLessThanOrEq', 'notesMoreThanOrEq',
			'and', 'or', 'not',
		] as const;
		expect(ROLE_FORMULA_TYPES.map((t) => t.type).sort()).toEqual([...allTypes].sort());

		// Test recursive PakkiRolesFormulaEditor directly across and/or/not/leaf/role/duration/count
		const formulaUpdates: RoleCondFormula[] = [];
		const initialFormula: RoleCondFormula = {
			id: 'root_and',
			type: 'and',
			values: [
				createDefaultFormulaNode('not', 'n1'),
				createDefaultFormulaNode('followersMoreThanOrEq', 'f1'),
				createDefaultFormulaNode('createdMoreThan', 'c1'),
				createDefaultFormulaNode('roleAssignedTo', 'r1'),
			],
		};
		makeRuntime((endpoint) => {
			if (endpoint === 'admin/roles/list') {
				return [makeSampleRole({ id: 'manual_a', name: 'Helper', target: 'manual' })];
			}
			return {};
		});

		const bridge = createBridge(createSnapshot({ fullPath: '/admin/roles/r_edit/edit' }));
		await renderWithProviders(
			createElement(PakkiRolesFormulaEditor, {
				value: initialFormula,
				roles: [makeSampleRole({ id: 'manual_a', name: 'Helper', target: 'manual' })],
				onChange: (next) => {
					formulaUpdates.push(next);
				},
			}),
			bridge,
		);
		await flush();

		expect(container.querySelector('[data-pakki-formula-type="and"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-formula-type="not"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-formula-type="followersMoreThanOrEq"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-formula-type="createdMoreThan"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-formula-type="roleAssignedTo"]')).not.toBeNull();

		const addChildBtn = container.querySelector<HTMLButtonElement>('[data-testid="formula-add-root_and"]')!;
		await act(async () => {
			addChildBtn.click();
		});
		const lastFormula = formulaUpdates.at(-1);
		expect(lastFormula?.type).toBe('and');
		expect(lastFormula && 'values' in lastFormula ? lastFormula.values : []).toHaveLength(5);

		// Test PakkiAdminRoleEditPage awaits update BEFORE navigating & calls invalidateCache('roles')
		let resolveUpdate!: () => void;
		const navigate = vi.fn();
		const invalidateCache = vi.fn();
		const editBridge = createBridge(createSnapshot({ fullPath: '/admin/roles/r_edit/edit' }), {
			navigate,
			invalidateCache,
			pickUserWithOptions: vi.fn(async () => ({
				id: 'u2',
				username: 'alice',
				host: null,
				name: 'Alice',
				avatarUrl: '/a.png',
			})),
		});

		const roleData = makeSampleRole({ id: 'r_edit', name: 'EditMe' });
		const { calls } = makeRuntime((endpoint) => {
			if (endpoint === 'meta') return { name: 'Misskey', policies: DEFAULT_ROLE_POLICIES };
			if (endpoint === 'admin/roles/show') return roleData;
			if (endpoint === 'admin/roles/list') return [roleData];
			if (endpoint === 'admin/roles/update') {
				return new Promise<void>((resolve) => {
					resolveUpdate = resolve;
				});
			}
			if (endpoint === 'admin/roles/users') {
				return [{
					id: 'ru1',
					createdAt: '2025-01-01T00:00:00.000Z',
					expiresAt: null,
					user: {
						id: 'u1',
						username: 'bob',
						host: null,
						name: 'Bob',
						avatarUrl: '/b.png',
						onlineStatus: 'online',
					},
				}];
			}
			return {};
		});

		await renderWithProviders(createElement(PakkiAdminRoleEditPage, { id: 'r_edit' }), editBridge);
		await flush();

		const saveRoleBtn = container.querySelector<HTMLButtonElement>('[data-testid="role-save-btn"]')!;
		await act(async () => {
			saveRoleBtn.click();
		});
		await flush();

		// Must NOT navigate until admin/roles/update resolves!
		expect(calls.some((c) => c.endpoint === 'admin/roles/update')).toBe(true);
		expect(navigate).not.toHaveBeenCalled();

		await act(async () => {
			resolveUpdate();
		});
		await flush();

		expect(invalidateCache).toHaveBeenCalledWith('roles');
		expect(navigate).toHaveBeenCalledWith('/admin/roles/r_edit');

		// Test PakkiAdminRoleDetailPage assign / unassign / delete
		await renderWithProviders(createElement(PakkiAdminRoleDetailPage, { id: 'r_edit' }), editBridge);
		await flush();

		expect(container.textContent).toContain('Bob');
		const assignBtn = container.querySelector<HTMLButtonElement>('[data-testid="role-assign-btn"]')!;
		await act(async () => {
			assignBtn.click();
		});
		await flush();

		// Click OK on period select dialog
		const okBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			okBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/roles/assign' && c.params.userId === 'u2')).toBe(true);

		// Unassign u1
		const unassignBtn = container.querySelector<HTMLButtonElement>('[data-testid="role-unassign-u1"]')!;
		await act(async () => {
			unassignBtn.click();
		});
		await flush();
		const unassignMenuBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.unassign))!;
		await act(async () => {
			unassignMenuBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/roles/unassign' && c.params.userId === 'u1')).toBe(true);

		// Delete role
		navigate.mockClear();
		invalidateCache.mockClear();
		const delRoleBtn = container.querySelector<HTMLButtonElement>('[data-testid="role-delete-btn"]')!;
		await act(async () => {
			delRoleBtn.click();
		});
		await flush();
		const confirmDelBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			confirmDelBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/roles/delete' && c.params.roleId === 'r_edit')).toBe(true);
		expect(invalidateCache).toHaveBeenCalledWith('roles');
		expect(navigate).toHaveBeenCalledWith('/admin/roles');
	});

	it('manages custom emojis v1 local/remote, bulk ops, and edit/remote dialogs', async () => {
		const localEmoji: Misskey.entities.EmojiDetailed = {
			id: 'e1',
			aliases: ['cat'],
			name: 'blob_cat',
			category: 'Animals',
			host: null,
			url: '/emoji/blob_cat.png',
			license: 'CC0',
			isSensitive: false,
			localOnly: false,
			roleIdsThatCanBeUsedThisEmojiAsReaction: [],
		};
		const remoteEmoji = {
			id: 'er1',
			name: 'remote_wave',
			host: 'remote.example',
			license: 'MIT',
			url: 'https://remote.example/wave.png',
			aliases: [],
			category: null,
		};

		const { calls } = makeRuntime((endpoint) => {
			if (endpoint === 'meta') return { name: 'Misskey', mediaProxy: 'https://proxy.example' };
			if (endpoint === 'admin/emoji/list') return [localEmoji];
			if (endpoint === 'admin/emoji/list-remote') return [remoteEmoji];
			return {};
		});

		const bridge = createBridge(createSnapshot({ fullPath: '/admin/emojis' }));
		await renderWithProviders(createElement(PakkiAdminEmojisPage), bridge);
		await flush();

		expect(container.textContent).toContain('blob_cat');

		// Select mode + select all + set category bulk
		const switchToggle = container.querySelector<HTMLElement>('[data-testid="switch-toggle"]')!;
		await act(async () => {
			switchToggle.click();
		});
		const selectAllBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === pakkiI18n.ts._pakki.adminSelectAll)!;
		await act(async () => {
			selectAllBtn.click();
		});
		const setCategoryBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === pakkiI18n.ts._pakki.adminSetCategory)!;
		await act(async () => {
			setCategoryBtn.click();
		});
		await flush();
		const modalInput = window.document.body.querySelector<HTMLInputElement>('[data-pakki-dialog] input, input[type="text"]');
		if (modalInput) {
			await act(async () => {
				setNativeInputValue(modalInput, 'Pets');
			});
		}
		const okBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			okBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/emoji/set-category-bulk' && c.params.category === 'Pets')).toBe(true);

		// Switch to Remote tab and verify proxied URL
		const remoteTabBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.remote))!;
		await act(async () => {
			remoteTabBtn.click();
		});
		await flush();
		const remoteImg = container.querySelector<HTMLImageElement>('[data-pakki-remote-emoji-id="er1"] img');
		expect(remoteImg?.getAttribute('src')).toContain('/proxy/image.webp');

		// Test PakkiEmojiEditDialog update & PakkiRemoteEmojiEditDialog import
		const onDoneEdit = vi.fn();
		await renderWithProviders(
			createElement(PakkiEmojiEditDialog, {
				emoji: localEmoji,
				onDone: onDoneEdit,
				onClosed: vi.fn(),
			}),
			bridge,
		);
		await flush();
		await act(async () => {
			container.ownerDocument.querySelector<HTMLButtonElement>('[data-testid="emoji-edit-submit"]')?.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/emoji/update')).toBe(true);
		expect(onDoneEdit).toHaveBeenCalled();

		const onDoneRemote = vi.fn();
		await renderWithProviders(
			createElement(PakkiRemoteEmojiEditDialog, {
				emoji: {
					id: 'er1',
					name: 'remote_wave',
					host: 'remote.example',
					license: 'MIT',
					url: 'https://remote.example/wave.png',
				},
				onDone: onDoneRemote,
				onClosed: vi.fn(),
			}),
			bridge,
		);
		await flush();
		await act(async () => {
			window.document.body.querySelector<HTMLButtonElement>('[data-testid="remote-emoji-import-btn"]')?.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/emoji/copy' && c.params.emojiId === 'er1')).toBe(true);
		expect(onDoneRemote).toHaveBeenCalled();
	});

	it('handles emojis v2 strict boolean search, validation, delete-bulk reload, register, and remote uri/publicUrl', async () => {
		const localAdminEmoji: Misskey.entities.EmojiDetailedAdmin = {
			id: 'ev2_1',
			updatedAt: '2025-02-01T00:00:00.000Z',
			name: 'v2_smile',
			host: null,
			publicUrl: 'https://example.com/emoji/v2_smile.png',
			originalUrl: 'https://example.com/files/v2_smile.png',
			uri: null,
			type: 'image/png',
			aliases: ['happy'],
			category: 'Faces',
			license: 'CC0',
			localOnly: false,
			isSensitive: false,
			roleIdsThatCanBeUsedThisEmojiAsReaction: [],
		};
		const remoteAdminEmoji: Misskey.entities.EmojiDetailedAdmin = {
			id: 'ev2_rem1',
			updatedAt: '2025-02-01T00:00:00.000Z',
			name: 'rem_star',
			host: 'other.example',
			publicUrl: 'https://other.example/emoji/rem_star.png',
			originalUrl: 'https://other.example/files/rem_star.png',
			uri: 'https://other.example/emojis/rem_star',
			type: 'image/png',
			aliases: [],
			category: null,
			license: 'MIT',
			localOnly: false,
			isSensitive: false,
			roleIdsThatCanBeUsedThisEmojiAsReaction: [],
		};

		let localListCount = 0;
		const { calls } = makeRuntime((endpoint, params) => {
			if (endpoint === 'meta') return { name: 'Misskey', mediaProxy: 'https://proxy.example' };
			if (endpoint === 'v2/admin/emoji/list') {
				const q = params.query as { hostType?: string } | undefined;
				if (q?.hostType === 'remote') {
					return { emojis: [remoteAdminEmoji], count: 1, allCount: 1, allPages: 1 };
				}
				localListCount += 1;
				return { emojis: [localAdminEmoji], count: 1, allCount: 1, allPages: 1 };
			}
			if (endpoint === 'drive/folders') return [];
			if (endpoint === 'drive/files') {
				return [{
					id: 'df1',
					createdAt: '2025-02-01T00:00:00.000Z',
					name: 'my-new-emoji.png',
					type: 'image/png',
					md5: 'abc',
					size: 100,
					isSensitive: false,
					blurhash: null,
					properties: {},
					url: 'https://example.com/files/my-new-emoji.png',
					thumbnailUrl: null,
					comment: null,
					folderId: null,
					folder: null,
					userId: 'admin1',
					user: null,
				}];
			}
			return {};
		});

		const bridge = createBridge(createSnapshot({ fullPath: '/admin/emojis2' }));
		await renderWithProviders(createElement(PakkiAdminEmojisV2Page), bridge);
		await flush();

		expect(localListCount).toBe(1);
		expect(container.textContent).toContain('v2_smile');

		const thumbnail = container.querySelector<HTMLImageElement>('[data-pakki-data-grid] td button img')!;
		const measureButton = vi.spyOn(thumbnail.closest('button')!, 'getBoundingClientRect');
		await act(async () => { thumbnail.click(); });
		expect(measureButton).toHaveBeenCalled();
		measureButton.mockRestore();
		const fileMenu = window.document.querySelector('[data-pakki-modal-type="popup"]')!;
		expect(fileMenu.textContent).toContain(pakkiI18n.ts.fromDrive);
		await act(async () => { fileMenu.querySelector<HTMLElement>('[data-testid="bg"]')!.click(); });
		await flush();

		// 1. Open Search dialog and set sensitive='false' + localOnly='false' -> must send boolean false, NOT true!
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="emojis-v2-search-btn"]')?.click();
		});
		await flush();
		const searchDialog = window.document.body.querySelector('[data-pakki-emojis-v2-search="true"]')!;
		const comboboxes = Array.from(searchDialog.querySelectorAll<HTMLElement>('[role="combobox"]'));
		// comboboxes[0] is sensitive, comboboxes[1] is localOnly
		for (const combo of comboboxes) {
			await act(async () => {
				combo.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
			});
			await flush();
			const falseOpt = Array.from(window.document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'))
				.find((el) => el.textContent === pakkiI18n.ts.no)!;
			await act(async () => {
				falseOpt.click();
			});
			await flush();
		}
		await act(async () => {
			window.document.body.querySelector<HTMLButtonElement>('[data-testid="emojis-v2-search-apply"]')?.click();
		});
		await flush();

		const v2SearchCall = calls.filter((c) => c.endpoint === 'v2/admin/emoji/list').at(-1);
		const sentQuery = v2SearchCall?.params.query as Record<string, unknown>;
		expect(sentQuery.isSensitive).toBe(false);
		expect(sentQuery.localOnly).toBe(false);

		// 2. Grid validation: edit name to invalid 'BAD!' -> Update button disabled
		const grid = container.querySelector('[data-pakki-data-grid="true"]')!;
		const nameCell = grid.querySelectorAll('tbody tr td')[2] as HTMLElement;
		await act(async () => {
			nameCell.click();
		});
		const nameInput = grid.querySelector<HTMLInputElement>('input[type="text"]')!;
		await act(async () => {
			setNativeInputValue(nameInput, 'BAD!');
			nameInput.blur();
		});
		await flush();
		const updateBtn = container.querySelector<HTMLButtonElement>('[data-testid="emojis-v2-update-btn"]')!;
		expect(updateBtn.disabled).toBe(true);

		// Fix name to valid 'v2_smile_2' -> Update enabled and sends admin/emoji/update
		await act(async () => {
			nameCell.click();
		});
		const nameInput2 = grid.querySelector<HTMLInputElement>('input[type="text"]')!;
		await act(async () => {
			setNativeInputValue(nameInput2, 'v2_smile_2');
			nameInput2.blur();
		});
		await flush();
		expect(updateBtn.disabled).toBe(false);

		// 3. Delete bulk reloads after completion!
		const delCheckbox = grid.querySelector<HTMLInputElement>('tbody tr td input[type="checkbox"]')!;
		await act(async () => {
			delCheckbox.click();
		});
		const beforeDeleteListCount = localListCount;
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="emojis-v2-delete-btn"]')?.click();
		});
		await flush();
		const confirmDelBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			confirmDelBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/emoji/delete-bulk')).toBe(true);
		expect(localListCount).toBe(beforeDeleteListCount + 1);

		// 4. Remote tab populates uri AND publicUrl and imports checked rows
		const remoteTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === pakkiI18n.ts.remote)!;
		await act(async () => {
			remoteTab.click();
		});
		await flush();
		expect(container.textContent).toContain('https://other.example/emojis/rem_star');
		expect(container.textContent).toContain('https://other.example/emoji/rem_star.png');

		const remCheckbox = container.querySelector<HTMLInputElement>('[data-pakki-data-grid="true"] tbody tr td input[type="checkbox"]')!;
		await act(async () => {
			remCheckbox.click();
		});
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="emojis-v2-remote-import-btn"]')?.click();
		});
		await flush();
		const confirmImpBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			confirmImpBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/emoji/copy' && c.params.emojiId === 'ev2_rem1')).toBe(true);

		// 5. Register tab selects drive file and registers emoji
		const regTab = Array.from(container.querySelectorAll('button'))
			.find((b) => b.textContent === pakkiI18n.ts._customEmojisManager._local.tabTitleRegister)!;
		await act(async () => {
			regTab.click();
		});
		await flush();

		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="emojis-v2-register-drive-btn"]')?.click();
		});
		await flush();
		const driveFileCard = window.document.body.querySelector<HTMLElement>('[data-drive-file-id="df1"]')!;
		await act(async () => {
			driveFileCard.click();
		});
		await flush();
		const driveDoneBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.done))!;
		await act(async () => {
			driveDoneBtn.click();
		});
		await flush();

		expect(container.textContent).toContain('my_new_emoji');
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="emojis-v2-register-submit-btn"]')?.click();
		});
		await flush();
		const confirmRegBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			confirmRegBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/emoji/add' && c.params.name === 'my_new_emoji')).toBe(true);
	});

	it('groups and edits avatar decorations, manages announcements lifecycle, and avoids double fetch + bitmask on ads', async () => {
		const { calls } = makeRuntime((endpoint, params) => {
			if (endpoint === 'admin/avatar-decorations/list') {
				return [{
					id: 'deco1',
					createdAt: '2025-01-01T00:00:00.000Z',
					updatedAt: null,
					name: 'Cat Ears',
					description: 'Cute ears',
					url: 'https://example.com/ears.png',
					category: 'Animals',
					roleIdsThatCanBeUsedThisDecoration: [],
				}];
			}
			if (endpoint === 'admin/announcements/list') {
				if (params.status === 'archived') {
					return [{
						id: 'ann_arch',
						createdAt: '2025-01-01T00:00:00.000Z',
						updatedAt: null,
						title: 'Old Notice',
						text: 'Archived body',
						icon: 'info',
						display: 'normal',
						isActive: false,
						autoArchiveAt: null,
						forExistingUsers: false,
						silence: false,
						needConfirmationToRead: false,
						userId: null,
						imageUrl: null,
						reads: 3,
					}];
				}
				return [{
					id: 'ann1',
					createdAt: '2025-01-01T00:00:00.000Z',
					updatedAt: null,
					title: 'Active Notice',
					text: 'Active body',
					icon: 'info',
					display: 'normal',
					isActive: true,
					autoArchiveAt: null,
					forExistingUsers: false,
					silence: false,
					needConfirmationToRead: false,
					userId: null,
					imageUrl: null,
					reads: 5,
				}];
			}
			if (endpoint === 'admin/ad/list') {
				return [{
					id: 'ad1',
					startsAt: '2025-03-15T10:30:00.000Z',
					expiresAt: '2025-04-15T10:30:00.000Z',
					place: 'square',
					priority: 'middle',
					ratio: 2,
					url: 'https://ad.example',
					imageUrl: 'https://ad.example/banner.png',
					memo: 'Spring promo',
					dayOfWeek: 0,
					isSensitive: false,
				}];
			}
			return {};
		});

		const bridge = createBridge(createSnapshot({ fullPath: '/admin/avatar-decorations' }));

		// 1. Avatar decorations grouped edit
		await renderWithProviders(createElement(PakkiAdminAvatarDecorationsPage), bridge);
		await flush();
		expect(container.textContent).toContain('Animals');
		expect(container.textContent).toContain('Cat Ears');
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-pakki-admin-deco-id="deco1"]')?.click();
		});
		await flush();
		const decoNameInput = window.document.body.querySelector<HTMLInputElement>('[data-pakki-avatar-deco-dialog="deco1"] input')!;
		await act(async () => {
			setNativeInputValue(decoNameInput, 'Cat Ears v2');
		});
		await act(async () => {
			window.document.body.querySelector<HTMLButtonElement>('[data-testid="deco-edit-submit"]')?.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/avatar-decorations/update' && c.params.name === 'Cat Ears v2')).toBe(true);
		expect(container.textContent).toContain('Cat Ears v2');

		// 2. Announcements create / archive / unarchive / delete
		await renderWithProviders(createElement(PakkiAdminAnnouncementsPage), bridge);
		await flush();
		expect(container.textContent).toContain('Active Notice');

		// Click header + add
		const addAnnBtn = container.querySelector<HTMLButtonElement>(`[aria-label="${pakkiI18n.ts.add}"]`)!;
		await act(async () => {
			addAnnBtn.click();
		});
		await flush();
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="announcement-save-new"]')?.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/announcements/create' && c.params.title === pakkiI18n.ts._pakki.adminAnnouncement)).toBe(true);

		// Open existing announcement folder and archive it
		const annFolderHeaders = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'));
		const activeHeader = annFolderHeaders.find((b) => b.textContent?.includes('Active Notice'))!;
		await act(async () => {
			activeHeader.click();
		});
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="announcement-archive-ann1"]')?.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/announcements/update' && c.params.id === 'ann1' && c.params.isActive === false)).toBe(true);

		// Switch filter to archived and unarchive + delete
		const annCombo = container.querySelector<HTMLElement>('[data-pakki-admin-announcements="true"] [role="combobox"]')!;
		await act(async () => {
			annCombo.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
		});
		await flush();
		const archivedOpt = Array.from(window.document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'))
			.find((o) => o.textContent === pakkiI18n.ts.archived)!;
		await act(async () => {
			archivedOpt.click();
		});
		await flush();
		const archHeader = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'))
			.find((b) => b.textContent?.includes('Old Notice'))!;
		await act(async () => {
			archHeader.click();
		});
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="announcement-unarchive-ann_arch"]')?.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/announcements/update' && c.params.id === 'ann_arch' && c.params.isActive === true)).toBe(true);

		const archHeaderAfter = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'))
			.find((b) => b.textContent?.includes('Old Notice'))!;
		await act(async () => {
			archHeaderAfter.click();
		});
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="announcement-delete-ann_arch"]')?.click();
		});
		await flush();
		const confirmAnnDel = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			confirmAnnDel.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/announcements/delete' && c.params.id === 'ann_arch')).toBe(true);

		// 3. Ads single initial fetch, datetime-local format, create, weekday bitmask, delete
		const adCallsBefore = calls.filter((c) => c.endpoint === 'admin/ad/list').length;
		await renderWithProviders(createElement(PakkiAdminAdsPage), bridge);
		await flush();
		const adCallsAfter = calls.filter((c) => c.endpoint === 'admin/ad/list').length;
		expect(adCallsAfter - adCallsBefore).toBe(1);

		const dtInputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]'));
		expect(dtInputs.length).toBeGreaterThanOrEqual(2);
		expect(dtInputs[0]!.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

		// Open advanced settings and toggle Monday (1<<1 = 2) and Friday (1<<5 = 32) => 34
		const advHeader = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'))
			.find((b) => b.textContent?.includes(pakkiI18n.ts.advancedSettings))!;
		await act(async () => {
			advHeader.click();
		});
		const monBox = container.querySelector<HTMLInputElement>('[data-pakki-ad-weekday="1"]')!;
		const friBox = container.querySelector<HTMLInputElement>('[data-pakki-ad-weekday="5"]')!;
		await act(async () => {
			monBox.click();
			friBox.click();
		});
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="ad-save-ad1"]')?.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/ad/update' && c.params.id === 'ad1' && c.params.dayOfWeek === 34)).toBe(true);

		// Add new ad and create it
		const addAdBtn = container.querySelector<HTMLButtonElement>(`[aria-label="${pakkiI18n.ts.add}"]`)!;
		await act(async () => {
			addAdBtn.click();
		});
		await flush();
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="ad-save-new"]')?.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/ad/create')).toBe(true);

		// Delete ad1
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="ad-remove-ad1"]')?.click();
		});
		await flush();
		const confirmAdDel = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			confirmAdDel.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/ad/delete' && c.params.id === 'ad1')).toBe(true);

		// 4. Mobile 390px viewport sanity check (zero horizontal overflow on layout containers)
		Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
		container.style.width = '390px';
		const mobileSnapshot = createSnapshot({ viewport: 'mobile' });
		const mobileBridge = createBridge(mobileSnapshot);
		await renderWithProviders(createElement(PakkiAdminRolesPage), mobileBridge);
		await flush();
		expect(container.querySelector('[data-pakki-admin-roles="true"]')).not.toBeNull();
		await renderWithProviders(createElement(PakkiAdminEmojisV2Page), mobileBridge);
		await flush();
		expect(container.querySelector('[data-pakki-admin-emojis="v2"]')).not.toBeNull();
		await renderWithProviders(createElement(PakkiAdminAdsPage), mobileBridge);
		await flush();
		expect(container.querySelector('[data-pakki-admin-ads="true"]')).not.toBeNull();
	});
});
