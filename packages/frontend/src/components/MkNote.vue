<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkLoading v-if="!pluginsReady"/>
<NoteBody v-else v-bind="$props" @reaction="emit('reaction', $event)" @removeReaction="emit('removeReaction', $event)"/>
</template>

<script lang="ts" setup>
import { onMounted, watch } from 'vue';
import { markBootPhase } from '@@/js/telemetry/index.js';
import type * as Misskey from 'misskey-js';
import MkLoading from '@/components/global/MkLoading.vue';
import { pluginsReady } from '@/plugin.js';
import { markFrontendBootSettled } from '@/utility/route-warmup.js';
import NoteBody from './MkNote.body.vue';

const props = defineProps<{
	note: Misskey.entities.Note;
	pinned?: boolean;
	mock?: boolean;
	withHardMute?: boolean;
}>();

let mounted = false;
const tryMarkFirstNote = () => {
	if (mounted && pluginsReady.value && !props.mock) {
		markBootPhase('first_note');
		markFrontendBootSettled();
	}
};

onMounted(() => {
	mounted = true;
	tryMarkFirstNote();
});

watch(pluginsReady, () => {
	tryMarkFirstNote();
}, { flush: 'post' });

const emit = defineEmits<{
	(ev: 'reaction', emoji: string): void;
	(ev: 'removeReaction', emoji: string): void;
}>();

</script>
