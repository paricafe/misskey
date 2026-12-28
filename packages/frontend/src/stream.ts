/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { markRaw } from 'vue';
import { $i } from '@/i.js';
import { wsOrigin } from '@@/js/config.js';
import { recordStreamTelemetry } from '@@/js/telemetry/index.js';
import { startInitialConnectionTelemetry } from '@@/js/telemetry/flows.js';

export const IDLE_PROBE_INTERVAL_MS = 25_000;
export const IDLE_PROBE_TIMEOUT_MS = 8_000;
export const RESUME_PROBE_TIMEOUT_MS = 3_000;
export const RESUME_DISCONNECT_GRACE_MS = 2_500;
export const RECOVERY_DEBOUNCE_MS = 250;
export const MIN_RECONNECT_GAP_MS = 2_000;

export type StreamLifecycleTarget = {
	readonly state: Misskey.IStream['state'];
	readonly lastActivityAt: number;
	on: (event: '_connected_' | '_initialConnectionFailed_' | '_disconnected_' | '_pong_', fn: () => void) => unknown;
	off: (event: '_connected_' | '_initialConnectionFailed_' | '_disconnected_' | '_pong_', fn: () => void) => unknown;
	ping: () => void;
	heartbeat: () => void;
	reconnect: () => void;
};

export type StreamLifecycleDeps = {
	getVisibilityState: () => DocumentVisibilityState;
	isOnline: () => boolean;
	now: () => number;
	addWindowListener: (event: 'online' | 'pageshow', cb: (event: Event) => void) => void;
	removeWindowListener: (event: 'online' | 'pageshow', cb: (event: Event) => void) => void;
	addDocumentListener: (event: 'visibilitychange', cb: () => void) => void;
	removeDocumentListener: (event: 'visibilitychange', cb: () => void) => void;
	addNetworkChangeListener: (cb: () => void) => (() => void) | null;
};

type NetworkInfoLike = {
	addEventListener?: (type: 'change', listener: () => void) => void;
	removeEventListener?: (type: 'change', listener: () => void) => void;
};

function createDefaultLifecycleDeps(): StreamLifecycleDeps {
	return {
		getVisibilityState: () => (
			typeof window !== 'undefined' && typeof window.document !== 'undefined'
				? window.document.visibilityState
				: 'visible'
		),
		isOnline: () => (
			typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
				? navigator.onLine
				: true
		),
		now: () => Date.now(),
		addWindowListener: (event, cb) => {
			if (typeof window !== 'undefined') {
				window.addEventListener(event, cb);
			}
		},
		removeWindowListener: (event, cb) => {
			if (typeof window !== 'undefined') {
				window.removeEventListener(event, cb);
			}
		},
		addDocumentListener: (event, cb) => {
			if (typeof window !== 'undefined' && typeof window.document !== 'undefined') {
				window.document.addEventListener(event, cb);
			}
		},
		removeDocumentListener: (event, cb) => {
			if (typeof window !== 'undefined' && typeof window.document !== 'undefined') {
				window.document.removeEventListener(event, cb);
			}
		},
		addNetworkChangeListener: (cb) => {
			const conn = typeof navigator !== 'undefined'
				? (navigator as Navigator & { connection?: NetworkInfoLike }).connection
				: undefined;
			if (!conn?.addEventListener) return null;
			conn.addEventListener('change', cb);
			return () => {
				conn.removeEventListener?.('change', cb);
			};
		},
	};
}

export function attachStreamLifecycle(
	target: StreamLifecycleTarget,
	partialDeps: Partial<StreamLifecycleDeps> = {},
): () => void {
	const deps: StreamLifecycleDeps = { ...createDefaultLifecycleDeps(), ...partialDeps };

	let pongSupported = false;
	let disposed = false;
	let idleTimer: ReturnType<typeof setTimeout> | null = null;
	let probeTimer: ReturnType<typeof setTimeout> | null = null;
	let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
	let lastForcedReconnectAt = -Infinity;
	let probeSentAt = 0;
	const initialConnection = startInitialConnectionTelemetry(deps.now());
	let everConnected = false;
	let resumeStartedAt: number | null = null;
	let lastVisibleAt = -Infinity;

	const clearIdleTimer = () => {
		if (idleTimer != null) {
			globalThis.clearTimeout(idleTimer);
			idleTimer = null;
		}
	};

	const clearProbeTimer = () => {
		if (probeTimer != null) {
			globalThis.clearTimeout(probeTimer);
			probeTimer = null;
		}
	};

	const clearRecoveryTimer = () => {
		if (recoveryTimer != null) {
			globalThis.clearTimeout(recoveryTimer);
			recoveryTimer = null;
		}
	};

	const clearTimers = () => {
		clearIdleTimer();
		clearProbeTimer();
		clearRecoveryTimer();
	};

	const safeReconnect = () => {
		if (disposed || !deps.isOnline()) return;
		const currentTime = deps.now();
		if (currentTime - lastForcedReconnectAt < MIN_RECONNECT_GAP_MS) return;
		lastForcedReconnectAt = currentTime;
		clearProbeTimer();
		clearIdleTimer();
		target.reconnect();
	};

	const startProbe = (timeoutMs: number) => {
		if (disposed || target.state !== 'connected' || deps.getVisibilityState() !== 'visible' || !deps.isOnline()) {
			return;
		}
		if (probeTimer != null) return;
		probeSentAt = deps.now();
		target.ping();
		probeTimer = globalThis.setTimeout(() => {
			probeTimer = null;
			if (disposed) return;
			if (
				target.state === 'connected'
				&& deps.getVisibilityState() === 'visible'
				&& deps.isOnline()
				&& target.lastActivityAt < probeSentAt
			) {
				recordStreamTelemetry({ type: 'probe_timeout_reconnect' });
				resumeStartedAt = deps.now();
				safeReconnect();
			}
		}, timeoutMs);
	};

	const scheduleIdleCheck = (delayOverride?: number) => {
		clearIdleTimer();
		if (disposed || deps.getVisibilityState() !== 'visible' || target.state !== 'connected') {
			return;
		}
		const elapsed = Math.max(0, deps.now() - target.lastActivityAt);
		const delay = delayOverride ?? Math.max(1_000, IDLE_PROBE_INTERVAL_MS - elapsed);

		idleTimer = globalThis.setTimeout(() => {
			idleTimer = null;
			if (disposed || deps.getVisibilityState() !== 'visible' || target.state !== 'connected') {
				return;
			}
			if (!deps.isOnline()) {
				scheduleIdleCheck(IDLE_PROBE_INTERVAL_MS);
				return;
			}
			if (deps.now() - target.lastActivityAt < IDLE_PROBE_INTERVAL_MS) {
				scheduleIdleCheck();
				return;
			}
			if (pongSupported) {
				startProbe(IDLE_PROBE_TIMEOUT_MS);
			} else {
				target.ping();
				target.heartbeat();
			}
			scheduleIdleCheck(IDLE_PROBE_INTERVAL_MS);
		}, delay);
	};

	const runRecovery = () => {
		if (disposed || deps.getVisibilityState() !== 'visible' || !deps.isOnline()) {
			return;
		}
		if (target.state === 'reconnecting' || target.state === 'initializing') {
			resumeStartedAt = deps.now();
			safeReconnect();
			return;
		}
		if (target.state === 'connected') {
			if (pongSupported) {
				startProbe(RESUME_PROBE_TIMEOUT_MS);
			} else {
				target.ping();
				scheduleIdleCheck(IDLE_PROBE_INTERVAL_MS);
			}
		}
	};

	const scheduleRecovery = () => {
		if (disposed) return;
		clearRecoveryTimer();
		recoveryTimer = globalThis.setTimeout(() => {
			recoveryTimer = null;
			runRecovery();
		}, RECOVERY_DEBOUNCE_MS);
	};

	const onInitialConnectionFailed = () => {
		if (!disposed && !everConnected) initialConnection.fail(deps.getVisibilityState() === 'visible');
	};

	const onConnected = () => {
		if (disposed) return;
		clearProbeTimer();
		if (!everConnected) {
			everConnected = true;
			initialConnection.connected(deps.now());
			resumeStartedAt = null;
		} else if (resumeStartedAt !== null) {
			recordStreamTelemetry({ type: 'resume_recover', durationMs: Math.max(0, deps.now() - resumeStartedAt) });
			resumeStartedAt = null;
		}
		if (!pongSupported && deps.getVisibilityState() === 'visible') {
			target.ping();
		}
		scheduleIdleCheck();
	};

	const onDisconnected = () => {
		clearProbeTimer();
		clearIdleTimer();
		if (everConnected && deps.getVisibilityState() === 'visible' && deps.isOnline()) {
			const now = deps.now();
			// Stale sockets closed by mobile OS right after waking from background are not genuine foreground drops.
			if (now - lastVisibleAt >= RESUME_DISCONNECT_GRACE_MS) {
				recordStreamTelemetry({ type: 'fg_disconnect' });
			}
			resumeStartedAt = now;
		}
	};

	const onPong = () => {
		if (disposed) return;
		if (probeSentAt > 0) {
			recordStreamTelemetry({ type: 'pong', rttMs: Math.max(0, deps.now() - probeSentAt) });
			probeSentAt = 0;
		}
		pongSupported = true;
		clearProbeTimer();
		scheduleIdleCheck();
	};

	const onVisibilityChange = () => {
		if (deps.getVisibilityState() === 'hidden') {
			clearTimers();
			resumeStartedAt = null;
			return;
		}
		lastVisibleAt = deps.now();
		scheduleRecovery();
	};

	const onNetworkWake = () => {
		if (deps.getVisibilityState() === 'visible') {
			lastVisibleAt = deps.now();
			scheduleRecovery();
		}
	};

	const onPageShow = (event: Event) => {
		if ((event as PageTransitionEvent).persisted) onNetworkWake();
	};

	target.on('_connected_', onConnected);
	target.on('_initialConnectionFailed_', onInitialConnectionFailed);
	target.on('_disconnected_', onDisconnected);
	target.on('_pong_', onPong);
	deps.addDocumentListener('visibilitychange', onVisibilityChange);
	deps.addWindowListener('online', onNetworkWake);
	deps.addWindowListener('pageshow', onPageShow);
	const removeNetworkListener = deps.addNetworkChangeListener(onNetworkWake);

	if (target.state === 'connected' && deps.getVisibilityState() === 'visible') {
		onConnected();
	}

	return () => {
		disposed = true;
		clearTimers();
		target.off('_connected_', onConnected);
		target.off('_initialConnectionFailed_', onInitialConnectionFailed);
		target.off('_disconnected_', onDisconnected);
		target.off('_pong_', onPong);
		deps.removeDocumentListener('visibilitychange', onVisibilityChange);
		deps.removeWindowListener('online', onNetworkWake);
		deps.removeWindowListener('pageshow', onPageShow);
		removeNetworkListener?.();
	};
}

let stream: Misskey.IStream | null = null;
let detachLifecycle: (() => void) | null = null;

export function useStream(): Misskey.IStream {
	if (stream) return stream;

	stream = markRaw(new Misskey.Stream(wsOrigin, $i ? {
		token: $i.token,
	} : null));

	detachLifecycle?.();
	detachLifecycle = attachStreamLifecycle(stream);

	return stream;
}
