/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNetworkTimeoutError, isResponseStreamReadError } from '@@/js/network.js';
import { setPakkiApiRuntime } from '@/core/api-client.js';
import {
	enqueuePakkiNoteReaction,
	getPendingPakkiNoteReaction,
	resetPakkiNoteReactionOutbox,
} from '@/core/note-reactions.js';
import { setPakkiI18n } from '@/core/runtime.js';
import { clearPakkiUrlPreviewCacheForTest, PakkiUrlPreview } from '@/note/PakkiUrlPreview.js';
import { lazyNamedExport } from '@/pages/shared/lazy-route.js';
import { connectStreamChannel, createPakkiApiRuntime, disposeStream, pakkiApi } from '@/runtime/api.js';
import { ensurePakkiJson5Loaded } from '@/runtime/json5-bridge.js';
import { fetchCustomEmojisIfNeeded, getCustomEmojis, loginWithToken, setAccount } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { PakkiErrorBoundary } from '@/shell/PakkiErrorBoundary.js';
import { createTestPakkiI18n } from './test-i18n.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Pakki weak-network and unstable-proxy resilience', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		clearPakkiUrlPreviewCacheForTest();
	});

	afterEach(() => {
		disposeStream();
		clearPakkiUrlPreviewCacheForTest();
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('retries idempotent pakkiApi reads on 502 HTML gateway errors, coalesces concurrent reads, and does not retry mutations', async () => {
		let readAttempts = 0;
		let writeAttempts = 0;

		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.endsWith('/users/show')) {
				readAttempts += 1;
				if (readAttempts === 1) {
					return new Response('<html>502 Bad Gateway</html>', { status: 502 });
				}
				return new Response(JSON.stringify({
					id: 'u-1',
					username: 'alice',
					host: null,
					avatarUrl: '/a.png',
				}), { status: 200 });
			}
			if (url.endsWith('/notes/create')) {
				writeAttempts += 1;
				return new Response('<html>503 Service Unavailable</html>', { status: 503 });
			}
			throw new Error(`Unexpected URL ${url}`);
		});

		const [u1, u2] = await Promise.all([
			pakkiApi<{ id: string; username: string }>('users/show', { username: 'alice' }),
			pakkiApi<{ id: string; username: string }>('users/show', { username: 'alice' }),
		]);

		expect(u1.username).toBe('alice');
		expect(u2.username).toBe('alice');
		expect(readAttempts).toBe(2);

		await expect(pakkiApi('notes/create', { text: 'no duplicate post' })).rejects.toMatchObject({
			status: 503,
			code: 'PROXY_GATEWAY_ERROR',
		});
		expect(writeAttempts).toBe(1);
	});

	it('recovers lazyNamedExport routes when clicking PakkiErrorBoundary Retry after an initial chunk outage', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const onlineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

		let shouldFail = true;
		let loaderCalls = 0;
		const LazyDemoRoute = lazyNamedExport(async () => {
			loaderCalls += 1;
			if (shouldFail) {
				throw new TypeError('Failed to fetch dynamically imported module');
			}
			return {
				DemoPage: () => createElement('div', { 'data-testid': 'recovered-route' }, 'Route Ready'),
			};
		}, 'DemoPage');

		const host = window.document.body.appendChild(window.document.createElement('div'));
		const root = createRoot(host);
		try {
			await act(async () => {
				root.render(
					createElement(PakkiErrorBoundary, { label: 'route' },
						createElement(Suspense, { fallback: createElement('div', null, 'Loading...') },
							createElement(LazyDemoRoute, {}),
						),
					),
				);
			});

			expect(loaderCalls).toBe(1);
			const retryBtn = host.querySelector('button');
			expect(retryBtn).not.toBeNull();

			// Connection recovers; clicking Retry must invoke loader() again rather than re-throwing cached React.lazy rejection.
			onlineSpy.mockReturnValue(true);
			shouldFail = false;
			await act(async () => {
				retryBtn!.click();
			});

			expect(loaderCalls).toBe(2);
			expect(host.querySelector('[data-testid="recovered-route"]')?.textContent).toBe('Route Ready');
		} finally {
			act(() => root.unmount());
			host.remove();
		}
	});

	it('does not permanently cache negative URL previews on transient 502 proxy errors', async () => {
		let previewCalls = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async () => {
			previewCalls += 1;
			if (previewCalls === 1) {
				return new Response('Bad Gateway', { status: 502 });
			}
			return new Response(JSON.stringify({
				url: 'https://example.org/post',
				title: 'Recovered Preview Title',
				description: 'Loaded after proxy recovery',
				icon: null,
				thumbnail: null,
				sitename: 'example.org',
				sensitive: false,
				player: { url: null, width: null, height: null, allow: [] },
			}), { status: 200 });
		});

		const host = window.document.body.appendChild(window.document.createElement('div'));
		const root = createRoot(host);
		try {
			await act(async () => {
				root.render(createElement(PakkiUrlPreview, { url: 'https://example.org/post' }));
			});
			expect(previewCalls).toBe(1);

			// Remounting the same URL after transient 502 must re-fetch rather than serving a poisoned null cache entry.
			await act(async () => {
				root.render(createElement('div'));
			});
			await act(async () => {
				root.render(createElement(PakkiUrlPreview, { url: 'https://example.org/post' }));
			});
			expect(previewCalls).toBe(2);
			expect(host.textContent).toContain('Recovered Preview Title');
		} finally {
			act(() => root.unmount());
			host.remove();
		}
	});

	it('hydrates stale cached custom emojis immediately when background revalidation fails', async () => {
		const staleEmoji = {
			name: 'blobcat',
			category: 'cats',
			url: 'https://example.org/blobcat.webp',
			aliases: ['cat'],
		};
		const storage = new Map<string, string>([
			['emojis', JSON.stringify([staleEmoji])],
			['lastEmojisFetchedAt', String(Date.now() - 2 * 60 * 60 * 1000)],
		]);
		vi.spyOn(pakkiStorage, 'getItem').mockImplementation((k) => storage.get(k) ?? null);
		vi.spyOn(pakkiStorage, 'getItemAsJson').mockImplementation((k) => {
			const raw = storage.get(k);
			return raw ? JSON.parse(raw) : null;
		});
		vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Proxy connection reset'));

		const emojis = await fetchCustomEmojisIfNeeded();
		expect(emojis.some(e => e.name === 'blobcat')).toBe(true);
		expect(getCustomEmojis().some(e => e.name === 'blobcat')).toBe(true);
	});

	it('recovers stalled WebSocket handshakes and dead zombie sockets via pong liveness watchdog', () => {
		vi.useFakeTimers();

		class WatchdogSocket {
			public static readonly CONNECTING = 0;
			public static readonly OPEN = 1;
			public static readonly CLOSED = 3;
			public static instances: WatchdogSocket[] = [];
			public readyState = WatchdogSocket.CONNECTING;
			public sent: string[] = [];
			public onopen: (() => void) | null = null;
			public onmessage: ((ev: { data: string }) => void) | null = null;
			public onclose: (() => void) | null = null;
			public onerror: (() => void) | null = null;

			constructor(public readonly url: string) {
				WatchdogSocket.instances.push(this);
			}

			public open(): void {
				this.readyState = WatchdogSocket.OPEN;
				this.onopen?.();
			}

			public send(data: string): void {
				this.sent.push(data);
			}

			public close(): void {
				if (this.readyState === WatchdogSocket.CLOSED) return;
				this.readyState = WatchdogSocket.CLOSED;
				this.onclose?.();
			}
		}

		vi.stubGlobal('WebSocket', WatchdogSocket);

		const disconnect = connectStreamChannel('homeTimeline', undefined, () => {});
		expect(WatchdogSocket.instances).toHaveLength(1);

		// 1. First socket hangs in CONNECTING for 12s -> closed by handshake watchdog and reconnected
		vi.advanceTimersByTime(12_000);
		expect(WatchdogSocket.instances[0]!.readyState).toBe(WatchdogSocket.CLOSED);
		vi.advanceTimersByTime(2_000);
		expect(WatchdogSocket.instances).toHaveLength(2);

		// 2. Second socket opens, confirms pong support on first 30s idle probe, then goes zombie on next idle cycle
		const second = WatchdogSocket.instances[1]!;
		second.open();
		vi.advanceTimersByTime(30_000);
		expect(second.sent.some(msg => msg.includes('"type":"h"') && msg.includes('"pong":true'))).toBe(true);
		second.onmessage?.({ data: 'pong' });

		// Next 30s idle -> sends ping -> no pong within 8s -> socket closed & reconnect scheduled
		vi.advanceTimersByTime(30_000);
		expect(second.readyState).toBe(WatchdogSocket.OPEN);
		vi.advanceTimersByTime(8_000);
		expect(second.readyState).toBe(WatchdogSocket.CLOSED);

		disconnect();
	});

	it('ensurePakkiJson5Loaded loads cleanly', async () => {
		const codec = await ensurePakkiJson5Loaded();
		expect(codec.parse('{ a: 1, }')).toEqual({ a: 1 });
	});

	it('never replays pending reactions from account A under account B after switching accounts', async () => {
		vi.useFakeTimers();
		setPakkiApiRuntime(createPakkiApiRuntime());
		setAccount({ id: 'A', username: 'alice', token: 'token-A' } as never);

		const sent: Array<{ token: string; noteId: string; reaction: string; keepalive: boolean }> = [];
		vi.spyOn(window, 'fetch').mockImplementation(async (url, init) => {
			const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
			if (String(url).endsWith('/i')) {
				return new Response(JSON.stringify({ id: 'B', username: 'bob' }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			}
			if (String(url).endsWith('/notes/reactions/create')) {
				sent.push({
					token: String(body.i),
					noteId: String(body.noteId),
					reaction: String(body.reaction),
					keepalive: Boolean(init?.keepalive),
				});
				return new Response('bad gateway', { status: 502 });
			}
			throw new Error(`Unexpected URL: ${String(url)}`);
		});
		const reloadSpy = vi.spyOn(window.location, 'reload').mockImplementation(() => {
			window.dispatchEvent(new window.Event('pagehide'));
		});

		try {
			enqueuePakkiNoteReaction({ accountId: 'A', noteId: 'note-switch', previousReaction: null, nextReaction: '👍' });
			await vi.advanceTimersByTimeAsync(1);
			expect(sent).toEqual([{ token: 'token-A', noteId: 'note-switch', reaction: '👍', keepalive: false }]);

			await loginWithToken('token-B');
			await vi.advanceTimersByTimeAsync(5_000);

			expect(reloadSpy).toHaveBeenCalledOnce();
			expect(sent).toEqual([{ token: 'token-A', noteId: 'note-switch', reaction: '👍', keepalive: false }]);
			// Account A's pending reaction remains preserved in A's persisted outbox storage.
			expect(getPendingPakkiNoteReaction('note-switch', 'A')?.desired).toBe('👍');
		} finally {
			resetPakkiNoteReactionOutbox('A');
			resetPakkiNoteReactionOutbox('B');
			setAccount(null);
			setPakkiApiRuntime(null);
		}
	});

	it('enforces abort and timeout while pakkiApi reads a slow response body', async () => {
		const makeSlowResponse = (signal?: AbortSignal | null) => new Response(new ReadableStream<Uint8Array>({
			start(controller) {
				const encoder = new TextEncoder();
				controller.enqueue(encoder.encode('{"value":'));
				const timer = setTimeout(() => {
					try {
						controller.enqueue(encoder.encode('1}'));
						controller.close();
					} catch {
					}
				}, 300);
				signal?.addEventListener('abort', () => {
					clearTimeout(timer);
					try {
						controller.error(signal.reason ?? new DOMException('Aborted', 'AbortError'));
					} catch {
					}
				}, { once: true });
			},
		}), { status: 200, headers: { 'Content-Type': 'application/json' } });

		vi.spyOn(window, 'fetch').mockImplementation(async (_input, init) => makeSlowResponse(init?.signal));

		const abortCtrl = new AbortController();
		const abortedReq = pakkiApi('notes/show', { noteId: 'slow-abort' }, undefined, abortCtrl.signal);
		const timedOutReq = pakkiApi('notes/show', { noteId: 'slow-timeout' }, undefined, undefined, { timeoutMs: 60 });

		await new Promise((resolve) => setTimeout(resolve, 15));
		abortCtrl.abort();

		await expect(abortedReq).rejects.toMatchObject({ name: 'AbortError' });
		let timeoutErr: unknown;
		try {
			await timedOutReq;
		} catch (err) {
			timeoutErr = err;
		}
		expect(isNetworkTimeoutError(timeoutErr)).toBe(true);
	});

	it('retries idempotent pakkiApi reads once on mid-body stream truncation without retrying mutations', async () => {
		const makeTruncatedStream = () => {
			let firstChunk = true;
			return new Response(new ReadableStream<Uint8Array>({
				pull(controller) {
					if (firstChunk) {
						firstChunk = false;
						controller.enqueue(new TextEncoder().encode('{"id":"u-1"'));
						return;
					}
					controller.error(new TypeError('network error'));
				},
			}), { status: 200, headers: { 'Content-Type': 'application/json' } });
		};

		let readCalls = 0;
		let writeCalls = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.endsWith('/users/show')) {
				readCalls += 1;
				if (readCalls === 1) return makeTruncatedStream();
				return new Response(JSON.stringify({ id: 'u-1', username: 'alice', host: null, avatarUrl: '/a.png' }), { status: 200 });
			}
			if (url.endsWith('/notes/create')) {
				writeCalls += 1;
				return makeTruncatedStream();
			}
			throw new Error(`Unexpected URL ${url}`);
		});

		const user = await pakkiApi<{ id: string; username: string }>('users/show', { username: 'alice' });
		expect(user.username).toBe('alice');
		expect(readCalls).toBe(2);

		let writeErr: unknown;
		try {
			await pakkiApi('notes/create', { text: 'once only' });
		} catch (err) {
			writeErr = err;
		}
		expect(writeCalls).toBe(1);
		expect(isResponseStreamReadError(writeErr)).toBe(true);

		let authDropCalls = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async () => {
			authDropCalls += 1;
			let first = true;
			return new Response(new ReadableStream<Uint8Array>({
				pull(controller) {
					if (first) {
						first = false;
						controller.enqueue(new TextEncoder().encode('{"error":'));
						return;
					}
					controller.error(new TypeError('network error'));
				},
			}), { status: 403, headers: { 'Content-Type': 'application/json' } });
		});
		await expect(pakkiApi('users/show', { username: 'alice' })).rejects.toMatchObject({
			status: 403,
			code: 'HTTP_403',
		});
		expect(authDropCalls).toBe(1);

		let stalledAuthCalls = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async (_input, init) => {
			stalledAuthCalls += 1;
			return new Response(new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new TextEncoder().encode('{"error":'));
					init?.signal?.addEventListener('abort', () => {
						try {
							controller.error(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
						} catch {
						}
					}, { once: true });
				},
			}), { status: 403, headers: { 'Content-Type': 'application/json' } });
		});
		await expect(pakkiApi('users/show', { username: 'alice' }, undefined, undefined, { timeoutMs: 40 })).rejects.toMatchObject({
			status: 403,
			code: 'HTTP_403',
		});
		expect(stalledAuthCalls).toBe(1);
	});

	it('forwards maxRetries and maxTransportRetries through pakkiApi without retrying mutations', async () => {
		let readCalls = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async () => {
			readCalls += 1;
			return new Response('<html>502 Bad Gateway</html>', { status: 502 });
		});

		await expect(pakkiApi('notes/timeline', { limit: 15 }, undefined, undefined, {
			timeoutMs: 11_000,
			maxRetries: 0,
			maxTransportRetries: 0,
		})).rejects.toMatchObject({ status: 502, code: 'PROXY_GATEWAY_ERROR' });
		expect(readCalls).toBe(1);

		readCalls = 0;
		await expect(pakkiApi('notes/timeline', { limit: 15 }, undefined, undefined, {
			timeoutMs: 11_000,
			maxRetries: 1,
			maxTransportRetries: 1,
		})).rejects.toMatchObject({ status: 502, code: 'PROXY_GATEWAY_ERROR' });
		expect(readCalls).toBe(2);
	});

	it('applies 11s budget to Pakki initial timeline load and keeps reload, non-timeline, and mutations isolated', async () => {
		const { usePakkiPaginator } = await import('@/pages/shared/use-pakki-paginator.js');
		const calls: Array<{ endpoint: string; options: unknown }> = [];
		const fetcher = vi.fn(async (endpoint: string, _params: Record<string, unknown>, _signal?: AbortSignal, options?: unknown) => {
			calls.push({ endpoint, options });
			return [{ id: 'n1', createdAt: '2026-01-01T00:00:00.000Z' }];
		});

		let timelineApi!: ReturnType<typeof usePakkiPaginator<{ id: string; createdAt: string }>>;
		let notifApi!: ReturnType<typeof usePakkiPaginator<{ id: string; createdAt: string }>>;
		function Harness() {
			timelineApi = usePakkiPaginator({
				endpoint: 'notes/timeline',
				params: {},
				fetcher,
				holdAutoInit: true,
			});
			notifApi = usePakkiPaginator({
				endpoint: 'i/notifications',
				params: {},
				fetcher,
				holdAutoInit: true,
			});

			return null;
		}

		const host = window.document.body.appendChild(window.document.createElement('div'));
		const root = createRoot(host);
		try {
			await act(async () => {
				root.render(createElement(Harness));
			});
			await act(async () => {
				await timelineApi.init();
			});
			expect(calls.at(-1)).toEqual({
				endpoint: 'notes/timeline',
				options: { timeoutMs: 11_000, maxRetries: 1, maxTransportRetries: 1 },
			});

			await act(async () => {
				await timelineApi.reload({ keepItems: true });
			});
			expect(calls.at(-1)).toEqual({
				endpoint: 'notes/timeline',
				options: undefined,
			});

			await act(async () => {
				await timelineApi.init({ background: true });
			});
			expect(calls.at(-1)).toEqual({
				endpoint: 'notes/timeline',
				options: { priority: 'low', silent: true, timeoutMs: 11_000, maxRetries: 0, maxTransportRetries: 0 },
			});

			await act(async () => {
				await notifApi.init();
			});
			expect(calls.at(-1)).toEqual({
				endpoint: 'i/notifications',
				options: undefined,
			});
		} finally {
			act(() => root.unmount());
			host.remove();
		}
	});
});
