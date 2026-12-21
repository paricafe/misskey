<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<div v-if="!narrow && !isRoot" :class="$style.side">
		<div :class="$style.sideBanner" :style="{ backgroundImage: instance.backgroundImageUrl ? `url(${ instance.backgroundImageUrl })` : 'none' }"></div>
		<div :class="$style.sideDashboard">
			<MkVisitorDashboard/>
		</div>
	</div>

	<div :class="$style.main">
		<div v-if="narrow && !isRoot" :class="$style.header">
			<MkInstanceIcon :src="instance.iconUrl" :class="$style.headerIcon"/>
			<MkA to="/" :class="$style.headerTitle">{{ instanceName }}</MkA>
			<div :class="$style.headerActions">
				<MkButton rounded @click="switchToPakki">{{ i18n.ts.pakki }}</MkButton>
				<MkButton rounded @click="signin">{{ i18n.ts.login }}</MkButton>
				<MkButton primary rounded @click="signup">{{ i18n.ts.signup }}</MkButton>
			</div>
		</div>
		<div :class="$style.content">
			<RouterView/>
		</div>
	</div>
</div>
<XCommon/>
</template>

<script lang="ts" setup>
import { onMounted, onBeforeUnmount, provide, ref, computed, defineAsyncComponent } from 'vue';
import { instanceName } from '@@/js/config.js';
import XCommon from './_common_/common.vue';
import type { PageMetadata } from '@/page.js';
import { instance } from '@/instance.js';
import { provideMetadataReceiver, provideReactiveMetadata } from '@/page.js';
import { i18n } from '@/i18n.js';
import { mainRouter } from '@/router.js';
import { DI } from '@/di.js';
import MkButton from '@/components/MkButton.vue';
import MkInstanceIcon from '@/components/MkInstanceIcon.vue';
import * as os from '@/os.js';
import { switchUiMode } from '@/ui/ui-modes.js';

const MkVisitorDashboard = defineAsyncComponent(() => import('@/components/MkVisitorDashboard.vue'));

const isRoot = computed(() => mainRouter.currentRoute.value.name === 'index');

const pageMetadata = ref<null | PageMetadata>(null);

provide(DI.router, mainRouter);
provideMetadataReceiver((metadataGetter) => {
	const info = metadataGetter();
	pageMetadata.value = info;
	if (pageMetadata.value) {
		if (isRoot.value && pageMetadata.value.title === instanceName) {
			window.document.title = pageMetadata.value.title;
		} else {
			window.document.title = `${pageMetadata.value.title} | ${instanceName}`;
		}
	}
});
provideReactiveMetadata(pageMetadata);

const narrow = ref(window.innerWidth < 1280);

function updateNarrow() {
	narrow.value = window.innerWidth < 1280;
}

function switchToPakki() {
	switchUiMode('pakki');
}

async function signin() {
	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkSigninDialog.vue').then((x) => x.default), {
		autoSet: true,
	}, {
		closed: () => dispose(),
	});
}

async function signup() {
	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkSignupDialog.vue').then((x) => x.default), {
		autoSet: true,
	}, {
		closed: () => dispose(),
	});
}

onMounted(() => {
	window.addEventListener('resize', updateNarrow, { passive: true });
});

onBeforeUnmount(() => {
	window.removeEventListener('resize', updateNarrow);
});
</script>

<style>
.github-corner:hover .octo-arm{animation:octocat-wave 560ms ease-in-out}@keyframes octocat-wave{0%,100%{transform:rotate(0)}20%,60%{transform:rotate(-25deg)}40%,80%{transform:rotate(10deg)}}@media (max-width:500px){.github-corner:hover .octo-arm{animation:none}.github-corner .octo-arm{animation:octocat-wave 560ms ease-in-out}}
</style>

<style lang="scss" module>
.root {
	display: flex;
	height: 100dvh;
	overflow: clip;
}

.main {
	display: flex;
	flex-direction: column;
	flex: 1;
	min-width: 0;
}

.header {
	padding: 16px;
	display: flex;
	align-items: center;
	background: var(--MI_THEME-panel);
}

.headerIcon {
	width: 48px;
	height: 48px;
	flex-shrink: 0;
	vertical-align: bottom;
	border-radius: 8px;
}

.headerTitle {
	margin: 0 16px;
	font-weight: bold;
}

.headerActions {
	margin-left: auto;
	display: flex;
	align-items: center;
	gap: 8px;
}

.side {
	position: relative;
	width: 500px;
	overflow-y: scroll;
	background: var(--MI_THEME-accent);
}

.sideBanner {
	position: absolute;
	top: 0;
	left: 0;
	width: 100%;
	aspect-ratio: 1.5;
	background-position: center;
	background-size: cover;
	-webkit-mask-image: linear-gradient(rgba(0, 0, 0, 1.0), transparent);
	mask-image: linear-gradient(rgba(0, 0, 0, 1.0), transparent);
}

.sideDashboard {
	padding: 32px;
}

.content {
	display: flex;
	flex-direction: column;
	height: 100dvh;
}
</style>
