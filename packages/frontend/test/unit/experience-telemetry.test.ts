/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	disposeExperienceTelemetry,
	initExperienceTelemetry,
	markActionInteraction,
	markBootPhase,
	normalizeEndpointGroup,
	normalizeRouteGroup,
	recordApiDedupSaved,
	recordApiResponseParseFailure,
	recordApiTelemetry,
	recordPwaHandoffTelemetry,
	TelemetryBuffer,
} from '@@/js/telemetry/index.js';
import { InpTracker, startCrashAndMediaErrorCollector } from '@@/js/telemetry/collectors.js';
import { classifyMediaUrl, detectHardwareProfile } from '@@/js/telemetry/protocol.js';

describe('frontend-shared experience telemetry', () => {
	afterEach(() => {
		disposeExperienceTelemetry();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test('normalizes route paths and API endpoints into bounded whitelists', () => {
		expect(normalizeRouteGroup('/')).toBe('timeline:home');
		expect(normalizeRouteGroup('/notes/9x8a7b6c?tab=reactions')).toBe('note:detail');
		expect(normalizeRouteGroup('/@alice/following')).toBe('user:profile');
		expect(normalizeRouteGroup('/chat/room/abc123')).toBe('chat:conversation');
		expect(normalizeRouteGroup('/my/notifications')).toBe('notifications');
		expect(normalizeRouteGroup('/admin/telemetry')).toBe('admin');
		expect(normalizeRouteGroup('/some/unknown/secret/page')).toBe('other');

		expect(normalizeEndpointGroup('notes/timeline')).toBe('notes/timeline');
		expect(normalizeEndpointGroup('/api/notes/show?noteId=123')).toBe('notes/show');
		expect(normalizeEndpointGroup('chat/messages/room-timeline')).toBe('chat/*');
		expect(normalizeEndpointGroup('drive/files/create')).toBe('drive/*');
		expect(normalizeEndpointGroup('admin/meta')).toBe('admin/*');
		expect(normalizeEndpointGroup('federation/instances')).toBe('other');
	});

	test('aggregates histograms and splits large batches at 32 items', () => {
		const buf = new TelemetryBuffer();
		buf.recordHistogram('api_latency_ms', 'notes/timeline', 45);
		buf.recordHistogram('api_latency_ms', 'notes/timeline', 180);
		buf.recordHistogram('api_latency_ms', 'notes/timeline', 220);
		buf.recordCounter('api_total', 'notes/timeline', 3);

		const payloads = buf.drainPayloads({
			client: 'pakki-pwa-mobile',
			version: '2026.12.0-pari.53',
			platform: 'mobile-webkit',
			netClass: 'medium',
		});

		expect(payloads).toHaveLength(1);
		expect(payloads[0].histograms[0]).toEqual({
			name: 'api_latency_ms',
			scope: 'notes/timeline',
			bins: { '50': 1, '200': 1, '300': 1 },
			sum: 445,
			count: 3,
			max: 220,
		});
		expect(payloads[0].counters[0]).toEqual({
			name: 'api_total',
			scope: 'notes/timeline',
			value: 3,
		});
		expect(buf.isEmpty).toBe(true);
	});

	test('flushes via sendBeacon on pagehide and respects sampleRate=0', () => {
		const listeners = new Map<string, Set<() => void>>();
		const sendBeacon = vi.fn((_url: string, _data?: BodyInit | null) => true);
		const fakeDocument = {
			visibilityState: 'visible',
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		const fakeWindow = {
			location: { pathname: '/notes/123', origin: 'https://example.test' },
			document: fakeDocument,
			setTimeout: globalThis.setTimeout.bind(globalThis),
			clearTimeout: globalThis.clearTimeout.bind(globalThis),
			setInterval: globalThis.setInterval.bind(globalThis),
			clearInterval: globalThis.clearInterval.bind(globalThis),
			addEventListener: (ev: string, fn: () => void) => {
				let set = listeners.get(ev);
				if (!set) { set = new Set(); listeners.set(ev, set); }
				set.add(fn);
			},
			removeEventListener: (ev: string, fn: () => void) => {
				listeners.get(ev)?.delete(fn);
			},
			dispatchEvent: (ev: { type: string }) => {
				for (const fn of listeners.get(ev.type) ?? []) fn();
				return true;
			},
		};
		vi.stubGlobal('window', fakeWindow);
		vi.stubGlobal('document', fakeDocument);
		vi.stubGlobal('navigator', {
			sendBeacon,
			userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0',
			hardwareConcurrency: 10,
			deviceMemory: 8,
		});

		expect(detectHardwareProfile()).toEqual({
			os: 'macos',
			browser: 'chrome',
			cpuTier: '>8',
			memTier: '>=8g',
		});

		initExperienceTelemetry({
			ui: 'pakki',
			version: '2026.12.0-pari.53',
			apiUrl: 'https://example.test/api',
			sampleRate: 1.0,
			isDev: false,
			getRoutePath: () => '/notes/123',
		});

		markBootPhase('start');
		markActionInteraction('react');
		recordApiTelemetry({ endpoint: 'notes/timeline', durationMs: 140, status: 200 });
		recordApiDedupSaved('notes/timeline');

		fakeWindow.dispatchEvent({ type: 'pagehide' });
		expect(sendBeacon).toHaveBeenCalledTimes(1);
		expect(sendBeacon.mock.calls[0][0]).toBe('https://example.test/api/telemetry/ingest');

		disposeExperienceTelemetry();
		sendBeacon.mockClear();

		initExperienceTelemetry({
			ui: 'classic',
			version: '2026.12.0-pari.53',
			apiUrl: 'https://example.test/api',
			sampleRate: 0,
			isDev: false,
		});
		recordApiTelemetry({ endpoint: 'notes/timeline', durationMs: 100, status: 200 });
		fakeWindow.dispatchEvent({ type: 'pagehide' });
		expect(sendBeacon).not.toHaveBeenCalled();
	});

	test('records mutually exclusive api_failed and persists PWA handoff across reload via sessionStorage', async () => {
		const listeners = new Map<string, Set<() => void>>();
		const sessionData = new Map<string, string>();
		const sentBodies: string[] = [];
		const sendBeacon = vi.fn((_url: string, data?: BodyInit | null) => {
			if (data instanceof Blob) {
				void data.text().then((txt) => sentBodies.push(txt));
			}
			return true;
		});
		const fakeDocument = {
			visibilityState: 'visible',
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		const fakeWindow = {
			location: { pathname: '/', origin: 'https://example.test' },
			document: fakeDocument,
			sessionStorage: {
				getItem: (k: string) => sessionData.get(k) ?? null,
				setItem: (k: string, v: string) => { sessionData.set(k, v); },
				removeItem: (k: string) => { sessionData.delete(k); },
			},
			setTimeout: globalThis.setTimeout.bind(globalThis),
			clearTimeout: globalThis.clearTimeout.bind(globalThis),
			setInterval: globalThis.setInterval.bind(globalThis),
			clearInterval: globalThis.clearInterval.bind(globalThis),
			addEventListener: (ev: string, fn: () => void) => {
				let set = listeners.get(ev);
				if (!set) { set = new Set(); listeners.set(ev, set); }
				set.add(fn);
			},
			removeEventListener: (ev: string, fn: () => void) => {
				listeners.get(ev)?.delete(fn);
			},
			dispatchEvent: (ev: { type: string }) => {
				for (const fn of listeners.get(ev.type) ?? []) fn();
				return true;
			},
		};
		vi.stubGlobal('window', fakeWindow);
		vi.stubGlobal('document', fakeDocument);
		vi.stubGlobal('navigator', {
			sendBeacon,
			userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0',
			hardwareConcurrency: 10,
			deviceMemory: 8,
		});

		expect(detectHardwareProfile()).toEqual({
			os: 'macos',
			browser: 'chrome',
			cpuTier: '>8',
			memTier: '>=8g',
		});

		// Persist successful PWA handoff before reload
		recordPwaHandoffTelemetry(true, 320, { persistForReload: true });
		expect(sessionData.size).toBe(1);

		// Reloaded session initializes telemetry and consumes persisted handoff once
		initExperienceTelemetry({
			ui: 'pakki',
			version: '2026.12.0-pari.53',
			apiUrl: 'https://example.test/api',
			sampleRate: 1.0,
			isDev: false,
			getRoutePath: () => '/',
		});
		expect(sessionData.size).toBe(0);

		// 502 HTML: status=502 + invalid_json must count api_failed only ONCE
		recordApiTelemetry({ endpoint: 'notes/timeline', durationMs: 250, status: 502 });
		recordApiResponseParseFailure('notes/timeline', 502, 'invalid_json');
		// Network TypeError without HTTP status must count api_failed ONCE
		recordApiTelemetry({ endpoint: 'notes/show', durationMs: 120, networkError: true, failed: true });
		// 200 OK body read timeout must count api_failed ONCE
		recordApiTelemetry({ endpoint: 'users/show', durationMs: 80, status: 200 });
		recordApiResponseParseFailure('users/show', 200, 'timeout');

		fakeWindow.dispatchEvent({ type: 'pagehide' });
		await new Promise((r) => setTimeout(r, 10));
		expect(sentBodies).toHaveLength(1);
		const payload = JSON.parse(sentBodies[0]);
		const getCnt = (name: string, scope: string) =>
			payload.counters.find((c: any) => c.name === name && c.scope === scope)?.value ?? 0;

		expect(payload.ctx.client).toBe('pakki-web-pc');
		expect(getCnt('env_os', 'macos')).toBe(1);
		expect(getCnt('env_browser', 'chrome')).toBe(1);
		expect(getCnt('env_cpu_tier', '>8')).toBe(1);
		expect(getCnt('env_mem_tier', '>=8g')).toBe(1);
		expect(getCnt('pwa_handoff_ok', 'global')).toBe(1);
		expect(getCnt('api_failed', 'notes/timeline')).toBe(1);
		expect(getCnt('api_err_5xx', 'notes/timeline')).toBe(1);
		expect(getCnt('api_invalid_json', 'notes/timeline')).toBe(1);
		expect(getCnt('api_failed', 'notes/show')).toBe(1);
		expect(getCnt('api_failed', 'users/show')).toBe(1);
		expect(getCnt('api_timeout', 'users/show')).toBe(1);
	});

	test('InpTracker preserves slow interactions across 200+ fast interactions for accurate P98', () => {
		const tracker = new InpTracker();
		// 10 slow interactions at 400ms followed by 200 fast interactions at 24ms
		for (let i = 1; i <= 10; i++) {
			tracker.recordInteraction(i, 400, 'timeline:home');
		}
		for (let i = 11; i <= 210; i++) {
			tracker.recordInteraction(i, 24, 'timeline:home');
		}
		const result = tracker.finalizeAndReset();
		expect(result).toEqual({ duration: 400, route: 'timeline:home' });
	});

	test('flushes buffered Pakki telemetry when onPageExit disposes before telemetry pagehide listener runs', async () => {
		const listeners = new Map<string, Set<() => void>>();
		const sentBodies: string[] = [];
		const sendBeacon = vi.fn((_url: string, data?: BodyInit | null) => {
			if (data instanceof Blob) {
				void data.text().then((txt) => sentBodies.push(txt));
			}
			return true;
		});
		const fakeDocument = {
			visibilityState: 'visible',
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		const fakeWindow = {
			location: { pathname: '/', origin: 'https://example.test' },
			document: fakeDocument,
			setTimeout: globalThis.setTimeout.bind(globalThis),
			clearTimeout: globalThis.clearTimeout.bind(globalThis),
			setInterval: globalThis.setInterval.bind(globalThis),
			clearInterval: globalThis.clearInterval.bind(globalThis),
			addEventListener: (ev: string, fn: () => void) => {
				let set = listeners.get(ev);
				if (!set) { set = new Set(); listeners.set(ev, set); }
				set.add(fn);
			},
			removeEventListener: (ev: string, fn: () => void) => {
				listeners.get(ev)?.delete(fn);
			},
			dispatchEvent: (ev: { type: string }) => {
				for (const fn of [...(listeners.get(ev.type) ?? [])]) fn();
				return true;
			},
		};
		vi.stubGlobal('window', fakeWindow);
		vi.stubGlobal('document', fakeDocument);
		vi.stubGlobal('navigator', {
			sendBeacon,
			userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0',
		});

		// Simulate Pakki boot.tsx registering onPageExit BEFORE idle initExperienceTelemetry
		fakeWindow.addEventListener('pagehide', () => {
			disposeExperienceTelemetry({ flush: true });
		});

		initExperienceTelemetry({
			ui: 'pakki',
			version: '2026.12.0-pari.55',
			apiUrl: 'https://example.test/api',
			sampleRate: 1.0,
			isDev: false,
			getRoutePath: () => '/',
		});
		recordApiTelemetry({ endpoint: 'notes/timeline', durationMs: 120, status: 200 });

		fakeWindow.dispatchEvent({ type: 'pagehide' });
		await new Promise((r) => setTimeout(r, 10));
		expect(sendBeacon).toHaveBeenCalledTimes(1);
		const payload = JSON.parse(sentBodies[0]);
		expect(payload.ctx.client).toBe('pakki-web-pc');
		expect(payload.counters.some((c: any) => c.name === 'api_total' && c.scope === 'notes/timeline')).toBe(true);
	});

	test('classifies external CDN drive media only for media elements and filters benign ResizeObserver/Script error noise', () => {
		expect(classifyMediaUrl('https://cdn.pari.example/media/abc.webp', { isMediaElement: true, pageOrigin: 'https://pari.cafe' })).toBe('drive');
		expect(classifyMediaUrl('https://cdn.pari.example/scripts/app.js', { isMediaElement: false, pageOrigin: 'https://pari.cafe' })).toBeNull();
		expect(classifyMediaUrl('https://pari.cafe/proxy/image.webp?url=https://remote.example/a.png', { isMediaElement: true, pageOrigin: 'https://pari.cafe' })).toBe('proxy');
		expect(classifyMediaUrl('https://cdn.pari.example/emoji/cat.webp', { isMediaElement: true, pageOrigin: 'https://pari.cafe' })).toBe('emoji');
		expect(classifyMediaUrl('blob:https://pari.cafe/123', { isMediaElement: true, pageOrigin: 'https://pari.cafe' })).toBeNull();

		const listeners = new Map<string, Set<(ev: any) => void>>();
		const fakeWindow = {
			addEventListener: (ev: string, fn: (e: any) => void) => {
				let set = listeners.get(ev);
				if (!set) { set = new Set(); listeners.set(ev, set); }
				set.add(fn);
			},
			removeEventListener: (ev: string, fn: (e: any) => void) => {
				listeners.get(ev)?.delete(fn);
			},
		};
		vi.stubGlobal('window', fakeWindow);

		const recorded: Array<[string, string]> = [];
		const dispose = startCrashAndMediaErrorCollector({
			recordCounter: (name, scope) => { recorded.push([name, scope]); },
			getRouteGroup: () => 'timeline:home',
		});

		const emitError = (ev: any) => {
			for (const fn of listeners.get('error') ?? []) fn(ev);
		};
		emitError({ target: fakeWindow, message: 'ResizeObserver loop completed with undelivered notifications.', error: null });
		emitError({ target: fakeWindow, message: 'ResizeObserver loop limit exceeded', error: null });
		emitError({ target: fakeWindow, message: 'Script error.', error: null });
		emitError({ target: fakeWindow, message: 'Cannot read properties of undefined', error: new TypeError('boom') });
		dispose();

		expect(recorded).toEqual([['ui_crash', 'timeline:home:TypeError']]);
	});
});
