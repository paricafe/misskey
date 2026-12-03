/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createPakkiAppStores } from '../src/App.js';
import { OverlayHost } from '../src/components/OverlayHost.js';
import { PakkiStoresProvider } from '../src/core/context.js';
import { writeJson } from '../src/core/storage.js';
import { ChatHomeView } from '../src/views/chat/ChatHomeView.js';
import { PageBlockRenderer } from '../src/views/pages/PageBlockRenderer.js';
import { PageEditorView } from '../src/views/pages/PageEditorView.js';
import { PagesListView } from '../src/views/pages/PagesListView.js';
import type { entities } from 'misskey-js';

const USER_ME = {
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
	onlineStatus: 'online' as const,
	policies: { chatAvailability: 'available' },
};

const USER_PEER = {
	id: 'u-peer',
	name: 'Peer Alice',
	username: 'alice',
	host: 'remote.example',
	avatarUrl: '/avatar/alice',
	avatarBlurhash: null,
	avatarDecorations: [],
	isBot: false,
	isCat: false,
	emojis: {},
	onlineStatus: 'online' as const,
};

const EMBEDDED_NOTE = {
	id: 'n-embed',
	createdAt: '2026-12-03T10:00:00.000Z',
	text: 'Embedded page note content',
	cw: null,
	userId: USER_PEER.id,
	user: USER_PEER,
	replyId: null,
	reply: null,
	renoteId: null,
	renote: null,
	visibility: 'public' as const,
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
};

const DRIVE_IMG: entities.DriveFile = {
	id: 'file-1',
	createdAt: '2026-12-03T09:00:00.000Z',
	name: 'cover.png',
	type: 'image/png',
	md5: 'abc',
	size: 1024,
	isSensitive: false,
	blurhash: null,
	properties: { width: 640, height: 360 },
	url: '/files/cover.png',
	thumbnailUrl: '/files/cover-thumb.png',
	comment: 'Sample cover',
	folderId: null,
	folder: null,
	userId: USER_ME.id,
	user: null,
};

afterEach(() => {
	window.localStorage.clear();
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

async function flushAsync() {
	await act(async () => {
		await new Promise((r) => window.setTimeout(r, 25));
	});
}

describe('pakki Phase 4 chat & native Pages views', () => {
	test('PageBlockRenderer renders active blocks, opens Lightbox on image, and flags legacy dynamic blocks', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
			const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
			if (url.endsWith('/api/notes/show')) return respond(EMBEDDED_NOTE);
			return respond({});
		});

		const fallbacks: string[] = [];
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({
			initialPath: '/@alice/pages/demo',
			autoBootSession: false,
			onUniversalFallback: (url) => fallbacks.push(url),
		});

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<PageBlockRenderer
						attachedFiles={[DRIVE_IMG]}
						blocks={[
							{ id: 'b1', type: 'text', text: 'Intro **bold**' },
							{
								id: 'b2',
								type: 'section',
								title: 'Gallery Section',
								children: [
									{ id: 'b2a', type: 'image', fileId: 'file-1' },
									{ id: 'b2b', type: 'note', note: 'n-embed', detailed: false },
								],
							},
							{ id: 'b3', type: 'canvas', name: 'oldCanvas' },
						]}
					/>
					<OverlayHost overlay={stores.overlay} session={stores.session} />
				</PakkiStoresProvider>,
			);
		});
		await flushAsync();

		expect(container.querySelector('[data-pakki-page-block="text"]')?.textContent).toContain('Intro');
		expect(container.querySelector('[data-pakki-page-block="section"] h2')?.textContent).toBe('Gallery Section');
		expect(container.querySelector('[data-pakki-page-embedded-note="n-embed"]')?.textContent).toContain('Embedded page note content');

		const legacyNotice = container.querySelector('[data-pakki-page-legacy-block="canvas"]');
		expect(legacyNotice).not.toBeNull();
		const playBtn = legacyNotice?.querySelector('button');
		expect(playBtn).not.toBeNull();
		await act(async () => {
			playBtn!.click();
		});
		expect(fallbacks).toEqual(['/play?ui=default']);

		const img = container.querySelector<HTMLImageElement>('[data-pakki-page-block="image"] img');
		expect(img).not.toBeNull();
		await act(async () => {
			img!.click();
		});
		await flushAsync();
		expect(window.document.body.querySelector('[data-pakki-lightbox="true"]')).not.toBeNull();

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});

	test('PageEditorView creates a Page sending variables: [] and script: "" and PagesListView loads i/page-likes wrapper', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		writeJson('account', { ...USER_ME, token: 'tok-p4' });

		let createBody: Record<string, unknown> | null = null;
		vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
			const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

			if (url.endsWith('/api/pages/create')) {
				createBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
				return respond({
					id: 'pg-new',
					createdAt: '2026-12-03T12:00:00.000Z',
					updatedAt: '2026-12-03T12:00:00.000Z',
					userId: USER_ME.id,
					user: USER_ME,
					title: createBody.title,
					name: createBody.name,
					summary: null,
					content: createBody.content,
					variables: [],
					script: '',
					eyeCatchingImageId: null,
					eyeCatchingImage: null,
					attachedFiles: [],
					font: 'sans-serif',
					alignCenter: false,
					hideTitleWhenPinned: false,
					likedCount: 0,
					isLiked: false,
				});
			}
			if (url.endsWith('/api/pages/featured')) return respond([]);
			if (url.endsWith('/api/i/page-likes')) {
				return respond([{
					id: 'like-1',
					page: {
						id: 'pg-liked',
						createdAt: '2026-12-03T10:00:00.000Z',
						updatedAt: '2026-12-03T10:00:00.000Z',
						userId: USER_PEER.id,
						user: USER_PEER,
						title: 'Liked Guide',
						name: 'liked-guide',
						summary: 'Liked summary',
						content: [],
						variables: [],
						script: '',
						eyeCatchingImageId: null,
						eyeCatchingImage: null,
						attachedFiles: [],
						font: 'sans-serif',
						alignCenter: false,
						hideTitleWhenPinned: false,
						likedCount: 5,
						isLiked: true,
					},
				}]);
			}
			return respond([]);
		});

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({ initialPath: '/pages/new', autoBootSession: false });

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<PageEditorView />
				</PakkiStoresProvider>,
			);
		});
		await flushAsync();

		const titleInput = container.querySelector<HTMLInputElement>('[data-pakki-page-title-input="true"]')!;
		const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
		await act(async () => {
			setter.call(titleInput, 'My Static Guide');
			titleInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		});

		const saveBtn = container.querySelector<HTMLButtonElement>('[data-pakki-page-save-btn="true"]')!;
		await act(async () => {
			saveBtn.click();
		});
		await flushAsync();

		expect(createBody).not.toBeNull();
		expect(createBody!.title).toBe('My Static Guide');
		expect(createBody!.variables).toEqual([]);
		expect(createBody!.script).toBe('');
		expect(stores.router.getSnapshot().fullPath).toBe('/@meuser/pages/my-static-guide');

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<PagesListView />
				</PakkiStoresProvider>,
			);
		});
		await flushAsync();

		const likedTab = container.querySelector<HTMLButtonElement>('[data-pakki-pages-tab="liked"]')!;
		await act(async () => {
			likedTab.click();
		});
		await flushAsync();
		expect(container.querySelector('[data-pakki-page-card="liked-guide"]')?.textContent).toContain('Liked Guide');

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});

	test('ChatHomeView merges local histories + federated DM mentions without duplicate entries and opens DirectMessageStartDialog', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		writeJson('account', { ...USER_ME, token: 'tok-chat' });

		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
			const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

			if (url.endsWith('/api/chat/history')) {
				return respond([{
					id: 'msg-1',
					createdAt: '2026-12-03T11:00:00.000Z',
					fromUserId: 'u-local',
					fromUser: { ...USER_PEER, id: 'u-local', host: null, username: 'bob', name: 'Local Bob' },
					toUserId: USER_ME.id,
					toUser: USER_ME,
					text: 'Hi local',
					file: null,
					isRead: false,
				}]);
			}
			if (url.endsWith('/api/chat/rooms/invitations/inbox')) return respond([]);
			if (url.endsWith('/api/users/show')) return respond([USER_PEER]);
			if (url.endsWith('/api/notes/direct-messages')) {
				return respond([
					{
						...EMBEDDED_NOTE,
						id: 'dm-fed-1',
						text: '@meuser Federated hello',
						visibility: 'specified',
						visibleUserIds: [USER_PEER.id, USER_ME.id],
					},
					{
						...EMBEDDED_NOTE,
						id: 'dm-fed-2',
						createdAt: '2026-12-03T09:00:00.000Z',
						text: '@meuser Older federated hello',
						visibility: 'specified',
						visibleUserIds: [USER_PEER.id, USER_ME.id],
					},
				]);
			}
			return respond([]);
		});

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({ initialPath: '/chat', autoBootSession: false });

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<ChatHomeView />
					<OverlayHost overlay={stores.overlay} session={stores.session} />
				</PakkiStoresProvider>,
			);
		});
		await flushAsync();

		const rows = container.querySelectorAll('[data-pakki-chat-entry]');
		expect(rows.length).toBe(2);
		expect(container.textContent).toContain('Local Bob');
		expect(container.textContent).toContain('Peer Alice');

		const newDmBtn = container.querySelector<HTMLButtonElement>('[data-pakki-chat-new-btn="true"]')!;
		await act(async () => {
			newDmBtn.click();
		});
		await flushAsync();
		expect(window.document.body.querySelector('[data-pakki-dm-start-dialog="true"]')).not.toBeNull();

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});
});
