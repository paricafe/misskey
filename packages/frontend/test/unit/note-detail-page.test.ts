/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import type * as Misskey from 'misskey-js';
import { getAppearNote } from '@/utility/get-appear-note.js';
import MkNoteSub from '@/components/MkNoteSub.vue';
import NotePage from '@/pages/note.vue';

const mocks = vi.hoisted(() => ({
	misskeyApi: vi.fn(),
	findNoteById: vi.fn(),
	pleaseLogin: vi.fn(),
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: mocks.misskeyApi,
}));

vi.mock('@/utility/timeline-cache.js', () => ({
	timelineCachePool: {
		findNoteById: mocks.findNoteById,
	},
}));

vi.mock('@/utility/please-login.js', () => ({
	pleaseLogin: mocks.pleaseLogin,
}));

vi.mock('@/server-context.js', () => ({
	serverContext: null,
	assertServerContext: () => false,
}));

vi.mock('@/i.js', () => ({
	$i: { id: 'me-1', token: 'tok', mutedWords: [] },
}));

vi.mock('@/composables/use-note-capture.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/composables/use-note-capture.js')>();
	return {
		...actual,
		mergeEditedNotePoll: (_prev: unknown, next: unknown) => next,
	};
});

vi.mock('@/components/MkNoteHeader.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkSubNoteContent.vue', () => ({ default: { props: ['note'], template: '<div>{{ note?.text }}</div>' } }));
vi.mock('@/components/MkCwButton.vue', () => ({ default: { template: '<button />' } }));
vi.mock('@/components/MkNotesTimeline.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkRemoteCaution.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkClipPreview.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkButton.vue', () => ({
	default: {
		emits: ['click'],
		template: '<button @click="$emit(\'click\')"><slot /></button>',
	},
}));
vi.mock('@/components/MkNoteDetailed.vue', () => ({
	default: {
		props: ['note', 'contextState', 'detailContext'],
		template: '<div data-testid="note-detailed" :data-state="contextState" :data-hidden="String(Boolean(note?.isHidden))">{{ note?.text }}</div>',
	},
}));

function makeNote(id: string, overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id,
		createdAt: '2026-12-24T00:00:00.000Z',
		userId: 'u1',
		user: {
			id: 'u1',
			username: 'alice',
			host: null,
			name: 'Alice',
			avatarUrl: null,
			avatarBlurhash: null,
			avatarDecorations: [],
			isBot: false,
			isCat: false,
			emojis: {},
			onlineStatus: 'online',
		},
		text: `text ${id}`,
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
		...overrides,
	} as unknown as Misskey.entities.Note;
}

describe('Classic note detail 1-RTT integration', () => {
	beforeEach(() => {
		mocks.misskeyApi.mockReset();
		mocks.findNoteById.mockReset();
		mocks.pleaseLogin.mockReset();
	});

	afterEach(() => {
		cleanup();
	});

	test('getAppearNote does not treat hidden quote-renote as pure renote', () => {
		const quoted = makeNote('quoted-target', { text: 'public quoted body' });
		const hiddenQuote = makeNote('hidden-quote', {
			text: null,
			cw: null,
			fileIds: [],
			renoteId: quoted.id,
			renote: quoted,
			isHidden: true,
		});
		expect(getAppearNote(hiddenQuote)?.id).toBe('hidden-quote');
	});

	test('note.vue uses a single notes/detail call and clears cache on normalized httpStatus 403', async () => {
		const cached = makeNote('n-1', { text: 'cached preview' });
		mocks.findNoteById.mockReturnValue(cached);
		let resolveDetail!: (value: unknown) => void;
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'notes/detail') {
				return new Promise(resolve => { resolveDetail = resolve; });
			}
			return Promise.resolve([]);
		});

		const result = render(NotePage, {
			props: { noteId: 'n-1' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot /></div>' },
					MkError: { template: '<div data-testid="note-error" />' },
					MkLoading: { template: '<div data-testid="note-loading" />' },
				},
			},
		});

		expect(result.getByTestId('note-detailed').textContent).toBe('cached preview');
		expect(result.getByTestId('note-detailed').getAttribute('data-state')).toBe('loading');

		resolveDetail({
			note: makeNote('n-1', { text: 'fresh detail' }),
			conversation: [],
			children: [],
			childrenPreviews: {},
			hasChildrenNoteIds: [],
			clips: [],
			state: null,
		});

		await waitFor(() => {
			expect(result.getByTestId('note-detailed').getAttribute('data-state')).toBe('ready');
			expect(result.getByTestId('note-detailed').textContent).toBe('fresh detail');
		});
		expect(mocks.misskeyApi.mock.calls.map(c => c[0])).toEqual(['notes/detail']);

		cleanup();
		mocks.misskeyApi.mockReset();
		mocks.findNoteById.mockReturnValue(cached);
		mocks.misskeyApi.mockRejectedValue({ code: 'HTTP_403', httpStatus: 403 });

		const forbidden = render(NotePage, {
			props: { noteId: 'n-1' },
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot /></div>' },
					MkError: { template: '<div data-testid="note-error" />' },
					MkLoading: { template: '<div data-testid="note-loading" />' },
				},
			},
		});
		await waitFor(() => {
			expect(forbidden.queryByTestId('note-error')).toBeTruthy();
		});
		expect(forbidden.queryByTestId('note-detailed')).toBeNull();
	});

	test('MkNoteSub skips auto-fetch for initialReplies and depth >= 5, and expands deferred replies on click', async () => {
		mocks.misskeyApi.mockResolvedValue([makeNote('depth-3')]);
		render(MkNoteSub, {
			props: { note: makeNote('leaf'), detail: true, depth: 1, initialReplies: [] },
			global: {
				directives: { 'user-preview': {} },
				stubs: { MkAvatar: true, MkA: { template: '<a><slot /></a>' }, MkUserName: true, Mfm: true, I18n: true },
			},
		});
		render(MkNoteSub, {
			props: { note: makeNote('deep-5'), detail: true, depth: 5 },
			global: {
				directives: { 'user-preview': {} },
				stubs: { MkAvatar: true, MkA: { template: '<a><slot /></a>' }, MkUserName: true, Mfm: true, I18n: true },
			},
		});
		const deferred = render(MkNoteSub, {
			props: { note: makeNote('depth-2-parent'), detail: true, depth: 2, deferAutoReplies: true },
			global: {
				directives: { 'user-preview': {} },
				stubs: { MkAvatar: true, MkA: { template: '<a><slot /></a>' }, MkUserName: true, Mfm: true, I18n: true },
			},
		});
		expect(mocks.misskeyApi).not.toHaveBeenCalled();

		await fireEvent.click(deferred.getByRole('button'));
		await waitFor(() => {
			expect(mocks.misskeyApi).toHaveBeenCalledWith('notes/children', { noteId: 'depth-2-parent', limit: 5 });
		});
	});

	test('mergeLiveNoteCapture preserves confirmed reaction baseline on shallow detail:false refs and refuses to resurrect hidden notes', async () => {
		const {
			mergeLiveNoteCapture,
			noteEvents,
			resetNoteReactionOutboxForTest,
			submitNoteReaction,
		} = await import('@/composables/use-note-capture.js');

		resetNoteReactionOutboxForTest();
		mocks.misskeyApi.mockResolvedValue(undefined);

		const fullNote = makeNote('baseline-n1', {
			myReaction: '👍',
			reactions: { '👍': 1 },
			reactionCount: 1,
			clippedCount: 0,
		});
		mergeLiveNoteCapture(fullNote);

		const shallowRef = makeNote('baseline-n1', {
			reactions: { '👍': 1 },
			reactionCount: 1,
		});
		delete (shallowRef as Record<string, unknown>).myReaction;
		delete (shallowRef as Record<string, unknown>).clippedCount;
		mergeLiveNoteCapture(shallowRef);

		const zeroReactionShallowRef = makeNote('baseline-n1', {
			reactions: {},
			reactionCount: 0,
		});
		delete (zeroReactionShallowRef as Record<string, unknown>).myReaction;
		delete (zeroReactionShallowRef as Record<string, unknown>).clippedCount;
		mergeLiveNoteCapture(zeroReactionShallowRef);

		await submitNoteReaction('baseline-n1', '👍', null);
		await waitFor(() => {
			expect(mocks.misskeyApi).toHaveBeenCalledWith(
				'notes/reactions/delete',
				expect.objectContaining({ noteId: 'baseline-n1' }),
				undefined,
				expect.any(AbortSignal),
				expect.anything(),
			);
		});

		const hiddenSub = render(MkNoteSub, {
			props: {
				note: makeNote('hidden-n2', {
					text: null,
					cw: null,
					isHidden: true,
					updatedAt: '2026-12-24T01:00:00.000Z',
				}),
				detail: false,
			},
			global: {
				directives: { 'user-preview': {} },
				stubs: { MkAvatar: true, MkA: { template: '<a><slot /></a>' }, MkUserName: true, Mfm: true, I18n: true },
			},
		});
		noteEvents.emit('updated:hidden-n2', {
			cw: null,
			text: 'leaked old edit',
			updatedAt: '2026-12-24T01:00:00.000Z',
		});
		await waitFor(() => {
			expect(hiddenSub.container.textContent).not.toContain('leaked old edit');
		});

		const authoritativeHidden = makeNote('hidden-n2', {
			text: null,
			cw: null,
			isHidden: true,
			updatedAt: '2026-12-24T01:00:00.000Z',
		});
		const mergedHidden = mergeLiveNoteCapture(authoritativeHidden);
		expect(mergedHidden.text).toBeNull();
		expect(mergedHidden.isHidden).toBe(true);
	});
});
