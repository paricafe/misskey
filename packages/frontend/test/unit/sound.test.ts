/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_AUDIO_IDLE_SUSPEND_MS, createWebAudioBufferCache } from '@@/js/sound-buffer-cache.js';

type MockSource = {
	buffer: AudioBuffer | null;
	playbackRate: { value: number };
	loop: boolean;
	onended: ((ev: Event) => void) | null;
	connect: ReturnType<typeof vi.fn>;
	start: ReturnType<typeof vi.fn>;
	stop: ReturnType<typeof vi.fn>;
	addEventListener?: (type: string, cb: () => void) => void;
	emitEnded: () => void;
};

function installMockAudioContext(opts: { withAddEventListener?: boolean } = {}) {
	const withAddEventListener = opts.withAddEventListener ?? true;
	const contexts: MockAudioContext[] = [];
	const sources: MockSource[] = [];

	class MockAudioContext {
		state: AudioContextState = 'running';
		destination = {};
		decodeAudioData = vi.fn(async (buf: ArrayBuffer) => ({
			length: Math.max(1, buf.byteLength),
			numberOfChannels: 1,
		}) as unknown as AudioBuffer);
		suspend = vi.fn(async () => {
			this.state = 'suspended';
		});
		resume = vi.fn(async () => {
			this.state = 'running';
		});
		close = vi.fn(async () => {
			this.state = 'closed';
		});
		createStereoPanner = vi.fn(() => {
			const node = {
				pan: { value: 0 },
				connect: vi.fn((next: unknown) => next),
			};
			return node;
		});
		createGain = vi.fn(() => ({
			gain: { value: 1 },
			connect: vi.fn((next: unknown) => next),
		}));
		createBufferSource = vi.fn(() => {
			const listeners: Array<() => void> = [];
			const src: MockSource = {
				buffer: null,
				playbackRate: { value: 1 },
				loop: false,
				onended: null,
				connect: vi.fn((next: unknown) => next),
				start: vi.fn(),
				stop: vi.fn(() => src.emitEnded()),
				emitEnded: () => {
					for (const cb of listeners.splice(0)) cb();
					src.onended?.(new Event('ended'));
				},
			};
			if (withAddEventListener) {
				src.addEventListener = (_type: string, cb: () => void) => {
					listeners.push(cb);
				};
			}
			sources.push(src);
			return src;
		});

		constructor() {
			contexts.push(this);
		}
	}

	Object.defineProperty(window, 'AudioContext', {
		configurable: true,
		writable: true,
		value: MockAudioContext,
	});
	return { contexts, sources };
}

function makeAudioBuffer(bytes: number): AudioBuffer {
	return {
		length: Math.max(1, Math.floor(bytes / 4)),
		numberOfChannels: 1,
	} as unknown as AudioBuffer;
}

describe('shared sound-buffer-cache and Classic sound integration', () => {
	const originalAudioContext = window.AudioContext;

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
		Object.defineProperty(window, 'AudioContext', {
			configurable: true,
			writable: true,
			value: originalAudioContext,
		});
	});

	test('deduplicates concurrent fetches/decodes, bypasses cache when useCache is false, ignores failed loads, and enforces byte LRU', async () => {
		const { contexts } = installMockAudioContext();
		const cache = createWebAudioBufferCache({ maxCacheBytes: 400, maxSingleBufferBytes: 250 });

		let resolveFetch!: (res: Response) => void;
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementationOnce(() => new Promise<Response>((res) => {
			resolveFetch = res;
		}));

		const p1 = cache.loadAudio('/sfx/a.mp3');
		const p2 = cache.loadAudio('/sfx/a.mp3');
		expect(fetchSpy).toHaveBeenCalledTimes(1);

		resolveFetch({
			ok: true,
			arrayBuffer: async () => new ArrayBuffer(180),
		} as unknown as Response);

		const [b1, b2] = await Promise.all([p1, p2]);
		expect(b1).toBeDefined();
		expect(b1).toBe(b2);
		expect(contexts[0]!.decodeAudioData).toHaveBeenCalledTimes(1);

		fetchSpy.mockResolvedValueOnce({
			ok: true,
			arrayBuffer: async () => new ArrayBuffer(40),
		} as unknown as Response);
		const uncached = await cache.loadAudio('/sfx/a.mp3', { useCache: false });
		expect(uncached).not.toBe(b1);
		expect(fetchSpy).toHaveBeenCalledTimes(2);

		fetchSpy.mockResolvedValueOnce({
			ok: false,
			arrayBuffer: async () => new ArrayBuffer(10),
		} as unknown as Response);
		expect(await cache.loadAudio('/sfx/missing.mp3')).toBeUndefined();

		fetchSpy.mockResolvedValueOnce({
			ok: true,
			arrayBuffer: async () => new ArrayBuffer(16),
		} as unknown as Response);
		contexts[0]!.decodeAudioData.mockRejectedValueOnce(new Error('bad audio'));
		expect(await cache.loadAudio('/sfx/corrupt.mp3')).toBeUndefined();

		const bigBuf = makeAudioBuffer(300);
		contexts[0]!.decodeAudioData.mockResolvedValueOnce(bigBuf);
		fetchSpy.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(300) } as unknown as Response);
		await cache.loadAudio('/sfx/too-big.mp3');

		const bufA = makeAudioBuffer(200);
		const bufB = makeAudioBuffer(200);
		const bufC = makeAudioBuffer(200);
		fetchSpy
			.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(200) } as unknown as Response)
			.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(200) } as unknown as Response)
			.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(200) } as unknown as Response)
			.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(200) } as unknown as Response);
		contexts[0]!.decodeAudioData
			.mockResolvedValueOnce(bufA)
			.mockResolvedValueOnce(bufB)
			.mockResolvedValueOnce(bufC)
			.mockResolvedValueOnce(bufA);

		await cache.loadAudio('/sfx/lru-a.mp3');
		await cache.loadAudio('/sfx/lru-b.mp3');
		await cache.loadAudio('/sfx/lru-a.mp3');
		await cache.loadAudio('/sfx/lru-c.mp3');

		const fetchCallsBeforeCheck = fetchSpy.mock.calls.length;
		await cache.loadAudio('/sfx/lru-a.mp3');
		expect(fetchSpy).toHaveBeenCalledTimes(fetchCallsBeforeCheck);
		await cache.loadAudio('/sfx/lru-b.mp3');
		expect(fetchSpy).toHaveBeenCalledTimes(fetchCallsBeforeCheck + 1);
		cache.resetForTests();
	});

	test('keeps AudioContext active during looping BGM, preserves caller onended, suspends on idle, and resumes on next play', async () => {
		const { contexts, sources } = installMockAudioContext({ withAddEventListener: false });
		const cache = createWebAudioBufferCache({ idleSuspendMs: 1000 });
		const buf = makeAudioBuffer(64);

		const bgm = cache.createSourceNode(buf, { volume: 0.5 });
		const callerEnded = vi.fn();
		bgm.soundSource.onended = callerEnded;
		bgm.soundSource.loop = true;
		bgm.soundSource.start();

		await vi.advanceTimersByTimeAsync(5000);
		expect(contexts[0]!.suspend).not.toHaveBeenCalled();

		sources[0]!.emitEnded();
		expect(callerEnded).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(1000);
		expect(contexts[0]!.suspend).toHaveBeenCalledTimes(1);
		expect(contexts[0]!.state).toBe('suspended');

		const next = cache.createSourceNode(buf, { volume: 1 });
		expect(contexts[0]!.resume).toHaveBeenCalledTimes(1);
		expect(contexts[0]!.state).toBe('running');
		next.soundSource.start();
		cache.resetForTests();
	});

	test('uses pagehide instead of beforeunload so Classic preserves BFCache', async () => {
		const { contexts } = installMockAudioContext();
		const addListenerSpy = vi.spyOn(window, 'addEventListener');
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input) => ({
			ok: true,
			json: async () => ({}),
			arrayBuffer: async () => new ArrayBuffer(typeof input === 'string' && input.includes('/sounds/') ? 32 : 0),
		} as unknown as Response));

		const sound = await import('@/utility/sound.js');
		fetchSpy.mockClear();
		await sound.loadAudio('/client-assets/sounds/syuilo/pope1.mp3');

		expect(addListenerSpy.mock.calls.some(([type]) => type === 'beforeunload')).toBe(false);
		expect(addListenerSpy.mock.calls.some(([type]) => type === 'pagehide')).toBe(true);

		const persistedHide = new Event('pagehide') as PageTransitionEvent;
		Object.defineProperty(persistedHide, 'persisted', { value: true });
		window.dispatchEvent(persistedHide);
		expect(contexts[0]!.suspend).toHaveBeenCalledTimes(1);
		expect(contexts[0]!.close).not.toHaveBeenCalled();

		const finalHide = new Event('pagehide') as PageTransitionEvent;
		Object.defineProperty(finalHide, 'persisted', { value: false });
		window.dispatchEvent(finalHide);
		expect(contexts[0]!.close).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(DEFAULT_AUDIO_IDLE_SUSPEND_MS);
		expect(fetchSpy).toHaveBeenCalledTimes(1);
	});
});
