/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import {
	ingestPakkiNotes,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
} from '../src/index.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiNotePage } from '../src/pages/note/PakkiNotePage.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type * as Misskey from 'misskey-js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeCachedNote(id: string): Misskey.entities.Note {
	return {
		id,
		createdAt: '2026-01-01T00:00:00.000Z',
		userId: 'u1',
		user: {
			id: 'u1',
			name: 'Alice',
			username: 'alice',
			host: null,
			avatarUrl: null,
			avatarBlurhash: null,
			avatarDecorations: [],
			isBot: false,
			isCat: false,
			emojis: {},
			onlineStatus: 'online',
			badgeRoles: [],
		},
		text: 'stale cached note text',
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactionCount: 0,
		reactions: {},
		reactionEmojis: {},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
	} as unknown as Misskey.entities.Note;
}

describe('PakkiNotePage definitive error handling over cached store notes', () => {
	let container: HTMLDivElement | null = null;
	let root: Root | null = null;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
	});

	afterEach(() => {
		if (root) {
			act(() => {
				root!.unmount();
			});
			root = null;
		}
		container?.remove();
		container = null;
		resetPakkiApiRuntime();
	});

	test('shows notFound instead of stale cached note when notes/show rejects with NO_SUCH_NOTE', async () => {
		const noteId = 'pakki-deleted-cached-note';
		ingestPakkiNotes([makeCachedNote(noteId)]);

		const apiRequest = vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/show') {
				throw Object.assign(new Error('No such note.'), {
					code: 'NO_SUCH_NOTE',
					id: '24fcbfc6-2e37-42b6-8388-c29b3861a08d',
				});
			}
			return [];
		});
		setPakkiApiRuntime({
			request: apiRequest as never,
			requestGet: apiRequest as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);

		await act(async () => {
			root!.render(createElement(PakkiNotePage, { noteId }));
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(container.textContent).not.toContain('stale cached note text');
		expect(container.textContent).toBeTruthy();
	});

	test('keeps restricted cached note hidden across retry and transient retry failure', async () => {
		const noteId = 'pakki-forbidden-cached-note';
		ingestPakkiNotes([makeCachedNote(noteId)]);

		let attempt = 0;
		const apiRequest = vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/show') {
				attempt += 1;
				if (attempt === 1) {
					throw Object.assign(new Error('Forbidden'), {
						code: 'ACCESS_DENIED',
						httpStatusCode: 403,
					});
				}
				throw new Error('temporary network outage');
			}
			return [];
		});
		setPakkiApiRuntime({
			request: apiRequest as never,
			requestGet: apiRequest as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);

		await act(async () => {
			root!.render(createElement(PakkiNotePage, { noteId }));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(container.textContent).not.toContain('stale cached note text');

		const retryButton = container.querySelector('button');
		expect(retryButton).toBeTruthy();
		await act(async () => {
			retryButton!.click();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(attempt).toBe(2);
		expect(container.textContent).not.toContain('stale cached note text');
	});
});
