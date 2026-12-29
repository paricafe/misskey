/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { shallowRef, ref, watch } from 'vue';
import { getEmojiPicker, loadEmojiPicker } from '@/utility/interactive-components.js';
import { ensureCustomEmojisCatalog } from '@/custom-emojis.js';
import { notifyClassicPickerClosed, notifyClassicPickerOpened, warmClassicEmojiSearchIntent } from '@/utility/emoji-warmup.js';
import { popup } from '@/os.js';
import { prefer } from '@/preferences.js';

class ReactionPicker {
	private reactionsRef = ref<string[]>([]);
	private pendingShowId = 0;
	private anchorElement = shallowRef<HTMLElement | null>(null);
	private targetNote = shallowRef<Misskey.entities.Note | null>(null);
	private showing = ref(false);
	private registered = false;
	private onChosen?: (reaction: string) => void;
	private onClosed?: () => void;

	public init() {
		watch([prefer.r.emojiPaletteForReaction, prefer.r.emojiPalettes], ([newId, newPalettes]) => {
			this.reactionsRef.value = newId == null ? newPalettes[0].emojis : newPalettes.find(palette => palette.id === newId)?.emojis ?? [];
		}, {
			immediate: true,
		});
	}

	public show(
		anchorElement: HTMLElement | null,
		targetNote: Misskey.entities.Note | null,
		onChosen?: (reaction: string) => void,
		onClosed?: () => void,
	): void | Promise<void> {
		warmClassicEmojiSearchIntent();
		void ensureCustomEmojisCatalog().catch(() => {});
		const showId = ++this.pendingShowId;
		const MkEmojiPickerDialog = getEmojiPicker();
		if (!MkEmojiPickerDialog) {
			return loadEmojiPicker().then(() => {
				if (showId !== this.pendingShowId) {
					onClosed?.();
					return;
				}
				this.show(anchorElement, targetNote, onChosen, onClosed);
			});
		}

		const onPreviousClosed = this.onClosed;
		const wasShowing = this.showing.value;
		if (wasShowing || onPreviousClosed) {
			notifyClassicPickerClosed({ superseded: true });
		}
		notifyClassicPickerOpened();
		this.anchorElement.value = anchorElement;
		this.targetNote.value = targetNote;
		this.onChosen = onChosen;
		this.onClosed = onClosed;
		this.showing.value = true;

		if (!this.registered) {
			this.registerPopup(MkEmojiPickerDialog);
			this.registered = true;
		}

		onPreviousClosed?.();
	}

	private registerPopup(MkEmojiPickerDialog: NonNullable<ReturnType<typeof getEmojiPicker>>) {
		// defineAsyncComponentはiOS等でユーザーアクティベーションが失われてfocusが効かなくなるため使用不可
		popup(MkEmojiPickerDialog, {
			anchorElement: this.anchorElement,
			pinnedEmojis: this.reactionsRef,
			asReactionPicker: true,
			targetNote: this.targetNote,
			manualShowing: this.showing,
		}, {
			done: reaction => {
				if (this.showing.value) this.onChosen?.(reaction);
			},
			close: () => {
				this.showing.value = false;
				this.onChosen = undefined;
			},
			closed: () => {
				if (this.showing.value) return;
				const callback = this.onClosed;
				this.onClosed = undefined;
				this.anchorElement.value = null;
				this.targetNote.value = null;
				notifyClassicPickerClosed({ superseded: false });
				callback?.();
			},
		});
	}
}

export const reactionPicker = new ReactionPicker();
