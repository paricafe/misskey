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
			<div v-if="searchResultCustom.length > 0" ref="searchCustomBodyEl" class="body" :class="{ virtualized: isCustomSearchVirtualized }">
				<div v-if="isCustomSearchVirtualized && customSearchWindow.topPadPx > 0" class="virtual-spacer" :style="{ gridColumn: '1 / -1', width: '100%', height: `${customSearchWindow.topPadPx}px` }"></div>
				<button
					v-for="emoji in visibleSearchResultCustom"
					:key="emoji.name"
					class="_button item"
					:disabled="!canReact(emoji)"
					:title="emoji.name"
					tabindex="0"
					@click="chosen(emoji, $event)"
				>
					<MkCustomEmoji
						class="emoji"
						:name="emoji.name"
						:url="emoji.url"
						:fallbackToImage="true"
						:eager="true"
						:deferLoad="isFastScrolling"
						:cancelOnUnmount="true"
					/>
				</button>
				<div v-if="isCustomSearchVirtualized" class="virtual-spacer" :style="{ gridColumn: '1 / -1', width: '100%', height: `${customSearchWindow.bottomPadPx}px` }"></div>
			</div>
			<div v-if="searchResultUnicode.length > 0" ref="searchUnicodeBodyEl" class="body" :class="{ virtualized: isUnicodeSearchVirtualized }">
				<div v-if="isUnicodeSearchVirtualized && unicodeSearchWindow.topPadPx > 0" class="virtual-spacer" :style="{ gridColumn: '1 / -1', width: '100%', height: `${unicodeSearchWindow.topPadPx}px` }"></div>
				<button
					v-for="emoji in visibleSearchResultUnicode"
					:key="emoji.name"
					class="_button item"
					:title="emoji.name"
					tabindex="0"
					@click="chosen(emoji, $event)"
				>
					<MkEmoji class="emoji" :emoji="emoji.char"/>
				</button>
				<div v-if="isUnicodeSearchVirtualized" class="virtual-spacer" :style="{ gridColumn: '1 / -1', width: '100%', height: `${unicodeSearchWindow.bottomPadPx}px` }"></div>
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

			<section v-if="emojiPickerShowRandom && randomEmojis.length > 0" class="random-section" :aria-label="i18n.ts._emojiPalette.showRandomEmojis">
				<div class="random-shell">
					<div class="random-anchor" aria-hidden="true">
						<i class="ti ti-dice-5"></i>
					</div>
					<div class="random-track-wrap">
						<button
							type="button"
							class="_button random-step prev"
							:class="{ visible: randomCanScrollPrev }"
							:tabindex="randomCanScrollPrev ? 0 : -1"
							:aria-label="i18n.ts.goBack"
							@click="scrollRandomTrack(-1)"
						>
							<i class="ti ti-chevron-left"></i>
						</button>
						<div
							ref="randomTrackEl"
							class="random-track"
							:style="{ '--fade-left': `${randomFadeLeft}px` }"
							@scroll.passive="onRandomTrackScroll"
							@wheel="onRandomTrackWheel"
						>
							<div v-if="randomStripWindow.leadingSpacerPx > 0" class="random-spacer" aria-hidden="true" :style="{ flex: `0 0 ${randomStripWindow.leadingSpacerPx}px`, width: `${randomStripWindow.leadingSpacerPx}px`, pointerEvents: 'none' }"></div>
							<button
								v-for="(entry, offset) in visibleRandomEmojis"
								:key="entry.seq"
								type="button"
								class="_button random-item"
								:disabled="!canReact(entry.emoji)"
								:data-emoji="getKey(entry.emoji)"
								@pointerenter="computeButtonTitle"
								@focus="onRandomItemFocus(randomStripWindow.startIndex + offset)"
								@click="chosen(entry.emoji, $event)"
							>
								<MkCustomEmoji
									v-if="!('char' in entry.emoji)"
									class="emoji"
									:name="getKey(entry.emoji)"
									:normal="true"
									:eager="randomStripWindow.startIndex + offset < randomLoadedCap"
									:deferLoad="randomStripWindow.startIndex + offset >= randomLoadedCap"
									:fetchPriority="randomStripWindow.startIndex + offset >= RANDOM_VISIBLE_PRIORITY_COUNT ? 'low' : undefined"
								/>
								<MkEmoji
									v-else
									class="emoji"
									:emoji="getKey(entry.emoji)"
									:normal="true"
									:eager="randomStripWindow.startIndex + offset < randomLoadedCap"
									:fetchPriority="randomStripWindow.startIndex + offset >= RANDOM_VISIBLE_PRIORITY_COUNT ? 'low' : undefined"
								/>
							</button>
							<div v-if="randomStripWindow.trailingSpacerPx > 0" class="random-spacer" aria-hidden="true" :style="{ flex: `0 0 ${randomStripWindow.trailingSpacerPx}px`, width: `${randomStripWindow.trailingSpacerPx}px`, pointerEvents: 'none' }"></div>
						</div>
						<button
							type="button"
							class="_button random-step next visible"
							:aria-label="i18n.ts.more"
							@click="scrollRandomTrack(1)"
						>
							<i class="ti ti-chevron-right"></i>
						</button>
					</div>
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
		<div class="group">
			<header class="_acrylic">{{ i18n.ts.customEmojis }}</header>
			<XSection
				v-for="child in customEmojiFolderRoot.children"
				:key="`custom:${child.value}`"
				v-memo="[child, i18n.ts.other, customCollapseSignal]"
				:initialShown="false"
				:emojis="getCategoryEmojiNames(child.value)"
				:canReact="canReactToEmoji"
				:hasChildSection="child.children.length !== 0"
				:customEmojiTree="child.children"
				:collapseSignal="customCollapseSignal"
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

<script lang="ts">
import type * as Misskey from 'misskey-js';
import type { UnicodeEmojiDef } from '@@/js/emojilist.js';
import type { CompiledCustomEmojiIndex, CompiledUnicodeEmojiIndex } from '@@/js/offthread-compute-core.js';

const fallbackCustomIndexCache = new WeakMap<readonly Misskey.entities.EmojiSimple[], CompiledCustomEmojiIndex>();
let fallbackUnicodeBaseRef: readonly UnicodeEmojiDef[] | null = null;
let fallbackUnicodeExtraRefs: readonly Record<string, readonly string[]>[] = [];
let fallbackUnicodeIndex: CompiledUnicodeEmojiIndex | null = null;
</script>

<script lang="ts" setup>
import { ref, shallowRef, useTemplateRef, computed, watch, onMounted, onUnmounted, provide, nextTick } from 'vue';
import {
	RANDOM_INITIAL_MOUNT_COUNT,
	VIRTUAL_EMOJI_THRESHOLD,
	computeRandomMountedCap,
	computeVirtualEmojiGridWindow,
	computeVirtualHorizontalStripWindow,
	createEmojiPickerScrollController,
	measureEmojiGridMetrics,
} from '@@/js/emoji-picker-viewport.js';
import type { EmojiGridMetrics, VirtualEmojiGridWindow } from '@@/js/emoji-picker-viewport.js';
import {
	emojilist,
	emojiCharByCategory,
	unicodeEmojiCategories as categories,
	getEmojiName,
	getUnicodeEmoji,
	getUnicodeEmojiByName,
	getUnicodeEmojiOrNull,
} from '@@/js/emojilist.js';
import XSection from '@/components/MkEmojiPicker.section.vue';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import * as os from '@/os.js';
import { isTouchUsing } from '@/utility/touch.js';
import { deviceKind } from '@/utility/device-kind.js';
import { i18n } from '@/i18n.js';
import { store } from '@/store.js';
import { customEmojiFolderRoot, customEmojiNamesByCategory, customEmojis, customEmojisMap, ensureCustomEmojisCatalog } from '@/custom-emojis.js';
import { $i } from '@/i.js';
import { checkReactionPermissions } from '@/utility/check-reaction-permissions.js';
import { prefer } from '@/preferences.js';
import { DI } from '@/di.js';
import { useRouter } from '@/router.js';
import { haptic } from '@/utility/haptic.js';
import { buildRandomEmojiPool, createRandomEmojiDeck } from '@/utility/random-emoji-deck.js';
import type { RandomEmojiEntry, RandomPickerEmoji } from '@/utility/random-emoji-deck.js';
import type { StagingEmojiDeck } from '@@/js/random-emoji-staging.js';
import {
	acquireClassicInitialRandomBatch,
	ensureClassicPickerSessionOpen,
	getClassicEmojiListVersion,
	notifyClassicPickerClosed,
} from '@/utility/emoji-warmup.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import {
	compileCustomEmojiIndex,
	compileUnicodeEmojiIndex,
	searchCompiledCustomEmojis,
	searchCompiledUnicodeEmojis,
	toCompactCustomEmojis,
	toCompactUnicodeEmojis,
} from '@@/js/offthread-compute-core.js';

const router = useRouter();

const props = withDefaults(defineProps<{
	showPinned?: boolean;
	pinnedEmojis?: string[];
	maxHeight?: number;
	asDrawer?: boolean;
	asWindow?: boolean;
	asReactionPicker?: boolean;
	targetNote?: Misskey.entities.Note | null;
	active?: boolean;
}>(), {
	showPinned: true,
	active: true,
});

const emit = defineEmits<{
	(ev: 'chosen', v: string): void;
	(ev: 'esc'): void;
}>();

const searchEl = useTemplateRef('searchEl');
const emojisEl = useTemplateRef('emojisEl');
const randomTrackEl = useTemplateRef('randomTrackEl');
const searchCustomBodyEl = useTemplateRef<HTMLElement>('searchCustomBodyEl');
const searchUnicodeBodyEl = useTemplateRef<HTMLElement>('searchUnicodeBodyEl');

const scrollController = createEmojiPickerScrollController();
const retryEpoch = ref(0);
provide(DI.emojiPickerScrollController, scrollController);
provide(DI.emojiPickerRetryEpoch, retryEpoch);
const isFastScrolling = ref(false);
const scrollTick = ref(0);
const unsubscribeScroll = scrollController.subscribe(() => {
	isFastScrolling.value = scrollController.isFastScrolling();
	scrollTick.value += 1;
});

watch(() => props.active, (isActive, wasActive) => {
	scrollController.setActive(isActive);
	if (isActive && wasActive === false) {
		retryEpoch.value += 1;
	}
}, { immediate: true });

watch(emojisEl, (el) => {
	scrollController.attachScroller(el);
}, { immediate: true, flush: 'post' });

const {
	emojiPickerScale,
	emojiPickerWidth,
	emojiPickerHeight,
	emojiPickerShowRandom,
	mutingEmojis,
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
const APPEND_RANDOM_BATCH = 24;
const MAX_RANDOM_APPEND_BATCH = 48;
const RANDOM_VISIBLE_PRIORITY_COUNT = 8;
const RANDOM_LOOKAHEAD_MIN_PX = 720;
const RANDOM_LOOKAHEAD_VIEWPORTS = 2.75;
const MAX_RANDOM_SESSION_ITEMS = 1200;

let randomDeck: StagingEmojiDeck<RandomPickerEmoji> = createRandomEmojiDeck();
const randomEmojis = shallowRef<RandomEmojiEntry[]>([]);
const randomLoadedCap = ref(RANDOM_INITIAL_MOUNT_COUNT);
const randomFadeLeft = ref(0);
const randomCanScrollPrev = ref(false);
const randomScrollLeft = ref(0);
const randomViewportWidth = ref(0);
const randomItemStridePx = ref(36);
const customCollapseSignal = ref(0);
const randomStripWindow = computed(() => computeVirtualHorizontalStripWindow({
	itemCount: randomEmojis.value.length,
	itemStridePx: randomItemStridePx.value,
	scrollLeft: randomScrollLeft.value,
	viewportWidth: randomViewportWidth.value,
	overscan: 8,
}));
const visibleRandomEmojis = computed(() => randomEmojis.value.slice(randomStripWindow.value.startIndex, randomStripWindow.value.endIndex));
let randomScrollRaf: number | null = null;
let randomUsingCustomPool = false;
let localSessionToken: number | null = null;
let lastAppliedRandomResetKey: string | null = null;

const isCustomSearchVirtualized = computed(() => searchResultCustom.value.length > VIRTUAL_EMOJI_THRESHOLD);
const isUnicodeSearchVirtualized = computed(() => searchResultUnicode.value.length > VIRTUAL_EMOJI_THRESHOLD);
let lastCustomSearchMetrics: EmojiGridMetrics | null = null;
let lastUnicodeSearchMetrics: EmojiGridMetrics | null = null;

function computeSearchVirtualWindow(
	totalItems: number,
	bodyEl: HTMLElement | null,
	cached: EmojiGridMetrics | null,
): { window: VirtualEmojiGridWindow; metrics: EmojiGridMetrics | null } {
	const scroller = scrollController.getScroller();
	const measured = bodyEl ? measureEmojiGridMetrics(bodyEl, cached?.columns, cached?.rowHeight) : null;
	const firstBtn = bodyEl?.querySelector<HTMLElement>(':scope > button');
	const hasMeasuredButtons = Boolean(firstBtn && firstBtn.offsetHeight > 0);
	const metrics = (hasMeasuredButtons ? measured : null) ?? cached ?? measured ?? { columns: 7, rowHeight: 45, padTop: 8 };
	const bodyRect = bodyEl?.getBoundingClientRect();
	const scrollerRect = scroller?.getBoundingClientRect();
	return {
		window: computeVirtualEmojiGridWindow({
			totalItems,
			columns: metrics.columns,
			rowHeight: metrics.rowHeight,
			padTop: metrics.padTop,
			bodyTop: bodyRect?.top ?? 0,
			scrollerTop: scrollerRect?.top ?? 0,
			scrollerHeight: scroller?.clientHeight ?? 0,
		}),
		metrics: hasMeasuredButtons ? measured : (cached ?? null),
	};
}

const customSearchWindow = computed<VirtualEmojiGridWindow>(() => {
	void scrollTick.value;
	if (!isCustomSearchVirtualized.value) {
		return { startIndex: 0, endIndex: searchResultCustom.value.length, topPadPx: 0, bottomPadPx: 0, totalRows: 0 };
	}
	const { window: win, metrics } = computeSearchVirtualWindow(
		searchResultCustom.value.length,
		searchCustomBodyEl.value,
		lastCustomSearchMetrics,
	);
	lastCustomSearchMetrics = metrics;
	return win;
});

const unicodeSearchWindow = computed<VirtualEmojiGridWindow>(() => {
	void scrollTick.value;
	if (!isUnicodeSearchVirtualized.value) {
		return { startIndex: 0, endIndex: searchResultUnicode.value.length, topPadPx: 0, bottomPadPx: 0, totalRows: 0 };
	}
	const { window: win, metrics } = computeSearchVirtualWindow(
		searchResultUnicode.value.length,
		searchUnicodeBodyEl.value,
		lastUnicodeSearchMetrics,
	);
	lastUnicodeSearchMetrics = metrics;
	return win;
});

const visibleSearchResultCustom = computed(() => {
	const list = searchResultCustom.value;
	if (!isCustomSearchVirtualized.value) return list;
	return list.slice(customSearchWindow.value.startIndex, customSearchWindow.value.endIndex);
});

const visibleSearchResultUnicode = computed(() => {
	const list = searchResultUnicode.value;
	if (!isUnicodeSearchVirtualized.value) return list;
	return list.slice(unicodeSearchWindow.value.startIndex, unicodeSearchWindow.value.endIndex);
});

watch([searchResultCustom, searchResultUnicode], () => {
	if (isCustomSearchVirtualized.value || isUnicodeSearchVirtualized.value) {
		void nextTick(() => {
			scrollTick.value += 1;
		});
	}
});

function getCategoryEmojiNames(category: string) {
	return computed(() => customEmojiNamesByCategory.value.get(category) ?? EMPTY_EMOJI_LIST);
}

const completedResultKey = {
	query: '',
	customRef: null as readonly Misskey.entities.EmojiSimple[] | null,
	extraRefs: [] as readonly Record<string, readonly string[]>[],
};

function isSameExtraRefs(a: readonly Record<string, readonly string[]>[], b: readonly Record<string, readonly string[]>[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function clearSearchResults() {
	searchResultCustom.value = [];
	searchResultUnicode.value = [];
	lastCompletedSearchQuery = '';
	completedResultKey.query = '';
	completedResultKey.customRef = null;
	completedResultKey.extraRefs = [];
}

function isCompletedResultFresh(rawQ: string): boolean {
	return lastCompletedSearchQuery === rawQ
		&& completedResultKey.query === rawQ
		&& completedResultKey.customRef === customEmojis.value
		&& isSameExtraRefs(completedResultKey.extraRefs, Object.values(store.s.additionalUnicodeEmojiIndexes));
}

function findFirstFallbackEmojiMatch(rawQ: string, normalizedQ: string): Misskey.entities.EmojiSimple | UnicodeEmojiDef | null {
	const currentCustom = customEmojis.value;
	let customIndex = fallbackCustomIndexCache.get(currentCustom);
	if (!customIndex) {
		customIndex = compileCustomEmojiIndex(toCompactCustomEmojis(currentCustom));
		fallbackCustomIndexCache.set(currentCustom, customIndex);
	}
	const customHits = searchCompiledCustomEmojis(customIndex, normalizedQ, 1, rawQ);
	if (customHits.length > 0) {
		const hit = currentCustom[customHits[0]!];
		if (hit) return hit;
	}
	const extra = Object.values(store.s.additionalUnicodeEmojiIndexes);
	let sameExtra = fallbackUnicodeBaseRef === emojilist && extra.length === fallbackUnicodeExtraRefs.length;
	if (sameExtra) {
		for (let i = 0; i < extra.length; i++) {
			if (extra[i] !== fallbackUnicodeExtraRefs[i]) {
				sameExtra = false;
				break;
			}
		}
	}
	if (!sameExtra || !fallbackUnicodeIndex) {
		fallbackUnicodeBaseRef = emojilist;
		fallbackUnicodeExtraRefs = [...extra];
		fallbackUnicodeIndex = compileUnicodeEmojiIndex(toCompactUnicodeEmojis(emojilist), fallbackUnicodeExtraRefs);
	}
	const unicodeHits = searchCompiledUnicodeEmojis(fallbackUnicodeIndex, normalizedQ, 1);
	if (unicodeHits.length > 0) {
		const hit = emojilist[unicodeHits[0]!];
		if (hit) return hit;
	}
	return null;
}

let searchTimer: number | undefined;
let pendingSearchQuery: string | null = null;
let lastCompletedSearchQuery = '';
let searchRequestToken = 0;
let isPickerUnmounted = false;

function executeSearch(queryText: string) {
	if (searchTimer !== undefined) {
		window.clearTimeout(searchTimer);
	}
	pendingSearchQuery = null;
	searchTimer = undefined;
	const rawQ = queryText.replace(/:/g, '');
	const newQ = rawQ.toLowerCase();
	if (newQ === '') {
		searchRequestToken += 1;
		clearSearchResults();
		return;
	}
	const reqToken = ++searchRequestToken;
	const currentCustom = customEmojis.value;
	const customVersion = getClassicEmojiListVersion(currentCustom);
	const additionalUnicodeIndexes = Object.values(store.s.additionalUnicodeEmojiIndexes);
	if (!isCompletedResultFresh(rawQ)) {
		clearSearchResults();
	}
	void getSharedOffthreadComputeClient().searchEmojis({
		query: rawQ,
		max: 100,
		customVersion,
		customEmojis: currentCustom,
		unicodeBase: emojilist,
		additionalUnicodeIndexes,
	}).then((res) => {
		if (isPickerUnmounted || !res || reqToken !== searchRequestToken) return;
		if (q.value.replace(/:/g, '') !== rawQ) return;
		if (customEmojis.value !== currentCustom) return;
		const latestExtra = Object.values(store.s.additionalUnicodeEmojiIndexes);
		if (!isSameExtraRefs(additionalUnicodeIndexes, latestExtra)) return;
		const customOut: Misskey.entities.EmojiSimple[] = [];
		for (let i = 0; i < res.customIndices.length; i++) {
			const emoji = currentCustom[res.customIndices[i]!];
			if (emoji) customOut.push(emoji);
		}
		const unicodeOut: UnicodeEmojiDef[] = [];
		for (let i = 0; i < res.unicodeIndices.length; i++) {
			const emoji = emojilist[res.unicodeIndices[i]!];
			if (emoji) unicodeOut.push(emoji);
		}
		searchResultCustom.value = customOut;
		searchResultUnicode.value = unicodeOut;
		lastCompletedSearchQuery = rawQ;
		completedResultKey.query = rawQ;
		completedResultKey.customRef = currentCustom;
		completedResultKey.extraRefs = additionalUnicodeIndexes;
	});
}

watch(q, (val) => {
	if (emojisEl.value) emojisEl.value.scrollTop = 0;
	scrollController.reset();

	if (searchTimer !== undefined) {
		window.clearTimeout(searchTimer);
		searchTimer = undefined;
	}

	if (val === '') {
		pendingSearchQuery = null;
		searchRequestToken += 1;
		clearSearchResults();
		return;
	}

	searchRequestToken += 1;
	clearSearchResults();
	pendingSearchQuery = val;
	searchTimer = window.setTimeout(() => {
		executeSearch(val);
	}, 50);
});

onUnmounted(() => {
	isPickerUnmounted = true;
	searchRequestToken += 1;
	unsubscribeScroll();
	scrollController.dispose();
	if (searchTimer !== undefined) {
		window.clearTimeout(searchTimer);
		searchTimer = undefined;
	}
	if (randomScrollRaf != null) {
		window.cancelAnimationFrame(randomScrollRaf);
		randomScrollRaf = null;
	}
	if (localSessionToken != null) {
		notifyClassicPickerClosed({ superseded: false, sessionToken: localSessionToken });
		localSessionToken = null;
	}
});

function canReact(emoji: Misskey.entities.EmojiSimple | UnicodeEmojiDef | string): boolean {
	return !props.targetNote || checkReactionPermissions($i!, props.targetNote, emoji);
}

function canReactToEmoji(emoji: string): boolean {
	return !props.targetNote || canReact(getDef(emoji));
}

function resetRandomEmojis(force = false) {
	if (!force && !props.active) return;
	const poolVersion = `${getClassicEmojiListVersion(customEmojis.value)}:${mutingEmojis.value.join('\0')}`;
	if (!emojiPickerShowRandom.value) {
		const emptyKey = `0:${props.targetNote?.id ?? ''}:${poolVersion}`;
		if (emptyKey === lastAppliedRandomResetKey && randomEmojis.value.length === 0 && randomScrollLeft.value === 0) {
			return;
		}
		if (randomScrollRaf != null) {
			window.cancelAnimationFrame(randomScrollRaf);
			randomScrollRaf = null;
		}
		randomFadeLeft.value = 0;
		randomCanScrollPrev.value = false;
		randomScrollLeft.value = 0;
		randomLoadedCap.value = RANDOM_INITIAL_MOUNT_COUNT;
		if (randomTrackEl.value) {
			randomTrackEl.value.scrollLeft = 0;
			randomViewportWidth.value = randomTrackEl.value.clientWidth;
		}
		const emptyResult = acquireClassicInitialRandomBatch<RandomPickerEmoji>({
			showRandom: false,
			targetNoteId: props.targetNote?.id ?? null,
			poolVersion,
			fullPool: [],
			isUnicodeItem: (emoji) => 'char' in emoji,
			createDeck: (items) => createRandomEmojiDeck(items),
		});
		randomDeck = emptyResult.deck;
		randomEmojis.value = [];
		randomUsingCustomPool = false;
		lastAppliedRandomResetKey = emptyKey;
		return;
	}
	const sessionToken = ensureClassicPickerSessionOpen();
	localSessionToken = sessionToken;
	const resetKey = `${sessionToken}|1|${props.targetNote?.id ?? ''}|${poolVersion}`;
	if (
		resetKey === lastAppliedRandomResetKey
		&& randomScrollLeft.value === 0
		&& randomLoadedCap.value === RANDOM_INITIAL_MOUNT_COUNT
		&& randomEmojis.value.length > 0
	) {
		if (randomViewportWidth.value <= 0 && randomTrackEl.value) {
			const cw = randomTrackEl.value.clientWidth;
			if (cw > 0) {
				randomViewportWidth.value = cw;
			}
		}
		return;
	}
	if (randomScrollRaf != null) {
		window.cancelAnimationFrame(randomScrollRaf);
		randomScrollRaf = null;
	}
	randomFadeLeft.value = 0;
	randomCanScrollPrev.value = false;
	randomScrollLeft.value = 0;
	randomLoadedCap.value = RANDOM_INITIAL_MOUNT_COUNT;
	if (randomTrackEl.value) {
		randomTrackEl.value.scrollLeft = 0;
		randomViewportWidth.value = randomTrackEl.value.clientWidth;
	}
	const batch = acquireClassicInitialRandomBatch<RandomPickerEmoji>({
		showRandom: true,
		targetNoteId: props.targetNote?.id ?? null,
		poolVersion,
		fullPool: () => buildRandomEmojiPool({
			customEmojis: customEmojis.value,
			unicodeEmojis: emojilist,
			mutingEmojis: mutingEmojis.value,
			canReact,
		}),
		isUnicodeItem: (emoji) => 'char' in emoji,
		createDeck: (items) => createRandomEmojiDeck(items),
	});
	randomUsingCustomPool = batch.usingCustomPool;
	randomDeck = batch.deck;
	if (randomEmojis.value !== batch.items) {
		randomEmojis.value = batch.items;
	}
	lastAppliedRandomResetKey = resetKey;
}

function appendRandomEmojis(count = APPEND_RANDOM_BATCH) {
	if (!emojiPickerShowRandom.value || randomEmojis.value.length >= MAX_RANDOM_SESSION_ITEMS) return;
	const budget = Math.min(count, MAX_RANDOM_SESSION_ITEMS - randomEmojis.value.length);
	const more = randomDeck.draw(budget);
	if (more.length > 0) {
		randomEmojis.value = [...randomEmojis.value, ...more];
	}
}

function computeRandomLookaheadCount(sl: number, cw: number, sw: number, currentCount: number): number {
	if (cw <= 0 || sw <= 0) return 0;
	const lookaheadPx = Math.max(RANDOM_LOOKAHEAD_MIN_PX, cw * RANDOM_LOOKAHEAD_VIEWPORTS);
	const remainingPx = sw - (sl + cw);
	if (remainingPx >= lookaheadPx) return 0;
	const estItemWidth = Math.max(32, sw / Math.max(1, currentCount));
	const deficitItems = Math.ceil((lookaheadPx - remainingPx) / estItemWidth);
	return Math.min(MAX_RANDOM_APPEND_BATCH, Math.max(APPEND_RANDOM_BATCH, deficitItems + 8));
}

function syncRandomTrackScrollState() {
	randomScrollRaf = null;
	const track = randomTrackEl.value;
	if (!track) return;
	const sl = track.scrollLeft;
	const cw = track.clientWidth;
	const sw = track.scrollWidth;
	const sampleItem = track.querySelector<HTMLElement>('.random-item');
	if (sampleItem && sampleItem.offsetWidth > 0) {
		randomItemStridePx.value = sampleItem.offsetWidth;
	}
	randomScrollLeft.value = sl;
	randomViewportWidth.value = cw;
	randomFadeLeft.value = Math.round(Math.min(1, sl / 26) * 30);
	randomCanScrollPrev.value = sl > 6;
	randomLoadedCap.value = computeRandomMountedCap(sl, cw, sw, randomEmojis.value.length, randomLoadedCap.value);
	const needed = computeRandomLookaheadCount(sl, cw, sw, randomEmojis.value.length);
	if (needed > 0) {
		appendRandomEmojis(needed);
	}
}

function onRandomTrackScroll() {
	if (randomScrollRaf != null) return;
	randomScrollRaf = window.requestAnimationFrame(syncRandomTrackScrollState);
}

function onRandomTrackWheel(ev: WheelEvent) {
	if (ev.ctrlKey || ev.metaKey) return;
	const track = randomTrackEl.value;
	if (!track) return;
	if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
		ev.preventDefault();
		track.scrollLeft += ev.deltaY;
		onRandomTrackScroll();
	}
}

function onRandomItemFocus(idx: number) {
	if (idx + 5 > randomLoadedCap.value) {
		randomLoadedCap.value = Math.min(randomEmojis.value.length, Math.max(randomLoadedCap.value, idx + 5));
	}
	if (idx >= randomEmojis.value.length - 12) {
		appendRandomEmojis();
	}
}

function scrollRandomTrack(direction: -1 | 1) {
	const track = randomTrackEl.value;
	if (!track) return;
	const cw = track.clientWidth;
	const step = Math.max(120, Math.round(cw * 0.65));
	if (direction > 0) {
		randomLoadedCap.value = computeRandomMountedCap(
			track.scrollLeft + step,
			cw,
			track.scrollWidth,
			randomEmojis.value.length,
			randomLoadedCap.value,
		);
		const needed = computeRandomLookaheadCount(track.scrollLeft + step, cw, track.scrollWidth, randomEmojis.value.length);
		if (needed > 0) {
			appendRandomEmojis(needed);
		}
	}
	const smooth = prefer.s.animation && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	const delta = direction * step;
	if (typeof track.scrollBy === 'function') {
		track.scrollBy({ left: delta, behavior: smooth ? 'smooth' : 'auto' });
	} else {
		track.scrollLeft += delta;
		syncRandomTrackScrollState();
	}
}

watch([emojiPickerShowRandom, () => props.targetNote?.id], () => {
	resetRandomEmojis();
});

watch(() => store.r.additionalUnicodeEmojiIndexes.value, () => {
	searchRequestToken += 1;
	clearSearchResults();
	if (pendingSearchQuery !== null || q.value !== '') {
		executeSearch(pendingSearchQuery ?? q.value);
	}
});

watch(customEmojis, (next) => {
	searchRequestToken += 1;
	clearSearchResults();
	if (pendingSearchQuery !== null || q.value !== '') {
		executeSearch(pendingSearchQuery ?? q.value);
	}
	if (emojiPickerShowRandom.value && !randomUsingCustomPool && next.length > 0 && randomFadeLeft.value === 0) {
		const pool = buildRandomEmojiPool({
			customEmojis: next,
			unicodeEmojis: emojilist,
			mutingEmojis: mutingEmojis.value,
			canReact,
		});
		if (pool.length > 0 && !('char' in pool[0])) {
			resetRandomEmojis();
		}
	}
});

watch(() => props.active, (isActive, wasActive) => {
	if (isActive && !wasActive) {
		resetRandomEmojis(true);
	} else if (!isActive) {
		lastAppliedRandomResetKey = null;
		randomViewportWidth.value = 0;
	}
});

function focus() {
	if (!['smartphone', 'tablet'].includes(deviceKind) && !isTouchUsing) {
		searchEl.value?.focus({
			preventScroll: true,
		});
	}
}

function reset() {
	if (emojisEl.value) emojisEl.value.scrollTop = 0;
	scrollController.reset();
	q.value = '';
	resetRandomEmojis(true);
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
	const normalizedQ = q2.toLowerCase();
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
	if (usingCurrentQuery && isCompletedResultFresh(q2)) {
		if (searchResultCustom.value.length > 0) {
			chosen(searchResultCustom.value[0]);
			return true;
		}
		if (searchResultUnicode.value.length > 0) {
			chosen(searchResultUnicode.value[0]);
			return true;
		}
	} else if (usingCurrentQuery && normalizedQ !== '') {
		const fallbackHit = findFirstFallbackEmojiMatch(q2, normalizedQ);
		if (fallbackHit) {
			chosen(fallbackHit);
			return true;
		}
	}
}

function settings() {
	emit('esc');
	router.push('/settings/emoji-palette');
}

onMounted(() => {
	isPickerUnmounted = false;
	if (customEmojis.value.length === 0) {
		void ensureCustomEmojisCatalog().catch(() => {});
	}
	if (props.active) {
		localSessionToken = ensureClassicPickerSessionOpen();
		resetRandomEmojis();
		focus();
	}
});

function trimOnClose() {
	lastAppliedRandomResetKey = null;
	randomViewportWidth.value = 0;
	if (randomScrollRaf != null) {
		window.cancelAnimationFrame(randomScrollRaf);
		randomScrollRaf = null;
	}
	if (randomEmojis.value.length > 32) {
		randomEmojis.value = randomEmojis.value.slice(0, 32);
	}
	randomFadeLeft.value = 0;
	randomCanScrollPrev.value = false;
	randomScrollLeft.value = 0;
	randomLoadedCap.value = RANDOM_INITIAL_MOUNT_COUNT;
	if (randomTrackEl.value) {
		randomTrackEl.value.scrollLeft = 0;
	}
	customCollapseSignal.value += 1;
}

defineExpose({
	focus,
	reset,
	trimOnClose,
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

	&.asDrawer,
	&.asWindow {
		> .emojis ::v-deep(section.random-section) > .random-shell > .random-track-wrap > .random-track > .random-item {
			aspect-ratio: 1 / 1;
			height: auto;
			font-size: 30px;
		}
	}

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

				> .virtual-spacer {
					display: block;
					width: 100%;
					grid-column: 1 / -1;
					font-size: 0;
					line-height: 0;
					pointer-events: none;
				}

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

			&.random-section {
				padding: 2px $pad 6px $pad;

				> .random-shell {
					position: relative;
					display: flex;
					align-items: stretch;
					border-radius: 10px;
					background: color-mix(in srgb, var(--MI_THEME-fg) 4%, transparent);
					border: solid 0.5px var(--MI_THEME-divider);
					overflow: hidden;

					> .random-anchor {
						flex: 0 0 30px;
						display: flex;
						align-items: center;
						justify-content: center;
						color: color-mix(in srgb, var(--MI_THEME-fg) 56%, transparent);
						border-right: solid 0.5px var(--MI_THEME-divider);
						font-size: 15px;
						pointer-events: none;
					}

					> .random-track-wrap {
						position: relative;
						flex: 1 1 auto;
						min-width: 0;

						> .random-track {
							--fade-left: 0px;
							--fade-right: 34px;
							display: flex;
							align-items: center;
							overflow-x: auto;
							overflow-y: hidden;
							scrollbar-width: none;
							overscroll-behavior-x: contain;
							touch-action: pan-x;
							-webkit-overflow-scrolling: touch;
							padding: 2px 0;
							scroll-padding-inline: 34px;
							-webkit-mask-image: linear-gradient(
								to right,
								transparent 0px,
								black var(--fade-left),
								black calc(100% - var(--fade-right)),
								transparent 100%
							);
							mask-image: linear-gradient(
								to right,
								transparent 0px,
								black var(--fade-left),
								black calc(100% - var(--fade-right)),
								transparent 100%
							);

							&::-webkit-scrollbar {
								display: none;
							}

							> .random-item {
								position: relative;
								flex: 0 0 calc(100% / (var(--columns) - 1.45));
								height: var(--eachSize);
								padding: 0 3px;
								contain: layout style;
								border-radius: 6px;
								font-size: 24px;

								&:hover {
									background: color-mix(in srgb, var(--MI_THEME-fg) 6%, transparent);
								}

								&:active {
									background: var(--MI_THEME-accent);
								}

								&:disabled {
									cursor: not-allowed;
									opacity: 0.4;
								}

								> .emoji {
									height: 1.25em;
									vertical-align: -0.25em;
									pointer-events: none;
									width: 100%;
									object-fit: contain;
								}
							}
						}

						> .random-step {
							position: absolute;
							top: 50%;
							transform: translateY(-50%);
							width: 22px;
							height: 28px;
							border-radius: 6px;
							border: solid 0.5px var(--MI_THEME-divider);
							background: var(--MI_THEME-popup);
							color: var(--MI_THEME-fg);
							display: flex;
							align-items: center;
							justify-content: center;
							font-size: 13px;
							opacity: 0;
							pointer-events: none;
							transition: opacity 150ms ease, transform 120ms ease;
							z-index: 2;
							box-shadow: 0 2px 6px color-mix(in srgb, black 14%, transparent);

							&.prev {
								left: 4px;
							}

							&.next {
								right: 4px;
							}
						}

						@media (hover: hover) {
							&:hover > .random-step.visible {
								opacity: 0.92;
								pointer-events: auto;
							}

							> .random-step:hover {
								transform: translateY(-50%) scale(1.06);
							}
						}
					}
				}
			}
		}
	}
}
</style>
