/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountWithToken } from '@/runtime/session.js';
import { armPakkiBootGate, cancelPakkiWarmupGroup, disposePakkiWarmup, markPakkiBootSettled } from '@/core/pakki-warmup.js';
import { resetPakkiRegistrySyncForTest, startPakkiRegistrySync } from '@/host/registry-sync.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import { setAccount } from '@/runtime/session.js';

const scopes = [['client', 'pakki', 'timeline'], ['client', 'pakki', 'navigation'], ['client', 'preferences', 'sync']];
const account = (id: string) => ({ id, username: id, token: 'token-' + id }) as AccountWithToken;
const bulk = 'i/registry/get-all-bulk';
const single = 'i/registry/get-all';

describe('Pakki registry reads', () => {
	const reconciled = vi.fn();
	const stops: (() => void)[] = [];

	function start() {
		for (const scope of scopes) {
			stops.push(startPakkiRegistrySync(scope, () => true, ({ id }) => ({
				reconcile: async record => { reconciled(id, scope, record); },
				dispose: () => {},
			})));
		}
	}

	function reads() {
		return vi.mocked(window.fetch).mock.calls.map(([url, init]) => ({
			endpoint: String(url).split('/api/').at(-1),
			params: JSON.parse(String(init?.body)),
			priority: init?.priority,
		}));
	}

	beforeEach(() => {
		vi.useFakeTimers();
		disposePakkiWarmup();
		resetPakkiRegistrySyncForTest();
		window.localStorage.clear();
		setAccount(null);
		setAccount(account('a'));
		reconciled.mockClear();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(window, 'fetch').mockImplementation(async url => Response.json(String(url).endsWith(bulk) ? [{ n: 1 }, { n: 2 }, { n: 3 }] : { n: 4 }));
	});

	afterEach(() => {
		for (const stop of stops.splice(0)) stop();
		disposePakkiWarmup();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('combines boot reads after the gate and reconnects, keeping scope events isolated', async () => {
		armPakkiBootGate(3000);
		start();
		emitGlobalEvent('mainStreamConnected');
		await vi.advanceTimersByTimeAsync(150);
		expect(reads()).toEqual([]);
		markPakkiBootSettled();
		await vi.advanceTimersByTimeAsync(500);
		expect(reads()).toEqual([{ endpoint: bulk, params: { i: 'token-a', scopes }, priority: 'low' }]);
		expect(reconciled.mock.calls).toEqual(scopes.map((scope, i) => ['a', scope, { n: i + 1 }]));
		emitGlobalEvent('mainStreamConnected');
		await vi.advanceTimersByTimeAsync(20);
		emitGlobalEvent('registryUpdated', { scope: scopes[1], key: 'n', value: 4 });
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, bulk, single]);
		expect(reads()[2]?.params).toEqual({ scope: scopes[1], i: 'token-a' });
		expect(reconciled).toHaveBeenLastCalledWith('a', scopes[1], { n: 4 });
	});

	it('retries only the failed scope and never reconciles a failed read as an empty record', async () => {
		vi.mocked(window.fetch).mockResolvedValueOnce(Response.json([{ n: 1 }, null, {}]));
		start();
		await vi.advanceTimersByTimeAsync(500);
		expect(reconciled.mock.calls).toEqual([['a', scopes[0], { n: 1 }], ['a', scopes[2], {}]]);
		await vi.advanceTimersByTimeAsync(600);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, single]);
		expect(reconciled).toHaveBeenLastCalledWith('a', scopes[1], { n: 4 });
	});

	it('ignores stale values for one changed scope without discarding its siblings', async () => {
		const first = Promise.withResolvers<Response>();
		vi.mocked(window.fetch).mockReturnValueOnce(first.promise);
		start();
		await vi.advanceTimersByTimeAsync(20);
		emitGlobalEvent('registryUpdated', { scope: scopes[0], key: 'n', value: 4 });
		first.resolve(Response.json([{ n: 1 }, { n: 2 }, { n: 3 }]));
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, single]);
		expect(reconciled.mock.calls).toEqual([['a', scopes[1], { n: 2 }], ['a', scopes[2], { n: 3 }], ['a', scopes[0], { n: 4 }]]);
	});

	it('aborts a shared boot read and reschedules all scopes when warmup is interrupted', async () => {
		vi.mocked(window.fetch).mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
			init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
		}));
		armPakkiBootGate(3000);
		start();
		markPakkiBootSettled();
		await vi.advanceTimersByTimeAsync(500);
		cancelPakkiWarmupGroup('boot:registry');
		await vi.advanceTimersByTimeAsync(500);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, bulk]);
		expect(reconciled).toHaveBeenCalledTimes(3);
	});

	it('never applies an in-flight response after switching accounts', async () => {
		const first = Promise.withResolvers<Response>();
		vi.mocked(window.fetch).mockReturnValueOnce(first.promise);
		start();
		await vi.advanceTimersByTimeAsync(20);
		setAccount(account('b'));
		first.resolve(Response.json([{ old: true }, { old: true }, { old: true }]));
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.params.i)).toEqual(['token-a', 'token-b']);
		expect(reconciled.mock.calls).toEqual(scopes.map((scope, i) => ['b', scope, { n: i + 1 }]));
	});

	it('does not fall back on an unrelated 404', async () => {
		vi.mocked(window.fetch).mockResolvedValueOnce(Response.json({ error: { code: 'NO_SUCH_KEY' } }, { status: 404 }));
		start();
		await vi.advanceTimersByTimeAsync(2200);
		expect(reads().map(read => read.endpoint)).toEqual([bulk]);
		expect(reconciled).not.toHaveBeenCalled();
	});

	it('keeps the existing backoff and retries all scopes together after a rate limit', async () => {
		vi.mocked(window.fetch).mockResolvedValueOnce(Response.json({ error: { code: 'RATE_LIMIT_EXCEEDED' } }, { status: 429 }));
		start();
		await vi.advanceTimersByTimeAsync(900);
		expect(reads().map(read => read.endpoint)).toEqual([bulk]);
		await vi.advanceTimersByTimeAsync(200);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, bulk]);
		expect(reconciled).toHaveBeenCalledTimes(3);
	});

	it('falls back on older servers once and keeps reading individual scopes', async () => {
		vi.mocked(window.fetch).mockResolvedValueOnce(Response.json({ error: { code: 'UNKNOWN_API_ENDPOINT' } }, { status: 404 }));
		start();
		await vi.advanceTimersByTimeAsync(20);
		emitGlobalEvent('mainStreamConnected');
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, single, single, single, single, single, single]);
		expect(reconciled).toHaveBeenCalledTimes(6);
	});

	it('coalesces sibling scopes into one bulk read when a slow reconcile overlaps reconnect and throttles passive visibility wakes', async () => {
		const releaseSlowReconcile = Promise.withResolvers<void>();
		let slowFirst = true;
		for (const scope of scopes) {
			stops.push(startPakkiRegistrySync(scope, () => true, ({ id }) => ({
				reconcile: async record => {
					reconciled(id, scope, record);
					if (scope[2] === 'timeline' && slowFirst) {
						slowFirst = false;
						await releaseSlowReconcile.promise;
					}
				},
				dispose: () => {},
			})));
		}

		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.endpoint)).toEqual([bulk]);

		emitGlobalEvent('mainStreamConnected');
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.endpoint)).toEqual([bulk]);

		releaseSlowReconcile.resolve();
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, bulk]);

		Object.defineProperty(window.document, 'hidden', { value: false, configurable: true });
		window.document.dispatchEvent(new window.Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, bulk]);

		await vi.advanceTimersByTimeAsync(15_100);
		window.document.dispatchEvent(new window.Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().map(read => read.endpoint)).toEqual([bulk, bulk, bulk]);

		emitGlobalEvent('registryUpdated', { scope: scopes[0], key: 'n', value: 5 });
		await vi.advanceTimersByTimeAsync(20);
		vi.mocked(window.fetch).mockResolvedValueOnce(Response.json({ error: { code: 'RATE_LIMIT_EXCEEDED' } }, { status: 429 }));
		emitGlobalEvent('registryUpdated', { scope: scopes[0], key: 'n', value: 6 });
		await vi.advanceTimersByTimeAsync(1_100);
		const countAfterRetry = reads().length;
		await vi.advanceTimersByTimeAsync(15_100);
		window.document.dispatchEvent(new window.Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(20);
		expect(reads().length).toBeGreaterThan(countAfterRetry);
	});
});
