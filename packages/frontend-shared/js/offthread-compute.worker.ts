/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	compileCustomEmojiIndex,
	compileUnicodeEmojiIndex,
	parseMfmBatchItems,
	searchCompiledCustomEmojis,
	searchCompiledUnicodeEmojis,
} from './offthread-compute-core.js';
import type {
	CompactUnicodeEmojiItem,
	CompiledCustomEmojiIndex,
	CompiledUnicodeEmojiIndex,
	WorkerRequestMessage,
	WorkerResponseMessage,
} from './offthread-compute-core.js';

let customVersion = -1;
let customIndex: CompiledCustomEmojiIndex | null = null;

let unicodeBaseVersion = -1;
let unicodeExtraVersion = -1;
let unicodeBase: readonly CompactUnicodeEmojiItem[] = [];
let unicodeIndex: CompiledUnicodeEmojiIndex | null = null;

self.onmessage = (event: MessageEvent<WorkerRequestMessage>) => {
	const msg = event.data;
	switch (msg.type) {
		case 'sync-custom': {
			customVersion = msg.version;
			customIndex = compileCustomEmojiIndex(msg.emojis);
			break;
		}
		case 'sync-unicode': {
			if (msg.base) {
				unicodeBase = msg.base;
				unicodeBaseVersion = msg.baseVersion;
			}
			unicodeExtraVersion = msg.extraVersion;
			unicodeIndex = compileUnicodeEmojiIndex(unicodeBase, msg.additionalIndexes ?? []);
			break;
		}
		case 'search': {
			const customIndices = msg.includeCustom && customIndex && customVersion === msg.customVersion
				? searchCompiledCustomEmojis(customIndex, msg.query, msg.max, msg.rawQuery)
				: [];
			const unicodeIndices = msg.includeUnicode
				&& unicodeIndex
				&& unicodeBaseVersion === msg.unicodeBaseVersion
				&& unicodeExtraVersion === msg.unicodeExtraVersion
				? searchCompiledUnicodeEmojis(unicodeIndex, msg.query, msg.max)
				: [];
			const response: WorkerResponseMessage = {
				type: 'search-result',
				reqId: msg.reqId,
				customVersion: msg.customVersion,
				unicodeBaseVersion: msg.unicodeBaseVersion,
				unicodeExtraVersion: msg.unicodeExtraVersion,
				customIndices,
				unicodeIndices,
			};
			self.postMessage(response);
			break;
		}
		case 'parse-mfm-batch': {
			const response: WorkerResponseMessage = {
				type: 'parse-mfm-batch-result',
				reqId: msg.reqId,
				results: parseMfmBatchItems(msg.items),
			};
			self.postMessage(response);
			break;
		}
	}
};
