/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createApiBusyMonitor,
	createUserActivityMonitor,
	createWarmupScheduler,
} from '@@/js/warmup-scheduler.js';

function createDeferred<T = void>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('warmup-scheduler', () => {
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
		vi.useRealTimers();
		if (originalConnection) Object.defineProperty(window.navigator, 'connection', originalConnection);
		else Reflect.deleteProperty(window.navigator, 'connection');
		if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine);
		if (originalVisibility) Object.defineProperty(window.document, 'visibilityState', originalVisibility);
	});

	it('waits for bootGate or its fallback timeout before draining idle tasks', async () => {
		const calls: string[] = [];
		const scheduler = createWarmupScheduler({
			initialDelayMs: 100,
			defaultInterTaskDelayMs: 0,
		});
		scheduler.armBootGate(3000);
		scheduler.enqueue({
			id: 'p1-net',
			priority: 1,
			mode: 'repeatable',
			resource: 'network',
			run: async () => { calls.push('p1-net'); },
		});

		await vi.advanceTimersByTimeAsync(2000);
		expect(calls).toEqual([]);
		expect(scheduler.isBootSettled()).toBe(false);

		scheduler.markBootSettled();
		await vi.advanceTimersByTimeAsync(200);
		expect(calls).toEqual(['p1-net']);
		expect(scheduler.isBootSettled()).toBe(true);
		scheduler.dispose();

		const fallbackCalls: string[] = [];
		const fallbackScheduler = createWarmupScheduler({ defaultInterTaskDelayMs: 0 });
		fallbackScheduler.armBootGate(3000);
		fallbackScheduler.enqueue({
			id: 'fallback-task',
			priority: 2,
			mode: 'once',
			resource: 'network',
			run: async () => { fallbackCalls.push('fallback-task'); },
		});
		await vi.advanceTimersByTimeAsync(2900);
		expect(fallbackCalls).toEqual([]);
		await vi.advanceTimersByTimeAsync(300);
		expect(fallbackCalls).toEqual(['fallback-task']);
		fallbackScheduler.dispose();
	});

	it('allows idle CPU tasks during saveData, offline, and active API busy states while holding idle network tasks', async () => {
		Object.defineProperty(window.navigator, 'connection', {
			configurable: true,
			value: { saveData: true, effectiveType: '4g' },
		});
		let apiBusy = true;
		const calls: string[] = [];
		const scheduler = createWarmupScheduler({
			initialDelayMs: 0,
			defaultInterTaskDelayMs: 0,
			isApiBusy: () => apiBusy,
		});

		scheduler.enqueue({
			id: 'net-skip',
			priority: 1,
			mode: 'repeatable',
			resource: 'network',
			run: async () => { calls.push('net-skip'); },
		});
		scheduler.enqueue({
			id: 'net-allowed-savedata',
			priority: 2,
			mode: 'repeatable',
			resource: 'network',
			allowOnSaveData: true,
			run: async () => { calls.push('net-allowed-savedata'); },
		});
		scheduler.enqueue({
			id: 'cpu-ok',
			priority: 1,
			mode: 'repeatable',
			resource: 'cpu',
			run: async () => { calls.push('cpu-ok'); },
		});

		await vi.advanceTimersByTimeAsync(300);
		expect(calls).toEqual(['cpu-ok']);

		apiBusy = false;
		scheduler.notifyStateChanged();
		await vi.advanceTimersByTimeAsync(300);
		expect(calls).toEqual(['cpu-ok', 'net-allowed-savedata']);

		Object.defineProperty(window.navigator, 'connection', {
			configurable: true,
			value: { saveData: false, effectiveType: '4g' },
		});
		window.dispatchEvent(new window.Event('online'));
		await vi.advanceTimersByTimeAsync(300);
		expect(calls).toEqual(['cpu-ok', 'net-allowed-savedata', 'net-skip']);
		scheduler.dispose();
	});

	it('runs an idle CPU task while an idle network task is still awaiting', async () => {
		const net = createDeferred();
		const events: string[] = [];
		const scheduler = createWarmupScheduler({
			initialDelayMs: 0,
			defaultInterTaskDelayMs: 0,
		});

		scheduler.enqueue({
			id: 'slow-net',
			priority: 1,
			mode: 'repeatable',
			resource: 'network',
			run: async () => {
				events.push('net-start');
				await net.promise;
				events.push('net-end');
			},
		});
		scheduler.enqueue({
			id: 'fast-cpu',
			priority: 1,
			mode: 'repeatable',
			resource: 'cpu',
			run: async () => { events.push('cpu-done'); },
		});

		await vi.advanceTimersByTimeAsync(300);
		expect(events).toEqual(['net-start', 'cpu-done']);

		net.resolve();
		await vi.advanceTimersByTimeAsync(50);
		expect(events).toEqual(['net-start', 'cpu-done', 'net-end']);
		scheduler.dispose();
	});

	it('prevents a cancelled stale run from deleting a newly re-enqueued task with the same id', async () => {
		const first = createDeferred();
		const second = createDeferred();
		let attempt = 0;
		const scheduler = createWarmupScheduler({
			initialDelayMs: 0,
			defaultInterTaskDelayMs: 0,
		});

		scheduler.enqueue({
			id: 'same-id',
			group: 'g:',
			priority: 1,
			mode: 'repeatable',
			run: async () => {
				attempt += 1;
				if (attempt === 1) {
					await first.promise;
					throw new Error('stale failure');
				}
				await second.promise;
			},
		});

		await vi.advanceTimersByTimeAsync(200);
		expect(attempt).toBe(1);

		scheduler.cancel('same-id');
		const secondRun = vi.fn(async () => {
			attempt += 1;
			await second.promise;
		});
		scheduler.enqueue({
			id: 'same-id',
			group: 'g:',
			priority: 1,
			mode: 'repeatable',
			run: secondRun,
		});
		await vi.advanceTimersByTimeAsync(200);
		expect(attempt).toBe(2);

		first.reject(new Error('late reject'));
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();

		const thirdRun = vi.fn(async () => {
			attempt += 1;
		});
		const reusedPromise = scheduler.prefetchOnPress('same-id', {
			mode: 'repeatable',
			run: thirdRun,
		});
		await vi.advanceTimersByTimeAsync(50);
		expect(thirdRun).toHaveBeenCalledTimes(0);
		expect(secondRun).toHaveBeenCalledTimes(1);

		second.resolve();
		await reusedPromise;
		expect(attempt).toBe(2);
		scheduler.dispose();
	});

	it('promotes queued idle tasks on hover/press and protects promoted tasks from cancelGroup', async () => {
		const deferred = createDeferred();
		let aborted = false;
		const run = vi.fn(async (signal: AbortSignal) => {
			signal.addEventListener('abort', () => { aborted = true; });
			await deferred.promise;
		});
		const scheduler = createWarmupScheduler({
			initialDelayMs: 5000,
			defaultInterTaskDelayMs: 0,
		});

		scheduler.enqueue({
			id: 'route:chat',
			group: 'warmup:routes',
			priority: 2,
			mode: 'once',
			run,
		});

		scheduler.prefetchOnHover('route:chat', { mode: 'once', run }, 80);
		await vi.advanceTimersByTimeAsync(50);
		expect(run).toHaveBeenCalledTimes(0);

		await vi.advanceTimersByTimeAsync(50);
		expect(run).toHaveBeenCalledTimes(1);

		scheduler.cancelGroup('warmup:routes');
		expect(aborted).toBe(false);

		const pressPromise = scheduler.prefetchOnPress('route:chat', { mode: 'once', run });
		expect(run).toHaveBeenCalledTimes(1);

		deferred.resolve();
		await pressPromise;
		expect(scheduler.hasCompletedOnce('route:chat')).toBe(true);
		scheduler.dispose();
	});

	it('skips prefetchOnHover under saveData while allowing prefetchOnPress when online', async () => {
		Object.defineProperty(window.navigator, 'connection', {
			configurable: true,
			value: { saveData: true, effectiveType: '4g' },
		});
		const run = vi.fn(async () => {});
		const scheduler = createWarmupScheduler({ initialDelayMs: 5000 });

		scheduler.prefetchOnHover('route:search', { mode: 'once', run }, 80);
		await vi.advanceTimersByTimeAsync(200);
		expect(run).toHaveBeenCalledTimes(0);

		await scheduler.prefetchOnPress('route:search', { mode: 'once', run });
		expect(run).toHaveBeenCalledTimes(1);
		expect(scheduler.hasCompletedOnce('route:search')).toBe(true);
		scheduler.dispose();
	});

	it('pauses idle tasks on capture-phase scroll activity and wakes automatically after cooldown', async () => {
		let wakeCalls = 0;
		const activity = createUserActivityMonitor({
			cooldownMs: 300,
			onIdle: () => {
				wakeCalls += 1;
				scheduler.notifyStateChanged();
			},
		});
		const calls: string[] = [];
		const scheduler = createWarmupScheduler({
			initialDelayMs: 0,
			defaultInterTaskDelayMs: 0,
			isUserActive: activity.isActive,
		});

		const nestedScroller = window.document.createElement('div');
		window.document.body.appendChild(nestedScroller);
		nestedScroller.dispatchEvent(new window.Event('scroll', { bubbles: false }));

		scheduler.enqueue({
			id: 'cpu-after-scroll',
			priority: 1,
			mode: 'repeatable',
			resource: 'cpu',
			run: async () => { calls.push('cpu-after-scroll'); },
		});

		await vi.advanceTimersByTimeAsync(200);
		expect(calls).toEqual([]);
		expect(wakeCalls).toBe(0);

		await vi.advanceTimersByTimeAsync(300);
		expect(wakeCalls).toBe(1);
		expect(calls).toEqual(['cpu-after-scroll']);

		nestedScroller.remove();
		activity.dispose();
		scheduler.dispose();
	});

	it('yields chunked CPU jobs across slices and pauses while user is active', async () => {
		let now = 0;
		const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
		const processed: number[] = [];
		let userActive = false;
		const scheduler = createWarmupScheduler({
			initialDelayMs: 0,
			defaultInterTaskDelayMs: 0,
			isUserActive: () => userActive,
		});

		scheduler.enqueueChunkedCpu({
			id: 'prep:items',
			group: 'page:prep',
			priority: 1,
			items: [1, 2, 3, 4],
			sliceBudgetMs: 5,
			processItem: (item) => {
				processed.push(item);
				now += 6;
				if (item === 2) {
					userActive = true;
				}
			},
		});

		await vi.advanceTimersByTimeAsync(120);
		expect(processed).toEqual([1]);

		await vi.advanceTimersByTimeAsync(16);
		expect(processed).toEqual([1, 2]);

		await vi.advanceTimersByTimeAsync(500);
		expect(processed).toEqual([1, 2]);

		userActive = false;
		scheduler.notifyStateChanged();
		await vi.advanceTimersByTimeAsync(200);
		expect(processed).toEqual([1, 2, 3, 4]);

		perfSpy.mockRestore();
		scheduler.dispose();
	});

	it('keeps API busy monitor active through cooldown and fires onIdle once quiet', async () => {
		let count = 1;
		const onIdle = vi.fn();
		const monitor = createApiBusyMonitor({
			getInFlightCount: () => count,
			cooldownMs: 250,
			onIdle,
		});

		expect(monitor.isBusy()).toBe(true);
		count = 0;
		monitor.notifyCountChanged();
		expect(monitor.isBusy()).toBe(true);
		expect(onIdle).toHaveBeenCalledTimes(0);

		await vi.advanceTimersByTimeAsync(249);
		expect(monitor.isBusy()).toBe(true);
		expect(onIdle).toHaveBeenCalledTimes(0);

		await vi.advanceTimersByTimeAsync(1);
		expect(monitor.isBusy()).toBe(false);
		expect(onIdle).toHaveBeenCalledTimes(1);
		monitor.dispose();
	});

	it('caps intent concurrency at maxIntentConcurrency and drains queued presses cleanly', async () => {
		const d1 = createDeferred();
		const d2 = createDeferred();
		const d3 = createDeferred();
		const started: string[] = [];
		const scheduler = createWarmupScheduler({
			initialDelayMs: 5000,
			maxIntentConcurrency: 2,
		});

		const p1 = scheduler.prefetchOnPress('i1', {
			mode: 'once',
			run: async () => { started.push('i1'); await d1.promise; },
		});
		const p2 = scheduler.prefetchOnPress('i2', {
			mode: 'once',
			run: async () => { started.push('i2'); await d2.promise; },
		});
		const p3 = scheduler.prefetchOnPress('i3', {
			mode: 'once',
			run: async () => { started.push('i3'); await d3.promise; },
		});

		await Promise.resolve();
		expect(started).toEqual(['i1', 'i2']);

		d1.resolve();
		await p1;
		await Promise.resolve();
		expect(started).toEqual(['i1', 'i2', 'i3']);

		d2.resolve();
		d3.resolve();
		await Promise.all([p2, p3]);
		expect(scheduler.hasCompletedOnce('i3')).toBe(true);
		scheduler.dispose();
	});

	it('does not deadlock when a queued chunked CPU job is promoted via prefetchOnPress or prefetchOnHover', async () => {
		const processed: number[] = [];
		const scheduler = createWarmupScheduler({
			initialDelayMs: 5000,
			defaultInterTaskDelayMs: 0,
		});

		scheduler.enqueueChunkedCpu({
			id: 'cpu-promote',
			group: 'page:prep',
			priority: 2,
			items: [1, 2, 3],
			processItem: (n) => { processed.push(n); },
		});

		const waitPromise = scheduler.prefetchOnPress('cpu-promote');
		scheduler.cancelGroup('page:prep');
		scheduler.markBootSettled();
		await vi.advanceTimersByTimeAsync(200);
		await waitPromise;
		expect(processed).toEqual([1, 2, 3]);

		const hoverCpuProcessed: number[] = [];
		const afterNet = vi.fn(async () => {});
		scheduler.enqueueChunkedCpu({
			id: 'cpu-hover-promote',
			group: 'page:prep',
			priority: 2,
			items: [4, 5],
			processItem: (n) => { hoverCpuProcessed.push(n); },
		});
		scheduler.enqueue({
			id: 'after-net',
			priority: 1,
			mode: 'once',
			resource: 'network',
			run: afterNet,
		});
		scheduler.prefetchOnHover('cpu-hover-promote', { mode: 'repeatable', resource: 'cpu', run: async () => {} }, 80);
		await vi.advanceTimersByTimeAsync(100);
		scheduler.cancelGroup('page:prep');
		await vi.advanceTimersByTimeAsync(250);
		expect(hoverCpuProcessed).toEqual([4, 5]);
		expect(afterNet).toHaveBeenCalledTimes(1);
		scheduler.dispose();
	});

	it('cancels pending standalone hover timers in cancelGroup and restarts initialDelay after hidden', async () => {
		const hoverRun = vi.fn(async () => {});
		const scheduler = createWarmupScheduler({
			initialDelayMs: 1000,
			defaultInterTaskDelayMs: 0,
		});

		scheduler.prefetchOnHover('hover-item', { group: 'page:hover', mode: 'once', run: hoverRun }, 80);
		await vi.advanceTimersByTimeAsync(30);
		scheduler.cancelGroup('page:hover');
		await vi.advanceTimersByTimeAsync(200);
		expect(hoverRun).toHaveBeenCalledTimes(0);

		Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
		const bgRun = vi.fn(async () => {});
		scheduler.enqueue({ id: 'bg-vis', priority: 1, mode: 'once', run: bgRun });
		await vi.advanceTimersByTimeAsync(1500);
		expect(bgRun).toHaveBeenCalledTimes(0);

		Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
		window.document.dispatchEvent(new window.Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(900);
		expect(bgRun).toHaveBeenCalledTimes(0);
		await vi.advanceTimersByTimeAsync(300);
		expect(bgRun).toHaveBeenCalledTimes(1);
		scheduler.dispose();
	});

	it('blocks offline network tasks including allowOnSaveData while still running idle CPU tasks', async () => {
		Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
		const calls: string[] = [];
		const scheduler = createWarmupScheduler({ initialDelayMs: 0, defaultInterTaskDelayMs: 0 });
		scheduler.enqueue({
			id: 'offline-net',
			priority: 1,
			mode: 'repeatable',
			resource: 'network',
			allowOnSaveData: true,
			run: async () => { calls.push('offline-net'); },
		});
		scheduler.enqueue({
			id: 'offline-cpu',
			priority: 1,
			mode: 'repeatable',
			resource: 'cpu',
			run: async () => { calls.push('offline-cpu'); },
		});
		await vi.advanceTimersByTimeAsync(300);
		expect(calls).toEqual(['offline-cpu']);
		scheduler.dispose();
	});

	it('caps chunked CPU sliceBudgetMs at 5ms and yields cooperatively', async () => {
		let now = 0;
		const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
		const processed: number[] = [];
		const scheduler = createWarmupScheduler({ initialDelayMs: 0, defaultInterTaskDelayMs: 0 });

		scheduler.enqueueChunkedCpu({
			id: 'capped-cpu',
			priority: 1,
			items: [1, 2, 3],
			sliceBudgetMs: 20,
			processItem: (n) => {
				processed.push(n);
				now += 4;
			},
		});

		await vi.advanceTimersByTimeAsync(120);
		expect(processed).toEqual([1, 2]);
		await vi.advanceTimersByTimeAsync(50);
		expect(processed).toEqual([1, 2, 3]);
		perfSpy.mockRestore();
		scheduler.dispose();
	});

	it('does not retain closure state after once tasks complete and allows repeatable tasks to rerun', async () => {
		const scheduler = createWarmupScheduler({
			initialDelayMs: 0,
			defaultInterTaskDelayMs: 0,
		});
		let onceCount = 0;
		let repeatCount = 0;

		scheduler.enqueue({
			id: 'once-task',
			priority: 1,
			mode: 'once',
			run: async () => { onceCount += 1; },
		});
		scheduler.enqueue({
			id: 'repeat-task',
			priority: 1,
			mode: 'repeatable',
			run: async () => { repeatCount += 1; },
		});

		await vi.advanceTimersByTimeAsync(300);
		expect(onceCount).toBe(1);
		expect(repeatCount).toBe(1);
		expect(scheduler.hasCompletedOnce('once-task')).toBe(true);
		expect(scheduler.hasCompletedOnce('repeat-task')).toBe(false);

		scheduler.enqueue({
			id: 'once-task',
			priority: 1,
			mode: 'once',
			run: async () => { onceCount += 1; },
		});
		scheduler.enqueue({
			id: 'repeat-task',
			priority: 1,
			mode: 'repeatable',
			run: async () => { repeatCount += 1; },
		});

		await vi.advanceTimersByTimeAsync(300);
		expect(onceCount).toBe(1);
		expect(repeatCount).toBe(2);
		scheduler.dispose();
	});

	it('starts direct prefetchOnPress immediately when hover tasks saturate maxIntentConcurrency and dequeues press ahead of hover', async () => {
		const hover1 = createDeferred();
		const hover2 = createDeferred();
		const hover3 = createDeferred();
		const press1 = createDeferred();
		const press2 = createDeferred();
		const press3 = createDeferred();
		const started: string[] = [];
		const scheduler = createWarmupScheduler({
			initialDelayMs: 5000,
			maxIntentConcurrency: 2,
		});

		scheduler.prefetchOnHover('hover-1', { mode: 'once', run: async () => { started.push('hover-1'); await hover1.promise; } }, 0);
		scheduler.prefetchOnHover('hover-2', { mode: 'once', run: async () => { started.push('hover-2'); await hover2.promise; } }, 0);
		scheduler.prefetchOnHover('hover-3', { mode: 'once', run: async () => { started.push('hover-3'); await hover3.promise; } }, 0);
		await vi.advanceTimersByTimeAsync(0);
		await Promise.resolve();
		expect(started).toEqual(['hover-1', 'hover-2']);

		const p1 = scheduler.prefetchOnPress('press-1', { mode: 'once', run: async () => { started.push('press-1'); await press1.promise; } });
		const p2 = scheduler.prefetchOnPress('press-2', { mode: 'once', run: async () => { started.push('press-2'); await press2.promise; } });
		const p3 = scheduler.prefetchOnPress('press-3', { mode: 'once', run: async () => { started.push('press-3'); await press3.promise; } });
		await Promise.resolve();
		expect(started).toEqual(['hover-1', 'hover-2', 'press-1', 'press-2']);

		press1.resolve();
		await p1;
		await Promise.resolve();
		expect(started).toEqual(['hover-1', 'hover-2', 'press-1', 'press-2', 'press-3']);

		press2.resolve();
		press3.resolve();
		hover1.resolve();
		hover2.resolve();
		hover3.resolve();
		await Promise.all([p2, p3]);
		expect(scheduler.hasCompletedOnce('press-3')).toBe(true);
		expect(scheduler.hasCompletedOnce('hover-3')).toBe(true);
		scheduler.dispose();
	});

	it('migrates a running hover slot to press when promoted via prefetchOnPress to enforce maxIntentConcurrency', async () => {
		const a = createDeferred();
		const b = createDeferred();
		const c = createDeferred();
		const started: string[] = [];
		const scheduler = createWarmupScheduler({
			initialDelayMs: 5000,
			maxIntentConcurrency: 2,
		});

		scheduler.prefetchOnHover('a', { mode: 'once', run: async () => { started.push('a'); await a.promise; } }, 0);
		await vi.advanceTimersByTimeAsync(0);
		await Promise.resolve();
		expect(started).toEqual(['a']);

		const pa = scheduler.prefetchOnPress('a');
		const pb = scheduler.prefetchOnPress('b', { mode: 'once', run: async () => { started.push('b'); await b.promise; } });
		const pc = scheduler.prefetchOnPress('c', { mode: 'once', run: async () => { started.push('c'); await c.promise; } });
		await Promise.resolve();
		expect(started).toEqual(['a', 'b']);

		a.resolve();
		await pa;
		await Promise.resolve();
		expect(started).toEqual(['a', 'b', 'c']);

		b.resolve();
		c.resolve();
		await Promise.all([pb, pc]);
		expect(scheduler.hasCompletedOnce('c')).toBe(true);
		scheduler.dispose();
	});

	it('invokes onBootGateTimeout once when fallback expires and skips it when settled early', async () => {
		const onTimeout1 = vi.fn();
		const s1 = createWarmupScheduler({ onBootGateTimeout: onTimeout1 });
		s1.armBootGate(3000);
		await vi.advanceTimersByTimeAsync(2999);
		expect(onTimeout1).toHaveBeenCalledTimes(0);
		await vi.advanceTimersByTimeAsync(1);
		expect(onTimeout1).toHaveBeenCalledTimes(1);
		s1.dispose();

		const onTimeout2 = vi.fn();
		const s2 = createWarmupScheduler({ onBootGateTimeout: onTimeout2 });
		s2.armBootGate(3000);
		s2.markBootSettled();
		await vi.advanceTimersByTimeAsync(4000);
		expect(onTimeout2).toHaveBeenCalledTimes(0);
		s2.dispose();
	});
});
