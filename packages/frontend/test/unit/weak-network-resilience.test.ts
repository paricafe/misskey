/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import {
	fetchWithRetry,
	isIdempotentMisskeyReadEndpoint,
	isNetworkTimeoutError,
	isResponseStreamReadError,
	isTimelineFeedEndpoint,
	parseJsonResponseSafe,
	resolveInitialTimelineRequestBudget,
	retryDynamicImport,
} from '@@/js/network.js';
import { SW_BOOT_PREFETCH_STATUS_HEADER } from '@@/js/sw-boot-descriptor.js';
import MkImgWithBlurhash from '@/components/MkImgWithBlurhash.vue';
import MkDriveFileThumbnail from '@/components/MkDriveFileThumbnail.vue';
import MkAvatar from '@/components/global/MkAvatar.vue';
import MkErrorPage from '@/pages/_error_.vue';
import * as unisonReloadModule from '@/utility/unison-reload.js';
import { Cache } from '@/utility/cache.js';
import { misskeyApi, misskeyApiGet, pendingApiRequestsCount } from '@/utility/misskey-api.js';
import { preferState } from '../setup.unit.js';

describe('Classic weak-network and unstable-proxy resilience', () => {
	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	test('retries idempotent read endpoints on transient HTML 502/503 proxy errors and coalesces concurrent identical reads', async () => {
		let timelineCalls = 0;
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.endsWith('/notes/timeline')) {
				timelineCalls += 1;
				if (timelineCalls === 1) {
					return new Response('<html><body>502 Bad Gateway</body></html>', {
						status: 502,
						headers: { 'Content-Type': 'text/html' },
					});
				}
				return new Response(JSON.stringify([{ id: 'note-1' }]), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		const [resA, resB] = await Promise.all([
			misskeyApi('notes/timeline', { limit: 10 }),
			misskeyApi('notes/timeline', { limit: 10 }),
		]);

		expect(resA).toEqual([{ id: 'note-1' }]);
		expect(resB).toEqual([{ id: 'note-1' }]);
		// Coalesced into 1 logical operation (1 initial 502 + 1 successful retry = 2 total network calls, not 4)
		expect(fetchSpy).toHaveBeenCalledTimes(2);
		expect(pendingApiRequestsCount.value).toBe(0);
	});

	test('never retries non-idempotent mutation endpoints and normalizes HTML 504 gateway errors cleanly', async () => {
		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(
			new Response('<html><body>504 Gateway Time-out</body></html>', {
				status: 504,
				headers: { 'Content-Type': 'text/html' },
			}),
		);

		let caught: unknown = null;
		try {
			await misskeyApi('notes/create', { text: 'hello world' });
		} catch (err) {
			caught = err;
		}

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(caught).toMatchObject({
			code: 'PROXY_GATEWAY_ERROR',
			httpStatus: 504,
			kind: 'server',
		});
		expect(pendingApiRequestsCount.value).toBe(0);
	});

	test('fast-retries idempotent notes/reactions/create with identical Idempotency-Key on Load failed and never retries 4xx business errors', async () => {
		const seenKeys: Array<string | null> = [];
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (_input, init) => {
			const headers = new Headers(init?.headers);
			seenKeys.push(headers.get('Idempotency-Key'));
			if (seenKeys.length <= 2) {
				throw new TypeError('Load failed');
			}
			return new Response(null, { status: 204 });
		});

		await misskeyApi('notes/reactions/create', { noteId: 'n1', reaction: '👍' }, undefined, undefined, {
			idempotencyKey: 'idemp-reaction-1',
			timeoutMs: 6_000,
			silent: true,
		});

		expect(fetchSpy).toHaveBeenCalledTimes(3);
		expect(seenKeys).toEqual(['idemp-reaction-1', 'idemp-reaction-1', 'idemp-reaction-1']);

		fetchSpy.mockClear();
		fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({
			error: {
				id: 'block-err',
				code: 'YOU_HAVE_BEEN_BLOCKED',
				message: 'Blocked',
				kind: 'client',
				info: {},
			},
		}), {
			status: 400,
			headers: { 'Content-Type': 'application/json' },
		}));

		await expect(misskeyApi('notes/reactions/create', { noteId: 'n2', reaction: '👍' }, undefined, undefined, {
			idempotencyKey: 'idemp-reaction-2',
			timeoutMs: 6_000,
			silent: true,
		})).rejects.toMatchObject({ code: 'YOU_HAVE_BEEN_BLOCKED', httpStatus: 400 });
		expect(fetchSpy).toHaveBeenCalledTimes(1);
	});

	test('rejects captive-portal 200 HTML on /api/* instead of poisoning callers with undefined/SyntaxError', async () => {
		vi.spyOn(window, 'fetch').mockResolvedValue(
			new Response('<!DOCTYPE html><html>Captive Portal Login</html>', {
				status: 200,
				headers: { 'Content-Type': 'text/html' },
			}),
		);

		await expect(misskeyApiGet('emojis', {})).rejects.toMatchObject({
			code: 'INVALID_PROXY_RESPONSE',
			httpStatus: 200,
		});
		expect(pendingApiRequestsCount.value).toBe(0);
	});

	test('deprioritizes background endpoints with priority=low without incrementing pendingApiRequestsCount', async () => {
		let seenPriority: string | undefined;
		let pendingDuringFetch = -1;

		vi.spyOn(window, 'fetch').mockImplementation(async (_input, init) => {
			if (init && 'priority' in init && typeof init.priority === 'string') {
				seenPriority = init.priority;
			}
			pendingDuringFetch = pendingApiRequestsCount.value;
			return new Response(null, { status: 204 });
		});

		await misskeyApi('i/claim-achievement', { name: 'notes1' });

		expect(seenPriority).toBe('low');
		expect(pendingDuringFetch).toBe(0);
		expect(pendingApiRequestsCount.value).toBe(0);
	});

	test('aborts hung proxy TCP connections on timeout and retries when retryable', async () => {
		vi.useFakeTimers();
		let calls = 0;
		const hungFetch: typeof fetch = (_input, init) => {
			calls += 1;
			if (calls === 1) {
				const { promise, reject } = Promise.withResolvers<Response>();
				init?.signal?.addEventListener('abort', () => {
					reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
				}, { once: true });
				return promise;
			}
			return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
		};

		const pending = fetchWithRetry('https://misskey.test/api/meta', { method: 'POST' }, {
			timeoutMs: 3_000,
			retryable: true,
			maxRetries: 1,
			baseDelayMs: 100,
			fetchImpl: hungFetch,
		});

		await vi.advanceTimersByTimeAsync(3_500);
		const res = await pending;
		expect(res.status).toBe(200);
		expect(calls).toBe(2);

		// Non-retryable hung request rejects with NetworkTimeoutError after timeoutMs
		const hungMutation = fetchWithRetry('https://misskey.test/api/notes/create', { method: 'POST' }, {
			timeoutMs: 2_000,
			retryable: false,
			fetchImpl: (_input, init) => {
				const { promise, reject } = Promise.withResolvers<Response>();
				init?.signal?.addEventListener('abort', () => {
					reject(init.signal?.reason);
				}, { once: true });
				return promise;
			},
		});
		const rejectedAssertion = hungMutation.then(
			() => {
				throw new Error('Expected timeout rejection');
			},
			(err: unknown) => {
				expect(isNetworkTimeoutError(err)).toBe(true);
			},
		);
		await vi.advanceTimersByTimeAsync(2_100);
		await rejectedAssertion;
	});

	test('keeps external abort and timeout active after response headers arrive while reading body', async () => {
		const createSlowBodyResponse = (signal?: AbortSignal | null) => {
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					const encoder = new TextEncoder();
					controller.enqueue(encoder.encode('{"value":'));
					const finishTimer = setTimeout(() => {
						try {
							controller.enqueue(encoder.encode('1}'));
							controller.close();
						} catch {
						}
					}, 300);
					signal?.addEventListener('abort', () => {
						clearTimeout(finishTimer);
						try {
							controller.error(signal.reason ?? new DOMException('Aborted', 'AbortError'));
						} catch {
						}
					}, { once: true });
				},
			});
			return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
		};

		const abortController = new AbortController();
		const resAbort = await fetchWithRetry('https://misskey.test/api/notes/show', {
			method: 'POST',
			signal: abortController.signal,
		}, {
			timeoutMs: 5_000,
			fetchImpl: async (_input, init) => createSlowBodyResponse(init?.signal),
		});
		const abortReadPromise = parseJsonResponseSafe(resAbort);
		abortController.abort();
		await expect(abortReadPromise).rejects.toMatchObject({ name: 'AbortError' });

		const resTimeout = await fetchWithRetry('https://misskey.test/api/notes/show', {
			method: 'POST',
		}, {
			timeoutMs: 60,
			fetchImpl: async (_input, init) => createSlowBodyResponse(init?.signal),
		});
		let timeoutErr: unknown;
		try {
			await parseJsonResponseSafe(resTimeout);
		} catch (err) {
			timeoutErr = err;
		}
		expect(isNetworkTimeoutError(timeoutErr)).toBe(true);
	});

	test('Cache.fetch deduplicates concurrent cold-cache requests', async () => {
		let count = 0;
		const cache = new Cache<string[]>(60_000, async () => {
			count += 1;
			await Promise.resolve();
			return ['list-a'];
		});

		const [a, b, c] = await Promise.all([cache.fetch(), cache.fetch(), cache.fetch()]);
		expect(count).toBe(1);
		expect(a).toEqual(['list-a']);
		expect(b).toEqual(['list-a']);
		expect(c).toEqual(['list-a']);
	});

	test('retryDynamicImport recovers from transient chunk drops and fails fast when offline', async () => {
		let attempts = 0;
		const mod = await retryDynamicImport(async () => {
			attempts += 1;
			if (attempts < 3) {
				throw new TypeError('Failed to fetch dynamically imported module');
			}
			return { default: 'loaded-chunk' };
		}, { baseDelayMs: 20 });

		expect(mod.default).toBe('loaded-chunk');
		expect(attempts).toBe(3);

		vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
		let offlineAttempts = 0;
		await expect(retryDynamicImport(async () => {
			offlineAttempts += 1;
			throw new TypeError('Failed to fetch dynamically imported module');
		}, { baseDelayMs: 20 })).rejects.toThrow('Failed to fetch dynamically imported module');
		expect(offlineAttempts).toBe(1);
	});

	test('MkImgWithBlurhash defaults to eager loading and reveals avatars and drive thumbnails immediately on load even if decode() stalls', async () => {
		preferState.enableHighQualityImagePlaceholders = true;

		const avatarView = render(MkAvatar, {
			props: {
				user: {
					id: 'me-1',
					username: 'alice',
					host: null,
					name: 'Alice',
					avatarUrl: 'https://media.misskey.test/avatar.webp?url=me&avatar=1',
					avatarBlurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
					avatarDecorations: [],
					isCat: false,
					isBot: false,
					emojis: {},
					onlineStatus: 'online',
					badgeRoles: [],
				} as never,
			},
			global: {
				directives: {
					'user-preview': {},
				},
			},
		});

		const avatarImg = avatarView.container.querySelector('img') as HTMLImageElement;
		expect(avatarImg.getAttribute('loading')).toBe('eager');
		expect(avatarImg.style.display).not.toBe('none');
		expect(avatarImg.style.opacity).toBe('0');
		Object.defineProperty(avatarImg, 'complete', { configurable: true, get: () => true });
		Object.defineProperty(avatarImg, 'naturalWidth', { configurable: true, get: () => 128 });
		avatarImg.decode = () => new Promise<void>(() => {});

		avatarImg.dispatchEvent(new Event('load'));
		await nextTick();
		expect(avatarImg.style.opacity).not.toBe('0');
		avatarView.unmount();

		const thumbView = render(MkDriveFileThumbnail, {
			props: {
				file: {
					id: 'file-first',
					createdAt: '2026-12-17T00:00:00.000Z',
					name: 'first.webp',
					type: 'image/webp',
					md5: '00000000000000000000000000000000',
					size: 12345,
					isSensitive: false,
					blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
					properties: { width: 640, height: 640 },
					url: 'https://media.misskey.test/files/first.webp',
					thumbnailUrl: 'https://media.misskey.test/files/thumbnail-first.webp',
					comment: null,
					folderId: null,
					folder: null,
					userId: 'me-1',
					user: null,
				} as never,
				fit: 'cover',
			},
			global: {
				directives: {
					panel: {},
				},
				stubs: {
					MkBlurhash: true,
				},
			},
		});

		const thumbImg = thumbView.container.querySelector('img') as HTMLImageElement;
		expect(thumbImg.getAttribute('loading')).toBe('eager');
		expect(thumbImg.style.opacity).toBe('0');
		Object.defineProperty(thumbImg, 'complete', { configurable: true, get: () => true });
		Object.defineProperty(thumbImg, 'naturalWidth', { configurable: true, get: () => 640 });
		thumbImg.decode = () => new Promise<void>(() => {});

		thumbImg.dispatchEvent(new Event('load'));
		await nextTick();
		expect(thumbImg.style.opacity).not.toBe('0');
		thumbView.unmount();

		const mediaView = render(MkImgWithBlurhash, {
			props: {
				src: 'https://media.misskey.test/image.webp?url=photo-warm',
				onlyAvgColor: false,
			},
			global: {
				stubs: {
					MkBlurhash: true,
				},
			},
		});
		const mediaImg = mediaView.container.querySelector('img') as HTMLImageElement;
		expect(mediaImg.getAttribute('loading')).toBe('eager');
		Object.defineProperty(mediaImg, 'complete', { configurable: true, get: () => true });
		Object.defineProperty(mediaImg, 'naturalWidth', { configurable: true, get: () => 800 });
		mediaImg.decode = () => new Promise<void>(() => {});

		mediaImg.dispatchEvent(new Event('load'));
		await nextTick();
		expect(mediaImg.style.opacity).not.toBe('0');
		mediaView.unmount();
	});

	test('timeline reads, backoff retries, and dynamic imports succeed without Promise.withResolvers', async () => {
		const promiseCtor = Promise as unknown as { withResolvers?: unknown };
		const originalWithResolvers = promiseCtor.withResolvers;
		promiseCtor.withResolvers = undefined;

		try {
			let calls = 0;
			vi.spyOn(window, 'fetch').mockImplementation(async () => {
				calls += 1;
				if (calls === 1) {
					return new Response('502 Bad Gateway', { status: 502, headers: { 'Content-Type': 'text/plain' } });
				}
				return new Response(JSON.stringify([{ id: 'legacy-browser-note' }]), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			});

			const notes = await misskeyApi('notes/timeline', { limit: 5 });
			expect(notes).toEqual([{ id: 'legacy-browser-note' }]);
			expect(calls).toBe(2);

			const chunk = await retryDynamicImport(async () => ({ loaded: true }), {
				timeoutMs: 1_000,
				baseDelayMs: 1,
			});
			expect(chunk).toEqual({ loaded: true });
		} finally {
			promiseCtor.withResolvers = originalWithResolvers;
		}
	});

	test('retries idempotent reads once on mid-body stream truncation while never retrying mutations', async () => {
		const makeMidBodyResetResponse = () => {
			let pulled = false;
			return new Response(new ReadableStream<Uint8Array>({
				pull(controller) {
					if (!pulled) {
						pulled = true;
						controller.enqueue(new TextEncoder().encode('[{"id":"n-trunc"'));
						return;
					}
					controller.error(new TypeError('Premature close'));
				},
			}), { status: 200, headers: { 'Content-Type': 'application/json' } });
		};

		let readCalls = 0;
		let writeCalls = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.endsWith('/notes/timeline')) {
				readCalls += 1;
				if (readCalls === 1) return makeMidBodyResetResponse();
				return new Response(JSON.stringify([{ id: 'n-recovered' }]), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			}
			if (url.endsWith('/notes/create')) {
				writeCalls += 1;
				return makeMidBodyResetResponse();
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		const timeline = await misskeyApi('notes/timeline', { limit: 10 });
		expect(timeline).toEqual([{ id: 'n-recovered' }]);
		expect(readCalls).toBe(2);

		let mutationErr: unknown;
		try {
			await misskeyApi('notes/create', { text: 'do not duplicate' });
		} catch (err) {
			mutationErr = err;
		}
		expect(writeCalls).toBe(1);
		expect(isResponseStreamReadError(mutationErr)).toBe(true);
		expect(pendingApiRequestsCount.value).toBe(0);

		let forbiddenCalls = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async () => {
			forbiddenCalls += 1;
			let sentChunk = false;
			return new Response(new ReadableStream<Uint8Array>({
				pull(controller) {
					if (!sentChunk) {
						sentChunk = true;
						controller.enqueue(new TextEncoder().encode('{"error":'));
						return;
					}
					controller.error(new TypeError('Premature close'));
				},
			}), { status: 403, headers: { 'Content-Type': 'application/json' } });
		});
		await expect(misskeyApi('notes/timeline', { limit: 5 })).rejects.toMatchObject({
			httpStatus: 403,
			code: 'HTTP_403',
		});
		expect(forbiddenCalls).toBe(1);

		let stalledForbiddenCalls = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async (_input, init) => {
			stalledForbiddenCalls += 1;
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
		await expect(misskeyApi('notes/timeline', { limit: 5 }, undefined, undefined, { timeoutMs: 40 })).rejects.toMatchObject({
			httpStatus: 403,
			code: 'HTTP_403',
		});
		expect(stalledForbiddenCalls).toBe(1);
	});

	test('_error_.vue renders immediately without blocking on meta and forces SW bypass reload on version skew', async () => {
		let resolveMeta!: (res: Response) => void;
		const postMessage = vi.fn();
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: {
				controller: { postMessage },
				getRegistration: vi.fn(async () => null),
			},
			configurable: true,
		});
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation((_input, init) => new Promise<Response>((resolve, reject) => {
			resolveMeta = resolve;
			init?.signal?.addEventListener('abort', () => {
				reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
			}, { once: true });
		}));
		const reloadSpy = vi.spyOn(unisonReloadModule, 'unisonReload').mockImplementation(() => {});

		try {
			const view = render(MkErrorPage, {
				props: { error: new Error('chunk missing') },
				global: {
					stubs: {
						MkButton: {
							template: '<button type="button" @click="$emit(\'click\')"><slot/></button>',
						},
						MkLink: {
							template: '<a><slot/></a>',
						},
					},
				},
			});

			const initialButton = view.container.querySelector('button');
			expect(initialButton).not.toBeNull();
			expect(view.container.textContent).toContain('chunk missing');
			expect(pendingApiRequestsCount.value).toBe(0);
			expect(fetchSpy).toHaveBeenCalledTimes(1);

			resolveMeta(new Response(JSON.stringify({ version: '2099.0.0-skew' }), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			}));
			await waitFor(() => {
				expect(postMessage).toHaveBeenCalledWith({ msg: 'evictAppShell' });
			});

			await fireEvent.click(initialButton!);
			await waitFor(() => {
				expect(reloadSpy).toHaveBeenCalledWith(expect.stringContaining('__mk_sw_bypass=1'), true);
			});
			view.unmount();
		} finally {
			Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
		}
	});

	test('classifies timeline feed endpoints, marks notes/direct-messages idempotent read, and deducts SW prefetch attempt', async () => {
		const timelineEndpoints = [
			'notes/timeline',
			'notes/local-timeline',
			'notes/hybrid-timeline',
			'notes/global-timeline',
			'notes/user-list-timeline',
			'antennas/notes',
			'channels/timeline',
			'roles/notes',
			'notes/mentions',
			'notes/direct-messages',
		];
		for (const ep of timelineEndpoints) {
			expect(isTimelineFeedEndpoint(ep)).toBe(true);
			expect(isIdempotentMisskeyReadEndpoint(ep)).toBe(true);
		}
		expect(isTimelineFeedEndpoint('i/notifications')).toBe(false);
		expect(isTimelineFeedEndpoint('notes/detail')).toBe(false);
		expect(isTimelineFeedEndpoint('notes/create')).toBe(false);
		expect(resolveInitialTimelineRequestBudget()).toEqual({ timeoutMs: 11_000, maxRetries: 1, maxTransportRetries: 1 });
		expect(resolveInitialTimelineRequestBudget({ swAttemptFailed: true })).toEqual({ timeoutMs: 11_000, maxRetries: 0, maxTransportRetries: 0 });
		expect(resolveInitialTimelineRequestBudget({ background: true })).toEqual({ timeoutMs: 11_000, maxRetries: 0, maxTransportRetries: 0 });

		vi.resetModules();
		const el = window.document.createElement('script');
		el.type = 'application/json';
		el.id = 'misskey_meta';
		el.textContent = JSON.stringify({
			version: '2026.12.1-pari.4',
			policies: { ltlAvailable: true, gtlAvailable: true },
		});
		window.document.head.appendChild(el);
		const bootPrefetch = await import('@/utility/boot-timeline-prefetch.js');
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: { controller: { postMessage: vi.fn() } },
			configurable: true,
		});
		const calls: string[] = [];
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			calls.push(url);
			if (url.includes('/_sw_boot_prefetch_')) {
				return new Response(null, {
					status: 204,
					headers: { [SW_BOOT_PREFETCH_STATUS_HEADER]: 'timeout' },
				});
			}
			return new Response('bad gateway', { status: 502 });
		});

		try {
			bootPrefetch.startClassicBootTimelinePrefetch('/timeline');
			const pending = bootPrefetch.consumeClassicBootTimelinePrefetch('notes/local-timeline', {
				withRenotes: true,
				withReplies: false,
				limit: 15,
				allowPartial: true,
			});
			expect(pending).not.toBeNull();
			await expect(pending!).rejects.toMatchObject({ httpStatus: 502 });
			expect(calls.filter(u => u.includes('/api/notes/local-timeline'))).toHaveLength(1);
			expect(fetchSpy).toHaveBeenCalledTimes(2);
		} finally {
			el.remove();
			bootPrefetch.clearClassicBootTimelinePrefetch();
			Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
		}
	});
});
