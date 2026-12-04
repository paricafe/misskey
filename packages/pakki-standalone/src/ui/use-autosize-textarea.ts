/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

export type AutosizeTextareaOptions = {
	enabled?: boolean;
	minHeight?: number;
	maxHeight?: number;
};

export function useAutosizeTextarea(
	ref: RefObject<HTMLTextAreaElement | null>,
	value: string,
	opts?: AutosizeTextareaOptions,
): void {
	const enabled = opts?.enabled ?? true;
	const minHeight = opts?.minHeight;
	const maxHeight = opts?.maxHeight;

	const resize = useCallback(() => {
		const el = ref.current;
		if (!el) return;
		if (!enabled) {
			el.style.height = '';
			el.style.overflowY = '';
			return;
		}
		const prevScrollTop = el.scrollTop;
		const cs = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
		const borderY = cs && cs.boxSizing === 'border-box'
			? (Number.parseFloat(cs.borderTopWidth) || 0) + (Number.parseFloat(cs.borderBottomWidth) || 0)
			: 0;
		const cssMin = cs ? (Number.parseFloat(cs.minHeight) || 0) : 0;
		const resolvedMin = minHeight ?? cssMin;

		el.style.height = '0px';
		const scrollH = el.scrollHeight;
		if (scrollH === 0 && resolvedMin === 0) {
			el.style.height = '';
			el.style.overflowY = '';
			return;
		}
		const naturalHeight = Math.max(resolvedMin, scrollH + borderY);
		const effectiveMax = maxHeight != null ? Math.max(resolvedMin, maxHeight) : undefined;
		const nextHeight = effectiveMax != null ? Math.min(naturalHeight, effectiveMax) : naturalHeight;
		const shouldScroll = effectiveMax != null && naturalHeight > effectiveMax;

		el.style.height = `${nextHeight}px`;
		el.style.overflowY = shouldScroll ? 'auto' : 'hidden';
		if (shouldScroll) {
			el.scrollTop = prevScrollTop;
		}
	}, [enabled, maxHeight, minHeight, ref]);

	const resizeRef = useRef(resize);
	resizeRef.current = resize;

	useLayoutEffect(() => {
		resize();
	}, [resize, value]);

	useEffect(() => {
		if (!enabled || typeof window === 'undefined') return;
		const el = ref.current;
		if (!el) return;

		let lastWidth = el.getBoundingClientRect().width;
		const handleWidthChange = () => {
			const nextWidth = el.getBoundingClientRect().width;
			if (Math.abs(nextWidth - lastWidth) > 0.5) {
				lastWidth = nextWidth;
				resizeRef.current();
			}
		};

		let ro: ResizeObserver | null = null;
		if (typeof ResizeObserver !== 'undefined') {
			ro = new ResizeObserver(handleWidthChange);
			ro.observe(el);
		}

		window.addEventListener('resize', handleWidthChange);

		return () => {
			ro?.disconnect();
			window.removeEventListener('resize', handleWidthChange);
		};
	}, [enabled, ref]);
}
