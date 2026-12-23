<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="liveNote == null" :class="$style.deleted">
	{{ i18n.ts.deletedNote }}
</div>
<div v-else-if="!muted" :class="[$style.root, { [$style.children]: depth > 1 }]">
	<div :class="$style.main">
		<div v-if="liveNote.channel" :class="$style.colorBar" :style="{ background: liveNote.channel.color }"></div>
		<MkAvatar :class="$style.avatar" :user="liveNote.user" link preview/>
		<div :class="$style.body">
			<MkNoteHeader :class="$style.header" :note="liveNote" :mini="true"/>
			<div>
				<p v-if="liveNote.cw != null" :class="$style.cw">
					<Mfm v-if="liveNote.cw != ''" style="margin-right: 8px;" :text="liveNote.cw" :author="liveNote.user" :nyaize="'respect'" :emojiUrls="liveNote.emojis" class="_textAutoSpacing"/>
					<MkCwButton v-model="showContent" :text="liveNote.text" :files="liveNote.files" :poll="liveNote.poll"/>
				</p>
				<div v-if="liveNote.cw == null || showContent">
					<MkSubNoteContent :class="$style.text" :note="liveNote"/>
				</div>
			</div>
		</div>
	</div>
	<template v-if="depth < 5">
		<MkNoteSub v-for="reply in replies" :key="reply.id" :note="reply" :class="$style.reply" :detail="true" :depth="depth + 1"/>
	</template>
	<div v-else :class="$style.more">
		<MkA class="_link" :to="notePage(liveNote)">{{ i18n.ts.continueThread }} <i class="ti ti-chevrons-right"></i></MkA>
	</div>
</div>
<div v-else :class="$style.muted" @click="muted = false">
	<I18n :src="i18n.ts.userSaysSomething" tag="small">
		<template #name>
			<MkA v-user-preview="liveNote.userId" :to="userPage(liveNote.user)">
				<MkUserName :user="liveNote.user"/>
			</MkA>
		</template>
	</I18n>
</div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import MkNoteHeader from '@/components/MkNoteHeader.vue';
import MkSubNoteContent from '@/components/MkSubNoteContent.vue';
import MkCwButton from '@/components/MkCwButton.vue';
import { mergeEditedNotePoll, mergeLiveNoteCapture, noteEvents } from '@/composables/use-note-capture.js';
import { notePage } from '@@/js/note.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { userPage } from '@@/js/user.js';
import { checkWordMute } from '@/utility/check-word-mute.js';

const props = withDefaults(defineProps<{
	note: Misskey.entities.Note | null;
	detail?: boolean;

	depth?: number;
}>(), {
	depth: 1,
});

const liveNote = shallowRef<Misskey.entities.Note | null>(props.note ? mergeLiveNoteCapture(props.note) : null);
const muted = ref(liveNote.value && $i ? checkWordMute(liveNote.value, $i, $i.mutedWords) : false);

const showContent = ref(false);
const replies = ref<Misskey.entities.Note[]>([]);

let detachNoteUpdated: (() => void) | null = null;

function bindNoteUpdated(target: Misskey.entities.Note | null) {
	detachNoteUpdated?.();
	detachNoteUpdated = null;
	const hydrated = target ? mergeLiveNoteCapture(target) : null;
	liveNote.value = hydrated;
	muted.value = hydrated && $i ? checkWordMute(hydrated, $i, $i.mutedWords) : false;
	if (!hydrated) return;
	const id = hydrated.id;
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
		const next: Misskey.entities.Note = {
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
		liveNote.value = next;
		muted.value = $i ? checkWordMute(next, $i, $i.mutedWords) : false;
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

if (props.detail && props.note) {
	misskeyApi('notes/children', {
		noteId: props.note.id,
		limit: 5,
	}).then(res => {
		replies.value = res;
	});
}
</script>

<style lang="scss" module>
.root {
	padding: 16px 32px;
	font-size: 0.9em;
	position: relative;

	&.children {
		padding: 10px 0 0 16px;
		font-size: 1em;
	}
}

.main {
	display: flex;
}

.colorBar {
	position: absolute;
	top: 8px;
	left: 8px;
	width: 5px;
	height: calc(100% - 8px);
	border-radius: 999px;
	pointer-events: none;
}

.avatar {
	flex-shrink: 0;
	display: block;
	margin: 0 8px 0 0;
	width: 38px;
	height: 38px;
	border-radius: 8px;
}

.body {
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
	margin: 0;
	padding: 0;
}

.reply, .more {
	border-left: solid 0.5px var(--MI_THEME-divider);
	margin-top: 10px;
}

.more {
	padding: 10px 0 0 16px;
}

@container (max-width: 450px) {
	.root {
		padding: 14px 16px;

		&.children {
			padding: 10px 0 0 8px;
		}
	}
}

.muted {
	text-align: center;
	padding: 8px !important;
	border: 1px solid var(--MI_THEME-divider);
	margin: 8px 8px 0 8px;
	border-radius: 8px;
}

.deleted {
	text-align: center;
	padding: 8px !important;
	margin: 8px 8px 0 8px;
	--color: light-dark(rgba(0, 0, 0, 0.05), rgba(0, 0, 0, 0.15));
	background-size: auto auto;
	background-image: repeating-linear-gradient(135deg, transparent, transparent 10px, var(--color) 4px, var(--color) 14px);
	border-radius: 8px;
}
</style>
