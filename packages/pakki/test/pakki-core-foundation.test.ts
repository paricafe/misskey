/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { pakkiStorage } from '../src/core/storage.js';
import {
	DEFAULT_PAKKI_FONT_SIZE,
	MAX_PAKKI_FONT_SIZE,
	MIN_PAKKI_FONT_SIZE,
	applyPakkiFontSize,
	clampPakkiFontSize,
	getPakkiFontSize,
	hydratePakkiFontSize,
	subscribePakkiFontSize,
} from '../src/core/font-size.js';
import {
	PAKKI_LOCKED_KEYS,
	applyPakkiLocksToProfile,
	createPakkiLockPolicy,
	createPakkiProfileFromExisting,
	filterSettingsSearchIndexForPakki,
	getPreferencesStorageKey,
	getPreferencesSyncGroup,
	isPakkiLockedPrefKey,
} from '../src/core/pakki-locks.js';
import {
	PAKKI_SPRINGS,
	createScrollAnchorTracker,
	easeOutCubic,
	easeOutQuart,
	easeOutQuint,
	remapProgress,
	runPakkiSpring,
	runPakkiTween,
	setPakkiMotionEnabledGetter,
	shouldAnimatePakki,
} from '../src/core/pakki-motion.js';
import {
	connectPakkiChannel,
	getPakkiApiRuntime,
	pakkiApi,
	pakkiApiGet,
	pakkiUploadFile,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	subscribePakkiNote as subscribePakkiStreamNote,
} from '../src/core/api-client.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import {
	clearPakkiEntityStore,
	getPakkiNote,
	getPakkiUser,
	ingestPakkiNotes,
	ingestPakkiUsers,
	isPakkiNoteDeleted,
	markPakkiNoteDeleted,
	patchPakkiNote,
	subscribePakkiNote,
	subscribePakkiNoteDeleted,
	subscribePakkiUser,
	usePakkiNote,
	usePakkiUser,
} from '../src/core/entity-store.js';
import {
	PakkiHostProvider,
	usePakkiActions,
	usePakkiBridge,
	usePakkiSnapshot,
} from '../src/core/host-context.js';
import {
	clearPakkiReactRoutes,
	getPakkiReactRoutesVersion,
	isPakkiReactRoute,
	listPakkiReactRoutes,
	matchPakkiReactRoute,
	registerPakkiReactRoute,
	subscribePakkiReactRoutes,
} from '../src/core/route-registry.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import type { PakkiI18nProvider } from '../src/index.js';
import { PakkiApp } from '../src/shell/PakkiApp.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiSlotTargets,
	PakkiSnapshot,
} from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const activeRoots: Root[] = [];
const activeContainers: HTMLElement[] = [];

function mountElement(element: React.ReactElement): HTMLDivElement {
	const container = window.document.createElement('div');
	window.document.body.appendChild(container);
	const root = createRoot(container);
	act(() => {
		root.render(element);
	});
	activeRoots.push(root);
	activeContainers.push(container);
	return container;
}

function createTestI18n(): PakkiI18nProvider {
	return {
		ts: {
			_pakki: {
				commandPalettePlaceholder: 'Jump to page or run action',
				noResults: 'No matching results',
				openFullComposer: 'Full composer',
				quickJump: 'Quick jump',
				toggleTheme: 'Toggle theme',
				wideView: 'Wide view',
			},
			_poll: {
				canMultipleVote: 'Multiple choices',
				expiration: 'Expiration',
				infinite: 'Never',
			},
			_postForm: {
				_placeholders: {
					a: 'What is happening?',
				},
			},
			_signup: {
				hidePassword: 'Hide password',
				showPassword: 'Show password',
			},
			_time: {
				day: 'day',
				hour: 'hour',
			},
			_visibility: {
				disableFederation: 'Local only',
				followers: 'Followers',
				home: 'Home',
				public: 'Public',
				specified: 'Direct',
			},
			_widgets: {
				trends: 'Trends',
			},
			account: 'Account',
			active: 'Active',
			add: 'Add',
			addAccount: 'Add account',
			annotation: 'CW',
			announcements: 'Announcements',
			antennas: 'Antennas',
			attachFile: 'Attach file',
			close: 'Close',
			createAccount: 'Create account',
			dark: 'Dark',
			deck: 'Deck',
			default: 'Default',
			describeFile: 'Describe file',
			directMessage_short: 'Chat',
			emoji: 'Emoji',
			existingAccount: 'Existing account',
			explore: 'Explore',
			fileAttachedOnly: 'Files only',
			filter: 'Filter',
			followersCount: 'Followers',
			followingCount: 'Following',
			fromDrive: 'From Drive',
			goBack: 'Go back',
			itsOff: 'Off',
			itsOn: 'On',
			light: 'Light',
			likeOnly: 'Like only',
			likeOnlyForRemote: 'Like only (remote)',
			lists: 'Lists',
			loading: 'Loading',
			login: 'Sign in',
			manageAccounts: 'Manage accounts',
			manageAntennas: 'Manage antennas',
			manageLists: 'Manage lists',
			markAsSensitive: 'Mark sensitive',
			menu: 'Menu',
			nonSensitiveOnly: 'Non-sensitive only',
			nonSensitiveOnlyForLocalLikeOnlyForRemote: 'Non-sensitive local / like remote',
			note: 'Note',
			nothing: 'Nothing',
			notifications: 'Notifications',
			offline: 'Offline',
			online: 'Online',
			options: 'Options',
			pakki: 'Pakki',
			pakkiStandalone: 'Pakki Standalone',
			poll: 'Poll',
			preview: 'Preview',
			pullDownToRefresh: 'Pull down to refresh',
			reactionAcceptance: 'Reactions',
			recipient: 'Recipient',
			refreshing: 'Refreshing',
			releaseToRefresh: 'Release to refresh',
			reload: 'Reload',
			remove: 'Remove',
			save: 'Save',
			search: 'Search',
			showRenotes: 'Show renotes',
			showRepliesToOthersInTimeline: 'Show replies',
			signup: 'Sign up',
			somethingHappened: 'Something happened',
			switchUi: 'Switch UI',
			timeline: 'Timeline',
			unmarkAsSensitive: 'Unmark sensitive',
			upload: 'Upload',
			useCw: 'CW',
			visibility: 'Visibility',
			withSensitive: 'Show sensitive',
		},
		tsx: {
			_poll: {
				choiceN: ({ n }) => `Choice ${n}`,
			},
			nUsersMentioned: ({ n }) => `${n} users`,
		},
	};
}

function createFoundationSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			username: 'alice',
			name: 'Alice',
			avatarUrl: 'https://example.test/alice.png',
			followingCount: 12,
			followersCount: 34,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'PakkiTest',
		instanceIconUrl: '/favicon.ico',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [
			{ key: 'home', label: 'Home', icon: 'ti ti-home' },
			{ key: 'local', label: 'Local', icon: 'ti ti-planet' },
		],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [
			{ id: 'timeline', label: 'Timeline', icon: 'ti ti-home', to: '/', exact: true },
			{ id: 'explore', label: 'Explore', icon: 'ti ti-hash', to: '/explore' },
		],
		navSecondary: [
			{ id: 'lists', label: 'Lists', icon: 'ti ti-list', to: '/my/lists', group: 'feeds' },
			{ id: 'settings', label: 'Settings', icon: 'ti ti-settings', to: '/settings', group: 'personal' },
		],
		navMobileDrawer: [
			{ id: 'settings', label: 'Settings', icon: 'ti ti-settings', to: '/settings', group: 'personal' },
		],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function createFoundationBridge(snapshotOverrides: Partial<PakkiSnapshot> = {}): {
	bridge: PakkiBridge;
	actions: PakkiBridgeActions;
	emitSnapshot: (next: Partial<PakkiSnapshot>) => void;
	navigate: ReturnType<typeof vi.fn>;
} {
	let snapshot = createFoundationSnapshot(snapshotOverrides);
	const listeners = new Set<() => void>();
	const navigate = vi.fn((path: string) => {
		snapshot = { ...snapshot, fullPath: path, isTimelineRoute: path === '/' };
		for (const listener of [...listeners]) {
			listener();
		}
	});
	const actions: PakkiBridgeActions = {
		navigate,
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
		loadTrends: vi.fn(async () => [{ tag: 'misskey', chart: [1, 2], usersCount: 7 }]),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderMobileDrawerNav: vi.fn(),
	};
	const bridge: PakkiBridge = {
		getSnapshot: () => snapshot,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		actions,
		dispose: vi.fn(),
	};
	return {
		bridge,
		actions,
		emitSnapshot: (next) => {
			snapshot = { ...snapshot, ...next };
			for (const listener of [...listeners]) {
				listener();
			}
		},
		navigate,
	};
}

afterEach(() => {
	act(() => {
		while (activeRoots.length > 0) {
			activeRoots.pop()?.unmount();
		}
	});
	while (activeContainers.length > 0) {
		activeContainers.pop()?.remove();
	}
	vi.restoreAllMocks();
	resetPakkiApiRuntime();
	clearPakkiEntityStore();
	clearPakkiReactRoutes();
	setPakkiMotionEnabledGetter(null);
	window.localStorage.clear();
	window.document.documentElement.className = '';
});

describe('pakkiStorage', () => {
	it('reads, writes, removes, and parses JSON safely', () => {
		pakkiStorage.setItem('pakki:str', 'hello');
		expect(pakkiStorage.getItem('pakki:str')).toBe('hello');
		pakkiStorage.removeItem('pakki:str');
		expect(pakkiStorage.getItem('pakki:str')).toBeNull();

		pakkiStorage.setJson('pakki:json', { a: 1, b: 'ok' });
		expect(pakkiStorage.getJson<{ a: number; b: string }>('pakki:json')).toEqual({ a: 1, b: 'ok' });

		window.localStorage.setItem('pakki:bad', '{invalid-json');
		expect(pakkiStorage.getJson('pakki:bad')).toBeUndefined();
		expect(pakkiStorage.getItem('pakki:bad')).toBeNull();
	});

	it('handles Storage SecurityError gracefully without throwing', () => {
		const getItemSpy = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
			throw new Error('SecurityError');
		});
		const setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
			throw new Error('SecurityError');
		});
		const removeItemSpy = vi.spyOn(window.localStorage, 'removeItem').mockImplementation(() => {
			throw new Error('SecurityError');
		});

		expect(() => pakkiStorage.setItem('k', 'v')).not.toThrow();
		expect(pakkiStorage.getItem('k')).toBeNull();
		expect(() => pakkiStorage.setJson('k', { ok: true })).not.toThrow();
		expect(pakkiStorage.getJson('k')).toBeUndefined();
		expect(() => pakkiStorage.removeItem('k')).not.toThrow();

		getItemSpy.mockRestore();
		setItemSpy.mockRestore();
		removeItemSpy.mockRestore();

		vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
			throw new Error('SecurityError');
		});
		expect(() => pakkiStorage.setItem('k2', 'v2')).not.toThrow();
		expect(pakkiStorage.getItem('k2')).toBeNull();
		expect(pakkiStorage.getJson('k2')).toBeUndefined();
	});
});

describe('pakki font-size', () => {
	it('clamps out-of-range values and applies HTML classes with subscription notifications', () => {
		expect(clampPakkiFontSize(-5)).toBe(MIN_PAKKI_FONT_SIZE);
		expect(clampPakkiFontSize(99)).toBe(MAX_PAKKI_FONT_SIZE);
		expect(clampPakkiFontSize(Number.NaN)).toBe(DEFAULT_PAKKI_FONT_SIZE);

		window.localStorage.setItem('fontSize', '4');
		const hydrated = hydratePakkiFontSize();
		expect(hydrated).toBe(4);
		expect(window.document.documentElement.classList.contains('f-4')).toBe(true);

		const seen: number[] = [];
		const unsub = subscribePakkiFontSize(() => {
			seen.push(getPakkiFontSize());
		});

		const applied = applyPakkiFontSize(99);
		expect(applied).toBe(MAX_PAKKI_FONT_SIZE);
		expect(getPakkiFontSize()).toBe(MAX_PAKKI_FONT_SIZE);
		expect(window.localStorage.getItem('fontSize')).toBe(String(MAX_PAKKI_FONT_SIZE));
		expect(window.document.documentElement.classList.contains('f-4')).toBe(false);
		expect(window.document.documentElement.classList.contains(`f-${MAX_PAKKI_FONT_SIZE}`)).toBe(true);
		expect(seen).toEqual([MAX_PAKKI_FONT_SIZE]);

		unsub();
		applyPakkiFontSize(2);
		expect(seen).toEqual([MAX_PAKKI_FONT_SIZE]);
	});
});

describe('pakki-locks', () => {
	it('enforces lock policy, storage scoping, and search filtering independently from Vue', () => {
		expect(PAKKI_LOCKED_KEYS.length).toBeGreaterThan(20);
		expect(isPakkiLockedPrefKey('squareAvatars')).toBe(true);
		expect(isPakkiLockedPrefKey('nonExistentPrefKeyXYZ')).toBe(false);

		const policy = createPakkiLockPolicy();
		const applied = applyPakkiLocksToProfile(
			{ preferences: { squareAvatars: [[{}, false, { sync: true }]] } },
			policy,
		);
		expect(applied.preferences.squareAvatars?.[0]?.[1]).toBe(true);
		expect(applied.preferences.squareAvatars?.[0]?.[2]?.sync).toBeUndefined();

		const cloned = createPakkiProfileFromExisting(
			{ id: 'old', version: '1.0', type: 'main', modifiedAt: 0, name: 'Default', preferences: {} },
			'test-ver',
		);
		expect(cloned.name).toBe('Default (Pakki)');
		expect(cloned.version).toBe('test-ver');
		expect(cloned.preferences.squareAvatars?.[0]?.[1]).toBe(true);

		expect(getPreferencesStorageKey(true)).not.toBe(getPreferencesStorageKey(false));
		expect(getPreferencesSyncGroup(true)).not.toBe(getPreferencesSyncGroup(false));

		const filtered = filterSettingsSearchIndexForPakki([
			{ id: 'sounds', path: '/settings/sounds', keywords: ['sound'] },
			{ id: 'pref-root', path: '/settings/preferences', keywords: ['preferences'] },
			{ id: 'pref-font', parentId: 'pref-root', keywords: ['font', 'size'] },
			{ id: 'general', path: '/settings/general', keywords: ['general'] },
		]);
		expect(filtered.map((item) => item.id)).toEqual(['pref-root', 'general']);
	});
});

describe('pakki-motion', () => {
	it('respects injectable motion getter and settles immediately when disabled', () => {
		expect(PAKKI_SPRINGS).toBeDefined();
		expect(easeOutCubic(0)).toBe(0);
		expect(easeOutCubic(1)).toBe(1);
		expect(easeOutQuart(1)).toBe(1);
		expect(easeOutQuint(1)).toBe(1);
		expect(remapProgress(0.5, 0, 1)).toBeCloseTo(0.5);

		setPakkiMotionEnabledGetter(() => false);
		expect(shouldAnimatePakki()).toBe(false);

		const springValues: number[] = [];
		let springDone = false;
		runPakkiSpring({
			from: 0,
			to: 100,
			onUpdate: (v) => springValues.push(v),
			onComplete: () => {
				springDone = true;
			},
		});
		expect(springValues).toEqual([100]);
		expect(springDone).toBe(true);

		const tweenValues: number[] = [];
		let tweenDone = false;
		runPakkiTween({
			durationMs: 250,
			from: 10,
			to: 50,
			onUpdate: (v) => tweenValues.push(v),
			onComplete: () => {
				tweenDone = true;
			},
		});
		expect(tweenValues).toEqual([50]);
		expect(tweenDone).toBe(true);

		expect(typeof createScrollAnchorTracker).toBe('function');
	});
});

describe('pakki api-client', () => {
	it('delegates API calls, uploads, channels, and note subscriptions to injected runtime', async () => {
		const request = vi.fn(async (ep: string, params?: Record<string, unknown>) => ({ ep, params }));
		const requestGet = vi.fn(async (ep: string, params?: Record<string, unknown>) => ({ ep, params }));
		const uploadFile = vi.fn(async (file: File) => ({ id: 'f1', name: file.name }) as never);
		const channelDispose = vi.fn();
		const channel = {
			on: vi.fn(),
			off: vi.fn(),
			send: vi.fn(),
			dispose: channelDispose,
		};
		const connectChannel = vi.fn(() => channel);
		const unsubNote = vi.fn();
		const subscribeNote = vi.fn((_noteId: string, cb: (type: string, body: unknown) => void) => {
			cb('reacted', { reaction: '👍' });
			return unsubNote;
		});

		const runtime: PakkiApiRuntime = {
			request: request as PakkiApiRuntime['request'],
			requestGet: requestGet as PakkiApiRuntime['requestGet'],
			uploadFile,
			connectChannel: connectChannel as PakkiApiRuntime['connectChannel'],
			subscribeNote,
		};
		setPakkiApiRuntime(runtime);
		expect(getPakkiApiRuntime()).toBe(runtime);

		await pakkiApi('notes/show', { noteId: 'n1' });
		expect(request).toHaveBeenCalledWith('notes/show', { noteId: 'n1' }, undefined);

		await pakkiApiGet('meta', { detail: false });
		expect(requestGet).toHaveBeenCalledWith('meta', { detail: false }, undefined);

		const dummyFile = new File(['abc'], 'hello.txt', { type: 'text/plain' });
		await pakkiUploadFile(dummyFile, 'folder-1');
		expect(uploadFile).toHaveBeenCalledWith(dummyFile, 'folder-1');

		const conn = connectPakkiChannel('main');
		expect(conn).toBe(channel);
		conn.dispose();
		expect(channelDispose).toHaveBeenCalledOnce();

		const events: unknown[] = [];
		const offNote = subscribePakkiStreamNote('n1', (type, body) => events.push({ type, body }));
		expect(events).toEqual([{ type: 'reacted', body: { reaction: '👍' } }]);
		offNote();
		expect(unsubNote).toHaveBeenCalledOnce();

		resetPakkiApiRuntime();
		expect(getPakkiApiRuntime()).not.toBe(runtime);
	});
});

describe('pakki entity-store', () => {
	it('ingests, patches, deletes, and reactively updates React hooks', () => {
		const note = { id: 'note-1', text: 'hello', userId: 'user-1', user: { id: 'user-1', username: 'alice', name: 'Alice' } };
		ingestPakkiNotes([note as never]);
		ingestPakkiUsers([{ id: 'user-2', username: 'bob', name: 'Bob' } as never]);

		expect(getPakkiNote('note-1')?.text).toBe('hello');
		expect(getPakkiUser('user-2')?.name).toBe('Bob');

		const noteNotifs: number[] = [];
		const userNotifs: number[] = [];
		const delNotifs: string[] = [];
		const offN = subscribePakkiNote('note-1', () => noteNotifs.push(1));
		const offU = subscribePakkiUser('user-2', () => userNotifs.push(1));
		const offD = subscribePakkiNoteDeleted((id) => delNotifs.push(id));

		function EntityProbe(): React.ReactElement {
			const liveNote = usePakkiNote('note-1');
			const liveUser = usePakkiUser('user-2');
			return createElement('div', { 'data-testid': 'probe' }, `${liveNote?.text ?? ''}|${liveUser?.name ?? ''}`);
		}

		const container = mountElement(createElement(EntityProbe));
		expect(container.textContent).toBe('hello|Bob');

		act(() => {
			patchPakkiNote('note-1', { text: 'updated' } as never);
		});
		expect(container.textContent).toBe('updated|Bob');
		expect(noteNotifs.length).toBe(1);

		act(() => {
			ingestPakkiUsers([{ id: 'user-2', username: 'bob', name: 'Bobby' } as never]);
		});
		expect(container.textContent).toBe('updated|Bobby');
		expect(userNotifs.length).toBe(1);

		act(() => {
			markPakkiNoteDeleted('note-1');
		});
		expect(isPakkiNoteDeleted('note-1')).toBe(true);
		expect(delNotifs).toEqual(['note-1']);

		offN();
		offU();
		offD();
	});
});

describe('Pakki route registry & PakkiApp strangler integration', () => {
	it('tracks registered routes and switches PakkiApp between Vue slot and React route slot', async () => {
		setPakkiI18n(createTestI18n());
		const routeVersionInitial = getPakkiReactRoutesVersion();
		const registryCalls: number[] = [];
		const offRegistry = subscribePakkiReactRoutes(() => {
			registryCalls.push(getPakkiReactRoutesVersion());
		});

		const { bridge, navigate } = createFoundationBridge({ fullPath: '/' });
		let readySlots: PakkiSlotTargets | null = null;

		const container = mountElement(
			createElement(PakkiApp, {
				bridge,
				onSlotsReady: (slots) => {
					readySlots = slots;
				},
			}),
		);
		await act(async () => {
			await Promise.resolve();
		});

		const pageSlot = container.querySelector('#pakki-page-slot') as HTMLElement | null;
		const bannersSlot = container.querySelector('#pakki-banners-slot') as HTMLElement | null;
		expect(pageSlot).not.toBeNull();
		expect(bannersSlot).not.toBeNull();
		expect(readySlots).toEqual({ page: pageSlot, banners: bannersSlot });
		expect(pageSlot?.style.display).not.toBe('none');
		expect(container.querySelector('[data-pakki-react-route]')).toBeNull();
		expect(isPakkiReactRoute('/')).toBe(false);
		expect(matchPakkiReactRoute('/')).toBeNull();
		expect(listPakkiReactRoutes()).toEqual([]);

		function RouteProbe({ section }: { section?: string }): React.ReactElement {
			const ctxBridge = usePakkiBridge();
			const snap = usePakkiSnapshot();
			const actions = usePakkiActions();
			return createElement(
				'button',
				{
					type: 'button',
					'data-testid': 'react-route-btn',
					onClick: () => {
						if (ctxBridge === bridge) {
							actions.navigate('/next');
						}
					},
				},
				`${snap.fullPath}:${section ?? ''}`,
			);
		}

		let unregister = () => {};
		act(() => {
			unregister = registerPakkiReactRoute({
				id: 'test-home',
				match: (normalizedPath) => (normalizedPath === '/' ? { section: 'feed' } : null),
				wide: true,
				render: (params) => createElement(RouteProbe, { section: params.section }),
			});
		});

		expect(getPakkiReactRoutesVersion()).toBeGreaterThan(routeVersionInitial);
		expect(registryCalls.length).toBeGreaterThan(0);
		expect(isPakkiReactRoute('/')).toBe(true);
		expect(listPakkiReactRoutes().length).toBe(1);

		const reactRouteSlot = container.querySelector('[data-pakki-react-route="test-home"]') as HTMLElement | null;
		expect(reactRouteSlot).not.toBeNull();
		expect(pageSlot?.style.display).toBe('none');
		const mainEl = container.querySelector('main');
		expect(mainEl?.className).toContain('centerColumnWide');

		const routeBtn = container.querySelector('[data-testid="react-route-btn"]') as HTMLButtonElement | null;
		expect(routeBtn?.textContent).toBe('/:feed');
		act(() => {
			routeBtn?.click();
		});
		expect(navigate).toHaveBeenCalledWith('/next');
		expect(pageSlot?.style.display).not.toBe('none');
		expect(container.querySelector('[data-pakki-react-route]')).toBeNull();

		act(() => {
			bridge.actions.navigate('/');
		});
		expect(pageSlot?.style.display).toBe('none');
		expect(container.querySelector('[data-pakki-react-route="test-home"]')).not.toBeNull();

		act(() => {
			unregister();
		});
		expect(pageSlot?.style.display).not.toBe('none');
		expect(container.querySelector('[data-pakki-react-route]')).toBeNull();
		offRegistry();
	});

	it('exposes bridge, snapshot, and actions inside PakkiHostProvider and throws outside', () => {
		function BadConsumer(): React.ReactElement {
			usePakkiBridge();
			return createElement('span', null, 'unreachable');
		}

		const errorSpy = vi.spyOn(window.console, 'error').mockImplementation(() => {});
		expect(() => {
			mountElement(createElement(BadConsumer));
		}).toThrow('usePakkiBridge must be used inside PakkiHostProvider');
		errorSpy.mockRestore();

		const { bridge, actions } = createFoundationBridge({ fullPath: '/explore' });

		function Consumer(): React.ReactElement {
			const snap = usePakkiSnapshot();
			const ctxActions = usePakkiActions();
			return createElement(
				'button',
				{
					type: 'button',
					'data-testid': 'snap-path',
					onClick: () => ctxActions.goBack(),
				},
				snap.fullPath,
			);
		}

		const container = mountElement(
			createElement(PakkiHostProvider, { bridge }, createElement(Consumer)),
		);
		const btn = container.querySelector('[data-testid="snap-path"]') as HTMLButtonElement | null;
		expect(btn?.textContent).toBe('/explore');
		act(() => {
			btn?.click();
		});
		expect(actions.goBack).toHaveBeenCalledOnce();
	});
});
