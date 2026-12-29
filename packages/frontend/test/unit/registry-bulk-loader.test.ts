/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { misskeyApi } from '@/utility/misskey-api.js';
import {
	chunkRegistryScopesForBulk,
	fetchRegistryScopeAll,
	resetRegistryBulkLoaderForTest,
} from '@/utility/registry-bulk-loader.js';

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(),
}));

describe('registry-bulk-loader', () => {
	beforeEach(() => {
		vi.mocked(misskeyApi).mockReset();
		resetRegistryBulkLoaderForTest();
	});

	afterEach(() => {
		resetRegistryBulkLoaderForTest();
	});

	test('chunks scopes into 2-3 item batches without leaving an orphaned single scope', () => {
		const makeScopes = (n: number) => Array.from({ length: n }, (_, i) => ['client', `s${i}`]);
		expect(chunkRegistryScopesForBulk(makeScopes(1)).map(c => c.length)).toEqual([1]);
		expect(chunkRegistryScopesForBulk(makeScopes(2)).map(c => c.length)).toEqual([2]);
		expect(chunkRegistryScopesForBulk(makeScopes(3)).map(c => c.length)).toEqual([3]);
		expect(chunkRegistryScopesForBulk(makeScopes(4)).map(c => c.length)).toEqual([2, 2]);
		expect(chunkRegistryScopesForBulk(makeScopes(5)).map(c => c.length)).toEqual([3, 2]);
		expect(chunkRegistryScopesForBulk(makeScopes(6)).map(c => c.length)).toEqual([3, 3]);
		expect(chunkRegistryScopesForBulk(makeScopes(7)).map(c => c.length)).toEqual([2, 3, 2]);
	});

	test('coalesces concurrent multi-scope reads into one get-all-bulk call and deduplicates identical scopes', async () => {
		vi.mocked(misskeyApi).mockResolvedValueOnce([{ a: 1 }, {}, { c: 3 }]);

		const p1 = fetchRegistryScopeAll(['client', 'base']);
		const p1Dup = fetchRegistryScopeAll(['client', 'base']);
		const p2 = fetchRegistryScopeAll(['client', 'deck']);
		const p3 = fetchRegistryScopeAll(['client', 'preferences', 'sync']);

		const [r1, r1Dup, r2, r3] = await Promise.all([p1, p1Dup, p2, p3]);
		expect(r1).toEqual({ a: 1 });
		expect(r1Dup).toEqual({ a: 1 });
		expect(r2).toEqual({});
		expect(r3).toEqual({ c: 3 });
		expect(misskeyApi).toHaveBeenCalledTimes(1);
		expect(misskeyApi).toHaveBeenCalledWith(
			'i/registry/get-all-bulk',
			{ scopes: [['client', 'base'], ['client', 'deck'], ['client', 'preferences', 'sync']] },
			undefined,
			expect.any(AbortSignal),
			{ priority: 'low', silent: true },
		);
	});

	test('splits 4 concurrent scopes into two 2-item get-all-bulk calls with zero get-all calls', async () => {
		vi.mocked(misskeyApi)
			.mockResolvedValueOnce([{ s: 1 }, { s: 2 }])
			.mockResolvedValueOnce([{ s: 3 }, { s: 4 }]);

		const results = await Promise.all([
			fetchRegistryScopeAll(['client', 's1']),
			fetchRegistryScopeAll(['client', 's2']),
			fetchRegistryScopeAll(['client', 's3']),
			fetchRegistryScopeAll(['client', 's4']),
		]);

		expect(results).toEqual([{ s: 1 }, { s: 2 }, { s: 3 }, { s: 4 }]);
		expect(misskeyApi).toHaveBeenCalledTimes(2);
		expect(vi.mocked(misskeyApi).mock.calls.every(([ep]) => ep === 'i/registry/get-all-bulk')).toBe(true);
	});

	test('isolates null scope entries and falls back to get-all when bulk endpoint is missing', async () => {
		vi.mocked(misskeyApi).mockResolvedValueOnce([{ ok: true }, null]);

		const [resOk, resFail] = await Promise.allSettled([
			fetchRegistryScopeAll(['client', 'ok']),
			fetchRegistryScopeAll(['client', 'broken']),
		]);
		expect(resOk).toEqual({ status: 'fulfilled', value: { ok: true } });
		expect(resFail.status).toBe('rejected');

		vi.mocked(misskeyApi).mockReset();
		vi.mocked(misskeyApi)
			.mockRejectedValueOnce({ code: 'UNKNOWN_API_ENDPOINT', httpStatus: 404 })
			.mockResolvedValueOnce({ fallback: 1 })
			.mockResolvedValueOnce({ fallback: 2 });

		const [f1, f2] = await Promise.all([
			fetchRegistryScopeAll(['client', 'f1']),
			fetchRegistryScopeAll(['client', 'f2']),
		]);
		expect(f1).toEqual({ fallback: 1 });
		expect(f2).toEqual({ fallback: 2 });
		expect(vi.mocked(misskeyApi).mock.calls.map(([ep]) => ep)).toEqual([
			'i/registry/get-all-bulk',
			'i/registry/get-all',
			'i/registry/get-all',
		]);
	});
});
