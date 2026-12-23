/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type ScrollBehavior = 'auto' | 'smooth' | 'instant';

export function getScrollContainer(el: HTMLElement | null): HTMLElement | null {
	if (el == null || el.tagName === 'HTML') return null;
	const overflow = window.getComputedStyle(el).getPropertyValue('overflow-y');
	if (overflow === 'scroll' || overflow === 'auto') {
		return el;
	} else {
		return getScrollContainer(el.parentElement);
	}
}

export function getStickyTop(el: HTMLElement, container: HTMLElement | null = null, top = 0) {
	if (!el.parentElement) return top;
	const data = el.dataset.stickyContainerHeaderHeight;
	const newTop = data ? Number(data) + top : top;
	if (el === container) return newTop;
	return getStickyTop(el.parentElement, container, newTop);
}

export function getStickyBottom(el: HTMLElement, container: HTMLElement | null = null, bottom = 0) {
	if (!el.parentElement) return bottom;
	const data = el.dataset.stickyContainerFooterHeight;
	const newBottom = data ? Number(data) + bottom : bottom;
	if (el === container) return newBottom;
	return getStickyBottom(el.parentElement, container, newBottom);
}

export function getScrollPosition(el: HTMLElement | null): number {
	const container = getScrollContainer(el);
	return container == null ? window.scrollY : container.scrollTop;
}

function getElementContentTop(el: HTMLElement, container: HTMLElement | null): number {
	if (container != null) {
		if (el === container) return 0;
		const containerRect = container.getBoundingClientRect();
		const elRect = el.getBoundingClientRect();
		if (containerRect.height > 0 || elRect.height > 0 || elRect.top !== containerRect.top) {
			return Math.max(0, elRect.top - (containerRect.top + container.clientTop) + container.scrollTop);
		}
		return Math.max(0, el.offsetTop - container.offsetTop);
	}
	if (el.tagName === 'HTML' || el.tagName === 'BODY') return 0;
	const elRect = el.getBoundingClientRect();
	if (elRect.height > 0 || elRect.top !== 0) {
		return Math.max(0, elRect.top + window.scrollY);
	}
	return Math.max(0, el.offsetTop);
}

export function onScrollTop(el: HTMLElement, cb: (topVisible: boolean) => unknown, tolerance = 1, once = false) {
	const firstTopVisible = isHeadVisible(el, tolerance);
	if (el.isConnected && firstTopVisible) {
		cb(firstTopVisible);
		if (once) return null;
	}

	const container = getScrollContainer(el) ?? window;

	let prevTopVisible = firstTopVisible;
	const onScroll = () => {
		if (!el.isConnected) return;

		const topVisible = isHeadVisible(el, tolerance);
		if (topVisible !== prevTopVisible) {
			prevTopVisible = topVisible;
			cb(topVisible);
			if (once) removeListener();
		}
	};

	function removeListener() { container.removeEventListener('scroll', onScroll); }

	container.addEventListener('scroll', onScroll, { passive: true });
	return removeListener;
}

export function onScrollBottom(el: HTMLElement, cb: () => unknown, tolerance = 1, once = false) {
	const container = getScrollContainer(el);

	if (el.isConnected && isTailVisible(el, tolerance, container)) {
		cb();
		if (once) return null;
	}

	const containerOrWindow = container ?? window;
	const onScroll = () => {
		if (!el.isConnected) return;
		if (isTailVisible(el, tolerance, container)) {
			cb();
			if (once) removeListener();
		}
	};

	function removeListener() {
		containerOrWindow.removeEventListener('scroll', onScroll);
	}

	containerOrWindow.addEventListener('scroll', onScroll, { passive: true });
	return removeListener;
}

export function scrollInContainer(el: HTMLElement, options: ScrollToOptions | undefined) {
	const container = getScrollContainer(el);
	if (container == null) {
		window.scroll(options);
	} else {
		container.scroll(options);
	}
}

export function scrollToTop(el: HTMLElement, options: { behavior?: ScrollBehavior; } = {}) {
	scrollInContainer(el, { top: 0, ...options });
}

export function scrollToBottom(
	el: HTMLElement,
	options: ScrollToOptions = {},
	container = getScrollContainer(el),
) {
	const contentBottom = getElementContentTop(el, container) + el.scrollHeight;
	if (container) {
		container.scroll({ top: Math.max(0, contentBottom - container.clientHeight + getStickyTop(el, container)), ...options });
	} else {
		window.scroll({
			top: Math.max(0, contentBottom - window.innerHeight + getStickyTop(el, container) + (window.innerWidth <= 500 ? 96 : 0)),
			...options,
		});
	}
}

export function isHeadVisible(el: HTMLElement, tolerance = 1): boolean {
	const scrollTop = getScrollPosition(el);
	return scrollTop <= tolerance;
}

export function isTailVisible(el: HTMLElement, tolerance = 1, container = getScrollContainer(el)) {
	const contentBottom = getElementContentTop(el, container) + el.scrollHeight;
	if (container) return contentBottom <= container.clientHeight + Math.abs(container.scrollTop) + tolerance;
	return contentBottom <= window.innerHeight + window.scrollY + tolerance;
}

export function getBodyScrollHeight() {
	return Math.max(
		window.document.body.scrollHeight, window.document.documentElement.scrollHeight,
		window.document.body.offsetHeight, window.document.documentElement.offsetHeight,
		window.document.body.clientHeight, window.document.documentElement.clientHeight,
	);
}
