<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span>
	<span>@{{ user.username }}</span>
	<MkInstanceMorphPopover
		v-if="interactiveHost && user.host"
		:host="user.host"
		:initialInstance="user.instance"
		:triggerStyle="hostStyle"
		:muted="hostStyle == null"
	/>
	<span
		v-else-if="user.host"
		:class="{ [$style.mutedHost]: hostStyle == null }"
		:style="hostStyle ?? undefined"
	>@{{ unicodeHost }}</span>
	<MkInstanceMorphPopover
		v-else-if="interactiveHost && detail"
		:host="hostRaw"
		:isLocal="true"
		:muted="true"
	/>
	<span v-else-if="detail" :class="$style.mutedHost">@{{ host }}</span>
</span>
</template>

<script lang="ts" setup>
import * as Misskey from 'misskey-js';
import { computed } from 'vue';
import { toUnicode } from 'punycode.js';
import { host as hostRaw } from '@@/js/config.js';
import MkInstanceMorphPopover from '@/components/MkInstanceMorphPopover.vue';
import { getInstanceDomainStyle } from '@/utility/instance-theme-color.js';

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
</script>

<style lang="scss" module>
.mutedHost {
	opacity: 0.5;
}
</style>
