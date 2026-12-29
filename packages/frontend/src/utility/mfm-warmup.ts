/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { hasMfmCached, seedSpeculativeMfmAstBatch, warmMfmCached } from '@@/js/mfm-renderer.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import { enqueueFrontendChunkedCpu, enqueueFrontendWarmup } from '@/utility/route-warmup.js';

export function enqueueClassicMfmWarmup(id: string, texts: readonly string[]): void {
	const client = getSharedOffthreadComputeClient();
	if (!client.isWorkerRunning()) {
		enqueueFrontendChunkedCpu({
			id,
			group: 'prep:mfm',
			priority: 1,
			sliceBudgetMs: 5,
			items: texts,
			processItem: (text) => warmMfmCached(text, false),
		});
		return;
	}
	enqueueFrontendWarmup({
		id,
		group: 'prep:mfm',
		lane: 'idle',
		priority: 1,
		mode: 'repeatable',
		resource: 'cpu',
		run: async (signal) => {
			if (signal.aborted) return;
			if (!client.isWorkerRunning()) {
				const uncached = texts.filter((text) => !hasMfmCached(text, false));
				if (uncached.length > 0) {
					enqueueFrontendChunkedCpu({
						id: `${id}:chunked`,
						group: 'prep:mfm',
						priority: 1,
						sliceBudgetMs: 5,
						items: uncached,
						processItem: (text) => warmMfmCached(text, false),
					});
				}
				return;
			}
			const items = texts
				.filter((text) => !hasMfmCached(text, false))
				.map((text) => ({ mode: 'full' as const, text }));
			if (items.length === 0) return;
			const results = await client.parseMfmBatch(items, { allowMainThreadFallback: false });
			if (!signal.aborted && results.length > 0) {
				seedSpeculativeMfmAstBatch(results);
			}
		},
	});
}
