/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test } from '@playwright/test';
import { loadPariE2eEnv } from './env.js';
import { attachPageHealthMonitor, fetchMetaAndAssertSafe } from './helpers.js';

const env = loadPariE2eEnv();

test.describe('public visitor smoke @public', () => {
	test('Classic visitor first screen loads cleanly @public', async ({ page }) => {
		await fetchMetaAndAssertSafe(env.baseUrl);
		const health = await attachPageHealthMonitor(page, env.baseUrl);
		await page.goto(`${env.baseUrl}/?ui=default`);
		await expect(page.getByTestId('signin')).toBeVisible({ timeout: 30_000 });
		await expect(page.getByTestId('switch-pakki')).toBeVisible({ timeout: 30_000 });
		health.assertHealthy();
	});

	test('Pakki visitor first screen loads cleanly @public', async ({ page }) => {
		await fetchMetaAndAssertSafe(env.baseUrl);
		const health = await attachPageHealthMonitor(page, env.baseUrl);
		await page.goto(`${env.baseUrl}/?ui=pakki`);
		await expect(page.getByTestId('welcome-visitor-card')).toBeVisible({ timeout: 30_000 });
		health.assertHealthy();
	});
});
