/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { MAX_COUNTERS_PER_BATCH, validateAndNormalizeIngestPayload } from './client-telemetry-schema.js';

const ctx = { client: 'classic-web-mobile', version: '1.2.3', platform: 'mobile-webkit', netClass: 'fast' };
const scope = 'notes/timeline';
const total = { name: 'api_total', scope, value: 4 };

function read(counters: unknown[], retryDetails?: boolean) {
	return validateAndNormalizeIngestPayload({ schemaVersion: 1, ctx, retryDetails, counters })?.counters;
}

describe('client telemetry retry coverage', () => {
	test('keeps legacy totals separate and expands only linked retry details', () => {
		expect(read([total])).toEqual([total]);
		expect(read([total], true)).toEqual([{ ...total, name: 'api_retry_observed' }]);
		expect(read([{ ...total, retry: { gateway: 1, network: 2, recovered: 2 } }], true)).toEqual([
			{ name: 'api_retry_gateway', scope, value: 1 },
			{ name: 'api_retry_network', scope, value: 2 },
			{ name: 'api_retry_recovered', scope, value: 2 },
			{ name: 'api_retry_observed', scope, value: 4 },
		]);
	});

	test('rejects independent denominators, out-of-range recoveries and overlapping causes', () => {
		expect(read([{ ...total, name: 'api_retry_observed' }, { ...total, name: 'api_retry_recovered' }], true)).toBeUndefined();
		for (const retry of [{ timeout: 2, stream: 3 }, { recovered: 1 }, { network: -1 }, { gateway: 0.1 }, { stream: '1' }]) {
			expect(read([{ ...total, retry }], true)).toEqual([total]);
		}
	});

	test('keeps the total and remaining counters when a full batch cannot fit the complete retry group', () => {
		const retry = { timeout: 2, recovered: 1 };
		const other = Array.from({ length: MAX_COUNTERS_PER_BATCH - 2 }, () => ({ name: 'upload_5xx', scope: 'global', value: 2 }));
		expect(read([{ ...total, retry }, ...other], true)).toEqual([total, ...other]);
		const mixed = validateAndNormalizeIngestPayload({
			schemaVersion: 1, ctx, counters: [{ ...total, retry }, ...other, { name: 'unknown', value: 1 }], retryDetails: true,
		});
		expect(mixed).toMatchObject({ droppedEntries: 1, droppedRetryRequests: 4 });
		expect(read([{ ...total, retry }, ...other.slice(1)], true)).toHaveLength(MAX_COUNTERS_PER_BATCH);
	});

	test('preserves newly whitelisted endpoints and accepts nav_chunk_ms histograms', () => {
		const addedEndpoints = [
			'notes/show-partial-bulk',
			'i/registry/get-all',
			'i/registry/get-all-bulk',
			'stats',
			'charts/active-users',
			'notes/state',
			'hashtags/trend',
		];
		const normalized = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx,
			counters: addedEndpoints.map((ep) => ({ name: 'api_total', scope: ep, value: 1 })),
			histograms: [{
				name: 'nav_chunk_ms',
				scope: 'user:profile',
				bins: { '50': 1 },
				sum: 18,
				max: 18,
			}],
		});
		expect(normalized?.counters.map((c) => c.scope)).toEqual(addedEndpoints);
		expect(normalized?.histograms).toEqual([{
			name: 'nav_chunk_ms',
			scope: 'user:profile',
			bins: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
			count: 1,
			sum: 18,
			max: 18,
		}]);
	});
});
