<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<img v-if="viewState.shouldMute" :class="$style.root" src="/client-assets/unknown.png" :alt="props.emoji" loading="lazy" decoding="async" @pointerenter="computeTitle" @click="onClick"/>
<img v-else-if="!viewState.native" v-bind="fetchPriorityAttr" :class="$style.root" :src="viewState.url" :alt="props.emoji" :loading="props.eager ? 'eager' : 'lazy'" decoding="async" @pointerenter="computeTitle" @click="onClick"/>
<span v-else :alt="props.emoji" :role="props.menu ? 'button' : undefined" :tabindex="props.menu ? 0 : undefined" @pointerenter="computeTitle" @click="onClick" @keydown.enter="onClick">{{ viewState.nativeText }}</span>
</template>

<script lang="ts" setup>
import { computed, inject } from 'vue';
import { colorizeEmoji, getEmojiName } from '@@/js/emojilist.js';
import { char2fluentEmojiFilePath, char2twemojiFilePath } from '@@/js/emoji-base.js';
import type { MenuItem } from '@/types/menu.js';
import * as os from '@/os.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import { DI } from '@/di.js';
import { mute as muteEmoji, unmute as unmuteEmoji, checkMuted as checkMutedEmoji } from '@/utility/emoji-mute.js';
import { addToEmojiPalette } from '@/utility/emoji-palette.js';

const props = defineProps<{
	emoji: string;
	menu?: boolean;
	menuReaction?: boolean;
	ignoreMuted?: boolean;
	eager?: boolean;
	fetchPriority?: 'high' | 'low';
}>();

const fetchPriorityAttr = computed<Record<string, string> | undefined>(() => (
	props.fetchPriority ? { fetchpriority: props.fetchPriority } : undefined
));

const react = inject(DI.mfmEmojiReactCallback, null);

const isMuted = checkMutedEmoji(() => props.emoji);
const viewState = computed(() => {
	const style = prefer.s.emojiStyle;
	const native = style === 'native';
	return {
		shouldMute: isMuted.value && !props.ignoreMuted,
		native,
		url: native ? undefined : (style === 'twemoji' ? char2twemojiFilePath : char2fluentEmojiFilePath)(props.emoji),
		nativeText: native ? colorizeEmoji(props.emoji) : '',
	};
});

function computeTitle(event: PointerEvent): void {
	(event.target as HTMLElement).title = getEmojiName(props.emoji);
}

function mute() {
	os.confirm({
		type: 'question',
		title: i18n.tsx.muteX({ x: props.emoji }),
	}).then(({ canceled }) => {
		if (canceled) {
			return;
		}
		muteEmoji(props.emoji);
	});
}

function unmute() {
	os.confirm({
		type: 'question',
		title: i18n.tsx.unmuteX({ x: props.emoji }),
	}).then(({ canceled }) => {
		if (canceled) {
			return;
		}
		unmuteEmoji(props.emoji);
	});
}

function onClick(ev: PointerEvent | KeyboardEvent) {
	if (props.menu) {
		ev.stopPropagation();
		const menuItems: MenuItem[] = [];

		menuItems.push({
			type: 'label',
			text: props.emoji,
		}, {
			text: i18n.ts.copy,
			icon: 'ti ti-copy',
			action: () => {
				copyToClipboard(props.emoji);
			},
		});

		if (props.menuReaction && react) {
			menuItems.push({
				text: i18n.ts.doReaction,
				icon: 'ti ti-plus',
				action: () => {
					react(props.emoji);
				},
			});
		}

		menuItems.push({
			type: 'divider',
		});

		if (isMuted.value) {
			menuItems.push({
				text: i18n.ts.emojiUnmute,
				icon: 'ti ti-mood-smile',
				action: () => {
					unmute();
				},
			});
		} else {
			menuItems.push({
				text: i18n.ts.emojiMute,
				icon: 'ti ti-mood-off',
				action: () => {
					mute();
				},
			});
		}

		menuItems.push({
			text: i18n.ts.addToEmojiPalette,
			icon: 'ti ti-palette',
			action: () => {
				addToEmojiPalette(props.emoji);
			},
		});

		os.popupMenu(menuItems, ev.currentTarget ?? ev.target);
	}
}
</script>

<style lang="scss" module>
.root {
	height: 1.25em;
	vertical-align: -0.25em;
}
</style>
