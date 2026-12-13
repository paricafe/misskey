/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { getEmojiPicker, getPostForm, loadEmojiPicker, loadPostForm, preloadInteractiveComponents } from '@/utility/interactive-components.js';
import { emojiPicker as emojiPickerSingleton } from '@/utility/emoji-picker.js';
import { reactionPicker } from '@/utility/reaction-picker.js';
import { popup } from '@/os.js';

vi.mock('@/components/MkPostFormDialog.vue', () => ({ default: { name: 'PostFormProbe' } }));
vi.mock('@/components/MkEmojiPickerDialog.vue', () => ({ default: { name: 'EmojiPickerProbe' } }));
vi.mock('@/os.js', () => ({ popup: vi.fn(() => ({ dispose: vi.fn() })) }));

test('shares pending and resolved component loads with preloading, then opens pickers synchronously', async () => {
	expect(getPostForm()).toBeUndefined();
	expect(getEmojiPicker()).toBeUndefined();
	const postForm = loadPostForm();
	const emojiPicker = loadEmojiPicker();
	expect(loadPostForm()).toBe(postForm);
	expect(loadEmojiPicker()).toBe(emojiPicker);
	const [post, emoji] = await preloadInteractiveComponents();
	expect(post).toBe(await postForm);
	expect(emoji).toBe(await emojiPicker);
	expect(getPostForm()).toBe(post.default);
	expect(getEmojiPicker()).toBe(emoji.default);
	expect(loadPostForm()).toBe(postForm);
	expect(loadEmojiPicker()).toBe(emojiPicker);
	const anchor = document.createElement('button');
	expect(emojiPickerSingleton.show(anchor)).toBeUndefined();
	expect(popup).toHaveBeenCalledTimes(1);
	expect(popup).toHaveBeenLastCalledWith(emoji.default, expect.objectContaining({ asReactionPicker: false }), expect.any(Object));
	const previousClosed = vi.fn();
	expect(reactionPicker.show(anchor, null, undefined, previousClosed)).toBeUndefined();
	expect(popup).toHaveBeenCalledTimes(2);
	expect(popup).toHaveBeenLastCalledWith(emoji.default, expect.objectContaining({ asReactionPicker: true }), expect.any(Object));

	const events = vi.mocked(popup<typeof emoji.default>).mock.lastCall?.[2];
	if (!events?.close || !events.closed || !events.done) throw new Error('Missing reaction picker handlers');
	events.close();
	const chosen = vi.fn();
	const closed = vi.fn();
	expect(reactionPicker.show(document.createElement('button'), null, chosen, closed)).toBeUndefined();
	expect(popup).toHaveBeenCalledTimes(2);
	expect(previousClosed).toHaveBeenCalledOnce();
	events.closed();
	expect(closed).not.toHaveBeenCalled();
	events.done(':smile:');
	expect(chosen).toHaveBeenCalledWith(':smile:');
	events.close();
	events.closed();
	expect(closed).toHaveBeenCalledOnce();
});
