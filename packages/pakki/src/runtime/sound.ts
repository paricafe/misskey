/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiSoundEventKey } from '@/runtime/pref-defaults.js';
import { onPageExit } from '@/runtime/page-exit.js';
import { getPref } from '@/runtime/preferences.js';

let ctx: AudioContext | null = null;
const cache = new Map<string, AudioBuffer>();
let canPlay = true;

function getAudioContext(): AudioContext | null {
	if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return null;
	if (!ctx) {
		ctx = new window.AudioContext();
		onPageExit(() => {
			void ctx?.close().catch(() => {});
		});
	}
	return ctx;
}

export async function loadAudio(url: string, options?: { useCache?: boolean }): Promise<AudioBuffer | undefined> {
	const audioCtx = getAudioContext();
	if (!audioCtx) return undefined;
	if ((options?.useCache ?? true) && cache.has(url)) {
		return cache.get(url);
	}
	try {
		const response = await window.fetch(url);
		if (!response.ok) return undefined;
		const arrayBuffer = await response.arrayBuffer();
		const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
		if (options?.useCache ?? true) {
			cache.set(url, audioBuffer);
		}
		return audioBuffer;
	} catch {
		return undefined;
	}
}

export function createSourceNode(
	buffer: AudioBuffer,
	opts: { volume?: number; pan?: number; playbackRate?: number } = {},
): {
	soundSource: AudioBufferSourceNode;
	panNode: StereoPannerNode;
	gainNode: GainNode;
} {
	const audioCtx = getAudioContext();
	if (!audioCtx) {
		throw new Error('AudioContext is not available');
	}
	const panNode = audioCtx.createStereoPanner();
	panNode.pan.value = opts.pan ?? 0;

	const gainNode = audioCtx.createGain();
	gainNode.gain.value = opts.volume ?? 1;

	const soundSource = audioCtx.createBufferSource();
	soundSource.buffer = buffer;
	soundSource.playbackRate.value = opts.playbackRate ?? 1;
	soundSource.connect(panNode).connect(gainNode).connect(audioCtx.destination);
	return { soundSource, panNode, gainNode };
}

export async function playUrl(
	url: string,
	opts: { volume?: number; pan?: number; playbackRate?: number } = {},
): Promise<void> {
	if (opts.volume === 0) return;
	const buffer = await loadAudio(url);
	if (!buffer) return;
	try {
		createSourceNode(buffer, opts).soundSource.start();
	} catch {
	}
}

const DEFAULT_SOUND_PATH_BY_EVENT: Record<PakkiSoundEventKey, string> = {
	note: '/client-assets/sounds/syuilo/n-aec.mp3',
	myNote: '/client-assets/sounds/syuilo/pope1.mp3',
	reply: '/client-assets/sounds/syuilo/pirori.mp3',
	renote: '/client-assets/sounds/syuilo/bubble1.mp3',
	reaction: '/client-assets/sounds/syuilo/pop.mp3',
	chat: '/client-assets/sounds/syuilo/pirori-wet.mp3',
	notification: '/client-assets/sounds/syuilo/pirori.mp3',
};

export function playMisskeySfx(type: 'note' | 'noteMy' | 'chatMessage' | 'reaction' | 'notification'): void {
	if (!canPlay) return;
	if (typeof navigator !== 'undefined' && 'userActivation' in navigator && !navigator.userActivation.hasBeenActive) {
		return;
	}
	if (!getPref('pakkiSoundEnabled')) return;
	const master = getPref('pakkiSoundMasterVolume');
	if (master <= 0) return;
	const mappedKey: PakkiSoundEventKey = type === 'noteMy' ? 'myNote' : type === 'chatMessage' ? 'chat' : type;
	const preset = getPref('pakkiSoundEvents')[mappedKey];
	if (preset === 'none') return;
	canPlay = false;
	window.setTimeout(() => {
		canPlay = true;
	}, 25);
	void playUrl(DEFAULT_SOUND_PATH_BY_EVENT[mappedKey], { volume: Math.min(1, Math.max(0, master)) });
}
