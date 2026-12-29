/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, defineComponent } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AsyncComponentLoader } from 'vue';
import { Nirax } from '@/lib/nirax.js';
import {
	collectResolvedRouteLoaders,
	enqueueResolvedRouteWarmup,
	isExcludedFromFrontendIdleWarmup,
	prefetchResolvedRoute,
	registerAsyncRouteComponentLoader,
} from '@/utility/route-warmup.js';

function createTrackedAsyncPage(loader: AsyncComponentLoader) {
	let cached: Promise<unknown> | null = null;
	const sharedLoader: AsyncComponentLoader = () => (
		cached ??= Promise.resolve(loader()).catch((err) => {
			cached = null;
			throw err;
		})
	) as ReturnType<AsyncComponentLoader>;
	const comp = defineAsyncComponent({ loader: sharedLoader });
	registerAsyncRouteComponentLoader(comp as object, () => sharedLoader());
	return comp;
}

describe('Classic Vue route warmup & intent prefetch', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
		Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('collects parent and child async route loaders, excludes heavy routes from idle warmup, and deduplicates intent prefetch', async () => {
		const settingsShellLoader = vi.fn(async () => defineComponent({ name: 'SettingsShell', render: () => null }));
		const settingsPrefLoader = vi.fn(async () => defineComponent({ name: 'SettingsPref', render: () => null }));
		const gameLoader = vi.fn(async () => defineComponent({ name: 'PariDash', render: () => null }));

		const routes = [
			{
				path: '/',
				component: createTrackedAsyncPage(async () => defineComponent({ render: () => null })),
			},
			{
				path: '/settings',
				component: createTrackedAsyncPage(settingsShellLoader),
				children: [
					{
						path: '/preferences',
						component: createTrackedAsyncPage(settingsPrefLoader),
					},
				],
			},
			{
				path: '/pari-dash',
				component: createTrackedAsyncPage(gameLoader),
			},
		];

		const router = new Nirax(routes, '/', true, createTrackedAsyncPage(async () => defineComponent({ render: () => null })));
		const resolvedSettings = router.resolve('/settings/preferences');
		const loaders = collectResolvedRouteLoaders(resolvedSettings);
		expect(loaders).toHaveLength(2);

		expect(isExcludedFromFrontendIdleWarmup('/pari-dash')).toBe(true);
		expect(isExcludedFromFrontendIdleWarmup('/settings/preferences')).toBe(false);

		enqueueResolvedRouteWarmup('/pari-dash', router.resolve('/pari-dash'), 1);
		enqueueResolvedRouteWarmup('/settings/preferences', resolvedSettings, 1);

		await vi.advanceTimersByTimeAsync(2200);
		expect(settingsShellLoader).toHaveBeenCalledTimes(1);
		expect(settingsPrefLoader).toHaveBeenCalledTimes(1);
		expect(gameLoader).toHaveBeenCalledTimes(0);

		prefetchResolvedRoute(router.resolve('/pari-dash'));
		await Promise.resolve();
		expect(gameLoader).toHaveBeenCalledTimes(1);

		prefetchResolvedRoute(router.resolve('/pari-dash'));
		await Promise.resolve();
		expect(gameLoader).toHaveBeenCalledTimes(1);
	});

	it('tracks isLoaded transitions across success and failure for route loaders', async () => {
		let shouldFail = true;
		let isResolved = false;
		let cached: Promise<unknown> | null = null;
		const failingLoader: AsyncComponentLoader = () => (
			cached ??= Promise.resolve().then(async () => {
				if (shouldFail) throw new Error('chunk fail');
				return defineComponent({ name: 'Recovered', render: () => null });
			}).then((mod) => {
				isResolved = true;
				return mod;
			}).catch((err) => {
				cached = null;
				isResolved = false;
				throw err;
			})
		) as ReturnType<AsyncComponentLoader>;
		const comp = defineAsyncComponent({ loader: failingLoader });
		registerAsyncRouteComponentLoader(comp as object, () => failingLoader(), () => isResolved);
		const router = new Nirax([{ path: '/lazy', component: comp }], '/lazy', true, comp);
		const [entry] = collectResolvedRouteLoaders(router.resolve('/lazy'));
		expect(entry?.isLoaded?.()).toBe(false);
		await expect(entry!.loader()).rejects.toThrow('chunk fail');
		expect(entry?.isLoaded?.()).toBe(false);
		shouldFail = false;
		await entry!.loader();
		expect(entry?.isLoaded?.()).toBe(true);
	});
});
