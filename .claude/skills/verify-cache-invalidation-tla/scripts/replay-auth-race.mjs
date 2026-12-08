#!/usr/bin/env node
/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveNodeBin } from '../../../../scripts/lib/isolated-services.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '../../../..');
const BACKEND_DIR = join(ROOT_DIR, 'packages', 'backend');

function resolveNodeExecutable() {
	const binDir = resolveNodeBin();
	if (binDir) {
		const candidate = join(binDir, 'node');
		if (existsSync(candidate)) return candidate;
	}
	return process.execPath;
}

async function main() {
	const { values } = parseArgs({
		options: {
			'json-out': { type: 'string' },
		},
	});

	const req = createRequire(join(BACKEND_DIR, 'package.json'));
	const { rolldown } = req('rolldown');
	const cacheRoot = join(BACKEND_DIR, 'node_modules', '.cache');
	await mkdir(cacheRoot, { recursive: true });
	const scratchDir = await mkdtemp(join(cacheRoot, 'tla-replay-'));

	try {
		const bundle = await rolldown({
			cwd: BACKEND_DIR,
			input: join(SCRIPT_DIR, 'replay-auth-race.ts'),
			tsconfig: './tsconfig.json',
			platform: 'node',
			transform: {
				decorator: { legacy: true, emitDecoratorMetadata: true },
			},
			external: (id) => !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('@/'),
		});
		try {
			await bundle.write({ dir: scratchDir, format: 'esm', sourcemap: true });
		} finally {
			await bundle.close();
		}

		const stdout = execFileSync(resolveNodeExecutable(), [join(scratchDir, 'replay-auth-race.js')], {
			cwd: BACKEND_DIR,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		if (values['json-out']) {
			await writeFile(resolve(values['json-out']), stdout, 'utf8');
		}
		process.stdout.write(stdout);
	} finally {
		await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exitCode = 1;
	});
}
