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

	test('note.vue surfaces sync error banner over cached note on 5xx without cascading requests and recovers on retry', async () => {
		const cached = makeNote('cached-502-note');
		(cached as Misskey.entities.Note & { clippedCount?: number }).clippedCount = 2;
		mocks.cachedNote = cached;
		mocks.api.mockRejectedValueOnce({ code: 'PROXY_GATEWAY_ERROR', httpStatus: 502 });

		const rendered = render(NotePage, {
			props: { noteId: 'cached-502-note' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					MkNoteDetailed: {
						props: ['contextState', 'note'],
						template: '<div data-testid="note-detail" :data-context-state="contextState">{{ note.text }}</div>',
					},
					MkNotesTimeline: true,
					MkRemoteCaution: true,
					MkClipPreview: true,
					MkError: { template: '<div data-testid="note-error">error</div>' },
					MkLoading: true,
				},
			},
		});

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();

		expect(mocks.api).toHaveBeenCalledTimes(1);
		expect(mocks.api).toHaveBeenCalledWith('notes/detail', { noteId: 'cached-502-note' });
		const banner = rendered.getByTestId('mk-sync-error-banner');
		expect(banner.getAttribute('role')).toBe('alert');
		expect(banner.getAttribute('data-sync-error')).toBe('server');
		expect(rendered.getByTestId('note-detail').getAttribute('data-context-state')).toBe('error');
		expect(rendered.getByTestId('note-detail').textContent).toContain('cached body');
		expect(rendered.queryByTestId('note-error')).toBeNull();

		const freshNote = { ...cached, text: 'fresh server body' };
		mocks.api.mockResolvedValueOnce({
			note: freshNote,
			conversation: [],
			children: [],
			childrenPreviews: {},
			hasChildrenNoteIds: [],
			clips: [],
		});

		const retryButton = banner.querySelector('button');
		expect(retryButton).toBeTruthy();
		retryButton!.click();

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();

		expect(rendered.queryByTestId('mk-sync-error-banner')).toBeNull();
		expect(rendered.getByTestId('note-detail').getAttribute('data-context-state')).toBe('ready');
		expect(rendered.getByTestId('note-detail').textContent).toContain('fresh server body');
	});

	test('user/index.vue surfaces sync error banner over cached user on 5xx, clears on retry, and honors normalized httpStatus 404', async () => {
		setCachedUserDetailed(makeUser('cachedalice'));
		mocks.api.mockRejectedValueOnce({ code: 'INTERNAL_ERROR', httpStatus: 503 });

		const rendered = render(UserIndex, {
			props: { acct: 'cachedalice', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					XHome: {
						props: ['user'],
						template: '<div data-testid="user-home">{{ user.name }}</div>',
					},
					MkError: { template: '<div data-testid="user-error">error</div>' },
					MkLoading: true,
				},
			},
		});

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();

		const banner = rendered.getByTestId('mk-sync-error-banner');
		expect(banner.getAttribute('role')).toBe('alert');
		expect(banner.getAttribute('data-sync-error')).toBe('server');
		expect(rendered.getByTestId('user-home').textContent).toContain('cachedalice');

		const updatedUser = { ...makeUser('cachedalice'), name: 'Alice Fresh' };
		mocks.api.mockResolvedValueOnce({
			user: updatedUser,
			notes: [],
			mediaNotes: null,
		});

		const retryButton = banner.querySelector('button');
		expect(retryButton).toBeTruthy();
		retryButton!.click();

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();

		expect(rendered.queryByTestId('mk-sync-error-banner')).toBeNull();
		expect(rendered.getByTestId('user-home').textContent).toContain('Alice Fresh');

		rendered.unmount();
		mocks.api.mockReset();
		setCachedUserDetailed(makeUser('gone404'));
		mocks.api.mockRejectedValueOnce({ code: 'HTTP_404', httpStatus: 404 });

		const second = render(UserIndex, {
			props: { acct: 'gone404', page: 'home' },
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

		expect(second.queryByTestId('user-home')).toBeNull();
		expect(second.queryByTestId('mk-sync-error-banner')).toBeNull();
		expect(second.getByTestId('user-error')).toBeTruthy();
		expect(getCachedUserDetailed('gone404', null)).toBeNull();
	});

	test('note.vue and user/index.vue do not resurrect restricted cached data on retry 5xx after 403 or 404', async () => {
		mocks.cachedNote = makeNote('forbidden-retry-note');
		mocks.api
			.mockRejectedValueOnce({ code: 'HTTP_403', httpStatus: 403 })
			.mockRejectedValueOnce({ code: 'PROXY_GATEWAY_ERROR', httpStatus: 502 });

		const noteView = render(NotePage, {
			props: { noteId: 'forbidden-retry-note' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					MkNoteDetailed: { template: '<div data-testid="note-detail">detail</div>' },
					MkNotesTimeline: true,
					MkRemoteCaution: true,
					MkButton: true,
					MkClipPreview: true,
					MkError: {
						emits: ['retry'],
						template: '<button data-testid="note-error-retry" @click="$emit(\'retry\')">retry</button>',
					},
					MkLoading: true,
				},
			},
		});

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();
		expect(noteView.queryByTestId('note-detail')).toBeNull();

		noteView.getByTestId('note-error-retry').click();
		await Promise.resolve();
		await Promise.resolve();
		await nextTick();
		expect(noteView.queryByTestId('note-detail')).toBeNull();
		expect(noteView.getByTestId('note-error-retry')).toBeTruthy();
		noteView.unmount();

		mocks.api.mockReset();
		setCachedUserDetailed(makeUser('blockedretry'));
		mocks.api
			.mockRejectedValueOnce({ code: 'HTTP_403', httpStatus: 403 })
			.mockRejectedValueOnce({ code: 'PROXY_GATEWAY_ERROR', httpStatus: 502 });

		const userView = render(UserIndex, {
			props: { acct: 'blockedretry', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					XHome: { template: '<div data-testid="user-home">home</div>' },
					MkError: {
						emits: ['retry'],
						template: '<button data-testid="user-error-retry" @click="$emit(\'retry\')">retry</button>',
					},
					MkLoading: true,
				},
			},
		});

		await Promise.resolve();
		await Promise.resolve();
		await nextTick();
		expect(userView.queryByTestId('user-home')).toBeNull();

		setCachedUserDetailed(makeUser('blockedretry'));
		userView.getByTestId('user-error-retry').click();
		await Promise.resolve();
		await Promise.resolve();
		await nextTick();
		expect(userView.queryByTestId('user-home')).toBeNull();
		expect(userView.getByTestId('user-error-retry')).toBeTruthy();
	});
});
