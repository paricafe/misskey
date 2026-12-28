/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { recordStreamTelemetry, recordTelemetryCounter, recordTelemetryHistogram } from './index.js';

const timelineEndpoints = new Set([
	'notes/timeline', 'notes/local-timeline', 'notes/hybrid-timeline', 'notes/global-timeline',
	'notes/user-list-timeline', 'antennas/notes', 'channels/timeline', 'roles/notes',
	'notes/mentions', 'notes/direct-messages', 'users/notes',
]);

export function createTimelineTelemetry(endpoint: string) {
	if (!timelineEndpoints.has(endpoint)) return null;
	let failedAt: number | null = null;
	let usingCache = false;
	let completed = 0;
	return {
		failure() {
			completed++;
			if (failedAt !== null) return;
			failedAt = Date.now();
			recordTelemetryCounter('tl_sync_fail', 'global');
		},
		fallback() {
			if (usingCache) return;
			usingCache = true;
			recordTelemetryCounter('tl_cache_fallback', 'global');
		},
		success() {
			completed++;
			if (failedAt !== null) {
				recordTelemetryHistogram('tl_sync_recover_ms', 'global', Math.max(0, Date.now() - failedAt));
			}
			failedAt = null;
			usingCache = false;
		},
		reset() {
			failedAt = null;
			usingCache = false;
		},
		async retry(run: () => Promise<unknown> | void) {
			const retrying = failedAt !== null;
			const before = completed;
			await run();
			if (retrying && completed !== before) recordTelemetryCounter(failedAt === null ? 'tl_retry_ok' : 'tl_retry_fail', 'global');
		},
	};
}

export type TimelineTelemetry = ReturnType<typeof createTimelineTelemetry>;

export function runTimelineRetry(telemetry: TimelineTelemetry | undefined, run: () => Promise<unknown> | void): void {
	if (telemetry) void telemetry.retry(run);
	else void run();
}

export function startUploadTelemetry() {
	const started = Date.now();
	let done = false;
	return (outcome: 'ok' | 'cancel' | 'stall' | 'network' | number) => {
		if (done) return;
		done = true;
		recordTelemetryHistogram('upload_duration_ms', 'global', Math.max(0, Date.now() - started));
		if (outcome === 'ok' || outcome === 'cancel' || outcome === 'stall') {
			recordTelemetryCounter(`upload_${outcome}`, 'global');
		} else {
			recordTelemetryCounter('upload_fail', 'global');
			if (outcome === 'network' || outcome === 0) recordTelemetryCounter('upload_network', 'global');
			else if (outcome >= 500 && outcome < 600) recordTelemetryCounter('upload_5xx', 'global');
			else if (outcome >= 400 && outcome < 500) recordTelemetryCounter('upload_4xx', 'global');
		}
	};
}

export function startInitialConnectionTelemetry(started = Date.now()) {
	recordTelemetryCounter('ws_initial_attempt', 'global');
	let failedWhileVisible: boolean | undefined;
	return {
		fail(visible: boolean) {
			if (failedWhileVisible !== undefined) return;
			failedWhileVisible = visible;
			if (visible) recordTelemetryCounter('ws_initial_fail', 'global');
		},
		connected(now = Date.now()) {
			if (failedWhileVisible) recordTelemetryCounter('ws_initial_recovered', 'global');
			recordStreamTelemetry({ type: 'connect', durationMs: Math.max(0, now - started) });
		},
	};
}
