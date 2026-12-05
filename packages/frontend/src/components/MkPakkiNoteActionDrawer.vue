<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	role="presentation"
	data-pakki-note-action-drawer-root="true"
	:data-pakki-layer-z="String(zIndex)"
	:class="$style.overlayRoot"
	:style="{ zIndex }"
	@keydown.esc.prevent.stop="requestClose()"
>
	<div
		ref="backdropEl"
		data-pakki-drawer-backdrop="true"
		:class="$style.backdrop"
		@pointerdown.prevent.stop="onBackdropPointerDown"
		@pointerup.prevent.stop
		@mousedown.prevent.stop
		@mouseup.prevent.stop
		@touchstart.prevent.stop
		@touchend.prevent.stop
		@wheel.prevent.stop
		@click.prevent.stop
		@contextmenu.prevent.stop
	></div>

	<div
		ref="stageEl"
		data-pakki-drawer-stage="true"
		:class="$style.compositeStage"
		:style="{
			width: `${layout.cardWidth}px`,
			transform: `translate3d(${layout.originLeft - layout.collarLeft}px, ${layout.originTop - layout.collarTop}px, 0)`,
		}"
	>
		<div
			data-pakki-drawer-floating-card="true"
			:class="[$style.floatingCardWrap, { [$style.floatingCardWrapInteractive]: isInteractiveCard }]"
			:style="{
				width: `${layout.cardWidth}px`,
				height: `${layout.liftedHeight}px`,
			}"
			@pointerdown.stop
			@wheel.prevent.stop
			@click.stop
			@contextmenu="onFloatingCardContextMenu"
		>
			<div
				ref="cardShadowEl"
				:class="$style.floatingCardShadow"
				:style="{
					width: `${layout.cardWidth}px`,
					height: `${layout.cardDisplayHeight}px`,
					borderRadius: `${liftedRadius}px`,
				}"
			></div>
			<div
				ref="cardClipEl"
				data-pakki-drawer-card-clip="true"
				:class="$style.floatingCardClip"
			>
				<div
					ref="cardCloneHostEl"
					:class="isInteractiveCard ? $style.cardLiveHost : $style.cardSnapshotHost"
					:style="{
						width: `${layout.originWidth}px`,
						transform: `translate3d(${layout.collarLeft}px, ${layout.collarTop}px, 0)`,
					}"
				>
					<component :is="floatingCard.component" v-if="floatingCard" v-bind="floatingCard.props"/>
				</div>
				<div
					v-if="layout.cardClipped"
					ref="cardFadeEl"
					:class="$style.floatingCardFade"
					:style="{ top: `${Math.max(0, layout.cardDisplayHeight - 36)}px` }"
				></div>
			</div>
		</div>

		<div
			ref="drawerAnchorEl"
			data-pakki-drawer-anchor="true"
			:class="$style.drawerAnchor"
			:style="{
				width: `${layout.drawerWidth}px`,
				transform: `translate3d(${layout.drawerRelLeft}px, ${layout.originHeight + layout.collarTop - 1}px, 0)`,
			}"
			@pointerdown.stop
			@click.stop
			@contextmenu.prevent.stop
		>
			<div ref="drawerSlideEl" data-pakki-drawer-slide="true" :class="$style.drawerSlide">
				<div ref="drawerSurfaceEl" data-pakki-drawer-surface="true" :class="$style.drawerSurface"></div>
				<div
					ref="drawerPanelEl"
					role="menu"
					tabindex="-1"
					data-pakki-drawer-panel="true"
					:aria-label="i18n.ts.menu"
					:class="$style.drawerPanel"
					:style="{ maxHeight: `${layout.maxDrawerHeight}px` }"
				>
			<button
				v-if="submenuStack.length > 0"
				type="button"
				class="_button"
				:class="$style.submenuBack"
				@click="popSubmenu()"
			>
				<i class="ti ti-chevron-left ti-fw"></i>
				<span :class="$style.submenuBackTitle">{{ currentSubmenuTitle || i18n.ts.goBack }}</span>
			</button>

			<div :class="$style.drawerItems">
				<template v-for="(item, idx) in resolvedItems" :key="idx">
					<div v-if="item.type === 'divider'" role="separator" :class="$style.divider"></div>

					<div v-else-if="item.type === 'label'" role="menuitem" tabindex="-1" :class="$style.label">
						<span>{{ unref(item.text) }}</span>
					</div>

					<div v-else-if="item.type === 'pending'" role="menuitem" tabindex="-1" :class="[$style.item, $style.pending]">
						<MkEllipsis/>
					</div>

					<div v-else-if="item.type === 'component'" role="menuitem" tabindex="-1" :class="$style.componentItem">
						<component :is="item.component" v-bind="item.props"/>
					</div>

					<MkA
						v-else-if="item.type === 'link'"
						role="menuitem"
						tabindex="0"
						class="_button"
						:class="$style.item"
						:to="item.to"
						@click="onLinkClick()"
					>
						<i v-if="item.icon" class="ti-fw" :class="[$style.icon, item.icon]"></i>
						<MkAvatar v-if="item.avatar" :user="item.avatar" :class="$style.avatar"/>
						<div :class="$style.itemContent">
							<div :class="$style.itemTitle">{{ unref(item.text) }}</div>
							<div v-if="unref(item.caption)" :class="$style.itemCaption">{{ unref(item.caption) }}</div>
						</div>
						<span v-if="item.indicate" :class="$style.indicator" class="_blink"><i class="_indicatorCircle"></i></span>
					</MkA>

					<a
						v-else-if="item.type === 'a'"
						role="menuitem"
						tabindex="0"
						class="_button"
						:class="$style.item"
						:href="item.href"
						:target="item.target"
						:rel="item.target === '_blank' ? 'noopener noreferrer' : undefined"
						:download="item.download"
						@click="onLinkClick()"
					>
						<i v-if="item.icon" class="ti-fw" :class="[$style.icon, item.icon]"></i>
						<div :class="$style.itemContent">
							<div :class="$style.itemTitle">{{ unref(item.text) }}</div>
							<div v-if="unref(item.caption)" :class="$style.itemCaption">{{ unref(item.caption) }}</div>
						</div>
						<span v-if="item.indicate" :class="$style.indicator" class="_blink"><i class="_indicatorCircle"></i></span>
					</a>

					<button
						v-else-if="item.type === 'user'"
						type="button"
						role="menuitem"
						tabindex="0"
						class="_button"
						:class="[$style.item, { [$style.itemActive]: item.active }]"
						@click="onActionClick(item.action, $event)"
					>
						<MkAvatar :user="item.user" :class="$style.avatar"/>
						<div :class="$style.itemContent">
							<div :class="$style.itemTitle"><MkUserName :user="item.user"/></div>
						</div>
						<span v-if="item.indicate" :class="$style.indicator" class="_blink"><i class="_indicatorCircle"></i></span>
					</button>

					<button
						v-else-if="item.type === 'switch'"
						type="button"
						role="menuitemcheckbox"
						:aria-checked="item.ref.value"
						tabindex="0"
						class="_button"
						:class="$style.item"
						:disabled="unref(item.disabled)"
						@click.prevent="toggleSwitch(item)"
					>
						<i v-if="item.icon" class="ti-fw" :class="[$style.icon, item.icon]"></i>
						<div :class="$style.itemContent">
							<div :class="$style.itemTitle">{{ unref(item.text) }}</div>
							<div v-if="unref(item.caption)" :class="$style.itemCaption">{{ unref(item.caption) }}</div>
						</div>
						<MkSwitchButton :class="$style.switchTrailing" :checked="item.ref" :disabled="item.disabled" @toggle="toggleSwitch(item)"/>
					</button>

					<button
						v-else-if="item.type === 'radio'"
						type="button"
						role="menuitem"
						tabindex="0"
						class="_button"
						:class="$style.item"
						:disabled="unref(item.disabled)"
						@click="openRadioSubmenu(item)"
					>
						<i v-if="item.icon" class="ti-fw" :class="[$style.icon, item.icon]"></i>
						<div :class="$style.itemContent">
							<div :class="$style.itemTitle">{{ unref(item.text) }}</div>
							<div v-if="unref(item.caption)" :class="$style.itemCaption">{{ unref(item.caption) }}</div>
						</div>
						<i class="ti ti-chevron-right ti-fw" :class="$style.caret"></i>
					</button>

					<button
						v-else-if="item.type === 'radioOption'"
						type="button"
						role="menuitemradio"
						:aria-checked="Boolean(unref(item.active))"
						tabindex="0"
						class="_button"
						:class="[$style.item, { [$style.itemActive]: Boolean(unref(item.active)) }]"
						@click="onRadioOptionClick(item.action, $event, Boolean(unref(item.active)))"
					>
						<i class="ti ti-fw" :class="[$style.icon, unref(item.active) ? 'ti-circle-check-filled' : 'ti-circle']"></i>
						<div :class="$style.itemContent">
							<div :class="$style.itemTitle">{{ unref(item.text) }}</div>
							<div v-if="unref(item.caption)" :class="$style.itemCaption">{{ unref(item.caption) }}</div>
						</div>
					</button>

					<button
						v-else-if="item.type === 'parent'"
						type="button"
						role="menuitem"
						tabindex="0"
						class="_button"
						:class="$style.item"
						@click="openParentSubmenu(item)"
					>
						<i v-if="item.icon" class="ti-fw" :class="[$style.icon, item.icon]"></i>
						<div :class="$style.itemContent">
							<div :class="$style.itemTitle">{{ unref(item.text) }}</div>
							<div v-if="unref(item.caption)" :class="$style.itemCaption">{{ unref(item.caption) }}</div>
						</div>
						<i class="ti ti-chevron-right ti-fw" :class="$style.caret"></i>
					</button>

					<button
						v-else
						type="button"
						role="menuitem"
						tabindex="0"
						class="_button"
						:class="[$style.item, { [$style.itemDanger]: item.danger, [$style.itemActive]: Boolean(unref(item.active)) }]"
						@click="onActionClick(item.action, $event)"
					>
						<i v-if="item.icon" class="ti-fw" :class="[$style.icon, item.icon]"></i>
						<MkAvatar v-if="item.avatar" :user="item.avatar" :class="$style.avatar"/>
						<div :class="$style.itemContent">
							<div :class="$style.itemTitle">{{ unref(item.text) }}</div>
							<div v-if="unref(item.caption)" :class="$style.itemCaption">{{ unref(item.caption) }}</div>
						</div>
						<span v-if="item.indicate" :class="$style.indicator" class="_blink"><i class="_indicatorCircle"></i></span>
					</button>
				</template>

				<div v-if="resolvedItems.length === 0" :class="[$style.item, $style.emptyItem]">
					{{ i18n.ts.none }}
				</div>
			</div>

			<div ref="drawerHandleEl" data-pakki-drawer-handle="true" :class="$style.drawerHandle" aria-hidden="true"></div>
		</div>
			</div>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, unref, useTemplateRef, watch } from 'vue';
import type { Component } from 'vue';
import {
	PAKKI_NOTE_DRAWER_SPRINGS,
	acquirePakkiSelectionSuppression,
	applyPakkiNoteDrawerFrameDom,
	calibratePakkiLiveFloatingCardStickyOffsets,
	calibratePakkiSnapshotStickyOffsets,
	clearPakkiWindowSelection,
	computePakkiNoteDrawerFrame,
	computePakkiNoteDrawerLayout,
	installPakkiClickSwallower,
	measurePakkiNoteCardCollar,
	measurePakkiOriginRadiusPx,
	preparePakkiNoteCardSnapshot,
	resolvePakkiDrawerZIndex,
	triggerPakkiLightHaptic,
} from '@pakki/note/pakki-note-drawer-utils.js';
import type { PakkiNoteDrawerLayout, PakkiStickyCompensation } from '@pakki/note/pakki-note-drawer-utils.js';
import { runPakkiSpring } from '@/utility/pakki-motion.js';
import type { PakkiMotionHandle } from '@/utility/pakki-motion.js';
import MkSwitchButton from '@/components/MkSwitch.button.vue';
import { mainRouter } from '@/router.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import type { InnerMenuItem, MenuAction, MenuItem, MenuParent, MenuRadio, MenuSwitch } from '@/types/menu.js';

const props = defineProps<{
	originEl: HTMLElement;
	items: MenuItem[];
	anchorX?: number;
	floatingCard?: {
		component: Component;
		props: Record<string, unknown>;
	};
}>();

const emit = defineEmits<{
	(ev: 'closing'): void;
	(ev: 'closed'): void;
}>();

type SubmenuFrame = {
	title: string;
	items: MenuItem[];
};

const isInteractiveCard = computed(() => Boolean(props.floatingCard));
const zIndex = resolvePakkiDrawerZIndex(props.originEl, () => os.claimZIndex('low'));
const backdropEl = useTemplateRef('backdropEl');
const stageEl = useTemplateRef('stageEl');
const cardShadowEl = useTemplateRef('cardShadowEl');
const cardClipEl = useTemplateRef('cardClipEl');
const cardCloneHostEl = useTemplateRef('cardCloneHostEl');
const cardFadeEl = useTemplateRef('cardFadeEl');
const drawerAnchorEl = useTemplateRef('drawerAnchorEl');
const drawerSlideEl = useTemplateRef('drawerSlideEl');
const drawerSurfaceEl = useTemplateRef('drawerSurfaceEl');
const drawerPanelEl = useTemplateRef('drawerPanelEl');
const drawerHandleEl = useTemplateRef('drawerHandleEl');

const originCollar = measurePakkiNoteCardCollar(props.originEl);
const originRadius = measurePakkiOriginRadiusPx(props.originEl);
const liftedRadius = originRadius >= 12 ? originRadius : 20;
const originRect = props.originEl.getBoundingClientRect();
const pendingAsyncCount = props.items.reduce((acc, entry) => acc + (isPromiseMenuItem(entry) ? 1 : 0), 0);
const layout = ref<PakkiNoteDrawerLayout>(computePakkiNoteDrawerLayout({
	originRect: {
		left: originRect.left,
		top: originRect.top,
		width: originRect.width,
		height: originRect.height,
	},
	viewportWidth: window.innerWidth,
	viewportHeight: window.innerHeight,
	pendingAsyncCount,
	anchorX: props.anchorX,
	cardCollar: originCollar,
}));

const submenuStack = shallowRef<SubmenuFrame[]>([]);
const asyncCache = new WeakMap<Promise<unknown>, InnerMenuItem | null>();
const resolvedItems = shallowRef<InnerMenuItem[]>([]);
const currentItems = computed(() => (
	submenuStack.value.length > 0
		? submenuStack.value[submenuStack.value.length - 1].items
		: props.items
));
const currentSubmenuTitle = computed(() => (
	submenuStack.value.length > 0
		? submenuStack.value[submenuStack.value.length - 1].title
		: ''
));

const savedOriginOpacity = props.originEl.style.opacity;
const savedOriginPointerEvents = props.originEl.style.pointerEvents;
let originRestored = false;
let mountedOnce = false;
let closing = false;
let closed = false;
let cardProgress = 0;
let drawerProgress = 0;
let measuredPanelHeight = layout.value.effectiveDrawerHeight;
let stickyCompensations: PakkiStickyCompensation[] = [];
let cardSpring: PakkiMotionHandle | null = null;
let drawerSpring: PakkiMotionHandle | null = null;
let fallbackCloseTimer: number | null = null;
let suppressionTimer: number | null = null;
let cardResizeRaf: number | null = null;
let cardResizeObserver: ResizeObserver | null = null;
let releaseDrawerSuppression: (() => void) | null = null;
let suppressionReleased = false;

function releaseSuppressionOnce(): void {
	if (suppressionReleased) return;
	suppressionReleased = true;
	if (suppressionTimer != null) {
		window.clearTimeout(suppressionTimer);
		suppressionTimer = null;
	}
	releaseDrawerSuppression?.();
	releaseDrawerSuppression = null;
}

function onFloatingCardContextMenu(ev: MouseEvent): void {
	if (!props.floatingCard) {
		ev.preventDefault();
	}
	ev.stopPropagation();
}

function isPromiseMenuItem(
	value: MenuItem,
): value is Extract<MenuItem, Promise<unknown>> {
	return value != null
		&& typeof value === 'object'
		&& 'then' in value
		&& typeof (value as { then?: unknown }).then === 'function';
}

function syncResolvedItems(): void {
	if (closed) return;
	const list = currentItems.value;
	const out: InnerMenuItem[] = [];
	for (const entry of list) {
		if (isPromiseMenuItem(entry)) {
			const cached = asyncCache.get(entry);
			if (cached === undefined) {
				asyncCache.set(entry, { type: 'pending' });
				out.push({ type: 'pending' });
				void entry.then((resolved) => {
					asyncCache.set(entry, resolved ?? null);
					syncResolvedItems();
				}).catch(() => {
					asyncCache.set(entry, null);
					syncResolvedItems();
				});
			} else if (cached != null) {
				out.push(cached);
			}
		} else if (entry != null) {
			out.push(entry as InnerMenuItem);
		}
	}
	resolvedItems.value = out;
}

watch(currentItems, syncResolvedItems, { immediate: true });

function restoreOriginEl(): void {
	if (originRestored) return;
	originRestored = true;
	props.originEl.style.opacity = savedOriginOpacity;
	props.originEl.style.pointerEvents = savedOriginPointerEvents;
}

function applyFrame(): void {
	const currentLayout = layout.value;
	const frame = computePakkiNoteDrawerFrame({
		layout: currentLayout,
		cardProgress,
		drawerProgress,
		originRadius,
		liftedRadius,
		panelHeight: measuredPanelHeight,
	});
	applyPakkiNoteDrawerFrameDom({
		backdropEl: backdropEl.value,
		stageEl: stageEl.value,
		cardShadowEl: cardShadowEl.value,
		cardClipEl: cardClipEl.value,
		cardFadeEl: cardFadeEl.value ?? null,
		drawerAnchorEl: drawerAnchorEl.value,
		drawerSlideEl: drawerSlideEl.value,
		drawerSurfaceEl: drawerSurfaceEl.value,
		drawerHandleEl: drawerHandleEl.value,
		stickyCompensations,
	}, frame, currentLayout.drawerRelLeft);
}

function refreshPanelMeasurement(): void {
	const panelHeight = drawerPanelEl.value?.offsetHeight || drawerPanelEl.value?.scrollHeight || 0;
	if (panelHeight > 0) {
		measuredPanelHeight = panelHeight;
	}
	applyFrame();
}

function finishClose(): void {
	if (closed) return;
	closed = true;
	if (fallbackCloseTimer != null) {
		window.clearTimeout(fallbackCloseTimer);
		fallbackCloseTimer = null;
	}
	cardSpring?.cancel();
	drawerSpring?.cancel();
	releaseSuppressionOnce();
	restoreOriginEl();
	emit('closed');
}

function requestClose(): void {
	if (closing || closed) return;
	closing = true;
	emit('closing');
	triggerPakkiLightHaptic(8);
	cardSpring?.cancel();
	drawerSpring?.cancel();

	let remaining = 2;
	const onSpringDone = () => {
		remaining -= 1;
		if (remaining <= 0) {
			finishClose();
		}
	};

	fallbackCloseTimer = window.setTimeout(finishClose, 380);
	cardSpring = runPakkiSpring({
		from: cardProgress,
		to: 0,
		config: PAKKI_NOTE_DRAWER_SPRINGS.cardLift,
		onUpdate: (value) => {
			cardProgress = value;
			applyFrame();
		},
		onComplete: onSpringDone,
	});
	drawerSpring = runPakkiSpring({
		from: drawerProgress,
		to: 0,
		config: PAKKI_NOTE_DRAWER_SPRINGS.drawerClose,
		onUpdate: (value) => {
			drawerProgress = value;
			applyFrame();
		},
		onComplete: onSpringDone,
	});
}

function onBackdropPointerDown(): void {
	installPakkiClickSwallower(360);
	requestClose();
}

function onActionClick(action: MenuAction, ev: MouseEvent): void {
	action(ev as unknown as PointerEvent);
	requestClose();
}

function onRadioOptionClick(action: MenuAction, ev: MouseEvent, active: boolean): void {
	if (active) return;
	action(ev as unknown as PointerEvent);
}

function onLinkClick(): void {
	requestClose();
}

function toggleSwitch(item: MenuSwitch): void {
	if (unref(item.disabled)) return;
	item.ref.value = !item.ref.value;
}

async function openParentSubmenu(item: MenuParent): Promise<void> {
	const rawChildren = typeof item.children === 'function' ? await item.children() : item.children;
	submenuStack.value = [
		...submenuStack.value,
		{
			title: unref(item.text),
			items: rawChildren,
		},
	];
	await nextTick();
	refreshPanelMeasurement();
}

function openRadioSubmenu(item: MenuRadio): void {
	const options: MenuItem[] = item.options.map((opt) => ({
		type: 'radioOption',
		text: opt.label,
		active: computed(() => item.ref.value === opt.value),
		action: () => {
			item.ref.value = opt.value;
		},
	}));
	submenuStack.value = [
		...submenuStack.value,
		{
			title: unref(item.text),
			items: options,
		},
	];
	void nextTick().then(refreshPanelMeasurement);
}

function popSubmenu(): void {
	if (submenuStack.value.length === 0) return;
	submenuStack.value = submenuStack.value.slice(0, -1);
	void nextTick().then(refreshPanelMeasurement);
}

const onWindowKeyDown = (ev: KeyboardEvent) => {
	if (ev.key === 'Escape') {
		ev.preventDefault();
		ev.stopPropagation();
		requestClose();
	}
};

const onWindowResize = () => {
	if (!closing && !closed) {
		requestClose();
	}
};

watch(resolvedItems, () => {
	if (mountedOnce && !closing && !closed) {
		void nextTick().then(refreshPanelMeasurement);
	}
});

onMounted(async () => {
	clearPakkiWindowSelection();
	releaseDrawerSuppression = acquirePakkiSelectionSuppression();
	suppressionTimer = window.setTimeout(releaseSuppressionOnce, 360);
	window.addEventListener('pointerup', releaseSuppressionOnce, { capture: true, once: true, passive: true });
	window.addEventListener('touchend', releaseSuppressionOnce, { capture: true, once: true, passive: true });
	window.addEventListener('pointercancel', releaseSuppressionOnce, { capture: true, once: true, passive: true });
	if (props.floatingCard) {
		await nextTick();
		stickyCompensations = cardCloneHostEl.value
			? calibratePakkiLiveFloatingCardStickyOffsets(props.originEl, cardCloneHostEl.value)
			: [];
	} else {
		const prepared = preparePakkiNoteCardSnapshot(props.originEl);
		if (cardCloneHostEl.value) {
			cardCloneHostEl.value.innerHTML = '';
			cardCloneHostEl.value.appendChild(prepared.clone);
			stickyCompensations = calibratePakkiSnapshotStickyOffsets(prepared.clone, prepared.stickyNodes);
		}
	}
	const initialPanelHeight = drawerPanelEl.value?.offsetHeight || drawerPanelEl.value?.scrollHeight || undefined;
	const latestRect = props.originEl.getBoundingClientRect();
	const calibratedLayout = computePakkiNoteDrawerLayout({
		originRect: {
			left: latestRect.left,
			top: latestRect.top,
			width: latestRect.width,
			height: latestRect.height,
		},
		viewportWidth: window.innerWidth,
		viewportHeight: window.innerHeight,
		measuredDrawerHeight: initialPanelHeight,
		pendingAsyncCount,
		anchorX: props.anchorX,
		cardCollar: originCollar,
	});
	layout.value = calibratedLayout;
	measuredPanelHeight = initialPanelHeight && initialPanelHeight > 0
		? initialPanelHeight
		: calibratedLayout.effectiveDrawerHeight;
	mountedOnce = true;

	props.originEl.style.opacity = '0';
	props.originEl.style.pointerEvents = 'none';
	applyFrame();
	triggerPakkiLightHaptic(10);

	const liveHost = cardCloneHostEl.value;
	let lastObservedHeight = liveHost?.offsetHeight || latestRect.height;
	if (props.floatingCard && liveHost && typeof window.ResizeObserver === 'function') {
		cardResizeObserver = new window.ResizeObserver(() => {
			if (!mountedOnce || closing || closed) return;
			const nextHeight = liveHost.offsetHeight;
			if (nextHeight <= 0 || Math.abs(nextHeight - lastObservedHeight) <= 1) return;
			lastObservedHeight = nextHeight;
			if (cardResizeRaf != null) return;
			cardResizeRaf = window.requestAnimationFrame(() => {
				cardResizeRaf = null;
				if (closing || closed) return;
				const cur = layout.value;
				layout.value = computePakkiNoteDrawerLayout({
					originRect: {
						left: cur.originLeft,
						top: cur.originTop,
						width: cur.originWidth,
						height: lastObservedHeight,
					},
					viewportWidth: window.innerWidth,
					viewportHeight: window.innerHeight,
					measuredDrawerHeight: measuredPanelHeight,
					pendingAsyncCount,
					anchorX: props.anchorX,
					cardCollar: originCollar,
				});
				applyFrame();
			});
		});
		cardResizeObserver.observe(liveHost);
	}

	window.addEventListener('keydown', onWindowKeyDown, true);
	window.addEventListener('resize', onWindowResize, { passive: true });
	mainRouter?.on?.('change', finishClose);
	drawerPanelEl.value?.focus({ preventScroll: true });

	cardSpring = runPakkiSpring({
		from: 0,
		to: 1,
		config: PAKKI_NOTE_DRAWER_SPRINGS.cardLift,
		onUpdate: (value) => {
			cardProgress = value;
			applyFrame();
		},
	});
	drawerSpring = runPakkiSpring({
		from: 0,
		to: 1,
		config: PAKKI_NOTE_DRAWER_SPRINGS.drawerOpen,
		onUpdate: (value) => {
			drawerProgress = value;
			applyFrame();
		},
	});
	await nextTick();
});

onBeforeUnmount(() => {
	window.removeEventListener('pointerup', releaseSuppressionOnce, true);
	window.removeEventListener('touchend', releaseSuppressionOnce, true);
	window.removeEventListener('pointercancel', releaseSuppressionOnce, true);
	if (cardResizeRaf != null) {
		window.cancelAnimationFrame(cardResizeRaf);
		cardResizeRaf = null;
	}
	cardResizeObserver?.disconnect();
	cardResizeObserver = null;
	if (fallbackCloseTimer != null) {
		window.clearTimeout(fallbackCloseTimer);
		fallbackCloseTimer = null;
	}
	cardSpring?.cancel();
	drawerSpring?.cancel();
	releaseSuppressionOnce();
	window.removeEventListener('keydown', onWindowKeyDown, true);
	window.removeEventListener('resize', onWindowResize);
	mainRouter?.off?.('change', finishClose);
	restoreOriginEl();
});
</script>

<style lang="scss" module>
.overlayRoot {
	position: fixed;
	inset: 0;
	overflow: hidden;
	pointer-events: auto;
	touch-action: none;
}

.backdrop {
	position: fixed;
	inset: 0;
	background: rgba(15, 23, 42, 0.26);
	backdrop-filter: blur(8px);
	-webkit-backdrop-filter: blur(8px);
	opacity: 0;
	touch-action: none;
	user-select: none;
	-webkit-user-select: none;
	-webkit-touch-callout: none;
}

.compositeStage {
	position: fixed;
	left: 0;
	top: 0;
	z-index: 1;
	will-change: transform;
	pointer-events: none;
}

.floatingCardWrap {
	position: relative;
	z-index: 2;
	pointer-events: none;
}

.floatingCardWrapInteractive {
	pointer-events: auto;
	touch-action: pan-y;
}

.floatingCardShadow {
	position: absolute;
	left: 0;
	top: 0;
	corner-shape: var(--pakki-corner, round);
	box-shadow: 0 18px 42px -8px rgba(0, 0, 0, 0.28), 0 4px 14px rgba(0, 0, 0, 0.14);
	opacity: 0;
	pointer-events: none;
	will-change: opacity;
}

.floatingCardClip {
	position: absolute;
	inset: 0;
	overflow: hidden;
	background: var(--pakki-surface, var(--MI_THEME-panel));
	will-change: clip-path;
}

.cardSnapshotHost {
	container-type: inline-size;
	transform-origin: top left;
	pointer-events: none;
	will-change: transform;

	:global([data-pakki-drawer-snapshot-root='true']),
	:global([data-pakki-drawer-snapshot-root='true'] *) {
		transition: none !important;
		animation: none !important;
	}

	:global(._selectable) {
		user-select: none !important;
		-webkit-user-select: none !important;
		-webkit-touch-callout: none !important;
	}
}

.cardLiveHost {
	container-type: inline-size;
	transform-origin: top left;
	pointer-events: auto;
	user-select: text;
	-webkit-user-select: text;
	-webkit-touch-callout: default;
	will-change: transform;

	> * {
		margin: 0 !important;
		opacity: 1 !important;
		visibility: visible !important;
		content-visibility: visible !important;
		contain-intrinsic-size: auto !important;
	}
}

.floatingCardFade {
	position: absolute;
	left: 0;
	right: 0;
	height: 36px;
	background: linear-gradient(to bottom, transparent, var(--pakki-surface, var(--MI_THEME-panel)));
	opacity: 0;
	pointer-events: none;
	will-change: opacity;
}

.drawerAnchor {
	position: absolute;
	left: 0;
	top: 0;
	z-index: 1;
	clip-path: inset(0px -40px -80px -40px);
	pointer-events: none;
	will-change: transform;
}

.drawerSlide {
	position: relative;
	width: 100%;
	opacity: 0;
	pointer-events: none;
	will-change: transform, opacity;
}

.drawerSurface {
	position: absolute;
	left: 0;
	right: 0;
	top: -12px;
	bottom: 0;
	border-radius: 0 0 22px 22px;
	corner-shape: var(--pakki-corner, round);
	background: var(--pakki-surface-floating, var(--pakki-surface, var(--MI_THEME-panel)));
	backdrop-filter: saturate(140%) blur(20px);
	-webkit-backdrop-filter: saturate(140%) blur(20px);
	border: 1px solid var(--pakki-border-subtle, rgba(128, 128, 128, 0.14));
	border-top: none;
	box-shadow: 0 18px 40px -10px rgba(0, 0, 0, 0.24), 0 4px 12px rgba(0, 0, 0, 0.08);
	transform-origin: 50% 12px;
	will-change: transform;
	pointer-events: none;
}

.drawerPanel {
	position: relative;
	z-index: 1;
	display: flex;
	flex-direction: column;
	width: 100%;
	border-radius: 0 0 22px 22px;
	corner-shape: var(--pakki-corner, round);
	background: transparent;
	border: none;
	box-shadow: none;
	pointer-events: auto;
	touch-action: pan-y;
	user-select: none;
	-webkit-user-select: none;
	-webkit-touch-callout: none;
	&:focus { outline: none; }
}
.drawerHandle {
	flex-shrink: 0;
	width: 36px;
	height: 4px;
	border-radius: 999px;
	background: currentColor;
	opacity: 0.2;
	margin: 4px auto 8px;
	will-change: transform;
}
.submenuBack {
	flex-shrink: 0;
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	padding: 10px 14px;
	font-weight: 600;
	font-size: 0.92em;
	color: var(--MI_THEME-fg);
	border-bottom: 1px solid var(--pakki-border-subtle, rgba(128, 128, 128, 0.12));
	@media (hover: hover) and (pointer: fine) {
		&:hover { background: var(--pakki-surface-hover, rgba(128, 128, 128, 0.08)); }
	}
}
.submenuBackTitle, .itemTitle, .itemCaption {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.drawerItems {
	overflow-y: auto;
	overscroll-behavior: contain;
	-webkit-overflow-scrolling: touch;
	padding: 8px 8px 6px;
}
.item {
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
	min-height: 42px;
	padding: 9px 12px;
	box-sizing: border-box;
	border-radius: 13px;
	corner-shape: var(--pakki-corner, round);
	color: var(--MI_THEME-fg);
	text-align: left;
	text-decoration: none;
	font-size: 0.94em;
	transition: background-color 120ms ease, transform 100ms ease;
	@media (hover: hover) and (pointer: fine) {
		&:hover:not(:disabled) { background: var(--pakki-surface-hover, rgba(128, 128, 128, 0.08)); }
	}
	&:active:not(:disabled) {
		background: var(--pakki-surface-hover, rgba(128, 128, 128, 0.12));
		transform: scale(0.985);
	}
	&:disabled { opacity: 0.45; cursor: default; }
}
.itemDanger { color: var(--MI_THEME-error, #e04f5f); }
.itemActive { color: var(--MI_THEME-accent); font-weight: 600; }
.icon { flex-shrink: 0; font-size: 1.08em; opacity: 0.85; }
.avatar { flex-shrink: 0; width: 22px; height: 22px; }
.itemContent { flex: 1 1 auto; min-width: 0; }
.itemCaption { font-size: 0.8em; opacity: 0.68; }
.caret { flex-shrink: 0; opacity: 0.55; }
.switchTrailing, .indicator { margin-left: auto; flex-shrink: 0; }
.divider { height: 1px; margin: 6px 8px; background: var(--pakki-border-subtle, rgba(128, 128, 128, 0.14)); }
.label { padding: 6px 12px 4px; font-size: 0.78em; font-weight: 600; opacity: 0.58; }
.pending { justify-content: center; opacity: 0.6; }
.componentItem { padding: 4px 8px; }
.emptyItem { justify-content: center; opacity: 0.55; }
</style>
