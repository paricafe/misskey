/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import Ajv from 'ajv';
import { describe, expect, test, vi } from 'vitest';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import endpoints from '@/server/api/endpoints.js';
import type { Schema } from '@/misc/json-schema.js';

function createTestEndpoint(meta: { requireFile?: boolean }, params: Schema, handler: (ps: any, user: any, token: any) => Promise<void>) {
	return defineEndpoint(meta, params, (ps, me, _ctx, ext) => handler(ps, me, ext.token)).create({} as never);
}

describe('Endpoint', () => {
	test('初回のパラメーター検証時にだけコンパイルし、以降も検証と既定値の適用を行う', async () => {
		const compile = vi.spyOn(Ajv.default.prototype, 'compile');
		const handler = vi.fn(async () => {});
		const endpoint = createTestEndpoint({}, {
			type: 'object',
			properties: {
				id: { type: 'string', format: 'misskey:id' },
				limit: { type: 'integer', default: 10 },
			},
			required: ['id'],
		}, handler);
		expect(compile).not.toHaveBeenCalled();

		await expect(endpoint.exec({ id: '!' }, null, null)).rejects.toMatchObject({
			code: 'INVALID_PARAM',
			info: { param: '#/properties/id/format' },
		});
		expect(compile).toHaveBeenCalledTimes(1);
		expect(handler).not.toHaveBeenCalled();

		const params = { id: 'abc123' };
		await endpoint.exec(params, null, null);
		expect(params).toHaveProperty('limit', 10);
		await expect(endpoint.exec({}, null, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(handler).toHaveBeenCalledTimes(1);
		expect(compile).toHaveBeenCalledTimes(1);
	});

	test('必須ファイルのないリクエストはコンパイル前に拒否する', async () => {
		const compile = vi.spyOn(Ajv.default.prototype, 'compile');
		const endpoint = createTestEndpoint({ requireFile: true }, {}, async () => {});
		await expect(endpoint.exec({}, null, null)).rejects.toMatchObject({ code: 'FILE_REQUIRED' });
		expect(compile).not.toHaveBeenCalled();
	});

	test('コンパイルエラーは入力エラーに変換せず、execのPromiseをrejectする', async () => {
		const error = new Error('invalid schema');
		vi.spyOn(Ajv.default.prototype, 'compile').mockImplementationOnce(() => {
			throw error;
		});
		const handler = vi.fn(async () => {});
		const endpoint = createTestEndpoint({}, {}, handler);
		await expect(endpoint.exec({}, null, null)).rejects.toBe(error);
		expect(handler).not.toHaveBeenCalled();
	});

	test('全エンドポイントの入力スキーマをコンパイルできる', async () => {
		for (const { name, params } of endpoints) {
			const endpoint = createTestEndpoint({}, params, async () => {});
			await endpoint.exec({}, null, null).catch(err => {
				expect(err, name).toMatchObject({ code: 'INVALID_PARAM' });
			});
		}
	});
});
