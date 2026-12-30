/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createWebAudioBufferCache } from '@@/js/sound-buffer-cache.js';
import type { PakkiSoundEventKey } from '@/runtime/pref-defaults.js';
import { getPref } from '@/runtime/preferences.js';

const audioCache = createWebAudioBufferCache();
let canPlay = true;

export async function loadAudio(url: string, options?: { useCache?: boolean }): Promise<AudioBuffer | undefined> {
	return await audioCache.loadAudio(url, options);
}

export function createSourceNode(
	buffer: AudioBuffer,
	opts: { volume?: number; pan?: number; playbackRate?: number } = {},
): {
	soundSource: AudioBufferSourceNode;
	panNode: StereoPannerNode;
	gainNode: GainNode;
} {
	return audioCache.createSourceNode(buffer, opts);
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
