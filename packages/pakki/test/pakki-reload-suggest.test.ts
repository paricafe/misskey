/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_CHECK_TIMEOUT_MS } from '@@/js/network.js';
import type { TelemetryIngestPayload } from '@@/js/telemetry/buffer.js';
import { disposeExperienceTelemetry, initExperienceTelemetry } from '@@/js/telemetry/index.js';
import { activateWaitingSwBeforeReload } from '@@/js/sw-update.js';
import { dismissReloadSuggestion, getReloadSuggested, suggestReload, watchModuleLoadFailures } from '@/runtime/reload-suggest.js';

describe('Pakki runtime module failures', () => {
	const fail = () => window.dispatchEvent(new window.Event('vite:preloadError', { cancelable: true }));
	let stop: (() => void) | null = null;

	afterEach(() => {
		stop?.();
		stop = null;
		dismissReloadSuggestion();
		Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
		vi.restoreAllMocks();
	});

	it('checks once per burst, leaves matching builds alone and lets the user skip or retry', async () => {
		const fetch = vi.spyOn(window, 'fetch')
			.mockResolvedValueOnce(Response.json({ version: '1.0.0' }))
			.mockResolvedValue(Response.json({ version: '1.0.1' }));
		stop = watchModuleLoadFailures('1.0.0');
		expect(fetch).not.toHaveBeenCalled();
		expect(fail()).toBe(true);
		fail();
		await new Promise<void>(resolve => window.setTimeout(resolve, 0));
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(getReloadSuggested()).toBeNull();
		fail();
		await vi.waitFor(() => expect(getReloadSuggested()).toBe('version'));
		suggestReload();
		fail();
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(getReloadSuggested()).toBe('version');
		dismissReloadSuggestion();
		suggestReload();
		expect(getReloadSuggested()).toBe('settings');
	});

	it('stops listening and ignores a pending response after unmount', async () => {
		const fetch = vi.spyOn(window, 'fetch').mockResolvedValue(Response.json({ version: '1.0.1' }));
		stop = watchModuleLoadFailures('1.0.0');
		fail();
		stop();
		fail();
		await new Promise<void>(resolve => window.setTimeout(resolve, 0));
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(getReloadSuggested()).toBeNull();
	});

	it('activates waiting SW before reloading on controllerchange or timeout fallback', async () => {
		const waitingPost = vi.fn();
		const swListeners = new Map<string, () => void>();
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: {
				getRegistration: vi.fn(async () => ({ waiting: { postMessage: waitingPost } })),
				addEventListener: (_type: string, fn: () => void) => swListeners.set(_type, fn),
				removeEventListener: (_type: string) => swListeners.delete(_type),
			},
			configurable: true,
		});

		const reloadSpy = vi.fn();
		activateWaitingSwBeforeReload(reloadSpy, 300);
		await vi.waitFor(() => expect(waitingPost).toHaveBeenCalledWith({ msg: 'skipWaiting' }));
		expect(reloadSpy).toHaveBeenCalledTimes(0);
		swListeners.get('controllerchange')?.();
		expect(reloadSpy).toHaveBeenCalledTimes(1);

		vi.useFakeTimers();
		try {
			const fallbackReload = vi.fn();
			activateWaitingSwBeforeReload(fallbackReload, 300);
			await vi.advanceTimersByTimeAsync(0);
			expect(fallbackReload).toHaveBeenCalledTimes(0);
			await vi.advanceTimersByTimeAsync(300);
			expect(fallbackReload).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('reports logical meta telemetry for preload version checks without counting unmount aborts as failures', async () => {
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const capture = async (run: () => Promise<void>) => {
			disposeExperienceTelemetry();
			const beacons: Blob[] = [];
			const sendBeaconSpy = vi.spyOn(navigator, 'sendBeacon').mockImplementation((_url, data) => {
				if (data instanceof Blob) beacons.push(data);
				return true;
			});
			try {
				initExperienceTelemetry({ ui: 'pakki', apiUrl: '/api', version: '1.0.0', sampleRate: 1, isDev: false });
				await run();
				disposeExperienceTelemetry({ flush: true });
				return await Promise.all(beacons.map(async (b) => JSON.parse(await b.text()) as TelemetryIngestPayload));
			} finally {
				disposeExperienceTelemetry();
				sendBeaconSpy.mockRestore();
			}
		};
		const counterMap = (packets: TelemetryIngestPayload[]) =>
			Object.fromEntries(packets.flatMap((p) => p.counters).map((c) => [`${c.name}:${c.scope}`, c.value]));

		const fetchSpy = vi.spyOn(window, 'fetch');

		fetchSpy.mockResolvedValueOnce(Response.json({ version: '1.0.0' }));
		const okPackets = await capture(async () => {
			stop = watchModuleLoadFailures('1.0.0');
			fail();
			await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
			await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
			stop();
			stop = null;
		});
		expect(counterMap(okPackets)['api_total:meta']).toBe(1);
		expect(counterMap(okPackets)['api_failed:meta']).toBeUndefined();
		expect(counterMap(okPackets)['api_retry:meta']).toBeUndefined();

		fetchSpy.mockResolvedValueOnce(new Response('not json', { status: 200 }));
		const invalidPackets = await capture(async () => {
			stop = watchModuleLoadFailures('1.0.0');
			fail();
			await vi.waitFor(() => expect(warnSpy).toHaveBeenCalled());
			stop();
			stop = null;
		});
		expect(counterMap(invalidPackets)['api_total:meta']).toBe(1);
		expect(counterMap(invalidPackets)['api_failed:meta']).toBe(1);
		expect(counterMap(invalidPackets)['api_invalid_json:meta']).toBe(1);

		vi.useFakeTimers();
		try {
			fetchSpy.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
			}));
			const timeoutPackets = await capture(async () => {
				stop = watchModuleLoadFailures('1.0.0');
				fail();
				await vi.advanceTimersByTimeAsync(BOOT_CHECK_TIMEOUT_MS + 10);
				stop();
				stop = null;
			});
			expect(counterMap(timeoutPackets)['api_total:meta']).toBe(1);
			expect(counterMap(timeoutPackets)['api_failed:meta']).toBe(1);
			expect(counterMap(timeoutPackets)['api_timeout:meta']).toBe(1);
		} finally {
			vi.useRealTimers();
		}

		fetchSpy.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
			init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
		}));
		const abortPackets = await capture(async () => {
			stop = watchModuleLoadFailures('1.0.0');
			fail();
			stop();
			stop = null;
			await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
		});
		expect(counterMap(abortPackets)['api_failed:meta']).toBeUndefined();
		expect(counterMap(abortPackets)['api_timeout:meta']).toBeUndefined();

		warnSpy.mockRestore();
	});
});
