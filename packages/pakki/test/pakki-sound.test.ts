/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

describe('pakki runtime sound cache integration', () => {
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

	test('deduplicates concurrent loadAudio calls, suspends after idle, and handles pagehide', async () => {
		let createdCtx: {
			state: AudioContextState;
			suspend: ReturnType<typeof vi.fn>;
			resume: ReturnType<typeof vi.fn>;
			close: ReturnType<typeof vi.fn>;
			decodeAudioData: ReturnType<typeof vi.fn>;
		} | null = null;

		class MockAudioContext {
			state: AudioContextState = 'running';
			destination = {};
			decodeAudioData = vi.fn(async (buf: ArrayBuffer) => ({
				length: Math.max(1, buf.byteLength),
				numberOfChannels: 1,
			}) as unknown as AudioBuffer);
			suspend = vi.fn(async () => { this.state = 'suspended'; });
			resume = vi.fn(async () => { this.state = 'running'; });
			close = vi.fn(async () => { this.state = 'closed'; });
			createStereoPanner = vi.fn(() => ({ pan: { value: 0 }, connect: (n: unknown) => n }));
			createGain = vi.fn(() => ({ gain: { value: 1 }, connect: (n: unknown) => n }));
			createBufferSource = vi.fn(() => ({
				buffer: null,
				playbackRate: { value: 1 },
				connect: (n: unknown) => n,
				addEventListener: vi.fn(),
				start: vi.fn(),
			}));
			constructor() {
				createdCtx = this;
			}
		}

		Object.defineProperty(window, 'AudioContext', {
			configurable: true,
			writable: true,
			value: MockAudioContext,
		});
		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue({
			ok: true,
			arrayBuffer: async () => new ArrayBuffer(64),
		} as unknown as Response);

		const sound = await import('@/runtime/sound.js');
		const [a, b] = await Promise.all([
			sound.loadAudio('/client-assets/sounds/syuilo/n-aec.mp3'),
			sound.loadAudio('/client-assets/sounds/syuilo/n-aec.mp3'),
		]);
		expect(a).toBeDefined();
		expect(a).toBe(b);
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(createdCtx!.decodeAudioData).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(15_000);
		expect(createdCtx!.suspend).toHaveBeenCalledTimes(1);

		sound.createSourceNode(a!);
		expect(createdCtx!.resume).toHaveBeenCalledTimes(1);

		const finalHide = new Event('pagehide') as PageTransitionEvent;
		Object.defineProperty(finalHide, 'persisted', { value: false });
		window.dispatchEvent(finalHide);
		expect(createdCtx!.close).toHaveBeenCalledTimes(1);
	});
});
