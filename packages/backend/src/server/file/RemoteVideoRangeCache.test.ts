/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { RemoteVideoRangeCache, canRetainVideo } from './RemoteVideoRangeCache.js';

function video(size = 1024, reusable = true) {
	return {
		kind: 'downloaded' as const, filename: 'sample.mp4', path: 'temporary', size,
		mime: 'video/mp4', ext: 'mp4', reusable, cleanup: vi.fn(),
	};
}

describe('remote video range cache', () => {
	let cache: RemoteVideoRangeCache;

	beforeEach(() => {
		vi.useFakeTimers();
		cache = new RemoteVideoRangeCache();
	});

	afterEach(() => {
		cache.clear();
		vi.useRealTimers();
	});

	test('expiry does not unlink a file held by a reader or extend on repeated ranges', async () => {
		const old = video();
		const fresh = video();
		const load = vi.fn().mockResolvedValueOnce(old).mockResolvedValueOnce(fresh);
		const first = await cache.acquire('one', load);
		vi.advanceTimersByTime(9000);
		const second = await cache.acquire('one', load);
		first.cleanup();
		first.cleanup();
		vi.advanceTimersByTime(1000);
		expect(old.cleanup).not.toHaveBeenCalled();
		const next = await cache.acquire('one', load);
		expect(load).toHaveBeenCalledTimes(2);
		second.cleanup();
		second.cleanup();
		expect(old.cleanup).toHaveBeenCalledTimes(1);
		next.cleanup();
		expect(fresh.cleanup).not.toHaveBeenCalled();
		cache.clear();
		expect(fresh.cleanup).toHaveBeenCalledTimes(1);
	});

	test('does not share restricted bytes, even with readers already waiting on a download', async () => {
		const first = { ...video(1024, false), path: 'first' };
		const second = { ...video(2048, false), path: 'second' };
		const load = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
		const pendingA = cache.acquire('key', load);
		const pendingB = cache.acquire('key', load);
		const a = await pendingA;
		expect(a.path).toBe('first');
		a.cleanup();
		a.cleanup();
		expect(first.cleanup).toHaveBeenCalledTimes(1);
		expect(second.cleanup).not.toHaveBeenCalled();
		const b = await pendingB;
		expect(load).toHaveBeenCalledTimes(2);
		expect(b.path).toBe('second');
		expect(b.size).toBe(2048);
		b.cleanup();
		b.cleanup();
		expect(second.cleanup).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	test('shares an oversized public transfer only while it is pending and releases the last reader', async () => {
		const file = video(64 * 1024 * 1024 + 1);
		const load = vi.fn(async () => file);
		const [a, b] = await Promise.all([cache.acquire('key', load), cache.acquire('key', load)]);
		expect(load).toHaveBeenCalledTimes(1);
		a.cleanup();
		a.cleanup();
		expect(file.cleanup).not.toHaveBeenCalled();
		b.cleanup();
		expect(file.cleanup).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	test('a failed download is shared only until retry, and shutdown releases pending readers safely', async () => {
		const failure = new Error('download failed');
		const load = vi.fn(async () => { throw failure; });
		const results = await Promise.allSettled([cache.acquire('key', load), cache.acquire('key', load)]);
		expect(load).toHaveBeenCalledTimes(1);
		expect(results).toEqual(Array(2).fill({ status: 'rejected', reason: failure }));
		const file = video();
		const pending = cache.acquire('key', async () => file);
		cache.clear();
		const lease = await pending;
		expect(file.cleanup).not.toHaveBeenCalled();
		lease.cleanup();
		expect(file.cleanup).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	test('bounds retained bytes and entries without rejecting playback', async () => {
		const first = video(64 * 1024 * 1024);
		(await cache.acquire('large', async () => first)).cleanup();
		const overflow = video();
		(await cache.acquire('extra', async () => overflow)).cleanup();
		expect(overflow.cleanup).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(10_000);
		expect(first.cleanup).toHaveBeenCalledTimes(1);
		const files = Array.from({ length: 9 }, () => video());
		for (const [i, file] of files.entries()) (await cache.acquire(String(i), async () => file)).cleanup();
		expect(files.filter(file => file.cleanup.mock.calls.length > 0)).toHaveLength(1);
		cache.clear();
		for (const file of files) expect(file.cleanup).toHaveBeenCalledTimes(1);
	});

	test('declines restricted or insufficiently fresh responses', () => {
		for (const policy of ['no-store', 'no-cache', 'private', 'public, NO-STORE', 'max-age=0', 'max-age=10', 's-maxage=2']) {
			expect(canRetainVideo({ 'cache-control': policy })).toBe(false);
		}
		expect(canRetainVideo({ 'cache-control': 'public, max-age=60', age: '59' })).toBe(false);
		expect(canRetainVideo({ 'cache-control': 'public, max-age=31536000, immutable' })).toBe(true);
		expect(canRetainVideo({ 'set-cookie': ['test'] })).toBe(false);
		expect(canRetainVideo({})).toBe(true);
	});
});
