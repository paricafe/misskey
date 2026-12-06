<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component
	:is="prefer.s.animation ? TransitionGroup : 'div'"
	:enterActiveClass="$style.transition_x_enterActive"
	:leaveActiveClass="$style.transition_x_leaveActive"
	:enterFromClass="$style.transition_x_enterFrom"
	:leaveToClass="$style.transition_x_leaveTo"
	:moveClass="$style.transition_x_move"
	tag="div" :class="$style.root"
>
	<XReaction
		v-for="[reaction, count] in _reactions"
		:key="reaction"
		:reaction="reaction"
		:reactionEmojis="props.reactionEmojis"
		:count="count"
		:isInitial="initialReactions.has(reaction)"
		:noteId="props.noteId"
		:myReaction="props.myReaction"
		@reactionToggled="onMockToggleReaction"
	/>
	<slot v-if="hasMoreReactions" name="more"></slot>
</component>
</template>

<script lang="ts" setup>
import * as Misskey from 'misskey-js';
import { inject, watch, ref, shallowRef } from 'vue';
import { TransitionGroup } from 'vue';
import { isSupportedEmoji } from '@@/js/emojilist.js';
import { getEmojiNameFromReaction, isLocalCustomEmojiReaction } from '@@/js/emoji-name.js';
import XReaction from '@/components/MkReactionsViewer.reaction.vue';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import { customEmojisMap } from '@/custom-emojis.js';
import { DI } from '@/di.js';

const props = withDefaults(defineProps<{
	noteId: Misskey.entities.Note['id'];
	reactions: Misskey.entities.Note['reactions'];
	reactionEmojis: Misskey.entities.Note['reactionEmojis'];
	myReaction: Misskey.entities.Note['myReaction'];
	maxNumber?: number;
	hasInitial?: boolean;
}>(), {
	maxNumber: Infinity,
	hasInitial: true,
});

const mock = inject(DI.mock, false);

const emit = defineEmits<{
	(ev: 'mockUpdateMyReaction', emoji: string, delta: number): void;
}>();

const initialReactions = props.hasInitial ? new Set(Object.keys(props.reactions)) : new Set<string>();

const _reactions = shallowRef<[string, number][]>([]);
const hasMoreReactions = ref(false);

if (props.myReaction != null && !(props.myReaction in props.reactions)) {
	_reactions.value = [[props.myReaction, props.reactions[props.myReaction]]];
}

function onMockToggleReaction(emoji: string, count: number) {
	if (!mock) return;

	const i = _reactions.value.findIndex((item) => item[0] === emoji);
	if (i < 0) return;

	emit('mockUpdateMyReaction', emoji, (count - _reactions.value[i][1]));
}

function canReact(reaction: string) {
	if (!$i) return false;
	return isLocalCustomEmojiReaction(reaction)
		? customEmojisMap.has(getEmojiNameFromReaction(reaction))
		: isSupportedEmoji(reaction);
}

watch([() => props.reactions, () => props.maxNumber], ([newSource, maxNumber]) => {
	const sorted: [string, number][] = [];
	let totalKeys = 0;
	for (const k in newSource) {
		if (!Object.prototype.hasOwnProperty.call(newSource, k)) continue;
		totalKeys++;
		const count = newSource[k];
		if (count !== 0) {
			sorted.push([k, count]);
		}
	}

	hasMoreReactions.value = totalKeys > maxNumber;

	if (sorted.length === 0) {
		_reactions.value = [];
		return;
	}

	const newReactions: [string, number][] = [];
	const shownNames = new Set<string>();
	const prev = _reactions.value;
	for (let i = 0; i < prev.length; i++) {
		const reaction = prev[i][0];
		if (reaction in newSource && newSource[reaction] !== 0) {
			newReactions.push([reaction, newSource[reaction]]);
			shownNames.add(reaction);
		}
	}

	if (prefer.s.showAvailableReactionsFirstInNote) {
		const canReactCache = new Map<string, boolean>();
		for (let i = 0; i < sorted.length; i++) {
			const emoji = sorted[i][0];
			canReactCache.set(emoji, canReact(emoji));
		}
		sorted.sort(([emojiA, countA], [emojiB, countB]) => {
			const canReactA = canReactCache.get(emojiA)!;
			const canReactB = canReactCache.get(emojiB)!;
			if (canReactA !== canReactB) return canReactA ? -1 : 1;
			return countB - countA;
		});
	} else {
		sorted.sort(([, countA], [, countB]) => countB - countA);
	}

	for (let i = 0; i < sorted.length && i < maxNumber; i++) {
		const entry = sorted[i];
		if (!shownNames.has(entry[0])) {
			newReactions.push(entry);
			shownNames.add(entry[0]);
		}
	}
	if (newReactions.length > maxNumber) {
		newReactions.length = maxNumber;
	}

	if (props.myReaction && !shownNames.has(props.myReaction) && props.myReaction in newSource && newSource[props.myReaction] > 0) {
		newReactions.push([props.myReaction, newSource[props.myReaction]]);
	}

	_reactions.value = newReactions;
}, { immediate: true, deep: true });
</script>

<style lang="scss" module>
.transition_x_move,
.transition_x_enterActive,
.transition_x_leaveActive {
	transition: opacity 0.2s cubic-bezier(0,.5,.5,1), transform 0.2s cubic-bezier(0,.5,.5,1) !important;
}
.transition_x_enterFrom,
.transition_x_leaveTo {
	opacity: 0;
	transform: scale(0.7);
}
.transition_x_leaveActive {
	position: absolute;
}

.root {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px;

	&:empty {
		display: none;
	}
}
</style>
