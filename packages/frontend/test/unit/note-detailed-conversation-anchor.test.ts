/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/vue';
import { ref } from 'vue';
import type * as Misskey from 'misskey-js';
import MkNoteDetailedBody from '@/components/MkNoteDetailed.body.vue';

const mocks = vi.hoisted(() => ({
	misskeyApi: vi.fn(),
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: mocks.misskeyApi,
}));

vi.mock('@/composables/use-note.js', () => ({
	useNote: (props: { note: Misskey.entities.Note }) => ({
		note: props.note,
		appearNote: props.note,
		$appearNote: {
			reactions: {},
			reactionEmojis: {},
			myReaction: null,
			repliesCount: 0,
			renoteCount: 0,
			reactionCount: 0,
			pollChoices: [],
		},
		hideByPlugin: ref(false),
		isRenote: false,
		showContent: ref(true),
		isDeleted: ref(false),
		translating: ref(false),
		translation: ref(null),
		muted: ref(false),
		canRenote: true,
		canTranslate: false,
		isMyRenote: false,
		parsed: null,
		urls: [],
		showTicker: false,
		renote: vi.fn(),
		reply: vi.fn(),
		react: vi.fn(),
		reactViaMfmEmoji: vi.fn(),
		toggleReact: vi.fn(),
		onContextmenu: vi.fn(),
		showMenu: vi.fn(),
		clip: vi.fn(),
		showRenoteMenu: vi.fn(),
		translate: vi.fn(),
		blur: vi.fn(),
	}),
}));

vi.mock('@/components/MkNoteSub.vue', () => ({
	default: {
		props: ['note'],
		template: '<div data-testid="note-sub">{{ note?.id }}</div>',
	},
}));

vi.mock('@/components/MkNoteSimple.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkReactionsViewer.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkMediaList.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkCwButton.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkPoll.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkUrlPreview.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkInstanceTicker.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkUserCardMini.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkPagination.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkReactionIcon.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkButton.vue', () => ({
	default: {
		emits: ['click'],
		template: '<button data-testid="load-conversation" @click="$emit(\'click\')"><slot /></button>',
	},
}));

function makeNote(id: string, overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id,
		createdAt: '2026-12-19T00:00:00.000Z',
		userId: 'user-1',
		user: {
			id: 'user-1',
			username: 'alice',
			host: null,
			name: 'Alice',
			isBot: false,
			badgeRoles: [],
		},
		text: `note ${id}`,
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactions: {},
		reactionEmojis: {},
		emojis: {},
		files: [],
		replyId: null,
		renoteId: null,
		...overrides,
	} as unknown as Misskey.entities.Note;
}

function makeNestedReply(): Misskey.entities.Note {
	const parent = makeNote('parent', { replyId: 'ancestor-4' });
	return makeNote('current', { replyId: parent.id, reply: parent });
}

function rect(top: number, height: number, width = 600): DOMRect {
	return {
		x: 0,
		y: top,
		top,
		left: 0,
		width,
		height,
		right: width,
		bottom: top + height,
		toJSON: () => ({}),
	} as DOMRect;
}

function renderDetailed(note: Misskey.entities.Note, container?: HTMLElement) {
	return render(MkNoteDetailedBody, {
		props: { note },
		container,
		global: {
			directives: {
				hotkey: {},
				'user-preview': {},
				tooltip: {},
			},
			stubs: {
				MkAvatar: true,
				MkA: { template: '<a><slot /></a>' },
				MkUserName: true,
				MkAcct: true,
				MkTime: true,
				Mfm: true,
				I18n: { template: '<span><slot /></span>' },
				MkLoading: true,
			},
		},
	});
}

describe('MkNoteDetailed.body conversation scroll anchoring', () => {
	let scrollContainer: HTMLDivElement | null = null;

	beforeEach(() => {
		mocks.misskeyApi.mockReset();
	});

	afterEach(() => {
		cleanup();
		scrollContainer?.remove();
		scrollContainer = null;
		vi.restoreAllMocks();
	});

	test('compensates scroll container scrollTop when ancestors push the main note down', async () => {
		let resolveConversation!: (notes: Misskey.entities.Note[]) => void;
		const conversationPromise = new Promise<Misskey.entities.Note[]>(resolve => {
			resolveConversation = resolve;
		});
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'notes/conversation') return conversationPromise;
			return Promise.resolve([]);
		});

		scrollContainer = document.createElement('div');
		scrollContainer.style.overflowY = 'auto';
		scrollContainer.scrollTop = 0;
		vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(rect(0, 700));
		document.body.appendChild(scrollContainer);

		const result = renderDetailed(makeNestedReply(), scrollContainer);
		const article = result.container.querySelector('article')!;
		vi.spyOn(article, 'getBoundingClientRect').mockImplementation(() => {
			const insertedCount = result.container.querySelectorAll('[data-testid="note-sub"]').length - 1;
			return rect(120 + insertedCount * 71, 200);
		});

		resolveConversation([
			makeNote('ancestor-4'),
			makeNote('ancestor-3'),
			makeNote('ancestor-2'),
			makeNote('ancestor-1'),
		]);

		await waitFor(() => {
			const renderedIds = Array.from(result.container.querySelectorAll('[data-testid="note-sub"]')).map(el => el.textContent);
			expect(renderedIds).toEqual(['ancestor-1', 'ancestor-2', 'ancestor-3', 'ancestor-4', 'parent']);
		});
		expect(scrollContainer.scrollTop).toBe(284);
	});

	test('does not double-scroll when browser scroll anchoring already keeps the main note steady', async () => {
		let resolveConversation!: (notes: Misskey.entities.Note[]) => void;
		const conversationPromise = new Promise<Misskey.entities.Note[]>(resolve => {
			resolveConversation = resolve;
		});
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'notes/conversation') return conversationPromise;
			return Promise.resolve([]);
		});

		scrollContainer = document.createElement('div');
		scrollContainer.style.overflowY = 'auto';
		scrollContainer.scrollTop = 100;
		vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(rect(0, 700));
		document.body.appendChild(scrollContainer);

		const result = renderDetailed(makeNestedReply(), scrollContainer);
		const article = result.container.querySelector('article')!;
		vi.spyOn(article, 'getBoundingClientRect').mockReturnValue(rect(120, 200));

		resolveConversation([makeNote('ancestor-2'), makeNote('ancestor-1')]);

		await waitFor(() => {
			expect(result.container.querySelectorAll('[data-testid="note-sub"]')).toHaveLength(3);
		});
		expect(scrollContainer.scrollTop).toBe(100);
	});

	test('skips scroll compensation when the main note is below the visible container viewport', async () => {
		let resolveConversation!: (notes: Misskey.entities.Note[]) => void;
		const conversationPromise = new Promise<Misskey.entities.Note[]>(resolve => {
			resolveConversation = resolve;
		});
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'notes/conversation') return conversationPromise;
			return Promise.resolve([]);
		});

		scrollContainer = document.createElement('div');
		scrollContainer.style.overflowY = 'auto';
		scrollContainer.scrollTop = 0;
		vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(rect(0, 700));
		document.body.appendChild(scrollContainer);

		const result = renderDetailed(makeNestedReply(), scrollContainer);
		const article = result.container.querySelector('article')!;
		vi.spyOn(article, 'getBoundingClientRect').mockImplementation(() => {
			const insertedCount = result.container.querySelectorAll('[data-testid="note-sub"]').length - 1;
			return rect(900 + insertedCount * 71, 200);
		});

		resolveConversation([makeNote('ancestor-2'), makeNote('ancestor-1')]);

		await waitFor(() => {
			expect(result.container.querySelectorAll('[data-testid="note-sub"]')).toHaveLength(3);
		});
		expect(scrollContainer.scrollTop).toBe(0);
	});

	test('uses window.scrollBy with instant behavior when there is no inner scroll container', async () => {
		let resolveConversation!: (notes: Misskey.entities.Note[]) => void;
		const conversationPromise = new Promise<Misskey.entities.Note[]>(resolve => {
			resolveConversation = resolve;
		});
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'notes/conversation') return conversationPromise;
			return Promise.resolve([]);
		});

		const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
		const result = renderDetailed(makeNestedReply());
		const article = result.container.querySelector('article')!;
		vi.spyOn(article, 'getBoundingClientRect').mockImplementation(() => {
			const insertedCount = result.container.querySelectorAll('[data-testid="note-sub"]').length - 1;
			return rect(100 + insertedCount * 80, 200);
		});

		resolveConversation([makeNote('ancestor-2'), makeNote('ancestor-1')]);

		await waitFor(() => {
			expect(result.container.querySelectorAll('[data-testid="note-sub"]')).toHaveLength(3);
		});
		expect(scrollBySpy).toHaveBeenCalledWith({ top: 160, behavior: 'instant' });
	});

	test('restores the manual retry button when loading conversation fails', async () => {
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'notes/conversation') return Promise.reject(new Error('network'));
			return Promise.resolve([]);
		});

		const result = renderDetailed(makeNestedReply());

		await waitFor(() => {
			expect(result.queryByTestId('load-conversation')).toBeTruthy();
		});
	});

	test('ignores late conversation responses after unmount', async () => {
		let resolveConversation!: (notes: Misskey.entities.Note[]) => void;
		const conversationPromise = new Promise<Misskey.entities.Note[]>(resolve => {
			resolveConversation = resolve;
		});
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'notes/conversation') return conversationPromise;
			return Promise.resolve([]);
		});

		const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
		const result = renderDetailed(makeNestedReply());
		result.unmount();

		resolveConversation([makeNote('ancestor-1')]);
		await Promise.resolve();
		await Promise.resolve();

		expect(scrollBySpy).not.toHaveBeenCalled();
	});
});
