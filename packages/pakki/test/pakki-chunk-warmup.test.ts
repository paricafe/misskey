/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChunkWarmupScheduler, shouldSkipBackgroundChunkWarmup } from '@@/js/chunk-warmup.js';
import {
	disposePakkiWarmup,
	enqueuePakkiRouteWarmup,
	isExcludedFromIdleRouteWarmup,
	prefetchPakkiRoute,
} from '@/core/pakki-warmup.js';
import { clearPakkiReactRoutes, registerPakkiReactRoute } from '@/core/route-registry.js';
import { lazyNamedExport } from '@/pages/shared/lazy-route.js';

describe('chunk-warmup scheduler & Pakki route warmup', () => {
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

	it('drains queued tasks serially in priority order after initialDelayMs', async () => {
		const calls: string[] = [];
		const scheduler = createChunkWarmupScheduler({
			initialDelayMs: 1500,
			interTaskDelayMs: 100,
		});

		scheduler.enqueue('p2-drive', async () => { calls.push('p2-drive'); }, 2);
		scheduler.enqueue('p0-emoji', async () => { calls.push('p0-emoji'); }, 0);
		scheduler.enqueue('p1-chat', async () => { calls.push('p1-chat'); }, 1);

		expect(calls).toEqual([]);
		await vi.advanceTimersByTimeAsync(1400);
		expect(calls).toEqual([]);

		await vi.advanceTimersByTimeAsync(300);
		expect(calls).toEqual(['p0-emoji']);
		expect(scheduler.hasLoaded('p0-emoji')).toBe(true);

		await vi.advanceTimersByTimeAsync(300);
		expect(calls).toEqual(['p0-emoji', 'p1-chat']);

		await vi.advanceTimersByTimeAsync(300);
		expect(calls).toEqual(['p0-emoji', 'p1-chat', 'p2-drive']);

		scheduler.dispose();
	});

	it('skips background drain on saveData or slow-2g/2g while still allowing runNow intent prefetch', async () => {
		Object.defineProperty(window.navigator, 'connection', {
			configurable: true,
			value: { saveData: false, effectiveType: '2g' },
		});
		expect(shouldSkipBackgroundChunkWarmup()).toBe(true);

		const calls: string[] = [];
		const scheduler = createChunkWarmupScheduler({ initialDelayMs: 100, interTaskDelayMs: 50 });
		scheduler.enqueue('bg-chat', async () => { calls.push('bg-chat'); }, 0);

		await vi.advanceTimersByTimeAsync(1000);
		expect(calls).toEqual([]);

		await scheduler.runNow('bg-chat');
		expect(calls).toEqual(['bg-chat']);
		expect(scheduler.hasLoaded('bg-chat')).toBe(true);

		scheduler.dispose();
	});

	it('deduplicates concurrent runNow calls and releases failed tasks for future retry', async () => {
		let attempts = 0;
		const loader = vi.fn(async () => {
			attempts += 1;
			if (attempts === 1) throw new Error('temporary outage');
			return 'ok';
		});

		const scheduler = createChunkWarmupScheduler({ initialDelayMs: 1000 });
		await scheduler.runNow('flaky', loader);
		expect(loader).toHaveBeenCalledTimes(1);
		expect(scheduler.hasLoaded('flaky')).toBe(false);

		await Promise.all([
			scheduler.runNow('flaky', loader),
			scheduler.runNow('flaky', loader),
		]);
		expect(loader).toHaveBeenCalledTimes(2);
		expect(scheduler.hasLoaded('flaky')).toBe(true);

		await scheduler.runNow('flaky', loader);
		expect(loader).toHaveBeenCalledTimes(2);
		scheduler.dispose();
	});

	it('pauses background drain while document is hidden and resumes when visible', async () => {
		Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
		const calls: string[] = [];
		const scheduler = createChunkWarmupScheduler({ initialDelayMs: 100, interTaskDelayMs: 50 });
		scheduler.enqueue('t1', async () => { calls.push('t1'); }, 0);

		await vi.advanceTimersByTimeAsync(1000);
		expect(calls).toEqual([]);

		Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
		window.document.dispatchEvent(new window.Event('visibilitychange'));

		await vi.advanceTimersByTimeAsync(400);
		expect(calls).toEqual(['t1']);
		scheduler.dispose();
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
