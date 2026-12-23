<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<img
	v-if="shouldMute"
	:class="[$style.root, { [$style.normal]: normal, [$style.noStyle]: noStyle }]"
	src="/client-assets/unknown.png"
	:title="resolved.alt"
	loading="lazy"
	decoding="async"
	draggable="false"
	style="-webkit-user-drag: none;"
	@click="onClick"
/>
<img
	v-else-if="errored && fallbackToImage"
	:class="[$style.root, { [$style.normal]: normal, [$style.noStyle]: noStyle }]"
	src="/client-assets/dummy.png"
	:title="resolved.alt"
	loading="lazy"
	decoding="async"
	draggable="false"
	style="-webkit-user-drag: none;"
/>
<span v-else-if="errored">:{{ resolved.name }}:</span>
<img
	v-else
	v-bind="fetchPriorityAttr"
	:class="[$style.root, { [$style.normal]: normal, [$style.noStyle]: noStyle }]"
	:src="resolved.url"
	:alt="resolved.alt"
	:title="resolved.alt"
	:loading="eager ? 'eager' : 'lazy'"
	decoding="async"
	draggable="false"
	@error="errored = true"
	@load="errored = false"
	@click="onClick"
/>
</template>

<script lang="ts" setup>
import { computed, inject, ref, watch } from 'vue';
import { normalizeCustomEmojiName, isLocalCustomEmojiName, getCustomEmojiImagePath, isCustomEmojiImagePath } from '@@/js/emoji-name.js';
import type { MenuItem } from '@/types/menu.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/utility/media-proxy.js';
import { customEmojisMap } from '@/custom-emojis.js';
import * as os from '@/os.js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import { DI } from '@/di.js';
import { makeEmojiMuteKey, mute as muteEmoji, unmute as unmuteEmoji, checkMuted as checkEmojiMuted } from '@/utility/emoji-mute';
import { addToEmojiPalette } from '@/utility/emoji-palette.js';

const props = defineProps<{
	name: string;
	normal?: boolean;
	noStyle?: boolean;
	host?: string | null;
	url?: string;
	useOriginalSize?: boolean;
	menu?: boolean;
	menuReaction?: boolean;
	fallbackToImage?: boolean;
	ignoreMuted?: boolean;
	eager?: boolean;
	fetchPriority?: 'high' | 'low';
}>();

const fetchPriorityAttr = computed<Record<string, string> | undefined>(() => (
	props.fetchPriority ? { fetchpriority: props.fetchPriority } : undefined
));

const react = inject(DI.mfmEmojiReactCallback, null);

const resolved = computed(() => {
	const name = normalizeCustomEmojiName(props.name);
	const isLocal = isLocalCustomEmojiName(name, props.host);
	const rawUrl = props.url
		? props.url
		: isLocal
			? (customEmojisMap.get(name)?.url ?? null)
			: getCustomEmojiImagePath(name, props.host);

	let url: string | undefined;
	if (rawUrl != null) {
		const proxied =
			(isCustomEmojiImagePath(rawUrl) || (props.useOriginalSize && isLocal))
				? rawUrl
				: getProxiedImageUrl(
					rawUrl,
					props.useOriginalSize ? undefined : 'emoji',
					false,
					true,
				);
		url = prefer.s.disableShowingAnimatedImages
			? getStaticImageUrl(proxied)
			: proxied;
	}

	return {
		name,
		isLocal,
		alt: `:${name}:`,
		url,
	};
});

const emojiCodeToMute = computed(() => makeEmojiMuteKey(props));
const isMuted = checkEmojiMuted(emojiCodeToMute);
const shouldMute = computed(() => !props.ignoreMuted && isMuted.value);
const errored = ref(resolved.value.url == null);

watch(() => resolved.value.url, (v) => {
	errored.value = v == null;
});

function onClick(ev: PointerEvent) {
	if (props.menu) {
		ev.stopPropagation();
		const menuItems: MenuItem[] = [];
		const { name: customEmojiName, isLocal } = resolved.value;

		menuItems.push({
			type: 'label',
			text: `:${props.name}:`,
		});

		if (isLocal) {
			menuItems.push({
				text: i18n.ts.copy,
				icon: 'ti ti-copy',
				action: () => {
					copyToClipboard(`:${props.name}:`);
				},
			});
		}

		if (props.menuReaction && react) {
			menuItems.push({
				text: i18n.ts.doReaction,
				icon: 'ti ti-plus',
				action: () => {
					react(`:${props.name}:`);
				},
			});
		}

		if (isLocal) {
			menuItems.push({
				type: 'divider',
			}, {
				text: i18n.ts.info,
				icon: 'ti ti-info-circle',
				action: async () => {
					const emoji = await misskeyApiGet('emoji', {
						name: customEmojiName,
					});
					const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkCustomEmojiDetailedDialog.vue').then(x => x.default), {
						emoji,
					}, {
						closed: () => dispose(),
					});
				},
			});
		}

		if (isMuted.value) {
			menuItems.push({
				text: i18n.ts.emojiUnmute,
				icon: 'ti ti-mood-smile',
				action: async () => {
					await unmute();
				},
			});
		} else {
			menuItems.push({
				text: i18n.ts.emojiMute,
				icon: 'ti ti-mood-off',
				action: async () => {
					await mute();
				},
			});
		}

		if (isLocal) {
			menuItems.push({
				text: i18n.ts.addToEmojiPalette,
				icon: 'ti ti-palette',
				action: () => {
					addToEmojiPalette(`:${props.name}:`);
				},
			});
		}

		if (($i?.isModerator ?? $i?.isAdmin) && isLocal) {
			menuItems.push({
				type: 'divider',
			}, {
				text: i18n.ts.edit,
				icon: 'ti ti-pencil',
				action: async () => {
					await edit(props.name);
				},
			});
		}

		os.popupMenu(menuItems, ev.currentTarget ?? ev.target);
	}
}

async function edit(name: string) {
	const emoji = await misskeyApi('emoji', {
		name: name,
	});
	const { dispose } = await os.popupAsyncWithDialog(import('@/pages/emoji-edit-dialog.vue').then(x => x.default), {
		emoji: emoji,
	}, {
		closed: () => dispose(),
	});
}

function mute() {
	const targetEmojiCode = emojiCodeToMute.value;
	const { name: customEmojiName, isLocal } = resolved.value;
	const titleEmojiName = isLocal
		? `:${customEmojiName}:`
		: targetEmojiCode;
	os.confirm({
		type: 'question',
		title: i18n.tsx.muteX({ x: titleEmojiName }),
	}).then(({ canceled }) => {
		if (canceled) {
			return;
		}
		muteEmoji(targetEmojiCode);
	});
}

function unmute() {
	const targetEmojiCode = emojiCodeToMute.value;
	const { name: customEmojiName, isLocal } = resolved.value;
	const titleEmojiName = isLocal
		? `:${customEmojiName}:`
		: targetEmojiCode;
	os.confirm({
		type: 'question',
		title: i18n.tsx.unmuteX({ x: titleEmojiName }),
	}).then(({ canceled }) => {
		if (canceled) {
			return;
		}
		unmuteEmoji(targetEmojiCode);
	});
}

</script>

<style lang="scss" module>
.root {
	height: 2em;
	vertical-align: middle;
	-webkit-user-drag: none;
	transition: transform 0.2s ease;

	&:hover {
		transform: scale(1.2);
	}
}

.normal {
	height: 1.25em;
	vertical-align: -0.25em;

	&:hover {
		transform: none;
	}
}

.noStyle {
	height: auto !important;
}
</style>
