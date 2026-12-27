<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader :actions="headerActions" :tabs="headerTabs">
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div v-if="channelId == null || channel != null" class="_gaps_m">
			<MkInput v-model="name">
				<template #label>{{ i18n.ts.name }}</template>
			</MkInput>

			<MkTextarea v-model="description" mfmAutocomplete :mfmPreview="true">
				<template #label>{{ i18n.ts.description }}</template>
			</MkTextarea>

			<MkColorInput v-model="color">
				<template #label>{{ i18n.ts.color }}</template>
			</MkColorInput>

			<MkSwitch v-model="isSensitive">
				<template #label>{{ i18n.ts.sensitive }}</template>
			</MkSwitch>

			<MkSwitch v-model="allowRenoteToExternal">
				<template #label>{{ i18n.ts._channel.allowRenoteToExternal }}</template>
			</MkSwitch>

			<MkSwitch v-model="broadcastToPublicTimeline">
				<template #label><i class="ti ti-broadcast" style="margin-right: 4px;"></i>{{ i18n.ts._channel.broadcastToPublicTimeline }}</template>
				<template #caption>{{ i18n.ts._channel.broadcastToPublicTimelineDescription }}</template>
			</MkSwitch>

			<MkSwitch v-model="federationEnabled" :disabled="!allowRenoteToExternal || instance.federation === 'none'">
				<template #label><i class="ti ti-world" style="margin-right: 4px;"></i>{{ i18n.ts._channel.federationEnabled }}</template>
				<template #caption>{{ i18n.ts._channel.federationDescription }}</template>
			</MkSwitch>

			<template v-if="federationEnabled || handleSlug">
				<MkInput v-model="handleSlug" :disabled="!federationEnabled" pattern="[a-zA-Z0-9_]{2,32}" placeholder="coffee">
					<template #label>{{ i18n.ts._channel.federationHandle }}</template>
					<template #prefix>@ch_</template>
					<template #suffix>@{{ host }}</template>
					<template #caption>{{ i18n.ts._channel.federationHandleCaption }}</template>
				</MkInput>

				<MkSelect v-model="postPolicy" :items="postPolicyItems" :disabled="!federationEnabled">
					<template #label>{{ i18n.ts._channel.federationPostPolicy }}</template>
				</MkSelect>

				<div :class="$style.avatarRow">
					<div :class="$style.avatarLabel">{{ i18n.ts._channel.federationAvatar }}</div>
					<div :class="$style.avatarCaption">{{ i18n.ts._channel.federationAvatarDescription }}</div>
					<div :class="$style.avatarControls">
						<img v-if="avatarUrl" :src="avatarUrl" :class="$style.avatarPreview"/>
						<MkButton v-if="avatarId == null" :disabled="!federationEnabled" @click="setAvatarImage">
							<i class="ti ti-plus"></i> {{ i18n.ts._channel.setAvatar }}
						</MkButton>
						<MkButton v-else :disabled="!federationEnabled" @click="removeAvatarImage()">
							<i class="ti ti-trash"></i> {{ i18n.ts._channel.removeAvatar }}
						</MkButton>
					</div>
				</div>
			</template>

			<div>
				<MkButton v-if="bannerId == null" @click="setBannerImage"><i class="ti ti-plus"></i> {{ i18n.ts._channel.setBanner }}</MkButton>
				<div v-else>
					<img v-if="bannerUrl" :src="bannerUrl" style="width: 100%;"/>
					<MkButton @click="removeBannerImage()"><i class="ti ti-trash"></i> {{ i18n.ts._channel.removeBanner }}</MkButton>
				</div>
			</div>

			<MkFolder :defaultOpen="true">
				<template #label>{{ i18n.ts.pinnedNotes }}</template>

				<div class="_gaps">
					<MkButton primary rounded @click="addPinnedNote()"><i class="ti ti-plus"></i></MkButton>

					<MkDraggable
						:modelValue="pinnedNoteIds.map(id => ({ id }))"
						direction="vertical"
						manualDragStart
						@update:modelValue="v => pinnedNoteIds = v.map(x => x.id)"
					>
						<template #default="{ item, dragStart }">
							<div :class="$style.pinnedNote">
								<button class="_button" :class="$style.pinnedNoteHandle" tabindex="-1" :draggable="true" @dragstart.stop="dragStart"><i class="ti ti-menu"></i></button>
								{{ item.id }}
								<button class="_button" :class="$style.pinnedNoteRemove" @click="removePinnedNote(item.id)"><i class="ti ti-x"></i></button>
							</div>
						</template>
					</MkDraggable>
				</div>
			</MkFolder>

			<MkFolder v-if="channelId != null" :defaultOpen="false">
				<template #label><i class="ti ti-shield-lock" style="margin-right: 4px;"></i>{{ i18n.ts._channel.federationBlocks }}</template>

				<div class="_gaps">
					<div :class="$style.blockAddRow">
						<MkInput v-model="newBlockHost" placeholder="example.com" style="flex: 1;">
							<template #label>{{ i18n.ts._channel.federationBlockHost }}</template>
						</MkInput>
						<MkButton primary :disabled="!newBlockHost.trim()" @click="addHostBlock()">
							<i class="ti ti-plus"></i> {{ i18n.ts._channel.federationBlockAddHost }}
						</MkButton>
					</div>

					<MkError v-if="blocksError" @retry="fetchBlocks()"/>
					<div v-else-if="blocks.length === 0" style="opacity: 0.7; font-size: 0.9em;">
						{{ i18n.ts._channel.federationBlockEmpty }}
					</div>
					<div v-else class="_gaps_s">
						<div v-for="b in blocks" :key="b.id" :class="$style.blockItem">
							<span>
								<i :class="b.host ? 'ti ti-server' : 'ti ti-user-off'" style="margin-right: 6px;"></i>
								{{ b.host ?? (b.user ? `@${b.user.username}${b.user.host ? `@${b.user.host}` : ''}` : b.userId) }}
							</span>
							<button class="_button" :class="$style.blockRemoveBtn" @click="removeBlock(b.id)"><i class="ti ti-x"></i></button>
						</div>
					</div>

					<div>
						<MkButton danger @click="removeNoteFromChannel()">
							<i class="ti ti-note-off"></i> {{ i18n.ts._channel.federationRemoveNoteButton }}
						</MkButton>
					</div>
				</div>
			</MkFolder>

			<div class="_buttons">
				<MkButton primary @click="save()"><i class="ti ti-device-floppy"></i> {{ channelId ? i18n.ts.save : i18n.ts.create }}</MkButton>
				<MkButton v-if="channelId" danger @click="archive()"><i class="ti ti-trash"></i> {{ i18n.ts.archive }}</MkButton>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkColorInput from '@/components/MkColorInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import { selectFile } from '@/utility/drive.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { instance } from '@/instance.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import MkFolder from '@/components/MkFolder.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkDraggable from '@/components/MkDraggable.vue';
import { useRouter } from '@/router.js';
import { followedChannelsCache } from '@/cache.js';

const router = useRouter();

const props = defineProps<{
	channelId?: string;
}>();

const channel = ref<Misskey.entities.Channel | null>(null);
const name = ref<string>('');
const description = ref<string | null>(null);
const bannerUrl = ref<string | null>(null);
const bannerId = ref<string | null>(null);
const avatarUrl = ref<string | null>(null);
const avatarId = ref<string | null>(null);
const color = ref('#000000');
const isSensitive = ref(false);
const allowRenoteToExternal = ref(true);
const broadcastToPublicTimeline = ref(false);
const federationEnabled = ref(false);
const handleSlug = ref('');
const postPolicy = ref<'open' | 'followers' | 'local_only'>('followers');
const pinnedNoteIds = ref<Misskey.entities.Note['id'][]>([]);
const blocks = ref<Misskey.entities.ChannelsBlocksListResponse>([]);
const blocksError = ref<any>(null);
const newBlockHost = ref('');

let channelFetchToken = 0;
let bannerSelectToken = 0;
let avatarSelectToken = 0;
let bannerFetchToken = 0;
let avatarFetchToken = 0;
let blocksVersion = 0;
let blocksLoaded = false;

const postPolicyItems = computed(() => [
	{ value: 'followers' as const, label: i18n.ts._channel.federationPostPolicyFollowers },
	{ value: 'open' as const, label: i18n.ts._channel.federationPostPolicyOpen },
	{ value: 'local_only' as const, label: i18n.ts._channel.federationPostPolicyLocalOnly },
]);

watch(allowRenoteToExternal, (val) => {
	if (!val && federationEnabled.value) {
		federationEnabled.value = false;
	}
});

function syncBannerPreview(nextId: string | null, knownUrl?: string | null): void {
	const token = ++bannerFetchToken;
	bannerId.value = nextId;
	if (nextId == null) {
		bannerUrl.value = null;
		return;
	}
	if (knownUrl) {
		bannerUrl.value = knownUrl;
		return;
	}
	bannerUrl.value = null;
	void misskeyApi('drive/files/show', {
		fileId: nextId,
	}).then((file) => {
		if (token !== bannerFetchToken) return;
		bannerUrl.value = file.url;
	}).catch((err) => {
		if (token !== bannerFetchToken) return;
		console.error(err);
	});
}

function syncAvatarPreview(nextId: string | null, knownUrl?: string | null): void {
	const token = ++avatarFetchToken;
	avatarId.value = nextId;
	if (nextId == null) {
		avatarUrl.value = null;
		return;
	}
	if (knownUrl) {
		avatarUrl.value = knownUrl;
		return;
	}
	avatarUrl.value = null;
	void misskeyApi('drive/files/show', {
		fileId: nextId,
	}).then((file) => {
		if (token !== avatarFetchToken) return;
		avatarUrl.value = file.url;
	}).catch((err) => {
		if (token !== avatarFetchToken) return;
		console.error(err);
	});
}

function fetchBlocks(): void {
	if (props.channelId == null) return;
	const targetChannelId = props.channelId;
	const version = ++blocksVersion;
	blocksError.value = null;
	void misskeyApi('channels/blocks/list', { channelId: targetChannelId }).then(res => {
		if (version !== blocksVersion || targetChannelId !== props.channelId) return;
		blocksLoaded = true;
		blocksError.value = null;
		blocks.value = res;
	}).catch((err) => {
		if (version !== blocksVersion || targetChannelId !== props.channelId) return;
		blocksError.value = err;
	});
}

async function fetchChannel() {
	const token = ++channelFetchToken;
	bannerSelectToken++;
	avatarSelectToken++;
	bannerFetchToken++;
	avatarFetchToken++;
	blocksVersion++;
	blocksLoaded = false;
	channel.value = null;
	blocks.value = [];
	blocksError.value = null;
	newBlockHost.value = '';

	if (props.channelId == null) {
		name.value = '';
		description.value = null;
		syncBannerPreview(null);
		syncAvatarPreview(null);
		color.value = '#000000';
		isSensitive.value = false;
		allowRenoteToExternal.value = true;
		broadcastToPublicTimeline.value = false;
		federationEnabled.value = false;
		handleSlug.value = '';
		postPolicy.value = 'followers';
		pinnedNoteIds.value = [];
		return;
	}

	const targetChannelId = props.channelId;
	try {
		const result = await misskeyApi('channels/show', {
			channelId: targetChannelId,
		});
		if (token !== channelFetchToken || targetChannelId !== props.channelId) return;

		name.value = result.name;
		description.value = result.description;
		syncBannerPreview(result.bannerId, result.bannerUrl);
		syncAvatarPreview(result.avatarId, result.avatarUrl);
		isSensitive.value = result.isSensitive;
		pinnedNoteIds.value = result.pinnedNoteIds;
		color.value = result.color;
		allowRenoteToExternal.value = result.allowRenoteToExternal;
		broadcastToPublicTimeline.value = result.broadcastToPublicTimeline;
		federationEnabled.value = result.federationEnabled;
		handleSlug.value = result.handle ? result.handle.replace(/^ch_/i, '') : '';
		postPolicy.value = result.postPolicy;

		channel.value = result;

		fetchBlocks();
	} catch (err) {
		if (token !== channelFetchToken) return;
		console.error(err);
	}
}

watch(() => props.channelId, () => {
	void fetchChannel();
}, { immediate: true });

onBeforeUnmount(() => {
	channelFetchToken++;
	bannerSelectToken++;
	avatarSelectToken++;
	bannerFetchToken++;
	avatarFetchToken++;
	blocksVersion++;
});

async function addPinnedNote() {
	const { canceled, result: value } = await os.inputText({
		title: i18n.ts.noteIdOrUrl,
	});
	if (canceled || value == null) return;
	const fromUrl = value.includes('/') ? value.split('/').pop() : null;
	const note = await os.apiWithDialog('notes/show', {
		noteId: fromUrl ?? value,
	});
	pinnedNoteIds.value.unshift(note.id);
}

function removePinnedNote(id: string) {
	pinnedNoteIds.value = pinnedNoteIds.value.filter(x => x !== id);
}

async function addHostBlock() {
	if (props.channelId == null) return;
	const targetChannelId = props.channelId;
	const targetHost = newBlockHost.value.trim();
	if (!targetHost) return;
	try {
		const created = await os.apiWithDialog('channels/blocks/create', {
			channelId: targetChannelId,
			host: targetHost,
		});
		if (targetChannelId !== props.channelId) return;
		blocksVersion++;
		blocks.value = [created, ...blocks.value.filter(b => b.id !== created.id)];
		newBlockHost.value = '';
		if (!blocksLoaded) {
			fetchBlocks();
		}
	} catch {
		// Error dialog already shown by os.apiWithDialog.
	}
}

async function removeBlock(blockId: string) {
	if (props.channelId == null) return;
	const targetChannelId = props.channelId;
	try {
		await os.apiWithDialog('channels/blocks/delete', {
			channelId: targetChannelId,
			blockId,
		});
		if (targetChannelId !== props.channelId) return;
		blocksVersion++;
		blocks.value = blocks.value.filter(b => b.id !== blockId);
		if (!blocksLoaded) {
			fetchBlocks();
		}
	} catch {
		// Error dialog already shown by os.apiWithDialog.
	}
}

async function removeNoteFromChannel() {
	if (props.channelId == null) return;
	const { canceled, result: value } = await os.inputText({
		title: i18n.ts._channel.federationRemoveNote,
		placeholder: i18n.ts.noteIdOrUrl,
	});
	if (canceled || !value?.trim()) return;
	const trimmed = value.trim();
	const noteId = trimmed.includes('/') ? (trimmed.split('/').filter(Boolean).pop() ?? trimmed) : trimmed;
	await os.apiWithDialog('channels/remove-note', {
		channelId: props.channelId,
		noteId,
	});
	os.success();
}

function save() {
	const cleanedSlug = handleSlug.value.trim();
	const params = {
		name: name.value,
		description: description.value,
		bannerId: bannerId.value,
		avatarId: avatarId.value,
		color: color.value,
		isSensitive: isSensitive.value,
		allowRenoteToExternal: allowRenoteToExternal.value,
		broadcastToPublicTimeline: broadcastToPublicTimeline.value,
		federationEnabled: federationEnabled.value,
		handle: cleanedSlug ? cleanedSlug : null,
		postPolicy: postPolicy.value,
	} satisfies Misskey.entities.ChannelsCreateRequest;

	if (props.channelId != null) {
		os.apiWithDialog('channels/update', {
			...params,
			channelId: props.channelId,
			pinnedNoteIds: pinnedNoteIds.value,
		}).then(() => {
			followedChannelsCache.delete();
		});
	} else {
		os.apiWithDialog('channels/create', params).then(created => {
			followedChannelsCache.delete();
			router.push('/channels/:channelId', {
				params: {
					channelId: created.id,
				},
			});
		});
	}
}

async function archive() {
	if (props.channelId == null) return;

	const { canceled } = await os.confirm({
		type: 'warning',
		title: i18n.tsx.channelArchiveConfirmTitle({ name: name.value }),
		text: i18n.ts.channelArchiveConfirmDescription,
	});
	if (canceled) return;

	misskeyApi('channels/update', {
		channelId: props.channelId,
		isArchived: true,
	}).then(() => {
		federationEnabled.value = false;
		followedChannelsCache.delete();
		os.success();
	});
}

function setBannerImage(evt: PointerEvent) {
	const token = ++bannerSelectToken;
	selectFile({
		anchorElement: evt.currentTarget ?? evt.target,
		multiple: false,
	}).then(file => {
		if (token !== bannerSelectToken || !file) return;
		syncBannerPreview(file.id, file.url);
	}).catch((err) => {
		if (token !== bannerSelectToken) return;
		console.error(err);
	});
}

function removeBannerImage() {
	bannerSelectToken++;
	syncBannerPreview(null);
}

function setAvatarImage(evt: PointerEvent) {
	const token = ++avatarSelectToken;
	selectFile({
		anchorElement: evt.currentTarget ?? evt.target,
		multiple: false,
	}).then(file => {
		if (token !== avatarSelectToken || !file) return;
		syncAvatarPreview(file.id, file.url);
	}).catch((err) => {
		if (token !== avatarSelectToken) return;
		console.error(err);
	});
}

function removeAvatarImage() {
	avatarSelectToken++;
	syncAvatarPreview(null);
}

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: props.channelId ? i18n.ts._channel.edit : i18n.ts._channel.create,
	icon: 'ti ti-device-tv',
}));
</script>

<style lang="scss" module>
.pinnedNote {
	position: relative;
	display: block;
	line-height: 2.85rem;
	text-overflow: ellipsis;
	overflow: hidden;
	white-space: nowrap;
	color: var(--MI_THEME-navFg);
}

.pinnedNoteRemove {
	position: absolute;
	z-index: 10000;
	width: 32px;
	height: 32px;
	color: #ff2a2a;
	right: 8px;
	opacity: 0.8;
}

.pinnedNoteHandle {
	cursor: move;
	width: 32px;
	height: 32px;
	margin: 0 8px;
	opacity: 0.5;
}

.blockAddRow {
	display: flex;
	align-items: flex-end;
	gap: 8px;
}

.blockItem {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 8px 12px;
	border-radius: var(--MI-radius-sm, 6px);
	background: var(--MI_THEME-X2);
	font-size: 0.92em;
}

.blockRemoveBtn {
	width: 28px;
	height: 28px;
	color: var(--MI_THEME-error);
}

.avatarRow {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.avatarLabel {
	font-size: 0.85em;
	font-weight: 600;
}

.avatarCaption {
	font-size: 0.8em;
	opacity: 0.7;
}

.avatarControls {
	display: flex;
	align-items: center;
	gap: 12px;
}

.avatarPreview {
	width: 56px;
	height: 56px;
	border-radius: 999px;
	object-fit: cover;
	border: solid 1px var(--MI_THEME-divider);
}
</style>
