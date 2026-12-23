/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import type * as Misskey from 'misskey-js';
import MkPostForm from '@/components/MkPostForm.vue';
import MkNoteEditHistoryDialog from '@/components/MkNoteEditHistoryDialog.vue';
import { noteEvents } from '@/composables/use-note-capture.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { incNotesCount } from '@/i.js';
import { claimAchievement } from '@/utility/achievements.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { serializeEditorDom } from '@/utility/post-form-emoji-editor.js';

const { me } = vi.hoisted(() => ({ me: { id: 'author', username: 'author', host: null, avatarUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', policies: { scheduledNoteLimit: 10 }, isSilenced: false } }));
vi.mock('@/i.js', () => ({ $i: me, iAmModerator: false, iAmAdmin: false, ensureSignin: () => me, notesCount: 2, incNotesCount: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));
vi.mock('@/os.js', () => ({ popup: vi.fn(), popupMenu: vi.fn(), confirm: vi.fn(), alert: vi.fn() }));
vi.mock('@/accounts.js', () => ({ getAccounts: vi.fn(), getAccountMenu: vi.fn() }));
vi.mock('@/utility/autocomplete.js', () => ({ Autocomplete: class { detach() {} } }));
vi.mock('@/utility/drive.js', () => ({ chooseDriveFile: vi.fn() }));
vi.mock('@/utility/achievements.js', () => ({ claimAchievement: vi.fn() }));
vi.mock('@/utility/emoji-picker.js', () => ({ emojiPicker: {} }));
vi.mock('@/utility/mfm-function-picker.js', () => ({ mfmFunctionPicker: {} }));
vi.mock('@/plugin.js', () => ({ getPluginHandlers: () => [], waitPluginsReady: () => Promise.resolve() }));
vi.mock('@/events.js', () => ({ globalEvents: { emit: vi.fn() } }));
vi.mock('@/composables/use-note-capture.js', () => ({ noteEvents: { emit: vi.fn() } }));
vi.mock('@/instance.js', () => ({ instance: { maxNoteTextLength: 3000 } }));
vi.mock('@/store.js', async () => {
	const { ref } = await import('vue');
	return { store: { s: { showPreview: false }, r: { tips: ref({ postForm: true }) }, model: () => ref(''), set: vi.fn() } };
});
vi.mock('@/composables/use-uploader.js', async () => {
	const { ref } = await import('vue');
	return { useUploader: () => ({ items: ref([]), uploading: ref(false), readyForUpload: ref(true), allItemsUploaded: ref(true), events: { on: vi.fn() }, dispose: vi.fn(), abortAll: vi.fn(), reset: vi.fn() }) };
});
vi.mock('@/components/MkNotePreview.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkNoteSimple.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkPollEditor.vue', () => ({
	default: {
		props: ['modelValue'],
		emits: ['update:modelValue', 'destroyed'],
		template: `
			<div v-if="modelValue" data-testid="mock-poll-editor">
				<button
					data-testid="mock-poll-edit-choices"
					@click="$emit('update:modelValue', { ...modelValue, choices: ['Revised A', 'Revised B', 'Revised C'], multiple: true })"
				>Edit poll</button>
			</div>
		`,
	},
}));
vi.mock('@/components/MkUploaderItems.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkPostFormAttaches.vue', () => ({
	default: {
		props: ['modelValue', 'deferPersistence'],
		template: `
			<div v-if="modelValue.length">
				<button data-testid="remove-file" @click="$emit('detach', modelValue[0].id)">Remove</button>
				<button data-testid="toggle-sensitive" @click="$emit('changeSensitive', modelValue[0], !modelValue[0].isSensitive)">Sensitive</button>
				<button data-testid="edit-caption" @click="$emit('changeComment', modelValue[0], 'Deferred alt')">Caption</button>
			</div>
		`,
	},
}));

function note(extra: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return { id: 'note', userId: me.id, user: me, text: 'Original text', cw: null, visibility: 'public', localOnly: false, files: [], ...extra } as Misskey.entities.Note;
}

function readPostFormText(el: HTMLElement): string {
	if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
		return el.value;
	}
	return serializeEditorDom(el);
}

async function setPostFormText(el: HTMLElement, value: string): Promise<void> {
	if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
		await fireEvent.update(el, value);
		return;
	}
	el.textContent = value;
	await fireEvent.input(el);
}

async function form(initialNote: Misskey.entities.Note, updateMode = true) {
	const result = render(MkPostForm, {
		props: { initialNote, updateMode, autofocus: false },
		global: {
			stubs: {
				MkAcct: true,
			},
			directives: { clickAnime: {}, tooltip: {} },
		},
	});
	await waitFor(() => expect(readPostFormText(result.getByTestId('post-form-text'))).toBe(initialNote.text ?? ''));
	return result;
}

describe('post form editing', () => {
	beforeEach(() => {
		vi.mocked(misskeyApi).mockReset();
		vi.mocked(misskeyApi).mockImplementation((endpoint) => Promise.resolve(endpoint === 'users/show'
			? [{ id: 'recipient', username: 'recipient', host: null }]
			: { updatedNote: note() }) as never);
	});
	afterEach(cleanup);

	test('allows unidirectional visibility narrowing in edit mode while locking followers-only visibility and federation', async () => {
		const editedPublic = await form(note({ visibility: 'public' }));
		expect(editedPublic.container.querySelector('.ti-world')?.closest('button')?.disabled).toBe(false);
		expect(editedPublic.container.querySelector('.ti-rocket')?.closest('button')?.disabled).toBe(true);
		editedPublic.unmount();

		const editedFollowers = await form(note({ visibility: 'followers' }));
		expect(editedFollowers.container.querySelector('.ti-lock')?.closest('button')?.disabled).toBe(true);
		expect(editedFollowers.container.querySelector('.ti-rocket')?.closest('button')?.disabled).toBe(true);
		editedFollowers.unmount();

		const created = await form(note(), false);
		for (const icon of ['ti-world', 'ti-rocket']) expect(created.container.querySelector(`.${icon}`)?.closest('button')?.disabled).toBe(false);
	});

	test('locks the recipient controls of a direct note', async () => {
		const result = await form(note({ visibility: 'specified', visibleUserIds: ['recipient'] }));
		await waitFor(() => expect(result.container.querySelector('.ti-plus')?.closest('button')?.disabled).toBe(true));
		const remove = result.container.querySelector('.ti-x')?.closest('button');
		const buttons = Array.from(result.container.querySelectorAll('button')).filter(button => button.querySelector('.ti-x') && button !== remove);
		expect(buttons.some(button => button.disabled)).toBe(true);
	});

	test('submits an explicit empty attachment list and only editable properties', async () => {
		const result = await form(note({ files: [{ id: 'file' } as Misskey.entities.DriveFile] }));
		await fireEvent.click(result.getByTestId('remove-file'));
		await setPostFormText(result.getByTestId('post-form-text'), 'Edited text');
		await fireEvent.click(result.getByTestId('post-form-submit'));
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledWith('notes/update', { noteId: 'note', text: 'Edited text', cw: null, fileIds: [] }, undefined));
	});

	test('submits a CW edit for a poll-only note', async () => {
		const result = await form(note({ text: null, cw: 'Old warning', poll: { choices: [{ text: 'A', votes: 0, isVoted: false }, { text: 'B', votes: 0, isVoted: false }], multiple: false, expiresAt: null } }));
		await fireEvent.update(result.getByPlaceholderText(i18n.ts.annotation), 'New warning');
		await fireEvent.click(result.getByTestId('post-form-submit'));
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledWith('notes/update', { noteId: 'note', text: null, cw: 'New warning', fileIds: [] }, undefined));
	});

	test('disables poll/hashtag controls and skips new-note side effects in edit mode', async () => {
		vi.mocked(incNotesCount).mockClear();
		vi.mocked(claimAchievement).mockClear();
		const result = await form(note());
		for (const icon of ['ti-chart-arrows', 'ti-hash']) {
			expect(result.container.querySelector(`.${icon}`)?.closest('button')?.disabled).toBe(true);
		}
		await setPostFormText(result.getByTestId('post-form-text'), 'I love Misskey');
		await fireEvent.click(result.getByTestId('post-form-submit'));
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledWith('notes/update', { noteId: 'note', text: 'I love Misskey', cw: null, fileIds: [] }, undefined));
		expect(incNotesCount).not.toHaveBeenCalled();
		expect(claimAchievement).not.toHaveBeenCalled();
	});

	test('debounces local draft writes, flushes on unmount, and cancels pending save after posting', async () => {
		vi.useFakeTimers();
		window.localStorage.clear();
		const setItemSpy = vi.spyOn(miLocalStorage, 'setItem');
		vi.mocked(misskeyApi).mockResolvedValue({ createdNote: note({ text: 'final' }) } as never);
		try {
			const result = render(MkPostForm, {
				props: { autofocus: false },
				global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
			});
			await nextTick();
			await nextTick();
			const editor = result.getByTestId('post-form-text');
			setItemSpy.mockClear();

			await setPostFormText(editor, 'a');
			await setPostFormText(editor, 'ab');
			await setPostFormText(editor, 'abc');
			expect(setItemSpy).not.toHaveBeenCalled();

			await vi.advanceTimersByTimeAsync(300);
			const draftWrites = setItemSpy.mock.calls.filter(([key]) => key === 'drafts');
			expect(draftWrites).toHaveLength(1);
			expect(JSON.parse(window.localStorage.getItem('drafts')!)['note:author'].data.text).toBe('abc');

			setItemSpy.mockClear();
			await setPostFormText(editor, 'abcd');
			expect(setItemSpy).not.toHaveBeenCalled();
			result.unmount();
			expect(JSON.parse(window.localStorage.getItem('drafts')!)['note:author'].data.text).toBe('abcd');

			const result2 = render(MkPostForm, {
				props: { autofocus: false },
				global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
			});
			await nextTick();
			await nextTick();
			const editor2 = result2.getByTestId('post-form-text');
			await setPostFormText(editor2, 'to-be-posted');
			await fireEvent.click(result2.getByTestId('post-form-submit'));
			await nextTick();
			await nextTick();
			await vi.advanceTimersByTimeAsync(500);
			result2.unmount();
			expect(JSON.parse(window.localStorage.getItem('drafts') ?? '{}')['note:author']).toBeUndefined();
		} finally {
			setItemSpy.mockRestore();
			vi.useRealTimers();
			window.localStorage.clear();
		}
	});

	test('reuses Idempotency-Key across manual retries of an uncertain post and rotates on edit or after success', async () => {
		let attempt = 0;
		vi.mocked(misskeyApi).mockImplementation(async (endpoint) => {
			if (endpoint !== 'notes/create') return {} as never;
			attempt += 1;
			if (attempt === 1 || attempt === 3) {
				throw Object.assign(new Error('Request timed out'), { id: 'timeout' });
			}
			return { createdNote: note({ id: `n-${attempt}`, text: 'posted' }) } as never;
		});

		const result = render(MkPostForm, {
			props: { autofocus: false },
			global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
		});
		await nextTick();
		const editor = result.getByTestId('post-form-text');
		const submit = result.getByTestId('post-form-submit');

		await setPostFormText(editor, 'subway post');
		await fireEvent.click(submit);
		await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));

		await fireEvent.click(submit);
		await waitFor(() => {
			expect(misskeyApi).toHaveBeenCalledTimes(2);
			expect(readPostFormText(editor)).toBe('');
			expect(editor.getAttribute('contenteditable')).toBe('true');
		});

		await setPostFormText(editor, 'subway post');
		await fireEvent.click(submit);
		await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));

		await setPostFormText(editor, 'subway post edited');
		await fireEvent.click(submit);
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledTimes(4));

		const keys = vi.mocked(misskeyApi).mock.calls.map((call) => (call[4] as { idempotencyKey?: string } | undefined)?.idempotencyKey);
		expect(keys[0]).toEqual(expect.any(String));
		expect(keys[1]).toBe(keys[0]);
		expect(keys[2]).toEqual(expect.any(String));
		expect(keys[2]).not.toBe(keys[0]);
		expect(keys[3]).toEqual(expect.any(String));
		expect(keys[3]).not.toBe(keys[2]);
	});

	test('clones initialNote files without mutating the source card on cancel and submits deferred fileSensitives and fileComments atomically', async () => {
		const originalFiles = [{ id: 'file-1', name: 'pic.png', isSensitive: false, comment: 'Old alt' } as Misskey.entities.DriveFile];
		const sourceNote = note({ files: originalFiles });

		const cancelled = await form(sourceNote);
		await fireEvent.click(cancelled.getByTestId('toggle-sensitive'));
		await fireEvent.click(cancelled.getByTestId('edit-caption'));
		cancelled.unmount();

		expect(sourceNote.files).toHaveLength(1);
		expect(sourceNote.files?.[0]?.isSensitive).toBe(false);
		expect(sourceNote.files?.[0]?.comment).toBe('Old alt');
		expect(misskeyApi).not.toHaveBeenCalledWith('drive/files/update', expect.anything(), expect.anything());

		const saved = await form(sourceNote);
		vi.mocked(noteEvents.emit).mockClear();
		vi.mocked(misskeyApi).mockResolvedValueOnce({ updatedNote: { ...sourceNote, updatedAt: null } } as never);
		await fireEvent.click(saved.getByTestId('toggle-sensitive'));
		await fireEvent.click(saved.getByTestId('edit-caption'));
		await fireEvent.click(saved.getByTestId('post-form-submit'));
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledWith('notes/update', {
			noteId: 'note',
			text: 'Original text',
			cw: null,
			fileIds: ['file-1'],
			fileComments: [{ fileId: 'file-1', comment: 'Deferred alt' }],
			fileSensitives: [{ fileId: 'file-1', isSensitive: true }],
		}, undefined));
		expect(noteEvents.emit).not.toHaveBeenCalled();
	});

	test('requires non-empty body when editing a text-only quote note and hides quote removal in edit mode', async () => {
		const quoted = note({ id: 'quoted', text: 'Quoted target' });
		const quoteNote = note({ text: 'My quote comment', renoteId: quoted.id, renote: quoted });
		const result = render(MkPostForm, {
			props: { initialNote: quoteNote, renote: quoted, updateMode: true, autofocus: false },
			global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
		});
		await waitFor(() => expect(readPostFormText(result.getByTestId('post-form-text'))).toBe('My quote comment'));

		expect(result.container.querySelector('.ti-quote')?.parentElement?.querySelector('button')).toBeNull();
		const submit = result.getByTestId('post-form-submit') as HTMLButtonElement;
		expect(submit.textContent).toContain(i18n.ts.save);
		expect(submit.disabled).toBe(false);

		await setPostFormText(result.getByTestId('post-form-text'), '   ');
		expect(submit.disabled).toBe(true);
	});

	test('fetches notes/show with withHistory=true and renders current and prior revisions in MkNoteEditHistoryDialog', async () => {
		const edited = note({
			id: 'note-hist-1',
			text: 'Latest version',
			updatedAt: '2026-04-02T00:00:00.000Z',
			history: [
				{
					createdAt: '2026-04-01T00:00:00.000Z',
					text: 'Original revision',
					cw: 'Old CW',
				},
			],
		});
		vi.mocked(misskeyApi).mockImplementation(async (endpoint, params) => {
			if (endpoint === 'notes/show') {
				expect(params).toEqual({ noteId: 'note-hist-1', withHistory: true });
				return edited as never;
			}
			return {} as never;
		});

		const dialog = render(MkNoteEditHistoryDialog, {
			props: { note: edited },
			global: {
				stubs: {
					MkModalWindow: {
						emits: ['click', 'close', 'closed', 'esc'],
						methods: { close() {} },
						template: '<div><slot name="header"/><slot/></div>',
					},
					MkMediaList: true,
					MkLoading: true,
					MkError: true,
					MkCwButton: {
						props: ['modelValue'],
						template: '<button data-testid="history-cw-toggle" @click="$emit(\'update:modelValue\', !modelValue)">CW</button>',
					},
					MkTime: { props: ['time'], template: '<span>{{ time }}</span>' },
					Mfm: { props: ['text'], template: '<span>{{ text }}</span>' },
				},
			},
		});

		await waitFor(() => expect(dialog.getAllByTestId('note-edit-history-item')).toHaveLength(2));
		const items = dialog.getAllByTestId('note-edit-history-item');
		expect(items[0]?.textContent).toContain('Latest version');
		expect(items[0]?.textContent).toContain(i18n.ts.currentVersion);
		expect(items[1]?.textContent).toContain('Old CW');
		expect(items[1]?.textContent).not.toContain('Original revision');
		await fireEvent.click(dialog.getByTestId('history-cw-toggle'));
		expect(items[1]?.textContent).toContain('Original revision');
	});

	test('renders MkPollEditor for existing poll notes in edit mode, confirms vote reset when votes exist, and sends poll to notes/update', async () => {
		vi.mocked(os.confirm).mockResolvedValue({ canceled: false } as never);
		const pollNote = note({
			id: 'poll-edit-1',
			text: 'Poll body',
			localOnly: true,
			poll: {
				multiple: false,
				expiresAt: '2027-06-01T10:30:45.123Z',
				choices: [
					{ text: 'Old A', votes: 3, isVoted: true },
					{ text: 'Old B', votes: 1, isVoted: false },
				],
			},
		});
		const result = await form(pollNote);
		expect(result.queryByTestId('mock-poll-editor')).not.toBeNull();
		expect(result.container.querySelector('.ti-chart-arrows')?.closest('button')?.disabled).toBe(true);

		await fireEvent.click(result.getByTestId('mock-poll-edit-choices'));
		await fireEvent.click(result.getByTestId('post-form-submit'));

		await waitFor(() => expect(os.confirm).toHaveBeenCalledWith({
			type: 'warning',
			text: i18n.ts.editPollResetVotesConfirmWarn,
		}));
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledWith('notes/update', {
			noteId: 'poll-edit-1',
			text: 'Poll body',
			cw: null,
			fileIds: [],
			poll: {
				choices: ['Revised A', 'Revised B', 'Revised C'],
				multiple: true,
				expiresAt: new Date('2027-06-01T10:30:45.123Z').getTime(),
			},
		}, undefined));
	});
});
