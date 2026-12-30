/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
	AUTH_STATE_PATH,
	loadPariE2eEnv,
	readNativeSessionFromStorageState,
	redactSecrets,
	requireAuthCredentials,
} from './env.js';
import {
	attachPageHealthMonitor,
	callMisskeyApi,
	dismissClassicStartupDialogs,
	fetchMetaAndAssertSafe,
} from './helpers.js';

const env = loadPariE2eEnv();

interface SigninFlowPayload {
	finished?: boolean;
	next?: string;
	error?: {
		code?: string;
		id?: string;
		message?: string;
	};
}

function assertSigninStepSafe(
	payload: SigninFlowPayload,
	status: number,
	password: string,
	allowPasswordStepCaptchaHint: boolean,
): void {
	if (status < 200 || status >= 300) {
		const parts = [
			payload.error?.code ? `code=${payload.error.code}` : '',
			payload.error?.id ? `id=${payload.error.id}` : '',
			payload.error?.message ? `message=${payload.error.message}` : '',
		].filter(Boolean);
		const detail = parts.length > 0 ? ` (${redactSecrets(parts.join(', '), [password])})` : '';
		throw new Error(`POST /api/signin-flow failed: HTTP ${status}${detail}`);
	}
	if (payload.next === 'captcha' && !allowPasswordStepCaptchaHint) {
		throw new Error(`Signin challenge requested captcha on ${env.baseUrl}. Stopping per security policy; human intervention is required and automated bypass is forbidden.`);
	}
	if (payload.next === 'totp' || payload.next === 'passkey') {
		throw new Error(`Test account requires ${payload.next} verification. Disable 2FA and passkey on the dedicated E2E account.`);
	}
}

export async function canReuseCachedSession(
	baseUrl: string,
	expectedUsername: string,
	expectedVersion?: string,
	options?: {
		authStatePath?: string;
		forceReauth?: boolean;
		callApi?: typeof callMisskeyApi;
	},
): Promise<boolean> {
	const authStatePath = options?.authStatePath ?? AUTH_STATE_PATH;
	const forceReauth = options?.forceReauth ?? (process.env.PARI_E2E_FORCE_REAUTH === '1');
	const api = options?.callApi ?? callMisskeyApi;
	if (forceReauth || !fs.existsSync(authStatePath)) return false;
	try {
		const session = readNativeSessionFromStorageState(authStatePath, baseUrl);
		if (session.username.toLowerCase() !== expectedUsername.toLowerCase()) return false;
		let onlineVersion = expectedVersion;
		if (onlineVersion === undefined) {
			const metaRes = await api<{ version?: unknown }>(baseUrl, 'meta', {});
			if (metaRes.status !== 200 || !metaRes.data || typeof metaRes.data !== 'object') return false;
			if (typeof metaRes.data.version !== 'string') return false;
			onlineVersion = metaRes.data.version;
		}
		if (typeof onlineVersion !== 'string' || onlineVersion.length === 0) return false;
		if (session.lastVersion !== onlineVersion) return false;
		if (session.v !== undefined && session.v !== onlineVersion) return false;
		const meRes = await api<{ id?: unknown; username?: unknown }>(baseUrl, 'i', {}, session.token);
		if (meRes.status !== 200 || !meRes.data || typeof meRes.data !== 'object') return false;
		if (meRes.data.id !== session.userId) return false;
		if (typeof meRes.data.username !== 'string' || meRes.data.username.toLowerCase() !== expectedUsername.toLowerCase()) return false;
		fs.chmodSync(authStatePath, 0o600);
		return true;
	} catch {
		return false;
	}
}

test('authenticate once and persist native storage state', async ({ page }) => {
	const { username, password } = requireAuthCredentials(env);
	const meta = await fetchMetaAndAssertSafe(env.baseUrl);
	const onlineVersion = typeof meta.version === 'string' ? meta.version : '';
	if (await canReuseCachedSession(env.baseUrl, username, onlineVersion)) {
		return;
	}
	const targetOrigin = new URL(env.baseUrl).origin;
	const expectedHost = new URL(env.baseUrl).host;
	await attachPageHealthMonitor(page, env.baseUrl, [password]);

	await page.addInitScript(() => {
		window.localStorage.setItem('modifiedVersionMustProminentlyOfferInAgplV3Section13Read', 'true');
	});

	await page.goto(`${env.baseUrl}/?ui=default`);
	await page.getByTestId('signin').click();
	await page.getByTestId('signin-page-input').waitFor({ state: 'visible', timeout: 15_000 });
	await page.locator('[data-testid="signin-username"] input').fill(username);

	const firstStepPromise = page.waitForResponse((response) => {
		if (response.request().method() !== 'POST') return false;
		try {
			const parsed = new URL(response.url());
			return parsed.origin === targetOrigin && parsed.pathname === '/api/signin-flow';
		} catch {
			return false;
		}
	}, { timeout: 30_000 });
	await page.keyboard.press('Enter');
	const firstStep = await firstStepPromise;
	const firstPayload = (await firstStep.json().catch(() => ({}))) as SigninFlowPayload;
	assertSigninStepSafe(firstPayload, firstStep.status(), password, true);

	if (!firstPayload.finished) {
		const passwordStep = page.getByTestId('signin-page-password');
		await passwordStep.waitFor({ state: 'visible', timeout: 15_000 });
		const captchaWidgetCount = await passwordStep
			.locator('iframe[src*="captcha"], iframe[src*="turnstile"], [data-testid^="captcha-"], [data-testid^="testcaptcha-"]')
			.count();
		if (captchaWidgetCount > 0) {
			throw new Error(`Captcha widget rendered on ${env.baseUrl}. Stopping per security policy; human intervention is required and automated bypass is forbidden.`);
		}
		try {
			await page.locator('[data-testid="signin-password"] input').fill(password);
		} catch {
			throw new Error('Failed to fill password input during signin flow.');
		}

		const secondStepPromise = page.waitForResponse((response) => {
			if (response.request().method() !== 'POST') return false;
			try {
				const parsed = new URL(response.url());
				return parsed.origin === targetOrigin && parsed.pathname === '/api/signin-flow';
			} catch {
				return false;
			}
		}, { timeout: 30_000 });
		await page.keyboard.press('Enter');
		const secondStep = await secondStepPromise;
		const secondPayload = (await secondStep.json().catch(() => ({}))) as SigninFlowPayload;
		assertSigninStepSafe(secondPayload, secondStep.status(), password, false);
		expect(secondPayload.finished, 'signin-flow should finish after password submission').toBe(true);
	}

	const registryGetAllPromise = page.waitForResponse((response) => {
		if (response.request().method() !== 'POST') return false;
		try {
			const parsed = new URL(response.url());
			return parsed.origin === targetOrigin
				&& (parsed.pathname === '/api/i/registry/get-all' || parsed.pathname === '/api/i/registry/get-all-bulk');
		} catch {
			return false;
		}
	}, { timeout: 15_000 }).catch(() => null);
	await expect(page.getByTestId('open-post-form')).toBeVisible({ timeout: 30_000 });
	await registryGetAllPromise;
	await dismissClassicStartupDialogs(page, { waitTimeoutMs: 5000, baseUrl: env.baseUrl });
	await page.evaluate(() => {
		window.localStorage.setItem('modifiedVersionMustProminentlyOfferInAgplV3Section13Read', 'true');
	});

	await expect.poll(async () => {
		return page.evaluate(async (host) => {
			const rawAccount = window.localStorage.getItem('account');
			if (!rawAccount) return { localTokenLength: 0, idbTokenLength: 0 };
			const account = JSON.parse(rawAccount) as { id?: unknown; token?: unknown };
			const localTokenLength = typeof account.token === 'string' ? account.token.length : 0;
			const accountId = typeof account.id === 'string' ? account.id : '';
			const idbTokenLength = await new Promise<number>((resolve) => {
				const open = window.indexedDB.open('keyval-store');
				open.onerror = () => resolve(0);
				open.onsuccess = () => {
					const db = open.result;
					if (!db.objectStoreNames.contains('keyval')) {
						db.close();
						resolve(0);
						return;
					}
					const tx = db.transaction('keyval', 'readonly');
					const req = tx.objectStore('keyval').get('pizzax::base');
					req.onerror = () => {
						db.close();
						resolve(0);
					};
					req.onsuccess = () => {
						const state = req.result as { accountTokens?: Record<string, unknown> } | undefined;
						const stored = state?.accountTokens?.[`${host}/${accountId}`];
						db.close();
						resolve(typeof stored === 'string' ? stored.length : 0);
					};
				};
			});
			return { localTokenLength, idbTokenLength };
		}, expectedHost);
	}, { timeout: 15_000 }).toEqual({
		localTokenLength: 16,
		idbTokenLength: 16,
	});

	fs.mkdirSync(path.dirname(AUTH_STATE_PATH), { recursive: true, mode: 0o700 });
	await page.context().storageState({ path: AUTH_STATE_PATH, indexedDB: true });
	fs.chmodSync(AUTH_STATE_PATH, 0o600);

	const verified = readNativeSessionFromStorageState(AUTH_STATE_PATH, env.baseUrl);
	expect(verified.token).toHaveLength(16);
});
