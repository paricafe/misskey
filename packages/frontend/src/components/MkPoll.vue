<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="{ [$style.done]: closed || isVoted }">
	<ul :class="$style.choices">
		<li v-for="(choice, i) in choices" :key="i" :class="$style.choice" @click.stop="vote(i)">
			<div :class="$style.bg" :style="{ transform: `scaleX(${showResult && total > 0 ? choice.votes / total : 0})` }"></div>
			<span :class="$style.fg">
				<template v-if="choice.isVoted"><i class="ti ti-check" style="margin-right: 4px; color: var(--MI_THEME-accent);"></i></template>
				<Mfm :text="choice.text" :plain="true" :author="author" :emojiUrls="emojiUrls"/>
				<span v-if="showResult" style="margin-left: 4px; opacity: 0.7;">({{ i18n.tsx._poll.votesCount({ n: choice.votes }) }})</span>
			</span>
		</li>
	</ul>
	<p v-if="!readOnly" :class="$style.info">
		<span>{{ i18n.tsx._poll.totalVotes({ n: total }) }}</span>
		<span> · </span>
		<a v-if="!closed && !isVoted" style="color: inherit;" @click="toggleShowResult">{{ showResult ? i18n.ts._poll.vote : i18n.ts._poll.showResult }}</a>
		<span v-if="isVoted">{{ i18n.ts._poll.voted }}</span>
		<span v-else-if="closed">{{ i18n.ts._poll.closed }}</span>
		<span v-if="remaining > 0"> · {{ timer }}</span>
	</p>
</div>
</template>

<script lang="ts" setup>
import { computed, inject, ref, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import type { OpenOnRemoteOptions } from '@/utility/please-login.js';
import { sum } from '@/utility/array.js';
import { pleaseLogin } from '@/utility/please-login.js';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { extractApiErrorStatusAndCode } from '@@/js/network.js';
import { globalEvents } from '@/events.js';
import { noteEvents } from '@/composables/use-note-capture.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { useLowresTime } from '@@/js/use-lowres-time.js';
import { DI } from '@/di.js';

const props = defineProps<{
	noteId: string;
	multiple: NonNullable<Misskey.entities.Note['poll']>['multiple'];
	expiresAt: NonNullable<Misskey.entities.Note['poll']>['expiresAt'];
	choices: NonNullable<Misskey.entities.Note['poll']>['choices'];
	readOnly?: boolean;
	emojiUrls?: Record<string, string>;
	author?: Misskey.entities.UserLite;
}>();

const now = useLowresTime();

const expiresAtTime = computed(() => props.expiresAt ? new Date(props.expiresAt).getTime() : null);

const remaining = computed(() => {
	if (expiresAtTime.value == null) return -1;
	return Math.floor(Math.max(expiresAtTime.value - now.value, 0) / 1000);
});

const total = computed(() => sum(props.choices.map(x => x.votes)));
const closed = computed(() => props.expiresAt != null && remaining.value <= 0);
const isVoted = computed(() => !props.multiple && props.choices.some(c => c.isVoted));
const timer = computed(() => i18n.tsx._poll[
	remaining.value >= 86400 ? 'remainingDays' :
	remaining.value >= 3600 ? 'remainingHours' :
	remaining.value >= 60 ? 'remainingMinutes' : 'remainingSeconds'
]({
	s: Math.floor(remaining.value % 60),
	m: Math.floor(remaining.value / 60) % 60,
	h: Math.floor(remaining.value / 3600) % 24,
	d: Math.floor(remaining.value / 86400),
}));

const cachedResults = inject(DI.notePollResults, null);
const showResult = cachedResults?.get(props.noteId) ?? ref(props.readOnly || isVoted.value || closed.value);
if (props.readOnly || isVoted.value || closed.value) {
	showResult.value = true;
}

function toggleShowResult(): void {
	showResult.value = !showResult.value;
	cachedResults?.set(props.noteId, showResult);
}

watch([closed, isVoted], ([isClosed, hasVoted], [wasClosed, wasVoted]) => {
	if (isClosed || hasVoted) {
		showResult.value = true;
	} else if ((wasClosed || wasVoted) && !props.readOnly) {
		showResult.value = false;
	}
});

const pleaseLoginContext = computed<OpenOnRemoteOptions>(() => ({
	type: 'lookup',
	url: `https://${host}/notes/${props.noteId}`,
}));

const ALREADY_VOTED_ERROR_ID = '0963fc77-efac-419b-9424-b391608dc6d8';

function isAlreadyVotedError(err: unknown): boolean {
	if (err && typeof err === 'object') {
		const rec = err as { id?: unknown; info?: { id?: unknown } };
		if (rec.id === ALREADY_VOTED_ERROR_ID || rec.info?.id === ALREADY_VOTED_ERROR_ID) return true;
	}
	return extractApiErrorStatusAndCode(err).errorCode === 'ALREADY_VOTED';
}

const vote = async (id: number) => {
	if (props.readOnly || closed.value || isVoted.value) return;
	const targetChoice = props.choices[id];
	if (!targetChoice) return;
	const selectedText = targetChoice.text;

	const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext.value });
	if (!isLoggedIn) return;
	if (props.readOnly || closed.value || isVoted.value || props.choices[id]?.text !== selectedText) return;

	const { canceled } = await os.confirm({
		type: 'question',
		text: i18n.tsx.voteConfirm({ choice: selectedText }),
	});
	if (canceled) return;
	if (props.readOnly || closed.value || isVoted.value || props.choices[id]?.text !== selectedText) return;

	try {
		await misskeyApi('notes/polls/vote', {
			noteId: props.noteId,
			choice: id,
			choiceText: selectedText,
		});
	} catch (err) {
		if (!isAlreadyVotedError(err)) throw err;
		showResult.value = true;
		cachedResults?.set(props.noteId, showResult);
		os.toast(i18n.ts._poll.voted);
		const fresh = await misskeyApi('notes/show', { noteId: props.noteId }, undefined, undefined, { silent: true }).catch(() => null);
		if (fresh?.poll != null) {
			noteEvents.emit(`updated:${props.noteId}`, {
				cw: fresh.cw ?? null,
				text: fresh.text ?? '',
				updatedAt: fresh.updatedAt ?? fresh.createdAt,
				visibility: fresh.visibility,
				tags: fresh.tags,
				emojis: fresh.emojis,
				fileIds: fresh.fileIds,
				files: fresh.files,
				poll: fresh.poll,
			});
			globalEvents.emit('noteUpdated', fresh);
		} else if ($i && !props.choices[id]?.isVoted && !props.choices.some(c => c.isVoted)) {
			noteEvents.emit(`pollVoted:${props.noteId}`, {
				userId: $i.id,
				choice: id,
			});
		}
		return;
	}
	if ($i) {
		noteEvents.emit(`pollVoted:${props.noteId}`, {
			userId: $i.id,
			choice: id,
		});
	}
	if (!showResult.value) showResult.value = !props.multiple;
	cachedResults?.set(props.noteId, showResult);
};
</script>

<style lang="scss" module>
.choices {
	display: block;
	margin: 0;
	padding: 0;
	list-style: none;
}

.choice {
	display: block;
	position: relative;
	margin: 4px 0;
	padding: 4px;
	background: var(--MI_THEME-accentedBg);
	border-radius: 4px;
	overflow: clip;
	cursor: pointer;
	transition: background-color var(--MI-dur-fast) var(--MI-ease-out);
}

.bg {
	position: absolute;
	top: 0;
	left: 0;
	width: 100%;
	height: 100%;
	transform-origin: left center;
	background: var(--MI_THEME-accent);
	background: linear-gradient(90deg,var(--MI_THEME-buttonGradateA),var(--MI_THEME-buttonGradateB));
	transition: transform var(--MI-dur-slow) var(--MI-ease-out);
}

.fg {
	position: relative;
	display: inline-block;
	padding: 3px 5px;
	background: var(--MI_THEME-panel);
	border-radius: 3px;
}

.info {
	color: var(--MI_THEME-fg);
}

.done {
	.choice {
		cursor: initial;
	}
}
</style>
