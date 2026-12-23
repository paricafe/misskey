/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { getScrollPosition, getScrollContainer, getStickyBottom, getStickyTop } from '@@/js/scroll.js';
import { getElementOrNull, getNodeOrNull } from '@/utility/get-dom-node-or-null.js';

type MaybeHTMLElement = EventTarget | Node | Element | HTMLElement;

export const isFocusable = (input: MaybeHTMLElement | null | undefined): input is HTMLElement => {
	if (input == null || !(input instanceof HTMLElement)) return false;

	if (input.tabIndex < 0) return false;
	if ('disabled' in input && input.disabled === true) return false;
	if ('readonly' in input && input.readonly === true) return false;

	if (!input.ownerDocument.contains(input)) return false;

	const style = window.getComputedStyle(input);
	if (style.display === 'none') return false;
	if (style.visibility === 'hidden') return false;
	if (style.opacity === '0') return false;
	if (style.pointerEvents === 'none') return false;

	return true;
};

function tryVirtualListFocus(input: MaybeHTMLElement | null | undefined, direction: -1 | 1, scroll: boolean): boolean {
	const el = getElementOrNull(input);
	const row = el?.closest<HTMLElement>('[data-virtual-item]');
	const fromId = row?.dataset.virtualItem;
	if (!row || !fromId) return false;
	const event = new CustomEvent('virtual-list-focus', {
		bubbles: true,
		cancelable: true,
		detail: { fromId, direction, scroll },
	});
	row.dispatchEvent(event);
	return event.defaultPrevented;
}

export const focusPrev = (input: MaybeHTMLElement | null | undefined, self = false, scroll = true) => {
	const element = self ? input : getElementOrNull(input)?.previousElementSibling;
	if (element == null) {
		if (!self) tryVirtualListFocus(input, -1, scroll);
		return;
	}
	if (isFocusable(element)) {
		focusOrScroll(element, scroll);
	} else {
		focusPrev(element, false, scroll);
	}
};

export const focusNext = (input: MaybeHTMLElement | null | undefined, self = false, scroll = true) => {
	const element = self ? input : getElementOrNull(input)?.nextElementSibling;
	if (element == null) {
		if (!self) tryVirtualListFocus(input, 1, scroll);
		return;
	}
	if (isFocusable(element)) {
		focusOrScroll(element, scroll);
	} else {
		focusNext(element, false, scroll);
	}
};

export const focusParent = (input: MaybeHTMLElement | null | undefined, self = false, scroll = true) => {
	const element = self ? input : getNodeOrNull(input)?.parentElement;
	if (element == null) return;
	if (isFocusable(element)) {
		focusOrScroll(element, scroll);
	} else {
		focusParent(element, false, scroll);
	}
};

export const focusOrScroll = (element: HTMLElement, scroll: boolean) => {
	if (scroll) {
		const containerEl = getScrollContainer(element);
		const stickyBoundary = containerEl ?? window.document.documentElement;
		const currentScrollTop = containerEl != null ? containerEl.scrollTop : window.scrollY;
		const containerTop = containerEl != null
			? containerEl.getBoundingClientRect().top + containerEl.clientTop
			: 0;
		const containerHeight = containerEl != null
			? (containerEl.clientHeight || containerEl.getBoundingClientRect().height)
			: window.innerHeight;
		const stickyTop = getStickyTop(element, stickyBoundary);
		const stickyBottom = getStickyBottom(element, stickyBoundary);
		const rect = element.getBoundingClientRect();
		const topBound = containerTop + stickyTop;
		const bottomBound = containerTop + containerHeight - stickyBottom;

		let scrollTo = currentScrollTop;
		if (rect.top < topBound) {
			scrollTo += rect.top - topBound;
		} else if (rect.bottom > bottomBound) {
			scrollTo += rect.bottom - bottomBound;
		}
		if (scrollTo !== currentScrollTop) {
			(containerEl ?? window).scrollTo({ top: scrollTo, behavior: 'instant' });
		}
	}

	if (window.document.activeElement !== element) {
		element.focus({ preventScroll: true });
	}
};
