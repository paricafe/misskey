<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="el" :class="$style.tabs" :style="{ '--tabAnchorName': tabAnchorName }" @wheel="onTabWheel">
	<div :class="$style.tabsInner">
		<button
			v-for="t in tabs"
			:ref="(el) => tabRefs[t.key] = (el as HTMLElement)"
			v-tooltip.noDelay="t.title"
			class="_button"
			:class="[$style.tab, {
				[$style.active]: t.key != null && t.key === props.tab,
				[$style.animate]: prefer.s.animation
			}]"
			:style="getTabStyle(t)"
			@mousedown="(ev) => onTabMousedown(t, ev)"
			@click="(ev) => onTabClick(t, ev)"
		>
			<div :class="$style.tabInner">
				<i v-if="t.icon" :class="[$style.tabIcon, t.icon]"></i>
				<div
					v-if="!t.iconOnly || (!prefer.s.animation && t.key === tab)"
					:class="$style.tabTitle"
				>
					{{ t.title }}
				</div>
				<Transition
					v-else mode="in-out" @enter="enter" @afterEnter="afterEnter" @leave="leave"
					@afterLeave="afterLeave"
				>
					<div v-show="t.key === tab" :class="[$style.tabTitle, $style.animate]">{{ t.title }}</div>
				</Transition>
			</div>
		</button>
	</div>
	<div
		ref="tabHighlightEl"
		:class="[$style.tabHighlight, { [$style.animate]: prefer.s.animation }]"
	></div>
</div>
</template>

<script lang="ts">
export type Tab = {
	key: string;
	onClick?: (ev: PointerEvent) => void;
	iconOnly?: boolean;
	title: string;
	icon?: string;
};
</script>

<script lang="ts" setup>
import { inject, nextTick, onMounted, onUnmounted, useTemplateRef, watch } from 'vue';
import { prefer } from '@/preferences.js';
import { genId } from '@/utility/id.js';
import { DI } from '@/di.js';

const cssAnchorSupported = CSS.supports('position-anchor', '--anchor-name');
const tabAnchorName = `--${genId()}-currentTab`;

const props = withDefaults(defineProps<{
	tabs?: Tab[];
	tab?: string;
	rootEl?: HTMLElement | null;
}>(), {
	tabs: () => ([] as Tab[]),
});

const emit = defineEmits<{
	(ev: 'update:tab', key: string): void;
	(ev: 'tabClick', key: string, alreadyActive: boolean): void;
}>();

const el = useTemplateRef('el');
const tabHighlightEl = useTemplateRef('tabHighlightEl');
const tabRefs: Record<string, HTMLElement | null> = {};
let mousedownWasActive: boolean | null = null;
const swipeHint = inject(DI.timelineSwipeHint, null);

let cachedSwipeMetrics: {
	fromKey: string;
	toKey: string;
	fromLeft: number;
	fromWidth: number;
	toLeft: number;
	toWidth: number;
	baseWidth: number;
} | null = null;

function applySwipeHint(hint: { fromKey: string; toKey: string; progress: number } | null): void {
	const hl = tabHighlightEl.value;
	if (!hl) return;
	if (!hint) {
		cachedSwipeMetrics = null;
		hl.style.transform = '';
		hl.style.transformOrigin = '';
		hl.style.willChange = '';
		hl.style.left = '';
		hl.style.width = '';
		hl.style.transition = '';
		hl.style.removeProperty('position-anchor');
		if (!cssAnchorSupported) {
			nextTick(() => renderTab());
		}
		return;
	}

	if (
		cachedSwipeMetrics == null
		|| cachedSwipeMetrics.fromKey !== hint.fromKey
		|| cachedSwipeMetrics.toKey !== hint.toKey
	) {
		const parent = hl.parentElement;
		const fromEl = tabRefs[hint.fromKey];
		const toEl = tabRefs[hint.toKey];
		if (!parent || !fromEl || !toEl) return;
		const parentRect = parent.getBoundingClientRect();
		const fromRect = fromEl.getBoundingClientRect();
		const toRect = toEl.getBoundingClientRect();
		const fromLeft = fromRect.left - parentRect.left + parent.scrollLeft;
		const toLeft = toRect.left - parentRect.left + parent.scrollLeft;
		const fromWidth = fromRect.width;
		const toWidth = toRect.width;
		const baseWidth = Math.max(1, fromWidth, toWidth);

		cachedSwipeMetrics = {
			fromKey: hint.fromKey,
			toKey: hint.toKey,
			fromLeft,
			fromWidth,
			toLeft,
			toWidth,
			baseWidth,
		};

		hl.style.setProperty('position-anchor', 'none');
		hl.style.transition = 'none';
		hl.style.left = '0px';
		hl.style.width = `${baseWidth}px`;
		hl.style.transformOrigin = 'left center';
		hl.style.willChange = 'transform';
	}

	const p = Math.max(0, Math.min(1, hint.progress));
	const left = cachedSwipeMetrics.fromLeft + (cachedSwipeMetrics.toLeft - cachedSwipeMetrics.fromLeft) * p;
	const width = cachedSwipeMetrics.fromWidth + (cachedSwipeMetrics.toWidth - cachedSwipeMetrics.fromWidth) * p;
	const scaleX = width / cachedSwipeMetrics.baseWidth;
	hl.style.transform = `translate3d(${left.toFixed(2)}px, 0, 0) scaleX(${scaleX.toFixed(4)})`;
}

watch(() => props.tabs, () => {
	cachedSwipeMetrics = null;
});

if (swipeHint) {
	watch(swipeHint, (hint) => {
		applySwipeHint(hint);
	}, { flush: 'sync' });
}

function getTabStyle(t: Tab) {
	if (!cssAnchorSupported) return {};
	if (t.key === props.tab) {
		return {
			anchorName: tabAnchorName,
		};
	} else {
		return {};
	}
}

function onTabMousedown(tab: Tab, _ev: MouseEvent): void {
	mousedownWasActive = tab.key != null && tab.key === props.tab;
	if (tab.key) {
		emit('update:tab', tab.key);
	}
}

function onTabClick(t: Tab, ev: PointerEvent): void {
	const alreadyActive = mousedownWasActive ?? (t.key != null && t.key === props.tab);
	mousedownWasActive = null;
	emit('tabClick', t.key, alreadyActive);

	if (t.onClick) {
		ev.preventDefault();
		ev.stopPropagation();
		t.onClick(ev);
	}

	if (t.key) {
		emit('update:tab', t.key);
	}
}

function renderTab() {
	if (cssAnchorSupported) return;

	const tabEl = props.tab ? tabRefs[props.tab] : undefined;
	if (tabEl && tabHighlightEl.value && tabHighlightEl.value.parentElement) {
		const parentRect = tabHighlightEl.value.parentElement.getBoundingClientRect();
		const rect = tabEl.getBoundingClientRect();
		tabHighlightEl.value.style.width = rect.width + 'px';
		tabHighlightEl.value.style.left = (rect.left - parentRect.left + tabHighlightEl.value.parentElement.scrollLeft) + 'px';
	}
}

function onTabWheel(ev: WheelEvent) {
	if (ev.deltaY !== 0 && ev.deltaX === 0) {
		ev.preventDefault();
		ev.stopPropagation();
		(ev.currentTarget as HTMLElement).scrollBy({
			left: ev.deltaY,
			behavior: 'instant',
		});
	}
	return false;
}

let entering = false;

async function enter(el: Element) {
	if (!(el instanceof HTMLElement)) return;
	entering = true;
	const elementWidth = el.getBoundingClientRect().width;
	el.style.width = '0';
	el.style.paddingLeft = '0';
	el.offsetWidth;
	el.style.width = `${elementWidth}px`;
	el.style.paddingLeft = '';
	nextTick(() => {
		entering = false;
	});

	window.setTimeout(renderTab, 170);
}

function afterEnter(el: Element) {
	if (!(el instanceof HTMLElement)) return;
}

async function leave(el: Element) {
	if (!(el instanceof HTMLElement)) return;
	const elementWidth = el.getBoundingClientRect().width;
	el.style.width = `${elementWidth}px`;
	el.style.paddingLeft = '';
	el.offsetWidth;
	el.style.width = '0';
	el.style.paddingLeft = '0';
}

function afterLeave(el: Element) {
	if (!(el instanceof HTMLElement)) return;
	el.style.width = '';
}

let ro2: ResizeObserver | null;

onMounted(() => {
	if (!cssAnchorSupported) {
		watch([() => props.tab, () => props.tabs], () => {
			nextTick(() => {
				if (entering) return;
				renderTab();
			});
		}, {
			immediate: true,
		});

		if (props.rootEl) {
			ro2 = new ResizeObserver(() => {
				if (window.document.body.contains(el.value as HTMLElement)) {
					nextTick(() => renderTab());
				}
			});
			ro2.observe(props.rootEl);
		}
	}
});

onUnmounted(() => {
	cachedSwipeMetrics = null;
	if (ro2) ro2.disconnect();
});
</script>

<style lang="scss" module>
.tabs {
	display: block;
	position: relative;
	margin: 0;
	height: var(--height);
	font-size: 0.8em;
	text-align: center;
	overflow-x: auto;
	overflow-y: hidden;
	scrollbar-width: none;
}

.tabsInner {
	display: inline-block;
	height: var(--height);
	white-space: nowrap;
	vertical-align: top;
}

.tab {
	display: inline-block;
	position: relative;
	padding: 0 10px;
	height: 100%;
	font-weight: normal;
	opacity: 0.7;
	vertical-align: top;

	&:hover {
		opacity: 1;
	}

	&.active {
		opacity: 1;
	}

	&.animate {
		transition: opacity var(--MI-dur-fast) var(--MI-ease-out);
	}
}

.tabInner {
	display: flex;
	align-items: center;
	height: 100%;
}

.tabIcon {
	flex-shrink: 0;
}

.tabIcon + .tabTitle {
	padding-left: 4px;
}

.tabTitle {
	overflow: hidden;

	&.animate {
		transition: width var(--MI-dur-fast) var(--MI-ease-out), padding-left var(--MI-dur-fast) var(--MI-ease-out);
	}
}

.tabHighlight {
	position: absolute;
	bottom: 0;
	height: 3px;
	background: var(--MI_THEME-accent);
	border-radius: 999px;
	transition: none;
	pointer-events: none;

	&.animate {
		transition: width var(--MI-dur-normal) var(--MI-ease-out), left var(--MI-dur-normal) var(--MI-ease-out);
	}
}

@supports (position-anchor: --anchor-name) {
	.tabHighlight {
		left: anchor(var(--tabAnchorName) start);
		width: anchor-size(var(--tabAnchorName) width);
	}
}
</style>
