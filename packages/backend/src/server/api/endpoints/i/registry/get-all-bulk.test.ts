/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { endpointRegistry } from '@/server/api/endpoint-list.js';

const bulk = endpointRegistry['i/registry/get-all-bulk'];
const me = { id: 'me' } as never;

describe('i/registry/get-all-bulk', () => {
	test.each([null, { id: 'app' }])('keeps each result in scope order in the caller domain (%j)', async token => {
		const scopes = [['client', 'a'], ['client', 'b'], ['client', 'c']];
		const getAllItemsOfScope = vi.fn()
			.mockResolvedValueOnce([{ key: 'tabs', value: ['home'] }])
			.mockRejectedValueOnce(new Error('Unavailable'))
			.mockResolvedValueOnce([]);
		const warn = vi.fn();
		const endpoint = bulk.create({
			registryApiService: { getAllItemsOfScope },
			apiLoggerService: { logger: { warn } },
		} as never);
		expect(bulk.meta).toMatchObject({ requireCredential: true, kind: 'read:account' });
		const result = await endpoint.exec({ scopes }, me, token as never);
		expect(getAllItemsOfScope.mock.calls).toEqual(scopes.map(scope => ['me', token?.id ?? null, scope]));
		expect(result).toEqual([{ tabs: ['home'] }, null, {}]);
		expect(warn).toHaveBeenCalledOnce();
	});

	test.each([
		{ scopes: [['a']] },
		{ scopes: [['a'], ['a']] },
		{ scopes: [['a'], ['b'], ['c'], ['d']] },
		{ scopes: [['a'], ['b', '/']] },
	])('rejects invalid scope lists before performing reads (%j)', async params => {
		const getAllItemsOfScope = vi.fn();
		const endpoint = bulk.create({ registryApiService: { getAllItemsOfScope } } as never);
		await expect(endpoint.exec(params, me, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(getAllItemsOfScope).not.toHaveBeenCalled();
	});
});
