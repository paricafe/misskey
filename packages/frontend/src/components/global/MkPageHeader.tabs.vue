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
						:ref="(el) => { if (t.key != null) tabTitleRefs[t.key] = (el as HTMLElement | null); }"
						:class="$style.tabTitle"
					>
						{{ t.title }}
					</div>
					<Transition
						v-else :css="false" @enter="enter" @enterCancelled="onTransitionCancel" @leave="leave"
						@leaveCancelled="onTransitionCancel"
					>
						<div
							v-show="t.key === tab || t.key === swipingFromKey || t.key === swipingToKey"
							:ref="(el) => { if (t.key != null) tabTitleRefs[t.key] = (el as HTMLElement | null); }"
							:class="[$style.tabTitle, $style.animate]"
						>{{ t.title }}</div>
					</Transition>
				</template>
			</div>
		</button>
	</div>
	<div
		ref="tabHighlightEl"
		:class="[$style.tabHighlight, { [$style.animate]: prefer.s.animation && !(cssAnchorSupported && activeTitleTransitions > 0) }]"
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
import { inject, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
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
const tabTitleRefs: Record<string, HTMLElement | null> = {};
let mousedownWasActive: boolean | null = null;
const swipeHint = inject(DI.timelineSwipeHint, null);
const activeTitleTransitions = ref(0);
const swipingFromKey = ref<string | null>(null);
const swipingToKey = ref<string | null>(null);
const knownTitleWidths = new WeakMap<HTMLElement, { text: string; width: number }>();
const skipNextTransitionEls = new WeakSet<HTMLElement>();
const pendingTitleTransitions = new Map<HTMLElement, () => void>();

type TitleMetrics = {
	el: HTMLElement | null;
	fullWidth: number;
	padLeft: number;
};

type SwipePairState = {
	fromKey: string;
	toKey: string;
	fromLeft: number;
	fromWidth: number;
	toLeft: number;
	toWidth: number;
	fromTitle: TitleMetrics;
	toTitle: TitleMetrics;
};

let cachedSwipePair: SwipePairState | null = null;

function isTitleSwipeControlled(el: HTMLElement): boolean {
	return cachedSwipePair != null && (cachedSwipePair.fromTitle.el === el || cachedSwipePair.toTitle.el === el);
}

function abortTitleTransition(el: HTMLElement | null): void {
	if (!el) return;
	const abort = pendingTitleTransitions.get(el);
	if (abort) {
		abort();
	}
}

function measureTabMetrics(key: string, currentRectWidth: number): { collapsed: number; expanded: number; title: TitleMetrics } {
	const tabDef = props.tabs.find(t => t.key === key);
	const titleEl = tabTitleRefs[key] ?? null;
	if (!tabDef?.iconOnly || tabDef.hideTitle || !titleEl) {
		return {
			collapsed: currentRectWidth,
			expanded: currentRectWidth,
			title: { el: null, fullWidth: 0, padLeft: 0 },
		};
	}
	const isHidden = titleEl.style.display === 'none';
	const currentTitleWidth = isHidden ? 0 : titleEl.getBoundingClientRect().width;
	const text = titleEl.textContent ?? '';
	const cached = knownTitleWidths.get(titleEl);
	let fullTitleWidth: number;
	if (cached && cached.text === text) {
		fullTitleWidth = cached.width;
	} else {
		const prevDisplay = titleEl.style.display;
		const prevWidth = titleEl.style.width;
		const prevPad = titleEl.style.paddingLeft;
		titleEl.style.display = 'block';
		titleEl.style.width = '';
		titleEl.style.paddingLeft = '';
		fullTitleWidth = titleEl.getBoundingClientRect().width;
		titleEl.style.display = prevDisplay;
		titleEl.style.width = prevWidth;
		titleEl.style.paddingLeft = prevPad;
		knownTitleWidths.set(titleEl, { text, width: fullTitleWidth });
	}
	const padLeft = titleEl.previousElementSibling ? 4 : 0;
	const collapsed = Math.max(0, currentRectWidth - currentTitleWidth);
	return {
		collapsed,
		expanded: collapsed + fullTitleWidth,
		title: { el: titleEl, fullWidth: fullTitleWidth, padLeft },
	};
}

function restoreTitleStyle(title: TitleMetrics, isActive: boolean): void {
	const titleEl = title.el;
	if (!titleEl) return;
	skipNextTransitionEls.add(titleEl);
	titleEl.style.display = isActive ? '' : 'none';
	titleEl.style.width = '';
	titleEl.style.paddingLeft = '';
	titleEl.style.transition = '';
}

function cleanupSwipePairTitles(pair: SwipePairState): void {
	const activeKey = props.tab;
	const fromEl = pair.fromTitle.el;
	const toEl = pair.toTitle.el;
	restoreTitleStyle(pair.fromTitle, activeKey === pair.fromKey);
	if (toEl !== fromEl) {
		restoreTitleStyle(pair.toTitle, activeKey === pair.toKey);
	}
	void nextTick(() => {
		if (fromEl) skipNextTransitionEls.delete(fromEl);
		if (toEl) skipNextTransitionEls.delete(toEl);
	});
}

function applySwipeHint(hint: { fromKey: string; toKey: string; progress: number } | null): void {
	const hl = tabHighlightEl.value;
	if (!hl) return;
	if (!hint) {
		const prev = cachedSwipePair;
		cachedSwipePair = null;
		swipingFromKey.value = null;
		swipingToKey.value = null;
		if (prev) {
			cleanupSwipePairTitles(prev);
		}
		hl.style.left = '';
		hl.style.width = '';
		hl.style.transition = '';
		hl.style.removeProperty('position-anchor');
		if (!cssAnchorSupported) {
			void nextTick(() => renderTab());
		}
		return;
	}
	const p = Math.max(0, Math.min(1, hint.progress));
	if (!cachedSwipePair || cachedSwipePair.fromKey !== hint.fromKey || cachedSwipePair.toKey !== hint.toKey) {
		const prev = cachedSwipePair;
		cachedSwipePair = null;
		if (prev) {
			swipingFromKey.value = hint.fromKey;
			swipingToKey.value = hint.toKey;
			cleanupSwipePairTitles(prev);
		}
		const parent = hl.parentElement;
		const fromEl = tabRefs[hint.fromKey];
		const toEl = tabRefs[hint.toKey];
		const innerEl = fromEl?.parentElement;
		if (!parent || !fromEl || !toEl || !innerEl) return;

		abortTitleTransition(tabTitleRefs[hint.fromKey] ?? null);
		abortTitleTransition(tabTitleRefs[hint.toKey] ?? null);

		const parentRect = parent.getBoundingClientRect();
		const fromRect = fromEl.getBoundingClientRect();
		const toRect = toEl.getBoundingClientRect();
		const innerRect = innerEl.getBoundingClientRect();
		const scrollLeft = parent.scrollLeft;
		const parentClientWidth = parent.clientWidth;

		const curFromLeft = fromRect.left - parentRect.left + scrollLeft;
		const curToLeft = toRect.left - parentRect.left + scrollLeft;
		const fromM = measureTabMetrics(hint.fromKey, fromRect.width);
		const toM = hint.fromKey === hint.toKey
			? { collapsed: fromM.collapsed, expanded: fromM.expanded, title: { el: null, fullWidth: 0, padLeft: 0 } }
			: measureTabMetrics(hint.toKey, toRect.width);

		const dfCur = fromRect.width - fromM.collapsed;
		const dtCur = hint.fromKey === hint.toKey ? 0 : (toRect.width - toM.collapsed);
		const baseInnerW = innerRect.width - dfCur - dtCur;
		const centerStart = (innerW: number) => Math.max(0, (parentClientWidth - innerW) / 2);
		const curStart = centerStart(innerRect.width);
		const fromBeforeTo = curFromLeft <= curToLeft;
		const relFrom = curFromLeft - curStart - (fromBeforeTo ? 0 : dtCur);
		const relTo = curToLeft - curStart - (fromBeforeTo ? dfCur : 0);

		const dfFull = fromM.expanded - fromM.collapsed;
		const dtFull = toM.expanded - toM.collapsed;
		const startFrom = centerStart(baseInnerW + dfFull);
		const startTo = centerStart(baseInnerW + dtFull);

		cachedSwipePair = {
			fromKey: hint.fromKey,
			toKey: hint.toKey,
			fromLeft: startFrom + relFrom,
			fromWidth: fromM.expanded,
			toLeft: hint.fromKey === hint.toKey ? (startFrom + relFrom) : (startTo + relTo),
			toWidth: toM.expanded,
			fromTitle: fromM.title,
			toTitle: toM.title,
		};
		swipingFromKey.value = hint.fromKey;
		swipingToKey.value = hint.toKey;
		hl.style.setProperty('position-anchor', 'none');
		hl.style.transition = 'none';
	}

	const pair = cachedSwipePair;
	const fromRatio = pair.fromKey === pair.toKey ? 1 : (1 - p);
	if (pair.fromTitle.el) {
		pair.fromTitle.el.style.display = '';
		pair.fromTitle.el.style.transition = 'none';
		pair.fromTitle.el.style.width = `${pair.fromTitle.fullWidth * fromRatio}px`;
		pair.fromTitle.el.style.paddingLeft = `${pair.fromTitle.padLeft * fromRatio}px`;
	}
	if (pair.toTitle.el) {
		pair.toTitle.el.style.display = '';
		pair.toTitle.el.style.transition = 'none';
		pair.toTitle.el.style.width = `${pair.toTitle.fullWidth * p}px`;
		pair.toTitle.el.style.paddingLeft = `${pair.toTitle.padLeft * p}px`;
	}

	const left = pair.fromLeft + (pair.toLeft - pair.fromLeft) * p;
	const width = pair.fromWidth + (pair.toWidth - pair.fromWidth) * p;
	hl.style.left = `${left}px`;
	hl.style.width = `${width}px`;
}

if (swipeHint) {
	watch(swipeHint, (hint) => {
		if (hint) {
			applySwipeHint(hint);
		} else {
			void nextTick(() => {
				if (!swipeHint.value) {
					applySwipeHint(null);
				}
			});
		}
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

function enter(el: Element, done: () => void) {
	if (!(el instanceof HTMLElement)) {
		done();
		return;
	}
	abortTitleTransition(el);
	if (skipNextTransitionEls.delete(el) || isTitleSwipeControlled(el) || !prefer.s.animation) {
		done();
		return;
	}
	entering = true;
	activeTitleTransitions.value++;
	el.style.width = '';
	el.style.paddingLeft = '';
	const elementWidth = el.getBoundingClientRect().width;
	knownTitleWidths.set(el, { text: el.textContent ?? '', width: elementWidth });
	el.style.width = '0';
	el.style.paddingLeft = '0';
	el.offsetWidth;
	el.style.width = `${elementWidth}px`;
	el.style.paddingLeft = '';
	void nextTick(() => {
		entering = false;
	});

	let finished = false;
	const finish = (clearStyles: boolean) => {
		if (finished) return;
		finished = true;
		window.clearTimeout(timerId);
		el.removeEventListener('transitionend', onEnd);
		pendingTitleTransitions.delete(el);
		activeTitleTransitions.value = Math.max(0, activeTitleTransitions.value - 1);
		if (clearStyles) {
			el.style.width = '';
			el.style.paddingLeft = '';
			renderTab();
		}
		done();
	};
	const onEnd = (ev: TransitionEvent) => {
		if (ev.target === el && ev.propertyName === 'width') {
			finish(true);
		}
	};
	const timerId = window.setTimeout(() => finish(true), 180);
	el.addEventListener('transitionend', onEnd);
	pendingTitleTransitions.set(el, () => finish(false));
}

function leave(el: Element, done: () => void) {
	if (!(el instanceof HTMLElement)) {
		done();
		return;
	}
	abortTitleTransition(el);
	if (skipNextTransitionEls.delete(el) || isTitleSwipeControlled(el) || !prefer.s.animation) {
		done();
		return;
	}
	const elementWidth = el.getBoundingClientRect().width;
	if (elementWidth > 0) {
		knownTitleWidths.set(el, { text: el.textContent ?? '', width: elementWidth });
	}
	el.style.width = `${elementWidth}px`;
	el.style.paddingLeft = '';
	el.offsetWidth;
	el.style.width = '0';
	el.style.paddingLeft = '0';

	let finished = false;
	const finish = (clearStyles: boolean) => {
		if (finished) return;
		finished = true;
		window.clearTimeout(timerId);
		el.removeEventListener('transitionend', onEnd);
		pendingTitleTransitions.delete(el);
		if (clearStyles) {
			el.style.width = '';
			el.style.paddingLeft = '';
		}
		done();
	};
	const onEnd = (ev: TransitionEvent) => {
		if (ev.target === el && ev.propertyName === 'width') {
			finish(true);
		}
	};
	const timerId = window.setTimeout(() => finish(true), 180);
	el.addEventListener('transitionend', onEnd);
	pendingTitleTransitions.set(el, () => finish(false));
}

function onTransitionCancel(el: Element) {
	if (el instanceof HTMLElement) {
		abortTitleTransition(el);
	}
}

let ro2: ResizeObserver | null;

onMounted(() => {
	if (!cssAnchorSupported) {
		watch([() => props.tab, () => props.tabs], () => {
			nextTick(() => {
				if (entering || cachedSwipePair) return;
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
	for (const abort of [...pendingTitleTransitions.values()]) {
		abort();
	}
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
	box-sizing: border-box;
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
