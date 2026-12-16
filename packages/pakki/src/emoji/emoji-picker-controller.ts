/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiI18n } from '../core/runtime.js';
import { renderLazyPakkiOverlay } from '../overlays/lazy-overlay.js';
import { mountPakkiOverlay, pakkiAlert } from '../overlays/PakkiOverlayHost.js';
import { h } from '../shell/h.js';
import { PakkiReactionEffect } from './PakkiReactionEffect.js';
import { PakkiRippleEffect } from './PakkiRippleEffect.js';
import type { PakkiEmojiPickerDialogProps } from './PakkiEmojiPickerDialog.js';
import type * as Misskey from 'misskey-js';
import type { ReactNode } from 'react';

export type PakkiPickEmojiOptions = Omit<PakkiEmojiPickerDialogProps, 'anchorElement' | 'onDone' | 'onClosed'>;

type ActivePickerSession = {
	showId: number;
	closeSuperseded: () => void;
};

class PakkiPickerSessionManager {
	private pendingShowId = 0;
	private activeSession: ActivePickerSession | null = null;

	public open(
		renderDialog: (onClosed: () => void) => ReactNode,
		onClosed?: (superseded?: boolean) => void,
	): void {
		if (this.activeSession) {
			const prev = this.activeSession;
			this.activeSession = null;
			prev.closeSuperseded();
		}

		const showId = ++this.pendingShowId;
		let settled = false;

		const finish = (superseded: boolean, dispose: () => void) => {
			if (settled) return;
			settled = true;
			if (this.activeSession?.showId === showId) {
				this.activeSession = null;
			}
			onClosed?.(superseded);
			dispose();
		};

		const handle = mountPakkiOverlay((dispose) => {
			if (showId !== this.pendingShowId || settled) {
				return null;
			}
			return renderDialog(() => finish(false, dispose));
		});

		this.activeSession = {
			showId,
			closeSuperseded: () => finish(true, handle.dispose),
		};
	}

	public resetForTest(): void {
		this.activeSession = null;
		this.pendingShowId = 0;
	}
}

const emojiPickerSession = new PakkiPickerSessionManager();
const reactionPickerSession = new PakkiPickerSessionManager();

const loadEmojiPickerDialog = () => import('./PakkiEmojiPickerDialog.js').then((m) => m.PakkiEmojiPickerDialog);

export const pakkiEmojiPicker = {
	show(
		anchorElement: HTMLElement,
		onChosen?: (emoji: string) => void,
		onClosed?: (superseded?: boolean) => void,
	): void {
		emojiPickerSession.open((handleClosed) => renderLazyPakkiOverlay('emoji-picker-dialog', loadEmojiPickerDialog, {
			anchorElement,
			asReactionPicker: false,
			choseAndClose: false,
			onDone: (emoji) => {
				onChosen?.(emoji);
			},
			onClosed: handleClosed,
		}, (err) => {
			handleClosed();
			void pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}), onClosed);
	},
};

export const pakkiReactionPicker = {
	show(
		anchorElement: HTMLElement | null,
		targetNote: Misskey.entities.Note | null,
		onChosen?: (reaction: string) => void,
		onClosed?: (superseded?: boolean) => void,
	): void {
		reactionPickerSession.open((handleClosed) => renderLazyPakkiOverlay('emoji-picker-dialog', loadEmojiPickerDialog, {
			anchorElement,
			asReactionPicker: true,
			targetNote,
			choseAndClose: true,
			onDone: (reaction) => {
				onChosen?.(reaction);
			},
			onClosed: handleClosed,
		}, (err) => {
			handleClosed();
			void pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}), onClosed);
	},
};

export function resetPakkiEmojiPickersForTest(): void {
	emojiPickerSession.resetForTest();
	reactionPickerSession.resetForTest();
}

export function pakkiPickEmoji(
	anchorElement: HTMLElement | null,
	opts: PakkiPickEmojiOptions = {},
): Promise<string> {
	return new Promise((resolve, reject) => {
		mountPakkiOverlay((dispose) => renderLazyPakkiOverlay('emoji-picker-dialog', loadEmojiPickerDialog, {
			...opts,
			anchorElement,
			onDone: (emoji) => {
				resolve(emoji);
			},
			onClosed: () => {
				dispose();
			},
		}, (err) => {
			dispose();
			reject(err);
		}));
	});
}

function mountSelfDisposingEffect(render: (onEnd: () => void) => ReactNode): { dispose: () => void } {
	let disposed = false;
	const handle = mountPakkiOverlay((dispose) => render(() => {
		if (disposed) return;
		disposed = true;
		dispose();
	}));
	return {
		dispose: () => {
			if (disposed) return;
			disposed = true;
			handle.dispose();
		},
	};
}

export function pakkiPlayRippleEffect(x: number, y: number, particle = true): { dispose: () => void } {
	return mountSelfDisposingEffect((onEnd) => h(PakkiRippleEffect, {
		x,
		y,
		particle,
		onEnd,
	}));
}

export function pakkiPlayReactionEffect(
	reaction: string,
	x: number,
	y: number,
	emojiUrl?: string,
): { dispose: () => void } {
	return mountSelfDisposingEffect((onEnd) => h(PakkiReactionEffect, {
		reaction,
		x,
		y,
		emojiUrl,
		onEnd,
	}));
}
