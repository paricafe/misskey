/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { buildCompatibleEnv, resolveCompatibleNodeBinDir, scrubPaths } from '../../../../scripts/lib/isolated-services.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');
const BACKEND_DIR = resolve(REPO_ROOT, 'packages', 'backend');
const ENTRY_TS = resolve(import.meta.dirname, 'replay-invariants.ts');

async function main() {
	let jsonOut = null;
	const args = process.argv.slice(2);
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--json' && args[i + 1]) {
			jsonOut = args[++i];
		} else {
			console.error(`Unknown argument: ${args[i]}`);
			process.exit(2);
		}
	}

	const builtRoot = resolve(BACKEND_DIR, 'built');
	mkdirSync(builtRoot, { recursive: true });
	const tmpDir = mkdtempSync(join(builtRoot, '.tla-replay-'));
	const outBundle = join(tmpDir, 'replay.mjs');
	const rawJson = join(tmpDir, 'raw.json');

	try {
		await build({
			entryPoints: [ENTRY_TS],
			outfile: outBundle,
			bundle: true,
			platform: 'node',
			format: 'esm',
			target: 'node24',
			tsconfig: resolve(BACKEND_DIR, 'tsconfig.json'),
			alias: {
				'@': resolve(BACKEND_DIR, 'src'),
			},
			packages: 'external',
			nodePaths: [
				resolve(BACKEND_DIR, 'node_modules'),
				resolve(REPO_ROOT, 'node_modules'),
			],
		});

		const nodeBin = join(resolveCompatibleNodeBinDir(REPO_ROOT), 'node');
		execFileSync(nodeBin, [outBundle, rawJson], {
			cwd: BACKEND_DIR,
			stdio: 'inherit',
			env: buildCompatibleEnv({ NODE_ENV: 'test' }),
		});

		if (jsonOut) {
			const parsed = JSON.parse(readFileSync(rawJson, 'utf8'));
			const absOut = resolve(REPO_ROOT, jsonOut);
			mkdirSync(dirname(absOut), { recursive: true });
			writeFileSync(absOut, JSON.stringify(scrubPaths(parsed, [tmpDir]), null, 2) + '\n', 'utf8');
		}
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
}

main().catch(err => {
	console.error(err?.message ?? err);
	process.exit(1);
});
