/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forbidVuePlugin, getPakkiViteConfig } from '../vite.config.js';
import type { Root } from 'react-dom/client';
import {
	registerPakkiBatch3Routes,
	registerPakkiNotFoundRoute,
} from '@/pages/index.js';
import { PakkiApp } from '@/shell/PakkiApp.js';
import { invalidatePakkiTimelineCache, subscribePakkiTimelineCacheInvalidation } from '@/core/entity-store.js';
import { pakkiApi } from '@/runtime/api.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { onPageExit } from '@/runtime/page-exit.js';
import { getAccount, registerUiSwitchHistoryRewind, setAccount, switchUiMode } from '@/runtime/session.js';
import type { AccountWithToken } from '@/runtime/session.js';
import { PakkiStandaloneProviders } from '@/host/PakkiStandaloneProviders.js';
import { usePakkiNoteContext } from '@/note/note-context.js';
import type { PakkiNoteContextValue } from '@/note/note-context.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import { buildAdminSearchIndex, buildSettingsSearchIndex } from '@/host/search-indexes.js';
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

	it('shares only pending preview requests with the same URL and language and clears failures', async () => {
		let fetchPreview!: NonNullable<PakkiNoteContextValue['fetchUrlPreview']>;

		function Probe() {
			fetchPreview = usePakkiNoteContext()!.fetchUrlPreview!;
			return null;
		}

		mountedEl = window.document.createElement('div');
		mountedRoot = createRoot(mountedEl);
		await act(async () => {
			mountedRoot!.render(createElement(PakkiStandaloneProviders, null, createElement(Probe)));
		});
		const pending = Promise.withResolvers<Response>();
		const fetch = vi.spyOn(window, 'fetch').mockReturnValueOnce(pending.promise)
			.mockImplementation(async () => Response.json({ title: 'other' }));
		const url = 'https://example.com/preview?a=1&b=2';
		const first = fetchPreview(url, 'ja-JP');
		const second = fetchPreview(url, 'ja-JP');
		expect(fetch).toHaveBeenCalledExactlyOnceWith(`/url?url=${encodeURIComponent(url)}&lang=ja-JP`);
		await fetchPreview(url, 'en-US');
		await fetchPreview('https://example.com/next', 'ja-JP');
		expect(fetch).toHaveBeenCalledTimes(3);
		pending.resolve(Response.json({ title: 'shared' }));
		expect(await Promise.all([first, second])).toEqual([{ title: 'shared' }, { title: 'shared' }]);

		fetch.mockRejectedValueOnce(new Error('offline'));
		expect(await Promise.all([fetchPreview(url, 'ja-JP'), fetchPreview(url, 'ja-JP')])).toEqual([null, null]);
		expect(await fetchPreview(url, 'ja-JP')).toEqual({ title: 'other' });
		expect(fetch).toHaveBeenCalledTimes(5);
	});

	it('routes search results to the Pakki pages that actually contain each option', () => {
		const settings = buildSettingsSearchIndex();
		const pathFor = (term: string) => {
			const item = settings.find(entry => entry.keywords.includes(term));
			return item?.path ?? settings.find(parent => parent.id === item?.parentId)?.path;
		};
		expect(pathFor('reaction')).toBe('/settings/emoji-palette');
		expect(pathFor('word mute')).toBe('/settings/mute-block');
		expect(pathFor('general')).toBe('/settings/preferences');
		expect(pathFor('language')).toBe('/settings/other');
		expect(pathFor('账号信息')).toBe('/settings/other');
		expect(pathFor('export')).toBe('/settings/account-data');
		expect(pathFor('backup')).toBe('/settings/profiles');
		expect(pathFor('custom css')).toBe('/settings/custom-css');
		expect(buildAdminSearchIndex().find(item => item.id === 'moderation-logs')?.path).toBe('/admin/modlog');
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

	it('keeps Pakki mounted until navigation commits and across back-forward cache restores', () => {
		const dispose = vi.fn();
		onPageExit(dispose);
		window.dispatchEvent(new Event('beforeunload'));
		expect(dispose).not.toHaveBeenCalled();
		window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
		window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
		expect(dispose).not.toHaveBeenCalled();
		window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
		window.dispatchEvent(new Event('pagehide'));
		expect(dispose).toHaveBeenCalledTimes(1);
	});

	it('switchUiMode normalizes pakki-standalone, clears Pakki state, and resets history to root', () => {
		const replaceLocSpy = vi.fn();
		const reloadSpy = vi.fn();
		const originalLocation = window.location;
		Object.defineProperty(window, 'location', {
			configurable: true,
			value: {
				href: 'http://localhost/settings/appearance?ui=pakki-standalone&foo=1',
				pathname: '/settings/appearance',
				search: '?ui=pakki-standalone&foo=1',
				hash: '',
				replace: replaceLocSpy,
				reload: reloadSpy,
			},
		});
		const replaceSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

		try {
			pakkiStorage.setItem('pakkiBootTheme', '{"bg":"#000"}');
			switchUiMode('pakki-standalone');
			expect(window.document.getElementById('splash')?.getAttribute('data-ui-switch-splash')).toBe('true');
			expect(pakkiStorage.getItem('ui')).toBe('pakki');
			expect(replaceSpy).toHaveBeenCalledWith(null, '', '/');
			expect(replaceLocSpy).toHaveBeenCalledWith('/');
			expect(reloadSpy).not.toHaveBeenCalled();

			switchUiMode('default');
			expect(pakkiStorage.getItem('ui')).toBe('default');
			expect(pakkiStorage.getItem('pakkiBootTheme')).toBeNull();
			expect(replaceLocSpy).toHaveBeenCalledTimes(2);
			expect(replaceLocSpy).toHaveBeenLastCalledWith('/');
		} finally {
			window.document.getElementById('splash')?.remove();
			window.document.getElementById('ui-switch-splash-style')?.remove();
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: originalLocation,
			});
		}
	});

	it('switchUiMode cancels late rewind navigation after splash timeout expires', () => {
		vi.useFakeTimers();
		const replaceLocSpy = vi.fn();
		const originalLocation = window.location;
		Object.defineProperty(window, 'location', {
			configurable: true,
			value: {
				href: 'http://localhost/settings',
				pathname: '/settings',
				search: '',
				hash: '',
				replace: replaceLocSpy,
				reload: vi.fn(),
			},
		});
		const callbacks: Array<() => void> = [];
		registerUiSwitchHistoryRewind((onReady) => {
			callbacks.push(onReady);
		});
		try {
			switchUiMode('default');
			expect(callbacks).toHaveLength(1);

			vi.advanceTimersByTime(10_100);
			expect(window.document.getElementById('splash')).toBeNull();

			// Late rewind completion must not redirect after timeout cancelled the switch.
			callbacks[0]?.();
			expect(replaceLocSpy).not.toHaveBeenCalled();
		} finally {
			registerUiSwitchHistoryRewind(null);
			window.document.getElementById('splash')?.remove();
			window.document.getElementById('ui-switch-splash-style')?.remove();
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: originalLocation,
			});
			vi.useRealTimers();
		}
	});

	it('invalidates saved timeline cache when timeline-visibility mutations succeed', async () => {
		const invalidated = vi.fn();
		const unsub = subscribePakkiTimelineCacheInvalidation(invalidated);
		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
		try {
			await pakkiApi('mute/create', { userId: 'u-muted' });
			expect(invalidated).toHaveBeenCalledTimes(1);
			await pakkiApi('channels/mute/create', { channelId: 'ch-1' });
			expect(invalidated).toHaveBeenCalledTimes(2);
			// Unrelated profile/settings updates via i/update must NOT invalidate timeline cache.
			await pakkiApi('i/update', { name: 'New Name', description: 'Bio', isCat: true });
			expect(invalidated).toHaveBeenCalledTimes(2);
			// Visibility-affecting i/update payloads DO invalidate timeline cache.
			await pakkiApi('i/update', { mutedWords: [['spoiler']] });
			expect(invalidated).toHaveBeenCalledTimes(3);
			await pakkiApi('i/update', { mutedInstances: ['muted.example'] });
			expect(invalidated).toHaveBeenCalledTimes(4);
			await pakkiApi('i/update', { injectFeaturedNote: false });
			expect(invalidated).toHaveBeenCalledTimes(5);
			invalidatePakkiTimelineCache();
			expect(invalidated).toHaveBeenCalledTimes(6);
		} finally {
			fetchSpy.mockRestore();
			unsub();
		}
	});

	it('updates titles without broadcasting unchanged layout and still publishes width, route and account changes', () => {
		const bridge = createStandalonePakkiBridge();
		const previous = getAccount();
		try {
			bridge.actions.navigate('/explore', { mode: 'replace' });
			bridge.actions.setPageMetadata?.(null);
			const initial = bridge.getSnapshot();
			const initialTitle = window.document.title;
			const listener = vi.fn();
			bridge.subscribe(listener);
			bridge.actions.setPageMetadata?.({ title: 'Search' });
			expect(window.document.title).toContain('Search');
			bridge.actions.setPageMetadata?.({ title: 'Results', subtitle: '12' });
			expect(window.document.title).toContain('Results');
			bridge.actions.setPageMetadata?.(null);
			expect(window.document.title).toBe(initialTitle);
			expect(listener).not.toHaveBeenCalled();
			expect(bridge.getSnapshot()).toBe(initial);

			bridge.actions.setPageMetadata?.({ title: 'Wide', needWideArea: true });
			const wide = bridge.getSnapshot();
			expect(wide.pageNeedWideArea).toBe(true);
			bridge.actions.setPageMetadata?.({ title: 'Wider', needWideArea: true });
			expect(window.document.title).toContain('Wider');
			expect(bridge.getSnapshot()).toBe(wide);
			expect(listener).toHaveBeenCalledTimes(1);
			bridge.actions.setPageMetadata?.(null);
			expect(bridge.getSnapshot().pageNeedWideArea).toBe(false);
			expect(listener).toHaveBeenCalledTimes(2);

			bridge.actions.setPageMetadata?.({ title: 'Wide', needWideArea: true });
			bridge.actions.navigate('/settings', { mode: 'replace' });
			expect(bridge.getSnapshot()).toMatchObject({ fullPath: '/settings', pageNeedWideArea: false });
			setAccount({ id: 'current', username: 'current', token: 'test', policies: {} } as AccountWithToken);
			expect(bridge.getSnapshot().user?.id).toBe('current');
		} finally {
			bridge.dispose();
			setAccount(previous);
		}
	});

	it('createStandalonePakkiBridge keeps nav and timelineTabs references stable across route changes when inputs are unchanged', () => {
		const bridge = createStandalonePakkiBridge();
		try {
			const before = bridge.getSnapshot();
			bridge.actions.navigate('/explore', { mode: 'replace' });
			const afterExplore = bridge.getSnapshot();
			bridge.actions.navigate('/search', { mode: 'replace' });
			const afterSearch = bridge.getSnapshot();

			expect(afterExplore.navPrimary).toBe(before.navPrimary);
			expect(afterExplore.navSecondary).toBe(before.navSecondary);
			expect(afterExplore.navMobileDrawer).toBe(before.navMobileDrawer);
			expect(afterExplore.timelineTabs).toBe(before.timelineTabs);
			expect(afterSearch.navPrimary).toBe(before.navPrimary);
			expect(afterSearch.navSecondary).toBe(before.navSecondary);
			expect(afterSearch.navMobileDrawer).toBe(before.navMobileDrawer);
			expect(afterSearch.timelineTabs).toBe(before.timelineTabs);
		} finally {
			bridge.dispose();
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

	it('renders QR codes with the on-demand encoder for setup and profile sharing', async () => {
		const handle = createStandalonePakkiSettingsBridge();
		try {
			const render = handle.bridge.renderQrCodeSvg;
			expect(await render('otpauth://totp/test')).toContain('<svg');
			expect(await render('https://example.com/users/u1', { size: 600, themeColor: '#86b300' })).toContain('<svg');
		} finally {
			handle.dispose();
		}
	});

	it('runs current and legacy Play scripts and ignores aborted or superseded starts', async () => {
		const bridge = createStandalonePakkiBridge();
		const onError = vi.fn();
		const session = bridge.actions.createAiScriptPlaySession!({ onError });
		const launch = (script: string) => session.start(script, { flashId: 'test', flashUrl: 'https://example.com/play/test' });
		try {
			const cancelled = launch('invalid {');
			session.abort();
			await cancelled;
			expect(session.getSnapshot().root).toBeNull();
			const superseded = launch('invalid {');
			await launch('/// @ 1.0.0\nUi:render([Ui:C:text({ text: "current" })])');
			await superseded;
			expect(session.getSnapshot().root?.children).toMatchObject([{ text: 'current' }]);
			await launch('/// @ 0.19.0\nUi:render([Ui:C:text({ text: "legacy" })])');
			expect(session.getSnapshot().root?.children).toMatchObject([{ text: 'legacy' }]);
			expect(onError).not.toHaveBeenCalled();
		} finally {
			session.abort();
			bridge.dispose();
		}
	});

	it('keeps scratchpad output live when the interpreter is loaded asynchronously', async () => {
		const bridge = createStandalonePakkiBridge();
		const session = bridge.actions.runScratchpadSession!('<: "ready"');
		try {
			await vi.waitFor(() => expect(session.getSnapshot().logs).toContainEqual(
				expect.objectContaining({ type: 'print', text: 'ready' }),
			));
		} finally {
			session.abort();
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

	it('getPakkiViteConfig groups initial static modules into pakki-core to preserve CSS cascade order', async () => {
		const config = await getPakkiViteConfig(true);
		expect(config.build?.cssCodeSplit).toBe(true);

		const output = config.build?.rolldownOptions?.output;
		expect(output && !Array.isArray(output)).toBe(true);
		if (!output || Array.isArray(output)) return;

		const codeSplitting = output.codeSplitting;
		expect(codeSplitting && typeof codeSplitting === 'object' && 'groups' in codeSplitting).toBe(true);
		if (!codeSplitting || typeof codeSplitting !== 'object' || !('groups' in codeSplitting)) return;

		const groups = codeSplitting.groups ?? [];
		const vendorReact = groups.find((g) => g.name === 'vendor-react');
		const vendorMisskey = groups.find((g) => g.name === 'vendor-misskey');
		const pakkiCore = groups.find((g) => g.name === 'pakki-core');

		expect(vendorReact?.priority).toBe(20);
		expect(vendorMisskey?.priority).toBe(15);
		expect(pakkiCore?.priority).toBe(10);
		expect(pakkiCore?.tags).toEqual(['$initial']);
	});
});

describe('pakki multi-account sign-in integrity (Unit 5)', () => {
	it('fetches MeDetailed via /i, enforces autoSet: false, and stores under instance host across bridges', async () => {
		const signinCalls: Array<{ autoSet?: boolean; initialUsername?: string }> = [];
		let nextSigninResult: { id: string; i: string } = { id: 'u-add', i: 'tok-add' };

		vi.resetModules();
		vi.doMock('@/overlays/PakkiAuthDialogs.js', async (importActual) => {
			const actual = await importActual<typeof import('@/overlays/PakkiAuthDialogs.js')>();
			return {
				...actual,
				pakkiOpenSigninDialog: vi.fn(async (opts?: { autoSet?: boolean; initialUsername?: string; onDone?: (res: { id: string; i: string }) => Promise<void> | void }) => {
					signinCalls.push({ autoSet: opts?.autoSet, initialUsername: opts?.initialUsername });
					await opts?.onDone?.(nextSigninResult);
					return nextSigninResult;
				}),
			};
		});
		vi.doMock('@/overlays/PakkiOverlayHost.js', async (importActual) => {
			const actual = await importActual<typeof import('@/overlays/PakkiOverlayHost.js')>();
			return {
				...actual,
				pakkiSuccess: vi.fn(async () => {}),
			};
		});

		const originalLocation = window.location;
		Object.defineProperty(window, 'location', {
			configurable: true,
			writable: true,
			value: {
				origin: originalLocation.origin,
				pathname: '/',
				search: '',
				hash: '',
				assign: () => {},
				reload: () => {},
				href: `${originalLocation.origin}/`,
			},
		});

		const fetchCalls: Array<{ url: string; token?: string }> = [];
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
			const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { i?: string }) : {};
			const token = body.i ?? '';
			fetchCalls.push({ url: String(input), token });
			const profiles: Record<string, Record<string, unknown>> = {
				'tok-add': { id: 'u-add', username: 'alice_real', name: 'Alice', avatarUrl: 'https://example.com/a.png' },
				'tok-sw1': { id: 'u-sw1', username: 'bob_real', name: 'Bob', avatarUrl: 'https://example.com/b.png' },
				'tok-sw2': { id: 'u-sw2', username: 'carol_real', name: 'Carol', avatarUrl: 'https://example.com/c.png' },
			};
			return {
				ok: true,
				status: 200,
				json: async () => profiles[token] ?? { id: 'unknown', username: 'unknown', avatarUrl: null },
			} as unknown as Response;
		});

		try {
			await import('./setup-runtime-i18n.js');
			const { host: instanceHost } = await import('@@/js/config.js');
			const { loadAuthAccountEntries } = await import('@/runtime/session.js');
			const { createStandalonePakkiSettingsBridge } = await import('@/host/create-settings-bridge.js');
			const { createStandalonePakkiBridge } = await import('@/host/create-pakki-bridge.js');

			const settingsHandle = createStandalonePakkiSettingsBridge();
			const pakkiBridge = createStandalonePakkiBridge();
			try {
				nextSigninResult = { id: 'u-add', i: 'tok-add' };
				await settingsHandle.bridge.accounts.addExisting();

				nextSigninResult = { id: 'u-sw1', i: 'tok-sw1' };
				await settingsHandle.bridge.accounts.switchAccount('stale.example.com', 'u-sw1', true, 'bob');

				nextSigninResult = { id: 'u-sw2', i: 'tok-sw2' };
				await pakkiBridge.actions.switchStoredAccount('stale.example.com', 'u-sw2', true, 'carol');

				expect(signinCalls[0]?.autoSet).toBe(false);
				expect(signinCalls[1]).toEqual({ autoSet: false, initialUsername: 'bob' });
				expect(signinCalls[2]).toEqual({ autoSet: false, initialUsername: 'carol' });

				const entries = await loadAuthAccountEntries();
				const added = entries.find((e) => e.id === 'u-add');
				const sw1 = entries.find((e) => e.id === 'u-sw1');
				const sw2 = entries.find((e) => e.id === 'u-sw2');

				expect(added?.host).toBe(instanceHost);
				expect(added?.username).toBe('alice_real');
				expect(added?.user?.avatarUrl).toBe('https://example.com/a.png');

				expect(sw1?.host).toBe(instanceHost);
				expect(sw1?.username).toBe('bob_real');
				expect(sw1?.user?.avatarUrl).toBe('https://example.com/b.png');

				expect(sw2?.host).toBe(instanceHost);
				expect(sw2?.username).toBe('carol_real');
				expect(sw2?.user?.avatarUrl).toBe('https://example.com/c.png');
				expect(fetchCalls.some((c) => c.url.endsWith('/i') && c.token === 'tok-add')).toBe(true);
			} finally {
				settingsHandle.dispose();
				pakkiBridge.dispose();
			}
		} finally {
			fetchSpy.mockRestore();
			vi.doUnmock('@/overlays/PakkiAuthDialogs.js');
			vi.doUnmock('@/overlays/PakkiOverlayHost.js');
			vi.resetModules();
			Object.defineProperty(window, 'location', {
				configurable: true,
				writable: true,
				value: originalLocation,
			});
		}
	});
});

describe('pakki Web Push unregister (Unit 6)', () => {
	it('sends endpoint, auth, and publickey to sw/unregister and returns false when backend fails', async () => {
		const authBytes = new Uint8Array([1, 2, 3, 4]).buffer;
		const p256dhBytes = new Uint8Array([5, 6, 7, 8]).buffer;
		const unsubSpy = vi.fn(async () => true);
		const subscription = {
			endpoint: 'https://push.example/sub-1',
			getKey: vi.fn((name: 'auth' | 'p256dh') => (name === 'auth' ? authBytes : p256dhBytes)),
			unsubscribe: unsubSpy,
		};
		const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
		const originalPushManager = Object.getOwnPropertyDescriptor(window, 'PushManager');
		Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: {
				ready: Promise.resolve({
					pushManager: {
						getSubscription: vi.fn(async () => subscription),
					},
				}),
			},
		});

		let shouldFailUnregister = false;
		const unregisterBodies: Array<Record<string, unknown>> = [];
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
			if (String(input).endsWith('/sw/unregister')) {
				const parsed = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
				unregisterBodies.push(parsed);
				if (shouldFailUnregister) {
					return {
						ok: false,
						status: 500,
						json: async () => ({ error: { code: 'INTERNAL_ERROR', message: 'fail' } }),
					} as unknown as Response;
				}
				return {
					ok: true,
					status: 204,
					json: async () => undefined,
				} as unknown as Response;
			}
			return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
		});

		const handle = createStandalonePakkiSettingsBridge();
		try {
			const okResult = await handle.bridge.pushNotification.unsubscribe();
			expect(okResult).toBe(true);
			expect(unregisterBodies[0]).toMatchObject({
				endpoint: 'https://push.example/sub-1',
				auth: expect.any(String),
				publickey: expect.any(String),
			});
			expect(String(unregisterBodies[0]?.auth).length).toBeGreaterThan(0);
			expect(String(unregisterBodies[0]?.publickey).length).toBeGreaterThan(0);
			expect(unregisterBodies[0]?.auth).not.toBe(unregisterBodies[0]?.publickey);
			expect(unsubSpy).toHaveBeenCalledTimes(1);

			shouldFailUnregister = true;
			const failResult = await handle.bridge.pushNotification.unsubscribe();
			expect(failResult).toBe(false);
		} finally {
			handle.dispose();
			fetchSpy.mockRestore();
			if (originalServiceWorker) Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
			else Reflect.deleteProperty(navigator, 'serviceWorker');
			if (originalPushManager) Object.defineProperty(window, 'PushManager', originalPushManager);
			else Reflect.deleteProperty(window, 'PushManager');
		}
	});

	it('handles missing pushManager safely across pushNotification bridge methods', async () => {
		const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
		const originalPushManager = Object.getOwnPropertyDescriptor(window, 'PushManager');
		Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: {
				ready: Promise.resolve({ pushManager: undefined }),
			},
		});
		const handle = createStandalonePakkiSettingsBridge();
		try {
			expect(await handle.bridge.pushNotification.getStatus()).toEqual({
				supported: false,
				permission: 'unsupported',
				registered: false,
				sendReadMessage: false,
				endpoint: null,
			});
			expect(await handle.bridge.pushNotification.subscribe()).toBe(false);
			expect(await handle.bridge.pushNotification.unsubscribe()).toBe(true);
			expect(await handle.bridge.pushNotification.updateSendReadMessage(true)).toBe(false);
		} finally {
			handle.dispose();
			if (originalServiceWorker) Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
			else Reflect.deleteProperty(navigator, 'serviceWorker');
			if (originalPushManager) Object.defineProperty(window, 'PushManager', originalPushManager);
			else Reflect.deleteProperty(window, 'PushManager');
		}
	});
});

describe('pakki standalone context slice isolation (Unit 3)', () => {
	it('keeps PakkiNoteContext and PakkiMfmContext references stable on unrelated store updates', async () => {
		const { PakkiStandaloneProviders: FreshProviders } = await import('@/host/PakkiStandaloneProviders.js');
		const { usePakkiMfmContext } = await import('@/mfm/mfm-context.js');
		const { usePakkiNoteContext } = await import('@/note/note-context.js');
		const { getPref, commitPref, setStoreVal } = await import('@/runtime/preferences.js');

		const mfmRefs: unknown[] = [];
		const noteRefs: unknown[] = [];

		function Probe() {
			mfmRefs.push(usePakkiMfmContext());
			noteRefs.push(usePakkiNoteContext());
			return createElement('div', null, 'probe');
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		const root = createRoot(el);
		const prevNsfw = getPref('nsfw');
		try {
			await act(async () => {
				root.render(createElement(FreshProviders, null, createElement(Probe)));
			});
			const initialMfmCount = mfmRefs.length;
			const initialNoteCount = noteRefs.length;
			const firstMfm = mfmRefs.at(-1);
			const firstNote = noteRefs.at(-1);
			expect(firstMfm).not.toBeNull();
			expect(firstNote).not.toBeNull();

			await act(async () => {
				setStoreVal('recentlyUsedEmojis', ['🔥']);
			});

			expect(mfmRefs.length).toBe(initialMfmCount);
			expect(noteRefs.length).toBe(initialNoteCount);
			expect(mfmRefs.at(-1)).toBe(firstMfm);
			expect(noteRefs.at(-1)).toBe(firstNote);

			await act(async () => {
				commitPref('nsfw', prevNsfw === 'force' ? 'respect' : 'force');
			});
			expect(noteRefs.at(-1)).not.toBe(firstNote);
			expect(mfmRefs.at(-1)).toBe(firstMfm);
		} finally {
			commitPref('nsfw', prevNsfw);
			await act(async () => {
				root.unmount();
			});
			el.remove();
		}
	});

	it('avoids JSON.stringify on session broadcasts and closes render-to-effect subscription gap', async () => {
		const { PakkiStandaloneProviders: FreshProviders } = await import('@/host/PakkiStandaloneProviders.js');
		const { usePakkiNoteContext } = await import('@/note/note-context.js');
		const { getAccount, patchAccount, setAccount, subscribeSession } = await import('@/runtime/session.js');

		const prevAccount = getAccount();
		const observedMuted: unknown[] = [];
		let mutateDuringRender = true;

		function Probe() {
			const noteCtx = usePakkiNoteContext();
			observedMuted.push(noteCtx?.mutedWords);
			// Simulate a synchronous session change occurring after PakkiStandaloneProviders renders
			// and before commit/subscription runs.
			if (mutateDuringRender) {
				mutateDuringRender = false;
				patchAccount({ mutedWords: [['render-window']] });
			}
			return createElement('div', null, 'probe');
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		const root = createRoot(el);
		const stringifySpy = vi.spyOn(JSON, 'stringify');
		try {
			setAccount({
				id: 'u-slice',
				username: 'slice',
				token: 'tok-slice',
				mutedWords: [['initial']],
				hardMutedWords: [['hard-init']],
				unreadNotificationsCount: 0,
			} as never);

			await act(async () => {
				root.render(createElement(FreshProviders, null, createElement(Probe)));
			});
			// Render-to-commit change must have been caught immediately by useSyncExternalStore.
			expect(observedMuted.at(-1)).toEqual([['render-window']]);

			const countAfterMount = observedMuted.length;
			stringifySpy.mockClear();
			await act(async () => {
				// Unrelated unread counter update must NOT call JSON.stringify on mutedWords or re-render NoteContext.
				patchAccount({ unreadNotificationsCount: 7 });
			});
			expect(stringifySpy.mock.calls.some(([arg]) => Array.isArray(arg))).toBe(false);
			expect(observedMuted.length).toBe(countAfterMount);

			// Equal-content new array reference for mutedWords must NOT trigger NoteContext re-render.
			await act(async () => {
				patchAccount({ mutedWords: [['render-window']] });
			});
			expect(observedMuted.length).toBe(countAfterMount);

			// Actual mutedWords change MUST update NoteContext without JSON.stringify on mutedWords arrays.
			stringifySpy.mockClear();
			await act(async () => {
				patchAccount({ mutedWords: [['render-window'], ['spoiler']] });
			});
			expect(stringifySpy.mock.calls.some(([arg]) => Array.isArray(arg))).toBe(false);
			expect(observedMuted.at(-1)).toEqual([['render-window'], ['spoiler']]);

			// Multi-instance re-entrancy: an earlier session listener flushing a second provider render
			// advances shared version before handleSessionChange runs; existing mounted providers must still be notified.
			await act(async () => {
				root.unmount();
			});
			const { flushSync } = await import('react-dom');
			const el1 = window.document.createElement('div');
			const el2 = window.document.createElement('div');
			window.document.body.appendChild(el1);
			window.document.body.appendChild(el2);
			const root1 = createRoot(el1);
			const root2 = createRoot(el2);
			const reentrantObserved: unknown[] = [];

			function ReentrantProbe() {
				reentrantObserved.push(usePakkiNoteContext()?.mutedWords);
				return createElement('div', null, 'p1');
			}

			let triggerFlush = false;
			const unsubEarly = subscribeSession(() => {
				if (!triggerFlush) return;
				flushSync(() => {
					root2.render(createElement(FreshProviders, null, createElement('div', null, 'second')));
				});
			});
			try {
				await act(async () => {
					root1.render(createElement(FreshProviders, null, createElement(ReentrantProbe)));
				});
				triggerFlush = true;
				await act(async () => {
					patchAccount({ mutedWords: [['reentrant-word']] });
				});
				expect(reentrantObserved.at(-1)).toEqual([['reentrant-word']]);
			} finally {
				triggerFlush = false;
				unsubEarly();
				await act(async () => {
					root1.unmount();
					root2.unmount();
				});
				el1.remove();
				el2.remove();
			}
		} finally {
			stringifySpy.mockRestore();
			setAccount(prevAccount);
			await act(async () => {
				root.unmount();
			});
			el.remove();
		}
	});
});
