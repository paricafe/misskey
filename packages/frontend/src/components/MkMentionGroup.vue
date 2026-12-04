<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<template v-if="normalizedMembers.length > 0">
	<button
		ref="anchorEl"
		type="button"
		:class="[$style.root, { [$style.hiddenPlaceholder]: isOpen }]"
		data-mention-group="true"
		:data-mention-count="normalizedMembers.length"
		:aria-expanded="isOpen ? 'true' : 'false'"
		:aria-label="ariaLabel"
		@mousedown.prevent
		@pointerdown.stop
		@click.stop.prevent="open"
	>
		<span :class="$style.at">@</span>
		<span :class="$style.avatars">
			<img
				v-for="(member, index) in visibleAvatars"
				:key="member.key"
				:src="member.avatarUrl"
				:alt="member.canonical"
				:class="[$style.avatar, { [$style.avatarOverlap]: index > 0 }]"
			>
		</span>
		<span v-if="overflowCount > 0" :class="$style.moreCount">+{{ overflowCount }}</span>
	</button>

	<Teleport to="body">
		<div
			v-if="isOpen"
			ref="popoverEl"
			:class="$style.popover"
			data-mention-group-popover="true"
			:data-morph-state="phase"
			role="dialog"
			:aria-label="popoverAriaLabel"
			:style="{ ...boxStyle, zIndex }"
			@click.stop
		>
			<div
				ref="innerEl"
				:class="[$style.popoverInner, { [$style.popoverInnerScroll]: phase === 'open' }]"
			>
				<MkA
					v-for="member in normalizedMembers"
					:key="member.key"
					v-user-preview="member.canonical"
					:to="member.url"
					:behavior="navigationBehavior"
					:class="$style.memberRow"
					data-mention-group-item="true"
					@click="closeImmediate"
				>
					<span :class="$style.rowAt">@</span>
					<img :src="member.avatarUrl" :alt="''" :class="$style.rowAvatar">
					<span :class="$style.rowHandle">{{ member.handleText }}</span>
				</MkA>
			</div>
		</div>
	</Teleport>
</template>
</template>

<script lang="ts" setup>
import { toUnicode } from 'punycode.js';
import { computed, ref } from 'vue';
import { host as localHost } from '@@/js/config.js';
import type { MkABehavior } from '@/components/global/MkA.vue';
import { useMorphPopover } from '@/composables/use-morph-popover.js';
import { prefer } from '@/preferences.js';
import { getStaticImageUrl } from '@/utility/media-proxy.js';
import { getPakkiCopy } from '@/utility/pakki-copy.js';
import { remapProgress } from '@/utility/pakki-motion.js';

export type MentionGroupMember = {
	username: string;
	host: string;
};

type NormalizedMember = {
	key: string;
	username: string;
	host: string;
	canonical: string;
	url: string;
	handleText: string;
	avatarUrl: string;
};

const MAX_VISIBLE_AVATARS = 5;

const props = defineProps<{
	members: readonly MentionGroupMember[];
	navigationBehavior?: MkABehavior;
}>();

const anchorEl = ref<HTMLButtonElement | null>(null);
const popoverEl = ref<HTMLDivElement | null>(null);
const innerEl = ref<HTMLDivElement | null>(null);

const normalizedMembers = computed<NormalizedMember[]>(() => {
	const seen = new Set<string>();
	const result: NormalizedMember[] = [];
	const useStaticAvatar = prefer.s.disableShowingAnimatedImages || prefer.s.dataSaver.avatar;

	for (const raw of props.members) {
		const username = raw.username.trim();
		const host = (raw.host || localHost).trim();
		if (!username) continue;
		const key = `${username}@${host}`.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);

		const unicodeHost = toUnicode(host);
		const isLocal = host === localHost;
		const canonical = isLocal ? `@${username}` : `@${username}@${unicodeHost}`;
		const rawAvatar = `/avatar/@${username}@${host}`;
		result.push({
			key,
			username,
			host,
			canonical,
			url: `/${canonical}`,
			handleText: isLocal ? username : `${username}@${unicodeHost}`,
			avatarUrl: useStaticAvatar ? getStaticImageUrl(rawAvatar) : rawAvatar,
		});
	}
	return result;
});

const visibleAvatars = computed(() => normalizedMembers.value.slice(0, MAX_VISIBLE_AVATARS));
const overflowCount = computed(() => Math.max(0, normalizedMembers.value.length - MAX_VISIBLE_AVATARS));
const ariaLabel = computed(() => normalizedMembers.value.map((m) => m.canonical).join(' '));
const popoverAriaLabel = computed(() => getPakkiCopy('mentionListLabel'));

const {
	isOpen,
	phase,
	zIndex,
	boxStyle,
	open,
	closeImmediate,
} = useMorphPopover({
	anchorEl,
	popoverEl,
	innerEl,
	minWidth: 210,
	maxWidth: 360,
	maxHeight: 320,
	viewportPadding: 8,
	onFrame: ({ progress }) => {
		if (innerEl.value) {
			innerEl.value.style.opacity = remapProgress(progress, 0.08, 0.82).toFixed(3);
		}
	},
});
</script>

<style lang="scss" module>
.root {
	--mention-pill-bg: rgba(59, 130, 246, 0.08);
	--mention-pill-bg-hover: rgba(59, 130, 246, 0.14);
	--mention-pill-border: rgba(59, 130, 246, 0.22);
	--mention-pill-at: #2b6cb0;

	appearance: none;
	-webkit-appearance: none;
	display: inline-flex;
	align-items: center;
	gap: 3px;
	padding: 2px 6px 2px 5px;
	margin: 0 1px;
	border: 1px solid var(--mention-pill-border);
	border-radius: 999px;
	background: var(--mention-pill-bg);
	color: var(--mention-pill-at);
	font: inherit;
	font-size: 0.92em;
	line-height: 1.2;
	vertical-align: middle;
	cursor: pointer;
	user-select: none;
	transition: background-color 140ms ease, border-color 140ms ease;

	&:hover {
		background: var(--mention-pill-bg-hover);
	}
}

.hiddenPlaceholder {
	visibility: hidden;
	pointer-events: none;
}

.at {
	font-weight: 600;
	line-height: 1;
}

.avatars {
	display: inline-flex;
	align-items: center;
}

.avatar {
	width: 20px;
	height: 20px;
	border-radius: var(--pakki-radius-avatar, 26%);
	corner-shape: var(--pakki-corner, round);
	object-fit: cover;
	flex-shrink: 0;
	box-sizing: border-box;
	border: 1.5px solid var(--MI_THEME-panel);
	background: var(--MI_THEME-panel);
}

.avatarOverlap {
	margin-left: -6px;
}

.moreCount {
	margin-left: 2px;
	font-size: 0.8em;
	font-weight: 600;
	line-height: 1;
}

.popover {
	--mention-popover-bg: rgba(59, 130, 246, 0.08);
	--mention-popover-open-bg: color-mix(in srgb, var(--MI_THEME-panel) 72%, rgb(59 130 246) 10%);
	--mention-popover-border: rgba(59, 130, 246, 0.24);
	--mention-popover-at: #2b6cb0;

	position: fixed;
	box-sizing: border-box;
	overflow: hidden;
	transform-origin: 0 0;
	border-radius: var(--pakki-radius-lg, 16px);
	corner-shape: var(--pakki-corner, round);
	background: var(--mention-popover-open-bg);
	-webkit-backdrop-filter: saturate(165%) blur(18px);
	backdrop-filter: saturate(165%) blur(18px);
	border: 1px solid var(--mention-popover-border);
	box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
	will-change: transform, opacity;
}

.popoverInner {
	width: max-content;
	min-width: 210px;
	max-width: min(360px, calc(100vw - 24px));
	max-height: min(320px, calc(100vh - 24px));
	padding: 6px;
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	gap: 2px;
	overflow: hidden;
}

.popoverInnerScroll {
	overflow-y: auto;
	width: 100%;
	min-width: 0;
	max-width: none;
}

.memberRow {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 6px 10px;
	border-radius: calc(var(--pakki-radius-lg, 16px) - 6px);
	corner-shape: var(--pakki-corner, round);
	color: var(--MI_THEME-fg);
	text-decoration: none;
	font-size: 13.5px;
	line-height: 1.3;
	transition: background-color 120ms ease;

	&:hover {
		background: rgba(59, 130, 246, 0.10);
	}
}

.rowAt {
	color: var(--mention-popover-at);
	font-weight: 600;
	flex-shrink: 0;
}

.rowAvatar {
	width: 22px;
	height: 22px;
	border-radius: var(--pakki-radius-avatar, 26%);
	corner-shape: var(--pakki-corner, round);
	object-fit: cover;
	flex-shrink: 0;
}

.rowHandle {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

:global(html[data-color-scheme='dark']) {
	.root {
		--mention-pill-bg: rgba(96, 165, 250, 0.12);
		--mention-pill-bg-hover: rgba(96, 165, 250, 0.20);
		--mention-pill-border: rgba(96, 165, 250, 0.26);
		--mention-pill-at: #93c5fd;
	}

	.popover {
		--mention-popover-bg: rgba(96, 165, 250, 0.12);
		--mention-popover-open-bg: color-mix(in srgb, var(--MI_THEME-panel) 66%, rgb(96 165 250) 12%);
		--mention-popover-border: rgba(96, 165, 250, 0.28);
		--mention-popover-at: #93c5fd;
		box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
	}

	.memberRow:hover {
		background: rgba(96, 165, 250, 0.14);
	}
}
</style>
