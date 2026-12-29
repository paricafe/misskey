/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import crypto from 'node:crypto';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { IGNORABLE_ERROR_MESSAGES, isIgnorableErrorMessage } from '../e2e/ignorable-errors.js';
import { assertNoCaptchaEnabled, assertSafeTargetBaseUrl, isAllowedTargetHostname, redactSecrets } from './env.js';

export interface PageHealthMonitor {
	pageErrors: string[];
	server5xx: string[];
	assertHealthy: () => void;
}

export interface ApiResult<T = unknown> {
	status: number;
	data: T;
}

const API_TIMEOUT_MS = 15_000;
const CLEANUP_MAX_ATTEMPTS = 4;

async function installTargetHostGuard(page: Page, baseUrl: string): Promise<void> {
	const targetOrigin = new URL(assertSafeTargetBaseUrl(baseUrl)).origin;
	await page.route('**/*', async (route) => {
		const request = route.request();
		let parsed: URL;
		try {
			parsed = new URL(request.url());
		} catch {
			await route.continue();
			return;
		}
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			await route.continue();
			return;
		}
		const hostname = parsed.hostname.toLowerCase();
		const isDisallowedPariHost = (hostname === 'pari.cafe' || hostname.endsWith('.pari.cafe'))
			&& !isAllowedTargetHostname(hostname);
		if (isDisallowedPariHost) {
			await route.abort('blockedbyclient');
			return;
		}
		const isMainFrameNavigation = request.isNavigationRequest() && request.frame() === page.mainFrame();
		if (!isMainFrameNavigation) {
			await route.continue();
			return;
		}
		if (parsed.origin !== targetOrigin) {
			await route.abort('blockedbyclient');
			return;
		}
		try {
			const response = await route.fetch({ maxRedirects: 0 });
			const status = response.status();
			if (status >= 300 && status < 400) {
				const location = response.headers().location;
				if (location) {
					const redirectTarget = new URL(location, parsed);
					if (redirectTarget.origin !== targetOrigin || !isAllowedTargetHostname(redirectTarget.hostname)) {
						await response.dispose();
						await route.abort('blockedbyclient');
						return;
					}
				}
			}
			await route.fulfill({ response });
		} catch {
			if (!page.isClosed()) {
				await route.abort('failed').catch(() => {});
			}
		}
	});
}

export async function attachPageHealthMonitor(
	page: Page,
	baseUrl: string,
	extraSecrets: readonly (string | null | undefined)[] = [],
): Promise<PageHealthMonitor> {
	const targetOrigin = new URL(assertSafeTargetBaseUrl(baseUrl)).origin;
	const pageErrors: string[] = [];
	const server5xx: string[] = [];

	await installTargetHostGuard(page, baseUrl);

	await page.addInitScript((messages) => {
		const includesIgnorable = (message: unknown): boolean => {
			if (typeof message !== 'string') return false;
			return messages.some((text) => message.includes(text));
		};
		window.addEventListener('error', (event) => {
			if (includesIgnorable(event.message)) event.preventDefault();
		});
		window.addEventListener('unhandledrejection', (event) => {
			const reason = event.reason;
			const message = reason instanceof Error ? reason.message : String(reason);
			if (includesIgnorable(message)) event.preventDefault();
		});
		(window as Window & { isPlaywright?: boolean }).isPlaywright = true;
	}, [...IGNORABLE_ERROR_MESSAGES]);

	page.on('pageerror', (error) => {
		if (isIgnorableErrorMessage(error.message)) return;
		pageErrors.push(redactSecrets(error.message, extraSecrets));
	});

	page.on('response', (response) => {
		if (response.status() < 500) return;
		try {
			const parsed = new URL(response.url());
			if (parsed.origin !== targetOrigin) return;
			server5xx.push(`${response.request().method()} ${parsed.pathname} -> HTTP ${response.status()}`);
		} catch {
		}
	});

	return {
		pageErrors,
		server5xx,
		assertHealthy: () => {
			expect(pageErrors, 'Uncaught page errors').toEqual([]);
			expect(server5xx, 'Same-origin HTTP 5xx responses').toEqual([]);
		},
	};
}

function formatApiErrorDetail(data: unknown, extraSecrets: readonly (string | null | undefined)[]): string {
	const error = (data as { error?: { code?: unknown; id?: unknown; message?: unknown } } | null)?.error;
	if (!error || typeof error !== 'object') return '';
	const parts: string[] = [];
	if (typeof error.code === 'string') parts.push(`code=${error.code}`);
	if (typeof error.id === 'string') parts.push(`id=${error.id}`);
	if (typeof error.message === 'string') parts.push(`message=${error.message}`);
	return parts.length > 0 ? ` (${redactSecrets(parts.join(', '), extraSecrets)})` : '';
}

export async function fetchSafePublic(url: string, init?: RequestInit): Promise<Response> {
	assertSafeTargetBaseUrl(url);
	return await globalThis.fetch(url, {
		...init,
		redirect: 'error',
		signal: init?.signal ?? AbortSignal.timeout(API_TIMEOUT_MS),
	});
}

export async function callMisskeyApi<T = unknown>(
	baseUrl: string,
	endpoint: string,
	body: Record<string, unknown>,
	token?: string,
): Promise<ApiResult<T>> {
	const safeOrigin = assertSafeTargetBaseUrl(baseUrl);
	const response = await globalThis.fetch(`${safeOrigin}/api/${endpoint}`, {
		method: 'POST',
		redirect: 'error',
		signal: AbortSignal.timeout(API_TIMEOUT_MS),
		headers: {
			'Content-Type': 'application/json',
		},
		body: JSON.stringify(token ? { ...body, i: token } : body),
	});
	const rawText = await response.text();
	let data: unknown = null;
	if (rawText.length > 0) {
		try {
			data = JSON.parse(rawText);
		} catch {
			data = null;
		}
	}
	return {
		status: response.status,
		data: data as T,
	};
}

export async function callMisskeyApiOk<T = unknown>(
	baseUrl: string,
	endpoint: string,
	body: Record<string, unknown>,
	token?: string,
): Promise<T> {
	const result = await callMisskeyApi<T>(baseUrl, endpoint, body, token);
	if (result.status < 200 || result.status >= 300) {
		throw new Error(`POST /api/${endpoint} failed: HTTP ${result.status}${formatApiErrorDetail(result.data, [token])}`);
	}
	return result.data;
}

export async function fetchMetaAndAssertSafe(baseUrl: string): Promise<Record<string, unknown>> {
	const meta = await callMisskeyApiOk<Record<string, unknown>>(baseUrl, 'meta', {});
	assertNoCaptchaEnabled(meta, baseUrl);
	return meta;
}

export function createRunTag(scope: 'api' | 'classic' | 'pakki'): string {
	return `[pari-e2e-${scope}] ${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function isNoSuchNoteResult(result: ApiResult<unknown>): boolean {
	const code = (result.data as { error?: { code?: unknown } } | null)?.error?.code;
	return result.status >= 400 && result.status < 500 && code === 'NO_SUCH_NOTE';
}

function isTransientCleanupStatus(status: number): boolean {
	return status === 429 || status >= 500;
}

async function callWithTransientRetry<T>(
	fn: () => Promise<ApiResult<T>>,
	isTerminal: (result: ApiResult<T>) => boolean,
	label: string,
	token: string,
): Promise<ApiResult<T>> {
	let lastError: string | null = null;
	for (let attempt = 0; attempt < CLEANUP_MAX_ATTEMPTS; attempt += 1) {
		try {
			const result = await fn();
			if (isTerminal(result)) return result;
			if (!isTransientCleanupStatus(result.status) || attempt === CLEANUP_MAX_ATTEMPTS - 1) {
				return result;
			}
			const waitMs = result.status === 429 ? 1300 : 500 * (attempt + 1);
			await new Promise((resolve) => setTimeout(resolve, waitMs));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			lastError = redactSecrets(message, [token]);
			if (attempt === CLEANUP_MAX_ATTEMPTS - 1) {
				throw new Error(`${label} failed after ${CLEANUP_MAX_ATTEMPTS} attempts: ${lastError}`);
			}
			await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
		}
	}
	throw new Error(`${label} failed after ${CLEANUP_MAX_ATTEMPTS} attempts${lastError ? `: ${lastError}` : ''}.`);
}

export async function deleteNoteDeterministically(
	baseUrl: string,
	noteId: string,
	token: string,
): Promise<void> {
	const deleteResult = await callWithTransientRetry(
		() => callMisskeyApi(baseUrl, 'notes/delete', { noteId }, token),
		(result) => result.status === 200 || result.status === 204 || isNoSuchNoteResult(result),
		`Delete test note ${noteId}`,
		token,
	);
	if (deleteResult.status !== 200 && deleteResult.status !== 204 && !isNoSuchNoteResult(deleteResult)) {
		throw new Error(`Failed to delete test note ${noteId}: HTTP ${deleteResult.status}${formatApiErrorDetail(deleteResult.data, [token])}`);
	}

	const verifyResult = await callWithTransientRetry(
		() => callMisskeyApi(baseUrl, 'notes/show', { noteId }, token),
		(result) => isNoSuchNoteResult(result),
		`Verify deletion of test note ${noteId}`,
		token,
	);
	if (!isNoSuchNoteResult(verifyResult)) {
		throw new Error(`Expected deleted test note ${noteId} to return NO_SUCH_NOTE, got HTTP ${verifyResult.status}${formatApiErrorDetail(verifyResult.data, [token])}`);
	}
}

export async function cleanupCreatedNote(
	baseUrl: string,
	session: { userId: string; token: string },
	options: { createdNoteId: string | null; noteText: string; attemptedSubmit: boolean },
): Promise<void> {
	const idsToDelete = new Set<string>();
	if (options.createdNoteId) {
		idsToDelete.add(options.createdNoteId);
	} else if (options.attemptedSubmit) {
		const lookup = await callWithTransientRetry(
			() => callMisskeyApi<Array<{ id?: unknown; userId?: unknown; text?: unknown }>>(
				baseUrl,
				'users/notes',
				{
					userId: session.userId,
					withReplies: false,
					withRenotes: false,
					excludeDirectMessages: false,
					limit: 20,
				},
				session.token,
			),
			(result) => result.status >= 200 && result.status < 300,
			'Fallback lookup for orphaned test note',
			session.token,
		);
		if (lookup.status >= 200 && lookup.status < 300 && Array.isArray(lookup.data)) {
			for (const item of lookup.data) {
				if (item.userId === session.userId && item.text === options.noteText && typeof item.id === 'string' && item.id.length > 0) {
					idsToDelete.add(item.id);
				}
			}
		} else {
			throw new Error(`Fallback lookup for orphaned test note failed: HTTP ${lookup.status}${formatApiErrorDetail(lookup.data, [session.token])}`);
		}
	}
	for (const noteId of idsToDelete) {
		await deleteNoteDeterministically(baseUrl, noteId, session.token);
	}
}

const USER_SETUP_CLOSE_SELECTOR = '[data-testid="user-setup-dialog"] [data-testid="modal-window-close"]';

async function closeVisibleSetupDialog(page: Page, baseUrl?: string): Promise<void> {
	const setupCloseBtn = page.locator(USER_SETUP_CLOSE_SELECTOR);
	const targetOrigin = baseUrl ? new URL(assertSafeTargetBaseUrl(baseUrl)).origin : null;
	await setupCloseBtn.click();
	const registrySetPromise = targetOrigin
		? page.waitForResponse((response) => {
			if (response.request().method() !== 'POST') return false;
			try {
				const parsed = new URL(response.url());
				if (parsed.origin !== targetOrigin || parsed.pathname !== '/api/i/registry/set') return false;
				const body = response.request().postDataJSON() as { key?: unknown } | null;
				return body?.key === 'accountSetupWizard';
			} catch {
				return false;
			}
		}, { timeout: 15_000 })
		: null;
	await page.getByTestId('modal-dialog-ok').click();
	await expect(setupCloseBtn).toBeHidden({ timeout: 10_000 });
	if (registrySetPromise) {
		const res = await registrySetPromise;
		if (res.status() < 200 || res.status() >= 300) {
			throw new Error(`POST /api/i/registry/set (accountSetupWizard) failed: HTTP ${res.status()}`);
		}
	}
}

export async function dismissClassicStartupDialogs(
	page: Page,
	options?: { waitTimeoutMs?: number; baseUrl?: string },
): Promise<void> {
	const setupCloseBtn = page.locator(USER_SETUP_CLOSE_SELECTOR);
	const isSetupVisible = await setupCloseBtn
		.waitFor({ state: 'visible', timeout: options?.waitTimeoutMs ?? 2500 })
		.then(() => true, () => false);
	if (isSetupVisible) {
		await closeVisibleSetupDialog(page, options?.baseUrl);
	}
}

export async function installClassicSetupDialogHandler(page: Page, baseUrl?: string): Promise<void> {
	const setupCloseBtn = page.locator(USER_SETUP_CLOSE_SELECTOR);
	await page.addLocatorHandler(setupCloseBtn, async () => {
		await closeVisibleSetupDialog(page, baseUrl);
	});
}
