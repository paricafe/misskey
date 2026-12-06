<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="omfetrab" :class="['s' + size, 'w' + width, 'h' + height, { asDrawer, asWindow }]" :style="{ maxHeight: maxHeight ? maxHeight + 'px' : undefined }">
	<input
		ref="searchEl"
		:value="q"
		class="search"
		data-prevent-emoji-insert
		:class="{ filled: q != null && q != '' }"
		:placeholder="i18n.ts.search"
		type="search"
		autocapitalize="off"
		@input="input()"
		@paste.stop="paste"
		@keydown="onKeydown"
	>
	<div ref="emojisEl" class="emojis" tabindex="-1">
		<section class="result">
			<div v-if="searchResultCustom.length > 0" class="body">
				<button
					v-for="emoji in searchResultCustom"
					:key="emoji.name"
					class="_button item"
					:disabled="!canReact(emoji)"
					:title="emoji.name"
					tabindex="0"
					@click="chosen(emoji, $event)"
				>
					<MkCustomEmoji class="emoji" :name="emoji.name" :fallbackToImage="true"/>
				</button>
			</div>
			<div v-if="searchResultUnicode.length > 0" class="body">
				<button
					v-for="emoji in searchResultUnicode"
					:key="emoji.name"
					class="_button item"
					:title="emoji.name"
					tabindex="0"
					@click="chosen(emoji, $event)"
				>
					<MkEmoji class="emoji" :emoji="emoji.char"/>
				</button>
			</div>
		</section>

		<div v-if="tab === 'index'" class="group index">
			<section v-if="showPinned && (pinned && pinned.length > 0)">
				<div class="body">
					<button
						v-for="emoji in pinnedEmojisDef"
						:key="getKey(emoji)"
						:data-emoji="getKey(emoji)"
						class="_button item"
						:disabled="!canReact(emoji)"
						tabindex="0"
						@pointerenter="computeButtonTitle"
						@click="chosen(emoji, $event)"
					>
						<MkCustomEmoji v-if="!emoji.hasOwnProperty('char')" class="emoji" :name="getKey(emoji)" :normal="true"/>
						<MkEmoji v-else class="emoji" :emoji="getKey(emoji)" :normal="true"/>
					</button>
					<button v-tooltip="i18n.ts.settings" class="_button config" @click="settings"><i class="ti ti-settings"></i></button>
				</div>
			</section>

			<section>
				<header class="_acrylic"><i class="ti ti-clock ti-fw"></i> {{ i18n.ts.recentUsed }}</header>
				<div class="body">
					<button
						v-for="emoji in recentlyUsedEmojisDef"
						:key="getKey(emoji)"
						class="_button item"
						:disabled="!canReact(emoji)"
						:data-emoji="getKey(emoji)"
						@pointerenter="computeButtonTitle"
						@click="chosen(emoji, $event)"
					>
						<MkCustomEmoji v-if="!emoji.hasOwnProperty('char')" class="emoji" :name="getKey(emoji)" :normal="true"/>
						<MkEmoji v-else class="emoji" :emoji="getKey(emoji)" :normal="true"/>
					</button>
				</div>
			</section>
		</div>
		<div v-once class="group">
			<header class="_acrylic">{{ i18n.ts.customEmojis }}</header>
			<XSection
				v-for="child in customEmojiFolderRoot.children"
				:key="`custom:${child.value}`"
				:initialShown="false"
				:emojis="getCategoryEmojiNames(child.value)"
				:disabledEmojis="getDisabledCustomEmojis()"
				:hasChildSection="child.children.length !== 0"
				:customEmojiTree="child.children"
				@chosen="chosen"
			>
				{{ child.value || i18n.ts.other }}
			</XSection>
		</div>
		<div v-once class="group">
			<header class="_acrylic">{{ i18n.ts.emoji }}</header>
			<XSection v-for="category in categories" :key="category" :emojis="emojiCharByCategory.get(category) ?? []" :hasChildSection="false" @chosen="chosen">{{ category }}</XSection>
		</div>
	</div>
	<div class="tabs">
		<button class="_button tab" :class="{ active: tab === 'index' }" @click="tab = 'index'"><i class="ti ti-asterisk ti-fw"></i></button>
		<button class="_button tab" :class="{ active: tab === 'custom' }" @click="tab = 'custom'"><i class="ti ti-mood-happy ti-fw"></i></button>
		<button class="_button tab" :class="{ active: tab === 'unicode' }" @click="tab = 'unicode'"><i class="ti ti-leaf ti-fw"></i></button>
		<button class="_button tab" :class="{ active: tab === 'tags' }" @click="tab = 'tags'"><i class="ti ti-hash ti-fw"></i></button>
	</div>
</div>
</template>

<script lang="ts" setup>
import { ref, shallowRef, useTemplateRef, computed, watch, onMounted, onUnmounted } from 'vue';
import * as Misskey from 'misskey-js';
import {
	emojilist,
	emojiCharByCategory,
	unicodeEmojiCategories as categories,
	getEmojiName,
	getUnicodeEmoji,
	getUnicodeEmojiByName,
	getUnicodeEmojiOrNull,
} from '@@/js/emojilist.js';
import type {
	UnicodeEmojiDef,
} from '@@/js/emojilist.js';
import XSection from '@/components/MkEmojiPicker.section.vue';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import * as os from '@/os.js';
import { isTouchUsing } from '@/utility/touch.js';
import { deviceKind } from '@/utility/device-kind.js';
import { i18n } from '@/i18n.js';
import { store } from '@/store.js';
import { customEmojiFolderRoot, customEmojiNamesByCategory, customEmojis, customEmojisMap } from '@/custom-emojis.js';
import { $i } from '@/i.js';
import { checkReactionPermissions } from '@/utility/check-reaction-permissions.js';
import { prefer } from '@/preferences.js';
import { useRouter } from '@/router.js';
import { haptic } from '@/utility/haptic.js';

const router = useRouter();

const props = withDefaults(defineProps<{
	showPinned?: boolean;
	pinnedEmojis?: string[];
	maxHeight?: number;
	asDrawer?: boolean;
	asWindow?: boolean;
	asReactionPicker?: boolean;
	targetNote?: Misskey.entities.Note | null;
}>(), {
	showPinned: true,
});

const emit = defineEmits<{
	(ev: 'chosen', v: string): void;
	(ev: 'esc'): void;
}>();

const searchEl = useTemplateRef('searchEl');
const emojisEl = useTemplateRef('emojisEl');

const {
	emojiPickerScale,
	emojiPickerWidth,
	emojiPickerHeight,
} = prefer.r;

const recentlyUsedEmojis = store.r.recentlyUsedEmojis;

const recentlyUsedEmojisDef = computed(() => {
	return recentlyUsedEmojis.value.map(getDef);
});
const pinnedEmojisDef = computed(() => {
	return pinned.value?.map(getDef);
});

const pinned = computed(() => props.pinnedEmojis);
const size = computed(() => emojiPickerScale.value);
const width = computed(() => emojiPickerWidth.value);
const height = computed(() => emojiPickerHeight.value);
const q = ref<string>('');
const searchResultCustom = shallowRef<Misskey.entities.EmojiSimple[]>([]);
const searchResultUnicode = shallowRef<UnicodeEmojiDef[]>([]);
const tab = ref<'index' | 'custom' | 'unicode' | 'tags'>('index');

const EMPTY_EMOJI_LIST: string[] = [];
const EMPTY_DISABLED_SET: ReadonlySet<string> = new Set();

const disabledCustomEmojis = computed<ReadonlySet<string>>(() => {
	if (!props.targetNote) return EMPTY_DISABLED_SET;
	const disabled = new Set<string>();
	for (const emoji of customEmojis.value) {
		if (!canReact(emoji)) {
			disabled.add(`:${emoji.name}:`);
		}
	}
	return disabled;
});

function getCategoryEmojiNames(category: string) {
	return computed(() => customEmojiNamesByCategory.value.get(category) ?? EMPTY_EMOJI_LIST);
}

function getDisabledCustomEmojis() {
	return disabledCustomEmojis;
}

function mergeSearchBuckets<T>(buckets: T[][], max: number): T[] {
	const result = new Set<T>();
	for (let b = 0; b < buckets.length && result.size < max; b++) {
		const list = buckets[b];
		for (let i = 0; i < list.length && result.size < max; i++) {
			result.add(list[i]);
		}
	}
	return Array.from(result);
}

function searchCustomEmojis(newQ: string): Misskey.entities.EmojiSimple[] {
	const max = 100;
	const emojis = customEmojis.value;

	if (newQ.includes(' ')) {
		const keywords = newQ.split(' ');
		const nameBucket: Misskey.entities.EmojiSimple[] = [];
		const aliasBucket: Misskey.entities.EmojiSimple[] = [];
		const exactMatch = customEmojisMap.get(newQ);
		if (exactMatch) nameBucket.push(exactMatch);

		for (let i = 0; i < emojis.length; i++) {
			const emoji = emojis[i];
			if (emoji === exactMatch) continue;
			let allInName = true;
			let allInNameOrAlias = true;
			for (let k = 0; k < keywords.length; k++) {
				const kw = keywords[k];
				if (!emoji.name.includes(kw)) {
					allInName = false;
					if (!emoji.aliases.some(alias => alias.includes(kw))) {
						allInNameOrAlias = false;
						break;
					}
				}
			}
			if (allInName) {
				nameBucket.push(emoji);
				if (nameBucket.length >= max) break;
			} else if (allInNameOrAlias && aliasBucket.length < max) {
				aliasBucket.push(emoji);
			}
		}
		return mergeSearchBuckets([nameBucket, aliasBucket], max);
	}

	const exactBucket: Misskey.entities.EmojiSimple[] = [];
	const exactMatch = customEmojisMap.get(newQ);
	if (exactMatch) exactBucket.push(exactMatch);

	const aliasExact: Misskey.entities.EmojiSimple[] = [];
	const nameStarts: Misskey.entities.EmojiSimple[] = [];
	const aliasStarts: Misskey.entities.EmojiSimple[] = [];
	const nameIncludes: Misskey.entities.EmojiSimple[] = [];
	const aliasIncludes: Misskey.entities.EmojiSimple[] = [];

	for (let i = 0; i < emojis.length; i++) {
		const emoji = emojis[i];
		const name = emoji.name;
		if (name.startsWith(newQ)) {
			if (name !== newQ && nameStarts.length < max) {
				nameStarts.push(emoji);
			}
		} else if (name.includes(newQ)) {
			if (nameIncludes.length < max) {
				nameIncludes.push(emoji);
			}
		}

		const aliases = emoji.aliases;
		if (aliases.length > 0) {
			let bestTier = 0; // 3 = exact, 2 = startsWith, 1 = includes
			for (let a = 0; a < aliases.length; a++) {
				const alias = aliases[a];
				if (alias === newQ) {
					bestTier = 3;
					break;
				}
				if (bestTier < 2 && alias.startsWith(newQ)) {
					bestTier = 2;
				} else if (bestTier < 1 && alias.includes(newQ)) {
					bestTier = 1;
				}
			}
			if (bestTier === 3) {
				aliasExact.push(emoji);
				if (exactBucket.length + aliasExact.length >= max) break;
			} else if (bestTier === 2 && aliasStarts.length < max) {
				aliasStarts.push(emoji);
			} else if (bestTier === 1 && aliasIncludes.length < max) {
				aliasIncludes.push(emoji);
			}
		}
	}

	return mergeSearchBuckets([exactBucket, aliasExact, nameStarts, aliasStarts, nameIncludes, aliasIncludes], max);
}

function searchUnicodeEmojis(newQ: string): UnicodeEmojiDef[] {
	const max = 100;
	const emojis = emojilist;
	const additionalIndexes = Object.values(store.s.additionalUnicodeEmojiIndexes);

	if (newQ.includes(' ')) {
		const keywords = newQ.split(' ');
		const nameBucket: UnicodeEmojiDef[] = [];
		const exactMatch = getUnicodeEmojiByName(newQ);
		if (exactMatch) nameBucket.push(exactMatch);

		for (let i = 0; i < emojis.length; i++) {
			const emoji = emojis[i];
			if (keywords.every(keyword => emoji.name.includes(keyword))) {
				nameBucket.push(emoji);
				if (nameBucket.length >= max) return mergeSearchBuckets([nameBucket], max);
			}
		}

		const extraBucket: UnicodeEmojiDef[] = [];
		for (let idx = 0; idx < additionalIndexes.length; idx++) {
			const index = additionalIndexes[idx];
			for (let i = 0; i < emojis.length; i++) {
				const emoji = emojis[i];
				const words = index[emoji.char];
				if (words && keywords.every(keyword => words.some(k => k.includes(keyword)))) {
					extraBucket.push(emoji);
					if (nameBucket.length + extraBucket.length >= max) break;
				}
			}
		}
		return mergeSearchBuckets([nameBucket, extraBucket], max);
	}

	const exactBucket: UnicodeEmojiDef[] = [];
	const exactMatch = getUnicodeEmojiByName(newQ);
	if (exactMatch) exactBucket.push(exactMatch);

	const nameStarts: UnicodeEmojiDef[] = [];
	const indexStarts: UnicodeEmojiDef[] = [];
	const nameIncludes: UnicodeEmojiDef[] = [];
	const indexIncludes: UnicodeEmojiDef[] = [];

	for (let i = 0; i < emojis.length; i++) {
		const emoji = emojis[i];
		const name = emoji.name;
		if (name.startsWith(newQ)) {
			if (nameStarts.length < max) {
				nameStarts.push(emoji);
			}
			if (exactBucket.length + nameStarts.length >= max) break;
		} else if (nameIncludes.length < max && name.includes(newQ)) {
			nameIncludes.push(emoji);
		}
	}

	if (additionalIndexes.length > 0 && exactBucket.length + nameStarts.length < max) {
		for (let idx = 0; idx < additionalIndexes.length; idx++) {
			const index = additionalIndexes[idx];
			for (let i = 0; i < emojis.length; i++) {
				const emoji = emojis[i];
				const words = index[emoji.char];
				if (!words) continue;
				let hitTier = 0;
				for (let w = 0; w < words.length; w++) {
					const word = words[w];
					if (word.startsWith(newQ)) {
						hitTier = 2;
						break;
					} else if (hitTier < 1 && word.includes(newQ)) {
						hitTier = 1;
					}
				}
				if (hitTier === 2) {
					indexStarts.push(emoji);
					if (exactBucket.length + nameStarts.length + indexStarts.length >= max) break;
				} else if (hitTier === 1 && indexIncludes.length < max) {
					indexIncludes.push(emoji);
				}
			}
		}
	}

	return mergeSearchBuckets([exactBucket, nameStarts, indexStarts, nameIncludes, indexIncludes], max);
}

let searchTimer: number | undefined;
let pendingSearchQuery: string | null = null;

function executeSearch(queryText: string) {
	pendingSearchQuery = null;
	searchTimer = undefined;
	const newQ = queryText.replace(/:/g, '').toLowerCase();
	if (newQ === '') {
		searchResultCustom.value = [];
		searchResultUnicode.value = [];
		return;
	}
	searchResultCustom.value = searchCustomEmojis(newQ);
	searchResultUnicode.value = searchUnicodeEmojis(newQ);
}

watch(q, (val) => {
	if (emojisEl.value) emojisEl.value.scrollTop = 0;

	if (searchTimer !== undefined) {
		window.clearTimeout(searchTimer);
		searchTimer = undefined;
	}

	if (val === '') {
		pendingSearchQuery = null;
		searchResultCustom.value = [];
		searchResultUnicode.value = [];
		return;
	}

	pendingSearchQuery = val;
	searchTimer = window.setTimeout(() => {
		executeSearch(val);
	}, 50);
});

onUnmounted(() => {
	if (searchTimer !== undefined) {
		window.clearTimeout(searchTimer);
		searchTimer = undefined;
	}
});

function canReact(emoji: Misskey.entities.EmojiSimple | UnicodeEmojiDef | string): boolean {
	return !props.targetNote || checkReactionPermissions($i!, props.targetNote, emoji);
}

function focus() {
	if (!['smartphone', 'tablet'].includes(deviceKind) && !isTouchUsing) {
		searchEl.value?.focus({
			preventScroll: true,
		});
	}
}

function reset() {
	if (emojisEl.value) emojisEl.value.scrollTop = 0;
	q.value = '';
}

function getKey(emoji: string | Misskey.entities.EmojiSimple | UnicodeEmojiDef): string {
	return typeof emoji === 'string' ? emoji : 'char' in emoji ? emoji.char : `:${emoji.name}:`;
}

function getDef(emoji: string): string | Misskey.entities.EmojiSimple | UnicodeEmojiDef {
	if (emoji.includes(':')) {
		const name = emoji.replaceAll(':', '');
		return customEmojisMap.get(name) ?? emoji;
	} else {
		return getUnicodeEmoji(emoji);
	}
}

function computeButtonTitle(ev: PointerEvent): void {
	const elm = ev.target as HTMLElement;
	const emoji = elm.dataset.emoji as string;
	elm.title = getEmojiName(emoji);
}

function chosen(emoji: string | Misskey.entities.EmojiSimple | UnicodeEmojiDef, ev?: PointerEvent) {
	const el = ev && (ev.currentTarget ?? ev.target) as HTMLElement | null | undefined;
	if (el && prefer.s.animation) {
		const rect = el.getBoundingClientRect();
		const x = rect.left + (el.offsetWidth / 2);
		const y = rect.top + (el.offsetHeight / 2);
		const { dispose } = os.popup(MkRippleEffect, { x, y }, {
			end: () => dispose(),
		});
	}

	const key = getKey(emoji);
	emit('chosen', key);

	haptic();

	if (!pinned.value?.includes(key)) {
		let recents = store.s.recentlyUsedEmojis;
		recents = recents.filter((emoji) => emoji !== key);
		recents.unshift(key);
		store.set('recentlyUsedEmojis', recents.splice(0, 32));
	}
}

function input(): void {
	q.value = searchEl.value?.value.trim() ?? '';
}

function paste(event: ClipboardEvent): void {
	const pasted = event.clipboardData?.getData('text') ?? '';
	if (done(pasted)) {
		event.preventDefault();
	}
}

function onKeydown(ev: KeyboardEvent) {
	if (ev.isComposing || ev.key === 'Process' || ev.keyCode === 229) return;
	if (ev.key === 'Enter') {
		ev.preventDefault();
		ev.stopPropagation();
		done();
	}
	if (ev.key === 'Escape') {
		ev.preventDefault();
		ev.stopPropagation();
		emit('esc');
	}
}

function done(query?: string): boolean | void {
	const usingCurrentQuery = query == null;
	if (query == null) query = q.value;
	if (query == null || typeof query !== 'string') return;

	if (usingCurrentQuery && pendingSearchQuery !== null) {
		if (searchTimer !== undefined) {
			window.clearTimeout(searchTimer);
			searchTimer = undefined;
		}
		executeSearch(pendingSearchQuery);
	}

	const q2 = query.replace(/:/g, '');
	const exactMatchCustom = customEmojisMap.get(q2);
	if (exactMatchCustom) {
		chosen(exactMatchCustom);
		return true;
	}
	const byChar = getUnicodeEmojiOrNull(q2);
	const exactMatchUnicode = (byChar && byChar.char === q2 ? byChar : null) ?? getUnicodeEmojiByName(q2);
	if (exactMatchUnicode) {
		chosen(exactMatchUnicode);
		return true;
	}
	if (searchResultCustom.value.length > 0) {
		chosen(searchResultCustom.value[0]);
		return true;
	}
	if (searchResultUnicode.value.length > 0) {
		chosen(searchResultUnicode.value[0]);
		return true;
	}
}

function settings() {
	emit('esc');
	router.push('/settings/emoji-palette');
}

onMounted(() => {
	focus();
});

defineExpose({
	focus,
	reset,
});
</script>

<style lang="scss" scoped>
.omfetrab {
	$pad: 8px;

	display: flex;
	flex-direction: column;

	&.s1 {
		--eachSize: 40px;
	}

	&.s2 {
		--eachSize: 45px;
	}

	&.s3 {
		--eachSize: 50px;
	}

	&.s4 {
		--eachSize: 55px;
	}

	&.s5 {
		--eachSize: 60px;
	}

	&.w1 {
		--columns: 5;
	}

	&.w2 {
		--columns: 6;
	}

	&.w3 {
		--columns: 7;
	}

	&.w4 {
		--columns: 8;
	}

	&.w5 {
		--columns: 9;
	}

	&.h1 {
		--rows: 4;
	}

	&.h2 {
		--rows: 6;
	}

	&.h3 {
		--rows: 8;
	}

	&.h4 {
		--rows: 10;
	}

	width: calc((var(--eachSize) * var(--columns)) + (#{$pad} * 2));
	height: calc((var(--eachSize) * var(--rows)) + (#{$pad} * 2));

	&.asDrawer {
		width: 100% !important;

		> .emojis {
			::v-deep(section) {
				> header {
					height: 32px;
					line-height: 32px;
					padding: 0 12px;
					font-size: 15px;
				}

				> .body {
					display: grid;
					grid-template-columns: repeat(var(--columns), 1fr);
					font-size: 30px;

					> .config {
						aspect-ratio: 1 / 1;
						width: auto;
						height: auto;
						min-width: 0;
						font-size: 14px;
					}

					> .item {
						aspect-ratio: 1 / 1;
						width: auto;
						height: auto;
						min-width: 0;

						&:disabled {
							cursor: not-allowed;
							background: linear-gradient(-45deg, transparent 0% 48%, light-dark(rgba(0, 0, 0, 0.25), rgba(255, 255, 255, 0.15)) 48% 52%, transparent 52% 100%);
							opacity: 1;

							> .emoji {
								filter: grayscale(1);
								mix-blend-mode: exclusion;
								opacity: 0.8;
							}
						}
					}
				}
			}
		}
	}

	&.asWindow {
		width: 100% !important;
		height: 100% !important;

		> .emojis {
			::v-deep(section) {
				> .body {
					display: grid;
					grid-template-columns: repeat(var(--columns), 1fr);
					font-size: 30px;

					> .item {
						aspect-ratio: 1 / 1;
						width: auto;
						height: auto;
						min-width: 0;
						padding: 0;

						&:disabled {
							cursor: not-allowed;
							background: linear-gradient(-45deg, transparent 0% 48%, light-dark(rgba(0, 0, 0, 0.25), rgba(255, 255, 255, 0.15)) 48% 52%, transparent 52% 100%);
							opacity: 1;

							> .emoji {
								filter: grayscale(1);
								mix-blend-mode: exclusion;
								opacity: 0.8;
							}
						}
					}
				}
			}
		}
	}

	> .search {
		width: 100%;
		padding: 12px;
		box-sizing: border-box;
		font-size: 1em;
		outline: none;
		border: none;
		background: transparent;
		color: var(--MI_THEME-fg);

		&:not(:focus):not(.filled) {
			margin-bottom: env(safe-area-inset-bottom, 0px);
		}

		&:not(.filled) {
			order: 1;
			z-index: 2;
			box-shadow: 0px -1px 0 0px var(--MI_THEME-divider);
		}
	}

	> .tabs {
		display: flex;
		display: none;

		> .tab {
			flex: 1;
			height: 38px;
			border-top: solid 0.5px var(--MI_THEME-divider);

			&.active {
				border-top: solid 1px var(--MI_THEME-accent);
				color: var(--MI_THEME-accent);
			}
		}
	}

	> .emojis {
		height: 100%;
		overflow-y: auto;
		overflow-x: hidden;
		scrollbar-width: none;

		> .group {
			&:not(.index) {
				padding: 4px 0 8px 0;
				border-top: solid 0.5px var(--MI_THEME-divider);
			}

			> header {
				height: 32px;
				line-height: 32px;
				z-index: 2;
				padding: 0 8px;
				font-size: 12px;
			}
		}

		::v-deep(section) {
			> header {
				position: sticky;
				top: 0;
				left: 0;
				line-height: 28px;
				z-index: 1;
				padding: 0 8px;
				font-size: 12px;
				cursor: pointer;

				&:hover {
					color: var(--MI_THEME-accent);
				}
			}

			> .body {
				position: relative;
				padding: $pad;

				> .config {
					position: relative;
					padding: 0 3px;
					width: var(--eachSize);
					height: var(--eachSize);
					contain: strict;
					opacity: 0.5;
				}

				> .item {
					position: relative;
					padding: 0 3px;
					width: var(--eachSize);
					height: var(--eachSize);
					contain: strict;
					border-radius: 4px;
					font-size: 24px;

					&:hover {
						background: rgba(0, 0, 0, 0.05);
					}

					&:active {
						background: var(--MI_THEME-accent);
						box-shadow: inset 0 0.15em 0.3em rgba(27, 31, 35, 0.15);
					}

					&:disabled {
						cursor: not-allowed;
						background: linear-gradient(-45deg, transparent 0% 48%, light-dark(rgba(0, 0, 0, 0.25), rgba(255, 255, 255, 0.15)) 48% 52%, transparent 52% 100%);
						opacity: 1;

						> .emoji {
							filter: grayscale(1);
							mix-blend-mode: exclusion;
							opacity: 0.8;
						}
					}

					> .emoji {
						height: 1.25em;
						vertical-align: -.25em;
						pointer-events: none;
						width: 100%;
						object-fit: contain;
					}
				}
			}

			&.result {
				border-bottom: solid 0.5px var(--MI_THEME-divider);

				&:empty {
					display: none;
				}
			}
		}
	}
}
</style>
