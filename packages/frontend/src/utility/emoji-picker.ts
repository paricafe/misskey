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

export const PICKER_IDLE_DISPOSE_MS = 45_000;

class EmojiPicker {
	private emojisRef = ref<string[]>([]);
	private pendingShowId = 0;
	private anchorElement = shallowRef<HTMLElement | null>(null);
	private showing = ref(false);
	private registered = false;
	private disposePopup: (() => void) | null = null;
	private idleDisposeTimer: number | undefined;
	private popupGeneration = 0;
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

	private clearIdleDisposeTimer() {
		if (this.idleDisposeTimer !== undefined) {
			window.clearTimeout(this.idleDisposeTimer);
			this.idleDisposeTimer = undefined;
		}
	}

	private scheduleIdleDispose() {
		this.clearIdleDisposeTimer();
		if (this.showing.value || !this.registered) return;
		this.idleDisposeTimer = window.setTimeout(() => {
			this.idleDisposeTimer = undefined;
			if (this.showing.value || !this.registered) return;
			this.registered = false;
			this.popupGeneration++;
			const dispose = this.disposePopup;
			this.disposePopup = null;
			dispose?.();
		}, PICKER_IDLE_DISPOSE_MS);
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
		this.clearIdleDisposeTimer();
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
		const generation = ++this.popupGeneration;
		const handle = popup(MkEmojiPickerDialog, {
			anchorElement: this.anchorElement,
			pinnedEmojis: this.emojisRef,
			asReactionPicker: false,
			choseAndClose: false,
			manualShowing: this.showing,
		}, {
			done: (emoji: string) => {
				if (generation !== this.popupGeneration) return;
				if (this.showing.value) this.onChosen?.(emoji);
			},
			close: () => {
				if (generation !== this.popupGeneration) return;
				this.showing.value = false;
				this.onChosen = undefined;
				this.scheduleIdleDispose();
			},
			closed: () => {
				if (generation !== this.popupGeneration) return;
				if (this.showing.value) return;
				const callback = this.onClosed;
				const sessionToken = this.activeSessionToken;
				this.onClosed = undefined;
				this.activeSessionToken = null;
				this.anchorElement.value = null;
				notifyClassicPickerClosed({ superseded: false, sessionToken: sessionToken ?? undefined });
				this.scheduleIdleDispose();
				callback?.(false);
			},
		});
		this.disposePopup = handle.dispose;
	}

	public resetForTest() {
		this.clearIdleDisposeTimer();
		this.popupGeneration++;
		const dispose = this.disposePopup;
		this.disposePopup = null;
		this.pendingShowId = 0;
		this.anchorElement.value = null;
		this.showing.value = false;
		this.registered = false;
		const sessionToken = this.activeSessionToken;
		this.activeSessionToken = null;
		this.onChosen = undefined;
		this.onClosed = undefined;
		if (sessionToken !== null) {
			notifyClassicPickerClosed({ superseded: false, sessionToken });
		}
		dispose?.();
	}
}

export const emojiPicker = new EmojiPicker();
