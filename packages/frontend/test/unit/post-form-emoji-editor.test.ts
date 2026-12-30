/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick, ref } from 'vue';
import type * as Misskey from 'misskey-js';
import {
	EditorHistory,
	buildEditorFragment,
	consumeClosingEmojiTail,
	domMatchesTokens,
	getDomSelectionOffsets,
	getEmojiEditOffset,
	isInlineTokenExpanded,
	resolveDomPositionFromOffset,
	serializeEditorDom,
	tokenizePostFormText,
} from '@/utility/post-form-emoji-editor.js';
import MkPostFormEmojiEditor from '@/components/MkPostFormEmojiEditor.vue';
import MkPostForm from '@/components/MkPostForm.vue';
import { customEmojis } from '@/custom-emojis.js';
import { prefer } from '@/preferences.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { Autocomplete } from '@/utility/autocomplete.js';

const { me, emojiPickerShowMock, popupMock, selectUserMock } = vi.hoisted(() => ({
	me: {
		id: 'author',
		username: 'author',
		host: null,
		avatarUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
		policies: { scheduledNoteLimit: 10 },
		isSilenced: false,
	},
	emojiPickerShowMock: vi.fn(),
	popupMock: vi.fn((_comp: unknown, _props: unknown, _events?: { done?: (res: { type: 'emoji'; value: string }) => void }) => ({ dispose: vi.fn() })),
	selectUserMock: vi.fn(),
}));

vi.mock('@/i.js', () => ({ $i: me, ensureSignin: () => me, notesCount: 2, incNotesCount: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));
vi.mock('@/os.js', () => ({ popup: popupMock, popupMenu: vi.fn(), confirm: vi.fn(), selectUser: selectUserMock }));
vi.mock('@/accounts.js', () => ({ getAccounts: vi.fn(), getAccountMenu: vi.fn() }));
vi.mock('@/utility/drive.js', () => ({ chooseDriveFile: vi.fn() }));
vi.mock('@/utility/achievements.js', () => ({ claimAchievement: vi.fn() }));
vi.mock('@/utility/emoji-picker.js', () => ({ emojiPicker: { show: emojiPickerShowMock } }));
vi.mock('@/utility/mfm-function-picker.js', () => ({ mfmFunctionPicker: vi.fn() }));
vi.mock('@/plugin.js', () => ({ getPluginHandlers: () => [], waitPluginsReady: () => Promise.resolve() }));
vi.mock('@/events.js', () => ({ globalEvents: { emit: vi.fn() } }));
vi.mock('@/composables/use-note-capture.js', () => ({ noteEvents: { emit: vi.fn() } }));
vi.mock('@/instance.js', () => ({ instance: { maxNoteTextLength: 3000, mediaProxy: 'https://proxy.example' } }));
vi.mock('@/store.js', async () => {
	const { ref: vueRef } = await import('vue');
	return {
		store: {
			s: { showPreview: false, recentlyUsedEmojis: [], additionalUnicodeEmojiIndexes: {} },
			r: { tips: vueRef({ postForm: true }) },
			model: () => vueRef(''),
			set: vi.fn(),
		},
	};
});
vi.mock('@/composables/use-uploader.js', async () => {
	const { ref: vueRef } = await import('vue');
	return {
		useUploader: () => ({
			items: vueRef([]),
			uploading: vueRef(false),
			readyForUpload: vueRef(true),
			allItemsUploaded: vueRef(true),
			events: { on: vi.fn() },
			dispose: vi.fn(),
			abortAll: vi.fn(),
			reset: vi.fn(),
		}),
	};
});
vi.mock('@/components/MkNotePreview.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkNoteSimple.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkPollEditor.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkUploaderItems.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/MkPostFormAttaches.vue', () => ({ default: { template: '<div />' } }));

const sampleEmojis: Misskey.entities.EmojiSimple[] = [
	{ name: 'blobcat', aliases: ['cat'], category: null, url: '/emoji/blobcat.webp' },
	{ name: 'party_parrot', aliases: ['party'], category: null, url: '/emoji/party_parrot.webp' },
];

describe('post-form-emoji-editor utilities', () => {
	const known = new Set(['cat', 'dog', 'CAT_1+2-3']);
	const hasEmoji = (name: string) => known.has(name);

	test('tokenizes valid custom emojis and respects MFM boundaries and excluded regions', () => {
		expect(tokenizePostFormText('你好:cat:世界', hasEmoji)).toEqual([
			{ type: 'text', value: '你好', start: 0, end: 2 },
			{ type: 'emoji', name: 'cat', raw: ':cat:', start: 2, end: 7 },
			{ type: 'text', value: '世界', start: 7, end: 9 },
		]);

		expect(tokenizePostFormText(':cat::dog:', hasEmoji)).toEqual([
			{ type: 'emoji', name: 'cat', raw: ':cat:', start: 0, end: 5 },
			{ type: 'emoji', name: 'dog', raw: ':dog:', start: 5, end: 10 },
		]);

		expect(tokenizePostFormText(':unknown:cat:', hasEmoji)).toEqual([
			{ type: 'text', value: ':unknown', start: 0, end: 8 },
			{ type: 'emoji', name: 'cat', raw: ':cat:', start: 8, end: 13 },
		]);

		expect(tokenizePostFormText('::cat:', hasEmoji)).toEqual([
			{ type: 'text', value: ':', start: 0, end: 1 },
			{ type: 'emoji', name: 'cat', raw: ':cat:', start: 1, end: 6 },
		]);

		expect(tokenizePostFormText(':cat:a', hasEmoji)).toEqual([
			{ type: 'text', value: ':cat:a', start: 0, end: 6 },
		]);

		expect(tokenizePostFormText('a:cat:', hasEmoji)).toEqual([
			{ type: 'text', value: 'a', start: 0, end: 1 },
			{ type: 'emoji', name: 'cat', raw: ':cat:', start: 1, end: 6 },
		]);

		expect(tokenizePostFormText('`:cat:` <plain>:cat:</plain> https://example.com/:cat:/1', hasEmoji)).toEqual([
			{ type: 'text', value: '`:cat:` <plain>:cat:</plain> https://example.com/:cat:/1', start: 0, end: 56 },
		]);

		expect(tokenizePostFormText('```\n:cat:\n```\n:dog:', hasEmoji)).toEqual([
			{ type: 'text', value: '```\n:cat:\n```\n', start: 0, end: 14 },
			{ type: 'emoji', name: 'dog', raw: ':dog:', start: 14, end: 19 },
		]);
	});

	test('builds canonical DOM, round-trips serialization, and resolves caret offsets accurately', () => {
		const root = document.createElement('div');
		const resolveUrl = (name: string) => known.has(name) ? `/emoji/${name}.webp` : null;

		const cases = ['', 'hello', 'a\nb', 'a\n', '\n', ':cat:', ':cat::dog:', 'hi :cat:\n:dog:\n'];
		for (const sample of cases) {
			const tokens = tokenizePostFormText(sample, hasEmoji);
			const frag = buildEditorFragment(document, tokens, resolveUrl);
			root.replaceChildren(frag);
			expect(serializeEditorDom(root)).toBe(sample);
			expect(domMatchesTokens(root, tokens, resolveUrl)).toBe(true);
		}

		const trailingTokens = tokenizePostFormText('a\n', hasEmoji);
		root.replaceChildren(buildEditorFragment(document, trailingTokens, resolveUrl));
		expect(root.childNodes).toHaveLength(3);
		expect((root.lastChild as HTMLElement).dataset.sentinel).toBe('true');
		expect(resolveDomPositionFromOffset(root, 2)).toEqual({ node: root, offset: 2 });

		root.innerHTML = '<br>';
		expect(serializeEditorDom(root)).toBe('');

		root.innerHTML = '<div>hello</div><div><br></div><div>world</div>';
		expect(serializeEditorDom(root)).toBe('hello\n\nworld');
	});

	test('maps DOM selection ranges across text, emojis, and line breaks', () => {
		const root = document.createElement('div');
		document.body.appendChild(root);
		try {
			const tokens = tokenizePostFormText('hi :cat:\nend', hasEmoji);
			root.replaceChildren(buildEditorFragment(document, tokens, name => `/emoji/${name}.webp`));

			const startPos = resolveDomPositionFromOffset(root, 3);
			const endPos = resolveDomPositionFromOffset(root, 12);
			const range = document.createRange();
			range.setStart(startPos.node, startPos.offset);
			range.setEnd(endPos.node, endPos.offset);
			const selection = window.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(range);

			expect(getDomSelectionOffsets(root, selection)).toEqual({ start: 3, end: 12 });
		} finally {
			root.remove();
		}
	});

	test('manages undo and redo history without coalescing deletions over recent typing', () => {
		const history = new EditorHistory({ text: '', start: 0, end: 0 }, { coalesceMs: 400 });
		history.push({ text: 'a', start: 1, end: 1 }, { coalesce: true, now: 100 });
		history.push({ text: 'ab', start: 2, end: 2 }, { coalesce: true, now: 200 });
		history.push({ text: 'ab :cat: ', start: 9, end: 9 }, { coalesce: false, now: 250 });

		expect(history.undo()).toEqual({ text: 'ab', start: 2, end: 2 });
		expect(history.undo()).toEqual({ text: '', start: 0, end: 0 });
		expect(history.undo()).toBeNull();
		expect(history.redo()).toEqual({ text: 'ab', start: 2, end: 2 });
		expect(history.redo()).toEqual({ text: 'ab :cat: ', start: 9, end: 9 });
		expect(history.redo()).toBeNull();

		const deleteHistory = new EditorHistory({ text: '', start: 0, end: 0 }, { coalesceMs: 400 });
		let typed = '';
		for (const ch of 'abcdef') {
			typed += ch;
			deleteHistory.push({ text: typed, start: typed.length, end: typed.length }, { coalesce: true, now: 1000 + 50 * typed.length });
		}
		deleteHistory.push({ text: '', start: 0, end: 0 }, { coalesce: true, now: 1400 });
		expect(deleteHistory.undo()).toEqual({ text: 'abcdef', start: 6, end: 6 });

		const backspaceHistory = new EditorHistory({ text: '', start: 0, end: 0 }, { coalesceMs: 400 });
		backspaceHistory.push({ text: 'a', start: 1, end: 1 }, { coalesce: true, now: 1000 });
		backspaceHistory.push({ text: 'ab', start: 2, end: 2 }, { coalesce: true, now: 1100 });
		backspaceHistory.push({ text: 'a', start: 1, end: 1 }, { coalesce: true, now: 1200 });
		expect(backspaceHistory.undo()).toEqual({ text: 'ab', start: 2, end: 2 });

		const selectAllAfterBackspace = new EditorHistory({ text: 'abc', start: 3, end: 3 }, { coalesceMs: 400 });
		selectAllAfterBackspace.push({ text: 'ab', start: 2, end: 2 }, { coalesce: true, now: 1000 });
		selectAllAfterBackspace.push({ text: '', start: 0, end: 0 }, { coalesce: true, now: 1200 });
		expect(selectAllAfterBackspace.undo()).toEqual({ text: 'ab', start: 2, end: 2 });
		expect(selectAllAfterBackspace.undo()).toEqual({ text: 'abc', start: 3, end: 3 });
	});

	test('evaluates inline token expansion boundaries, edit offsets, and closing emoji tail consumption', () => {
		const token = { start: 0, end: 5 };
		expect(isInlineTokenExpanded(token, null)).toBe(false);
		expect(isInlineTokenExpanded(token, { start: 0, end: 0 })).toBe(false);
		expect(isInlineTokenExpanded(token, { start: 1, end: 1 })).toBe(true);
		expect(isInlineTokenExpanded(token, { start: 4, end: 4 })).toBe(true);
		expect(isInlineTokenExpanded(token, { start: 5, end: 5 })).toBe(false);
		expect(isInlineTokenExpanded(token, { start: 2, end: 8 })).toBe(true);
		expect(isInlineTokenExpanded(token, { start: 0, end: 10 })).toBe(false);

		const secondToken = { start: 5, end: 10 };
		expect(isInlineTokenExpanded(token, { start: 4, end: 4 })).toBe(true);
		expect(isInlineTokenExpanded(secondToken, { start: 4, end: 4 })).toBe(false);
		expect(isInlineTokenExpanded(token, { start: 5, end: 5 })).toBe(false);
		expect(isInlineTokenExpanded(secondToken, { start: 5, end: 5 })).toBe(false);

		expect(getEmojiEditOffset(':cat:')).toBe(4);
		expect(getEmojiEditOffset(':x:')).toBe(2);

		expect(consumeClosingEmojiTail('')).toBe('');
		expect(consumeClosingEmojiTail(':')).toBe('');
		expect(consumeClosingEmojiTail(': yo')).toBe(' yo');
		expect(consumeClosingEmojiTail('::dog:')).toBe(':dog:');
		expect(consumeClosingEmojiTail(':dog:')).toBe(':dog:');
		expect(consumeClosingEmojiTail(':_dog_:')).toBe(':_dog_:');
		expect(consumeClosingEmojiTail(':123')).toBe(':123');
		expect(consumeClosingEmojiTail(':+')).toBe('+');
		expect(consumeClosingEmojiTail('cat: yo')).toBe(' yo');
		expect(consumeClosingEmojiTail('cat::dog:')).toBe(':dog:');
		expect(consumeClosingEmojiTail('cat:a')).toBe('cat:a');
	});
});

function setPreference<K extends 'renderEmojiInPostForm' | 'emojiAutoSpacing' | 'disableShowingAnimatedImages'>(key: K, value: boolean): void {
	(prefer.s as Record<string, unknown>)[key] = value;
	(prefer.r as Record<string, { value: unknown }>)[key].value = value;
}

describe('MkPostFormEmojiEditor and MkPostForm integration', () => {
	beforeEach(() => {
		window.localStorage.clear();
		customEmojis.value = sampleEmojis;
		setPreference('renderEmojiInPostForm', true);
		setPreference('emojiAutoSpacing', true);
		setPreference('disableShowingAnimatedImages', false);
		emojiPickerShowMock.mockReset();
		popupMock.mockClear();
		vi.mocked(misskeyApi).mockReset();
		vi.mocked(misskeyApi).mockResolvedValue({ createdNote: { id: 'created', text: '' } } as never);
	});

	afterEach(() => {
		cleanup();
		window.localStorage.clear();
		customEmojis.value = [];
		setPreference('renderEmojiInPostForm', true);
		setPreference('emojiAutoSpacing', true);
		setPreference('disableShowingAnimatedImages', false);
	});

	test('renders custom emoji images directly when picked in MkPostForm and submits shortcodes', async () => {
		let chooseEmoji: ((emoji: string) => void) | undefined;
		let closePicker: ((superseded?: boolean) => void) | undefined;
		emojiPickerShowMock.mockImplementation((_target: HTMLElement, onChosen?: (emoji: string) => void, onClosed?: (superseded?: boolean) => void) => {
			chooseEmoji = onChosen;
			closePicker = onClosed;
		});

		const result = render(MkPostForm, {
			props: { autofocus: false },
			global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
		});
		await nextTick();

		const editor = result.getByTestId('post-form-text');
		expect(editor.tagName).toBe('DIV');
		expect(editor.getAttribute('contenteditable')).toBe('true');

		const emojiButton = result.container.querySelector('.ti-mood-happy')!.closest('button')!;
		await fireEvent.click(emojiButton);
		expect(emojiPickerShowMock).toHaveBeenCalledTimes(1);

		chooseEmoji!(':blobcat:');
		await nextTick();

		const imgs = editor.querySelectorAll('img[data-emoji]');
		expect(imgs).toHaveLength(1);
		expect(imgs[0].getAttribute('data-emoji')).toBe(':blobcat:');
		expect(imgs[0].getAttribute('src')).toBe('/emoji/blobcat.webp');
		expect(serializeEditorDom(editor)).toBe(':blobcat: ');

		chooseEmoji!(':party_parrot:');
		await nextTick();
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(2);
		expect(serializeEditorDom(editor)).toBe(':blobcat: :party_parrot: ');

		closePicker!(false);
		await nextTick();

		await fireEvent.click(result.getByTestId('post-form-submit'));
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledWith(
			'notes/create',
			expect.objectContaining({ text: ':blobcat: :party_parrot: ' }),
			undefined,
			undefined,
			{ idempotencyKey: expect.any(String) },
		));
	});

	test('renders typed custom emoji on closing colon inside MkPostForm and keeps unknown shortcodes as text', async () => {
		const result = render(MkPostForm, {
			props: { autofocus: false },
			global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
		});
		await nextTick();

		const editor = result.getByTestId('post-form-text');
		editor.textContent = 'hello :blobcat: and :unknown:';
		await fireEvent.input(editor);
		await nextTick();

		const imgs = editor.querySelectorAll('img[data-emoji]');
		expect(imgs).toHaveLength(1);
		expect(imgs[0].getAttribute('data-emoji')).toBe(':blobcat:');
		expect(editor.textContent).toBe('hello  and :unknown:');
		expect(serializeEditorDom(editor)).toBe('hello :blobcat: and :unknown:');

		await fireEvent.click(result.getByTestId('post-form-submit'));
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledWith(
			'notes/create',
			expect.objectContaining({ text: 'hello :blobcat: and :unknown:' }),
			undefined,
			undefined,
			{ idempotencyKey: expect.any(String) },
		));
	});

	test('writes plain shortcodes on copy and renders emojis on plain-text paste', async () => {
		const model = ref('hi :blobcat: yo');
		const result = render(MkPostFormEmojiEditor, {
			props: {
				modelValue: model.value,
				'onUpdate:modelValue': (v: string) => {
					model.value = v;
				},
			},
		});
		await nextTick();

		const editor = result.getByRole('textbox');
		const range = document.createRange();
		range.selectNodeContents(editor);
		const selection = window.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);

		const clipboardStore = new Map<string, string>();
		const copyEvent = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
		Object.defineProperty(copyEvent, 'clipboardData', {
			value: {
				setData: (type: string, data: string) => clipboardStore.set(type, data),
			},
		});
		editor.dispatchEvent(copyEvent);
		expect(copyEvent.defaultPrevented).toBe(true);
		expect(clipboardStore.get('text/plain')).toBe('hi :blobcat: yo');

		const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
		Object.defineProperty(pasteEvent, 'clipboardData', {
			value: {
				getData: () => 'pasted :party_parrot:',
			},
		});
		editor.dispatchEvent(pasteEvent);
		await nextTick();

		expect(model.value).toBe('pasted :party_parrot:');
		const pastedImgs = editor.querySelectorAll('img[data-emoji]');
		expect(pastedImgs).toHaveLength(1);
		expect(pastedImgs[0].getAttribute('data-emoji')).toBe(':party_parrot:');
	});

	test('does not mutate model or DOM mid-IME composition and reconciles on compositionend', async () => {
		const model = ref('');
		const result = render(MkPostFormEmojiEditor, {
			props: {
				modelValue: model.value,
				'onUpdate:modelValue': (v: string) => {
					model.value = v;
				},
			},
		});

		const editor = result.getByRole('textbox');
		await fireEvent.compositionStart(editor);
		editor.textContent = 'ni:blobcat:';
		await fireEvent.input(editor);
		await nextTick();

		expect(model.value).toBe('');
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(0);

		await fireEvent.compositionEnd(editor);
		await nextTick();

		expect(model.value).toBe('ni:blobcat:');
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(1);
	});

	test('toggles renderEmojiInPostForm both ways while mounted and keeps Autocomplete active', async () => {
		setPreference('renderEmojiInPostForm', true);
		const result = render(MkPostForm, {
			props: { initialText: ':blobcat:', autofocus: false },
			global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
		});
		await nextTick();

		const richField = result.getByTestId('post-form-text');
		expect(richField.tagName).toBe('DIV');
		expect(richField.classList.contains('_selectable')).toBe(true);
		expect(richField.querySelectorAll('img[data-emoji]')).toHaveLength(1);

		setPreference('renderEmojiInPostForm', false);
		await nextTick();
		await nextTick();

		const textarea = result.getByTestId<HTMLTextAreaElement>('post-form-text');
		expect(textarea.tagName).toBe('TEXTAREA');
		expect(textarea.value).toBe(':blobcat:');

		popupMock.mockClear();
		textarea.value = ':blobcat: :blob';
		textarea.setSelectionRange(15, 15);
		await fireEvent.input(textarea);
		await nextTick();
		expect(popupMock).toHaveBeenCalledTimes(1);

		setPreference('renderEmojiInPostForm', true);
		await nextTick();
		await nextTick();

		const richFieldAgain = result.getByTestId('post-form-text');
		expect(richFieldAgain.tagName).toBe('DIV');
		expect(richFieldAgain.querySelectorAll('img[data-emoji]')).toHaveLength(1);
	});

	test('preserves caret position across sequential insertText calls and suppresses disabled events', async () => {
		selectUserMock.mockReset();
		selectUserMock
			.mockResolvedValueOnce({ username: 'alice', host: null })
			.mockResolvedValueOnce({ username: 'bob', host: null });

		const postForm = render(MkPostForm, {
			props: { initialText: 'abcd', autofocus: false },
			global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
		});
		await nextTick();

		const formEditor = postForm.getByTestId('post-form-text');
		const mentionBtn = postForm.container.querySelector('.ti-at')!.closest('button')!;

		const range = document.createRange();
		range.setStart(formEditor.firstChild!, 2);
		range.setEnd(formEditor.firstChild!, 2);
		const selection = window.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
		formEditor.focus();
		await fireEvent.focus(formEditor);
		mentionBtn.focus();

		await fireEvent.click(mentionBtn);
		await waitFor(() => expect(serializeEditorDom(formEditor)).toBe('ab@alice cd'));
		mentionBtn.focus();
		await fireEvent.click(mentionBtn);
		await waitFor(() => expect(serializeEditorDom(formEditor)).toBe('ab@alice @bob cd'));
		postForm.unmount();

		const model = ref('abcd');
		const onPaste = vi.fn();
		const onKeydown = vi.fn();
		const result = render(MkPostFormEmojiEditor, {
			props: {
				modelValue: model.value,
				disabled: true,
				'onUpdate:modelValue': (v: string) => {
					model.value = v;
				},
				onPaste,
				onKeydown,
			},
		});
		await nextTick();

		const editorEl = result.getByRole('textbox');
		const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
		editorEl.dispatchEvent(pasteEvent);
		expect(pasteEvent.defaultPrevented).toBe(true);
		expect(onPaste).not.toHaveBeenCalled();

		const keydownEvent = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
		editorEl.dispatchEvent(keydownEvent);
		expect(onKeydown).not.toHaveBeenCalled();
	});

	test('falls back to shortcode text when an emoji image fails to load and recovers on catalog refresh', async () => {
		const model = ref(':blobcat:');
		const result = render(MkPostFormEmojiEditor, {
			props: {
				modelValue: model.value,
				'onUpdate:modelValue': (v: string) => {
					model.value = v;
				},
			},
		});
		await nextTick();

		const editor = result.getByRole('textbox');
		const img = editor.querySelector('img[data-emoji=":blobcat:"]');
		expect(img).not.toBeNull();
		img!.dispatchEvent(new Event('error'));
		await nextTick();

		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(0);
		expect(editor.textContent).toBe(':blobcat:');

		customEmojis.value = [
			{ name: 'blobcat', aliases: ['cat'], category: null, url: '/emoji/blobcat_v2.webp' },
		];
		await nextTick();

		const recovered = editor.querySelector('img[data-emoji=":blobcat:"]');
		expect(recovered).not.toBeNull();
		expect(recovered!.getAttribute('src')).toBe('/emoji/blobcat_v2.webp');
	});

	test('supports undo and redo via keyboard shortcuts and integrates with Autocomplete', async () => {
		const model = ref('');
		const result = render(MkPostFormEmojiEditor, {
			props: {
				modelValue: model.value,
				'onUpdate:modelValue': (v: string) => {
					model.value = v;
				},
			},
		});
		const editor = result.getByRole('textbox');

		const autocomplete = new Autocomplete({
			get element() {
				return editor;
			},
			get value() {
				return model.value;
			},
			get selectionStart() {
				return model.value.length;
			},
			focus: () => editor.focus(),
			setSelectionRange: () => {},
			getCaretClientRect: () => ({ x: 42, y: 84 }),
		}, model);

		try {
			editor.textContent = ':blob';
			await fireEvent.input(editor);
			await nextTick();
			expect(popupMock).toHaveBeenCalledTimes(1);

			const undoEvent = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
			editor.dispatchEvent(undoEvent);
			await nextTick();
			expect(model.value).toBe('');

			const redoEvent = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
			editor.dispatchEvent(redoEvent);
			await nextTick();
			expect(model.value).toBe(':blob');
		} finally {
			autocomplete.detach();
		}
	});

	test('expands only the clicked adjacent emoji, keeps model/copy/submit consistent, and collapses on exit or blur', async () => {
		const result = render(MkPostForm, {
			props: { initialText: ':blobcat::party_parrot:', autofocus: false },
			global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
		});
		await nextTick();

		const editor = result.getByTestId('post-form-text');
		const initialImgs = Array.from(editor.querySelectorAll<HTMLImageElement>('img[data-emoji]'));
		expect(initialImgs).toHaveLength(2);
		const firstImg = initialImgs[0];
		const secondImg = initialImgs[1];

		await fireEvent.mouseDown(firstImg);
		await fireEvent.click(firstImg);
		await nextTick();

		expect(window.document.activeElement).toBe(editor);
		expect(popupMock).not.toHaveBeenCalled();
		const afterFirstClickImgs = Array.from(editor.querySelectorAll<HTMLImageElement>('img[data-emoji]'));
		expect(afterFirstClickImgs).toHaveLength(1);
		expect(afterFirstClickImgs[0]).toBe(secondImg);
		expect(editor.textContent).toBe(':blobcat:');
		expect(serializeEditorDom(editor)).toBe(':blobcat::party_parrot:');
		expect(getDomSelectionOffsets(editor, window.getSelection())).toEqual({
			start: ':blobcat'.length,
			end: ':blobcat'.length,
		});

		const selectAll = window.document.createRange();
		selectAll.selectNodeContents(editor);
		const sel = window.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(selectAll);
		const clipboardStore = new Map<string, string>();
		const copyEvent = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
		Object.defineProperty(copyEvent, 'clipboardData', {
			value: { setData: (type: string, data: string) => clipboardStore.set(type, data) },
		});
		editor.dispatchEvent(copyEvent);
		expect(clipboardStore.get('text/plain')).toBe(':blobcat::party_parrot:');

		await fireEvent.mouseDown(secondImg);
		await fireEvent.click(secondImg);
		await nextTick();
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(1);
		expect(editor.querySelector('img[data-emoji=":blobcat:"]')).not.toBeNull();
		expect(editor.textContent).toBe(':party_parrot:');
		expect(getDomSelectionOffsets(editor, window.getSelection())).toEqual({
			start: ':blobcat::party_parrot'.length,
			end: ':blobcat::party_parrot'.length,
		});

		const startOfSecond = resolveDomPositionFromOffset(editor, ':blobcat:'.length);
		const rangeAtBoundary = window.document.createRange();
		rangeAtBoundary.setStart(startOfSecond.node, startOfSecond.offset);
		rangeAtBoundary.setEnd(startOfSecond.node, startOfSecond.offset);
		sel.removeAllRanges();
		sel.addRange(rangeAtBoundary);
		window.document.dispatchEvent(new Event('selectionchange'));
		await nextTick();
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(2);

		const reExpanded = editor.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]')!;
		await fireEvent.mouseDown(reExpanded);
		await fireEvent.click(reExpanded);
		await nextTick();
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(1);
		await fireEvent.blur(editor);
		await nextTick();
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(2);

		await fireEvent.click(result.getByTestId('post-form-submit'));
		await waitFor(() => expect(misskeyApi).toHaveBeenCalledWith(
			'notes/create',
			expect.objectContaining({ text: ':blobcat::party_parrot:' }),
			undefined,
			undefined,
			{ idempotencyKey: expect.any(String) },
		));
	});

	test('collapses expanded emoji on ArrowLeft, ArrowRight, range crossing outside, and defers mid-drag collapse', async () => {
		const model = ref('a :blobcat: b');
		const result = render(MkPostFormEmojiEditor, {
			props: {
				modelValue: model.value,
				'onUpdate:modelValue': (v: string) => {
					model.value = v;
				},
			},
		});
		await nextTick();

		const editor = result.getByRole('textbox');
		const img = () => editor.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]');

		await fireEvent.mouseDown(img()!);
		await fireEvent.click(img()!);
		await nextTick();
		expect(img()).toBeNull();

		const setCaret = (start: number, end = start) => {
			const sp = resolveDomPositionFromOffset(editor, start);
			const ep = resolveDomPositionFromOffset(editor, end);
			const r = window.document.createRange();
			r.setStart(sp.node, sp.offset);
			r.setEnd(ep.node, ep.offset);
			const s = window.getSelection()!;
			s.removeAllRanges();
			s.addRange(r);
			window.document.dispatchEvent(new Event('selectionchange'));
		};

		await fireEvent.keyDown(editor, { key: 'ArrowRight' });
		setCaret('a :blobcat:'.length);
		await fireEvent.keyUp(editor, { key: 'ArrowRight' });
		await nextTick();
		expect(img()).not.toBeNull();

		await fireEvent.mouseDown(img()!);
		await fireEvent.click(img()!);
		await nextTick();
		expect(img()).toBeNull();

		await fireEvent.keyDown(editor, { key: 'ArrowLeft' });
		setCaret(2);
		await fireEvent.keyUp(editor, { key: 'ArrowLeft' });
		await nextTick();
		expect(img()).not.toBeNull();

		await fireEvent.mouseDown(img()!);
		await fireEvent.click(img()!);
		await nextTick();
		expect(img()).toBeNull();

		setCaret(0, model.value.length);
		await nextTick();
		expect(img()).not.toBeNull();

		await fireEvent.mouseDown(img()!);
		await fireEvent.click(img()!);
		await nextTick();
		expect(img()).toBeNull();

		editor.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, bubbles: true }));
		setCaret(0, model.value.length);
		await nextTick();
		expect(img()).toBeNull();

		window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
		await fireEvent.mouseUp(editor);
		await nextTick();
		expect(img()).not.toBeNull();
	});

	test('re-renders edited valid custom emoji and leaves invalid text as plain text on exit', async () => {
		const model = ref(':blobcat:');
		const result = render(MkPostFormEmojiEditor, {
			props: {
				modelValue: model.value,
				'onUpdate:modelValue': (v: string) => {
					model.value = v;
				},
			},
		});
		await nextTick();

		const editor = result.getByRole('textbox');
		const firstImg = editor.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]')!;
		await fireEvent.mouseDown(firstImg);
		await fireEvent.click(firstImg);
		await nextTick();

		const textNode = editor.firstChild as Text;
		textNode.data = ':party_parrot:';
		const pos = resolveDomPositionFromOffset(editor, ':party_parrot'.length);
		const r = window.document.createRange();
		r.setStart(pos.node, pos.offset);
		r.setEnd(pos.node, pos.offset);
		const s = window.getSelection()!;
		s.removeAllRanges();
		s.addRange(r);
		await fireEvent.input(editor);
		await nextTick();

		expect(model.value).toBe(':party_parrot:');
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(0);

		await fireEvent.blur(editor);
		await nextTick();
		expect(editor.querySelector('img[data-emoji=":party_parrot:"]')).not.toBeNull();

		const secondImg = editor.querySelector<HTMLImageElement>('img[data-emoji=":party_parrot:"]')!;
		await fireEvent.mouseDown(secondImg);
		await fireEvent.click(secondImg);
		await nextTick();

		(editor.firstChild as Text).data = 'party_parrot';
		const invalidPos = resolveDomPositionFromOffset(editor, 5);
		const invalidRange = window.document.createRange();
		invalidRange.setStart(invalidPos.node, invalidPos.offset);
		invalidRange.setEnd(invalidPos.node, invalidPos.offset);
		s.removeAllRanges();
		s.addRange(invalidRange);
		await fireEvent.input(editor);
		await fireEvent.blur(editor);
		await nextTick();

		expect(model.value).toBe('party_parrot');
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(0);
		expect(editor.textContent).toBe('party_parrot');
	});

	test('keeps expanded emoji source intact during IME composition inside shortcode', async () => {
		const model = ref(':blobcat:');
		const result = render(MkPostFormEmojiEditor, {
			props: {
				modelValue: model.value,
				'onUpdate:modelValue': (v: string) => {
					model.value = v;
				},
			},
		});
		await nextTick();

		const editor = result.getByRole('textbox');
		const img = editor.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]')!;
		await fireEvent.mouseDown(img);
		await fireEvent.click(img);
		await nextTick();

		await fireEvent.compositionStart(editor);
		await fireEvent.compositionUpdate(editor, { data: 'ねこ' });
		const outsideRange = window.document.createRange();
		outsideRange.setStart(editor.firstChild!, ':blobcat:'.length);
		outsideRange.setEnd(editor.firstChild!, ':blobcat:'.length);
		const s = window.getSelection()!;
		s.removeAllRanges();
		s.addRange(outsideRange);
		window.document.dispatchEvent(new Event('selectionchange'));
		await fireEvent.input(editor);
		await nextTick();

		expect(model.value).toBe(':blobcat:');
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(0);

		await fireEvent.compositionEnd(editor);
		await nextTick();
		expect(editor.querySelector('img[data-emoji=":blobcat:"]')).not.toBeNull();
	});

	test('collaborates with Autocomplete without leaving trailing colons or clobbering adjacent emojis', async () => {
		let capturedDone: ((res: { type: 'emoji'; value: string }) => void) | undefined;
		popupMock.mockImplementation((_comp: unknown, _props: unknown, events?: { done?: (res: { type: 'emoji'; value: string }) => void }) => {
			capturedDone = events?.done;
			return { dispose: vi.fn() };
		});

		const result = render(MkPostForm, {
			props: { initialText: ':blobcat::blobcat:', autofocus: false },
			global: { stubs: { MkAcct: true }, directives: { clickAnime: {}, tooltip: {} } },
		});
		await nextTick();

		const editor = result.getByTestId('post-form-text');
		const firstImg = editor.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]')!;
		await fireEvent.mouseDown(firstImg);
		await fireEvent.click(firstImg);
		await nextTick();
		expect(popupMock).not.toHaveBeenCalled();

		const firstText = editor.firstChild as Text;
		firstText.data = ':blob:';
		const pos = resolveDomPositionFromOffset(editor, ':blob'.length);
		const r = window.document.createRange();
		r.setStart(pos.node, pos.offset);
		r.setEnd(pos.node, pos.offset);
		const s = window.getSelection()!;
		s.removeAllRanges();
		s.addRange(r);
		await fireEvent.input(editor);
		await nextTick();
		expect(popupMock).toHaveBeenCalledTimes(1);

		await fireEvent.blur(editor);
		await nextTick();
		expect(editor.querySelectorAll('img[data-emoji]')).toHaveLength(1);

		setPreference('emojiAutoSpacing', false);
		capturedDone!({ type: 'emoji', value: ':party_parrot:' });
		await nextTick();
		await nextTick();

		expect(serializeEditorDom(editor)).toBe(':party_parrot::blobcat:');
		const imgs = Array.from(editor.querySelectorAll<HTMLImageElement>('img[data-emoji]'));
		expect(imgs.map(el => el.getAttribute('data-emoji'))).toEqual([':party_parrot:', ':blobcat:']);
	});
});
