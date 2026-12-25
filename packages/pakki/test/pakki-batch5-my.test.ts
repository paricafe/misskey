/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { Fragment, act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore, markPakkiNoteDeleted } from '../src/core/entity-store.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { pakkiI18n, setPakkiI18n } from '../src/core/runtime.js';
import { PakkiSettingsProvider } from '../src/core/settings-context.js';
import { resetPakkiDriveLaunchersForTest } from '../src/drive/drive-launchers.js';
import { PakkiMfmProvider } from '../src/mfm/mfm-context.js';
import { PakkiNoteProvider } from '../src/note/note-context.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import {
	PakkiAntennaEditor,
	PakkiAntennaEditorDialog,
	PakkiAntennaEditorPage,
	PakkiClipPage,
	PakkiClipPreview,
	PakkiDriveFilePage,
	PakkiDrivePage,
	PakkiFavoritesPage,
	PakkiFollowRequestsPage,
	PakkiMyAntennasPage,
	PakkiMyClipsPage,
	PakkiMyListPage,
	PakkiMyListsPage,
	PakkiPublicListPage,
} from '../src/pages/my/index.js';
import { resetPakkiInstanceMetaCache } from '../src/pages/shared/use-pakki-instance-meta.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiNoteContextValue } from '../src/note/note-context.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiGlobalEventMap, PakkiSnapshot } from '../src/core/types.js';
import type { PakkiAccountDetails, PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';
import type { ReactElement } from 'react';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

async function flushMicrotasks(rounds = 6): Promise<void> {
	for (let i = 0; i < rounds; i++) {
		await act(async () => {
			await Promise.resolve();
		});
	}
	await act(async () => {
		await new Promise((resolve) => window.setTimeout(resolve, 0));
	});
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	const proto = el instanceof window.HTMLTextAreaElement
		? window.HTMLTextAreaElement.prototype
		: window.HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
	act(() => {
		setter.call(el, value);
		el.dispatchEvent(new window.Event('input', { bubbles: true }));
		el.dispatchEvent(new window.Event('change', { bubbles: true }));
	});
}

function findButtonByText(root: ParentNode, text: string): HTMLButtonElement {
	const btn = Array.from(root.querySelectorAll('button')).find((b) =>
		b.textContent?.includes(text)
		|| b.getAttribute('aria-label') === text
		|| b.getAttribute('title') === text,
	);
	if (!btn) {
		throw new Error(`Button containing "${text}" not found`);
	}
	return btn;
}

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/my/favorites',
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

function createHostBridge(
	snapshotOverrides: Partial<PakkiSnapshot> = {},
	actionOverrides: Partial<PakkiBridgeActions> = {},
) {
	const snapshot = makeSnapshot(snapshotOverrides);
	const navigate = vi.fn();
	const goBack = vi.fn();
	const setPageMetadata = vi.fn();
	const invalidateCache = vi.fn();
	const openEmbedCode = vi.fn(async () => {});
	const openCompose = vi.fn(async () => {});
	const openPleaseLogin = vi.fn(async () => false);
	const togglePinnedList = vi.fn();
	const globalListeners = new Map<keyof PakkiGlobalEventMap, Set<(payload: unknown) => void>>();

	const subscribeGlobalEvent = vi.fn(<K extends keyof PakkiGlobalEventMap>(
		event: K,
		listener: (payload: PakkiGlobalEventMap[K]) => void,
	) => {
		let set = globalListeners.get(event);
		if (!set) {
			set = new Set();
			globalListeners.set(event, set);
		}
		const wrapped = listener as (payload: unknown) => void;
		set.add(wrapped);
		return () => {
			set?.delete(wrapped);
		};
	});

	const emitGlobalEvent = <K extends keyof PakkiGlobalEventMap>(event: K, payload: PakkiGlobalEventMap[K]) => {
		for (const listener of globalListeners.get(event) ?? []) {
			listener(payload);
		}
	};

	const actions = {
		navigate,
		goBack,
		setPageMetadata,
		invalidateCache,
		openEmbedCode,
		openCompose,
		openPleaseLogin,
		togglePinnedList,
		subscribeGlobalEvent,
		openSignin: vi.fn(async () => {}),
		...actionOverrides,
	} as unknown as PakkiBridgeActions;

	const bridge: PakkiBridge = {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		actions,
		dispose: () => {},
	};

	return {
		bridge,
		navigate,
		goBack,
		setPageMetadata,
		invalidateCache,
		openEmbedCode,
		openCompose,
		togglePinnedList,
		emitGlobalEvent,
	};
}

function createSettingsBridge(
	accountOverrides: Partial<PakkiAccountDetails> = {},
	overrides: Partial<PakkiSettingsHostBridge> = {},
): PakkiSettingsHostBridge {
	const storeValues = new Map<string, unknown>();
	const storeListeners = new Map<string, Set<() => void>>();

	const account: PakkiAccountDetails = {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		avatarUrl: TINY_IMG,
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'online',
		isBot: false,
		isCat: false,
		isLocked: false,
		followingCount: 5,
		followersCount: 10,
		notesCount: 12,
		mutedWords: [],
		hardMutedWords: [],
		policies: {
			userEachUserListsLimit: 50,
			noteEachClipsLimit: 200,
			userListLimit: 10,
			clipLimit: 20,
			antennaLimit: 5,
			antennaNotesLimit: 50,
		},
		...accountOverrides,
	} as unknown as PakkiAccountDetails;

	return {
		prefs: {
			get: () => undefined as never,
			commit: vi.fn(),
			reset: vi.fn(),
			getDefault: () => undefined as never,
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
		store: {
			get: <K extends keyof Record<string, unknown>>(key: K) => storeValues.get(String(key)) as never,
			set: vi.fn(async (key: string, val: unknown) => {
				storeValues.set(key, val);
				for (const listener of storeListeners.get(key) ?? []) {
					listener();
				}
			}) as unknown as PakkiSettingsHostBridge['store']['set'],
			subscribe: (key: string, listener: () => void) => {
				let set = storeListeners.get(key);
				if (!set) {
					set = new Set();
					storeListeners.set(key, set);
				}
				set.add(listener);
				return () => {
					set?.delete(listener);
				};
			},
		},
		account: {
			get: () => account,
			subscribe: () => () => {},
			updateLocally: vi.fn(),
			replaceLocally: vi.fn(),
		},
		instanceInfo: {
			name: 'Example',
			hostname: 'example.com',
			port: '',
			enableEmail: false,
			enableUrlPreview: true,
			federation: 'all',
			swPublickey: null,
		},
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['en-US', 'English']],
		loadSettingsSearchIndex: vi.fn(async () => []),
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout: vi.fn(async () => {}),
		authenticate: vi.fn(async () => ({ canceled: true as const })),
		cropImageFile: vi.fn(async (file) => file),
		renderQrCodeSvg: vi.fn(async () => '<svg xmlns="http://www.w3.org/2000/svg"/>'),
		webauthn: {
			isSupported: () => false,
			startRegistration: vi.fn(async () => ({})),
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
			listStored: vi.fn(async () => []),
			switchAccount: vi.fn(async () => {}),
			removeAccount: vi.fn(async () => {}),
			addExisting: vi.fn(async () => {}),
			createNew: vi.fn(async () => {}),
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
		...overrides,
	};
}

function makeUser(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: TINY_IMG,
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		isLocked: false,
		onlineStatus: 'online',
		emojis: {},
		followersCount: 10,
		followingCount: 5,
		notesCount: 12,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		...overrides,
	} as unknown as Misskey.entities.UserDetailed;
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'note-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		text: 'Favorite note body',
		cw: null,
		userId: 'u1',
		user: makeUser(),
		visibility: 'public',
		localOnly: false,
		renoteCount: 0,
		repliesCount: 0,
		reactions: {},
		reactionEmojis: {},
		emojis: {},
		files: [],
		tags: [],
		...overrides,
	} as unknown as Misskey.entities.Note;
}

function makeDriveFile(overrides: Partial<Misskey.entities.DriveFile> = {}): Misskey.entities.DriveFile {
	return {
		id: 'file-1',
		createdAt: '2026-01-02T03:04:05.000Z',
		name: 'photo.png',
		type: 'image/png',
		md5: 'abcd',
		size: 2048,
		isSensitive: false,
		blurhash: null,
		properties: { width: 640, height: 480 },
		url: TINY_IMG,
		thumbnailUrl: TINY_IMG,
		comment: 'Beach sunset',
		folderId: 'folder-1',
		folder: { id: 'folder-1', createdAt: '2026-01-01T00:00:00.000Z', name: 'Photos', parentId: null },
		userId: 'u1',
		...overrides,
	} as unknown as Misskey.entities.DriveFile;
}

function makeClip(overrides: Partial<Misskey.entities.Clip> = {}): Misskey.entities.Clip {
	return {
		id: 'clip-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		lastClippedAt: '2026-02-01T00:00:00.000Z',
		userId: 'u1',
		user: makeUser(),
		name: 'Bookmarks',
		description: 'Useful posts',
		isPublic: true,
		favoritedCount: 3,
		isFavorited: false,
		notesCount: 2,
		...overrides,
	} as unknown as Misskey.entities.Clip;
}

function makeAntenna(overrides: Partial<Misskey.entities.Antenna> = {}): Misskey.entities.Antenna {
	return {
		id: 'ant-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		name: 'TypeScript',
		keywords: [['ts', 'react']],
		excludeKeywords: [['spam']],
		src: 'all',
		userListId: null,
		users: ['@alice'],
		caseSensitive: false,
		localOnly: false,
		withFile: false,
		withReplies: false,
		excludeBots: true,
		excludeNotesInSensitiveChannel: false,
		hasUnreadNote: false,
		notify: false,
		isActive: true,
		...overrides,
	} as unknown as Misskey.entities.Antenna;
}

function installApiMock(
	handler: (endpoint: string, params?: Record<string, unknown>) => unknown | Promise<unknown>,
) {
	const calls = vi.fn((_endpoint: string, _params?: Record<string, unknown>) => {});
	const request = async (endpoint: string, params?: Record<string, unknown>) => {
		calls(endpoint, params);
		return handler(endpoint, params);
	};
	const runtime: PakkiApiRuntime = {
		request: request as unknown as PakkiApiRuntime['request'],
		requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
		connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		subscribeNote: () => () => {},
	};
	setPakkiApiRuntime(runtime);
	return calls;
}

function mountPage(
	element: ReactElement,
	options: {
		bridge?: PakkiBridge;
		settingsBridge?: PakkiSettingsHostBridge;
		noteContext?: PakkiNoteContextValue;
	} = {},
): HTMLDivElement {
	const { bridge } = options.bridge ? { bridge: options.bridge } : createHostBridge();
	const settingsBridge = options.settingsBridge ?? createSettingsBridge();
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);

	const inner = options.noteContext
		? createElement(PakkiNoteProvider, { value: options.noteContext }, element)
		: element;

	act(() => {
		root.render(
			createElement(
				PakkiHostProvider,
				{ bridge },
				createElement(
					PakkiSettingsProvider,
					{
						value: settingsBridge,
						children: createElement(
							PakkiMfmProvider,
							{ value: { localHost: 'example.com' } },
							createElement(Fragment, null, inner, createElement(PakkiOverlayHost)),
						),
					},
				),
			),
		);
	});

	roots.push(root);
	containers.push(el);
	return el;
}

describe('Pakki Batch 5.1 personal assets & feeds pages', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		clearPakkiOverlaysForTest();
		resetPakkiDriveLaunchersForTest();
		clearPakkiEntityStore();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		window.localStorage.clear();
		window.history.replaceState(null, '', '/');
	});

	afterEach(() => {
		while (roots.length > 0) {
			const root = roots.pop();
			act(() => {
				root?.unmount();
			});
		}
		while (containers.length > 0) {
			containers.pop()?.remove();
		}
		clearPakkiOverlaysForTest();
		resetPakkiDriveLaunchersForTest();
		clearPakkiEntityStore();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		vi.restoreAllMocks();
	});

	it('renders PakkiFavoritesPage and removes items when noteDeleted fires', async () => {
		const host = createHostBridge();
		const api = installApiMock(async (endpoint) => {
			if (endpoint === 'i/favorites') {
				return [
					{ id: 'fav-1', createdAt: '2026-01-01T00:00:00.000Z', noteId: 'n1', note: makeNote({ id: 'n1', text: 'Saved note A' }) },
					{ id: 'fav-2', createdAt: '2026-01-01T00:00:00.000Z', noteId: 'n2', note: makeNote({ id: 'n2', text: 'Saved note B' }) },
				];
			}
			return {};
		});

		const el = mountPage(createElement(PakkiFavoritesPage, {}), { bridge: host.bridge });
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('i/favorites', { limit: 10 });
		expect(el.textContent).toContain('Saved note A');
		expect(el.textContent).toContain('Saved note B');

		act(() => {
			markPakkiNoteDeleted('n1');
			host.emitGlobalEvent('noteDeleted', 'n2');
		});
		await flushMicrotasks();

		expect(el.textContent).not.toContain('Saved note A');
		expect(el.textContent).not.toContain('Saved note B');
		expect(el.querySelector('[data-pakki-my-page="favorites"]')).not.toBeNull();
	});

	it('passes initialFolderId to PakkiDrivePage and updates metadata on folder load', async () => {
		const host = createHostBridge();
		const api = installApiMock(async (endpoint) => {
			if (endpoint === 'drive/folders/show') {
				return { id: 'folder-1', createdAt: '2026-01-01T00:00:00.000Z', name: 'Photos', parentId: null, parent: null };
			}
			if (endpoint === 'drive/folders' || endpoint === 'drive/files') return [];
			return {};
		});

		const el = mountPage(createElement(PakkiDrivePage, { initialFolderId: 'folder-1' }), { bridge: host.bridge });
		await flushMicrotasks();

		expect(el.querySelector('[data-pakki-my-page="drive"]')).not.toBeNull();
		expect(api).toHaveBeenCalledWith('drive/folders/show', { folderId: 'folder-1' });
		expect(host.setPageMetadata).toHaveBeenCalledWith(expect.objectContaining({ title: 'Photos', icon: 'ti ti-cloud' }));
	});

	it('handles PakkiDriveFilePage actions, attached notes tab, and file deletion', async () => {
		const host = createHostBridge();
		let file = makeDriveFile();
		const api = installApiMock(async (endpoint, params) => {
			if (endpoint === 'drive/files/show') return file;
			if (endpoint === 'drive/files/update') {
				file = { ...file, ...(params as Partial<Misskey.entities.DriveFile>) };
				return file;
			}
			if (endpoint === 'drive/files/attached-notes') {
				return [makeNote({ id: 'n-attached', text: 'Attached to photo' })];
			}
			if (endpoint === 'drive/files/delete') return {};
			return {};
		});

		const el = mountPage(createElement(PakkiDriveFilePage, { fileId: 'file-1' }), { bridge: host.bridge });
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('drive/files/show', { fileId: 'file-1' });
		expect(el.textContent).toContain('photo.png');
		expect(el.textContent).toContain('image/png');

		const renameBtn = el.querySelector(`button[aria-label="${pakkiI18n.ts.renameFile}"]`) as HTMLButtonElement;
		act(() => {
			renameBtn.click();
		});
		await flushMicrotasks();
		const renameInput = window.document.body.querySelector('input[type="text"]') as HTMLInputElement;
		setInputValue(renameInput, 'renamed.png');
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('drive/files/update', { fileId: 'file-1', name: 'renamed.png' });

		const sensitiveBtn = el.querySelector(`button[aria-label="${pakkiI18n.ts.markAsSensitive}"]`) as HTMLButtonElement;
		act(() => {
			sensitiveBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('drive/files/update', { fileId: 'file-1', isSensitive: true });

		const notesTab = findButtonByText(el, pakkiI18n.ts._fileViewer.attachedNotes);
		act(() => {
			notesTab.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('drive/files/attached-notes', { fileId: 'file-1', limit: 10 });
		expect(el.textContent).toContain('Attached to photo');

		const infoTab = findButtonByText(el, pakkiI18n.ts.info);
		act(() => {
			infoTab.click();
		});
		await flushMicrotasks();

		const deleteBtn = el.querySelector(`button[aria-label="${pakkiI18n.ts.delete}"]`) as HTMLButtonElement;
		act(() => {
			deleteBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('drive/files/delete', { fileId: 'file-1' });
		expect(host.navigate).toHaveBeenCalledWith('/my/drive', { mode: 'replace' });
	});

	it('manages PakkiFollowRequestsPage received accept/reject and sent cancel flows', async () => {
		const host = createHostBridge();
		const settings = createSettingsBridge({ isLocked: true });
		const requester = makeUser({ id: 'u2', username: 'bob', name: 'Bob' });
		const target = makeUser({ id: 'u3', username: 'carol', name: 'Carol' });
		let receivedRequests = [
			{ id: 'req-1', follower: requester, followee: makeUser() },
			{ id: 'req-2', follower: makeUser({ id: 'u4', username: 'dave', name: 'Dave' }), followee: makeUser() },
		];
		let sentRequests = [{ id: 'sent-1', follower: makeUser(), followee: target }];
		const api = installApiMock(async (endpoint, params) => {
			if (endpoint === 'following/requests/list') return receivedRequests;
			if (endpoint === 'following/requests/sent') return sentRequests;
			if (endpoint === 'following/requests/accept' || endpoint === 'following/requests/reject') {
				receivedRequests = receivedRequests.filter((r) => r.follower.id !== params?.userId);
				return {};
			}
			if (endpoint === 'following/requests/cancel') {
				sentRequests = sentRequests.filter((r) => r.followee.id !== params?.userId);
				return {};
			}
			return {};
		});

		const el = mountPage(createElement(PakkiFollowRequestsPage, {}), {
			bridge: host.bridge,
			settingsBridge: settings,
		});
		await flushMicrotasks();

		const rootEl = el.querySelector('[data-pakki-my-page="follow-requests"]')!;
		expect(rootEl.getAttribute('data-pakki-follow-requests-tab')).toBe('received');
		expect(api).toHaveBeenCalledWith('following/requests/list', { limit: 10 });

		const firstAccept = el.querySelector('[data-pakki-follow-request="req-1"] button') as HTMLButtonElement;
		act(() => {
			firstAccept.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('following/requests/accept', { userId: 'u2' });
		expect(el.querySelector('[data-pakki-follow-request="req-1"]')).toBeNull();

		const req2Row = el.querySelector('[data-pakki-follow-request="req-2"]')!;
		const rejectBtn = findButtonByText(req2Row, pakkiI18n.ts.reject);
		act(() => {
			rejectBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('following/requests/reject', { userId: 'u4' });

		const sentTab = findButtonByText(el, pakkiI18n.ts._followRequest.sent);
		act(() => {
			sentTab.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('following/requests/sent', { limit: 10 });

		const cancelBtn = el.querySelector('[data-pakki-follow-request="sent-1"] button') as HTMLButtonElement;
		act(() => {
			cancelBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('following/requests/cancel', { userId: 'u3' });
	});

	it('creates, pins, and deletes lists in PakkiMyListsPage', async () => {
		const host = createHostBridge();
		const list1: Misskey.entities.UserList = {
			id: 'list-1',
			createdAt: '2026-01-01T00:00:00.000Z',
			name: 'Core Team',
			userIds: ['u1', 'u2'],
			isPublic: true,
		};
		const createdList: Misskey.entities.UserList = {
			id: 'list-2',
			createdAt: '2026-01-02T00:00:00.000Z',
			name: 'Friends',
			userIds: [],
			isPublic: false,
		};
		let lists: Misskey.entities.UserList[] = [list1];
		const api = installApiMock(async (endpoint) => {
			if (endpoint === 'users/lists/list') return lists;
			if (endpoint === 'users/lists/create') {
				lists = [...lists, createdList];
				return createdList;
			}
			if (endpoint === 'users/lists/delete') {
				lists = lists.filter((item) => item.id !== 'list-2');
				return {};
			}
			if (endpoint === 'users/show') return [makeUser(), makeUser({ id: 'u2', username: 'bob', name: 'Bob' })];
			return {};
		});

		const el = mountPage(createElement(PakkiMyListsPage, {}), { bridge: host.bridge });
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('users/lists/list', {});
		expect(el.querySelector('[data-pakki-my-list-card="list-1"] a[href="/my/lists/list-1"]')).not.toBeNull();
		expect(el.textContent).toContain('Core Team');

		const createBtn = findButtonByText(el, pakkiI18n.ts.createList);
		act(() => {
			createBtn.click();
		});
		await flushMicrotasks();
		setInputValue(window.document.body.querySelector('input[type="text"]') as HTMLInputElement, 'Friends');
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/create', { name: 'Friends' });
		expect(host.invalidateCache).toHaveBeenCalledWith('userLists');
		expect(el.querySelector('[data-pakki-my-list-card="list-2"]')).not.toBeNull();

		const pinBtn = el.querySelector(`[data-pakki-my-list-card="list-1"] button[aria-label="${pakkiI18n.ts.timeline}"]`) as HTMLButtonElement;
		act(() => {
			pinBtn.click();
		});
		expect(host.togglePinnedList).toHaveBeenCalledWith('list-1');

		const deleteBtn = el.querySelector(`[data-pakki-my-list-card="list-2"] button[aria-label="${pakkiI18n.ts.delete}"]`) as HTMLButtonElement;
		act(() => {
			deleteBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/delete', { listId: 'list-2' });
		expect(el.querySelector('[data-pakki-my-list-card="list-2"]')).toBeNull();
	});

	it('updates settings, memberships, and deletes list in PakkiMyListPage', async () => {
		const bob = makeUser({ id: 'u2', username: 'bob', name: 'Bob' });
		const carol = makeUser({ id: 'u3', username: 'carol', name: 'Carol' });
		const pickUserWithOptions = vi.fn(async () => carol);
		const host = createHostBridge({}, { pickUserWithOptions });
		let memberships = [{ id: 'mem-1', createdAt: '2026-01-01T00:00:00.000Z', userId: 'u2', user: bob, withReplies: false }];
		const api = installApiMock(async (endpoint) => {
			if (endpoint === 'users/lists/show') {
				return { id: 'list-1', createdAt: '2026-01-01T00:00:00.000Z', name: 'Core Team', userIds: ['u2'], isPublic: false };
			}
			if (endpoint === 'users/lists/get-memberships') return memberships;
			if (endpoint === 'users/lists/push') {
				memberships = [...memberships, { id: 'mem-2', createdAt: '2026-01-02T00:00:00.000Z', userId: 'u3', user: carol, withReplies: false }];
				return {};
			}
			return {};
		});

		const el = mountPage(createElement(PakkiMyListPage, { listId: 'list-1' }), { bridge: host.bridge });
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('users/lists/show', { listId: 'list-1' });
		expect(api).toHaveBeenCalledWith('users/lists/get-memberships', { listId: 'list-1', limit: 30 });

		const settingsToggle = findButtonByText(el, pakkiI18n.ts.settings);
		act(() => {
			settingsToggle.click();
		});
		await flushMicrotasks();
		setInputValue(el.querySelector(`input[aria-label="${pakkiI18n.ts.name}"]`) as HTMLInputElement, 'Core Updated');
		const saveBtn = findButtonByText(el, pakkiI18n.ts.save);
		act(() => {
			saveBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/update', { listId: 'list-1', name: 'Core Updated', isPublic: false });

		const addUserBtn = findButtonByText(el, pakkiI18n.ts.addUser);
		act(() => {
			addUserBtn.click();
		});
		await flushMicrotasks();
		expect(pickUserWithOptions).toHaveBeenCalledWith({ includeSelf: true });
		expect(api).toHaveBeenCalledWith('users/lists/push', { listId: 'list-1', userId: 'u3' });
		expect(host.invalidateCache).toHaveBeenCalledWith('userLists');

		const optionsBtn = el.querySelector(`[data-pakki-list-member="u2"] button[aria-label="${pakkiI18n.ts.options}"]`) as HTMLButtonElement;
		act(() => {
			optionsBtn.click();
		});
		await flushMicrotasks();
		const repliesMenuBtn = findButtonByText(window.document.body, pakkiI18n.ts.showRepliesToOthersInTimeline);
		act(() => {
			repliesMenuBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/update-membership', { listId: 'list-1', userId: 'u2', withReplies: true });

		const removeMemberBtn = el.querySelector(`[data-pakki-list-member="u2"] button[aria-label="${pakkiI18n.ts.remove}"]`) as HTMLButtonElement;
		act(() => {
			removeMemberBtn.click();
		});
		await flushMicrotasks();
		const removeConfirmItem = Array.from(window.document.body.querySelectorAll('button')).find(
			(b) => b !== removeMemberBtn && b.textContent?.includes(pakkiI18n.ts.remove),
		)!;
		act(() => {
			removeConfirmItem.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/pull', { listId: 'list-1', userId: 'u2' });

		const deleteListBtn = findButtonByText(el, pakkiI18n.ts.delete);
		act(() => {
			deleteListBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/delete', { listId: 'list-1' });
		expect(host.navigate).toHaveBeenCalledWith('/my/lists');
	});

	it('supports like, import, and auth-gated timeline in PakkiPublicListPage', async () => {
		const signedInHost = createHostBridge();
		const api = installApiMock(async (endpoint) => {
			if (endpoint === 'users/lists/show') {
				return {
					id: 'pub-1',
					createdAt: '2026-01-01T00:00:00.000Z',
					name: 'Curated Feeds',
					userIds: ['u1'],
					isPublic: true,
					isLiked: false,
					likedCount: 4,
				};
			}
			if (endpoint === 'users/show') return [makeUser()];
			if (endpoint === 'notes/user-list-timeline') return [makeNote({ id: 'n-list', text: 'List note item' })];
			if (endpoint === 'users/lists/create-from-public') return { id: 'imported-1', name: 'Imported Copy' };
			return {};
		});

		const el = mountPage(createElement(PakkiPublicListPage, { listId: 'pub-1' }), { bridge: signedInHost.bridge });
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('users/lists/show', { listId: 'pub-1', forPublic: true });
		expect(api).toHaveBeenCalledWith('notes/user-list-timeline', expect.objectContaining({ listId: 'pub-1' }));
		expect(el.textContent).toContain('List note item');

		const likeBtn = el.querySelector(`button[aria-label="${pakkiI18n.ts.like}"]`) as HTMLButtonElement;
		act(() => {
			likeBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/favorite', { listId: 'pub-1' });

		const importBtn = findButtonByText(el, pakkiI18n.ts.import);
		act(() => {
			importBtn.click();
		});
		await flushMicrotasks();
		setInputValue(window.document.body.querySelector('input[type="text"]') as HTMLInputElement, 'My Copy');
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/create-from-public', { listId: 'pub-1', name: 'My Copy' });
		expect(signedInHost.invalidateCache).toHaveBeenCalledWith('userLists');

		const guestHost = createHostBridge({ user: null });
		api.mockClear();
		mountPage(createElement(PakkiPublicListPage, { listId: 'pub-1' }), { bridge: guestHost.bridge });
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('users/lists/show', { listId: 'pub-1', forPublic: true });
		expect(api).not.toHaveBeenCalledWith('notes/user-list-timeline', expect.anything());
	});

	it('renders PakkiMyClipsPage tabs and creates clips via PakkiClipFormDialog', async () => {
		const host = createHostBridge();
		const myClip = makeClip({ id: 'clip-1', name: 'My Clip' });
		const favClip = makeClip({ id: 'clip-2', name: 'Fav Clip', userId: 'u2' });
		const createdClip = makeClip({ id: 'clip-3', name: 'New Reading' });
		let myClips = [myClip];
		const api = installApiMock(async (endpoint) => {
			if (endpoint === 'clips/list') return myClips;
			if (endpoint === 'clips/my-favorites') return [favClip];
			if (endpoint === 'clips/create') {
				myClips = [createdClip, ...myClips];
				return createdClip;
			}
			return {};
		});

		const el = mountPage(createElement(PakkiMyClipsPage, {}), { bridge: host.bridge });
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('clips/list', { limit: 10 });
		expect(el.textContent).toContain('My Clip');
		expect(el.querySelector('[data-pakki-clip-preview="clip-1"]')).not.toBeNull();

		const addBtn = findButtonByText(el, pakkiI18n.ts.add);
		act(() => {
			addBtn.click();
		});
		await flushMicrotasks();

		const dialogRoot = window.document.body.querySelector('[data-pakki-clip-form="true"]')!;
		expect(dialogRoot).not.toBeNull();
		setInputValue(dialogRoot.querySelector(`input[aria-label="${pakkiI18n.ts.name}"]`) as HTMLInputElement, 'New Reading');
		setInputValue(dialogRoot.querySelector(`textarea[aria-label="${pakkiI18n.ts.description}"]`) as HTMLTextAreaElement, 'Links to **read**');
		const doneBtn = findButtonByText(window.document.body, pakkiI18n.ts.done);
		act(() => {
			doneBtn.click();
		});
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('clips/create', {
			name: 'New Reading',
			description: 'Links to **read**',
			isPublic: false,
		});
		expect(host.invalidateCache).toHaveBeenCalledWith('clips');
		expect(el.textContent).toContain('New Reading');

		const favTab = findButtonByText(el, pakkiI18n.ts.favorites);
		act(() => {
			favTab.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('clips/my-favorites', { limit: 15 });
		expect(el.textContent).toContain('Fav Clip');
	});

	it('hydrates PakkiClipPage, supports favorite/edit/delete, and passes currentClip to PakkiNotesTimeline', async () => {
		let clip = makeClip({ id: 'clip-9', userId: 'u1', isFavorited: false, favoritedCount: 3 });
		const host = createHostBridge({ uiMode: 'default' }, {
			getServerContextClip: (id) => (id === 'clip-cached' ? makeClip({ id: 'clip-cached', userId: 'u99', name: 'Server Hydrated' }) : null),
		});
		const api = installApiMock(async (endpoint, params) => {
			if (endpoint === 'clips/show') return clip;
			if (endpoint === 'clips/notes') return [makeNote({ id: 'clip-note-1', text: 'Clipped item' })];
			if (endpoint === 'clips/update') {
				clip = { ...clip, name: String(params?.name ?? clip.name) };
				return clip;
			}
			return {};
		});

		const onOpenNoteMenu = vi.fn();
		const el = mountPage(createElement(PakkiClipPage, { clipId: 'clip-9' }), {
			bridge: host.bridge,
			noteContext: { onOpenNoteMenu },
		});
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('clips/show', { clipId: 'clip-9' });
		expect(api).toHaveBeenCalledWith('clips/notes', expect.objectContaining({ clipId: 'clip-9', limit: 10 }));
		expect(el.textContent).toContain('Clipped item');
		expect(el.querySelector('input[type="search"], button i.ti-search')).not.toBeNull();

		const menuIcon = el.querySelector('.ti-dots')!;
		const menuBtn = menuIcon.closest('button') as HTMLButtonElement;
		act(() => {
			menuBtn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();
		expect(onOpenNoteMenu).toHaveBeenCalled();
		expect(onOpenNoteMenu.mock.calls[0]?.[2]).toEqual(expect.objectContaining({
			currentClip: expect.objectContaining({ id: 'clip-9' }),
		}));

		const favBtn = el.querySelector(`button[aria-label="${pakkiI18n.ts.favorite}"]`) as HTMLButtonElement;
		act(() => {
			favBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('clips/favorite', { clipId: 'clip-9' });
		expect(host.invalidateCache).toHaveBeenCalledWith('favoritedClips');

		const unfavBtn = el.querySelector(`button[aria-label="${pakkiI18n.ts.unfavorite}"]`) as HTMLButtonElement;
		act(() => {
			unfavBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('clips/unfavorite', { clipId: 'clip-9' });

		const shareBtn = el.querySelector('.ti-share')?.closest('button') as HTMLButtonElement
			?? findButtonByText(el, pakkiI18n.ts.share);
		act(() => {
			shareBtn.click();
		});
		await flushMicrotasks();
		const embedMenuItem = findButtonByText(window.document.body, pakkiI18n.ts.embed);
		act(() => {
			embedMenuItem.click();
		});
		await flushMicrotasks();
		expect(host.openEmbedCode).toHaveBeenCalledWith('clips', 'clip-9');

		const deleteBtn = el.querySelector('.ti-trash')?.closest('button') as HTMLButtonElement
			?? findButtonByText(el, pakkiI18n.ts.delete);
		act(() => {
			deleteBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('clips/delete', { clipId: 'clip-9' });
		expect(host.navigate).toHaveBeenCalledWith('/my/clips');

		const guestHost = createHostBridge({ user: null }, {
			getServerContextClip: (id) => (id === 'clip-cached' ? makeClip({ id: 'clip-cached', userId: 'u99', name: 'Server Hydrated' }) : null),
		});
		api.mockClear();
		mountPage(createElement(PakkiClipPage, { clipId: 'clip-cached' }), { bridge: guestHost.bridge });
		await flushMicrotasks();
		expect(api).not.toHaveBeenCalledWith('clips/show', expect.anything());
		expect(guestHost.setPageMetadata).toHaveBeenCalledWith(expect.objectContaining({ title: 'Server Hydrated' }));

		const previewEl = mountPage(createElement(PakkiClipPreview, { clip }), { bridge: host.bridge });
		expect(previewEl.querySelector('[data-pakki-clip-preview="clip-9"]')).not.toBeNull();
	});

	it('manages PakkiMyAntennasPage list, activation, and deletion', async () => {
		const host = createHostBridge();
		const ant1 = makeAntenna({ id: 'ant-1', name: 'Active Antenna', isActive: true });
		const ant2 = makeAntenna({ id: 'ant-2', name: 'Sleeping Antenna', isActive: false });
		const api = installApiMock(async (endpoint) => {
			if (endpoint === 'antennas/list') return [ant1, ant2];
			if (endpoint === 'antennas/update') return { ...ant2, isActive: true };
			return {};
		});

		const el = mountPage(createElement(PakkiMyAntennasPage, {}), { bridge: host.bridge });
		await flushMicrotasks();

		expect(api).toHaveBeenCalledWith('antennas/list', {});
		expect(el.querySelector('a[href="/my/antennas/create"]')).not.toBeNull();
		expect(el.querySelector('a[href="/my/antennas/ant-1"]')).not.toBeNull();
		expect(el.querySelector('a[href="/timeline/antenna/ant-1"]')).not.toBeNull();

		const activateBtn = el.querySelector(`[data-pakki-my-antenna-card="ant-2"] button[aria-label="${pakkiI18n.ts.active}"]`) as HTMLButtonElement;
		act(() => {
			activateBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('antennas/update', { antennaId: 'ant-2' });
		expect(host.invalidateCache).toHaveBeenCalledWith('antennas');

		const deleteBtn = el.querySelector(`[data-pakki-my-antenna-card="ant-1"] button[aria-label="${pakkiI18n.ts.delete}"]`) as HTMLButtonElement;
		act(() => {
			deleteBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('antennas/delete', { antennaId: 'ant-1' });
		expect(el.querySelector('[data-pakki-my-antenna-card="ant-1"]')).toBeNull();
	});

	it('supports create, edit, addUser, and delete in PakkiAntennaEditorPage and PakkiAntennaEditorDialog', async () => {
		const bob = makeUser({ id: 'u2', username: 'bob', host: 'remote.example' });
		const pickUserWithOptions = vi.fn(async () => bob);
		const host = createHostBridge({}, { pickUserWithOptions });
		const listAntenna = makeAntenna({
			id: 'ant-edit',
			name: 'List Watch',
			src: 'list',
			userListId: 'list-1',
			users: ['@alice'],
		});
		const usersAntenna = makeAntenna({
			id: 'ant-users',
			name: 'Users Watch',
			src: 'users',
			users: ['@alice'],
		});
		const api = installApiMock(async (endpoint) => {
			if (endpoint === 'antennas/show') return listAntenna;
			if (endpoint === 'users/lists/list') {
				return [{ id: 'list-1', createdAt: '2026-01-01T00:00:00.000Z', name: 'Devs', userIds: ['u1'], isPublic: false }];
			}
			if (endpoint === 'antennas/create') return makeAntenna({ id: 'ant-new', name: 'Created Antenna' });
			if (endpoint === 'antennas/update') return listAntenna;
			return {};
		});

		const createEl = mountPage(createElement(PakkiAntennaEditorPage, {}), { bridge: host.bridge });
		await flushMicrotasks();
		setInputValue(createEl.querySelector(`input[aria-label="${pakkiI18n.ts.name}"]`) as HTMLInputElement, 'Created Antenna');
		setInputValue(
			createEl.querySelector(`textarea[aria-label="${pakkiI18n.ts.antennaKeywords}"]`) as HTMLTextAreaElement,
			'misskey pakki',
		);
		const createSaveBtn = findButtonByText(createEl, pakkiI18n.ts.save);
		act(() => {
			createSaveBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('antennas/create', expect.objectContaining({
			name: 'Created Antenna',
			src: 'all',
			keywords: [['misskey', 'pakki']],
		}));
		expect(host.invalidateCache).toHaveBeenCalledWith('antennas');
		expect(host.navigate).toHaveBeenCalledWith('/my/antennas');

		api.mockClear();
		host.navigate.mockClear();
		const editEl = mountPage(createElement(PakkiAntennaEditorPage, { antennaId: 'ant-edit' }), { bridge: host.bridge });
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('antennas/show', { antennaId: 'ant-edit' });
		expect(api).toHaveBeenCalledWith('users/lists/list', {});

		const editSaveBtn = findButtonByText(editEl, pakkiI18n.ts.save);
		act(() => {
			editSaveBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('antennas/update', expect.objectContaining({
			antennaId: 'ant-edit',
			src: 'list',
			userListId: 'list-1',
		}));

		const deleteBtn = findButtonByText(editEl, pakkiI18n.ts.delete);
		act(() => {
			deleteBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('antennas/delete', { antennaId: 'ant-edit' });
		expect(host.navigate).toHaveBeenCalledWith('/my/antennas');

		const onUpdated = vi.fn();
		const usersEl = mountPage(createElement(PakkiAntennaEditor, { antenna: usersAntenna, onUpdated }), { bridge: host.bridge });
		await flushMicrotasks();
		const addUserBtn = findButtonByText(usersEl, pakkiI18n.ts.addUser);
		act(() => {
			addUserBtn.click();
		});
		await flushMicrotasks();
		expect(pickUserWithOptions).toHaveBeenCalledWith({ includeSelf: true });
		expect((usersEl.querySelector(`textarea[aria-label="${pakkiI18n.ts.users}"]`) as HTMLTextAreaElement).value).toContain(
			'@bob@remote.example',
		);
		const usersSaveBtn = findButtonByText(usersEl, pakkiI18n.ts.save);
		act(() => {
			usersSaveBtn.click();
		});
		await flushMicrotasks();
		expect(api).toHaveBeenCalledWith('antennas/update', expect.objectContaining({
			antennaId: 'ant-users',
			src: 'users',
			users: ['@alice', '@bob@remote.example'],
		}));

		mountPage(createElement(PakkiAntennaEditorDialog, { antenna: listAntenna }), { bridge: host.bridge });
		await flushMicrotasks();
		expect(window.document.body.querySelector('[data-pakki-antenna-editor="ant-edit"]')).not.toBeNull();
	});

	it('virtualizes large favorites lists to <= 35 mounted cards', async () => {
		const favorites = Array.from({ length: 120 }, (_, i) => ({
			id: `fav-${i}`,
			createdAt: new Date(Date.UTC(2026, 2, 15, 10, 0, i)).toISOString(),
			noteId: `n-${i}`,
			note: {
				id: `n-${i}`,
				createdAt: new Date(Date.UTC(2026, 2, 15, 10, 0, i)).toISOString(),
				userId: 'u1',
				user: { id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: TINY_IMG, avatarBlurhash: null },
				text: `Favorite note ${i}`,
				cw: null,
				visibility: 'public',
				localOnly: false,
				reactionCount: 0,
				reactions: {},
				reactionEmojis: {},
				renoteCount: 0,
				repliesCount: 0,
				clippedCount: 0,
				files: [],
				fileIds: [],
				emojis: {},
				tags: [],
			},
		}));
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint) => (endpoint === 'i/favorites' ? favorites : [])),
			uploadFile: vi.fn(),
			subscribeNote: () => () => {},
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		} as unknown as PakkiApiRuntime);
		const el = mountPage(createElement(PakkiFavoritesPage));
		await flushMicrotasks();

		expect(el.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('120');
		expect(el.querySelectorAll('[data-pakki-timeline-item]').length).toBeLessThanOrEqual(35);
		expect(el.querySelector('[data-scroll-anchor="fav-0"]')).not.toBeNull();
	});
});
