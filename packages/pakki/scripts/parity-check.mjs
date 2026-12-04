/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';

const HARNESS = '/Users/nanatsuki/.gemini/antigravity-cli/brain/1f45bfe6-3ec3-41e7-81fd-344a93755af1/scratch/pakki-parity-harness.mjs';
const res = spawnSync(process.execPath, [HARNESS, ...process.argv.slice(2)], {
	cwd: path.resolve(import.meta.dirname, '../../..'),
	stdio: 'inherit',
});
process.exit(res.status ?? 1);
