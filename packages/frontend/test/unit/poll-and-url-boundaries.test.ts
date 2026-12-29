/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { ref } from 'vue';
import { DI } from '@/di.js';

const mocks = vi.hoisted(() => ({
	api: vi.fn(),
	confirm: vi.fn(),
	toast: vi.fn(),
	contextMenu: vi.fn(),
	pageWindow: vi.fn(),
	pushByPath: vi.fn(),
	resolve: vi.fn(),
	pleaseLogin: vi.fn(),
	emitNoteEvent: vi.fn(),
	emitGlobalEvent: vi.fn(),
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: (...args: unknown[]) => mocks.api(...args),
}));

vi.mock('@/os.js', () => ({
	confirm: (...args: unknown[]) => mocks.confirm(...args),
	toast: (...args: unknown[]) => mocks.toast(...args),
	contextMenu: (...args: unknown[]) => mocks.contextMenu(...args),
	pageWindow: (...args: unknown[]) => mocks.pageWindow(...args),
	popup: vi.fn(),
}));

vi.mock('@/utility/please-login.js', () => ({
	pleaseLogin: (...args: unknown[]) => mocks.pleaseLogin(...args),
}));

vi.mock('@/composables/use-note-capture.js', () => ({
	noteEvents: {
		emit: (...args: unknown[]) => mocks.emitNoteEvent(...args),
	},
}));

vi.mock('@/events.js', () => ({
	globalEvents: {
		emit: (...args: unknown[]) => mocks.emitGlobalEvent(...args),
	},
}));

vi.mock('@/router.js', () => ({
	useRouter: () => ({
		pushByPath: mocks.pushByPath,
		resolve: mocks.resolve,
		currentRoute: ref({ path: '/', name: 'index' }),
	}),
}));

vi.mock('@/utility/url-preview.js', () => ({
	isEnabledUrlPreview: ref(false),
}));

import MkPoll from '@/components/MkPoll.vue';
import MkA from '@/components/global/MkA.vue';
import MkUrl from '@/components/global/MkUrl.vue';

describe('Classic MkPoll, MkA, and MkUrl boundary fixes', () => {
	afterEach(() => {
		cleanup();
		vi.clearAllMocks();
	});

	test('MkPoll converges cleanly on ALREADY_VOTED by showing results, toasting, and syncing fresh note', async () => {
		mocks.pleaseLogin.mockResolvedValueOnce(true);
		mocks.confirm.mockResolvedValueOnce({ canceled: false });
		mocks.api
			.mockRejectedValueOnce({ code: 'ALREADY_VOTED', id: '0963fc77-efac-419b-9424-b391608dc6d8' })
			.mockResolvedValueOnce({
				id: 'n1',
				createdAt: '2026-12-29T00:00:00.000Z',
				updatedAt: '2026-12-29T00:01:00.000Z',
				cw: null,
				text: 'poll',
				visibility: 'public',
				tags: [],
				emojis: {},
				fileIds: [],
				files: [],
				poll: {
					multiple: false,
					expiresAt: null,
					choices: [
						{ text: 'A', votes: 3, isVoted: true },
						{ text: 'B', votes: 1, isVoted: false },
					],
				},
			});

		const wrapper = render(MkPoll, {
			props: {
				noteId: 'n1',
				multiple: false,
				expiresAt: null,
				choices: [
					{ text: 'A', votes: 2, isVoted: false },
					{ text: 'B', votes: 1, isVoted: false },
				],
			},
			global: {
				stubs: {
					Mfm: { props: ['text'], template: '<span>{{ text }}</span>' },
				},
				provide: {
					[DI.notePollResults as symbol]: new Map(),
				},
			},
		});

		await fireEvent.click(wrapper.getByText('A'));
		await vi.waitFor(() => {
			expect(mocks.toast).toHaveBeenCalledTimes(1);
			expect(mocks.api).toHaveBeenCalledWith('notes/show', { noteId: 'n1' }, undefined, undefined, { silent: true });
			expect(mocks.emitNoteEvent).toHaveBeenCalledWith('updated:n1', expect.objectContaining({
				poll: expect.objectContaining({
					choices: [
						{ text: 'A', votes: 3, isVoted: true },
						{ text: 'B', votes: 1, isVoted: false },
					],
				}),
			}));
			expect(mocks.emitGlobalEvent).toHaveBeenCalledWith('noteUpdated', expect.objectContaining({ id: 'n1' }));
		});
	});

	test('MkA and MkUrl handle malformed URLs without throwing Invalid URL', async () => {
		const mkaBad = render(MkA, {
			props: { to: 'https://[invalid' },
			slots: { default: 'Broken link' },
		});
		const anchor = mkaBad.getByText('Broken link');
		expect(anchor.getAttribute('href')).toBeNull();
		await fireEvent.click(anchor);
		expect(mocks.pushByPath).not.toHaveBeenCalled();

		const mkUrlBad = render(MkUrl, {
			props: { url: 'https://[invalid' },
		});
		expect(mkUrlBad.container.textContent).toContain('https://[invalid');
		expect(mkUrlBad.container.querySelector('a')).toBeNull();
	});
});
