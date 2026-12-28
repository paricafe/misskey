/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	getBoundsForMetric,
	TELEMETRY_SCHEMA_VERSION,
} from './protocol.js';
import type {
	ApiRetryReason,
	CounterMetricName,
	HistogramMetricName,
	TelemetryClient,
	TelemetryNetClass,
	TelemetryPlatform,
	WireCrashSample,
} from './protocol.js';

export interface TelemetryContext {
	client: TelemetryClient;
	version: string;
	platform: TelemetryPlatform;
	netClass: TelemetryNetClass;
}

export interface WireHistogramEntry {
	name: HistogramMetricName;
	scope: string;
	bins: Record<string, number>;
	sum: number;
	max: number;
}

export interface WireCounterEntry {
	name: CounterMetricName;
	scope: string;
	value: number;
	retry?: Partial<Record<ApiRetryReason | 'recovered', number>>;
}

export interface TelemetryIngestPayload {
	schemaVersion: typeof TELEMETRY_SCHEMA_VERSION;
	ctx: TelemetryContext;
	histograms: WireHistogramEntry[];
	counters: WireCounterEntry[];
	retryDetails?: true;
	crashSamples?: WireCrashSample[];
}

interface HistBucket {
	name: HistogramMetricName;
	scope: string;
	counts: number[];
	sum: number;
	max: number;
}

const MAX_HIST_PER_BATCH = 32;
const MAX_CNT_PER_BATCH = 32;
const MAX_CRASH_SAMPLES_PER_BATCH = 5;
const MAX_BUFFERED_CRASH_SAMPLES = 16;

export class TelemetryBuffer {
	private readonly histograms = new Map<string, HistBucket>();
	private readonly counters = new Map<string, WireCounterEntry>();
	private readonly crashSamples = new Map<string, WireCrashSample>();

	public recordHistogram(name: HistogramMetricName, scope: string, rawValue: number): void {
		if (!Number.isFinite(rawValue) || rawValue < 0) return;
		const value = Math.min(120_000, Math.round(rawValue));
		const bounds = getBoundsForMetric(name);
		const key = `${name}|${scope}`;

		let bucket = this.histograms.get(key);
		if (!bucket) {
			bucket = {
				name,
				scope,
				counts: new Array<number>(bounds.length).fill(0),
				sum: 0,
				max: 0,
			};
			this.histograms.set(key, bucket);
		}

		let binIdx = bounds.length - 1;
		for (let i = 0; i < bounds.length; i++) {
			const upper = bounds[i];
			if (upper === null || value <= upper) {
				binIdx = i;
				break;
			}
		}

		bucket.counts[binIdx] += 1;
		bucket.sum += value;
		if (value > bucket.max) bucket.max = value;
	}

	public recordCounter(name: CounterMetricName, scope: string, delta = 1): void {
		if (!Number.isFinite(delta) || delta <= 0) return;
		const n = Math.trunc(delta);
		if (n <= 0) return;
		const key = `${name}|${scope}`;
		const existing = this.counters.get(key);
		if (existing) {
			existing.value += n;
		} else {
			this.counters.set(key, { name, scope, value: n });
		}
	}

	public recordApiTotal(scope: string, reason: ApiRetryReason | undefined, recovered: boolean): void {
		this.recordCounter('api_total', scope);
		if (!reason) return;
		const entry = this.counters.get(`api_total|${scope}`)!;
		const retry = entry.retry ??= {};
		retry[reason] = (retry[reason] ?? 0) + 1;
		if (recovered) retry.recovered = (retry.recovered ?? 0) + 1;
	}

	public recordCrashSample(sample: Omit<WireCrashSample, 'count'>, delta = 1): void {
		if (!Number.isFinite(delta) || delta <= 0) return;
		const n = Math.trunc(delta);
		if (n <= 0) return;
		const key = `${sample.route}|${sample.errorType}|${sample.message}|${sample.topFrame}`;
		const existing = this.crashSamples.get(key);
		if (existing) {
			existing.count += n;
			if (!existing.stack && sample.stack) existing.stack = sample.stack;
			return;
		}
		if (this.crashSamples.size >= MAX_BUFFERED_CRASH_SAMPLES) return;
		this.crashSamples.set(key, {
			route: sample.route,
			errorType: sample.errorType,
			message: sample.message,
			topFrame: sample.topFrame,
			...(sample.stack ? { stack: sample.stack } : {}),
			count: n,
		});
	}

	public get isEmpty(): boolean {
		return this.histograms.size === 0 && this.counters.size === 0 && this.crashSamples.size === 0;
	}

	public clear(): void {
		this.histograms.clear();
		this.counters.clear();
		this.crashSamples.clear();
	}

	public drainPayloads(ctx: TelemetryContext): TelemetryIngestPayload[] {
		if (this.isEmpty) return [];

		const histList: WireHistogramEntry[] = [];
		for (const bucket of this.histograms.values()) {
			const bounds = getBoundsForMetric(bucket.name);
			const bins: Record<string, number> = {};
			for (let i = 0; i < bounds.length; i++) {
				if (bucket.counts[i] > 0) {
					const k = bounds[i] === null ? 'inf' : String(bounds[i]);
					bins[k] = bucket.counts[i];
				}
			}
			histList.push({
				name: bucket.name,
				scope: bucket.scope,
				bins,
				sum: bucket.sum,
				max: bucket.max,
			});
		}

		const cntList = [...this.counters.values()];
		const crashList: WireCrashSample[] = [...this.crashSamples.values()];

		this.histograms.clear();
		this.counters.clear();
		this.crashSamples.clear();

		const payloads: TelemetryIngestPayload[] = [];
		const metricBatchCount = Math.max(
			Math.ceil(histList.length / MAX_HIST_PER_BATCH),
			Math.ceil(cntList.length / MAX_CNT_PER_BATCH),
		);

		const counterBatchSize = Math.ceil(cntList.length / Math.max(1, metricBatchCount));
		for (let i = 0; i < metricBatchCount; i++) {
			const counters = cntList.slice(i * counterBatchSize, (i + 1) * counterBatchSize);
			payloads.push({
				schemaVersion: TELEMETRY_SCHEMA_VERSION,
				ctx,
				histograms: histList.slice(i * MAX_HIST_PER_BATCH, (i + 1) * MAX_HIST_PER_BATCH),
				counters,
				...(counters.some(c => c.name === 'api_total') ? { retryDetails: true as const } : {}),
			});
		}

		// Send crashSamples in dedicated lightweight batches so verbose stacks can never push normal metric batches over the 16 KiB ingest limit.
		for (let i = 0; i < crashList.length; i += MAX_CRASH_SAMPLES_PER_BATCH) {
			payloads.push({
				schemaVersion: TELEMETRY_SCHEMA_VERSION,
				ctx,
				histograms: [],
				counters: [],
				crashSamples: crashList.slice(i, i + MAX_CRASH_SAMPLES_PER_BATCH),
			});
		}

		return payloads;
	}
}
