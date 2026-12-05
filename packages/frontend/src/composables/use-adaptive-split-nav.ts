/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, onActivated, onMounted, onUnmounted, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import type { SuperMenuDef } from '@/components/MkSuperMenu.vue';

export type SplitNavMode = 'wide-full' | 'wide-icons' | 'narrow';

export type SplitNavLayoutState = {
	mode: SplitNavMode;
	navWidthPx: number | null;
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

export function measureSuperMenuFullNavWidth(
	menuDef: readonly SuperMenuDef[],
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

export function useAdaptiveSplitNav(
	containerRef: Ref<HTMLElement | null>,
	menuDef: ComputedRef<SuperMenuDef[]> | Ref<SuperMenuDef[]>,
	opts: UseAdaptiveSplitNavOptions = {},
): {
	layout: Ref<SplitNavLayoutState>;
	narrow: ComputedRef<boolean>;
	iconOnly: ComputedRef<boolean>;
	recalculate: () => void;
} {
	const {
		narrowThreshold = 600,
		minMainWidth = 450,
		gapWidth = 16,
		hysteresisPx = 12,
		iconNavWidth = 56,
		extraChromePx = 0,
		initialNarrow = false,
	} = opts;

	const initialMode: SplitNavMode = initialNarrow ? 'narrow' : 'wide-full';
	const fullNavWidth = ref(measureSuperMenuFullNavWidth(menuDef.value, null, extraChromePx));
	const containerWidth = ref(initialNarrow ? 0 : Math.max(narrowThreshold, fullNavWidth.value + gapWidth + minMainWidth));
	const layout = ref<SplitNavLayoutState>({
		mode: initialMode,
		navWidthPx: initialMode === 'narrow' ? null : fullNavWidth.value,
	});

	let disposed = false;

	const applyLayout = (nextContainerWidth: number, nextFullNavWidth: number) => {
		if (disposed) return;
		containerWidth.value = nextContainerWidth;
		fullNavWidth.value = nextFullNavWidth;
		layout.value = resolveSplitNavLayout({
			containerWidth: nextContainerWidth,
			fullNavWidth: nextFullNavWidth,
			prevMode: layout.value.mode,
			narrowThreshold,
			minMainWidth,
			gapWidth,
			hysteresisPx,
			iconNavWidth,
		});
	};

	const recalculate = () => {
		if (disposed) return;
		const el = containerRef.value;
		if (!el) return;
		const measuredContainerW = el.offsetWidth;
		const measuredFullW = measureSuperMenuFullNavWidth(menuDef.value, el, extraChromePx);
		applyLayout(measuredContainerW, measuredFullW);
	};

	const ro = typeof ResizeObserver !== 'undefined'
		? new ResizeObserver((entries) => {
			if (disposed || entries.length === 0) return;
			const entry = entries[0];
			const inlineSize = entry.borderBoxSize?.[0]?.inlineSize ?? containerRef.value?.offsetWidth ?? 0;
			const measuredFullW = measureSuperMenuFullNavWidth(menuDef.value, containerRef.value, extraChromePx);
			applyLayout(inlineSize, measuredFullW);
		})
		: null;

	onMounted(() => {
		const el = containerRef.value;
		if (!el) return;
		ro?.observe(el);
		recalculate();
		void window.document.fonts?.ready.then(() => {
			recalculate();
		});
	});

	onActivated(() => {
		recalculate();
	});

	onUnmounted(() => {
		disposed = true;
		ro?.disconnect();
	});

	watch(menuDef, () => {
		recalculate();
	});

	return {
		layout,
		narrow: computed(() => layout.value.mode === 'narrow'),
		iconOnly: computed(() => layout.value.mode === 'wide-icons'),
		recalculate,
	};
}
