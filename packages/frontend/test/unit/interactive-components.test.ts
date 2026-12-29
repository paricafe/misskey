/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { getEmojiPicker, getPostForm, loadEmojiPicker, loadPostForm, preloadInteractiveComponents } from '@/utility/interactive-components.js';
import { PICKER_IDLE_DISPOSE_MS as EMOJI_IDLE_DISPOSE_MS, emojiPicker as emojiPickerSingleton } from '@/utility/emoji-picker.js';
import { PICKER_IDLE_DISPOSE_MS as REACTION_IDLE_DISPOSE_MS, reactionPicker } from '@/utility/reaction-picker.js';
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
	const emojiClosed1 = vi.fn();
	expect(emojiPickerSingleton.show(anchor, undefined, emojiClosed1)).toBeUndefined();
	expect(popup).toHaveBeenCalledTimes(1);
	expect(popup).toHaveBeenLastCalledWith(emoji.default, expect.objectContaining({ asReactionPicker: false }), expect.any(Object));
	const emojiEvents = vi.mocked(popup<typeof emoji.default>).mock.lastCall?.[2];
	if (!emojiEvents?.close || !emojiEvents.closed || !emojiEvents.done) throw new Error('Missing emoji picker handlers');
	const emojiClosed2 = vi.fn();
	expect(emojiPickerSingleton.show(document.createElement('button'), undefined, emojiClosed2)).toBeUndefined();
	expect(popup).toHaveBeenCalledTimes(1);
	expect(emojiClosed1).toHaveBeenCalledWith(true);
	emojiEvents.close();
	emojiEvents.closed();
	expect(emojiClosed2).toHaveBeenCalledWith(false);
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

test('keeps closed pickers warm within 45s, disposes after idle timeout, and rebuilds cleanly ignoring stale callbacks', async () => {
	vi.useFakeTimers();
	try {
		await loadEmojiPicker();
		const popupMock = vi.mocked(popup);
		emojiPickerSingleton.resetForTest();
		reactionPicker.resetForTest();
		popupMock.mockClear();

		const emojiDispose1 = vi.fn();
		const emojiDispose2 = vi.fn();
		const reactionDispose1 = vi.fn();
		const reactionDispose2 = vi.fn();
		popupMock
			.mockReturnValueOnce({ dispose: emojiDispose1 })
			.mockReturnValueOnce({ dispose: emojiDispose2 })
			.mockReturnValueOnce({ dispose: reactionDispose1 })
			.mockReturnValueOnce({ dispose: reactionDispose2 });

		const anchor = document.createElement('button');
		emojiPickerSingleton.show(anchor);
		const emojiEvents1 = popupMock.mock.calls[0]?.[2] as unknown as { done: (v: string) => void; close: () => void; closed: () => void };
		emojiEvents1.close();
		emojiEvents1.closed();

		vi.advanceTimersByTime(30_000);
		expect(emojiDispose1).not.toHaveBeenCalled();
		emojiPickerSingleton.show(anchor);
		expect(popupMock).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(EMOJI_IDLE_DISPOSE_MS);
		expect(emojiDispose1).not.toHaveBeenCalled();

		emojiEvents1.close();
		emojiEvents1.closed();
		vi.advanceTimersByTime(EMOJI_IDLE_DISPOSE_MS);
		expect(emojiDispose1).toHaveBeenCalledTimes(1);

		const emojiChosen = vi.fn();
		const emojiClosed = vi.fn();
		emojiPickerSingleton.show(anchor, emojiChosen, emojiClosed);
		expect(popupMock).toHaveBeenCalledTimes(2);
		const emojiEvents2 = popupMock.mock.calls[1]?.[2] as unknown as { done: (v: string) => void; close: () => void; closed: () => void };

		emojiEvents1.done(':stale:');
		emojiEvents1.close();
		emojiEvents1.closed();
		expect(emojiChosen).not.toHaveBeenCalled();
		expect(emojiClosed).not.toHaveBeenCalled();

		emojiEvents2.done(':fresh:');
		expect(emojiChosen).toHaveBeenCalledWith(':fresh:');
		emojiEvents2.close();
		emojiEvents2.closed();
		expect(emojiClosed).toHaveBeenCalledWith(false);
		expect(emojiDispose2).not.toHaveBeenCalled();

		reactionPicker.show(anchor, null);
		expect(popupMock).toHaveBeenCalledTimes(3);
		const reactionEvents1 = popupMock.mock.calls[2]?.[2] as unknown as { done: (v: string) => void; close: () => void; closed: () => void };
		reactionEvents1.close();
		reactionEvents1.closed();

		vi.advanceTimersByTime(30_000);
		expect(reactionDispose1).not.toHaveBeenCalled();
		reactionPicker.show(anchor, null);
		expect(popupMock).toHaveBeenCalledTimes(3);
		vi.advanceTimersByTime(REACTION_IDLE_DISPOSE_MS);
		expect(reactionDispose1).not.toHaveBeenCalled();

		reactionEvents1.close();
		reactionEvents1.closed();
		vi.advanceTimersByTime(REACTION_IDLE_DISPOSE_MS);
		expect(reactionDispose1).toHaveBeenCalledTimes(1);

		const reactionChosen = vi.fn();
		const reactionClosed = vi.fn();
		reactionPicker.show(anchor, null, reactionChosen, reactionClosed);
		expect(popupMock).toHaveBeenCalledTimes(4);
		const reactionEvents2 = popupMock.mock.calls[3]?.[2] as unknown as { done: (v: string) => void; close: () => void; closed: () => void };

		reactionEvents1.done(':stale:');
		reactionEvents1.close();
		reactionEvents1.closed();
		expect(reactionChosen).not.toHaveBeenCalled();
		expect(reactionClosed).not.toHaveBeenCalled();

		reactionEvents2.done(':wave:');
		expect(reactionChosen).toHaveBeenCalledWith(':wave:');
		reactionEvents2.close();
		reactionEvents2.closed();
		expect(reactionClosed).toHaveBeenCalledOnce();
		expect(reactionDispose2).not.toHaveBeenCalled();
	} finally {
		emojiPickerSingleton.resetForTest();
		reactionPicker.resetForTest();
		vi.useRealTimers();
	}
});
