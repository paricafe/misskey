/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	attachStreamLifecycle,
	IDLE_PROBE_INTERVAL_MS,
	IDLE_PROBE_TIMEOUT_MS,
	MIN_RECONNECT_GAP_MS,
	RECOVERY_DEBOUNCE_MS,
	RESUME_DISCONNECT_GRACE_MS,
	RESUME_PROBE_TIMEOUT_MS,
	type StreamLifecycleTarget,
} from '@/stream.js';
import * as telemetry from '@@/js/telemetry/index.js';

class FakeStreamTarget implements StreamLifecycleTarget {
	public state: 'initializing' | 'reconnecting' | 'connected' = 'initializing';
	public lastActivityAt = 0;
	public pingCount = 0;
	public heartbeatCount = 0;
	public reconnectCount = 0;
	private listeners = new Map<'_connected_' | '_initialConnectionFailed_' | '_disconnected_' | '_pong_', Set<() => void>>();

	public on(event: '_connected_' | '_initialConnectionFailed_' | '_disconnected_' | '_pong_', fn: () => void): this {
		let set = this.listeners.get(event);
		if (!set) {
			set = new Set();
			this.listeners.set(event, set);
		}
		set.add(fn);
		return this;
	}

	public off(event: '_connected_' | '_initialConnectionFailed_' | '_disconnected_' | '_pong_', fn: () => void): this {
		this.listeners.get(event)?.delete(fn);
		return this;
	}

	public emitEvent(event: '_connected_' | '_initialConnectionFailed_' | '_disconnected_' | '_pong_'): void {
		if (event === '_connected_') {
			this.state = 'connected';
			this.lastActivityAt = Date.now();
		} else if (event === '_disconnected_') {
			this.state = 'reconnecting';
		} else if (event === '_pong_') {
			this.lastActivityAt = Date.now();
		}
		for (const fn of [...(this.listeners.get(event) ?? [])]) {
			fn();
		}
	}

	public ping(): void {
		this.pingCount++;
	}

	public heartbeat(): void {
		this.heartbeatCount++;
	}

	public reconnect(): void {
		this.reconnectCount++;
		if (this.state === 'connected') {
			this.emitEvent('_disconnected_');
		}
	}
}

describe('attachStreamLifecycle watchdog & network recovery', () => {
	let target: FakeStreamTarget;
	let visibility: DocumentVisibilityState;
	let online: boolean;
	let windowListeners: Map<'online' | 'pageshow', Set<(event: Event) => void>>;
	let documentListeners: Map<'visibilitychange', Set<() => void>>;
	let networkListeners: Set<() => void>;
	let detach: () => void;

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000_000);
		target = new FakeStreamTarget();
		visibility = 'visible';
		online = true;
		windowListeners = new Map();
		documentListeners = new Map();
		networkListeners = new Set();

		detach = attachStreamLifecycle(target, {
			getVisibilityState: () => visibility,
			isOnline: () => online,
			now: () => Date.now(),
			addWindowListener: (event, cb) => {
				let set = windowListeners.get(event);
				if (!set) {
					set = new Set();
					windowListeners.set(event, set);
				}
				set.add(cb);
			},
			removeWindowListener: (event, cb) => {
				windowListeners.get(event)?.delete(cb);
			},
			addDocumentListener: (event, cb) => {
				let set = documentListeners.get(event);
				if (!set) {
					set = new Set();
					documentListeners.set(event, set);
				}
				set.add(cb);
			},
			removeDocumentListener: (event, cb) => {
				documentListeners.get(event)?.delete(cb);
			},
			addNetworkChangeListener: (cb) => {
				networkListeners.add(cb);
				return () => {
					networkListeners.delete(cb);
				};
			},
		});
	});

	afterEach(() => {
		detach();
		vi.useRealTimers();
	});

	function triggerWindow(event: 'online' | 'pageshow', persisted = false): void {
		const ev = Object.assign(new Event(event), { persisted });
		for (const cb of [...(windowListeners.get(event) ?? [])]) cb(ev);
	}

	function triggerVisibility(next: DocumentVisibilityState): void {
		visibility = next;
		for (const cb of [...(documentListeners.get('visibilitychange') ?? [])]) cb();
	}

	function triggerNetworkChange(): void {
		for (const cb of [...networkListeners]) cb();
	}

	test('keeps an initial handshake alive on pageshow but recovers on a back-forward cache restore', () => {
		triggerWindow('pageshow');
		vi.advanceTimersByTime(RECOVERY_DEBOUNCE_MS);
		expect(target.reconnectCount).toBe(0);
		triggerWindow('pageshow', true);
		vi.advanceTimersByTime(RECOVERY_DEBOUNCE_MS);
		expect(target.reconnectCount).toBe(1);
		detach();
		expect(windowListeners.get('pageshow')?.size).toBe(0);
	});

	test('counts failed first connection and recovery only once across socket retries', () => {
		const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
		const stream = vi.spyOn(telemetry, 'recordStreamTelemetry');
		try {
			target.emitEvent('_initialConnectionFailed_');
			vi.advanceTimersByTime(250);
			target.emitEvent('_initialConnectionFailed_');
			target.emitEvent('_connected_');
			target.emitEvent('_disconnected_');
			target.emitEvent('_connected_');
			expect(counter.mock.calls).toEqual([['ws_initial_fail', 'global'], ['ws_initial_recovered', 'global']]);
			expect(stream).toHaveBeenCalledWith({ type: 'connect', durationMs: 250 });
		} finally {
			counter.mockRestore();
			stream.mockRestore();
		}
	});

	test('probes capability on _connected_, detects zombie connections after 25s idle + 5s timeout, and stays alive on _pong_', () => {
		target.emitEvent('_connected_');
		expect(target.pingCount).toBe(1);

		// Backend supports pong -> enables watchdog
		target.emitEvent('_pong_');

		vi.advanceTimersByTime(IDLE_PROBE_INTERVAL_MS);
		expect(target.pingCount).toBe(2);
		expect(target.reconnectCount).toBe(0);

		// Pong arrives before timeout -> no reconnect
		vi.advanceTimersByTime(IDLE_PROBE_TIMEOUT_MS - 1_000);
		target.emitEvent('_pong_');
		vi.advanceTimersByTime(2_000);
		expect(target.reconnectCount).toBe(0);

		// Wait full idle interval again -> probe fires, simulate dead socket (no pong or messages)
		vi.advanceTimersByTime(IDLE_PROBE_INTERVAL_MS);
		expect(target.pingCount).toBe(3);
		vi.advanceTimersByTime(IDLE_PROBE_TIMEOUT_MS);
		expect(target.reconnectCount).toBe(1);
	});

	test('active incoming messages update lastActivityAt and suppress unnecessary pings and timeouts', () => {
		target.emitEvent('_connected_');
		target.emitEvent('_pong_');
		const basePings = target.pingCount;

		// Incoming message at 15s resets idle window cleanly
		vi.advanceTimersByTime(15_000);
		target.lastActivityAt = Date.now();
		vi.advanceTimersByTime(10_000);
		expect(target.pingCount).toBe(basePings);

		// Fires 25s after lastActivityAt (15s remaining)
		vi.advanceTimersByTime(15_000);
		expect(target.pingCount).toBe(basePings + 1);

		// Regular non-pong note arrives within timeout -> keeps socket alive without reconnect
		vi.advanceTimersByTime(2_000);
		target.lastActivityAt = Date.now();
		vi.advanceTimersByTime(IDLE_PROBE_TIMEOUT_MS);
		expect(target.reconnectCount).toBe(0);
	});

	test('cancels timers when hidden and triggers 4s resume probe when returning visible', () => {
		target.emitEvent('_connected_');
		target.emitEvent('_pong_');
		const basePings = target.pingCount;

		triggerVisibility('hidden');
		vi.advanceTimersByTime(120_000);
		expect(target.pingCount).toBe(basePings);
		expect(target.reconnectCount).toBe(0);

		// Returning visible schedules debounced resume probe
		triggerVisibility('visible');
		vi.advanceTimersByTime(RECOVERY_DEBOUNCE_MS);
		expect(target.pingCount).toBe(basePings + 1);

		// Zombie socket ignores resume probe -> force reconnects in 4s
		vi.advanceTimersByTime(RESUME_PROBE_TIMEOUT_MS);
		expect(target.reconnectCount).toBe(1);
	});

	test('online & network change events immediately reconnect when reconnecting and respect MIN_RECONNECT_GAP_MS', () => {
		target.emitEvent('_connected_');
		target.emitEvent('_pong_');
		target.emitEvent('_disconnected_');
		expect(target.state).toBe('reconnecting');

		triggerWindow('online');
		vi.advanceTimersByTime(RECOVERY_DEBOUNCE_MS);
		expect(target.reconnectCount).toBe(1);

		// Rapid second network change event within MIN_RECONNECT_GAP_MS is throttled
		triggerNetworkChange();
		vi.advanceTimersByTime(RECOVERY_DEBOUNCE_MS);
		expect(target.reconnectCount).toBe(1);

		// After MIN_RECONNECT_GAP_MS, next recovery attempt is allowed
		vi.advanceTimersByTime(MIN_RECONNECT_GAP_MS);
		triggerNetworkChange();
		vi.advanceTimersByTime(RECOVERY_DEBOUNCE_MS);
		expect(target.reconnectCount).toBe(2);
	});

	test('legacy servers without pong reply stay connected with passive ping/heartbeat fallback', () => {
		target.emitEvent('_connected_');
		expect(target.pingCount).toBe(1);

		// Never emits _pong_; advance several idle intervals
		vi.advanceTimersByTime(IDLE_PROBE_INTERVAL_MS);
		expect(target.pingCount).toBe(2);
		expect(target.heartbeatCount).toBe(1);
		expect(target.reconnectCount).toBe(0);

		vi.advanceTimersByTime(IDLE_PROBE_INTERVAL_MS);
		expect(target.pingCount).toBe(3);
		expect(target.heartbeatCount).toBe(2);
		expect(target.reconnectCount).toBe(0);

		// Visibility wake also stays passive rather than falsely killing legacy socket
		triggerVisibility('hidden');
		triggerVisibility('visible');
		vi.advanceTimersByTime(RECOVERY_DEBOUNCE_MS + RESUME_PROBE_TIMEOUT_MS);
		expect(target.reconnectCount).toBe(0);
	});

	test('does not misclassify post-wake mobile disconnects as fg_disconnect and excludes background time from resume_recover', () => {
		const spy = vi.spyOn(telemetry, 'recordStreamTelemetry');
		try {
			target.emitEvent('_connected_');
			target.emitEvent('_pong_');
			spy.mockClear();

			// Genuine foreground disconnect records fg_disconnect
			target.emitEvent('_disconnected_');
			expect(spy).toHaveBeenCalledWith({ type: 'fg_disconnect' });
			spy.mockClear();

			// User backgrounds phone for 60s before reconnect completes -> background time must NOT pollute resume_recover
			triggerVisibility('hidden');
			vi.advanceTimersByTime(60_000);
			triggerVisibility('visible');
			vi.advanceTimersByTime(100);
			target.emitEvent('_connected_');
			expect(spy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'resume_recover' }));
			spy.mockClear();

			// Returning from background and immediately receiving OS stale-socket close within grace window is not fg_disconnect
			triggerVisibility('hidden');
			vi.advanceTimersByTime(30_000);
			triggerVisibility('visible');
			vi.advanceTimersByTime(500);
			target.emitEvent('_disconnected_');
			expect(spy).not.toHaveBeenCalledWith({ type: 'fg_disconnect' });

			// After grace window expires, reconnect completes and reports accurate short recovery duration
			vi.advanceTimersByTime(400);
			target.emitEvent('_connected_');
			expect(spy).toHaveBeenCalledWith({ type: 'resume_recover', durationMs: 400 });
			expect(RESUME_DISCONNECT_GRACE_MS).toBeGreaterThan(500);
			expect(RESUME_PROBE_TIMEOUT_MS).toBe(3_000);
		} finally {
			spy.mockRestore();
		}
	});
});
