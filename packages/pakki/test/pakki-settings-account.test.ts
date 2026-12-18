/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
	PakkiHostProvider,
	PakkiOverlayHost,
	PakkiSettingsProvider,
	clearPakkiOverlaysForTest,
	pakkiI18n,
	resetPakkiApiRuntime,
	resetPakkiDriveLaunchersForTest,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import {
	PakkiSettingsAccountsPage,
	PakkiSettingsAvatarDecorationPage,
	PakkiSettingsEmailPage,
	PakkiSettingsMuteBlockPage,
	PakkiSettingsNotificationsPage,
	PakkiSettingsPrivacyPage,
	PakkiSettingsProfilePage,
	PakkiSettingsSecurityPage,
} from '../src/pages/settings/account/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type {
	PakkiAccountDetails,
	PakkiBridge,
	PakkiBridgeActions,
	PakkiPushNotificationStatus,
	PakkiSettingsHostBridge,
	PakkiSettingsPrefMeta,
	PakkiSnapshot,
	PakkiStoredAccountEntry,
} from '../src/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createBaseAccount(overrides: Partial<PakkiAccountDetails> = {}): PakkiAccountDetails {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: 'https://example.com/a.png',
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
		email: 'alice@example.com',
		emailVerified: true,
		requireSigninToViewContents: false,
		makeNotesFollowersOnlyBefore: null,
		makeNotesHiddenBefore: null,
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
			canSearchUsers: true,
			canUseTranslator: false,
			canUseDriveFileInPost: true,
			canHideAds: false,
			driveCapacityMb: 100,
			maxFileSizeMb: 10,
			alwaysMarkNsfw: false,
			canUpdateBioMedia: true,
			pinLimit: 5,
			antennaLimit: 5,
			antennaNotesLimit: 100,
			wordMuteLimit: 100,
			webhookLimit: 3,
			clipLimit: 10,
			noteEachClipsLimit: 20,
			userListLimit: 10,
			userEachUserListsLimit: 50,
			rateLimitFactor: 1,
			avatarDecorationLimit: 3,
			watermarkAvailable: true,
			maxNoteTextLength: 3000,
			chatAvailability: 'available',
			canImportNotes: true,
			canImportFollowing: true,
			canImportUserLists: true,
			canImportMuting: true,
			canImportBlocking: true,
			canImportAntennas: true,
		},
		twoFactorEnabled: false,
		usePasswordLessLogin: false,
		securityKeys: false,
		securityKeysList: [],
		followersCount: 10,
		followingCount: 5,
		notesCount: 20,
		createdAt: '2025-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		url: 'https://example.com/@alice',
		uri: null,
		movedTo: null,
		alsoKnownAs: [],
		publicReactions: true,
		followingVisibility: 'public',
		followersVisibility: 'public',
		chatScope: 'everyone',
		description: null,
		location: null,
		birthday: null,
		lang: null,
		fields: [],
		verifiedLinks: [],
		pinnedNoteIds: [],
		pinnedNotes: [],
		pinnedPageId: null,
		pinnedPage: null,
		roles: [],
		isLocked: false,
		isSilenced: false,
		isSuspended: false,
		isBot: false,
		isCat: false,
		speakAsCat: false,
		...overrides,
	} as unknown as PakkiAccountDetails;
}

function createHostBridge(pickEmojiImpl?: (anchor: HTMLElement | null, cb: (emoji: string | null) => void) => void): PakkiBridge {
	const snapshot: PakkiSnapshot = {
		fullPath: '/settings/profile',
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
			avatarUrl: 'https://example.com/a.png',
			followingCount: 5,
			followersCount: 10,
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
		instanceName: 'Example',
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
		realtimeMode: false,
		pollingInterval: 60000,
		enablePullToRefresh: false,
		enableInfiniteScroll: false,
		enableHorizontalSwipe: false,
		useGroupedNotifications: false,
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
	};
	const actions = {
		navigate: vi.fn(),
		goBack: vi.fn(),
		setPageMetadata: vi.fn(),
		subscribeGlobalEvent: vi.fn(() => () => {}),
		emitGlobalEvent: vi.fn(),
		openUserPreview: vi.fn(),
		closeUserPreview: vi.fn(),
		pickEmoji: vi.fn((anchor: HTMLElement | null, cb: (emoji: string | null) => void) => {
			pickEmojiImpl?.(anchor, cb);
		}),
		pickDriveFiles: vi.fn(async () => []),
		refreshCurrentAccount: vi.fn(),
	} as unknown as PakkiBridgeActions;

	return {
		getSnapshot: () => snapshot,
		subscribe: () => () => {},
		actions,
		dispose: () => {},
	};
}

type AccountTestHarnessOptions = {
	account?: Partial<PakkiAccountDetails>;
	storedAccounts?: PakkiStoredAccountEntry[];
	pushStatus?: PakkiPushNotificationStatus;
	enableEmail?: boolean;
	webauthnSupported?: boolean;
	requestHandler?: (endpoint: string, params: Record<string, unknown>) => Promise<unknown> | unknown;
	uploadFileHandler?: (file: File) => Promise<Misskey.entities.DriveFile> | Misskey.entities.DriveFile;
};

function createAccountTestHarness(options: AccountTestHarnessOptions = {}) {
	const prefValues: Record<string, unknown> = {
		showSoftWordMutedWord: false,
		mutingEmojis: [],
		enablePreferencesAutoCloudBackup: false,
	};
	const storeValues: Record<string, unknown> = {
		reactionAcceptance: 'all',
	};
	let accountData: PakkiAccountDetails | null = createBaseAccount(options.account);
	let storedAccounts: PakkiStoredAccountEntry[] = [...(options.storedAccounts ?? [])];
	let pushStatus: PakkiPushNotificationStatus = options.pushStatus ?? {
		supported: false,
		permission: 'unsupported',
		registered: false,
		sendReadMessage: false,
		endpoint: null,
	};

	const prefListeners = new Map<string, Set<() => void>>();
	const metaListeners = new Map<string, Set<() => void>>();
	const storeListeners = new Map<string, Set<() => void>>();
	const accountListeners = new Set<() => void>();
	const metaState = new Map<string, PakkiSettingsPrefMeta>();

	const notifyMap = (map: Map<string, Set<() => void>>, key: string) => {
		for (const fn of map.get(key) ?? []) fn();
	};

	const apiCalls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
	const requestMock = vi.fn(async (endpoint: string, params: Record<string, unknown> = {}) => {
		apiCalls.push({ endpoint, params });
		if (options.requestHandler) {
			return await options.requestHandler(endpoint, params);
		}
		if (endpoint === 'i/update') {
			return { ...accountData, ...params };
		}
		return {};
	});

	const uploadFileMock = vi.fn(async (file: File) => {
		if (options.uploadFileHandler) {
			return await options.uploadFileHandler(file);
		}
		return { id: 'df-default', name: file.name, url: 'https://example.com/df.png' } as unknown as Misskey.entities.DriveFile;
	});

	setPakkiApiRuntime({
		request: requestMock as unknown as <T = unknown>(endpoint: string, params?: Record<string, unknown>) => Promise<T>,
		requestGet: vi.fn(async () => ({}) as never),
		uploadFile: uploadFileMock,
		connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		subscribeNote: () => () => {},
	});

	const bridge: PakkiSettingsHostBridge = {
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
			setAccountOverride: (key, enabled) => {
				const prev = metaState.get(key) ?? { isAccountOverrided: false, isSyncEnabled: false };
				metaState.set(key, { ...prev, isAccountOverrided: enabled });
				notifyMap(metaListeners, key);
			},
			setSyncEnabled: async (key, enabled) => {
				const prev = metaState.get(key) ?? { isAccountOverrided: false, isSyncEnabled: false };
				metaState.set(key, { ...prev, isSyncEnabled: enabled });
				notifyMap(metaListeners, key);
				return enabled;
			},
			openPerPrefMenu: vi.fn(),
			openProfileMenu: vi.fn(),
			enableAutoBackup: async () => {},
			forceCloudBackup: vi.fn(async () => {}),
			listCloudBackups: async () => [],
			deleteCloudBackup: async () => {},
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
			updateLocally: vi.fn((patch: Record<string, unknown>) => {
				if (!accountData) return;
				accountData = { ...accountData, ...patch };
				for (const fn of accountListeners) fn();
			}),
			replaceLocally: vi.fn((next: Record<string, unknown>) => {
				accountData = next as unknown as PakkiAccountDetails;
				for (const fn of accountListeners) fn();
			}),
		},
		instanceInfo: {
			name: 'Example',
			hostname: 'example.com',
			port: '',
			enableEmail: options.enableEmail ?? true,
			enableUrlPreview: true,
			federation: 'all',
			swPublickey: null,
		},
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['ja-JP', '日本語'], ['en-US', 'English']],
		loadSettingsSearchIndex: async () => [],
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout: vi.fn(async () => {}),
		authenticate: vi.fn(async () => ({ canceled: false, password: 'pw-secret', token: '2fa-000' })),
		cropImageFile: vi.fn(async (file) => new window.File(['cropped'], `cropped-${file.name}`, { type: file.type })),
		renderQrCodeSvg: vi.fn(async (uri) => `<svg data-uri="${uri}"><rect width="10" height="10"/></svg>`),
		webauthn: {
			isSupported: () => Boolean(options.webauthnSupported),
			startRegistration: vi.fn(async () => ({ id: 'cred-1', response: {} })),
		},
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
			listStored: vi.fn(async () => [...storedAccounts]),
			switchAccount: vi.fn(async () => {}),
			removeAccount: vi.fn(async (_host: string, id: string) => {
				storedAccounts = storedAccounts.filter((item) => item.id !== id);
			}),
			addExisting: vi.fn(async () => {}),
			createNew: vi.fn(async () => {}),
		},
		pushNotification: {
			getStatus: vi.fn(async () => ({ ...pushStatus })),
			subscribe: vi.fn(async () => {
				pushStatus = {
					supported: true,
					permission: 'granted',
					registered: true,
					sendReadMessage: false,
					endpoint: 'https://push.example/ep1',
				};
				return true;
			}),
			unsubscribe: vi.fn(async () => {
				pushStatus = {
					supported: true,
					permission: 'default',
					registered: false,
					sendReadMessage: false,
					endpoint: null,
				};
				return true;
			}),
			updateSendReadMessage: vi.fn(async (next: boolean) => {
				pushStatus = { ...pushStatus, sendReadMessage: next };
				return next;
			}),
		},
		drivePresets: {
			editWatermarkPreset: async () => null,
			editImageFramePreset: async () => null,
		},
	};

	const hostBridge = createHostBridge();

	return {
		bridge,
		hostBridge,
		apiCalls,
		requestMock,
		uploadFileMock,
		setPushStatus: (next: PakkiPushNotificationStatus) => {
			pushStatus = next;
		},
		getAccountData: () => accountData,
	};
}

async function flushMicrotasks(ticks = 6): Promise<void> {
	for (let i = 0; i < ticks; i++) {
		await Promise.resolve();
	}
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
	setter?.call(input, value);
	input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function setNativeTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
	setter?.call(textarea, value);
	textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function clickElement(el: Element): Promise<void> {
	await act(async () => {
		el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		await flushMicrotasks();
	});
}

async function selectComboboxByIndex(comboboxIndex: number, optionLabel: string, container: HTMLElement): Promise<void> {
	const comboboxes = Array.from(container.querySelectorAll('[role="combobox"]'));
	const box = comboboxes[comboboxIndex];
	expect(box).toBeDefined();
	await act(async () => {
		box!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
		await flushMicrotasks();
	});
	const option = Array.from(window.document.body.querySelectorAll('[role="option"]'))
		.find((el) => el.textContent?.includes(optionLabel));
	expect(option).toBeDefined();
	await clickElement(option!);
}

function findButtonByText(rootEl: ParentNode, text: string): HTMLButtonElement | undefined {
	return Array.from(rootEl.querySelectorAll('button')).find((btn) => btn.textContent?.includes(text));
}

function findCheckboxByLabelText(rootEl: ParentNode, labelText: string): HTMLInputElement | undefined {
	const switches = Array.from(rootEl.querySelectorAll('input[type="checkbox"]'));
	return switches.find((cb) => cb.parentElement?.textContent?.includes(labelText)) as HTMLInputElement | undefined;
}

describe('Pakki Batch 4.3 Settings Account Pages', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		clearPakkiOverlaysForTest();
		resetPakkiDriveLaunchersForTest();
		container = window.document.createElement('div');
		container.setAttribute('data-pakki-settings', 'true');
		window.document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		act(() => {
			root.unmount();
		});
		container.remove();
		clearPakkiOverlaysForTest();
		resetPakkiDriveLaunchersForTest();
		resetPakkiApiRuntime();
	});

	async function renderWithSettings(
		element: ReturnType<typeof createElement>,
		harness: ReturnType<typeof createAccountTestHarness>,
	): Promise<void> {
		await act(async () => {
			root.render(
				createElement(
					PakkiHostProvider,
					{ bridge: harness.hostBridge },
					createElement(
						PakkiSettingsProvider,
						{ value: harness.bridge },
						element,
						createElement(PakkiOverlayHost),
					),
				),
			);
			await flushMicrotasks();
		});
	}

	it('updates profile fields, custom metadata rows, flags, avatar crop/upload, and decoration route link', async () => {
		const clickSpy = vi.spyOn(window.HTMLInputElement.prototype, 'click').mockImplementation(() => {});
		const onNavigate = vi.fn();
		const harness = createAccountTestHarness({
			account: {
				avatarId: 'av-old',
				bannerId: 'bn-old',
				fields: [{ name: 'Site', value: 'https://a.example' }],
			},
			uploadFileHandler: () => ({ id: 'df-avatar-new', name: 'avatar.png', url: 'https://example.com/new.png' } as Misskey.entities.DriveFile),
		});

		await renderWithSettings(createElement(PakkiSettingsProfilePage, { onNavigate }), harness);

		// Navigate to avatar decoration route
		const decoLink = container.querySelector('[data-testid="profile-avatar-decoration-link"]')!;
		await clickElement(decoLink);
		expect(onNavigate).toHaveBeenCalledWith('/settings/avatar-decoration');

		// Clear existing avatar
		const clearAvatarBtn = container.querySelector('[data-testid="profile-clear-avatar"]')!;
		await clickElement(clearAvatarBtn);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update',
			params: { avatarId: null },
		});

		// Upload + crop new avatar
		await clickElement(container.querySelector('[data-testid="profile-change-avatar"]')!);
		const uploadMenuBtn = findButtonByText(window.document.body, pakkiI18n.ts.upload);
		expect(uploadMenuBtn).toBeDefined();
		await clickElement(uploadMenuBtn!);
		expect(clickSpy).toHaveBeenCalled();

		const fileInput = window.document.body.querySelector('input[data-pakki-file-input="true"]') as HTMLInputElement | null;
		expect(fileInput).not.toBeNull();
		const rawFile = new window.File(['raw'], 'me.png', { type: 'image/png' });
		Object.defineProperty(fileInput!, 'files', { configurable: true, value: [rawFile] });
		await act(async () => {
			fileInput!.dispatchEvent(new window.Event('change', { bubbles: true }));
			await flushMicrotasks();
		});

		// Confirm cropping prompt
		const okBtn = window.document.body.querySelector('[data-testid="modal-dialog-ok"]')!;
		await clickElement(okBtn);
		expect(harness.bridge.cropImageFile).toHaveBeenCalledWith(rawFile, { aspectRatio: 1 });
		expect(harness.uploadFileMock).toHaveBeenCalledTimes(1);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update',
			params: { avatarId: 'df-avatar-new' },
		});

		// Edit profile fields & metadata
		const inputs = Array.from(container.querySelectorAll('input'));
		const nameInput = inputs.find((el) => el.value === 'Alice')!;
		await act(async () => {
			setNativeInputValue(nameInput, 'syuilo');
			await flushMicrotasks();
		});

		const bioTextarea = container.querySelector('textarea')!;
		await act(async () => {
			setNativeTextareaValue(bioTextarea, 'Hello #Misskey');
			await flushMicrotasks();
		});

		// Add second metadata row, populate, then remove first row
		await clickElement(container.querySelector('[data-testid="profile-add-field"]')!);
		const metaLabel2 = container.querySelector(`input[aria-label="${pakkiI18n.ts._profile.metadataLabel} 2"]`) as HTMLInputElement;
		const metaVal2 = container.querySelector(`input[aria-label="${pakkiI18n.ts._profile.metadataContent} 2"]`) as HTMLInputElement;
		await act(async () => {
			setNativeInputValue(metaLabel2, 'GitHub');
			setNativeInputValue(metaVal2, 'https://github.com/misskey-dev');
			await flushMicrotasks();
		});

		// Toggle isCat inside advanced folder
		const folderHeaders = Array.from(container.querySelectorAll('[data-testid="folder-header"]'));
		const advHeader = folderHeaders.find((el) => el.textContent?.includes(pakkiI18n.ts.advancedSettings))!;
		await clickElement(advHeader);
		const catCheckbox = findCheckboxByLabelText(container, pakkiI18n.ts.flagAsCat)!;
		await clickElement(catCheckbox);

		// Save profile
		await clickElement(container.querySelector('[data-testid="profile-save"]')!);
		const saveCall = [...harness.apiCalls].reverse().find((c) => c.endpoint === 'i/update' && 'fields' in c.params);
		expect(saveCall?.params).toMatchObject({
			name: 'syuilo',
			description: 'Hello #Misskey',
			isCat: true,
			fields: [
				{ name: 'Site', value: 'https://a.example' },
				{ name: 'GitHub', value: 'https://github.com/misskey-dev' },
			],
		});
		expect(harness.bridge.claimAchievement).toHaveBeenCalledWith('profileFilled');
		expect(harness.bridge.claimAchievement).toHaveBeenCalledWith('setNameToSyuilo');
		expect(harness.bridge.claimAchievement).toHaveBeenCalledWith('markedAsCat');
	});

	it.each([true, false])('honors keepOriginalFilename=%s when uploading avatar without cropping or compression', async (keepOriginalFilename) => {
		const clickSpy = vi.spyOn(window.HTMLInputElement.prototype, 'click').mockImplementation(() => {});
		const harness = createAccountTestHarness({
			uploadFileHandler: (file) => ({ id: 'df-avatar-keep', name: file.name, url: 'https://example.com/a.png' } as Misskey.entities.DriveFile),
		});
		harness.bridge.prefs.commit('keepOriginalFilename', keepOriginalFilename);
		harness.bridge.prefs.commit('defaultImageCompressionLevel', 0);

		await renderWithSettings(createElement(PakkiSettingsProfilePage, { onNavigate: vi.fn() }), harness);

		await clickElement(container.querySelector('[data-testid="profile-change-avatar"]')!);
		const uploadMenuBtn = findButtonByText(window.document.body, pakkiI18n.ts.upload);
		expect(uploadMenuBtn).toBeDefined();
		await clickElement(uploadMenuBtn!);
		expect(clickSpy).toHaveBeenCalled();

		const fileInput = window.document.body.querySelector('input[data-pakki-file-input="true"]') as HTMLInputElement | null;
		expect(fileInput).not.toBeNull();
		const rawFile = new window.File(['raw'], 'secret-avatar.png', { type: 'image/png' });
		Object.defineProperty(fileInput!, 'files', { configurable: true, value: [rawFile] });
		await act(async () => {
			fileInput!.dispatchEvent(new window.Event('change', { bubbles: true }));
			await flushMicrotasks();
		});

		const cancelBtn = window.document.body.querySelector('[data-testid="modal-dialog-cancel"]')!;
		await clickElement(cancelBtn);

		expect(harness.uploadFileMock).toHaveBeenCalledTimes(1);
		const uploaded = harness.uploadFileMock.mock.calls[0]?.[0] as File;
		expect(uploaded.name.endsWith('.png')).toBe(true);
		expect(uploaded.name === rawFile.name).toBe(keepOriginalFilename);
	});

	it.each([true, false])('preserves cropper-generated extension (me.webp) when cropping with keepOriginalFilename=%s', async (keepOriginalFilename) => {
		const clickSpy = vi.spyOn(window.HTMLInputElement.prototype, 'click').mockImplementation(() => {});
		const harness = createAccountTestHarness({
			uploadFileHandler: (file) => ({ id: 'df-avatar-crop', name: file.name, url: 'https://example.com/a.webp' } as Misskey.entities.DriveFile),
		});
		harness.bridge.cropImageFile = vi.fn(async () => new window.File(['webp-bytes'], 'me.webp', { type: 'image/webp' }));
		harness.bridge.prefs.commit('keepOriginalFilename', keepOriginalFilename);
		harness.bridge.prefs.commit('defaultImageCompressionLevel', 0);

		await renderWithSettings(createElement(PakkiSettingsProfilePage, { onNavigate: vi.fn() }), harness);

		await clickElement(container.querySelector('[data-testid="profile-change-avatar"]')!);
		const uploadMenuBtn = findButtonByText(window.document.body, pakkiI18n.ts.upload);
		expect(uploadMenuBtn).toBeDefined();
		await clickElement(uploadMenuBtn!);
		expect(clickSpy).toHaveBeenCalled();

		const fileInput = window.document.body.querySelector('input[data-pakki-file-input="true"]') as HTMLInputElement | null;
		expect(fileInput).not.toBeNull();
		const rawFile = new window.File(['raw'], 'me.png', { type: 'image/png' });
		Object.defineProperty(fileInput!, 'files', { configurable: true, value: [rawFile] });
		await act(async () => {
			fileInput!.dispatchEvent(new window.Event('change', { bubbles: true }));
			await flushMicrotasks();
		});

		const okBtn = window.document.body.querySelector('[data-testid="modal-dialog-ok"]')!;
		await clickElement(okBtn);

		expect(harness.uploadFileMock).toHaveBeenCalledTimes(1);
		const uploaded = harness.uploadFileMock.mock.calls[0]?.[0] as File;
		expect(uploaded.type).toBe('image/webp');
		expect(uploaded.name.endsWith('.webp')).toBe(true);
		if (keepOriginalFilename) {
			expect(uploaded.name).toBe('me.webp');
		} else {
			expect(uploaded.name).not.toBe('me.webp');
			expect(uploaded.name).not.toBe('me.png');
		}
	});

	it('renders live avatar decoration preview, adjusts transforms, attaches, detaches, and detaches all', async () => {
		const catalog = [
			{
				id: 'd1',
				name: 'Halo',
				url: 'https://example.com/halo.png',
				category: 'Head',
				roleIdsThatCanBeUsedThisDecoration: [],
			},
		];
		const harness = createAccountTestHarness({
			account: {
				avatarDecorations: [],
			},
			requestHandler: async (endpoint, params) => {
				if (endpoint === 'get-avatar-decorations') return catalog;
				if (endpoint === 'i/update') {
					return {
						avatarDecorations: (params.avatarDecorations as Array<{
							id: string;
							angle?: number;
							flipH?: boolean;
							offsetX?: number;
							offsetY?: number;
						}>).map((d) => ({ ...d, url: 'https://example.com/halo.png' })),
					};
				}
				return {};
			},
		});

		await renderWithSettings(createElement(PakkiSettingsAvatarDecorationPage, {}), harness);

		// Open modal for decoration d1
		const card = container.querySelector('[data-pakki-deco-id="d1"]')!;
		await clickElement(card);

		// Verify live preview uses forceShowDecoration and blink draft
		const previewDecosBefore = window.document.body.querySelectorAll('[data-pakki-avatar-decoration="true"]');
		expect(previewDecosBefore.length).toBeGreaterThan(0);

		// Step angle slider via keyboard ArrowRight
		const sliders = Array.from(window.document.body.querySelectorAll('[role="slider"]'));
		expect(sliders.length).toBe(3);
		await act(async () => {
			sliders[0]!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
			await flushMicrotasks();
		});
		const flipCheckbox = findCheckboxByLabelText(window.document.body, pakkiI18n.ts.flip)!;
		await clickElement(flipCheckbox);

		// Live modal avatar decoration reflects updated rotate & scale
		const modalAvatarDeco = window.document.body.querySelectorAll('[data-pakki-avatar-decoration="true"]');
		const hasUpdatedTransform = Array.from(modalAvatarDeco).some((img) => {
			const style = (img as HTMLElement).style;
			return Boolean(style.rotate) && style.scale.includes('-1');
		});
		expect(hasUpdatedTransform).toBe(true);

		// Attach
		await clickElement(window.document.body.querySelector('[data-testid="avatar-deco-attach"]')!);
		const attachCall = harness.apiCalls.find((c) => c.endpoint === 'i/update');
		const attachedList = attachCall?.params.avatarDecorations as Array<{
			id: string;
			url?: string;
			angle?: number;
			flipH?: boolean;
			offsetX?: number;
			offsetY?: number;
		}>;
		expect(attachedList).toHaveLength(1);
		expect(attachedList[0]).toMatchObject({
			id: 'd1',
			url: 'https://example.com/halo.png',
			flipH: true,
			offsetX: 0,
			offsetY: 0,
		});
		expect(attachedList[0]?.angle).toBeCloseTo(0.025, 4);

		// Active decoration card now appears; detach all via confirm dialog
		const detachAllBtn = container.querySelector('[data-testid="avatar-deco-detach-all"]')!;
		await clickElement(detachAllBtn);
		await clickElement(window.document.body.querySelector('[data-testid="modal-dialog-ok"]')!);
		expect([...harness.apiCalls].reverse()[0]).toEqual({
			endpoint: 'i/update',
			params: { avatarDecorations: [] },
		});
	});

	it('manages stored accounts switching, confirmed removal, addExisting, createNew, and signout', async () => {
		const stored: PakkiStoredAccountEntry[] = [
			{
				id: 'u1',
				host: 'example.com',
				token: 'tok-u1',
				user: { id: 'u1', username: 'alice', name: 'Alice', host: null } as unknown as Misskey.entities.MeDetailed,
			},
			{
				id: 'u2',
				host: 'example.com',
				token: 'tok-u2',
				user: { id: 'u2', username: 'bob', name: 'Bob', host: null } as unknown as Misskey.entities.MeDetailed,
			},
		];
		const harness = createAccountTestHarness({ storedAccounts: stored });

		await renderWithSettings(createElement(PakkiSettingsAccountsPage, {}), harness);

		expect(container.querySelector('[data-pakki-account-id="u1"]')?.getAttribute('data-pakki-current-account')).toBe('true');
		const currentSwitch = container.querySelector('[data-testid="accounts-switch-u1"]') as HTMLButtonElement;
		expect(currentSwitch.disabled).toBe(true);

		await clickElement(container.querySelector('[data-testid="accounts-switch-u2"]')!);
		expect(harness.bridge.accounts.switchAccount).toHaveBeenCalledWith('example.com', 'u2', false, 'bob');

		await clickElement(container.querySelector('[data-testid="accounts-remove-u2"]')!);
		await clickElement(window.document.body.querySelector('[data-testid="modal-dialog-ok"]')!);
		expect(harness.bridge.accounts.removeAccount).toHaveBeenCalledWith('example.com', 'u2');
		expect(container.querySelector('[data-pakki-account-id="u2"]')).toBeNull();

		await clickElement(container.querySelector('[data-testid="accounts-add-existing"]')!);
		expect(harness.bridge.accounts.addExisting).toHaveBeenCalledTimes(1);

		await clickElement(container.querySelector('[data-testid="accounts-create-new"]')!);
		expect(harness.bridge.accounts.createNew).toHaveBeenCalledTimes(1);

		await clickElement(container.querySelector('[data-testid="accounts-signout"]')!);
		await clickElement(window.document.body.querySelector('[data-testid="modal-dialog-ok"]')!);
		expect(harness.bridge.signout).toHaveBeenCalledWith(true);
	});

	it('handles privacy toggles, 1000ms follow-approval debounce, unmount flush, and keepCaption invalid warning', async () => {
		const harness = createAccountTestHarness({
			account: {
				isLocked: false,
				followApprovalLocalSeconds: null,
				followApprovalRemoteSeconds: null,
			},
		});

		await renderWithSettings(createElement(PakkiSettingsPrivacyPage, {}), harness);

		// Confirm requireSigninToViewContents when federation is active
		const requireSigninCb = findCheckboxByLabelText(container, pakkiI18n.ts._accountSettings.requireSigninToViewContents)!;
		await clickElement(requireSigninCb);
		await clickElement(window.document.body.querySelector('[data-testid="modal-dialog-ok"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update',
			params: expect.objectContaining({ requireSigninToViewContents: true }),
		});

		// Enable fake timers for 1000ms follow-approval debounce
		vi.useFakeTimers();

		// Switch local follow-approval mode to 'custom' (combobox index 0)
		await selectComboboxByIndex(0, pakkiI18n.ts._followApproval.custom, container);
		const modeCallCount = harness.apiCalls.length;

		const localBlock = container.querySelector('[data-pakki-follow-approval="followApprovalLocalSeconds"]')!;
		const periodInput = localBlock.querySelector('input[type="number"]') as HTMLInputElement;
		expect(periodInput).not.toBeNull();

		// Invalid value -> keeps warning caption via data-pakki-keep-caption="true" without scheduling invalid save
		await act(async () => {
			setNativeInputValue(periodInput, '0');
			await flushMicrotasks();
		});
		const keepWarning = localBlock.querySelector('[data-pakki-caption="true"] [data-pakki-keep-caption="true"]');
		expect(keepWarning).not.toBeNull();
		expect(keepWarning!.textContent).toBe(pakkiI18n.ts._followApproval.invalidPeriod);

		// Valid value -> debounced for 1000ms
		await act(async () => {
			setNativeInputValue(periodInput, '2');
			await flushMicrotasks();
		});
		await act(async () => {
			vi.advanceTimersByTime(999);
			await flushMicrotasks();
		});
		expect(harness.apiCalls.length).toBe(modeCallCount);

		await act(async () => {
			vi.advanceTimersByTime(1);
			await flushMicrotasks();
		});
		expect(harness.apiCalls[harness.apiCalls.length - 1]).toEqual({
			endpoint: 'i/update',
			params: { followApprovalLocalSeconds: 2 * 86400 },
		});

		// Unmount while debounced save is pending -> flushes immediately
		await act(async () => {
			setNativeInputValue(periodInput, '3');
			await flushMicrotasks();
		});
		const callsBeforeUnmount = harness.apiCalls.length;
		await act(async () => {
			root.unmount();
			await flushMicrotasks();
		});
		expect(harness.apiCalls.length).toBe(callsBeforeUnmount + 1);
		expect(harness.apiCalls[harness.apiCalls.length - 1]).toEqual({
			endpoint: 'i/update',
			params: { followApprovalLocalSeconds: 3 * 86400 },
		});
		vi.useRealTimers();
	});

	it('updates notification config, triggers test notification, and handles push notification states', async () => {
		const harness = createAccountTestHarness({
			pushStatus: {
				supported: true,
				permission: 'default',
				registered: false,
				sendReadMessage: false,
				endpoint: null,
			},
			requestHandler: async (endpoint) => {
				if (endpoint === 'users/lists/list') return [];
				if (endpoint === 'following/list') return [];
				return {};
			},
		});

		await renderWithSettings(createElement(PakkiSettingsNotificationsPage, {}), harness);

		// Expand first configurable notification folder and save
		const firstFolderHeader = container.querySelector('[data-testid="folder-header"]')!;
		await clickElement(firstFolderHeader);
		await selectComboboxByIndex(0, pakkiI18n.ts.none, container);
		const saveBtn = findButtonByText(container, pakkiI18n.ts.save)!;
		await clickElement(saveBtn);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update',
			params: {
				notificationRecieveConfig: {
					follow: { type: 'never' },
				},
			},
		});

		// Test notification
		await clickElement(container.querySelector('[data-testid="notifications-send-test"]')!);
		expect(harness.bridge.triggerTestNotification).toHaveBeenCalledTimes(1);

		// Unregistered -> subscribe -> registered -> updateSendReadMessage -> unsubscribe
		await clickElement(container.querySelector('[data-testid="push-subscribe-btn"]')!);
		expect(harness.bridge.pushNotification.subscribe).toHaveBeenCalledTimes(1);
		expect(container.querySelector('[data-pakki-push-state="registered"]')).not.toBeNull();

		const sendReadCb = findCheckboxByLabelText(container, pakkiI18n.ts.sendPushNotificationReadMessage)!;
		await clickElement(sendReadCb);
		expect(harness.bridge.pushNotification.updateSendReadMessage).toHaveBeenCalledWith(true);

		await clickElement(container.querySelector('[data-testid="push-unsubscribe-btn"]')!);
		expect(harness.bridge.pushNotification.unsubscribe).toHaveBeenCalledTimes(1);
		expect(container.querySelector('[data-pakki-push-state="unregistered"]')).not.toBeNull();

		// Denied & unsupported states (unmount/remount so mount effect re-fetches getStatus)
		await renderWithSettings(createElement('div'), harness);
		harness.setPushStatus({
			supported: true,
			permission: 'denied',
			registered: false,
			sendReadMessage: false,
			endpoint: null,
		});
		await renderWithSettings(createElement(PakkiSettingsNotificationsPage, {}), harness);
		expect(container.querySelector('[data-pakki-push-state="denied"]')).not.toBeNull();

		await renderWithSettings(createElement('div'), harness);
		harness.setPushStatus({
			supported: false,
			permission: 'unsupported',
			registered: false,
			sendReadMessage: false,
			endpoint: null,
		});
		await renderWithSettings(createElement(PakkiSettingsNotificationsPage, {}), harness);
		const unsupportedBtn = container.querySelector('[data-testid="push-unsupported-btn"]') as HTMLButtonElement;
		expect(unsupportedBtn.disabled).toBe(true);
	});

	it('updates email via authenticate, keeps verified email caption visible, and toggles email notification switches', async () => {
		const harness = createAccountTestHarness({
			account: {
				email: 'alice@example.com',
				emailVerified: true,
				receiveAnnouncementEmail: false,
				emailNotificationTypes: [],
			},
			requestHandler: async (endpoint, params) => {
				if (endpoint === 'i/update-email') {
					return { email: params.email, emailVerified: false };
				}
				return params;
			},
		});

		await renderWithSettings(createElement(PakkiSettingsEmailPage, {}), harness);

		// Verified email status has keepCaption attribute
		const verifiedCaption = container.querySelector('[data-pakki-caption="true"] [data-pakki-keep-caption="true"]');
		expect(verifiedCaption).not.toBeNull();
		expect(verifiedCaption!.textContent).toContain(pakkiI18n.ts.emailVerified);

		// Edit email and click manualSave Save button
		const emailInput = container.querySelector('input[type="email"]') as HTMLInputElement;
		await act(async () => {
			setNativeInputValue(emailInput, 'alice2@example.com');
			await flushMicrotasks();
		});
		const inlineSaveBtn = findButtonByText(container, pakkiI18n.ts.save)!;
		await clickElement(inlineSaveBtn);

		expect(harness.bridge.authenticate).toHaveBeenCalledTimes(1);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update-email',
			params: {
				email: 'alice2@example.com',
				password: 'pw-secret',
				token: '2fa-000',
			},
		});

		// Toggle announcement email & mention notification type
		const announceCb = findCheckboxByLabelText(container, pakkiI18n.ts.receiveAnnouncementFromInstance)!;
		await clickElement(announceCb);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update',
			params: { receiveAnnouncementEmail: true },
		});

		const mentionCb = findCheckboxByLabelText(container, pakkiI18n.ts._notification._types.mention)!;
		await clickElement(mentionCb);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update',
			params: { emailNotificationTypes: ['mention'] },
		});
	});

	it('validates password mismatch, loads signin history, completes TOTP wizard, and enforces strict 2-auth WebAuthn keys', async () => {
		const harness = createAccountTestHarness({
			webauthnSupported: true,
			account: {
				twoFactorEnabled: false,
				securityKeysList: [],
			},
			requestHandler: async (endpoint, params) => {
				if (endpoint === 'i/signin-history') {
					return [
						{ id: 's1', createdAt: '2026-01-01T00:00:00.000Z', ip: '203.0.113.10', headers: {}, success: true },
						{ id: 's2', createdAt: '2026-01-01T01:00:00.000Z', ip: '203.0.113.11', headers: {}, success: false },
					];
				}
				if (endpoint === 'i/2fa/register') {
					return {
						qr: 'otpauth://totp/Example:alice?secret=SECRET',
						url: 'otpauth://totp/Example:alice?secret=SECRET',
						secret: 'SECRET',
						label: 'alice',
						issuer: 'Example',
					};
				}
				if (endpoint === 'i/2fa/done') {
					return { backupCodes: ['CODE-1111', 'CODE-2222'] };
				}
				if (endpoint === 'i/2fa/register-key') {
					return { challenge: 'ch-1', rp: { name: 'Example' } };
				}
				if (endpoint === 'i/2fa/key-done') {
					return { id: 'key-1', name: String(params.name) };
				}
				return {};
			},
		});

		await renderWithSettings(createElement(PakkiSettingsSecurityPage, {}), harness);

		// Signin history rows
		const signinRows = container.querySelectorAll('[data-pakki-signin-id]');
		expect(signinRows.length).toBe(2);
		expect(signinRows[0]!.textContent).toContain('203.0.113.10');
		expect(signinRows[1]!.textContent).toContain('203.0.113.11');

		// Password mismatch keeps warning caption without authenticate
		const passwordInputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="password"]'));
		await act(async () => {
			setNativeInputValue(passwordInputs[0]!, 'pass-one');
			setNativeInputValue(passwordInputs[1]!, 'pass-two');
			await flushMicrotasks();
		});
		await clickElement(container.querySelector('[data-testid="security-change-password"]')!);
		expect(harness.bridge.authenticate).not.toHaveBeenCalled();
		expect(container.querySelector('[data-pakki-keep-caption="true"]')?.textContent).toBe(pakkiI18n.ts.retypedNotMatch);
		const mismatchAlertOk = window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		expect(mismatchAlertOk).not.toBeNull();
		await clickElement(mismatchAlertOk);

		// Matching password updates via i/change-password
		await act(async () => {
			setNativeInputValue(passwordInputs[1]!, 'pass-one');
			await flushMicrotasks();
		});
		await clickElement(container.querySelector('[data-testid="security-change-password"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/change-password',
			params: { newPassword: 'pass-one', currentPassword: 'pw-secret', token: '2fa-000' },
		});

		// TOTP 3-step setup flow
		vi.mocked(harness.bridge.renderQrCodeSvg).mockRejectedValueOnce(new Error('Module unavailable'));
		await clickElement(container.querySelector('[data-testid="2fa-register-totp"]')!);
		await clickElement(window.document.body.querySelector('[data-testid="2fa-retry-qr"]')!);
		expect(harness.bridge.renderQrCodeSvg).toHaveBeenCalledTimes(2);
		expect(harness.apiCalls.filter(call => call.endpoint === 'i/2fa/register')).toHaveLength(1);
		expect(window.document.body.querySelector('[data-pakki-2fa-qr="true"] svg')).not.toBeNull();

		await clickElement(window.document.body.querySelector('[data-testid="2fa-wizard-next-0"]')!);
		const totpInput = window.document.body.querySelector('input[autocomplete="one-time-code"]') as HTMLInputElement;
		await act(async () => {
			setNativeInputValue(totpInput, '123456');
			await flushMicrotasks();
		});
		await clickElement(window.document.body.querySelector('[data-testid="2fa-wizard-verify"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/2fa/done',
			params: { token: '123456' },
		});
		expect(window.document.body.querySelector('[data-pakki-2fa-step="2"]')?.textContent).toContain('CODE-1111');
		expect(harness.bridge.triggerConfetti).toHaveBeenCalled();
		await clickElement(window.document.body.querySelector('[data-testid="2fa-wizard-done"]')!);

		// Expand Security Key folder and test strict 2-auth WebAuthn registration
		const folderHeaders = Array.from(container.querySelectorAll('[data-testid="folder-header"]'));
		const keyFolder = folderHeaders.find((el) => el.textContent?.includes(pakkiI18n.ts.securityKeyAndPasskey))!;
		await clickElement(keyFolder);

		const authCountBeforeKey = vi.mocked(harness.bridge.authenticate).mock.calls.length;
		await clickElement(container.querySelector('[data-testid="2fa-register-key"]')!);
		const keyNameInput = window.document.body.querySelector('[role="dialog"] input') as HTMLInputElement;
		expect(keyNameInput).not.toBeNull();
		await act(async () => {
			setNativeInputValue(keyNameInput, 'YubiKey');
			await flushMicrotasks(12);
		});
		const keyOkButtons = Array.from(window.document.body.querySelectorAll('[data-testid="modal-dialog-ok"]')) as HTMLButtonElement[];
		const keyOkBtn = keyOkButtons[keyOkButtons.length - 1]!;
		expect(keyOkBtn.disabled).toBe(false);
		await clickElement(keyOkBtn);
		await act(async () => {
			await flushMicrotasks(20);
		});
		expect(harness.bridge.webauthn.startRegistration).toHaveBeenCalled();
		expect(vi.mocked(harness.bridge.authenticate).mock.calls.length).toBe(authCountBeforeKey + 2);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/2fa/key-done',
			params: expect.objectContaining({
				name: 'YubiKey',
				password: 'pw-secret',
				token: '2fa-000',
			}),
		});

		// Passwordless switch uses i/2fa/password-less
		const passwordLessCb = findCheckboxByLabelText(container, pakkiI18n.ts.passwordLessLogin)!;
		await clickElement(passwordLessCb);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/2fa/password-less',
			params: { value: true },
		});

		// Expand the new security key folder, rename, and remove key
		const yubiFolderHeader = Array.from(container.querySelectorAll('[data-testid="folder-header"]'))
			.find((el) => el.textContent?.includes('YubiKey'))!;
		await clickElement(yubiFolderHeader);

		await clickElement(container.querySelector('[data-testid="2fa-rename-key-key-1"]')!);
		const renameInputs = Array.from(window.document.body.querySelectorAll('[role="dialog"] input')) as HTMLInputElement[];
		const renameInput = renameInputs[renameInputs.length - 1]!;
		await act(async () => {
			setNativeInputValue(renameInput, 'YubiKey Pro');
			await flushMicrotasks(12);
		});
		const renameOkButtons = Array.from(window.document.body.querySelectorAll('[data-testid="modal-dialog-ok"]')) as HTMLButtonElement[];
		await clickElement(renameOkButtons[renameOkButtons.length - 1]!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/2fa/update-key',
			params: { credentialId: 'key-1', name: 'YubiKey Pro' },
		});

		await clickElement(container.querySelector('[data-testid="2fa-remove-key-key-1"]')!);
		const removeOkButtons = Array.from(window.document.body.querySelectorAll('[data-testid="modal-dialog-ok"]')) as HTMLButtonElement[];
		await clickElement(removeOkButtons[removeOkButtons.length - 1]!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/2fa/remove-key',
			params: { credentialId: 'key-1', password: 'pw-secret', token: '2fa-000' },
		});

		// Unregister TOTP after keys removed
		await clickElement(container.querySelector('[data-testid="2fa-unregister-totp"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/2fa/unregister',
			params: { password: 'pw-secret', token: '2fa-000' },
		});

		// Regenerate login token signs out cleanly
		await clickElement(container.querySelector('[data-testid="security-regenerate-token"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/regenerate-token',
			params: { password: 'pw-secret', token: '2fa-000' },
		});
		expect(harness.bridge.signout).toHaveBeenCalledWith(false);
	});

	it('validates muted words RegExp, saves muted words/instances, and unmutes/unblocks users', async () => {
		const harness = createAccountTestHarness({
			account: {
				mutedWords: [],
				hardMutedWords: [],
				mutedInstances: ['bad.example'],
			},
			requestHandler: async (endpoint, params) => {
				if (endpoint === 'mute/list') {
					return [{
						id: 'm1',
						createdAt: '2026-01-01T00:00:00.000Z',
						expiresAt: null,
						mutee: { id: 'um1', username: 'muted1', name: 'Muted One', host: null },
					}];
				}
				if (endpoint === 'renote-mute/list') {
					return [{
						id: 'rm1',
						createdAt: '2026-01-01T00:00:00.000Z',
						mutee: { id: 'urm1', username: 'renoted1', name: 'Renote One', host: null },
					}];
				}
				if (endpoint === 'blocking/list') {
					return [{
						id: 'b1',
						createdAt: '2026-01-01T00:00:00.000Z',
						blockee: { id: 'ub1', username: 'blocked1', name: 'Blocked One', host: null },
					}];
				}
				if (endpoint === 'i/update') return params;
				return {};
			},
		});

		await renderWithSettings(createElement(PakkiSettingsMuteBlockPage, {}), harness);

		// Invalid RegExp triggers alert and does NOT send i/update
		const softTextarea = container.querySelector('[data-pakki-mute-tab="words"] textarea') as HTMLTextAreaElement;
		await act(async () => {
			setNativeTextareaValue(softTextarea, '/[unclosed/');
			await flushMicrotasks();
		});
		await clickElement(container.querySelector('[data-testid="word-mute-soft-save"]')!);
		expect(harness.apiCalls.filter((c) => c.endpoint === 'i/update')).toHaveLength(0);
		const errorDialogOk = window.document.body.querySelector('[data-testid="modal-dialog-ok"]');
		expect(errorDialogOk).not.toBeNull();
		await clickElement(errorDialogOk!);

		// Valid regex & word group saves cleanly
		await act(async () => {
			setNativeTextareaValue(softTextarea, 'spam\n/foo.*/i\na b');
			await flushMicrotasks();
		});
		await clickElement(container.querySelector('[data-testid="word-mute-soft-save"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update',
			params: { mutedWords: [['spam'], '/foo.*/i', ['a', 'b']] },
		});

		// Switch to instances tab and save muted instances
		const instanceTab = findButtonByText(container, pakkiI18n.ts.instanceMute)!;
		await clickElement(instanceTab);
		const instTextarea = container.querySelector('[data-pakki-mute-tab="instances"] textarea') as HTMLTextAreaElement;
		await act(async () => {
			setNativeTextareaValue(instTextarea, 'bad.example\n  another.example  \n');
			await flushMicrotasks();
		});
		await clickElement(container.querySelector('[data-testid="instance-mute-save"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'i/update',
			params: { mutedInstances: ['bad.example', 'another.example'] },
		});

		// Muted users tab -> unmute
		await clickElement(findButtonByText(container, pakkiI18n.ts.mutedUsers)!);
		await clickElement(container.querySelector('[data-testid="mute-remove-um1"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'mute/delete',
			params: { userId: 'um1' },
		});
		expect(container.querySelector('[data-testid="mute-remove-um1"]')).toBeNull();

		// Renote muted users tab -> renote-mute/delete
		await clickElement(findButtonByText(container, `${pakkiI18n.ts.mutedUsers} (${pakkiI18n.ts.renote})`)!);
		await clickElement(container.querySelector('[data-testid="mute-remove-urm1"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'renote-mute/delete',
			params: { userId: 'urm1' },
		});

		// Blocked users tab -> blocking/delete
		await clickElement(findButtonByText(container, pakkiI18n.ts.blockedUsers)!);
		await clickElement(container.querySelector('[data-testid="mute-remove-ub1"]')!);
		expect(harness.apiCalls).toContainEqual({
			endpoint: 'blocking/delete',
			params: { userId: 'ub1' },
		});
	});
});
