<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer>
	<template #icon><i class="ti ti-photo"></i></template>
	<template #header>{{ i18n.ts.files }}</template>
	<div :class="$style.root">
		<MkLoading v-if="fetching"/>
		<div v-if="!fetching && notes.length > 0" class="_gaps_s">
			<div :class="$style.stream">
				<MkNoteMediaGrid v-for="note in previewNotes" :key="note.id" :note="note"/>
			</div>
			<MkButton rounded full @click="emit('showMore')">{{ i18n.ts.showMore }} <i class="ti ti-arrow-right"></i></MkButton>
		</div>
		<p v-if="!fetching && notes.length == 0">{{ i18n.ts.nothing }}</p>
	</div>
</MkContainer>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import MkButton from '@/components/MkButton.vue';
import MkContainer from '@/components/MkContainer.vue';
import { i18n } from '@/i18n.js';
import MkNoteMediaGrid from '@/components/MkNoteMediaGrid.vue';

const props = withDefaults(defineProps<{
	user: Misskey.entities.UserDetailed;
	consumeInitialNotes?: (userId: string) => Misskey.entities.Note[] | null;
}>(), {
	consumeInitialNotes: undefined,
});

const emit = defineEmits<{
	(ev: 'showMore'): void;
}>();

const fetching = ref(true);
const notes = ref<Misskey.entities.Note[]>([]);
const previewNotes = computed(() => {
	const preview: Misskey.entities.Note[] = [];
	let remaining = 8;
	for (const note of notes.value) {
		if (note.files && note.files.length > remaining) {
			preview.push({ ...note, files: note.files.slice(0, remaining), fileIds: note.fileIds?.slice(0, remaining) });
			break;
		}
		preview.push(note);
		remaining -= note.files?.length ?? 0;
		if (remaining === 0) break;
	}
	return preview;
});

onMounted(() => {
	const seeded = props.consumeInitialNotes?.(props.user.id) ?? null;
	if (seeded != null) {
		notes.value = [...seeded];
		fetching.value = false;
		return;
	}
	misskeyApi('users/notes', {
		userId: props.user.id,
		withFiles: true,
		limit: 10,
		excludeDirectMessages: true,
	}).then(_notes => {
		notes.value = _notes;
	}).catch(() => {}).finally(() => {
		fetching.value = false;
	});
});
</script>

<style lang="scss" module>
.root {
	padding: 8px;
}

.stream {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
	grid-gap: 6px;
}
</style>
