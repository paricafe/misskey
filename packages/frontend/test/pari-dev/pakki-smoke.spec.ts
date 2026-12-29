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
	fetchMetaAndAssertSafe,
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

async function selectPakkiFollowersLocalOnly(dialog: ReturnType<Page['locator']>, page: Page): Promise<void> {
	const visibilityButton = dialog.getByTestId('post-form-visibility');
	await visibilityButton.click();
	const firstPicker = page.locator('._popup:has([role="radiogroup"])').last();
	await expect(firstPicker).toBeVisible({ timeout: 10_000 });
	await firstPicker.locator('button[role="radio"][data-visibility="followers"]').click();
	await expect(firstPicker).toBeHidden({ timeout: 10_000 });
	await expect(visibilityButton.locator('i.ti-lock')).toBeVisible({ timeout: 10_000 });

	await visibilityButton.click();
	const secondPicker = page.locator('._popup:has([role="radiogroup"])').last();
	await expect(secondPicker).toBeVisible({ timeout: 10_000 });
	const localCheckbox = secondPicker.locator('input[type="checkbox"]');
	await expect(localCheckbox).toBeAttached({ timeout: 10_000 });
	if (!(await localCheckbox.isChecked())) {
		await secondPicker.getByTestId('switch-toggle').click();
		const confirmPrimary = page.locator('[role="dialog"][aria-modal="true"]').last().locator('button').first();
		const outcome = await Promise.race([
			expect(localCheckbox).toBeChecked({ timeout: 5000 }).then(() => 'checked', () => 'none'),
			confirmPrimary.waitFor({ state: 'visible', timeout: 5000 }).then(() => 'confirm', () => 'none'),
		]);
		if (outcome === 'confirm') {
			await confirmPrimary.click();
		}
	}
	await expect(localCheckbox).toBeChecked({ timeout: 10_000 });
	await secondPicker.locator('button[role="radio"][data-visibility="followers"]').click();
	await expect(secondPicker).toBeHidden({ timeout: 10_000 });
}

test.describe('Pakki UI smoke', () => {
	test('loads timeline, navigates notifications, and opens active event tab', async ({ page }) => {
		const meta = await fetchMetaAndAssertSafe(env.baseUrl);
		const health = await attachPageHealthMonitor(page, env.baseUrl);

		await page.goto(`${env.baseUrl}/?ui=pakki`);
		await expect(page.getByTestId('open-post-form')).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('[data-pakki-topbar="true"]')).toBeVisible({ timeout: 30_000 });

		const notifNav = page.locator('button[data-pakki-nav-id="notifications"]').first();
		if (await notifNav.isVisible().catch(() => false)) {
			await notifNav.click();
		} else {
			await page.goto(`${env.baseUrl}/my/notifications?ui=pakki`);
		}
		await expect(page).toHaveURL(/\/my\/notifications/, { timeout: 15_000 });
		await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });

		const timelineNav = page.locator('button[data-pakki-nav-id="timeline"]').first();
		if (await timelineNav.isVisible().catch(() => false)) {
			await timelineNav.click();
		} else {
			await page.goto(`${env.baseUrl}/?ui=pakki`);
		}
		await expect(page.locator('[data-pakki-topbar="true"]')).toBeVisible({ timeout: 30_000 });

		const activeEventTab = meta.activeEventTab as { enabled?: boolean; id?: string; title?: string } | null | undefined;
		if (activeEventTab?.enabled && typeof activeEventTab.id === 'string') {
			const eventTabButton = page.locator('button[data-pakki-timeline-tab="event"]');
			await expect(eventTabButton).toBeVisible({ timeout: 15_000 });
			await eventTabButton.click();
			if (activeEventTab.id.startsWith('recap-')) {
				await expect(page.locator('.pari-recap-cover-card')).toBeVisible({ timeout: 20_000 });
				const cta = page.locator('.pari-recap-cover-cta');
				await expect(cta).toBeEnabled({ timeout: 20_000 });
				await expect(page.locator('.pari-recap-cover-error')).toHaveCount(0);
				await expect(cta).toContainText('→');
			} else if (activeEventTab.title) {
				await expect(page.getByText(activeEventTab.title)).toBeVisible({ timeout: 20_000 });
			}
		}
		health.assertHealthy();
	});

	test('posts a followers local-only note through Pakki UI and deletes it', async ({ page }) => {
		await fetchMetaAndAssertSafe(env.baseUrl);
		const session = readNativeSessionFromStorageState(AUTH_STATE_PATH, env.baseUrl);
		const targetOrigin = new URL(env.baseUrl).origin;
		const noteText = `${createRunTag('pakki')} followers local-only pakki smoke`;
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
			await page.goto(`${env.baseUrl}/?ui=pakki`);
			await expect(page.getByTestId('open-post-form')).toBeVisible({ timeout: 30_000 });
			await page.getByTestId('open-post-form').click();

			const dialog = page.locator('[data-pakki-compose-dialog]');
			await expect(dialog).toBeVisible({ timeout: 15_000 });

			await selectPakkiFollowersLocalOnly(dialog, page);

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
			await page.goto(`${env.baseUrl}/notes/${createdNoteId}?ui=pakki`);
			await expect(page.getByText(noteText).first()).toBeVisible({ timeout: 30_000 });
			health.assertHealthy();
		} finally {
			page.off('response', captureNoteId);
			await Promise.allSettled(pendingCaptures);
			await cleanupCreatedNote(env.baseUrl, session, { createdNoteId, noteText, attemptedSubmit });
		}
	});
});
