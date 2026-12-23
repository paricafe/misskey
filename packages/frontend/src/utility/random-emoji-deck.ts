/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { UnicodeEmojiDef } from '@@/js/emojilist.js';

export type RandomPickerEmoji = Misskey.entities.EmojiSimple | UnicodeEmojiDef;

export type RandomEmojiEntry<T = RandomPickerEmoji> = {
	seq: number;
	emoji: T;
};

export type BuildRandomEmojiPoolOptions = {
	customEmojis: readonly Misskey.entities.EmojiSimple[];
	unicodeEmojis: readonly UnicodeEmojiDef[];
	mutingEmojis?: readonly string[];
	canReact?: (emoji: RandomPickerEmoji) => boolean;
};

export function buildRandomEmojiPool({
	customEmojis,
	unicodeEmojis,
	mutingEmojis = [],
	canReact,
}: BuildRandomEmojiPoolOptions): RandomPickerEmoji[] {
	const mutedSet = mutingEmojis.length > 0 ? new Set(mutingEmojis) : null;
	const customPool: RandomPickerEmoji[] = [];
	for (let i = 0; i < customEmojis.length; i++) {
		const emoji = customEmojis[i];
		if (emoji.isSensitive) continue;
		if (mutedSet?.has(`:${emoji.name}:`)) continue;
		if (canReact && !canReact(emoji)) continue;
		customPool.push(emoji);
	}
	if (customPool.length > 0) {
		return customPool;
	}
	const unicodePool: RandomPickerEmoji[] = [];
	for (let i = 0; i < unicodeEmojis.length; i++) {
		const emoji = unicodeEmojis[i];
		if (mutedSet?.has(emoji.char)) continue;
		if (canReact && !canReact(emoji)) continue;
		unicodePool.push(emoji);
	}
	return unicodePool;
}

export type RandomEmojiDeck<T = RandomPickerEmoji> = {
	draw: (count: number) => RandomEmojiEntry<T>[];
	reset: (nextPool?: readonly T[]) => void;
	getPoolSize: () => number;
};

export function createRandomEmojiDeck<T = RandomPickerEmoji>(
	initialPool: readonly T[] = [],
	randomFn: () => number = Math.random,
): RandomEmojiDeck<T> {
	let pool: readonly T[] = initialPool;
	let indices = new Int32Array(0);
	let remaining = 0;
	let seq = 0;
	let tailIndices: number[] = [];

	function refill() {
		const n = pool.length;
		if (indices.length !== n) {
			indices = new Int32Array(n);
		}
		for (let i = 0; i < n; i++) {
			indices[i] = i;
		}
		remaining = n;
	}

	function drawOne(): RandomEmojiEntry<T> | null {
		const n = pool.length;
		if (n === 0) return null;
		if (remaining === 0) {
			refill();
		}
		const tailLimit = Math.min(2, n - 1);
		const rawRand = randomFn();
		const clamped = rawRand >= 1 ? 0.99999999 : rawRand < 0 ? 0 : rawRand;
		let pickPos = Math.floor(clamped * remaining);
		if (tailLimit > 0 && tailIndices.includes(indices[pickPos])) {
			for (let attempt = 1; attempt < remaining; attempt++) {
				const candidatePos = (pickPos + attempt) % remaining;
				if (!tailIndices.includes(indices[candidatePos])) {
					pickPos = candidatePos;
					break;
				}
			}
		}
		const pickedIndex = indices[pickPos];
		remaining--;
		indices[pickPos] = indices[remaining];

		if (tailLimit > 0) {
			tailIndices.push(pickedIndex);
			if (tailIndices.length > tailLimit) {
				tailIndices.shift();
			}
		}

		return {
			seq: ++seq,
			emoji: pool[pickedIndex],
		};
	}

	return {
		draw(count: number): RandomEmojiEntry<T>[] {
			if (count <= 0 || pool.length === 0) return [];
			const batch: RandomEmojiEntry<T>[] = [];
			for (let i = 0; i < count; i++) {
				const next = drawOne();
				if (!next) break;
				batch.push(next);
			}
			return batch;
		},
		reset(nextPool?: readonly T[]) {
			if (nextPool !== undefined) {
				pool = nextPool;
			}
			remaining = 0;
			seq = 0;
			tailIndices = [];
		},
		getPoolSize() {
			return pool.length;
		},
	};
}
