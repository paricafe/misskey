<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<XNotification :notification="notification" class="notification _acrylic" :contentVisibilityAuto="false" :full="false"/>
</div>
</template>

<script lang="ts" setup>
import { } from 'vue';
import * as Misskey from 'misskey-js';
import XNotification from '@/components/MkNotification.vue';

defineProps<{
	notification: Misskey.entities.Notification;
}>();
</script>

<style lang="scss" module>
.root {
	box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
	border-radius: 8px;
	overflow: clip;
	contain: content;
}

:global(body[data-ui='pakki']) {
	.root {
		border: 1px solid var(--pakki-border-strong);
		border-radius: 14px;
		background: var(--MI_THEME-popup);
		box-shadow: 0 10px 28px var(--MI_THEME-shadow);
	}
}
</style>
