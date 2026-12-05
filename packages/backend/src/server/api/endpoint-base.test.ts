/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Endpoint } from './endpoint-base.js';

vi.mock('node:fs', async () => {
	const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
	return {
		...actual,
		unlink: vi.fn((_path: fs.PathLike, cb: (err: NodeJS.ErrnoException | null) => void) => cb(null)),
	};
});

class TestFileEndpoint extends Endpoint<{
	requireFile: true;
	requireCredential: false;
}, {
	type: 'object';
	properties: Record<string, never>;
	required: readonly [];
}> {
	constructor(handler: (cleanup?: () => any) => Promise<void>) {
		super(
			{ requireFile: true, requireCredential: false } as const,
			{ type: 'object', properties: {}, required: [] } as const,
			async (_ps, _user, _token, _file, cleanup) => await handler(cleanup),
		);
	}
}

describe('Endpoint base file cleanup', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	test('cleans up uploaded file once when handler resolves without calling cleanup', async () => {
		const ep = new TestFileEndpoint(async () => {});
		await ep.exec({}, null, null, { name: 'a.png', path: '/tmp/a.png' });
		expect(fs.unlink).toHaveBeenCalledTimes(1);
		expect(fs.unlink).toHaveBeenCalledWith('/tmp/a.png', expect.any(Function));
	});

	test('cleans up uploaded file once when handler throws after calling cleanup manually', async () => {
		const ep = new TestFileEndpoint(async (cleanup) => {
			cleanup?.();
			throw new Error('boom');
		});
		await expect(ep.exec({}, null, null, { name: 'b.png', path: '/tmp/b.png' })).rejects.toThrow('boom');
		expect(fs.unlink).toHaveBeenCalledTimes(1);
		expect(fs.unlink).toHaveBeenCalledWith('/tmp/b.png', expect.any(Function));
	});
});
