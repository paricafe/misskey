<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkTabs
	:tabs="props.tabs"
	:tab="props.tab"
	:rootEl="props.rootEl"
	:centered="true"
	:wheelScroll="true"
	:pageHeader="true"
	@update:tab="(key) => emit('update:tab', key)"
	@tabClick="(key, alreadyActive) => emit('tabClick', key, alreadyActive)"
/>
</template>

<script lang="ts">
export type { Tab } from '@/components/MkTabs.vue';
</script>

<script lang="ts" setup>
import MkTabs from '@/components/MkTabs.vue';
import type { Tab } from '@/components/MkTabs.vue';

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
</script>
