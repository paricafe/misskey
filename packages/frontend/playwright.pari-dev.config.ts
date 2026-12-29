/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineConfig } from '@playwright/test';
import { AUTH_STATE_PATH, loadPariE2eEnv } from './test/pari-dev/env.js';

const env = loadPariE2eEnv();

export default defineConfig({
	testDir: './test/pari-dev',
	outputDir: './test/pari-dev/artifacts',
	reporter: 'list',
	fullyParallel: false,
	workers: 1,
	retries: 1,
	timeout: 60_000,
	expect: {
		timeout: 15_000,
	},
	use: {
		locale: 'en-US',
		baseURL: env.baseUrl,
		...(env.browserChannel ? { channel: env.browserChannel } : {}),
		headless: true,
		screenshot: 'only-on-failure',
		trace: 'retain-on-failure',
		video: 'off',
	},
	projects: [
		{
			name: 'public-smoke',
			testMatch: ['**/public-smoke.spec.ts', '**/api-smoke.spec.ts'],
			grep: /@public/,
			use: {
				browserName: 'chromium',
			},
		},
		{
			name: 'auth-setup',
			retries: 0,
			testMatch: /auth\.setup\.ts/,
			use: {
				browserName: 'chromium',
				trace: 'off',
				screenshot: 'off',
			},
		},
		{
			name: 'api-smoke',
			dependencies: ['auth-setup'],
			testMatch: /api-smoke\.spec\.ts/,
			grepInvert: /@public/,
			use: {
				browserName: 'chromium',
				storageState: AUTH_STATE_PATH,
				trace: 'off',
				screenshot: 'off',
			},
		},
		{
			name: 'classic-smoke',
			dependencies: ['auth-setup'],
			testMatch: /classic-smoke\.spec\.ts/,
			use: {
				browserName: 'chromium',
				storageState: AUTH_STATE_PATH,
				trace: 'off',
				screenshot: 'off',
			},
		},
		{
			name: 'pakki-smoke',
			dependencies: ['auth-setup'],
			testMatch: /pakki-smoke\.spec\.ts/,
			use: {
				browserName: 'chromium',
				storageState: AUTH_STATE_PATH,
				trace: 'off',
				screenshot: 'off',
			},
		},
	],
});
