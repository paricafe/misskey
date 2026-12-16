/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { claimPakkiZIndex } from '../overlays/overlay-stack.js';
import { h } from '../shell/h.js';
import type { RefObject } from 'react';

const HORIZONTAL_SLOPE = Math.tan(40 * Math.PI / 180);

export function isHorizontalSwipe(dx: number, dy: number): boolean {
	return Math.abs(dy) <= Math.abs(dx) * HORIZONTAL_SLOPE;
}

export function isHorizontalFlick(dx: number, dy: number, speed: number): boolean {
	return Math.abs(dx) >= 18 && speed >= 0.24 && isHorizontalSwipe(dx, dy);
}

let horizontalSwipeActive = false;

export function getPakkiHorizontalSwipeActive(): boolean {
	return horizontalSwipeActive;
}

export function setPakkiHorizontalSwipeActive(active: boolean): void {
	horizontalSwipeActive = active;
}

export function getPakkiScrollContainer(el: HTMLElement | null): HTMLElement | null {
	let current = el;
	while (current != null && current.tagName !== 'HTML') {
		const overflowY = window.getComputedStyle(current).getPropertyValue('overflow-y');
		if (overflowY === 'scroll' || overflowY === 'auto') {
			return current;
		}
		current = current.parentElement;
	}
	return null;
}

export function getPakkiStickyTop(el: HTMLElement, container: HTMLElement | null = null, top = 0): number {
	if (!el.parentElement) return top;
	const data = el.dataset.stickyContainerHeaderHeight;
	const nextTop = data ? Number(data) + top : top;
	if (el === container) return nextTop;
	return getPakkiStickyTop(el.parentElement, container, nextTop);
}

export function getPakkiStickyBottom(el: HTMLElement, container: HTMLElement | null = null, bottom = 0): number {
	if (!el.parentElement) return bottom;
	const data = el.dataset.stickyContainerFooterHeight;
	const nextBottom = data ? Number(data) + bottom : bottom;
	if (el === container) return nextBottom;
	return getPakkiStickyBottom(el.parentElement, container, nextBottom);
}

export function scrollPakkiInContainer(el: HTMLElement, options: ScrollToOptions | undefined): void {
	const container = getPakkiScrollContainer(el);
	if (container == null) {
		window.scroll(options);
	} else {
		container.scroll(options);
	}
}

export function scrollPakkiToTop(
	el: HTMLElement,
	options: { behavior?: 'auto' | 'smooth' | 'instant' } = {},
): void {
	scrollPakkiInContainer(el, { top: 0, ...options });
}

function parseColorAlpha(colorStr: string): number {
	const trimmed = colorStr.trim().toLowerCase();
	if (!trimmed || trimmed === 'transparent') return 0;
	const slashMatch = trimmed.match(/\/\s*([0-9.]+%?)\s*\)$/);
	if (slashMatch?.[1]) {
		const raw = slashMatch[1];
		return raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
	}
	const rgbaMatch = trimmed.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)$/);
	if (rgbaMatch?.[1]) {
		return Number.parseFloat(rgbaMatch[1]);
	}
	return 1;
}

export function getEffectiveBgColor(el: Element | null | undefined): string | null {
	let current = el;
	while (current != null) {
		const bg = window.getComputedStyle(current).backgroundColor;
		if (bg && parseColorAlpha(bg) !== 0) {
			return bg;
		}
		current = current.parentElement;
	}
	return null;
}

export function useAdaptiveBorderColor(ref: RefObject<HTMLElement | null>): string | undefined {
	const [borderColor, setBorderColor] = useState<string | undefined>(undefined);

	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;

		const calc = () => {
			const parentBg = getEffectiveBgColor(el.parentElement) ?? 'transparent';
			const myBg = window.getComputedStyle(el).backgroundColor;
			setBorderColor(parentBg === myBg ? 'var(--MI_THEME-divider)' : myBg);
		};

		calc();

		const rootEl = window.document.documentElement;
		const observer = typeof window.MutationObserver === 'function'
			? new window.MutationObserver(calc)
			: null;
		observer?.observe(rootEl, {
			attributes: true,
			attributeFilter: ['data-color-scheme', 'data-pakki-contrast', 'data-pakki-theme-preview', 'data-ui'],
		});
		return () => observer?.disconnect();
	}, [ref]);

	return borderColor;
}

export function PakkiTooltipPortal({
	showing,
	anchorEl,
	text,
	maxWidth = 250,
}: {
	showing: boolean;
	anchorEl: HTMLElement | null;
	text: string;
	maxWidth?: number;
}) {
	const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
	const [zIndex] = useState(() => claimPakkiZIndex('high'));

	useEffect(() => {
		if (!showing || !anchorEl) {
			setPos(null);
			return;
		}
		let rafId: number | null = null;
		const updatePos = () => {
			rafId = null;
			const rect = anchorEl.getBoundingClientRect();
			const left = Math.round(rect.left + rect.width / 2);
			const top = Math.max(8, Math.round(rect.top - 8));
			setPos((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }));
		};
		const scheduleUpdate = () => {
			if (rafId != null) return;
			rafId = window.requestAnimationFrame(updatePos);
		};
		updatePos();
		window.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true });
		window.addEventListener('resize', scheduleUpdate, { passive: true });
		return () => {
			if (rafId != null) window.cancelAnimationFrame(rafId);
			window.removeEventListener('scroll', scheduleUpdate, true);
			window.removeEventListener('resize', scheduleUpdate);
		};
	}, [anchorEl, showing, text]);

	if (!showing || !anchorEl || !pos || typeof window === 'undefined' || !window.document?.body) {
		return null;
	}

	return createPortal(
		h('div', {
			className: '_acrylic _shadow',
			style: {
				position: 'fixed',
				zIndex,
				left: `${pos.left}px`,
				top: `${pos.top}px`,
				transform: 'translate(-50%, -100%)',
				maxWidth: `${maxWidth}px`,
				fontSize: '0.8em',
				padding: '8px 12px',
				boxSizing: 'border-box',
				textAlign: 'center',
				borderRadius: 'var(--pakki-radius-xs)',
				cornerShape: 'var(--pakki-corner)',
				border: 'solid 0.5px var(--MI_THEME-divider)',
				pointerEvents: 'none',
			},
			role: 'tooltip',
		}, h('span', null, text)),
		window.document.body,
	);
}
