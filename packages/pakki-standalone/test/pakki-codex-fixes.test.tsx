/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { connectStreamChannel, disposeStream, sendStreamChannelMessage } from '@/core/api.js';
import { createPakkiProfileFromExisting } from '@/core/pakki-locks.js';
import { setAccount } from '@/core/session.js';
import { Modal } from '@/ui/Modal.js';
import { runAiScriptProgram } from '@/views/features/AiScriptRuntime.js';

afterEach(() => {
	disposeStream();
	setAccount(null);
	window.document.body.innerHTML = '';
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('Remediation regression guards', () => {
	test('AiScript Mk:api never falls back to signed-in session token', async () => {
		setAccount({
			id: 'u-alice',
			username: 'alice',
			host: null,
			token: 'SECRET_SESSION_TOKEN',
		} as never);

		const sentBodies: string[] = [];
		vi.spyOn(window, 'fetch').mockImplementation(async (_url, init) => {
			sentBodies.push(String(init?.body ?? ''));
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		});

		const handle = runAiScriptProgram({
			flashId: 'fl-untrusted',
			script: '/// @ 0.16.0\nMk:api("stats", {})',
			onTreeChange: () => {},
			onError: () => {},
		});

		await new Promise((r) => window.setTimeout(r, 40));
		handle.abort();

		expect(sentBodies.length).toBeGreaterThan(0);
		const parsed = JSON.parse(sentBodies[0]) as Record<string, unknown>;
		expect(parsed.i).toBeUndefined();
		expect(sentBodies[0]).not.toContain('SECRET_SESSION_TOKEN');
	});

	test('createPakkiProfileFromExisting handles missing preferences and strips accounts', () => {
		const malformedLegacy = {
			id: 'legacy-1',
			name: 'Classic',
			accounts: [{ id: 'u1', token: 'LEAKED_TOKEN' }],
		} as unknown as Parameters<typeof createPakkiProfileFromExisting>[0];

		const profile = createPakkiProfileFromExisting(malformedLegacy);
		expect(profile.preferences).toBeTypeOf('object');
		expect('accounts' in (profile as unknown as Record<string, unknown>)).toBe(false);
		expect(JSON.stringify(profile)).not.toContain('LEAKED_TOKEN');
	});

	test('sendStreamChannelMessage emits channel payload over WebSocket', () => {
		const sentFrames: string[] = [];
		class MockWebSocket {
			public static readonly OPEN = 1;
			public readyState = 1;
			public onopen: (() => void) | null = null;
			public onmessage: ((ev: { data: string }) => void) | null = null;
			public onclose: (() => void) | null = null;
			public onerror: (() => void) | null = null;
			public send(data: string): void {
				sentFrames.push(data);
			}
			public close(): void {
				this.readyState = 3;
			}
		}

		vi.stubGlobal('WebSocket', MockWebSocket);
		setAccount({
			id: 'u-alice',
			username: 'alice',
			host: null,
			token: 'tok-stream',
		} as never);

		const disconnect = connectStreamChannel('reversiGame', { gameId: 'g1' }, () => {});
		expect(sendStreamChannelMessage('reversiGame', { gameId: 'g2' }, 'ready', true)).toBe(false);
		const ok = sendStreamChannelMessage('reversiGame', { gameId: 'g1' }, 'putStone', { pos: 19, id: 'op1' });
		expect(ok).toBe(true);

		const chFrame = sentFrames
			.map((raw) => JSON.parse(raw) as { type?: string; body?: { type?: string; body?: unknown } })
			.find((msg) => msg.type === 'ch');
		expect(chFrame?.body?.type).toBe('putStone');
		expect(chFrame?.body?.body).toEqual({ pos: 19, id: 'op1' });
		disconnect();
	});

	test('Modal retains non-zero data-pakki-layer-z during Presence exit', () => {
		vi.useFakeTimers();
		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		const root = createRoot(host);

		act(() => {
			root.render(
				<Modal open onClose={() => {}} title="Layer Check">
					<button type="button">Action</button>
				</Modal>,
			);
		});

		const openLayer = window.document.body.querySelector('[data-pakki-layer-z]');
		const openZ = Number(openLayer?.getAttribute('data-pakki-layer-z') ?? '0');
		expect(openZ).toBeGreaterThan(0);

		act(() => {
			root.render(
				<Modal open={false} onClose={() => {}} title="Layer Check">
					<button type="button">Action</button>
				</Modal>,
			);
		});

		const exitingLayer = window.document.body.querySelector('[data-pakki-layer-z]');
		expect(exitingLayer).not.toBeNull();
		expect(Number(exitingLayer?.getAttribute('data-pakki-layer-z') ?? '0')).toBe(openZ);

		act(() => {
			root.unmount();
		});
		host.remove();
	});
});
