<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkRecapCover
	v-if="eventTab.id.startsWith('recap-')"
	:eventTab="eventTab"
	:active="active"
/>
<div v-else class="_spacer" style="--MI_SPACER-w: 640px;">
	<MkResult type="empty" :text="eventTab.title"/>
</div>
</template>

<script lang="ts" setup>
import { defineAsyncComponent } from 'vue';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';

const MkRecapCover = defineAsyncComponent(() => import('@/components/recap/MkRecapCover.vue'));

defineProps<{
	eventTab: ActiveEventTabConfig;
	active: boolean;
}>();
</script>
