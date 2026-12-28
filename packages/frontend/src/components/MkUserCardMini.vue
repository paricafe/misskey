<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-adaptive-bg :class="[$style.root]">
	<MkAvatar :class="$style.avatar" :user="user" indicator/>
	<div :class="$style.body">
		<span :class="$style.name"><MkUserName :user="user"/></span>
		<span :class="$style.sub"><slot name="sub"><span class="_monospace">@{{ acct(user) }}</span></slot></span>
	</div>
	<MkMiniChart v-if="chartValues" :class="$style.chart" :src="chartValues"/>
</div>
</template>

<script lang="ts" setup>
import * as Misskey from 'misskey-js';
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import MkMiniChart from '@/components/MkMiniChart.vue';
import { misskeyApiGet } from '@/utility/misskey-api.js';
import { acct } from '@@/js/user.js';

const props = withDefaults(defineProps<{
	user: Misskey.entities.User;
	withChart?: boolean;
}>(), {
	withChart: true,
});

const chartValues = ref<number[] | null>(null);
let chartAbortController: AbortController | null = null;

function cancelChartFetch() {
	if (chartAbortController != null) {
		chartAbortController.abort();
		chartAbortController = null;
	}
}

function ensureChartLoaded() {
	if (!props.withChart || chartValues.value != null || chartAbortController != null) return;
	const controller = new AbortController();
	chartAbortController = controller;
	misskeyApiGet('charts/user/notes', { userId: props.user.id, limit: 16 + 1, span: 'day' }, { signal: controller.signal }).then(res => {
		if (controller.signal.aborted) return;
		chartValues.value = res.inc.slice(1);
	}).catch(() => {}).finally(() => {
		if (chartAbortController === controller) {
			chartAbortController = null;
		}
	});
}

onMounted(ensureChartLoaded);
onActivated(ensureChartLoaded);
onDeactivated(cancelChartFetch);
onBeforeUnmount(cancelChartFetch);
</script>

<style lang="scss" module>
$bodyTitleHieght: 18px;
$bodyInfoHieght: 16px;

.root {
	display: flex;
	align-items: center;
	padding: 16px;
	background: var(--MI_THEME-panel);
	border-radius: 8px;
}

.avatar {
	display: block;
	width: ($bodyTitleHieght + $bodyInfoHieght);
	height: ($bodyTitleHieght + $bodyInfoHieght);
	margin-right: 12px;
}

.body {
	flex: 1;
	overflow: hidden;
	font-size: 0.9em;
	color: var(--MI_THEME-fg);
	padding-right: 8px;
}

.name {
	display: block;
	width: 100%;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	line-height: $bodyTitleHieght;
}

.sub {
	display: block;
	width: 100%;
	font-size: 95%;
	opacity: 0.7;
	line-height: $bodyInfoHieght;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.chart {
	height: 30px;
}
</style>
