<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<template v-if="player.url && playerEnabled">
	<div
		:class="$style.player"
		:style="player.width ? `padding: ${(player.height || 0) / player.width * 100}% 0 0` : `padding: ${(player.height || 0)}px 0 0`"
	>
		<iframe
			v-if="player.url.startsWith('http://') || player.url.startsWith('https://')"
			sandbox="allow-popups allow-popups-to-escape-sandbox allow-scripts allow-storage-access-by-user-activation allow-same-origin"
			referrerpolicy="strict-origin-when-cross-origin"
			scrolling="no"
			:allow="player.allow == null ? 'autoplay;encrypted-media;fullscreen' : player.allow.filter(x => ['autoplay', 'clipboard-write', 'fullscreen', 'encrypted-media', 'picture-in-picture', 'web-share'].includes(x)).join(';')"
			:class="$style.playerIframe"
			:src="transformPlayerUrl(player.url)"
			:style="{ border: 0 }"
		></iframe>
		<span v-else>invalid url</span>
	</div>
	<div :class="$style.action">
		<MkButton :small="true" inline @click.stop="playerEnabled = false">
			<i class="ti ti-x"></i> {{ i18n.ts.disablePlayer }}
		</MkButton>
	</div>
</template>
<template v-else-if="tweetId && tweetExpanded">
	<div ref="twitter">
		<iframe
			ref="tweet"
			allow="fullscreen;web-share"
			sandbox="allow-popups allow-popups-to-escape-sandbox allow-scripts allow-same-origin"
			referrerpolicy="strict-origin-when-cross-origin"
			scrolling="no"
			:style="{ position: 'relative', width: '100%', height: `${tweetHeight}px`, border: 0 }"
			:src="`https://platform.twitter.com/embed/index.html?embedId=${embedId}&amp;hideCard=false&amp;hideThread=false&amp;lang=en&amp;theme=${store.s.darkMode ? 'dark' : 'light'}&amp;id=${tweetId}`"
		></iframe>
	</div>
	<div :class="$style.action">
		<MkButton :small="true" inline @click.stop="setTweetExpanded(false)">
			<i class="ti ti-x"></i> {{ i18n.ts.close }}
		</MkButton>
	</div>
</template>
<template v-else-if="apNote && apExpanded">
	<MkNoteSimple :note="apNote" :class="$style.linkNote"/>
	<div :class="$style.action">
		<MkButton :small="true" inline @click.stop="apExpanded = false">
			<i class="ti ti-x"></i> {{ i18n.ts.close }}
		</MkButton>
	</div>
</template>
<div v-else>
	<component :is="self ? 'MkA' : 'a'" :class="[$style.link, { [$style.compact]: compact }]" :[attr]="maybeRelativeUrl" rel="nofollow noopener" :target="target" :title="url">
		<div v-if="summalyResult?.thumbnail && !summalyResult?.sensitive" :class="$style.thumbnail" :style="thumbnailStyle">
		</div>
		<article :class="$style.body">
			<header :class="$style.header">
				<h1 v-if="unknownUrl" :class="$style.title">{{ url }}</h1>
				<h1 v-else-if="fetching" :class="$style.title"><MkEllipsis/></h1>
				<h1 v-else :class="$style.title" :title="summalyResult?.title ?? undefined">{{ summalyResult?.title ?? null }}</h1>
			</header>
			<p v-if="unknownUrl" :class="$style.text">{{ i18n.ts.failedToPreviewUrl }}</p>
			<p v-else-if="fetching" :class="$style.text"><MkEllipsis/></p>
			<p v-else-if="summalyResult?.description" :class="$style.text" :title="summalyResult.description">{{ summalyResult.description.length > 85 ? summalyResult.description.slice(0, 85) + '…' : summalyResult.description }}</p>
			<footer :class="$style.footer">
				<img v-if="summalyResult?.icon && isPanelActive" :class="$style.siteIcon" :src="summalyResult.icon" loading="lazy" decoding="async"/>
				<p v-if="unknownUrl" :class="$style.siteName">{{ requestUrl?.host ?? props.url }}</p>
				<p v-else-if="fetching" :class="$style.siteName"><MkEllipsis/></p>
				<p v-else :class="$style.siteName" :title="summalyResult?.sitename ?? requestUrl?.host ?? props.url">{{ summalyResult?.sitename ?? requestUrl?.host ?? props.url }}</p>
			</footer>
		</article>
	</component>
	<template v-if="showActions">
		<div v-if="tweetId" :class="$style.action">
			<MkButton :small="true" inline @click.stop="setTweetExpanded(true)">
				<i class="ti ti-brand-x"></i> {{ i18n.ts.expandTweet }}
			</MkButton>
		</div>
		<div v-if="!playerEnabled && player.url" :class="$style.action">
			<MkButton :small="true" inline @click.stop="playerEnabled = true">
				<i class="ti ti-player-play"></i> {{ i18n.ts.enablePlayer }}
			</MkButton>
			<MkButton v-if="!isMobile" :small="true" inline @click.stop="openPlayer()">
				<i class="ti ti-picture-in-picture"></i> {{ i18n.ts.openInWindow }}
			</MkButton>
		</div>
		<div v-else-if="!apExpanded && canExpandApNote" :class="$style.action">
			<MkButton :small="true" inline :wait="apFetching" @click.stop="expandApNote()">
				<i class="ti ti-world-x"></i> {{ i18n.ts.expandTweet }}
			</MkButton>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, inject, onActivated, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { url as local } from '@@/js/config.js';
import { versatileLang } from '@@/js/intl-const.js';
import { maybeMakeRelative, tryParseUrl } from '@@/js/url.js';
import { fetchWithTimeout, isTransientProxyStatus } from '@@/js/network.js';
import MkNoteSimple from './MkNoteSimple.vue';
import type { SummalyResult } from '@misskey-dev/summaly';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { DI } from '@/di.js';
import { deviceKind } from '@/utility/device-kind.js';
import MkButton from '@/components/MkButton.vue';
import { transformPlayerUrl } from '@/utility/url-preview.js';
import { fetchUrlPreviewCached } from '@/utility/url-preview-cache.js';
import { store } from '@/store.js';
import { prefer } from '@/preferences.js';
import { $i } from '@/i.js';

const EMPTY_PLAYER: NonNullable<SummalyResult['player']> = { url: null, width: null, height: null, allow: [] };

const props = withDefaults(defineProps<{
	url: string;
	detail?: boolean;
	compact?: boolean;
	showActions?: boolean;
}>(), {
	detail: false,
	compact: false,
	showActions: true,
});

const panelVisible = inject(DI.timelinePanelVisible, null);
const isPanelActive = computed(() => panelVisible == null || panelVisible.value);

const MOBILE_THRESHOLD = 500;
const isMobile = ref(deviceKind === 'smartphone' || window.innerWidth <= MOBILE_THRESHOLD);

const maybeRelativeUrl = maybeMakeRelative(props.url, local);
const self = maybeRelativeUrl !== '' && maybeRelativeUrl !== props.url;
const attr = self ? 'to' : 'href';
const target = self ? null : '_blank';
const fetching = ref(true);
const summalyResult = shallowRef<SummalyResult | null>(null);
const thumbnailStyle = computed(() => {
	const thumb = summalyResult.value?.thumbnail;
	if (!thumb || prefer.s.dataSaver.urlPreviewThumbnail || (panelVisible != null && !panelVisible.value)) {
		return '';
	}
	return { backgroundImage: `url('${thumb}')` };
});
const player = computed(() => summalyResult.value?.player ?? EMPTY_PLAYER);
const playerEnabled = ref(false); // 初期値はsummaly取り終わったあとに設定
const tweetId = ref<string | null>(null);
const tweetExpanded = ref(false); // 初期値はsummaly取り終わったあとに設定
let tweetExpandedByUser = false;
const embedId = `embed${Math.random().toString().replace(/\D/, '')}`;
const tweetHeight = ref(150);
const unknownUrl = ref(false);
const apExpanded = ref(false);
const apNote = ref<Misskey.entities.Note | null>(null);
const apFetching = ref(false);
let isDeactivated = false;

onActivated(() => {
	isDeactivated = false;
});

onDeactivated(() => {
	isDeactivated = true;
	playerEnabled.value = false;
});

const parsedRequestUrl = tryParseUrl(props.url, window.location.href);
const requestUrl = parsedRequestUrl && ['http:', 'https:'].includes(parsedRequestUrl.protocol) ? parsedRequestUrl : null;
if (requestUrl == null) {
	unknownUrl.value = true;
	fetching.value = false;
} else {
	if (requestUrl.hostname === 'twitter.com' || requestUrl.hostname === 'mobile.twitter.com' || requestUrl.hostname === 'x.com' || requestUrl.hostname === 'mobile.x.com') {
		const m = requestUrl.pathname.match(/^\/.+\/status(?:es)?\/(\d+)/);
		if (m) tweetId.value = m[1];
	}

	if (requestUrl.hostname === 'music.youtube.com' && requestUrl.pathname.match('^/(?:watch|channel)')) {
		requestUrl.hostname = 'www.youtube.com';
	}

	requestUrl.hash = '';
}

const cacheKey = requestUrl ? `${requestUrl.href}\0${versatileLang}` : '';

let fetchStarted = false;

function startFetch() {
	if (fetchStarted || requestUrl == null) return;
	fetchStarted = true;
	fetchUrlPreviewCached(cacheKey, () => fetchWithTimeout(
		`/url?url=${encodeURIComponent(requestUrl.href)}&lang=${versatileLang}`,
		{ priority: 'low' },
		12_000,
		(input, init) => window.fetch(input, init),
	).then(res => {
		if (!res.ok) {
			if (_DEV_) {
				console.warn(`[HTTP${res.status}] Failed to fetch url preview`);
			}
			if (isTransientProxyStatus(res.status)) {
				throw new Error(`Transient URL preview proxy status ${res.status}`);
			}
			return null;
		}

		return res.json();
	}))
		.catch(err => {
			if (_DEV_) {
				console.warn('Failed to fetch url preview', err);
			}
			return null;
		})
		.then((info: SummalyResult | null) => {
			if (!info || info.url == null) {
				fetching.value = false;
				unknownUrl.value = true;
				autoExpandTweet();
				return;
			}

			fetching.value = false;
			unknownUrl.value = false;

			summalyResult.value = info;

			if (!info.sensitive) {
				autoExpandTweet();
				if (!isDeactivated) {
					playerEnabled.value = (props.showActions && prefer.s.expandUrlPreviewAutomatically);
				}
			}
		});
}

watch(
	() => panelVisible == null || panelVisible.value,
	(visible) => {
		if (visible && !fetchStarted) {
			startFetch();
		}
	},
	{ immediate: true },
);

const canExpandApNote = computed(() => {
	const apUrl = summalyResult.value?.activityPub;
	if ($i == null || apUrl == null || requestUrl == null) return false;
	return tryParseUrl(apUrl)?.host === requestUrl.host;
});

async function expandApNote() {
	const apUrl = summalyResult.value?.activityPub;
	if (apNote.value == null) {
		if (apFetching.value || apUrl == null) return;
		apFetching.value = true;
		const res = await misskeyApi('ap/show', { uri: apUrl }).catch(() => null);
		apFetching.value = false;
		if (res?.type !== 'Note') {
			os.alert({
				type: 'error',
				text: i18n.ts.somethingHappened,
			});
			return;
		}
		apNote.value = res.object;
	}
	apExpanded.value = true;
}

function setTweetExpanded(expanded: boolean) {
	tweetExpandedByUser = true;
	tweetExpanded.value = expanded;
}

function autoExpandTweet() {
	if (props.detail && !tweetExpandedByUser) tweetExpanded.value = true;
}

function adjustTweetHeight(message: MessageEvent) {
	if (message.origin !== 'https://platform.twitter.com') return;
	const embed = message.data?.['twttr.embed'];
	if (embed?.method !== 'twttr.private.resize') return;
	if (embed?.id !== embedId) return;
	const height = embed?.params[0]?.height;
	if (height) tweetHeight.value = height;
}

function openPlayer(): void {
	if (!summalyResult.value) return;

	const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkYouTubePlayer.vue')), {
		urlOrSummalyResult: summalyResult.value,
	}, {
		closed: () => {
			dispose();
		},
	});
}

window.addEventListener('message', adjustTweetHeight);

onUnmounted(() => {
	window.removeEventListener('message', adjustTweetHeight);
});
</script>

<style lang="scss" module>
.player {
	position: relative;
	width: 100%;
}

.disablePlayer {
	position: absolute;
	top: -1.5em;
	right: 0;
	font-size: 1em;
	width: 1.5em;
	height: 1.5em;
	padding: 0;
	margin: 0;
	color: var(--MI_THEME-fg);
	background: rgba(128, 128, 128, 0.2);
	opacity: 0.7;

	&:hover {
		opacity: 0.9;
	}
}

.playerIframe {
	height: 100%;
	left: 0;
	position: absolute;
	top: 0;
	width: 100%;
}

.linkNote {
	margin-top: 5px;
	padding: 16px;
	border: solid 1px var(--MI_THEME-renote);
	border-radius: var(--MI-radius-sm, 8px);
	overflow: clip;
}

.link {
	position: relative;
	display: block;
	font-size: 14px;
	box-shadow: 0 0 0 1px var(--MI_THEME-divider);
	border-radius: 8px;
	overflow: clip;
	text-align: left;

	&:hover {
		text-decoration: none;
		border-color: rgba(0, 0, 0, 0.2);

		> .body > .header > .title {
			text-decoration: underline;
		}
	}

	&.compact {
		> .body {
			min-height: 88px;

			> .header .title, .text, .footer {
				overflow: hidden;
				white-space: nowrap;
				text-overflow: ellipsis;
			}
		}
	}
}

.thumbnail {
	position: absolute;
	width: 100px;
	height: 100%;
	background-position: center;
	background-size: cover;
	background-color: var(--MI_THEME-bg);
	display: flex;
	justify-content: center;
	align-items: center;

	& + .body {
		left: 100px;
		width: calc(100% - 100px);
	}
}

.body {
	position: relative;
	box-sizing: border-box;
	padding: 16px;
}

.header {
	margin-bottom: 8px;
}

.title {
	margin: 0;
	font-size: 1em;
}

.text {
	margin: 0;
	font-size: 0.8em;
}

.footer {
	margin-top: 8px;
	height: 16px;
}

.siteIcon {
	display: inline-block;
	width: 16px;
	height: 16px;
	margin-right: 4px;
	vertical-align: top;
}

.siteName {
	display: inline-block;
	margin: 0;
	font-size: 0.8em;
	line-height: 16px;
	vertical-align: top;
}

.action {
	display: flex;
	gap: 6px;
	flex-wrap: wrap;
	margin-top: 6px;
}

@container (max-width: 400px) {
	.link {
		font-size: 12px;
	}

	.thumbnail {
		height: 80px;
	}

	.body {
		padding: 12px;
	}
}

@container (max-width: 350px) {
	.link {
		font-size: 10px;

		&.compact {
			> .thumbnail {
				position: absolute;
				width: 56px;
				height: 100%;
			}

			> .body {
				left: 56px;
				width: calc(100% - 56px);
				min-height: 56px;
				padding: 4px;

				> .header {
					margin-bottom: 2px;
				}

				> .footer {
					margin-top: 2px;
				}
			}
		}
	}

	.thumbnail {
		height: 70px;
	}

	.body {
		padding: 8px;
	}

	.header {
		margin-bottom: 4px;
	}

	.footer {
		margin-top: 4px;
	}

	.siteIcon {
		width: 12px;
		height: 12px;
	}
}
</style>
