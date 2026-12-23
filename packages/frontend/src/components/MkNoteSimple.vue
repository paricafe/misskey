<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="liveNote" :class="$style.root">
	<MkAvatar :class="[$style.avatar, prefer.s.useStickyIcons ? $style.useSticky : null]" :user="liveNote.user" link preview/>
	<div :class="$style.main">
		<MkNoteHeader :class="$style.header" :note="liveNote" :mini="true"/>
		<div>
			<p v-if="liveNote.cw != null" :class="$style.cw">
				<Mfm v-if="liveNote.cw != ''" style="margin-right: 8px;" :text="liveNote.cw" :isBlock="true" :author="liveNote.user" :nyaize="'respect'" :emojiUrls="liveNote.emojis" class="_textAutoSpacing" @click.stop/>
				<MkCwButton v-model="showContent" :text="liveNote.text" :files="liveNote.files" :poll="liveNote.poll" @click.stop/>
			</p>
			<div v-if="liveNote.cw == null || showContent">
				<MkSubNoteContent :class="$style.text" :note="liveNote"/>
			</div>
		</div>
	</div>
</div>
<div v-else :class="$style.deleted">
	{{ i18n.ts.deletedNote }}
</div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import MkNoteHeader from '@/components/MkNoteHeader.vue';
import MkSubNoteContent from '@/components/MkSubNoteContent.vue';
import MkCwButton from '@/components/MkCwButton.vue';
import { mergeEditedNotePoll, mergeLiveNoteCapture, noteEvents } from '@/composables/use-note-capture.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

const props = defineProps<{
	note: Misskey.entities.Note | null;
}>();

const showContent = ref(false);
const liveNote = shallowRef<Misskey.entities.Note | null>(props.note ? mergeLiveNoteCapture(props.note) : null);

let detachNoteUpdated: (() => void) | null = null;

function bindNoteUpdated(target: Misskey.entities.Note | null) {
	detachNoteUpdated?.();
	detachNoteUpdated = null;
	liveNote.value = target ? mergeLiveNoteCapture(target) : null;
	if (!target) return;
	const id = target.id;
	const onUpdated = (ctx: {
		cw: string | null;
		text: string;
		updatedAt: string;
		visibility?: Misskey.entities.Note['visibility'];
		tags?: string[];
		emojis?: Record<string, string>;
		fileIds?: string[];
		files?: Misskey.entities.DriveFile[];
		poll?: Misskey.entities.Note['poll'];
		pollVotesReset?: boolean;
	}) => {
		if (!liveNote.value || liveNote.value.id !== id) return;
		if (ctx.cw != null && ctx.cw !== liveNote.value.cw) {
			showContent.value = false;
		}
		liveNote.value = {
			...liveNote.value,
			cw: ctx.cw,
			text: ctx.text === '' ? null : ctx.text,
			updatedAt: ctx.updatedAt,
			...(ctx.visibility != null ? { visibility: ctx.visibility } : {}),
			tags: ctx.tags,
			emojis: ctx.emojis,
			fileIds: ctx.fileIds,
			files: ctx.files,
			...(ctx.poll != null ? { poll: mergeEditedNotePoll(liveNote.value.poll, ctx.poll, ctx.pollVotesReset) } : {}),
		};
	};
	noteEvents.on(`updated:${id}`, onUpdated);
	detachNoteUpdated = () => noteEvents.off(`updated:${id}`, onUpdated);
}

watch(() => props.note, (next) => {
	bindNoteUpdated(next);
}, { immediate: true });

onBeforeUnmount(() => {
	detachNoteUpdated?.();
	detachNoteUpdated = null;
});
</script>

<style lang="scss" module>
.root {
	display: flex;
	margin: 0;
	padding: 0;
	font-size: 0.95em;
}

.avatar {
	flex-shrink: 0;
	display: block;
	margin: 0 10px 0 0;
	width: 34px;
	height: 34px;
	border-radius: 8px;

	&.useSticky {
		position: sticky !important;
		top: calc(16px + var(--MI-stickyTop, 0px));
	}
}

.main {
	flex: 1;
	min-width: 0;
}

.header {
	margin-bottom: 2px;
}

.cw {
	cursor: default;
	display: block;
	margin: 0;
	padding: 0;
	overflow-wrap: break-word;
}

.text {
	cursor: default;
	margin: 0;
	padding: 0;
}

@container (min-width: 250px) {
	.avatar {
		margin: 0 10px 0 0;
		width: 40px;
		height: 40px;
	}
}

@container (min-width: 350px) {
	.avatar {
		margin: 0 10px 0 0;
		width: 44px;
		height: 44px;
	}
}

@container (min-width: 500px) {
	.avatar {
		margin: 0 12px 0 0;
		width: 48px;
		height: 48px;
	}
}

.deleted {
	text-align: center;
	padding: 8px !important;
	--color: light-dark(rgba(0, 0, 0, 0.05), rgba(0, 0, 0, 0.15));
	background-size: auto auto;
	background-image: repeating-linear-gradient(135deg, transparent, transparent 10px, var(--color) 4px, var(--color) 14px);
	border-radius: 8px;
}
</style>
