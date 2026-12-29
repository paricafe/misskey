/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { markActionInteraction } from '@@/js/telemetry/index.js';
import { pakkiI18n } from '../core/runtime.js';
import { mountPakkiOverlay, pakkiAlert } from '../overlays/PakkiOverlayHost.js';
import { loadLazyPakkiOverlay, renderLazyPakkiOverlay } from '../overlays/lazy-overlay.js';
import { h } from '../shell/h.js';
import { PakkiReactionEffect } from './PakkiReactionEffect.js';
import { PakkiRippleEffect } from './PakkiRippleEffect.js';
import { notifyPakkiPickerClosed, notifyPakkiPickerOpened, warmPakkiEmojiSearchIntent } from './pakki-emoji-warmup.js';
import type { PakkiEmojiPickerDialogProps } from './PakkiEmojiPickerDialog.js';
import type * as Misskey from 'misskey-js';
import type { ReactElement, ReactNode } from 'react';

const EMOJI_PICKER_OVERLAY_ID = 'emoji-picker-dialog';
const loadEmojiPickerDialog = () => import('./PakkiEmojiPickerDialog.js').then((m) => m.PakkiEmojiPickerDialog);
const reportedPickerLoadPromises = new WeakSet<Promise<unknown>>();

export function warmupPakkiEmojiPickerDialog(): Promise<unknown> {
	return loadLazyPakkiOverlay(EMOJI_PICKER_OVERLAY_ID, loadEmojiPickerDialog).catch(() => {});
}

function renderLazyEmojiPickerDialog(props: PakkiEmojiPickerDialogProps): ReactElement {
	markActionInteraction('emoji_picker');
	const loadPromise = loadLazyPakkiOverlay(EMOJI_PICKER_OVERLAY_ID, loadEmojiPickerDialog);
	void loadPromise.catch(() => {});
	return renderLazyPakkiOverlay(
		EMOJI_PICKER_OVERLAY_ID,
		() => loadPromise,
		props,
		(err) => {
			if (!reportedPickerLoadPromises.has(loadPromise)) {
				reportedPickerLoadPromises.add(loadPromise);
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
			}
			props.onClosed?.();
		},
	);
}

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
		const sessionToken = notifyPakkiPickerOpened();
		let settled = false;

		const finish = (superseded: boolean, dispose: () => void) => {
			if (settled) return;
			settled = true;
			if (this.activeSession?.showId === showId) {
				this.activeSession = null;
			}
			notifyPakkiPickerClosed({ superseded, sessionToken });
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
		const prev = this.activeSession;
		this.activeSession = null;
		this.pendingShowId = 0;
		prev?.closeSuperseded();
	}
}

const emojiPickerSession = new PakkiPickerSessionManager();
const reactionPickerSession = new PakkiPickerSessionManager();

export const pakkiEmojiPicker = {
	show(
		anchorElement: HTMLElement,
		onChosen?: (emoji: string) => void,
		onClosed?: (superseded?: boolean) => void,
	): void {
		warmPakkiEmojiSearchIntent();
		emojiPickerSession.open((handleClosed) => renderLazyEmojiPickerDialog({
			anchorElement,
			asReactionPicker: false,
			choseAndClose: false,
			onDone: (emoji) => {
				onChosen?.(emoji);
			},
			onClosed: handleClosed,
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
		warmPakkiEmojiSearchIntent();
		reactionPickerSession.open((handleClosed) => renderLazyEmojiPickerDialog({
			anchorElement,
			asReactionPicker: true,
			targetNote,
			choseAndClose: true,
			onDone: (reaction) => {
				onChosen?.(reaction);
			},
			onClosed: handleClosed,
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
	warmPakkiEmojiSearchIntent();
	const sessionToken = notifyPakkiPickerOpened();
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => renderLazyEmojiPickerDialog({
			...opts,
			anchorElement,
			onDone: (emoji) => {
				resolve(emoji);
			},
			onClosed: () => {
				notifyPakkiPickerClosed({ superseded: false, sessionToken });
				dispose();
			},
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
