<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="rootEl" :class="$style.root" class="_popup _shadow" :style="{ zIndex }" @contextmenu.prevent="() => {}">
	<ol v-if="type === 'user'" ref="suggests" :class="$style.list">
		<li v-for="user in users" :key="user.id" tabindex="-1" :class="$style.item" @click="complete(type, user)" @keydown="onKeydown">
			<img :class="$style.avatar" :src="user.avatarUrl"/>
			<span :class="$style.userName">
				<MkUserName :key="user.id" :user="user"/>
			</span>
			<span>@{{ acct(user) }}</span>
		</li>
		<li key="__select_user__" tabindex="-1" :class="$style.item" @click="chooseUser()" @keydown="onKeydown">{{ i18n.ts.selectUser }}</li>
	</ol>
	<ol v-else-if="type === 'hashtag' && hashtags.length > 0" ref="suggests" :class="$style.list">
		<li v-for="hashtag in hashtags" :key="hashtag" tabindex="-1" :class="$style.item" @click="complete(type, hashtag)" @keydown="onKeydown">
			<span class="name">{{ hashtag }}</span>
		</li>
	</ol>
	<ol v-else-if="type === 'emoji' || type === 'emojiComplete' && emojis.length > 0" ref="suggests" :class="$style.list">
		<li v-for="{ emoji, highlight } in emojiItems" :key="emoji.emoji" :class="$style.item" tabindex="-1" @click="complete(type, emoji.emoji)" @keydown="onKeydown">
			<MkCustomEmoji v-if="'isCustomEmoji' in emoji && emoji.isCustomEmoji" :name="emoji.emoji" :class="$style.emoji" :fallbackToImage="true"/>
			<MkEmoji v-else :emoji="emoji.emoji" :class="$style.emoji"/>
			<span v-if="highlight" :class="$style.emojiName">{{ highlight[0] }}<b>{{ highlight[1] }}</b>{{ highlight[2] }}</span>
			<span v-else :class="$style.emojiName">{{ emoji.name }}</span>
			<span v-if="emoji.aliasOf" :class="$style.emojiAlias">({{ emoji.aliasOf }})</span>
		</li>
	</ol>
	<ol v-else-if="type === 'mfmTag' && mfmTags.length > 0" ref="suggests" :class="$style.list">
		<li v-for="tag in mfmTags" :key="tag" tabindex="-1" :class="$style.item" @click="complete(type, tag)" @keydown="onKeydown">
			<span>{{ tag }}</span>
		</li>
	</ol>
	<ol v-else-if="type === 'mfmParam' && mfmParams.length > 0" ref="suggests" :class="$style.list">
		<li v-for="param in mfmParams" :key="param" tabindex="-1" :class="$style.item" @click="completeMfmParam(param)" @keydown="onKeydown">
			<span>{{ param }}</span>
		</li>
	</ol>
</div>
</template>

<script lang="ts">
import { ref, useTemplateRef, computed, onUpdated, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { emojilist } from '@@/js/emojilist.js';
import { char2twemojiFilePath, char2fluentEmojiFilePath } from '@@/js/emoji-base.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import { MFM_TAGS, MFM_PARAMS } from '@@/js/const.js';
import type { EmojiDef } from '@/utility/search-emoji.js';
import { elementContains } from '@/utility/element-contains.js';
import { acct } from '@@/js/user.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { store } from '@/store.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { customEmojis, ensureCustomEmojisCatalog } from '@/custom-emojis.js';
import { getClassicEmojiListVersion } from '@/utility/emoji-warmup.js';
import { prefer } from '@/preferences.js';

export type CompleteInfo = {
	user: {
		payload: Misskey.entities.User;
		query: string | null;
	},
	hashtag: {
		payload: string;
		query: string;
	},
	emoji: {
		payload: string;
		query: string;
	},
	emojiComplete: {
		payload: string;
		query: string;
	},
	mfmTag: {
		payload: string;
		query: string;
	},
	mfmParam: {
		payload: string;
		query: {
			tag: string;
			params: string[];
		};
	},
};

const lib = emojilist.filter(x => x.category !== 'flags');
const libByChar = new Map(lib.map(x => [x.char, x]));

function getChar2Path() {
	return prefer.r.emojiStyle.value === 'twemoji' ? char2twemojiFilePath : char2fluentEmojiFilePath;
}

function searchRecentEmojis(recents: readonly string[]): EmojiDef[] {
	const customByName = new Map(customEmojis.value.map(x => [`:${x.name}:`, x]));
	const char2path = getChar2Path();
	const out: EmojiDef[] = [];
	for (const key of recents) {
		const custom = customByName.get(key);
		if (custom) {
			out.push({ emoji: `:${custom.name}:`, name: custom.name, isCustomEmoji: true });
			continue;
		}
		const uni = libByChar.get(key);
		if (uni) {
			out.push({ emoji: uni.char, name: uni.name, url: char2path(uni.char) });
		}
	}
	return out;
}

function searchExactUnicode(query: string | null, max = 30): EmojiDef[] {
	if (!query) return [];
	const lowerQ = query.toLowerCase();
	const char2path = getChar2Path();
	const matched = new Map<string, EmojiDef>();
	for (const uni of lib) {
		if (uni.name === lowerQ) {
			matched.set(uni.char, { emoji: uni.char, name: uni.name, url: char2path(uni.char) });
			if (matched.size >= max) return Array.from(matched.values());
		}
	}
	for (const index of Object.values(store.s.additionalUnicodeEmojiIndexes)) {
		for (const uni of lib) {
			if (matched.has(uni.char)) continue;
			const exactKw = index[uni.char]?.find(kw => kw.toLowerCase() === lowerQ);
			if (exactKw) {
				matched.set(uni.char, {
					emoji: uni.char,
					name: exactKw,
					aliasOf: uni.name,
					url: char2path(uni.char),
				});
				if (matched.size >= max) return Array.from(matched.values());
			}
		}
	}
	return Array.from(matched.values());
}

export default {
	emojilist,
};
</script>

<script lang="ts" setup generic="T extends keyof CompleteInfo">
type PropsType<T extends keyof CompleteInfo> = {
	type: T;
	q: CompleteInfo[T]['query'];
	textarea: HTMLElement;
	close: () => void;
	x: number;
	y: number;
};
const props = defineProps<PropsType<'user'> | PropsType<'hashtag'> | PropsType<'emoji'> | PropsType<'emojiComplete'> | PropsType<'mfmTag'> | PropsType<'mfmParam'>>();

const emit = defineEmits<{
	<T extends keyof CompleteInfo>(event: 'done', value: { type: T; value: CompleteInfo[T]['payload'] }): void;
	(event: 'closed'): void;
}>();

const suggests = ref<Element>();
const rootEl = useTemplateRef('rootEl');

const fetching = ref(true);
const users = ref<Misskey.entities.User[]>([]);
const hashtags = ref<string[]>([]);
const emojis = ref<EmojiDef[]>([]);
const emojiItems = computed(() => {
	const query = typeof props.q === 'string' && props.q.length > 0 ? props.q : null;
	return emojis.value.map((emoji) => {
		if (query == null) return { emoji, highlight: null as [string, string, string] | null };
		const index = emoji.name.indexOf(query);
		if (index === -1) return { emoji, highlight: null as [string, string, string] | null };
		return {
			emoji,
			highlight: [
				emoji.name.slice(0, index),
				emoji.name.slice(index, index + query.length),
				emoji.name.slice(index + query.length),
			] as [string, string, string],
		};
	});
});
const items = ref<Element[] | HTMLCollection>([]);
const mfmTags = ref<string[]>([]);
const mfmParams = ref<string[]>([]);
const select = ref(-1);
const zIndex = os.claimZIndex('high');
const REMOTE_SEARCH_DEBOUNCE_MS = 150;
let remoteSearchTimer: number | null = null;
let requestSeq = 0;
let isMounted = false;
let isUnmounted = false;

watch(() => props.type, (currentType) => {
	if (currentType === 'emoji' && customEmojis.value.length === 0) {
		void ensureCustomEmojisCatalog().catch(() => {});
	}
}, { immediate: true });

watch(customEmojis, () => {
	if (!isMounted || isUnmounted || props.type !== 'emoji') return;
	nextTick(() => {
		if (!isUnmounted && props.type === 'emoji') {
			exec();
		}
	});
});

function cancelPendingRemoteSearch() {
	if (remoteSearchTimer != null) {
		window.clearTimeout(remoteSearchTimer);
		remoteSearchTimer = null;
	}
	requestSeq++;
}

function completeMfmParam(param: string) {
	if (props.type !== 'mfmParam') throw new Error('Invalid type');
	complete('mfmParam', [...props.q.params.slice(0, -1), param].join(','));
}

function complete<T extends keyof CompleteInfo>(type: T, value: CompleteInfo[T]['payload']) {
	emit('done', { type, value });
	emit('closed');
	if (type === 'emoji' || type === 'emojiComplete') {
		let recents = store.s.recentlyUsedEmojis;
		recents = recents.filter((emoji) => emoji !== value);
		recents.unshift(value as string);
		store.set('recentlyUsedEmojis', recents.splice(0, 32));
	}
}

function setPosition() {
	if (!rootEl.value) return;
	if (props.x + rootEl.value.offsetWidth > window.innerWidth) {
		rootEl.value.style.left = (window.innerWidth - rootEl.value.offsetWidth) + 'px';
	} else {
		rootEl.value.style.left = `${props.x}px`;
	}
	if (props.y + rootEl.value.offsetHeight > window.innerHeight) {
		rootEl.value.style.top = (props.y - rootEl.value.offsetHeight) + 'px';
		rootEl.value.style.marginTop = '0';
	} else {
		rootEl.value.style.top = props.y + 'px';
		rootEl.value.style.marginTop = 'calc(1em + 8px)';
	}
}

function reconcileSelectionAfterAsyncUpdate(nextIndex: number) {
	const hadPopupFocus = Boolean(rootEl.value && elementContains(rootEl.value, window.document.activeElement));
	select.value = nextIndex;
	nextTick(() => {
		items.value = suggests.value?.children ?? [];
		applySelect();
		if (select.value === -1 && hadPopupFocus) {
			props.textarea.focus();
		}
	});
}

function exec() {
	cancelPendingRemoteSearch();
	select.value = -1;
	if (suggests.value) {
		for (const el of Array.from(items.value)) {
			el.removeAttribute('data-selected');
		}
	}
	if (props.type === 'user') {
		if (!props.q) {
			users.value = [];
			fetching.value = false;
			return;
		}

		const cacheKey = `autocomplete:user:${props.q}`;
		const cache = sessionStorage.getItem(cacheKey);

		if (cache) {
			users.value = JSON.parse(cache);
			fetching.value = false;
		} else {
			fetching.value = true;
			const seq = requestSeq;
			const query = props.q.toString();
			remoteSearchTimer = window.setTimeout(() => {
				remoteSearchTimer = null;
				const [username, host] = query.split('@');
				misskeyApi('users/search-by-username-and-host', {
					username: username,
					host: host,
					limit: 10,
					detail: false,
				}).then(searchedUsers => {
					sessionStorage.setItem(cacheKey, JSON.stringify(searchedUsers));
					if (seq !== requestSeq) return;
					const prevIdx = select.value;
					let nextIdx = -1;
					if (prevIdx === users.value.length) {
						nextIdx = searchedUsers.length;
					} else if (prevIdx >= 0 && prevIdx < users.value.length) {
						const selectedId = users.value[prevIdx]?.id;
						nextIdx = selectedId != null ? searchedUsers.findIndex(u => u.id === selectedId) : -1;
					}
					users.value = searchedUsers;
					fetching.value = false;
					reconcileSelectionAfterAsyncUpdate(nextIdx);
				}).catch(() => {
					if (seq !== requestSeq) return;
					fetching.value = false;
				});
			}, REMOTE_SEARCH_DEBOUNCE_MS);
		}
	} else if (props.type === 'hashtag') {
		if (!props.q || props.q === '') {
			hashtags.value = JSON.parse(miLocalStorage.getItem('hashtags') ?? '[]');
			fetching.value = false;
		} else {
			const cacheKey = `autocomplete:hashtag:${props.q}`;
			const cache = sessionStorage.getItem(cacheKey);
			if (cache) {
				const cachedHashtags = JSON.parse(cache);
				hashtags.value = cachedHashtags;
				fetching.value = false;
			} else {
				fetching.value = true;
				const seq = requestSeq;
				const query = props.q;
				remoteSearchTimer = window.setTimeout(() => {
					remoteSearchTimer = null;
					misskeyApi('hashtags/search', {
						query,
						limit: 30,
					}).then(searchedHashtags => {
						sessionStorage.setItem(cacheKey, JSON.stringify(searchedHashtags));
						if (seq !== requestSeq) return;
						const prevIdx = select.value;
						const selectedTag = prevIdx >= 0 && prevIdx < hashtags.value.length ? hashtags.value[prevIdx] : undefined;
						const nextIdx = selectedTag != null ? searchedHashtags.indexOf(selectedTag) : -1;
						hashtags.value = searchedHashtags;
						fetching.value = false;
						reconcileSelectionAfterAsyncUpdate(nextIdx);
					}).catch(() => {
						if (seq !== requestSeq) return;
						fetching.value = false;
					});
				}, REMOTE_SEARCH_DEBOUNCE_MS);
			}
		}
	} else if (props.type === 'emoji') {
		if (!props.q || props.q === '') {
			emojis.value = searchRecentEmojis(store.s.recentlyUsedEmojis);
			return;
		}
		const rawQ = props.q;
		const lowerQ = rawQ.toLowerCase();
		const seq = requestSeq;
		const currentCustom = customEmojis.value;
		const additionalUnicodeIndexes = Object.values(store.s.additionalUnicodeEmojiIndexes);
		const char2path = getChar2Path();
		void getSharedOffthreadComputeClient().searchEmojis({
			query: rawQ,
			max: 30,
			customVersion: getClassicEmojiListVersion(currentCustom),
			customEmojis: currentCustom,
			unicodeBase: emojilist,
			additionalUnicodeIndexes,
		}).then((res) => {
			if (isUnmounted || !res || seq !== requestSeq) return;
			const computeEmojiMatchTier = (name: string, aliasOf: string | undefined): number => {
				const lowerName = name.toLowerCase();
				if (lowerName === lowerQ) return aliasOf ? 1 : 0;
				if (lowerName.startsWith(lowerQ)) return aliasOf ? 3 : 2;
				if (lowerName.includes(lowerQ)) return 4;
				return 5;
			};
			const ranked: Array<{ def: EmojiDef; tier: number; order: number }> = [];
			const seen = new Set<string>();
			let order = 0;
			let customCount = 0;
			for (const idx of res.customIndices) {
				const custom = currentCustom[idx];
				if (!custom) continue;
				const key = `:${custom.name}:`;
				if (seen.has(key)) continue;
				seen.add(key);
				let bestTier = computeEmojiMatchTier(custom.name, undefined);
				let matchedAlias: string | undefined;
				if (custom.aliases) {
					for (const alias of custom.aliases) {
						const aliasTier = computeEmojiMatchTier(alias, custom.name);
						if (aliasTier < bestTier) {
							bestTier = aliasTier;
							matchedAlias = alias;
						}
					}
				}
				const name = matchedAlias ?? custom.name;
				const aliasOf = matchedAlias ? custom.name : undefined;
				ranked.push({
					def: {
						emoji: key,
						name,
						aliasOf,
						isCustomEmoji: true,
					},
					tier: bestTier,
					order: order++,
				});
				if (++customCount >= 30) break;
			}
			let unicodeCount = 0;
			for (const idx of res.unicodeIndices) {
				const uni = emojilist[idx];
				if (!uni || uni.category === 'flags' || seen.has(uni.char)) continue;
				seen.add(uni.char);
				let bestTier = computeEmojiMatchTier(uni.name, undefined);
				let matchedKeyword: string | undefined;
				for (const index of additionalUnicodeIndexes) {
					const kws = index[uni.char];
					if (!kws) continue;
					for (const kw of kws) {
						const kwTier = computeEmojiMatchTier(kw, uni.name);
						if (kwTier < bestTier) {
							bestTier = kwTier;
							matchedKeyword = kw;
						}
					}
				}
				const name = matchedKeyword ?? uni.name;
				const aliasOf = matchedKeyword ? uni.name : undefined;
				ranked.push({
					def: {
						emoji: uni.char,
						name,
						aliasOf,
						url: char2path(uni.char),
					},
					tier: bestTier,
					order: order++,
				});
				if (++unicodeCount >= 30) break;
			}
			ranked.sort((a, b) => a.tier - b.tier || a.order - b.order);
			const next = ranked.slice(0, 30).map(entry => entry.def);
			const prevIdx = select.value;
			const selectedKey = prevIdx >= 0 && prevIdx < emojis.value.length ? emojis.value[prevIdx]?.emoji : undefined;
			const nextIdx = selectedKey != null ? next.findIndex(e => e.emoji === selectedKey) : -1;
			emojis.value = next;
			reconcileSelectionAfterAsyncUpdate(nextIdx);
		});
	} else if (props.type === 'emojiComplete') {
		emojis.value = searchExactUnicode(props.q);
	} else if (props.type === 'mfmTag') {
		if (!props.q || props.q === '') {
			mfmTags.value = MFM_TAGS;
			return;
		}

		mfmTags.value = MFM_TAGS.filter(tag => tag.startsWith(props.q ?? ''));
	} else if (props.type === 'mfmParam') {
		if (props.q.params.at(-1) === '') {
			mfmParams.value = MFM_PARAMS[props.q.tag] ?? [];
			return;
		}

		mfmParams.value = (MFM_PARAMS[props.q.tag] ?? []).filter(param => param.startsWith(props.q.params.at(-1) ?? ''));
	}
}

function onMousedown(event: MouseEvent) {
	if (!elementContains(rootEl.value, event.target as Element) && (rootEl.value !== event.target)) props.close();
}

function onKeydown(event: KeyboardEvent) {
	const cancel = () => {
		event.preventDefault();
		event.stopPropagation();
	};

	switch (event.key) {
		case 'Enter':
			if (select.value !== -1 && items.value[select.value]) {
				cancel();
				(items.value[select.value] as HTMLElement).click();
			} else {
				props.close();
			}
			break;

		case 'Escape':
			cancel();
			props.close();
			break;

		case 'ArrowUp':
			if (select.value !== -1) {
				cancel();
				selectPrev();
			} else {
				props.close();
			}
			break;

		case 'ArrowDown':
			cancel();
			selectNext();
			break;

		case 'Tab':
			if (event.shiftKey) {
				if (select.value !== -1) {
					cancel();
					selectPrev();
				} else {
					props.close();
				}
			} else {
				cancel();
				selectNext();
			}
			break;

		default:
			event.stopPropagation();
			props.textarea.focus();
	}
}

function selectNext() {
	if (++select.value >= items.value.length) select.value = 0;
	if (items.value.length === 0) select.value = -1;
	applySelect();
}

function selectPrev() {
	if (--select.value < 0) select.value = items.value.length - 1;
	applySelect();
}

function applySelect() {
	for (const el of Array.from(items.value)) {
		el.removeAttribute('data-selected');
	}

	if (select.value !== -1 && items.value[select.value]) {
		items.value[select.value].setAttribute('data-selected', 'true');
		(items.value[select.value] as HTMLElement).focus();
	}
}

function chooseUser() {
	props.close();
	os.selectUser({ includeSelf: true }).then(user => {
		complete('user', user);
		props.textarea.focus();
	});
}

onUpdated(() => {
	setPosition();
	items.value = suggests.value?.children ?? [];
});

onMounted(() => {
	isMounted = true;
	setPosition();

	props.textarea.addEventListener('keydown', onKeydown);

	window.document.body.addEventListener('mousedown', onMousedown);

	nextTick(() => {
		exec();

		watch(() => props.q, () => {
			nextTick(() => {
				exec();
			});
		});
	});
});

onBeforeUnmount(() => {
	isUnmounted = true;
	cancelPendingRemoteSearch();
	props.textarea.removeEventListener('keydown', onKeydown);

	window.document.body.removeEventListener('mousedown', onMousedown);
});
</script>

<style lang="scss" module>
.root {
	position: fixed;
	max-width: 100%;
	margin-top: calc(1em + 8px);
	overflow: clip;
	transition: top 0.1s ease, left 0.1s ease;
}

.list {
	display: block;
	margin: 0;
	padding: 4px 0;
	max-height: 190px;
	max-width: 500px;
	overflow: auto;
	list-style: none;
}

.item {
	display: flex;
	align-items: center;
	padding: 4px 12px;
	white-space: nowrap;
	overflow: clip;
	font-size: 0.9em;
	cursor: default;
	user-select: none;
	overflow: hidden;
	text-overflow: ellipsis;

	&:hover {
		background: light-dark(rgba(0, 0, 0, 0.05), rgba(255, 255, 255, 0.05));
	}

	&[data-selected='true'] {
		background: var(--MI_THEME-accent);
		color: #fff !important;
	}

	&:active {
		background: hsl(from var(--MI_THEME-accent) h s calc(l - 10));
		color: #fff !important;
	}
}

.avatar {
	min-width: 28px;
	min-height: 28px;
	max-width: 28px;
	max-height: 28px;
	margin: 0 8px 0 0;
	border-radius: 100%;
	object-fit: cover;
}

.userName {
	margin: 0 8px 0 0;
}

.emoji {
	flex-shrink: 0 !important;
	display: flex !important;
	margin: 0 4px 0 0 !important;
	height: 24px !important;
	width: 24px !important;
	justify-content: center !important;
	align-items: center !important;
	font-size: 20px !important;
	pointer-events: none !important;
}

.emojiImg {
	height: 24px;
	width: 24px;
	object-fit: scale-down;
}

.emojiName {
	flex-shrink: 1;
}

.emojiAlias {
	flex-shrink: 9999999;
	margin: 0 0 0 8px;
}
</style>
