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
			:aria-label="t.hideTitle ? t.title : undefined"
			:style="getTabStyle(t)"
			@mousedown="(ev) => onTabMousedown(t, ev)"
			@click="(ev) => onTabClick(t, ev)"
		>
			<div :class="$style.tabInner">
				<svg
					v-if="t.svgPath"
					viewBox="0 0 24 24"
					width="18"
					height="18"
					fill="currentColor"
					aria-hidden="true"
					:class="$style.tabIcon"
					style="display:block;flex-shrink:0;"
				><path :d="t.svgPath"/></svg>
				<i v-else-if="t.icon" :class="[$style.tabIcon, t.icon]"></i>
				<template v-if="!t.hideTitle">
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
				</template>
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
	hideTitle?: boolean;
	title: string;
	icon?: string;
	svgPath?: string;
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

let cachedSwipePair: {
	fromKey: string;
	toKey: string;
	fromLeft: number;
	toLeft: number;
	fromWidth: number;
	toWidth: number;
} | null = null;

function applySwipeHint(hint: { fromKey: string; toKey: string; progress: number } | null): void {
	const hl = tabHighlightEl.value;
	if (!hl) return;
	if (!hint) {
		cachedSwipePair = null;
		hl.style.left = '';
		hl.style.width = '';
		hl.style.transition = '';
		hl.style.removeProperty('position-anchor');
		if (!cssAnchorSupported) {
			nextTick(() => renderTab());
		}
		return;
	}
	if (!cachedSwipePair || cachedSwipePair.fromKey !== hint.fromKey || cachedSwipePair.toKey !== hint.toKey) {
		const parent = hl.parentElement;
		const fromEl = tabRefs[hint.fromKey];
		const toEl = tabRefs[hint.toKey];
		if (!parent || !fromEl || !toEl) return;
		const parentRect = parent.getBoundingClientRect();
		const fromRect = fromEl.getBoundingClientRect();
		const toRect = toEl.getBoundingClientRect();
		const scrollLeft = parent.scrollLeft;
		cachedSwipePair = {
			fromKey: hint.fromKey,
			toKey: hint.toKey,
			fromLeft: fromRect.left - parentRect.left + scrollLeft,
			toLeft: toRect.left - parentRect.left + scrollLeft,
			fromWidth: fromRect.width,
			toWidth: toRect.width,
		};
		hl.style.setProperty('position-anchor', 'none');
		hl.style.transition = 'none';
	}
	const p = Math.max(0, Math.min(1, hint.progress));
	const left = cachedSwipePair.fromLeft + (cachedSwipePair.toLeft - cachedSwipePair.fromLeft) * p;
	const width = cachedSwipePair.fromWidth + (cachedSwipePair.toWidth - cachedSwipePair.fromWidth) * p;
	hl.style.left = `${left}px`;
	hl.style.width = `${width}px`;
}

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
