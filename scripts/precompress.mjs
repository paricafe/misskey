/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { glob, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip, zstdCompress } from 'node:zlib';
import meta from '../package.json' with { type: 'json' };

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const zstd = promisify(zstdCompress);
const HTTP_ZSTD_MAX_WINDOW_LOG = 23;

async function compressFile(path) {
	const data = await readFile(path);
	const save = async (suffix, encode) => {
		const encoded = data.length >= 1024 ? await encode(data) : null;
		if (encoded && encoded.length < data.length) {
			await writeFile(path + suffix, encoded);
		} else {
			await rm(path + suffix, { force: true });
		}
	};
	await Promise.all([
		save('.br', input => brotli(input, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } })),
		save('.zst', input => zstd(input, {
			pledgedSrcSize: input.length,
			params: {
				[constants.ZSTD_c_compressionLevel]: 19,
				[constants.ZSTD_c_windowLog]: HTTP_ZSTD_MAX_WINDOW_LOG,
			},
		})),
		save('.gz', input => gzipAsync(input, { level: 9 })),
	]);
}

export async function precompress(dir) {
	const files = glob('**/*.{js,css,json,svg}', { cwd: dir });
	async function worker() {
		for await (const file of files) {
			if (file.startsWith('locales/') && !file.endsWith(`.${meta.version}.json`)) continue;
			await compressFile(resolve(dir, file));
		}
	}
	await Promise.all(Array.from({ length: 3 }, worker));
}

if (import.meta.main) {
	await precompress(resolve(import.meta.dirname, '../built', process.argv[2]));
}
