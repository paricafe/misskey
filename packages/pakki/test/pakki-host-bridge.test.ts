/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forbidVuePlugin } from '../vite.config.js';
import type { Root } from 'react-dom/client';
import {
	registerPakkiBatch3Routes,
	registerPakkiNotFoundRoute,
} from '@/pages/index.js';
import { PakkiApp } from '@/shell/PakkiApp.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { switchUiMode } from '@/runtime/session.js';
import { PakkiStandaloneProviders } from '@/host/PakkiStandaloneProviders.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import { createStandalonePakkiSettingsBridge } from '@/host/create-settings-bridge.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('pakki zero-Vue host and bridge', () => {
	let mountedRoot: Root | null = null;
	let mountedEl: HTMLElement | null = null;

	afterEach(async () => {
		if (mountedRoot) {
			await act(async () => {
				mountedRoot?.unmount();
			});
			mountedRoot = null;
		}
		mountedEl?.remove();
		mountedEl = null;
		vi.restoreAllMocks();
	});

	it('forbidVuePlugin rejects Vue specifiers and .vue modules', () => {
		const plugin = forbidVuePlugin();
		const resolveId = plugin.resolveId as (source: string) => unknown;
		const load = plugin.load as (id: string) => unknown;

		expect(() => resolveId('vue')).toThrow(/forbidden/i);
		expect(() => resolveId('vue/jsx-runtime')).toThrow(/forbidden/i);
		expect(() => resolveId('@vue/runtime-dom')).toThrow(/forbidden/i);
		expect(() => resolveId('@/ui/pakki.vue')).toThrow(/forbidden/i);
		expect(() => load('/app/src/Foo.vue?vue&type=script')).toThrow(/forbidden/i);

		expect(resolveId('react')).toBeNull();
		expect(load('/app/src/boot.tsx')).toBeNull();
	});

	it('switchUiMode normalizes pakki-standalone and clears Pakki state when switching back to Vue', () => {
		const reloadSpy = vi.fn();
		const originalLocation = window.location;
		Object.defineProperty(window, 'location', {
			configurable: true,
			value: {
				href: 'http://localhost/?ui=pakki-standalone&foo=1',
				pathname: '/',
				search: '?ui=pakki-standalone&foo=1',
				hash: '',
				reload: reloadSpy,
			},
		});
		const replaceSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

		try {
			pakkiStorage.setItem('pakkiBootTheme', '{"bg":"#000"}');
			switchUiMode('pakki-standalone');
			expect(pakkiStorage.getItem('ui')).toBe('pakki');
			expect(replaceSpy).toHaveBeenCalledWith(window.history.state, '', '/?foo=1');
			expect(reloadSpy).toHaveBeenCalledTimes(1);

			switchUiMode('default');
			expect(pakkiStorage.getItem('ui')).toBe('default');
			expect(pakkiStorage.getItem('pakkiBootTheme')).toBeNull();
			expect(reloadSpy).toHaveBeenCalledTimes(2);
		} finally {
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: originalLocation,
			});
		}
	});

	it('createStandalonePakkiBridge updates metadata, title, and timeline filters reactively', () => {
		const bridge = createStandalonePakkiBridge();
		try {
			expect(bridge.getSnapshot().uiMode).toBe('pakki');
			bridge.actions.navigate('/explore', { mode: 'replace' });
			bridge.actions.setPageMetadata?.({ title: 'Explore', needWideArea: true });
			expect(bridge.getSnapshot().pageNeedWideArea).toBe(true);
			expect(window.document.title).toContain('Explore');

			const beforeSensitivity = bridge.getSnapshot().timelineFilter.withSensitive;
			bridge.actions.toggleTimelineFilter('withSensitive');
			expect(bridge.getSnapshot().timelineFilter.withSensitive).toBe(!beforeSensitivity);
		} finally {
			bridge.dispose();
		}
	});

	it('createStandalonePakkiSettingsBridge enforces Pakki locked prefs and search index filtering', () => {
		const handle = createStandalonePakkiSettingsBridge();
		try {
			expect(handle.bridge.prefs.isLocked('instanceTicker')).toBe(true);
			handle.bridge.prefs.commit('instanceTicker', 'always');
			expect(handle.bridge.prefs.get('instanceTicker')).toBe('none');

			handle.bridge.prefs.commit('showReactionsCount', false);
			expect(handle.bridge.prefs.get('showReactionsCount')).toBe(false);
		} finally {
			handle.dispose();
		}
	});

	it('mounts PakkiApp with PakkiStandaloneProviders and renders unknown route cleanly with 0 Vue', async () => {
		const disposers = [
			registerPakkiBatch3Routes({ isSignedIn: () => false }),
			registerPakkiNotFoundRoute(),
		];
		const bridge = createStandalonePakkiBridge();
		bridge.actions.navigate('/__pakki_missing_test_route__', { mode: 'replace' });

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		mountedEl = el;
		const root = createRoot(el);
		mountedRoot = root;

		try {
			await act(async () => {
				root.render(createElement(PakkiApp, {
					bridge,
					renderRouteProviders: (children) => createElement(PakkiStandaloneProviders, null, children),
				}));
			});
			await act(async () => {
				await Promise.resolve();
			});
			expect(el.querySelector('[data-pakki-page="not-found"]')).not.toBeNull();
		} finally {
			bridge.dispose();
			for (const dispose of disposers) dispose();
		}
	});
});
