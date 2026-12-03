/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
import {
	easeOutQuart,
	lerp,
	runPakkiTween,
	shouldAnimatePakki,
} from '../../core/motion.js';
import type { RefObject } from 'react';
import type { PakkiMotionHandle } from '../../core/motion.js';

export type HeightCollapseOptions = {
	containerEl: RefObject<HTMLElement | null>;
	scrollAnchorEl?: RefObject<HTMLElement | null>;
	collapsedHeight?: () => number;
	expandDurationMs?: number;
	collapseDurationMs?: number;
	onCollapsedStyleReset?: () => void;
};

function findNearestVerticalScroller(el: HTMLElement | null): HTMLElement | null {
	let cur = el?.parentElement ?? null;
	while (cur) {
		const style = window.getComputedStyle(cur);
		const overflowY = style.overflowY;
		if ((overflowY === 'auto' || overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight + 2) {
			return cur;
		}
		cur = cur.parentElement;
	}
	return (window.document.scrollingElement as HTMLElement | null) ?? window.document.documentElement;
}

export function useHeightCollapse(options: HeightCollapseOptions) {
	const motionRef = useRef<PakkiMotionHandle | null>(null);
	const genRef = useRef(0);
	const optionsRef = useRef(options);
	optionsRef.current = options;

	const cancel = useCallback(() => {
		genRef.current += 1;
		if (motionRef.current) {
			motionRef.current.cancel();
			motionRef.current = null;
		}
	}, []);

	useEffect(() => cancel, [cancel]);

	const toggle = useCallback((opts: {
		currentlyExpanded: boolean;
		onStateChange: (expanded: boolean) => void;
	}) => {
		const el = optionsRef.current.containerEl.current;
		if (!el) {
			opts.onStateChange(!opts.currentlyExpanded);
			return;
		}

		cancel();
		const token = ++genRef.current;
		const nextExpanded = !opts.currentlyExpanded;

		if (!shouldAnimatePakki()) {
			opts.onStateChange(nextExpanded);
			el.style.maxHeight = '';
			el.style.height = '';
			el.style.overflow = '';
			return;
		}

		if (nextExpanded) {
			const fromHeight = el.getBoundingClientRect().height;
			opts.onStateChange(true);
			window.requestAnimationFrame(() => {
				if (token !== genRef.current || !el.isConnected) return;
				el.style.maxHeight = 'none';
				el.style.height = 'auto';
				const targetHeight = el.scrollHeight;
				el.style.height = `${fromHeight.toFixed(1)}px`;
				el.style.overflow = 'hidden';

				motionRef.current = runPakkiTween({
					from: 0,
					to: 1,
					durationMs: optionsRef.current.expandDurationMs ?? 340,
					easing: easeOutQuart,
					onUpdate: (p) => {
						if (token !== genRef.current || !el.isConnected) return;
						const cur = lerp(fromHeight, targetHeight, p);
						el.style.height = `${cur.toFixed(1)}px`;
					},
					onComplete: () => {
						if (token !== genRef.current || !el.isConnected) return;
						el.style.maxHeight = '';
						el.style.height = '';
						el.style.overflow = '';
					},
				});
			});
			return;
		}

		const startHeight = el.getBoundingClientRect().height;
		const anchorTarget = optionsRef.current.scrollAnchorEl?.current ?? el;
		const startAnchorTop = anchorTarget.getBoundingClientRect().top;
		const scroller = findNearestVerticalScroller(el);
		const collapsedHeight = optionsRef.current.collapsedHeight?.() ?? Math.round(
			Number.parseFloat(window.getComputedStyle(el).lineHeight || '24') * 6,
		);
		let prevHeight = startHeight;

		el.style.maxHeight = 'none';
		el.style.height = `${startHeight.toFixed(1)}px`;
		el.style.overflow = 'hidden';

		motionRef.current = runPakkiTween({
			from: 0,
			to: 1,
			durationMs: optionsRef.current.collapseDurationMs ?? 300,
			easing: easeOutQuart,
			onUpdate: (p) => {
				if (token !== genRef.current || !el.isConnected) return;
				const nextHeight = lerp(startHeight, collapsedHeight, p);
				const dH = nextHeight - prevHeight;
				prevHeight = nextHeight;
				el.style.height = `${nextHeight.toFixed(1)}px`;
				if (startAnchorTop < 16 && scroller) {
					scroller.scrollTop = Math.max(0, scroller.scrollTop + dH);
				}
			},
			onComplete: () => {
				if (token !== genRef.current || !el.isConnected) return;
				opts.onStateChange(false);
				el.style.maxHeight = '';
				el.style.height = '';
				el.style.overflow = '';
				optionsRef.current.onCollapsedStyleReset?.();
			},
		});
	}, [cancel]);

	return {
		toggle,
		cancel,
	};
}
