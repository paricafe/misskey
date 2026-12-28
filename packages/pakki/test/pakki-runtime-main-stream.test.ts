/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as telemetry from '@@/js/telemetry/index.js';
import { connectStreamChannel, disposeStream, initMainStreamBindings, sendStreamChannelMessage } from '@/runtime/api.js';
import { subscribeGlobalEvent } from '@/runtime/global-events.js';
import * as session from '@/runtime/session.js';

const sockets: TestSocket[] = [];

class TestSocket {
	public static readonly CONNECTING = 0;
	public static readonly OPEN = 1;
	public readyState = TestSocket.CONNECTING;
	public onopen: (() => void) | null = null;
	public onmessage: ((ev: { data: string }) => void) | null = null;
	public onclose: (() => void) | null = null;
	public sent: { type: string; body: { channel?: string; id: string; pong?: boolean } }[] = [];

	constructor(public readonly url: string) {
		sockets.push(this);
	}

	public open(): void {
		this.readyState = TestSocket.OPEN;
		this.onopen?.();
	}

	public send(data: string): void {
		this.sent.push(JSON.parse(data));
	}

	public close(): void {
		this.readyState = 3;
		this.onclose?.();
	}

	public receive(type: string, body: unknown): void {
		this.onmessage?.({ data: JSON.stringify({ type, body }) });
	}

	public mainId(): string {
		const main = this.sent.find(message => message.type === 'connect' && message.body.channel === 'main');
		if (!main) throw new Error('Missing main subscription');
		expect(main.body.pong).toBe(true);
		return main.body.id;
	}
}

describe('Pakki main stream', () => {
	const initial = session.getAccount();
	const connected = vi.fn();
	const updated = vi.fn();
	const cleanup: (() => void)[] = [];

	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal('WebSocket', TestSocket);
		vi.spyOn(session, 'refreshCurrentAccount').mockResolvedValue(null);
		session.setAccount({ id: 'a', token: 'token-a' } as session.AccountWithToken);
		cleanup.push(subscribeGlobalEvent('mainStreamConnected', connected), subscribeGlobalEvent('registryUpdated', updated));
	});

	afterEach(() => {
		for (const dispose of cleanup.splice(0)) dispose();
		disposeStream();
		session.setAccount(initial);
		sockets.length = 0;
		vi.restoreAllMocks();
		vi.clearAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('records one initial failure, including retry backoff in time to first connection', () => {
		const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
		const stream = vi.spyOn(telemetry, 'recordStreamTelemetry');
		connectStreamChannel('homeTimeline', undefined, () => {});
		sockets[0].close();
		vi.advanceTimersByTime(100);
		window.dispatchEvent(new window.Event('online'));
		sockets[1].open();
		disposeStream();
		expect(counter.mock.calls).toEqual([
			['ws_initial_attempt', 'global'], ['ws_initial_fail', 'global'], ['ws_initial_recovered', 'global'],
		]);
		expect(stream).toHaveBeenCalledWith({ type: 'connect', durationMs: 100 });
	});

	it('ignores deliberate shutdown before first connection', () => {
		const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
		connectStreamChannel('homeTimeline', undefined, () => {});
		disposeStream();
		expect(counter.mock.calls).toEqual([['ws_initial_attempt', 'global']]);
	});

	it('excludes a hidden initial handshake from foreground failures and recoveries', () => {
		const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
		const hidden = vi.spyOn(window.document, 'hidden', 'get').mockReturnValue(true);
		connectStreamChannel('homeTimeline', undefined, () => {});
		sockets[0].close();
		hidden.mockReturnValue(false);
		window.dispatchEvent(new window.Event('online'));
		sockets[1].close();
		window.dispatchEvent(new window.Event('online'));
		sockets[2].open();
		expect(counter.mock.calls).toEqual([['ws_initial_attempt', 'global']]);
	});

	it('waits for server confirmation once per main subscription, including after a reconnect', () => {
		connectStreamChannel('homeTimeline', undefined, () => {});
		const first = sockets[0];
		first.open();
		const dispose = initMainStreamBindings();
		const id = first.mainId();
		first.receive('connected', { id: first.sent[0].body.id });
		expect(connected).not.toHaveBeenCalled();
		first.receive('connected', { id });
		first.receive('connected', { id });
		expect(connected).toHaveBeenCalledTimes(1);

		const stale = first.onmessage;
		first.close();
		window.dispatchEvent(new window.Event('online'));
		const next = sockets[1];
		next.open();
		expect(next.mainId()).toBe(id);
		stale?.({ data: JSON.stringify({ type: 'connected', body: { id } }) });
		expect(connected).toHaveBeenCalledTimes(1);
		next.receive('connected', { id });
		expect(connected).toHaveBeenCalledTimes(2);
		dispose();
		next.receive('channel', { id, type: 'registryUpdated', body: { key: 'tabs', value: [] } });
		expect(updated).not.toHaveBeenCalled();
	});

	it('forwards valid registry changes on main only, preserving null and optional scopes', () => {
		initMainStreamBindings();
		const socket = sockets[0];
		socket.open();
		const id = socket.mainId();
		const type = 'registryUpdated';
		const body = { scope: ['client', 'pakki'], key: 'tabs', value: ['home', 'local'] };
		socket.receive(type, body);
		socket.receive('channel', { id: 'other', type, body });
		socket.receive('channel', { id, type, body: { ...body, scope: [1] } });
		socket.receive('channel', { id, type, body: { key: 'tabs' } });
		socket.receive('channel', { id, type, body: { ...body, key: 1 } });
		expect(updated).not.toHaveBeenCalled();
		socket.receive('channel', { id, type, body });
		socket.receive('channel', { id, type, body: { key: 'tabs', value: null } });
		expect(updated).toHaveBeenCalledTimes(2);
		expect(updated).toHaveBeenNthCalledWith(1, body);
		expect(updated).toHaveBeenNthCalledWith(2, { key: 'tabs', value: null });
	});

	it('isolates old messages, queued writes and cleanup when switching accounts or rotating tokens', () => {
		const disposeOld = initMainStreamBindings();
		const old = sockets[0];
		const stale = old.onmessage;
		sendStreamChannelMessage('main', undefined, 'old', {});
		session.patchAccount({ unreadNotificationsCount: 1 });
		expect(old.readyState).toBe(TestSocket.CONNECTING);
		session.setAccount({ id: 'b', token: 'token-b' } as session.AccountWithToken);
		expect(old.readyState).toBe(3);
		initMainStreamBindings();
		disposeOld();
		const current = sockets[1];
		expect(current.url).toContain('i=token-b');
		current.open();
		const id = current.mainId();
		expect(current.sent.map(message => message.type)).toEqual(['connect', 'h']);
		const event = { id, type: 'registryUpdated', body: { key: 'tabs', value: [] } };
		stale?.({ data: JSON.stringify({ type: 'channel', body: event }) });
		expect(updated).not.toHaveBeenCalled();
		current.receive('channel', event);
		expect(updated).toHaveBeenCalledOnce();
		current.close();
		session.patchAccount({ token: 'token-c' });
		window.dispatchEvent(new window.Event('online'));
		vi.advanceTimersByTime(30_000);
		expect(sockets).toHaveLength(2);
	});
});
