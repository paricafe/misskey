<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="rootEl" data-virtual-list :data-total-items="items.length" :class="$style.root" @virtual-list-focus="onVirtualListFocus">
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
}>(), {
	estimatedHeight: 200,
	overscan: 600,
	gap: 0,
	animate: false,
	reversed: false,
});

defineSlots<{ default?: (props: { item: T; index: number }) => void }>();

const rootEl = useTemplateRef('rootEl');
const layout = new VirtualListLayout(props.estimatedHeight + props.gap);
const revision = ref(0);
const viewport = shallowRef({ top: 0, height: 800 });
const range = computed<{ start: number; end: number; revision: number }>((previous) => {
	const rev = revision.value;
	const next = layout.range(viewport.value.top, viewport.value.height, props.overscan);
	if (previous && previous.start === next.start && previous.end === next.end && previous.revision === rev) {
		return previous;
	}
	return { start: next.start, end: next.end, revision: rev };
});
const focusedId = ref<string | null>(null);
const visibleItems = computed(() => {
	const start = range.value.start;
	const end = range.value.end;
	const extraFocusIdx = focusedId.value != null ? layout.indexOf(focusedId.value) : -1;
	const hasExtraFocus = extraFocusIdx >= 0 && (extraFocusIdx < start || extraFocusIdx >= end);
	const count = end - start + (hasExtraFocus ? 1 : 0);
	const result = new Array<{ item: T; index: number; gapBefore: number }>(count);

	let cursor = 0;
	let previousEnd = 0;

	if (hasExtraFocus && extraFocusIdx < start) {
		const offsetStart = layout.offset(extraFocusIdx);
		const offsetEnd = layout.offset(extraFocusIdx + 1);
		result[cursor++] = { item: props.items[extraFocusIdx], index: extraFocusIdx, gapBefore: offsetStart - previousEnd };
		previousEnd = offsetEnd;
	}

	if (end > start) {
		let curOffset = layout.offset(start);
		for (let index = start; index < end; index++) {
			const nextOffset = layout.offset(index + 1);
			result[cursor++] = { item: props.items[index], index, gapBefore: curOffset - previousEnd };
			previousEnd = nextOffset;
			curOffset = nextOffset;
		}
	}

	if (hasExtraFocus && extraFocusIdx >= end) {
		const offsetStart = layout.offset(extraFocusIdx);
		result[cursor++] = { item: props.items[extraFocusIdx], index: extraFocusIdx, gapBefore: offsetStart - previousEnd };
	}

	return result;
});
const bottom = computed(() => {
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
let scrollContainer: HTMLElement | null = null;
let observer: ResizeObserver | null = null;
let frame: number | null = null;
let active = false;
let activated = false;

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
		viewport.value = { top: nextTop, height: nextHeight };
	}
}

function scheduleViewport() {
	if (frame != null || !active) return;
	frame = window.requestAnimationFrame(() => {
		frame = null;
		updateViewport();
	});
}

function changeLayout(change: () => boolean | void, knownRootRect?: DOMRect) {
	updateViewport(knownRootRect);
	const top = viewport.value.top;
	const beforeTotalHeight = layout.totalHeight;
	const pinnedAtReversedEdge = props.reversed && (
		scrollContainer != null
			? -scrollContainer.scrollTop <= 0
			: beforeTotalHeight - (top + viewport.value.height) <= 0
	);
	const anchor = props.reversed
		? (!pinnedAtReversedEdge ? layout.anchor(Math.max(0, top)) : null)
		: (top > 0 ? layout.anchor(top) : null);
	if (change() === false) return;
	revision.value++;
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
			nextTick(() => {
				if (!active) return;
				if (scrollContainer) scrollContainer.scrollTop -= deltaFromBottom;
				else window.scrollBy(0, -deltaFromBottom);
				updateViewport();
			});
		}
		return;
	}
	const position = anchor && layout.position(anchor);
	const delta = position == null ? 0 : position - top;
	if (delta !== 0) {
		viewport.value = { ...viewport.value, top: top + delta };
		nextTick(() => {
			if (!active) return;
			if (scrollContainer) scrollContainer.scrollTop += delta;
			else window.scrollBy(0, delta);
			updateViewport();
		});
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

watch(() => props.items, (items, previous = []) => {
	const ids = new Array<string>(items.length);
	let sameIds = items.length === previous.length && (items.length > 0 || revision.value > 0);
	for (let i = 0; i < items.length; i++) {
		const id = items[i].id;
		ids[i] = id;
		if (sameIds && previous[i]?.id !== id) {
			sameIds = false;
		}
	}
	if (sameIds) return;

	if (itemRefCallbacks.size > items.length) {
		const activeIds = new Set(ids);
		for (const id of itemRefCallbacks.keys()) {
			if (!activeIds.has(id)) itemRefCallbacks.delete(id);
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
	changeLayout(() => layout.update(ids));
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

function setItemElement(id: string, el: Element | ComponentPublicInstance | null) {
	const previous = elements.get(id);
	if (previous === el) return;
	if (previous) {
		observer?.unobserve(previous);
		animations.get(previous)?.cancel();
	}
	if (el instanceof HTMLElement) {
		elements.set(id, el);
		if (active) observer?.observe(el);
	} else {
		elements.delete(id);
		itemRefCallbacks.delete(id);
	}
}

function start() {
	if (active || !rootEl.value) return;
	active = true;
	scrollContainer = getScrollContainer(rootEl.value.parentElement);
	observer = new ResizeObserver(entries => {
		if (!rootEl.value) return;
		const rootRect = rootEl.value.getBoundingClientRect();
		if (rootRect.width === 0 && rootRect.height === 0) return;
		changeLayout(() => {
			let changed = false;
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
				changed = layout.measure(id, height) || changed;
			}
			return changed;
		}, rootRect);
	});
	for (const el of elements.values()) observer.observe(el);
	observer.observe(rootEl.value);
	if (scrollContainer) observer.observe(scrollContainer);
	(scrollContainer ?? window).addEventListener('scroll', scheduleViewport, { passive: true });
	window.addEventListener('resize', scheduleViewport, { passive: true });
	updateViewport();
}

function stop() {
	active = false;
	cancelAnimations();
	observer?.disconnect();
	observer = null;
	(scrollContainer ?? window).removeEventListener('scroll', scheduleViewport);
	window.removeEventListener('resize', scheduleViewport);
	if (frame != null) window.cancelAnimationFrame(frame);
	frame = null;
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
	stop();
});
onBeforeUnmount(() => {
	activated = false;
	stop();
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
