<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialogEl"
	:withOkButton="true"
	:okButtonDisabled="selectedUsers.length === 0 || submitting"
	@click="cancel()"
	@close="cancel()"
	@ok="submit()"
	@closed="emit('closed')"
>
	<template #header>{{ copy.startConversation }}</template>
	<div :class="$style.root">
		<div :class="$style.hint">{{ copy.selectParticipantsHint }}</div>

		<div v-if="selectedUsers.length > 0" :class="$style.selectedList">
			<button
				v-for="u in selectedUsers"
				:key="u.id"
				type="button"
				:class="$style.selectedChip"
				@click="removeUser(u.id)"
			>
				<MkAvatar :user="u" :class="$style.chipAvatar" :link="false" :preview="false"/>
				<span :class="$style.chipName">@{{ u.username }}<template v-if="u.host">@{{ u.host }}</template></span>
				<i class="ti ti-x"></i>
			</button>
		</div>

		<MkInput
			v-if="showRoomNameInput"
			v-model="roomName"
			:placeholder="copy.groupNameOptional"
			style="margin-bottom: 10px;"
		>
			<template #label>{{ i18n.ts.name }}</template>
		</MkInput>

		<div :class="$style.searchRow">
			<MkInput
				v-model="query"
				:autofocus="true"
				:placeholder="i18n.ts.search"
				type="search"
				@update:modelValue="onSearchInput"
			>
				<template #prefix><i class="ti ti-search"></i></template>
			</MkInput>
		</div>

		<div v-if="searching" :class="$style.state">
			<MkLoading mini/>
		</div>
		<div v-else-if="displayUsers.length > 0" :class="$style.users">
			<button
				v-for="user in displayUsers"
				:key="user.id"
				type="button"
				class="_button"
				:class="[$style.user, { [$style.userSelected]: isSelected(user.id) }]"
				@click="toggleUser(user)"
			>
				<MkAvatar :user="user" :class="$style.avatar" indicator :link="false" :preview="false"/>
				<div :class="$style.userBody">
					<MkUserName :user="user" :class="$style.userName"/>
					<MkAcct :user="user" :class="$style.userAcct"/>
				</div>
				<i v-if="isSelected(user.id)" class="ti ti-check" :class="$style.checkIcon"></i>
			</button>
		</div>
		<div v-else-if="query.trim() !== ''" :class="$style.state">
			{{ i18n.ts.noUsers }}
		</div>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkInput from '@/components/MkInput.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { getPakkiCopy } from '@/utility/pakki-copy.js';
import * as os from '@/os.js';

export type DirectMessageStartResult =
	| { kind: 'user'; userId: string }
	| { kind: 'room'; roomId: string }
	| { kind: 'direct'; participantIds: string[] };

const emit = defineEmits<{
	(ev: 'ok', result: DirectMessageStartResult): void;
	(ev: 'cancel'): void;
	(ev: 'closed'): void;
}>();

const copy = {
	startConversation: getPakkiCopy('startConversation'),
	selectParticipantsHint: getPakkiCopy('selectParticipantsHint'),
	groupNameOptional: getPakkiCopy('groupNameOptional'),
};

const dialogEl = useTemplateRef('dialogEl');
const query = ref('');
const roomName = ref('');
const searchResults = ref<Misskey.entities.UserLite[]>([]);
const recentUsers = ref<Misskey.entities.UserLite[]>([]);
const selectedUsers = ref<Misskey.entities.UserLite[]>([]);
const searching = ref(false);
const submitting = ref(false);
let searchTimer: number | null = null;

const canFederated = computed(() => instance.federation !== 'none');
const canLocalRoom = computed(() => $i?.policies.chatAvailability === 'available');
const showRoomNameInput = computed(() =>
	canLocalRoom.value && selectedUsers.value.length >= 2 && selectedUsers.value.every((u) => u.host == null),
);

const displayUsers = computed(() => (query.value.trim() !== '' ? searchResults.value : recentUsers.value));

function isSelected(userId: string): boolean {
	return selectedUsers.value.some((u) => u.id === userId);
}

function toggleUser(user: Misskey.entities.UserLite) {
	if (isSelected(user.id)) {
		removeUser(user.id);
	} else {
		selectedUsers.value = [...selectedUsers.value, user];
	}
}

function removeUser(userId: string) {
	selectedUsers.value = selectedUsers.value.filter((u) => u.id !== userId);
}

function filterCandidates(list: Misskey.entities.UserLite[]): Misskey.entities.UserLite[] {
	return list.filter((u) => {
		if ($i && u.id === $i.id) return false;
		if (!canFederated.value && u.host != null) return false;
		return true;
	});
}

async function runSearch() {
	const q = query.value.trim();
	if (q === '') {
		searchResults.value = [];
		return;
	}
	searching.value = true;
	try {
		const trimmed = q.startsWith('@') ? q.slice(1) : q;
		const atIndex = trimmed.indexOf('@');
		if (atIndex > 0) {
			const username = trimmed.slice(0, atIndex);
			const host = trimmed.slice(atIndex + 1);
			const users = await misskeyApi('users/search-by-username-and-host', {
				username,
				host: canFederated.value ? host : '.',
				limit: 12,
				detail: false,
			});
			searchResults.value = filterCandidates(users);
		} else {
			const users = await misskeyApi('users/search', {
				query: trimmed,
				origin: canFederated.value ? 'combined' : 'local',
				limit: 12,
				detail: false,
			});
			searchResults.value = filterCandidates(users);
		}
	} finally {
		searching.value = false;
	}
}

function onSearchInput() {
	if (searchTimer != null) {
		window.clearTimeout(searchTimer);
	}
	searchTimer = window.setTimeout(() => {
		void runSearch();
	}, 220);
}

onMounted(async () => {
	if ($i) {
		const followings = await misskeyApi('users/following', {
			userId: $i.id,
			limit: 12,
		}).catch(() => []);
		recentUsers.value = filterCandidates(
			followings.map((f) => f.followee).filter((u): u is Misskey.entities.UserDetailedNotMe => u != null),
		);
	}
});

async function submit() {
	if (selectedUsers.value.length === 0 || submitting.value) return;
	submitting.value = true;
	try {
		if (selectedUsers.value.length === 1) {
			emit('ok', { kind: 'user', userId: selectedUsers.value[0].id });
			dialogEl.value?.close();
			return;
		}
		const allLocal = selectedUsers.value.every((u) => u.host == null);
		if (allLocal && canLocalRoom.value) {
			const defaultName = selectedUsers.value.map((u) => u.name || u.username).slice(0, 3).join(', ');
			const createdRoom = await misskeyApi('chat/rooms/create', {
				name: roomName.value.trim() || defaultName,
			});
			await Promise.all(selectedUsers.value.map((u) =>
				misskeyApi('chat/rooms/invitations/create', {
					roomId: createdRoom.id,
					userId: u.id,
				}),
			));
			emit('ok', { kind: 'room', roomId: createdRoom.id });
			dialogEl.value?.close();
			return;
		}
		const participantIds = [...new Set(selectedUsers.value.map((u) => u.id))].sort();
		emit('ok', { kind: 'direct', participantIds });
		dialogEl.value?.close();
	} catch (err) {
		os.alert({
			type: 'error',
			text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
		});
	} finally {
		submitting.value = false;
	}
}

function cancel() {
	emit('cancel');
	dialogEl.value?.close();
}
</script>

<style lang="scss" module>
.root {
	padding: 16px;
}

.hint {
	font-size: 0.85em;
	color: var(--MI_THEME-fgTransparentWeak);
	margin-bottom: 10px;
}

.selectedList {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-bottom: 12px;
}

.selectedChip {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 4px 10px 4px 4px;
	border: none;
	border-radius: 999px;
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-size: 0.86em;
	cursor: pointer;
}

.chipAvatar {
	width: 20px;
	height: 20px;
}

.chipName {
	max-width: 160px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.searchRow {
	margin-bottom: 10px;
}

.users {
	display: flex;
	flex-direction: column;
	gap: 4px;
	max-height: 280px;
	overflow-y: auto;
}

.user {
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
	padding: 8px 10px;
	border-radius: 10px;
	text-align: left;

	&:hover {
		background: var(--MI_THEME-X5);
	}

	&.userSelected {
		background: var(--MI_THEME-accentedBg);
	}
}

.avatar {
	width: 36px;
	height: 36px;
	flex-shrink: 0;
}

.userBody {
	flex: 1;
	min-width: 0;
}

.userName {
	display: block;
	font-weight: bold;
}

.userAcct {
	display: block;
	font-size: 0.85em;
	opacity: 0.7;
}

.checkIcon {
	color: var(--MI_THEME-accent);
	flex-shrink: 0;
}

.state {
	padding: 20px;
	text-align: center;
	opacity: 0.7;
}
</style>
