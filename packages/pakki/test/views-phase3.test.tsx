/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createPakkiAppStores } from '../src/App.js';
import { PakkiStoresProvider } from '../src/core/context.js';
import { writeJson } from '../src/core/storage.js';
import { ExploreView } from '../src/views/ExploreView.js';
import { NoteDetailView } from '../src/views/NoteDetailView.js';
import { NotificationsView } from '../src/views/NotificationsView.js';
import { ProfileView } from '../src/views/ProfileView.js';
import { SearchView } from '../src/views/SearchView.js';
import { TagView } from '../src/views/TagView.js';

const ALICE_USER = {
	id: 'u-alice',
	name: 'Alice',
	username: 'alice',
	host: null,
	avatarUrl: '/avatar/alice',
	avatarBlurhash: null,
	avatarDecorations: [],
	isBot: false,
	isCat: false,
	emojis: {},
	onlineStatus: 'online' as const,
	bannerUrl: null,
	description: 'Hello profile #misskey',
	fields: [{ name: 'Site', value: 'https://example.com' }],
	followersCount: 12,
	followingCount: 5,
	notesCount: 33,
	isFollowing: false,
	isFollowed: true,
	hasPendingFollowRequestFromYou: false,
	isLocked: false,
	pinnedNotes: [],
	pinnedNoteIds: [],
	pinnedPage: {
		id: 'page-pinned',
		createdAt: '2026-12-01T00:00:00.000Z',
		updatedAt: '2026-12-01T00:00:00.000Z',
		userId: 'u-alice',
		user: null,
		name: 'welcome',
		title: 'Welcome Page',
		summary: 'Pinned sample page',
		font: 'serif',
		hideTitleWhenPinned: false,
		alignCenter: false,
		eyeCatchingImage: null,
		eyeCatchingImageId: null,
		variables: [],
		script: '',
		content: [],
		attachedFiles: [],
		likedCount: 4,
		isLiked: false,
	},
	pinnedPageId: 'page-pinned',
	memo: 'old memo',
	policies: { canEditNote: true, chatAvailability: 'available' },
	unreadNotificationsCount: 1,
};

const NOTE_1 = {
	id: 'n-1',
	createdAt: '2026-12-03T10:00:00.000Z',
	text: 'Focal detail note #pakki',
	cw: null,
	userId: ALICE_USER.id,
	user: ALICE_USER,
	replyId: null,
	reply: null,
	renoteId: null,
	renote: null,
	visibility: 'public' as const,
	localOnly: false,
	reactionAcceptance: null,
	renoteCount: 0,
	repliesCount: 1,
	reactionCount: 2,
	reactions: { '👍': 2 },
	reactionEmojis: {},
	emojis: {},
	fileIds: [],
	files: [],
	tags: ['pakki'],
	visibleUserIds: [],
	mentions: [],
};

afterEach(() => {
	window.localStorage.clear();
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

async function flush() {
	await act(async () => {
		await new Promise((r) => window.setTimeout(r, 15));
	});
}

describe('pakki Phase 3 views', () => {
	test('renders NoteDetailView, ProfileView, ExploreView, SearchView, TagView, and NotificationsView', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		writeJson('account', { ...ALICE_USER, id: 'u-me', username: 'meuser', token: 'tok-test' });

		const fetchMock = vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
			const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

			if (url.endsWith('/api/notes/show')) return respond(NOTE_1);
			if (url.endsWith('/api/notes/conversation')) return respond([]);
			if (url.endsWith('/api/notes/children')) return respond([{ ...NOTE_1, id: 'n-reply', text: 'Reply post', replyId: 'n-1' }]);
			if (url.endsWith('/api/users/show')) return respond(ALICE_USER);
			if (url.endsWith('/api/users/notes')) return respond([NOTE_1]);
			if (url.endsWith('/api/users/pages')) return respond([ALICE_USER.pinnedPage]);
			if (url.endsWith('/api/following/create')) return respond(ALICE_USER);
			if (url.endsWith('/api/notes/featured') || url.endsWith('/api/notes/search') || url.endsWith('/api/notes/search-by-tag')) return respond([NOTE_1]);
			if (url.endsWith('/api/hashtags/list')) return respond([{ tag: 'pakki', mentionedUsersCount: 9 }]);
			if (url.endsWith('/api/users/recommendation') || url.endsWith('/api/users/search')) return respond([ALICE_USER]);
			if (url.endsWith('/api/i/notifications')) {
				return respond([{
					id: 'notif-1',
					createdAt: '2026-12-03T11:00:00.000Z',
					type: 'reaction',
					user: ALICE_USER,
					userId: ALICE_USER.id,
					reaction: '❤️',
					note: NOTE_1,
				}]);
			}
			if (url.endsWith('/api/notifications/mark-all-as-read')) return respond({});
			return respond({});
		});

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({ initialPath: '/', autoBootSession: false });

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<NoteDetailView noteId="n-1" />
				</PakkiStoresProvider>,
			);
		});
		await flush();
		expect(container.querySelector('[data-pakki-note-detail="true"]')).not.toBeNull();
		expect(container.textContent).toContain('Focal detail note');
		expect(container.textContent).toContain('Reply post');

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<ProfileView acct="alice" />
				</PakkiStoresProvider>,
			);
		});
		await flush();
		expect(container.querySelector('[data-pakki-profile-view="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-pinned-page="true"]')).not.toBeNull();
		const followBtn = container.querySelector<HTMLButtonElement>('[data-pakki-profile-follow="true"]');
		await act(async () => {
			followBtn!.click();
		});
		await flush();
		expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/following/create'))).toBe(true);

		const pagesTab = container.querySelector<HTMLButtonElement>('[data-pakki-profile-tab="pages"]');
		await act(async () => {
			pagesTab!.click();
		});
		await flush();
		expect(container.querySelector('[data-pakki-profile-page-item="welcome"]')).not.toBeNull();

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<ExploreView />
					<SearchView />
					<TagView tag="pakki" kind="tags" />
					<NotificationsView />
				</PakkiStoresProvider>,
			);
		});
		await flush();
		expect(container.querySelector('[data-pakki-explore-view="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-search-view="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-tag-view="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-notifications-view="true"]')).not.toBeNull();

		const markReadBtn = container.querySelector<HTMLButtonElement>('[data-pakki-notif-mark-read="true"]');
		await act(async () => {
			markReadBtn!.click();
		});
		await flush();
		expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/notifications/mark-all-as-read'))).toBe(true);

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});
});
