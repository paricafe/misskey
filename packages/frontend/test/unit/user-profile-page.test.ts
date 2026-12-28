/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { defineComponent, h, nextTick, onMounted, ref } from 'vue';
import type * as Misskey from 'misskey-js';

const mocks = vi.hoisted(() => ({
	api: vi.fn(),
	replace: vi.fn(),
	homeChunkGate: null as null | (() => Promise<void>),
}));

vi.mock('@/pages/user/home.vue', async () => {
	if (mocks.homeChunkGate) {
		await mocks.homeChunkGate();
	}
	return { default: { template: '<div data-testid="mock-home" />' } };
});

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

import {
	clearCachedUsersForTest,
	deleteCachedUserDetailed,
	getCachedUserLite,
	ingestClassicUsersFromPayload,
	setCachedUserDetailed,
} from '@/cache.js';
import UserIndex from '@/pages/user/index.vue';
import UserTimeline from '@/pages/user/index.timeline.vue';
import UserFiles from '@/pages/user/index.files.vue';

function makeUserLite(username: string): Misskey.entities.UserLite {
	return {
		id: `u-${username}`,
		name: `${username} Display`,
		username,
		host: null,
		avatarUrl: 'https://example.com/a.png',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
	} as unknown as Misskey.entities.UserLite;
}

function makeUserDetailed(username: string): Misskey.entities.UserDetailed {
	return {
		...makeUserLite(username),
		createdAt: '2026-01-01T00:00:00.000Z',
		pinnedNotes: [],
		fields: [],
		roles: [],
		verifiedLinks: [],
		notesCount: 1,
		followingCount: 0,
		followersCount: 0,
	} as unknown as Misskey.entities.UserDetailed;
}

function makeNote(id: string, user: Misskey.entities.UserLite): Misskey.entities.Note {
	return {
		id,
		createdAt: '2026-01-01T00:00:00.000Z',
		userId: user.id,
		user,
		text: `note ${id}`,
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

describe('Classic user profile 1-RTT load-before-render behavior', () => {
	afterEach(() => {
		clearCachedUsersForTest();
		mocks.api.mockReset();
		mocks.replace.mockReset();
		mocks.homeChunkGate = null;
		cleanup();
	});

	test('ingests UserLite from note payloads, shows loading until users/detail and home chunk settle without preview jump, and hydrates timeline/files without duplicate requests', async () => {
		const aliceLite = makeUserLite('alice');
		const aliceDetailed = makeUserDetailed('alice');
		const note = makeNote('n-1', aliceLite);
		const mediaNote = makeNote('n-media-1', aliceLite);

		ingestClassicUsersFromPayload([note]);
		expect(getCachedUserLite('alice', null)?.id).toBe('u-alice');

		const deferred = Promise.withResolvers<{
			user: Misskey.entities.UserDetailed;
			notes: Misskey.entities.Note[];
			mediaNotes: Misskey.entities.Note[] | null;
			featuredNotes: Misskey.entities.Note[] | null;
		}>();
		const homeChunkDeferred = Promise.withResolvers<void>();
		mocks.homeChunkGate = () => homeChunkDeferred.promise;
		mocks.api.mockReturnValueOnce(deferred.promise);

		const originalInnerWidth = window.innerWidth;
		Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
		try {
			const HomeStub = defineComponent({
				props: ['user', 'initialSeed', 'onConsumeNotesSeed', 'onConsumeMediaNotesSeed'],
				setup(props) {
					return () => h('div', { 'data-testid': 'user-home' }, [
						h(UserTimeline, { user: props.user, consumeInitialNotes: props.onConsumeNotesSeed }),
						h(UserFiles, { user: props.user, consumeInitialNotes: props.onConsumeMediaNotesSeed }),
					]);
				},
			});
			const TimelineStub = defineComponent({
				props: ['paginator'],
				setup(props) {
					onMounted(() => {
						void props.paginator.init();
					});
					return () => h('div', { 'data-testid': 'timeline-count' }, String(props.paginator.items.value.length));
				},
			});
			const rendered = render(UserIndex, {
				props: { acct: 'alice', page: 'home' },
				global: {
					stubs: {
						PageWithHeader: { props: ['tabs'], template: '<div data-testid="page-header" :data-tabs-count="tabs?.length ?? 0"><slot/></div>' },
						MkAvatar: { props: ['user'], template: '<img :data-avatar="user.username" />' },
						MkUserName: { props: ['user'], template: '<span data-testid="preview-name">{{ user.name }}</span>' },
						MkAcct: { props: ['user'], template: '<span data-testid="preview-acct">@{{ user.username }}</span>' },
						MkLoading: { template: '<div data-testid="loading">loading</div>' },
						MkError: true,
						MkStickyContainer: { template: '<div><slot name="header"/><slot/></div>' },
						MkTab: true,
						MkNotesTimeline: TimelineStub,
						MkContainer: { template: '<div><slot/></div>' },
						MkButton: true,
						MkNoteMediaGrid: { props: ['note'], template: '<div data-testid="media-item">{{ note.id }}</div>' },
						XHome: HomeStub,
					},
				},
			});

			await nextTick();
			expect(rendered.getByTestId('page-header').getAttribute('data-tabs-count')).toBe('0');
			expect(rendered.getByTestId('loading')).toBeTruthy();
			expect(rendered.queryByTestId('preview-name')).toBeNull();
			expect(rendered.queryByTestId('preview-acct')).toBeNull();
			expect(rendered.container.querySelector('[data-avatar]')).toBeNull();
			expect(rendered.queryByTestId('user-home')).toBeNull();
			expect(mocks.api).toHaveBeenCalledTimes(1);
			expect(mocks.api).toHaveBeenCalledWith('users/detail', {
				username: 'alice',
				host: null,
				notesLimit: 10,
				filesLimit: 10,
			});

			deferred.resolve({
				user: aliceDetailed,
				notes: [note],
				mediaNotes: [mediaNote],
				featuredNotes: null,
			});
			await Promise.resolve();
			await Promise.resolve();
			await nextTick();
			expect(rendered.getByTestId('page-header').getAttribute('data-tabs-count')).toBe('0');
			expect(rendered.getByTestId('loading')).toBeTruthy();
			expect(rendered.queryByTestId('user-home')).toBeNull();

			homeChunkDeferred.resolve();
			await vi.waitFor(() => {
				expect(rendered.getByTestId('user-home')).toBeTruthy();
			});
			await vi.waitFor(() => {
				expect(rendered.getByTestId('timeline-count').textContent).toBe('1');
				expect(rendered.getByTestId('media-item').textContent).toBe('n-media-1');
			});
			expect(Number(rendered.getByTestId('page-header').getAttribute('data-tabs-count'))).toBeGreaterThan(0);
			expect(mocks.api).toHaveBeenCalledTimes(1);
		} finally {
			Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true });
		}
	});

	test.each(['seed', 'fetch'])('mounts only the first eight file previews in order without trimming the %s records', async source => {
		const user = makeUserDetailed('alice');
		const notes = [3, 6, 1].map((count, i) => {
			const note = makeNote(String(i), user);
			note.fileIds = Array.from({ length: count }, (_, j) => `${i}-${j}`);
			note.files = note.fileIds.map(id => ({ id, type: 'image/jpeg' } as Misskey.entities.DriveFile));
			return note;
		});
		notes.unshift({ ...notes[0], id: 'hidden', files: undefined, fileIds: undefined });
		notes[2].fileIds = undefined;
		mocks.api.mockResolvedValueOnce(notes);
		const rendered = render(UserFiles, {
			props: { user, consumeInitialNotes: () => source === 'seed' ? notes : null },
			global: {
				stubs: {
					MkContainer: { template: '<div><slot/></div>' },
					MkLoading: true,
					MkButton: { template: '<button><slot/></button>' },
					MkA: { template: '<a><slot/></a>' },
					MkDriveFileThumbnail: { props: ['file'], template: '<img :alt="file.id"/>' },
				},
			},
		});
		await vi.waitFor(() => {
			expect(rendered.getAllByRole('img', { hidden: true }).map(image => image.getAttribute('alt'))).toEqual([
				'0-0', '0-1', '0-2', '1-0', '1-1', '1-2', '1-3', '1-4',
			]);
		});
		expect(mocks.api).toHaveBeenCalledTimes(source === 'seed' ? 0 : 1);
		expect(notes.map(note => note.files?.length)).toEqual([undefined, 3, 6, 1]);
		rendered.getByRole('button').click();
		expect(rendered.emitted('showMore')).toHaveLength(1);
	});

	test('deleteCachedUserDetailed also clears UserLite cache entry', () => {
		const bob = makeUserDetailed('bob');
		setCachedUserDetailed(bob);
		expect(getCachedUserLite('bob', null)?.id).toBe('u-bob');
		deleteCachedUserDetailed('bob', null);
		expect(getCachedUserLite('bob', null)).toBeNull();
	});

	test('UserIndex preserves initialSeed reference only for matching user', async () => {
		const alice = makeUserDetailed('alice');
		const note = makeNote('n-alice', alice);
		const seenUsers = ref<string[]>([]);
		mocks.api.mockResolvedValueOnce({
			user: alice,
			notes: [note],
			mediaNotes: [],
			featuredNotes: null,
		});
		const HomeStub = defineComponent({
			props: ['user'],
			setup(props) {
				seenUsers.value.push(props.user.id);
				return () => h('div', { 'data-testid': 'home-user' }, props.user.id);
			},
		});
		const rendered = render(UserIndex, {
			props: { acct: 'alice', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					MkAvatar: true,
					MkUserName: true,
					MkAcct: true,
					MkLoading: true,
					MkError: true,
					XHome: HomeStub,
				},
			},
		});
		await vi.waitFor(() => {
			expect(rendered.getByTestId('home-user').textContent).toBe('u-alice');
		});
		expect(seenUsers.value).toEqual(['u-alice']);
	});

	test('cached UserDetailed skips seed feed limits and consumed seeds are not reused on remount', async () => {
		const alice = makeUserDetailed('alice');
		setCachedUserDetailed(alice);
		mocks.api.mockResolvedValueOnce({
			user: alice,
			notes: [],
			mediaNotes: null,
			featuredNotes: null,
		});
		const HomeStub = defineComponent({
			props: ['user', 'onConsumeNotesSeed'],
			setup(props) {
				const consumed = props.onConsumeNotesSeed?.(props.user.id) ?? null;
				return () => h('div', { 'data-testid': 'consumed' }, String(consumed?.length ?? 'none'));
			},
		});
		render(UserIndex, {
			props: { acct: 'alice', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					MkAvatar: true,
					MkUserName: true,
					MkAcct: true,
					MkLoading: true,
					MkError: true,
					XHome: HomeStub,
				},
			},
		});
		await Promise.resolve();
		await Promise.resolve();
		await nextTick();
		expect(mocks.api).toHaveBeenCalledWith('users/detail', {
			username: 'alice',
			host: null,
			notesLimit: 0,
			filesLimit: 0,
		});
		cleanup();

		clearCachedUsersForTest();
		mocks.api.mockReset();
		const note = makeNote('n-once', alice);
		mocks.api.mockResolvedValueOnce({
			user: alice,
			notes: [note],
			mediaNotes: null,
			featuredNotes: null,
		});
		const results: Array<number | null> = [];
		const ConsumerHome = defineComponent({
			props: ['user', 'onConsumeNotesSeed'],
			setup(props) {
				const got = props.onConsumeNotesSeed?.(props.user.id) ?? null;
				results.push(got ? got.length : null);
				return () => h('div', { 'data-testid': 'home-once' }, String(got?.length ?? 'none'));
			},
		});
		render(UserIndex, {
			props: { acct: 'alice', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: {
						props: ['tab'],
						template: '<div><button data-testid="toggle-files" @click="$emit(\'update:tab\', tab === \'home\' ? \'files\' : \'home\')">toggle</button><slot/></div>',
					},
					MkAvatar: true,
					MkUserName: true,
					MkAcct: true,
					MkLoading: true,
					MkError: true,
					XHome: ConsumerHome,
					XFiles: { template: '<div data-testid="files-tab">files</div>' },
				},
			},
		});
		await vi.waitFor(() => {
			expect(document.querySelector('[data-testid="home-once"]')).not.toBeNull();
		});
		const toggleBtn = document.querySelector('[data-testid="toggle-files"]') as HTMLButtonElement;
		toggleBtn.click();
		await nextTick();
		toggleBtn.click();
		await nextTick();
		expect(results).toEqual([1, null]);
		cleanup();

		clearCachedUsersForTest();
		mocks.api.mockReset();
		let triggerRefresh: (() => Promise<void>) | undefined;
		let consumeFn: ((userId: string) => Misskey.entities.Note[] | null) | undefined;
		mocks.api
			.mockResolvedValueOnce({ user: alice, notes: [note], mediaNotes: null, featuredNotes: null })
			.mockResolvedValueOnce(alice);
		render(UserIndex, {
			props: { acct: 'alice', page: 'home' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					MkAvatar: true,
					MkUserName: true,
					MkAcct: true,
					MkLoading: true,
					MkError: true,
					XHome: defineComponent({
						props: ['refreshUser', 'onConsumeNotesSeed'],
						setup(props) {
							triggerRefresh = props.refreshUser;
							consumeFn = props.onConsumeNotesSeed;
							return () => h('div');
						},
					}),
				},
			},
		});
		await vi.waitFor(() => {
			expect(triggerRefresh).toBeTypeOf('function');
		});
		await triggerRefresh?.();
		expect(consumeFn?.(alice.id)).toBeNull();
	});
});
