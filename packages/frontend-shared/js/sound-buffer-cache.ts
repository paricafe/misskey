/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const MAX_AUDIO_CACHE_BYTES = 8 * 1024 * 1024;
export const MAX_SINGLE_CACHED_AUDIO_BYTES = 2 * 1024 * 1024;
export const DEFAULT_AUDIO_IDLE_SUSPEND_MS = 15_000;

export type WebAudioBufferCacheOptions = {
	maxCacheBytes?: number;
	maxSingleBufferBytes?: number;
	idleSuspendMs?: number;
};

export type SourceNodeOptions = {
	volume?: number;
	pan?: number;
	playbackRate?: number;
};

export type CreatedSourceNodes = {
	soundSource: AudioBufferSourceNode;
	panNode: StereoPannerNode;
	gainNode: GainNode;
};

export type WebAudioBufferCache = {
	loadAudio: (url: string, options?: { useCache?: boolean }) => Promise<AudioBuffer | undefined>;
	createSourceNode: (buffer: AudioBuffer, opts?: SourceNodeOptions) => CreatedSourceNodes;
	resetForTests: () => void;
};

function estimateAudioBufferBytes(buffer: AudioBuffer): number {
	return Math.max(1, buffer.length * buffer.numberOfChannels * 4);
}

export function createWebAudioBufferCache(options: WebAudioBufferCacheOptions = {}): WebAudioBufferCache {
	const maxCacheBytes = options.maxCacheBytes ?? MAX_AUDIO_CACHE_BYTES;
	const maxSingleBufferBytes = options.maxSingleBufferBytes ?? MAX_SINGLE_CACHED_AUDIO_BYTES;
	const idleSuspendMs = options.idleSuspendMs ?? DEFAULT_AUDIO_IDLE_SUSPEND_MS;

	let ctx: AudioContext | null = null;
	let pageHideBound = false;
	let idleTimer: number | null = null;
	let cachedAudioBytes = 0;

	const cache = new Map<string, { buffer: AudioBuffer; bytes: number }>();
	const inFlight = new Map<string, Promise<AudioBuffer | undefined>>();
	const activeSources = new Set<symbol>();

	const clearIdleTimer = (): void => {
		if (idleTimer !== null && typeof window !== 'undefined') {
			window.clearTimeout(idleTimer);
			idleTimer = null;
		}
	};

	const scheduleIdleSuspendIfInactive = (): void => {
		clearIdleTimer();
		if (
			typeof window === 'undefined'
			|| !ctx
			|| idleSuspendMs <= 0
			|| activeSources.size > 0
			|| inFlight.size > 0
		) {
			return;
		}
		idleTimer = window.setTimeout(() => {
			idleTimer = null;
			if (ctx && activeSources.size === 0 && inFlight.size === 0 && ctx.state === 'running') {
				void ctx.suspend?.().catch(() => {});
			}
		}, idleSuspendMs);
	};

	const onPageHide = (ev: PageTransitionEvent): void => {
		clearIdleTimer();
		if (!ctx) return;
		if (ev.persisted) {
			if (ctx.state === 'running') {
				void ctx.suspend?.().catch(() => {});
			}
			return;
		}
		const closingCtx = ctx;
		ctx = null;
		activeSources.clear();
		if (pageHideBound && typeof window !== 'undefined') {
			window.removeEventListener('pagehide', onPageHide);
			pageHideBound = false;
		}
		void closingCtx.close?.().catch(() => {});
	};

	const getAudioContext = (): AudioContext | null => {
		if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') {
			return null;
		}
		if (!ctx) {
			ctx = new window.AudioContext();
			if (!pageHideBound) {
				window.addEventListener('pagehide', onPageHide);
				pageHideBound = true;
			}
		}
		return ctx;
	};

	const storeCachedAudio = (url: string, buffer: AudioBuffer): void => {
		const bytes = estimateAudioBufferBytes(buffer);
		if (bytes > maxSingleBufferBytes) return;
		const existing = cache.get(url);
		if (existing) {
			cache.delete(url);
			cachedAudioBytes = Math.max(0, cachedAudioBytes - existing.bytes);
		}
		while (cache.size > 0 && cachedAudioBytes + bytes > maxCacheBytes) {
			const oldestKey = cache.keys().next().value;
			if (oldestKey === undefined) break;
			const oldest = cache.get(oldestKey)!;
			cache.delete(oldestKey);
			cachedAudioBytes = Math.max(0, cachedAudioBytes - oldest.bytes);
		}
		cache.set(url, { buffer, bytes });
		cachedAudioBytes += bytes;
	};

	const loadAudio = async (
		url: string,
		loadOptions?: { useCache?: boolean },
	): Promise<AudioBuffer | undefined> => {
		const audioCtx = getAudioContext();
		if (!audioCtx) return undefined;
		const useCache = loadOptions?.useCache ?? true;

		if (useCache) {
			const hit = cache.get(url);
			if (hit) {
				cache.delete(url);
				cache.set(url, hit);
				scheduleIdleSuspendIfInactive();
				return hit.buffer;
			}
			const pending = inFlight.get(url);
			if (pending) {
				return await pending;
			}
		}

		clearIdleTimer();
		const loader = (async (): Promise<AudioBuffer | undefined> => {
			try {
				const response = await window.fetch(url);
				if ('ok' in response && response.ok === false) return undefined;
				const arrayBuffer = await response.arrayBuffer();
				const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
				if (ctx !== audioCtx) return undefined;
				if (useCache) {
					storeCachedAudio(url, audioBuffer);
				}
				return audioBuffer;
			} catch {
				return undefined;
			}
		})().finally(() => {
			if (useCache) {
				inFlight.delete(url);
			}
			scheduleIdleSuspendIfInactive();
		});

		if (useCache) {
			inFlight.set(url, loader);
		}
		return await loader;
	};

	const createSourceNode = (
		buffer: AudioBuffer,
		opts: SourceNodeOptions = {},
	): CreatedSourceNodes => {
		const audioCtx = getAudioContext();
		if (!audioCtx) {
			throw new Error('AudioContext is not available');
		}
		clearIdleTimer();
		if (audioCtx.state === 'suspended') {
			void audioCtx.resume?.().catch(() => {});
		}

		const panNode = audioCtx.createStereoPanner();
		panNode.pan.value = opts.pan ?? 0;

		const gainNode = audioCtx.createGain();
		gainNode.gain.value = opts.volume ?? 1;

		const soundSource = audioCtx.createBufferSource();
		soundSource.buffer = buffer;
		soundSource.playbackRate.value = opts.playbackRate ?? 1;
		soundSource
			.connect(panNode)
			.connect(gainNode)
			.connect(audioCtx.destination);

		const token = Symbol('audio-source');
		let started = false;
		let ended = false;
		const markEnded = (): void => {
			if (ended) return;
			ended = true;
			activeSources.delete(token);
			scheduleIdleSuspendIfInactive();
		};

		let callerOnEnded: ((this: AudioScheduledSourceNode, ev: Event) => unknown) | null = null;
		if (typeof soundSource.addEventListener === 'function') {
			soundSource.addEventListener('ended', markEnded, { once: true });
		} else {
			Object.defineProperty(soundSource, 'onended', {
				configurable: true,
				get: () => (ev: Event) => {
					markEnded();
					callerOnEnded?.call(soundSource, ev);
				},
				set: (handler: ((this: AudioScheduledSourceNode, ev: Event) => unknown) | null) => {
					callerOnEnded = handler;
				},
			});
		}

		const origStart = soundSource.start.bind(soundSource);
		soundSource.start = ((when?: number, offset?: number, duration?: number) => {
			if (!started) {
				started = true;
				if (!ended) {
					activeSources.add(token);
					clearIdleTimer();
				}
			}
			try {
				if (duration !== undefined) return origStart(when, offset, duration);
				if (offset !== undefined) return origStart(when, offset);
				if (when !== undefined) return origStart(when);
				return origStart();
			} catch (err) {
				markEnded();
				throw err;
			}
		}) as AudioBufferSourceNode['start'];

		if (activeSources.size === 0) {
			scheduleIdleSuspendIfInactive();
		}

		return { soundSource, panNode, gainNode };
	};

	const resetForTests = (): void => {
		clearIdleTimer();
		activeSources.clear();
		inFlight.clear();
		cache.clear();
		cachedAudioBytes = 0;
		if (pageHideBound && typeof window !== 'undefined') {
			window.removeEventListener('pagehide', onPageHide);
			pageHideBound = false;
		}
		const existingCtx = ctx;
		ctx = null;
		void existingCtx?.close?.().catch(() => {});
	};

	return {
		loadAudio,
		createSourceNode,
		resetForTests,
	};
}
