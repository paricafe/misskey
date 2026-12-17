/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineConfig } from 'vitest/config';
import {
	emergencyLocaleJson,
	forbidVuePlugin,
	getPakkiAliases,
	json5Plugin,
	pakkiFallbackLocalePlugin,
} from './vite.config.js';

export default defineConfig({
	plugins: [forbidVuePlugin(), json5Plugin(), pakkiFallbackLocalePlugin()],
	resolve: {
		dedupe: ['react', 'react-dom'],
		alias: getPakkiAliases(),
	},
	define: {
		_PAKKI_EMERGENCY_LOCALE_: emergencyLocaleJson,
		_VERSION_: JSON.stringify('test'),
		_LANGS_: JSON.stringify([['zh-CN', '简体中文'], ['ja-JP', '日本語'], ['en-US', 'English']]),
		_DEV_: true,
	},
	test: {
		include: ['./test/**/*.test.{ts,tsx}'],
		environment: 'happy-dom',
	},
});
