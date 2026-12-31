/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore, getPakkiNote, invalidatePakkiTimelineCache, markPakkiNoteDeleted } from '../src/core/entity-store.js';
import { setAccount } from '../src/runtime/session.js';
import type { AccountWithToken } from '../src/runtime/session.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import {
	FIRST_FETCH_LIMIT,
	MAX_ITEMS,
	MAX_QUEUE_ITEMS,
	PAKKI_MAX_PEER_SWR_ITEMS,
	PAKKI_MAX_PEER_SWR_SLOTS,
	PakkiDateSeparator,
	PakkiFollowButton,
	PakkiNotesTimeline,
	PakkiPaginationControl,
	PakkiResult,
	PakkiStreamingNotesTimeline,
	PakkiUserCard,
	PakkiUserCardMini,
	PakkiUserList,
	SECOND_FETCH_LIMIT,
	clearPakkiPaginatorHistoryCache,
	clearPakkiPaginatorPeerSwrCache,
	computeDateSeparatorPair,
	decodePathSegment,
	getPakkiPaginatorPeerSwrEntryCount,
	isPakkiUserFollowersVisibleForMe,
	isPakkiUserFollowingVisibleForMe,
	usePakkiPageMetadata,
	usePakkiPaginator,
} from '../src/pages/shared/index.js';
import { PakkiTimelinePage } from '../src/pages/timeline/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiPaginatorConfig, PakkiPaginatorHandle } from '../src/pages/shared/index.js';
import type { PakkiNoteContextValue } from '../src/note/index.js';
import type { PakkiMfmContextValue } from '../src/mfm/index.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiPageMetadataInput,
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
		},
		instanceName: 'PakkiNet',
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
		enablePullToRefresh: true,
		enableInfiniteScroll: true,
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

function makeTestBridge(snapshotOverrides: Partial<PakkiSnapshot> = {}, actionOverrides: Partial<PakkiBridgeActions> = {}) {
	let snapshot = makeSnapshot(snapshotOverrides);
	const snapshotListeners = new Set<() => void>();
	const globalEventListeners = new Map<keyof PakkiGlobalEventMap, Set<(payload: never) => void>>();

	const navigate = vi.fn((path: string) => {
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

	const emitGlobalEvent = <K extends keyof PakkiGlobalEventMap>(
		event: K,
		payload: PakkiGlobalEventMap[K],
	) => {
		const set = globalEventListeners.get(event);
		if (!set) return;
		for (const listener of [...set]) {
			(listener as (p: PakkiGlobalEventMap[K]) => void)(payload);
		}
	};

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
		emitGlobalEvent,
		emitSnapshot: (next: Partial<PakkiSnapshot>) => {
			snapshot = { ...snapshot, ...next };
			for (const listener of [...snapshotListeners]) listener();
		},
	};
}

function withProviders(
	node: React.ReactElement,
	opts: {
		bridge?: PakkiBridge;
		mfmCtx?: PakkiMfmContextValue;
		noteCtx?: PakkiNoteContextValue;
	} = {},
): React.ReactElement {
	return createElement(
		PakkiHostProvider,
		{ bridge: opts.bridge ?? makeTestBridge().bridge },
		createElement(
			PakkiMfmProvider,
			{
				value: {
					localHost: 'example.com',
					localUrl: 'https://example.com',
					...opts.mfmCtx,
				},
			},
			createElement(
				PakkiNoteProvider,
				{
					value: {
						localHost: 'example.com',
						enableUrlPreview: false,
						...opts.noteCtx,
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
		description: 'Hello from **Pakki**',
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

function makeChannelStub() {
	const handlers = new Map<string, Set<(payload: unknown) => void>>();
	const connection: PakkiChannelConnection = {
		on: vi.fn((event, cb) => {
			let set = handlers.get(event);
			if (!set) {
				set = new Set();
				handlers.set(event, set);
			}
			set.add(cb);
		}),
		off: vi.fn((event, cb) => {
			handlers.get(event)?.delete(cb);
		}),
		send: vi.fn(),
		dispose: vi.fn(() => {
			handlers.clear();
		}),
	};
	const emit = (event: string, payload: unknown) => {
		for (const fn of [...(handlers.get(event) ?? [])]) {
			fn(payload);
		}
	};
	return { connection, emit };
}

function makeItems(start: number, count: number, dayOffsetStart = 0): Array<{ id: string; createdAt: string }> {
	return Array.from({ length: count }, (_, idx) => ({
		id: String(start + idx).padStart(4, '0'),
		createdAt: new Date(Date.UTC(2026, 2, 1 + dayOffsetStart, 12, idx, 0)).toISOString(),
	}));
}

async function flushMicrotasks(): Promise<void> {
	await act(async () => {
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

describe('route-url helpers', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		window.document.title = 'Initial';
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) el.remove();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		resetPakkiApiRuntime();
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
	});

	it('decodes valid path segments and safely falls back on malformed URI encoding', () => {
		expect(decodePathSegment('hello%20world')).toBe('hello world');
		expect(decodePathSegment('%E3%81%BF%E3%81%99%E3%81%8D%E3%83%BC')).toBe('みすきー');
		expect(decodePathSegment('%E0%A4%A')).toBe('%E0%A4%A');
	});

	it('delegates metadata via setPageMetadata and cleans up null on unmount', () => {
		const setPageMetadata = vi.fn();
		const { bridge } = makeTestBridge({}, { setPageMetadata });

		function Probe({ meta }: { meta: PakkiPageMetadataInput | null }) {
			usePakkiPageMetadata(meta);
			return createElement('div', null, meta?.title ?? 'none');
		}

		const container = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(Probe, { meta: { title: 'Explore', icon: 'ti ti-hash' } }),
			),
		);
		expect(setPageMetadata).toHaveBeenCalledTimes(1);
		expect(setPageMetadata).toHaveBeenCalledWith({ title: 'Explore', icon: 'ti ti-hash' });

		// Re-render with equivalent inline object does not trigger extra calls
		const root = roots[0]!;
		act(() => {
			root.render(
				createElement(PakkiHostProvider, { bridge },
					createElement(Probe, { meta: { title: 'Explore', icon: 'ti ti-hash' } }),
				),
			);
		});
		expect(setPageMetadata).toHaveBeenCalledTimes(1);

		// Unmount resets metadata to null
		act(() => {
			root.unmount();
		});
		roots.splice(0, 1);
		container.remove();
		expect(setPageMetadata).toHaveBeenLastCalledWith(null);
	});

	it('falls back to document.title formatting when bridge setPageMetadata is absent', () => {
		const { bridge, emitSnapshot } = makeTestBridge({ fullPath: '/', instanceName: 'PakkiNet' });

		function Probe({ meta }: { meta: PakkiPageMetadataInput | null }) {
			usePakkiPageMetadata(meta);
			return createElement('div', null, 'probe');
		}

		const container = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(Probe, { meta: { title: 'PakkiNet' } }),
			),
		);
		expect(window.document.title).toBe('PakkiNet');

		act(() => {
			emitSnapshot({ fullPath: '/explore' });
		});
		expect(window.document.title).toBe('PakkiNet | PakkiNet');

		const root = roots[0]!;
		act(() => {
			root.render(
				createElement(PakkiHostProvider, { bridge },
					createElement(Probe, { meta: { title: 'Notifications' } }),
				),
			);
		});
		expect(window.document.title).toBe('Notifications | PakkiNet');
		container.remove();
	});
});

describe('usePakkiPaginator & computeDateSeparatorPair', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) el.remove();
		clearPakkiEntityStore();
		resetPakkiApiRuntime();
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
	});

	function setupPaginator<T extends { id: string; createdAt?: string }>(
		initialConfig: PakkiPaginatorConfig<T>,
	): {
		getHandle: () => PakkiPaginatorHandle<T>;
		rerender: (nextConfig: PakkiPaginatorConfig<T>) => void;
	} {
		let latest!: PakkiPaginatorHandle<T>;

		function Harness({ cfg }: { cfg: PakkiPaginatorConfig<T> }) {
			latest = usePakkiPaginator(cfg);
			return createElement('div', null, String(latest.items.length));
		}

		mount(createElement(Harness, { cfg: initialConfig }));
		const root = roots[roots.length - 1]!;
		return {
			getHandle: () => latest,
			rerender: (nextConfig) => {
				act(() => {
					root.render(createElement(Harness, { cfg: nextConfig }));
				});
			},
		};
	}

	it('filters deleted posts from restored favorites and queued replies while keeping the reply itself', async () => {
		const removed = makeNote({ id: 'removed' });
		const reply = makeNote({ id: 'reply', replyId: removed.id, reply: removed });
		markPakkiNoteDeleted(removed.id);
		const { getHandle } = setupPaginator({
			endpoint: 'i/favorites',
			params: {},
			resume: {
				items: [{ id: '1', note: removed }, { id: '2', note: makeNote({ id: 'visible' }) }],
				aheadQueueItems: [{ id: '3', note: reply }],
				canFetchNewer: false, canFetchOlder: true,
			},
		});
		await flushMicrotasks();
		expect(getHandle().items.map(item => item.id)).toEqual(['2']);
		expect(getHandle().aheadQueueItems[0]?.note).toMatchObject({ id: 'reply', replyId: removed.id, reply: null });
		expect(reply.reply).toBe(removed);
	});

	it('fetches limit=15 initially and limit=30 with untilId on fetchOlder', async () => {
		const initialPage = makeItems(100, 15).reverse();
		const olderPage = makeItems(70, 30).reverse();
		const fetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => (
			params.untilId ? olderPage : initialPage
		));

		const { getHandle } = setupPaginator({
			endpoint: 'notes/timeline',
			params: { withReplies: true },
			fetcher,
		});
		await flushMicrotasks();

		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(fetcher.mock.calls[0]?.[1]).toEqual({ withReplies: true, limit: FIRST_FETCH_LIMIT });
		expect(getHandle().items).toHaveLength(15);
		expect(getHandle().fetching).toBe(false);
		expect(getHandle().canFetchOlder).toBe(true);

		const stableInit = getHandle().init;
		const stableFetchOlder = getHandle().fetchOlder;

		await act(async () => {
			await getHandle().fetchOlder();
		});

		expect(fetcher).toHaveBeenCalledTimes(2);
		expect(fetcher.mock.calls[1]?.[1]).toEqual({
			withReplies: true,
			limit: SECOND_FETCH_LIMIT,
			untilId: '0100',
		});
		expect(getHandle().items).toHaveLength(45);
		expect(getHandle().init).toBe(stableInit);
		expect(getHandle().fetchOlder).toBe(stableFetchOlder);
	});

	it('only pauses the affected direction and resets on a query change', async () => {
		const cfg = {
			endpoint: 'users/notes',
			params: {},
			fetcher: vi.fn(async () => makeItems(10, 1)),
		};
		const { getHandle } = setupPaginator(cfg);
		await flushMicrotasks();
		await act(() => getHandle().fetchOlder());
		expect(getHandle().autoFetchOlderPaused).toBe(true);
		expect(getHandle().autoFetchNewerPaused).toBe(false);
		await act(() => getHandle().fetchNewer({ catchUp: true }));
		expect(getHandle().autoFetchOlderPaused).toBe(true);
		await act(async () => getHandle().setSearchQuery('new'));
		expect(getHandle().autoFetchOlderPaused).toBe(false);
		expect(getHandle().autoFetchNewerPaused).toBe(false);
		expect(getHandle().canFetchOlder).toBe(true);
	});

	it('supports offsetMode pagination', async () => {
		const page1 = makeItems(1, 15);
		const page2 = makeItems(16, 10);
		const fetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => (
			params.offset ? page2 : page1
		));

		const { getHandle } = setupPaginator({
			endpoint: 'users',
			params: {},
			offsetMode: true,
			fetcher,
		});
		await flushMicrotasks();

		expect(fetcher.mock.calls[0]?.[1]).toEqual({ limit: 15 });

		await act(async () => {
			await getHandle().fetchOlder();
		});
		expect(fetcher.mock.calls[1]?.[1]).toEqual({ limit: 30, offset: 15 });
		expect(getHandle().items).toHaveLength(25);
	});

	it('supports initialDirection="newer" with sinceId="0" and fetchNewer', async () => {
		const initialBatch = makeItems(100, 15);
		const newerBatch = makeItems(115, 2);
		const fetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => (
			params.sinceId === '0' ? initialBatch : newerBatch
		));

		const { getHandle } = setupPaginator({
			endpoint: 'users/notes',
			params: { userId: 'u1' },
			initialDirection: 'newer',
			fetcher,
		});
		await flushMicrotasks();

		expect(fetcher.mock.calls[0]?.[1]).toEqual({ userId: 'u1', limit: 15, sinceId: '0' });
		expect(getHandle().canFetchNewer).toBe(true);
		expect(getHandle().canFetchOlder).toBe(false);

		await act(async () => {
			await getHandle().fetchNewer();
		});
		expect(fetcher.mock.calls[1]?.[1]).toEqual({
			userId: 'u1',
			limit: 30,
			sinceId: '0114',
		});
		expect(getHandle().items.slice(0, 2).map((x) => x.id)).toEqual(['0116', '0115']);
	});

	it('trims to MAX_ITEMS=30 on prepend and restores canFetchOlder', async () => {
		const initialBatch = makeItems(100, MAX_ITEMS).reverse();
		const fetcher = vi.fn(async () => initialBatch);

		const { getHandle } = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			noPaging: true,
			fetcher,
		});
		await flushMicrotasks();

		expect(getHandle().items).toHaveLength(MAX_ITEMS);
		expect(getHandle().canFetchOlder).toBe(false);

		act(() => {
			getHandle().prepend({ id: '0999', createdAt: '2026-03-02T00:00:00.000Z' });
		});

		expect(getHandle().items).toHaveLength(MAX_ITEMS);
		expect(getHandle().items[0]?.id).toBe('0999');
		expect(getHandle().items.at(-1)?.id).toBe('0101');
		expect(getHandle().canFetchOlder).toBe(true);
	});

	it('deduplicates enqueue and releaseQueue against items and queue and caps at MAX_QUEUE_ITEMS', async () => {
		const initialBatch = makeItems(100, 1);
		const fetcher = vi.fn(async () => initialBatch);
		const { getHandle } = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			fetcher,
		});
		await flushMicrotasks();

		act(() => {
			getHandle().enqueue({ id: '0100', createdAt: '2026-03-01T12:00:00.000Z' });
			getHandle().enqueue({ id: '0101', createdAt: '2026-03-01T12:01:00.000Z' });
			getHandle().enqueue({ id: '0101', createdAt: '2026-03-01T12:01:00.000Z' });
			getHandle().enqueue({ id: '0102', createdAt: '2026-03-01T12:02:00.000Z' });
		});

		expect(getHandle().aheadQueueCount).toBe(2);
		expect(getHandle().aheadQueueItems.map((x) => x.id)).toEqual(['0102', '0101']);

		act(() => {
			getHandle().releaseQueue();
		});
		expect(getHandle().aheadQueueCount).toBe(0);
		expect(getHandle().items.map((x) => x.id)).toEqual(['0102', '0101', '0100']);

		// Check MAX_QUEUE_ITEMS = 100 cap
		act(() => {
			for (let i = 0; i < MAX_QUEUE_ITEMS + 10; i++) {
				getHandle().enqueue({
					id: `q-${String(i).padStart(3, '0')}`,
					createdAt: '2026-03-01T12:00:00.000Z',
				});
			}
		});
		expect(getHandle().aheadQueueCount).toBe(MAX_QUEUE_ITEMS);
	});

	it('catches up into an existing queue without trimming the current reading window or skipping ahead to a live ID', async () => {
		const fetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			if (params.untilId) return makeItems(70, 30).reverse();
			if (params.sinceId === '0115') return makeItems(116, 30);
			if (params.sinceId === '0145') return makeItems(146, 3);
			return makeItems(100, 15).reverse();
		});
		const { getHandle } = setupPaginator({ endpoint: 'notes/timeline', params: {}, fetcher });
		await flushMicrotasks();
		await act(() => getHandle().fetchOlder());
		act(() => getHandle().enqueue(makeItems(115, 1)[0]!));
		const reading = getHandle().items;
		expect(reading).toHaveLength(45);
		await act(async () => {
			const pending = getHandle().fetchNewer({ catchUp: true, trim: true });
			getHandle().enqueue(makeItems(148, 1)[0]!);
			getHandle().enqueue(makeItems(149, 1)[0]!);
			await pending;
		});
		expect(getHandle().items).toBe(reading);
		expect(getHandle().aheadQueueItems.map(item => item.id)).toEqual(makeItems(115, 35).reverse().map(item => item.id));
		act(() => getHandle().releaseQueue());
		expect(getHandle().items.map(item => item.id)).toEqual(makeItems(120, MAX_ITEMS).reverse().map(item => item.id));
	});

	it('retries a failed catch-up from the last complete page despite newer live notes', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const fetcher = vi.fn(async (_ep: string, _params: Record<string, unknown>) => makeItems(103, 2))
			.mockResolvedValueOnce(makeItems(100, 1))
			.mockResolvedValueOnce(makeItems(101, 2))
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValueOnce(makeItems(101, 2));
		const { getHandle } = setupPaginator({ endpoint: 'notes/timeline', params: {}, subsequentLimit: 2, fetcher });
		await flushMicrotasks();
		const initial = getHandle().items;
		await act(() => getHandle().fetchNewer({ catchUp: true }));
		expect(getHandle().items).toBe(initial);
		expect(getHandle().error).toBe(false);
		expect(warn).toHaveBeenCalledOnce();
		const live = makeItems(104, 1)[0]!;
		act(() => getHandle().prepend(live));
		fetcher.mockResolvedValueOnce(makeItems(103, 2)).mockResolvedValueOnce([]);
		await act(() => getHandle().fetchNewer({ catchUp: true }));
		expect(fetcher.mock.calls.map(([, params]) => params.sinceId)).toEqual([undefined, '0100', '0102', '0100', '0102', '0104']);
		expect(getHandle().items[0]).toBe(live);
		expect(getHandle().items.map(item => item.id)).toEqual(['0104', '0103', '0102', '0101', '0100']);
	});

	it('bounds long catch-ups and retains a contiguous latest window for paging backwards', async () => {
		const fetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			if (params.untilId) return makeItems(Number(params.untilId) - 30, 30).reverse();
			if (params.sinceId) return makeItems(Number(params.sinceId) + 1, 30);
			return makeItems(970, 30).reverse();
		}).mockResolvedValueOnce(makeItems(100, 1));
		const { getHandle } = setupPaginator({ endpoint: 'notes/timeline', params: {}, fetcher });
		await flushMicrotasks();
		await act(() => getHandle().fetchNewer({ catchUp: true, trim: true }));
		expect(fetcher.mock.calls.slice(1).map(([, params]) => params.sinceId)).toEqual(['0100', '0130', '0160', '0190', undefined]);
		expect(getHandle().items).toEqual(makeItems(970, 30).reverse());
		await act(() => getHandle().fetchOlder());
		expect(getHandle().items.at(-1)?.id).toBe('0940');
	});

	it('stitches overlapping catch-up latest window when boundary item is a single reaction overlapping an ascending reaction:grouped row', async () => {
		const note = { id: 'note-stitch' };
		const u1 = { id: 'u-1' };
		const u2 = { id: 'u-2' };
		const makeSingleFollow = (num: number) => ({
			id: String(num).padStart(4, '0'),
			createdAt: '2026-12-28T10:00:00.000Z',
			type: 'follow',
			user: u1,
		});
		const fetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			if (params.sinceId === '0100') {
				return Array.from({ length: 30 }, (_, i) => makeSingleFollow(101 + i));
			}
			if (params.sinceId === '0130') {
				return Array.from({ length: 30 }, (_, i) => makeSingleFollow(131 + i));
			}
			if (params.sinceId === '0160') {
				return Array.from({ length: 30 }, (_, i) => makeSingleFollow(161 + i));
			}
			if (params.sinceId === '0190') {
				return [
					...Array.from({ length: 28 }, (_, i) => makeSingleFollow(191 + i)),
					{
						id: '0219',
						newestId: '0220',
						createdAt: '2026-12-28T10:01:00.000Z',
						type: 'reaction:grouped',
						note,
						reactions: [
							{ user: u2, reaction: '🎉' },
							{ user: u1, reaction: '❤️' },
						],
					},
				];
			}
			if (params.sinceId === undefined) {
				const top29 = Array.from({ length: 29 }, (_, i) => makeSingleFollow(249 - i));
				return [
					...top29,
					{
						id: '0220',
						createdAt: '2026-12-28T10:01:00.000Z',
						type: 'reaction',
						note,
						user: u2,
						reaction: '🎉',
					},
				];
			}
			return [];
		}).mockResolvedValueOnce([makeSingleFollow(100)]);

		const { getHandle } = setupPaginator({ endpoint: 'i/notifications-grouped', params: {}, fetcher });
		await flushMicrotasks();
		await act(() => getHandle().fetchNewer({ catchUp: true, trim: false }));

		const items = getHandle().items as Array<{ id: string; type?: string; reactions?: unknown[] }>;
		const totalRaw = items.reduce((sum, item) => sum + (item.type === 'reaction:grouped' ? (item.reactions?.length ?? 0) : 1), 0);
		expect(totalRaw).toBe(150);
		const grp219 = items.find((item) => item.id === '0219');
		expect(grp219?.reactions?.length).toBe(1);
	});

	it('merges a refreshed first page without changing ranked rows, paging offsets or newer requests', async () => {
		const oldPage = [{ id: '05' }, { id: '09' }, { id: '03' }];
		const refresh = Promise.withResolvers<{ id: string }[]>();
		const fetcher = vi.fn().mockReturnValueOnce(refresh.promise).mockResolvedValueOnce([{ id: '02' }]);
		const { getHandle } = setupPaginator({
			endpoint: 'notes/featured', params: {}, offsetMode: true, fetcher,
			resume: { items: oldPage, aheadQueueItems: [], canFetchOlder: true, canFetchNewer: false },
		});
		let pending!: Promise<void>;
		act(() => { pending = getHandle().reload({ keepItems: true }); });
		expect(getHandle().fetching).toBe(false);
		expect(getHandle().items).toEqual(oldPage);
		await act(async () => {
			refresh.resolve([{ id: '08' }, { id: '05' }, { id: '08' }]);
			await pending;
		});
		expect(getHandle().items.map(item => item.id)).toEqual(['08', '05', '09', '03']);
		expect(getHandle().items[1]).toBe(oldPage[0]);
		await act(() => getHandle().fetchOlder());
		expect(fetcher).toHaveBeenLastCalledWith('notes/featured', expect.objectContaining({ offset: 4 }), expect.any(AbortSignal));
	});

	it('merges a pull with queued socket deliveries from the visible head without trimming older pages', async () => {
		const items = Array.from({ length: 40 }, (_, i) => ({ id: String(140 - i) }));
		const fetcher = vi.fn(async () => [{ id: '141' }, { id: '142' }, { id: '143' }]);
		const { getHandle } = setupPaginator({
			endpoint: 'notes/timeline', params: {}, fetcher,
			resume: { items, aheadQueueItems: [{ id: '142' }], canFetchOlder: true, canFetchNewer: false },
		});
		await act(async () => {
			const refresh = getHandle().fetchNewer({ catchUp: true, fromVisible: true });
			getHandle().enqueue({ id: '143' });
			await refresh;
			getHandle().releaseQueue(false);
		});
		expect(fetcher).toHaveBeenCalledWith('notes/timeline', expect.objectContaining({ sinceId: '140' }), expect.any(AbortSignal));
		expect(getHandle().items.map(item => item.id)).toEqual(['143', '142', '141', ...items.map(item => item.id)]);
		expect(getHandle().aheadQueueCount).toBe(0);
	});

	it('aborts in-flight fetch on reload and ignores obsolete generation results', async () => {
		const pending: Array<{
			signal: AbortSignal | undefined;
			resolve: (items: Array<{ id: string; createdAt: string }>) => void;
			reject: (err: Error) => void;
		}> = [];

		const fetcher = vi.fn((_ep: string, _params: Record<string, unknown>, signal?: AbortSignal) => (
			new Promise<Array<{ id: string; createdAt: string }>>((resolve, reject) => {
				pending.push({ signal, resolve, reject });
			})
		));

		const { getHandle } = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			fetcher,
		});

		expect(pending).toHaveLength(1);
		const firstSignal = pending[0]!.signal!;
		expect(firstSignal.aborted).toBe(false);

		let reloadPromise!: Promise<void>;
		act(() => {
			reloadPromise = getHandle().reload();
		});

		expect(firstSignal.aborted).toBe(true);
		expect(pending).toHaveLength(2);
		expect(pending[1]!.signal!.aborted).toBe(false);

		// Obsolete first request rejects/resolves after abort -> ignored
		pending[0]!.reject(new Error('Aborted'));
		await flushMicrotasks();
		expect(getHandle().error).toBe(false);
		expect(getHandle().fetching).toBe(true);

		pending[1]!.resolve(makeItems(200, 2));
		await act(async () => {
			await reloadPromise;
		});

		expect(getHandle().fetching).toBe(false);
		expect(getHandle().error).toBe(false);
		expect(getHandle().items.map((x) => x.id)).toEqual(['0200', '0201']);
	});

	it('ingests note entities automatically or invokes onItemsFetched', async () => {
		const note = makeNote({ id: 'note-ingest-1', text: 'Stored note' });
		const fetcher = vi.fn(async () => [note]);
		const onItemsFetched = vi.fn();

		const { getHandle } = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			fetcher,
		});
		await flushMicrotasks();
		expect(getPakkiNote('note-ingest-1')?.text).toBe('Stored note');
		expect(getHandle().items).toHaveLength(1);

		const filteredSetup = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			fetcher: vi.fn(async () => [makeNote({ id: 'keep' }), makeNote({ id: 'drop' })]),
			onItemsFetched: (list) => {
				onItemsFetched(list);
				return list.filter((n) => n.id === 'keep');
			},
		});
		await flushMicrotasks();
		expect(onItemsFetched).toHaveBeenCalledTimes(1);
		expect(filteredSetup.getHandle().items.map((x) => x.id)).toEqual(['keep']);
	});

	it('drops stale in-flight fetchOlder on releaseQueue trim, replaces non-overlapping keepItems pages, and advances raw cursor across filtered-empty pages within 2-page budget', async () => {
		const initial50 = Array.from({ length: 50 }, (_, i) => ({ id: String(100 - i).padStart(4, '0') }));
		const staleOlderDeferred = Promise.withResolvers<Array<{ id: string }>>();
		const freshOlderPage = Array.from({ length: 10 }, (_, i) => ({ id: String(71 - i).padStart(4, '0') }));
		const fetcher = vi.fn()
			.mockReturnValueOnce(staleOlderDeferred.promise)
			.mockResolvedValueOnce(freshOlderPage);

		const { getHandle } = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			fetcher,
			resume: {
				items: initial50,
				aheadQueueItems: [{ id: '0101' }],
				canFetchOlder: true,
				canFetchNewer: false,
			},
		});

		let stalePromise!: Promise<void>;
		act(() => {
			stalePromise = getHandle().fetchOlder();
		});
		act(() => {
			getHandle().releaseQueue(true);
		});
		expect(getHandle().items).toHaveLength(30);
		expect(getHandle().items.at(-1)?.id).toBe('0072');

		await act(async () => {
			staleOlderDeferred.resolve(Array.from({ length: 10 }, (_, i) => ({ id: String(50 - i).padStart(4, '0') })));
			await stalePromise;
		});
		expect(getHandle().items).toHaveLength(30);
		expect(getHandle().items.at(-1)?.id).toBe('0072');

		await act(async () => {
			await getHandle().fetchOlder();
		});
		expect(fetcher).toHaveBeenNthCalledWith(2, 'notes/timeline', expect.objectContaining({ untilId: '0072' }), expect.any(AbortSignal));
		expect(getHandle().items[29]?.id).toBe('0072');
		expect(getHandle().items[30]?.id).toBe('0071');

		const gapFetcher = vi.fn(async () => Array.from({ length: 10 }, (_, i) => ({ id: String(220 - i).padStart(4, '0') })));
		const gapSetup = setupPaginator({
			endpoint: 'users/notes',
			initialLimit: 10,
			params: { userId: 'u1' },
			fetcher: gapFetcher,
			resume: {
				items: Array.from({ length: 10 }, (_, i) => ({ id: String(100 - i).padStart(4, '0') })),
				aheadQueueItems: [],
				canFetchOlder: true,
				canFetchNewer: false,
			},
		});
		await act(async () => {
			await gapSetup.getHandle().reload({ keepItems: true });
		});
		expect(gapSetup.getHandle().items[0]?.id).toBe('0220');
		expect(gapSetup.getHandle().items.at(-1)?.id).toBe('0211');

		const filterCalls: Array<string | undefined> = [];
		const filterFetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			filterCalls.push(params.untilId as string | undefined);
			if (filterCalls.length === 1) return [{ id: '0090' }, { id: '0080' }];
			if (filterCalls.length === 2) return [{ id: '0070' }, { id: '0060' }];
			if (filterCalls.length === 3) return [{ id: '0050' }, { id: '0040' }];
			return [{ id: '0030' }];
		});
		const filterSetup = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			fetcher: filterFetcher,
			onItemsFetched: (list) => list.filter((x) => x.id === '0090' || x.id === '0030'),
		});
		await flushMicrotasks();
		expect(filterSetup.getHandle().items.map((x) => x.id)).toEqual(['0090']);

		await act(async () => {
			await filterSetup.getHandle().fetchOlder();
		});
		expect(filterSetup.getHandle().autoFetchOlderPaused).toBe(true);
		await act(async () => {
			await filterSetup.getHandle().fetchOlder();
		});
		await act(async () => {
			await filterSetup.getHandle().fetchOlder();
		});
		expect(filterCalls).toEqual([undefined, '0090', '0090', '0040']);
		expect(filterSetup.getHandle().items.map((x) => x.id)).toEqual(['0090', '0030']);
	});

	it('compares subsequent fetchOlder/fetchNewer length against subsequentLimit rather than initialLimit', async () => {
		const olderFetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => (
			params.untilId ? makeItems(70, 5).reverse() : makeItems(100, 20).reverse()
		));
		const olderSetup = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			initialLimit: 20,
			subsequentLimit: 5,
			canFetchDetection: 'limit',
			fetcher: olderFetcher,
		});
		await flushMicrotasks();
		expect(olderSetup.getHandle().canFetchOlder).toBe(true);

		await act(async () => {
			await olderSetup.getHandle().fetchOlder();
		});
		expect(olderSetup.getHandle().items).toHaveLength(25);
		expect(olderSetup.getHandle().canFetchOlder).toBe(true);

		const newerFetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => (
			params.sinceId && params.sinceId !== '0' ? makeItems(200, 5) : makeItems(100, 20)
		));
		const newerSetup = setupPaginator({
			endpoint: 'notes/timeline',
			params: {},
			initialDirection: 'newer',
			order: 'oldest',
			initialLimit: 20,
			subsequentLimit: 5,
			canFetchDetection: 'limit',
			fetcher: newerFetcher,
		});
		await flushMicrotasks();
		expect(newerSetup.getHandle().canFetchNewer).toBe(true);

		await act(async () => {
			await newerSetup.getHandle().fetchNewer();
		});
		expect(newerSetup.getHandle().items).toHaveLength(25);
		expect(newerSetup.getHandle().canFetchNewer).toBe(true);
	});

	it('computes M/D date separator pairs across calendar day boundaries', () => {
		const sameDayA = new Date(2026, 2, 15, 9, 0, 0).toISOString();
		const sameDayB = new Date(2026, 2, 15, 23, 59, 0).toISOString();
		const nextDay = new Date(2026, 2, 16, 0, 5, 0).toISOString();

		expect(computeDateSeparatorPair(sameDayA, sameDayB)).toBeNull();
		expect(computeDateSeparatorPair(sameDayA, nextDay)).toEqual({
			prevText: '3/15',
			nextText: '3/16',
		});
		expect(computeDateSeparatorPair('', nextDay)).toBeNull();
		expect(computeDateSeparatorPair('not-a-date', nextDay)).toBeNull();
	});

	it('respects enabled=false, reloadKey, order/date/search changes, and removeItem/updateItem', async () => {
		const fetcher = vi.fn(async (_ep: string, _params: Record<string, unknown>) => [
			{ id: '0002', createdAt: '2026-03-01T12:02:00.000Z' },
			{ id: '0001', createdAt: '2026-03-01T12:01:00.000Z' },
		]);

		const { getHandle, rerender } = setupPaginator({
			endpoint: 'notes/search',
			params: {},
			enabled: false,
			reloadKey: 'k1',
			fetcher,
		});
		await flushMicrotasks();
		expect(fetcher).not.toHaveBeenCalled();
		expect(getHandle().fetching).toBe(false);

		rerender({
			endpoint: 'notes/search',
			params: {},
			enabled: true,
			reloadKey: 'k1',
			fetcher,
		});
		await flushMicrotasks();
		expect(fetcher).toHaveBeenCalledTimes(1);

		act(() => {
			getHandle().setOrder('oldest');
		});
		await flushMicrotasks();
		expect(fetcher).toHaveBeenCalledTimes(2);
		expect(fetcher.mock.calls[1]?.[1]).toMatchObject({ sinceId: '0', limit: 15 });

		act(() => {
			getHandle().setInitialDate(1700000000000);
		});
		await flushMicrotasks();
		expect(fetcher.mock.calls[2]?.[1]).toMatchObject({ sinceDate: 1700000000000, limit: 15 });

		act(() => {
			getHandle().setSearchQuery('cats');
		});
		await flushMicrotasks();
		expect(fetcher.mock.calls[3]?.[1]).toMatchObject({ search: 'cats', limit: 15 });

		rerender({
			endpoint: 'notes/search',
			params: {},
			enabled: true,
			reloadKey: 'k2',
			fetcher,
		});
		await flushMicrotasks();
		expect(fetcher).toHaveBeenCalledTimes(5);

		act(() => {
			getHandle().updateItem('0002', (item) => ({ ...item, id: '0002-u' }));
			getHandle().removeItem('0001');
		});
		expect(getHandle().items.map((x) => x.id)).toEqual(['0002-u']);
	});
});

describe('PakkiResult, PakkiDateSeparator & PakkiPaginationControl', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) el.remove();
		clearPakkiOverlaysForTest();
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
	});

	it('renders PakkiResult icons, custom instance images, default text, and children', () => {
		const defaultBridge = makeTestBridge({
			infoImageUrl: null,
			notFoundImageUrl: null,
			serverErrorImageUrl: null,
		}).bridge;

		const container = mount(
			createElement(PakkiHostProvider, { bridge: defaultBridge },
				createElement('div', null,
					createElement(PakkiResult, { type: 'empty' }),
					createElement(PakkiResult, { type: 'notFound', text: 'Custom 404' }),
					createElement(PakkiResult, { type: 'error' },
						createElement('button', { type: 'button' }, 'Retry'),
					),
				),
			),
		);

		const results = container.querySelectorAll('[data-pakki-result]');
		expect(results).toHaveLength(3);
		expect(results[0]?.querySelector('[data-pakki-system-icon="empty"]')).not.toBeNull();
		expect(results[0]?.textContent).toContain('Nothing');
		expect(results[1]?.querySelector('[data-pakki-system-icon="notFound"]')).not.toBeNull();
		expect(results[1]?.textContent).toContain('Custom 404');
		expect(results[2]?.querySelector('[data-pakki-system-icon="error"]')).not.toBeNull();
		expect(results[2]?.textContent).toContain('Something happened');
		expect(results[2]?.querySelector('button')?.textContent).toBe('Retry');

		const customImageBridge = makeTestBridge({
			infoImageUrl: 'https://example.test/info.png',
			notFoundImageUrl: 'https://example.test/404.png',
			serverErrorImageUrl: 'https://example.test/500.png',
		}).bridge;

		const imgContainer = mount(
			createElement(PakkiHostProvider, { bridge: customImageBridge },
				createElement('div', null,
					createElement(PakkiResult, { type: 'empty', emptyIcon: 'notifications' }),
					createElement(PakkiResult, { type: 'notFound' }),
					createElement(PakkiResult, { type: 'error' }),
				),
			),
		);
		const imgs = Array.from(imgContainer.querySelectorAll('img')).map((img) => img.getAttribute('src'));
		expect(imgs).toEqual([
			'https://example.test/info.png',
			'https://example.test/404.png',
			'https://example.test/500.png',
		]);
		act(() => {
			imgContainer.querySelector('img')?.dispatchEvent(new Event('error'));
		});
		expect(imgContainer.querySelector('[data-pakki-system-icon="notifications"]')).not.toBeNull();
		expect(imgContainer.querySelectorAll('img')).toHaveLength(2);
	});

	it('renders PakkiDateSeparator with chevrons and date texts', () => {
		const container = mount(createElement(PakkiDateSeparator, { prevText: '3/16', nextText: '3/15' }));
		expect(container.querySelector('.ti-chevron-up')).not.toBeNull();
		expect(container.querySelector('.ti-chevron-down')).not.toBeNull();
		expect(container.textContent).toContain('3/16');
		expect(container.textContent).toContain('3/15');
	});

	it('wires PakkiPaginationControl order, search, date, filter, and reload controls', () => {
		const setOrder = vi.fn();
		const setInitialDate = vi.fn();
		const setSearchQuery = vi.fn();
		const reload = vi.fn(async () => {});
		const onToggleFilter = vi.fn();

		const container = mount(
			withProviders(
				createElement(PakkiPaginationControl, {
					paginator: {
						order: 'newest',
						initialDate: null,
						searchQuery: null,
						setOrder,
						setInitialDate,
						setSearchQuery,
						reload,
					},
					canSearch: true,
					canFilter: true,
					filterOpened: true,
					onToggleFilter,
				}, createElement('div', { 'data-testid': 'filter-slot' }, 'Filter body')),
			),
		);

		expect(container.querySelector('[data-testid="filter-slot"]')?.textContent).toBe('Filter body');

		const filterBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Filter"]');
		act(() => filterBtn?.click());
		expect(onToggleFilter).toHaveBeenCalledOnce();

		const searchBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Search"]');
		act(() => searchBtn?.click());
		expect(container.querySelector('input[type="search"]')).not.toBeNull();

		const dateBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Date"]');
		act(() => dateBtn?.click());
		expect(setInitialDate).toHaveBeenCalledOnce();

		const reloadBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Reload"]');
		act(() => reloadBtn?.click());
		expect(reload).toHaveBeenCalledOnce();

		// Open order dropdown and pick Oldest
		const combobox = container.querySelector<HTMLElement>('[role="combobox"]');
		act(() => {
			combobox?.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
		});
		const oldestOption = Array.from(window.document.querySelectorAll<HTMLButtonElement>('[role="option"]'))
			.find((el) => el.textContent?.includes('Oldest'));
		expect(oldestOption).not.toBeUndefined();
		act(() => oldestOption?.click());
		expect(setOrder).toHaveBeenCalledWith('oldest');
	});
});

describe('PakkiNotesTimeline', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		setPakkiApiRuntime({
			request: vi.fn(async () => []) as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: vi.fn(() => makeChannelStub().connection),
			subscribeNote: vi.fn(() => () => {}),
		});
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) el.remove();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		resetPakkiApiRuntime();
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('renders notes with date separators, handles noteDeleted & noteUnrenoted, and toggles thread grouping', () => {
		const rootNote = makeNote({
			id: 'root-1',
			createdAt: new Date(2026, 2, 16, 10, 0, 0).toISOString(),
			text: 'Root message',
		});
		const replyNote = makeNote({
			id: 'reply-1',
			createdAt: new Date(2026, 2, 16, 10, 5, 0).toISOString(),
			text: 'Reply message',
			replyId: 'root-1',
			reply: rootNote,
		});
		const olderDayNote = makeNote({
			id: 'older-1',
			createdAt: new Date(2026, 2, 15, 18, 0, 0).toISOString(),
			text: 'Yesterday note',
		});
		const pureRenote = makeNote({
			id: 'rn-1',
			createdAt: new Date(2026, 2, 15, 17, 0, 0).toISOString(),
			text: null,
			userId: 'u-renoter',
			user: makeUserLite({ id: 'u-renoter', username: 'bob', name: 'Bob' }),
			renoteId: 'target-x',
			renote: makeNote({ id: 'target-x', text: 'Original target' }),
		});

		const itemsState = [replyNote, olderDayNote, pureRenote];
		const removeItem = vi.fn();
		const removeWhere = vi.fn();

		const mockPaginator: PakkiPaginatorHandle<Misskey.entities.Note> = {
			items: itemsState,
			aheadQueueCount: 0,
			aheadQueueItems: [],
			fetching: false,
			moreFetching: false,
			error: false,
			canFetchOlder: false,
			canFetchNewer: false,
			order: 'newest',
			initialDate: null,
			searchQuery: null,
			init: vi.fn(async () => {}),
			reload: vi.fn(async () => {}),
			fetchOlder: vi.fn(async () => {}),
			fetchNewer: vi.fn(async () => {}),
			prepend: vi.fn(),
			enqueue: vi.fn(),
			releaseQueue: vi.fn(),
			removeItem,
			removeWhere,
			updateItem: vi.fn(),
			setOrder: vi.fn(),
			setInitialDate: vi.fn(),
			setSearchQuery: vi.fn(),
		};

		const { bridge, emitGlobalEvent } = makeTestBridge();

		// groupThreads = true renders PakkiThreadCard for replyNote + date separator before olderDayNote
		const groupedContainer = mount(
			withProviders(
				createElement(PakkiNotesTimeline, {
					paginator: mockPaginator,
					groupThreads: true,
				}),
				{ bridge },
			),
		);

		expect(groupedContainer.querySelector('[data-pakki-thread-card="true"]')).not.toBeNull();
		const sep = groupedContainer.querySelector('[data-pakki-date-separator="true"]');
		expect(sep).not.toBeNull();
		expect(sep?.textContent).toContain('3/16');
		expect(sep?.textContent).toContain('3/15');

		// Emit noteDeleted & noteUnrenoted global events
		act(() => {
			emitGlobalEvent('noteDeleted', 'older-1');
		});
		expect(removeWhere).toHaveBeenCalledOnce();
		const deleted = removeWhere.mock.calls[0]![0] as (item: Misskey.entities.Note) => boolean;
		expect(deleted(olderDayNote)).toBe(true);
		expect(deleted({ ...pureRenote, renoteId: olderDayNote.id })).toBe(true);
		expect(deleted({ ...pureRenote, renoteId: olderDayNote.id, text: 'Quote' })).toBe(false);
		expect(deleted(pureRenote)).toBe(false);

		act(() => {
			emitGlobalEvent('noteUnrenoted', { noteId: 'target-x', userId: 'u-renoter' });
		});
		expect(removeWhere).toHaveBeenCalledTimes(2);
		const predicate = removeWhere.mock.calls[1]![0] as (item: Misskey.entities.Note) => boolean;
		expect(predicate(pureRenote)).toBe(true);
		expect(predicate(olderDayNote)).toBe(false);

		// groupThreads = false renders flat notes without PakkiThreadCard
		const flatContainer = mount(
			withProviders(
				createElement(PakkiNotesTimeline, {
					paginator: mockPaginator,
					groupThreads: false,
				}),
				{ bridge },
			),
		);
		expect(flatContainer.querySelector('[data-pakki-thread-card="true"]')).toBeNull();
		expect(flatContainer.textContent).toContain('Reply message');
	});

	it.each([
		{ problem: 'network error', newer: false, offset: false },
		{ problem: 'unchanged sinceId', newer: true, offset: false },
		{ problem: 'unchanged offset', newer: false, offset: true },
		{ problem: 'filtered page', newer: false, offset: false },
	])('pauses visible auto-pagination on $problem until manual progress', async ({ problem, newer, offset }) => {
		vi.useFakeTimers();
		let intersect: (() => void) | undefined;
		vi.stubGlobal('IntersectionObserver', class {
			constructor(private callback: IntersectionObserverCallback) {}
			observe(el: Element) {
				if (!el.hasAttribute('data-pakki-infinite-sentinel')) return;
				intersect = () => this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
			}
			disconnect() {
				intersect = undefined;
			}
		});
		const first = makeNote({ id: '0020' });
		const next = makeNote({ id: newer ? '0030' : '0010' });
		const pending = Promise.withResolvers<Misskey.entities.Note[]>();
		const fetcher = vi.fn(async (_ep: string, _params: Record<string, unknown>) => [] as Misskey.entities.Note[])
			.mockResolvedValueOnce([first])
			.mockReturnValueOnce(pending.promise)
			.mockResolvedValueOnce([next]);

		function Harness() {
			const paginator = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'users/notes',
				params: {},
				offsetMode: offset,
				initialDirection: newer ? 'newer' : 'older',
				order: newer ? 'oldest' : 'newest',
				fetcher,
				onItemsFetched: notes => notes.filter(note => note.id !== '0001'),
			});
			return createElement(PakkiNotesTimeline, { paginator });
		}

		const { bridge } = makeTestBridge({ enableInfiniteScroll: true });
		const host = mount(withProviders(createElement(Harness), { bridge }));
		await flushMicrotasks();
		expect(intersect).toBeDefined();
		act(() => intersect?.());
		expect(fetcher).toHaveBeenCalledTimes(2);
		await act(async () => {
			if (problem === 'network error') pending.reject(new Error('503'));
			else pending.resolve([problem === 'filtered page' ? makeNote({ id: '0001' }) : first]);
		});
		await act(async () => {
			intersect?.();
			vi.advanceTimersByTime(1500);
		});
		expect(fetcher).toHaveBeenCalledTimes(2);
		const button = host.querySelector<HTMLButtonElement>('[data-pakki-infinite-sentinel] button');
		expect(button?.textContent).toContain('Retry');
		await act(async () => button!.click());
		expect(fetcher.mock.calls[2]?.[1]).toEqual(fetcher.mock.calls[1]?.[1]);
		expect(intersect).toBeDefined();
		await act(async () => intersect?.());
		expect(fetcher).toHaveBeenCalledTimes(4);
		expect(fetcher.mock.calls[3]?.[1]).toMatchObject(offset ? { offset: 2 } : newer ? { sinceId: '0030' } : { untilId: '0010' });
		expect(host.querySelector('[data-pakki-infinite-sentinel]')).toBeNull();
	});

	it('throttles IntersectionObserver infinite scroll to 500ms and supports error/empty states', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(1000);

		let ioCallback: IntersectionObserverCallback | null = null;
		const disconnect = vi.fn();
		const observe = vi.fn();
		class MockIntersectionObserver {
			constructor(cb: IntersectionObserverCallback) {
				ioCallback = cb;
			}
			observe = observe;
			disconnect = disconnect;
			unobserve = vi.fn();
			takeRecords = () => [];
			root = null;
			rootMargin = '';
			thresholds = [];
		}
		vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

		const fetchOlder = vi.fn(async () => {});
		const init = vi.fn(async () => {});
		const paginator: PakkiPaginatorHandle<Misskey.entities.Note> = {
			items: [makeNote({ id: 'n1' })],
			aheadQueueCount: 0,
			aheadQueueItems: [],
			fetching: false,
			moreFetching: false,
			error: false,
			canFetchOlder: true,
			canFetchNewer: false,
			order: 'newest',
			initialDate: null,
			searchQuery: null,
			init,
			reload: vi.fn(async () => {}),
			fetchOlder,
			fetchNewer: vi.fn(async () => {}),
			prepend: vi.fn(),
			enqueue: vi.fn(),
			releaseQueue: vi.fn(),
			removeItem: vi.fn(),
			removeWhere: vi.fn(),
			updateItem: vi.fn(),
			setOrder: vi.fn(),
			setInitialDate: vi.fn(),
			setSearchQuery: vi.fn(),
		};

		const { bridge } = makeTestBridge({ enableInfiniteScroll: true });
		mount(withProviders(createElement(PakkiNotesTimeline, { paginator }), { bridge }));

		expect(observe).toHaveBeenCalledTimes(1);
		expect(ioCallback).not.toBeNull();

		// First intersection triggers immediately
		act(() => {
			ioCallback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
		});
		expect(fetchOlder).toHaveBeenCalledTimes(1);

		// Second intersection within 500ms is throttled until 500ms elapses
		vi.setSystemTime(1200);
		act(() => {
			ioCallback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
		});
		expect(fetchOlder).toHaveBeenCalledTimes(1);

		act(() => {
			vi.advanceTimersByTime(300);
		});
		expect(fetchOlder).toHaveBeenCalledTimes(2);

		// Error state renders PakkiResult + Retry button
		const errContainer = mount(
			withProviders(
				createElement(PakkiNotesTimeline, {
					paginator: { ...paginator, items: [], error: true },
				}),
				{ bridge },
			),
		);
		expect(errContainer.querySelector('[data-pakki-result="error"]')).not.toBeNull();
		const retryBtn = Array.from(errContainer.querySelectorAll('button')).find((b) => b.textContent?.includes('Retry'));
		act(() => retryBtn?.click());
		expect(init).toHaveBeenCalledOnce();
	});

	it.each([false, true])('keeps cards mounted during a pull and queues results only after scrolling away (scrolled=%s)', async scrolled => {
		const gap = Promise.withResolvers<Misskey.entities.Note[]>();
		const request = vi.fn(async (_ep: string, params: Record<string, unknown>) => (
			params.sinceId ? gap.promise : [makeNote({ id: '0100' })]
		));
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: () => makeChannelStub().connection,
			subscribeNote: () => () => {},
		});
		const { bridge } = makeTestBridge({ timelineTabs: [{ key: 'home', label: 'Home', icon: 'ti ti-home' }] });
		const container = mount(withProviders(createElement('div', { style: { overflowY: 'auto' } }, createElement(PakkiTimelinePage)), { bridge }));
		await flushMicrotasks();
		const original = container.querySelector('[data-virtual-item="0100"]')!;
		expect(original).not.toBeNull();
		for (const [type, screenY] of [['touchstart', 100], ['touchmove', 390], ['touchend', 390]] as const) {
			const ev = new window.Event(type, { bubbles: true, cancelable: true });
			const points = [{ screenX: 140, screenY, identifier: 1 }];
			Object.assign(ev, { touches: type === 'touchend' ? [] : points, changedTouches: points });
			act(() => { original.dispatchEvent(ev); });
		}
		expect(request).toHaveBeenLastCalledWith('notes/timeline', expect.objectContaining({ sinceId: '0100' }), expect.any(AbortSignal));
		expect(original.isConnected).toBe(true);
		if (scrolled) container.firstElementChild!.scrollTop = 170;
		await act(async () => gap.resolve([makeNote({ id: '0101' }), makeNote({ id: '0101' })]));
		expect(container.querySelector('[data-virtual-item="0100"]')).toBe(original);
		expect(container.querySelectorAll('[data-virtual-item="0101"]')).toHaveLength(scrolled ? 0 : 1);
		if (scrolled) expect(container.querySelector('[data-pakki-timeline-queue]')?.textContent).toContain('New notes (1)');
	});

	it.each(['home', 'channel'] as const)('holds the %s head across foreground catch-up, socket races and incidental scrolls', async (src) => {
		const channel = makeChannelStub();
		const gap = Promise.withResolvers<Misskey.entities.Note[]>();
		const request = vi.fn(async (_ep: string, params: Record<string, unknown>) => (
			params.sinceId ? gap.promise : [makeNote({ id: '0100' })]
		));
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: () => channel.connection,
			subscribeNote: () => () => {},
		});
		const { bridge, emitGlobalEvent } = makeTestBridge({ timelineTabs: [{ key: 'home', label: 'Home', icon: 'ti ti-home' }] });
		const timeline = src === 'home' ? createElement(PakkiTimelinePage)
			: createElement(PakkiStreamingNotesTimeline, { src, channelId: 'ch1' });
		const container = mount(withProviders(createElement('div', { style: { overflowY: 'auto' } }, timeline), { bridge }));
		await flushMicrotasks();
		const original = container.querySelector('[data-virtual-item="0100"]');
		act(() => {
			window.document.dispatchEvent(new Event('visibilitychange'));
			emitGlobalEvent('reloadTimeline', 'reconnect');
		});
		const pill = container.querySelector<HTMLButtonElement>('[data-pakki-timeline-queue] button')!;
		expect(pill.getAttribute('aria-busy')).toBe('true');
		const live = makeNote({ id: '0102', text: 'Concurrent post' });
		act(() => channel.emit('note', live));
		await act(async () => gap.resolve([makeNote({ id: '0101' }), live]));
		act(() => { container.firstElementChild!.dispatchEvent(new Event('scroll')); });
		expect(request).toHaveBeenCalledTimes(2);
		expect(container.querySelector('[data-virtual-item]')).toBe(original);
		expect(container.textContent).not.toContain('Concurrent post');
		expect(pill.textContent).toContain('New notes (2)');
		act(() => pill.click());
		expect(container.querySelector('[data-virtual-item]')?.getAttribute('data-virtual-item')).toBe('0102');
		expect(container.querySelector('[data-pakki-timeline-queue]')).toBeNull();
	});

	it.each(['home', 'channel'] as const)('keeps %s visible if the reader scrolls during reconnect and still honors manual reload', async (src) => {
		const initial = makeNote({ id: '0100', text: 'Original post' });
		const gap = Promise.withResolvers<Misskey.entities.Note[]>();
		const request = vi.fn(async (_ep: string, params: Record<string, unknown>) => (
			params.sinceId ? gap.promise : [makeNote({ id: '0200', text: 'Manually refreshed' })]
		)).mockResolvedValueOnce([initial]);
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: () => makeChannelStub().connection,
			subscribeNote: () => () => {},
		});
		const { bridge, emitGlobalEvent } = makeTestBridge({ animation: true, timelineTabs: [{ key: 'home', label: 'Home', icon: 'ti ti-home' }] });
		const timeline = src === 'home'
			? createElement(PakkiTimelinePage)
			: createElement(PakkiStreamingNotesTimeline, { src, channelId: 'ch1' });
		const container = mount(withProviders(createElement('div', { style: { overflowY: 'auto' } }, timeline), { bridge }));
		await flushMicrotasks();
		const scroller = container.firstElementChild as HTMLElement;
		const row = container.querySelector('[data-virtual-item="0100"]');
		expect(row).not.toBeNull();
		act(() => emitGlobalEvent('reloadTimeline', 'reconnect'));
		expect(request.mock.calls[1]?.[1]).toMatchObject({ sinceId: '0100' });
		expect(container.querySelector('[data-virtual-item="0100"]')).toBe(row);
		scroller.scrollTop = 1800;
		act(() => markPakkiNoteDeleted('0102'));
		await act(async () => gap.resolve([
			makeNote({ id: '0101', text: 'Missed post' }),
			makeNote({ id: '0102', text: 'Deleted while reconnecting' }),
		]));
		expect(getPakkiNote('0102')).toBeUndefined();
		expect(scroller.scrollTop).toBe(1800);
		expect(container.textContent).toContain('Original post');
		expect(container.textContent).toContain('New notes (1)');
		expect(container.textContent).not.toContain('Missed post');

		const scroll = vi.spyOn(scroller, 'scroll').mockImplementation(() => {});
		act(() => container.querySelector<HTMLButtonElement>('[data-pakki-timeline-queue] button')?.click());
		expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
		expect(container.textContent).not.toContain('Missed post');
		scroller.scrollTop = 0;
		act(() => { scroller.dispatchEvent(new window.Event('scroll')); });
		expect(container.textContent).toContain('Missed post');
		expect(container.textContent).not.toContain('Deleted while reconnecting');
		expect(container.textContent).not.toContain('New notes (1)');

		await act(async () => emitGlobalEvent('reloadTimeline', undefined));
		expect(request.mock.calls[2]?.[1]).not.toHaveProperty('sinceId');
		expect(container.textContent).toContain('Manually refreshed');
		expect(container.textContent).not.toContain('New notes (1)');
	});

	it('removes queued and active items on noteDeleted/noteUnrenoted with real paginator and supports direction="up" & noGap', async () => {
		const displayedNote = makeNote({ id: 'n-disp', text: 'Visible' });
		const queuedRenote = makeNote({
			id: 'n-q-rn',
			text: null,
			userId: 'u-bob',
			user: makeUserLite({ id: 'u-bob', username: 'bob', name: 'Bob' }),
			renoteId: 'n-target',
			renote: makeNote({ id: 'n-target', text: 'Target' }),
		});

		const { bridge, emitGlobalEvent } = makeTestBridge();
		let latest!: PakkiPaginatorHandle<Misskey.entities.Note>;

		function TimelineHarness() {
			latest = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'notes/timeline',
				params: {},
				initialDirection: 'newer',
				fetcher: async () => [displayedNote],
			});
			return createElement(PakkiNotesTimeline, {
				paginator: latest,
				direction: 'up',
				noGap: true,
				withControl: false,
				pullToRefresh: false,
			});
		}

		const container = mount(withProviders(createElement(TimelineHarness), { bridge }));
		await flushMicrotasks();

		act(() => {
			latest.enqueue(queuedRenote);
		});
		expect(latest.items).toHaveLength(1);
		expect(latest.aheadQueueCount).toBe(1);
		expect(container.querySelector('[data-pakki-notes-timeline="true"]')).not.toBeNull();

		act(() => {
			emitGlobalEvent('noteUnrenoted', { noteId: 'n-target', userId: 'u-bob' });
		});
		expect(latest.aheadQueueCount).toBe(0);

		act(() => {
			emitGlobalEvent('noteDeleted', 'n-disp');
		});
		expect(latest.items).toHaveLength(0);
		expect(container.querySelector('[data-pakki-result="empty"] [data-pakki-system-icon="notes"]')).not.toBeNull();
	});
});

describe('PakkiUserCard, PakkiUserCardMini, PakkiFollowButton & PakkiUserList', () => {
	beforeEach(() => {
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
		resetPakkiApiRuntime();
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
	});

	it('renders PakkiUserCard with bio, visibility-gated stats, followsYou badge, and navigation', () => {
		const { bridge, navigate } = makeTestBridge();
		const user = makeUserDetailed({
			id: 'u2',
			username: 'bob',
			name: 'Bob',
			host: 'remote.example',
			isFollowed: true,
			isFollowing: false,
			followingVisibility: 'followers',
			followersVisibility: 'private',
			description: 'Bio line',
			notesCount: 1200,
			followingCount: 34,
			followersCount: 56,
		});

		expect(isPakkiUserFollowingVisibleForMe(user, bridge.getSnapshot().user)).toBe(false);
		expect(isPakkiUserFollowersVisibleForMe(user, bridge.getSnapshot().user)).toBe(false);

		const container = mount(
			withProviders(createElement(PakkiUserCard, { user }), { bridge }),
		);

		expect(container.textContent).toContain('Bob');
		expect(container.textContent).toContain('@bob');
		expect(container.textContent).toContain('remote.example');
		expect(container.textContent).toContain('Follows you');
		expect(container.textContent).toContain('Bio line');
		expect(container.textContent).toContain('1,200');
		expect(container.textContent).not.toContain('Following');
		expect(container.textContent).not.toContain('Followers');
		expect(container.querySelector('[data-pakki-follow-btn="true"]')).not.toBeNull();

		const notesLink = container.querySelector<HTMLAnchorElement>('a[href="/@bob@remote.example/notes"]');
		act(() => notesLink?.click());
		expect(navigate).toHaveBeenCalledWith('/@bob@remote.example/notes');

		// Self card hides followsYou and PakkiFollowButton and shows private stats
		const selfUser = makeUserDetailed({
			id: 'me-1',
			username: 'viewer',
			name: 'Viewer',
			isFollowed: true,
			followingVisibility: 'private',
			followersVisibility: 'private',
			description: null,
		});
		const selfContainer = mount(
			withProviders(createElement(PakkiUserCard, { user: selfUser }), { bridge }),
		);
		expect(selfContainer.textContent).toContain('No bio');
		expect(selfContainer.textContent).not.toContain('Follows you');
		expect(selfContainer.textContent).toContain('Following');
		expect(selfContainer.textContent).toContain('Followers');
		expect(selfContainer.querySelector('[data-pakki-follow-btn="true"]')).toBeNull();
	});

	it('renders PakkiUserCardMini with default @acct and custom sub slot', () => {
		const user = makeUserLite({ id: 'u3', username: 'carol', name: 'Carol', host: 'fed.test' });
		const { bridge, navigate } = makeTestBridge();

		const defaultMini = mount(
			withProviders(createElement(PakkiUserCardMini, { user, link: true }), { bridge }),
		);
		expect(defaultMini.textContent).toContain('Carol');
		expect(defaultMini.textContent).toContain('@carol@fed.test');
		const linkEl = defaultMini.querySelector<HTMLAnchorElement>('a');
		act(() => linkEl?.click());
		expect(navigate).toHaveBeenCalledWith('/@carol@fed.test');

		const customSubMini = mount(
			withProviders(createElement(PakkiUserCardMini, { user, sub: 'Moderator' }), { bridge }),
		);
		expect(customSubMini.textContent).toContain('Moderator');
		expect(customSubMini.textContent).not.toContain('@carol@fed.test');
	});

	it('handles PakkiFollowButton follow, unfollow confirmation, openPleaseLogin, and main channel updates', async () => {
		const stub = makeChannelStub();
		const targetUser = makeUserDetailed({ id: 'u-target', username: 'target', name: 'Target', isFollowing: false });
		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'following/create') {
				return { ...targetUser, isFollowing: true };
			}
			return undefined;
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: vi.fn(() => stub.connection),
			subscribeNote: vi.fn(() => () => {}),
		});

		// Guest flow invokes openPleaseLogin
		const openPleaseLogin = vi.fn(async () => false);
		const guestBridge = makeTestBridge({ user: null }, { openPleaseLogin }).bridge;
		const guestContainer = mount(
			withProviders(createElement(PakkiFollowButton, { user: targetUser, full: true }), { bridge: guestBridge }),
		);
		const guestBtn = guestContainer.querySelector<HTMLButtonElement>('[data-pakki-follow-btn="true"]')!;
		await act(async () => {
			guestBtn.click();
		});
		expect(openPleaseLogin).toHaveBeenCalledOnce();
		expect(requestMock).not.toHaveBeenCalled();

		// Signed-in follow + confirm -> unfollow + confirm flow
		const onUpdateUser = vi.fn();
		const signedBridge = makeTestBridge().bridge;
		const container = mount(
			withProviders(
				createElement(PakkiFollowButton, { user: targetUser, full: true, onUpdateUser }),
				{ bridge: signedBridge },
			),
		);
		const followBtn = container.querySelector<HTMLButtonElement>('[data-pakki-follow-btn="true"]')!;
		expect(followBtn.textContent).toContain('Follow');

		// Click follow -> confirm dialog -> click OK
		act(() => {
			followBtn.click();
		});
		const okFollow = window.document.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]');
		expect(okFollow).not.toBeNull();
		await act(async () => {
			okFollow?.click();
		});
		await flushTimers();

		expect(requestMock).toHaveBeenCalledWith('following/create', { userId: 'u-target', withReplies: true }, undefined);
		expect(followBtn.textContent).toContain('Following');
		expect(onUpdateUser).toHaveBeenCalled();

		// Click unfollow -> cancel first -> stays Following
		act(() => {
			followBtn.click();
		});
		const cancelUnfollow = window.document.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-cancel"]');
		expect(cancelUnfollow).not.toBeNull();
		await act(async () => {
			cancelUnfollow?.click();
		});
		await flushTimers();
		expect(requestMock).toHaveBeenCalledTimes(1);
		expect(followBtn.textContent).toContain('Following');

		// Click unfollow -> confirm OK -> calls following/delete
		act(() => {
			followBtn.click();
		});
		const okUnfollow = window.document.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]');
		await act(async () => {
			okUnfollow?.click();
		});
		await flushTimers();
		expect(requestMock).toHaveBeenCalledWith('following/delete', { userId: 'u-target' }, undefined);
		expect(followBtn.textContent).toContain('Follow');

		// Main stream channel follow event updates button state
		act(() => {
			stub.emit('follow', { ...targetUser, isFollowing: true });
		});
		expect(followBtn.textContent).toContain('Following');

		// Locked user pending follow request -> cancel flow
		const lockedUser = makeUserDetailed({
			id: 'u-locked',
			username: 'locked',
			name: 'Locked',
			isLocked: true,
			isFollowing: false,
			hasPendingFollowRequestFromYou: true,
		});
		const lockedContainer = mount(
			withProviders(
				createElement(PakkiFollowButton, { user: lockedUser, full: true }),
				{ bridge: signedBridge },
			),
		);
		const lockedBtn = lockedContainer.querySelector<HTMLButtonElement>('[data-pakki-follow-btn="true"]')!;
		expect(lockedBtn.textContent).toContain('Follow request pending');

		act(() => {
			lockedBtn.click();
		});
		const okCancelReq = window.document.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]');
		await act(async () => {
			okCancelReq?.click();
		});
		await flushTimers();
		expect(requestMock).toHaveBeenCalledWith('following/requests/cancel', { userId: 'u-locked' }, undefined);
		expect(lockedBtn.textContent).toContain('Follow request');
	});

	it('renders PakkiUserList grid, empty noUsers state, and pagination loadMore', () => {
		const fetchOlder = vi.fn(async () => {});
		const paginator: PakkiPaginatorHandle<{ id: string; user: Misskey.entities.UserDetailed }> = {
			items: [
				{ id: 'rel-1', user: makeUserDetailed({ id: 'u1', username: 'alice', name: 'Alice' }) },
				{ id: 'rel-2', user: makeUserDetailed({ id: 'u2', username: 'bob', name: 'Bob' }) },
			],
			aheadQueueCount: 0,
			aheadQueueItems: [],
			fetching: false,
			moreFetching: false,
			error: false,
			canFetchOlder: true,
			canFetchNewer: false,
			order: 'newest',
			initialDate: null,
			searchQuery: null,
			init: vi.fn(async () => {}),
			reload: vi.fn(async () => {}),
			fetchOlder,
			fetchNewer: vi.fn(async () => {}),
			prepend: vi.fn(),
			enqueue: vi.fn(),
			releaseQueue: vi.fn(),
			removeItem: vi.fn(),
			removeWhere: vi.fn(),
			updateItem: vi.fn(),
			setOrder: vi.fn(),
			setInitialDate: vi.fn(),
			setSearchQuery: vi.fn(),
		};

		const listContainer = mount(
			withProviders(
				createElement(PakkiUserList<{ id: string; user: Misskey.entities.UserDetailed }>, {
					paginator,
					extractor: (item) => item.user,
				}),
			),
		);
		expect(listContainer.querySelectorAll('[data-pakki-user-card]')).toHaveLength(2);
		const loadMoreBtn = Array.from(listContainer.querySelectorAll('button')).find((b) => b.textContent?.includes('Load more'));
		act(() => loadMoreBtn?.click());
		expect(fetchOlder).toHaveBeenCalledOnce();

		const emptyContainer = mount(
			withProviders(
				createElement(PakkiUserList, { users: [] }),
			),
		);
		const emptyResult = emptyContainer.querySelector('[data-pakki-result="empty"]');
		expect(emptyResult).not.toBeNull();
		expect(emptyResult?.querySelector('[data-pakki-system-icon="people"]')).not.toBeNull();
		expect(emptyResult?.textContent).toContain('No users');
	});

	it('keeps PakkiFollowButton channel subscription and users/show stable across unrelated snapshot user object churn', async () => {
		const stub = makeChannelStub();
		const targetUser = makeUserDetailed({
			id: 'u-follow-stable',
			username: 'stable',
			name: 'Stable',
			isFollowing: undefined as unknown as boolean,
		});
		const requestMock = vi.fn(async () => ({ ...targetUser, isFollowing: false }));
		const connectChannelMock = vi.fn(() => stub.connection);

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: connectChannelMock,
			subscribeNote: vi.fn(() => () => {}),
		});

		const baseUser = makeSnapshot({ user: { id: 'viewer-1', username: 'me', name: 'Me' } as PakkiSnapshot['user'] }).user;
		const mutable = makeTestBridge({ user: baseUser });

		mount(withProviders(createElement(PakkiFollowButton, { user: targetUser }), { bridge: mutable.bridge }));
		await flushTimers();

		expect(connectChannelMock).toHaveBeenCalledTimes(1);
		expect(requestMock).toHaveBeenCalledTimes(1);

		await act(async () => {
			mutable.emitSnapshot({
				pageNeedWideArea: true,
				user: { ...baseUser! },
			});
		});
		await flushTimers();

		expect(connectChannelMock).toHaveBeenCalledTimes(1);
		expect(requestMock).toHaveBeenCalledTimes(1);
	});

	it('keeps Load more sentinel when all page-1 notes are hard-muted and isolates older/newer initialDirection history slots', async () => {
		const { clearPakkiPaginatorHistoryCache, usePakkiPaginator } = await import('../src/pages/shared/use-pakki-paginator.js');
		const prevState = window.history.state;
		clearPakkiPaginatorHistoryCache();

		const fetchOlder = vi.fn(async () => {});
		const mutedNotes = Array.from({ length: 15 }, (_, idx) => makeNote({
			id: `hm-${idx}`,
			text: `blockedword item ${idx}`,
		}));
		const fakePaginator: PakkiPaginatorHandle<Misskey.entities.Note> = {
			items: mutedNotes,
			aheadQueueItems: [],
			aheadQueueCount: 0,
			fetching: false,
			moreFetching: false,
			error: false,
			canFetchOlder: true,
			canFetchNewer: false,
			order: 'newest',
			initialDate: null,
			searchQuery: null,
			init: vi.fn(async () => {}),
			reload: vi.fn(async () => {}),
			fetchOlder,
			fetchNewer: vi.fn(async () => {}),
			prepend: vi.fn(),
			enqueue: vi.fn(),
			releaseQueue: vi.fn(),
			removeItem: vi.fn(),
			removeWhere: vi.fn(),
			updateItem: vi.fn(),
			setOrder: vi.fn(),
			setInitialDate: vi.fn(),
			setSearchQuery: vi.fn(),
		};

		const { bridge } = makeTestBridge({ enableInfiniteScroll: false });
		const mutedTimeline = mount(withProviders(
			createElement(PakkiNotesTimeline, { paginator: fakePaginator }),
			{
				bridge,
				noteCtx: {
					localHost: 'example.com',
					enableUrlPreview: false,
					currentUser: { id: 'viewer-hm', username: 'viewer', host: null } as Misskey.entities.UserLite,
					mutedWords: [],
					hardMutedWords: [['blockedword']],
				},
			},
		));
		expect(mutedTimeline.querySelector('[data-pakki-result="empty"]')).toBeNull();
		const loadMoreBtn = mutedTimeline.querySelector<HTMLButtonElement>('[data-pakki-infinite-sentinel] button');
		expect(loadMoreBtn).not.toBeNull();
		act(() => {
			loadMoreBtn?.click();
		});
		expect(fetchOlder).toHaveBeenCalledOnce();

		const calls: Array<Record<string, unknown>> = [];

		function DualDirectionContextProbe({ showNewer }: { showNewer: boolean }) {
			const older = usePakkiPaginator<{ id: string }>({
				endpoint: 'users/notes',
				params: { userId: 'u-ctx' },
				initialId: 'n-100',
				initialDirection: 'older',
				fetcher: async (_ep, p) => {
					calls.push(p);
					return [{ id: 'n-099' }];
				},
			});
			const newer = usePakkiPaginator<{ id: string }>({
				endpoint: 'users/notes',
				params: { userId: 'u-ctx' },
				initialId: 'n-100',
				initialDirection: 'newer',
				enabled: showNewer,
				fetcher: async (_ep, p) => {
					calls.push(p);
					return [{ id: 'n-101' }];
				},
			});
			return createElement('div', {
				'data-older': older.items.map((x) => x.id).join(','),
				'data-newer': newer.items.map((x) => x.id).join(','),
			});
		}

		const noteDetailKey = '/notes/n-100#ctx-1';
		window.history.replaceState({ pakkiKey: noteDetailKey, pakkiNavIdx: 1 }, '');

		try {
			const probeEl = mount(createElement(DualDirectionContextProbe, { showNewer: false }));
			const root = roots.at(-1)!;
			await flushMicrotasks();
			expect(probeEl.firstElementChild?.getAttribute('data-older')).toBe('n-099');
			expect(calls).toHaveLength(1);
			expect(calls[0]?.untilId).toBe('n-100');

			act(() => {
				window.dispatchEvent(new window.Event('pakki:before-history-save'));
				window.history.replaceState({ pakkiKey: '/@author#2', pakkiNavIdx: 2 }, '');
				root.render(createElement('div', null, 'away'));
			});

			act(() => {
				window.history.replaceState({ pakkiKey: noteDetailKey, pakkiNavIdx: 1 }, '');
				root.render(createElement(DualDirectionContextProbe, { showNewer: true }));
			});
			await flushMicrotasks();

			expect(probeEl.firstElementChild?.getAttribute('data-older')).toBe('n-099');
			expect(probeEl.firstElementChild?.getAttribute('data-newer')).toBe('n-101');
			expect(calls).toHaveLength(2);
			expect(calls[1]?.sinceId).toBe('n-100');
		} finally {
			clearPakkiPaginatorHistoryCache();
			window.history.replaceState(prevState, '');
		}
	});

	it('caches peerSwrCacheKey snapshots with LRU cap, revalidates silently, prioritizes history cache, and clears on invalidation/account switch', async () => {
		clearPakkiPaginatorHistoryCache();
		clearPakkiPaginatorPeerSwrCache();
		const prevState = window.history.state;
		setAccount({ id: 'swr-u1', username: 'alice', token: 'tok-1' } as AccountWithToken);
		try {
			let resolveReval!: (items: Array<{ id: string }>) => void;
			let callIdx = 0;
			let latestHandle!: PakkiPaginatorHandle<{ id: string }>;
			function SwrProbe({ slot, keyName = 'explore' }: { slot: string; keyName?: string }) {
				const handle = usePakkiPaginator<{ id: string }>({
					endpoint: 'notes/featured',
					peerSwrCacheKey: keyName,
					params: { slot },
					initialLimit: 40,
					fetcher: async () => {
						callIdx += 1;
						if (callIdx === 1) {
							return Array.from({ length: 35 }, (_, i) => ({ id: `s-${String(35 - i).padStart(2, '0')}` }));
						}
						return new Promise<Array<{ id: string }>>((resolve) => {
							resolveReval = resolve;
						});
					},
				});
				latestHandle = handle;
				return createElement('div', {
					'data-fetching': String(handle.fetching),
					'data-revalidating': String(Boolean(handle.revalidating)),
					'data-resumed': String(Boolean(handle.resumedFromHistory)),
					'data-items': handle.items.map((x) => x.id).join(','),
				});
			}

			window.history.replaceState({ pakkiKey: '/explore#1', pakkiNavIdx: 1 }, '');
			const el1 = mount(createElement(SwrProbe, { slot: 'main' }));
			const root1 = roots.at(-1)!;
			await flushMicrotasks();
			expect(latestHandle.items).toHaveLength(35);
			act(() => {
				root1.unmount();
			});
			expect(getPakkiPaginatorPeerSwrEntryCount()).toBe(1);

			window.history.replaceState({ pakkiKey: '/explore#2', pakkiNavIdx: 2 }, '');
			const el2 = mount(createElement(SwrProbe, { slot: 'main' }));
			const root2 = roots.at(-1)!;
			expect(el2.firstElementChild?.getAttribute('data-fetching')).toBe('false');
			expect(el2.firstElementChild?.getAttribute('data-revalidating')).toBe('true');
			expect(el2.firstElementChild?.getAttribute('data-resumed')).toBe('false');
			expect(latestHandle.items).toHaveLength(PAKKI_MAX_PEER_SWR_ITEMS);

			await act(async () => {
				resolveReval([{ id: 's-new-1' }, { id: 's-35' }]);
			});
			await flushMicrotasks();
			expect(el2.firstElementChild?.getAttribute('data-revalidating')).toBe('false');
			expect(el2.firstElementChild?.getAttribute('data-items')).toBe('s-new-1,s-35');
			act(() => {
				root2.unmount();
			});

			window.history.replaceState({ pakkiKey: '/explore#1', pakkiNavIdx: 1 }, '');
			const elBack = mount(createElement(SwrProbe, { slot: 'main' }));
			const rootBack = roots.at(-1)!;
			expect(elBack.firstElementChild?.getAttribute('data-resumed')).toBe('true');
			expect(elBack.firstElementChild?.getAttribute('data-revalidating')).toBe('false');
			expect(latestHandle.items).toHaveLength(35);
			act(() => {
				rootBack.unmount();
			});

			for (let i = 0; i < PAKKI_MAX_PEER_SWR_SLOTS + 2; i++) {
				window.history.replaceState({ pakkiKey: `/explore#lru-${i}`, pakkiNavIdx: 10 + i }, '');
				const node = mount(createElement(SwrProbe, { slot: `lru-${i}`, keyName: `k-${i}` }));
				const r = roots.at(-1)!;
				callIdx = 0;
				await flushMicrotasks();
				act(() => {
					r.unmount();
				});
				node.remove();
			}
			expect(getPakkiPaginatorPeerSwrEntryCount()).toBe(PAKKI_MAX_PEER_SWR_SLOTS);

			invalidatePakkiTimelineCache();
			expect(getPakkiPaginatorPeerSwrEntryCount()).toBe(0);

			window.history.replaceState({ pakkiKey: '/explore#acct', pakkiNavIdx: 99 }, '');
			callIdx = 0;
			mount(createElement(SwrProbe, { slot: 'acct' }));
			const rAcct = roots.at(-1)!;
			await flushMicrotasks();
			act(() => {
				rAcct.unmount();
			});
			expect(getPakkiPaginatorPeerSwrEntryCount()).toBe(1);

			setAccount({ id: 'swr-u2', username: 'bob', token: 'tok-2' } as AccountWithToken);
			expect(getPakkiPaginatorPeerSwrEntryCount()).toBe(0);

			el1.remove();
			el2.remove();
			elBack.remove();
		} finally {
			clearPakkiPaginatorPeerSwrCache();
			clearPakkiPaginatorHistoryCache();
			setAccount(null);
			window.history.replaceState(prevState, '');
		}
	});
});
