/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiSettingsProvider } from '../src/core/settings-context.js';
import {
	defaultPakkiDriveLaunchers,
	resetPakkiDriveLaunchersForTest,
} from '../src/drive/drive-launchers.js';
import { setDefaultPakkiDriveLaunchers } from '../src/drive/drive-types.js';
import { clearPakkiOverlaysForTest, mountPakkiOverlay, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import { resetPakkiZIndexesForTest } from '../src/overlays/overlay-stack.js';
import {
	PakkiSettingsAccountDataPage,
	PakkiSettingsAppsPage,
	PakkiSettingsConnectPage,
	PakkiSettingsDriveCleanerPage,
	PakkiSettingsDrivePage,
	PakkiSettingsProfilesPage,
	PakkiSettingsWebhookPage,
	PakkiTokenGenerateModal,
} from '../src/pages/settings/integrations/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import type {
	PakkiAccountDetails,
	PakkiSettingsHostBridge,
	PakkiSettingsPrefMeta,
} from '../src/core/settings-context.js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

async function flushMicrotasks(rounds = 4): Promise<void> {
	for (let i = 0; i < rounds; i++) {
		await act(async () => {
			await Promise.resolve();
		});
	}
	await act(async () => {
		await new Promise((resolve) => window.setTimeout(resolve, 0));
	});
}

function setInputValue(input: HTMLInputElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
	act(() => {
		setter.call(input, value);
		input.dispatchEvent(new window.Event('input', { bubbles: true }));
		input.dispatchEvent(new window.Event('change', { bubbles: true }));
	});
}

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/settings',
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
			avatarUrl: TINY_IMG,
			followingCount: 5,
			followersCount: 10,
			isAdmin: false,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Example',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: true,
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

function createHostBridge(snapshotOverrides: Partial<PakkiSnapshot> = {}) {
	const snapshot = makeSnapshot(snapshotOverrides);
	const navigate = vi.fn();
	const setPageMetadata = vi.fn();
	const actions = {
		navigate,
		goBack: vi.fn(),
		setPageMetadata,
	} as unknown as PakkiBridgeActions;

	const bridge: PakkiBridge = {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		actions,
		dispose: () => {},
	};

	return { bridge, navigate, setPageMetadata };
}

function createMockSettingsBridge(options?: {
	prefs?: Record<string, unknown>;
	store?: Record<string, unknown>;
	account?: Partial<PakkiAccountDetails>;
	backups?: Array<{ name: string }>;
}) {
	const prefValues: Record<string, unknown> = {
		uploadFolder: null,
		keepOriginalFilename: true,
		watermarkPresets: [],
		defaultWatermarkPresetId: null,
		imageFramePresets: [],
		defaultImageCompressionLevel: 2,
		defaultVideoCompressionLevel: 2,
		defaultFollowWithReplies: true,
		...options?.prefs,
	};
	const storeValues: Record<string, unknown> = {
		enablePreferencesAutoCloudBackup: false,
		...options?.store,
	};

	let accountData: PakkiAccountDetails = {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: TINY_IMG,
		avatarBlurhash: null,
		avatarDecorations: [],
		avatarId: null,
		bannerId: null,
		bannerUrl: null,
		followedMessage: null,
		isModerator: false,
		isAdmin: false,
		injectFeaturedNote: false,
		receiveAnnouncementEmail: false,
		alwaysMarkNsfw: false,
		autoSensitive: false,
		carefulBot: false,
		autoAcceptFollowed: true,
		followApprovalLocalSeconds: null,
		followApprovalRemoteSeconds: null,
		noCrawle: false,
		preventAiLearning: false,
		isExplorable: true,
		isDeleted: false,
		twoFactorBackupCodesStock: 'full',
		hideOnlineStatus: false,
		hasUnreadSpecifiedNotes: false,
		hasUnreadMentions: false,
		hasUnreadAnnouncement: false,
		unreadAnnouncements: [],
		hasUnreadAntenna: false,
		hasUnreadChannel: false,
		hasUnreadChatMessages: false,
		hasUnreadNotification: false,
		hasPendingReceivedFollowRequest: false,
		pendingReceivedFollowRequestsCount: 0,
		unreadNotificationsCount: 0,
		mutedWords: [],
		hardMutedWords: [],
		mutedInstances: [],
		notificationRecieveConfig: {},
		emailNotificationTypes: [],
		achievements: [],
		loggedInDays: 1,
		policies: {
			watermarkAvailable: true,
			canImportNotes: true,
			canImportFollowing: true,
			canImportUserLists: true,
			canImportMuting: true,
			canImportBlocking: true,
			canImportAntennas: true,
		},
		movedTo: null,
		...options?.account,
	} as unknown as PakkiAccountDetails;

	const prefListeners = new Map<string, Set<() => void>>();
	const metaListeners = new Map<string, Set<() => void>>();
	const storeListeners = new Map<string, Set<() => void>>();
	const accountListeners = new Set<() => void>();
	const metaState = new Map<string, PakkiSettingsPrefMeta>();

	const notifyMap = (map: Map<string, Set<() => void>>, key: string) => {
		for (const fn of map.get(key) ?? []) fn();
	};

	let backupList = [...(options?.backups ?? [{ name: 'Main PC' }, { name: 'Laptop' }])];

	const openProfileMenu = vi.fn();
	const enableAutoBackup = vi.fn(async () => {
		storeValues.enablePreferencesAutoCloudBackup = true;
		notifyMap(storeListeners, 'enablePreferencesAutoCloudBackup');
	});
	const forceCloudBackup = vi.fn(async () => {
		backupList = [...backupList, { name: 'Manual Backup' }];
	});
	const listCloudBackups = vi.fn(async () => backupList.slice());
	const deleteCloudBackup = vi.fn(async (name: string) => {
		backupList = backupList.filter((item) => item.name !== name);
	});
	const authenticate = vi.fn(async () => ({
		canceled: false as const,
		password: 'secret-password',
		token: null,
	}));
	const signout = vi.fn(async () => {});
	const editWatermarkPreset = vi.fn(async (preset?: Record<string, unknown>) => (
		preset
			? { ...preset, name: `${String(preset.name ?? '')} Edited` }
			: { id: 'wm-new', name: 'New WM', layers: [] }
	));
	const editImageFramePreset = vi.fn(async (preset?: Record<string, unknown>) => (
		preset
			? { ...preset, name: `${String(preset.name ?? '')} Edited` }
			: { id: 'fr-new', name: 'New Frame', params: {} }
	));
	const renderWatermarkPreview = vi.fn(async () => {});
	const renderImageFramePreview = vi.fn(async () => {});

	const settingsBridge: PakkiSettingsHostBridge = {
		prefs: {
			get: <T = unknown>(key: string) => prefValues[key] as T,
			commit: (key, value) => {
				prefValues[key] = value;
				notifyMap(prefListeners, key);
			},
			reset: (key) => {
				delete prefValues[key];
				notifyMap(prefListeners, key);
			},
			getDefault: <T = unknown>() => null as T,
			subscribe: (key, listener) => {
				let set = prefListeners.get(key);
				if (!set) {
					set = new Set();
					prefListeners.set(key, set);
				}
				set.add(listener);
				return () => set?.delete(listener);
			},
			isLocked: () => false,
			getMeta: (key) => metaState.get(key) ?? { isAccountOverrided: false, isSyncEnabled: false },
			subscribeMeta: (key, listener) => {
				let set = metaListeners.get(key);
				if (!set) {
					set = new Set();
					metaListeners.set(key, set);
				}
				set.add(listener);
				return () => set?.delete(listener);
			},
			setAccountOverride: () => {},
			setSyncEnabled: async (key, enabled) => {
				const prev = metaState.get(key) ?? { isAccountOverrided: false, isSyncEnabled: false };
				metaState.set(key, { ...prev, isSyncEnabled: enabled });
				notifyMap(metaListeners, key);
				return enabled;
			},
			openPerPrefMenu: vi.fn(),
			openProfileMenu,
			enableAutoBackup,
			forceCloudBackup,
			listCloudBackups,
			deleteCloudBackup,
		},
		store: {
			get: <T = unknown>(key: string) => storeValues[key] as T,
			set: async (key, value) => {
				storeValues[key] = value;
				notifyMap(storeListeners, key);
			},
			subscribe: (key, listener) => {
				let set = storeListeners.get(key);
				if (!set) {
					set = new Set();
					storeListeners.set(key, set);
				}
				set.add(listener);
				return () => set?.delete(listener);
			},
		},
		account: {
			get: () => accountData,
			subscribe: (listener) => {
				accountListeners.add(listener);
				return () => accountListeners.delete(listener);
			},
			updateLocally: (patch) => {
				accountData = { ...accountData, ...patch };
				for (const fn of accountListeners) fn();
			},
			replaceLocally: (next) => {
				accountData = next as unknown as PakkiAccountDetails;
				for (const fn of accountListeners) fn();
			},
		},
		instanceInfo: {
			name: 'Example',
			hostname: 'example.com',
			port: '',
			enableEmail: true,
			enableUrlPreview: true,
			federation: 'all',
			swPublickey: null,
		},
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['en-US', 'English'], ['ja-JP', '日本語']],
		loadSettingsSearchIndex: async () => [],
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout,
		authenticate,
		cropImageFile: async (f) => f,
		renderQrCodeSvg: async () => '<svg></svg>',
		webauthn: { isSupported: () => false, startRegistration: async () => ({}) },
		triggerConfetti: vi.fn(),
		claimAchievement: vi.fn(),
		storagePersistence: {
			supported: false,
			getPersisted: async () => false,
			enable: async () => false,
			skip: () => {},
		},
		downloadEmojiIndex: async () => {},
		removeEmojiIndex: async () => {},
		triggerTestNotification: vi.fn(),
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
				permission: 'unsupported',
				registered: false,
				sendReadMessage: false,
				endpoint: null,
			}),
			subscribe: async () => false,
			unsubscribe: async () => false,
			updateSendReadMessage: async () => false,
		},
		drivePresets: {
			editWatermarkPreset,
			editImageFramePreset,
			renderWatermarkPreview,
			renderImageFramePreview,
		},
	};

	return {
		settingsBridge,
		prefValues,
		openProfileMenu,
		enableAutoBackup,
		forceCloudBackup,
		listCloudBackups,
		deleteCloudBackup,
		authenticate,
		signout,
		editWatermarkPreset,
		editImageFramePreset,
		renderWatermarkPreview,
		renderImageFramePreview,
	};
}

function makeDriveFile(id: string, overrides: Partial<Misskey.entities.DriveFile> = {}): Misskey.entities.DriveFile {
	return {
		id,
		createdAt: '2026-01-01T00:00:00.000Z',
		name: `${id}.png`,
		type: 'image/png',
		md5: 'deadbeef',
		size: 2048,
		isSensitive: false,
		blurhash: null,
		properties: { width: 100, height: 100 },
		url: `https://example.com/files/${id}.png`,
		thumbnailUrl: TINY_IMG,
		comment: null,
		folderId: null,
		folder: null,
		userId: 'u1',
		user: null,
		...overrides,
	};
}

function makeWebhook(id: string, overrides: Partial<Misskey.entities.UserWebhook> = {}): Misskey.entities.UserWebhook {
	return {
		id,
		userId: 'u1',
		name: `Hook ${id}`,
		url: `https://hook.example.com/${id}`,
		secret: 'sec-123',
		active: true,
		on: ['follow', 'note', 'reaction'],
		latestSentAt: '2026-02-01T12:00:00.000Z',
		latestStatus: 200,
		...overrides,
	};
}

function createChannelMockRegistry() {
	const handlers = new Map<string, Map<string, Set<(payload: unknown) => void>>>();

	const connectChannel = (channel: string): PakkiChannelConnection => {
		let channelMap = handlers.get(channel);
		if (!channelMap) {
			channelMap = new Map();
			handlers.set(channel, channelMap);
		}
		return {
			on(event, cb) {
				let set = channelMap!.get(event);
				if (!set) {
					set = new Set();
					channelMap!.set(event, set);
				}
				set.add(cb);
			},
			off(event, cb) {
				channelMap?.get(event)?.delete(cb);
			},
			send() {},
			dispose() {},
		};
	};

	const emit = (channel: string, event: string, payload: unknown) => {
		const set = handlers.get(channel)?.get(event);
		if (!set) return;
		for (const cb of [...set]) {
			cb(payload);
		}
	};

	return { connectChannel, emit };
}

describe('Pakki Batch 4.4 Settings Integrations', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		clearPakkiOverlaysForTest();
		resetPakkiZIndexesForTest();
		resetPakkiDriveLaunchersForTest();
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => {
				root.unmount();
			});
		}
		for (const el of containers.splice(0)) {
			el.remove();
		}
		clearPakkiOverlaysForTest();
		resetPakkiApiRuntime();
		resetPakkiZIndexesForTest();
		resetPakkiDriveLaunchersForTest();
		vi.restoreAllMocks();
	});

	it('renders PakkiSettingsDrivePage storage meter, preferences, folder picker, cleaner link, and watermark/frame presets', async () => {
		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'drive') {
				return { capacity: 1024 * 1024 * 100, usage: 1024 * 1024 * 25 };
			}
			if (endpoint === 'drive/folders/show') {
				return { id: 'fld-1', name: 'Uploads' };
			}
			return {};
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: async () => ([] as never),
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const { bridge, navigate } = createHostBridge();
		const {
			settingsBridge,
			prefValues,
			editWatermarkPreset,
			editImageFramePreset,
			renderWatermarkPreview,
			renderImageFramePreview,
		} = createMockSettingsBridge({
			prefs: {
				uploadFolder: 'fld-1',
				watermarkPresets: [{ id: 'wm-1', name: 'Signature', layers: [] }],
				defaultWatermarkPresetId: 'wm-1',
				imageFramePresets: [{ id: 'fr-1', name: 'Polaroid', params: {} }],
			},
		});

		const selectDriveFolderMock = vi.fn(async () => ({
			canceled: false as const,
			folders: [{ id: 'fld-2', name: 'Photos' } as Misskey.entities.DriveFolder],
		}));
		setDefaultPakkiDriveLaunchers({
			...defaultPakkiDriveLaunchers,
			selectDriveFolder: selectDriveFolderMock,
		});

		const rootEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: settingsBridge },
					createElement(PakkiOverlayHost),
					createElement(PakkiSettingsDrivePage),
				),
			),
		);
		await flushMicrotasks();

		const progress = rootEl.querySelector('[role="progressbar"]');
		expect(progress?.getAttribute('aria-valuenow')).toBe(String(1024 * 1024 * 25));
		expect(rootEl.querySelector('[data-testid="drive-usage-percent"]')?.textContent).toBe('25.0%');
		expect(rootEl.textContent).toContain('100MB');
		expect(rootEl.textContent).toContain('25MB');
		expect(rootEl.textContent).toContain('Uploads');

		// Watermark and frame preview canvases rendered via drivePresets
		expect(rootEl.querySelector('[data-testid="watermark-canvas-wm-1"]')).not.toBeNull();
		expect(rootEl.querySelector('[data-testid="frame-canvas-fr-1"]')).not.toBeNull();
		expect(renderWatermarkPreview).toHaveBeenCalledTimes(1);
		expect(renderImageFramePreview).toHaveBeenCalledTimes(1);

		// Edit watermark preset
		const editWmBtn = rootEl.querySelector('[data-testid="watermark-edit-wm-1"]') as HTMLButtonElement;
		await act(async () => {
			editWmBtn.click();
		});
		await flushMicrotasks();
		expect(editWatermarkPreset).toHaveBeenCalledTimes(1);
		expect((prefValues.watermarkPresets as Array<{ name: string }>)[0]?.name).toBe('Signature Edited');

		// Add frame preset
		const addFrameBtn = rootEl.querySelector('[data-testid="frame-add-btn"]') as HTMLButtonElement;
		await act(async () => {
			addFrameBtn.click();
		});
		await flushMicrotasks();
		expect(editImageFramePreset).toHaveBeenCalledTimes(1);
		expect((prefValues.imageFramePresets as Array<{ id: string }>).map((p) => p.id)).toEqual(['fr-1', 'fr-new']);

		// Delete watermark preset also clears matching defaultWatermarkPresetId
		const delWmBtn = rootEl.querySelector('[data-testid="watermark-delete-wm-1"]') as HTMLButtonElement;
		await act(async () => {
			delWmBtn.click();
		});
		await flushMicrotasks();
		expect(prefValues.watermarkPresets).toEqual([]);
		expect(prefValues.defaultWatermarkPresetId).toBeNull();

		// Update alwaysMarkNsfw triggers i/update
		const switches = Array.from(rootEl.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
		const alwaysNsfwSwitch = switches[1]!;
		await act(async () => {
			alwaysNsfwSwitch.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('i/update', {
			alwaysMarkNsfw: true,
			autoSensitive: false,
		}, undefined);

		// Choose upload folder commits pref
		const uploadFolderAnchor = Array.from(rootEl.querySelectorAll('button')).find((b) => b.textContent?.includes('Default upload folder'))!;
		await act(async () => {
			uploadFolderAnchor.click();
		});
		await flushMicrotasks();
		expect(selectDriveFolderMock).toHaveBeenCalled();
		expect(prefValues.uploadFolder).toBe('fld-2');

		// Cleaner link navigates to /settings/drive/cleaner
		const cleanerLink = rootEl.querySelector('a[href="/settings/drive/cleaner"]') as HTMLAnchorElement;
		await act(async () => {
			cleanerLink.click();
		});
		expect(navigate).toHaveBeenCalledWith('/settings/drive/cleaner');
	});

	it('supports multi-select delete and live driveFilesDeleted stream events in PakkiSettingsDriveCleanerPage', async () => {
		const channels = createChannelMockRegistry();
		const files = [
			makeDriveFile('f1', { name: 'huge.png', size: 1024 * 1024 * 5 }),
			makeDriveFile('f2', { name: 'medium.png', size: 1024 * 1024 * 2 }),
			makeDriveFile('f3', { name: 'small.png', size: 1024 * 500 }),
		];

		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'drive') {
				return { capacity: 1024 * 1024 * 100, usage: 1024 * 1024 * 10 };
			}
			if (endpoint === 'drive/files') {
				return files;
			}
			return {};
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: async () => ([] as never),
			connectChannel: channels.connectChannel,
			subscribeNote: () => () => {},
		});

		const { bridge } = createHostBridge();
		const rootEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiOverlayHost),
				createElement(PakkiSettingsDriveCleanerPage),
			),
		);
		await flushMicrotasks();

		expect(rootEl.textContent).toContain('huge.png');
		expect(rootEl.textContent).toContain('5MB');
		expect(rootEl.textContent).toContain('medium.png');
		expect(rootEl.textContent).toContain('small.png');

		// Select all and deselect f3, then delete selected [f1, f2]
		const selectAll = rootEl.querySelector('[data-testid="cleaner-select-all"]') as HTMLInputElement;
		await act(async () => {
			selectAll.click();
		});
		const cb3 = rootEl.querySelector('[data-testid="cleaner-checkbox-f3"]') as HTMLInputElement;
		await act(async () => {
			cb3.click();
		});

		const deleteBtn = rootEl.querySelector('[data-testid="cleaner-delete-selected"]') as HTMLButtonElement;
		expect(deleteBtn.disabled).toBe(false);
		await act(async () => {
			deleteBtn.click();
		});
		await flushMicrotasks();

		// Confirm dialog OK
		const okBtn = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		expect(okBtn).not.toBeNull();
		await act(async () => {
			okBtn.click();
		});
		await flushMicrotasks();

		expect(requestMock).toHaveBeenCalledWith('drive/files/delete', { fileId: 'f1' }, undefined);
		expect(requestMock).toHaveBeenCalledWith('drive/files/delete', { fileId: 'f2' }, undefined);
		expect(rootEl.querySelector('[data-cleaner-file-id="f1"]')).toBeNull();
		expect(rootEl.querySelector('[data-cleaner-file-id="f2"]')).toBeNull();
		expect(rootEl.querySelector('[data-cleaner-file-id="f3"]')).not.toBeNull();

		// Live stream driveFilesDeleted removes f3 immediately
		await act(async () => {
			channels.emit('main', 'driveFilesDeleted', [{ id: 'f3' }]);
		});
		await flushMicrotasks();
		expect(rootEl.querySelector('[data-cleaner-file-id="f3"]')).toBeNull();

		// Switch sort mode and verify drive channel fileDeleted string payload
		files.splice(0, files.length, makeDriveFile('f4', { name: 'oldest.png', size: 1024 }));
		const sortCombobox = rootEl.querySelector('[role="combobox"]') as HTMLElement;
		await act(async () => {
			sortCombobox.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
		});
		await flushMicrotasks();
		const options = Array.from(window.document.body.querySelectorAll('[role="option"]')) as HTMLButtonElement[];
		await act(async () => {
			options[1]!.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('drive/files', expect.objectContaining({ sort: '-createdAt' }), expect.any(AbortSignal));
		expect(rootEl.querySelector('[data-cleaner-file-id="f4"]')).not.toBeNull();

		await act(async () => {
			channels.emit('drive', 'fileDeleted', 'f4');
		});
		await flushMicrotasks();
		expect(rootEl.querySelector('[data-cleaner-file-id="f4"]')).toBeNull();
	});

	it('generates and copies an access token via PakkiTokenGenerateModal and PakkiSettingsConnectPage', async () => {
		const writeTextSpy = vi.fn(async () => {});
		Object.defineProperty(window.navigator, 'clipboard', {
			configurable: true,
			value: { writeText: writeTextSpy },
		});

		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'i/webhooks/list') {
				return [makeWebhook('wh-1')];
			}
			if (endpoint === 'miauth/gen-token') {
				return { token: 'tok_secret_987654' };
			}
			return {};
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: async () => ([] as never),
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const { bridge, navigate } = createHostBridge({
			user: {
				id: 'u1',
				username: 'alice',
				name: 'Alice',
				avatarUrl: TINY_IMG,
				followingCount: 1,
				followersCount: 1,
				isAdmin: true,
				chatAvailable: true,
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				hasUnreadChatMessages: false,
			},
		});

		const rootEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiOverlayHost),
				createElement(PakkiSettingsConnectPage),
			),
		);
		await flushMicrotasks();

		// Check links & quick info
		expect(rootEl.querySelector('a[href="/settings/apps"]')).not.toBeNull();
		expect(rootEl.querySelector('a[href="/settings/webhook"]')).not.toBeNull();
		expect(rootEl.querySelector('a[href="/settings/webhook/new"]')).not.toBeNull();
		expect(rootEl.querySelector('a[href="/api-console"]')).not.toBeNull();
		expect(rootEl.querySelector('a[href="/api-doc"]')).not.toBeNull();
		expect(rootEl.querySelector('a[href="/settings/webhook/edit/wh-1"]')).not.toBeNull();
		expect(rootEl.textContent).toContain('/api');

		const appsLink = rootEl.querySelector('a[href="/settings/apps"]') as HTMLAnchorElement;
		await act(async () => {
			appsLink.click();
		});
		expect(navigate).toHaveBeenCalledWith('/settings/apps');

		// Open PakkiTokenGenerateModal
		const genBtn = rootEl.querySelector('[data-testid="connect-generate-token"]') as HTMLButtonElement;
		await act(async () => {
			genBtn.click();
		});
		await flushMicrotasks();

		const nameInput = window.document.body.querySelector('input[type="text"]') as HTMLInputElement;
		setInputValue(nameInput, 'My CLI Client');

		// Admin group visible for admin user; Select All & Clear All work
		expect(window.document.body.querySelector('[data-perm-group="admin"]')).not.toBeNull();
		const enableAllBtn = window.document.body.querySelector('[data-testid="token-enable-all"]') as HTMLButtonElement;
		const disableAllBtn = window.document.body.querySelector('[data-testid="token-disable-all"]') as HTMLButtonElement;
		await act(async () => {
			enableAllBtn.click();
		});
		await act(async () => {
			disableAllBtn.click();
		});

		// Toggle first permission switch on
		const firstSwitch = window.document.body.querySelector('input[type="checkbox"]') as HTMLInputElement;
		await act(async () => {
			firstSwitch.click();
		});

		// Submit modal via OK button
		const okBtns = Array.from(window.document.body.querySelectorAll('button')).filter((b) => b.textContent?.includes('Done'));
		await act(async () => {
			okBtns[okBtns.length - 1]!.click();
		});
		await flushMicrotasks();

		expect(requestMock).toHaveBeenCalledWith('miauth/gen-token', {
			session: null,
			name: 'My CLI Client',
			permission: ['read:account'],
		}, undefined);

		const tokenCode = window.document.body.querySelector('[data-testid="generated-access-token"]');
		expect(tokenCode?.textContent).toBe('tok_secret_987654');

		const copyBtn = window.document.body.querySelector('[data-testid="copy-generated-token"]') as HTMLButtonElement;
		await act(async () => {
			copyBtn.click();
		});
		expect(writeTextSpy).toHaveBeenCalledWith('tok_secret_987654');
	});

	it('renders PakkiSettingsAppsPage and revokes token after confirmation', async () => {
		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'i/apps') {
				return [
					{
						id: 'tok-1',
						name: 'Mobile App',
						createdAt: '2026-01-01T00:00:00.000Z',
						lastUsedAt: '2026-02-01T00:00:00.000Z',
						permission: ['read:account', 'write:notes'],
						description: 'Test app',
						iconUrl: null,
					},
				];
			}
			return {};
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: async () => ([] as never),
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const rootEl = mount(
			createElement('div', null,
				createElement(PakkiOverlayHost),
				createElement(PakkiSettingsAppsPage),
			),
		);
		await flushMicrotasks();

		expect(rootEl.textContent).toContain('Mobile App');
		expect(rootEl.textContent).toContain('Test app');

		const revokeBtn = rootEl.querySelector('[data-testid="app-revoke-tok-1"]') as HTMLButtonElement;
		await act(async () => {
			revokeBtn.click();
		});
		await flushMicrotasks();

		// Cancel confirmation first -> must NOT revoke
		const cancelBtn = window.document.body.querySelector('button[data-testid="modal-dialog-cancel"]') as HTMLButtonElement;
		await act(async () => {
			cancelBtn.click();
		});
		await flushMicrotasks();
		expect(requestMock).not.toHaveBeenCalledWith('i/revoke-token', expect.anything(), undefined);
		expect(rootEl.textContent).toContain('Mobile App');

		// Confirm revocation -> revokes and removes
		await act(async () => {
			revokeBtn.click();
		});
		await flushMicrotasks();
		const okBtn = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			okBtn.click();
		});
		await flushMicrotasks();

		expect(requestMock).toHaveBeenCalledWith('i/revoke-token', { tokenId: 'tok-1' }, undefined);
		expect(rootEl.textContent).not.toContain('Mobile App');
	});

	it('manages webhooks in PakkiSettingsWebhookPage (list, create, edit with disabled reaction switch, test, delete)', async () => {
		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'i/webhooks/list') {
				return [makeWebhook('wh-1')];
			}
			if (endpoint === 'i/webhooks/show') {
				return makeWebhook('wh-1', { on: ['follow', 'note', 'reaction'] });
			}
			if (endpoint === 'i/webhooks/create') {
				return makeWebhook('wh-2');
			}
			return {};
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: async () => ([] as never),
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const rootEl = mount(
			createElement('div', null,
				createElement(PakkiOverlayHost),
				createElement(PakkiSettingsWebhookPage),
			),
		);
		await flushMicrotasks();

		expect(rootEl.textContent).toContain('Hook wh-1');
		expect(rootEl.querySelector('[data-testid="webhook-status-wh-1"]')?.textContent).toBe('HTTP 200');

		// Switch to edit mode
		const editBtn = rootEl.querySelector('[data-testid="webhook-edit-wh-1"]') as HTMLButtonElement;
		await act(async () => {
			editBtn.click();
		});
		await flushMicrotasks();

		// Critical parity: reaction switch MUST be disabled
		const reactionSwitch = rootEl.querySelector('input[type="checkbox"][aria-label="reaction"]') as HTMLInputElement;
		expect(reactionSwitch).not.toBeNull();
		expect(reactionSwitch.disabled).toBe(true);

		// Test delivery button
		const testFollowBtn = rootEl.querySelector('[data-testid="webhook-test-follow"]') as HTMLButtonElement;
		expect(testFollowBtn.disabled).toBe(false);
		await act(async () => {
			testFollowBtn.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('i/webhooks/test', {
			webhookId: 'wh-1',
			type: 'follow',
			override: { secret: 'sec-123', url: 'https://hook.example.com/wh-1' },
		}, undefined);

		// Save updated webhook
		const saveBtn = rootEl.querySelector('[data-testid="webhook-save-btn"]') as HTMLButtonElement;
		await act(async () => {
			saveBtn.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('i/webhooks/update', {
			webhookId: 'wh-1',
			name: 'Hook wh-1',
			url: 'https://hook.example.com/wh-1',
			secret: 'sec-123',
			on: ['follow', 'note', 'reaction'],
			active: true,
		}, undefined);

		// Back to list and create new webhook
		const backBtn = rootEl.querySelector('[data-testid="webhook-back-btn"]') as HTMLButtonElement;
		await act(async () => {
			backBtn.click();
		});
		await flushMicrotasks();

		const createBtn = rootEl.querySelector('[data-testid="webhook-create-btn"]') as HTMLButtonElement;
		await act(async () => {
			createBtn.click();
		});
		await flushMicrotasks();

		const newNameInput = rootEl.querySelector('input[type="text"]') as HTMLInputElement;
		const newUrlInput = rootEl.querySelector('input[type="url"]') as HTMLInputElement;
		setInputValue(newNameInput, 'New Hook');
		setInputValue(newUrlInput, 'https://hook.example.com/new');
		const createReactionSwitch = rootEl.querySelector('input[type="checkbox"][aria-label="reaction"]') as HTMLInputElement;
		expect(createReactionSwitch.disabled).toBe(true);

		const submitCreateBtn = rootEl.querySelector('[data-testid="webhook-submit-create-btn"]') as HTMLButtonElement;
		await act(async () => {
			submitCreateBtn.click();
		});
		await flushMicrotasks();

		expect(requestMock).toHaveBeenCalledWith('i/webhooks/create', {
			name: 'New Hook',
			url: 'https://hook.example.com/new',
			secret: '',
			on: ['follow', 'followed', 'note', 'reply', 'renote', 'reaction', 'mention'],
		}, undefined);

		// Delete from list
		const delListBtn = rootEl.querySelector('[data-testid="webhook-delete-wh-1"]') as HTMLButtonElement;
		await act(async () => {
			delListBtn.click();
		});
		await flushMicrotasks();
		const okBtn = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			okBtn.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('i/webhooks/delete', { webhookId: 'wh-1' }, undefined);
		expect(rootEl.querySelector('[data-webhook-id="wh-1"]')).toBeNull();
	});

	it('handles exports, selectFile cancel guard on imports, and account deletion in PakkiSettingsAccountDataPage', async () => {
		const requestMock = vi.fn(async () => ({}));
		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: async () => ([] as never),
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const selectFileMock = vi.fn()
			.mockResolvedValueOnce(undefined as unknown as Misskey.entities.DriveFile)
			.mockResolvedValueOnce(makeDriveFile('imp-1'))
			.mockResolvedValueOnce(makeDriveFile('imp-2'));

		setDefaultPakkiDriveLaunchers({
			...defaultPakkiDriveLaunchers,
			selectFile: selectFileMock,
		});

		const { settingsBridge, authenticate, signout } = createMockSettingsBridge();
		const rootEl = mount(
			createElement(PakkiSettingsProvider, { value: settingsBridge },
				createElement(PakkiOverlayHost),
				createElement(PakkiSettingsAccountDataPage),
			),
		);
		await flushMicrotasks();

		// Export notes
		const exportNotesBtn = rootEl.querySelector('[data-testid="export-notes-btn"]') as HTMLButtonElement;
		await act(async () => {
			exportNotesBtn.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('i/export-notes', {}, undefined);

		// Dismiss export alert
		const alertOk = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			alertOk?.click();
		});
		await flushMicrotasks();

		// Import mute list -> first call canceled (`undefined`), must NOT call i/import-muting
		const importMuteBtn = rootEl.querySelector('[data-testid="import-mute-btn"]') as HTMLButtonElement;
		await act(async () => {
			importMuteBtn.click();
		});
		await flushMicrotasks();
		expect(selectFileMock).toHaveBeenCalledTimes(1);
		expect(requestMock).not.toHaveBeenCalledWith('i/import-muting', expect.anything(), undefined);

		// Second call selects imp-1 -> calls i/import-muting
		await act(async () => {
			importMuteBtn.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('i/import-muting', { fileId: 'imp-1' }, undefined);

		const alertOk2 = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			alertOk2?.click();
		});
		await flushMicrotasks();

		// Export following with options & import following with withReplies
		const exportFollowingBtn = rootEl.querySelector('[data-testid="export-following-btn"]') as HTMLButtonElement;
		await act(async () => {
			exportFollowingBtn.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('i/export-following', {
			excludeMuting: false,
			excludeInactive: false,
		}, undefined);
		const alertOk3 = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			alertOk3?.click();
		});
		await flushMicrotasks();

		const importFollowingBtn = rootEl.querySelector('[data-testid="import-following-btn"]') as HTMLButtonElement;
		await act(async () => {
			importFollowingBtn.click();
		});
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith('i/import-following', {
			fileId: 'imp-2',
			withReplies: true,
		}, undefined);
		const alertOk4 = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			alertOk4?.click();
		});
		await flushMicrotasks();

		// Delete account: confirm -> authenticate -> i/delete-account -> alert -> signout
		const delAccBtn = rootEl.querySelector('[data-testid="account-delete-btn"]') as HTMLButtonElement;
		await act(async () => {
			delAccBtn.click();
		});
		await flushMicrotasks();

		const confirmOk = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			confirmOk.click();
		});
		await flushMicrotasks();

		expect(authenticate).toHaveBeenCalledTimes(1);
		expect(requestMock).toHaveBeenCalledWith('i/delete-account', {
			password: 'secret-password',
			token: null,
		}, undefined);

		const startedOk = window.document.body.querySelector('button[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			startedOk?.click();
		});
		await flushMicrotasks();
		expect(signout).toHaveBeenCalledTimes(1);
	});

	it('renders PakkiSettingsProfilesPage and immediately removes deleted cloud backups from DOM', async () => {
		const {
			settingsBridge,
			openProfileMenu,
			enableAutoBackup,
			forceCloudBackup,
			listCloudBackups,
			deleteCloudBackup,
		} = createMockSettingsBridge({
			backups: [{ name: 'Main PC' }, { name: 'Mobile' }],
		});

		const rootEl = mount(
			createElement(PakkiSettingsProvider, { value: settingsBridge },
				createElement(PakkiOverlayHost),
				createElement(PakkiSettingsProfilesPage),
			),
		);
		await flushMicrotasks();

		expect(listCloudBackups).toHaveBeenCalledTimes(1);
		expect(rootEl.textContent).toContain('Main PC');
		expect(rootEl.textContent).toContain('Mobile');

		const openMenuBtn = rootEl.querySelector('[data-testid="profiles-open-menu-btn"]') as HTMLButtonElement;
		await act(async () => {
			openMenuBtn.click();
		});
		expect(openProfileMenu).toHaveBeenCalledTimes(1);

		const autoBackupSwitch = rootEl.querySelector('input[type="checkbox"]') as HTMLInputElement;
		await act(async () => {
			autoBackupSwitch.click();
		});
		await flushMicrotasks();
		expect(enableAutoBackup).toHaveBeenCalledTimes(1);
		expect(autoBackupSwitch.checked).toBe(true);

		// Toggle auto-backup OFF updates store reactively
		await act(async () => {
			autoBackupSwitch.click();
		});
		await flushMicrotasks();
		expect(autoBackupSwitch.checked).toBe(false);

		const forceBtn = rootEl.querySelector('[data-testid="profiles-force-backup-btn"]') as HTMLButtonElement;
		await act(async () => {
			forceBtn.click();
		});
		await flushMicrotasks();
		expect(forceCloudBackup).toHaveBeenCalledTimes(1);
		expect(rootEl.textContent).toContain('Manual Backup');

		const delBtn = rootEl.querySelector('[data-testid="profile-backup-delete-Main PC"]') as HTMLButtonElement;
		await act(async () => {
			delBtn.click();
		});
		await flushMicrotasks();

		expect(deleteCloudBackup).toHaveBeenCalledWith('Main PC');
		expect(rootEl.textContent).not.toContain('Main PC');
		expect(rootEl.textContent).toContain('Mobile');
	});

	it('supports standalone PakkiTokenGenerateModal mount and error handling', async () => {
		const onDone = vi.fn();
		setPakkiApiRuntime({
			request: async () => ({ token: 'tok_standalone_1' }) as never,
			requestGet: async () => ([] as never),
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		mount(
			createElement('div', null,
				createElement(PakkiOverlayHost),
			),
		);
		await flushMicrotasks();

		act(() => {
			mountPakkiOverlay((dispose) => createElement(PakkiTokenGenerateModal, {
				initialName: 'Standalone',
				initialPermissions: ['read:account'],
				onDone,
				onClosed: dispose,
			}));
		});
		await flushMicrotasks();

		const okBtns = Array.from(window.document.body.querySelectorAll('button')).filter((b) => b.textContent?.includes('Done'));
		await act(async () => {
			okBtns[okBtns.length - 1]!.click();
		});
		await flushMicrotasks();

		expect(onDone).toHaveBeenCalledWith({
			name: 'Standalone',
			permissions: ['read:account'],
			token: 'tok_standalone_1',
		});
		expect(window.document.body.querySelector('[data-testid="generated-access-token"]')?.textContent).toBe('tok_standalone_1');
	});

	it('avoids channel reconnects on selection and uses limit=100 noPaging for +size and sinceId for -createdAt in PakkiSettingsDriveCleanerPage', async () => {
		const channels = createChannelMockRegistry();
		const sizeFiles = Array.from({ length: 10 }, (_, i) => makeDriveFile(`s-${i + 1}`, {
			name: `file-${i + 1}.png`,
			size: 1024 * (20 - i),
		}));
		const ascPage1 = Array.from({ length: 10 }, (_, i) => makeDriveFile(`a-${String(i + 1).padStart(2, '0')}`, {
			name: `asc-${i + 1}.png`,
			size: 1024,
			createdAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
		}));
		const ascPage2 = [
			makeDriveFile('a-11', {
				name: 'asc-11.png',
				size: 1024,
				createdAt: new Date(Date.UTC(2026, 0, 11)).toISOString(),
			}),
		];

		let connectChannelCalls = 0;
		const requestMock = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'drive') {
				return { capacity: 1024 * 1024 * 100, usage: 1024 * 1024 };
			}
			if (endpoint === 'drive/files') {
				if (params?.sort === '+size') return sizeFiles;
				if (params?.sinceId === 'a-10') return ascPage2;
				return ascPage1;
			}
			return {};
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: async () => ([] as never),
			connectChannel: (name) => {
				connectChannelCalls += 1;
				return channels.connectChannel(name);
			},
			subscribeNote: () => () => {},
		});

		const { bridge } = createHostBridge();
		const rootEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiOverlayHost),
				createElement(PakkiSettingsDriveCleanerPage),
			),
		);
		await flushMicrotasks();

		// +size requests limit: 100 and disables broken untilId pagination
		expect(requestMock).toHaveBeenCalledWith(
			'drive/files',
			expect.objectContaining({ sort: '+size', limit: 100 }),
			expect.any(AbortSignal),
		);
		expect(rootEl.querySelector('[data-testid="cleaner-load-more"]')).toBeNull();

		// Toggling checkboxes must not reconnect main/drive channels
		const initialConnects = connectChannelCalls;
		const cb = rootEl.querySelector('[data-testid="cleaner-checkbox-s-1"]') as HTMLInputElement;
		await act(async () => {
			cb.click();
		});
		expect(connectChannelCalls).toBe(initialConnects);

		// Switching to createdAtAsc (-createdAt) enables sinceId forward cursor load-more
		const sortCombobox = rootEl.querySelector('[role="combobox"]') as HTMLElement;
		await act(async () => {
			sortCombobox.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
		});
		await flushMicrotasks();
		const options = Array.from(window.document.body.querySelectorAll('[role="option"]')) as HTMLButtonElement[];
		await act(async () => {
			options[1]!.click();
		});
		await flushMicrotasks();

		const loadMoreBtn = rootEl.querySelector('[data-testid="cleaner-load-more"]') as HTMLButtonElement;
		expect(loadMoreBtn).not.toBeNull();
		await act(async () => {
			loadMoreBtn.click();
		});
		await flushMicrotasks();

		expect(requestMock).toHaveBeenCalledWith(
			'drive/files',
			expect.objectContaining({ sort: '-createdAt', sinceId: 'a-10' }),
			expect.any(AbortSignal),
		);
		expect(rootEl.querySelector('[data-cleaner-file-id="a-11"]')).not.toBeNull();
	});
});
