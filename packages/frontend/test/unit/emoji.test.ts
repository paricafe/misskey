/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert, afterEach } from 'vitest';
import { render, cleanup, type RenderResult } from '@testing-library/vue';
import { preferState } from '../setup.unit.js';
import { getEmojiName } from '@@/js/emojilist.js';
import { char2fluentEmojiFilePath, char2twemojiFilePath } from '@@/js/emoji-base.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkEmoji from '@/components/global/MkEmoji.vue';

describe('Emoji', () => {
	const renderEmoji = (emoji: string): RenderResult => {
		return render(MkEmoji, {
			props: { emoji },
			global: { directives, components },
		});
	};

	afterEach(() => {
		cleanup();
		preferState.emojiStyle = '';
	});

	describe('MkEmoji', () => {
		test('Should render selector-less heart with color in native mode', async () => {
			preferState.emojiStyle = 'native';
			const mkEmoji = await renderEmoji('\u2764');
			assert.ok(mkEmoji.queryByText('\u2764\uFE0F'));
			assert.ok(!mkEmoji.queryByText('\u2764'));
		});
	});

	describe('Emoji list', () => {
		test('Should get the name of the heart', () => {
			assert.strictEqual(getEmojiName('\u2764'), 'heart');
		});

		test('Should map eye-in-speech-bubble to its Twemoji asset without breaking Fluent or other ZWJ emojis', () => {
			assert.strictEqual(char2twemojiFilePath('👁️‍🗨️'), '/twemoji/1f441-200d-1f5e8.svg');
			assert.strictEqual(char2fluentEmojiFilePath('👁️‍🗨️'), '/fluent-emoji/1f441-fe0f-200d-1f5e8-fe0f.png');
			assert.strictEqual(char2twemojiFilePath('👩‍❤️‍👨'), '/twemoji/1f469-200d-2764-fe0f-200d-1f468.svg');
		});
	});
});
