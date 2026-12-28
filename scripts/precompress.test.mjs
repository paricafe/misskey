/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliDecompressSync, constants, gunzipSync, zstdDecompressSync } from 'node:zlib';
import meta from '../package.json' with { type: 'json' };
import { precompress } from './precompress.mjs';

test('compresses current text assets and removes stale variants on rebuild', async t => {
	const dir = await mkdtemp(join(tmpdir(), 'misskey-precompress-'));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, 'locales'));
	const files = ['sw.js', 'app.css', 'app.svg', 'manifest.json', `locales/ja-JP.sw.${meta.version}.json`];
	const ignored = ['tiny.js', 'font.woff2', 'app.js.map', 'locales/ja-JP.older.json'];
	const content = Buffer.from('misskey'.repeat(1024));
	for (const file of [...files, ...ignored]) {
		await writeFile(join(dir, file), file === 'tiny.js' ? 'tiny' : content);
	}
	await precompress(dir);
	const zstdOptions = { params: { [constants.ZSTD_d_windowLogMax]: 23 } };
	for (const file of files) {
		const path = join(dir, file);
		assert.deepEqual(brotliDecompressSync(await readFile(path + '.br')), content);
		assert.deepEqual(gunzipSync(await readFile(path + '.gz')), content);
		assert.deepEqual(zstdDecompressSync(await readFile(path + '.zst'), zstdOptions), content);
		await writeFile(path, 'small');
	}
	await precompress(dir);
	const result = await readdir(dir, { recursive: true });
	assert.deepEqual(result.filter(path => /\.(br|gz|zst)$/.test(path)), []);
});
