/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { getCurrentInstance, onBeforeUnmount } from 'vue';

export const PAKKI_DEFAULT_REACTION = '❤️';
export const PAKKI_LONG_PRESS_MS = 450;
export const PAKKI_MOVE_CANCEL_PX = 10;

export function isPakkiHeartReaction(reaction: string | null | undefined): boolean {
	if (reaction == null) return false;
	return reaction.replace(/\ufe0f/g, '') === '❤';
}

export type UsePakkiReactButtonOptions = {
	getMyReaction: () => string | null | undefined;
	canPickCustom: () => boolean;
	onQuickHeart: () => void;
	onUndo: () => void;
	onOpenPicker: () => void;
};

export function usePakkiReactButton(options: UsePakkiReactButtonOptions) {
	let timerId: number | null = null;
	let startX = 0;
	let startY = 0;
	let suppressNextClick = false;

	const clearLongPress = () => {
		if (timerId != null) {
			window.clearTimeout(timerId);
			timerId = null;
		}
	};

	const onPointerDown = (ev: PointerEvent) => {
		if (ev.pointerType === 'mouse' && ev.button !== 0) return;
		clearLongPress();
		suppressNextClick = false;
		startX = ev.clientX;
		startY = ev.clientY;
		if (!options.canPickCustom()) return;
		timerId = window.setTimeout(() => {
			timerId = null;
			suppressNextClick = true;
			options.onOpenPicker();
		}, PAKKI_LONG_PRESS_MS);
	};

	const onPointerMove = (ev: PointerEvent) => {
		if (timerId == null) return;
		if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > PAKKI_MOVE_CANCEL_PX) {
			clearLongPress();
		}
	};

	const onPointerEnd = () => {
		clearLongPress();
	};

	const onContextMenu = (ev: Event) => {
		ev.preventDefault();
		ev.stopPropagation();
	};

	const onClick = (ev: Event) => {
		ev.stopPropagation();
		if (suppressNextClick) {
			suppressNextClick = false;
			return;
		}
		if (options.getMyReaction() == null) {
			options.onQuickHeart();
		} else {
			options.onUndo();
		}
	};

	if (getCurrentInstance()) {
		onBeforeUnmount(clearLongPress);
	}

	return {
		onPointerDown,
		onPointerMove,
		onPointerEnd,
		onContextMenu,
		onClick,
	};
}
