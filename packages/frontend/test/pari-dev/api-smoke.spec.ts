/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test } from '@playwright/test';
import { AUTH_STATE_PATH, loadPariE2eEnv, readNativeSessionFromStorageState } from './env.js';
import {
	callMisskeyApiOk,
	cleanupCreatedNote,
	createRunTag,
	fetchMetaAndAssertSafe,
	fetchSafePublic,
} from './helpers.js';

const env = loadPariE2eEnv();

interface NotificationItem {
	id: string;
	type: string;
	newestId?: string;
}

interface NoteEntity {
	id: string;
	text: string | null;
	visibility: string;
	visibleUserIds?: string[];
	localOnly: boolean;
}

test.describe('public read-only API smoke @public', () => {
	test('POST /api/meta returns version with captchas disabled @public', async () => {
		const meta = await fetchMetaAndAssertSafe(env.baseUrl);
		expect(typeof meta.version).toBe('string');
		expect((meta.version as string).length).toBeGreaterThan(0);
	});

	test('GET / returns HTML boot shell @public', async () => {
		const response = await fetchSafePublic(`${env.baseUrl}/`);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type') ?? '').toContain('text/html');
		const html = await response.text();
		expect(html).toContain('application-name');
		expect(html).toContain('misskey_meta');
	});

	test('Mastodon compat instance endpoints respond cleanly @public', async () => {
		const expectedHost = new URL(env.baseUrl).host;
		const v1Res = await fetchSafePublic(`${env.baseUrl}/api/v1/instance`);
		expect(v1Res.status).toBe(200);
		const v1 = (await v1Res.json()) as { uri?: string; version?: string };
		expect(v1.uri).toBe(expectedHost);
		expect(v1.version ?? '').toContain('Misskey');

		const v2Res = await fetchSafePublic(`${env.baseUrl}/api/v2/instance`);
		expect(v2Res.status).toBe(200);
		const v2 = (await v2Res.json()) as { domain?: string; version?: string };
		expect(v2.domain).toBe(expectedHost);
		expect(v2.version ?? '').toContain('Misskey');
	});
});

test.describe('authenticated API read and write smoke', () => {
	test('read-only account, notification cursor, DM, and bulk registry endpoints', async () => {
		const session = readNativeSessionFromStorageState(AUTH_STATE_PATH, env.baseUrl);

		const me = await callMisskeyApiOk<{ id: string; username: string }>(env.baseUrl, 'i', {}, session.token);
		expect(me.id).toBe(session.userId);
		expect(me.username.toLowerCase()).toBe(session.username.toLowerCase());

		const notifications = await callMisskeyApiOk<NotificationItem[]>(
			env.baseUrl,
			'i/notifications-grouped',
			{ markAsRead: false, limit: 20 },
			session.token,
		);
		expect(Array.isArray(notifications)).toBe(true);
		for (const item of notifications) {
			expect(typeof item.id).toBe('string');
			expect(item.id.length).toBeGreaterThan(0);
			expect(typeof item.type).toBe('string');
			expect(item.type.length).toBeGreaterThan(0);
			if (item.type === 'reaction:grouped' || item.type === 'renote:grouped') {
				expect(typeof item.newestId).toBe('string');
				expect((item.newestId as string).length).toBeGreaterThan(0);
				expect((item.newestId as string) >= item.id).toBe(true);
			}
		}
		if (notifications.length > 0) {
			const maxCursor = notifications
				.map((item) => (typeof item.newestId === 'string' && item.newestId.length > 0 ? item.newestId : item.id))
				.reduce((acc, cur) => (cur > acc ? cur : acc));
			const newer = await callMisskeyApiOk<NotificationItem[]>(
				env.baseUrl,
				'i/notifications-grouped',
				{ markAsRead: false, sinceId: maxCursor, limit: 5 },
				session.token,
			);
			expect(Array.isArray(newer)).toBe(true);
			for (const item of newer) {
				const itemCursor = typeof item.newestId === 'string' && item.newestId.length > 0 ? item.newestId : item.id;
				expect(itemCursor > maxCursor).toBe(true);
			}
		}

		const directMessages = await callMisskeyApiOk<NoteEntity[]>(
			env.baseUrl,
			'notes/direct-messages',
			{ history: true, limit: 5 },
			session.token,
		);
		expect(Array.isArray(directMessages)).toBe(true);
		for (const note of directMessages) {
			expect(note.visibility).toBe('specified');
		}

		const bulkRegistry = await callMisskeyApiOk<Array<Record<string, unknown> | null>>(
			env.baseUrl,
			'i/registry/get-all-bulk',
			{ scopes: [['client', 'base'], ['client', 'flags']] },
			session.token,
		);
		expect(Array.isArray(bulkRegistry)).toBe(true);
		expect(bulkRegistry).toHaveLength(2);
		for (const entry of bulkRegistry) {
			expect(entry === null || (typeof entry === 'object' && !Array.isArray(entry))).toBe(true);
		}
	});

	test('creates, verifies, and deletes a specified local-only note via API', async () => {
		const session = readNativeSessionFromStorageState(AUTH_STATE_PATH, env.baseUrl);
		const noteText = `${createRunTag('api')} private api smoke`;
		let createdNoteId: string | null = null;
		let attemptedSubmit = false;

		try {
			attemptedSubmit = true;
			const created = await callMisskeyApiOk<{ createdNote: NoteEntity }>(
				env.baseUrl,
				'notes/create',
				{
					visibility: 'specified',
					visibleUserIds: [],
					localOnly: true,
					text: noteText,
				},
				session.token,
			);
			createdNoteId = created.createdNote.id;
			expect(created.createdNote.visibility).toBe('specified');
			expect(created.createdNote.visibleUserIds).toEqual([]);
			expect(created.createdNote.localOnly).toBe(true);
			expect(created.createdNote.text).toBe(noteText);

			const shown = await callMisskeyApiOk<NoteEntity>(
				env.baseUrl,
				'notes/show',
				{ noteId: createdNoteId },
				session.token,
			);
			expect(shown.id).toBe(createdNoteId);
			expect(shown.visibility).toBe('specified');
			expect(shown.visibleUserIds).toEqual([]);
			expect(shown.localOnly).toBe(true);
			expect(shown.text).toBe(noteText);
		} finally {
			await cleanupCreatedNote(env.baseUrl, session, { createdNoteId, noteText, attemptedSubmit });
		}
	});
});
