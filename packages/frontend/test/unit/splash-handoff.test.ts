/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	SPLASH_HANDOFF_MAX_WAIT_MS,
	requestSwBootShellWarmup,
	scheduleSplashHandoff,
} from '@@/js/splash-handoff.js';

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
	document.head.innerHTML = '';
	Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
});

describe('scheduleSplashHandoff', () => {
	test('dismisses immediately when awaitBootSettled is false or boot is already settled', () => {
		const onDismissA = vi.fn();
		const onBootSettledA = vi.fn(() => () => {});
		scheduleSplashHandoff({
			awaitBootSettled: false,
			isBootSettled: () => false,
			onBootSettled: onBootSettledA,
			onDismiss: onDismissA,
		});
		expect(onDismissA).toHaveBeenCalledTimes(1);
		expect(onBootSettledA).not.toHaveBeenCalled();

		const onDismissB = vi.fn();
		const onBootSettledB = vi.fn(() => () => {});
		scheduleSplashHandoff({
			awaitBootSettled: true,
			isBootSettled: () => true,
			onBootSettled: onBootSettledB,
			onDismiss: onDismissB,
		});
		expect(onDismissB).toHaveBeenCalledTimes(1);
		expect(onBootSettledB).not.toHaveBeenCalled();
	});

	test('waits for boot settlement plus one animation frame and clears the max-wait timer', () => {
		vi.useFakeTimers();
		const settledRef: { current: (() => void) | null } = { current: null };
		const frameRef: { current: (() => void) | null } = { current: null };
		const detach = vi.fn();
		const onDismiss = vi.fn();

		scheduleSplashHandoff({
			awaitBootSettled: true,
			isBootSettled: () => false,
			onBootSettled: (listener) => {
				settledRef.current = listener;
				return detach;
			},
			onDismiss,
			requestFrame: (cb) => { frameRef.current = cb; },
		});

		expect(onDismiss).not.toHaveBeenCalled();
		settledRef.current?.();
		expect(onDismiss).not.toHaveBeenCalled();
		frameRef.current?.();
		expect(onDismiss).toHaveBeenCalledTimes(1);
		expect(detach).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(SPLASH_HANDOFF_MAX_WAIT_MS * 2);
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});

	test('dismisses at the max-wait cap when boot settlement hangs or animation frame stalls', () => {
		vi.useFakeTimers();
		const settledRef: { current: (() => void) | null } = { current: null };
		const detach = vi.fn();
		const onDismiss = vi.fn();

		scheduleSplashHandoff({
			awaitBootSettled: true,
			isBootSettled: () => false,
			onBootSettled: (listener) => {
				settledRef.current = listener;
				return detach;
			},
			onDismiss,
			requestFrame: () => {},
		});

		settledRef.current?.();
		vi.advanceTimersByTime(SPLASH_HANDOFF_MAX_WAIT_MS - 1);
		expect(onDismiss).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(onDismiss).toHaveBeenCalledTimes(1);
		expect(detach).toHaveBeenCalledTimes(1);

		settledRef.current?.();
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});

	test('skips requestAnimationFrame wait when document is hidden and honors cleanup disposer', () => {
		vi.useFakeTimers();
		Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
		const settledRef: { current: (() => void) | null } = { current: null };
		const onDismiss = vi.fn();

		scheduleSplashHandoff({
			awaitBootSettled: true,
			isBootSettled: () => false,
			onBootSettled: (listener) => {
				settledRef.current = listener;
				return () => {};
			},
			onDismiss,
		});
		settledRef.current?.();
		expect(onDismiss).toHaveBeenCalledTimes(1);

		const onDismissCancelled = vi.fn();
		const detach = vi.fn();
		const cancel = scheduleSplashHandoff({
			awaitBootSettled: true,
			isBootSettled: () => false,
			onBootSettled: () => detach,
			onDismiss: onDismissCancelled,
		});
		cancel();
		vi.advanceTimersByTime(SPLASH_HANDOFF_MAX_WAIT_MS * 2);
		expect(detach).toHaveBeenCalledTimes(1);
		expect(onDismissCancelled).not.toHaveBeenCalled();
	});
});

describe('requestSwBootShellWarmup', () => {
	test('posts warmBootShell only when page was not served from SW shell cache', async () => {
		const postMessage = vi.fn();
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: { controller: { postMessage }, ready: Promise.resolve({ active: { postMessage } }) },
			configurable: true,
		});

		await requestSwBootShellWarmup();
		expect(postMessage).toHaveBeenCalledWith({ msg: 'warmBootShell' });

		postMessage.mockClear();
		const meta = document.createElement('meta');
		meta.name = 'mk-sw-shell';
		meta.content = 'hit';
		document.head.appendChild(meta);
		await requestSwBootShellWarmup();
		expect(postMessage).not.toHaveBeenCalled();
	});
});
