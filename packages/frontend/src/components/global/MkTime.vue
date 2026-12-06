<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<time :title="titleText" :class="{ [$style.old1]: state.old1, [$style.old2]: state.old2 }" @pointerenter="ensureTitle">{{ state.text }}</time>
</template>

<script lang="ts">
import { i18n } from '@/i18n.js';

let cachedRelativeTimeLocale: {
	ago: typeof i18n.tsx._ago;
	timeIn: typeof i18n.tsx._timeIn;
	justNow: string;
} | null = null;

function getRelativeTimeLocale() {
	if (cachedRelativeTimeLocale == null) {
		cachedRelativeTimeLocale = {
			ago: i18n.tsx._ago,
			timeIn: i18n.tsx._timeIn,
			justNow: i18n.ts._ago.justNow,
		};
	}
	return cachedRelativeTimeLocale;
}
</script>

<script lang="ts" setup>
import isChromatic from 'chromatic/isChromatic';
import { computed, ref } from 'vue';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { parseTime, formatRelativeTime } from '@@/js/relative-time.js';
import { useLowresTime } from '@@/js/use-lowres-time.js';

const props = withDefaults(defineProps<{
	time: Date | string | number | null;
	origin?: Date | null;
	mode?: 'relative' | 'absolute' | 'detail';
	colored?: boolean;
}>(), {
	origin: isChromatic() ? () => new Date('2023-04-01T00:00:00Z') : null,
	mode: 'relative',
});

const actualNow = useLowresTime();
const titleText = ref<string | undefined>(undefined);

const state = computed(() => {
	const parsed = parseTime(props.time);
	if (Number.isNaN(parsed)) {
		return {
			text: i18n.ts._ago.invalid,
			old1: false,
			old2: false,
			parsed,
		};
	}
	if (props.mode === 'absolute') {
		return {
			text: dateTimeFormat.format(parsed),
			old1: false,
			old2: false,
			parsed,
		};
	}
	const nowMs = props.origin ? props.origin.getTime() : actualNow.value;
	const agoSec = (nowMs - parsed) / 1000;
	const rel = formatRelativeTime(agoSec, getRelativeTimeLocale());
	return {
		text: props.mode === 'detail' ? `${dateTimeFormat.format(parsed)} (${rel})` : rel,
		old1: Boolean(props.colored && agoSec > 7776000),
		old2: Boolean(props.colored && agoSec > 15552000),
		parsed,
	};
});

function ensureTitle() {
	const parsed = state.value.parsed;
	titleText.value = Number.isNaN(parsed) ? i18n.ts._ago.invalid : dateTimeFormat.format(parsed);
}
</script>

<style lang="scss" module>
.old1 {
	color: var(--MI_THEME-warn);
}

.old1.old2 {
	color: var(--MI_THEME-error);
}
</style>
