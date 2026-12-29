<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div role="alert" data-testid="mk-sync-error-banner" data-telemetry-region="banner" :data-sync-error="props.kind" :class="$style.root">
	<i class="ti ti-alert-triangle" :class="$style.icon" aria-hidden="true"></i>
	<span :class="$style.text">{{ messageText }}</span>
	<MkButton v-if="props.showRetry" small primary rounded inline :wait="props.retrying" :class="$style.retry" @click="emit('retry')">{{ i18n.ts.retry }}</MkButton>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { ApiSyncErrorKind } from '@@/js/network.js';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';

const props = withDefaults(defineProps<{
	kind: ApiSyncErrorKind;
	retrying?: boolean;
	showRetry?: boolean;
}>(), {
	retrying: false,
	showRetry: true,
});

const emit = defineEmits<{
	(ev: 'retry'): void;
}>();

const messageText = computed(() => {
	if (props.kind === 'offline') return i18n.ts._offlineScreen.header;
	if (props.kind === 'server') return i18n.ts.serverIsDead;
	return i18n.ts.somethingHappened;
});
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 10px 14px;
	font-size: 90%;
	background: var(--MI_THEME-infoWarnBg);
	color: var(--MI_THEME-infoWarnFg);
	border-radius: var(--MI-radius);
}

.icon {
	flex-shrink: 0;
}

.text {
	flex: 1 1 auto;
	min-width: 0;
	overflow-wrap: anywhere;
}

.retry {
	flex-shrink: 0;
	margin-left: auto;
}
</style>
