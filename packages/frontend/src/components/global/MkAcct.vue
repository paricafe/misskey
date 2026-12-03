<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span>
	<span>@{{ user.username }}</span>
	<button
		v-if="interactiveHost && user.host"
		type="button"
		:class="[$style.hostButton, { [$style.mutedHost]: hostStyle == null }]"
		:style="hostStyle ?? undefined"
		:data-instance-host="user.host"
		@click.stop.prevent="openInstanceInfo"
	>@{{ unicodeHost }}</button>
	<span
		v-else-if="user.host"
		:class="{ [$style.mutedHost]: hostStyle == null }"
		:style="hostStyle ?? undefined"
	>@{{ unicodeHost }}</span>
	<button
		v-else-if="interactiveHost && detail"
		type="button"
		:class="[$style.hostButton, $style.mutedHost]"
		:data-instance-host="hostRaw"
		@click.stop.prevent="openInstanceInfo"
	>@{{ host }}</button>
	<span v-else-if="detail" :class="$style.mutedHost">@{{ host }}</span>
</span>
</template>

<script lang="ts" setup>
import * as Misskey from 'misskey-js';
import { computed, defineAsyncComponent } from 'vue';
import { toUnicode } from 'punycode.js';
import { host as hostRaw } from '@@/js/config.js';
import { getInstanceDomainStyle } from '@/utility/instance-theme-color.js';
import * as os from '@/os.js';

const props = defineProps<{
	user: Misskey.entities.UserLite;
	detail?: boolean;
	interactiveHost?: boolean;
}>();

const host = toUnicode(hostRaw);
const unicodeHost = computed(() => props.user.host ? toUnicode(props.user.host) : '');
const hostStyle = computed(() => (
	props.user.host ? getInstanceDomainStyle(props.user.instance?.themeColor) : null
));

function openInstanceInfo() {
	if (!props.user.host && !props.detail) return;
	const dialog = defineAsyncComponent(() => import('@/components/MkInstanceInfoDialog.vue'));
	const { dispose } = os.popup(dialog, props.user.host ? {
		host: props.user.host,
		initialInstance: props.user.instance,
	} : {
		host: hostRaw,
		isLocal: true,
	}, {
		closed: () => dispose(),
	});
}
</script>

<style lang="scss" module>
.mutedHost {
	opacity: 0.5;
}

.hostButton {
	appearance: none;
	-webkit-appearance: none;
	background: transparent;
	border: none;
	padding: 0;
	margin: 0;
	font: inherit;
	line-height: inherit;
	letter-spacing: inherit;
	color: inherit;
	display: inline;
	cursor: pointer;
	vertical-align: baseline;

	&:hover {
		text-decoration: underline;
	}
}
</style>
