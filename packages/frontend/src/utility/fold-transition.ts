/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type FoldTransitionOptions = {
	getMaxHeight?: () => number | null | undefined;
	shouldSkip?: () => boolean;
};

export function createFoldTransitionHandlers(options: FoldTransitionOptions = {}) {
	const skip = () => options.shouldSkip?.() === true;

	function enter(el: Element) {
		if (skip() || !(el instanceof HTMLElement)) return;
		const wasAnimating = el.style.height !== '';
		const startHeight = wasAnimating ? el.getBoundingClientRect().height : 0;
		el.style.setProperty('transition', 'none', 'important');
		el.style.height = 'auto';
		const maxHeight = options.getMaxHeight?.() ?? Infinity;
		const targetHeight = Math.min(el.getBoundingClientRect().height, maxHeight);
		el.style.height = `${startHeight}px`;
		void el.offsetHeight;
		el.style.removeProperty('transition');
		el.style.height = `${targetHeight}px`;
	}

	function afterEnter(el: Element) {
		if (skip() || !(el instanceof HTMLElement)) return;
		el.style.removeProperty('transition');
		el.style.height = '';
	}

	function enterCancelled(el: Element) {
		if (skip() || !(el instanceof HTMLElement)) return;
		el.style.removeProperty('transition');
	}

	function leave(el: Element) {
		if (skip() || !(el instanceof HTMLElement)) return;
		const startHeight = el.getBoundingClientRect().height;
		el.style.setProperty('transition', 'none', 'important');
		el.style.height = `${startHeight}px`;
		void el.offsetHeight;
		el.style.removeProperty('transition');
		el.style.height = '0px';
	}

	function afterLeave(el: Element) {
		if (skip() || !(el instanceof HTMLElement)) return;
		el.style.removeProperty('transition');
		el.style.height = '';
	}

	function leaveCancelled(el: Element) {
		if (skip() || !(el instanceof HTMLElement)) return;
		el.style.removeProperty('transition');
	}

	return {
		enter,
		afterEnter,
		enterCancelled,
		leave,
		afterLeave,
		leaveCancelled,
	};
}
