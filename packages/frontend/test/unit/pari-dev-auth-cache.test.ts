/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@playwright/test', () => ({
	test: vi.fn(),
	expect: vi.fn(),
}));

const BASE_URL = 'https://dev.pari.cafe';
const TOKEN = '0123456789abcdef';

function writeAuthState(
	dir: string,
	options: {
		username?: string;
		userId?: string;
		token?: string;
		lastVersion?: string | null;
		v?: string | null;
	} = {},
): string {
	const filePath = path.join(dir, 'user.json');
	const localStorage: Array<{ name: string; value: string }> = [
		{
			name: 'account',
			value: JSON.stringify({
				id: options.userId ?? 'user-1',
				username: options.username ?? 'Tester',
				token: options.token ?? TOKEN,
			}),
		},
	];
	if (options.lastVersion !== null) {
		localStorage.push({
			name: 'lastVersion',
			value: options.lastVersion ?? '2026.12.1-pari.7',
		});
	}
	if (options.v !== null && options.v !== undefined) {
		localStorage.push({
			name: 'v',
			value: options.v,
		});
	}
	fs.writeFileSync(filePath, JSON.stringify({
		origins: [
			{
				origin: BASE_URL,
				localStorage,
			},
		],
	}), { mode: 0o600 });
	return filePath;
}

describe('pari-dev cached auth session version check', () => {
	let tempDir: string;
	let prevEnvFile: string | undefined;
	let prevBaseUrl: string | undefined;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pari-e2e-auth-'));
		prevEnvFile = process.env.PARI_E2E_ENV_FILE;
		prevBaseUrl = process.env.PARI_E2E_BASE_URL;
		process.env.PARI_E2E_ENV_FILE = path.join(tempDir, 'nonexistent.env');
		process.env.PARI_E2E_BASE_URL = BASE_URL;
	});

	afterEach(() => {
		if (prevEnvFile === undefined) delete process.env.PARI_E2E_ENV_FILE;
		else process.env.PARI_E2E_ENV_FILE = prevEnvFile;
		if (prevBaseUrl === undefined) delete process.env.PARI_E2E_BASE_URL;
		else process.env.PARI_E2E_BASE_URL = prevBaseUrl;
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it('reads optional lastVersion and v entries from storageState', async () => {
		const { readNativeSessionFromStorageState } = await import('../pari-dev/env.js');
		const authStatePath = writeAuthState(tempDir, {
			lastVersion: '2026.12.1-pari.7',
			v: '2026.12.1-pari.6',
		});

		expect(readNativeSessionFromStorageState(authStatePath, BASE_URL)).toEqual({
			userId: 'user-1',
			username: 'Tester',
			token: TOKEN,
			lastVersion: '2026.12.1-pari.7',
			v: '2026.12.1-pari.6',
		});
	});

	it('reuses cached session when versions and /api/i match', async () => {
		const { canReuseCachedSession } = await import('../pari-dev/auth.setup.js');
		const withBoth = writeAuthState(tempDir, {
			lastVersion: '2026.12.1-pari.7',
			v: '2026.12.1-pari.7',
		});
		const callApi = vi.fn(async () => ({
			status: 200,
			data: { id: 'user-1', username: 'tester' },
		}));

		await expect(canReuseCachedSession(BASE_URL, 'tester', '2026.12.1-pari.7', {
			authStatePath: withBoth,
			forceReauth: false,
			callApi: callApi as never,
		})).resolves.toBe(true);
		expect(callApi).toHaveBeenCalledTimes(1);
		expect(callApi).toHaveBeenCalledWith(BASE_URL, 'i', {}, TOKEN);

		const withoutV = writeAuthState(tempDir, {
			lastVersion: '2026.12.1-pari.7',
			v: null,
		});
		callApi.mockClear();

		await expect(canReuseCachedSession(BASE_URL, 'tester', '2026.12.1-pari.7', {
			authStatePath: withoutV,
			forceReauth: false,
			callApi: callApi as never,
		})).resolves.toBe(true);
		expect(callApi).toHaveBeenCalledTimes(1);
	});

	it('rejects cached session without calling /api/i when version is stale, missing, or empty', async () => {
		const { canReuseCachedSession } = await import('../pari-dev/auth.setup.js');
		const callApi = vi.fn(async () => ({
			status: 200,
			data: { id: 'user-1', username: 'tester' },
		}));

		const staleLastVersion = writeAuthState(tempDir, {
			lastVersion: '2026.12.1-pari.6',
			v: '2026.12.1-pari.6',
		});
		await expect(canReuseCachedSession(BASE_URL, 'tester', '2026.12.1-pari.7', {
			authStatePath: staleLastVersion,
			forceReauth: false,
			callApi: callApi as never,
		})).resolves.toBe(false);

		const missingLastVersion = writeAuthState(tempDir, {
			lastVersion: null,
			v: '2026.12.1-pari.7',
		});
		await expect(canReuseCachedSession(BASE_URL, 'tester', '2026.12.1-pari.7', {
			authStatePath: missingLastVersion,
			forceReauth: false,
			callApi: callApi as never,
		})).resolves.toBe(false);

		const staleV = writeAuthState(tempDir, {
			lastVersion: '2026.12.1-pari.7',
			v: '2026.12.1-pari.6',
		});
		await expect(canReuseCachedSession(BASE_URL, 'tester', '2026.12.1-pari.7', {
			authStatePath: staleV,
			forceReauth: false,
			callApi: callApi as never,
		})).resolves.toBe(false);

		await expect(canReuseCachedSession(BASE_URL, 'tester', '', {
			authStatePath: staleV,
			forceReauth: false,
			callApi: callApi as never,
		})).resolves.toBe(false);

		expect(callApi).not.toHaveBeenCalled();
	});

	it('fetches /api/meta when expectedVersion is omitted', async () => {
		const { canReuseCachedSession } = await import('../pari-dev/auth.setup.js');
		const authStatePath = writeAuthState(tempDir, {
			lastVersion: '2026.12.1-pari.7',
			v: '2026.12.1-pari.7',
		});

		const matchingApi = vi.fn(async (_baseUrl: string, endpoint: string) => {
			if (endpoint === 'meta') return { status: 200, data: { version: '2026.12.1-pari.7' } };
			return { status: 200, data: { id: 'user-1', username: 'tester' } };
		});
		await expect(canReuseCachedSession(BASE_URL, 'tester', undefined, {
			authStatePath,
			forceReauth: false,
			callApi: matchingApi as never,
		})).resolves.toBe(true);
		expect(matchingApi).toHaveBeenNthCalledWith(1, BASE_URL, 'meta', {});
		expect(matchingApi).toHaveBeenNthCalledWith(2, BASE_URL, 'i', {}, TOKEN);

		const mismatchedApi = vi.fn(async () => ({
			status: 200,
			data: { version: '2026.12.1-pari.8' },
		}));
		await expect(canReuseCachedSession(BASE_URL, 'tester', undefined, {
			authStatePath,
			forceReauth: false,
			callApi: mismatchedApi as never,
		})).resolves.toBe(false);
		expect(mismatchedApi).toHaveBeenCalledTimes(1);

		const failedMetaApi = vi.fn(async () => ({
			status: 500,
			data: { version: '2026.12.1-pari.7' },
		}));
		await expect(canReuseCachedSession(BASE_URL, 'tester', undefined, {
			authStatePath,
			forceReauth: false,
			callApi: failedMetaApi as never,
		})).resolves.toBe(false);
		expect(failedMetaApi).toHaveBeenCalledTimes(1);
	});
});
