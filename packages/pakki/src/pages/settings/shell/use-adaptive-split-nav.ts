/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import type { RefObject } from 'react';

export type SplitNavMode = 'wide-full' | 'wide-icons' | 'narrow';

export type SplitNavLayoutState = {
	mode: SplitNavMode;
	navWidthPx: number | null;
};

export type PakkiSettingsShellNavItem =
	| {
		type?: 'link';
		id?: string;
		to: string;
		icon?: string;
		text: string;
		danger?: boolean;
		active?: boolean;
	}
	| {
		type: 'a';
		id?: string;
		href: string;
		target?: string;
		icon?: string;
		text: string;
		danger?: boolean;
		active?: boolean;
	}
	| {
		type: 'button';
		id?: string;
		icon?: string;
		text: string;
		danger?: boolean;
		active?: boolean;
		action: (anchorEl: HTMLElement | null) => void | Promise<void>;
	};

export type PakkiSettingsShellNavGroup = {
	id?: string;
	title?: string;
	items: readonly PakkiSettingsShellNavItem[];
};

export type ResolveSplitNavLayoutOptions = {
	containerWidth: number;
	fullNavWidth: number;
	prevMode: SplitNavMode;
	narrowThreshold?: number;
	minMainWidth?: number;
	gapWidth?: number;
	hysteresisPx?: number;
	iconNavWidth?: number;
};

export type UseAdaptiveSplitNavOptions = {
	narrowThreshold?: number;
	minMainWidth?: number;
	gapWidth?: number;
	hysteresisPx?: number;
	iconNavWidth?: number;
	extraChromePx?: number;
	initialNarrow?: boolean;
	fallbackNarrowWidth?: number;
};

function estimateTextWidthPx(text: string): number {
	let width = 0;
	for (const ch of text) {
		width += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 14 : 8.5;
	}
	return width;
}

export function resolveSplitNavLayout(opts: ResolveSplitNavLayoutOptions): SplitNavLayoutState {
	const {
		containerWidth,
		fullNavWidth,
		prevMode,
		narrowThreshold = 600,
		minMainWidth = 450,
		gapWidth = 16,
		hysteresisPx = 12,
		iconNavWidth = 56,
	} = opts;

	if (containerWidth < narrowThreshold) {
		return { mode: 'narrow', navWidthPx: null };
	}

	const requiredForFull = fullNavWidth + gapWidth + minMainWidth;
	const shouldUseIcons = prevMode === 'wide-icons'
		? containerWidth < requiredForFull + hysteresisPx
		: containerWidth < requiredForFull;

	if (shouldUseIcons) {
		return { mode: 'wide-icons', navWidthPx: iconNavWidth };
	}

	return { mode: 'wide-full', navWidthPx: fullNavWidth };
}

export function measureSplitNavWidth(
	menuDef: readonly PakkiSettingsShellNavGroup[],
	hostEl: HTMLElement | null,
	extraChromePx = 0,
): number {
	let maxTextWidth = 0;

	if (hostEl && typeof window !== 'undefined' && typeof window.document?.createElement === 'function') {
		const probe = window.document.createElement('span');
		probe.style.position = 'absolute';
		probe.style.left = '-9999px';
		probe.style.top = '-9999px';
		probe.style.visibility = 'hidden';
		probe.style.pointerEvents = 'none';
		probe.style.whiteSpace = 'nowrap';
		probe.style.fontWeight = '700';
		probe.style.fontSize = '0.9em';
		probe.style.lineHeight = '1.25';

		hostEl.appendChild(probe);
		try {
			for (const group of menuDef) {
				if (group.title) {
					probe.style.fontSize = '0.85em';
					probe.style.fontWeight = '600';
					probe.textContent = group.title;
					const titleRectW = probe.getBoundingClientRect().width;
					const titleW = titleRectW > 0 ? Math.max(0, titleRectW - 24) : Math.max(0, estimateTextWidthPx(group.title) - 24);
					if (titleW > maxTextWidth) maxTextWidth = titleW;
				}
				probe.style.fontSize = '0.9em';
				probe.style.fontWeight = '700';
				for (const item of group.items) {
					probe.textContent = item.text;
					const itemRectW = probe.getBoundingClientRect().width;
					const itemW = itemRectW > 0 ? itemRectW : estimateTextWidthPx(item.text);
					if (itemW > maxTextWidth) maxTextWidth = itemW;
				}
			}
		} finally {
			probe.remove();
		}
	} else {
		for (const group of menuDef) {
			if (group.title) {
				const titleW = Math.max(0, estimateTextWidthPx(group.title) - 24);
				if (titleW > maxTextWidth) maxTextWidth = titleW;
			}
			for (const item of group.items) {
				const itemW = estimateTextWidthPx(item.text);
				if (itemW > maxTextWidth) maxTextWidth = itemW;
			}
		}
	}

	return Math.max(120, Math.ceil(maxTextWidth + 68 + extraChromePx + 4));
}

function resolveViewportFallbackWidth(narrowThreshold: number, fallbackNarrowWidth: number): number {
	if (typeof window === 'undefined') {
		return narrowThreshold + 600;
	}
	const mq = typeof window.matchMedia === 'function'
		? window.matchMedia(`(max-width: ${fallbackNarrowWidth}px)`)
		: null;
	if (mq?.matches) {
		return Math.max(0, narrowThreshold - 1);
	}
	const innerW = window.innerWidth;
	if (Number.isFinite(innerW) && innerW > 0) {
		if (innerW <= fallbackNarrowWidth) {
			return Math.max(0, narrowThreshold - 1);
		}
		return innerW;
	}
	return narrowThreshold + 600;
}

export function useAdaptiveSplitNav(
	containerRef: RefObject<HTMLElement | null>,
	menuDef: readonly PakkiSettingsShellNavGroup[],
	opts: UseAdaptiveSplitNavOptions = {},
): {
	layout: SplitNavLayoutState;
	narrow: boolean;
	iconOnly: boolean;
	recalculate: () => void;
} {
	const {
		narrowThreshold = 600,
		minMainWidth = 450,
		gapWidth = 16,
		hysteresisPx = 12,
		iconNavWidth = 56,
		extraChromePx = 0,
		initialNarrow,
		fallbackNarrowWidth = 768,
	} = opts;

	const [layout, setLayout] = useState<SplitNavLayoutState>(() => {
		const estimatedFullW = measureSplitNavWidth(menuDef, null, extraChromePx);
		if (initialNarrow !== undefined) {
			return initialNarrow
				? { mode: 'narrow', navWidthPx: null }
				: { mode: 'wide-full', navWidthPx: estimatedFullW };
		}
		const fallbackW = resolveViewportFallbackWidth(narrowThreshold, fallbackNarrowWidth);
		return resolveSplitNavLayout({
			containerWidth: fallbackW,
			fullNavWidth: estimatedFullW,
			prevMode: 'wide-full',
			narrowThreshold,
			minMainWidth,
			gapWidth,
			hysteresisPx,
			iconNavWidth,
		});
	});

	const updateForWidth = useCallback((measuredContainerW: number, hostEl: HTMLElement | null) => {
		const effectiveW = measuredContainerW > 0
			? measuredContainerW
			: resolveViewportFallbackWidth(narrowThreshold, fallbackNarrowWidth);
		const measuredFullW = measureSplitNavWidth(menuDef, hostEl, extraChromePx);
		setLayout((prev) => {
			const next = resolveSplitNavLayout({
				containerWidth: effectiveW,
				fullNavWidth: measuredFullW,
				prevMode: prev.mode,
				narrowThreshold,
				minMainWidth,
				gapWidth,
				hysteresisPx,
				iconNavWidth,
			});
			if (prev.mode === next.mode && prev.navWidthPx === next.navWidthPx) {
				return prev;
			}
			return next;
		});
	}, [extraChromePx, fallbackNarrowWidth, gapWidth, hysteresisPx, iconNavWidth, menuDef, minMainWidth, narrowThreshold]);

	const recalculate = useCallback(() => {
		const el = containerRef.current;
		const measuredContainerW = el ? el.offsetWidth : 0;
		updateForWidth(measuredContainerW, el);
	}, [containerRef, updateForWidth]);

	useEffect(() => {
		const el = containerRef.current;
		recalculate();

		let ro: ResizeObserver | null = null;
		if (el && typeof window !== 'undefined' && typeof window.ResizeObserver === 'function') {
			ro = new window.ResizeObserver((entries) => {
				if (entries.length === 0) return;
				const entry = entries[0]!;
				const inlineSize = entry.borderBoxSize?.[0]?.inlineSize ?? el.offsetWidth ?? 0;
				updateForWidth(inlineSize, el);
			});
			ro.observe(el);
		}

		let mq: MediaQueryList | null = null;
		const onViewportChange = () => {
			recalculate();
		};
		if (typeof window !== 'undefined') {
			window.addEventListener('resize', onViewportChange, { passive: true });
			if (typeof window.matchMedia === 'function') {
				mq = window.matchMedia(`(max-width: ${fallbackNarrowWidth}px)`);
				mq.addEventListener?.('change', onViewportChange);
			}
			void window.document?.fonts?.ready?.then(() => {
				recalculate();
			});
		}

		return () => {
			ro?.disconnect();
			if (typeof window !== 'undefined') {
				window.removeEventListener('resize', onViewportChange);
			}
			mq?.removeEventListener?.('change', onViewportChange);
		};
	}, [containerRef, fallbackNarrowWidth, recalculate, updateForWidth]);

	return {
		layout,
		narrow: layout.mode === 'narrow',
		iconOnly: layout.mode === 'wide-icons',
		recalculate,
	};
}
