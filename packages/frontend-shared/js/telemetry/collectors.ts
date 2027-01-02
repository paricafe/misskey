/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	classifyMediaUrl,
	extractFrontendCrashDetail,
	normalizeClsRegion,
	normalizeCrashErrorType,
	normalizeEndpointGroup,
} from './protocol.js';
import type {
	CounterMetricName,
	HistogramMetricName,
	TelemetryActionGroup,
	TelemetryRouteGroup,
	WireCrashSample,
} from './protocol.js';

export interface CollectorCallbacks {
	recordHistogram: (name: HistogramMetricName, scope: string, value: number) => void;
	recordCounter: (name: CounterMetricName, scope: string, delta?: number) => void;
	recordCrashSample?: (sample: Omit<WireCrashSample, 'count'>) => void;
	getRouteGroup: () => TelemetryRouteGroup;
	getActiveAction: () => TelemetryActionGroup | null;
	isInitialVisible: () => boolean;
	getMediaProxy?: () => string | null;
}

function findClosestClsRegion(node: Node | null | undefined): string {
	let cur: Node | null | undefined = node;
	let depth = 0;
	while (cur && depth < 12) {
		if (cur instanceof Element) {
			const attr = cur.getAttribute('data-telemetry-region');
			if (attr) return normalizeClsRegion(attr);
		}
		cur = cur.parentNode;
		depth += 1;
	}
	return 'other';
}

const MAX_TOP_SLOW_INTERACTIONS = 25;

export class InpTracker {
	private totalInteractions = 0;
	private readonly recentIds = new Map<number, { duration: number; route: TelemetryRouteGroup }>();
	private readonly topSlow: Array<{ id: number; duration: number; route: TelemetryRouteGroup }> = [];
	private fallbackFirstInput: { duration: number; route: TelemetryRouteGroup } | null = null;

	public recordInteraction(interactionId: number, duration: number, route: TelemetryRouteGroup): void {
		if (!interactionId || !Number.isFinite(duration) || duration <= 0) return;

		const existingRecent = this.recentIds.get(interactionId);
		if (existingRecent) {
			if (duration <= existingRecent.duration) return;
			existingRecent.duration = duration;
			existingRecent.route = route;
			const slowIdx = this.topSlow.findIndex((item) => item.id === interactionId);
			if (slowIdx !== -1) {
				this.topSlow[slowIdx].duration = duration;
				this.topSlow[slowIdx].route = route;
				this.topSlow.sort((a, b) => b.duration - a.duration);
			} else {
				this.insertTopSlow(interactionId, duration, route);
			}
			return;
		}

		this.totalInteractions += 1;
		if (this.recentIds.size >= 64) {
			const oldest = this.recentIds.keys().next().value;
			if (oldest !== undefined) this.recentIds.delete(oldest);
		}
		this.recentIds.set(interactionId, { duration, route });
		this.insertTopSlow(interactionId, duration, route);
	}

	public recordFirstInput(duration: number, route: TelemetryRouteGroup): void {
		if (!Number.isFinite(duration) || duration <= 0) return;
		if (!this.fallbackFirstInput) {
			this.fallbackFirstInput = { duration, route };
		}
	}

	private insertTopSlow(id: number, duration: number, route: TelemetryRouteGroup): void {
		if (
			this.topSlow.length >= MAX_TOP_SLOW_INTERACTIONS
			&& duration <= this.topSlow[this.topSlow.length - 1].duration
		) {
			return;
		}
		this.topSlow.push({ id, duration, route });
		this.topSlow.sort((a, b) => b.duration - a.duration);
		if (this.topSlow.length > MAX_TOP_SLOW_INTERACTIONS) {
			this.topSlow.length = MAX_TOP_SLOW_INTERACTIONS;
		}
	}

	public finalizeAndReset(): { duration: number; route: TelemetryRouteGroup } | null {
		if (this.totalInteractions > 0 && this.topSlow.length > 0) {
			const idx = Math.min(this.topSlow.length - 1, Math.floor(this.totalInteractions / 50));
			const chosen = this.topSlow[idx];
			this.totalInteractions = 0;
			this.recentIds.clear();
			this.topSlow.length = 0;
			this.fallbackFirstInput = null;
			return chosen ? { duration: chosen.duration, route: chosen.route } : null;
		}
		if (this.fallbackFirstInput) {
			const res = this.fallbackFirstInput;
			this.fallbackFirstInput = null;
			return res;
		}
		return null;
	}
}

export function startWebVitalsAndResourceCollectors(cb: CollectorCallbacks): { flush: () => void; dispose: () => void } {
	if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') {
		return { flush: () => {}, dispose: () => {} };
	}

	const cleanups: Array<() => void> = [];
	const initialRoute = cb.getRouteGroup();
	const observers: PerformanceObserver[] = [];

	const observeSafe = (
		opts: PerformanceObserverInit,
		handler: (entries: PerformanceEntryList) => void,
	): boolean => {
		if (
			typeof opts.type === 'string'
			&& Array.isArray(PerformanceObserver.supportedEntryTypes)
			&& !PerformanceObserver.supportedEntryTypes.includes(opts.type)
		) {
			return false;
		}
		try {
			const po = new PerformanceObserver((list) => {
				handler(list.getEntries());
			});
			po.observe(opts);
			observers.push(po);
			return true;
		} catch {
			return false;
		}
	};

	// 1. Navigation Timing (TTFB relative to performance.timeOrigin for consistent boot waterfall)
	if (cb.isInitialVisible() && typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
		const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
		const nav = navEntries[0];
		if (nav && nav.responseStart > 0) {
			cb.recordHistogram('boot_ttfb_ms', initialRoute, nav.responseStart);
		}
	}

	// 2. FCP
	let fcpRecorded = false;
	if (cb.isInitialVisible()) {
		observeSafe({ type: 'paint', buffered: true }, (entries) => {
			if (fcpRecorded) return;
			for (const entry of entries) {
				if (entry.name === 'first-contentful-paint' && entry.startTime > 0) {
					fcpRecorded = true;
					cb.recordHistogram('cwv_fcp_ms', initialRoute, entry.startTime);
					break;
				}
			}
		});
	}

	// 3. LCP (finalize once on page hide or first input)
	let latestLcp = 0;
	let lcpFinalized = false;
	const finalizeLcp = () => {
		if (lcpFinalized || latestLcp <= 0) return;
		lcpFinalized = true;
		cb.recordHistogram('cwv_lcp_ms', initialRoute, latestLcp);
	};
	if (cb.isInitialVisible()) {
		observeSafe({ type: 'largest-contentful-paint', buffered: true }, (entries) => {
			if (lcpFinalized) return;
			for (const entry of entries) {
				if (entry.startTime > 0) latestLcp = entry.startTime;
			}
		});
	}

	let sessionCls = 0;
	let maxSessionCls = 0;
	let sessionStart = 0;
	let prevShiftTime = 0;
	let clsFinalized = false;
	let clsObserved = false;
	const finalizeCls = () => {
		if (clsFinalized) return;
		clsFinalized = true;
		if (maxSessionCls > 0 || (clsObserved && cb.isInitialVisible())) {
			cb.recordHistogram('cwv_cls_x1000', initialRoute, Math.round(maxSessionCls * 1000));
		}
	};

	if (cb.isInitialVisible()) {
		clsObserved = observeSafe({ type: 'layout-shift', buffered: true }, (entries) => {
			for (const raw of entries) {
				const entry = raw as PerformanceEntry & {
					value?: number;
					hadRecentInput?: boolean;
					sources?: Array<{ node?: Node | null }>;
				};
				if (entry.hadRecentInput || typeof entry.value !== 'number' || entry.value <= 0) continue;
				if (sessionStart === 0 || entry.startTime - prevShiftTime > 1000 || entry.startTime - sessionStart > 5000) {
					sessionStart = entry.startTime;
					sessionCls = entry.value;
				} else {
					sessionCls += entry.value;
				}
				prevShiftTime = entry.startTime;
				if (sessionCls > maxSessionCls) maxSessionCls = sessionCls;

				if (entry.value >= 0.01) {
					const region = findClosestClsRegion(entry.sources?.[0]?.node);
					cb.recordHistogram('cls_region_shift_x1000', region, Math.round(entry.value * 1000));
				}
			}
		});
	}

	// 5. Event Timing (standard INP preserving slowest candidates across arbitrarily long sessions)
	const inpTracker = new InpTracker();
	const finalizeInp = () => {
		const res = inpTracker.finalizeAndReset();
		if (res && res.duration > 0) {
			cb.recordHistogram('inp_ms', res.route, res.duration);
		}
	};

	observeSafe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit, (entries) => {
		for (const raw of entries) {
			const entry = raw as PerformanceEntry & { interactionId?: number };
			if (!entry.interactionId || entry.duration <= 0) continue;
			const route = cb.getRouteGroup();
			inpTracker.recordInteraction(entry.interactionId, entry.duration, route);
			const activeAction = cb.getActiveAction();
			if (activeAction) {
				cb.recordHistogram('action_inp_ms', activeAction, entry.duration);
			}
		}
	});

	observeSafe({ type: 'first-input', buffered: true }, (entries) => {
		const first = entries[0];
		if (!first || first.duration <= 0) return;
		inpTracker.recordFirstInput(first.duration, cb.getRouteGroup());
	});

	// 6. LoAF (preferred) with LongTask fallback
	let blockingAccumMs = 0;
	let blockingWindowStart = performance.now();
	const flushBlockingWindow = () => {
		const elapsedMin = Math.max(1 / 6, (performance.now() - blockingWindowStart) / 60_000);
		if (blockingAccumMs > 0) {
			cb.recordHistogram('blocking_ms_per_min', cb.getRouteGroup(), Math.round(blockingAccumMs / elapsedMin));
			blockingAccumMs = 0;
		}
		blockingWindowStart = performance.now();
	};
	const blockingTimer = window.setInterval(flushBlockingWindow, 60_000);
	cleanups.push(() => window.clearInterval(blockingTimer));

	const loafSupported = observeSafe({ type: 'long-animation-frame', buffered: true }, (entries) => {
		const route = cb.getRouteGroup();
		for (const raw of entries) {
			const entry = raw as PerformanceEntry & {
				blockingDuration?: number;
				scripts?: Array<{ duration?: number }>;
			};
			if (entry.duration < 100) continue;
			cb.recordCounter('loaf_over_100ms', route, 1);
			if (entry.duration >= 250) {
				cb.recordCounter('loaf_over_250ms', route, 1);
			}
			const blocking = typeof entry.blockingDuration === 'number' && entry.blockingDuration > 0
				? entry.blockingDuration
				: Math.max(0, entry.duration - 50);
			blockingAccumMs += blocking;

			let scriptDur = 0;
			if (Array.isArray(entry.scripts)) {
				for (const s of entry.scripts) {
					if (typeof s.duration === 'number' && s.duration > 0) scriptDur += s.duration;
				}
			}
			if (scriptDur / entry.duration >= 0.5) {
				cb.recordCounter('loaf_js_heavy', route, 1);
			} else {
				cb.recordCounter('loaf_render_heavy', route, 1);
			}
		}
	});

	if (!loafSupported) {
		observeSafe({ type: 'longtask', buffered: true }, (entries) => {
			const route = cb.getRouteGroup();
			for (const entry of entries) {
				if (entry.duration < 100) continue;
				cb.recordCounter('loaf_over_100ms', route, 1);
				if (entry.duration >= 250) cb.recordCounter('loaf_over_250ms', route, 1);
				blockingAccumMs += Math.max(0, entry.duration - 50);
			}
		});
	}

	// 7. ResourceTiming: API Server-Timing split, Media load, HTTP Cache hit ratio
	let staticTotal = 0;
	let staticCacheHits = 0;
	const flushCacheRatio = () => {
		if (staticTotal >= 5) {
			cb.recordHistogram('http_cache_hit_ratio_x1000', 'global', Math.round((staticCacheHits / staticTotal) * 1000));
			staticTotal = 0;
			staticCacheHits = 0;
		}
	};
	const cacheTimer = window.setInterval(flushCacheRatio, 60_000);
	cleanups.push(() => window.clearInterval(cacheTimer));

	observeSafe({ type: 'resource', buffered: true }, (entries) => {
		for (const raw of entries) {
			const entry = raw as PerformanceResourceTiming;
			if (!entry.name || entry.name.includes('/api/telemetry/ingest')) continue;

			// API Server-Timing breakdown
			if (entry.name.includes('/api/')) {
				const st = entry.serverTiming;
				if (Array.isArray(st) && st.length > 0) {
					const appTiming = st.find((item) => item.name === 'app');
					if (appTiming && Number.isFinite(appTiming.duration) && appTiming.duration >= 0) {
						try {
							const pathname = new URL(entry.name, window.location.origin).pathname;
							const endpoint = normalizeEndpointGroup(pathname);
							const serverMs = Math.round(appTiming.duration);
							const networkMs = Math.max(0, Math.round(entry.duration - serverMs));
							cb.recordHistogram('api_server_ms', endpoint, serverMs);
							cb.recordHistogram('api_network_ms', endpoint, networkMs);
						} catch {
							// Ignore malformed resource URLs
						}
					}
				}
				continue;
			}

			// Media load duration
			const isMediaElement = entry.initiatorType === 'img'
				|| entry.initiatorType === 'image'
				|| entry.initiatorType === 'video'
				|| entry.initiatorType === 'audio';
			const mediaGroup = classifyMediaUrl(entry.name, { isMediaElement, mediaProxy: cb.getMediaProxy?.() ?? null });
			if (mediaGroup && Number.isFinite(entry.duration) && entry.duration >= 0) {
				cb.recordHistogram('media_load_ms', mediaGroup, entry.duration);
				continue;
			}

			// Static asset cache hit ratio
			if (
				(entry.initiatorType === 'script' || entry.initiatorType === 'link' || entry.initiatorType === 'css')
				&& typeof entry.decodedBodySize === 'number'
				&& entry.decodedBodySize > 0
			) {
				staticTotal += 1;
				if (entry.transferSize === 0) staticCacheHits += 1;
			}
		}
	});

	const flushPending = () => {
		finalizeLcp();
		finalizeCls();
		finalizeInp();
		flushBlockingWindow();
		flushCacheRatio();
	};
	const onVisibilityOrHide = () => {
		if (window.document.visibilityState === 'hidden') {
			flushPending();
		}
	};
	window.document.addEventListener('visibilitychange', onVisibilityOrHide);
	window.addEventListener('pagehide', flushPending);
	cleanups.push(() => {
		window.document.removeEventListener('visibilitychange', onVisibilityOrHide);
		window.removeEventListener('pagehide', flushPending);
	});

	return {
		flush: flushPending,
		dispose: () => {
			for (const po of observers) {
				try {
					po.disconnect();
				} catch {
					// Ignore disconnect errors
				}
			}
			for (const fn of cleanups) fn();
		},
	};
}

export function startScrollJankCollector(cb: Pick<CollectorCallbacks, 'recordHistogram' | 'recordCounter' | 'getRouteGroup'>): { flush: () => void; dispose: () => void } {
	if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') {
		return { flush: () => {}, dispose: () => {} };
	}

	let rafId: number | null = null;
	let stopTimer: number | null = null;
	let lastFrameTime = 0;
	let sessionStart = 0;
	let totalFrames = 0;
	let jankFrames = 0;
	let severeDroppedFrames = 0;
	let activeRoute: TelemetryRouteGroup = 'other';

	const finishScrollSession = () => {
		if (rafId !== null) {
			window.cancelAnimationFrame(rafId);
			rafId = null;
		}
		if (stopTimer !== null) {
			window.clearTimeout(stopTimer);
			stopTimer = null;
		}
		const duration = lastFrameTime - sessionStart;
		if (totalFrames >= 6 && duration >= 150) {
			cb.recordHistogram('scroll_jank_ratio_x1000', activeRoute, Math.round((jankFrames / totalFrames) * 1000));
			if (severeDroppedFrames > 0) {
				cb.recordCounter('scroll_frames_dropped', activeRoute, severeDroppedFrames);
			}
		}
		totalFrames = 0;
		jankFrames = 0;
		severeDroppedFrames = 0;
		lastFrameTime = 0;
		sessionStart = 0;
	};

	const tick = (now: number) => {
		if (lastFrameTime > 0) {
			const dt = now - lastFrameTime;
			totalFrames += 1;
			if (dt > 34) jankFrames += 1;
			if (dt > 50) severeDroppedFrames += 1;
		} else {
			sessionStart = now;
		}
		lastFrameTime = now;
		rafId = window.requestAnimationFrame(tick);
	};

	const onScroll = () => {
		if (window.document.visibilityState !== 'visible') return;
		if (rafId === null) {
			activeRoute = cb.getRouteGroup();
			lastFrameTime = 0;
			totalFrames = 0;
			jankFrames = 0;
			severeDroppedFrames = 0;
			rafId = window.requestAnimationFrame(tick);
		}
		if (stopTimer !== null) window.clearTimeout(stopTimer);
		stopTimer = window.setTimeout(finishScrollSession, 300);
	};

	window.addEventListener('scroll', onScroll, { passive: true, capture: true });
	return {
		flush: finishScrollSession,
		dispose: () => {
			window.removeEventListener('scroll', onScroll, { capture: true });
			finishScrollSession();
		},
	};
}

const IGNORED_WINDOW_ERROR_RE = /^ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)/i;
const EXTENSION_ORIGIN_RE = /(?:chrome|moz|safari|safari-web)-extension:\/\/|webkit-masked-url:\/\/|iabjs:\/\//i;
const EXTENSION_MESSAGE_RE = /^Zotero Connector:|Invalid call to runtime\.sendMessage\(\)|\b_AutofillCallbackHandler\b|\bcontentScriptData\.init_ts\b/i;

function isBrowserExtensionError(err: unknown, fallbackMessage: string, filename?: string): boolean {
	if (filename && EXTENSION_ORIGIN_RE.test(filename)) return true;
	if (fallbackMessage && (EXTENSION_ORIGIN_RE.test(fallbackMessage) || EXTENSION_MESSAGE_RE.test(fallbackMessage))) {
		return true;
	}
	if (!err) return false;
	if (typeof err === 'string') {
		return EXTENSION_ORIGIN_RE.test(err) || EXTENSION_MESSAGE_RE.test(err);
	}
	if (typeof err === 'object') {
		const rec = err as { message?: unknown; stack?: unknown; fileName?: unknown; sourceURL?: unknown };
		if (typeof rec.message === 'string' && (EXTENSION_ORIGIN_RE.test(rec.message) || EXTENSION_MESSAGE_RE.test(rec.message))) {
			return true;
		}
		if (typeof rec.stack === 'string' && EXTENSION_ORIGIN_RE.test(rec.stack)) return true;
		if (typeof rec.fileName === 'string' && EXTENSION_ORIGIN_RE.test(rec.fileName)) return true;
		if (typeof rec.sourceURL === 'string' && EXTENSION_ORIGIN_RE.test(rec.sourceURL)) return true;
	}
	return false;
}

export function startCrashAndMediaErrorCollector(cb: Pick<CollectorCallbacks, 'recordCounter' | 'recordCrashSample' | 'getRouteGroup' | 'getMediaProxy'>): () => void {
	if (typeof window === 'undefined') return () => {};

	const onErrorCapture = (event: Event) => {
		const target = event.target;
		if (target && target !== window && target instanceof Element) {
			const tag = target.tagName;
			if (tag === 'IMG' || tag === 'VIDEO' || tag === 'AUDIO') {
				const src = (target as HTMLImageElement).currentSrc || target.getAttribute('src') || '';
				const group = classifyMediaUrl(src, { isMediaElement: true, mediaProxy: cb.getMediaProxy?.() ?? null });
				if (group) {
					cb.recordCounter('media_fail', group, 1);
				}
			}
			return;
		}
		const errEvent = event as ErrorEvent;
		const msg = typeof errEvent.message === 'string' ? errEvent.message.trim() : '';
		const filename = typeof errEvent.filename === 'string' ? errEvent.filename : undefined;
		if (IGNORED_WINDOW_ERROR_RE.test(msg)) return;
		if (msg === 'Script error.' && !errEvent.error) return;
		if (isBrowserExtensionError(errEvent.error, msg, filename)) return;
		const route = cb.getRouteGroup();
		const errType = normalizeCrashErrorType(errEvent.error ?? { message: errEvent.message }, 'Other');
		cb.recordCounter('ui_crash', `${route}:${errType}`, 1);
		if (cb.recordCrashSample) {
			const detail = extractFrontendCrashDetail(errEvent.error, {
				fallbackMessage: msg,
				filename,
				lineno: typeof errEvent.lineno === 'number' ? errEvent.lineno : undefined,
				colno: typeof errEvent.colno === 'number' ? errEvent.colno : undefined,
			});
			cb.recordCrashSample({
				route,
				errorType: errType,
				message: detail.message,
				topFrame: detail.topFrame,
				...(detail.stack ? { stack: detail.stack } : {}),
			});
		}
	};

	const onUnhandledRejection = (event: PromiseRejectionEvent) => {
		if (isBrowserExtensionError(event.reason, '')) return;
		const route = cb.getRouteGroup();
		const errType = normalizeCrashErrorType(event.reason, 'UnhandledRejection');
		cb.recordCounter('ui_crash', `${route}:${errType}`, 1);
		if (cb.recordCrashSample) {
			const detail = extractFrontendCrashDetail(event.reason, {
				fallbackMessage: 'Unhandled promise rejection',
			});
			cb.recordCrashSample({
				route,
				errorType: errType,
				message: detail.message,
				topFrame: detail.topFrame,
				...(detail.stack ? { stack: detail.stack } : {}),
			});
		}
	};

	window.addEventListener('error', onErrorCapture, true);
	window.addEventListener('unhandledrejection', onUnhandledRejection);

	return () => {
		window.removeEventListener('error', onErrorCapture, true);
		window.removeEventListener('unhandledrejection', onUnhandledRejection);
	};
}

export function startResourceFootprintCollector(
	cb: Pick<CollectorCallbacks, 'recordHistogram'>,
): () => void {
	if (typeof window === 'undefined') return () => {};

	const sampleHeap = () => {
		if (window.document.visibilityState !== 'visible') return;
		const perf = typeof performance !== 'undefined'
			? (performance as Performance & { memory?: { usedJSHeapSize?: number } })
			: undefined;
		const usedBytes = perf?.memory?.usedJSHeapSize;
		if (typeof usedBytes === 'number' && Number.isFinite(usedBytes) && usedBytes > 0) {
			cb.recordHistogram('js_heap_mb', 'global', Math.round(usedBytes / (1024 * 1024)));
		}
	};

	sampleHeap();
	const heapTimer = window.setInterval(sampleHeap, 60_000);

	// Sample origin IndexedDB/CacheStorage footprint once on startup (supported across Chrome/Safari/Firefox)
	if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
		void navigator.storage.estimate().then((est) => {
			if (typeof est.usage === 'number' && Number.isFinite(est.usage) && est.usage >= 0) {
				cb.recordHistogram('storage_usage_mb', 'global', Math.round(est.usage / (1024 * 1024)));
			}
		}).catch(() => undefined);
	}

	return () => {
		window.clearInterval(heapTimer);
	};
}
