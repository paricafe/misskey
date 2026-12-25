/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const MAX_KNOWN_LOADED_EMOJI_URLS = 4096;
export const RANDOM_INITIAL_MOUNT_COUNT = 10;
export const VIRTUAL_EMOJI_THRESHOLD = 48;
export const DEFAULT_VIRTUAL_COLUMNS = 7;
export const DEFAULT_VIRTUAL_ROW_HEIGHT = 45;
export const DEFAULT_VIRTUAL_VIEWPORT_HEIGHT = 360;
export const VIRTUAL_OVERSCAN_ROWS = 3;

const knownLoadedEmojiUrls = new Set<string>();

export function markEmojiImageLoaded(url: string | null | undefined): void {
	if (!url) return;
	if (knownLoadedEmojiUrls.has(url)) {
		knownLoadedEmojiUrls.delete(url);
	}
	knownLoadedEmojiUrls.add(url);
	while (knownLoadedEmojiUrls.size > MAX_KNOWN_LOADED_EMOJI_URLS) {
		const oldest = knownLoadedEmojiUrls.values().next().value;
		if (oldest === undefined) break;
		knownLoadedEmojiUrls.delete(oldest);
	}
}

export function isEmojiImageKnownLoaded(url: string | null | undefined): boolean {
	if (!url) return false;
	return knownLoadedEmojiUrls.has(url);
}

export function resetKnownLoadedEmojiUrlsForTest(): void {
	knownLoadedEmojiUrls.clear();
}

export function abortUnloadedEmojiImg(img: HTMLImageElement | null | undefined): void {
	if (!img) return;
	img.onload = null;
	img.onerror = null;
	img.removeAttribute('src');
	img.src = '';
}

export function computeRandomMountedCap(
	scrollLeft: number,
	clientWidth: number,
	scrollWidth: number,
	totalCount: number,
	currentCap: number,
): number {
	if (totalCount <= 0) return 0;
	const minCap = Math.min(totalCount, Math.max(currentCap, RANDOM_INITIAL_MOUNT_COUNT));
	if (clientWidth <= 0 || scrollWidth <= 0) return minCap;
	const itemWidth = Math.max(32, scrollWidth / totalCount);
	const needed = Math.ceil((scrollLeft + clientWidth + itemWidth * 4) / itemWidth);
	return Math.min(totalCount, Math.max(minCap, needed));
}

export type VirtualHorizontalStripWindowOptions = {
	itemCount: number;
	itemStridePx: number;
	scrollLeft: number;
	viewportWidth: number;
	overscan?: number;
};

export type VirtualHorizontalStripWindow = {
	startIndex: number;
	endIndex: number;
	leadingSpacerPx: number;
	trailingSpacerPx: number;
};

export function computeVirtualHorizontalStripWindow(
	opts: VirtualHorizontalStripWindowOptions,
): VirtualHorizontalStripWindow {
	const count = Math.max(0, Math.floor(opts.itemCount));
	if (count === 0) {
		return { startIndex: 0, endIndex: 0, leadingSpacerPx: 0, trailingSpacerPx: 0 };
	}
	const stride = Math.max(1, opts.itemStridePx);
	const overscan = Math.max(0, Math.floor(opts.overscan ?? 8));
	if (opts.viewportWidth <= 0) {
		const endIndex = Math.min(count, 24);
		return {
			startIndex: 0,
			endIndex,
			leadingSpacerPx: 0,
			trailingSpacerPx: Math.max(0, (count - endIndex) * stride),
		};
	}
	const scrollLeft = Math.max(0, opts.scrollLeft);
	const visibleStart = Math.floor(scrollLeft / stride);
	const visibleEnd = Math.ceil((scrollLeft + opts.viewportWidth) / stride);
	const startIndex = Math.max(0, visibleStart - overscan);
	const endIndex = Math.min(count, Math.max(startIndex, visibleEnd + overscan));
	return {
		startIndex,
		endIndex,
		leadingSpacerPx: startIndex * stride,
		trailingSpacerPx: Math.max(0, (count - endIndex) * stride),
	};
}

export type EmojiGridMetrics = {
	columns: number;
	rowHeight: number;
	padTop: number;
};

export function measureEmojiGridMetrics(
	bodyEl: HTMLElement | null,
	fallbackColumns = DEFAULT_VIRTUAL_COLUMNS,
	fallbackRowHeight = DEFAULT_VIRTUAL_ROW_HEIGHT,
): EmojiGridMetrics {
	const padTop = typeof window !== 'undefined' && bodyEl
		? (Number.parseFloat(window.getComputedStyle(bodyEl).paddingTop) || 8)
		: 8;
	if (!bodyEl) {
		return {
			columns: Math.max(1, fallbackColumns),
			rowHeight: Math.max(1, fallbackRowHeight),
			padTop,
		};
	}
	const buttons = bodyEl.querySelectorAll<HTMLElement>(':scope > button');
	if (buttons.length > 0 && buttons[0].offsetHeight > 0) {
		const firstBtn = buttons[0];
		const b0Top = firstBtn.offsetTop;
		let count = 1;
		for (let i = 1; i < buttons.length; i++) {
			if (Math.abs(buttons[i].offsetTop - b0Top) <= 2) {
				count += 1;
			} else {
				break;
			}
		}
		const hasSecondRow = buttons.length > count && buttons[count].offsetTop > b0Top;
		const columns = hasSecondRow ? Math.max(1, count) : Math.max(1, fallbackColumns);
		const rowHeight = hasSecondRow
			? buttons[count].offsetTop - b0Top
			: firstBtn.offsetHeight;
		return { columns, rowHeight, padTop };
	}
	return {
		columns: Math.max(1, fallbackColumns),
		rowHeight: Math.max(1, fallbackRowHeight),
		padTop,
	};
}

export type VirtualEmojiGridWindowOptions = {
	totalItems: number;
	columns: number;
	rowHeight: number;
	padTop: number;
	bodyTop: number;
	scrollerTop: number;
	scrollerHeight: number;
	overscanRows?: number;
};

export type VirtualEmojiGridWindow = {
	startIndex: number;
	endIndex: number;
	topPadPx: number;
	bottomPadPx: number;
	totalRows: number;
};

export function computeVirtualEmojiGridWindow(opts: VirtualEmojiGridWindowOptions): VirtualEmojiGridWindow {
	const cols = Math.max(1, opts.columns);
	const rh = Math.max(1, opts.rowHeight);
	if (opts.totalItems <= 0) {
		return { startIndex: 0, endIndex: 0, topPadPx: 0, bottomPadPx: 0, totalRows: 0 };
	}
	const totalRows = Math.ceil(opts.totalItems / cols);
	const vh = opts.scrollerHeight > 0 ? opts.scrollerHeight : DEFAULT_VIRTUAL_VIEWPORT_HEIGHT;
	const relativeTop = opts.scrollerHeight > 0 ? (opts.bodyTop - opts.scrollerTop) : 0;
	const overscanPx = (opts.overscanRows ?? VIRTUAL_OVERSCAN_ROWS) * rh;
	const totalGridHeight = totalRows * rh;

	let startRow: number;
	let endRow: number;
	if (relativeTop >= vh + overscanPx) {
		startRow = 0;
		endRow = Math.min(totalRows, 2);
	} else if (relativeTop + opts.padTop + totalGridHeight <= -overscanPx) {
		startRow = totalRows;
		endRow = totalRows;
	} else {
		const visibleStartPx = Math.max(0, -relativeTop - opts.padTop - overscanPx);
		const visibleEndPx = Math.max(0, vh - relativeTop - opts.padTop + overscanPx);
		startRow = Math.min(totalRows, Math.max(0, Math.floor(visibleStartPx / rh)));
		endRow = Math.min(totalRows, Math.max(startRow, Math.ceil(visibleEndPx / rh)));
		if (endRow > startRow && endRow - startRow < 2 && totalRows >= 2) {
			if (endRow < totalRows) {
				endRow = Math.min(totalRows, startRow + 2);
			} else {
				startRow = Math.max(0, endRow - 2);
			}
		}
	}

	return {
		startIndex: startRow * cols,
		endIndex: Math.min(opts.totalItems, endRow * cols),
		topPadPx: startRow * rh,
		bottomPadPx: Math.max(0, (totalRows - endRow) * rh),
		totalRows,
	};
}

export type EmojiPickerScrollControllerOptions = {
	headerRootMarginPx?: number;
	fastVelocityPxPerMs?: number;
	fastJumpPx?: number;
	settleDelayMs?: number;
	now?: () => number;
};

export type EmojiPickerScrollController = {
	attachScroller: (el: HTMLElement | null) => void;
	setActive: (nextActive: boolean) => void;
	subscribe: (listener: () => void) => () => void;
	isFastScrolling: () => boolean;
	getScroller: () => HTMLElement | null;
	observeHeader: (el: HTMLElement, onReveal: () => void) => () => void;
	notifyLayoutChanged: () => void;
	reset: () => void;
	dispose: () => void;
};

function isSyntheticNonLayoutEnvironment(): boolean {
	if (typeof window === 'undefined') return true;
	if (typeof window.IntersectionObserver === 'undefined') return true;
	if ((window as { happyDOM?: unknown }).happyDOM) return true;
	return window.navigator.userAgent.includes('jsdom');
}

export function createEmojiPickerScrollController(
	options: EmojiPickerScrollControllerOptions = {},
): EmojiPickerScrollController {
	const headerRootMarginPx = options.headerRootMarginPx ?? 120;
	const fastVelocityPxPerMs = options.fastVelocityPxPerMs ?? 1.5;
	const fastJumpPx = options.fastJumpPx ?? 180;
	const settleDelayMs = options.settleDelayMs ?? 75;
	const now = options.now ?? (() => (typeof window !== 'undefined' && typeof window.performance !== 'undefined' ? window.performance.now() : Date.now()));

	let scroller: HTMLElement | null = null;
	let active = true;
	let disposed = false;
	let fastScrolling = false;
	let lastScrollTop = 0;
	let lastScrollAt: number | null = null;
	let settleTimer: number | null = null;
	let rafId: number | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let intersectionObserver: IntersectionObserver | null = null;

	const listeners = new Set<() => void>();
	const pendingHeaders = new Map<HTMLElement, () => void>();
	const observedHeaders = new Set<HTMLElement>();

	const notifyListeners = () => {
		if (disposed || !active) return;
		for (const listener of Array.from(listeners)) {
			listener();
		}
	};

	const clearSettleTimer = () => {
		if (settleTimer !== null && typeof window !== 'undefined') {
			window.clearTimeout(settleTimer);
			settleTimer = null;
		}
	};

	const clearRaf = () => {
		if (rafId !== null && typeof window !== 'undefined') {
			window.cancelAnimationFrame(rafId);
			rafId = null;
		}
	};

	const revealHeader = (el: HTMLElement) => {
		const cb = pendingHeaders.get(el);
		if (!cb) return;
		pendingHeaders.delete(el);
		if (observedHeaders.delete(el)) {
			intersectionObserver?.unobserve(el);
		}
		cb();
	};

	const ensureIntersectionObserver = () => {
		if (intersectionObserver || !scroller || typeof window === 'undefined' || typeof window.IntersectionObserver === 'undefined') {
			return;
		}
		intersectionObserver = new window.IntersectionObserver((entries) => {
			if (!active || disposed) return;
			for (const entry of entries) {
				if (entry.isIntersecting) {
					revealHeader(entry.target as HTMLElement);
				}
			}
		}, {
			root: scroller,
			rootMargin: `${headerRootMarginPx}px 0px`,
		});
	};

	const disconnectIntersectionObserver = () => {
		if (intersectionObserver) {
			intersectionObserver.disconnect();
			intersectionObserver = null;
		}
		observedHeaders.clear();
	};

	const evaluateHeaderElement = (el: HTMLElement, scrollerRect: DOMRect | null) => {
		if (disposed || !active || !pendingHeaders.has(el)) return;
		if (scroller && scroller.clientHeight > 0 && scrollerRect) {
			const elRect = el.getBoundingClientRect();
			const hasBox = elRect.height > 0 || elRect.bottom > elRect.top;
			if (
				hasBox
				&& elRect.bottom >= scrollerRect.top - headerRootMarginPx
				&& elRect.top <= scrollerRect.bottom + headerRootMarginPx
			) {
				revealHeader(el);
			} else if (intersectionObserver && !observedHeaders.has(el)) {
				observedHeaders.add(el);
				intersectionObserver.observe(el);
			}
			return;
		}
		if (!scroller) return;
		if (isSyntheticNonLayoutEnvironment()) {
			revealHeader(el);
			return;
		}
		ensureIntersectionObserver();
		if (intersectionObserver && !observedHeaders.has(el)) {
			observedHeaders.add(el);
			intersectionObserver.observe(el);
		}
	};

	const evaluatePendingHeaders = () => {
		if (disposed || !active || pendingHeaders.size === 0) return;
		if (scroller && scroller.clientHeight > 0) {
			ensureIntersectionObserver();
			const scrollerRect = scroller.getBoundingClientRect();
			for (const el of Array.from(pendingHeaders.keys())) {
				if (intersectionObserver && observedHeaders.has(el)) continue;
				evaluateHeaderElement(el, scrollerRect);
			}
			return;
		}
		for (const el of Array.from(pendingHeaders.keys())) {
			evaluateHeaderElement(el, null);
		}
	};

	const scheduleNotify = () => {
		if (disposed || !active) return;
		if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
			if (!intersectionObserver) {
				evaluatePendingHeaders();
			}
			notifyListeners();
			return;
		}
		if (rafId !== null) return;
		const state = { fired: false };
		rafId = -1;
		const scheduledId = window.requestAnimationFrame(() => {
			state.fired = true;
			rafId = null;
			if (!active || disposed) return;
			if (!intersectionObserver) {
				evaluatePendingHeaders();
			}
			notifyListeners();
		});
		if (!state.fired) {
			rafId = scheduledId;
		}
	};

	const scheduleSettleTimer = () => {
		clearSettleTimer();
		if (typeof window === 'undefined') {
			fastScrolling = false;
			notifyListeners();
			return;
		}
		settleTimer = window.setTimeout(() => {
			settleTimer = null;
			if (disposed) return;
			fastScrolling = false;
			notifyListeners();
		}, settleDelayMs);
	};

	const onScroll = () => {
		if (disposed || !active) return;
		if (scroller && scroller.clientHeight > 0) {
			const currentScrollTop = scroller.scrollTop;
			const currentAt = now();
			const dy = Math.abs(currentScrollTop - lastScrollTop);
			const dt = lastScrollAt !== null ? currentAt - lastScrollAt : 0;
			const isFast = (dt > 0 && dy / dt >= fastVelocityPxPerMs) || (lastScrollAt !== null && dy >= fastJumpPx);
			lastScrollTop = currentScrollTop;
			lastScrollAt = currentAt;
			if (isFast) {
				fastScrolling = true;
				scheduleSettleTimer();
			}
		}
		scheduleNotify();
	};

	const detachScroller = () => {
		if (scroller) {
			scroller.removeEventListener('scroll', onScroll);
		}
		if (resizeObserver) {
			resizeObserver.disconnect();
			resizeObserver = null;
		}
		disconnectIntersectionObserver();
		scroller = null;
	};

	const attachScroller = (el: HTMLElement | null) => {
		if (disposed || scroller === el) return;
		detachScroller();
		scroller = el;
		if (scroller) {
			lastScrollTop = scroller.scrollTop;
			lastScrollAt = null;
			scroller.addEventListener('scroll', onScroll, { passive: true });
			if (typeof window !== 'undefined' && typeof window.ResizeObserver !== 'undefined') {
				resizeObserver = new window.ResizeObserver(() => {
					if (disposed || !active) return;
					evaluatePendingHeaders();
					scheduleNotify();
				});
				resizeObserver.observe(scroller);
			}
			evaluatePendingHeaders();
			scheduleNotify();
		}
	};

	const setActive = (nextActive: boolean) => {
		if (disposed || active === nextActive) return;
		active = nextActive;
		if (!active) {
			clearSettleTimer();
			clearRaf();
			fastScrolling = false;
			lastScrollAt = null;
		} else {
			lastScrollTop = scroller?.scrollTop ?? 0;
			lastScrollAt = null;
			evaluatePendingHeaders();
			scheduleNotify();
		}
	};

	const subscribe = (listener: () => void): (() => void) => {
		if (disposed) return () => {};
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	};

	const observeHeader = (el: HTMLElement, onReveal: () => void): (() => void) => {
		if (disposed) return () => {};
		pendingHeaders.set(el, onReveal);
		if (active) {
			if (scroller && scroller.clientHeight > 0) {
				ensureIntersectionObserver();
				evaluateHeaderElement(el, scroller.getBoundingClientRect());
			} else {
				evaluateHeaderElement(el, null);
			}
		}
		return () => {
			pendingHeaders.delete(el);
			if (observedHeaders.delete(el)) {
				intersectionObserver?.unobserve(el);
			}
		};
	};

	const notifyLayoutChanged = () => {
		if (disposed || !active) return;
		scheduleNotify();
	};

	const reset = () => {
		if (disposed) return;
		clearSettleTimer();
		clearRaf();
		fastScrolling = false;
		lastScrollTop = scroller?.scrollTop ?? 0;
		lastScrollAt = null;
		if (active) {
			evaluatePendingHeaders();
			notifyListeners();
		}
	};

	const dispose = () => {
		if (disposed) return;
		disposed = true;
		clearSettleTimer();
		clearRaf();
		detachScroller();
		pendingHeaders.clear();
		listeners.clear();
	};

	return {
		attachScroller,
		setActive,
		subscribe,
		isFastScrolling: () => fastScrolling,
		getScroller: () => scroller,
		observeHeader,
		notifyLayoutChanged,
		reset,
		dispose,
	};
}
