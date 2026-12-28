<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="rootEl" :class="$style.root">
	<button :class="$style.item" class="_button" @click="drawerMenuShowing = true">
		<div :class="$style.itemInner">
			<i :class="$style.itemIcon" class="ti ti-menu-2"></i><span v-if="menuIndicated" :class="$style.itemIndicator" class="_blinkingIndicator"><i class="_indicatorCircle"></i></span>
		</div>
	</button>

	<button :class="$style.item" class="_button" @click="onHomeClick">
		<div :class="$style.itemInner">
			<i :class="$style.itemIcon" class="ti ti-home"></i>
		</div>
	</button>

	<button
		:class="$style.item"
		class="_button"
		@pointerenter="prefetchNotificationsHover"
		@pointerdown="prefetchNotificationsPress"
		@click="mainRouter.replace('/my/notifications')"
	>
		<div :class="$style.itemInner">
			<i :class="$style.itemIcon" class="ti ti-bell"></i>
			<span v-if="$i?.hasUnreadNotification" :class="$style.itemIndicator" class="_blinkingIndicator">
				<span class="_indicateCounter" :class="$style.itemIndicateValueIcon">{{ $i.unreadNotificationsCount > 99 ? '99+' : $i.unreadNotificationsCount }}</span>
			</span>
		</div>
	</button>

	<button :class="$style.item" class="_button" @click="widgetsShowing = true">
		<div :class="$style.itemInner">
			<i :class="$style.itemIcon" class="ti ti-apps"></i>
		</div>
	</button>

	<button
		:class="[$style.item, $style.post]"
		class="_button"
		data-testid="open-post-form"
		@pointerenter="prefetchPostFormHover"
		@pointerdown="prefetchPostFormPress"
		@click="os.post()"
	>
		<div :class="$style.itemInner">
			<i :class="$style.itemIcon" class="ti ti-pencil"></i>
		</div>
	</button>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef, watch } from 'vue';
import { $i } from '@/i.js';
import * as os from '@/os.js';
import { mainRouter } from '@/router.js';
import { navbarItemDef } from '@/navbar.js';
import { loadPostForm } from '@/utility/interactive-components.js';
import {
	prefetchFrontendDialogOnHover,
	prefetchFrontendDialogOnPress,
	prefetchResolvedRoute,
	prefetchResolvedRouteOnHover,
} from '@/utility/route-warmup.js';

const drawerMenuShowing = defineModel<boolean>('drawerMenuShowing');
const widgetsShowing = defineModel<boolean>('widgetsShowing');

const rootEl = useTemplateRef('rootEl');

const menuIndicated = computed(() => {
	for (const def in navbarItemDef) {
		if (def === 'notifications') continue;
		if (navbarItemDef[def].indicated) return true;
	}
	return false;
});

function onHomeClick() {
	const { path } = mainRouter.currentRoute.value;
	if (path === '/timeline' || (path === '/' && $i != null)) {
		mainRouter.emit('same');
		return;
	}
	mainRouter.replace('/');
}

function prefetchNotificationsHover() {
	prefetchResolvedRouteOnHover(mainRouter.resolve('/my/notifications'));
}

function prefetchNotificationsPress() {
	prefetchResolvedRoute(mainRouter.resolve('/my/notifications'));
}

function prefetchPostFormHover() {
	prefetchFrontendDialogOnHover('dialog:post-form', loadPostForm);
}

function prefetchPostFormPress() {
	void prefetchFrontendDialogOnPress('dialog:post-form', loadPostForm);
}

const rootElHeight = ref(0);

watch(rootEl, () => {
	if (rootEl.value) {
		rootElHeight.value = rootEl.value.offsetHeight;
		window.document.body.style.setProperty('--MI-minBottomSpacing', 'var(--MI-minBottomSpacingMobile)');
	} else {
		rootElHeight.value = 0;
		window.document.body.style.setProperty('--MI-minBottomSpacing', '0px');
	}
}, {
	immediate: true,
});
</script>

<style lang="scss" module>
.root {
	position: relative;
	z-index: 1;
	padding-bottom: env(safe-area-inset-bottom, 0px);
	display: grid;
	grid-template-columns: 1fr 1fr 1fr 1fr 1fr;
	width: 100%;
	box-sizing: border-box;
	background: var(--MI_THEME-navBg);
	color: var(--MI_THEME-navFg);
	border-top: solid 0.5px var(--MI_THEME-divider);
}

:global(body[data-game-playing='1']) .root {
	display: none;
}

.item {
	padding: 12px 0;

	&:first-child {
		padding-left: 12px;
	}

	&:last-child {
		padding-right: 12px;
	}

	&.post {
		.itemInner {
			background: linear-gradient(90deg, var(--MI_THEME-buttonGradateA), var(--MI_THEME-buttonGradateB));
			color: var(--MI_THEME-fgOnAccent);

			&:hover {
				background: linear-gradient(90deg, hsl(from var(--MI_THEME-accent) h s calc(l + 5)), hsl(from var(--MI_THEME-accent) h s calc(l + 5)));
			}

			&:active {
				background: linear-gradient(90deg, hsl(from var(--MI_THEME-accent) h s calc(l + 5)), hsl(from var(--MI_THEME-accent) h s calc(l + 5)));
			}
		}
	}
}

.itemInner {
	position: relative;
	padding: 0;
	aspect-ratio: 1.5;
	width: 100%;
	max-width: 42px;
	margin: auto;
	align-content: center;
	border-radius: 70% / 100%;
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
	transition: background-color var(--MI-dur-fast) var(--MI-ease-out), color var(--MI-dur-fast) var(--MI-ease-out), transform var(--MI-dur-instant) var(--MI-ease-out);

	&:hover {
		background: var(--MI_THEME-panelHighlight);
	}

	&:active {
		background: var(--MI_THEME-panelHighlight);
	}
}

.itemIcon {
	font-size: 15px;
}

.itemIndicator {
	position: absolute;
	bottom: -4px;
	left: 0;
	right: 0;
	color: var(--MI_THEME-indicator);
	font-size: 10px;
	pointer-events: none;

	&:has(.itemIndicateValueIcon) {
		animation: none;
		font-size: 8px;
	}
}
</style>
