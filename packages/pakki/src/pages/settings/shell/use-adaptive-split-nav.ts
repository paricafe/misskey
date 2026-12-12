/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { usePakkiLayoutMotion } from '../../../ui/use-pakki-layout-motion.js';
import { subscribePakkiFontSize } from '../../../core/font-size.js';
import type { PakkiFontPreset } from '../../../core/types.js';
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
	forceNarrow?: boolean;
	animation?: boolean;
	font?: PakkiFontPreset;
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
	const titles = menuDef.flatMap(group => group.title ? [group.title] : []);
	const labels = menuDef.flatMap(group => group.items.map(item => item.text));
	const probe = hostEl?.ownerDocument.createElement('span');
	if (probe) {
		probe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;white-space:pre;width:max-content';
		hostEl?.appendChild(probe);
	}

	function widest(lines: string[], size: string, weight: string): number {
		if (lines.length === 0) return 0;
		if (probe) {
			probe.style.fontSize = size;
			probe.style.fontWeight = weight;
			probe.textContent = lines.join('\n');
			const width = probe.getBoundingClientRect().width;
			if (width > 0) return width;
		}
		return Math.max(...lines.map(estimateTextWidthPx));
	}

	try {
		const maxTextWidth = Math.max(widest(titles, '0.85em', '600') - 24, widest(labels, '0.9em', '700'));
		return Math.max(120, Math.ceil(maxTextWidth + 68 + extraChromePx + 4));
	} finally {
		probe?.remove();
	}
}

const narrowLayout: SplitNavLayoutState = { mode: 'narrow', navWidthPx: null };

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
		forceNarrow = false,
		font,
	} = opts;

	// Root routes redirect on wide layouts, so an unmeasured container must stay narrow.
	const [measuredLayout, setLayout] = useState<SplitNavLayoutState | null>(null);
	const fullWidth = useRef<number | null>(null);

	const updateForWidth = useCallback((containerWidth: number) => {
		if (containerWidth < narrowThreshold) {
			setLayout(narrowLayout);
			return;
		}
		const fullNavWidth = fullWidth.current ??= measureSplitNavWidth(menuDef, containerRef.current, extraChromePx);
		setLayout((prev) => {
			const next = resolveSplitNavLayout({
				containerWidth,
				fullNavWidth,
				prevMode: prev?.mode ?? narrowLayout.mode,
				narrowThreshold,
				minMainWidth,
				gapWidth,
				hysteresisPx,
				iconNavWidth,
			});
			return prev?.mode === next.mode && prev.navWidthPx === next.navWidthPx ? prev : next;
		});
	}, [containerRef, extraChromePx, gapWidth, hysteresisPx, iconNavWidth, menuDef, minMainWidth, narrowThreshold]);

	const recalculate = useCallback(() => {
		fullWidth.current = null;
		updateForWidth(forceNarrow ? 0 : containerRef.current?.getBoundingClientRect().width ?? 0);
	}, [containerRef, forceNarrow, updateForWidth]);

	useLayoutEffect(() => {
		recalculate();
		const el = containerRef.current;
		if (!el || forceNarrow) return;

		const observer = typeof window.ResizeObserver === 'function'
			? new window.ResizeObserver(([entry]) => {
				if (entry) updateForWidth(entry.borderBoxSize?.[0]?.inlineSize ?? el.getBoundingClientRect().width);
			})
			: null;
		const onResize = () => updateForWidth(el.getBoundingClientRect().width);
		if (observer) observer.observe(el);
		else window.addEventListener('resize', onResize);
		const unsubscribe = subscribePakkiFontSize(recalculate);
		el.ownerDocument.fonts?.addEventListener?.('loadingdone', recalculate);

		return () => {
			observer?.disconnect();
			window.removeEventListener('resize', onResize);
			unsubscribe();
			el.ownerDocument.fonts?.removeEventListener?.('loadingdone', recalculate);
		};
	}, [containerRef, font, forceNarrow, recalculate, updateForWidth]);

	const layout = forceNarrow ? narrowLayout : measuredLayout ?? narrowLayout;
	usePakkiLayoutMotion(containerRef, layout.mode, measuredLayout != null && opts.animation !== false);
	return {
		layout,
		narrow: layout.mode === 'narrow',
		iconOnly: layout.mode === 'wide-icons',
		recalculate,
	};
}
