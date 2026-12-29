/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowRef, ref, watch } from 'vue';
import { getEmojiPicker, loadEmojiPicker } from '@/utility/interactive-components.js';
import { ensureCustomEmojisCatalog } from '@/custom-emojis.js';
import { notifyClassicPickerClosed, notifyClassicPickerOpened, warmClassicEmojiSearchIntent } from '@/utility/emoji-warmup.js';
import { popup } from '@/os.js';
import { prefer } from '@/preferences.js';

class EmojiPicker {
	private emojisRef = ref<string[]>([]);
	private pendingShowId = 0;
	private anchorElement = shallowRef<HTMLElement | null>(null);
	private showing = ref(false);
	private registered = false;
	private activeSessionToken: number | null = null;
	private onChosen?: (emoji: string) => void;
	private onClosed?: (superseded?: boolean) => void;

	constructor() {
	}

	public init() {
		watch([prefer.r.emojiPaletteForMain, prefer.r.emojiPalettes], ([newId, newPalettes]) => {
			this.emojisRef.value = newId == null ? newPalettes[0].emojis : newPalettes.find(palette => palette.id === newId)?.emojis ?? [];
		}, {
			immediate: true,
		});
	}

	public show(
		anchorElement: HTMLElement,
		onChosen?: (emoji: string) => void,
		onClosed?: (superseded?: boolean) => void,
	): void | Promise<void> {
		warmClassicEmojiSearchIntent();
		void ensureCustomEmojisCatalog().catch(() => {});
		const showId = ++this.pendingShowId;
		const MkEmojiPickerDialog = getEmojiPicker();
		if (!MkEmojiPickerDialog) {
			return loadEmojiPicker().then(() => {
				if (showId !== this.pendingShowId) {
					onClosed?.(true);
					return;
				}
				this.show(anchorElement, onChosen, onClosed);
			}, (err) => {
				onClosed?.(false);
				console.error('Failed to load emoji picker:', err);
			});
		}
		const prevClosed = this.onClosed;
		const prevToken = this.activeSessionToken;
		const wasShowing = this.showing.value;
		this.onClosed = undefined;
		this.onChosen = undefined;
		if (wasShowing || prevClosed) {
			notifyClassicPickerClosed({ superseded: true, sessionToken: prevToken ?? undefined });
		}
		this.activeSessionToken = notifyClassicPickerOpened();
		this.anchorElement.value = anchorElement;
		this.onChosen = onChosen;
		this.onClosed = onClosed;
		this.showing.value = true;

		if (!this.registered) {
			this.registerPopup(MkEmojiPickerDialog);
			this.registered = true;
		}

		prevClosed?.(true);
	}

	private registerPopup(MkEmojiPickerDialog: NonNullable<ReturnType<typeof getEmojiPicker>>) {
		popup(MkEmojiPickerDialog, {
			anchorElement: this.anchorElement,
			pinnedEmojis: this.emojisRef,
			asReactionPicker: false,
			choseAndClose: false,
			manualShowing: this.showing,
		}, {
			done: (emoji: string) => {
				if (this.showing.value) this.onChosen?.(emoji);
			},
			close: () => {
				this.showing.value = false;
				this.onChosen = undefined;
			},
			closed: () => {
				if (this.showing.value) return;
				const callback = this.onClosed;
				const sessionToken = this.activeSessionToken;
				this.onClosed = undefined;
				this.activeSessionToken = null;
				this.anchorElement.value = null;
				notifyClassicPickerClosed({ superseded: false, sessionToken: sessionToken ?? undefined });
				callback?.(false);
			},
		});
	}

	public resetForTest() {
		this.pendingShowId = 0;
		this.anchorElement.value = null;
		this.showing.value = false;
		this.registered = false;
		this.activeSessionToken = null;
		this.onChosen = undefined;
		this.onClosed = undefined;
	}
}

export const emojiPicker = new EmojiPicker();
