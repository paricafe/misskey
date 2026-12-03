/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import path from 'node:path';
import { defineConfig } from 'vitest/config';

const __dirname = import.meta.dirname;

export default defineConfig({
	resolve: {
		alias: {
			'@/': path.resolve(__dirname, 'src') + '/',
		},
	},
	define: {
		_VERSION_: JSON.stringify('test'),
		_DEV_: true,
	},
	test: {
		include: ['./test/**/*.test.{ts,tsx}'],
		environment: 'happy-dom',
	},
});
