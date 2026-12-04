<!--
SPDX-FileCopyrightText: syuilo and other misskey contributors
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root" :style="[themeColorStyle, { cursor: prefer.s.clickToShowInstanceTickerWindow ? 'pointer' : 'default' }]" @click.stop="showInstanceTickerWindow">
	<img v-if="faviconUrl" :class="$style.icon" :src="faviconUrl"/>
	<div :class="$style.name">{{ instanceName }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { instanceName as localInstanceName } from '@@/js/config.js';
import type { CSSProperties } from 'vue';
import { instance as localInstance } from '@/instance.js';
import * as os from '@/os.js';
import { prefer } from '@/preferences.js';
import { getProxiedImageUrlNullable } from '@/utility/media-proxy.js';

const props = defineProps<{
	host: string | null;
	instance?: {
		faviconUrl?: string | null
		name: string | null
		themeColor?: string | null
	}
}>();

const instanceName = computed(() => props.host == null ? localInstanceName : props.instance?.name ?? props.host);

const faviconUrl = computed(() => {
	let imageSrc: string | null = null;
	if (props.host == null) {
		if (localInstance.iconUrl == null) {
			return '/favicon.ico';
		} else {
			imageSrc = localInstance.iconUrl;
		}
	} else {
		imageSrc = props.instance?.faviconUrl ?? null;
	}
	return getProxiedImageUrlNullable(imageSrc);
});

const themeColorStyle = computed<CSSProperties>(() => {
	const themeColor = (props.host == null ? localInstance.themeColor : props.instance?.themeColor) ?? '#777777';
	return {
		background: `${themeColor}`,
	};
});

function showInstanceTickerWindow() {
	if (!prefer.s.clickToShowInstanceTickerWindow) return;
	if (props.host) {
		os.pageWindow(`/instance-info/${props.host}`);
	} else {
		os.pageWindow('/about');
	}
}
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: center;
	height: 1.5ex;
	border-radius: 1.0rem;
	padding: 4px;
	overflow: clip;
	color: #fff;

}

.icon {
	height: 2ex;
	flex-shrink: 0;
}

.name {
	padding: 0.5ex;
	margin: -0.5ex;
	margin-left: calc(4px - 0.5ex);
	line-height: 1;
	font-size: 0.8em;
	font-weight: bold;
	white-space: nowrap;
	overflow: visible;

	color: var(--MI_THEME-fg);
	-webkit-text-stroke: var(--MI_THEME-panel) .225em;
	paint-order: stroke fill;
}

@container (max-width: 450px) {
	.name {
		max-width: 50px;
	}
}

:global(body[data-ui='pakki']) {
	.root {
		display: none !important;
	}
}
</style>
