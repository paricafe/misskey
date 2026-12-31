/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { resolvePariClientHeader } from '../client-telemetry.js';
import type { PariUiEdition } from '../client-telemetry.js';
import { TelemetryBuffer } from './buffer.js';
import type { TelemetryContext, TelemetryIngestPayload } from './buffer.js';
import {
	startCrashAndMediaErrorCollector,
	startResourceFootprintCollector,
	startScrollJankCollector,
	startWebVitalsAndResourceCollectors,
} from './collectors.js';
import {
	detectHardwareProfile,
	detectNetClass,
	detectPlatform,
	extractFrontendCrashDetail,
	normalizeCrashErrorType,
	normalizeEndpointGroup,
	normalizeRouteGroup,
} from './protocol.js';
import type {
	ApiRetryReason,
	CounterMetricName,
	HistogramMetricName,
	TelemetryActionGroup,
	TelemetryOutboxKind,
	TelemetryRouteGroup,
} from './protocol.js';

export type BootPhase = 'start' | 'css_ready' | 'app_mount' | 'splash_dismiss' | 'first_note';

export interface InitExperienceTelemetryOptions {
	ui: PariUiEdition;
	version: string;
	apiUrl: string;
	mediaProxy?: string | null;
	sampleRate?: number;
	isDev?: boolean;
	getRoutePath?: () => string;
	deferCollectors?: boolean;
}

const FOOTPRINT_SAMPLE_RATE = 0.1;
const INITIAL_FLUSH_DELAY_MS = 8_000;
const FLUSH_INTERVAL_MS = 60_000;
const ACTION_CORRELATION_WINDOW_MS = 1_500;
const PENDING_PWA_HANDOFF_KEY = 'pari:telemetry:pending_pwa_handoff';
export const PENDING_PRELOAD_RECOVERY_KEY = 'pari:telemetry:pending_preload_recovery';
const PENDING_SW_SHELL_SKEW_EVICT_KEY = 'pari:telemetry:pending_sw_shell_skew_evict';
export const SW_SHELL_HIT_META_NAME = 'mk-sw-shell';

const buffer = new TelemetryBuffer();
const bootMarks = new Map<BootPhase, number>();
const emittedBootPhases = new Set<BootPhase>();

let initialized = false;
let enabled = false;
let sampleFootprint = false;
let ingestEndpoint = '/api/telemetry/ingest';
let currentUi: PariUiEdition = 'classic';
let currentVersion = 'other';
let currentMediaProxy: string | null = null;
let devMode = false;
let routePathProvider: () => string = () => (typeof window !== 'undefined' ? window.location.pathname : '/');
let initialVisibilityVisible = typeof window === 'undefined' || typeof window.document === 'undefined'
	? true
	: window.document.visibilityState === 'visible';
let initialBootRouteGroup: TelemetryRouteGroup | null = null;
let firstNoteBootEligible = true;
let bootVisibilityGuardCleanup: (() => void) | null = null;

let activeAction: TelemetryActionGroup | null = null;
let activeActionUntil = 0;

let initialFlushTimerId: number | null = null;
let flushIntervalId: number | null = null;
let collectorFlushers: Array<() => void> = [];
let collectorCleanups: Array<() => void> = [];

function nowMs(): number {
	return typeof performance !== 'undefined' && typeof performance.now === 'function'
		? performance.now()
		: Date.now();
}

function getCurrentRouteGroup(): TelemetryRouteGroup {
	return normalizeRouteGroup(routePathProvider());
}

function buildContext(): TelemetryContext {
	return {
		client: resolvePariClientHeader(currentUi),
		version: currentVersion,
		platform: detectPlatform(),
		netClass: detectNetClass(),
	};
}

function isDebugSendEnabled(): boolean {
	try {
		return typeof localStorage !== 'undefined' && localStorage.getItem('pari:telemetry:debug') === '1';
	} catch {
		return false;
	}
}

function sendPayload(payload: TelemetryIngestPayload): void {
	if (devMode && !isDebugSendEnabled()) {
		return;
	}
	const json = JSON.stringify(payload);
	try {
		if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
			const blob = new Blob([json], { type: 'text/plain;charset=UTF-8' });
			if (navigator.sendBeacon(ingestEndpoint, blob)) {
				return;
			}
		}
	} catch {
		// Fall through to keepalive fetch
	}
	try {
		if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
			void window.fetch(ingestEndpoint, {
				method: 'POST',
				body: json,
				headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
				credentials: 'omit',
				keepalive: true,
				priority: 'low',
			} as RequestInit).catch(() => undefined);
		}
	} catch {
		// Drop silently so telemetry never impacts UX
	}
}

function flushCollectorsAndBuffer(): void {
	if (!enabled) return;
	for (const fn of collectorFlushers) {
		try {
			fn();
		} catch {
		}
	}
	flushBuffer();
}

function flushBuffer(): void {
	if (!enabled || buffer.isEmpty) return;
	const payloads = buffer.drainPayloads(buildContext());
	for (const payload of payloads) {
		sendPayload(payload);
	}
}

function scheduleIdleFlush(): void {
	if (!enabled || buffer.isEmpty) return;
	if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
		window.requestIdleCallback(() => flushBuffer(), { timeout: 5_000 });
	} else {
		flushBuffer();
	}
}

function ensureBootVisibilityGuard(): void {
	if (bootVisibilityGuardCleanup !== null || typeof window === 'undefined' || typeof window.document?.addEventListener !== 'function') {
		return;
	}
	const onBootVisChange = () => {
		if (window.document?.visibilityState === 'hidden') {
			firstNoteBootEligible = false;
		}
	};
	window.document.addEventListener('visibilitychange', onBootVisChange);
	bootVisibilityGuardCleanup = () => {
		window.document?.removeEventListener('visibilitychange', onBootVisChange);
		bootVisibilityGuardCleanup = null;
	};
}

function flushBootPhasesIfReady(): void {
	if (!initialVisibilityVisible) return;
	const route = initialBootRouteGroup ?? getCurrentRouteGroup();

	const map: Array<[BootPhase, HistogramMetricName]> = [
		['css_ready', 'boot_css_ready_ms'],
		['app_mount', 'boot_app_mount_ms'],
		['splash_dismiss', 'boot_splash_dismiss_ms'],
		['first_note', 'boot_first_note_ms'],
	];

	for (const [phase, metric] of map) {
		const ts = bootMarks.get(phase);
		if (ts === undefined || emittedBootPhases.has(phase)) continue;
		emittedBootPhases.add(phase);
		buffer.recordHistogram(metric, route, Math.max(0, ts));
	}
}

function consumePendingPwaHandoff(shouldRecord: boolean): void {
	try {
		if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return;
		const raw = window.sessionStorage.getItem(PENDING_PWA_HANDOFF_KEY);
		if (!raw) return;
		window.sessionStorage.removeItem(PENDING_PWA_HANDOFF_KEY);
		if (!shouldRecord) return;
		const parsed = JSON.parse(raw) as { ok?: unknown; durationMs?: unknown };
		if (typeof parsed.ok !== 'boolean') return;
		buffer.recordCounter(parsed.ok ? 'pwa_handoff_ok' : 'pwa_handoff_fail', 'global', 1);
		if (typeof parsed.durationMs === 'number' && Number.isFinite(parsed.durationMs) && parsed.durationMs >= 0) {
			buffer.recordHistogram('pwa_handoff_ms', 'global', parsed.durationMs);
		}
	} catch {
		// Ignore storage access errors
	}
}

function consumePendingPreloadRecovery(shouldRecord: boolean): void {
	try {
		if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return;
		const raw = window.sessionStorage.getItem(PENDING_PRELOAD_RECOVERY_KEY);
		if (!raw) return;
		window.sessionStorage.removeItem(PENDING_PRELOAD_RECOVERY_KEY);
		if (!shouldRecord) return;
		const parsed = Number.parseInt(raw, 10);
		if (!Number.isFinite(parsed) || parsed <= 0) return;
		buffer.recordCounter('preload_recovery', 'global', Math.min(20, parsed));
	} catch {
	}
}

function consumePendingSwShellSkewEvict(shouldRecord: boolean): void {
	try {
		if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return;
		const raw = window.sessionStorage.getItem(PENDING_SW_SHELL_SKEW_EVICT_KEY);
		if (!raw) return;
		window.sessionStorage.removeItem(PENDING_SW_SHELL_SKEW_EVICT_KEY);
		if (!shouldRecord) return;
		const parsed = Number.parseInt(raw, 10);
		if (!Number.isFinite(parsed) || parsed <= 0) return;
		buffer.recordCounter('sw_shell_skew_evict', 'global', Math.min(20, parsed));
	} catch {
	}
}

export function markBootPhase(phase: BootPhase): void {
	if (bootMarks.has(phase)) return;
	if (phase === 'app_mount' && typeof window !== 'undefined') {
		const win = window as Window & {
			__MISSKEY_DISARM_BOOT_WATCHDOG__?: () => void;
			__MISSKEY_APP_MOUNTED__?: boolean;
		};
		win.__MISSKEY_APP_MOUNTED__ = true;
		win.__MISSKEY_DISARM_BOOT_WATCHDOG__?.();
	}
	if (phase === 'start') {
		if (typeof window !== 'undefined' && typeof window.document !== 'undefined') {
			initialVisibilityVisible = window.document.visibilityState === 'visible';
		}
		initialBootRouteGroup = getCurrentRouteGroup();
		firstNoteBootEligible = initialVisibilityVisible;
		ensureBootVisibilityGuard();
	} else if (phase === 'first_note') {
		if (
			!firstNoteBootEligible
			|| (typeof window !== 'undefined' && typeof window.document !== 'undefined' && window.document.visibilityState !== 'visible')
			|| (initialBootRouteGroup !== null && getCurrentRouteGroup() !== initialBootRouteGroup)
		) {
			bootVisibilityGuardCleanup?.();
			return;
		}
		bootVisibilityGuardCleanup?.();
	}
	const t = nowMs();
	bootMarks.set(phase, t);
	if (initialized && enabled) {
		flushBootPhasesIfReady();
	}
}

function resolveRuntimeMediaProxy(explicit?: string | null): string | null {
	if (typeof explicit === 'string' && explicit.trim().length > 0) {
		return explicit.trim();
	}
	try {
		if (typeof window !== 'undefined' && typeof window.document !== 'undefined' && typeof window.document.getElementById === 'function') {
			const metaEl = window.document.getElementById('misskey_meta');
			if (metaEl?.textContent) {
				const parsed = JSON.parse(metaEl.textContent) as { mediaProxy?: unknown };
				if (typeof parsed?.mediaProxy === 'string' && parsed.mediaProxy.trim().length > 0) {
					return parsed.mediaProxy.trim();
				}
			}
		}
	} catch {
	}
	try {
		if (typeof localStorage !== 'undefined') {
			const raw = localStorage.getItem('instance');
			if (raw) {
				const parsed = JSON.parse(raw) as { mediaProxy?: unknown };
				if (typeof parsed?.mediaProxy === 'string' && parsed.mediaProxy.trim().length > 0) {
					return parsed.mediaProxy.trim();
				}
			}
		}
	} catch {
	}
	return null;
}

export function initExperienceTelemetry(opts: InitExperienceTelemetryOptions): () => void {
	if (initialized) {
		return disposeExperienceTelemetry;
	}
	initialized = true;
	currentUi = opts.ui;
	currentVersion = opts.version || 'other';
	currentMediaProxy = resolveRuntimeMediaProxy(opts.mediaProxy);
	devMode = Boolean(opts.isDev);
	ingestEndpoint = `${opts.apiUrl.replace(/\/+$/, '')}/telemetry/ingest`;
	if (opts.getRoutePath) {
		routePathProvider = opts.getRoutePath;
	}
	if (initialBootRouteGroup === null) {
		initialBootRouteGroup = getCurrentRouteGroup();
	}
	ensureBootVisibilityGuard();

	const rate = typeof opts.sampleRate === 'number' && Number.isFinite(opts.sampleRate)
		? Math.min(1, Math.max(0, opts.sampleRate))
		: 1.0;

	const bootRoll = typeof window !== 'undefined'
		? (window as Window & { __PARI_TELEMETRY_ROLL__?: unknown }).__PARI_TELEMETRY_ROLL__
		: undefined;
	const roll = typeof bootRoll === 'number' && Number.isFinite(bootRoll) && bootRoll >= 0 && bootRoll < 1
		? bootRoll
		: Math.random();
	enabled = rate >= 1.0 ? true : (rate > 0 && roll < rate);
	if (!enabled) {
		buffer.clear();
		consumePendingPwaHandoff(false);
		consumePendingPreloadRecovery(false);
		consumePendingSwShellSkewEvict(false);
		return disposeExperienceTelemetry;
	}

	sampleFootprint = roll < rate * FOOTPRINT_SAMPLE_RATE;
	collectorCleanups.push(startCrashAndMediaErrorCollector({
		recordCounter: recordTelemetryCounter,
		recordCrashSample: sample => buffer.recordCrashSample(sample),
		getRouteGroup: getCurrentRouteGroup,
		getMediaProxy: () => currentMediaProxy,
	}));
	if (!opts.deferCollectors) startExperienceTelemetryCollectors();

	if (typeof window !== 'undefined') {
		initialFlushTimerId = window.setTimeout(() => {
			initialFlushTimerId = null;
			scheduleIdleFlush();
		}, INITIAL_FLUSH_DELAY_MS);
		flushIntervalId = window.setInterval(scheduleIdleFlush, FLUSH_INTERVAL_MS);
		const onVisChange = () => {
			if (window.document?.visibilityState === 'hidden') flushCollectorsAndBuffer();
		};
		const onPageHide = () => flushCollectorsAndBuffer();
		window.document?.addEventListener('visibilitychange', onVisChange);
		window.addEventListener('pagehide', onPageHide);
		collectorCleanups.push(() => {
			window.document?.removeEventListener('visibilitychange', onVisChange);
			window.removeEventListener('pagehide', onPageHide);
		});
	}

	return disposeExperienceTelemetry;
}

export function startExperienceTelemetryCollectors(): void {
	if (!enabled || collectorFlushers.length > 0) return;
	consumePendingPwaHandoff(true);
	consumePendingPreloadRecovery(true);
	consumePendingSwShellSkewEvict(true);
	if (
		initialVisibilityVisible
		&& typeof window !== 'undefined'
		&& typeof window.document?.querySelector === 'function'
		&& window.document.querySelector(`meta[name="${SW_SHELL_HIT_META_NAME}"][content="hit"]`) !== null
	) {
		buffer.recordCounter('sw_shell_hit', 'global', 1);
	}
	flushBootPhasesIfReady();

	// Emit low-cardinality hardware & environment profile once per session
	const hw = detectHardwareProfile();
	buffer.recordCounter('env_os', hw.os, 1);
	buffer.recordCounter('env_browser', hw.browser, 1);
	buffer.recordCounter('env_cpu_tier', hw.cpuTier, 1);
	buffer.recordCounter('env_mem_tier', hw.memTier, 1);

	const cb = {
		recordHistogram: (name: HistogramMetricName, scope: string, value: number) => {
			if (enabled) buffer.recordHistogram(name, scope, value);
		},
		recordCounter: (name: CounterMetricName, scope: string, delta = 1) => {
			if (enabled) buffer.recordCounter(name, scope, delta);
		},
		getRouteGroup: getCurrentRouteGroup,
		getActiveAction: () => (nowMs() <= activeActionUntil ? activeAction : null),
		isInitialVisible: () => initialVisibilityVisible,
		getMediaProxy: () => currentMediaProxy,
	};

	const webVitalsCollector = startWebVitalsAndResourceCollectors(cb);
	collectorFlushers.push(webVitalsCollector.flush);
	collectorCleanups.push(webVitalsCollector.dispose);
	if (sampleFootprint) {
		buffer.recordCounter('perf_sampled', 'global');
		const scrollCollector = startScrollJankCollector(cb);
		collectorFlushers.push(scrollCollector.flush);
		collectorCleanups.push(scrollCollector.dispose, startResourceFootprintCollector(cb));
	}
}

export function disposeExperienceTelemetry(opts?: { flush?: boolean }): void {
	if (opts?.flush && enabled) {
		flushCollectorsAndBuffer();
	}
	if (initialFlushTimerId !== null && typeof window !== 'undefined') {
		window.clearTimeout(initialFlushTimerId);
		initialFlushTimerId = null;
	}
	if (flushIntervalId !== null && typeof window !== 'undefined') {
		window.clearInterval(flushIntervalId);
		flushIntervalId = null;
	}
	for (const fn of collectorCleanups) {
		try {
			fn();
		} catch {
			// Ignore collector cleanup errors
		}
	}
	collectorFlushers = [];
	collectorCleanups = [];
	bootVisibilityGuardCleanup?.();
	buffer.clear();
	bootMarks.clear();
	emittedBootPhases.clear();
	initialBootRouteGroup = null;
	firstNoteBootEligible = true;
	initialized = false;
	enabled = false;
	sampleFootprint = false;
	currentMediaProxy = null;
}

export function recordTelemetryHistogram(name: HistogramMetricName, scope: string, value: number): void {
	if (!enabled && initialized) return;
	buffer.recordHistogram(name, scope, value);
}

export function recordTelemetryCounter(name: CounterMetricName, scope: string, delta = 1): void {
	if (!enabled && initialized) return;
	buffer.recordCounter(name, scope, delta);
}

export function markActionInteraction(action: TelemetryActionGroup): void {
	activeAction = action;
	activeActionUntil = nowMs() + ACTION_CORRELATION_WINDOW_MS;
}

export function recordApiTelemetry(params: {
	endpoint: string;
	durationMs: number;
	status?: number;
	retries?: number;
	firstRetryReason?: ApiRetryReason;
	responseValid?: boolean;
	timedOut?: boolean;
	streamError?: boolean;
	networkError?: boolean;
	invalidJson?: boolean;
	failed?: boolean;
}): void {
	if (initialized && !enabled) return;
	const ep = normalizeEndpointGroup(params.endpoint);
	const recovered = params.firstRetryReason !== undefined
		&& params.responseValid !== false && !params.invalidJson && !params.failed
		&& params.status !== undefined && ((params.status >= 200 && params.status < 300) || params.status === 304);
	buffer.recordApiTotal(ep, params.firstRetryReason, recovered);
	recordTelemetryHistogram('api_latency_ms', ep, params.durationMs);
	if (params.retries && params.retries > 0) {
		recordTelemetryCounter('api_retry', ep, params.retries);
	}
	if (params.timedOut) {
		recordTelemetryCounter('api_timeout', ep, 1);
	} else if (params.streamError) {
		recordTelemetryCounter('api_stream_error', ep, 1);
	} else if (params.networkError) {
		recordTelemetryCounter('api_network_error', ep, 1);
	}
	if (params.invalidJson) {
		recordTelemetryCounter('api_invalid_json', ep, 1);
	}
	if (typeof params.status === 'number') {
		if (params.status >= 500) recordTelemetryCounter('api_err_5xx', ep, 1);
		else if (params.status >= 400) recordTelemetryCounter('api_err_4xx', ep, 1);
		if (params.status === 429) recordTelemetryCounter('api_err_429', ep, 1);
	}
	const isFailed = params.failed === true
		|| Boolean(params.timedOut)
		|| Boolean(params.streamError)
		|| Boolean(params.networkError)
		|| Boolean(params.invalidJson)
		|| (typeof params.status === 'number' && params.status >= 500);
	if (isFailed) {
		recordTelemetryCounter('api_failed', ep, 1);
	}
}

export function recordApiResponseParseFailure(
	endpoint: string,
	status: number,
	reason: 'invalid_json' | 'timeout' | 'network',
): void {
	if (reason === 'invalid_json' && status >= 400 && status < 500) {
		return;
	}
	const ep = normalizeEndpointGroup(endpoint);
	if (reason === 'invalid_json') {
		recordTelemetryCounter('api_invalid_json', ep, 1);
	} else if (reason === 'timeout') {
		recordTelemetryCounter('api_timeout', ep, 1);
	} else {
		recordTelemetryCounter('api_stream_error', ep, 1);
	}
	if (status < 500) {
		recordTelemetryCounter('api_failed', ep, 1);
	}
}

export function recordApiDedupSaved(endpoint: string): void {
	recordTelemetryCounter('api_dedup_saved', normalizeEndpointGroup(endpoint), 1);
}

export function recordChunkTelemetry(params: {
	durationMs?: number;
	retries?: number;
	failed?: boolean;
}): void {
	if (typeof params.durationMs === 'number') {
		recordTelemetryHistogram('chunk_load_ms', 'global', params.durationMs);
	}
	if (params.retries && params.retries > 0) {
		recordTelemetryCounter('chunk_retry', 'global', params.retries);
	}
	if (params.failed) {
		recordTelemetryCounter('chunk_fail', 'global', 1);
	}
}

export type SwBootPrefetchOutcome = 'hit' | 'miss' | 'fail';

export function recordSwBootPrefetchOutcome(outcome: SwBootPrefetchOutcome): void {
	const metric: CounterMetricName = outcome === 'hit'
		? 'sw_boot_prefetch_hit'
		: outcome === 'fail'
			? 'sw_boot_prefetch_fail'
			: 'sw_boot_prefetch_miss';
	recordTelemetryCounter(metric, 'global', 1);
}

export function recordPreloadRecovery(opts?: { persistForReload?: boolean }): void {
	if (opts?.persistForReload) {
		try {
			if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
				const raw = window.sessionStorage.getItem(PENDING_PRELOAD_RECOVERY_KEY);
				const prev = raw ? Number.parseInt(raw, 10) : 0;
				const next = Math.min(10, (Number.isFinite(prev) && prev > 0 ? prev : 0) + 1);
				window.sessionStorage.setItem(PENDING_PRELOAD_RECOVERY_KEY, String(next));
				return;
			}
		} catch {
		}
	}
	recordTelemetryCounter('preload_recovery', 'global', 1);
}

export function recordNavSwitch(targetPath: string, durationMs: number, chunkMs?: number): void {
	firstNoteBootEligible = false;
	const route = normalizeRouteGroup(targetPath);
	recordTelemetryHistogram('nav_switch_ms', route, durationMs);
	if (typeof chunkMs === 'number' && chunkMs >= 0) {
		recordTelemetryHistogram('nav_chunk_ms', route, chunkMs);
	}
}

export function recordScrollRestore(targetPath: string, outcome: { durationMs?: number; aborted?: boolean }): void {
	const route = normalizeRouteGroup(targetPath);
	if (outcome.aborted) {
		recordTelemetryCounter('scroll_restore_aborted', route, 1);
	} else if (typeof outcome.durationMs === 'number') {
		recordTelemetryHistogram('scroll_restore_ms', route, outcome.durationMs);
	}
}

export function recordStreamTelemetry(event:
	| { type: 'connect'; durationMs: number }
	| { type: 'pong'; rttMs: number }
	| { type: 'fg_disconnect' }
	| { type: 'probe_timeout_reconnect' }
	| { type: 'resume_recover'; durationMs: number },
): void {
	switch (event.type) {
		case 'connect':
			recordTelemetryHistogram('ws_connect_ms', 'global', event.durationMs);
			break;
		case 'pong':
			recordTelemetryHistogram('ws_pong_rtt_ms', 'global', event.rttMs);
			break;
		case 'fg_disconnect':
			recordTelemetryCounter('ws_fg_disconnect', 'global', 1);
			break;
		case 'probe_timeout_reconnect':
			recordTelemetryCounter('ws_probe_timeout_reconnect', 'global', 1);
			break;
		case 'resume_recover':
			recordTelemetryHistogram('ws_resume_recover_ms', 'global', event.durationMs);
			break;
	}
}

export function recordOutboxTelemetry(
	kind: TelemetryOutboxKind,
	event: 'enqueue' | 'retry' | 'rollback' | 'commit',
	commitMs?: number,
): void {
	if (event === 'enqueue') recordTelemetryCounter('outbox_enqueue', kind, 1);
	else if (event === 'retry') recordTelemetryCounter('outbox_retry', kind, 1);
	else if (event === 'rollback') recordTelemetryCounter('outbox_rollback', kind, 1);
	else if (event === 'commit' && typeof commitMs === 'number') {
		recordTelemetryHistogram('outbox_commit_ms', kind, commitMs);
	}
}

export function recordPwaHandoffTelemetry(
	ok: boolean,
	durationMs?: number,
	opts?: { persistForReload?: boolean },
): void {
	if (opts?.persistForReload) {
		try {
			if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
				window.sessionStorage.setItem(PENDING_PWA_HANDOFF_KEY, JSON.stringify({
					ok,
					...(typeof durationMs === 'number' && Number.isFinite(durationMs) ? { durationMs: Math.max(0, Math.round(durationMs)) } : {}),
				}));
				return;
			}
		} catch {
			// Fall back to in-memory buffer
		}
	}
	recordTelemetryCounter(ok ? 'pwa_handoff_ok' : 'pwa_handoff_fail', 'global', 1);
	if (typeof durationMs === 'number') {
		recordTelemetryHistogram('pwa_handoff_ms', 'global', durationMs);
	}
}

export function recordUiBoundaryCrash(err: unknown, componentHint?: string): void {
	const route = getCurrentRouteGroup();
	const errType = normalizeCrashErrorType(err, 'RenderBoundary');
	recordTelemetryCounter('ui_crash', `${route}:${errType}`, 1);
	if (initialized && enabled) {
		const detail = extractFrontendCrashDetail(err, {
			fallbackMessage: 'Render boundary crash',
			componentHint,
		});
		buffer.recordCrashSample({
			route,
			errorType: errType,
			message: detail.message,
			topFrame: detail.topFrame,
			...(detail.stack ? { stack: detail.stack } : {}),
		}, 1);
	}
}

export {
	normalizeRouteGroup,
	normalizeEndpointGroup,
	detectPlatform,
	detectNetClass,
	TelemetryBuffer,
};
export type { TelemetryActionGroup, TelemetryOutboxKind, TelemetryRouteGroup };
