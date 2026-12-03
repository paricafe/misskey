<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="history.length > 0" class="_gaps_s">
	<MkA
		v-for="item in history"
		:key="item.id"
		:class="[$style.message, { [$style.isMe]: item.isMe, [$style.isRead]: item.message.isRead }]"
		class="_panel"
		:to="item.to"
	>
		<MkAvatar v-if="item.message.toRoomId" :class="$style.messageAvatar" :user="item.message.fromUser" indicator :preview="false"/>
		<div v-else-if="item.groupPeers.length >= 2" :class="$style.groupAvatarGrid">
			<MkAvatar
				v-for="peer in item.groupPeers.slice(0, 4)"
				:key="peer.id"
				:class="$style.groupMiniAvatar"
				:user="peer"
				:link="false"
				:preview="false"
			/>
		</div>
		<MkAvatar v-else-if="item.other" :class="$style.messageAvatar" :user="item.other" indicator :preview="false"/>
		<div :class="$style.messageBody">
			<header v-if="item.message.toRoom" :class="$style.messageHeader">
				<span :class="$style.messageHeaderName"><i class="ti ti-users"></i> {{ item.message.toRoom.name }}</span>
				<MkTime :time="item.message.createdAt" :class="$style.messageHeaderTime"/>
			</header>
			<header v-else-if="item.groupPeers.length >= 2" :class="$style.messageHeader">
				<span :class="$style.messageHeaderName"><i class="ti ti-users-group"></i> {{ item.groupTitle }}</span>
				<MkTime :time="item.message.createdAt" :class="$style.messageHeaderTime"/>
			</header>
			<header v-else :class="$style.messageHeader">
				<MkUserName :class="$style.messageHeaderName" :user="item.other!"/>
				<MkAcct :class="$style.messageHeaderUsername" :user="item.other!"/>
				<MkTime :time="item.message.createdAt" :class="$style.messageHeaderTime"/>
			</header>
			<div :class="$style.messageBodyText"><span v-if="item.isMe" :class="$style.youSaid">{{ i18n.ts.you }}:</span>{{ item.message.text ?? (item.message.file ? item.message.file.name : '') }}</div>
		</div>
	</MkA>
</div>
<MkResult v-if="!initializing && history.length == 0" type="empty" :text="i18n.ts._chat.noHistory"/>
<MkLoading v-if="initializing"/>
</template>

<script lang="ts" setup>
import { onActivated, onDeactivated, onMounted, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { useInterval } from '@@/js/use-interval.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import {
	getDirectMessageOtherIds,
	makeDirectConversationPath,
	normalizeChatMessage,
	noteToUnifiedMessage,
} from '@/utility/direct-message.js';
import type { UnifiedChatMessage } from '@/utility/direct-message.js';

const $i = ensureSignin();

type HistoryEntry = {
	id: string;
	to: string;
	message: UnifiedChatMessage;
	other: Misskey.entities.UserLite | null;
	groupPeers: Misskey.entities.UserLite[];
	groupTitle: string;
	isMe: boolean;
};

const history = ref<HistoryEntry[]>([]);

const initializing = ref(true);
const fetching = ref(false);

async function fetchHistory() {
	if (fetching.value) return;

	fetching.value = true;

	const canLocalChat = $i.policies.chatAvailability !== 'unavailable';

	const [userMessages, roomMessages, directNotes] = await Promise.all([
		canLocalChat ? misskeyApi('chat/history', { room: false }) : Promise.resolve([] as Misskey.entities.ChatMessage[]),
		canLocalChat ? misskeyApi('chat/history', { room: true }) : Promise.resolve([] as Misskey.entities.ChatMessage[]),
		misskeyApi('notes/direct-messages', { history: true, limit: 30 }),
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
		for (const u of resolved) {
			peerMap.set(u.id, u);
		}
	}

	const localByPair = new Map<string, HistoryEntry>();
	const roomEntries: HistoryEntry[] = [];

	for (const m of [...userMessages, ...roomMessages]) {
		const other = m.toRoom == null ? (m.fromUserId === $i.id ? (m.toUser ?? null) : (m.fromUser ?? null)) : null;
		const entry: HistoryEntry = {
			id: m.id,
			to: m.toRoomId ? `/chat/room/${m.toRoomId}` : `/chat/user/${other!.id}`,
			message: {
				...normalizeChatMessage(m, $i, other),
				toRoom: m.toRoom ?? null,
				toUser: m.toUser ?? null,
				isRead: m.isRead,
			},
			other,
			groupPeers: [],
			groupTitle: '',
			isMe: m.fromUserId === $i.id,
		};
		if (m.toRoomId != null) {
			roomEntries.push(entry);
		} else if (other != null) {
			localByPair.set(other.id, entry);
		}
	}

	const directGroupEntries: HistoryEntry[] = [];
	for (const note of directNotes) {
		const otherIds = getDirectMessageOtherIds(note, $i.id);
		if (otherIds.length === 0) continue;
		const peers = otherIds.map((id) => peerMap.get(id)).filter((u): u is Misskey.entities.UserLite => u != null);
		if (peers.length === 0) continue;
		const message = noteToUnifiedMessage(note, $i, peerMap);

		if (otherIds.length === 1) {
			const peer = peers[0];
			const existing = localByPair.get(peer.id);
			if (existing && new Date(existing.message.createdAt).getTime() >= new Date(message.createdAt).getTime()) {
				continue;
			}
			localByPair.set(peer.id, {
				id: `note:${note.id}`,
				to: makeDirectConversationPath(otherIds),
				message,
				other: peer,
				groupPeers: [],
				groupTitle: '',
				isMe: note.userId === $i.id,
			});
		} else {
			const visibleNames = peers.slice(0, 3).map((u) => u.name || `@${u.username}`);
			const suffix = peers.length > 3 ? ` (+${peers.length - 3})` : '';
			directGroupEntries.push({
				id: `group:${otherIds.join(',')}`,
				to: makeDirectConversationPath(otherIds),
				message,
				other: peers[0],
				groupPeers: peers,
				groupTitle: `${visibleNames.join(', ')}${suffix}`,
				isMe: note.userId === $i.id,
			});
		}
	}

	history.value = [...localByPair.values(), ...roomEntries, ...directGroupEntries]
		.toSorted((a, b) => new Date(b.message.createdAt).getTime() - new Date(a.message.createdAt).getTime());

	fetching.value = false;
	initializing.value = false;
}

let isActivated = true;

onActivated(() => {
	isActivated = true;
});

onDeactivated(() => {
	isActivated = false;
});

useInterval(() => {
	if (isActivated) {
		fetchHistory();
	}
}, 1000 * 10, {
	immediate: false,
	afterMounted: true,
});

onActivated(() => {
	fetchHistory();
});

onMounted(() => {
	fetchHistory();
});
</script>

<style lang="scss" module>
.message {
	position: relative;
	display: flex;
	padding: 16px 24px;

	&.isRead,
	&.isMe {
		opacity: 0.8;
	}

	&:not(.isMe):not(.isRead) {
		&::before {
			content: '';
			position: absolute;
			top: 8px;
			right: 8px;
			width: 8px;
			height: 8px;
			border-radius: 100%;
			background-color: var(--MI_THEME-accent);
		}
	}
}

@container (max-width: 500px) {
	.message {
		font-size: 90%;
		padding: 14px 20px;
	}
}

@container (max-width: 450px) {
	.message {
		font-size: 80%;
		padding: 12px 16px;
	}
}

.messageAvatar {
	width: 50px;
	height: 50px;
	margin: 0 16px 0 0;
}

.groupAvatarGrid {
	display: grid;
	grid-template-columns: repeat(2, 1fr);
	gap: 2px;
	width: 50px;
	height: 50px;
	margin: 0 16px 0 0;
	border-radius: 10px;
	overflow: hidden;
	flex-shrink: 0;
}

.groupMiniAvatar {
	width: 100%;
	height: 100%;
}

@container (max-width: 500px) {
	.messageAvatar,
	.groupAvatarGrid {
		width: 45px;
		height: 45px;
	}
}

@container (max-width: 450px) {
	.messageAvatar,
	.groupAvatarGrid {
		width: 40px;
		height: 40px;
	}
}

.messageBody {
	flex: 1;
	min-width: 0;
}

.messageHeader {
	display: flex;
	align-items: center;
	margin-bottom: 2px;
	white-space: nowrap;
	overflow: clip;
}

.messageHeaderName {
	margin: 0;
	padding: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	font-size: 1em;
	font-weight: bold;
}

.messageHeaderUsername {
	margin: 0 8px;
}

.messageHeaderTime {
	margin-left: auto;
}

.messageBodyText {
	overflow: hidden;
	overflow-wrap: break-word;
	font-size: 1.1em;
}

.youSaid {
	font-weight: bold;
	margin-right: 0.5em;
}
</style>
