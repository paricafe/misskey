/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import * as Misskey from 'misskey-js';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore } from '../src/core/entity-store.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import { clearPakkiPaginatorHistoryCache, clearPakkiPaginatorPeerSwrCache } from '../src/pages/shared/use-pakki-paginator.js';
import {
	PakkiNotificationItem,
	PakkiNotificationsPage,
	PakkiStreamingNotificationsTimeline,
} from '../src/pages/notifications/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiNoteContextValue } from '../src/note/index.js';
import type { PakkiMfmContextValue } from '../src/mfm/index.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiSnapshot,
} from '../src/core/types.js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement, parent?: HTMLElement): HTMLDivElement {
	const el = window.document.createElement('div');
	(parent ?? window.document.body).appendChild(el);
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
		fullPath: '/my/notifications',
		isTimelineRoute: false,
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
		realtimeMode: true,
		pollingInterval: 3,
		enablePullToRefresh: true,
		enableInfiniteScroll: true,
		enableHorizontalSwipe: false,
		useGroupedNotifications: true,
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

	const navigate = vi.fn((path: string) => {
		snapshot = { ...snapshot, fullPath: path };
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
		setPageMetadata: vi.fn(),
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

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'n1',
		createdAt: '2026-03-15T10:00:00.000Z',
		text: 'Hello note',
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
	const emit = (event: string, payload?: unknown) => {
		for (const fn of [...(handlers.get(event) ?? [])]) {
			fn(payload);
		}
	};
	return { connection, emit };
}

function makeApiRuntime(
	requestImpl: (endpoint: string, params?: Record<string, unknown>) => Promise<unknown>,
) {
	const channels: Array<ReturnType<typeof makeChannelStub> & { channel: string }> = [];
	const request = vi.fn(requestImpl) as unknown as PakkiApiRuntime['request'];
	const sendStream = vi.fn();
	const connectChannel = vi.fn((channel: string) => {
		const stub = makeChannelStub();
		channels.push({ ...stub, channel });
		return stub.connection;
	});

	setPakkiApiRuntime({
		request,
		requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
		connectChannel,
		subscribeNote: vi.fn(() => () => {}),
		sendStream,
	});

	return {
		request: request as unknown as ReturnType<typeof vi.fn>,
		sendStream,
		connectChannel,
		channels,
	};
}

async function flushMicrotasks(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe('PakkiNotificationsPage', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		window.document.body.dataset.ui = 'pakki';
	});

	afterEach(() => {
		vi.useRealTimers();
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) el.remove();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		resetPakkiApiRuntime();
		setPakkiMotionEnabledGetter(null);
		delete window.document.body.dataset.ui;
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('requires signed-in user and triggers bridge.actions.openSignin on sign-in click', async () => {
		const openSignin = vi.fn(async () => {});
		const { bridge, actions } = makeTestBridge({ user: null }, { openSignin });
		const { request, connectChannel } = makeApiRuntime(async () => []);

		const container = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
		await flushMicrotasks();

		expect(actions.setPageMetadata).toHaveBeenCalledWith({
			title: 'Notifications',
			icon: 'ti ti-bell',
		});
		expect(request).not.toHaveBeenCalled();
		expect(connectChannel).not.toHaveBeenCalled();
		expect(container.textContent).toContain('Sign in required');

		const signInBtn = Array.from(container.querySelectorAll('button')).find(
			(btn) => btn.textContent?.includes('Sign in'),
		) as HTMLButtonElement | undefined;
		expect(signInBtn).toBeDefined();

		act(() => {
			signInBtn!.click();
		});
		expect(openSignin).toHaveBeenCalledTimes(1);
	});

	it('renders tabs matching notifications.vue, shows actions only on all tab, and handles markAllAsRead + filter', async () => {
		vi.useFakeTimers();
		const { bridge } = makeTestBridge();
		const followNotification: Misskey.entities.Notification = {
			id: 'notif-1',
			createdAt: '2026-03-15T12:00:00.000Z',
			type: 'follow',
			userId: 'u1',
			user: makeUserLite(),
		};
		const { request } = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'i/notifications-grouped') return [followNotification];
			if (endpoint === 'notes/direct-messages') return [makeNote({ id: 'dm-1', visibility: 'specified', text: 'private message' })];
			if (endpoint === 'notes/mentions') return [makeNote({ id: 'm-1', text: '@viewer hi' })];
			if (endpoint === 'notifications/mark-all-as-read') return undefined;
			return [];
		});

		const container = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
		await flushMicrotasks();

		// Tabs match notifications.vue: all, mentions, directNotes
		const tabButtons = Array.from(container.querySelectorAll('button')).filter(
			(b) => ['All', 'Mentions', 'Direct notes'].includes(b.textContent?.trim() ?? ''),
		);
		expect(tabButtons.map((b) => b.textContent?.trim())).toEqual(['All', 'Mentions', 'Direct notes']);

		expect(request).toHaveBeenCalledWith('i/notifications-grouped', { limit: 20, excludeDirectMessages: true, markAsRead: false }, expect.anything());

		// Header actions visible on 'all' tab
		const filterBtn = container.querySelector('button[aria-label="Filter"]') as HTMLButtonElement | null;
		const markReadBtn = container.querySelector('button[aria-label="Mark all as read"]') as HTMLButtonElement | null;
		expect(filterBtn).not.toBeNull();
		expect(markReadBtn).not.toBeNull();

		// Open filter menu -> pick Reaction
		act(() => {
			filterBtn!.click();
		});
		const reactionMenuItem = Array.from(window.document.body.querySelectorAll('[role="menuitem"]')).find(
			(el) => el.textContent?.trim() === 'Reaction',
		) as HTMLButtonElement | undefined;
		expect(reactionMenuItem).toBeDefined();

		act(() => {
			reactionMenuItem!.click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await flushMicrotasks();

		const filteredCall = request.mock.calls.find(
			(call) => call[0] === 'i/notifications-grouped' && Array.isArray((call[1] as { excludeTypes?: unknown })?.excludeTypes),
		);
		expect(filteredCall).toBeDefined();
		const excluded = (filteredCall![1] as { excludeTypes: string[] }).excludeTypes;
		expect(excluded).not.toContain('reaction');
		expect(excluded).toContain('follow');
		expect(excluded.length).toBe(Misskey.notificationTypes.length - 1);

		// Re-open filter menu -> Clear resets excludeTypes
		act(() => {
			(container.querySelector('button[aria-label="Filter"]') as HTMLButtonElement).click();
		});
		const clearMenuItem = Array.from(window.document.body.querySelectorAll('[role="menuitem"]')).find(
			(el) => el.textContent?.trim() === 'Clear',
		) as HTMLButtonElement | undefined;
		expect(clearMenuItem).toBeDefined();

		act(() => {
			clearMenuItem!.click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await flushMicrotasks();
		expect(request.mock.calls.at(-1)?.[0]).toBe('i/notifications-grouped');
		expect((request.mock.calls.at(-1)?.[1] as { excludeTypes?: unknown })?.excludeTypes).toBeUndefined();

		// Mark all as read calls notifications/mark-all-as-read
		act(() => {
			(container.querySelector('button[aria-label="Mark all as read"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('notifications/mark-all-as-read', {}, undefined);

		act(() => {
			vi.advanceTimersByTime(1100);
		});

		// Switch to Mentions tab -> header actions hidden, notes/mentions fetched with limit 10
		const mentionsTabBtn = Array.from(container.querySelectorAll('button')).find(
			(b) => b.textContent?.trim() === 'Mentions',
		) as HTMLButtonElement;
		act(() => {
			mentionsTabBtn.click();
		});
		await flushMicrotasks();

		expect(container.querySelector('button[aria-label="Filter"]')).toBeNull();
		expect(container.querySelector('button[aria-label="Mark all as read"]')).toBeNull();
		expect(request).toHaveBeenCalledWith(
			'notes/mentions',
			{ limit: 10, excludeDirectMessages: true },
			expect.anything(),
			undefined,
			{ timeoutMs: 11_000, maxRetries: 1, maxTransportRetries: 1 },
		);
		expect(container.querySelector('img[src="/avatar/@viewer@example.com"]')).not.toBeNull();
		expect(container.textContent).toContain('hi');

		// Direct notes use the received-only inbox.
		const directTabBtn = Array.from(container.querySelectorAll('button')).find(
			(b) => b.textContent?.trim() === 'Direct notes',
		) as HTMLButtonElement;
		act(() => {
			directTabBtn.click();
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith(
			'notes/direct-messages',
			{ receivedOnly: true, limit: 10 },
			expect.anything(),
			undefined,
			{ timeoutMs: 11_000, maxRetries: 1, maxTransportRetries: 1 },
		);
	});

	it('respects initial query params (?tab=mentions, ?tab=directNotes, ?type=reaction) and useGroupedNotifications=false', async () => {
		const { bridge } = makeTestBridge({
			fullPath: '/my/notifications?tab=mentions',
			useGroupedNotifications: false,
		});
		const { request } = makeApiRuntime(async () => []);

		mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith(
			'notes/mentions',
			{ limit: 10, excludeDirectMessages: true },
			expect.anything(),
			undefined,
			{ timeoutMs: 11_000, maxRetries: 1, maxTransportRetries: 1 },
		);

		const { bridge: bridge2 } = makeTestBridge({
			fullPath: '/my/notifications',
			useGroupedNotifications: false,
		});
		mount(withProviders(
			createElement(PakkiNotificationsPage, { query: '?tab=all&type=reaction' }),
			{ bridge: bridge2 },
		));
		await flushMicrotasks();

		const ungroupedFiltered = request.mock.calls.find(
			(call) => call[0] === 'i/notifications',
		);
		expect(ungroupedFiltered).toBeDefined();
		expect((ungroupedFiltered![1] as { excludeTypes: string[] }).excludeTypes).not.toContain('reaction');
		expect((ungroupedFiltered![1] as { excludeTypes: string[] }).excludeTypes).toContain('follow');
	});

	it('handles realtime notifications, muted types, notificationFlushed, polling fallback, date separators, and pagination', async () => {
		vi.useFakeTimers();
		const { bridge } = makeTestBridge({ realtimeMode: true });
		const page1: Misskey.entities.Notification[] = [
			{
				id: 'n-2',
				createdAt: new Date(2026, 2, 16, 12, 0, 0).toISOString(),
				type: 'follow',
				userId: 'u2',
				user: makeUserLite({ id: 'u2', username: 'bob', name: 'Bob' }),
			},
			{
				id: 'n-1',
				createdAt: new Date(2026, 2, 15, 12, 0, 0).toISOString(),
				type: 'reply',
				userId: 'u1',
				user: makeUserLite(),
				note: makeNote({ id: 'reply-1', text: 'Reply content' }),
			},
		];
		const olderPage: Misskey.entities.Notification[] = [
			{
				id: 'n-0',
				createdAt: new Date(2026, 2, 15, 10, 0, 0).toISOString(),
				type: 'test',
			},
		];
		const { request, sendStream, channels } = makeApiRuntime(async (_ep, params) => {
			if (params?.untilId) return olderPage;
			if (params?.sinceId) return [];
			return page1;
		});

		const container = mount(withProviders(
			createElement(PakkiStreamingNotificationsTimeline, { excludeTypes: ['login'] }),
			{ bridge },
		));
		await flushMicrotasks();

		// Date separator rendered across day boundary
		const sep = container.querySelector('[data-pakki-date-separator="true"]');
		expect(sep).not.toBeNull();
		expect(sep?.textContent).toContain('3/16');
		expect(sep?.textContent).toContain('3/15');

		// reply renders PakkiNote while follow renders PakkiNotificationItem
		expect(container.textContent).toContain('Reply content');
		expect(container.querySelector('[data-pakki-notification="n-2"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-notification="n-1"]')).toBeNull();

		// Realtime channel connected
		expect(channels).toHaveLength(1);
		expect(channels[0]!.channel).toBe('main');

		act(() => {
			channels[0]!.emit('notification', {
				id: 'n-muted',
				createdAt: new Date(2026, 2, 16, 13, 0, 0).toISOString(),
				type: 'login',
			} satisfies Misskey.entities.Notification);
		});
		expect(sendStream).not.toHaveBeenCalled();
		expect(container.querySelector('[data-pakki-notification="n-muted"]')).toBeNull();

		// Non-muted notification is prepended
		act(() => {
			channels[0]!.emit('notification', {
				id: 'n-live',
				createdAt: new Date(2026, 2, 16, 13, 5, 0).toISOString(),
				type: 'test',
			} satisfies Misskey.entities.Notification);
		});
		expect(container.querySelector('[data-pakki-notification="n-live"]')).not.toBeNull();

		// Load more button fetches older items
		const loadMoreBtn = Array.from(container.querySelectorAll('button')).find(
			(b) => b.textContent?.trim() === 'Load more',
		) as HTMLButtonElement | undefined;
		expect(loadMoreBtn).toBeDefined();

		await act(async () => {
			loadMoreBtn!.click();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(request).toHaveBeenCalledWith(
			'i/notifications-grouped',
			expect.objectContaining({ untilId: 'n-1' }),
			expect.anything(),
		);
		expect(container.querySelector('[data-pakki-notification="n-0"]')).not.toBeNull();

		// notificationFlushed reloads timeline
		const callsBeforeFlush = request.mock.calls.length;
		await act(async () => {
			channels[0]!.emit('notificationFlushed');
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(request.mock.calls.length).toBeGreaterThan(callsBeforeFlush);

		// Polling fallback when realtimeMode = false
		const { bridge: pollBridge } = makeTestBridge({ realtimeMode: false, pollingInterval: 3 });
		const pollRuntime = makeApiRuntime(async (_ep, params) => {
			if (params?.sinceId) return [];
			return page1;
		});
		mount(withProviders(createElement(PakkiStreamingNotificationsTimeline), { bridge: pollBridge }));
		await flushMicrotasks();
		expect(pollRuntime.connectChannel).not.toHaveBeenCalled();

		const callsBeforePoll = pollRuntime.request.mock.calls.length;
		await act(async () => {
			vi.advanceTimersByTime(10_000);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(pollRuntime.request.mock.calls.length).toBeGreaterThan(callsBeforePoll);
	});

	it('renders error retry and empty state in PakkiStreamingNotificationsTimeline', async () => {
		const { bridge } = makeTestBridge();
		let fail = true;
		const { request } = makeApiRuntime(async () => {
			if (fail) throw new Error('network down');
			return [];
		});

		const container = mount(withProviders(createElement(PakkiStreamingNotificationsTimeline), { bridge }));
		await flushMicrotasks();

		expect(container.querySelector('[data-pakki-result="error"]')).not.toBeNull();
		const retryBtn = Array.from(container.querySelectorAll('button')).find(
			(b) => b.textContent?.trim() === 'Retry',
		) as HTMLButtonElement;
		fail = false;
		await act(async () => {
			retryBtn.click();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(request).toHaveBeenCalledTimes(2);
		expect(container.querySelector('[data-pakki-result="empty"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-system-icon="notifications"]')).not.toBeNull();
		expect(container.textContent).toContain('No notifications');
	});

	it('queues live notifications while document is hidden and releases when visible, and surfaces markAllAsRead errors', async () => {
		const { bridge } = makeTestBridge({ realtimeMode: true });
		let failMarkRead = true;
		const initialItem: Misskey.entities.Notification = {
			id: 'vis-1',
			createdAt: '2026-03-15T10:00:00.000Z',
			type: 'login',
		};
		const { channels } = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'i/notifications-grouped') return [initialItem];
			if (endpoint === 'notifications/mark-all-as-read' && failMarkRead) {
				throw new Error('Failed mark read');
			}
			return [];
		});

		const container = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
		await flushMicrotasks();

		// Simulate document hidden -> live notification is queued instead of immediately prepended
		const origDesc = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
		Object.defineProperty(window.document, 'visibilityState', {
			configurable: true,
			get: () => 'hidden',
		});
		act(() => {
			window.document.dispatchEvent(new window.Event('visibilitychange'));
		});

		act(() => {
			channels[0]!.emit('notification', {
				id: 'vis-queued',
				createdAt: '2026-03-15T10:05:00.000Z',
				type: 'test',
			} satisfies Misskey.entities.Notification);
		});
		expect(container.querySelector('[data-pakki-notification="vis-queued"]')).toBeNull();

		// Visible again -> releases queued item
		Object.defineProperty(window.document, 'visibilityState', {
			configurable: true,
			get: () => 'visible',
		});
		act(() => {
			window.document.dispatchEvent(new window.Event('visibilitychange'));
		});
		expect(container.querySelector('[data-pakki-notification="vis-queued"]')).not.toBeNull();

		if (origDesc) {
			Object.defineProperty(window.document, 'visibilityState', origDesc);
		} else {
			delete (window.document as { visibilityState?: unknown }).visibilityState;
		}

		// Failed mark-all-as-read shows error alert dialog
		act(() => {
			(container.querySelector('button[aria-label="Mark all as read"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Failed mark read');
		failMarkRead = false;
	});

	it('defers readNotification while hidden and suppresses automatic server read ack when type filter is active', async () => {
		const { bridge } = makeTestBridge({ realtimeMode: true });
		const { request, sendStream } = makeApiRuntime(async () => [{
			id: 'ack-1',
			createdAt: '2026-03-15T10:00:00.000Z',
			type: 'reaction',
			reaction: '👍',
			userId: 'u1',
			user: makeUserLite(),
			note: makeNote({ id: 'ack-note-1' }),
		}]);

		mount(withProviders(createElement(PakkiNotificationsPage, { query: '?tab=all&type=reaction' }), { bridge }));
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith(
			'i/notifications-grouped',
			expect.objectContaining({ markAsRead: false, excludeTypes: expect.any(Array) }),
			expect.anything(),
		);
		expect(sendStream).not.toHaveBeenCalled();

		const origDesc = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
		try {
			Object.defineProperty(window.document, 'visibilityState', {
				configurable: true,
				get: () => 'hidden',
			});
			const { bridge: hiddenBridge } = makeTestBridge({ realtimeMode: true });
			const hiddenApi = makeApiRuntime(async () => [{
				id: 'ack-2',
				createdAt: '2026-03-15T10:00:00.000Z',
				type: 'follow',
				userId: 'u1',
				user: makeUserLite(),
			}]);

			mount(withProviders(createElement(PakkiNotificationsPage), { bridge: hiddenBridge }));
			await flushMicrotasks();
			expect(hiddenApi.sendStream).not.toHaveBeenCalled();

			act(() => {
				hiddenApi.channels[0]!.emit('notification', {
					id: 'ack-3',
					createdAt: '2026-03-15T10:05:00.000Z',
					type: 'follow',
					userId: 'u1',
					user: makeUserLite(),
				} satisfies Misskey.entities.Notification);
			});
			expect(hiddenApi.sendStream).not.toHaveBeenCalled();

			Object.defineProperty(window.document, 'visibilityState', {
				configurable: true,
				get: () => 'visible',
			});
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			expect(hiddenApi.sendStream).toHaveBeenCalledWith('readNotification', undefined);

			const unfilteredGate = Promise.withResolvers<Misskey.entities.Notification[]>();
			let filterClearPhase = 0;
			const clearFilterApi = makeApiRuntime(async (_ep, params) => {
				filterClearPhase += 1;
				if (Array.isArray(params?.excludeTypes)) {
					return [{
						id: 'flt-1',
						createdAt: '2026-03-15T10:00:00.000Z',
						type: 'reaction',
						reaction: '👍',
						userId: 'u1',
						user: makeUserLite(),
						note: makeNote({ id: 'flt-note' }),
					}];
				}
				return await unfilteredGate.promise;
			});
			const { bridge: clearFilterBridge } = makeTestBridge({ realtimeMode: true });
			const clearFilterEl = mount(withProviders(createElement(PakkiNotificationsPage, { query: '?tab=all&type=reaction' }), { bridge: clearFilterBridge }));
			await flushMicrotasks();
			expect(filterClearPhase).toBe(1);
			expect(clearFilterApi.sendStream).not.toHaveBeenCalled();

			act(() => {
				(clearFilterEl.querySelector('button[aria-label="Filter"]') as HTMLButtonElement).click();
			});
			const clearBtn = Array.from(window.document.body.querySelectorAll('[role="menuitem"]')).find((el) => el.textContent?.trim() === 'Clear') as HTMLButtonElement;
			act(() => {
				clearBtn.click();
			});
			await flushMicrotasks();
			expect(clearFilterApi.sendStream).not.toHaveBeenCalled();

			await act(async () => {
				unfilteredGate.resolve([{
					id: 'flt-2',
					createdAt: '2026-03-15T10:01:00.000Z',
					type: 'follow',
					userId: 'u1',
					user: makeUserLite(),
				}]);
			});
			await flushMicrotasks();
			expect(clearFilterApi.sendStream).toHaveBeenCalledWith('readNotification', undefined);

			const errBridge = makeTestBridge({
				realtimeMode: true,
				user: {
					...makeSnapshot().user!,
					hasUnreadNotification: true,
					unreadNotificationsCount: 3,
				},
			});
			const errApi = makeApiRuntime(async () => {
				throw new Error('server down');
			});
			mount(withProviders(createElement(PakkiNotificationsPage), { bridge: errBridge.bridge }));
			await flushMicrotasks();
			expect(errApi.sendStream).not.toHaveBeenCalled();
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			act(() => { window.document.dispatchEvent(new window.Event('visibilitychange')); });
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			act(() => { window.document.dispatchEvent(new window.Event('visibilitychange')); });
			expect(errApi.sendStream).not.toHaveBeenCalled();

			vi.useFakeTimers();
			let failMarkReadPost = true;
			let pollCount = 0;
			const pollApi = makeApiRuntime(async (ep, params) => {
				if (ep === 'notifications/mark-all-as-read') {
					if (failMarkReadPost) throw new Error('temp 503');
					return undefined;
				}
				if (params?.sinceId) {
					pollCount += 1;
					return [];
				}
				return [{
					id: 'poll-1',
					createdAt: '2026-03-15T10:00:00.000Z',
					type: 'follow',
					userId: 'u1',
					user: makeUserLite(),
				}];
			});
			const pollBridge = makeTestBridge({ realtimeMode: false, pollingInterval: 3 });
			mount(withProviders(createElement(PakkiNotificationsPage), { bridge: pollBridge.bridge }));
			await flushMicrotasks();
			expect(pollApi.request.mock.calls.filter(c => c[0] === 'notifications/mark-all-as-read')).toHaveLength(1);

			failMarkReadPost = false;
			await act(async () => {
				vi.advanceTimersByTime(10_500);
			});
			await flushMicrotasks();
			expect(pollCount).toBe(1);
			expect(pollApi.request.mock.calls.filter(c => c[0] === 'notifications/mark-all-as-read')).toHaveLength(2);

			await act(async () => {
				vi.advanceTimersByTime(10_500);
			});
			await flushMicrotasks();
			expect(pollCount).toBe(2);
			expect(pollApi.request.mock.calls.filter(c => c[0] === 'notifications/mark-all-as-read')).toHaveLength(2);
		} finally {
			if (origDesc) {
				Object.defineProperty(window.document, 'visibilityState', origDesc);
			} else {
				delete (window.document as { visibilityState?: unknown }).visibilityState;
			}
		}
	});

	it('triggers infinite scroll via IntersectionObserver and pull-to-refresh on notifications timeline', async () => {
		const { bridge } = makeTestBridge();
		let intersectCb: ((entries: IntersectionObserverEntry[]) => void) | null = null;
		const observeMock = vi.fn();
		const disconnectMock = vi.fn();

		class StubIntersectionObserver {
			constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
				intersectCb = cb;
			}
			observe = observeMock;
			unobserve = vi.fn();
			disconnect = disconnectMock;
			takeRecords = () => [];
			root = null;
			rootMargin = '';
			thresholds = [];
		}
		vi.stubGlobal('IntersectionObserver', StubIntersectionObserver);

		const firstItem: Misskey.entities.Notification = {
			id: 'inf-1',
			createdAt: '2026-03-15T10:00:00.000Z',
			type: 'login',
		};
		const olderItem: Misskey.entities.Notification = {
			id: 'inf-0',
			createdAt: '2026-03-15T09:00:00.000Z',
			type: 'createToken',
		};
		const { request } = makeApiRuntime(async (_ep, params) => {
			if (params?.untilId) return [olderItem];
			return [firstItem];
		});

		const container = mount(withProviders(createElement(PakkiStreamingNotificationsTimeline), { bridge }));
		await flushMicrotasks();

		expect(observeMock).toHaveBeenCalled();
		expect(intersectCb).not.toBeNull();

		await act(async () => {
			intersectCb!([{ isIntersecting: true } as IntersectionObserverEntry]);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(request).toHaveBeenCalledWith(
			'i/notifications-grouped',
			expect.objectContaining({ untilId: 'inf-1' }),
			expect.anything(),
		);
		expect(container.querySelector('[data-pakki-notification="inf-0"]')).not.toBeNull();

		// Pull-to-refresh gesture triggers reload
		const ptrEl = container.firstElementChild as HTMLElement;
		const callsBeforePtr = request.mock.calls.length;
		const startEv = new window.Event('touchstart', { bubbles: true });
		Object.defineProperty(startEv, 'touches', { value: [{ screenX: 0, screenY: 100 }] });
		act(() => {
			ptrEl.dispatchEvent(startEv);
		});
		const moveEv = new window.Event('touchmove', { bubbles: true, cancelable: true });
		Object.defineProperty(moveEv, 'touches', { value: [{ screenX: 0, screenY: 320 }] });
		act(() => {
			window.dispatchEvent(moveEv);
		});
		await act(async () => {
			window.dispatchEvent(new window.Event('touchend', { bubbles: true }));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(request.mock.calls.length).toBeGreaterThan(callsBeforePtr);
	});
});

describe('PakkiNotificationItem', () => {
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

	it('renders all notification types and navigates cleanly on link clicks', () => {
		const { bridge, navigate } = makeTestBridge();
		const alice = makeUserLite({ id: 'u-alice', username: 'alice', name: 'Alice' });
		const bob = makeUserLite({ id: 'u-bob', username: 'bob', name: 'Bob' });
		const note = makeNote({
			id: 'note-1',
			text: 'Original post',
			user: alice,
			reactionEmojis: { blobcat: TINY_IMG },
		});
		const renote = makeNote({
			id: 'note-rn',
			text: null,
			user: bob,
			renoteId: 'note-1',
			renote: note,
		});

		const samples: Misskey.entities.Notification[] = [
			{ id: 't-note', createdAt: '2026-03-15T10:00:00Z', type: 'note', userId: alice.id, user: alice, note },
			{ id: 't-follow', createdAt: '2026-03-15T10:00:00Z', type: 'follow', userId: alice.id, user: alice },
			{ id: 't-mention', createdAt: '2026-03-15T10:00:00Z', type: 'mention', userId: alice.id, user: alice, note },
			{ id: 't-reply', createdAt: '2026-03-15T10:00:00Z', type: 'reply', userId: alice.id, user: alice, note },
			{ id: 't-renote', createdAt: '2026-03-15T10:00:00Z', type: 'renote', userId: bob.id, user: bob, note: renote },
			{ id: 't-quote', createdAt: '2026-03-15T10:00:00Z', type: 'quote', userId: alice.id, user: alice, note },
			{ id: 't-reaction-unicode', createdAt: '2026-03-15T10:00:00Z', type: 'reaction', userId: bob.id, user: bob, note, reaction: '❤️' },
			{ id: 't-reaction-custom', createdAt: '2026-03-15T10:00:00Z', type: 'reaction', userId: bob.id, user: bob, note, reaction: ':blobcat:' },
			{ id: 't-poll', createdAt: '2026-03-15T10:00:00Z', type: 'pollEnded', userId: alice.id, user: alice, note },
			{
				id: 't-freq-acc',
				createdAt: '2026-03-15T10:00:00Z',
				type: 'followRequestAccepted',
				userId: bob.id,
				user: bob,
				message: 'Welcome!',
			},
			{
				id: 't-role-icon',
				createdAt: '2026-03-15T10:00:00Z',
				type: 'roleAssigned',
				role: {
					id: 'r1',
					createdAt: '2026-01-01T00:00:00Z',
					updatedAt: '2026-01-01T00:00:00Z',
					name: 'Moderator',
					color: null,
					iconUrl: TINY_IMG,
					description: '',
					isModerator: true,
					isAdministrator: false,
					displayOrder: 0,
					target: 'manual',
					condFormula: { id: 'cf-1', type: 'isLocal' },
					isPublic: true,
					isExplorable: true,
					asBadge: true,
					preserveAssignmentOnMoveAccount: false,
					canEditMembersByModerator: false,
					policies: {},
					usersCount: 1,
				},
			},
			{
				id: 't-role-plain',
				createdAt: '2026-03-15T10:00:00Z',
				type: 'roleAssigned',
				role: {
					id: 'r2',
					createdAt: '2026-01-01T00:00:00Z',
					updatedAt: '2026-01-01T00:00:00Z',
					name: 'Supporter',
					color: null,
					iconUrl: null,
					description: '',
					isModerator: false,
					isAdministrator: false,
					displayOrder: 1,
					target: 'manual',
					condFormula: { id: 'cf-2', type: 'isLocal' },
					isPublic: false,
					isExplorable: false,
					asBadge: false,
					preserveAssignmentOnMoveAccount: false,
					canEditMembersByModerator: false,
					policies: {},
					usersCount: 2,
				},
			},
			{ id: 't-ach', createdAt: '2026-03-15T10:00:00Z', type: 'achievementEarned', achievement: 'notes1' },
			{ id: 't-exp', createdAt: '2026-03-15T10:00:00Z', type: 'exportCompleted', exportedEntity: 'note', fileId: 'file-123' },
			{ id: 't-login', createdAt: '2026-03-15T10:00:00Z', type: 'login' },
			{ id: 't-token', createdAt: '2026-03-15T10:00:00Z', type: 'createToken' },
			{ id: 't-sched-ok', createdAt: '2026-03-15T10:00:00Z', type: 'scheduledNotePosted', note },
			{
				id: 't-sched-fail',
				createdAt: '2026-03-15T10:00:00Z',
				type: 'scheduledNotePostFailed',
				noteDraft: {
					id: 'd1',
					createdAt: '2026-03-15T10:00:00Z',
					scheduledAt: Date.now(),
					isActuallyScheduled: true,
					userId: 'me-1',
					user: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
					text: 'Draft',
					cw: null,
					files: [],
					fileIds: [],
					hashtag: null,
					visibility: 'public',
					localOnly: false,
					reactionAcceptance: null,
					visibleUserIds: [],
					channelId: null,
					replyId: null,
					renoteId: null,
					poll: null,
				},
			},
			{
				id: 't-chat-inv',
				createdAt: '2026-03-15T10:00:00Z',
				type: 'chatRoomInvitationReceived',
				invitation: {
					id: 'inv-1',
					createdAt: '2026-03-15T10:00:00Z',
					userId: alice.id,
					user: alice,
					roomId: 'room-1',
					room: {
						id: 'room-1',
						createdAt: '2026-03-15T10:00:00Z',
						ownerId: alice.id,
						owner: alice,
						name: 'Lounge',
						description: '',
					},
				},
			},
			{ id: 't-app', createdAt: '2026-03-15T10:00:00Z', type: 'app', header: 'App Alert', body: 'Hello **world**', icon: TINY_IMG },
			{ id: 't-test', createdAt: '2026-03-15T10:00:00Z', type: 'test' },
			{
				id: 't-react-grp',
				createdAt: '2026-03-15T10:00:00Z',
				type: 'reaction:grouped',
				note,
				reactions: [
					{ user: alice, reaction: '❤️' },
					{ user: alice, reaction: '👍' },
					{ user: bob, reaction: ':blobcat:' },
				],
			},
			{
				id: 't-react-like',
				createdAt: '2026-03-15T10:00:00Z',
				type: 'reaction:grouped',
				note: { ...note, reactionAcceptance: 'likeOnly' },
				reactions: [{ user: alice, reaction: '❤️' }],
			},
			{
				id: 't-renote-grp',
				createdAt: '2026-03-15T10:00:00Z',
				type: 'renote:grouped',
				note: renote,
				users: [alice, bob],
			},
		];

		const container = mount(withProviders(
			createElement('div', null, samples.map((notification) => (
				createElement(PakkiNotificationItem, {
					key: notification.id,
					notification,
					withTime: true,
					full: true,
				})
			))),
			{ bridge },
		));

		expect(container.textContent).toContain('New note: Alice');
		expect(container.textContent).toContain('Followed you');
		expect(container.textContent).toContain('Poll ended');
		expect(container.textContent).toContain('Follow request accepted');
		expect(container.textContent).toContain('Welcome!');
		expect(container.textContent).toContain('Moderator');
		expect(container.textContent).toContain('Supporter');
		expect(container.textContent).toContain('First note');
		expect(container.textContent).toContain('Export of Notes completed');
		expect(container.textContent).toContain('Show file');
		expect(container.textContent).toContain('New login');
		expect(container.textContent).toContain('Token created');
		expect(container.textContent).toContain('Scheduled note posted');
		expect(container.textContent).toContain('Scheduled note failed');
		expect(container.textContent).toContain('Lounge');
		expect(container.textContent).toContain('App Alert');
		expect(container.textContent).toContain('Hello world');
		expect(container.textContent).toContain('Notifications appear like this.');
		// Distinct users count in reaction:grouped (alice reacted twice + bob once = 2 users)
		expect(container.textContent).toContain('Reacted by 2 users');
		expect(container.textContent).toContain('Liked by 1 users');
		expect(container.textContent).toContain('Renoted by 2 users');

		// Test clickable links navigate properly
		const achLink = container.querySelector('a[href="/my/achievements"]') as HTMLAnchorElement;
		const fileLink = container.querySelector('a[href="/my/drive/file/file-123"]') as HTMLAnchorElement;
		const appsLink = container.querySelector('a[href="/settings/apps"]') as HTMLAnchorElement;
		const noteLink = container.querySelector('a[href="/notes/note-1"]') as HTMLAnchorElement;
		const userLink = container.querySelector('a[href="/@alice"]') as HTMLAnchorElement;

		act(() => {
			achLink.click();
			fileLink.click();
			appsLink.click();
			noteLink.click();
			userLink.click();
		});

		expect(navigate).toHaveBeenCalledWith('/my/achievements');
		expect(navigate).toHaveBeenCalledWith('/my/drive/file/file-123');
		expect(navigate).toHaveBeenCalledWith('/settings/apps');
		expect(navigate).toHaveBeenCalledWith('/notes/note-1');
		expect(navigate).toHaveBeenCalledWith('/@alice');
	});

	it('handles receiveFollowRequest accept and reject buttons when full=true', async () => {
		const { bridge } = makeTestBridge();
		const { request } = makeApiRuntime(async () => undefined);
		const reqNotif: Misskey.entities.Notification = {
			id: 'freq-1',
			createdAt: '2026-03-15T10:00:00Z',
			type: 'receiveFollowRequest',
			userId: 'u-req',
			user: makeUserLite({ id: 'u-req', username: 'carol', name: 'Carol' }),
		};

		// full=false hides action buttons
		const compact = mount(withProviders(
			createElement(PakkiNotificationItem, { notification: reqNotif, full: false }),
			{ bridge },
		));
		expect(compact.textContent).toContain('Follow request received');
		expect(compact.querySelectorAll('button')).toHaveLength(0);

		// full=true shows Accept and Reject, clicking Accept calls API and hides buttons
		const acceptContainer = mount(withProviders(
			createElement(PakkiNotificationItem, { notification: reqNotif, full: true }),
			{ bridge },
		));
		const acceptBtn = Array.from(acceptContainer.querySelectorAll('button')).find(
			(b) => b.textContent?.includes('Accept'),
		) as HTMLButtonElement;
		expect(acceptBtn).toBeDefined();
		await act(async () => {
			acceptBtn.click();
			await Promise.resolve();
		});
		expect(request).toHaveBeenCalledWith('following/requests/accept', { userId: 'u-req' }, undefined);
		expect(acceptContainer.querySelectorAll('button')).toHaveLength(0);

		// Reject path on a fresh item
		const rejectContainer = mount(withProviders(
			createElement(PakkiNotificationItem, {
				notification: { ...reqNotif, id: 'freq-2' },
				full: true,
			}),
			{ bridge },
		));
		const rejectBtn = Array.from(rejectContainer.querySelectorAll('button')).find(
			(b) => b.textContent?.includes('Reject'),
		) as HTMLButtonElement;
		await act(async () => {
			rejectBtn.click();
			await Promise.resolve();
		});
		expect(request).toHaveBeenCalledWith('following/requests/reject', { userId: 'u-req' }, undefined);
		expect(rejectContainer.querySelectorAll('button')).toHaveLength(0);
	});

	it('masks soft-word-muted note bodies and nested reply/renote targets in notification summaries while preserving own notes', () => {
		const { bridge } = makeTestBridge();
		const mutedAuthor = makeUserLite({ id: 'u-other', username: 'mallory', name: 'Mallory' });
		const selfAuthor = makeUserLite({ id: 'u-me', username: 'alice', name: 'Alice' });
		const mutedNote: Misskey.entities.Note = {
			id: 'note-soft-1',
			createdAt: '2026-03-15T10:00:00Z',
			userId: mutedAuthor.id,
			user: mutedAuthor,
			text: 'contains spoilerphrase secret',
			cw: null,
			visibility: 'public',
			localOnly: false,
			reactionAcceptance: null,
			renoteCount: 0,
			repliesCount: 0,
			reactionCount: 0,
			reactions: {},
			reactionEmojis: {},
			fileIds: [],
			files: [],
			replyId: null,
			renoteId: null,
		};
		const directMutedNotif: Misskey.entities.Notification = {
			id: 'notif-soft-1',
			createdAt: '2026-03-15T10:00:00Z',
			type: 'note',
			userId: mutedAuthor.id,
			user: mutedAuthor,
			note: mutedNote,
		};
		const nestedQuoteNotif: Misskey.entities.Notification = {
			id: 'notif-soft-2',
			createdAt: '2026-03-15T10:01:00Z',
			type: 'quote',
			userId: selfAuthor.id,
			user: selfAuthor,
			note: {
				...mutedNote,
				id: 'note-soft-2',
				userId: selfAuthor.id,
				user: selfAuthor,
				text: 'my own commentary with spoilerphrase',
				renoteId: 'note-soft-1',
				renote: mutedNote,
			},
		};

		const noteCtx: PakkiNoteContextValue = {
			currentUser: selfAuthor,
			mutedWords: [['spoilerphrase']],
		};

		const directDom = mount(withProviders(
			createElement(PakkiNotificationItem, { notification: directMutedNotif }),
			{ bridge, noteCtx },
		));
		expect(directDom.textContent).not.toContain('spoilerphrase');
		expect(directDom.querySelector('a[title]')?.getAttribute('title')).not.toContain('spoilerphrase');

		const quoteDom = mount(withProviders(
			createElement(PakkiNotificationItem, { notification: nestedQuoteNotif }),
			{ bridge, noteCtx },
		));
		expect(quoteDom.textContent).toContain('my own commentary with spoilerphrase');
		expect(quoteDom.textContent).not.toContain('contains spoilerphrase secret');
	});

	it('catches up missed notifications on pakkiKey history resume and defers readNotification until catch-up finishes', async () => {
		const { clearPakkiPaginatorHistoryCache } = await import('../src/pages/shared/use-pakki-paginator.js');
		const prevState = window.history.state;
		clearPakkiPaginatorHistoryCache();

		const catchUpGate = Promise.withResolvers<Misskey.entities.Notification[]>();
		let holdCatchUp = false;
		const { request, sendStream, channels } = makeApiRuntime(async (_ep, params) => {
			if (params?.sinceId === 'n-100') {
				if (holdCatchUp) return catchUpGate.promise;
				return [{
					id: 'n-101',
					createdAt: '2026-03-16T12:01:00.000Z',
					type: 'test',
				}];
			}
			return [{
				id: 'n-100',
				createdAt: '2026-03-16T12:00:00.000Z',
				type: 'test',
			}];
		});

		const notifHistoryKey = '/my/notifications#hist-notif-1';
		window.history.replaceState({ pakkiKey: notifHistoryKey, pakkiNavIdx: 1 }, '');
		const { bridge } = makeTestBridge({ realtimeMode: true });

		try {
			const container = mount(withProviders(
				createElement(PakkiStreamingNotificationsTimeline),
				{ bridge },
			));
			const root = roots.at(-1)!;
			await flushMicrotasks();
			expect(container.querySelector('[data-pakki-notification="n-100"]')).not.toBeNull();

			act(() => {
				window.dispatchEvent(new window.Event('pakki:before-history-save'));
				window.history.replaceState({ pakkiKey: '/notes/n-detail#2', pakkiNavIdx: 2 }, '');
				root.render(createElement('div', null, 'detail'));
			});

			holdCatchUp = true;
			request.mockClear();
			sendStream.mockClear();
			act(() => {
				window.history.replaceState({ pakkiKey: notifHistoryKey, pakkiNavIdx: 1 }, '');
				root.render(withProviders(
					createElement(PakkiStreamingNotificationsTimeline),
					{ bridge },
				));
			});
			await flushMicrotasks();

			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'n-100', markAsRead: false }),
				expect.anything(),
			);

			const ptrEl = container.firstElementChild as HTMLElement;
			const startEv = new window.Event('touchstart', { bubbles: true });
			Object.defineProperty(startEv, 'touches', { value: [{ screenX: 0, screenY: 100 }] });
			act(() => {
				ptrEl.dispatchEvent(startEv);
			});
			const moveEv = new window.Event('touchmove', { bubbles: true, cancelable: true });
			Object.defineProperty(moveEv, 'touches', { value: [{ screenX: 0, screenY: 320 }] });
			act(() => {
				window.dispatchEvent(moveEv);
			});
			await act(async () => {
				window.dispatchEvent(new window.Event('touchend', { bubbles: true }));
				await Promise.resolve();
			});

			for (const [, callParams] of request.mock.calls) {
				expect(callParams).toEqual(expect.objectContaining({ markAsRead: false }));
			}

			act(() => {
				channels.at(-1)!.emit('notification', {
					id: 'n-102',
					createdAt: '2026-03-16T12:02:00.000Z',
					type: 'test',
				} satisfies Misskey.entities.Notification);
			});
			expect(sendStream).not.toHaveBeenCalledWith('readNotification', undefined);

			await act(async () => {
				catchUpGate.resolve([{
					id: 'n-101',
					createdAt: '2026-03-16T12:01:00.000Z',
					type: 'test',
				}]);
				await Promise.resolve();
			});
			await flushMicrotasks();

			const renderedIds = Array.from(container.querySelectorAll<HTMLElement>('[data-pakki-notification]'))
				.map((el) => el.getAttribute('data-pakki-notification'));
			expect(renderedIds).toEqual(['n-102', 'n-101', 'n-100']);
			expect(sendStream).toHaveBeenCalledWith('readNotification', undefined);
		} finally {
			clearPakkiPaginatorHistoryCache();
			window.history.replaceState(prevState, '');
		}
	});

	it('holds read state across failed catch-up, persists retrySinceId across revisit, and pages past grouped short batches', async () => {
		const { clearPakkiPaginatorHistoryCache } = await import('../src/pages/shared/use-pakki-paginator.js');
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const prevState = window.history.state;
		clearPakkiPaginatorHistoryCache();

		let failCatchUp = false;
		const { request, sendStream, channels } = makeApiRuntime(async (_ep, params) => {
			if (params?.sinceId === 'n-100') {
				if (failCatchUp) {
					throw new Error('network down');
				}
				await new Promise((resolve) => window.setTimeout(resolve, 25));
				const groupedFirstPage: Misskey.entities.Notification[] = [];
				for (let i = 101; i <= 128; i++) {
					groupedFirstPage.push({
						id: `n-${i}`,
						createdAt: '2026-03-16T12:01:00.000Z',
						type: 'test',
					});
				}
				groupedFirstPage.push({
					id: 'n-130',
					createdAt: '2026-03-16T12:02:00.000Z',
					type: 'reaction:grouped',
					note: makeNote({ id: 'note-grp' }),
					reactions: [
						{ user: makeUserLite({ id: 'u-r1', username: 'r1' }), reaction: '👍' },
						{ user: makeUserLite({ id: 'u-r2', username: 'r2' }), reaction: '❤️' },
					],
				});
				return groupedFirstPage;
			}
			if (params?.sinceId === 'n-130') {
				await new Promise((resolve) => window.setTimeout(resolve, 20));
				return [{
					id: 'n-131',
					createdAt: '2026-03-16T12:03:00.000Z',
					type: 'test',
				}];
			}
			if (params?.untilId === 'n-100') {
				return [{
					id: 'n-099',
					createdAt: '2026-03-16T11:59:00.000Z',
					type: 'test',
				}];
			}
			return [{
				id: 'n-100',
				createdAt: '2026-03-16T12:00:00.000Z',
				type: 'test',
			}];
		});

		const notifHistoryKey = '/my/notifications#hist-notif-gap';
		window.history.replaceState({ pakkiKey: notifHistoryKey, pakkiNavIdx: 1 }, '');
		const { bridge } = makeTestBridge({ realtimeMode: true, enableInfiniteScroll: false });

		try {
			const container = mount(withProviders(
				createElement(PakkiStreamingNotificationsTimeline),
				{ bridge },
			));
			const root = roots.at(-1)!;
			await flushMicrotasks();
			expect(container.querySelector('[data-pakki-notification="n-100"]')).not.toBeNull();

			act(() => {
				window.dispatchEvent(new window.Event('pakki:before-history-save'));
				window.history.replaceState({ pakkiKey: '/notes/n-1#2', pakkiNavIdx: 2 }, '');
				root.render(createElement('div', null, 'away-1'));
			});

			failCatchUp = true;
			sendStream.mockClear();
			act(() => {
				window.history.replaceState({ pakkiKey: notifHistoryKey, pakkiNavIdx: 1 }, '');
				root.render(withProviders(
					createElement(PakkiStreamingNotificationsTimeline),
					{ bridge },
				));
			});

			act(() => {
				channels.at(-1)!.emit('notification', {
					id: 'n-202',
					createdAt: '2026-03-16T12:04:00.000Z',
					type: 'test',
				} satisfies Misskey.entities.Notification);
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'n-100', markAsRead: false }),
				expect.anything(),
			);
			expect(sendStream).not.toHaveBeenCalledWith('readNotification', undefined);

			act(() => {
				channels.at(-1)!.emit('notification', {
					id: 'n-203',
					createdAt: '2026-03-16T12:05:00.000Z',
					type: 'test',
				} satisfies Misskey.entities.Notification);
			});
			expect(sendStream).not.toHaveBeenCalledWith('readNotification', undefined);

			const loadMoreBtn = container.querySelector<HTMLButtonElement>('[data-pakki-infinite-sentinel] button');
			expect(loadMoreBtn).not.toBeNull();
			await act(async () => {
				loadMoreBtn!.click();
				await Promise.resolve();
			});
			await flushMicrotasks();
			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ untilId: 'n-100', markAsRead: false }),
				expect.anything(),
			);
			expect(sendStream).not.toHaveBeenCalledWith('readNotification', undefined);

			act(() => {
				window.dispatchEvent(new window.Event('pakki:before-history-save'));
				window.history.replaceState({ pakkiKey: '/notes/n-2#2', pakkiNavIdx: 2 }, '');
				root.render(createElement('div', null, 'away-2'));
			});

			failCatchUp = false;
			request.mockClear();
			act(() => {
				window.history.replaceState({ pakkiKey: notifHistoryKey, pakkiNavIdx: 1 }, '');
				root.render(withProviders(
					createElement(PakkiStreamingNotificationsTimeline),
					{ bridge },
				));
			});
			await act(async () => {
				await new Promise((resolve) => window.setTimeout(resolve, 80));
			});
			await flushMicrotasks();

			for (const [, callParams] of request.mock.calls) {
				expect(callParams).toEqual(expect.objectContaining({ markAsRead: false }));
			}
			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'n-100', markAsRead: false }),
				expect.anything(),
			);
			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'n-130', markAsRead: false }),
				expect.anything(),
			);
			expect(container.querySelector('[data-pakki-notification="n-131"]')).not.toBeNull();
			expect(sendStream).toHaveBeenCalledWith('readNotification', undefined);
		} finally {
			warnSpy.mockRestore();
			clearPakkiPaginatorHistoryCache();
			window.history.replaceState(prevState, '');
		}
	});

	it('acknowledges server read state when same-page manual retry succeeds after failed history resume catch-up', async () => {
		const { clearPakkiPaginatorHistoryCache } = await import('../src/pages/shared/use-pakki-paginator.js');
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const prevState = window.history.state;
		clearPakkiPaginatorHistoryCache();

		let failCatchUp = false;
		const { sendStream } = makeApiRuntime(async (_ep, params) => {
			if (params?.sinceId === 'n-300') {
				if (failCatchUp) throw new Error('network down');
				return [{
					id: 'n-301',
					createdAt: '2026-03-16T12:01:00.000Z',
					type: 'test',
				}];
			}
			return [{
				id: 'n-300',
				createdAt: '2026-03-16T12:00:00.000Z',
				type: 'test',
			}];
		});

		const histKey = '/my/notifications#hist-manual-retry';
		window.history.replaceState({ pakkiKey: histKey, pakkiNavIdx: 1 }, '');
		const { bridge } = makeTestBridge({ realtimeMode: true, enablePullToRefresh: false });

		try {
			const container = mount(withProviders(createElement(PakkiStreamingNotificationsTimeline), { bridge }));
			const root = roots.at(-1)!;
			await flushMicrotasks();

			act(() => {
				window.dispatchEvent(new window.Event('pakki:before-history-save'));
				window.history.replaceState({ pakkiKey: '/notes/n-away#2', pakkiNavIdx: 2 }, '');
				root.render(createElement('div', null, 'away'));
			});

			failCatchUp = true;
			sendStream.mockClear();
			act(() => {
				window.history.replaceState({ pakkiKey: histKey, pakkiNavIdx: 1 }, '');
				root.render(withProviders(createElement(PakkiStreamingNotificationsTimeline), { bridge }));
			});
			await flushMicrotasks();
			await flushMicrotasks();
			expect(sendStream).not.toHaveBeenCalled();

			const retryBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Retry');
			expect(retryBtn).toBeDefined();
			failCatchUp = false;
			await act(async () => {
				retryBtn!.click();
			});
			await flushMicrotasks();
			await flushMicrotasks();
			expect(container.querySelector('[data-pakki-notification="n-301"]')).not.toBeNull();
			expect(sendStream).toHaveBeenCalledWith('readNotification', undefined);
		} finally {
			warnSpy.mockRestore();
			clearPakkiPaginatorHistoryCache();
			window.history.replaceState(prevState, '');
		}
	});

	it('catches up missed notifications from pre-disconnect cursor on stream reconnect before acknowledging refreshed account unread count', async () => {
		vi.useFakeTimers();
		const { connectStreamChannel, disposeStream } = await import('../src/runtime/api.js');
		const sessionMod = await import('../src/runtime/session.js');
		const prevAccount = sessionMod.getAccount();
		const sockets: Array<{
			readyState: number;
			onopen: (() => void) | null;
			onmessage: ((ev: { data: string }) => void) | null;
			onclose: (() => void) | null;
			onerror: (() => void) | null;
			open: () => void;
			close: () => void;
		}> = [];

		class ReconnectTestSocket {
			public static readonly CONNECTING = 0;
			public static readonly OPEN = 1;
			public readyState = 0;
			public onopen: (() => void) | null = null;
			public onmessage: ((ev: { data: string }) => void) | null = null;
			public onclose: (() => void) | null = null;
			public onerror: (() => void) | null = null;

			constructor(_url: string) {
				sockets.push(this);
			}

			public open(): void {
				this.readyState = 1;
				this.onopen?.();
			}

			public send(_data: string): void {}

			public close(): void {
				this.readyState = 3;
				this.onclose?.();
			}
		}

		vi.stubGlobal('WebSocket', ReconnectTestSocket);
		vi.spyOn(sessionMod, 'refreshCurrentAccount').mockResolvedValue(null);
		sessionMod.setAccount({ id: 'me-1', token: 'token-reconnect' } as never);

		const catchUpGate = Promise.withResolvers<Misskey.entities.Notification[]>();
		const { request, sendStream, channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'i/notifications-grouped') {
				if (params?.sinceId === 'n-400') {
					return catchUpGate.promise;
				}
				return [{
					id: 'n-400',
					createdAt: '2026-03-16T12:00:00.000Z',
					type: 'follow',
					userId: 'u-400',
					user: makeUserLite({ id: 'u-400', username: 'u400' }),
				}];
			}
			return [];
		});

		const releaseWsSub = connectStreamChannel('main', undefined, () => {});
		expect(sockets.length).toBe(1);
		sockets[0]!.open();

		const { bridge, emitSnapshot } = makeTestBridge({ realtimeMode: true });

		try {
			const container = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
			await flushMicrotasks();

			expect(container.querySelector('[data-pakki-notification="n-400"]')).not.toBeNull();
			sendStream.mockClear();
			request.mockClear();

			act(() => {
				sockets[0]!.close();
			});

			act(() => {
				vi.advanceTimersByTime(5_000);
			});
			expect(sockets.length).toBe(2);

			act(() => {
				sockets[1]!.open();
				emitSnapshot({
					user: {
						...bridge.getSnapshot().user!,
						hasUnreadNotification: true,
						unreadNotificationsCount: 1,
					},
				});
				channels.at(-1)?.emit('notification', {
					id: 'n-402',
					createdAt: '2026-03-16T12:02:00.000Z',
					type: 'follow',
					userId: 'u-402',
					user: makeUserLite({ id: 'u-402', username: 'u402' }),
				} satisfies Misskey.entities.Notification);
			});
			await flushMicrotasks();

			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'n-400', markAsRead: false }),
				expect.anything(),
			);
			expect(sendStream).not.toHaveBeenCalledWith('readNotification', undefined);

			await act(async () => {
				catchUpGate.resolve([{
					id: 'n-401',
					createdAt: '2026-03-16T12:01:00.000Z',
					type: 'follow',
					userId: 'u-401',
					user: makeUserLite({ id: 'u-401', username: 'u401' }),
				}]);
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(container.querySelector('[data-pakki-notification="n-401"]')).not.toBeNull();
			expect(container.querySelector('[data-pakki-notification="n-402"]')).not.toBeNull();
			expect(sendStream).toHaveBeenCalledTimes(1);
			expect(sendStream).toHaveBeenCalledWith('readNotification', undefined);
		} finally {
			releaseWsSub();
			disposeStream();
			sessionMod.setAccount(prevAccount);
		}
	});

	it('holds read ack when empty-list reconnect init fails, deduplicates delayed account unread refresh, and gates >=30s hidden wake in polling mode', async () => {
		vi.useFakeTimers();
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { connectStreamChannel, disposeStream } = await import('../src/runtime/api.js');
		const sessionMod = await import('../src/runtime/session.js');
		const prevAccount = sessionMod.getAccount();
		const sockets: Array<{
			readyState: number;
			onopen: (() => void) | null;
			onmessage: ((ev: { data: string }) => void) | null;
			onclose: (() => void) | null;
			onerror: (() => void) | null;
			open: () => void;
			close: () => void;
		}> = [];

		class EdgeTestSocket {
			public static readonly CONNECTING = 0;
			public static readonly OPEN = 1;
			public readyState = 0;
			public onopen: (() => void) | null = null;
			public onmessage: ((ev: { data: string }) => void) | null = null;
			public onclose: (() => void) | null = null;
			public onerror: (() => void) | null = null;

			constructor(_url: string) {
				sockets.push(this);
			}

			public open(): void {
				this.readyState = 1;
				this.onopen?.();
			}

			public send(_data: string): void {}

			public close(): void {
				this.readyState = 3;
				this.onclose?.();
			}
		}

		vi.stubGlobal('WebSocket', EdgeTestSocket);
		vi.spyOn(sessionMod, 'refreshCurrentAccount').mockResolvedValue(null);
		sessionMod.setAccount({ id: 'me-1', token: 'token-edge' } as never);

		let phase = 0;
		const { request, sendStream } = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'notifications/mark-all-as-read') {
				return undefined;
			}
			if (endpoint === 'i/notifications-grouped') {
				phase += 1;
				if (phase === 1) return [];
				if (phase === 2) throw new Error('offline');
				if (phase === 3) {
					return [{
						id: 'n-501',
						createdAt: '2026-03-16T13:01:00.000Z',
						type: 'follow',
						userId: 'u-501',
						user: makeUserLite({ id: 'u-501', username: 'u501' }),
					}];
				}
				return [{
					id: 'n-502',
					createdAt: '2026-03-16T13:02:00.000Z',
					type: 'follow',
					userId: 'u-502',
					user: makeUserLite({ id: 'u-502', username: 'u502' }),
				}];
			}
			return [];
		});

		const releaseWsSub = connectStreamChannel('main', undefined, () => {});
		sockets[0]!.open();
		const { bridge, emitSnapshot } = makeTestBridge({ realtimeMode: true });

		try {
			const container = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
			await flushMicrotasks();
			sendStream.mockClear();

			act(() => {
				sockets[0]!.close();
				window.dispatchEvent(new window.Event('online'));
			});
			expect(phase).toBe(1);

			act(() => {
				vi.advanceTimersByTime(5_000);
			});
			act(() => {
				sockets[1]!.open();
				emitSnapshot({
					user: {
						...bridge.getSnapshot().user!,
						hasUnreadNotification: true,
						unreadNotificationsCount: 1,
					},
				});
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(phase).toBe(2);
			expect(sendStream).not.toHaveBeenCalled();

			const retryBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Retry');
			expect(retryBtn).toBeDefined();
			act(() => {
				emitSnapshot({
					user: {
						...bridge.getSnapshot().user!,
						hasUnreadNotification: false,
						unreadNotificationsCount: 0,
					},
				});
			});
			await flushMicrotasks();

			act(() => {
				sockets[1]!.close();
			});
			act(() => {
				vi.advanceTimersByTime(5_000);
			});
			act(() => {
				sockets[2]!.open();
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(container.querySelector('[data-pakki-notification="n-501"]')).not.toBeNull();
			expect(sendStream).toHaveBeenCalledTimes(1);

			act(() => {
				emitSnapshot({
					user: {
						...bridge.getSnapshot().user!,
						hasUnreadNotification: true,
						unreadNotificationsCount: 1,
					},
				});
			});
			await flushMicrotasks();
			expect(sendStream).toHaveBeenCalledTimes(1);

			act(() => {
				emitSnapshot({
					realtimeMode: false,
					user: {
						...bridge.getSnapshot().user!,
						hasUnreadNotification: false,
						unreadNotificationsCount: 0,
					},
				});
			});
			await flushMicrotasks();

			const countMarkRead = () => request.mock.calls.filter((c) => c[0] === 'notifications/mark-all-as-read').length;
			const baseMarkRead = countMarkRead();

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			window.document.dispatchEvent(new window.Event('visibilitychange'));
			await act(async () => {
				vi.advanceTimersByTime(35_000);
			});
			await flushMicrotasks();
			expect(countMarkRead()).toBe(baseMarkRead);

			let wakeCatchUpGate = Promise.withResolvers<Misskey.entities.Notification[]>();
			request.mockImplementation(async (endpoint) => {
				if (endpoint === 'notifications/mark-all-as-read') return undefined;
				if (endpoint === 'i/notifications-grouped') return wakeCatchUpGate.promise;
				return [];
			});

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			await flushMicrotasks();
			expect(countMarkRead()).toBe(baseMarkRead);

			await act(async () => {
				wakeCatchUpGate.resolve([{
					id: 'n-503',
					createdAt: '2026-03-16T13:03:00.000Z',
					type: 'follow',
					userId: 'u-503',
					user: makeUserLite({ id: 'u-503', username: 'u503' }),
				}]);
			});
			await flushMicrotasks();
			await flushMicrotasks();
			expect(countMarkRead()).toBe(baseMarkRead + 1);
		} finally {
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			warnSpy.mockRestore();
			releaseWsSub();
			disposeStream();
			sessionMod.setAccount(prevAccount);
		}
	});

	it('drains reconnect gap overlapping history resume catch-up and deduplicates delayed account refresh after in-flight live arrival', async () => {
		vi.useFakeTimers();
		const { clearPakkiPaginatorHistoryCache } = await import('../src/pages/shared/use-pakki-paginator.js');
		const { connectStreamChannel, disposeStream } = await import('../src/runtime/api.js');
		const sessionMod = await import('../src/runtime/session.js');
		const prevAccount = sessionMod.getAccount();
		const prevHistState = window.history.state;
		clearPakkiPaginatorHistoryCache();

		const sockets: Array<{
			readyState: number;
			onopen: (() => void) | null;
			onmessage: ((ev: { data: string }) => void) | null;
			onclose: (() => void) | null;
			onerror: (() => void) | null;
			open: () => void;
			close: () => void;
		}> = [];

		class OverlapTestSocket {
			public static readonly CONNECTING = 0;
			public static readonly OPEN = 1;
			public readyState = 0;
			public onopen: (() => void) | null = null;
			public onmessage: ((ev: { data: string }) => void) | null = null;
			public onclose: (() => void) | null = null;
			public onerror: (() => void) | null = null;

			constructor(_url: string) {
				sockets.push(this);
			}

			public open(): void {
				this.readyState = 1;
				this.onopen?.();
			}

			public send(_data: string): void {}

			public close(): void {
				this.readyState = 3;
				this.onclose?.();
			}
		}

		vi.stubGlobal('WebSocket', OverlapTestSocket);
		vi.spyOn(sessionMod, 'refreshCurrentAccount').mockResolvedValue(null);
		sessionMod.setAccount({ id: 'me-1', token: 'token-overlap' } as never);

		const historyResumeGate = Promise.withResolvers<Misskey.entities.Notification[]>();
		const postReconnectGate = Promise.withResolvers<Misskey.entities.Notification[]>();
		let since600Count = 0;

		const { request, sendStream, channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'i/notifications-grouped') {
				if (params?.sinceId === 'n-600') {
					since600Count += 1;
					if (since600Count === 1) return historyResumeGate.promise;
					return postReconnectGate.promise;
				}
				return [{
					id: 'n-600',
					createdAt: '2026-03-16T14:00:00.000Z',
					type: 'follow',
					userId: 'u-600',
					user: makeUserLite({ id: 'u-600', username: 'u600' }),
				}];
			}
			return [];
		});

		const releaseWsSub = connectStreamChannel('main', undefined, () => {});
		sockets[0]!.open();
		const histKey = '/my/notifications#hist-overlap';
		window.history.replaceState({ pakkiKey: histKey, pakkiNavIdx: 1 }, '');
		const { bridge, emitSnapshot } = makeTestBridge({ realtimeMode: true, enablePullToRefresh: false });

		try {
			const container = mount(withProviders(createElement(PakkiStreamingNotificationsTimeline), { bridge }));
			const root = roots.at(-1)!;
			await flushMicrotasks();
			expect(container.querySelector('[data-pakki-notification="n-600"]')).not.toBeNull();

			act(() => {
				window.dispatchEvent(new window.Event('pakki:before-history-save'));
				window.history.replaceState({ pakkiKey: '/notes/away#2', pakkiNavIdx: 2 }, '');
				root.render(createElement('div', null, 'away'));
			});
			await flushMicrotasks();

			sendStream.mockClear();
			act(() => {
				window.history.replaceState({ pakkiKey: histKey, pakkiNavIdx: 1 }, '');
				root.render(withProviders(createElement(PakkiStreamingNotificationsTimeline), { bridge }));
			});
			await flushMicrotasks();
			expect(since600Count).toBe(1);

			act(() => {
				sockets[0]!.close();
			});
			act(() => {
				vi.advanceTimersByTime(5_000);
			});
			act(() => {
				sockets[1]!.open();
			});
			await flushMicrotasks();
			expect(since600Count).toBe(1);

			await act(async () => {
				historyResumeGate.resolve([]);
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(since600Count).toBe(2);
			expect(sendStream).not.toHaveBeenCalled();

			act(() => {
				channels.at(-1)?.emit('notification', {
					id: 'n-602',
					createdAt: '2026-03-16T14:02:00.000Z',
					type: 'follow',
					userId: 'u-602',
					user: makeUserLite({ id: 'u-602', username: 'u602' }),
				} satisfies Misskey.entities.Notification);
			});
			await flushMicrotasks();
			expect(sendStream).not.toHaveBeenCalled();

			await act(async () => {
				postReconnectGate.resolve([{
					id: 'n-601',
					createdAt: '2026-03-16T14:01:00.000Z',
					type: 'follow',
					userId: 'u-601',
					user: makeUserLite({ id: 'u-601', username: 'u601' }),
				}]);
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(container.querySelector('[data-pakki-notification="n-601"]')).not.toBeNull();
			expect(container.querySelector('[data-pakki-notification="n-602"]')).not.toBeNull();
			expect(sendStream).toHaveBeenCalledTimes(1);

			act(() => {
				emitSnapshot({
					user: {
						...bridge.getSnapshot().user!,
						hasUnreadNotification: true,
						unreadNotificationsCount: 1,
					},
				});
			});
			await flushMicrotasks();
			expect(sendStream).toHaveBeenCalledTimes(1);

			act(() => {
				channels.at(-1)?.emit('notification', {
					id: 'n-603',
					createdAt: '2026-03-16T14:03:00.000Z',
					type: 'follow',
					userId: 'u-603',
					user: makeUserLite({ id: 'u-603', username: 'u603' }),
				} satisfies Misskey.entities.Notification);
			});
			await flushMicrotasks();
			expect(sendStream).toHaveBeenCalledTimes(2);
			expect(request).toHaveBeenCalledTimes(3);
		} finally {
			clearPakkiPaginatorHistoryCache();
			window.history.replaceState(prevHistState, '');
			releaseWsSub();
			disposeStream();
			sessionMod.setAccount(prevAccount);
		}
	});

	it('terminates cleanly without infinite reload when empty hidden cursor coexists with background reconnect cursor', async () => {
		vi.useFakeTimers();
		const { connectStreamChannel, disposeStream } = await import('../src/runtime/api.js');
		const sessionMod = await import('../src/runtime/session.js');
		const prevAccount = sessionMod.getAccount();
		const sockets: Array<{
			readyState: number;
			onopen: (() => void) | null;
			onmessage: ((ev: { data: string }) => void) | null;
			onclose: (() => void) | null;
			onerror: (() => void) | null;
			open: () => void;
			close: () => void;
		}> = [];

		class CoexistTestSocket {
			public static readonly CONNECTING = 0;
			public static readonly OPEN = 1;
			public readyState = 0;
			public onopen: (() => void) | null = null;
			public onmessage: ((ev: { data: string }) => void) | null = null;
			public onclose: (() => void) | null = null;
			public onerror: (() => void) | null = null;

			constructor(_url: string) {
				sockets.push(this);
			}

			public open(): void {
				this.readyState = 1;
				this.onopen?.();
			}

			public send(_data: string): void {}

			public close(): void {
				this.readyState = 3;
				this.onclose?.();
			}
		}

		vi.stubGlobal('WebSocket', CoexistTestSocket);
		vi.spyOn(sessionMod, 'refreshCurrentAccount').mockResolvedValue(null);
		sessionMod.setAccount({ id: 'me-1', token: 'token-coexist' } as never);

		const initialGate = Promise.withResolvers<Misskey.entities.Notification[]>();
		const { request, sendStream } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'i/notifications-grouped') {
				if (request.mock.calls.length === 1) {
					return initialGate.promise;
				}
				if (params?.sinceId === 'n-700') {
					return [{
						id: 'n-701',
						createdAt: '2026-03-16T15:01:00.000Z',
						type: 'follow',
						userId: 'u-701',
						user: makeUserLite({ id: 'u-701', username: 'u701' }),
					}];
				}
				return [{
					id: 'n-700',
					createdAt: '2026-03-16T15:00:00.000Z',
					type: 'follow',
					userId: 'u-700',
					user: makeUserLite({ id: 'u-700', username: 'u700' }),
				}];
			}
			return [];
		});

		const releaseWsSub = connectStreamChannel('main', undefined, () => {});
		sockets[0]!.open();
		const { bridge } = makeTestBridge({ realtimeMode: true });

		try {
			const container = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
			await flushMicrotasks();

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			window.document.dispatchEvent(new window.Event('visibilitychange'));

			await act(async () => {
				initialGate.resolve([{
					id: 'n-700',
					createdAt: '2026-03-16T15:00:00.000Z',
					type: 'follow',
					userId: 'u-700',
					user: makeUserLite({ id: 'u-700', username: 'u700' }),
				}]);
			});
			await flushMicrotasks();

			act(() => {
				sockets[0]!.close();
			});
			act(() => {
				vi.advanceTimersByTime(5_000);
			});
			act(() => {
				sockets[1]!.open();
			});
			act(() => {
				vi.advanceTimersByTime(30_000);
			});

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			await flushMicrotasks();
			await flushMicrotasks();
			await flushMicrotasks();
			await flushMicrotasks();

			expect(request.mock.calls.length).toBe(3);
			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'n-700', markAsRead: false }),
				expect.anything(),
			);
			expect(container.querySelector('[data-pakki-notification="n-701"]')).not.toBeNull();
			expect(sendStream).toHaveBeenCalledTimes(1);
			expect(sendStream).toHaveBeenCalledWith('readNotification', undefined);
		} finally {
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			releaseWsSub();
			disposeStream();
			sessionMod.setAccount(prevAccount);
		}
	});

	it('uses grouped notification newestId cursor on >=30s background catch-up and deduplicates legacy unpatched grouped snapshots without extra read acks', async () => {
		vi.useFakeTimers();
		const targetNote = makeNote({ id: 'note-grp-1', text: 'Grouped reaction note' });
		const alice = makeUserLite({ id: 'u-alice', username: 'alice', name: 'Alice' });
		const bob = makeUserLite({ id: 'u-bob', username: 'bob', name: 'Bob' });
		const carol = makeUserLite({ id: 'u-carol', username: 'carol', name: 'Carol' });

		const groupedTop: Misskey.entities.Notification = {
			id: 'n-100',
			newestId: 'n-200',
			createdAt: '2026-12-28T10:00:05.000Z',
			type: 'reaction:grouped',
			note: targetNote,
			reactions: [
				{ user: bob, reaction: '🎉' },
				{ user: alice, reaction: '❤️' },
			],
		};

		let extraReaction: Misskey.entities.Notification | null = null;
		const { request, sendStream } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'i/notifications-grouped') {
				const sinceId = typeof params?.sinceId === 'string' ? params.sinceId : null;
				if (sinceId === 'n-100') {
					return [{
						id: 'n-200',
						createdAt: '2026-12-28T10:00:05.000Z',
						type: 'reaction',
						userId: bob.id,
						user: bob,
						note: targetNote,
						reaction: '🎉',
					}];
				}
				if (sinceId === 'n-200') {
					return extraReaction ? [extraReaction] : [];
				}
				return [groupedTop];
			}
			return [];
		});

		const { bridge } = makeTestBridge({ realtimeMode: true });
		try {
			const container = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
			await flushMicrotasks();

			expect(container.querySelectorAll('[data-pakki-notification]').length).toBe(1);
			expect(sendStream).toHaveBeenCalledTimes(1);
			sendStream.mockClear();
			request.mockClear();

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			act(() => {
				vi.advanceTimersByTime(35_000);
			});
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(request).toHaveBeenCalledTimes(1);
			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'n-200', markAsRead: false }),
				expect.anything(),
			);
			expect(container.querySelectorAll('[data-pakki-notification]').length).toBe(1);
			expect(sendStream).not.toHaveBeenCalled();

			extraReaction = {
				id: 'n-300',
				createdAt: '2026-12-28T10:01:00.000Z',
				type: 'reaction',
				userId: carol.id,
				user: carol,
				note: targetNote,
				reaction: '👍',
			};
			request.mockClear();

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			act(() => {
				vi.advanceTimersByTime(35_000);
			});
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(request).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'n-200', markAsRead: false }),
				expect.anything(),
			);
			expect(container.querySelectorAll('[data-pakki-notification]').length).toBe(2);
			expect(sendStream).toHaveBeenCalledTimes(1);
			expect(sendStream).toHaveBeenCalledWith('readNotification', undefined);
		} finally {
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
		}
	});

	it('reconciles live single reactions overlapping catch-up grouped notifications, preserves new renotes above groups, and handles >120 multi-page grouped reactions without gaps', async () => {
		vi.useFakeTimers();
		const targetNote = makeNote({ id: 'note-overlap', text: 'Overlap note' });
		const alice = makeUserLite({ id: 'u-alice', username: 'alice', name: 'Alice' });
		const bob = makeUserLite({ id: 'u-bob', username: 'bob', name: 'Bob' });
		const carol = makeUserLite({ id: 'u-carol', username: 'carol', name: 'Carol' });

		const { channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'i/notifications-grouped') {
				if (params?.sinceId === 'n-100') {
					return [
						{
							id: 'n-101',
							newestId: 'n-102',
							createdAt: '2026-12-28T10:00:02.000Z',
							type: 'reaction:grouped',
							note: targetNote,
							reactions: [
								{ user: bob, reaction: '🎉' },
								{ user: alice, reaction: '❤️' },
							],
						},
						{
							id: 'n-103',
							createdAt: '2026-12-28T10:00:03.000Z',
							type: 'follow',
							userId: carol.id,
							user: carol,
						},
					];
				}
				return [{
					id: 'n-100',
					createdAt: '2026-12-28T10:00:00.000Z',
					type: 'follow',
					userId: alice.id,
					user: alice,
				}];
			}
			return [];
		});

		const { bridge } = makeTestBridge({ realtimeMode: true });
		try {
			const container = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
			await flushMicrotasks();

			const mainChannel = channels.find((c) => c.channel === 'main');
			expect(mainChannel).toBeDefined();

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});

			act(() => {
				mainChannel!.emit('notification', {
					id: 'n-101',
					createdAt: '2026-12-28T10:00:01.000Z',
					type: 'reaction',
					userId: alice.id,
					user: alice,
					note: targetNote,
					reaction: '❤️',
				});
			});
			act(() => {
				vi.advanceTimersByTime(35_000);
			});
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(container.querySelectorAll('[data-pakki-notification]').length).toBe(3);
			expect(container.textContent).toContain('Reacted by 2 users');
		} finally {
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
		}

		const renoteWrapper = makeNote({ id: 'rn-wrap', renoteId: targetNote.id, renote: targetNote, text: null });
		makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'i/notifications-grouped') {
				if (params?.sinceId === 'n-203') {
					return [{
						id: 'n-204',
						createdAt: '2026-12-28T10:05:00.000Z',
						type: 'renote',
						userId: alice.id,
						user: alice,
						note: renoteWrapper,
					}];
				}
				return [
					{
						id: 'n-203',
						createdAt: '2026-12-28T10:01:00.000Z',
						type: 'follow',
						userId: carol.id,
						user: carol,
					},
					{
						id: 'n-201',
						newestId: 'n-202',
						createdAt: '2026-12-28T10:00:01.000Z',
						type: 'renote:grouped',
						note: renoteWrapper,
						users: [bob, alice],
					},
				];
			}
			return [];
		});
		const renoteBridge = makeTestBridge({ realtimeMode: true });
		try {
			const renoteContainer = mount(withProviders(createElement(PakkiNotificationsPage), { bridge: renoteBridge.bridge }));
			await flushMicrotasks();
			expect(renoteContainer.querySelectorAll('[data-pakki-notification]').length).toBe(2);

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			act(() => {
				vi.advanceTimersByTime(35_000);
			});
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			await flushMicrotasks();
			await flushMicrotasks();

			expect(renoteContainer.querySelector('[data-pakki-notification="n-204"]')).not.toBeNull();
			expect(renoteContainer.querySelectorAll('[data-pakki-notification]').length).toBe(3);
		} finally {
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
		}

		const allRawReactions = Array.from({ length: 151 }, (_, idx) => {
			const num = 1001 + idx;
			return {
				id: `n-${String(num).padStart(4, '0')}`,
				user: makeUserLite({ id: `u-${num}`, username: `u${num}`, name: `U${num}` }),
				reaction: '👍',
			};
		});
		makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'i/notifications-grouped') {
				const sinceId = typeof params?.sinceId === 'string' ? params.sinceId : null;
				if (sinceId) {
					const slice = allRawReactions.filter((r) => r.id > sinceId).slice(0, 30);
					if (slice.length === 0) return [];
					if (slice.length === 1) {
						return [{
							id: slice[0]!.id,
							createdAt: '2026-12-28T10:10:00.000Z',
							type: 'reaction',
							userId: slice[0]!.user.id,
							user: slice[0]!.user,
							note: targetNote,
							reaction: slice[0]!.reaction,
						}];
					}
					return [{
						id: slice[0]!.id,
						newestId: slice.at(-1)!.id,
						createdAt: '2026-12-28T10:10:00.000Z',
						type: 'reaction:grouped',
						note: targetNote,
						reactions: [...slice].reverse().map((s) => ({ user: s.user, reaction: s.reaction })),
					}];
				}
				return [{
					id: 'n-1000',
					createdAt: '2026-12-28T10:00:00.000Z',
					type: 'follow',
					userId: alice.id,
					user: alice,
				}];
			}
			return [];
		});
		const burstBridge = makeTestBridge({ realtimeMode: true });
		try {
			const burstContainer = mount(withProviders(createElement(PakkiNotificationsPage), { bridge: burstBridge.bridge }));
			await flushMicrotasks();

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			act(() => {
				vi.advanceTimersByTime(35_000);
			});
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			act(() => {
				window.document.dispatchEvent(new window.Event('visibilitychange'));
			});
			for (let tick = 0; tick < 10; tick++) {
				await flushMicrotasks();
			}

			expect(burstContainer.querySelectorAll('[data-pakki-notification]').length).toBe(7);
			expect(burstContainer.querySelector('[data-pakki-notification="n-1121"]')).not.toBeNull();
			expect(burstContainer.querySelector('[data-pakki-notification="n-1151"]')).not.toBeNull();
		} finally {
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
		}
	});

	it('renders peer SWR notifications immediately while holding readNotification until silent revalidation succeeds', async () => {
		clearPakkiPaginatorHistoryCache();
		clearPakkiPaginatorPeerSwrCache();
		let fetchCount = 0;
		let resolveReval!: (items: unknown[]) => void;
		const alice = makeUserLite({ id: 'u-swr', username: 'swr_alice', name: 'SwrAlice' });
		const { sendStream } = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'i/notifications-grouped' || endpoint === 'i/notifications') {
				fetchCount += 1;
				if (fetchCount === 1) {
					return [{
						id: 'n-swr-1',
						createdAt: '2026-12-28T10:00:00.000Z',
						type: 'follow',
						userId: alice.id,
						user: alice,
					}];
				}
				return new Promise((resolve) => {
					resolveReval = resolve;
				});
			}
			return [];
		});

		const { bridge } = makeTestBridge({
			realtimeMode: true,
			user: {
				id: 'me-1',
				username: 'viewer',
				name: 'Viewer',
				avatarUrl: TINY_IMG,
				followingCount: 5,
				followersCount: 10,
				chatAvailable: true,
				hasUnreadNotification: true,
				unreadNotificationsCount: 1,
				hasUnreadChatMessages: false,
			},
		});
		const prevState = window.history.state;
		try {
			window.history.replaceState({ pakkiKey: '/my/notifications#swr-1', pakkiNavIdx: 1 }, '');
			mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
			await flushMicrotasks();
			expect(sendStream).toHaveBeenCalledWith('readNotification', undefined);
			sendStream.mockClear();

			const firstRoot = roots.pop()!;
			act(() => {
				firstRoot.unmount();
			});

			window.history.replaceState({ pakkiKey: '/my/notifications#swr-2', pakkiNavIdx: 2 }, '');
			const revisit = mount(withProviders(createElement(PakkiNotificationsPage), { bridge }));
			expect(revisit.querySelector('[data-pakki-notification="n-swr-1"]')).not.toBeNull();
			expect(revisit.querySelector('[data-pakki-loading]')).toBeNull();
			await flushMicrotasks();
			expect(sendStream).not.toHaveBeenCalled();

			await act(async () => {
				resolveReval([{
					id: 'n-swr-2',
					createdAt: '2026-12-28T10:05:00.000Z',
					type: 'follow',
					userId: alice.id,
					user: alice,
				}]);
			});
			await flushMicrotasks();
			expect(revisit.querySelector('[data-pakki-notification="n-swr-2"]')).not.toBeNull();
			expect(sendStream).toHaveBeenCalledWith('readNotification', undefined);
		} finally {
			clearPakkiPaginatorPeerSwrCache();
			clearPakkiPaginatorHistoryCache();
			window.history.replaceState(prevState, '');
		}
	});
});
