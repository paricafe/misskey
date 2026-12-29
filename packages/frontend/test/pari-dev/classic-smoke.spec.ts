/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { AUTH_STATE_PATH, loadPariE2eEnv, readNativeSessionFromStorageState } from './env.js';
import {
	attachPageHealthMonitor,
	callMisskeyApiOk,
	cleanupCreatedNote,
	createRunTag,
	dismissClassicStartupDialogs,
	fetchMetaAndAssertSafe,
	installClassicSetupDialogHandler,
} from './helpers.js';

const env = loadPariE2eEnv();

interface CreatedNotePayload {
	createdNote?: {
		id: string;
		text: string | null;
		visibility: string;
		localOnly: boolean;
	};
}

interface NoteEntity {
	id: string;
	text: string | null;
	visibility: string;
	localOnly: boolean;
}

async function enableClassicLocalOnly(dialog: ReturnType<Page['locator']>, page: Page): Promise<void> {
	const localOnlyOffIcon = dialog.locator('header button i.ti-rocket-off');
	if (await localOnlyOffIcon.isVisible().catch(() => false)) return;

	await dialog.locator('header button:has(i.ti-rocket)').click();
	const confirmPrimary = page
		.locator('[data-testid="bg"] + div:not(:has([data-testid="post-form-submit"]))')
		.last()
		.locator('button')
		.first();
	const outcome = await Promise.race([
		localOnlyOffIcon.waitFor({ state: 'visible', timeout: 5000 }).then(() => 'enabled', () => 'none'),
		confirmPrimary.waitFor({ state: 'visible', timeout: 5000 }).then(() => 'confirm', () => 'none'),
	]);
	if (outcome === 'confirm') {
		await confirmPrimary.click();
	}
	await expect(localOnlyOffIcon).toBeVisible({ timeout: 10_000 });
}

test.describe('Classic UI smoke', () => {
	test('loads signed-in shell and reloads cleanly with snapshot cache', async ({ page }) => {
		await fetchMetaAndAssertSafe(env.baseUrl);
		const health = await attachPageHealthMonitor(page, env.baseUrl);

		await page.goto(`${env.baseUrl}/?ui=default`);
		await expect(page.getByTestId('open-post-form')).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('#misskey_app')).toBeVisible();
		await dismissClassicStartupDialogs(page, { baseUrl: env.baseUrl });

		await page.reload();
		await expect(page.getByTestId('open-post-form')).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('#misskey_app')).toBeVisible();
		await dismissClassicStartupDialogs(page, { baseUrl: env.baseUrl });
		health.assertHealthy();
	});

	test('posts a followers local-only note through Classic UI and deletes it', async ({ page }) => {
		await fetchMetaAndAssertSafe(env.baseUrl);
		const session = readNativeSessionFromStorageState(AUTH_STATE_PATH, env.baseUrl);
		const targetOrigin = new URL(env.baseUrl).origin;
		const noteText = `${createRunTag('classic')} followers local-only classic smoke`;
		const health = await attachPageHealthMonitor(page, env.baseUrl, [session.token]);

		let createdNoteId: string | null = null;
		let attemptedSubmit = false;
		const pendingCaptures: Promise<void>[] = [];
		const captureNoteId = (response: import('@playwright/test').Response) => {
			if (response.request().method() !== 'POST' || response.status() !== 200) return;
			try {
				const parsed = new URL(response.url());
				if (parsed.origin !== targetOrigin || parsed.pathname !== '/api/notes/create') return;
			} catch {
				return;
			}
			const task = response.json()
				.then((body) => {
					const id = (body as CreatedNotePayload)?.createdNote?.id;
					if (id) createdNoteId = id;
				})
				.catch(() => {});
			pendingCaptures.push(task);
		};
		page.on('response', captureNoteId);

		try {
			await installClassicSetupDialogHandler(page, env.baseUrl);
			await page.goto(`${env.baseUrl}/?ui=default`);
			await expect(page.getByTestId('open-post-form')).toBeVisible({ timeout: 30_000 });
			await dismissClassicStartupDialogs(page, { baseUrl: env.baseUrl });

			await page.getByTestId('open-post-form').click();
			const dialog = page.locator('._popup:has([data-testid="post-form-submit"])').last();
			await expect(dialog).toBeVisible({ timeout: 15_000 });

			await dialog.locator('header button:has(i.ti-world, i.ti-home, i.ti-lock, i.ti-mail)').first().click();
			await page.locator('._popup button[data-index="3"]').last().click();
			await expect(dialog.locator('header button i.ti-lock')).toBeVisible({ timeout: 10_000 });

			await enableClassicLocalOnly(dialog, page);

			await dialog.getByTestId('post-form-text').click();
			await page.keyboard.insertText(noteText);
			await expect(dialog.getByTestId('post-form-submit')).toBeEnabled({ timeout: 10_000 });

			const createResponsePromise = page.waitForResponse((response) => {
				if (response.request().method() !== 'POST') return false;
				try {
					const parsed = new URL(response.url());
					return parsed.origin === targetOrigin && parsed.pathname === '/api/notes/create';
				} catch {
					return false;
				}
			}, { timeout: 30_000 });
			attemptedSubmit = true;
			await dialog.getByTestId('post-form-submit').click();
			const createResponse = await createResponsePromise;
			expect(createResponse.status()).toBe(200);
			const createdPayload = (await createResponse.json()) as CreatedNotePayload;
			expect(createdPayload.createdNote?.id).toBeTruthy();
			createdNoteId = createdPayload.createdNote!.id;
			expect(createdPayload.createdNote!.visibility).toBe('followers');
			expect(createdPayload.createdNote!.localOnly).toBe(true);
			expect(createdPayload.createdNote!.text).toBe(noteText);

			const shown = await callMisskeyApiOk<NoteEntity>(
				env.baseUrl,
				'notes/show',
				{ noteId: createdNoteId },
				session.token,
			);
			expect(shown.id).toBe(createdNoteId);
			expect(shown.visibility).toBe('followers');
			expect(shown.localOnly).toBe(true);
			expect(shown.text).toBe(noteText);

			await expect(dialog).toBeHidden({ timeout: 15_000 });
			await page.goto(`${env.baseUrl}/notes/${createdNoteId}?ui=default`);
			await expect(page.getByText(noteText).first()).toBeVisible({ timeout: 30_000 });
			health.assertHealthy();
		} finally {
			page.off('response', captureNoteId);
			await Promise.allSettled(pendingCaptures);
			await cleanupCreatedNote(env.baseUrl, session, { createdNoteId, noteText, attemptedSubmit });
		}
	});
});
