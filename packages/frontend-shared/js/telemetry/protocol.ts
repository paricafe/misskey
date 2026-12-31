/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { detectClientDeviceFormFactor } from '../client-telemetry.js';
import type { PariWebClientTag } from '../client-telemetry.js';

export const TELEMETRY_SCHEMA_VERSION = 1 as const;

export type TelemetryClient = PariWebClientTag;

export type TelemetryPlatform =
	| 'mobile-webkit'
	| 'mobile-chromium'
	| 'mobile-other'
	| 'desktop-chromium'
	| 'desktop-webkit'
	| 'desktop-gecko'
	| 'desktop-other';

export type TelemetryNetClass = 'slow' | 'medium' | 'fast' | 'unknown';

export type TelemetryRouteGroup =
	| 'timeline:home'
	| 'note:detail'
	| 'user:profile'
	| 'chat:list'
	| 'chat:conversation'
	| 'notifications'
	| 'list'
	| 'clips'
	| 'drive'
	| 'explore'
	| 'settings'
	| 'admin'
	| 'other';

export type TelemetryActionGroup =
	| 'react'
	| 'compose'
	| 'lightbox'
	| 'emoji_picker'
	| 'pull_refresh'
	| 'foldable_toggle';

export type TelemetryClsRegion =
	| 'timeline-item'
	| 'reply-ancestor'
	| 'media'
	| 'foldable'
	| 'banner'
	| 'other';

export type TelemetryMediaGroup = 'drive' | 'proxy' | 'emoji';
export type TelemetryOutboxKind = 'reaction' | 'intent';
export type TelemetryOsFamily = 'ios' | 'android' | 'macos' | 'windows' | 'linux' | 'other';
export type TelemetryBrowserFamily = 'safari' | 'chrome' | 'edge' | 'firefox' | 'other';
export type TelemetryCpuTier = '<=4' | '5-8' | '>8' | 'unknown';
export type TelemetryMemTier = '<=2g' | '4g' | '>=8g' | 'unknown';
export type TelemetryCrashErrorType =
	| 'TypeError'
	| 'ReferenceError'
	| 'RangeError'
	| 'ChunkLoadError'
	| 'RenderBoundary'
	| 'UnhandledRejection'
	| 'Other';

export type ApiRetryReason = 'gateway' | 'timeout' | 'network' | 'stream';

export interface WireCrashSample {
	route: TelemetryRouteGroup;
	errorType: TelemetryCrashErrorType;
	message: string;
	topFrame: string;
	stack?: string;
	count: number;
}

export const LATENCY_BIN_BOUNDS = [50, 100, 200, 300, 500, 800, 1200, 2000, 3000, 5000, 8000, 15000, 30000, null] as const;
export const INTERACTION_BIN_BOUNDS = [16, 33, 50, 100, 150, 200, 300, 500, 800, 1200, 2000, 3000, 5000, null] as const;
export const RATIO_BIN_BOUNDS = [10, 25, 50, 100, 150, 250, 400, 600, 800, 1000, null] as const;
export const MEMORY_BIN_BOUNDS = [16, 32, 64, 128, 256, 384, 512, 768, 1024, 1536, 2048, null] as const;

export type HistogramBinKind = 'latency' | 'interaction' | 'ratio' | 'memory';

export const HISTOGRAM_BIN_KIND = {
	boot_ttfb_ms: 'latency',
	boot_css_ready_ms: 'latency',
	boot_app_mount_ms: 'latency',
	boot_splash_dismiss_ms: 'latency',
	boot_first_note_ms: 'latency',
	cwv_fcp_ms: 'latency',
	cwv_lcp_ms: 'latency',
	cwv_cls_x1000: 'ratio',
	cls_region_shift_x1000: 'ratio',
	nav_switch_ms: 'latency',
	nav_chunk_ms: 'latency',
	scroll_restore_ms: 'latency',
	chunk_load_ms: 'latency',
	inp_ms: 'interaction',
	action_inp_ms: 'interaction',
	blocking_ms_per_min: 'interaction',
	scroll_jank_ratio_x1000: 'ratio',
	tl_sync_recover_ms: 'latency',
	upload_duration_ms: 'latency',
	api_latency_ms: 'latency',
	api_server_ms: 'latency',
	api_network_ms: 'latency',
	ws_connect_ms: 'latency',
	ws_pong_rtt_ms: 'latency',
	ws_resume_recover_ms: 'latency',
	media_load_ms: 'latency',
	http_cache_hit_ratio_x1000: 'ratio',
	outbox_commit_ms: 'latency',
	pwa_handoff_ms: 'latency',
	js_heap_mb: 'memory',
	storage_usage_mb: 'memory',
} as const satisfies Record<string, HistogramBinKind>;

export type HistogramMetricName = keyof typeof HISTOGRAM_BIN_KIND;

export type CounterMetricName =
	| 'scroll_restore_aborted'
	| 'boot_hang'
	| 'boot_gate_timeout'
	| 'chunk_retry'
	| 'chunk_fail'
	| 'preload_recovery'
	| 'sw_shell_hit'
	| 'sw_shell_skew_evict'
	| 'sw_boot_prefetch_hit'
	| 'sw_boot_prefetch_miss'
	| 'sw_boot_prefetch_fail'
	| 'tl_snapshot_hit'
	| 'tl_snapshot_err'
	| 'loaf_over_100ms'
	| 'loaf_over_250ms'
	| 'loaf_js_heavy'
	| 'loaf_render_heavy'
	| 'scroll_frames_dropped'
	| 'perf_sampled'
	| 'tl_sync_fail'
	| 'tl_cache_fallback'
	| 'tl_retry_ok'
	| 'tl_retry_fail'
	| 'ws_initial_attempt'
	| 'ws_initial_fail'
	| 'ws_initial_recovered'
	| 'upload_ok'
	| 'upload_fail'
	| 'upload_stall'
	| 'upload_cancel'
	| 'upload_network'
	| 'upload_4xx'
	| 'upload_5xx'
	| 'api_err_429'
	| 'api_network_error'
	| 'api_stream_error'
	| 'api_total'
	| 'api_failed'
	| 'api_retry'
	| 'api_timeout'
	| 'api_err_4xx'
	| 'api_err_5xx'
	| 'api_invalid_json'
	| 'api_dedup_saved'
	| 'ws_fg_disconnect'
	| 'ws_probe_timeout_reconnect'
	| 'media_fail'
	| 'outbox_enqueue'
	| 'outbox_retry'
	| 'outbox_rollback'
	| 'pwa_handoff_ok'
	| 'pwa_handoff_fail'
	| 'ui_crash'
	| 'env_os'
	| 'env_browser'
	| 'env_cpu_tier'
	| 'env_mem_tier';

const EXACT_ENDPOINTS = new Set([
	'notes/timeline',
	'notes/local-timeline',
	'notes/hybrid-timeline',
	'notes/global-timeline',
	'notes/user-list-timeline',
	'notes/show',
	'notes/show-partial-bulk',
	'notes/detail',
	'notes/conversation',
	'notes/children',
	'notes/replies',
	'notes/create',
	'notes/reactions/create',
	'notes/reactions/delete',
	'notes/search',
	'notes/state',
	'i',
	'i/notifications',
	'i/notifications-grouped',
	'i/registry/get-all',
	'i/registry/get-all-bulk',
	'users/show',
	'users/detail',
	'users/notes',
	'meta',
	'emojis',
	'announcements',
	'stats',
	'charts/active-users',
	'hashtags/trend',
	'chat/history',
	'chat/messages/user-timeline',
	'drive/files',
]);

const CLS_REGION_SET = new Set<string>(['timeline-item', 'reply-ancestor', 'media', 'foldable', 'banner', 'other']);

export function getBoundsForMetric(name: HistogramMetricName): readonly (number | null)[] {
	const kind = HISTOGRAM_BIN_KIND[name];
	if (kind === 'interaction') return INTERACTION_BIN_BOUNDS;
	if (kind === 'ratio') return RATIO_BIN_BOUNDS;
	if (kind === 'memory') return MEMORY_BIN_BOUNDS;
	return LATENCY_BIN_BOUNDS;
}

export function normalizeRouteGroup(rawPath: string | null | undefined): TelemetryRouteGroup {
	if (!rawPath) return 'other';
	const pathname = rawPath.split(/[?#]/, 1)[0] || '/';
	if (pathname === '/' || pathname === '/timeline' || pathname.startsWith('/timeline/')) return 'timeline:home';
	if (pathname.startsWith('/notes/')) return 'note:detail';
	if (pathname.startsWith('/@')) return 'user:profile';
	if (pathname === '/chat' || pathname === '/chat/') return 'chat:list';
	if (pathname.startsWith('/chat/')) return 'chat:conversation';
	if (pathname === '/my/notifications' || pathname.startsWith('/my/notifications/') || pathname === '/notifications' || pathname.startsWith('/notifications/')) return 'notifications';
	if (pathname.startsWith('/list/')) return 'list';
	if (pathname.startsWith('/clips/')) return 'clips';
	if (pathname === '/my/drive' || pathname.startsWith('/my/drive/') || pathname === '/drive' || pathname.startsWith('/drive/')) return 'drive';
	if (pathname.startsWith('/explore') || pathname.startsWith('/search') || pathname.startsWith('/tags/')) return 'explore';
	if (pathname === '/settings' || pathname.startsWith('/settings/')) return 'settings';
	if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
	return 'other';
}

export function normalizeEndpointGroup(rawEndpoint: string | null | undefined): string {
	if (!rawEndpoint) return 'other';
	const cleaned = rawEndpoint.replace(/^\/+/, '').replace(/^api\//, '').split('?', 1)[0];
	if (EXACT_ENDPOINTS.has(cleaned)) return cleaned;
	if (cleaned === 'chat/history-combined') return 'chat/history';
	if (cleaned === 'notes/children-previews') return 'notes/children';
	if (cleaned.startsWith('chat/')) return 'chat/*';
	if (cleaned.startsWith('channels/')) return 'channels/*';
	if (cleaned.startsWith('drive/')) return 'drive/*';
	if (cleaned.startsWith('admin/')) return 'admin/*';
	return 'other';
}

export function normalizeClsRegion(raw: string | null | undefined): TelemetryClsRegion {
	if (raw && CLS_REGION_SET.has(raw)) return raw as TelemetryClsRegion;
	return 'other';
}

export function normalizeCrashErrorType(err: unknown, fallback: TelemetryCrashErrorType = 'Other'): TelemetryCrashErrorType {
	if (fallback === 'RenderBoundary' || fallback === 'UnhandledRejection') {
		if (err && typeof err === 'object' && 'name' in err) {
			const n = String((err as { name?: unknown }).name);
			if (n === 'ChunkLoadError') return 'ChunkLoadError';
			if (n === 'TypeError') return 'TypeError';
			if (n === 'ReferenceError') return 'ReferenceError';
			if (n === 'RangeError') return 'RangeError';
		}
		return fallback;
	}
	const name = err instanceof Error
		? err.name
		: (err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '');
	const msg = err instanceof Error
		? err.message
		: (err && typeof err === 'object' && 'message' in err ? String((err as { message?: unknown }).message) : '');
	if (name === 'ChunkLoadError' || /Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg)) {
		return 'ChunkLoadError';
	}
	if (name === 'TypeError') return 'TypeError';
	if (name === 'ReferenceError') return 'ReferenceError';
	if (name === 'RangeError') return 'RangeError';
	return fallback;
}

export function sanitizeFrontendErrorText(raw: string, maxLen = 160): string {
	let s = raw
		.replace(/(https?:\/\/[^\s"'<>?]+|\/[^\s"'<>?]*)\?[^\s"'<>)]+/gi, '$1?<redacted>')
		.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s@"'<>]*:[^/\s@"'<>]*)@/gi, '$1<redacted>@')
		.replace(/\b(Bearer|Basic|Digest|Token)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 <redacted>')
		.replace(/["']?\b(authorization)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|(?:(?:Bearer|Basic|Digest|Token)\s+)?[^\s,;'"}\]]+)/gi, '$1=<redacted>')
		.replace(/["']?\b(cookie|set-cookie)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s;\r\n"'}\]]+(?:;\s*[^=\s;\r\n"'}\]]+=[^\s;\r\n"'}\]]+)*)/gi, '$1=<redacted>')
		.replace(/["']?\b(token|password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key|credentials?)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"',;}{]+)/gi, '$1=<redacted>')
		.replace(/"i"\s*:\s*"(?:\\.|[^"\\])*(?:"|$)/g, '"i":"<redacted>"')
		.replace(/https?:\/\/[^/\s"'<>)]+(\/[^\s"'<>)]*)/gi, '$1')
		.replace(/(^|[\s(/])@[A-Za-z0-9_.-]{1,}(?:@[A-Za-z0-9.-]+)?/g, '$1@<user>')
		.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
		.replace(/\s+/g, ' ')
		.trim();
	if (s.length > maxLen) {
		s = `${s.slice(0, maxLen - 1)}…`;
	}
	return s;
}

function normalizeStackFrameLine(line: string): string {
	return sanitizeFrontendErrorText(line.trim(), 140);
}

export function extractFrontendCrashDetail(
	err: unknown,
	opts?: {
		fallbackMessage?: string;
		filename?: string;
		lineno?: number;
		colno?: number;
		componentHint?: string;
	},
): { message: string; topFrame: string; stack: string } {
	let rawMsg = '';
	let rawStack = '';

	if (err instanceof Error) {
		rawMsg = err.message || err.name || '';
		rawStack = typeof err.stack === 'string' ? err.stack : '';
	} else if (err && typeof err === 'object') {
		const rec = err as Record<string, unknown>;
		const code = typeof rec.code === 'string' ? rec.code : '';
		const msg = typeof rec.message === 'string' ? rec.message : '';
		const status = typeof rec.httpStatusCode === 'number'
			? rec.httpStatusCode
			: (typeof rec.status === 'number' ? rec.status : null);
		if (code && msg) rawMsg = `${code}: ${msg}`;
		else if (msg) rawMsg = msg;
		else if (code) rawMsg = status ? `${code} (${status})` : code;
		else if (status) rawMsg = `HTTP ${status}`;
		if (typeof rec.stack === 'string') rawStack = rec.stack;
	} else if (typeof err === 'string') {
		rawMsg = err;
	}

	if (!rawMsg && opts?.fallbackMessage) {
		rawMsg = opts.fallbackMessage;
	}
	const message = sanitizeFrontendErrorText(rawMsg || 'Unknown error', 160);

	const stackLines: string[] = [];
	if (rawStack) {
		for (const rawLine of rawStack.split('\n')) {
			const trimmed = rawLine.trim();
			if (!trimmed) continue;
			// Match Chrome/Edge (`at fn (url:line:col)`), Firefox/Safari (`fn@url:line:col`)
			if (trimmed.startsWith('at ') || /@.*:\d+/.test(trimmed)) {
				stackLines.push(normalizeStackFrameLine(trimmed));
				if (stackLines.length >= 3) break;
			}
		}
	}

	let topFrame = stackLines[0] ?? '';
	if (!topFrame && opts?.filename) {
		const loc = typeof opts.lineno === 'number' && opts.lineno > 0
			? `:${opts.lineno}${typeof opts.colno === 'number' && opts.colno > 0 ? `:${opts.colno}` : ''}`
			: '';
		topFrame = normalizeStackFrameLine(`${opts.filename}${loc}`);
	}

	const hint = opts?.componentHint ? sanitizeFrontendErrorText(opts.componentHint, 60) : '';
	if (hint) {
		topFrame = topFrame ? `[${hint}] ${topFrame}` : `[${hint}]`;
		if (topFrame.length > 120) topFrame = `${topFrame.slice(0, 119)}…`;
	} else if (topFrame.length > 120) {
		topFrame = `${topFrame.slice(0, 119)}…`;
	}

	let stack = stackLines.join('\n');
	if (stack.length > 480) {
		stack = `${stack.slice(0, 479)}…`;
	}

	return { message, topFrame, stack };
}

export function detectPlatform(): TelemetryPlatform {
	if (typeof navigator === 'undefined') return 'desktop-other';
	const ua = navigator.userAgent || '';
	const isMobile = detectClientDeviceFormFactor() === 'mobile';
	const isTouchMac = /Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;

	const isGecko = /Firefox\//i.test(ua) && !/Seamonkey\//i.test(ua);
	const isChromium = /Chrome\/|Chromium\/|Edg\/|OPR\/|CriOS\//i.test(ua);
	const isWebKit = /AppleWebKit\//i.test(ua) && !isChromium && !isGecko;
	const isIosWebKit = isTouchMac || /iPhone|iPad|iPod/i.test(ua);

	if (isMobile) {
		if (isIosWebKit || isWebKit) return 'mobile-webkit';
		if (isChromium) return 'mobile-chromium';
		return 'mobile-other';
	}
	if (isChromium) return 'desktop-chromium';
	if (isWebKit) return 'desktop-webkit';
	if (isGecko) return 'desktop-gecko';
	return 'desktop-other';
}

export function detectHardwareProfile(): {
	os: TelemetryOsFamily;
	browser: TelemetryBrowserFamily;
	cpuTier: TelemetryCpuTier;
	memTier: TelemetryMemTier;
} {
	if (typeof navigator === 'undefined') {
		return { os: 'other', browser: 'other', cpuTier: 'unknown', memTier: 'unknown' };
	}
	const ua = navigator.userAgent || '';
	const isTouchMac = /Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;

	let os: TelemetryOsFamily = 'other';
	if (isTouchMac || /iPhone|iPad|iPod/i.test(ua)) os = 'ios';
	else if (/Android/i.test(ua)) os = 'android';
	else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macos';
	else if (/Windows/i.test(ua)) os = 'windows';
	else if (/Linux/i.test(ua)) os = 'linux';

	let browser: TelemetryBrowserFamily = 'other';
	if (/Edg\/|EdgA\/|EdgiOS\//i.test(ua)) browser = 'edge';
	else if (/Firefox\/|FxiOS\//i.test(ua)) browser = 'firefox';
	else if (/Chrome\/|Chromium\/|CriOS\//i.test(ua)) browser = 'chrome';
	else if (/Safari\//i.test(ua) || (os === 'ios' && /AppleWebKit\//i.test(ua))) browser = 'safari';

	const cores = typeof navigator.hardwareConcurrency === 'number' && Number.isFinite(navigator.hardwareConcurrency)
		? navigator.hardwareConcurrency
		: 0;
	let cpuTier: TelemetryCpuTier = 'unknown';
	if (cores > 0) {
		if (cores <= 4) cpuTier = '<=4';
		else if (cores <= 8) cpuTier = '5-8';
		else cpuTier = '>8';
	}

	const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	let memTier: TelemetryMemTier = 'unknown';
	if (typeof mem === 'number' && Number.isFinite(mem) && mem > 0) {
		if (mem <= 2) memTier = '<=2g';
		else if (mem <= 4) memTier = '4g';
		else memTier = '>=8g';
	}

	return { os, browser, cpuTier, memTier };
}

type NetworkConnectionLike = {
	effectiveType?: string;
	rtt?: number;
};

export function detectNetClass(): TelemetryNetClass {
	if (typeof navigator === 'undefined') return 'unknown';
	const conn = (navigator as Navigator & { connection?: NetworkConnectionLike }).connection;
	if (!conn) return 'unknown';
	const eff = conn.effectiveType;
	const rtt = typeof conn.rtt === 'number' && Number.isFinite(conn.rtt) ? conn.rtt : undefined;
	if (eff === 'slow-2g' || eff === '2g' || eff === '3g' || (rtt !== undefined && rtt >= 400)) {
		return 'slow';
	}
	if (eff === '4g') {
		if (rtt !== undefined && rtt > 0 && rtt <= 80) return 'fast';
		return 'medium';
	}
	if (rtt !== undefined && rtt > 0) {
		return rtt <= 80 ? 'fast' : (rtt >= 400 ? 'slow' : 'medium');
	}
	return 'unknown';
}

const MEDIA_PROXY_ROOT_PATH_RE = /^\/(?:image|static|preview|avatar|emoji|svg)\.(?:webp|png)$/i;

export function classifyMediaUrl(
	urlStr: string,
	opts?: { isMediaElement?: boolean; pageOrigin?: string; mediaProxy?: string | null },
): TelemetryMediaGroup | null {
	try {
		if (!urlStr || urlStr.startsWith('data:') || urlStr.startsWith('blob:')) return null;
		const pageOrigin = opts?.pageOrigin ?? (typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
		const url = new URL(urlStr, pageOrigin);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
		const p = url.pathname;
		let matchesConfiguredMediaProxy = false;
		let configuredProxyPath = '';
		if (typeof opts?.mediaProxy === 'string' && opts.mediaProxy.trim().length > 0) {
			try {
				const proxyUrl = new URL(opts.mediaProxy.trim(), pageOrigin);
				const proxyPath = proxyUrl.pathname.replace(/\/+$/, '');
				if ((proxyUrl.protocol === 'https:' || proxyUrl.protocol === 'http:') && !(proxyUrl.origin === pageOrigin && proxyPath === '')) {
					configuredProxyPath = proxyPath;
					matchesConfiguredMediaProxy = url.origin === proxyUrl.origin && (proxyPath === '' || p === proxyPath || p.startsWith(`${proxyPath}/`));
				}
			} catch {
			}
		}
		const isExplicitMediaProxy = (matchesConfiguredMediaProxy && configuredProxyPath !== '')
			|| p.startsWith('/proxy/')
			|| p.includes('/proxy/')
			|| (MEDIA_PROXY_ROOT_PATH_RE.test(p) && url.searchParams.has('url'));
		const isObjectStoragePath = p.startsWith('/files/') || p.includes('/drive/');
		const isEmoji = p.includes('/emoji')
			|| p.includes('/twemoji')
			|| p.includes('/fluent-emoji')
			|| url.searchParams.get('emoji') === '1'
			|| url.searchParams.get('badge') === '1';
		if (isEmoji) return 'emoji';
		if (isExplicitMediaProxy) return 'proxy';
		if (isObjectStoragePath) return 'drive';
		if (matchesConfiguredMediaProxy) return 'proxy';
		if (opts?.isMediaElement && url.origin !== pageOrigin) return 'drive';
		return null;
	} catch {
		return null;
	}
}
