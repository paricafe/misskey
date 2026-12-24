/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { activateWaitingSwBeforeReload } from '@@/js/sw-update.js';
import { initSwOrderListener, resetSwOrderListenerForTests } from '@/runtime/account-ops.js';
import { dismissReloadSuggestion, getReloadSuggested, suggestReload, watchModuleLoadFailures } from '@/runtime/reload-suggest.js';

describe('Pakki runtime module failures', () => {
	const fail = () => window.dispatchEvent(new window.Event('vite:preloadError', { cancelable: true }));
	let stop: (() => void) | null = null;

	afterEach(() => {
		stop?.();
		stop = null;
		dismissReloadSuggestion();
		resetSwOrderListenerForTests();
		delete (window as Window & { __MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__?: unknown }).__MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__;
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

	it('suppresses version banner when cold-boot SW auto-upgrade claims the reload', async () => {
		const listeners: Array<(ev: MessageEvent) => void> = [];
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: {
				addEventListener: (_type: string, fn: (ev: MessageEvent) => void) => listeners.push(fn),
				startMessages: vi.fn(),
			},
			configurable: true,
		});
		const trySpy = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
		(window as Window & { __MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__?: (v: unknown) => boolean }).__MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__ = trySpy;

		initSwOrderListener();
		listeners[0]?.({ data: { type: 'order', order: 'suggestReload', version: '2026.99.0' } } as MessageEvent);
		await new Promise<void>(resolve => window.setTimeout(resolve, 0));
		expect(trySpy).toHaveBeenCalledWith('2026.99.0');
		expect(getReloadSuggested()).toBeNull();

		listeners[0]?.({ data: { type: 'order', order: 'suggestReload', version: '2026.99.0' } } as MessageEvent);
		await vi.waitFor(() => expect(getReloadSuggested()).toBe('version'));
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
});
