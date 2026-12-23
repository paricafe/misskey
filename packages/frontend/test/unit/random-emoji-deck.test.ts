/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type * as Misskey from 'misskey-js';
import type { UnicodeEmojiDef } from '@@/js/emojilist.js';
import { PREF_DEF } from '@/preferences/def.js';
import { buildRandomEmojiPool, createRandomEmojiDeck } from '@/utility/random-emoji-deck.js';

function makeCustom(name: string, overrides: Partial<Misskey.entities.EmojiSimple> = {}): Misskey.entities.EmojiSimple {
	return {
		name,
		aliases: [],
		category: null,
		url: `https://example.com/${name}.png`,
		...overrides,
	};
}

function makeUnicode(char: string, name: string): UnicodeEmojiDef {
	return {
		char,
		name,
		category: 'Faces' as UnicodeEmojiDef['category'],
	};
}

describe('random emoji picker deck and pool', () => {
	test('enables emojiPickerShowRandom preference by default', () => {
		expect(PREF_DEF.emojiPickerShowRandom.default).toBe(true);
	});

	test('filters sensitive, muted, and disallowed reaction emojis, falling back to unicode when custom pool is empty', () => {
		const customEmojis = [
			makeCustom('blob_ok'),
			makeCustom('blob_nsfw', { isSensitive: true }),
			makeCustom('blob_muted'),
			makeCustom('blob_blocked', { localOnly: true }),
		];
		const unicodeEmojis = [
			makeUnicode('😀', 'grinning'),
			makeUnicode('🙈', 'see_no_evil'),
		];

		const filteredCustom = buildRandomEmojiPool({
			customEmojis,
			unicodeEmojis,
			mutingEmojis: [':blob_muted:', '🙈'],
			canReact: (emoji) => !('localOnly' in emoji && emoji.localOnly),
		});
		expect(filteredCustom).toEqual([customEmojis[0]]);

		const fallbackUnicode = buildRandomEmojiPool({
			customEmojis: [customEmojis[1], customEmojis[2]],
			unicodeEmojis,
			mutingEmojis: [':blob_muted:', '🙈'],
		});
		expect(fallbackUnicode).toEqual([unicodeEmojis[0]]);
	});

	test('draws endless batches without adjacent seam duplicates and resets cleanly on reopen', () => {
		const pool = ['a', 'b', 'c', 'd', 'e'];
		let seed = 17;
		const nextRand = () => {
			seed = (seed * 48271) % 2147483647;
			return (seed - 1) / 2147483646;
		};

		const deck = createRandomEmojiDeck(pool, nextRand);
		const firstBatch = deck.draw(5);
		expect(firstBatch.map((x) => x.emoji).sort()).toEqual([...pool].sort());
		expect(firstBatch.map((x) => x.seq)).toEqual([1, 2, 3, 4, 5]);

		const moreBatch = deck.draw(15);
		const combined = [...firstBatch, ...moreBatch];
		expect(combined).toHaveLength(20);
		for (let i = 1; i < combined.length; i++) {
			expect(combined[i].emoji).not.toBe(combined[i - 1].emoji);
			expect(combined[i].seq).toBe(combined[i - 1].seq + 1);
		}

		deck.reset();
		const reopenedBatch = deck.draw(5);
		expect(reopenedBatch.map((x) => x.seq)).toEqual([1, 2, 3, 4, 5]);
	});
});
