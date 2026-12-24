/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createIntentDataPrefetchStore } from '@@/js/intent-data-prefetch.js';

export const classicIntentPrefetchStore = createIntentDataPrefetchStore();

const invalidators = new Set<() => void>();

export function registerClassicReadInvalidator(fn: () => void): () => void {
	invalidators.add(fn);
	return () => {
		invalidators.delete(fn);
	};
}

export function clearClassicIntentAndInflightReads(): void {
	classicIntentPrefetchStore.clear();
	for (const fn of [...invalidators]) {
		fn();
	}
}
