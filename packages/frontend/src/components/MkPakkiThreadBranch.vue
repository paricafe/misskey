<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.branchRoot" :data-pakki-thread-node="node.note.id">
	<MkPakkiThreadFold
		v-if="node.hasCollapsedGapAbove && node.gapFetchNoteId"
		:fetchNoteId="node.gapFetchNoteId"
		:upperBoundId="node.gapUpperBoundId"
		:lowerBoundId="node.note.id"
		:excludeIds="excludeForSelfFold"
		:mock="mock"
		@lineProgress="onSelfGapLine"
	/>

	<MkNote
		v-if="node.isPageReply"
		:note="node.note"
		:embeddedInThread="true"
		:threadContinue="showLineBelow"
		:threadLineScale="lineScaleBelow"
		:withHardMute="true"
		:mock="mock"
	/>
	<MkNoteSub
		v-else
		:note="node.note"
		:class="[$style.subNode, { [$style.subNodeNested]: !isRoot || node.hasCollapsedGapAbove }]"
		:threadContinue="showLineBelow"
		:threadLineScale="lineScaleBelow"
		:hideReplyIcon="true"
		:data-pakki-thread-root="isRoot ? 'true' : undefined"
	/>

	<template v-if="node.children.length === 1">
		<MkPakkiThreadBranch
			:node="node.children[0]"
			:isRoot="false"
			:mock="mock"
			@leadingGapLine="onLeadingChildGapLine"
		/>
	</template>
	<div
		v-else-if="node.children.length > 1"
		:class="$style.parallelBranches"
		data-pakki-thread-branches="true"
	>
		<div
			v-for="child in node.children"
			:key="child.note.id"
			:class="$style.parallelBranchItem"
			data-pakki-thread-branch-item="true"
			:data-pakki-has-fold="child.hasCollapsedGapAbove && child.gapFetchNoteId ? 'true' : undefined"
		>
			<MkPakkiThreadBranch
				:node="child"
				:isRoot="false"
				:mock="mock"
			/>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkNote from '@/components/MkNote.vue';
import MkNoteSub from '@/components/MkNoteSub.vue';
import MkPakkiThreadFold from '@/components/MkPakkiThreadFold.vue';
import type { PakkiThreadNode } from '@/utility/timeline-thread.js';

defineOptions({
	name: 'MkPakkiThreadBranch',
});

const props = withDefaults(defineProps<{
	node: PakkiThreadNode;
	isRoot?: boolean;
	mock?: boolean;
}>(), {
	isRoot: false,
	mock: false,
});

const emit = defineEmits<{
	(ev: 'leadingGapLine', payload: { connected: boolean; scale: number }): void;
}>();

const leadingChildLine = ref<{ connected: boolean; scale: number }>({
	connected: false,
	scale: 0,
});

const singleChild = computed(() => (props.node.children.length === 1 ? props.node.children[0] : null));
const excludeForSelfFold = computed(() => {
	const ids = [props.node.note.id];
	if (props.node.gapUpperBoundId) ids.push(props.node.gapUpperBoundId);
	return ids;
});

const showLineBelow = computed(() => {
	if (props.node.children.length === 0) return false;
	if (props.node.children.length > 1) return true;
	if (singleChild.value?.hasCollapsedGapAbove) {
		return leadingChildLine.value.connected;
	}
	return true;
});

const lineScaleBelow = computed(() => {
	if (singleChild.value?.hasCollapsedGapAbove) {
		return leadingChildLine.value.scale;
	}
	return 1;
});

function onLeadingChildGapLine(payload: { connected: boolean; scale: number }): void {
	leadingChildLine.value = payload;
}

function onSelfGapLine(payload: { connected: boolean; scale: number }): void {
	emit('leadingGapLine', payload);
}
</script>

<style lang="scss" module>
.branchRoot {
	display: flex;
	flex-direction: column;
}

.subNode {
	opacity: 1 !important;
	margin-bottom: 0 !important;
	border-radius: 0 !important;
	background: transparent !important;
	padding: 18px var(--pakki-thread-edge-px, 22px) 0 var(--pakki-thread-px, 22px) !important;
}

.subNodeNested {
	padding-top: 4px !important;
}

.parallelBranches {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin-left: calc(var(--pakki-thread-px, 22px) + var(--pakki-thread-avatar-col, 40px) / 2 - 1px);
	padding: 4px 0 8px 0;
}

.parallelBranchItem {
	position: relative;
	min-width: 0;
	padding-left: 16px;
	--pakki-thread-px: 0px;

	&:not(:last-child)::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: -8px;
		width: 2px;
		background: var(--pakki-thread-line);
		pointer-events: none;
	}

	&:first-child:not(:last-child)::before {
		top: -4px;
	}

	&:last-child::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		height: calc(4px + var(--pakki-thread-avatar-col, 40px) / 2);
		width: 2px;
		border-radius: 0 0 999px 999px;
		background: var(--pakki-thread-line);
		pointer-events: none;
	}

	&:first-child:last-child::before {
		top: -4px;
		height: calc(8px + var(--pakki-thread-avatar-col, 40px) / 2);
	}

	&[data-pakki-has-fold='true']:last-child::before {
		height: calc(32px + var(--pakki-thread-avatar-col, 40px) / 2);
	}
}

@container (max-width: 450px) {
	.subNode {
		padding: 14px var(--pakki-thread-edge-px, 16px) 0 var(--pakki-thread-px, 16px) !important;
	}

	.subNodeNested {
		padding-top: 4px !important;
	}

	.parallelBranches {
		margin-left: calc(var(--pakki-thread-px, 16px) + var(--pakki-thread-avatar-col, 36px) / 2 - 1px);
		padding: 4px 0 8px 0;
	}

	.parallelBranchItem {
		padding-left: 12px;
		--pakki-thread-px: 0px;

		&:last-child::before {
			height: calc(4px + var(--pakki-thread-avatar-col, 36px) / 2);
		}

		&:first-child:last-child::before {
			height: calc(8px + var(--pakki-thread-avatar-col, 36px) / 2);
		}

		&[data-pakki-has-fold='true']:last-child::before {
			height: calc(32px + var(--pakki-thread-avatar-col, 36px) / 2);
		}
	}
}
</style>
