/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createBootTimelinePrefetchController } from '@@/js/boot-timeline-prefetch.js';
import { fetchJsonWithRetry, fetchWithRetry, NetworkTimeoutError, ResponseStreamReadError } from '@@/js/network.js';
import type { TelemetryIngestPayload } from '@@/js/telemetry/buffer.js';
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
	recordNavSwitch,
	recordPreloadRecovery,
	recordPwaHandoffTelemetry,
	recordSwBootPrefetchOutcome,
	recordUiBoundaryCrash,
	startExperienceTelemetryCollectors,
	TelemetryBuffer,
} from '@@/js/telemetry/index.js';
import {
	InpTracker,
	startCrashAndMediaErrorCollector,
	startWebVitalsAndResourceCollectors,
} from '@@/js/telemetry/collectors.js';
import { classifyMediaUrl, detectHardwareProfile } from '@@/js/telemetry/protocol.js';

describe('frontend-shared experience telemetry', () => {
	afterEach(() => {
		disposeExperienceTelemetry();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	function collectBeacons(roll: number) {
		const beacons: Blob[] = [];
		vi.stubGlobal('__PARI_TELEMETRY_ROLL__', roll);
		vi.spyOn(navigator, 'sendBeacon').mockImplementation((_url, data) => {
			if (data instanceof Blob) beacons.push(data);
			return true;
		});
		return async () => {
			disposeExperienceTelemetry({ flush: true });
			return await Promise.all(beacons.map(async b => JSON.parse(await b.text()) as TelemetryIngestPayload));
		};
	}

	test.each(['classic', 'pakki'] as const)('captures sanitized %s mount failures before idle collectors start', async (ui) => {
		const finish = collectBeacons(0.25);
		initExperienceTelemetry({ ui, apiUrl: '/api', version: '1.2.3', deferCollectors: true, getRoutePath: () => '/notes/123' });
		const failure = new TypeError('Mount failed token=example-secret');
		recordUiBoundaryCrash(failure, 'Timeline');
		recordUiBoundaryCrash(failure, 'Timeline');
		window.dispatchEvent(new ErrorEvent('error', { error: new RangeError('idle startup error'), message: 'idle startup error' }));
		startExperienceTelemetryCollectors();
		startExperienceTelemetryCollectors();
		const packets = await finish();
		expect(JSON.stringify(packets)).not.toContain('example-secret');
		expect(packets.flatMap(p => p.crashSamples ?? [])).toEqual([
			expect.objectContaining({ errorType: 'TypeError', count: 2, route: 'note:detail', topFrame: expect.stringContaining('Timeline') }),
			expect.objectContaining({ errorType: 'RangeError', count: 1 }),
		]);
		expect(packets.flatMap(p => p.counters).some(c => c.name === 'perf_sampled')).toBe(false);
	});

	test('respects page sampling during mount and scales heavy collectors inside that sample', async () => {
		const opts = { ui: 'classic' as const, version: '1.2.3', apiUrl: '/api', deferCollectors: true, sampleRate: 0.2 };
		for (const roll of [0.01, 0.05, 0.21]) {
			const finish = collectBeacons(roll);
			initExperienceTelemetry(opts);
			recordUiBoundaryCrash(new Error('synthetic'));
			startExperienceTelemetryCollectors();
			const packets = await finish();
			expect(packets.length > 0).toBe(roll < 0.2);
			expect(packets.flatMap(p => p.counters).some(c => c.name === 'perf_sampled')).toBe(roll < 0.02);
		}
	});

	test('separates retry attempts, logical requests, first causes, successful recoveries and final errors', async () => {
		const finish = collectBeacons(0.5);
		initExperienceTelemetry({ ui: 'pakki', apiUrl: '/api', version: '1.2.3' });
		const endpoint = '/api/notes/timeline';
		const run = (...results: Array<number | Error | string>) => fetchJsonWithRetry(endpoint, undefined, {
			timeoutMs: 0,
			retryable: true,
			baseDelayMs: 0,
			fetchImpl: async () => {
				const result = results.shift();
				if (result instanceof Error) throw result;
				if (typeof result === 'string') return new Response(result);
				return new Response('{}', { status: result });
			},
		});
		await run(502, 503, 200);
		await run(new NetworkTimeoutError(1), 200);
		await run(new ResponseStreamReadError(), '<html>');
		await run(429);
		await expect(run(new TypeError(), new TypeError())).rejects.toBeInstanceOf(TypeError);
		await expect(run(502, new ResponseStreamReadError())).rejects.toBeInstanceOf(ResponseStreamReadError);
		let calls = 0;
		await fetchWithRetry(endpoint, undefined, {
			timeoutMs: 0,
			retryable: true,
			baseDelayMs: 0,
			fetchImpl: async () => new Response(null, { status: ++calls === 1 ? 503 : 204 }),
		});
		const packets = await finish();
		expect(packets).toHaveLength(1);
		expect(packets[0].retryDetails).toBe(true);
		const counts = packets[0].counters;
		expect(counts.find(c => c.name === 'api_total')).toEqual({
			name: 'api_total', scope: 'notes/timeline', value: 7,
			retry: { gateway: 3, timeout: 1, network: 1, stream: 1, recovered: 3 },
		});
		expect(Object.fromEntries(counts.map(c => [c.name, c.value]))).toMatchObject({
			api_retry: 7, api_network_error: 1, api_stream_error: 1, api_err_429: 1, api_err_4xx: 1, api_failed: 2,
		});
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
		expect(normalizeEndpointGroup('/api/notes/detail')).toBe('notes/detail');
		expect(normalizeEndpointGroup('/api/users/detail')).toBe('users/detail');
		expect(normalizeEndpointGroup('/api/chat/history-combined')).toBe('chat/history');
		expect(normalizeEndpointGroup('chat/messages/room-timeline')).toBe('chat/*');
		expect(normalizeEndpointGroup('drive/files/create')).toBe('drive/*');
		expect(normalizeEndpointGroup('admin/meta')).toBe('admin/*');
		expect(normalizeEndpointGroup('notes/show-partial-bulk')).toBe('notes/show-partial-bulk');
		expect(normalizeEndpointGroup('i/registry/get-all')).toBe('i/registry/get-all');
		expect(normalizeEndpointGroup('i/registry/get-all-bulk')).toBe('i/registry/get-all-bulk');
		expect(normalizeEndpointGroup('stats')).toBe('stats');
		expect(normalizeEndpointGroup('charts/active-users')).toBe('charts/active-users');
		expect(normalizeEndpointGroup('notes/state')).toBe('notes/state');
		expect(normalizeEndpointGroup('hashtags/trend')).toBe('hashtags/trend');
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
		recordApiTelemetry({ endpoint: 'notes/detail', durationMs: 35, status: 403 });
		recordApiResponseParseFailure('notes/detail', 403, 'invalid_json');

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
		expect(getCnt('api_err_4xx', 'notes/detail')).toBe(1);
		expect(getCnt('api_invalid_json', 'notes/detail')).toBe(0);
		expect(getCnt('api_failed', 'notes/detail')).toBe(0);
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
		expect(classifyMediaUrl('https://resp.pari.network/image.webp?url=https://remote.example/a.png', { isMediaElement: true, pageOrigin: 'https://pari.cafe', mediaProxy: 'https://resp.pari.network' })).toBe('proxy');
		expect(classifyMediaUrl('https://resp.pari.network/image.webp?url=https://remote.example/a.png&emoji=1', { isMediaElement: true, pageOrigin: 'https://pari.cafe', mediaProxy: 'https://resp.pari.network' })).toBe('emoji');
		expect(classifyMediaUrl('https://resp.pari.network/emoji.png?url=https://remote.example/e.png&badge=1', { isMediaElement: true, pageOrigin: 'https://pari.cafe' })).toBe('emoji');
		expect(classifyMediaUrl('https://resp.pari.network/remote/avatar.png', { isMediaElement: true, pageOrigin: 'https://pari.cafe', mediaProxy: 'https://resp.pari.network' })).toBe('proxy');
		expect(classifyMediaUrl('https://resp.pari.network/files/abc.webp', { isMediaElement: true, pageOrigin: 'https://pari.cafe', mediaProxy: 'https://resp.pari.network' })).toBe('drive');
		expect(classifyMediaUrl('https://eu-federal-media.pari.network/files/abc.webp', { isMediaElement: true, pageOrigin: 'https://pari.cafe', mediaProxy: 'https://resp.pari.network' })).toBe('drive');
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
		const crashSamples: Array<Record<string, unknown>> = [];
		const dispose = startCrashAndMediaErrorCollector({
			recordCounter: (name, scope) => { recorded.push([name, scope]); },
			recordCrashSample: (sample) => { crashSamples.push(sample as unknown as Record<string, unknown>); },
			getRouteGroup: () => 'timeline:home',
		});

		const emitError = (ev: any) => {
			for (const fn of listeners.get('error') ?? []) fn(ev);
		};
		emitError({ target: fakeWindow, message: 'ResizeObserver loop completed with undelivered notifications.', error: null });
		emitError({ target: fakeWindow, message: 'ResizeObserver loop limit exceeded', error: null });
		emitError({ target: fakeWindow, message: 'Script error.', error: null });
		emitError({ target: fakeWindow, message: 'Zotero Connector: tab disconnected', filename: 'webkit-masked-url://hidden/:1:1', error: new Error('Zotero Connector: tab disconnected') });
		emitError({ target: fakeWindow, message: 'Error invoking postMessage: Java object is gone', filename: 'iabjs://123:1:1', error: Object.assign(new Error('Error invoking postMessage: Java object is gone'), { stack: 'at sendDataToNative (iabjs://123:1:11722)' }) });
		emitError({ target: fakeWindow, message: "ReferenceError: Can't find variable: _AutofillCallbackHandler", error: new ReferenceError("Can't find variable: _AutofillCallbackHandler") });
		emitError({ target: fakeWindow, message: "TypeError: undefined is not an object (evaluating 'contentScriptData.init_ts')", error: new TypeError("undefined is not an object (evaluating 'contentScriptData.init_ts')") });
		const extErr = new TypeError('Cannot read properties of null');
		extErr.stack = 'TypeError: Cannot read properties of null\n    at inject (chrome-extension://abcdefghijklmno/content.js:12:4)';
		emitError({ target: fakeWindow, message: extErr.message, error: extErr });
		for (const fn of listeners.get('unhandledrejection') ?? []) {
			fn({ reason: Object.assign(new Error('Extension fail'), { stack: 'run@moz-extension://1234/bg.js:1:2' }) });
			fn({ reason: new Error('Invalid call to runtime.sendMessage(). Tab not found.') });
		}
		const realErr = new TypeError('{"cookie":"sid=demoC1; auth=demoC2","credential":"demoCred","token":"demo pass phrase","i":"demo456"} Authorization: Token demo789 Cookie: a=1; sid=demo000 /?i=demo999 @a url https://pari.cafe/@alice?i=secret');
		realErr.stack = 'TypeError: Failed\n    at render (https://pari.cafe/assets/home-Ab12Cd34.js:1:4512)\n    at flush (https://pari.cafe/assets/vue-11223344.js:1:100)';
		emitError({ target: fakeWindow, message: realErr.message, error: realErr });
		const truncErr = new Error('Crash password="UNCLOSED SECRET TOKEN');
		emitError({ target: fakeWindow, message: truncErr.message, error: truncErr });
		dispose();

		expect(recorded).toEqual([
			['ui_crash', 'timeline:home:TypeError'],
			['ui_crash', 'timeline:home:Other'],
		]);
		expect(crashSamples).toHaveLength(2);
		expect(String(crashSamples[0].message)).not.toContain('demo');
		expect(String(crashSamples[0].message)).not.toContain('phrase');
		expect(String(crashSamples[0].message)).not.toContain('secret');
		expect(String(crashSamples[0].message)).not.toContain('@alice');
		expect(String(crashSamples[0].topFrame)).toContain('/assets/home-Ab12Cd34.js:1:4512');
		expect(String(crashSamples[0].topFrame)).not.toContain('https://pari.cafe');
		expect(String(crashSamples[1].message)).not.toContain('UNCLOSED');
		expect(String(crashSamples[1].message)).not.toContain('SECRET');

		// Verify crashSamples are isolated into separate payloads so full metric batches stay well under 16 KiB
		const buf = new TelemetryBuffer();
		for (let i = 0; i < 32; i++) {
			buf.recordHistogram('api_latency_ms', `ep_${i}`, 250);
			buf.recordCounter('api_total', `ep_${i}`, 5);
		}
		for (let i = 0; i < 5; i++) {
			buf.recordCrashSample({
				route: 'user:profile',
				errorType: 'ReferenceError',
				message: `${'错误'.repeat(70)}_${i}`,
				topFrame: `/assets/home-Ab12Cd34.js:1:${i}`,
				stack: `${'堆栈信息'.repeat(100)}_${i}`,
			}, 1);
		}
		const drained = buf.drainPayloads({
			client: 'classic-web-mobile',
			version: '2026.12.0-pari.59',
			platform: 'mobile-webkit',
			netClass: 'medium',
		});
		expect(drained).toHaveLength(2);
		expect(drained[0].crashSamples).toBeUndefined();
		expect(drained[1].crashSamples).toHaveLength(5);
		for (const p of drained) {
			expect(new TextEncoder().encode(JSON.stringify(p)).byteLength).toBeLessThan(16 * 1024);
		}
	});

	test('persists pre-mount preload_recovery across reload, emits sw_shell_hit from meta marker, and disarms watchdog on app_mount', async () => {
		const storage = new Map<string, string>();
		const fakeSessionStorage = {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => { storage.set(k, v); },
			removeItem: (k: string) => { storage.delete(k); },
		};
		const disarmSpy = vi.fn();
		const beacons: Blob[] = [];
		const sendBeacon = vi.fn((_url: string, data?: BodyInit | null) => {
			if (data instanceof Blob) beacons.push(data);
			return true;
		});
		const fakeDocument = {
			visibilityState: 'visible',
			addEventListener: () => {},
			removeEventListener: () => {},
			querySelector: (selector: string) => (selector === 'meta[name="mk-sw-shell"][content="hit"]' ? {} : null),
		};
		const fakeWindow = {
			location: { pathname: '/', origin: 'https://example.test' },
			document: fakeDocument,
			sessionStorage: fakeSessionStorage,
			__MISSKEY_DISARM_BOOT_WATCHDOG__: disarmSpy,
			setTimeout: globalThis.setTimeout.bind(globalThis),
			clearTimeout: globalThis.clearTimeout.bind(globalThis),
			setInterval: globalThis.setInterval.bind(globalThis),
			clearInterval: globalThis.clearInterval.bind(globalThis),
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		vi.stubGlobal('window', fakeWindow);
		vi.stubGlobal('document', fakeDocument);
		vi.stubGlobal('navigator', { sendBeacon, userAgent: 'Mozilla/5.0 Chrome/130.0.0.0' });

		recordPreloadRecovery({ persistForReload: true });
		recordPreloadRecovery({ persistForReload: true });
		expect(storage.get('pari:telemetry:pending_preload_recovery')).toBe('2');

		initExperienceTelemetry({ ui: 'classic', version: '2026.12.0-pari.68', apiUrl: 'https://example.test/api', sampleRate: 1.0 });
		markBootPhase('app_mount');
		expect(disarmSpy).toHaveBeenCalledTimes(1);
		expect(storage.has('pari:telemetry:pending_preload_recovery')).toBe(false);

		disposeExperienceTelemetry({ flush: true });
		expect(beacons.length).toBeGreaterThanOrEqual(1);
		const payload = JSON.parse(await beacons[0]!.text()) as { counters: Array<{ name: string; scope: string; value: number }> };
		expect(payload.counters).toContainEqual({ name: 'preload_recovery', scope: 'global', value: 2 });
		expect(payload.counters).toContainEqual({ name: 'sw_shell_hit', scope: 'global', value: 1 });
	});

	test('falls back to longtask using supportedEntryTypes even when observe does not throw', () => {
		const observedTypes: string[] = [];
		const handlers = new Map<string, (list: { getEntries: () => PerformanceEntryList }) => void>();
		class FakePerformanceObserver {
			static supportedEntryTypes = ['paint', 'longtask'];
			private cb: (list: { getEntries: () => PerformanceEntryList }) => void;
			constructor(cb: (list: { getEntries: () => PerformanceEntryList }) => void) {
				this.cb = cb;
			}
			observe(opts: PerformanceObserverInit) {
				if (opts.type) {
					observedTypes.push(opts.type);
					handlers.set(opts.type, this.cb);
				}
			}
			disconnect() {}
		}
		const fakeDocument = {
			visibilityState: 'visible',
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		const fakeWindow = {
			document: fakeDocument,
			setInterval: globalThis.setInterval.bind(globalThis),
			clearInterval: globalThis.clearInterval.bind(globalThis),
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		vi.stubGlobal('window', fakeWindow);
		vi.stubGlobal('document', fakeDocument);
		vi.stubGlobal('PerformanceObserver', FakePerformanceObserver);

		const recordCounter = vi.fn();
		const recordHistogram = vi.fn();
		const collector = startWebVitalsAndResourceCollectors({
			recordHistogram,
			recordCounter,
			getRouteGroup: () => 'timeline:home',
			getActiveAction: () => null,
			isInitialVisible: () => true,
		});

		expect(observedTypes).not.toContain('long-animation-frame');
		expect(observedTypes).toContain('longtask');

		const longtaskHandler = handlers.get('longtask');
		expect(longtaskHandler).toBeDefined();
		longtaskHandler!({ getEntries: () => [{ duration: 150 } as PerformanceEntry] });
		collector.flush();
		collector.dispose();

		expect(recordCounter).toHaveBeenCalledWith('loaf_over_100ms', 'timeline:home', 1);
		expect(recordHistogram).toHaveBeenCalledWith('blocking_ms_per_min', 'timeline:home', expect.any(Number));
	});

	test('flushes an in-flight scroll jank session when pagehide fires before the idle stop timer', async () => {
		const listeners = new Map<string, Set<() => void>>();
		const sentBodies: string[] = [];
		let rafId = 0;
		const rafQueue = new Map<number, FrameRequestCallback>();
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
			__PARI_TELEMETRY_ROLL__: 0.01,
			requestAnimationFrame: (cb: FrameRequestCallback) => {
				const id = ++rafId;
				rafQueue.set(id, cb);
				return id;
			},
			cancelAnimationFrame: (id: number) => {
				rafQueue.delete(id);
			},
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
		vi.stubGlobal('requestAnimationFrame', fakeWindow.requestAnimationFrame);
		vi.stubGlobal('navigator', {
			sendBeacon,
			userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
		});

		initExperienceTelemetry({
			ui: 'classic',
			version: '2026.12.0-pari.76',
			apiUrl: 'https://example.test/api',
			sampleRate: 1.0,
			isDev: false,
			getRoutePath: () => '/',
		});

		fakeWindow.dispatchEvent({ type: 'scroll' });
		for (let i = 0; i < 8; i++) {
			const entries = [...rafQueue.entries()];
			rafQueue.clear();
			for (const [, cb] of entries) cb(i * 40);
		}
		fakeWindow.dispatchEvent({ type: 'pagehide' });
		await new Promise((r) => setTimeout(r, 10));

		expect(sendBeacon).toHaveBeenCalledTimes(1);
		const payload = JSON.parse(sentBodies[0]) as TelemetryIngestPayload;
		expect(payload.histograms).toContainEqual(expect.objectContaining({
			name: 'scroll_jank_ratio_x1000',
			bins: { '1000': 1 },
			sum: 1000,
		}));
	});

	test('records 0-shift CLS sessions, includes 0ms cached media loads, and disarms boot_first_note_ms after soft navigation', async () => {
		const handlers = new Map<string, (list: { getEntries: () => PerformanceEntryList }) => void>();
		class FullPerformanceObserver {
			static supportedEntryTypes = ['layout-shift', 'resource'];
			private cb: (list: { getEntries: () => PerformanceEntryList }) => void;
			constructor(cb: (list: { getEntries: () => PerformanceEntryList }) => void) {
				this.cb = cb;
			}
			observe(opts: PerformanceObserverInit) {
				if (opts.type) handlers.set(opts.type, this.cb);
			}
			disconnect() {}
		}
		let currentRoute = '/my/notifications';
		const beacons: Blob[] = [];
		const fakeDocument = {
			visibilityState: 'visible',
			addEventListener: () => {},
			removeEventListener: () => {},
			querySelector: () => null,
		};
		const fakeWindow = {
			location: { pathname: '/my/notifications', origin: 'https://pari.cafe' },
			document: fakeDocument,
			setTimeout: globalThis.setTimeout.bind(globalThis),
			clearTimeout: globalThis.clearTimeout.bind(globalThis),
			setInterval: globalThis.setInterval.bind(globalThis),
			clearInterval: globalThis.clearInterval.bind(globalThis),
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		vi.stubGlobal('window', fakeWindow);
		vi.stubGlobal('document', fakeDocument);
		vi.stubGlobal('PerformanceObserver', FullPerformanceObserver);
		vi.stubGlobal('navigator', {
			sendBeacon: (_url: string, data?: BodyInit | null) => {
				if (data instanceof Blob) beacons.push(data);
				return true;
			},
			userAgent: 'Mozilla/5.0 Chrome/130.0.0.0',
		});

		markBootPhase('start');
		initExperienceTelemetry({
			ui: 'classic',
			version: '2026.12.0-pari.77',
			apiUrl: 'https://pari.cafe/api',
			sampleRate: 1.0,
			getRoutePath: () => currentRoute,
		});

		handlers.get('resource')?.({
			getEntries: () => [{
				name: 'https://cdn.pari.example/media/cached.webp',
				initiatorType: 'img',
				duration: 0,
			} as unknown as PerformanceEntry],
		});

		currentRoute = '/';
		recordNavSwitch('/', 35);
		recordNavSwitch('/@alice', 42, 18);
		markBootPhase('first_note');

		disposeExperienceTelemetry({ flush: true });
		expect(beacons).toHaveLength(1);
		const payload = JSON.parse(await beacons[0]!.text()) as TelemetryIngestPayload;
		expect(payload.histograms).toContainEqual(expect.objectContaining({
			name: 'nav_switch_ms',
			scope: 'user:profile',
			sum: 42,
			max: 42,
		}));
		expect(payload.histograms).toContainEqual(expect.objectContaining({
			name: 'nav_chunk_ms',
			scope: 'user:profile',
			sum: 18,
			max: 18,
		}));
		expect(payload.histograms).toContainEqual(expect.objectContaining({
			name: 'cwv_cls_x1000',
			scope: 'notifications',
			bins: { '10': 1 },
			sum: 0,
		}));
		expect(payload.histograms).toContainEqual(expect.objectContaining({
			name: 'media_load_ms',
			scope: 'drive',
			bins: { '50': 1 },
			sum: 0,
		}));
		expect(payload.histograms.some((h) => h.name === 'boot_first_note_ms')).toBe(false);
	});

	test('records SW boot timeline prefetch hit, miss, and fail strictly on consumed slots', async () => {
		const finish = collectBeacons(0.5);
		initExperienceTelemetry({ ui: 'classic', apiUrl: '/api', version: '2026.12.1-pari.8' });
		const controller = createBootTimelinePrefetchController<string>({
			onSwPrefetchConsumed: recordSwBootPrefetchOutcome,
		});

		controller.start({
			key: 'k-hit',
			accountId: 'me',
			now: 1000,
			run: async (_signal, report) => {
				report('hit');
				return ['n1'];
			},
		});
		expect(await controller.consume({ key: 'k-hit', accountId: 'me', now: 1200 })).toEqual(['n1']);

		controller.start({
			key: 'k-miss',
			accountId: 'me',
			now: 2000,
			run: async (_signal, report) => {
				report('miss');
				return ['n2'];
			},
		});
		expect(await controller.consume({ key: 'k-miss', accountId: 'me', now: 2100 })).toEqual(['n2']);

		controller.start({
			key: 'k-fail',
			accountId: 'me',
			now: 3000,
			run: async (_signal, report) => {
				report('fail');
				return ['n3'];
			},
		});
		expect(await controller.consume({ key: 'k-fail', accountId: 'me', now: 3100 })).toEqual(['n3']);

		controller.start({
			key: 'k-expired',
			accountId: 'me',
			now: 4000,
			run: async (_signal, report) => {
				report('hit');
				return ['late'];
			},
		});
		expect(controller.consume({ key: 'k-expired', accountId: 'me', now: 25_000 })).toBeNull();

		controller.start({
			key: 'k-unconsumed-1',
			accountId: 'me',
			now: 30_000,
			run: async (_signal, report) => {
				report('hit');
				return ['x'];
			},
		});
		controller.clear();

		controller.start({
			key: 'k-replaced',
			accountId: 'me',
			now: 31_000,
			run: async (_signal, report) => {
				report('fail');
				return ['y'];
			},
		});
		controller.start({
			key: 'k-aborted',
			accountId: 'me',
			now: 32_000,
			run: async () => new Promise<string[]>(() => {}),
		});
		const consumerAbort = new AbortController();
		const pending = controller.consume({ key: 'k-aborted', accountId: 'me', signal: consumerAbort.signal, now: 32_100 });
		consumerAbort.abort();
		await expect(pending).rejects.toThrow();

		const packets = await finish();
		const counters = packets.flatMap((p) => p.counters);
		const map = Object.fromEntries(counters.map((c) => [c.name, c.value]));
		expect(map.sw_boot_prefetch_hit).toBe(1);
		expect(map.sw_boot_prefetch_miss).toBe(2);
		expect(map.sw_boot_prefetch_fail).toBe(1);
	});
});
