<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="rootEl" :class="[$style.root, { [$style.collapsed]: collapsed || collapseAnimating }]">
	<div :class="[{ [$style.noteClickToOpen]: prefer.s.noteClickToOpen }]" @click.stop="prefer.s.noteClickToOpen ? noteClickToOpen(note.id, $event) : undefined">
		<span v-if="note.isHidden" style="opacity: 0.5">({{ i18n.ts.private }})</span>
		<span v-if="note.deletedAt" style="opacity: 0.5">({{ i18n.ts.deletedNote }})</span>
		<MkA v-if="note.replyId && !hideReplyIcon" :class="$style.reply" :to="`/notes/${note.replyId}`" @click.stop><i class="ti ti-arrow-back-up"></i></MkA>
		<Mfm v-if="note.text" :text="note.text" :author="note.user" :nyaize="'respect'" :emojiUrls="note.emojis" class="_textAutoSpacing"/>
		<MkA v-if="note.renoteId" :class="$style.rp" :to="`/notes/${note.renoteId}`" @click.stop>RN: ...</MkA>
	</div>
	<div v-if="note.files && note.files.length > 0" :class="$style.filesSection" @click.stop>
		<button
			type="button"
			:class="$style.filesToggle"
			data-pakki-files-toggle="true"
			:aria-expanded="filesExpanded ? 'true' : 'false'"
			@click.stop="toggleFiles()"
		>
			<i class="ti ti-photo" :class="$style.filesToggleIcon" aria-hidden="true"></i>
			<span>{{ i18n.tsx.withNFiles({ n: note.files.length }) }}</span>
			<i class="ti ti-chevron-down" :class="[$style.filesToggleChevron, { [$style.filesToggleChevronOpen]: filesExpanded }]" aria-hidden="true"></i>
		</button>
		<div
			:class="[$style.filesCollapse, { [$style.filesCollapseOpen]: filesExpanded, [$style.filesCollapseInstant]: !useAnimation }]"
			data-pakki-files-wrap="true"
			:data-expanded="filesExpanded ? 'true' : 'false'"
			:inert="!filesExpanded ? true : undefined"
		>
			<div :class="$style.filesCollapseInner">
				<MkMediaList :mediaList="note.files" :user="note.user" :class="$style.filesMediaList" @click.stop/>
			</div>
		</div>
	</div>
	<details v-if="note.poll">
		<summary>{{ i18n.ts.poll }}</summary>
		<MkPoll
			:noteId="note.id"
			:multiple="note.poll.multiple"
			:expiresAt="note.poll.expiresAt"
			:choices="note.poll.choices"
			:author="note.user"
			:emojiUrls="note.emojis"
		/>
	</details>
	<MkA v-if="note.hasPoll && note.poll == null" :to="`/notes/${note.id}`">({{ i18n.ts.poll }})</MkA>
	<button
		v-if="isLong && collapsed"
		type="button"
		:class="$style.fade"
		class="_button"
		data-pakki-long-toggle="more"
		@click.stop="collapsed = false"
	>
		<span :class="$style.fadeLabel">{{ i18n.ts.showMore }}</span>
	</button>
	<button
		v-else-if="isLong && !collapsed"
		type="button"
		:class="$style.showLess"
		class="_button"
		data-pakki-long-toggle="less"
		@click.stop="collapsed = true"
	>
		<span :class="$style.showLessLabel">{{ i18n.ts.showLess }}</span>
	</button>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { prefersReducedMotion } from '@@/js/config.js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import MkMediaList from '@/components/MkMediaList.vue';
import MkPoll from '@/components/MkPoll.vue';
import { useHeightCollapse } from '@/composables/use-height-collapse.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import { useRouter } from '@/router.js';

const props = defineProps<{
	note: Misskey.entities.Note;
	hideReplyIcon?: boolean;
}>();

const router = useRouter();
const rootEl = ref<HTMLElement | null>(null);
const useAnimation = computed(() => Boolean(prefer.s.animation) && !prefersReducedMotion);

function noteClickToOpen(id: string, ev: MouseEvent) {
	if (ev.target instanceof Element && ev.target.closest('a, button, [role="button"], input, textarea, summary, label') != null) return;
	const selection = window.document.getSelection();
	if (selection?.toString().length === 0) {
		router.push('/notes/:noteId/:initialTab?', {
			params: {
				noteId: id,
			},
		});
	}
}

const isLong = computed(() => shouldCollapsed(props.note, []));
const collapsed = ref(isLong.value);
const filesExpanded = ref(false);

const { isAnimating: collapseAnimating, cancelImmediately: cancelCollapseAnim } = useHeightCollapse({
	el: rootEl,
	collapsed,
});

watch(() => props.note.id, () => {
	cancelCollapseAnim();
	collapsed.value = isLong.value;
	filesExpanded.value = false;
});

function toggleFiles(): void {
	filesExpanded.value = !filesExpanded.value;
}
</script>

<style lang="scss" module>
.root {
	overflow-wrap: break-word;

	&.collapsed {
		position: relative;
		max-height: 9em;
		overflow: clip;

		> .fade {
			display: block;
			position: absolute;
			bottom: 0;
			left: 0;
			z-index: 2;
			width: 100%;
			height: 64px;
			pointer-events: none;
			background: linear-gradient(0deg, var(--pakki-fade-bg, var(--MI_THEME-panel)), color(from var(--pakki-fade-bg, var(--MI_THEME-panel)) srgb r g b / 0));

			> .fadeLabel {
				display: inline-block;
				pointer-events: auto;
				background: var(--MI_THEME-panel);
				padding: 6px 10px;
				font-size: 0.8em;
				border-radius: 999px;
				box-shadow: 0 2px 6px rgb(0 0 0 / 20%);
			}

			&:hover {
				> .fadeLabel {
					background: var(--MI_THEME-panelHighlight);
				}
			}
		}
	}
}

.filesSection {
	margin-top: 6px;
}

.filesToggle {
	appearance: none;
	-webkit-appearance: none;
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 5px 10px;
	border: 1px solid var(--MI_THEME-divider);
	border-radius: 999px;
	background: var(--MI_THEME-panelHighlight);
	color: var(--MI_THEME-fg);
	font: inherit;
	font-size: 0.85em;
	font-weight: 600;
	line-height: 1.25;
	cursor: pointer;
	transition: background-color 140ms ease, border-color 140ms ease;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.filesToggleIcon {
	font-size: 1em;
	color: var(--MI_THEME-accent);
}

.filesToggleChevron {
	font-size: 0.95em;
	opacity: 0.72;
	transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.filesToggleChevronOpen {
	transform: rotate(180deg);
}

.filesCollapse {
	display: grid;
	grid-template-rows: 0fr;
	opacity: 0;
	pointer-events: none;
	transition: grid-template-rows 280ms var(--pakki-ease-out, cubic-bezier(0.22, 1, 0.36, 1)), opacity 220ms ease;
}

.filesCollapseOpen {
	grid-template-rows: 1fr;
	opacity: 1;
	pointer-events: auto;

	> .filesCollapseInner {
		transform: translate3d(0, 0, 0);
	}
}

.filesCollapseInstant {
	transition: none;

	> .filesCollapseInner {
		transition: none;
	}
}

.filesCollapseInner {
	overflow: hidden;
	min-height: 0;
	transform: translate3d(0, -6px, 0);
	transition: transform 280ms var(--pakki-ease-out, cubic-bezier(0.22, 1, 0.36, 1));
}

.filesMediaList {
	padding-top: 8px;
}

.reply {
	margin-right: 6px;
	color: var(--MI_THEME-accent);
}

.rp {
	margin-left: 4px;
	font-style: oblique;
	color: var(--MI_THEME-renote);
}

.showLess {
	width: 100%;
	margin-top: 14px;
	position: sticky;
	bottom: calc(var(--MI-stickyBottom, 0px) + 14px);
}

.showLessLabel {
	display: inline-block;
	background: var(--MI_THEME-popup);
	padding: 6px 10px;
	font-size: 0.8em;
	border-radius: 999px;
	box-shadow: 0 2px 6px rgb(0 0 0 / 20%);
}

.noteClickToOpen {
	cursor: pointer;
	-webkit-tap-highlight-color: transparent;
}

:global(body[data-ui='pakki']) {
	.root {
		--pakki-fade-bg: var(--pakki-surface);
	}

	.filesToggle {
		border-color: color-mix(in srgb, var(--pakki-fg-muted) 18%, transparent);
		border-radius: var(--pakki-radius-sm, 10px);
		corner-shape: var(--pakki-corner, round);
		background: var(--pakki-surface-control);
		padding: 5px 11px;

		&:hover {
			background: var(--pakki-surface-control-hover);
		}
	}

	.fadeLabel,
	.showLessLabel {
		background: var(--pakki-surface-control);
		color: var(--MI_THEME-fgHighlighted, var(--MI_THEME-fg));
		box-shadow: var(--pakki-shadow-floating);
		border-radius: var(--pakki-radius-pill, 999px);
		corner-shape: var(--pakki-corner, round);
	}
}
</style>
