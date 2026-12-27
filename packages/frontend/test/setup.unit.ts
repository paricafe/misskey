/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { vi } from 'vitest';
import type { Ref } from 'vue';
import { ref } from 'vue';

vi.stubGlobal('WebSocket', class WebSocket extends EventTarget { static CLOSING = 2; });

const localStorageMock = (() => {
	const store = new Map<string, string>();
	return {
		get length() {
			return store.size;
		},
		key(index: number) {
			return Array.from(store.keys())[index] ?? null;
		},
		getItem(key: string) {
			return store.get(key) ?? null;
		},
		setItem(key: string, value: string) {
			store.set(key, value);
		},
		removeItem(key: string) {
			store.delete(key);
		},
		clear() {
			store.clear();
		},
	};
})();
vi.stubGlobal('localStorage', localStorageMock);

const { default: locales } = await import('i18n');

vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
	const { href, pathname } = new URL(input instanceof Request ? input.url : input, window.location.href);
	if (/^\/assets\/locales\/.*\.json$/.test(pathname)) {
		return Response.json(locales['en-US']);
	}
	throw new TypeError(`Unexpected request: ${href}`);
});

if (typeof window !== 'undefined' && window.navigator != null) {
	Object.defineProperty(Object.getPrototypeOf(window.navigator), 'sendBeacon', {
		value: () => true,
		configurable: true,
		writable: true,
	});
}

const { updateI18n } = await import('@/i18n.js');
updateI18n(locales['en-US']);

export const preferState: Record<string, unknown> = {

	autoplayEmbededPlayerOfUrlPreview: true,
	dataSaver: {
		media: false,
		avatar: false,
		urlPreview: false,
		code: false,
	},

	mutingEmojis: [],
	plugins: [],
	disableShowingAnimatedImages: false,
	emojiAutoSpacing: true,
	renderEmojiInPostForm: true,
};

export const preferReactive: Record<string, Ref<unknown>> = {};

for (const key in preferState) {
	if (preferState[key] !== undefined) {
		preferReactive[key] = ref(preferState[key]);
	}
}

vi.mock('@/preferences.js', () => {
	return {
		prefer: {
			s: preferState,
			r: preferReactive,
		},
	};
});

const AudioNodeMock = vi.fn(() => ({
	connect: vi.fn(() => ({ connect: vi.fn() })),
	start: vi.fn(),
}));

const GainNodeMock = vi.fn(() => ({
	gain: vi.fn(),
}));

const AudioContextMock = vi.fn(() => ({
	createBufferSource: vi.fn(() => new AudioNodeMock()),
	createGain: vi.fn(() => new GainNodeMock()),
	decodeAudioData: vi.fn(),
}));

vi.stubGlobal('AudioContext', AudioContextMock);
