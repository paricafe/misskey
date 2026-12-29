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
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type { ContainerViewportMetrics, VirtualSubAnchor } from '@@/js/dom-scroll-anchor.js';
import {
	captureVirtualSubAnchor,
	computeVirtualSubAnchorDelta,
} from '@@/js/dom-scroll-anchor.js';
import { getScrollContainer, getStickyTop } from '@@/js/scroll.js';
import { VirtualListLayout } from '@@/js/virtual-list-layout.js';
import { DI } from '@/di.js';
import { focusOrScroll, isFocusable } from '@/utility/focus.js';
import {
	buildClassicHistoryScrollKey,
	getClassicSessionHistoryEntryId,
	isClassicMainHistoryRouter,
	peekClassicHistoryScroll,
} from '@/utility/history-scroll-store.js';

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
const injectedRouter = inject(DI.router, null);
const layout = new VirtualListLayout(props.estimatedHeight + props.gap);
const listRevision = ref(0);
const measureRevision = ref(0);
const viewport = shallowRef({ top: 0, height: 800 });
let pendingHistoryAnchorSeeded = false;
let lastSeededHistoryKey: string | null = null;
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
const estimatedInScroll = new Set<string>();
let recordedPrefixLimit = 0;
const initialFlowUntil = new Map<string, number>();
let initialFlowFrame: number | null = null;
let initialFlowTick = 0;
let lastSubAnchor: VirtualSubAnchor | null = null;
let preClampViewportTop: number | null = null;
let lastListOffsetTop: number | null = null;
let scrollContainer: HTMLElement | null = null;
let observer: ResizeObserver | null = null;
let frame: number | null = null;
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

function snapshotHeights(): Map<string, number> {
	return layout.snapshotHeights();
}

function restoreHeights(saved: Iterable<readonly [string, number]>): void {
	layout.restoreHeights(saved);
	measureRevision.value++;
}

function getItemRefCallback(id: string) {
	let cb = itemRefCallbacks.get(id);
	if (cb === undefined) {
		cb = (el: Element | ComponentPublicInstance | null) => setItemElement(id, el);
		itemRefCallbacks.set(id, cb);
	}
	return cb;
}

function recordEstimatedRange(limitIndex: number): void {
	if (props.reversed || limitIndex <= 0) return;
	const limit = Math.min(limitIndex, props.items.length);
	if (limit <= recordedPrefixLimit) return;
	for (let i = recordedPrefixLimit; i < limit; i++) {
		const id = props.items[i]?.id;
		if (id && !layout.hasMeasured(id)) {
			estimatedInScroll.add(id);
			initialFlowUntil.delete(id);
		}
	}
	recordedPrefixLimit = limit;
}

function cancelInitialFlowFrame(): void {
	if (initialFlowFrame != null) {
		window.cancelAnimationFrame(initialFlowFrame);
		initialFlowFrame = null;
	}
}

function scheduleInitialFlowStep(): void {
	if (initialFlowFrame != null || initialFlowUntil.size === 0) return;
	initialFlowFrame = window.requestAnimationFrame(() => {
		initialFlowFrame = null;
		initialFlowTick++;
		for (const [id, expiry] of initialFlowUntil) {
			if (expiry <= initialFlowTick) initialFlowUntil.delete(id);
		}
		if (initialFlowUntil.size > 0) scheduleInitialFlowStep();
	});
}

function refreshSubAnchor(containerMetrics?: ContainerViewportMetrics | null): void {
	if (props.reversed || !active || !rootEl.value || isAnchoringSuppressed() || viewport.value.top <= 0) {
		lastSubAnchor = null;
		return;
	}
	if (rootEl.value.querySelector('[data-virtual-item] [data-scroll-anchor]') == null) {
		lastSubAnchor = null;
		return;
	}
	const stickyTop = getStickyTop(rootEl.value, scrollContainer);
	lastSubAnchor = captureVirtualSubAnchor({
		container: scrollContainer,
		root: rootEl.value,
		stickyInsetStart: stickyTop,
		containerMetrics,
	});
}

function collectAboveListObservedTargets(root: HTMLElement, container: HTMLElement | null): HTMLElement[] {
	if (!container) {
		return window.document.body ? [window.document.body] : [];
	}
	let cur: HTMLElement | null = root;
	while (cur && cur.parentElement && cur.parentElement !== container) {
		cur = cur.parentElement;
	}
	if (!cur || cur.parentElement !== container) return [];
	const targets: HTMLElement[] = [];
	if (cur !== root) targets.push(cur);
	let sib = cur.previousElementSibling;
	while (sib) {
		if (sib instanceof HTMLElement) targets.push(sib);
		sib = sib.previousElementSibling;
	}
	return targets;
}

function updateViewport(knownRootRect?: DOMRect) {
	if (!rootEl.value || !active) return;
	const rect = knownRootRect ?? rootEl.value.getBoundingClientRect();
	if (rect.width === 0 && rect.height === 0) return;
	const top = rect.top;
	const containerRect = scrollContainer ? scrollContainer.getBoundingClientRect() : null;
	const containerTop = scrollContainer && containerRect ? containerRect.top + scrollContainer.clientTop : 0;
	const nextTop = containerTop - top;
	const nextHeight = scrollContainer?.clientHeight ?? window.innerHeight;
	const containerMetrics: ContainerViewportMetrics | null = scrollContainer && containerRect
		? { rawStart: containerTop, height: scrollContainer.clientHeight || containerRect.height }
		: null;
	if (!props.reversed) {
		const curScrollTop = scrollContainer != null ? scrollContainer.scrollTop : window.scrollY;
		lastListOffsetTop = curScrollTop - nextTop;
	}
	if (viewport.value.top !== nextTop || viewport.value.height !== nextHeight) {
		if (!props.reversed && nextTop < viewport.value.top && rect.height < layout.totalHeight - 1) {
			if (preClampViewportTop == null || viewport.value.top > preClampViewportTop) {
				preClampViewportTop = viewport.value.top;
			}
		} else {
			preClampViewportTop = null;
		}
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
	refreshSubAnchor(containerMetrics);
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

function applyContainerScrollDelta(delta: number): void {
	if (scrollContainer) {
		scrollContainer.scrollTop += delta;
		scrollContainer.dataset.virtualAnchorAdjusted = String(Math.round(scrollContainer.scrollTop));
	} else {
		window.scrollBy(0, delta);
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
		applyContainerScrollDelta(totalDelta);
		updateViewport();
	});
}

function isContainerPinnedNearMaxScroll(afterTotalHeight: number, liveTop: number, viewportHeight: number): boolean {
	if (scrollContainer != null && scrollContainer.scrollHeight > scrollContainer.clientHeight) {
		return scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - 2;
	}
	return afterTotalHeight <= Math.max(0, liveTop) + viewportHeight + 2;
}

function changeLayout(change: () => boolean | void, knownRootRect?: DOMRect, fromResizeObserver = false) {
	const pendingOffset = props.reversed ? -pendingActiveScrollDelta : pendingActiveScrollDelta;
	const prevTop = Math.max(
		viewport.value.top + pendingOffset,
		preClampViewportTop != null ? preClampViewportTop + pendingOffset : -Infinity,
	);
	preClampViewportTop = null;
	if (scrollDirty) {
		scrollDirty = false;
	}
	updateViewport(knownRootRect);
	preClampViewportTop = null;
	const suppress = isAnchoringSuppressed();
	const top = viewport.value.top + (props.reversed ? -pendingActiveScrollDelta : pendingActiveScrollDelta);
	const beforeTotalHeight = layout.totalHeight;
	const pinnedAtReversedEdge = !suppress && props.reversed && (
		scrollContainer != null
			? -scrollContainer.scrollTop <= 0
			: beforeTotalHeight - (top + viewport.value.height) <= 0
	);
	const stickyTop = !suppress && !props.reversed && rootEl.value
		? getStickyTop(rootEl.value, scrollContainer)
		: 0;
	const anchor = suppress
		? null
		: (props.reversed
			? (!pinnedAtReversedEdge ? layout.anchor(Math.max(0, top)) : null)
			: (top > 0 ? layout.readingAnchor(top, stickyTop, viewport.value.height) : null));
	const preClampAnchor = !suppress && !props.reversed && fromResizeObserver && prevTop > top && prevTop > 0
		? layout.readingAnchor(prevTop, stickyTop, viewport.value.height)
		: null;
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
	const afterTotalHeight = layout.totalHeight;
	const heightDrop = beforeTotalHeight - afterTotalHeight;
	const usePreClampAnchor = preClampAnchor != null
		&& heightDrop > 0
		&& prevTop - top <= heightDrop + 2
		&& isContainerPinnedNearMaxScroll(afterTotalHeight, top, viewport.value.height);
	const effectiveAnchor = usePreClampAnchor ? preClampAnchor : anchor;
	const position = effectiveAnchor && layout.position(effectiveAnchor);
	const delta = position == null ? 0 : position - top;
	const clampedDelta = delta < 0
		? Math.max(delta, scrollContainer != null ? -scrollContainer.scrollTop : -Math.max(0, top))
		: delta;
	if (clampedDelta !== 0) {
		if (effectiveAnchor != null) {
			recordEstimatedRange(layout.indexOf(effectiveAnchor.id));
		}
		viewport.value = { ...viewport.value, top: top + clampedDelta };
		if (!active) {
			if (!isAnchoringSuppressed()) {
				pendingDeactivatedScrollDelta += clampedDelta;
			}
		} else {
			scheduleActiveScrollDelta(clampedDelta);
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
	recordEstimatedRange(start);
}, { flush: 'sync' });

watch(() => props.items, (items, previous = []) => {
	if (items.length === 0) {
		pendingDeactivatedScrollDelta = 0;
		pendingActiveScrollDelta = 0;
		estimatedInScroll.clear();
		recordedPrefixLimit = 0;
		initialFlowUntil.clear();
		lastSubAnchor = null;
		preClampViewportTop = null;
		lastListOffsetTop = null;
	}
	const ids = new Array<string>(items.length);
	const minLen = Math.min(items.length, previous.length);
	let firstDiff = minLen;
	let sameIds = items.length === previous.length && (items.length > 0 || listRevision.value > 0);
	for (let i = 0; i < items.length; i++) {
		const id = items[i].id;
		ids[i] = id;
		if (i < minLen && firstDiff === minLen && previous[i]?.id !== id) {
			firstDiff = i;
		}
		if (sameIds && previous[i]?.id !== id) {
			sameIds = false;
		}
	}

	if (sameIds) {
		if (active && scrollDirty) {
			scrollDirty = false;
			updateViewport();
		}
		if (active && !props.reversed && !isAnchoringSuppressed() && lastSubAnchor != null && rootEl.value != null) {
			const capturedSub = lastSubAnchor;
			nextTick(() => {
				if (!active || !rootEl.value || isAnchoringSuppressed()) return;
				const stickyTop = getStickyTop(rootEl.value, scrollContainer);
				const subDelta = computeVirtualSubAnchorDelta({
					container: scrollContainer,
					root: rootEl.value,
					stickyInsetStart: stickyTop,
					itemElement: elements.get(capturedSub.itemId) ?? null,
				}, capturedSub);
				if (subDelta !== 0) {
					const ownerEl = elements.get(capturedSub.itemId);
					if (ownerEl) {
						const r = ownerEl.getBoundingClientRect();
						if (r.width > 0 || r.height > 0) layout.measure(capturedSub.itemId, r.height);
					}
					measureRevision.value++;
					applyContainerScrollDelta(subDelta);
					updateViewport();
				}
			});
		}
		return;
	}

	recordedPrefixLimit = Math.min(recordedPrefixLimit, firstDiff);

	if (itemRefCallbacks.size > items.length || estimatedInScroll.size > items.length) {
		const activeIds = new Set(ids);
		for (const id of itemRefCallbacks.keys()) {
			if (!activeIds.has(id)) itemRefCallbacks.delete(id);
		}
		for (const id of estimatedInScroll) {
			if (!activeIds.has(id)) estimatedInScroll.delete(id);
		}
		for (const id of initialFlowUntil.keys()) {
			if (!activeIds.has(id)) initialFlowUntil.delete(id);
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
	if (active && scrollDirty) {
		scrollDirty = false;
		updateViewport();
	}
	let isPureTailAppend = previous.length > 0 && items.length > previous.length;
	if (isPureTailAppend) {
		for (let i = 0; i < previous.length; i++) {
			if (items[i]?.id !== previous[i]?.id) {
				isPureTailAppend = false;
				break;
			}
		}
	}
	const mutatedMountedIds: string[] = [];
	const checkStart = Math.max(0, range.value.start);
	const checkEnd = Math.min(previous.length, items.length, range.value.end);
	for (let i = checkStart; i < checkEnd; i++) {
		if (items[i] !== previous[i] && items[i]?.id === previous[i]?.id) {
			mutatedMountedIds.push(items[i].id);
		}
	}
	if (mutatedMountedIds.length > 0) {
		isPureTailAppend = false;
	}
	const savedSubAnchor = lastSubAnchor;
	changeLayout(() => {
		layout.update(ids);
		listRevision.value++;
	});
	if (!props.reversed && items.length > 0 && isClassicMainHistoryRouter(injectedRouter)) {
		const historyKey = buildClassicHistoryScrollKey(getClassicSessionHistoryEntryId(), injectedRouter.getCurrentFullPath());
		if (historyKey !== lastSeededHistoryKey) {
			lastSeededHistoryKey = historyKey;
			const curScrollTop = scrollContainer != null ? scrollContainer.scrollTop : window.scrollY;
			if (curScrollTop <= 0 && viewport.value.top <= 0) {
				const entry = peekClassicHistoryScroll(historyKey);
				const targetAnchorId = entry?.anchorItemId ?? entry?.anchorId ?? null;
				if (targetAnchorId != null) {
					const anchorIdx = layout.indexOf(targetAnchorId);
					if (anchorIdx > 0 && !elements.has(targetAnchorId)) {
						pendingHistoryAnchorSeeded = true;
						const targetTop = Math.max(0, layout.offset(anchorIdx) - Math.max(0, entry!.anchorLocalY));
						viewport.value = { top: targetTop, height: viewport.value.height };
					}
				}
			}
		}
	}
	recordEstimatedRange(range.value.start);

	if (active && !props.reversed && !isPureTailAppend && !isAnchoringSuppressed() && (savedSubAnchor != null || mutatedMountedIds.length > 0)) {
		nextTick(() => {
			if (!active || !rootEl.value || isAnchoringSuppressed()) return;
			if (mutatedMountedIds.length > 0) {
				changeLayout(() => {
					let changed = false;
					for (let i = 0; i < mutatedMountedIds.length; i++) {
						const id = mutatedMountedIds[i];
						const el = elements.get(id);
						if (!el) continue;
						const r = el.getBoundingClientRect();
						if (r.width > 0 || r.height > 0) {
							changed = layout.measure(id, r.height) || changed;
						}
					}
					return changed;
				});
			}
			if (savedSubAnchor == null) return;
			const stickyTop = getStickyTop(rootEl.value, scrollContainer);
			const subDelta = computeVirtualSubAnchorDelta({
				container: scrollContainer,
				root: rootEl.value,
				stickyInsetStart: stickyTop,
				itemElement: elements.get(savedSubAnchor.itemId) ?? null,
			}, savedSubAnchor);
			if (subDelta !== 0) {
				const ownerEl = elements.get(savedSubAnchor.itemId);
				if (ownerEl) {
					const r = ownerEl.getBoundingClientRect();
					if (r.width > 0 || r.height > 0) layout.measure(savedSubAnchor.itemId, r.height);
				}
				measureRevision.value++;
				applyContainerScrollDelta(subDelta);
				updateViewport();
			}
		});
	}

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
		if (!props.reversed && !layout.hasMeasured(id) && !estimatedInScroll.has(id)) {
			initialFlowUntil.set(id, initialFlowTick + 2);
			if (active) scheduleInitialFlowStep();
		}
		if (active) observer?.observe(el);
	} else {
		elements.delete(id);
		itemRefCallbacks.delete(id);
		initialFlowUntil.delete(id);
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
			applyContainerScrollDelta(delta);
		}
	}
	if (reactivating && elements.size > 0 && !props.reversed) {
		const rootRect = rootEl.value.getBoundingClientRect();
		if (rootRect.width > 0 || rootRect.height > 0) {
			const top = viewport.value.top;
			const stickyTop = getStickyTop(rootEl.value, scrollContainer);
			const anchor = !isAnchoringSuppressed() && top > 0
				? layout.readingAnchor(top, stickyTop, viewport.value.height)
				: null;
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
					applyContainerScrollDelta(delta);
				}
			}
		}
	}
	observer = new ResizeObserver(entries => {
		if (!rootEl.value) return;
		let rootRect = rootEl.value.getBoundingClientRect();
		if (rootRect.width === 0 && rootRect.height === 0) return;
		let containerResized = false;
		let freshChanged = false;
		const anchoredMeasures: { id: string; height: number }[] = [];
		for (const entry of entries) {
			const el = entry.target as HTMLElement;
			const id = el.dataset.virtualItem;
			if (!id) {
				containerResized = true;
				continue;
			}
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
			const creditedEstimate = estimatedInScroll.delete(id);
			if (!props.reversed && initialFlowUntil.delete(id) && !creditedEstimate && !layout.hasMeasured(id)) {
				freshChanged = layout.measure(id, height) || freshChanged;
			} else {
				initialFlowUntil.delete(id);
				anchoredMeasures.push({ id, height });
			}
		}
		if (containerResized && !props.reversed && !isAnchoringSuppressed()) {
			const curScrollTop = scrollContainer != null ? scrollContainer.scrollTop : window.scrollY;
			const containerTop = scrollContainer ? scrollContainer.getBoundingClientRect().top + scrollContainer.clientTop : 0;
			const liveTop = containerTop - rootRect.top;
			const curListOffsetTop = curScrollTop - liveTop;
			const prevOffset = lastListOffsetTop;
			const prevViewportTop = viewport.value.top;
			const stickyTop = getStickyTop(rootEl.value, scrollContainer);
			lastListOffsetTop = curListOffsetTop;
			if (prevOffset != null && prevViewportTop + stickyTop > 0 && curScrollTop > 0) {
				const aboveDelta = curListOffsetTop - prevOffset;
				const uncompensated = prevViewportTop - liveTop;
				if (Math.abs(aboveDelta) > 0.5 && Math.abs(uncompensated) > 0.5 && Math.sign(aboveDelta) === Math.sign(uncompensated)) {
					const rawDelta = Math.abs(uncompensated) < Math.abs(aboveDelta) ? uncompensated : aboveDelta;
					const clampedAbove = rawDelta < 0 ? Math.max(rawDelta, -curScrollTop) : rawDelta;
					if (Math.abs(clampedAbove) > 0.5) {
						applyContainerScrollDelta(clampedAbove);
						rootRect = rootEl.value.getBoundingClientRect();
						const afterScrollTop = scrollContainer != null ? scrollContainer.scrollTop : window.scrollY;
						const afterLiveTop = containerTop - rootRect.top;
						lastListOffsetTop = afterScrollTop - afterLiveTop;
					}
				}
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
			}, rootRect, true);
		} else if (freshChanged) {
			updateViewport(rootRect);
			measureRevision.value++;
		} else if (containerResized) {
			updateViewport(rootRect);
		}
	});
	for (const el of elements.values()) observer.observe(el);
	if (initialFlowUntil.size > 0) scheduleInitialFlowStep();
	observer.observe(rootEl.value);
	if (scrollContainer) observer.observe(scrollContainer);
	for (const target of collectAboveListObservedTargets(rootEl.value, scrollContainer)) {
		observer.observe(target);
	}
	(scrollContainer ?? window).addEventListener('scroll', scheduleViewport, { passive: true });
	window.addEventListener('resize', scheduleViewport, { passive: true });
	if (pendingHistoryAnchorSeeded) {
		pendingHistoryAnchorSeeded = false;
		const curScrollTop = scrollContainer != null ? scrollContainer.scrollTop : window.scrollY;
		if (curScrollTop <= 0 && viewport.value.top > 0) {
			if (frame == null) {
				frame = window.requestAnimationFrame(() => {
					frame = null;
					scrollDirty = false;
					updateViewport();
				});
			}
			return;
		}
	}
	updateViewport();
}

function stop() {
	active = false;
	scrollDirty = false;
	lastViewportTop = null;
	preClampViewportTop = null;
	lastListOffsetTop = null;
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
	cancelInitialFlowFrame();
	initialFlowUntil.clear();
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

function getViewportTop(): number {
	return viewport.value.top;
}

function getViewportEndIndex(): number {
	if (props.reversed) return props.items.length;
	return Math.max(range.value.end, layout.range(viewport.value.top, viewport.value.height, 0, 0).end);
}

defineExpose({
	setAnchoringSuppressed,
	snapshotHeights,
	restoreHeights,
	getViewportTop,
	getViewportEndIndex,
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
