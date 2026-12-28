/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	disposePakkiWarmup,
	enqueuePakkiRouteWarmup,
	isExcludedFromIdleRouteWarmup,
	prefetchPakkiRoute,
} from '@/core/pakki-warmup.js';
import { clearPakkiReactRoutes, registerPakkiReactRoute } from '@/core/route-registry.js';
import { lazyNamedExport } from '@/pages/shared/lazy-route.js';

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
});
