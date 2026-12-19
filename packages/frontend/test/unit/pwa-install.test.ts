/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	getPwaInstallState,
	initPwaInstallCapture,
	resetPwaInstallCaptureForTests,
	resolvePwaInstallState,
	subscribePwaInstallState,
	triggerNativePwaInstall,
} from '@@/js/pwa-install.js';
import type { BeforeInstallPromptEvent } from '@@/js/pwa-install.js';

describe('pwa-install detection and capture', () => {
	beforeEach(() => {
		resetPwaInstallCaptureForTests();
	});

	afterEach(() => {
		resetPwaInstallCaptureForTests();
		vi.restoreAllMocks();
	});

	test('hides install button on desktop browsers and already-installed PWAs', () => {
		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
			platform: 'MacIntel',
			maxTouchPoints: 0,
		}).showInstallButton).toBe(false);

		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
			matchMedia: (q) => q === '(display-mode: standalone)',
			hasNativePrompt: true,
		}).showInstallButton).toBe(false);

		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
			standalone: true,
		}).showInstallButton).toBe(false);

		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
			referrer: 'android-app://network.pari.app',
		}).showInstallButton).toBe(false);
	});

	test('detects mobile/tablet environments accurately including iPadOS desktop-UA Safari and in-app webviews', () => {
		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
			hasNativePrompt: true,
		})).toMatchObject({ showInstallButton: true, mode: 'native', hasNativePrompt: true });

		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Gecko/131.0 Firefox/131.0',
			hasNativePrompt: false,
		})).toMatchObject({ showInstallButton: true, mode: 'android-manual' });

		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
		})).toMatchObject({ showInstallButton: true, mode: 'ios-safari', isIos: true, isIpad: false });

		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
			platform: 'MacIntel',
			maxTouchPoints: 5,
		})).toMatchObject({ showInstallButton: true, mode: 'ios-safari', isIos: true, isIpad: true });

		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/131.0.0.0 Mobile/15E148 Safari/604.1',
		})).toMatchObject({ showInstallButton: true, mode: 'ios-other', isIos: true });

		expect(resolvePwaInstallState({
			userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.50',
		})).toMatchObject({ showInstallButton: true, mode: 'in-app-browser', isInAppBrowser: true });
	});

	test('consumes early window.__mkDeferredInstallPrompt and hides after accepted install', async () => {
		Object.defineProperty(window.navigator, 'userAgent', {
			value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
			configurable: true,
		});

		const prompt = vi.fn(async () => {});
		const fakeEvent = Object.assign(new Event('beforeinstallprompt'), {
			platforms: ['web'],
			prompt,
			userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
		}) as BeforeInstallPromptEvent;

		(window as Window & { __mkDeferredInstallPrompt?: BeforeInstallPromptEvent | null }).__mkDeferredInstallPrompt = fakeEvent;

		const updates: string[] = [];
		const unsub = subscribePwaInstallState((state) => {
			updates.push(state.mode);
		});

		initPwaInstallCapture();
		expect(getPwaInstallState()).toMatchObject({ showInstallButton: true, mode: 'native' });

		const outcome = await triggerNativePwaInstall();
		expect(prompt).toHaveBeenCalledOnce();
		expect(outcome).toBe('accepted');
		expect(getPwaInstallState().showInstallButton).toBe(false);
		expect(updates).toContain('desktop-or-installed');
		unsub();
	});
});
