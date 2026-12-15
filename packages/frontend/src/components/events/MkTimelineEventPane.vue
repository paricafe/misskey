<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_spacer" style="--MI_SPACER-w: 640px;">
	<MkResult type="empty" :text="eventTab.title"/>
</div>
</template>

<script lang="ts" setup>
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';

defineProps<{
	eventTab: ActiveEventTabConfig;
	active: boolean;
}>();
</script>
