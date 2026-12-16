/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type * as Misskey from 'misskey-js';

const mocks = vi.hoisted(() => ({
	api: vi.fn(),
	replace: vi.fn(),
	cachedNote: null as Misskey.entities.Note | null,
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: (...args: unknown[]) => mocks.api(...args),
}));

vi.mock('@/router.js', () => ({
	useRouter: () => ({
		replace: mocks.replace,
		push: vi.fn(),
	}),
}));

vi.mock('@/page.js', () => ({
	definePage: vi.fn(),
}));

vi.mock('@/utility/please-login.js', () => ({
	pleaseLogin: vi.fn(),
}));

vi.mock('@/utility/timeline-cache.js', () => ({
	timelineCachePool: {
		findNoteById: () => mocks.cachedNote,
	},
}));

import { getCachedUserDetailed, setCachedUserDetailed } from '@/cache.js';
import UserIndex from '@/pages/user/index.vue';
import NotePage from '@/pages/note.vue';

function makeUser(username: string): Misskey.entities.UserDetailed {
	return {
		id: `u-${username}`,
		name: username,
		username,
		host: null,
		avatarUrl: null,
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		createdAt: '2026-01-01T00:00:00.000Z',
	} as unknown as Misskey.entities.UserDetailed;
}

function makeNote(id: string): Misskey.entities.Note {
	return {
		id,
		createdAt: '2026-01-01T00:00:00.000Z',
		userId: 'u1',
		user: makeUser('alice'),
		text: 'cached body',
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

describe('Classic detail pages error & redirect handling', () => {
	afterEach(() => {
		mocks.api.mockReset();
		mocks.replace.mockReset();
		mocks.cachedNote = null;
		cleanup();
	});

	test('user/index.vue does not redirect /@ch_ on 5xx errors or after unmount', async () => {
		mocks.api.mockRejectedValueOnce({ code: 'INTERNAL_ERROR', httpStatusCode: 500 });

		const rendered = render(UserIndex, {
			props: { acct: 'ch_news', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					MkError: { template: '<div data-testid="user-error">error</div>' },
					MkLoading: true,
				},
			},
		});

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();
		expect(mocks.api).toHaveBeenCalledTimes(1);
		expect(mocks.replace).not.toHaveBeenCalled();
		expect(rendered.getByTestId('user-error')).toBeTruthy();

		rendered.unmount();
		mocks.api.mockReset();

		let resolveChannel!: (v: unknown) => void;
		mocks.api
			.mockRejectedValueOnce({ code: 'NO_SUCH_USER', httpStatusCode: 404 })
			.mockImplementationOnce(() => new Promise(resolve => { resolveChannel = resolve; }));

		const second = render(UserIndex, {
			props: { acct: 'ch_news', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					MkError: true,
					MkLoading: true,
				},
			},
		});

		await Promise.resolve();
		await Promise.resolve();
		second.unmount();
		resolveChannel({ id: 'channel-123' });
		await Promise.resolve();
		await Promise.resolve();
		expect(mocks.replace).not.toHaveBeenCalled();
	});

	test('user/index.vue clears cached user and shows error on 404 NO_SUCH_USER', async () => {
		setCachedUserDetailed(makeUser('goneuser'));
		mocks.api.mockRejectedValueOnce({ code: 'NO_SUCH_USER', httpStatusCode: 404 });

		const rendered = render(UserIndex, {
			props: { acct: 'goneuser', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					XHome: { template: '<div data-testid="user-home">home</div>' },
					MkError: { template: '<div data-testid="user-error">error</div>' },
					MkLoading: true,
				},
			},
		});

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();

		expect(rendered.queryByTestId('user-home')).toBeNull();
		expect(rendered.getByTestId('user-error')).toBeTruthy();
		expect(getCachedUserDetailed('goneuser', null)).toBeNull();
	});

	test('note.vue clears cached note and shows error on NO_SUCH_NOTE', async () => {
		mocks.cachedNote = makeNote('deleted-note-1');
		mocks.api.mockRejectedValueOnce({ code: 'NO_SUCH_NOTE', id: '24fcbfc6-2e37-42b6-8388-c29b3861a08d' });

		const rendered = render(NotePage, {
			props: { noteId: 'deleted-note-1' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					MkNoteDetailed: { template: '<div data-testid="note-detail">detail</div>' },
					MkNotesTimeline: true,
					MkRemoteCaution: true,
					MkButton: true,
					MkClipPreview: true,
					MkError: { template: '<div data-testid="note-error">error</div>' },
					MkLoading: true,
				},
			},
		});

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();

		expect(rendered.queryByTestId('note-detail')).toBeNull();
		expect(rendered.getByTestId('note-error')).toBeTruthy();
	});
});
