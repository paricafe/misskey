/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineConfig } from 'vitest/config';
import { getPakkiOfflineAliases, pakkiIconsPlugin } from './vite.config.js';

export default defineConfig({
	plugins: [pakkiIconsPlugin()],
	resolve: {
		alias: getPakkiOfflineAliases(),
	},
	define: {
		_VERSION_: JSON.stringify('test'),
		_LANGS_: JSON.stringify([['zh-CN', '简体中文'], ['ja-JP', '日本語'], ['en-US', 'English']]),
		_DEV_: true,
	},
	test: {
		include: ['./test/**/*.test.{ts,tsx}'],
		environment: 'happy-dom',
	},
});
