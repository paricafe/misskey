/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const TELEMETRY_SCHEMA_VERSION = 1 as const;

export const TELEMETRY_CLIENTS = [
	'pakki-web-pc',
	'pakki-web-mobile',
	'pakki-pwa-pc',
	'pakki-pwa-mobile',
	'classic-web-pc',
	'classic-web-mobile',
	'classic-pwa-pc',
	'classic-pwa-mobile',
] as const;
export type TelemetryClient = typeof TELEMETRY_CLIENTS[number];

export const TELEMETRY_PC_CLIENTS = [
	'pakki-web-pc',
	'pakki-pwa-pc',
	'classic-web-pc',
	'classic-pwa-pc',
] as const satisfies readonly TelemetryClient[];

export const TELEMETRY_MOBILE_CLIENTS = [
	'pakki-web-mobile',
	'pakki-pwa-mobile',
	'classic-web-mobile',
	'classic-pwa-mobile',
] as const satisfies readonly TelemetryClient[];

export const TELEMETRY_LEGACY_CLIENTS = ['pakki-web', 'pakki-pwa', 'classic-web', 'classic-pwa'] as const;
const LEGACY_CLIENT_SET = new Set<string>(TELEMETRY_LEGACY_CLIENTS);

export const TELEMETRY_PLATFORMS = [
	'mobile-webkit',
	'mobile-chromium',
	'mobile-other',
	'desktop-chromium',
	'desktop-webkit',
	'desktop-gecko',
	'desktop-other',
] as const;
export type TelemetryPlatform = typeof TELEMETRY_PLATFORMS[number];

export const TELEMETRY_NET_CLASSES = ['slow', 'medium', 'fast', 'unknown'] as const;
export type TelemetryNetClass = typeof TELEMETRY_NET_CLASSES[number];

export const TELEMETRY_ROUTE_GROUPS = [
	'timeline:home',
	'note:detail',
	'user:profile',
	'chat:list',
	'chat:conversation',
	'notifications',
	'list',
	'clips',
	'drive',
	'explore',
	'settings',
	'admin',
	'other',
] as const;
export type TelemetryRouteGroup = typeof TELEMETRY_ROUTE_GROUPS[number];

export const TELEMETRY_ENDPOINT_GROUPS = [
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
	'chat/*',
	'channels/*',
	'drive/*',
	'admin/*',
	'other',
] as const;
export type TelemetryEndpointGroup = typeof TELEMETRY_ENDPOINT_GROUPS[number];

export const TELEMETRY_ACTION_GROUPS = [
	'react',
	'compose',
	'lightbox',
	'emoji_picker',
	'pull_refresh',
	'foldable_toggle',
] as const;
export type TelemetryActionGroup = typeof TELEMETRY_ACTION_GROUPS[number];

export const TELEMETRY_CLS_REGIONS = [
	'timeline-item',
	'reply-ancestor',
	'media',
	'foldable',
	'banner',
	'other',
] as const;
export type TelemetryClsRegion = typeof TELEMETRY_CLS_REGIONS[number];

export const TELEMETRY_MEDIA_GROUPS = ['drive', 'proxy', 'emoji'] as const;
export type TelemetryMediaGroup = typeof TELEMETRY_MEDIA_GROUPS[number];

export const TELEMETRY_OUTBOX_KINDS = ['reaction', 'intent'] as const;
export type TelemetryOutboxKind = typeof TELEMETRY_OUTBOX_KINDS[number];

export const TELEMETRY_OS_FAMILIES = ['ios', 'android', 'macos', 'windows', 'linux', 'other'] as const;
export const TELEMETRY_BROWSER_FAMILIES = ['safari', 'chrome', 'edge', 'firefox', 'other'] as const;
export const TELEMETRY_CPU_TIERS = ['<=4', '5-8', '>8', 'unknown'] as const;
export const TELEMETRY_MEM_TIERS = ['<=2g', '4g', '>=8g', 'unknown'] as const;
export const TELEMETRY_ORIGIN_TYPES = ['primary', 'mirror'] as const;
export type TelemetryOriginType = typeof TELEMETRY_ORIGIN_TYPES[number];

export const TELEMETRY_CRASH_ERROR_TYPES = [
	'TypeError',
	'ReferenceError',
	'RangeError',
	'ChunkLoadError',
	'RenderBoundary',
	'UnhandledRejection',
	'Other',
] as const;
export type TelemetryCrashErrorType = typeof TELEMETRY_CRASH_ERROR_TYPES[number];

// Upper bounds for each bin (last bin is +Inf, stored as null in definition and 'inf' in wire format)
export const LATENCY_BIN_BOUNDS = [50, 100, 200, 300, 500, 800, 1200, 2000, 3000, 5000, 8000, 15000, 30000, null] as const;
export const INTERACTION_BIN_BOUNDS = [16, 33, 50, 100, 150, 200, 300, 500, 800, 1200, 2000, 3000, 5000, null] as const;
export const RATIO_BIN_BOUNDS = [10, 25, 50, 100, 150, 250, 400, 600, 800, 1000, null] as const;
export const MEMORY_BIN_BOUNDS = [16, 32, 64, 128, 256, 384, 512, 768, 1024, 1536, 2048, null] as const;

export type HistogramBinKind = 'latency' | 'interaction' | 'ratio' | 'memory';
export type ScopeKind = 'route' | 'endpoint' | 'action' | 'cls_region' | 'media' | 'outbox' | 'crash' | 'env_os' | 'env_browser' | 'env_cpu' | 'env_mem' | 'origin' | 'global';

export interface HistogramMetricSpec {
	binKind: HistogramBinKind;
	scopeKind: ScopeKind;
	maxValue: number;
	serverOnly?: boolean;
}

export interface CounterMetricSpec {
	scopeKind: ScopeKind;
	maxPerBatch: number;
	serverOnly?: boolean;
}

export const HISTOGRAM_METRIC_SPECS = {
	boot_ttfb_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	boot_css_ready_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	boot_app_mount_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	boot_splash_dismiss_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	boot_first_note_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	cwv_fcp_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	cwv_lcp_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	cwv_cls_x1000: { binKind: 'ratio', scopeKind: 'route', maxValue: 10_000 },
	cls_region_shift_x1000: { binKind: 'ratio', scopeKind: 'cls_region', maxValue: 10_000 },
	nav_switch_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	nav_chunk_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 120_000 },
	scroll_restore_ms: { binKind: 'latency', scopeKind: 'route', maxValue: 60_000 },
	chunk_load_ms: { binKind: 'latency', scopeKind: 'global', maxValue: 120_000 },
	inp_ms: { binKind: 'interaction', scopeKind: 'route', maxValue: 60_000 },
	action_inp_ms: { binKind: 'interaction', scopeKind: 'action', maxValue: 60_000 },
	blocking_ms_per_min: { binKind: 'interaction', scopeKind: 'route', maxValue: 60_000 },
	scroll_jank_ratio_x1000: { binKind: 'ratio', scopeKind: 'route', maxValue: 1_000 },
	tl_sync_recover_ms: { binKind: 'latency', scopeKind: 'global', maxValue: 120_000 },
	upload_duration_ms: { binKind: 'latency', scopeKind: 'global', maxValue: 120_000 },
	api_latency_ms: { binKind: 'latency', scopeKind: 'endpoint', maxValue: 120_000 },
	api_server_ms: { binKind: 'latency', scopeKind: 'endpoint', maxValue: 120_000 },
	api_network_ms: { binKind: 'latency', scopeKind: 'endpoint', maxValue: 120_000 },
	ws_connect_ms: { binKind: 'latency', scopeKind: 'global', maxValue: 120_000 },
	ws_pong_rtt_ms: { binKind: 'latency', scopeKind: 'global', maxValue: 60_000 },
	ws_resume_recover_ms: { binKind: 'latency', scopeKind: 'global', maxValue: 120_000 },
	media_load_ms: { binKind: 'latency', scopeKind: 'media', maxValue: 120_000 },
	http_cache_hit_ratio_x1000: { binKind: 'ratio', scopeKind: 'global', maxValue: 1_000 },
	outbox_commit_ms: { binKind: 'latency', scopeKind: 'outbox', maxValue: 120_000 },
	pwa_handoff_ms: { binKind: 'latency', scopeKind: 'global', maxValue: 60_000 },
	js_heap_mb: { binKind: 'memory', scopeKind: 'global', maxValue: 16_384 },
	storage_usage_mb: { binKind: 'memory', scopeKind: 'global', maxValue: 65_536 },
	origin_boot_ttfb_ms: { binKind: 'latency', scopeKind: 'origin', maxValue: 120_000, serverOnly: true },
	origin_boot_first_note_ms: { binKind: 'latency', scopeKind: 'origin', maxValue: 120_000, serverOnly: true },
	origin_cwv_lcp_ms: { binKind: 'latency', scopeKind: 'origin', maxValue: 120_000, serverOnly: true },
	origin_inp_ms: { binKind: 'interaction', scopeKind: 'origin', maxValue: 60_000, serverOnly: true },
	origin_api_latency_ms: { binKind: 'latency', scopeKind: 'origin', maxValue: 120_000, serverOnly: true },
	origin_api_server_ms: { binKind: 'latency', scopeKind: 'origin', maxValue: 120_000, serverOnly: true },
	origin_api_network_ms: { binKind: 'latency', scopeKind: 'origin', maxValue: 120_000, serverOnly: true },
} as const satisfies Record<string, HistogramMetricSpec>;

export type HistogramMetricName = keyof typeof HISTOGRAM_METRIC_SPECS;

export const COUNTER_METRIC_SPECS = {
	scroll_restore_aborted: { scopeKind: 'route', maxPerBatch: 100 },
	boot_hang: { scopeKind: 'global', maxPerBatch: 5 },
	boot_gate_timeout: { scopeKind: 'global', maxPerBatch: 10 },
	chunk_retry: { scopeKind: 'global', maxPerBatch: 100 },
	chunk_fail: { scopeKind: 'global', maxPerBatch: 100 },
	preload_recovery: { scopeKind: 'global', maxPerBatch: 20 },
	sw_shell_hit: { scopeKind: 'global', maxPerBatch: 20 },
	sw_shell_skew_evict: { scopeKind: 'global', maxPerBatch: 20 },
	sw_boot_prefetch_hit: { scopeKind: 'global', maxPerBatch: 20 },
	sw_boot_prefetch_miss: { scopeKind: 'global', maxPerBatch: 20 },
	sw_boot_prefetch_fail: { scopeKind: 'global', maxPerBatch: 20 },
	tl_snapshot_hit: { scopeKind: 'global', maxPerBatch: 50 },
	tl_snapshot_err: { scopeKind: 'global', maxPerBatch: 50 },
	loaf_over_100ms: { scopeKind: 'route', maxPerBatch: 500 },
	loaf_over_250ms: { scopeKind: 'route', maxPerBatch: 500 },
	loaf_js_heavy: { scopeKind: 'route', maxPerBatch: 500 },
	loaf_render_heavy: { scopeKind: 'route', maxPerBatch: 500 },
	scroll_frames_dropped: { scopeKind: 'route', maxPerBatch: 2000 },
	perf_sampled: { scopeKind: 'global', maxPerBatch: 1 },
	tl_sync_fail: { scopeKind: 'global', maxPerBatch: 100 },
	tl_cache_fallback: { scopeKind: 'global', maxPerBatch: 100 },
	tl_retry_ok: { scopeKind: 'global', maxPerBatch: 100 },
	tl_retry_fail: { scopeKind: 'global', maxPerBatch: 100 },
	ws_initial_attempt: { scopeKind: 'global', maxPerBatch: 100 },
	ws_initial_fail: { scopeKind: 'global', maxPerBatch: 100 },
	ws_initial_recovered: { scopeKind: 'global', maxPerBatch: 100 },
	upload_ok: { scopeKind: 'global', maxPerBatch: 100 },
	upload_fail: { scopeKind: 'global', maxPerBatch: 100 },
	upload_stall: { scopeKind: 'global', maxPerBatch: 100 },
	upload_cancel: { scopeKind: 'global', maxPerBatch: 100 },
	upload_network: { scopeKind: 'global', maxPerBatch: 100 },
	upload_4xx: { scopeKind: 'global', maxPerBatch: 100 },
	upload_5xx: { scopeKind: 'global', maxPerBatch: 100 },
	api_err_429: { scopeKind: 'endpoint', maxPerBatch: 500 },
	api_network_error: { scopeKind: 'endpoint', maxPerBatch: 500 },
	api_stream_error: { scopeKind: 'endpoint', maxPerBatch: 500 },
	api_total: { scopeKind: 'endpoint', maxPerBatch: 1000 },
	api_failed: { scopeKind: 'endpoint', maxPerBatch: 1000 },
	api_retry: { scopeKind: 'endpoint', maxPerBatch: 500 },
	api_timeout: { scopeKind: 'endpoint', maxPerBatch: 500 },
	api_err_4xx: { scopeKind: 'endpoint', maxPerBatch: 500 },
	api_err_5xx: { scopeKind: 'endpoint', maxPerBatch: 500 },
	api_invalid_json: { scopeKind: 'endpoint', maxPerBatch: 500 },
	api_dedup_saved: { scopeKind: 'endpoint', maxPerBatch: 1000 },
	ws_fg_disconnect: { scopeKind: 'global', maxPerBatch: 100 },
	ws_probe_timeout_reconnect: { scopeKind: 'global', maxPerBatch: 100 },
	media_fail: { scopeKind: 'media', maxPerBatch: 500 },
	outbox_enqueue: { scopeKind: 'outbox', maxPerBatch: 500 },
	outbox_retry: { scopeKind: 'outbox', maxPerBatch: 500 },
	outbox_rollback: { scopeKind: 'outbox', maxPerBatch: 500 },
	pwa_handoff_ok: { scopeKind: 'global', maxPerBatch: 20 },
	pwa_handoff_fail: { scopeKind: 'global', maxPerBatch: 20 },
	ui_crash: { scopeKind: 'crash', maxPerBatch: 100 },
	env_os: { scopeKind: 'env_os', maxPerBatch: 10 },
	env_browser: { scopeKind: 'env_browser', maxPerBatch: 10 },
	env_cpu_tier: { scopeKind: 'env_cpu', maxPerBatch: 10 },
	env_mem_tier: { scopeKind: 'env_mem', maxPerBatch: 10 },
	origin_batches: { scopeKind: 'origin', maxPerBatch: 1, serverOnly: true },
	origin_page_starts: { scopeKind: 'origin', maxPerBatch: 10, serverOnly: true },
	origin_api_total: { scopeKind: 'origin', maxPerBatch: 10_000, serverOnly: true },
	origin_api_failed: { scopeKind: 'origin', maxPerBatch: 10_000, serverOnly: true },
	origin_api_timeout: { scopeKind: 'origin', maxPerBatch: 10_000, serverOnly: true },
	origin_api_retry_obs: { scopeKind: 'origin', maxPerBatch: 10_000, serverOnly: true },
	origin_api_retried: { scopeKind: 'origin', maxPerBatch: 10_000, serverOnly: true },
	origin_tl_sync_fail: { scopeKind: 'origin', maxPerBatch: 100, serverOnly: true },
} as const satisfies Record<string, CounterMetricSpec>;

const RETRY_REASONS = ['gateway', 'timeout', 'network', 'stream'] as const;
type RetryMetric = `api_retry_${typeof RETRY_REASONS[number] | 'observed' | 'recovered'}`;
export type CounterMetricName = keyof typeof COUNTER_METRIC_SPECS | RetryMetric;

export const MAX_HISTOGRAMS_PER_BATCH = 32;
export const MAX_COUNTERS_PER_BATCH = 32;
export const MAX_CRASH_SAMPLES_PER_BATCH = 5;
export const MAX_CRASH_SAMPLE_COUNT = 50;
export const MAX_SAMPLES_PER_HISTOGRAM_BATCH = 2000;
export const LOW_CONFIDENCE_SAMPLE_THRESHOLD = 30;

export const TELEMETRY_BUDGETS = {
	boot_first_note_ms_p75: 1500,
	nav_switch_ms_p75: 300,
	inp_ms_p75: 200,
	cwv_lcp_ms_p75: 2500,
	cwv_cls_x1000_p75: 100,
	api_latency_ms_p95: 800,
	api_error_rate_pct: 2.0,
	api_retry_rate_pct: 1.0,
	chunk_fail_count_24h: 10,
} as const;

const CLIENT_SET = new Set<string>(TELEMETRY_CLIENTS);
const PLATFORM_SET = new Set<string>(TELEMETRY_PLATFORMS);
const NET_CLASS_SET = new Set<string>(TELEMETRY_NET_CLASSES);
const ROUTE_SET = new Set<string>(TELEMETRY_ROUTE_GROUPS);
const ENDPOINT_SET = new Set<string>(TELEMETRY_ENDPOINT_GROUPS);
const ACTION_SET = new Set<string>(TELEMETRY_ACTION_GROUPS);
const CLS_REGION_SET = new Set<string>(TELEMETRY_CLS_REGIONS);
const MEDIA_SET = new Set<string>(TELEMETRY_MEDIA_GROUPS);
const OUTBOX_SET = new Set<string>(TELEMETRY_OUTBOX_KINDS);
const CRASH_ERR_SET = new Set<string>(TELEMETRY_CRASH_ERROR_TYPES);
const OS_SET = new Set<string>(TELEMETRY_OS_FAMILIES);
const BROWSER_SET = new Set<string>(TELEMETRY_BROWSER_FAMILIES);
const CPU_SET = new Set<string>(TELEMETRY_CPU_TIERS);
const MEM_SET = new Set<string>(TELEMETRY_MEM_TIERS);

export function normalizeTelemetryClient(client: string, platform?: string): TelemetryClient | null {
	if (CLIENT_SET.has(client)) {
		return client as TelemetryClient;
	}
	if (LEGACY_CLIENT_SET.has(client)) {
		const suffix = typeof platform === 'string' && platform.startsWith('mobile-') ? 'mobile' : 'pc';
		return `${client}-${suffix}` as TelemetryClient;
	}
	return null;
}

export function getBinBounds(binKind: HistogramBinKind): readonly (number | null)[] {
	switch (binKind) {
		case 'latency':
			return LATENCY_BIN_BOUNDS;
		case 'interaction':
			return INTERACTION_BIN_BOUNDS;
		case 'ratio':
			return RATIO_BIN_BOUNDS;
		case 'memory':
			return MEMORY_BIN_BOUNDS;
	}
}

export function getBinWireKey(bound: number | null): string {
	return bound === null ? 'inf' : String(bound);
}

export function normalizeVersion(raw: unknown): string {
	if (typeof raw !== 'string') return 'other';
	const trimmed = raw.trim().slice(0, 32);
	if (!/^[0-9A-Za-z._-]{1,32}$/.test(trimmed)) return 'other';
	return trimmed;
}

export function normalizeScope(scopeKind: ScopeKind, raw: unknown): string {
	if (scopeKind === 'global') return 'global';
	if (typeof raw !== 'string') {
		return scopeKind === 'crash' ? 'other:Other' : 'other';
	}
	const s = raw.trim();
	switch (scopeKind) {
		case 'route':
			return ROUTE_SET.has(s) ? s : 'other';
		case 'endpoint':
			if (ENDPOINT_SET.has(s)) return s;
			if (s.startsWith('chat/')) return 'chat/*';
			if (s.startsWith('channels/')) return 'channels/*';
			if (s.startsWith('drive/')) return 'drive/*';
			if (s.startsWith('admin/')) return 'admin/*';
			return 'other';
		case 'action':
			return ACTION_SET.has(s) ? s : 'react';
		case 'cls_region':
			return CLS_REGION_SET.has(s) ? s : 'other';
		case 'media':
			return MEDIA_SET.has(s) ? s : 'proxy';
		case 'outbox':
			return OUTBOX_SET.has(s) ? s : 'intent';
		case 'env_os':
			return OS_SET.has(s) ? s : 'other';
		case 'env_browser':
			return BROWSER_SET.has(s) ? s : 'other';
		case 'env_cpu':
			return CPU_SET.has(s) ? s : 'unknown';
		case 'env_mem':
			return MEM_SET.has(s) ? s : 'unknown';
		case 'origin':
			return s === 'primary' || s === 'mirror' ? s : 'primary';
		case 'crash': {
			const idx = s.lastIndexOf(':');
			if (idx <= 0) return 'other:Other';
			const routePart = s.slice(0, idx);
			const errPart = s.slice(idx + 1);
			const normRoute = ROUTE_SET.has(routePart) ? routePart : 'other';
			const normErr = CRASH_ERR_SET.has(errPart) ? errPart : 'Other';
			return `${normRoute}:${normErr}`;
		}
	}
}

export interface NormalizedHistogramEntry {
	name: HistogramMetricName;
	scope: string;
	bins: number[];
	count: number;
	sum: number;
	max: number;
}

export interface NormalizedCounterEntry {
	name: CounterMetricName;
	scope: string;
	value: number;
}

export interface NormalizedCrashSample {
	route: TelemetryRouteGroup;
	errorType: TelemetryCrashErrorType;
	message: string;
	topFrame: string;
	stack: string;
	count: number;
}

export interface NormalizedTelemetryBatch {
	ctx: {
		client: TelemetryClient;
		version: string;
		platform: TelemetryPlatform;
		netClass: TelemetryNetClass;
	};
	histograms: NormalizedHistogramEntry[];
	counters: NormalizedCounterEntry[];
	crashSamples: NormalizedCrashSample[];
	droppedEntries: number;
	droppedRetryRequests: number;
}

function appendRetryDetails(
	counters: NormalizedCounterEntry[],
	scope: string,
	total: number,
	raw: unknown,
	available: number,
): boolean {
	if (raw === undefined) return true;
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
	const details = raw as Record<string, unknown>;
	const entries: NormalizedCounterEntry[] = [];
	let retried = 0;
	for (const reason of RETRY_REASONS) {
		const n = details[reason];
		if (n === undefined) continue;
		if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return false;
		retried += n;
		if (retried > total) return false;
		entries.push({ name: `api_retry_${reason}`, scope, value: n });
	}
	const recovered = details.recovered;
	if (recovered !== undefined) {
		if (typeof recovered !== 'number' || !Number.isInteger(recovered) || recovered <= 0 || recovered > retried) return false;
		entries.push({ name: 'api_retry_recovered', scope, value: recovered });
	}
	if (entries.length > available) return false;
	counters.push(...entries);
	return true;
}

export function validateAndNormalizeIngestPayload(
	raw: unknown,
): NormalizedTelemetryBatch | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const body = raw as Record<string, unknown>;
	if (body.schemaVersion !== TELEMETRY_SCHEMA_VERSION) return null;

	const ctxRaw = body.ctx;
	if (!ctxRaw || typeof ctxRaw !== 'object' || Array.isArray(ctxRaw)) return null;
	const ctxObj = ctxRaw as Record<string, unknown>;
	if (typeof ctxObj.client !== 'string') return null;

	const platform: TelemetryPlatform = (typeof ctxObj.platform === 'string' && PLATFORM_SET.has(ctxObj.platform))
		? ctxObj.platform as TelemetryPlatform
		: 'desktop-other';

	const client = normalizeTelemetryClient(ctxObj.client, platform);
	if (!client) return null;

	const version = normalizeVersion(ctxObj.version);
	const netClass: TelemetryNetClass = (typeof ctxObj.netClass === 'string' && NET_CLASS_SET.has(ctxObj.netClass))
		? ctxObj.netClass as TelemetryNetClass
		: 'unknown';

	const histograms: NormalizedHistogramEntry[] = [];
	if (Array.isArray(body.histograms)) {
		const limit = Math.min(body.histograms.length, MAX_HISTOGRAMS_PER_BATCH);
		for (let i = 0; i < limit; i++) {
			const item = body.histograms[i];
			if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
			const rec = item as Record<string, unknown>;
			if (typeof rec.name !== 'string' || !Object.hasOwn(HISTOGRAM_METRIC_SPECS, rec.name)) continue;

			const name = rec.name as HistogramMetricName;
			const spec = HISTOGRAM_METRIC_SPECS[name];
			if ('serverOnly' in spec && spec.serverOnly) continue;
			const bounds = getBinBounds(spec.binKind);
			const bins = new Array<number>(bounds.length).fill(0);

			const rawBins = rec.bins;
			if (!rawBins || typeof rawBins !== 'object' || Array.isArray(rawBins)) continue;

			let totalCount = 0;
			const binMap = rawBins as Record<string, unknown>;
			for (let b = 0; b < bounds.length; b++) {
				const key = getBinWireKey(bounds[b]);
				const v = binMap[key];
				if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
					const n = Math.min(MAX_SAMPLES_PER_HISTOGRAM_BATCH, Math.trunc(v));
					bins[b] = n;
					totalCount += n;
				}
			}

			if (totalCount <= 0 || totalCount > MAX_SAMPLES_PER_HISTOGRAM_BATCH) continue;

			const rawMax = typeof rec.max === 'number' && Number.isFinite(rec.max) ? Math.max(0, Math.min(spec.maxValue, Math.round(rec.max))) : 0;
			const maxPossibleSum = totalCount * spec.maxValue;
			const rawSum = typeof rec.sum === 'number' && Number.isFinite(rec.sum)
				? Math.max(0, Math.min(maxPossibleSum, Math.round(rec.sum)))
				: 0;

			// Guard against invalid action scopes silently collapsing into 'react'
			if (spec.scopeKind === 'action' && (typeof rec.scope !== 'string' || !ACTION_SET.has(rec.scope.trim()))) {
				continue;
			}

			const scope = normalizeScope(spec.scopeKind, rec.scope);
			histograms.push({
				name,
				scope,
				bins,
				count: totalCount,
				sum: rawSum,
				max: rawMax,
			});
		}
	}

	const counters: NormalizedCounterEntry[] = [];
	let acceptedCounters = 0;
	let droppedRetryRequests = 0;
	if (Array.isArray(body.counters)) {
		const limit = Math.min(body.counters.length, MAX_COUNTERS_PER_BATCH);
		for (let i = 0; i < limit; i++) {
			const item = body.counters[i];
			if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
			const rec = item as Record<string, unknown>;
			if (typeof rec.name !== 'string' || !Object.hasOwn(COUNTER_METRIC_SPECS, rec.name)) continue;

			const name = rec.name as keyof typeof COUNTER_METRIC_SPECS;
			const spec = COUNTER_METRIC_SPECS[name];
			if ('serverOnly' in spec && spec.serverOnly) continue;
			if (typeof rec.value !== 'number' || !Number.isFinite(rec.value) || rec.value <= 0) continue;

			const value = Math.min(spec.maxPerBatch, Math.trunc(rec.value));
			if (value <= 0) continue;

			const scope = normalizeScope(spec.scopeKind, rec.scope);
			acceptedCounters++;
			if (name === 'api_total' && body.retryDetails === true) {
				const available = MAX_COUNTERS_PER_BATCH - counters.length - (limit - i);
				if (appendRetryDetails(counters, scope, value, rec.retry, available)) {
					counters.push({ name: 'api_retry_observed', scope, value });
					continue;
				}
				droppedRetryRequests += value;
			}
			counters.push({ name, scope, value });
		}
	}

	const crashSamples: NormalizedCrashSample[] = [];
	if (Array.isArray(body.crashSamples)) {
		const limit = Math.min(body.crashSamples.length, MAX_CRASH_SAMPLES_PER_BATCH);
		for (let i = 0; i < limit; i++) {
			const item = body.crashSamples[i];
			if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
			const rec = item as Record<string, unknown>;
			const route: TelemetryRouteGroup = typeof rec.route === 'string' && ROUTE_SET.has(rec.route.trim())
				? rec.route.trim() as TelemetryRouteGroup
				: 'other';
			const errorType: TelemetryCrashErrorType = typeof rec.errorType === 'string' && CRASH_ERR_SET.has(rec.errorType.trim())
				? rec.errorType.trim() as TelemetryCrashErrorType
				: 'Other';
			const message = typeof rec.message === 'string' ? rec.message.trim().slice(0, 160) : '';
			if (!message) continue;
			const topFrame = typeof rec.topFrame === 'string' ? rec.topFrame.trim().slice(0, 120) : '';
			const stack = typeof rec.stack === 'string' ? rec.stack.trim().slice(0, 480) : '';
			const rawCount = typeof rec.count === 'number' && Number.isFinite(rec.count) ? Math.trunc(rec.count) : 1;
			const count = Math.max(1, Math.min(MAX_CRASH_SAMPLE_COUNT, rawCount));
			crashSamples.push({ route, errorType, message, topFrame, stack, count });
		}
	}

	if (histograms.length === 0 && counters.length === 0 && crashSamples.length === 0) return null;

	return {
		ctx: { client, version, platform, netClass },
		histograms,
		counters,
		crashSamples,
		droppedEntries: (Array.isArray(body.histograms) ? body.histograms.length - histograms.length : 0)
			+ (Array.isArray(body.counters) ? body.counters.length - acceptedCounters : 0)
			+ (Array.isArray(body.crashSamples) ? body.crashSamples.length - crashSamples.length : 0),
		droppedRetryRequests,
	};
}

export interface QuantileSummary {
	count: number;
	avg: number;
	p50: number;
	p75: number;
	p95: number;
	p99: number;
	max: number;
	lowConfidence: boolean;
}

export function estimateQuantileFromBins(
	bins: readonly number[],
	bounds: readonly (number | null)[],
	totalCount: number,
	maxObserved: number,
	quantile: number,
): number {
	if (totalCount <= 0 || bins.length === 0) return 0;
	const target = quantile * totalCount;
	let cumulative = 0;
	let prevBound = 0;

	for (let i = 0; i < bounds.length; i++) {
		const binCount = bins[i] ?? 0;
		const upper = bounds[i];
		if (binCount > 0 && cumulative + binCount >= target) {
			const ratio = Math.min(1, Math.max(0, (target - cumulative) / binCount));
			if (upper === null) {
				const top = Math.max(prevBound, maxObserved);
				return Math.round(prevBound + ratio * (top - prevBound));
			}
			const effectiveUpper = maxObserved > 0 ? Math.min(upper, Math.max(prevBound, maxObserved)) : upper;
			return Math.round(prevBound + ratio * (effectiveUpper - prevBound));
		}
		cumulative += binCount;
		if (upper !== null) {
			prevBound = upper;
		}
	}

	return Math.round(maxObserved);
}

export function computeQuantileSummary(
	metric: HistogramMetricName,
	bins: readonly number[],
	count: number,
	sum: number,
	max: number,
): QuantileSummary {
	const spec = HISTOGRAM_METRIC_SPECS[metric];
	const bounds = getBinBounds(spec.binKind);
	if (count <= 0) {
		return {
			count: 0,
			avg: 0,
			p50: 0,
			p75: 0,
			p95: 0,
			p99: 0,
			max: 0,
			lowConfidence: true,
		};
	}
	if (sum === 0 && max === 0) {
		return {
			count,
			avg: 0,
			p50: 0,
			p75: 0,
			p95: 0,
			p99: 0,
			max: 0,
			lowConfidence: count < LOW_CONFIDENCE_SAMPLE_THRESHOLD,
		};
	}
	return {
		count,
		avg: Math.round(sum / count),
		p50: estimateQuantileFromBins(bins, bounds, count, max, 0.5),
		p75: estimateQuantileFromBins(bins, bounds, count, max, 0.75),
		p95: estimateQuantileFromBins(bins, bounds, count, max, 0.95),
		p99: estimateQuantileFromBins(bins, bounds, count, max, 0.99),
		max: Math.round(max),
		lowConfidence: count < LOW_CONFIDENCE_SAMPLE_THRESHOLD,
	};
}

export function mergeBins(target: number[], source: readonly number[]): number[] {
	const len = Math.max(target.length, source.length);
	while (target.length < len) target.push(0);
	for (let i = 0; i < source.length; i++) {
		target[i] += source[i] ?? 0;
	}
	return target;
}
