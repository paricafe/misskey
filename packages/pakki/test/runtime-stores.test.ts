/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createPakkiOverlayStore } from '../src/core/overlay.js';
import { createPakkiPreferencesStore } from '../src/core/preferences.js';
import { createPakkiRouter } from '../src/core/router.js';
import { createPakkiSessionStore } from '../src/core/session.js';
import type { IStream } from 'misskey-js';

afterEach(() => {
	window.localStorage.clear();
	window.history.replaceState(null, '', '/');
	delete window.document.documentElement.dataset.ui;
	delete window.document.documentElement.dataset.colorScheme;
	delete window.document.documentElement.dataset.pakkiContrast;
	delete window.document.documentElement.dataset.pakkiFont;
});

describe('pakki runtime stores', () => {
	test('router maintains peer depth=0, increments depth on push, unwinds, and triggers universal fallback cleanly', () => {
		const fallbacks: string[] = [];
		const router = createPakkiRouter({
			initialPath: '/',
			onUniversalFallback: (url) => fallbacks.push(url),
		});

		expect(router.getSnapshot().depth).toBe(0);
		expect(router.getSnapshot().canGoBack).toBe(false);

		router.navigate('/pages');
		expect(router.getSnapshot().fullPath).toBe('/pages');
		expect(router.getSnapshot().depth).toBe(0);

		router.navigate('/@alice/pages/guide');
		expect(router.getSnapshot().fullPath).toBe('/@alice/pages/guide');
		expect(router.getSnapshot().depth).toBe(1);
		expect(router.getSnapshot().canGoBack).toBe(true);

		router.navigate('/admin/users');
		expect(fallbacks).toEqual(['/admin/users?ui=default']);
		expect(router.getSnapshot().fullPath).toBe('/@alice/pages/guide');

		vi.useFakeTimers();
		router.navigate('/explore');
		vi.advanceTimersByTime(100);
		expect(router.getSnapshot().fullPath).toBe('/explore');
		expect(router.getSnapshot().depth).toBe(0);
		vi.useRealTimers();

		router.dispose();
	});

	test('preferences store defaults to medium contrast and serif, syncs DOM and boot theme cache', () => {
		const prefs = createPakkiPreferencesStore();
		const snap = prefs.getSnapshot();
		expect(snap.darkMode).toBe(false);
		expect(snap.contrast).toBe('medium');
		expect(snap.font).toBe('serif');
		expect(snap.fontSize).toBe(1);
		expect(snap.animation).toBe(true);
		expect(window.document.documentElement.dataset.pakkiContrast).toBe('medium');
		expect(window.document.documentElement.dataset.pakkiFont).toBe('serif');
		expect(window.document.documentElement.classList.contains('f-1')).toBe(true);

		prefs.toggleDarkMode();
		prefs.setContrast('high');
		prefs.setFont('sans');
		prefs.setFontSize(4);

		expect(window.document.documentElement.dataset.colorScheme).toBe('dark');
		expect(window.document.documentElement.dataset.pakkiContrast).toBe('high');
		expect(window.document.documentElement.dataset.pakkiFont).toBe('sans');
		expect(window.document.documentElement.classList.contains('f-4')).toBe(true);
		expect(window.localStorage.getItem('darkMode')).toBe('true');
		const bootCache = JSON.parse(window.localStorage.getItem('pakkiBootTheme') ?? '{}');
		expect(bootCache.colorScheme).toBe('dark');
		expect(bootCache.contrast).toBe('high');

		prefs.dispose();
	});

	test('session store signs in via signin-flow, updates stream events, and clears account on signOut', async () => {
		const channelListeners = new Map<string, Array<(payload: unknown) => void>>();
		const mockStream = {
			state: 'connected' as const,
			on: vi.fn(),
			close: vi.fn(),
			useChannel: vi.fn(() => ({
				on: (event: string, cb: (payload: unknown) => void) => {
					const list = channelListeners.get(event) ?? [];
					list.push(cb);
					channelListeners.set(event, list);
				},
			})),
		} as unknown as IStream;

		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'i') {
				return {
					id: 'u-1',
					username: 'alice',
					name: 'Alice',
					avatarUrl: null,
					unreadNotificationsCount: 1,
					hasUnreadNotification: true,
					hasUnreadChatMessages: false,
				};
			}
			return {};
		});

		const session = createPakkiSessionStore({
			origin: 'https://pakki.example',
			autoBoot: false,
			createClient: () => ({
				origin: 'https://pakki.example',
				credential: null,
				request: requestMock as never,
				requestGet: vi.fn(async () => ({ emojis: [] })) as never,
				requestSigninFlow: async () => ({ finished: true, id: 'u-1', i: 'tok-xyz' }),
				fetchUrlPreview: vi.fn(async () => null),
			}),
			createStream: () => mockStream,
		});

		const account = await session.signIn({ username: 'alice', password: 'secret' });
		expect(account.username).toBe('alice');
		expect(account.token).toBe('tok-xyz');
		expect(session.getSnapshot().streamState).toBe('connected');
		expect(JSON.parse(window.localStorage.getItem('account') ?? '{}').token).toBe('tok-xyz');

		for (const cb of channelListeners.get('unreadNotification') ?? []) {
			cb({});
		}
		expect(session.getSnapshot().account?.unreadNotificationsCount).toBe(2);

		session.signOut();
		expect(session.getSnapshot().account).toBeNull();
		expect(window.localStorage.getItem('account')).toBeNull();
		expect(mockStream.close).toHaveBeenCalledTimes(1);

		session.dispose();
	});

	test('overlay store resolves confirm promises and manages toast lifecycle', async () => {
		vi.useFakeTimers();
		const overlay = createPakkiOverlayStore();

		const pendingConfirm = overlay.confirm({ message: 'Confirm exit?' });
		expect(overlay.getSnapshot().dialogs).toHaveLength(1);
		const dlgId = overlay.getSnapshot().dialogs[0].id;
		overlay.dismissDialog(dlgId, true);
		expect(await pendingConfirm).toBe(true);
		expect(overlay.getSnapshot().dialogs).toHaveLength(0);

		overlay.toast('Saved', 'success', 500);
		expect(overlay.getSnapshot().toasts).toHaveLength(1);
		vi.advanceTimersByTime(550);
		expect(overlay.getSnapshot().toasts).toHaveLength(0);

		vi.useRealTimers();
		overlay.dispose();
	});
});
