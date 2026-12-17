<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="rootEl" data-virtual-list :data-total-items="items.length" :class="$style.root" @virtual-list-focus="onVirtualListFocus">
	<div v-if="topSpacer > 0" aria-hidden="true" :style="{ height: `${topSpacer}px` }"></div>
	<template v-for="{ item, index, gapBefore } in visibleItems" :key="item.id">
		<div v-if="gapBefore > 0" aria-hidden="true" :style="{ height: `${gapBefore}px` }"></div>
		<div
		:ref="getItemRefCallback(item.id)"
		:data-virtual-item="item.id"
		:data-scroll-anchor="item.id"
		:class="$style.item"
		:style="{ paddingBottom: `${gap}px` }"
		@focusin="focusedId = item.id"
		@focusout="onFocusOut"
	>
		<slot :item="item" :index="index"></slot>
		</div>
	</template>
	<div aria-hidden="true" :style="{ height: `${bottom}px` }"></div>
</div>
</template>

<script lang="ts" setup generic="T extends { id: string }">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { getScrollContainer } from '@@/js/scroll.js';
import { focusOrScroll, isFocusable } from '@/utility/focus.js';
import { VirtualListLayout } from '@/utility/virtual-list.js';

const props = withDefaults(defineProps<{
	items: T[];
	estimatedHeight?: number;
	overscan?: number;
	gap?: number;
	animate?: boolean;
	reversed?: boolean;
	suppressAnchoring?: boolean;
}>(), {
	estimatedHeight: 200,
	overscan: 1400,
	gap: 0,
	animate: false,
	reversed: false,
	suppressAnchoring: false,
});

defineSlots<{ default?: (props: { item: T; index: number }) => void }>();

const rootEl = useTemplateRef('rootEl');
const layout = new VirtualListLayout(props.estimatedHeight + props.gap);
const listRevision = ref(0);
const measureRevision = ref(0);
const viewport = shallowRef({ top: 0, height: 800 });
const fastScrollDir = ref<-1 | 0 | 1>(0);
const range = computed<{ start: number; end: number; listRev: number }>((previous) => {
	const listRev = listRevision.value;
	void measureRevision.value;
	const extra = fastScrollDir.value !== 0 ? Math.round(props.overscan * 1.25) : 0;
	const overscanBefore = props.overscan + (fastScrollDir.value === -1 ? extra : 0);
	const overscanAfter = props.overscan + (fastScrollDir.value === 1 ? extra : 0);
	const next = layout.range(viewport.value.top, viewport.value.height, overscanBefore, overscanAfter);
	if (previous && previous.start === next.start && previous.end === next.end && previous.listRev === listRev) {
		return previous;
	}
	return { start: next.start, end: next.end, listRev };
});
const focusedId = ref<string | null>(null);
const extraFocusIdx = computed(() => {
	void listRevision.value;
	return focusedId.value != null ? layout.indexOf(focusedId.value) : -1;
});
const hasExtraFocusBefore = computed(() => extraFocusIdx.value >= 0 && extraFocusIdx.value < range.value.start);
const hasExtraFocusAfter = computed(() => extraFocusIdx.value >= 0 && extraFocusIdx.value >= range.value.end);

const topSpacer = computed(() => {
	void listRevision.value;
	void measureRevision.value;
	if (hasExtraFocusBefore.value) {
		return layout.offset(extraFocusIdx.value);
	}
	return range.value.start < range.value.end ? layout.offset(range.value.start) : 0;
});

const visibleItems = computed(() => {
	const start = range.value.start;
	const end = range.value.end;
	const focusIdx = extraFocusIdx.value;
	const extraBefore = hasExtraFocusBefore.value;
	const extraAfter = hasExtraFocusAfter.value;
	if (extraBefore || extraAfter) {
		void measureRevision.value;
	}
	const count = end - start + (extraBefore || extraAfter ? 1 : 0);
	const result = new Array<{ item: T; index: number; gapBefore: number }>(count);

	let cursor = 0;
	let previousEnd = 0;

	if (extraBefore) {
		previousEnd = layout.offset(focusIdx + 1);
		result[cursor++] = { item: props.items[focusIdx], index: focusIdx, gapBefore: 0 };
	}

	if (end > start) {
		const rangeStartOffset = layout.offset(start);
		const firstGap = extraBefore ? Math.max(0, rangeStartOffset - previousEnd) : 0;
		for (let index = start; index < end; index++) {
			result[cursor++] = {
				item: props.items[index],
				index,
				gapBefore: index === start ? firstGap : 0,
			};
		}
		previousEnd = layout.offset(end);
	}

	if (extraAfter) {
		const offsetStart = layout.offset(focusIdx);
		result[cursor++] = {
			item: props.items[focusIdx],
			index: focusIdx,
			gapBefore: Math.max(0, offsetStart - previousEnd),
		};
	}

	return result;
});
const bottom = computed(() => {
	void listRevision.value;
	void measureRevision.value;
	const items = visibleItems.value;
	const lastIndex = items.length > 0 ? items[items.length - 1].index : -1;
	return layout.totalHeight - layout.offset(lastIndex + 1);
});

function onFocusOut(event: FocusEvent) {
	if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return;
	focusedId.value = null;
}

function findFocusableInRow(row: HTMLElement): HTMLElement | null {
	for (const child of Array.from(row.children)) {
		if (isFocusable(child)) return child;
	}
	const candidate = row.querySelector<HTMLElement>('[tabindex="0"]');
	return isFocusable(candidate) ? candidate : null;
}

async function onVirtualListFocus(event: Event) {
	const customEvent = event as CustomEvent<{ fromId: string; direction: -1 | 1; scroll: boolean }>;
	const detail = customEvent.detail;
	if (!detail) return;
	const currentIndex = layout.indexOf(detail.fromId);
	if (currentIndex < 0) return;

	for (let index = currentIndex + detail.direction; index >= 0 && index < props.items.length; index += detail.direction) {
		const target = props.items[index];
		customEvent.preventDefault();
		focusedId.value = target.id;
		await nextTick();
		if (!active) return;
		const row = elements.get(target.id);
		if (!row) continue;
		const focusable = findFocusableInRow(row);
		if (focusable) {
			focusOrScroll(focusable, detail.scroll);
			updateViewport();
			return;
		}
	}
}

const elements = new Map<string, HTMLElement>();
const animations = new Map<HTMLElement, Animation>();
const itemRefCallbacks = new Map<string, (el: Element | ComponentPublicInstance | null) => void>();
const everInTopSpacer = new Set<string>();
const freshFlowUntil = new Map<string, number>();
let scrollContainer: HTMLElement | null = null;
let observer: ResizeObserver | null = null;
let frame: number | null = null;
let freshFlowFrame: number | null = null;
let freshFlowTick = 0;
let scrollDirty = false;
let active = false;
let activated = false;
let wasDeactivated = false;
let pendingDeactivatedScrollDelta = 0;
let pendingActiveScrollDelta = 0;
let pendingActiveScrollScheduled = false;
let lastViewportTop: number | null = null;
let lastViewportTime = 0;
let fastScrollResetTimer: number | null = null;
let anchoringSuppressed = false;

function cancelFreshFlowFrame(): void {
	if (freshFlowFrame != null) {
		window.cancelAnimationFrame(freshFlowFrame);
		freshFlowFrame = null;
	}
}

// Expire each item after 2 rAF ticks so Frame N's ResizeObserver (which runs after Frame N's rAF) still sees it.
function scheduleFreshFlowStep(): void {
	if (freshFlowFrame != null || freshFlowUntil.size === 0) return;
	freshFlowFrame = window.requestAnimationFrame(() => {
		freshFlowFrame = null;
		freshFlowTick++;
		for (const [id, expiry] of freshFlowUntil) {
			if (expiry <= freshFlowTick) freshFlowUntil.delete(id);
		}
		if (freshFlowUntil.size > 0) scheduleFreshFlowStep();
	});
}

function isAnchoringSuppressed(): boolean {
	return props.suppressAnchoring || anchoringSuppressed;
}

function setAnchoringSuppressed(suppressed: boolean): void {
	anchoringSuppressed = suppressed;
	if (suppressed) {
		pendingActiveScrollDelta = 0;
	} else {
		updateViewport();
	}
}

function getItemRefCallback(id: string) {
	let cb = itemRefCallbacks.get(id);
	if (cb === undefined) {
		cb = (el: Element | ComponentPublicInstance | null) => setItemElement(id, el);
		itemRefCallbacks.set(id, cb);
	}
	return cb;
}

function updateViewport(knownRootRect?: DOMRect) {
	if (!rootEl.value || !active) return;
	const rect = knownRootRect ?? rootEl.value.getBoundingClientRect();
	if (rect.width === 0 && rect.height === 0) return;
	const top = rect.top;
	const containerTop = scrollContainer ? scrollContainer.getBoundingClientRect().top + scrollContainer.clientTop : 0;
	const nextTop = containerTop - top;
	const nextHeight = scrollContainer?.clientHeight ?? window.innerHeight;
	if (viewport.value.top !== nextTop || viewport.value.height !== nextHeight) {
		const now = performance.now();
		if (lastViewportTop != null && nextTop !== lastViewportTop) {
			const delta = nextTop - lastViewportTop;
			const dt = Math.max(1, now - lastViewportTime);
			const speedPxPerSec = (Math.abs(delta) / dt) * 1000;
			if (Math.abs(delta) >= 60 && (speedPxPerSec >= 600 || Math.abs(delta) >= 140)) {
				fastScrollDir.value = delta > 0 ? 1 : -1;
				if (fastScrollResetTimer != null) {
					window.clearTimeout(fastScrollResetTimer);
				}
				fastScrollResetTimer = window.setTimeout(() => {
					fastScrollResetTimer = null;
					fastScrollDir.value = 0;
				}, 300);
			}
		}
		lastViewportTop = nextTop;
		lastViewportTime = now;
		viewport.value = { top: nextTop, height: nextHeight };
	}
}

function scheduleViewport() {
	if (!active) return;
	if (frame == null) {
		updateViewport();
		frame = window.requestAnimationFrame(() => {
			frame = null;
			if (scrollDirty) {
				scrollDirty = false;
				updateViewport();
			}
		});
	} else {
		scrollDirty = true;
	}
}

function scheduleActiveScrollDelta(delta: number): void {
	pendingActiveScrollDelta += delta;
	if (pendingActiveScrollScheduled) return;
	pendingActiveScrollScheduled = true;
	nextTick(() => {
		pendingActiveScrollScheduled = false;
		const totalDelta = pendingActiveScrollDelta;
		pendingActiveScrollDelta = 0;
		if (totalDelta === 0 || !active || isAnchoringSuppressed()) return;
		if (scrollContainer) scrollContainer.scrollTop += totalDelta;
		else window.scrollBy(0, totalDelta);
		updateViewport();
	});
}

function changeLayout(change: () => boolean | void, knownRootRect?: DOMRect) {
	updateViewport(knownRootRect);
	const suppress = isAnchoringSuppressed();
	const top = viewport.value.top + (props.reversed ? -pendingActiveScrollDelta : pendingActiveScrollDelta);
	const beforeTotalHeight = layout.totalHeight;
	const pinnedAtReversedEdge = !suppress && props.reversed && (
		scrollContainer != null
			? -scrollContainer.scrollTop <= 0
			: beforeTotalHeight - (top + viewport.value.height) <= 0
	);
	const anchor = suppress
		? null
		: (props.reversed
			? (!pinnedAtReversedEdge ? layout.anchor(Math.max(0, top)) : null)
			: (top > 0 ? layout.anchor(top) : null));
	if (change() === false) return;
	measureRevision.value++;
	if (suppress) return;
	if (props.reversed) {
		if (pinnedAtReversedEdge) {
			const heightDelta = layout.totalHeight - beforeTotalHeight;
			if (heightDelta !== 0) {
				viewport.value = { ...viewport.value, top: Math.max(0, top + heightDelta) };
			}
			return;
		}
		const position = anchor && layout.position(anchor);
		if (position == null) return;
		const beforeFromBottom = beforeTotalHeight - Math.max(0, top);
		const afterFromBottom = layout.totalHeight - position;
		const deltaFromBottom = afterFromBottom - beforeFromBottom;
		const deltaTop = position - top;
		if (deltaTop !== 0) {
			viewport.value = { ...viewport.value, top: top + deltaTop };
		}
		if (deltaFromBottom !== 0) {
			if (!active) {
				if (!isAnchoringSuppressed()) {
					pendingDeactivatedScrollDelta -= deltaFromBottom;
				}
			} else {
				scheduleActiveScrollDelta(-deltaFromBottom);
			}
		}
		return;
	}
	const position = anchor && layout.position(anchor);
	const delta = position == null ? 0 : position - top;
	if (delta !== 0) {
		viewport.value = { ...viewport.value, top: top + delta };
		if (!active) {
			if (!isAnchoringSuppressed()) {
				pendingDeactivatedScrollDelta += delta;
			}
		} else {
			scheduleActiveScrollDelta(delta);
		}
	}
}

function cancelAnimations() {
	for (const animation of animations.values()) animation.cancel();
	animations.clear();
}

function animateElement(el: HTMLElement, keyframes: Keyframe[]) {
	const animation = el.animate(keyframes, { duration: 700, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
	animations.set(el, animation);
	animation.onfinish = animation.oncancel = () => {
		if (animations.get(el) === animation) animations.delete(el);
	};
}

watch(() => range.value.start, (start) => {
	if (start <= 0) return;
	const limit = Math.min(start, props.items.length);
	for (let i = 0; i < limit; i++) {
		everInTopSpacer.add(props.items[i].id);
	}
}, { flush: 'sync' });

watch(() => props.items, (items, previous = []) => {
	if (items.length === 0) {
		pendingDeactivatedScrollDelta = 0;
		pendingActiveScrollDelta = 0;
		everInTopSpacer.clear();
		freshFlowUntil.clear();
	}
	const ids = new Array<string>(items.length);
	let sameIds = items.length === previous.length && (items.length > 0 || listRevision.value > 0);
	for (let i = 0; i < items.length; i++) {
		const id = items[i].id;
		ids[i] = id;
		if (sameIds && previous[i]?.id !== id) {
			sameIds = false;
		}
	}
	if (sameIds) return;

	if (itemRefCallbacks.size > items.length || everInTopSpacer.size > items.length) {
		const activeIds = new Set(ids);
		for (const id of itemRefCallbacks.keys()) {
			if (!activeIds.has(id)) itemRefCallbacks.delete(id);
		}
		for (const id of everInTopSpacer) {
			if (!activeIds.has(id)) everInTopSpacer.delete(id);
		}
		for (const id of freshFlowUntil.keys()) {
			if (!activeIds.has(id)) freshFlowUntil.delete(id);
		}
	}

	const previousHead = previous[0]?.id;
	const prependCount = previousHead == null ? 0 : items.findIndex(item => item.id === previousHead);
	let positions: Map<string, number> | null = null;
	if (active && props.animate && prependCount > 0) {
		positions = new Map<string, number>();
		for (const [id, el] of elements) {
			positions.set(id, el.getBoundingClientRect().top);
		}
		cancelAnimations();
	}
	changeLayout(() => {
		layout.update(ids);
		listRevision.value++;
	});
	if (!positions) return;
	const prepended = new Set<string>();
	for (let i = 0; i < prependCount; i++) {
		prepended.add(ids[i]);
	}
	nextTick(() => {
		if (!active || !props.animate) return;
		const measured: { id: string; el: HTMLElement; top: number; height: number }[] = [];
		for (const [id, el] of elements) {
			const rect = el.getBoundingClientRect();
			measured.push({ id, el, top: rect.top, height: rect.height });
		}
		for (let i = 0; i < measured.length; i++) {
			const { id, el, top, height } = measured[i];
			if (prepended.has(id)) {
				animateElement(el, [
					{ opacity: 0, transform: `translateY(${-Math.min(64, height)}px)` },
					{ opacity: 1, transform: 'translateY(0)' },
				]);
			} else {
				const before = positions.get(id);
				if (before != null && before !== top) {
					animateElement(el, [{ transform: `translateY(${before - top}px)` }, { transform: 'translateY(0)' }]);
				}
			}
		}
	});
}, { immediate: true });

watch(() => props.animate, enabled => {
	if (!enabled) cancelAnimations();
});

watch(() => props.suppressAnchoring, suppressed => {
	if (!suppressed) updateViewport();
});

function setItemElement(id: string, el: Element | ComponentPublicInstance | null) {
	const previous = elements.get(id);
	if (previous === el) return;
	if (previous) {
		observer?.unobserve(previous);
		animations.get(previous)?.cancel();
	}
	if (el instanceof HTMLElement) {
		elements.set(id, el);
		if (!props.reversed && !layout.hasMeasured(id) && !everInTopSpacer.has(id)) {
			freshFlowUntil.set(id, freshFlowTick + 2);
			if (active) scheduleFreshFlowStep();
		}
		if (active) observer?.observe(el);
	} else {
		elements.delete(id);
		itemRefCallbacks.delete(id);
		freshFlowUntil.delete(id);
	}
}

function start() {
	if (active || !rootEl.value) return;
	const reactivating = wasDeactivated;
	wasDeactivated = false;
	active = true;
	scrollContainer = getScrollContainer(rootEl.value.parentElement);
	if (pendingDeactivatedScrollDelta !== 0) {
		const delta = pendingDeactivatedScrollDelta;
		pendingDeactivatedScrollDelta = 0;
		if (!isAnchoringSuppressed()) {
			if (scrollContainer) scrollContainer.scrollTop += delta;
			else window.scrollBy(0, delta);
		}
	}
	if (reactivating && elements.size > 0 && !props.reversed) {
		const rootRect = rootEl.value.getBoundingClientRect();
		if (rootRect.width > 0 || rootRect.height > 0) {
			const top = viewport.value.top;
			const anchor = !isAnchoringSuppressed() && top > 0 ? layout.anchor(top) : null;
			let changed = false;
			for (const [id, el] of elements) {
				const rect = el.getBoundingClientRect();
				if (rect.width === 0 && rect.height === 0) continue;
				changed = layout.measure(id, rect.height) || changed;
			}
			if (changed) {
				measureRevision.value++;
				const position = anchor && layout.position(anchor);
				const delta = position == null ? 0 : position - top;
				if (delta !== 0) {
					viewport.value = { ...viewport.value, top: top + delta };
					if (scrollContainer) scrollContainer.scrollTop += delta;
					else window.scrollBy(0, delta);
				}
			}
		}
	}
	observer = new ResizeObserver(entries => {
		if (!rootEl.value) return;
		const rootRect = rootEl.value.getBoundingClientRect();
		if (rootRect.width === 0 && rootRect.height === 0) return;
		let freshChanged = false;
		const anchoredMeasures: { id: string; height: number }[] = [];
		for (const entry of entries) {
			const el = entry.target as HTMLElement;
			const id = el.dataset.virtualItem;
			if (!id) continue;
			const borderBox = entry.borderBoxSize?.[0];
			let width: number;
			let height: number;
			if (borderBox != null) {
				width = borderBox.inlineSize;
				height = borderBox.blockSize;
			} else {
				const rect = el.getBoundingClientRect();
				width = rect.width;
				height = rect.height;
			}
			if (width === 0 && height === 0) continue;
			// Items mounted directly in DOM flow (never virtualized into topSpacer) already have
			// their real height reflected in the live scroll position on initial measurement.
			if (freshFlowUntil.delete(id) && !everInTopSpacer.has(id)) {
				freshChanged = layout.measure(id, height) || freshChanged;
			} else {
				anchoredMeasures.push({ id, height });
			}
		}
		if (anchoredMeasures.length > 0) {
			changeLayout(() => {
				let changed = false;
				for (let i = 0; i < anchoredMeasures.length; i++) {
					const m = anchoredMeasures[i];
					changed = layout.measure(m.id, m.height) || changed;
				}
				return changed || freshChanged;
			}, rootRect);
		} else if (freshChanged) {
			updateViewport(rootRect);
			measureRevision.value++;
		}
	});
	for (const el of elements.values()) observer.observe(el);
	if (freshFlowUntil.size > 0) scheduleFreshFlowStep();
	observer.observe(rootEl.value);
	if (scrollContainer) observer.observe(scrollContainer);
	(scrollContainer ?? window).addEventListener('scroll', scheduleViewport, { passive: true });
	window.addEventListener('resize', scheduleViewport, { passive: true });
	updateViewport();
}

function stop() {
	active = false;
	scrollDirty = false;
	lastViewportTop = null;
	if (fastScrollResetTimer != null) {
		window.clearTimeout(fastScrollResetTimer);
		fastScrollResetTimer = null;
	}
	fastScrollDir.value = 0;
	cancelAnimations();
	observer?.disconnect();
	observer = null;
	(scrollContainer ?? window).removeEventListener('scroll', scheduleViewport);
	window.removeEventListener('resize', scheduleViewport);
	if (frame != null) window.cancelAnimationFrame(frame);
	frame = null;
	cancelFreshFlowFrame();
	freshFlowUntil.clear();
	pendingActiveScrollDelta = 0;
}

onMounted(() => {
	activated = true;
	start();
});
onActivated(() => {
	activated = true;
	nextTick(() => {
		if (activated) start();
	});
});
onDeactivated(() => {
	activated = false;
	wasDeactivated = true;
	stop();
});
onBeforeUnmount(() => {
	activated = false;
	wasDeactivated = false;
	pendingDeactivatedScrollDelta = 0;
	stop();
});

defineExpose({
	setAnchoringSuppressed,
});
</script>

<style lang="scss" module>
.root {
	overflow-anchor: none;
}

.item {
	display: flow-root;
	box-sizing: border-box;
	contain: style;
}
</style>
