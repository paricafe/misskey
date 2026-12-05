<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="note == null" :class="$style.deleted">
	{{ i18n.ts.deletedNote }}
</div>
<div v-else-if="!muted" :class="[$style.root, { [$style.children]: depth > 1 }]" :data-pakki-thread-node="isPakkiUi ? 'true' : undefined">
	<div :class="$style.main">
		<div v-if="note.channel" :class="$style.colorBar" :style="{ background: note.channel.color }"></div>
		<div :class="$style.avatarCol">
			<MkAvatar
				:class="[$style.avatar, { [$style.avatarMasked]: hideAvatar }]"
				:data-pakki-thread-avatar="isPakkiUi ? 'true' : undefined"
				:user="note.user"
				link
				preview
			/>
			<div v-if="showThreadLine" ref="threadLineEl" data-pakki-thread-line="true" :class="$style.threadLine" :style="threadLineStyle"></div>
		</div>
		<div :class="[$style.body, { [$style.bodyWithThread]: showThreadLine }]">
			<MkNoteHeader :class="$style.header" :note="note" :mini="true"/>
			<div>
				<p v-if="note.cw != null" :class="$style.cw">
					<Mfm v-if="note.cw != ''" style="margin-right: 8px;" :text="note.cw" :author="note.user" :nyaize="'respect'" class="_textAutoSpacing"/>
					<MkCwButton v-model="showContent" :text="note.text" :files="note.files" :poll="note.poll"/>
				</p>
				<div v-if="note.cw == null || showContent">
					<MkSubNoteContent :class="$style.text" :note="note" :hideReplyIcon="hideReplyIcon"/>
				</div>
			</div>
		</div>
	</div>
	<template v-if="depth < 5">
		<div v-if="replies.length > 0" :class="[$style.repliesWrap, { [$style.repliesBranch]: isPakkiUi && replies.length > 1 }]">
			<MkNoteSub v-for="reply in replies" :key="reply.id" :note="reply" :class="$style.reply" :detail="true" :depth="depth + 1"/>
		</div>
	</template>
	<div v-else :class="$style.more">
		<MkA class="_link" :to="notePage(note)">{{ i18n.ts.continueThread }} <i class="ti ti-chevron-double-right"></i></MkA>
	</div>
</div>
<div v-else :class="$style.muted" @click="muted = false">
	<I18n :src="i18n.ts.userSaysSomething" tag="small">
		<template #name>
			<MkA v-user-preview="note.userId" :to="userPage(note.user)">
				<MkUserName :user="note.user"/>
			</MkA>
		</template>
	</I18n>
</div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { ui } from '@@/js/config.js';
import { isPakkiUiMode } from '@/ui/ui-modes.js';
import MkNoteHeader from '@/components/MkNoteHeader.vue';
import MkSubNoteContent from '@/components/MkSubNoteContent.vue';
import MkCwButton from '@/components/MkCwButton.vue';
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
	threadContinue?: boolean;
	threadLineScale?: number;
	hasFoldBelow?: boolean;
	hideReplyIcon?: boolean;
	hideAvatar?: boolean;
}>(), {
	depth: 1,
	threadContinue: false,
	threadLineScale: 1,
	hasFoldBelow: false,
	hideReplyIcon: false,
	hideAvatar: false,
});

const isPakkiUi = isPakkiUiMode(ui);
const muted = ref(props.note && $i ? checkWordMute(props.note, $i, $i.mutedWords) : false);

const threadLineEl = ref<HTMLDivElement | null>(null);
const showContent = ref(false);
const replies = ref<Misskey.entities.Note[]>([]);
const showThreadLine = computed(() => isPakkiUi && (props.threadContinue || props.hasFoldBelow || (props.detail && (replies.value.length > 0 || props.depth >= 5))));
const threadLineStyle = computed(() => {
	const raw = props.hasFoldBelow && !props.threadContinue ? 0 : (props.threadLineScale ?? 1);
	const s = Math.max(0, Math.min(1, raw));
	return s < 0.999
		? {
			transform: `scaleY(${s.toFixed(4)})`,
			opacity: s <= 0.005 ? '0' : Math.min(1, s / 0.35).toFixed(3),
		}
		: undefined;
});

defineExpose({
	threadLineEl,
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

.avatarCol {
	display: contents;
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

.repliesWrap {
	display: contents;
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

:global(body[data-ui='pakki']) {
	.root {
		padding: 16px 20px;
		font-size: 1em;
		border-bottom: none;
		border-radius: var(--pakki-radius-lg);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface);
		margin-bottom: 12px;

		&.children {
			padding: 0;
			background: transparent;
			border-radius: 0;
			margin-bottom: 0;
		}
	}

	.text {
		font-size: 15.5px;
		line-height: 1.65;
		margin-top: 4px;
	}

	.avatarCol {
		display: flex;
		flex-direction: column;
		align-items: center;
		flex-shrink: 0;
		width: var(--pakki-thread-avatar-col, 40px);
		margin-right: var(--pakki-thread-avatar-gap, 14px);
	}

	.avatar {
		width: var(--pakki-thread-avatar-col, 40px);
		height: var(--pakki-thread-avatar-col, 40px);
		margin: 0;
	}

	.threadLine {
		width: 2px;
		flex: 1 1 auto;
		min-height: 14px;
		margin-top: 6px;
		margin-bottom: 0;
		border-radius: 999px;
		background: var(--pakki-thread-line);
		transform-origin: top center;
		will-change: transform, opacity;
	}

	.avatarMasked {
		opacity: 0;
	}

	.bodyWithThread {
		padding-bottom: 14px;
	}

	.repliesWrap {
		display: flex;
		flex-direction: column;
		margin-top: 4px;
	}

	.repliesBranch {
		margin-left: calc(var(--pakki-thread-avatar-col, 40px) / 2 - 1px);
		padding-left: 16px;
		border-left: 2px solid var(--pakki-thread-line);
		gap: 12px;
		padding-top: 4px;
	}

	.reply,
	.more {
		border-left: none;
		margin-top: 0;
	}

	.more {
		padding: 6px 0 0 calc(var(--pakki-thread-avatar-col, 40px) + var(--pakki-thread-avatar-gap, 14px));
		font-size: 0.9em;
	}

	@container (max-width: 450px) {
		.root {
			padding: 14px 16px;

			&.children {
				padding: 0;
			}
		}

		.avatarCol {
			width: var(--pakki-thread-avatar-col, 36px);
			margin-right: var(--pakki-thread-avatar-gap, 10px);
		}

		.avatar {
			width: var(--pakki-thread-avatar-col, 36px);
			height: var(--pakki-thread-avatar-col, 36px);
		}

		.repliesBranch {
			margin-left: calc(var(--pakki-thread-avatar-col, 36px) / 2 - 1px);
			padding-left: 12px;
		}

		.more {
			padding-left: calc(var(--pakki-thread-avatar-col, 36px) + var(--pakki-thread-avatar-gap, 10px));
		}
	}

	.muted,
	.deleted {
		border: none;
		border-radius: var(--pakki-radius-md);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-control);
	}

	.colorBar {
		display: none !important;
	}
}
</style>
