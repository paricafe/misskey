<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps">
	<MkButton v-if="canStartChat" primary gradate rounded :class="$style.start" @click="start"><i class="ti ti-plus"></i> {{ i18n.ts.startChat }}</MkButton>

	<MkInfo v-else-if="$i.policies.chatAvailability !== 'available'">{{ $i.policies.chatAvailability === 'readonly' ? i18n.ts._chat.chatIsReadOnlyForThisAccountOrServer : i18n.ts._chat.chatNotAvailableForThisAccountOrServer }}</MkInfo>

	<div v-if="invitations.length > 0" :class="$style.invitationsCard">
		<div :class="$style.invitationsHeader">
			<i class="ti ti-mail-opened"></i>
			<span>{{ copy.pendingInvitations }} ({{ invitations.length }})</span>
		</div>
		<div class="_gaps_s">
			<div v-for="invitation in invitations" :key="invitation.id" :class="$style.invitationRow">
				<MkAvatar :user="invitation.room.owner" :class="$style.invitationAvatar" :link="false" :preview="false"/>
				<div :class="$style.invitationInfo">
					<div :class="$style.invitationRoom">{{ invitation.room.name }}</div>
					<div :class="$style.invitationOwner"><MkUserName :user="invitation.room.owner"/></div>
				</div>
				<div :class="$style.invitationActions">
					<MkButton small primary @click="acceptInvitation(invitation)">{{ i18n.ts._chat.join }}</MkButton>
					<MkButton small @click="ignoreInvitation(invitation)">{{ i18n.ts._chat.ignore }}</MkButton>
				</div>
			</div>
		</div>
	</div>

	<MkAd :preferForms="['horizontal', 'horizontal-big']"/>

	<MkInput
		v-model="searchQuery"
		:placeholder="i18n.ts._chat.searchMessages"
		type="search"
	>
		<template #prefix><i class="ti ti-search"></i></template>
	</MkInput>

	<MkButton v-if="searchQuery.length > 0" primary rounded @click="search">{{ i18n.ts.search }}</MkButton>

	<MkFoldableSection v-if="searched">
		<template #header>{{ i18n.ts.searchResult }}</template>

		<div class="_gaps_s">
			<div v-for="message in searchResults" :key="message.id" :class="$style.searchResultItem">
				<XMessage :message="message" :isSearchResult="true"/>
			</div>
		</div>
	</MkFoldableSection>

	<MkFoldableSection>
		<template #header>{{ i18n.ts._chat.history }}</template>

		<MkChatHistories/>
	</MkFoldableSection>
</div>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, onMounted, ref } from 'vue';
import * as Misskey from 'misskey-js';
import XMessage from './XMessage.vue';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { ensureSignin } from '@/i.js';
import { refreshCurrentAccount, updateCurrentAccount } from '@/accounts.js';
import { useRouter } from '@/router.js';
import * as os from '@/os.js';
import { getDirectMessageOtherIds, noteToUnifiedMessage, serializeDirectParticipantsParam } from '@/utility/direct-message.js';
import type { UnifiedChatMessage } from '@/utility/direct-message.js';
import type { DirectMessageStartResult } from '@/components/MkDirectMessageStartDialog.vue';
import { getPakkiCopy } from '@/utility/pakki-copy.js';
import MkInput from '@/components/MkInput.vue';
import MkFoldableSection from '@/components/MkFoldableSection.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkChatHistories from '@/components/MkChatHistories.vue';

const $i = ensureSignin();

const router = useRouter();

const copy = {
	pendingInvitations: getPakkiCopy('pendingInvitations'),
};

const canStartChat = computed(() => true);

const invitations = ref<Misskey.entities.ChatRoomInvitation[]>([]);
const searchQuery = ref('');
const searched = ref(false);
const searchResults = ref<(UnifiedChatMessage | Misskey.entities.ChatMessage)[]>([]);

async function fetchInvitations() {
	if ($i.policies.chatAvailability === 'unavailable') return;
	invitations.value = await misskeyApi('chat/rooms/invitations/inbox').catch(() => []);
}

async function acceptInvitation(invitation: Misskey.entities.ChatRoomInvitation) {
	await misskeyApi('chat/rooms/join', { roomId: invitation.roomId });
	invitations.value = invitations.value.filter((x) => x.id !== invitation.id);
	void refreshCurrentAccount();
	router.push('/chat/room/:roomId', {
		params: { roomId: invitation.roomId },
	});
}

async function ignoreInvitation(invitation: Misskey.entities.ChatRoomInvitation) {
	await misskeyApi('chat/rooms/invitations/ignore', { roomId: invitation.roomId });
	invitations.value = invitations.value.filter((x) => x.id !== invitation.id);
	void refreshCurrentAccount();
}

function start() {
	const dialog = defineAsyncComponent(() => import('@/components/MkDirectMessageStartDialog.vue'));
	const { dispose } = os.popup(dialog, {}, {
		ok: (result: DirectMessageStartResult) => {
			if (result.kind === 'user') {
				router.push('/chat/user/:userId', {
					params: { userId: result.userId },
				});
			} else if (result.kind === 'room') {
				router.push('/chat/room/:roomId', {
					params: { roomId: result.roomId },
				});
			} else if (result.participantIds.length === 1) {
				router.push('/chat/user/:userId', {
					params: { userId: result.participantIds[0] },
				});
			} else {
				router.push('/chat/direct/:participants', {
					params: { participants: serializeDirectParticipantsParam(result.participantIds) },
				});
			}
		},
		closed: () => dispose(),
	});
}

async function search() {
	const canLocalChat = $i.policies.chatAvailability !== 'unavailable';

	const [localMessages, directNotes] = await Promise.all([
		canLocalChat ? misskeyApi('chat/messages/search', { query: searchQuery.value }) : Promise.resolve([] as Misskey.entities.ChatMessage[]),
		misskeyApi('notes/direct-messages', { query: searchQuery.value, limit: 20 }),
	]);

	const peerMap = new Map<string, Misskey.entities.UserLite>();
	const missingUserIds = new Set<string>();
	for (const note of directNotes) {
		peerMap.set(note.userId, note.user);
	}
	for (const note of directNotes) {
		for (const id of getDirectMessageOtherIds(note, $i.id)) {
			if (!peerMap.has(id)) missingUserIds.add(id);
		}
	}
	if (missingUserIds.size > 0) {
		const resolved = await misskeyApi('users/show', { userIds: [...missingUserIds] }).catch(() => []);
		for (const u of resolved) peerMap.set(u.id, u);
	}

	const convertedDirect = directNotes.flatMap((note) => {
		const otherIds = getDirectMessageOtherIds(note, $i.id);
		if (otherIds.length === 0) return [];
		return [noteToUnifiedMessage(note, $i, peerMap)];
	});

	searchResults.value = [...localMessages, ...convertedDirect]
		.toSorted((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
	searched.value = true;
}

onMounted(() => {
	if (invitations.value.length === 0) {
		updateCurrentAccount({ hasUnreadChatMessages: false });
	}
	void fetchInvitations();
});
</script>

<style lang="scss" module>
.start {
	margin: 0 auto;
}

.invitationsCard {
	padding: 12px 14px;
	border-radius: 12px;
	background: var(--MI_THEME-panel);
}

.invitationsHeader {
	display: flex;
	align-items: center;
	gap: 6px;
	font-weight: 600;
	font-size: 0.9em;
	margin-bottom: 10px;
}

.invitationRow {
	display: flex;
	align-items: center;
	gap: 10px;
}

.invitationAvatar {
	width: 34px;
	height: 34px;
	flex-shrink: 0;
}

.invitationInfo {
	flex: 1;
	min-width: 0;
}

.invitationRoom {
	font-weight: 600;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.invitationOwner {
	font-size: 0.85em;
	opacity: 0.72;
}

.invitationActions {
	display: flex;
	gap: 6px;
	flex-shrink: 0;
}

.searchResultItem {
	padding: 12px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 12px;
}

:global(body[data-ui='pakki']) {
	.invitationsCard,
	.searchResultItem {
		border-radius: var(--pakki-radius-lg);
		corner-shape: var(--pakki-corner);
	}
}
</style>
