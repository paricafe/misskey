/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { parseApiError } from '../src/core/api.js';
import { getInstanceDomainStyle, punycodeToUnicode } from '../src/core/caches.js';
import {
	buildMediaProxyUrl,
	char2fluentEmojiFilePath,
	char2twemojiFilePath,
	createPakkiEmojiStore,
	normalizeReactionKey,
} from '../src/core/emojis.js';

describe('pakki Phase 0 core utilities', () => {
	test('decodes punycode domains and computes accessible instance theme stroke', () => {
		expect(punycodeToUnicode('xn--l8j.example.jp')).toBe('あ.example.jp');
		expect(punycodeToUnicode('xn--eckwd4c7c.example.jp')).toBe('ドメイン.example.jp');
		expect(punycodeToUnicode('misskey.io')).toBe('misskey.io');

		const darkAccent = getInstanceDomainStyle('#1e3a8a');
		expect(darkAccent?.color).toBe('#1e3a8a');
		expect(darkAccent?.WebkitTextStroke).toContain('rgba(255, 255, 255, 0.55)');

		const lightAccent = getInstanceDomainStyle('#fef08a');
		expect(lightAccent?.WebkitTextStroke).toContain('rgba(0, 0, 0, 0.55)');
		expect(getInstanceDomainStyle('not-a-color')).toBeUndefined();
	});

	test('normalizes reactions, unicode emoji paths, and mediaProxy custom emoji URLs', async () => {
		expect(normalizeReactionKey(':neko:')).toBe(':neko@.:');
		expect(normalizeReactionKey(':neko@other.host:')).toBe(':neko@other.host:');
		expect(normalizeReactionKey('❤️')).toBe('❤');

		expect(char2twemojiFilePath('❤️')).toBe('/twemoji/2764.svg');
		expect(char2fluentEmojiFilePath('🇯🇵')).toBe('/twemoji/1f1ef-1f1f5.svg');
		expect(char2fluentEmojiFilePath('🎉')).toBe('/fluent-emoji/1f389.png');

		expect(buildMediaProxyUrl('/proxy', 'https://cdn.example/e.png', { emoji: true, static: true }))
			.toBe('/proxy/emoji.webp?url=https%3A%2F%2Fcdn.example%2Fe.png&emoji=1&static=1');

		const store = createPakkiEmojiStore(() => ({
			origin: 'http://localhost',
			credential: null,
			request: vi.fn() as never,
			requestGet: vi.fn(async () => ({
				emojis: [
					{ aliases: ['cat'], name: 'neko', category: 'Cats', url: 'https://local.example/neko.webp', isSensitive: false },
				],
			})) as never,
			requestSigninFlow: vi.fn() as never,
			fetchUrlPreview: vi.fn() as never,
		}));
		await store.ensureLoaded();
		expect(store.hasLocalEmoji('neko')).toBe(true);
		expect(store.resolveCustomEmojiUrl({
			name: 'missing_remote',
			host: 'remote.example',
			emojiUrls: { other: 'https://remote.example/other.png' },
		})).toBeNull();
		expect(store.resolveCustomEmojiUrl({
			name: 'neko',
			mediaProxy: 'https://proxy.example',
		})).toContain('https://proxy.example/emoji.webp');
		store.dispose();
	});

	test('parses Misskey API errors and abort signals uniformly', () => {
		const abortErr = new Error('The user aborted a request.');
		abortErr.name = 'AbortError';
		expect(parseApiError(abortErr).aborted).toBe(true);
		expect(parseApiError({ id: '6cc57927-4175-470c-a59b-01367f984540' }).message).toContain('Incorrect username or password');
		expect(parseApiError({ code: 'ACCESS_DENIED', message: 'Forbidden' }).code).toBe('ACCESS_DENIED');
	});
});
