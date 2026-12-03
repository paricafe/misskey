/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createPakkiAppStores } from '../src/App.js';
import { ComposerForm } from '../src/components/composer/ComposerForm.js';
import { OverlayHost } from '../src/components/OverlayHost.js';
import { CommandPalette } from '../src/components/shell/CommandPalette.js';
import { PakkiStoresProvider } from '../src/core/context.js';
import { writeJson } from '../src/core/storage.js';
import type { entities } from 'misskey-js';

function seedSignedInAccount() {
	writeJson('account', {
		id: 'u-me',
		name: 'Me User',
		username: 'meuser',
		host: null,
		avatarUrl: '/avatar/me',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		token: 'tok-test-123',
		unreadNotificationsCount: 0,
		pinnedNoteIds: [],
		policies: { canEditNote: true },
	});
}

afterEach(() => {
	window.localStorage.clear();
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('pakki Phase 2 CommandPalette and Composer', () => {
	test('opens CommandPalette on Ctrl+K and navigates on @user jump command', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({ initialPath: '/', autoBootSession: false });

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<CommandPalette />
				</PakkiStoresProvider>,
			);
		});

		await act(async () => {
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
		});

		const input = window.document.body.querySelector<HTMLInputElement>('[data-pakki-palette-input="true"]');
		expect(input).not.toBeNull();

		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
			setter?.call(input, '@alice');
			input!.dispatchEvent(new Event('input', { bubbles: true }));
		});

		const jumpBtn = window.document.body.querySelector<HTMLButtonElement>('[data-pakki-palette-item="jump-user:alice"]');
		expect(jumpBtn).not.toBeNull();
		await act(async () => {
			jumpBtn!.click();
		});
		expect(stores.router.getSnapshot().fullPath).toBe('/@alice');

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});

	test('ComposerForm supports CW, PollBuilder, and submits notes/create cleanly', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		seedSignedInAccount();

		const fetchMock = vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
			if (url.endsWith('/api/notes/create')) {
				return new Response(JSON.stringify({
					createdNote: {
						id: 'created-1',
						createdAt: '2026-12-03T12:00:00.000Z',
						text: 'Hello Pakki Phase 2',
						cw: 'Warning',
						userId: 'u-me',
						user: {
							id: 'u-me',
							name: 'Me User',
							username: 'meuser',
							host: null,
							avatarUrl: '/avatar/me',
							avatarBlurhash: null,
							avatarDecorations: [],
							isBot: false,
							isCat: false,
							emojis: {},
							onlineStatus: 'online',
						},
						replyId: null,
						reply: null,
						renoteId: null,
						renote: null,
						visibility: 'public',
						localOnly: false,
						reactionAcceptance: null,
						renoteCount: 0,
						repliesCount: 0,
						reactionCount: 0,
						reactions: {},
						reactionEmojis: {},
						emojis: {},
						fileIds: [],
						files: [],
						tags: [],
						visibleUserIds: [],
						mentions: [],
					},
				}), { status: 200, headers: { 'Content-Type': 'application/json' } });
			}
			return new Response(JSON.stringify({ emojis: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
		});

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({ initialPath: '/', autoBootSession: false });
		const submittedNotes: entities.Note[] = [];

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<ComposerForm
						mode="inline"
						onSubmitted={(n) => submittedNotes.push(n)}
					/>
					<OverlayHost overlay={stores.overlay} session={stores.session} />
				</PakkiStoresProvider>,
			);
		});

		const cwToggle = container.querySelector<HTMLButtonElement>('[data-pakki-composer-cw-toggle="true"]');
		const pollToggle = container.querySelector<HTMLButtonElement>('[data-pakki-composer-poll-toggle="true"]');
		await act(async () => {
			cwToggle!.click();
			pollToggle!.click();
		});

		const addChoiceBtn = container.querySelector<HTMLButtonElement>('[data-pakki-poll-add="true"]');
		expect(addChoiceBtn).not.toBeNull();
		await act(async () => {
			addChoiceBtn!.click();
		});
		expect(container.querySelectorAll('[data-pakki-poll-builder="true"] input[type="text"]').length).toBe(3);

		const cwInput = container.querySelector<HTMLInputElement>('[data-pakki-composer-cw="true"]');
		const textarea = container.querySelector<HTMLTextAreaElement>('[data-pakki-composer-textarea="true"]');
		await act(async () => {
			const inputSet = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
			const taSet = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
			inputSet?.call(cwInput, 'Warning');
			cwInput!.dispatchEvent(new Event('input', { bubbles: true }));
			taSet?.call(textarea, 'Hello Pakki Phase 2');
			textarea!.dispatchEvent(new Event('input', { bubbles: true }));
		});

		const submitBtn = container.querySelector<HTMLButtonElement>('[data-pakki-composer-submit="true"]');
		expect(submitBtn?.disabled).toBe(false);
		await act(async () => {
			submitBtn!.click();
		});

		expect(submittedNotes.length).toBe(1);
		expect(submittedNotes[0].id).toBe('created-1');
		expect(fetchMock).toHaveBeenCalled();

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});
});
