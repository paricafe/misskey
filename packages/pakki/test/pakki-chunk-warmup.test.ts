/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	disposePakkiWarmup,
	enqueuePakkiRouteWarmup,
	isExcludedFromIdleRouteWarmup,
	prefetchPakkiRoute,
	prefetchPakkiRouteChunks,
} from '@/core/pakki-warmup.js';
import { PakkiHostProvider } from '@/core/host-context.js';
import { setPakkiI18n } from '@/core/runtime.js';
import { clearPakkiReactRoutes, registerPakkiReactRoute } from '@/core/route-registry.js';
import { lazyNamedExport } from '@/pages/shared/lazy-route.js';
import { PakkiCommandPalette } from '@/shell/PakkiCommandPalette.js';
import { PakkiRightRail } from '@/shell/PakkiRightRail.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiSnapshot } from '@/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Pakki route warmup', () => {
	const originalConnection = Object.getOwnPropertyDescriptor(window.navigator, 'connection');
	const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
	const originalVisibility = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');

	beforeEach(() => {
		vi.useFakeTimers();
		Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
		Object.defineProperty(window.navigator, 'connection', { configurable: true, value: undefined });
		Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
	});

	afterEach(() => {
		disposePakkiWarmup();
		clearPakkiReactRoutes();
		vi.useRealTimers();
		if (originalConnection) Object.defineProperty(window.navigator, 'connection', originalConnection);
		else Reflect.deleteProperty(window.navigator, 'connection');
		if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine);
		if (originalVisibility) Object.defineProperty(window.document, 'visibilityState', originalVisibility);
	});

	it('extracts lazy route preloaders automatically, excludes heavy routes from idle warmup, and runs intent prefetch immediately', async () => {
		const chatLoader = vi.fn(async () => ({ ChatPage: () => null }));
		const gameLoader = vi.fn(async () => ({ GamePage: () => null }));
		const LazyChat = lazyNamedExport(chatLoader, 'ChatPage');
		const LazyGame = lazyNamedExport(gameLoader, 'GamePage');

		registerPakkiReactRoute({
			id: 'test-chat',
			match: (p) => (p === '/chat' ? {} : null),
			render: () => createElement(LazyChat),
		});
		registerPakkiReactRoute({
			id: 'test-game',
			match: (p) => (p === '/pari-dash' ? {} : null),
			render: () => createElement(LazyGame),
		});

		expect(isExcludedFromIdleRouteWarmup('/pari-dash')).toBe(true);
		expect(isExcludedFromIdleRouteWarmup('/admin/overview')).toBe(true);
		expect(isExcludedFromIdleRouteWarmup('/chat')).toBe(false);

		enqueuePakkiRouteWarmup('/pari-dash', 1);
		enqueuePakkiRouteWarmup('/chat', 1);

		await vi.advanceTimersByTimeAsync(2000);
		expect(chatLoader).toHaveBeenCalledTimes(1);
		expect(gameLoader).toHaveBeenCalledTimes(0);

		prefetchPakkiRoute('/pari-dash');
		await Promise.resolve();
		expect(gameLoader).toHaveBeenCalledTimes(1);
	});

	it('prewarms route chunks from PakkiRightRail trend buttons and PakkiCommandPalette highlighted items and respects weak-network guards', async () => {
		setPakkiI18n(createTestPakkiI18n());
		const exploreLoader = vi.fn(async () => ({ Page: () => null }));
		const tagLoader = vi.fn(async () => ({ Page: () => null }));
		const settingsLoader = vi.fn(async () => ({ Page: () => null }));
		const LazyExplore = lazyNamedExport(exploreLoader, 'Page');
		const LazyTag = lazyNamedExport(tagLoader, 'Page');
		const LazySettings = lazyNamedExport(settingsLoader, 'Page');
		registerPakkiReactRoute({ id: 'cw-exp', match: (p) => (p === '/explore' ? {} : null), render: () => createElement(LazyExplore) });
		registerPakkiReactRoute({ id: 'cw-tag', match: (p) => (p.startsWith('/tags/') ? {} : null), render: () => createElement(LazyTag) });
		registerPakkiReactRoute({ id: 'cw-set', match: (p) => (p === '/settings' ? {} : null), render: () => createElement(LazySettings) });

		const snap = {
			fullPath: '/',
			isTimelineRoute: true,
			pageNeedWideArea: false,
			darkMode: false,
			animation: false,
			viewport: 'desktop',
			uiMode: 'pakki',
			user: null,
			instanceName: 'Test',
			instanceIconUrl: '/favicon.ico',
			maxNoteTextLength: 3000,
			timelineSrc: 'home',
			timelineTabs: [],
			pinnedListIds: [],
			pinnedAntennaIds: [],
			timelineFilter: { withRenotes: true, withReplies: true, withSensitive: false, onlyFiles: false },
			canFilterReplies: true,
			defaultVisibility: 'public',
			defaultLocalOnly: false,
			navPrimary: [
				{ id: 'explore', label: 'Explore', icon: 'ti ti-hash', to: '/explore' },
				{ id: 'settings', label: 'Settings', icon: 'ti ti-settings', to: '/settings' },
			],
			navSecondary: [],
			navMobileDrawer: [],
			hasSecondaryUnread: false,
			themePreviewMode: false,
			allowSignup: false,
			pakkiFont: 'serif',
			pakkiContrast: 'high',
		} as PakkiSnapshot;
		const bridge: PakkiBridge = {
			subscribe: () => () => {},
			getSnapshot: () => snap,
			actions: {
				navigate: vi.fn(),
				loadTrends: vi.fn(async () => [{ tag: 'misskey', chart: [1, 2], usersCount: 10 }]),
				openCompose: vi.fn(async () => {}),
				toggleDarkMode: vi.fn(async () => {}),
				switchUi: vi.fn(),
			} as unknown as PakkiBridge['actions'],
			dispose: () => {},
		};
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		try {
			await act(async () => {
				root.render(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiRightRail, {
							snapshot: snap,
							actions: bridge.actions,
							hidden: false,
							searchInputRef: () => {},
							onSetOverlay: () => {},
						}),
					),
				);
				await Promise.resolve();
			});
			const trendBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('#misskey'))!;
			expect(trendBtn).toBeDefined();
			act(() => {
				trendBtn.dispatchEvent(new window.PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
			});
			await vi.advanceTimersByTimeAsync(40);
			act(() => {
				trendBtn.dispatchEvent(new window.PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' }));
			});
			await vi.advanceTimersByTimeAsync(120);
			expect(tagLoader).not.toHaveBeenCalled();

			act(() => {
				trendBtn.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
			});
			await Promise.resolve();
			expect(tagLoader).toHaveBeenCalledTimes(1);

			act(() => {
				root.render(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiCommandPalette, {
							isOpen: true,
							snapshot: snap,
							actions: bridge.actions,
							wideOverride: false,
							onToggleWide: () => {},
							onDismiss: () => {},
						}),
					),
				);
			});
			const input = container.querySelector<HTMLInputElement>('input[role="combobox"]')!;
			act(() => {
				const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
				setter.call(input, 'explore');
				input.dispatchEvent(new Event('input', { bubbles: true }));
			});
			await vi.advanceTimersByTimeAsync(30);
			act(() => {
				const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
				setter.call(input, 'settings');
				input.dispatchEvent(new Event('input', { bubbles: true }));
			});
			await vi.advanceTimersByTimeAsync(100);
			expect(exploreLoader).not.toHaveBeenCalled();
			expect(settingsLoader).toHaveBeenCalledTimes(1);

			Object.defineProperty(window.navigator, 'connection', { configurable: true, value: { saveData: true } });
			const savedLoader = vi.fn(async () => ({ Page: () => null }));
			const LazySaved = lazyNamedExport(savedLoader, 'Page');
			registerPakkiReactRoute({ id: 'cw-saved', match: (p) => (p === '/saved' ? {} : null), render: () => createElement(LazySaved) });
			prefetchPakkiRouteChunks('/saved');
			await vi.advanceTimersByTimeAsync(200);
			expect(savedLoader).not.toHaveBeenCalled();
		} finally {
			act(() => root.unmount());
			container.remove();
		}
	});
});
