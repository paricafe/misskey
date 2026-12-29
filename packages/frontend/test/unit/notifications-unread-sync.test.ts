/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp, defineComponent, h, KeepAlive, nextTick, provide, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DI } from '@/di.js';
import { preferState } from '../setup.unit.js';

const mocks = vi.hoisted(() => {
	const rawAccount = {
		id: 'me-1',
		token: 'token-1',
		hasUnreadNotification: true,
		unreadNotificationsCount: 2,
		achievements: [] as Array<{ name: string }>,
		policies: {
			chatAvailability: 'available',
		},
	};
	const channelHandlers = new Map<string, Set<(payload: unknown) => void>>();
	const streamSend = vi.fn();
	const apiMock = vi.fn();
	const clearUnreadMock = vi.fn();
	const storeState = {
		realtimeMode: true,
	};
	return {
		account: rawAccount,
		storeState,
		channelHandlers,
		streamSend,
		apiMock,
		clearUnreadMock,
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

vi.mock('@/store.js', () => ({
	store: {
		get s() {
			return mocks.storeState;
		},
	},
}));

vi.mock('@/utility/misskey-api.js', () => ({
	pendingApiRequestsCount: { value: 0 },
	misskeyApi: (...args: unknown[]) => mocks.apiMock(...args),
}));

vi.mock('@/stream.js', () => ({
	useStream: () => ({
		send: (...args: unknown[]) => mocks.streamSend(...args),
		on: (ev: string, fn: (payload?: unknown) => void) => {
			let set = mocks.channelHandlers.get(`stream:${ev}`);
			if (!set) {
				set = new Set();
				mocks.channelHandlers.set(`stream:${ev}`, set);
			}
			set.add(fn as (payload: unknown) => void);
		},
		off: (ev: string, fn: (payload?: unknown) => void) => {
			mocks.channelHandlers.get(`stream:${ev}`)?.delete(fn as (payload: unknown) => void);
		},
		useChannel: () => ({
			on: (ev: string, fn: (payload: unknown) => void) => {
				let set = mocks.channelHandlers.get(ev);
				if (!set) {
					set = new Set();
					mocks.channelHandlers.set(ev, set);
				}
				set.add(fn);
			},
			dispose: () => {
				mocks.channelHandlers.clear();
			},
		}),
	}),
}));

vi.mock('@/components/MkNotification.vue', () => ({
	default: defineComponent({
		name: 'MkNotificationStub',
		props: { notification: { type: Object, required: true } },
		render() {
			return h('div', { 'data-notification-item': (this.notification as { id?: string }).id ?? 'true' });
		},
	}),
}));

vi.mock('@/components/MkNote.vue', () => ({
	default: defineComponent({
		name: 'MkNoteStub',
		render: () => h('div', { 'data-note-item': 'true' }),
	}),
}));

import MkStreamingNotificationsTimeline from '@/components/MkStreamingNotificationsTimeline.vue';

function emitMainChannel(event: string, payload: unknown) {
	const handlers = mocks.channelHandlers.get(event);
	if (!handlers) return;
	for (const fn of handlers) {
		fn(payload);
	}
}

async function flushAsync() {
	await Promise.resolve();
	await nextTick();
	await Promise.resolve();
	await nextTick();
}

function setDocumentVisibility(state: DocumentVisibilityState) {
	Object.defineProperty(window.document, 'visibilityState', {
		configurable: true,
		get: () => state,
	});
	window.document.dispatchEvent(new Event('visibilitychange'));
}

describe('MkStreamingNotificationsTimeline unread indicator sync', () => {
	const mountedApps: Array<{ unmount: () => void; container: HTMLElement }> = [];

	beforeEach(() => {
		preferState.useGroupedNotifications = true;
		preferState.enablePullToRefresh = false;
		preferState.enableInfiniteScroll = false;
		preferState.animation = false;
		preferState.pollingInterval = 3;
		mocks.storeState.realtimeMode = true;

		mocks.account.hasUnreadNotification = true;
		mocks.account.unreadNotificationsCount = 2;
		mocks.channelHandlers.clear();
		mocks.streamSend.mockReset();
		mocks.clearUnreadMock.mockReset();
		mocks.apiMock.mockReset().mockResolvedValue([
			{
				id: 'notif-1',
				createdAt: '2026-12-18T08:00:00.000Z',
				type: 'follow',
				user: { id: 'u1', username: 'bob', host: null },
			},
		]);
		setDocumentVisibility('visible');
	});

	afterEach(() => {
		while (mountedApps.length > 0) {
			const entry = mountedApps.pop()!;
			entry.unmount();
			entry.container.remove();
		}
		setDocumentVisibility('visible');
	});

	function mountHost(Comp: ReturnType<typeof defineComponent>, wrapperStyle?: string) {
		const container = window.document.createElement('div');
		if (wrapperStyle) {
			container.setAttribute('style', wrapperStyle);
		}
		window.document.body.appendChild(container);
		const app = createApp(Comp);
		app.component('MkLoading', { render: () => h('div', 'loading') });
		app.component('MkError', { render: () => h('div', 'error') });
		app.component('MkResult', { render: () => h('div', 'empty') });
		app.directive('appear', {});
		app.mount(container);
		mountedApps.push({ unmount: () => app.unmount(), container });
		return container;
	}

	test('clears stuck local unread state immediately when visible sidebar widget or page finishes loading', async () => {
		const Host = defineComponent({
			setup() {
				return () => h(MkStreamingNotificationsTimeline);
			},
		});

		mountHost(Host);
		await flushAsync();

		expect(mocks.apiMock).toHaveBeenCalledTimes(1);
		expect(mocks.account.hasUnreadNotification).toBe(false);
		expect(mocks.account.unreadNotificationsCount).toBe(0);
		expect(mocks.streamSend).toHaveBeenCalledWith('readNotification');
	});

	test('acknowledges notifications received while tab was hidden as soon as tab becomes visible again', async () => {
		const Host = defineComponent({
			setup() {
				return () => h(MkStreamingNotificationsTimeline);
			},
		});

		mountHost(Host);
		await flushAsync();
		mocks.streamSend.mockClear();

		setDocumentVisibility('hidden');
		await flushAsync();

		emitMainChannel('notification', {
			id: 'notif-2',
			createdAt: '2026-12-18T08:05:00.000Z',
			type: 'follow',
			user: { id: 'u2', username: 'carol', host: null },
		});
		mocks.account.hasUnreadNotification = true;
		mocks.account.unreadNotificationsCount = 1;
		await flushAsync();

		expect(mocks.account.hasUnreadNotification).toBe(true);
		expect(mocks.streamSend).not.toHaveBeenCalled();

		setDocumentVisibility('visible');
		await flushAsync();

		expect(mocks.streamSend).toHaveBeenCalledWith('readNotification');
		expect(mocks.account.hasUnreadNotification).toBe(false);
		expect(mocks.account.unreadNotificationsCount).toBe(0);
	});

	test('does not clear unread state while deactivated in KeepAlive, and clears immediately on reactivation', async () => {
		const activePage = ref<'notifications' | 'home'>('notifications');
		const Host = defineComponent({
			setup() {
				return () => h(KeepAlive, null, {
					default: () => activePage.value === 'notifications'
						? h(MkStreamingNotificationsTimeline, { key: 'notifs' })
						: h('div', { key: 'home' }, 'Home'),
				});
			},
		});

		mountHost(Host);
		await flushAsync();
		expect(mocks.account.hasUnreadNotification).toBe(false);
		mocks.streamSend.mockClear();

		activePage.value = 'home';
		await flushAsync();

		emitMainChannel('notification', {
			id: 'notif-3',
			createdAt: '2026-12-18T08:10:00.000Z',
			type: 'follow',
			user: { id: 'u3', username: 'dave', host: null },
		});
		mocks.account.hasUnreadNotification = true;
		mocks.account.unreadNotificationsCount = 1;
		await flushAsync();

		expect(mocks.account.hasUnreadNotification).toBe(true);
		expect(mocks.streamSend).not.toHaveBeenCalled();

		activePage.value = 'notifications';
		await flushAsync();

		expect(mocks.streamSend).toHaveBeenCalledWith('readNotification');
		expect(mocks.account.hasUnreadNotification).toBe(false);
		expect(mocks.account.unreadNotificationsCount).toBe(0);
	});

	test('does not clear unread state while sidebar widget container is display:none, and clears when shown', async () => {
		const Host = defineComponent({
			setup() {
				return () => h(MkStreamingNotificationsTimeline);
			},
		});

		const container = mountHost(Host, 'display: none;');
		await flushAsync();

		expect(mocks.account.hasUnreadNotification).toBe(true);
		expect(mocks.streamSend).not.toHaveBeenCalled();

		container.style.display = 'block';
		window.dispatchEvent(new Event('resize'));
		await flushAsync();

		expect(mocks.streamSend).toHaveBeenCalledWith('readNotification');
		expect(mocks.account.hasUnreadNotification).toBe(false);
		expect(mocks.account.unreadNotificationsCount).toBe(0);
	});

	test('does not clear global unread state when excludeTypes filters out notification types', async () => {
		const Host = defineComponent({
			setup() {
				return () => h(MkStreamingNotificationsTimeline, {
					excludeTypes: ['follow', 'reaction'],
				});
			},
		});

		mountHost(Host);
		await flushAsync();

		expect(mocks.account.hasUnreadNotification).toBe(true);
		expect(mocks.streamSend).not.toHaveBeenCalled();

		emitMainChannel('notification', {
			id: 'notif-filtered',
			createdAt: '2026-12-18T08:15:00.000Z',
			type: 'follow',
			user: { id: 'u4', username: 'eve', host: null },
		});
		await flushAsync();

		expect(mocks.account.hasUnreadNotification).toBe(true);
		expect(mocks.streamSend).not.toHaveBeenCalled();
	});

	test('bounds hidden notification buffer to 100 items when rAF is paused and triggers catchUp on visible', async () => {
		vi.useFakeTimers();
		const origRaf = window.requestAnimationFrame;
		const rafSpy = vi.fn(() => 999);
		vi.stubGlobal('requestAnimationFrame', rafSpy);
		try {
			const Host = defineComponent({
				setup() {
					return () => h(MkStreamingNotificationsTimeline);
				},
			});

			mountHost(Host);
			await flushAsync();
			mocks.apiMock.mockClear();
			mocks.apiMock.mockResolvedValue([]);
			rafSpy.mockClear();

			setDocumentVisibility('hidden');
			await flushAsync();

			for (let i = 2; i <= 5001; i++) {
				emitMainChannel('notification', {
					id: `notif-${String(i).padStart(5, '0')}`,
					createdAt: new Date(1_700_000_000_000 + i * 1000).toISOString(),
					type: 'follow',
					user: { id: `u-${i}`, username: `u${i}`, host: null },
				});
			}

			expect(rafSpy).not.toHaveBeenCalled();

			await vi.advanceTimersByTimeAsync(150);
			await flushAsync();

			expect(mocks.apiMock).not.toHaveBeenCalled();

			setDocumentVisibility('visible');
			await flushAsync();

			expect(mocks.apiMock).toHaveBeenCalledTimes(1);
			expect(mocks.apiMock).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: expect.any(String) }),
				undefined,
				expect.anything(),
			);
		} finally {
			vi.stubGlobal('requestAnimationFrame', origRaf);
			vi.useRealTimers();
		}
	});

	test('preserves monotonic order and keeps newest notification when resuming from hidden with queued and buffered items', async () => {
		vi.useFakeTimers();
		const origRaf = window.requestAnimationFrame;
		const rafSpy = vi.fn(() => 999);
		vi.stubGlobal('requestAnimationFrame', rafSpy);
		try {
			const Host = defineComponent({
				setup() {
					return () => h(MkStreamingNotificationsTimeline);
				},
			});

			mountHost(Host);
			await flushAsync();
			mocks.apiMock.mockClear();
			mocks.apiMock.mockResolvedValue([]);
			rafSpy.mockClear();

			setDocumentVisibility('hidden');
			await flushAsync();

			for (let i = 2; i <= 31; i++) {
				emitMainChannel('notification', {
					id: `notif-${String(i).padStart(5, '0')}`,
					createdAt: new Date(1_700_000_000_000 + i * 1000).toISOString(),
					type: 'follow',
					user: { id: `u-${i}`, username: `u${i}`, host: null },
				});
			}
			await vi.advanceTimersByTimeAsync(150);
			await flushAsync();

			emitMainChannel('notification', {
				id: 'notif-00032',
				createdAt: new Date(1_700_000_000_000 + 32 * 1000).toISOString(),
				type: 'follow',
				user: { id: 'u-32', username: 'u32', host: null },
			});
			setDocumentVisibility('visible');
			await flushAsync();

			const renderedIds = Array.from(document.querySelectorAll('[data-notification-item]'))
				.map((el) => el.getAttribute('data-notification-item')!);
			expect(renderedIds.length).toBeGreaterThanOrEqual(5);
			expect(renderedIds[0]).toBe('notif-00032');
			expect(renderedIds[1]).toBe('notif-00031');
			expect(renderedIds[2]).toBe('notif-00030');
			for (let i = 1; i < renderedIds.length; i++) {
				expect(renderedIds[i - 1] > renderedIds[i]).toBe(true);
			}
		} finally {
			vi.stubGlobal('requestAnimationFrame', origRaf);
			vi.useRealTimers();
		}
	});

	test('always passes markAsRead:false, ignores >=30s background return while KeepAlive-deactivated, and preserves >30 items during scroll restoration', async () => {
		vi.useFakeTimers();
		try {
			const initial35 = Array.from({ length: 35 }, (_, idx) => ({
				id: `notif-${String(35 - idx).padStart(5, '0')}`,
				createdAt: new Date(1_700_000_000_000 + (35 - idx) * 1000).toISOString(),
				type: 'follow',
				user: { id: `u-${idx}`, username: `u${idx}`, host: null },
			}));
			mocks.apiMock.mockReset().mockImplementation(async (_ep: string, params?: Record<string, unknown>) => {
				if (params && 'untilId' in params) {
					return initial35.slice(20);
				}
				if (params && 'sinceId' in params) {
					return [{
						id: 'notif-00099',
						createdAt: new Date(1_700_000_099_000).toISOString(),
						type: 'follow',
						user: { id: 'u-99', username: 'u99', host: null },
					}];
				}
				return initial35.slice(0, 20);
			});

			const activeView = ref<'notifications' | 'home'>('notifications');
			const pageScrollRestoring = ref(false);
			const scrollBox = window.document.createElement('div');
			scrollBox.style.overflowY = 'auto';
			Object.defineProperty(scrollBox, 'clientHeight', { value: 400, configurable: true });
			window.document.body.appendChild(scrollBox);

			const Host = defineComponent({
				setup() {
					provide(DI.pageScrollRestoring, pageScrollRestoring);
					return () => h(KeepAlive, null, {
						default: () => activeView.value === 'notifications'
							? h(MkStreamingNotificationsTimeline, { key: 'notifs' })
							: h('div', { key: 'home' }, 'Home'),
					});
				},
			});

			const app = createApp(Host);
			app.component('MkLoading', { render: () => h('div', 'loading') });
			app.component('MkError', { render: () => h('div', 'error') });
			app.component('MkResult', { render: () => h('div', 'empty') });
			app.directive('appear', {});
			app.mount(scrollBox);
			mountedApps.push({ unmount: () => app.unmount(), container: scrollBox });
			await flushAsync();

			expect(mocks.apiMock.mock.calls[0]?.[0]).toBe('i/notifications-grouped');
			expect(mocks.apiMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ markAsRead: false }));

			const loadMoreBtn = Array.from(scrollBox.querySelectorAll('button')).find((b) => b.classList.contains('_button'));
			expect(loadMoreBtn).toBeTruthy();
			loadMoreBtn!.click();
			await flushAsync();
			expect(scrollBox.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('35');

			scrollBox.scrollTop = 720;
			scrollBox.dispatchEvent(new Event('scroll'));
			await flushAsync();

			pageScrollRestoring.value = true;
			activeView.value = 'home';
			await flushAsync();

			mocks.apiMock.mockClear();
			mocks.streamSend.mockClear();
			mocks.clearUnreadMock.mockClear();
			mocks.account.hasUnreadNotification = true;
			mocks.account.unreadNotificationsCount = 2;

			setDocumentVisibility('hidden');
			await vi.advanceTimersByTimeAsync(45_000);
			emitMainChannel('notification', {
				id: 'notif-00098',
				createdAt: new Date(1_700_000_098_000).toISOString(),
				type: 'follow',
				user: { id: 'u-98', username: 'u98', host: null },
			});
			await vi.advanceTimersByTimeAsync(200);
			setDocumentVisibility('visible');
			await flushAsync();

			expect(mocks.apiMock).not.toHaveBeenCalled();
			expect(mocks.streamSend).not.toHaveBeenCalled();
			expect(mocks.clearUnreadMock).not.toHaveBeenCalled();
			expect(mocks.account.hasUnreadNotification).toBe(true);

			scrollBox.scrollTop = 0;
			activeView.value = 'notifications';
			await flushAsync();

			expect(scrollBox.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('35');
			expect(mocks.apiMock).not.toHaveBeenCalled();

			scrollBox.scrollTop = 720;
			pageScrollRestoring.value = false;
			await flushAsync();
			await flushAsync();

			expect(scrollBox.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('35');
			expect(mocks.apiMock.mock.calls.some(
				(call) => call[0] === 'i/notifications-grouped'
					&& Boolean((call[1] as { sinceId?: string } | undefined)?.sinceId)
					&& (call[1] as { markAsRead?: boolean } | undefined)?.markAsRead === false,
			)).toBe(true);
			expect(mocks.streamSend).toHaveBeenCalledWith('readNotification');
			expect(mocks.account.hasUnreadNotification).toBe(false);

			mocks.apiMock.mockClear();
			mocks.streamSend.mockClear();
			pageScrollRestoring.value = true;
			activeView.value = 'home';
			await flushAsync();

			emitMainChannel('stream:_disconnected_', undefined);
			emitMainChannel('stream:_connected_', undefined);
			emitMainChannel('notification', {
				id: 'notif-00105',
				createdAt: new Date(1_700_000_105_000).toISOString(),
				type: 'follow',
				user: { id: 'u-105', username: 'u105', host: null },
			});
			await vi.advanceTimersByTimeAsync(200);
			await flushAsync();

			scrollBox.scrollTop = 720;
			activeView.value = 'notifications';
			pageScrollRestoring.value = false;
			await flushAsync();
			await flushAsync();

			expect(mocks.apiMock).toHaveBeenCalledWith(
				'i/notifications-grouped',
				expect.objectContaining({ sinceId: 'notif-00099', markAsRead: false }),
				undefined,
				expect.anything(),
			);

			let resolveGapCatchUp!: (items: unknown[]) => void;
			mocks.apiMock.mockImplementationOnce(() => new Promise((resolve) => {
				resolveGapCatchUp = resolve;
			}));
			mocks.streamSend.mockClear();
			mocks.account.hasUnreadNotification = true;
			mocks.account.unreadNotificationsCount = 1;

			emitMainChannel('stream:_disconnected_', undefined);
			emitMainChannel('stream:_connected_', undefined);
			await flushAsync();

			emitMainChannel('notification', {
				id: 'notif-00110',
				createdAt: new Date(1_700_000_110_000).toISOString(),
				type: 'follow',
				user: { id: 'u-110', username: 'u110', host: null },
			});
			await vi.advanceTimersByTimeAsync(50);
			await flushAsync();
			expect(mocks.streamSend).not.toHaveBeenCalled();

			resolveGapCatchUp([{
				id: 'notif-00109',
				createdAt: new Date(1_700_000_109_000).toISOString(),
				type: 'follow',
				user: { id: 'u-109', username: 'u109', host: null },
			}]);
			await flushAsync();
			await flushAsync();
			expect(mocks.streamSend).toHaveBeenCalledWith('readNotification');
		} finally {
			vi.useRealTimers();
		}
	});

	test('drains pending catch-up gap recorded during in-flight initial fetch before acknowledging server read state', async () => {
		let resolveInitial!: (items: unknown[]) => void;
		let fetchCount = 0;
		mocks.apiMock.mockReset().mockImplementation(() => {
			fetchCount += 1;
			if (fetchCount === 1) {
				return new Promise((resolve) => {
					resolveInitial = resolve;
				});
			}
			return Promise.resolve([{
				id: 'notif-post-reconnect',
				createdAt: '2026-12-18T09:00:00.000Z',
				type: 'follow',
				user: { id: 'u-rec', username: 'rec', host: null },
			}]);
		});

		const Host = defineComponent({
			setup() {
				return () => h(MkStreamingNotificationsTimeline);
			},
		});

		mountHost(Host);
		await flushAsync();

		expect(fetchCount).toBe(1);
		emitMainChannel('stream:_disconnected_', undefined);
		emitMainChannel('stream:_connected_', undefined);
		await flushAsync();

		expect(fetchCount).toBe(1);
		expect(mocks.streamSend).not.toHaveBeenCalled();

		resolveInitial([]);
		await flushAsync();
		await flushAsync();

		expect(fetchCount).toBe(2);
		expect(document.querySelector('[data-notification-item="notif-post-reconnect"]')).not.toBeNull();
		expect(mocks.streamSend).toHaveBeenCalledTimes(1);
		expect(mocks.streamSend).toHaveBeenCalledWith('readNotification');
	});

	test('acknowledges first notification loaded via empty-list manual refresh in non-realtime mode without duplicate acks on empty polls', async () => {
		vi.useFakeTimers();
		try {
			mocks.storeState.realtimeMode = false;
			let notifFetchCount = 0;
			mocks.apiMock.mockReset().mockImplementation(async (ep: string) => {
				if (ep === 'notifications/mark-all-as-read') {
					return undefined;
				}
				notifFetchCount += 1;
				if (notifFetchCount === 1) {
					return [];
				}
				if (notifFetchCount === 2) {
					return [{
						id: 'notif-first-pull',
						createdAt: '2026-12-18T09:30:00.000Z',
						type: 'follow',
						user: { id: 'u-pull', username: 'pull', host: null },
					}];
				}
				return [];
			});

			const tlRef = ref<{ refreshNotifications: () => Promise<void> } | null>(null);
			const Host = defineComponent({
				setup() {
					return () => h(MkStreamingNotificationsTimeline, { ref: tlRef });
				},
			});

			mountHost(Host);
			await flushAsync();
			await flushAsync();

			const countMarkAllRead = () => mocks.apiMock.mock.calls.filter((c) => c[0] === 'notifications/mark-all-as-read').length;
			expect(countMarkAllRead()).toBe(1);
			expect(mocks.account.hasUnreadNotification).toBe(false);
			expect(mocks.account.unreadNotificationsCount).toBe(0);

			await tlRef.value!.refreshNotifications();
			await flushAsync();
			await flushAsync();

			expect(document.querySelector('[data-notification-item="notif-first-pull"]')).not.toBeNull();
			expect(countMarkAllRead()).toBe(2);

			await vi.advanceTimersByTimeAsync(11_000);
			await flushAsync();
			await flushAsync();

			expect(notifFetchCount).toBe(3);
			expect(countMarkAllRead()).toBe(2);
		} finally {
			vi.useRealTimers();
		}
	});

	test('uses grouped notification newestId cursor for reconnect catch-up and deduplicates legacy unpatched grouped snapshots without extra read acks', async () => {
		const targetNote = {
			id: 'note-grp-classic',
			createdAt: '2026-12-28T09:59:00.000Z',
			userId: 'me',
			user: { id: 'me', username: 'me', host: null },
			text: 'Grouped note',
			visibility: 'public',
		};
		const alice = { id: 'u-alice', username: 'alice', host: null };
		const bob = { id: 'u-bob', username: 'bob', host: null };

		mocks.apiMock.mockReset().mockImplementation(async (_ep: string, params?: { sinceId?: string }) => {
			if (params?.sinceId === 'notif-0100') {
				return [{
					id: 'notif-0200',
					createdAt: '2026-12-28T10:00:05.000Z',
					type: 'reaction',
					user: bob,
					note: targetNote,
					reaction: '🎉',
				}];
			}
			if (params?.sinceId === 'notif-0200') {
				return [];
			}
			return [{
				id: 'notif-0100',
				newestId: 'notif-0200',
				createdAt: '2026-12-28T10:00:05.000Z',
				type: 'reaction:grouped',
				note: targetNote,
				reactions: [
					{ user: bob, reaction: '🎉' },
					{ user: alice, reaction: '❤️' },
				],
			}];
		});

		const Host = defineComponent({
			setup() {
				return () => h(MkStreamingNotificationsTimeline);
			},
		});

		mountHost(Host);
		await flushAsync();
		await flushAsync();

		expect(document.querySelectorAll('[data-notification-item]').length).toBe(1);
		expect(mocks.streamSend).toHaveBeenCalledTimes(1);
		mocks.streamSend.mockClear();
		mocks.apiMock.mockClear();

		emitMainChannel('stream:_disconnected_', undefined);
		emitMainChannel('stream:_connected_', undefined);
		await flushAsync();
		await flushAsync();

		expect(mocks.apiMock).toHaveBeenCalledTimes(1);
		expect(mocks.apiMock).toHaveBeenCalledWith(
			'i/notifications-grouped',
			expect.objectContaining({ sinceId: 'notif-0200', markAsRead: false }),
			undefined,
			expect.anything(),
		);
		expect(document.querySelectorAll('[data-notification-item]').length).toBe(1);
		expect(mocks.streamSend).not.toHaveBeenCalled();
	});

	test('merges overlapping live WebSocket single reactions with catch-up reaction:grouped without dropping or duplicating constituents', async () => {
		const targetNote = {
			id: 'note-grp-overlap',
			createdAt: '2026-12-28T09:59:00.000Z',
			userId: 'me',
			user: { id: 'me', username: 'me', host: null },
			text: 'Overlap grouped note',
			visibility: 'public',
		};
		const alice = { id: 'u-alice', username: 'alice', host: null };
		const bob = { id: 'u-bob', username: 'bob', host: null };
		const carol = { id: 'u-carol', username: 'carol', host: null };

		mocks.apiMock.mockReset().mockImplementation(async (_ep: string, params?: { sinceId?: string }) => {
			if (params?.sinceId === 'notif-0100') {
				return [
					{
						id: 'notif-0101',
						newestId: 'notif-0102',
						createdAt: '2026-12-28T10:00:02.000Z',
						type: 'reaction:grouped',
						note: targetNote,
						reactions: [
							{ user: bob, reaction: '🎉' },
							{ user: alice, reaction: '❤️' },
						],
					},
					{
						id: 'notif-0103',
						createdAt: '2026-12-28T10:00:03.000Z',
						type: 'follow',
						user: carol,
					},
				];
			}
			return [{
				id: 'notif-0100',
				createdAt: '2026-12-28T10:00:00.000Z',
				type: 'follow',
				user: alice,
			}];
		});

		const Host = defineComponent({
			setup() {
				return () => h(MkStreamingNotificationsTimeline);
			},
		});

		mountHost(Host);
		await flushAsync();
		await flushAsync();

		emitMainChannel('stream:_disconnected_', undefined);
		emitMainChannel('notification', {
			id: 'notif-0102',
			createdAt: '2026-12-28T10:00:02.000Z',
			type: 'reaction',
			user: bob,
			note: targetNote,
			reaction: '🎉',
		});
		await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
		await flushAsync();

		emitMainChannel('stream:_connected_', undefined);
		await flushAsync();
		await flushAsync();

		const renderedIds = [...document.querySelectorAll('[data-notification-item]')].map((el) => el.getAttribute('data-notification-item'));
		expect(renderedIds).toEqual(['notif-0103', 'notif-0101', 'notif-0100']);
	});

	test('trims valid newestId-bounded partial overlap without duplicating reactions and cleans legacy v1 widget caches', async () => {
		const { filterRedundantGroupedNotifications } = await import('@@/js/grouped-notification-cursor.js');
		const { clearAllWidgetSwrCaches, purgeWidgetNotificationsForAccountScope } = await import('@/utility/widget-swr-cache.js');

		const note = { id: 'note-ov' };
		const makeR = (n: number) => ({ user: { id: `u-${String(n).padStart(2, '0')}` }, reaction: '👍' });
		type TestGroupedNotif = {
			id: string;
			newestId?: string;
			type: string;
			note: { id: string };
			reactions?: Array<{ user: { id: string }; reaction: string }>;
			user?: { id: string };
			reaction?: string;
		};
		const existing: TestGroupedNotif[] = [
			{
				id: 'n-01',
				newestId: 'n-20',
				type: 'reaction:grouped',
				note,
				reactions: Array.from({ length: 20 }, (_, i) => makeR(20 - i)),
			},
			{
				id: 'n-21',
				type: 'reaction',
				note,
				user: { id: 'u-21' },
				reaction: '👍',
			},
		];
		const incoming: TestGroupedNotif[] = [
			{
				id: 'n-02',
				newestId: 'n-21',
				type: 'reaction:grouped',
				note,
				reactions: Array.from({ length: 20 }, (_, i) => makeR(21 - i)),
			},
		];

		const filtered = filterRedundantGroupedNotifications(incoming, existing);
		const existingIds = new Set(existing.map((item) => item.id));
		const merged = [...existing, ...filtered.filter((item) => !existingIds.has(item.id))];
		const total = merged.reduce(
			(sum, item) => sum + ('reactions' in item && Array.isArray(item.reactions) ? item.reactions.length : 1),
			0,
		);
		expect(total).toBe(21);
		expect(filtered).toEqual([{
			id: 'n-21',
			newestId: 'n-21',
			type: 'reaction:grouped',
			note,
			reactions: [makeR(21)],
		}]);

		window.localStorage.setItem('mk_widget_notifs_v1:host/acc|g|', '{"old":true}');
		window.localStorage.setItem('mk_widget_notifs_v2:host/acc|g|', '{"new":true}');
		purgeWidgetNotificationsForAccountScope('host/acc');
		expect(window.localStorage.getItem('mk_widget_notifs_v1:host/acc|g|')).toBeNull();
		expect(window.localStorage.getItem('mk_widget_notifs_v2:host/acc|g|')).toBeNull();

		window.localStorage.setItem('mk_widget_notifs_v1:host/other|g|', '{"old":true}');
		clearAllWidgetSwrCaches();
		expect(window.localStorage.getItem('mk_widget_notifs_v1:host/other|g|')).toBeNull();
	});

	test('shares one paginator and stream between WidgetNotifications and page, diverges cleanly on filter change, and auto-trims only when safe', async () => {
		const { clearSharedNotificationsPoolForTest, getSharedNotificationsPoolSizeForTest } = await import('@/utility/notifications-timeline-cache.js');
		const { armFrontendBootGate, disposeFrontendWarmup, markFrontendBootSettled } = await import('@/utility/route-warmup.js');
		window.localStorage.removeItem('account');
		clearSharedNotificationsPoolForTest();

		const initial35 = Array.from({ length: 35 }, (_, idx) => ({
			id: `notif-${String(35 - idx).padStart(5, '0')}`,
			createdAt: new Date(1_700_000_000_000 + (35 - idx) * 1000).toISOString(),
			type: 'follow',
			user: { id: `u-${idx}`, username: `u${idx}`, host: null },
		}));
		mocks.apiMock.mockReset().mockImplementation(async (_ep: string, params?: { untilId?: string; excludeTypes?: string[] }) => {
			if (params?.excludeTypes?.includes('reaction')) {
				return [{
					id: 'notif-filt-1',
					createdAt: new Date(1_700_000_200_000).toISOString(),
					type: 'follow',
					user: { id: 'u-f', username: 'filtered', host: null },
				}];
			}
			if (params?.untilId) {
				return initial35.slice(20);
			}
			return initial35.slice(0, 20);
		});

		const pageExcludeTypes = ref<string[] | null>(null);
		const showWidget = ref(true);
		const showPage = ref(true);

		const widgetScrollEl = window.document.createElement('div');
		widgetScrollEl.style.overflowY = 'auto';
		window.document.body.appendChild(widgetScrollEl);
		const pageScrollEl = window.document.createElement('div');
		pageScrollEl.style.overflowY = 'auto';
		window.document.body.appendChild(pageScrollEl);

		const app = createApp(defineComponent({
			setup() {
				return () => h('div', [
					showWidget.value ? h('div', { id: 'widget-wrap' }, [
						h(MkStreamingNotificationsTimeline, {
							excludeTypes: [],
							deferBoot: true,
							autoTrim: true,
						}),
					]) : null,
					showPage.value ? h('div', { id: 'page-wrap' }, [
						h(MkStreamingNotificationsTimeline, {
							excludeTypes: pageExcludeTypes.value as never,
						}),
					]) : null,
				]);
			},
		}));
		app.component('MkLoading', { render: () => h('div', 'loading') });
		app.component('MkError', { render: () => h('div', 'error') });
		app.component('MkResult', { render: () => h('div', 'empty') });
		app.directive('appear', {});

		const root = window.document.createElement('div');
		window.document.body.appendChild(root);
		app.mount(root);
		mountedApps.push({
			unmount: () => {
				app.unmount();
				widgetScrollEl.remove();
				pageScrollEl.remove();
				clearSharedNotificationsPoolForTest();
				disposeFrontendWarmup();
			},
			container: root,
		});

		try {
			armFrontendBootGate(3000);
			await flushAsync();
			markFrontendBootSettled();
			await flushAsync();

			expect(getSharedNotificationsPoolSizeForTest()).toBe(1);
			expect(mocks.apiMock).toHaveBeenCalledTimes(1);

			emitMainChannel('notification', {
				id: 'notif-00099',
				createdAt: new Date(1_700_000_099_000).toISOString(),
				type: 'follow',
				user: { id: 'u-99', username: 'live', host: null },
			});
			await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
			await flushAsync();

			expect(root.querySelector('#widget-wrap [data-notification-item="notif-00099"]')).not.toBeNull();
			expect(root.querySelector('#page-wrap [data-notification-item="notif-00099"]')).not.toBeNull();

			pageExcludeTypes.value = ['reaction'];
			await flushAsync();
			await flushAsync();
			expect(getSharedNotificationsPoolSizeForTest()).toBe(2);
			expect(root.querySelector('#page-wrap [data-notification-item="notif-filt-1"]')).not.toBeNull();
			expect(root.querySelector('#widget-wrap [data-notification-item="notif-filt-1"]')).toBeNull();

			pageExcludeTypes.value = null;
			await flushAsync();
			await flushAsync();
			expect(getSharedNotificationsPoolSizeForTest()).toBe(1);
			expect(mocks.apiMock).toHaveBeenCalledTimes(2);

			const widgetMoreBtn = root.querySelector<HTMLButtonElement>('#widget-wrap button._button');
			expect(widgetMoreBtn).not.toBeNull();
			widgetMoreBtn!.click();
			await flushAsync();
			await flushAsync();

			expect(root.querySelector('#widget-wrap [data-virtual-list]')?.getAttribute('data-total-items')).toBe('35');
			expect(root.querySelector('#page-wrap [data-virtual-list]')?.getAttribute('data-total-items')).toBe('35');

		const pageWrap = root.querySelector<HTMLElement>('#page-wrap')!;
		const widgetWrap = root.querySelector<HTMLElement>('#widget-wrap')!;
		pageWrap.style.overflowY = 'auto';
		widgetWrap.style.overflowY = 'auto';
		pageWrap.scrollTop = 400;
		widgetWrap.scrollTop = 0;

		const pageOuter = pageWrap.firstElementChild as HTMLElement;
		pageOuter.style.overflowY = 'auto';
		pageOuter.scrollTop = 400;
		const widgetOuter = widgetWrap.firstElementChild as HTMLElement;
		widgetOuter.style.overflowY = 'auto';
		widgetOuter.scrollTop = 0;

		pageWrap.dispatchEvent(new Event('scroll'));
		widgetWrap.dispatchEvent(new Event('scroll'));
		await flushAsync();

		const { acquireSharedNotificationsEntry } = await import('@/utility/notifications-timeline-cache.js');
		const probe = acquireSharedNotificationsEntry({
			excludeTypes: null,
			deferBoot: false,
			hooks: {
				autoTrim: true,
				deferBoot: false,
				isDeactivated: () => false,
				isPageScrollRestoring: () => false,
				isActivelyVisible: () => true,
				isActivelyAtTop: () => true,
				isParkedOffTop: () => false,
				isWaitingInitialBoot: () => false,
				onStateUpdated: () => {},
				onPurged: () => {},
			},
		});
		expect(probe.entry.paginator.items.value.length).toBe(35);

		const parkedGuard = acquireSharedNotificationsEntry({
			excludeTypes: null,
			deferBoot: false,
			hooks: {
				autoTrim: false,
				deferBoot: false,
				isDeactivated: () => true,
				isPageScrollRestoring: () => false,
				isActivelyVisible: () => false,
				isActivelyAtTop: () => false,
				isParkedOffTop: () => true,
				isWaitingInitialBoot: () => false,
				onStateUpdated: () => {},
				onPurged: () => {},
			},
		});
		expect(probe.entry.tryAutoTrim()).toBe(false);
		expect(probe.entry.paginator.items.value.length).toBe(35);

		parkedGuard.release();
		widgetOuter.style.display = 'none';
		window.dispatchEvent(new Event('resize'));
		await flushAsync();
		expect(probe.entry.paginator.items.value.length).toBe(20);
		expect(probe.entry.paginator.canFetchOlder.value).toBe(true);
		widgetOuter.style.display = '';
		probe.release();
		} finally {
			showWidget.value = false;
			showPage.value = false;
		}
	});
});
