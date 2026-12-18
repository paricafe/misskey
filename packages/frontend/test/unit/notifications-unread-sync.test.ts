/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp, defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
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
	return {
		account: rawAccount,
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
		s: {
			realtimeMode: true,
		},
	},
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: (...args: unknown[]) => mocks.apiMock(...args),
}));

vi.mock('@/stream.js', () => ({
	useStream: () => ({
		send: (...args: unknown[]) => mocks.streamSend(...args),
		on: vi.fn(),
		off: vi.fn(),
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
		render: () => h('div', { 'data-notification-item': 'true' }),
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
});
