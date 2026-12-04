<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	:class="$style.threadCard"
	data-pakki-thread-card="true"
	:data-pakki-thread-root-id="tree.note.id"
>
	<MkPakkiThreadBranch :node="compactedTree" :isRoot="true" :mock="mock"/>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkPakkiThreadBranch from '@/components/MkPakkiThreadBranch.vue';
import { compactPakkiThreadTree } from '@/utility/pakki-thread-budget.js';
import type { PakkiThreadNode } from '@/utility/timeline-thread.js';

const props = defineProps<{
	tree: PakkiThreadNode;
	mock?: boolean;
}>();

const compactedTree = computed(() => compactPakkiThreadTree(props.tree));
</script>

<style lang="scss" module>
.threadCard {
	--pakki-thread-px: 22px;
	--pakki-thread-edge-px: 22px;
	--pakki-thread-avatar-col: 40px;
	--pakki-thread-avatar-gap: 14px;
	position: relative;
	container-type: inline-size;
	border-radius: var(--pakki-radius-lg);
	corner-shape: var(--pakki-corner);
	background: var(--pakki-surface);
	overflow: clip;
	padding-bottom: 4px;
	transition: background-color 140ms var(--pakki-ease-out);

	&:hover {
		background: var(--pakki-surface-hover);
	}
}

@container (max-width: 450px) {
	.threadCard {
		--pakki-thread-px: 16px;
		--pakki-thread-edge-px: 16px;
		--pakki-thread-avatar-col: 36px;
		--pakki-thread-avatar-gap: 10px;
	}
}
</style>
