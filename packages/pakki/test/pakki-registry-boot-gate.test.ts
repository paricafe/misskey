/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PakkiBridge, PakkiTimelineSrc } from '@/runtime/types.js';
import type { AccountWithToken, InstanceMetaWithEmojis } from '@/runtime/session.js';
import { armPakkiBootGate, cancelPakkiWarmupGroup, disposePakkiWarmup, markPakkiBootSettled } from '@/core/pakki-warmup.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import { startPakkiTimelineSync } from '@/host/timeline-sync.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import { reloadPreferencesFromStorage } from '@/runtime/preferences.js';
import { setAccount, setInstance } from '@/runtime/session.js';

const scope = ['client', 'pakki', 'timeline'];
const account = (id: string) => ({ id, username: id, token: 'token-' + id, policies: { ltlAvailable: true, gtlAvailable: true } }) as AccountWithToken;

describe('Pakki registry sync boot gate', () => {
	let bridge: PakkiBridge;
	let stop: (() => void) | null = null;
	let remote: { version: number; tabs: PakkiTimelineSrc[] } | undefined;
	let reads: Array<{ priority?: RequestPriority }>;
	let writes: unknown[];

	beforeEach(() => {
		vi.useFakeTimers();
		disposePakkiWarmup();
		window.localStorage.clear();
		setAccount(null);
		setInstance({ policies: { gtlAvailable: true, ltlAvailable: true } } as InstanceMetaWithEmojis);
		setAccount(account('gate-a'));
		reloadPreferencesFromStorage();
		remote = { version: 1, tabs: ['local', 'home', 'global'] };
		reads = [];
		writes = [];
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(window, 'fetch').mockImplementation(async (url, init) => {
			const endpoint = String(url).split('/api/').at(-1)!;
			const params = JSON.parse(String(init?.body));
			if (endpoint === 'i/registry/get-all') {
				reads.push({ priority: init?.priority });
				return Response.json(remote ? { tabs: remote } : {});
			}
			if (endpoint === 'i/registry/set') {
				writes.push(params);
				remote = params.value;
				return new Response(null, { status: 204 });
			}
			return Response.json([]);
		});
		bridge = createStandalonePakkiBridge();
	});

	afterEach(() => {
		stop?.();
		stop = null;
		bridge.dispose();
		disposePakkiWarmup();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('defers initial pre-stream sync until boot settles and coalesces unstarted mainStreamConnected', async () => {
		armPakkiBootGate(3000);
		stop = startPakkiTimelineSync(bridge);

		await vi.advanceTimersByTimeAsync(200);
		expect(reads).toHaveLength(0);

		emitGlobalEvent('mainStreamConnected');
		await vi.advanceTimersByTimeAsync(200);
		expect(reads).toHaveLength(0);

		markPakkiBootSettled();
		await vi.advanceTimersByTimeAsync(500);
		expect(reads).toHaveLength(1);
		expect(reads[0]!.priority).toBe('low');
		expect(bridge.getSnapshot().timelineTabs.map(t => t.key)).toEqual(['local', 'home', 'global']);
	});

	it('preserves post-start mainStreamConnected confirmation catch-up', async () => {
		armPakkiBootGate(3000);
		stop = startPakkiTimelineSync(bridge);
		markPakkiBootSettled();
		await vi.advanceTimersByTimeAsync(500);
		expect(reads).toHaveLength(1);

		remote = { version: 1, tabs: ['global', 'home', 'local'] };
		emitGlobalEvent('mainStreamConnected');
		await vi.advanceTimersByTimeAsync(50);
		expect(reads).toHaveLength(2);
		expect(bridge.getSnapshot().timelineTabs.map(t => t.key)).toEqual(['global', 'home', 'local']);
	});

	it('bypasses deferred boot warmup immediately on local edit', async () => {
		armPakkiBootGate(3000);
		stop = startPakkiTimelineSync(bridge);
		await vi.advanceTimersByTimeAsync(100);
		expect(reads).toHaveLength(0);

		bridge.actions.setTimelineTabOrder!(['global', 'local', 'home']);
		await vi.advanceTimersByTimeAsync(250);
		expect(reads).toHaveLength(1);
		expect(writes).toHaveLength(1);
		expect(writes[0]).toMatchObject({ scope, key: 'tabs' });
	});

	it('re-enqueues initial boot sync if external signal aborts while request is in flight', async () => {
		let callCount = 0;
		const firstAbort = Promise.withResolvers<void>();
		vi.mocked(window.fetch).mockImplementation(async (url, init) => {
			const endpoint = String(url).split('/api/').at(-1)!;
			if (endpoint === 'i/registry/get-all') {
				callCount += 1;
				reads.push({ priority: init?.priority });
				if (callCount === 1) {
					return await new Promise<Response>((_resolve, reject) => {
						init?.signal?.addEventListener('abort', () => {
							firstAbort.resolve();
							reject(new DOMException('Aborted', 'AbortError'));
						}, { once: true });
					});
				}
				return Response.json({ tabs: remote });
			}
			return new Response(null, { status: 204 });
		});

		armPakkiBootGate(3000);
		stop = startPakkiTimelineSync(bridge);
		markPakkiBootSettled();
		await vi.advanceTimersByTimeAsync(300);
		expect(reads).toHaveLength(1);

		cancelPakkiWarmupGroup('boot:registry');
		await firstAbort.promise;
		await vi.advanceTimersByTimeAsync(500);
		expect(reads).toHaveLength(2);
		expect(bridge.getSnapshot().timelineTabs.map(t => t.key)).toEqual(['local', 'home', 'global']);
	});

	it('marks an in-flight bypassed boot read stale when mainStreamConnected fires before boot settles', async () => {
		const firstRead = Promise.withResolvers<Response>();
		let readCount = 0;
		vi.mocked(window.fetch).mockImplementation(async (url, init) => {
			const endpoint = String(url).split('/api/').at(-1)!;
			const params = JSON.parse(String(init?.body));
			if (endpoint === 'i/registry/get-all') {
				readCount += 1;
				reads.push({ priority: init?.priority });
				if (readCount === 1) {
					return await firstRead.promise;
				}
				return Response.json({ tabs: { version: 1, tabs: ['antenna:a1', 'global', 'local', 'home'] } });
			}
			if (endpoint === 'antennas/list') {
				return Response.json([{ id: 'a1', name: 'Weather', keywords: [] }]);
			}
			if (endpoint === 'i/registry/set') {
				writes.push(params);
				return new Response(null, { status: 204 });
			}
			return Response.json([]);
		});

		armPakkiBootGate(3000);
		stop = startPakkiTimelineSync(bridge);
		bridge.actions.setTimelineTabOrder!(['local', 'global', 'home']);
		await vi.advanceTimersByTimeAsync(150);
		expect(reads).toHaveLength(1);

		emitGlobalEvent('mainStreamConnected');
		firstRead.resolve(Response.json({ tabs: { version: 1, tabs: ['home', 'local', 'global'] } }));
		await vi.advanceTimersByTimeAsync(100);

		expect(reads).toHaveLength(2);
		expect(writes).toHaveLength(1);
		expect(writes[0]).toMatchObject({ scope, key: 'tabs', value: { version: 1, tabs: ['local', 'global', 'home', 'antenna:a1'] } });
		expect(bridge.getSnapshot().timelineTabs.map(t => t.key)).toEqual(['local', 'global', 'home', 'antenna:a1']);
	});
});
