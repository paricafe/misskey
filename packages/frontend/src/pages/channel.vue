<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :actions="headerActions" :tabs="headerTabs" :swipable="true">
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<MkError v-if="error && channel == null" @retry="fetchChannel()"/>
		<div v-else-if="channel && tab === 'overview'" class="_gaps">
			<div class="_panel" :class="$style.bannerContainer">
				<XChannelFollowButton :channel="channel" :full="true" :class="$style.subscribe"/>
				<div :style="{ backgroundImage: channel.bannerUrl ? `url(${channel.bannerUrl})` : undefined }" :class="$style.banner">
					<div :class="$style.bannerStatus">
						<div><i class="ti ti-users ti-fw"></i><I18n :src="i18n.ts._channel.usersCount" tag="span" style="margin-left: 4px;"><template #n><b>{{ channel.usersCount }}</b></template></I18n></div>
						<div><i class="ti ti-pencil ti-fw"></i><I18n :src="i18n.ts._channel.notesCount" tag="span" style="margin-left: 4px;"><template #n><b>{{ channel.notesCount }}</b></template></I18n></div>
						<div v-if="$i != null && channel != null && $i.id === channel.userId" style="color: var(--MI_THEME-warn)"><i class="ti ti-user-star ti-fw"></i><span style="margin-left: 4px;">{{ i18n.ts.youAreAdmin }}</span></div>
					</div>
					<div v-if="channel.isSensitive" :class="$style.sensitiveIndicator">{{ i18n.ts.sensitive }}</div>
					<div :class="$style.bannerFade"></div>
				</div>
				<div v-if="channel.federationEnabled && channel.federatedAddress" :class="$style.federationBar">
					<img v-if="channel.avatarUrl" :src="channel.avatarUrl" :class="$style.federationAvatar"/>
					<span :class="$style.federationBadge">
						<i class="ti ti-world"></i> {{ i18n.ts._channel.federatedBadge }}
					</span>
					<code :class="$style.federationAddress" style="cursor: pointer;" @click="copyFederatedAddress()">{{ channel.federatedAddress }}</code>
					<MkButton small rounded @click="copyFederatedAddress()">
						<i class="ti ti-copy"></i> {{ i18n.ts.copy }}
					</MkButton>
				</div>
				<div v-if="channel.description" :class="$style.description">
					<Mfm :text="channel.description" :isNote="false"/>
				</div>
			</div>

			<MkFoldableSection>
				<template #header><i class="ti ti-pin ti-fw" style="margin-right: 0.5em;"></i>{{ i18n.ts.pinnedNotes }}</template>
				<div v-if="channel.pinnedNotes && channel.pinnedNotes.length > 0" class="_gaps">
					<MkNote v-for="note in channel.pinnedNotes" :key="note.id" class="_panel" :note="note"/>
				</div>
			</MkFoldableSection>
		</div>
		<div v-else-if="channel && tab === 'timeline'" class="_gaps">
			<MkInfo v-if="channel.isArchived" warn>{{ i18n.ts.thisChannelArchived }}</MkInfo>

			<MkPostForm v-if="$i && prefer.r.showFixedPostFormInChannel.value" :channel="channel" class="post-form _panel" fixed :autofocus="deviceKind === 'desktop'"/>

			<MkStreamingNotesTimeline :key="channelId" src="channel" :channel="channelId"/>
		</div>
		<div v-else-if="tab === 'featured'">
			<MkNotesTimeline :paginator="featuredPaginator"/>
		</div>
		<div v-else-if="tab === 'search'">
			<div v-if="notesSearchAvailable" class="_gaps">
				<div>
					<MkInput v-model="searchQuery" @enter="search()">
						<template #prefix><i class="ti ti-search"></i></template>
					</MkInput>
					<MkButton primary rounded style="margin-top: 8px;" @click="search()">{{ i18n.ts.search }}</MkButton>
				</div>
				<MkNotesTimeline v-if="searchPaginator" :key="searchKey" :paginator="searchPaginator"/>
			</div>
			<div v-else>
				<MkInfo warn>{{ i18n.ts.notesSearchNotAvailable }}</MkInfo>
			</div>
		</div>
	</div>
	<template #footer>
		<div :class="$style.footer">
			<div class="_spacer" style="--MI_SPACER-w: 700px; --MI_SPACER-min: 16px; --MI_SPACER-max: 16px;">
				<div class="_buttonsCenter">
					<MkButton inline rounded primary gradate @click="openPostForm()"><i class="ti ti-pencil"></i> {{ i18n.ts.postToTheChannel }}</MkButton>
				</div>
			</div>
		</div>
	</template>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, watch, ref, markRaw, onActivated, onBeforeUnmount, onDeactivated, shallowRef } from 'vue';
import * as Misskey from 'misskey-js';
import { url } from '@@/js/config.js';
import { useInterval } from '@@/js/use-interval.js';
import type { PageHeaderItem } from '@/types/page-header.js';
import MkPostForm from '@/components/MkPostForm.vue';
import MkStreamingNotesTimeline from '@/components/MkStreamingNotesTimeline.vue';
import XChannelFollowButton from '@/components/MkChannelFollowButton.vue';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { $i, iAmModerator } from '@/i.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { deviceKind } from '@/utility/device-kind.js';
import MkNotesTimeline from '@/components/MkNotesTimeline.vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import { prefer } from '@/preferences.js';
import MkNote from '@/components/MkNote.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkFoldableSection from '@/components/MkFoldableSection.vue';
import { isSupportShare } from '@/utility/navigator.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { notesSearchAvailable } from '@/utility/check-permissions.js';
import { miLocalStorage } from '@/local-storage.js';
import { useRouter } from '@/router.js';
import { Paginator } from '@/utility/paginator.js';

const router = useRouter();

const props = defineProps<{
	channelId: string;
}>();

const tab = ref('overview');

const channel = ref<Misskey.entities.Channel | null>(null);
const error = ref<any>(null);
const searchQuery = ref('');
const searchPaginator = shallowRef();
let searchSeq = 0;
const searchKey = ref('');
const featuredPaginator = markRaw(new Paginator('notes/featured', {
	limit: 10,
	useShallowRef: true,
	computedParams: computed(() => ({
		channelId: props.channelId,
	})),
}));

useInterval(() => {
	if (channel.value == null) return;
	miLocalStorage.setItemAsJson(`channelLastReadedAt:${channel.value.id}`, Date.now());
}, 3000, {
	immediate: true,
	afterMounted: true,
});

let fetchChannelToken = 0;
let fetchChannelPending = false;
let refetchChannelOnActivate = false;
let wasDeactivated = false;

function isDefinitiveChannelError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const candidate = err as {
		code?: unknown;
		kind?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		info?: { code?: unknown; kind?: unknown; httpStatusCode?: unknown };
	};
	const code = typeof candidate.code === 'string'
		? candidate.code
		: typeof candidate.info?.code === 'string'
			? candidate.info.code
			: null;
	const kind = typeof candidate.kind === 'string'
		? candidate.kind
		: typeof candidate.info?.kind === 'string'
			? candidate.info.kind
			: null;
	const status = candidate.httpStatusCode ?? candidate.statusCode ?? candidate.status ?? candidate.info?.httpStatusCode;
	if (kind === 'permission' || status === 404 || status === 401 || status === 403) return true;
	return code === 'NO_SUCH_CHANNEL'
		|| code === 'ACCESS_DENIED'
		|| code === 'PERMISSION_DENIED'
		|| code === 'AUTHENTICATION_FAILED'
		|| code === 'CREDENTIAL_REQUIRED'
		|| code === 'YOUR_ACCOUNT_SUSPENDED'
		|| code === 'YOUR_ACCOUNT_DELETED'
		|| code === 'USER_IS_DELETED';
}

function fetchChannel(options?: { background?: boolean }): void {
	const background = Boolean(options?.background);
	const token = ++fetchChannelToken;
	fetchChannelPending = true;
	refetchChannelOnActivate = false;
	if (!background) {
		error.value = null;
		if (channel.value?.id !== props.channelId) {
			channel.value = null;
		}
	}

	void misskeyApi('channels/show', {
		channelId: props.channelId,
	}).then(_channel => {
		if (token !== fetchChannelToken) return;
		fetchChannelPending = false;
		error.value = null;

		if (!background && _channel.isFollowing) {
			tab.value = 'timeline';
		}

		if (_channel.isFollowing && _channel.lastNotedAt) {
			const lastReadedAt: number = miLocalStorage.getItemAsJson(`channelLastReadedAt:${_channel.id}`) ?? 0;
			const lastNotedAt = Date.parse(_channel.lastNotedAt);

			if (lastNotedAt > lastReadedAt) {
				miLocalStorage.setItemAsJson(`channelLastReadedAt:${_channel.id}`, lastNotedAt);
			}
		}

		channel.value = _channel;
	}).catch((err) => {
		if (token !== fetchChannelToken) return;
		fetchChannelPending = false;
		if (isDefinitiveChannelError(err)) {
			channel.value = null;
			error.value = err;
			return;
		}
		if (channel.value == null) {
			error.value = err;
		}
	});
}

watch(() => props.channelId, () => {
	fetchChannel();
}, { immediate: true });

onActivated(() => {
	const returningFromCache = wasDeactivated;
	wasDeactivated = false;
	if (refetchChannelOnActivate) {
		refetchChannelOnActivate = false;
		fetchChannel({ background: channel.value != null });
	} else if (returningFromCache) {
		fetchChannel({ background: channel.value != null });
	}
});

onDeactivated(() => {
	wasDeactivated = true;
	if (fetchChannelPending) {
		fetchChannelPending = false;
		refetchChannelOnActivate = true;
	}
	fetchChannelToken++;
});

onBeforeUnmount(() => {
	fetchChannelPending = false;
	refetchChannelOnActivate = false;
	fetchChannelToken++;
});

function edit() {
	router.push('/channels/:channelId/edit', {
		params: {
			channelId: props.channelId,
		},
	});
}

function copyFederatedAddress() {
	if (!channel.value?.federatedAddress) return;
	copyToClipboard(channel.value.federatedAddress);
	os.success();
}

function openPostForm() {
	os.post({
		channel: channel.value,
	});
}

async function mute() {
	if (!channel.value) return;
	const _channel = channel.value;

	const { canceled, result: period } = await os.select({
		title: i18n.ts.mutePeriod,
		items: [{
			value: 'indefinitely', label: i18n.ts.indefinitely,
		}, {
			value: 'tenMinutes', label: i18n.ts.tenMinutes,
		}, {
			value: 'oneHour', label: i18n.ts.oneHour,
		}, {
			value: 'oneDay', label: i18n.ts.oneDay,
		}, {
			value: 'oneWeek', label: i18n.ts.oneWeek,
		}],
		default: 'indefinitely',
	});
	if (canceled) return;

	const expiresAt = period === 'indefinitely' ? null
		: period === 'tenMinutes' ? Date.now() + (1000 * 60 * 10)
		: period === 'oneHour' ? Date.now() + (1000 * 60 * 60)
		: period === 'oneDay' ? Date.now() + (1000 * 60 * 60 * 24)
		: period === 'oneWeek' ? Date.now() + (1000 * 60 * 60 * 24 * 7)
		: null;

	os.apiWithDialog('channels/mute/create', {
		channelId: _channel.id,
		expiresAt,
	}).then(() => {
		_channel.isMuting = true;
	});
}

async function unmute() {
	if (!channel.value) return;
	const _channel = channel.value;

	os.apiWithDialog('channels/mute/delete', {
		channelId: _channel.id,
	}).then(() => {
		_channel.isMuting = false;
	});
}

async function search() {
	if (!channel.value) return;

	const query = searchQuery.value.toString().trim();

	if (query == null) return;

	searchPaginator.value = markRaw(new Paginator('notes/search', {
		limit: 10,
		useShallowRef: true,
		params: {
			query: query,
			channelId: channel.value.id,
			excludeDirectMessages: true,
		},
	}));

	searchKey.value = `${++searchSeq}:${query}`;
}

const headerActions = computed(() => {
	if (channel.value) {
		const headerItems: PageHeaderItem[] = [];

		headerItems.push({
			icon: 'ti ti-link',
			text: i18n.ts.copyUrl,
			handler: async (): Promise<void> => {
				if (!channel.value) {
					console.warn('failed to copy channel URL. channel.value is null.');
					return;
				}
				copyToClipboard(`${url}/channels/${channel.value.id}`);
			},
		});

		if (channel.value.federationEnabled && channel.value.federatedAddress) {
			headerItems.push({
				icon: 'ti ti-world',
				text: i18n.ts._channel.federatedAddressCopy,
				handler: async (): Promise<void> => {
					copyFederatedAddress();
				},
			});
		}

		if (isSupportShare()) {
			headerItems.push({
				icon: 'ti ti-share',
				text: i18n.ts.share,
				handler: async (): Promise<void> => {
					if (!channel.value) {
						console.warn('failed to share channel. channel.value is null.');
						return;
					}

					navigator.share({
						title: channel.value.name,
						text: channel.value.description ?? undefined,
						url: `${url}/channels/${channel.value.id}`,
					});
				},
			});
		}

		if (!channel.value.isMuting) {
			headerItems.push({
				icon: 'ti ti-volume',
				text: i18n.ts.mute,
				handler: async (): Promise<void> => {
					await mute();
				},
			});
		} else {
			headerItems.push({
				icon: 'ti ti-volume-off',
				text: i18n.ts.unmute,
				handler: async (): Promise<void> => {
					await unmute();
				},
			});
		}

		if (($i && $i.id === channel.value.userId) || iAmModerator) {
			headerItems.push({
				icon: 'ti ti-settings',
				text: i18n.ts.edit,
				handler: edit,
			});
		}

		return headerItems.length > 0 ? headerItems : null;
	} else {
		return null;
	}
});

const headerTabs = computed(() => [{
	key: 'overview',
	title: i18n.ts.overview,
	icon: 'ti ti-info-circle',
}, {
	key: 'timeline',
	title: i18n.ts.timeline,
	icon: 'ti ti-home',
}, {
	key: 'featured',
	title: i18n.ts.featured,
	icon: 'ti ti-bolt',
}, {
	key: 'search',
	title: i18n.ts.search,
	icon: 'ti ti-search',
}]);

definePage(() => ({
	title: channel.value ? channel.value.name : i18n.ts.channel,
	icon: 'ti ti-device-tv',
}));
</script>

<style lang="scss" module>
.footer {
	-webkit-backdrop-filter: var(--MI-blur, blur(15px));
	backdrop-filter: var(--MI-blur, blur(15px));
	background: color(from var(--MI_THEME-bg) srgb r g b / 0.5);
	border-top: solid 0.5px var(--MI_THEME-divider);
}

.bannerContainer {
	position: relative;
}

.subscribe {
	position: absolute;
	z-index: 1;
	top: 16px;
	left: 16px;
}

.banner {
	position: relative;
	height: 200px;
	background-position: center;
	background-size: cover;
}

.bannerFade {
	position: absolute;
	bottom: 0;
	left: 0;
	width: 100%;
	height: 64px;
	background: linear-gradient(0deg, var(--MI_THEME-panel), color(from var(--MI_THEME-panel) srgb r g b / 0));
}

.bannerStatus {
	position: absolute;
	z-index: 1;
	bottom: 16px;
	right: 16px;
	padding: 8px 12px;
	font-size: 80%;
	background: rgba(0, 0, 0, 0.7);
	border-radius: 6px;
	color: #fff;
}

.description {
	padding: 16px;
}

.federationBar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	padding: 12px 16px;
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.federationAvatar {
	width: 24px;
	height: 24px;
	border-radius: 999px;
	object-fit: cover;
	flex-shrink: 0;
}

.federationBadge {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	font-size: 0.8em;
	font-weight: 600;
	padding: 2px 8px;
	border-radius: 999px;
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
}

.federationAddress {
	font-size: 0.9em;
	opacity: 0.88;
	word-break: break-all;
	flex: 1;
	min-width: 140px;
}

.sensitiveIndicator {
	position: absolute;
	z-index: 1;
	bottom: 16px;
	left: 16px;
	background: rgba(0, 0, 0, 0.7);
	color: var(--MI_THEME-warn);
	border-radius: 6px;
	font-weight: bold;
	font-size: 1em;
	padding: 4px 7px;
}
</style>
