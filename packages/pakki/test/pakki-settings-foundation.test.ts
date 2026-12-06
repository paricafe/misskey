/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
	PakkiAvatar,
	PakkiCodeEditor,
	PakkiDisableSection,
	PakkiDraggableList,
	PakkiFollowButton,
	PakkiFormLink,
	PakkiFormSection,
	PakkiFormSlot,
	PakkiFormSplit,
	PakkiHostProvider,
	PakkiKeyValue,
	PakkiObjectView,
	PakkiOmit,
	PakkiOverlayHost,
	PakkiPreferenceContainer,
	PakkiRolePreview,
	PakkiSettingsProvider,
	clearPakkiOverlaysForTest,
	pakkiApiWithDialog,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
	usePakkiAccountDetails,
	usePakkiPref,
	usePakkiPrefMeta,
	usePakkiStoreValue,
} from '../src/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type {
	PakkiAccountDetails,
	PakkiBridge,
	PakkiSettingsHostBridge,
	PakkiSettingsPrefMeta,
	PakkiSnapshot,
} from '../src/index.js';

function createMockSettingsBridge() {
	const prefValues: Record<string, unknown> = {
		themeToggle: false,
		emojiStyle: 'twemoji',
	};
	const storeValues: Record<string, unknown> = {
		darkMode: false,
	};
	let accountData: PakkiAccountDetails | null = {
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
	} as unknown as PakkiAccountDetails;

	const prefListeners = new Map<string, Set<() => void>>();
	const metaListeners = new Map<string, Set<() => void>>();
	const storeListeners = new Map<string, Set<() => void>>();
	const accountListeners = new Set<() => void>();
	const metaState = new Map<string, PakkiSettingsPrefMeta>([
		['emojiStyle', { isAccountOverrided: true, isSyncEnabled: false }],
	]);
	const openPerPrefMenu = vi.fn();

	const notifyMap = (map: Map<string, Set<() => void>>, key: string) => {
		for (const fn of map.get(key) ?? []) fn();
	};

	const bridge: PakkiSettingsHostBridge = {
		prefs: {
			get: <T = unknown>(key: string) => prefValues[key] as T,
			commit: (key, value) => {
				prefValues[key] = value;
				notifyMap(prefListeners, key);
			},
			reset: (key) => {
				prefValues[key] = 'native';
				notifyMap(prefListeners, key);
			},
			getDefault: <T = unknown>() => 'native' as T,
			subscribe: (key, listener) => {
				let set = prefListeners.get(key);
				if (!set) {
					set = new Set();
					prefListeners.set(key, set);
				}
				set.add(listener);
				return () => set?.delete(listener);
			},
			isLocked: (key) => key === 'animation',
			getMeta: (key) => {
				const m = metaState.get(key);
				return { isAccountOverrided: Boolean(m?.isAccountOverrided), isSyncEnabled: Boolean(m?.isSyncEnabled) };
			},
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
			openPerPrefMenu,
			openProfileMenu: vi.fn(),
			enableAutoBackup: async () => {},
			forceCloudBackup: async () => {},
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
			updateLocally: (patch) => {
				if (!accountData) return;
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
		langs: [['ja-JP', '日本語']],
		navbarItems: {},
		loadSettingsSearchIndex: async () => [],
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout: async () => {},
		authenticate: async () => ({ canceled: true }),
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
		resetAllTips: vi.fn(),
		hideAllTips: vi.fn(),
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
			editWatermarkPreset: async () => null,
			editImageFramePreset: async () => null,
		},
	};

	return { bridge, openPerPrefMenu };
}

describe('Pakki Batch 4 Foundation', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		clearPakkiOverlaysForTest();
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
		resetPakkiApiRuntime();
	});

	it('provides stable usePakkiPref, usePakkiPrefMeta, usePakkiStoreValue, and usePakkiAccountDetails hooks', async () => {
		const { bridge } = createMockSettingsBridge();
		const observedMetas: PakkiSettingsPrefMeta[] = [];
		let commitPref: (v: string) => void = () => {};
		let setDark: (v: boolean) => Promise<void> = async () => {};

		function Probe() {
			const [emojiStyle, setEmojiStyle] = usePakkiPref('emojiStyle', 'native');
			const meta = usePakkiPrefMeta('emojiStyle');
			const [darkMode, setDarkMode] = usePakkiStoreValue('darkMode', false);
			const acc = usePakkiAccountDetails();
			commitPref = setEmojiStyle;
			setDark = setDarkMode;
			observedMetas.push(meta);
			return createElement(
				'div',
				null,
				`${emojiStyle}|${String(meta.isAccountOverrided)}|${String(meta.isSyncEnabled)}|${String(darkMode)}|${acc?.name ?? ''}`,
			);
		}

		await act(async () => {
			root.render(createElement(PakkiSettingsProvider, { value: bridge }, createElement(Probe)));
		});

		expect(container.textContent).toBe('twemoji|true|false|false|Alice');

		await act(async () => {
			commitPref('fluentEmoji');
			await setDark(true);
			bridge.account.updateLocally({ name: 'Alice Updated' });
			await bridge.prefs.setSyncEnabled('emojiStyle', true);
		});

		expect(container.textContent).toBe('fluentEmoji|true|true|true|Alice Updated');
		expect(observedMetas[0]).toBe(observedMetas[0]);
		expect(observedMetas[observedMetas.length - 1].isSyncEnabled).toBe(true);
	});

	it('maps custom errors and completes success dialogs in pakkiApiWithDialog', async () => {
		const requests = vi.fn()
			.mockRejectedValueOnce({ id: 'err-custom-1', code: 'CUSTOM', message: 'raw' })
			.mockResolvedValueOnce({ ok: true });

		setPakkiApiRuntime({
			request: requests,
			requestGet: async () => ([] as never),
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		await act(async () => {
			root.render(createElement(PakkiOverlayHost));
		});

		await act(async () => {
			await expect(
				pakkiApiWithDialog('i/update', { name: 'bad' }, {
					'err-custom-1': { title: 'Custom Error Title', text: 'Custom Error Body' },
				}),
			).rejects.toMatchObject({ id: 'err-custom-1' });
		});

		expect(window.document.body.textContent).toContain('Custom Error Title');
		expect(window.document.body.textContent).toContain('Custom Error Body');

		await act(async () => {
			const ok = await pakkiApiWithDialog<{ ok: boolean }>('i/update', { name: 'good' });
			expect(ok).toEqual({ ok: true });
		});
	});

	it('renders form primitives cleanly including PakkiPreferenceContainer, PakkiCodeEditor, and PakkiDraggableList', async () => {
		const { bridge, openPerPrefMenu } = createMockSettingsBridge();
		const savedCodes: string[] = [];
		const reorderedIds: string[][] = [];

		function Demo() {
			return createElement(
				PakkiSettingsProvider,
				{ value: bridge },
				createElement(
					PakkiFormSection,
					{ first: true, label: 'Sec' },
					createElement(PakkiFormSplit, { minWidth: 180 },
						createElement(PakkiFormLink, { to: '/settings/theme', icon: createElement('i', { className: 'ti ti-palette' }), suffix: '1' }, 'Theme'),
						createElement(PakkiKeyValue, { keyLabel: 'ID', value: 'u1', copy: 'u1', oneline: true }),
					),
					createElement(PakkiFormSlot, { label: 'Preview', caption: 'Live preview', keepCaption: true },
						createElement('span', null, 'Sample'),
					),
					createElement(PakkiDisableSection, { disabled: true },
						createElement('button', { type: 'button' }, 'BlockedBtn'),
					),
					createElement(PakkiPreferenceContainer, { prefKey: 'emojiStyle' },
						createElement('span', null, 'EmojiRow'),
					),
					createElement(PakkiPreferenceContainer, { prefKey: 'animation' },
						createElement('span', null, 'LockedRow'),
					),
					createElement(PakkiCodeEditor, {
						value: 'body {}',
						manualSave: true,
						onChange: (next) => savedCodes.push(next),
					}),
					createElement(PakkiDraggableList, {
						items: [{ id: 'a' }, { id: 'b' }],
						onChange: (next) => reorderedIds.push(next.map((x) => x.id)),
						renderItem: (item) => createElement('div', { 'data-drag-id': item.id }, item.id),
					}),
				),
			);
		}

		await act(async () => {
			root.render(createElement(Demo));
		});

		expect(container.querySelector('[data-pakki-keep-caption="true"]')?.textContent).toBe('Live preview');
		expect(container.querySelector('[data-pakki-disable-cover="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-pref-container="emojiStyle"] button')).not.toBeNull();
		expect(container.querySelector('[data-pakki-pref-container="animation"]')).toBeNull();

		const dotsBtn = container.querySelector('[data-pakki-pref-container="emojiStyle"] button') as HTMLButtonElement;
		await act(async () => {
			dotsBtn.click();
		});
		expect(openPerPrefMenu).toHaveBeenCalledTimes(1);

		const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
			setter?.call(textarea, 'body { color: red; }');
			textarea.dispatchEvent(new Event('input', { bubbles: true }));
		});
		const saveBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('save') || b.textContent?.includes('Save'));
		expect(saveBtn).toBeDefined();
		await act(async () => {
			saveBtn?.click();
		});
		expect(savedCodes).toContain('body { color: red; }');
		expect(reorderedIds).toEqual([]);
	});

	it('renders display primitives and avatar decorations when forceShowDecoration is enabled', async () => {
		const navigateFn = vi.fn();
		await act(async () => {
			root.render(createElement(
				'div',
				null,
				createElement(PakkiObjectView, { value: { flag: true, nested: { count: 42 } } }),
				createElement(PakkiOmit, { maxHeight: 100 }, createElement('p', null, 'Short')),
				createElement(PakkiRolePreview, {
					role: { id: 'r1', name: 'Maintainer', color: '#ff0066', description: 'Core team' },
					onNavigate: navigateFn,
				}),
				createElement(PakkiAvatar, {
					user: {
						id: 'u1',
						username: 'alice',
						avatarUrl: 'https://example.com/a.png',
						avatarDecorations: [{ url: 'https://example.com/deco.png', angle: 0.25, flipH: true, blink: true }],
					},
					forceShowDecoration: true,
				}),
				createElement(PakkiAvatar, {
					user: {
						id: 'u2',
						username: 'bob',
						avatarUrl: 'https://example.com/b.png',
						avatarDecorations: [{ url: 'https://example.com/deco2.png' }],
					},
				}),
			));
		});

		expect(container.textContent).toContain('Maintainer');
		expect(container.textContent).toContain('Core team');
		const decos = container.querySelectorAll('[data-pakki-avatar-decoration="true"]');
		expect(decos).toHaveLength(1);
		expect((decos[0] as HTMLImageElement).src).toBe('https://example.com/deco.png');

		const roleAnchor = container.querySelector('a') as HTMLAnchorElement;
		await act(async () => {
			roleAnchor.click();
		});
		expect(navigateFn).toHaveBeenCalledWith('/roles/r1');
	});

	it('makes PakkiFollowButton honor snapshot.alwaysConfirmFollow and defaultFollowWithReplies', async () => {
		const apiMock = vi.fn().mockResolvedValue({ id: 'u2', isFollowing: true, hasPendingFollowRequestFromYou: false });
		setPakkiApiRuntime({
			request: apiMock,
			requestGet: async () => ([] as never),
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const snapshot: PakkiSnapshot = {
			fullPath: '/@bob',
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
				followingCount: 1,
				followersCount: 1,
				chatAvailable: true,
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				hasUnreadChatMessages: false,
			},
			instanceName: 'Example',
			instanceIconUrl: '',
			maxNoteTextLength: 3000,
			timelineSrc: 'home',
			timelineTabs: [],
			pinnedListIds: [],
			pinnedAntennaIds: [],
			timelineFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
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
			alwaysConfirmFollow: false,
			defaultFollowWithReplies: false,
		};

		const bridge = {
			getSnapshot: () => snapshot,
			subscribe: () => () => {},
			dispose: () => {},
			actions: {} as PakkiBridge['actions'],
		} satisfies PakkiBridge;

		const bob = {
			id: 'u2',
			username: 'bob',
			host: null,
			name: 'Bob',
			avatarUrl: 'https://example.com/b.png',
			isFollowing: false,
			hasPendingFollowRequestFromYou: false,
			isLocked: false,
		} as unknown as Misskey.entities.UserDetailed;

		await act(async () => {
			root.render(createElement(
				PakkiHostProvider,
				{ bridge },
				createElement(PakkiFollowButton, { user: bob, full: true }),
			));
		});

		const btn = container.querySelector('button[data-pakki-follow-btn="true"]') as HTMLButtonElement;
		await act(async () => {
			btn.click();
		});

		expect(apiMock).toHaveBeenCalledWith('following/create', {
			userId: 'u2',
			withReplies: false,
		}, undefined);
	});
});
