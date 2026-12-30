<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.wrap" :style="maxHeight ? { maxHeight } : undefined">
	<template v-for="(row, idx) in rows" :key="row.kind === 'hunk' ? row.key : `d_${idx}`">
		<div v-if="row.kind === 'hunk'" :class="$style.hunk">...</div>
		<div
			v-else
			:class="[
				$style.line,
				row.kind === 'add' ? $style.add : null,
				row.kind === 'del' ? $style.del : null,
			]"
		>
			<span :class="$style.num">{{ row.kind === 'add' ? '' : row.left }}</span>
			<span :class="$style.num">{{ row.kind === 'del' ? '' : row.right }}</span>
			<span>{{ row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' ' }}</span>
			<span>{{ row.text }}</span>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { diffLinesWithContext } from '@@/js/line-diff.js';

const props = withDefaults(defineProps<{
	oldString: string;
	newString: string;
	context?: number;
	maxHeight?: string;
	language?: string;
	hideHeader?: boolean;
	hideStat?: boolean;
	filename?: string;
	newFilename?: string;
}>(), {
	context: 5,
});

const rows = computed(() => diffLinesWithContext(props.oldString, props.newString, props.context));
</script>

<style lang="scss" module>
.wrap {
	overflow: auto;
	border: 1px solid var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
	font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
	font-size: 12px;
	line-height: 1.5;
	font-variant-numeric: tabular-nums;
}

.line {
	display: grid;
	grid-template-columns: 38px 38px 18px minmax(0, 1fr);
	gap: 6px;
	padding: 1px 10px;
	white-space: pre-wrap;
	word-break: break-word;
}

.add {
	background: color-mix(in srgb, var(--MI_THEME-success) 14%, transparent);
}

.del {
	background: color-mix(in srgb, var(--MI_THEME-error) 14%, transparent);
}

.hunk {
	padding: 4px 10px;
	color: var(--MI_THEME-fg);
	opacity: 0.7;
	background: color-mix(in srgb, var(--MI_THEME-fg) 4%, transparent);
	font-size: 11px;
}

.num {
	text-align: right;
	opacity: 0.55;
	user-select: none;
}
</style>
