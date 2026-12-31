/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore } from '../src/core/entity-store.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import {
	PakkiAnnouncementsPage,
	PakkiExplorePage,
	PakkiSearchPage,
	PakkiTagPage,
	clearPakkiSearchHistoryCacheForTest,
} from '../src/pages/discovery/index.js';
import { clearPakkiPaginatorHistoryCache, clearPakkiPaginatorPeerSwrCache } from '../src/pages/shared/use-pakki-paginator.js';
import {
	bindShellScrollElement,
	clearPakkiRouterScrollCacheForTest,
	commitRouteScroll,
	getCurrentFullPath,
	goBack,
	initRouter,
	navigateTo,
} from '../src/runtime/router.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiSnapshot,
} from '../src/core/types.js';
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

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			id: 'me-1',
			username: 'viewer',
			name: 'Viewer',
			avatarUrl: TINY_IMG,
			followingCount: 5,
			followersCount: 10,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
			hasUnreadAnnouncement: false,
		},
		instanceName: 'PakkiNet',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		noteSearchableScope: 'global',
		notesSearchAvailable: true,
		usersSearchAvailable: true,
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
		enablePullToRefresh: true,
		enableInfiniteScroll: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function makeTestBridge(
	snapshotOverrides: Partial<PakkiSnapshot> = {},
	actionOverrides: Partial<PakkiBridgeActions> = {},
) {
	let snapshot = makeSnapshot(snapshotOverrides);
	const snapshotListeners = new Set<() => void>();
	const globalEventListeners = new Map<keyof PakkiGlobalEventMap, Set<(payload: never) => void>>();

	const navigate = vi.fn((path: string, _options?: { mode?: 'peer' | 'push' | 'replace' }) => {
		snapshot = { ...snapshot, fullPath: path, isTimelineRoute: path === '/' };
		for (const listener of [...snapshotListeners]) listener();
	});

	const subscribeGlobalEvent = vi.fn(<K extends keyof PakkiGlobalEventMap>(
		event: K,
		listener: (payload: PakkiGlobalEventMap[K]) => void,
	) => {
		let set = globalEventListeners.get(event);
		if (!set) {
			set = new Set();
			globalEventListeners.set(event, set);
		}
		set.add(listener as (payload: never) => void);
		return () => {
			set?.delete(listener as (payload: never) => void);
		};
	});

	const actions = {
		navigate,
		goBack: vi.fn(),
		openSignin: vi.fn(async () => {}),
		subscribeGlobalEvent,
		...actionOverrides,
	} as unknown as PakkiBridgeActions;

	const bridge: PakkiBridge = {
		subscribe: (listener) => {
			snapshotListeners.add(listener);
			return () => snapshotListeners.delete(listener);
		},
		getSnapshot: () => snapshot,
		actions,
		dispose: vi.fn(),
	};

	return {
		bridge,
		actions,
		navigate,
		emitSnapshot: (next: Partial<PakkiSnapshot>) => {
			snapshot = { ...snapshot, ...next };
			for (const listener of [...snapshotListeners]) listener();
		},
	};
}

function withProviders(node: React.ReactElement, bridge?: PakkiBridge): React.ReactElement {
	return createElement(
		PakkiHostProvider,
		{ bridge: bridge ?? makeTestBridge().bridge },
		createElement(
			PakkiMfmProvider,
			{
				value: {
					localHost: 'example.com',
					localUrl: 'https://example.com',
				},
			},
			createElement(
				PakkiNoteProvider,
				{
					value: {
						localHost: 'example.com',
						enableUrlPreview: false,
					},
				},
				node,
				createElement(PakkiOverlayHost),
			),
		),
	);
}

function makeUserLite(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: TINY_IMG,
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'online',
		...overrides,
	};
}

function makeUserDetailed(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		...makeUserLite(),
		url: null,
		uri: null,
		movedTo: null,
		alsoKnownAs: null,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: null,
		lastFetchedAt: null,
		bannerUrl: TINY_IMG,
		bannerBlurhash: null,
		isLocked: false,
		isSilenced: false,
		isSuspended: false,
		description: 'User bio',
		location: null,
		birthday: null,
		lang: null,
		fields: [],
		verifiedLinks: [],
		followersCount: 42,
		followingCount: 15,
		notesCount: 123,
		pinnedNoteIds: [],
		pinnedNotes: [],
		pinnedPageId: null,
		pinnedPage: null,
		publicReactions: true,
		followingVisibility: 'public',
		followersVisibility: 'public',
		chatScope: 'everyone',
		canChat: true,
		roles: [],
		memo: null,
		isFollowing: false,
		isFollowed: false,
		hasPendingFollowRequestFromYou: false,
		hasPendingFollowRequestToYou: false,
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'n1',
		createdAt: '2026-03-15T10:00:00.000Z',
		text: 'Note text',
		userId: 'u1',
		user: makeUserLite(),
		visibility: 'public',
		reactionAcceptance: null,
		reactionEmojis: {},
		reactions: {},
		reactionCount: 0,
		renoteCount: 0,
		repliesCount: 0,
		...overrides,
	};
}

function makeRole(overrides: Partial<Misskey.entities.Role> = {}): Misskey.entities.Role {
	return {
		id: 'role-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		name: 'Moderators',
		color: '#3498db',
		iconUrl: null,
		description: 'Community moderators',
		isModerator: true,
		isAdministrator: false,
		displayOrder: 10,
		target: 'manual',
		condFormula: { id: 'c1', type: 'isLocal' },
		isPublic: true,
		isExplorable: true,
		asBadge: true,
		preserveAssignmentOnMoveAccount: true,
		canEditMembersByModerator: false,
		policies: {},
		usersCount: 3,
		...overrides,
	};
}

function makeAnnouncement(overrides: Partial<Misskey.entities.Announcement> = {}): Misskey.entities.Announcement {
	return {
		id: 'ann-1',
		createdAt: '2026-03-15T10:00:00.000Z',
		updatedAt: null,
		text: 'Welcome to **Pakki**!',
		title: 'Maintenance Notice',
		imageUrl: null,
		icon: 'info',
		display: 'normal',
		needConfirmationToRead: false,
		silence: false,
		forYou: false,
		isRead: false,
		...overrides,
	};
}

function makeChannelStub(): PakkiChannelConnection {
	return {
		on: vi.fn(),
		off: vi.fn(),
		send: vi.fn(),
		dispose: vi.fn(),
	};
}

function installApiMock(handler: (endpoint: string, params?: Record<string, unknown>) => unknown) {
	const requestMock = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => handler(endpoint, params));
	setPakkiApiRuntime({
		request: requestMock as PakkiApiRuntime['request'],
		requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
		connectChannel: vi.fn(() => makeChannelStub()),
		subscribeNote: vi.fn(() => () => {}),
	});
	return requestMock;
}

async function flushMicrotasks(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

async function flushTimers(): Promise<void> {
	await act(async () => {
		await new Promise<void>((resolve) => {
			window.setTimeout(resolve, 10);
		});
	});
}

describe('Pakki Discovery Pages', () => {
	beforeEach(() => {
		window.localStorage.clear();
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) el.remove();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		clearPakkiSearchHistoryCacheForTest();
		clearPakkiPaginatorHistoryCache();
		clearPakkiRouterScrollCacheForTest();
		bindShellScrollElement(null);
		resetPakkiApiRuntime();
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
	});

	describe('PakkiExplorePage', () => {
		it('swipes between filters and across their edges without losing the selected filter', async () => {
			const { bridge } = makeTestBridge({ fullPath: '/explore', viewport: 'mobile', federation: 'all' });
			installApiMock(() => []);
			const container = mount(withProviders(createElement(PakkiExplorePage), bridge));
			await flushMicrotasks();
			const selected = () => container.querySelector('[data-pakki-explore-panel] [class*="tabBtnActive"]')?.textContent;
			const slide = async (direction: number, overflowX = 'clip') => {
				const swiper = container.querySelector('[data-pakki-explore-panel] [data-pakki-swiper]')!;
				const target = swiper.appendChild(window.document.createElement('div'));
				target.style.overflowX = overflowX;
				Object.defineProperty(target, 'scrollWidth', { value: 320 });
				Object.defineProperty(target, 'clientWidth', { value: 300 });
				for (const [type, x] of [['touchstart', 180], ['touchmove', 180 + 90 * direction], ['touchend', 180 + 130 * direction]] as const) {
					const points = [{ clientX: x, screenX: x, screenY: 270 }];
					const event = new window.Event(type, { bubbles: true });
					Object.assign(event, { touches: type === 'touchend' ? [] : points, changedTouches: points });
					act(() => { target.dispatchEvent(event); });
				}
				target.remove();
				await flushMicrotasks();
			};
			await slide(-1, 'auto');
			expect(selected()).toBe('Notes');
			await slide(-1);
			expect(selected()).toBe('Poll');
			await slide(-1);
			expect(selected()).toBe('Local');
			await slide(1);
			expect(selected()).toBe('Poll');
			await slide(1);
			expect(selected()).toBe('Notes');
		});

		it.each(['desktop', 'compact', 'mobile'] as const)('centers the Notes and Poll switch in the featured %s panel', async viewport => {
			const { bridge } = makeTestBridge({ fullPath: '/explore', viewport });
			installApiMock(() => []);
			const container = mount(withProviders(createElement(PakkiExplorePage), bridge));
			await flushMicrotasks();

			const tabs = container.querySelectorAll('[data-pakki-explore-panel="featured"] > [class*="tabsCentered"] button');
			expect(Array.from(tabs, tab => tab.textContent)).toEqual(['Notes', 'Poll']);
		});

		it('renders exactly 3 tabs, sets metadata, syncs ?tab= query, and paginates featured notes & polls with offsetMode', async () => {
			const setPageMetadata = vi.fn();
			const { bridge, navigate } = makeTestBridge({ fullPath: '/explore' }, { setPageMetadata });

			const requestMock = installApiMock((endpoint, params) => {
				if (endpoint === 'notes/featured') {
					return [makeNote({ id: 'feat-1', text: 'Featured Note 1' })];
				}
				if (endpoint === 'notes/polls/recommendation') {
					if (params?.offset) {
						return [makeNote({ id: 'poll-5', text: 'Poll Page 2' })];
					}
					return Array.from({ length: 4 }, (_, idx) => (
						makeNote({ id: `poll-${idx + 1}`, text: `Recommended Poll ${idx + 1}` })
					));
				}
				return [];
			});

			const container = mount(withProviders(createElement(PakkiExplorePage), bridge));
			await flushMicrotasks();

			expect(setPageMetadata).toHaveBeenCalledWith({ title: 'Explore', icon: 'ti ti-hash' });

			// Header has strictly 3 tabs: Featured, Users, Roles (no Tags / Channels)
			const tabButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter((btn) => (
				['Featured', 'Users', 'Roles'].includes(btn.textContent ?? '')
			));
			expect(tabButtons.map((b) => b.textContent)).toEqual(['Featured', 'Users', 'Roles']);
			expect(container.textContent).not.toContain('Channels');
			expect(container.textContent).toContain('Featured Note 1');
			expect(requestMock).toHaveBeenCalledWith(
				'notes/featured',
				expect.objectContaining({ limit: 10 }),
				expect.any(AbortSignal),
			);

			// Switch featured subtab to Polls
			const pollSubTab = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent === 'Poll');
			expect(pollSubTab).not.toBeUndefined();
			act(() => {
				pollSubTab?.click();
			});
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith(
				'notes/polls/recommendation',
				expect.objectContaining({ limit: 10, excludeChannels: true }),
				expect.any(AbortSignal),
			);
			expect(container.textContent).toContain('Recommended Poll 1');

			const loadMoreBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent?.includes('Load more'));
			expect(loadMoreBtn).not.toBeUndefined();
			await act(async () => {
				loadMoreBtn?.click();
			});
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith(
				'notes/polls/recommendation',
				expect.objectContaining({ offset: 4, excludeChannels: true }),
				expect.any(AbortSignal),
			);
			expect(container.textContent).toContain('Poll Page 2');

			// Switch top-level tab to Users -> replaces URL cleanly without loop
			const usersTab = tabButtons.find((b) => b.textContent === 'Users');
			act(() => {
				usersTab?.click();
			});
			await flushMicrotasks();
			expect(navigate).toHaveBeenCalledWith('/explore?tab=users', { mode: 'replace' });
			expect(navigate).toHaveBeenCalledTimes(1);
		});

		it('renders local & remote user lists on users tab and handles federation=none', async () => {
			const requestMock = installApiMock((endpoint, params) => {
				if (endpoint === 'pinned-users') {
					return [makeUserDetailed({ id: 'u-pin', username: 'pinned', name: 'Pinned Hero' })];
				}
				if (endpoint === 'users') {
					if (params?.origin === 'remote') {
						return [makeUserDetailed({ id: 'u-rem', username: 'remoteuser', name: 'Remote User', host: 'fed.example' })];
					}
					return [makeUserDetailed({ id: 'u-loc', username: 'localuser', name: 'Local User' })];
				}
				if (endpoint === 'hashtags/list') {
					return [{ tag: params?.attachedToLocalUserOnly ? 'localtag' : 'remotetag', usersCount: 2, chart: [] }];
				}
				return [];
			});

			const { bridge } = makeTestBridge({ fullPath: '/explore?tab=users', federation: 'all' });
			const container = mount(withProviders(createElement(PakkiExplorePage), bridge));
			await flushMicrotasks();

			expect(container.querySelector('[data-pakki-explore-panel="users"]')).not.toBeNull();
			expect(container.textContent).toContain('Pinned Hero');
			expect(container.textContent).toContain('Local User');

			// Switch to Remote origin
			const remoteBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent === 'Remote');
			expect(remoteBtn).not.toBeUndefined();
			act(() => {
				remoteBtn?.click();
			});
			await flushMicrotasks();

			expect(container.textContent).toContain('Remote User');
			expect(requestMock).toHaveBeenCalledWith(
				'hashtags/list',
				expect.objectContaining({ attachedToLocalUserOnly: true }),
				undefined,
			);
			expect(requestMock).toHaveBeenCalledWith(
				'hashtags/list',
				expect.objectContaining({ attachedToRemoteUserOnly: true }),
				undefined,
			);

			// Open Popular tags folder
			const popularTagsHeader = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'))
				.find((b) => b.textContent?.includes('Popular tags'));
			act(() => {
				popularTagsHeader?.click();
			});
			expect(container.textContent).toContain('localtag');
			expect(container.textContent).toContain('remotetag');

			// When federation is none, origin switch is hidden
			const isolatedBridge = makeTestBridge({ fullPath: '/explore?tab=users', federation: 'none' }).bridge;
			const isolatedContainer = mount(withProviders(createElement(PakkiExplorePage), isolatedBridge));
			await flushMicrotasks();
			expect(Array.from(isolatedContainer.querySelectorAll('button')).some((b) => b.textContent === 'Remote')).toBe(false);

			// Invalid tab param falls back to featured (no tags/channels tabs)
			const fallbackBridge = makeTestBridge({ fullPath: '/explore?tab=tags' }).bridge;
			const fallbackContainer = mount(withProviders(createElement(PakkiExplorePage), fallbackBridge));
			await flushMicrotasks();
			expect(fallbackContainer.querySelector('[data-pakki-explore-panel="featured"]')).not.toBeNull();
		});

		it('handles empty roles list with noRole result', async () => {
			installApiMock((endpoint) => (endpoint === 'roles/list' ? [] : []));
			const { bridge } = makeTestBridge({ fullPath: '/explore?tab=roles' });
			const container = mount(withProviders(createElement(PakkiExplorePage), bridge));
			await flushMicrotasks();
			const emptyResult = container.querySelector('[data-pakki-result="empty"]');
			expect(emptyResult).not.toBeNull();
			expect(emptyResult?.textContent).toContain('No roles');
		});

		it('lists manual roles sorted by displayOrder and loads selected role users via roles/users', async () => {
			const requestMock = installApiMock((endpoint, params) => {
				if (endpoint === 'roles/list') {
					return [
						makeRole({ id: 'role-cond', name: 'Hidden Conditional', target: 'conditional', displayOrder: 99 }),
						makeRole({ id: 'role-low', name: 'Contributors', displayOrder: 5, usersCount: 2 }),
						makeRole({ id: 'role-high', name: 'Core Team', displayOrder: 20, usersCount: 1 }),
					];
				}
				if (endpoint === 'roles/users' && params?.roleId === 'role-high') {
					return [
						{
							id: 'assign-1',
							user: makeUserDetailed({ id: 'u-core', username: 'coredev', name: 'Core Dev' }),
						},
					];
				}
				return [];
			});

			const { bridge } = makeTestBridge({ fullPath: '/explore?tab=roles' });
			const container = mount(withProviders(createElement(PakkiExplorePage), bridge));
			await flushMicrotasks();

			const roleCards = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-pakki-role-card]'));
			expect(roleCards.map((el) => el.getAttribute('data-pakki-role-card'))).toEqual(['role-high', 'role-low']);
			expect(container.textContent).not.toContain('Hidden Conditional');

			act(() => {
				roleCards[0]?.click();
			});
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith(
				'roles/users',
				expect.objectContaining({ roleId: 'role-high', limit: 30 }),
				expect.any(AbortSignal),
			);
			expect(container.querySelector('[data-pakki-user-card-mini="u-core"]')).not.toBeNull();
			expect(container.textContent).toContain('Core Dev');
		});
	});

	describe('PakkiSearchPage', () => {
		it('honors notesSearchAvailable and usersSearchAvailable disabled states', () => {
			installApiMock(() => []);
			const { bridge } = makeTestBridge({
				fullPath: '/search',
				notesSearchAvailable: false,
				usersSearchAvailable: false,
			});

			const container = mount(withProviders(createElement(PakkiSearchPage), bridge));
			expect(container.textContent).toContain('Note search unavailable.');
			expect(container.querySelector('[data-pakki-search-panel="note"]')).toBeNull();

			const userTabBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent === 'Users');
			act(() => {
				userTabBtn?.click();
			});
			expect(container.textContent).toContain('User search unavailable.');
			expect(container.querySelector('[data-pakki-search-panel="user"]')).toBeNull();

			// ignoreNotesSearchAvailable overrides notesSearchAvailable=false
			const overrideBridge = makeTestBridge({
				fullPath: '/search',
				notesSearchAvailable: false,
			}).bridge;
			const overrideContainer = mount(
				withProviders(createElement(PakkiSearchPage, { ignoreNotesSearchAvailable: true }), overrideBridge),
			);
			expect(overrideContainer.querySelector('[data-pakki-search-panel="note"]')).not.toBeNull();
		});

		it('hydrates query from URL, executes note search with host/user filter, and syncs URL via replace without loops', async () => {
			const requestMock = installApiMock((endpoint) => {
				if (endpoint === 'users/show') {
					return makeUserDetailed({ id: 'u-filter', username: 'bob', name: 'Bob', host: 'remote.test' });
				}
				if (endpoint === 'notes/search') {
					return [makeNote({ id: 'found-1', text: 'Found search result' })];
				}
				return [];
			});

			const { bridge, navigate } = makeTestBridge({
				fullPath: '/search?q=misskey&userId=u-filter',
				federation: 'all',
				noteSearchableScope: 'global',
			});

			const container = mount(withProviders(createElement(PakkiSearchPage), bridge));
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith('users/show', { userId: 'u-filter' }, undefined);
			expect(requestMock).toHaveBeenCalledWith(
				'notes/search',
				expect.objectContaining({
					query: 'misskey',
					userId: 'u-filter',
					host: 'remote.test',
					limit: 10,
				}),
				expect.any(AbortSignal),
			);
			expect(container.textContent).toContain('Found search result');
			expect(navigate).not.toHaveBeenCalled();

			// Submit updated query -> replaces URL cleanly and searches once without loop
			const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;
			act(() => {
				const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
				setter?.call(searchInput, 'pakki');
				searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
			});
			const searchBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent === 'Search');
			await act(async () => {
				searchBtn?.click();
			});
			await flushMicrotasks();

			expect(navigate).toHaveBeenCalledTimes(1);
			expect(navigate).toHaveBeenCalledWith(
				'/search?q=pakki&userId=u-filter&tab=note',
				{ mode: 'replace' },
			);
			const noteSearchCalls = requestMock.mock.calls.filter(([ep]) => ep === 'notes/search');
			expect(noteSearchCalls).toHaveLength(2);
		});

		it('supports server host normalization and AP URI lookup on note search', async () => {
			const requestMock = installApiMock((endpoint) => {
				if (endpoint === 'ap/show') {
					return {
						type: 'Note',
						object: makeNote({ id: 'remote-note-99' }),
					};
				}
				if (endpoint === 'notes/search') {
					return [makeNote({ id: 'srv-1', text: 'Server match' })];
				}
				return [];
			});

			const { bridge, navigate } = makeTestBridge({
				fullPath: '/search',
				federation: 'all',
				noteSearchableScope: 'global',
			});
			const container = mount(withProviders(createElement(PakkiSearchPage), bridge));
			await flushMicrotasks();

			const serverRadio = Array.from(container.querySelectorAll<HTMLElement>('[role="radio"]'))
				.find((el) => el.textContent?.includes('Server'));
			expect(serverRadio).not.toBeUndefined();
			act(() => {
				serverRadio?.click();
			});

			const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input'));
			const queryInput = inputs.find((i) => i.type === 'search')!;
			const hostInput = inputs.find((i) => i.placeholder === 'example.com')!;
			const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;

			act(() => {
				setter?.call(queryInput, 'hello');
				queryInput.dispatchEvent(new window.Event('input', { bubbles: true }));
				setter?.call(hostInput, 'https://misskey.io/notes');
				hostInput.dispatchEvent(new window.Event('input', { bubbles: true }));
			});

			const searchBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent === 'Search');
			await act(async () => {
				searchBtn?.click();
			});
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith(
				'notes/search',
				expect.objectContaining({ query: 'hello', host: 'misskey.io' }),
				expect.any(AbortSignal),
			);

			// AP lookup via https:// URL
			act(() => {
				setter?.call(queryInput, 'https://misskey.io/notes/remote-note-99');
				queryInput.dispatchEvent(new window.Event('input', { bubbles: true }));
			});
			act(() => {
				searchBtn?.click();
			});
			const okLookup = window.document.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]');
			await act(async () => {
				okLookup?.click();
			});
			await flushTimers();
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith(
				'ap/show',
				{ uri: 'https://misskey.io/notes/remote-note-99' },
				undefined,
			);
			expect(navigate).toHaveBeenCalledWith('/notes/remote-note-99');
		});

		it('supports user search with offsetMode=true and @user/#tag shortcuts & direct jumps', async () => {
			const requestMock = installApiMock((endpoint, params) => {
				if (endpoint === 'users/search') {
					if (params?.offset) {
						return [makeUserDetailed({ id: 'u-p2', username: 'page2user', name: 'Page 2 User' })];
					}
					return Array.from({ length: 10 }, (_, idx) => (
						makeUserDetailed({ id: `u-s-${idx + 1}`, username: `user${idx + 1}`, name: `Found User ${idx + 1}` })
					));
				}
				return [];
			});

			const { bridge, navigate } = makeTestBridge({ fullPath: '/search?tab=user' });
			const container = mount(withProviders(createElement(PakkiSearchPage), bridge));
			await flushMicrotasks();

			// Typing @alice shows inline shortcut suggestion button
			const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
			const setInputValue = (val: string) => {
				const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
				setter?.call(input, val);
				input.dispatchEvent(new window.Event('input', { bubbles: true }));
			};

			act(() => {
				setInputValue('@alice');
			});
			const mentionShortcut = container.querySelector<HTMLButtonElement>('[data-pakki-search-shortcut="mention"] button');
			expect(mentionShortcut).not.toBeNull();
			act(() => {
				mentionShortcut?.click();
			});
			expect(navigate).toHaveBeenCalledWith('/@alice');

			// Typing #rust and clicking Search triggers openTagPageConfirm dialog -> navigates to /user-tags/rust
			act(() => {
				setInputValue('#rust');
			});
			const searchBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent === 'Search');
			act(() => {
				searchBtn?.click();
			});
			const okTag = window.document.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]');
			expect(okTag).not.toBeNull();
			await act(async () => {
				okTag?.click();
			});
			await flushTimers();
			expect(navigate).toHaveBeenCalledWith('/user-tags/rust');

			// Regular query searches users/search with offsetMode=true
			act(() => {
				setInputValue('alice');
			});
			await act(async () => {
				searchBtn?.click();
			});
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith(
				'users/search',
				expect.objectContaining({ query: 'alice', origin: 'combined', limit: 10 }),
				expect.any(AbortSignal),
			);
			expect(container.textContent).toContain('Found User 1');

			const loadMoreBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent?.includes('Load more'));
			await act(async () => {
				loadMoreBtn?.click();
			});
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith(
				'users/search',
				expect.objectContaining({ query: 'alice', offset: 10 }),
				expect.any(AbortSignal),
			);
			expect(container.textContent).toContain('Page 2 User');
		});
	});

	describe('PakkiTagPage', () => {
		it('decodes tag param, queries notes/search-by-tag, renders PakkiNotesTimeline with controls, and triggers openPostWithHashtag', async () => {
			const setPageMetadata = vi.fn();
			const openPostWithHashtag = vi.fn(async () => {});
			const openEmbedCode = vi.fn(async () => {});
			const { bridge } = makeTestBridge(
				{ fullPath: '/tags/%E3%81%BF%E3%81%99%E3%81%8D%E3%83%BC' },
				{ setPageMetadata, openPostWithHashtag, openEmbedCode },
			);

			const requestMock = installApiMock((endpoint) => {
				if (endpoint === 'notes/search-by-tag') {
					return [makeNote({ id: 'tag-n1', text: 'Tagged note hello' })];
				}
				return [];
			});

			const container = mount(
				withProviders(createElement(PakkiTagPage, { tag: '%E3%81%BF%E3%81%99%E3%81%8D%E3%83%BC' }), bridge),
			);
			await flushMicrotasks();

			expect(setPageMetadata).toHaveBeenCalledWith({ title: 'みすきー', icon: 'ti ti-hash' });
			expect(requestMock).toHaveBeenCalledWith(
				'notes/search-by-tag',
				expect.objectContaining({ tag: 'みすきー', limit: 10 }),
				expect.any(AbortSignal),
			);
			expect(container.querySelector('[data-pakki-notes-timeline="true"]')).not.toBeNull();
			expect(container.querySelector('[data-pakki-pagination-control="true"]')).not.toBeNull();
			expect(container.textContent).toContain('Tagged note hello');

			// Sticky compose button calls openPostWithHashtag(decodedTag) and reloads timeline
			const postBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent?.includes('Post to hashtag'));
			expect(postBtn).not.toBeUndefined();
			await act(async () => {
				postBtn?.click();
			});
			await flushMicrotasks();
			expect(openPostWithHashtag).toHaveBeenCalledWith('みすきー');
			expect(requestMock.mock.calls.filter(([ep]) => ep === 'notes/search-by-tag')).toHaveLength(2);

			// Header more menu triggers openEmbedCode('tags', decodedTag)
			const moreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="More"]');
			act(() => {
				moreBtn?.click();
			});
			const embedItem = Array.from(window.document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
				.find((el) => el.textContent?.includes('Embed'));
			expect(embedItem).not.toBeUndefined();
			act(() => {
				embedItem?.click();
			});
			expect(openEmbedCode).toHaveBeenCalledWith('tags', 'みすきー');

			// Guest view hides sticky compose button
			const guestBridge = makeTestBridge({ fullPath: '/tags/hello%20world', user: null }).bridge;
			const guestContainer = mount(
				withProviders(createElement(PakkiTagPage, { tag: 'hello%20world' }), guestBridge),
			);
			await flushMicrotasks();
			expect(Array.from(guestContainer.querySelectorAll('button')).some((b) => b.textContent?.includes('Post to hashtag'))).toBe(false);
		});
	});

	describe('PakkiAnnouncementsPage', () => {
		it('paginates current/past announcements, renders MFM/images/unread state, and marks read with confirmation & local sync', async () => {
			const setPageMetadata = vi.fn();
			const markAnnouncementReadLocally = vi.fn();
			const { bridge } = makeTestBridge(
				{
					fullPath: '/announcements',
					user: {
						id: 'me-1',
						username: 'viewer',
						name: 'Viewer',
						avatarUrl: TINY_IMG,
						followingCount: 5,
						followersCount: 10,
						chatAvailable: true,
						hasUnreadNotification: false,
						unreadNotificationsCount: 0,
						hasUnreadChatMessages: false,
						hasUnreadAnnouncement: true,
					},
				},
				{ setPageMetadata, markAnnouncementReadLocally },
			);

			const requestMock = installApiMock((endpoint, params) => {
				if (endpoint === 'announcements') {
					if (params?.isActive === false) {
						return [makeAnnouncement({ id: 'ann-past', title: 'Old Update', text: 'Archived', isRead: true })];
					}
					return [
						makeAnnouncement({
							id: 'ann-1',
							title: 'Important Alert',
							text: 'Check **this** update',
							imageUrl: TINY_IMG,
							icon: 'warning',
							forYou: true,
							needConfirmationToRead: true,
							isRead: false,
						}),
					];
				}
				if (endpoint === 'i/read-announcement') {
					return undefined;
				}
				return [];
			});

			const container = mount(withProviders(createElement(PakkiAnnouncementsPage), bridge));
			await flushMicrotasks();

			expect(setPageMetadata).toHaveBeenCalledWith({ title: 'Announcements', icon: 'ti ti-speakerphone' });
			expect(requestMock).toHaveBeenCalledWith(
				'announcements',
				expect.objectContaining({ isActive: true, limit: 10 }),
				expect.any(AbortSignal),
			);
			expect(container.textContent).toContain('Unread announcements');
			expect(container.textContent).toContain('For you');
			expect(container.textContent).toContain('Important Alert');
			expect(container.querySelector('[data-pakki-announcement-unread="true"]')).not.toBeNull();
			expect(Array.from(container.querySelectorAll('img')).some((img) => img.getAttribute('src') === TINY_IMG)).toBe(true);
			expect(container.querySelector('b')?.textContent).toBe('this');

			// Click Got it -> shows readConfirmText dialog -> confirm -> optimistic isRead + API + local sync
			const gotItBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent?.includes('Got it'));
			expect(gotItBtn).not.toBeUndefined();
			act(() => {
				gotItBtn?.click();
			});

			const dialogText = window.document.body.textContent ?? '';
			expect(dialogText).toContain('Mark "Important Alert" as read');

			const okBtn = window.document.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]');
			await act(async () => {
				okBtn?.click();
			});
			await flushTimers();
			await flushMicrotasks();

			expect(markAnnouncementReadLocally).toHaveBeenCalledWith('ann-1');
			expect(requestMock).toHaveBeenCalledWith('i/read-announcement', { announcementId: 'ann-1' }, undefined);
			expect(container.querySelector('[data-pakki-announcement-unread="true"]')).toBeNull();

			// Switch to Past tab -> fetches isActive: false
			const pastTab = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent === 'Past');
			act(() => {
				pastTab?.click();
			});
			await flushMicrotasks();
			expect(requestMock).toHaveBeenCalledWith(
				'announcements',
				expect.objectContaining({ isActive: false, limit: 10 }),
				expect.any(AbortSignal),
			);
			expect(container.textContent).toContain('Old Update');
		});

		it('fetches single announcement via announcements/show when announcementId is passed', async () => {
			const setPageMetadata = vi.fn();
			const markAnnouncementReadLocally = vi.fn();
			const { bridge } = makeTestBridge(
				{ fullPath: '/announcements/ann-detail' },
				{ setPageMetadata, markAnnouncementReadLocally },
			);

			const requestMock = installApiMock((endpoint, params) => {
				if (endpoint === 'announcements/show' && params?.announcementId === 'ann-detail') {
					return makeAnnouncement({
						id: 'ann-detail',
						title: 'Single Notice',
						text: 'Details **body**',
						needConfirmationToRead: false,
						isRead: false,
					});
				}
				return undefined;
			});

			const container = mount(
				withProviders(createElement(PakkiAnnouncementsPage, { announcementId: 'ann-detail' }), bridge),
			);
			await flushMicrotasks();

			expect(requestMock).toHaveBeenCalledWith('announcements/show', { announcementId: 'ann-detail' }, undefined);
			expect(setPageMetadata).toHaveBeenLastCalledWith({ title: 'Single Notice', icon: 'ti ti-speakerphone' });
			expect(container.textContent).toContain('Single Notice');

			const gotItBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((b) => b.textContent?.includes('Got it'));
			await act(async () => {
				gotItBtn?.click();
			});
			await flushMicrotasks();

			expect(markAnnouncementReadLocally).toHaveBeenCalledWith('ann-detail');
			expect(requestMock).toHaveBeenCalledWith('i/read-announcement', { announcementId: 'ann-detail' }, undefined);
			expect(container.querySelector('[data-pakki-announcement-unread="true"]')).toBeNull();
		});
	});

	describe('PakkiSearchPage pakkiKey multi-page history restoration', () => {
		it('restores 4 paginated search pages synchronously on Back without re-fetching page 1', async () => {
			const { clearPakkiPaginatorHistoryCache } = await import('../src/pages/shared/use-pakki-paginator.js');
			const prevState = window.history.state;
			clearPakkiPaginatorHistoryCache();

			const makeBatch = (pageIdx: number) => Array.from({ length: 10 }, (_, idx) => {
				const num = 40 - (pageIdx * 10 + idx);
				return makeNote({
					id: `s-${String(num).padStart(2, '0')}`,
					text: `Search hit #${num}`,
				});
			});

			let searchCalls = 0;
			installApiMock((endpoint, params) => {
				if (endpoint === 'notes/search') {
					searchCalls += 1;
					if (!params?.untilId) return makeBatch(0);
					if (params.untilId === 's-31') return makeBatch(1);
					if (params.untilId === 's-21') return makeBatch(2);
					if (params.untilId === 's-11') return makeBatch(3);
				}
				return [];
			});

			const searchHistoryKey = '/search?q=cat#hist-1';
			window.history.replaceState({ pakkiKey: searchHistoryKey, pakkiNavIdx: 1 }, '');
			const { bridge } = makeTestBridge({ fullPath: '/search?q=cat', enableInfiniteScroll: false });

			try {
				const renderSearch = () => createElement(
					'div',
					{ 'data-test-scroller': 'true', style: { overflowY: 'auto', height: '800px' } },
					withProviders(createElement(PakkiSearchPage), bridge),
				);
				const container = mount(renderSearch());
				const getScroller = () => container.querySelector<HTMLElement>('[data-test-scroller="true"]')!;
				Object.defineProperty(getScroller(), 'clientHeight', { value: 800, configurable: true });
				getScroller().getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
				const root = roots.at(-1)!;
				await flushMicrotasks();
				expect(searchCalls).toBe(1);

				for (let step = 0; step < 3; step += 1) {
					const moreBtn = container.querySelector<HTMLButtonElement>('[data-pakki-infinite-sentinel] button')
						?? Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => /load more/i.test(b.textContent ?? ''));
					expect(moreBtn).toBeDefined();
					await act(async () => {
						moreBtn?.click();
					});
					await flushMicrotasks();
				}
				expect(searchCalls).toBe(4);
				const vlist1 = container.querySelector<HTMLElement>('[data-virtual-list]')!;
				expect(vlist1.getAttribute('data-total-items')).toBe('40');
				vlist1.getBoundingClientRect = () => new DOMRect(0, -getScroller().scrollTop, 600, 5600);

				await act(async () => {
					getScroller().scrollTop = 5000;
					getScroller().dispatchEvent(new window.Event('scroll'));
					await new Promise((r) => window.requestAnimationFrame(r));
				});
				expect(container.textContent).toContain('Search hit #1');

				act(() => {
					window.dispatchEvent(new window.Event('pakki:before-history-save'));
					window.history.replaceState({ pakkiKey: '/notes/s-05#detail', pakkiNavIdx: 2 }, '');
					root.render(createElement('div', null, 'detail'));
				});

				act(() => {
					window.history.replaceState({ pakkiKey: searchHistoryKey, pakkiNavIdx: 1 }, '');
					root.render(renderSearch());
				});
				Object.defineProperty(getScroller(), 'clientHeight', { value: 800, configurable: true });
				getScroller().getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
				await flushMicrotasks();

				expect(searchCalls).toBe(4);
				const vlist2 = container.querySelector<HTMLElement>('[data-virtual-list]')!;
				expect(vlist2.getAttribute('data-total-items')).toBe('40');
				expect(container.textContent).toContain('Search hit #40');
				vlist2.getBoundingClientRect = () => new DOMRect(0, -getScroller().scrollTop, 600, 5600);

				await act(async () => {
					getScroller().scrollTop = 5000;
					getScroller().dispatchEvent(new window.Event('scroll'));
					await new Promise((r) => window.requestAnimationFrame(r));
				});
				expect(container.textContent).toContain('Search hit #1');
			} finally {
				clearPakkiPaginatorHistoryCache();
				window.history.replaceState(prevState, '');
			}
		});

		it('preserves multi-page search snapshot on Back when non-default Oldest sort was active', async () => {
			const { clearPakkiPaginatorHistoryCache } = await import('../src/pages/shared/use-pakki-paginator.js');
			const prevState = window.history.state;
			clearPakkiPaginatorHistoryCache();

			let searchCalls = 0;
			installApiMock((endpoint, params) => {
				if (endpoint === 'notes/search') {
					searchCalls += 1;
					if (params?.sinceId === '0') {
						return Array.from({ length: 10 }, (_, idx) => makeNote({
							id: `so-${String(idx + 1).padStart(2, '0')}`,
							text: `Oldest search #${idx + 1}`,
						}));
					}
					if (params?.sinceId === 'so-10') {
						return Array.from({ length: 10 }, (_, idx) => makeNote({
							id: `so-${String(idx + 11).padStart(2, '0')}`,
							text: `Oldest search #${idx + 11}`,
						}));
					}
					return Array.from({ length: 10 }, (_, idx) => makeNote({
						id: `sn-${String(40 - idx).padStart(2, '0')}`,
						text: `Newest search #${40 - idx}`,
					}));
				}
				return [];
			});

			const searchHistoryKey = '/search?q=cat#hist-oldest';
			window.history.replaceState({ pakkiKey: searchHistoryKey, pakkiNavIdx: 1 }, '');
			const { bridge } = makeTestBridge({ fullPath: '/search?q=cat', enableInfiniteScroll: false });

			try {
				const container = mount(withProviders(createElement(PakkiSearchPage), bridge));
				const root = roots.at(-1)!;
				await flushMicrotasks();
				expect(searchCalls).toBe(1);

				const sortCombo = container.querySelector<HTMLElement>('[data-pakki-pagination-control] [role="combobox"]')!;
				expect(sortCombo).not.toBeNull();
				await act(async () => {
					sortCombo.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
				});
				await flushMicrotasks();

				const oldestOpt = Array.from(window.document.querySelectorAll<HTMLElement>('[role="option"]'))
					.find((el) => /oldest/i.test((el.textContent ?? '').trim()));
				expect(oldestOpt).toBeDefined();
				await act(async () => {
					oldestOpt?.click();
				});
				await flushMicrotasks();
				expect(searchCalls).toBe(2);

				const moreBtn = container.querySelector<HTMLButtonElement>('[data-pakki-infinite-sentinel] button')!;
				await act(async () => {
					moreBtn.click();
				});
				await flushMicrotasks();
				expect(searchCalls).toBe(3);
				expect(container.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('20');

				act(() => {
					window.dispatchEvent(new window.Event('pakki:before-history-save'));
					window.history.replaceState({ pakkiKey: '/notes/so-15#detail', pakkiNavIdx: 2 }, '');
					root.render(createElement('div', null, 'detail'));
				});

				act(() => {
					window.history.replaceState({ pakkiKey: searchHistoryKey, pakkiNavIdx: 1 }, '');
					root.render(withProviders(createElement(PakkiSearchPage), bridge));
				});
				await flushMicrotasks();

				expect(searchCalls).toBe(3);
				expect(container.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('20');
				expect(container.querySelector('[data-pakki-pagination-control] [role="combobox"]')?.textContent).toMatch(/oldest/i);
			} finally {
				clearPakkiPaginatorHistoryCache();
				window.history.replaceState(prevState, '');
			}
		});

		it('preserves filtered multi-page note search results and restores shell scrollTop on Back', async () => {
			initRouter();
			const prevState = window.history.state;
			const prevPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
			const rowHeight = 140;
			const makeBatch = (pageIdx: number) => Array.from({ length: 10 }, (_, idx) => {
				const num = 20 - (pageIdx * 10 + idx);
				return makeNote({
					id: `ns-${String(num).padStart(2, '0')}`,
					text: `Filtered note #${num}`,
				});
			});

			let noteSearchCalls = 0;
			const noteSearchParams: Array<Record<string, unknown> | undefined> = [];
			installApiMock((endpoint, params) => {
				if (endpoint === 'notes/search') {
					noteSearchCalls += 1;
					noteSearchParams.push(params);
					if (!params?.untilId) return makeBatch(0);
					if (params.untilId === 'ns-11') return makeBatch(1);
				}
				return [];
			});

			const makeLiveBridge = (fullPath: string) => makeTestBridge(
				{ fullPath, enableInfiniteScroll: false, federation: 'all', noteSearchableScope: 'global' },
				{ navigate: (path, opts) => navigateTo(path, opts) },
			).bridge;

			const shellEl = window.document.createElement('div');
			shellEl.setAttribute('data-pakki-shell', 'true');
			shellEl.style.overflowY = 'auto';
			shellEl.style.height = '600px';
			Object.defineProperty(shellEl, 'clientHeight', { value: 600, configurable: true });
			Object.defineProperty(shellEl, 'scrollHeight', { value: 3600, configurable: true });
			shellEl.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
			window.document.body.appendChild(shellEl);
			containers.push(shellEl);
			const root = createRoot(shellEl);
			roots.push(root);

			const attachVirtualGeometry = () => {
				const vlist = shellEl.querySelector<HTMLElement>('[data-virtual-list]');
				if (!vlist) return;
				const headerHeight = 200;
				const total = Number(vlist.getAttribute('data-total-items') ?? '0');
				vlist.getBoundingClientRect = () => new DOMRect(0, headerHeight - shellEl.scrollTop, 600, total * rowHeight);
				const rows = Array.from(vlist.querySelectorAll<HTMLElement>('[data-virtual-item]'));
				rows.forEach((row) => {
					const id = row.getAttribute('data-virtual-item') ?? '';
					const num = Number.parseInt(id.replace('ns-', ''), 10);
					const index = Number.isFinite(num) ? 20 - num : 0;
					row.getBoundingClientRect = () => new DOMRect(0, headerHeight + index * rowHeight - shellEl.scrollTop, 600, rowHeight);
				});
			};

			try {
				bindShellScrollElement(shellEl, { deferRouteScroll: true });
				navigateTo('/search?q=cat');
				const initialPath = getCurrentFullPath();
				await act(async () => {
					root.render(withProviders(createElement(PakkiSearchPage), makeLiveBridge(initialPath)));
				});
				commitRouteScroll(initialPath);
				await flushMicrotasks();
				expect(noteSearchCalls).toBe(1);

				const optionsToggle = Array.from(shellEl.querySelectorAll<HTMLButtonElement>('button'))
					.find((b) => b.textContent?.includes('Options'));
				await act(async () => {
					optionsToggle?.click();
				});
				const localRadio = Array.from(shellEl.querySelectorAll<HTMLElement>('[role="radio"]'))
					.find((b) => b.textContent?.trim() === 'Local');
				expect(localRadio).toBeDefined();
				await act(async () => {
					localRadio?.click();
				});
				const submitBtn = Array.from(shellEl.querySelectorAll<HTMLButtonElement>('button'))
					.find((b) => b.textContent?.trim() === 'Search');
				await act(async () => {
					submitBtn?.click();
				});
				const replacedPath = getCurrentFullPath();
				await act(async () => {
					root.render(withProviders(createElement(PakkiSearchPage), makeLiveBridge(replacedPath)));
				});
				commitRouteScroll(replacedPath);
				await flushMicrotasks();
				expect(noteSearchCalls).toBe(2);
				expect(noteSearchParams.at(-1)?.host).toBe('.');

				const moreBtn = shellEl.querySelector<HTMLButtonElement>('[data-pakki-infinite-sentinel] button')!;
				await act(async () => {
					moreBtn.click();
				});
				await flushMicrotasks();
				expect(noteSearchCalls).toBe(3);
				expect(shellEl.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('20');

				attachVirtualGeometry();
				await act(async () => {
					shellEl.scrollTop = 1320;
					shellEl.dispatchEvent(new window.Event('scroll'));
					await new Promise((r) => window.requestAnimationFrame(r));
				});
				attachVirtualGeometry();
				expect(shellEl.scrollTop).toBe(1320);

				navigateTo('/notes/ns-09');
				await act(async () => {
					root.render(createElement('div', null, 'note detail'));
				});
				commitRouteScroll('/notes/ns-09');
				expect(shellEl.scrollTop).toBe(0);

				const popDone = new Promise<void>((resolve) => {
					window.addEventListener('popstate', () => resolve(), { once: true });
				});
				goBack();
				await popDone;
				const backPath = getCurrentFullPath();
				await act(async () => {
					root.render(withProviders(createElement(PakkiSearchPage), makeLiveBridge(backPath)));
				});
				attachVirtualGeometry();
				commitRouteScroll(backPath);
				await act(async () => {
					await new Promise((r) => window.requestAnimationFrame(r));
				});
				await flushMicrotasks();

				expect(noteSearchCalls).toBe(3);
				expect(shellEl.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('20');
				const restoredLocalRadio = Array.from(shellEl.querySelectorAll<HTMLElement>('[role="radio"]'))
					.find((b) => b.textContent?.trim() === 'Local');
				expect(restoredLocalRadio?.getAttribute('aria-checked')).toBe('true');
				expect(shellEl.scrollTop).toBe(1320);
			} finally {
				bindShellScrollElement(null);
				window.history.replaceState(prevState, '', prevPath);
			}
		});

		it('preserves paginated user search results and restores shell scrollTop on Back', async () => {
			initRouter();
			const prevState = window.history.state;
			const prevPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
			const rowHeight = 120;
			let userSearchCalls = 0;
			installApiMock((endpoint, params) => {
				if (endpoint === 'users/search') {
					userSearchCalls += 1;
					const offset = typeof params?.offset === 'number' ? params.offset : 0;
					return Array.from({ length: 10 }, (_, idx) => {
						const num = offset + idx + 1;
						return makeUserDetailed({
							id: `u-${String(num).padStart(2, '0')}`,
							username: `alice${num}`,
							name: `Alice ${num}`,
						});
					});
				}
				return [];
			});

			const makeLiveBridge = (fullPath: string) => makeTestBridge(
				{ fullPath, enableInfiniteScroll: false, federation: 'all' },
				{ navigate: (path, opts) => navigateTo(path, opts) },
			).bridge;

			const shellEl = window.document.createElement('div');
			shellEl.setAttribute('data-pakki-shell', 'true');
			shellEl.style.overflowY = 'auto';
			shellEl.style.height = '600px';
			Object.defineProperty(shellEl, 'clientHeight', { value: 600, configurable: true });
			Object.defineProperty(shellEl, 'scrollHeight', { value: 3000, configurable: true });
			shellEl.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
			window.document.body.appendChild(shellEl);
			containers.push(shellEl);
			const root = createRoot(shellEl);
			roots.push(root);

			const attachUserGeometry = () => {
				const headerHeight = 180;
				const cards = Array.from(shellEl.querySelectorAll<HTMLElement>('[data-pakki-user-card]'));
				cards.forEach((card, idx) => {
					card.getBoundingClientRect = () => new DOMRect(0, headerHeight + idx * rowHeight - shellEl.scrollTop, 600, rowHeight);
				});
			};

			try {
				bindShellScrollElement(shellEl, { deferRouteScroll: true });
				navigateTo('/search?tab=user&q=alice');
				const initialPath = getCurrentFullPath();
				await act(async () => {
					root.render(withProviders(createElement(PakkiSearchPage), makeLiveBridge(initialPath)));
				});
				commitRouteScroll(initialPath);
				await flushMicrotasks();
				expect(userSearchCalls).toBe(1);

				const moreBtn = Array.from(shellEl.querySelectorAll<HTMLButtonElement>('button'))
					.find((b) => /load more/i.test(b.textContent ?? ''))!;
				await act(async () => {
					moreBtn.click();
				});
				await flushMicrotasks();
				expect(userSearchCalls).toBe(2);
				expect(shellEl.querySelectorAll('[data-pakki-user-card]')).toHaveLength(20);

				attachUserGeometry();
				await act(async () => {
					shellEl.scrollTop = 840;
					shellEl.dispatchEvent(new window.Event('scroll'));
				});
				expect(shellEl.scrollTop).toBe(840);

				navigateTo('/@alice8');
				await act(async () => {
					root.render(createElement('div', null, 'profile'));
				});
				commitRouteScroll('/@alice8');
				expect(shellEl.scrollTop).toBe(0);

				const popDone = new Promise<void>((resolve) => {
					window.addEventListener('popstate', () => resolve(), { once: true });
				});
				goBack();
				await popDone;
				const backPath = getCurrentFullPath();
				await act(async () => {
					root.render(withProviders(createElement(PakkiSearchPage), makeLiveBridge(backPath)));
				});
				attachUserGeometry();
				commitRouteScroll(backPath);
				await act(async () => {
					await new Promise((r) => window.requestAnimationFrame(r));
				});
				await flushMicrotasks();

				expect(userSearchCalls).toBe(2);
				expect(shellEl.querySelectorAll('[data-pakki-user-card]')).toHaveLength(20);
				expect(shellEl.scrollTop).toBe(840);
			} finally {
				bindShellScrollElement(null);
				window.history.replaceState(prevState, '', prevPath);
			}
		});

		it('resets scrollTop to 0 on new query submit, filter change, tab switch, and manual reload', async () => {
			initRouter();
			const prevState = window.history.state;
			const prevPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
			installApiMock((endpoint) => {
				if (endpoint === 'notes/search') {
					return Array.from({ length: 10 }, (_, idx) => makeNote({ id: `r-${idx}`, text: `Hit ${idx}` }));
				}
				if (endpoint === 'users/search') {
					return Array.from({ length: 10 }, (_, idx) => makeUserDetailed({ id: `ru-${idx}`, username: `u${idx}` }));
				}
				return [];
			});

			const makeLiveBridge = (fullPath: string) => makeTestBridge(
				{ fullPath, enableInfiniteScroll: false, federation: 'all', noteSearchableScope: 'global' },
				{ navigate: (path, opts) => navigateTo(path, opts) },
			).bridge;

			const shellEl = window.document.createElement('div');
			shellEl.setAttribute('data-pakki-shell', 'true');
			shellEl.style.overflowY = 'auto';
			shellEl.style.height = '600px';
			Object.defineProperty(shellEl, 'clientHeight', { value: 600, configurable: true });
			Object.defineProperty(shellEl, 'scrollHeight', { value: 3000, configurable: true });
			shellEl.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
			shellEl.scroll = (opts?: ScrollToOptions | number, y?: number) => {
				if (typeof opts === 'number') shellEl.scrollTop = y ?? opts;
				else if (opts?.top != null) shellEl.scrollTop = opts.top;
			};
			window.document.body.appendChild(shellEl);
			containers.push(shellEl);
			const root = createRoot(shellEl);
			roots.push(root);

			try {
				bindShellScrollElement(shellEl, { deferRouteScroll: true });
				navigateTo('/search?q=first');
				const initialPath = getCurrentFullPath();
				await act(async () => {
					root.render(withProviders(createElement(PakkiSearchPage), makeLiveBridge(initialPath)));
				});
				commitRouteScroll(initialPath);
				await flushMicrotasks();

				const setNativeValue = (el: HTMLInputElement, value: string) => {
					const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
					setter?.call(el, value);
					el.dispatchEvent(new window.Event('input', { bubbles: true }));
				};

				shellEl.scrollTop = 900;
				const searchInput = shellEl.querySelector<HTMLInputElement>('input[type="search"]')!;
				await act(async () => {
					setNativeValue(searchInput, 'second');
				});
				const submitBtn = Array.from(shellEl.querySelectorAll<HTMLButtonElement>('button'))
					.find((b) => b.textContent?.trim() === 'Search')!;
				await act(async () => {
					submitBtn.click();
				});
				await flushMicrotasks();
				expect(shellEl.scrollTop).toBe(0);

				shellEl.scrollTop = 900;
				const reloadBtn = shellEl.querySelector<HTMLButtonElement>('[data-pakki-pagination-control] button')!;
				await act(async () => {
					reloadBtn.click();
				});
				await flushMicrotasks();
				expect(shellEl.scrollTop).toBe(0);

				shellEl.scrollTop = 900;
				const optionsToggle = Array.from(shellEl.querySelectorAll<HTMLButtonElement>('button'))
					.find((b) => b.textContent?.includes('Options'));
				await act(async () => {
					optionsToggle?.click();
				});
				const localRadio = Array.from(shellEl.querySelectorAll<HTMLElement>('[role="radio"]'))
					.find((b) => b.textContent?.trim() === 'Local');
				expect(localRadio).toBeDefined();
				await act(async () => {
					localRadio?.click();
				});
				await act(async () => {
					submitBtn.click();
				});
				await flushMicrotasks();
				expect(shellEl.scrollTop).toBe(0);

				shellEl.scrollTop = 900;
				const usersTab = Array.from(shellEl.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
					.find((b) => b.textContent?.trim() === 'Users')
					?? Array.from(shellEl.querySelectorAll<HTMLButtonElement>('button'))
						.find((b) => b.textContent?.trim() === 'Users');
				await act(async () => {
					usersTab?.click();
				});
				await flushMicrotasks();
				expect(shellEl.scrollTop).toBe(0);

				shellEl.scrollTop = 900;
				const localOriginRadio = Array.from(shellEl.querySelectorAll<HTMLElement>('[role="radio"]'))
					.find((b) => b.textContent?.trim() === 'Local');
				expect(localOriginRadio).toBeDefined();
				await act(async () => {
					localOriginRadio?.click();
				});
				await flushMicrotasks();
				expect(shellEl.scrollTop).toBe(0);
			} finally {
				bindShellScrollElement(null);
				window.history.replaceState(prevState, '', prevPath);
			}
		});
	});

	it('renders /explore and /announcements from peer SWR snapshots in 0ms and silently revalidates', async () => {
		clearPakkiPaginatorHistoryCache();
		clearPakkiPaginatorPeerSwrCache();
		let exploreCalls = 0;
		let resolveExplore!: (items: unknown[]) => void;
		let announceCalls = 0;
		let resolveAnnounce!: (items: unknown[]) => void;
		installApiMock((endpoint) => {
			if (endpoint === 'notes/featured') {
				exploreCalls += 1;
				if (exploreCalls === 1) return [makeNote({ id: 'exp-1', text: 'Cached explore note' })];
				return new Promise((resolve) => { resolveExplore = resolve; });
			}
			if (endpoint === 'announcements') {
				announceCalls += 1;
				if (announceCalls === 1) {
					return [{
						id: 'ann-1',
						createdAt: '2026-12-28T00:00:00.000Z',
						updatedAt: null,
						title: 'Cached announcement',
						text: 'Cached body',
						imageUrl: null,
						icon: 'info',
						display: 'normal',
						needConfirmationToRead: false,
						forYou: false,
						isRead: false,
						silence: false,
					}];
				}
				return new Promise((resolve) => { resolveAnnounce = resolve; });
			}
			return [];
		});

		const tb = makeTestBridge();
		const prevState = window.history.state;
		try {
			window.history.replaceState({ pakkiKey: '/explore#swr-1', pakkiNavIdx: 1 }, '');
			const e1 = mount(withProviders(createElement(PakkiExplorePage), tb.bridge));
			await flushMicrotasks();
			expect(e1.textContent).toContain('Cached explore note');
			act(() => { roots.pop()!.unmount(); });

			window.history.replaceState({ pakkiKey: '/explore#swr-2', pakkiNavIdx: 2 }, '');
			const e2 = mount(withProviders(createElement(PakkiExplorePage), tb.bridge));
			expect(e2.textContent).toContain('Cached explore note');
			await act(async () => {
				resolveExplore([makeNote({ id: 'exp-2', text: 'Fresh explore note' })]);
			});
			await flushMicrotasks();
			expect(e2.textContent).toContain('Fresh explore note');

			window.history.replaceState({ pakkiKey: '/announcements#swr-1', pakkiNavIdx: 3 }, '');
			const a1 = mount(withProviders(createElement(PakkiAnnouncementsPage), tb.bridge));
			await flushMicrotasks();
			expect(a1.textContent).toContain('Cached announcement');
			act(() => { roots.pop()!.unmount(); });

			window.history.replaceState({ pakkiKey: '/announcements#swr-2', pakkiNavIdx: 4 }, '');
			const a2 = mount(withProviders(createElement(PakkiAnnouncementsPage), tb.bridge));
			expect(a2.textContent).toContain('Cached announcement');
			await act(async () => {
				resolveAnnounce([{
					id: 'ann-2',
					createdAt: '2026-12-29T00:00:00.000Z',
					updatedAt: null,
					title: 'Fresh announcement',
					text: 'Fresh body',
					imageUrl: null,
					icon: 'info',
					display: 'normal',
					needConfirmationToRead: false,
					forYou: false,
					isRead: false,
					silence: false,
				}]);
			});
			await flushMicrotasks();
			expect(a2.textContent).toContain('Fresh announcement');
		} finally {
			clearPakkiPaginatorPeerSwrCache();
			clearPakkiPaginatorHistoryCache();
			window.history.replaceState(prevState, '');
		}
	});
});
