<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkLoading v-if="!pluginsReady"/>
<NoteBody v-else v-bind="$props"/>
</template>

<script lang="ts" setup>
import type * as Misskey from 'misskey-js';
import MkLoading from '@/components/global/MkLoading.vue';
import { pluginsReady } from '@/plugin.js';
import NoteBody from './MkNoteDetailed.body.vue';

export type NoteDetailContextState = 'loading' | 'ready' | 'forbidden' | 'fallback' | 'error';

export type NoteDetailContextSeed = {
	appearNoteId: string;
	conversation: Misskey.entities.Note[];
	children: Misskey.entities.Note[];
	childrenPreviews: Record<string, Misskey.entities.Note[]>;
	hasChildrenNoteIds: ReadonlySet<string>;
};

defineProps<{
	note: Misskey.entities.Note;
	initialTab?: 'replies' | 'renotes' | 'reactions';
	contextState?: NoteDetailContextState;
	detailContext?: NoteDetailContextSeed | null;
	onRetryContext?: () => void;
}>();

</script>
