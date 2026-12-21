/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import type * as Misskey from 'misskey-js';
import MkPostForm from '@/components/MkPostForm.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { incNotesCount } from '@/i.js';
import { claimAchievement } from '@/utility/achievements.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { serializeEditorDom } from '@/utility/post-form-emoji-editor.js';

const { me } = vi.hoisted(() => ({ me: { id: 'author', username: 'author', host: null, avatarUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', policies: { scheduledNoteLimit: 10 }, isSilenced: false } }));
vi.mock('@/i.js', () => ({ $i: me, ensureSignin: () => me, notesCount: 2, incNotesCount: vi.fn() }));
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
vi.mock('@/components/MkPollEditor.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkUploaderItems.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkPostFormAttaches.vue', () => ({ default: { props: ['modelValue'], template: '<button v-if="modelValue.length" data-testid="remove-file" @click="$emit(\'detach\', modelValue[0].id)">Remove</button>' } }));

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

	test('locks visibility and federation in edit mode while creation keeps them available', async () => {
		const edited = await form(note());
		for (const icon of ['ti-world', 'ti-rocket']) expect(edited.container.querySelector(`.${icon}`)?.closest('button')?.disabled).toBe(true);
		edited.unmount();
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
});
