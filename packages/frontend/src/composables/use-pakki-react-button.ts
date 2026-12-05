/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const PAKKI_DEFAULT_REACTION = '❤️';
export const PAKKI_LONG_PRESS_MS = 450;
export const PAKKI_MOVE_CANCEL_PX = 10;

export function isPakkiHeartReaction(reaction: string | null | undefined): boolean {
	if (reaction == null) return false;
	return reaction.replace(/\ufe0f/g, '') === '❤';
}

export type UsePakkiReactButtonOptions = {
	getMyReaction: () => string | null | undefined;
	canPickCustom?: () => boolean;
	onQuickHeart: () => void;
	onUndo: () => void;
	onOpenPicker?: () => void;
};

export function usePakkiReactButton(options: UsePakkiReactButtonOptions) {
	const onPointerDown = () => {};
	const onPointerMove = () => {};
	const onPointerEnd = () => {};
	const onContextMenu = () => {};

	const onClick = (ev: Event) => {
		ev.stopPropagation();
		if (options.getMyReaction() == null) {
			options.onQuickHeart();
		} else {
			options.onUndo();
		}
	};

	return {
		onPointerDown,
		onPointerMove,
		onPointerEnd,
		onContextMenu,
		onClick,
	};
}
