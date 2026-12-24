/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp, defineComponent, h, nextTick } from 'vue';
import type * as Misskey from 'misskey-js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { host } from '@@/js/config.js';
import {
	captureTimelineSnapshotScope,
	purgeAccountTimelineSnapshots,
} from '@@/js/timeline-snapshot-cache.js';
import { preferState } from '../setup.unit.js';

const mocks = vi.hoisted(() => {
	const rawAccount = {
		id: 'acc-a',
		token: 'token-a',
		hasUnreadNotification: true,
		unreadNotificationsCount: 2,
		achievements: [] as Array<{ name: string }>,
		policies: {
			chatAvailability: 'available',
		},
	};
	return {
		account: rawAccount,
		apiMock: vi.fn(),
		apiGetMock: vi.fn(),
		streamSend: vi.fn(),
		clearUnreadMock: vi.fn(),
		pendingApiCount: { value: 0 },
	};
});

vi.mock('@/i.js', async () => {
	const { reactive: toReactive } = await import('vue');
	mocks.account = toReactive(mocks.account);
	return {
		get $i() {
			return mocks.account;
		},
		iAmModerator: false,
		iAmAdmin: false,
		ensureSignin: () => mocks.account,
	};
});

vi.mock('@/accounts.js', () => ({
	clearUnreadNotifications: () => {
		mocks.clearUnreadMock();
		mocks.account.hasUnreadNotification = false;
		mocks.account.unreadNotificationsCount = 0;
	},
}));

vi.mock('@/store.js', async () => {
	const { ref } = await import('vue');
	return {
		store: {
			s: {
				realtimeMode: true,
			},
			r: {
				realtimeMode: ref(true),
			},
		},
	};
});

vi.mock('@/utility/misskey-api.js', async () => {
	const { ref } = await import('vue');
	const pendingApiRequestsCount = ref(0);
	mocks.pendingApiCount = pendingApiRequestsCount;
	return {
		pendingApiRequestsCount,
		misskeyApi: (...args: unknown[]) => mocks.apiMock(...args),
		misskeyApiGet: (...args: unknown[]) => mocks.apiGetMock(...args),
	};
});

vi.mock('@/stream.js', () => ({
	useStream: () => ({
		send: (...args: unknown[]) => mocks.streamSend(...args),
		on: vi.fn(),
		off: vi.fn(),
		useChannel: () => ({
			on: vi.fn(),
			dispose: vi.fn(),
		}),
	}),
}));

vi.mock('@/components/MkContainer.vue', () => ({
	default: defineComponent({
		name: 'MkContainerStub',
		setup(_props, { slots }) {
			return () => h('section', [slots.default?.()]);
		},
	}),
}));

vi.mock('@/components/MkMiniChart.vue', () => ({
	default: defineComponent({
		name: 'MkMiniChartStub',
		render: () => h('span', { 'data-mini-chart': 'true' }),
	}),
}));

vi.mock('@/components/MkNotification.vue', () => ({
	default: defineComponent({
		name: 'MkNotificationStub',
		props: { notification: { type: Object, required: true } },
		render() {
			return h('div', { 'data-notification-id': String((this.notification as { id?: string }).id ?? '') }, String((this.notification as { id?: string }).id ?? ''));
		},
	}),
}));

vi.mock('@/components/MkNote.vue', () => ({
	default: defineComponent({
		name: 'MkNoteStub',
		render: () => h('div', { 'data-note-item': 'true' }),
	}),
}));

vi.mock('@/components/MkVirtualList.vue', () => ({
	default: defineComponent({
		name: 'MkVirtualListStub',
		props: { items: { type: Array, required: true } },
		setup(props, { slots }) {
			return () => h('div', { 'data-virtual-list': 'true' }, (props.items as unknown[]).map((item, index) => slots.default?.({ item, index })));
		},
	}),
}));

import WidgetTrends from '@/widgets/WidgetTrends.vue';
import MkStreamingNotificationsTimeline from '@/components/MkStreamingNotificationsTimeline.vue';
import {
	armFrontendBootGate,
	disposeFrontendWarmup,
	enqueueFrontendWarmup,
	isFrontendBootSettled,
	markFrontendBootSettled,
} from '@/utility/route-warmup.js';
import {
	clearAllWidgetSwrCaches,
	readCachedWidgetNotifications,
	writeCachedWidgetNotifications,
	writeCachedWidgetTrends,
} from '@/utility/widget-swr-cache.js';
import { TimelineCachePool } from '@/utility/timeline-cache.js';
import type { TimelineStreamLike } from '@/utility/timeline-cache.js';

async function flushMicrotasks() {
	await Promise.resolve();
	await nextTick();
	await Promise.resolve();
	await nextTick();
}

describe('classic sidebar widgets boot scheduling and SWR cache', () => {
	const mountedApps: Array<{ unmount: () => void; container: HTMLElement }> = [];
	const originalConnectionDescriptor = Object.getOwnPropertyDescriptor(navigator, 'connection');

	beforeEach(() => {
		vi.useFakeTimers();
		window.localStorage.clear();
		window.localStorage.setItem('account', JSON.stringify({ id: 'acc-a' }));
		clearAllWidgetSwrCaches();
		preferState.useGroupedNotifications = true;
		preferState.enablePullToRefresh = false;
		preferState.enableInfiniteScroll = false;
		preferState.animation = false;
		preferState.pollingInterval = 3;
		mocks.account.id = 'acc-a';
		mocks.account.token = 'token-a';
		mocks.account.hasUnreadNotification = true;
		mocks.account.unreadNotificationsCount = 2;
		mocks.apiMock.mockReset();
		mocks.apiGetMock.mockReset();
		mocks.streamSend.mockReset();
		mocks.clearUnreadMock.mockReset();
		mocks.pendingApiCount.value = 0;
		Object.defineProperty(window.document, 'visibilityState', {
			configurable: true,
			get: () => 'visible',
		});
	});

	afterEach(() => {
		while (mountedApps.length > 0) {
			const entry = mountedApps.pop()!;
			entry.unmount();
			entry.container.remove();
		}
		disposeFrontendWarmup();
		if (originalConnectionDescriptor) {
			Object.defineProperty(navigator, 'connection', originalConnectionDescriptor);
		} else {
			Reflect.deleteProperty(navigator as object, 'connection');
		}
		vi.useRealTimers();
	});

	function mountWidgets() {
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const app = createApp(defineComponent({
			render() {
				return h('div', [
					h(WidgetTrends, { widget: { id: 'w-trends', data: { showHeader: true } } }),
					h(MkStreamingNotificationsTimeline, { deferBoot: true }),
				]);
			},
		}));
		app.component('MkLoading', { render: () => h('div', { 'data-loading': 'true' }, 'loading') });
		app.component('MkError', { render: () => h('div', { 'data-error': 'true' }, 'error') });
		app.component('MkResult', { render: () => h('div', { 'data-empty': 'true' }, 'empty') });
		app.component('MkA', defineComponent({
			props: { to: { type: String, required: true } },
			setup(props, { slots }) {
				return () => h('a', { href: props.to }, slots.default?.());
			},
		}));
		app.directive('appear', {});
		app.mount(container);
		mountedApps.push({ unmount: () => app.unmount(), container });
		return container;
	}

	test('dispatches visible Trends and Notifications concurrently on boot settled ahead of idle tasks even under Save-Data and scroll', async () => {
		Object.defineProperty(navigator, 'connection', {
			configurable: true,
			value: { saveData: true, effectiveType: '4g' },
		});
		const idleStarted: string[] = [];
		const trendsDeferred = Promise.withResolvers<unknown>();
		const notifsDeferred = Promise.withResolvers<unknown>();
		mocks.apiGetMock.mockReturnValue(trendsDeferred.promise);
		mocks.apiMock.mockReturnValue(notifsDeferred.promise);

		armFrontendBootGate(3000);
		for (let i = 0; i < 20; i++) {
			enqueueFrontendWarmup({
				id: `idle:${i}`,
				group: 'warmup:routes',
				lane: 'idle',
				priority: i < 10 ? 1 : 2,
				mode: 'once',
				resource: 'network',
				allowOnSaveData: true,
				run: async () => {
					idleStarted.push(`idle:${i}`);
				},
			});
		}

		mountWidgets();
		await flushMicrotasks();
		expect(mocks.apiGetMock).not.toHaveBeenCalled();
		expect(mocks.apiMock).not.toHaveBeenCalled();

		window.dispatchEvent(new Event('scroll'));
		markFrontendBootSettled();

		expect(mocks.apiGetMock).toHaveBeenCalledTimes(1);
		expect(mocks.apiGetMock).toHaveBeenCalledWith('hashtags/trend', {}, { silent: true });
		expect(mocks.apiMock).toHaveBeenCalledTimes(1);
		expect(mocks.apiMock.mock.calls[0]?.[0]).toBe('i/notifications-grouped');
		expect(mocks.apiMock.mock.calls[0]?.[4]).toEqual({ silent: true });
		expect(idleStarted).toHaveLength(0);

		trendsDeferred.resolve([{ tag: 'misskey', chart: [1, 2, 3], usersCount: 3 }]);
		notifsDeferred.resolve([{ id: 'n2', createdAt: '2026-12-24T00:00:00.000Z', type: 'follow', user: { id: 'u2', username: 'bob', host: null } }]);
		await flushMicrotasks();
		expect(idleStarted).toHaveLength(0);
	});

	test('hydrates Trends and Notifications synchronously from SWR cache without marking unread until live sync resolves, and purges on account isolation', async () => {
		const scopeA = captureTimelineSnapshotScope(host, 'acc-a');
		writeCachedWidgetTrends(host, [{ tag: 'cached_tag', chart: [2, 4], usersCount: 4 }]);
		const cachedNotif: Misskey.entities.Notification = {
			id: 'notif-old',
			createdAt: '2026-12-24T00:00:00.000Z',
			type: 'follow',
			userId: 'u1',
			user: {
				id: 'u1',
				name: 'Alice',
				username: 'alice',
				host: null,
				avatarUrl: 'https://example.com/alice.png',
				avatarBlurhash: null,
				avatarDecorations: [],
				isBot: false,
				isCat: false,
				emojis: {},
				onlineStatus: 'online',
				badgeRoles: [],
			},
		};
		writeCachedWidgetNotifications({
			scope: scopeA,
			grouped: true,
			notifications: [cachedNotif],
			canFetchOlder: false,
			rawOldestCursor: 'notif-old',
		});

		const trendsDeferred = Promise.withResolvers<unknown>();
		const notifsDeferred = Promise.withResolvers<unknown>();
		mocks.apiGetMock.mockReturnValue(trendsDeferred.promise);
		mocks.apiMock.mockReturnValue(notifsDeferred.promise);

		armFrontendBootGate(3000);
		const container = mountWidgets();
		await flushMicrotasks();

		expect(container.querySelector('[data-loading="true"]')).toBeNull();
		expect(container.textContent).toContain('#cached_tag');
		expect(container.querySelector('[data-notification-id="notif-old"]')).not.toBeNull();
		expect(mocks.streamSend).not.toHaveBeenCalled();
		expect(mocks.clearUnreadMock).not.toHaveBeenCalled();

		markFrontendBootSettled();
		expect(mocks.apiGetMock).toHaveBeenCalledTimes(1);
		expect(mocks.apiMock).toHaveBeenCalledTimes(1);
		expect(mocks.streamSend).not.toHaveBeenCalled();

		trendsDeferred.resolve([{ tag: 'fresh_tag', chart: [5, 7], usersCount: 7 }]);
		notifsDeferred.resolve([{
			id: 'notif-new',
			createdAt: '2026-12-24T01:00:00.000Z',
			type: 'follow',
			user: { id: 'u2', username: 'bob', host: null },
		}]);
		await flushMicrotasks();

		expect(container.textContent).toContain('#fresh_tag');
		expect(container.querySelector('[data-notification-id="notif-new"]')).not.toBeNull();
		expect(mocks.streamSend).toHaveBeenCalledWith('readNotification');
		expect(mocks.clearUnreadMock).toHaveBeenCalled();

		await purgeAccountTimelineSnapshots(host, 'acc-a');
		expect(readCachedWidgetNotifications({
			scope: captureTimelineSnapshotScope(host, 'acc-a'),
			grouped: true,
		})).toBeNull();
		window.localStorage.setItem('account', JSON.stringify({ id: 'acc-b' }));
		expect(readCachedWidgetNotifications({
			scope: captureTimelineSnapshotScope(host, 'acc-b'),
			grouped: true,
		})).toBeNull();
	});

	test('settles boot gate immediately when active TimelineCacheEntry initializes empty without waiting for 3000ms fallback', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
			now: () => Date.now(),
		});

		try {
			mocks.apiMock.mockResolvedValueOnce([]);
			armFrontendBootGate(3000);
			expect(isFrontendBootSettled()).toBe(false);
			pool.setViewActive(true);
			const entry = pool.setActive('home');
			await entry.ensureInitialized();
			expect(isFrontendBootSettled()).toBe(true);
		} finally {
			pool.disposeAll();
		}
	});

	test('P1 regressions: passes markAsRead false, prevents stale purge write-back, and drops stale snapshot items on empty softReload while keeping mid-flight live items', async () => {
		const { Paginator } = await import('@/utility/paginator.js');
		const pag = new Paginator('i/notifications-grouped', { limit: 20, useShallowRef: true });
		pag.hydrateFromSnapshot([
			{ id: 'ntf_10', createdAt: '2026-12-24T00:00:00.000Z', type: 'follow', userId: 'u1', user: { id: 'u1', name: 'A', username: 'a', host: null, avatarUrl: 'https://example.com/a.png', avatarBlurhash: null, avatarDecorations: [], isBot: false, isCat: false, emojis: {}, onlineStatus: 'online', badgeRoles: [] } },
		], { canFetchOlder: true, rawOldestCursor: 'ntf_10' });
		mocks.apiMock.mockRejectedValueOnce(new Error('transient'));
		const failedSoft = await pag.softReload({ silent: true, preserveLiveItems: true });
		expect(failedSoft).toBe(false);
		const deferred = Promise.withResolvers<unknown[]>();
		mocks.apiMock.mockReturnValueOnce(deferred.promise);
		const softPromise = pag.softReload({ silent: true, preserveLiveItems: true });
		pag.enqueue({ id: 'ntf_99', createdAt: '2026-12-24T01:00:00.000Z', type: 'follow', userId: 'u2', user: { id: 'u2', name: 'B', username: 'b', host: null, avatarUrl: 'https://example.com/b.png', avatarBlurhash: null, avatarDecorations: [], isBot: false, isCat: false, emojis: {}, onlineStatus: 'online', badgeRoles: [] } });
		deferred.resolve([]);
		await softPromise;
		expect(pag.items.value).toHaveLength(0);
		expect(pag.queuedAheadItemsCount.value).toBe(1);
		mocks.apiMock.mockReset();

		const scopeA = captureTimelineSnapshotScope(host, 'acc-a');
		const cachedNotif: Misskey.entities.Notification = {
			id: 'ntf_old',
			createdAt: '2026-12-24T00:00:00.000Z',
			type: 'follow',
			userId: 'u1',
			user: { id: 'u1', name: 'Alice', username: 'alice', host: null, avatarUrl: 'https://example.com/alice.png', avatarBlurhash: null, avatarDecorations: [], isBot: false, isCat: false, emojis: {}, onlineStatus: 'online', badgeRoles: [] },
		};
		writeCachedWidgetNotifications({
			scope: scopeA,
			grouped: true,
			notifications: [cachedNotif],
			canFetchOlder: false,
			rawOldestCursor: 'ntf_old',
		});

		const firstReq = Promise.withResolvers<unknown[]>();
		const retryReq = Promise.withResolvers<unknown[]>();
		mocks.apiGetMock.mockResolvedValueOnce([]);
		mocks.apiMock
			.mockReturnValueOnce(firstReq.promise)
			.mockReturnValueOnce(retryReq.promise);
		armFrontendBootGate(3000);
		const container = mountWidgets();
		await flushMicrotasks();
		markFrontendBootSettled();
		expect(mocks.apiMock.mock.calls[0]?.[1]).toMatchObject({ markAsRead: false });

		await purgeAccountTimelineSnapshots(host, 'acc-a');
		expect(container.querySelector('[data-notification-id="ntf_old"]')).toBeNull();
		firstReq.resolve([cachedNotif]);
		await flushMicrotasks();
		expect(readCachedWidgetNotifications({
			scope: captureTimelineSnapshotScope(host, 'acc-a'),
			grouped: true,
		})).toBeNull();
		retryReq.resolve([]);
		await flushMicrotasks();
	});
});
