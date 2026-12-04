<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :reversed="tab === 'chat'" :tabs="headerTabs" :actions="headerActions">
	<div v-if="tab === 'chat'" class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<div v-if="initializing">
				<MkLoading/>
			</div>

			<MkResult v-else-if="fetchError != null" :type="fetchError"/>

			<div v-else-if="messages.length === 0">
				<div class="_gaps" style="text-align: center;">
					<div>{{ i18n.ts._chat.noMessagesYet }}</div>
					<template v-if="user && !isFederated && $i.policies.chatAvailability === 'available'">
						<div v-if="user.chatScope === 'followers'">{{ i18n.ts._chat.thisUserAllowsChatOnlyFromFollowers }}</div>
						<div v-else-if="user.chatScope === 'following'">{{ i18n.ts._chat.thisUserAllowsChatOnlyFromFollowing }}</div>
						<div v-else-if="user.chatScope === 'mutual'">{{ i18n.ts._chat.thisUserAllowsChatOnlyFromMutualFollowing }}</div>
						<div v-else-if="user.chatScope === 'none'">{{ i18n.ts._chat.thisUserNotAllowedChatAnyone }}</div>
					</template>
					<template v-else-if="room">
						<div>{{ i18n.ts._chat.inviteUserToChat }}</div>
					</template>
				</div>
			</div>

			<div v-else ref="timelineEl" class="_gaps" :class="$style.timeline">
				<div v-if="canFetchMore">
					<MkButton :class="$style.more" :wait="moreFetching" primary rounded @click="fetchMore">{{ i18n.ts.loadMore }}</MkButton>
				</div>

				<MkVirtualList v-slot="{ item: message, index: i }" :items="messages" :reversed="true" :estimatedHeight="96" :gap="16">
					<div :class="{ '_gaps': i > 0 && isSeparatorNeeded(messages[i - 1].createdAt, message.createdAt) }">
						<div v-if="i > 0 && isSeparatorNeeded(messages[i - 1].createdAt, message.createdAt)" :class="$style.dateDivider">
							<span><i class="ti ti-chevron-up"></i> {{ getSeparatorInfo(messages[i - 1].createdAt, message.createdAt)?.prevText }}</span>
							<span style="height: 1em; width: 1px; background: var(--MI_THEME-divider);"></span>
							<span>{{ getSeparatorInfo(messages[i - 1].createdAt, message.createdAt)?.nextText }} <i class="ti ti-chevron-down"></i></span>
						</div>
						<XMessage :message="message" @deleted="onDeleted" @reacted="onFederatedReacted" @unreacted="onFederatedUnreacted"/>
					</div>
				</MkVirtualList>
			</div>

			<div v-if="hasFederatedParticipant && instance.federation === 'none'">
				<MkInfo warn>{{ i18n.ts._chat.chatNotAvailableInOtherAccount }}</MkInfo>
			</div>

			<MkInfo v-if="room && $i.policies.chatAvailability !== 'available'" warn>{{ $i.policies.chatAvailability === 'readonly' ? i18n.ts._chat.chatIsReadOnlyForThisAccountOrServer : i18n.ts._chat.chatNotAvailableForThisAccountOrServer }}</MkInfo>
		</div>
	</div>

	<div v-else-if="tab === 'search'" class="_spacer" style="--MI_SPACER-w: 700px;">
		<XSearch
			:userId="resolvedSingleUserId"
			:roomId="roomId"
			:isFederated="isFederated"
			:peer="user"
			:participantIds="isDirectGroup ? directPeerIds : undefined"
			:peersMap="directPeersMap"
		/>
	</div>

	<div v-else-if="tab === 'members'" class="_spacer" style="--MI_SPACER-w: 700px;">
		<XMembers v-if="room != null" :room="room" @inviteUser="inviteUser"/>
		<div v-else-if="isDirectGroup" class="_gaps_s">
			<MkA v-for="member in allDirectParticipants" :key="member.id" :to="userPage(member)">
				<MkUserCardMini :user="member"/>
			</MkA>
		</div>
	</div>

	<div v-else-if="tab === 'info'" class="_spacer" style="--MI_SPACER-w: 700px;">
		<XInfo v-if="room != null" :room="room"/>
	</div>

	<template #footer>
		<div v-if="tab === 'chat'" :class="$style.footer">
			<div class="_gaps">
				<Transition name="fade">
					<div v-show="showIndicator" :class="$style.new">
						<button class="_buttonPrimary" :class="$style.newButton" @click="onIndicatorClick">
							<i class="fas ti-fw fa-arrow-circle-down" :class="$style.newIcon"></i>{{ i18n.ts._chat.newMessage }}
						</button>
					</div>
				</Transition>
				<XForm
					v-if="initialized && (!hasFederatedParticipant || instance.federation !== 'none')"
					:user="user"
					:room="room"
					:participants="isDirectGroup ? directPeers : undefined"
					:replyToId="latestDirectNoteId"
					:class="$style.form"
					@sentFederatedNote="onSentDirectNote"
				/>
			</div>
		</div>
	</template>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { ref, shallowRef, nextTick, useTemplateRef, computed, watch, onMounted, onBeforeUnmount, onDeactivated, onActivated } from 'vue';
import * as Misskey from 'misskey-js';
import { getScrollContainer } from '@@/js/scroll.js';
import { userPage } from '@@/js/user.js';
import XMessage from './XMessage.vue';
import XForm from './room.form.vue';
import XSearch from './room.search.vue';
import XMembers from './room.members.vue';
import XInfo from './room.info.vue';
import MkUserCardMini from '@/components/MkUserCardMini.vue';
import type { MenuItem } from '@/types/menu.js';
import type { PageHeaderItem } from '@/types/page-header.js';
import * as os from '@/os.js';
import { useStream } from '@/stream.js';
import * as sound from '@/utility/sound.js';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import { refreshCurrentAccount } from '@/accounts.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { definePage } from '@/page.js';
import MkButton from '@/components/MkButton.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { useRouter } from '@/router.js';
import MkInfo from '@/components/MkInfo.vue';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';
import { instance } from '@/instance.js';
import { store } from '@/store.js';
import { getPakkiCopy } from '@/utility/pakki-copy.js';
import type { NoteUpdatedEvent } from 'misskey-js/streaming.types.js';
import {
	applyFederatedReactionUpdate,
	getDirectMessageTransport,
	getReadStateKeyForOtherIds,
	isDirectMessageNoteWithParticipants,
	isDirectMessageNoteWithPeer,
	markFederatedDmRead,
	normalizeChatMessage,
	noteToUnifiedMessage,
	parseDirectParticipantsParam,
	serializeDirectParticipantsParam,
} from '@/utility/direct-message.js';
import type { UnifiedChatMessage } from '@/utility/direct-message.js';

const $i = ensureSignin();
const router = useRouter();

const props = defineProps<{
	userId?: string;
	participants?: string;
	roomId?: string;
}>();

export type NormalizedChatMessage = UnifiedChatMessage;

const initializing = ref(false);
const initialized = ref(false);
const fetchError = ref<'notFound' | 'error' | null>(null);
const moreFetching = ref(false);
const messages = shallowRef<UnifiedChatMessage[]>([]);
const canFetchMore = ref(false);
const user = ref<Misskey.entities.UserDetailed | null>(null);
const directPeers = ref<Misskey.entities.UserLite[]>([]);
const room = ref<Misskey.entities.ChatRoom | null>(null);
const isFederated = computed(() => user.value != null && getDirectMessageTransport(user.value) === 'federated');
const parsedParticipantIds = computed(() => parseDirectParticipantsParam(props.participants, $i.id));
const directPeerIds = computed(() => directPeers.value.map((u) => u.id).sort());
const isDirectGroup = computed(() => directPeers.value.length >= 2);
const resolvedSingleUserId = computed(() => props.userId ?? (parsedParticipantIds.value.length === 1 ? parsedParticipantIds.value[0] : undefined));
const hasFederatedParticipant = computed(() =>
	Boolean(user.value && user.value.host != null)
	|| directPeers.value.some((u) => u.host != null),
);
const directPeersMap = computed(() => {
	const map = new Map<string, Misskey.entities.UserLite>();
	if (user.value) map.set(user.value.id, user.value);
	for (const peer of directPeers.value) map.set(peer.id, peer);
	return map;
});
const allDirectParticipants = computed<Misskey.entities.UserLite[]>(() => [$i, ...directPeers.value]);
const latestDirectNoteId = computed(() => {
	for (let i = messages.value.length - 1; i >= 0; i--) {
		if (messages.value[i].transport === 'federated') {
			return messages.value[i].id;
		}
	}
	return null;
});

const connection = ref<
	| Misskey.IChannelConnection<Misskey.Channels['chatUser']>
	| Misskey.IChannelConnection<Misskey.Channels['chatRoom']>
	| null
>(null);
let mainChannelConn: Misskey.IChannelConnection<Misskey.Channels['main']> | null = null;
const capturedNoteIds = new Set<string>();
let streamNoteUpdatedBound = false;
const showIndicator = ref(false);
const timelineEl = useTemplateRef('timelineEl');

const SCROLL_HEAD_THRESHOLD = 200;

function scrollToBottomIfNearHead() {
	if (timelineEl.value == null) return;
	const scrollContainer = getScrollContainer(timelineEl.value);
	if (scrollContainer && -scrollContainer.scrollTop < SCROLL_HEAD_THRESHOLD) {
		scrollContainer.scrollTo({
			top: 0,
			behavior: 'instant',
		});
	}
}

function captureDirectNote(noteId: string) {
	if (!store.s.realtimeMode || capturedNoteIds.has(noteId)) return;
	capturedNoteIds.add(noteId);
	useStream().send('sr', { id: noteId });
}

function mergeMessagesAscending(list: UnifiedChatMessage[]): UnifiedChatMessage[] {
	const byId = new Map<string, UnifiedChatMessage>();
	for (const item of list) {
		byId.set(item.id, item);
	}
	return [...byId.values()].toSorted((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

function appendDirectMessage(message: UnifiedChatMessage, isIncomingFromPeer: boolean) {
	if (messages.value.some((m) => m.id === message.id)) return;
	if (isIncomingFromPeer) {
		sound.playMisskeySfx('chatMessage');
	}

	const shouldStickToBottom = (() => {
		if (timelineEl.value == null) return false;
		const scrollContainer = getScrollContainer(timelineEl.value);
		return scrollContainer != null && -scrollContainer.scrollTop < SCROLL_HEAD_THRESHOLD;
	})();

	messages.value = mergeMessagesAscending([...messages.value, message]);
	captureDirectNote(message.id);
	if (isDirectGroup.value) {
		markFederatedDmRead(getReadStateKeyForOtherIds(directPeerIds.value), message.createdAt);
	} else if (user.value) {
		markFederatedDmRead(user.value.id, message.createdAt);
	}

	if (shouldStickToBottom) {
		nextTick(() => {
			scrollToBottomIfNearHead();
		});
	}
}

function onDirectMention(note: Misskey.entities.Note) {
	if (isDirectGroup.value) {
		if (!isDirectMessageNoteWithParticipants(note, $i.id, directPeerIds.value)) return;
		appendDirectMessage(noteToUnifiedMessage(note, $i, directPeersMap.value), note.userId !== $i.id);
		if (note.userId !== $i.id && !window.document.hidden && isActivated) {
			void misskeyApi('notes/direct-messages', { participantIds: directPeerIds.value, limit: 1 })
				.then(() => refreshCurrentAccount());
		}
		return;
	}
	if (!user.value || !isDirectMessageNoteWithPeer(note, $i.id, user.value.id)) return;
	appendDirectMessage(noteToUnifiedMessage(note, $i, user.value), note.userId !== $i.id);
	if (note.userId !== $i.id && !window.document.hidden && isActivated) {
		void misskeyApi('notes/direct-messages', { userId: user.value.id, limit: 1 })
			.then(() => refreshCurrentAccount());
	}
}

function onSentDirectNote(note: Misskey.entities.Note) {
	if (isDirectGroup.value) {
		appendDirectMessage(noteToUnifiedMessage(note, $i, directPeersMap.value), false);
		return;
	}
	if (!user.value) return;
	appendDirectMessage(noteToUnifiedMessage(note, $i, user.value), false);
}

function resolveActorForNoteReaction(userId: string): Misskey.entities.UserLite {
	if (userId === $i.id) return $i;
	return directPeersMap.value.get(userId) ?? user.value ?? $i;
}

function onNoteUpdated(event: NoteUpdatedEvent) {
	if (!user.value && !isDirectGroup.value) return;
	const index = messages.value.findIndex((m) => m.id === event.id);
	if (index === -1) return;

	if (event.type === 'deleted') {
		onDeleted(event.id);
		return;
	}
	if (event.type === 'reacted') {
		const actor = resolveActorForNoteReaction(event.body.userId);
		const updated = applyFederatedReactionUpdate(messages.value[index], actor, event.body.reaction, true);
		messages.value = messages.value.with(index, updated);
		return;
	}
	if (event.type === 'unreacted') {
		const actor = resolveActorForNoteReaction(event.body.userId);
		const updated = applyFederatedReactionUpdate(messages.value[index], actor, event.body.reaction, false);
		messages.value = messages.value.with(index, updated);
	}
}

function onStreamReconnect() {
	for (const noteId of capturedNoteIds) {
		useStream().send('sr', { id: noteId });
	}
}

function bindDirectStreams(initialNotes: UnifiedChatMessage[]) {
	if (!store.s.realtimeMode) return;
	const stream = useStream();
	if (!streamNoteUpdatedBound) {
		stream.on('noteUpdated', onNoteUpdated);
		stream.on('_connected_', onStreamReconnect);
		streamNoteUpdatedBound = true;
	}
	for (const msg of initialNotes) {
		if (msg.transport === 'federated') {
			captureDirectNote(msg.id);
		}
	}
	if (!mainChannelConn) {
		mainChannelConn = stream.useChannel('main');
		mainChannelConn.on('mention', onDirectMention);
	}
}

function cleanupStreams() {
	connection.value?.dispose();
	connection.value = null;
	if (mainChannelConn) {
		mainChannelConn.dispose();
		mainChannelConn = null;
	}
	const stream = useStream();
	if (streamNoteUpdatedBound) {
		stream.off('noteUpdated', onNoteUpdated);
		stream.off('_connected_', onStreamReconnect);
		streamNoteUpdatedBound = false;
	}
	for (const noteId of capturedNoteIds) {
		stream.send('un', { id: noteId });
	}
	capturedNoteIds.clear();
}

function toFetchError(err: unknown): 'notFound' | 'error' {
	const code = (err as { code?: string } | null)?.code;
	return code === 'NO_SUCH_ROOM' || code === 'NO_SUCH_USER' ? 'notFound' : 'error';
}

async function initialize() {
	const LIMIT = 20;

	if (initializing.value) return;

	cleanupStreams();
	user.value = null;
	directPeers.value = [];
	room.value = null;
	messages.value = [];
	canFetchMore.value = false;
	initializing.value = true;
	initialized.value = false;
	fetchError.value = null;

	const groupIds = parsedParticipantIds.value;
	if (groupIds.length >= 2) {
		const resolvedUsers = await misskeyApi('users/show', { userIds: groupIds }).catch(err => {
			fetchError.value = toFetchError(err);
			return null;
		});

		if (resolvedUsers == null || resolvedUsers.length === 0) {
			fetchError.value = fetchError.value ?? 'notFound';
			initializing.value = false;
			return;
		}

		directPeers.value = resolvedUsers.filter((u) => u.id !== $i.id);
		const notes = await misskeyApi('notes/direct-messages', {
			participantIds: directPeerIds.value,
			limit: LIMIT,
		}).catch(err => {
			fetchError.value = toFetchError(err);
			return null;
		});

		if (notes == null) {
			initializing.value = false;
			return;
		}

		const ordered = notes.map((note) => noteToUnifiedMessage(note, $i, directPeersMap.value)).reverse();
		messages.value = ordered;
		canFetchMore.value = notes.length === LIMIT;
		if (ordered.length > 0) {
			markFederatedDmRead(getReadStateKeyForOtherIds(directPeerIds.value), ordered[ordered.length - 1].createdAt);
		}
		bindDirectStreams(ordered);
	} else if (resolvedSingleUserId.value) {
		const targetUser = await misskeyApi('users/show', { userId: resolvedSingleUserId.value }).catch(err => {
			fetchError.value = toFetchError(err);
			return null;
		});

		if (targetUser == null) {
			initializing.value = false;
			return;
		}

		user.value = targetUser;

		if (getDirectMessageTransport(targetUser) === 'federated') {
			const notes = await misskeyApi('notes/direct-messages', {
				userId: targetUser.id,
				limit: LIMIT,
			}).catch(err => {
				fetchError.value = toFetchError(err);
				return null;
			});

			if (notes == null) {
				initializing.value = false;
				return;
			}

			const ordered = notes.map((note) => noteToUnifiedMessage(note, $i, targetUser)).reverse();
			messages.value = ordered;
			canFetchMore.value = notes.length === LIMIT;
			if (ordered.length > 0) {
				markFederatedDmRead(targetUser.id, ordered[ordered.length - 1].createdAt);
			}
			bindDirectStreams(ordered);
		} else {
			const canLocalChat = $i.policies.chatAvailability !== 'unavailable';
			const [chatMessagesRes, directNotesRes] = await Promise.allSettled([
				canLocalChat
					? misskeyApi('chat/messages/user-timeline', { userId: targetUser.id, limit: LIMIT })
					: Promise.resolve([] as Misskey.entities.ChatMessageLite[]),
				misskeyApi('notes/direct-messages', { userId: targetUser.id, limit: LIMIT }),
			]);

			if (chatMessagesRes.status === 'rejected' && directNotesRes.status === 'rejected') {
				fetchError.value = toFetchError(chatMessagesRes.reason);
				initializing.value = false;
				return;
			}

			const chatList = chatMessagesRes.status === 'fulfilled'
				? chatMessagesRes.value.map((x) => normalizeChatMessage(x, $i, targetUser))
				: [];
			const directList = directNotesRes.status === 'fulfilled'
				? directNotesRes.value.map((note) => noteToUnifiedMessage(note, $i, targetUser))
				: [];

			const merged = mergeMessagesAscending([...chatList, ...directList]);
			messages.value = merged;
			canFetchMore.value = (chatMessagesRes.status === 'fulfilled' && chatMessagesRes.value.length === LIMIT)
				|| (directNotesRes.status === 'fulfilled' && directNotesRes.value.length === LIMIT);
			if (directList.length > 0) {
				const latestDirect = directList.reduce((latest, cur) =>
					new Date(cur.createdAt).getTime() > new Date(latest.createdAt).getTime() ? cur : latest,
				);
				markFederatedDmRead(targetUser.id, latestDirect.createdAt);
			}

			if (canLocalChat) {
				const userConn = useStream().useChannel('chatUser', {
					otherId: targetUser.id,
				});
				userConn.on('message', onMessage);
				userConn.on('deleted', onDeleted);
				userConn.on('react', onReact);
				userConn.on('unreact', onUnreact);
				connection.value = userConn;
			}
			bindDirectStreams(directList);
		}
	} else if (props.roomId) {
		const [rResult, mResult] = await Promise.allSettled([
			misskeyApi('chat/rooms/show', { roomId: props.roomId }),
			misskeyApi('chat/messages/room-timeline', { roomId: props.roomId, limit: LIMIT }),
		]);

		if (rResult.status === 'rejected') {
			fetchError.value = toFetchError(rResult.reason);
			initializing.value = false;
			return;
		}

		const r = rResult.value as Misskey.entities.ChatRoomsShowResponse;

		if (r.invitationExists) {
			const confirm = await os.confirm({
				type: 'question',
				title: r.name,
				text: i18n.ts._chat.youAreNotAMemberOfThisRoomButInvited + '\n' + i18n.ts._chat.doYouAcceptInvitation,
			});
			if (confirm.canceled) {
				initializing.value = false;
				router.push('/chat');
				return;
			} else {
				await os.apiWithDialog('chat/rooms/join', { roomId: r.id });
				initializing.value = false;
				initialize();
				return;
			}
		}

		if (mResult.status === 'rejected') {
			fetchError.value = toFetchError(mResult.reason);
			initializing.value = false;
			return;
		}

		const m = mResult.value as Misskey.entities.ChatMessagesRoomTimelineResponse;

		room.value = r;
		messages.value = m.map(x => normalizeChatMessage(x, $i, null)).reverse();

		if (messages.value.length === LIMIT) {
			canFetchMore.value = true;
		}

		const roomConn = useStream().useChannel('chatRoom', {
			roomId: room.value.id,
		});
		roomConn.on('message', onMessage);
		roomConn.on('deleted', onDeleted);
		roomConn.on('react', onReact);
		roomConn.on('unreact', onUnreact);
		connection.value = roomConn;
	}

	window.document.addEventListener('visibilitychange', onVisibilitychange);

	initialized.value = true;
	initializing.value = false;

	if ($i.hasUnreadChatMessages) {
		void refreshCurrentAccount();
	}
}

let isActivated = true;

onActivated(() => {
	isActivated = true;
});

onDeactivated(() => {
	isActivated = false;
});

watch(() => [props.userId, props.participants, props.roomId], () => {
	if (initialized.value || fetchError.value != null) {
		void initialize();
	}
});

async function fetchMore() {
	const LIMIT = 30;
	const oldest = messages.value[0];
	if (oldest == null) return;

	moreFetching.value = true;

	if (isDirectGroup.value) {
		const notes = await misskeyApi('notes/direct-messages', {
			participantIds: directPeerIds.value,
			limit: LIMIT,
			untilId: oldest.id,
		});
		const olderMessages = notes.map((note) => noteToUnifiedMessage(note, $i, directPeersMap.value)).reverse();
		for (const msg of olderMessages) captureDirectNote(msg.id);
		messages.value = mergeMessagesAscending([...olderMessages, ...messages.value]);
		canFetchMore.value = notes.length === LIMIT;
		moreFetching.value = false;
		return;
	}

	if (isFederated.value && user.value) {
		const notes = await misskeyApi('notes/direct-messages', {
			userId: user.value.id,
			limit: LIMIT,
			untilId: oldest.id,
		});
		const olderMessages = notes.map((note) => noteToUnifiedMessage(note, $i, user.value!)).reverse();
		for (const msg of olderMessages) {
			captureDirectNote(msg.id);
		}
		messages.value = mergeMessagesAscending([...olderMessages, ...messages.value]);
		canFetchMore.value = notes.length === LIMIT;
		moreFetching.value = false;
		return;
	}

	if (user.value) {
		const [chatRes, directRes] = await Promise.all([
			$i.policies.chatAvailability !== 'unavailable'
				? misskeyApi('chat/messages/user-timeline', {
					userId: user.value.id,
					limit: LIMIT,
					untilId: oldest.id,
				})
				: Promise.resolve([] as Misskey.entities.ChatMessageLite[]),
			misskeyApi('notes/direct-messages', {
				userId: user.value.id,
				limit: LIMIT,
				untilId: oldest.id,
			}),
		]);
		const olderChat = chatRes.map((x) => normalizeChatMessage(x, $i, user.value!));
		const olderDirect = directRes.map((note) => noteToUnifiedMessage(note, $i, user.value!));
		for (const msg of olderDirect) captureDirectNote(msg.id);
		messages.value = mergeMessagesAscending([...olderChat, ...olderDirect, ...messages.value]);
		canFetchMore.value = chatRes.length === LIMIT || directRes.length === LIMIT;
		moreFetching.value = false;
		return;
	}

	const newMessages = await misskeyApi('chat/messages/room-timeline', {
		roomId: room.value!.id,
		limit: LIMIT,
		untilId: oldest.id,
	});

	messages.value = [...newMessages.map(x => normalizeChatMessage(x, $i, null)).reverse(), ...messages.value];

	canFetchMore.value = newMessages.length === LIMIT;
	moreFetching.value = false;
}

function onMessage(message: Misskey.entities.ChatMessageLite) {
	sound.playMisskeySfx('chatMessage');

	const shouldStickToBottom = (() => {
		if (timelineEl.value == null) return false;
		const scrollContainer = getScrollContainer(timelineEl.value);
		return scrollContainer != null && -scrollContainer.scrollTop < SCROLL_HEAD_THRESHOLD;
	})();

	messages.value = mergeMessagesAscending([...messages.value, normalizeChatMessage(message, $i, user.value)]);

	if (shouldStickToBottom) {
		nextTick(() => {
			scrollToBottomIfNearHead();
		});
	} else {
		notifyNewMessage();
	}
}

function onDeleted(id: string) {
	const index = messages.value.findIndex(m => m.id === id);
	if (index !== -1) {
		messages.value = messages.value.toSpliced(index, 1);
	}
	if (capturedNoteIds.has(id)) {
		capturedNoteIds.delete(id);
		useStream().send('un', { id });
	}
}

function onFederatedReacted(payload: { messageId: string; reaction: string }) {
	const index = messages.value.findIndex((m) => m.id === payload.messageId);
	if (index === -1) return;
	messages.value = messages.value.with(index, applyFederatedReactionUpdate(messages.value[index], $i, payload.reaction, true));
}

function onFederatedUnreacted(payload: { messageId: string; reaction: string }) {
	const index = messages.value.findIndex((m) => m.id === payload.messageId);
	if (index === -1) return;
	messages.value = messages.value.with(index, applyFederatedReactionUpdate(messages.value[index], $i, payload.reaction, false));
}

function onReact(ctx: Parameters<Misskey.Channels['chatUser']['events']['react']>[0] | Parameters<Misskey.Channels['chatRoom']['events']['react']>[0]) {
	const index = messages.value.findIndex(m => m.id === ctx.messageId);
	if (index === -1) return;
	const message = messages.value[index];
	const added = room.value == null
		? { reaction: ctx.reaction, user: message.fromUserId === $i.id ? user.value! : $i }
		: { reaction: ctx.reaction, user: ctx.user! };
	messages.value = messages.value.with(index, {
		...message,
		reactions: [...message.reactions, added],
	});
}

function onUnreact(ctx: Parameters<Misskey.Channels['chatUser']['events']['unreact']>[0] | Parameters<Misskey.Channels['chatRoom']['events']['unreact']>[0]) {
	const index = messages.value.findIndex(m => m.id === ctx.messageId);
	if (index === -1) return;
	const message = messages.value[index];
	const reactionIndex = message.reactions.findIndex(r => r.reaction === ctx.reaction && r.user.id === ctx.user!.id);
	if (reactionIndex === -1) return;
	messages.value = messages.value.with(index, {
		...message,
		reactions: message.reactions.toSpliced(reactionIndex, 1),
	});
}

function onIndicatorClick() {
	showIndicator.value = false;
}

function notifyNewMessage() {
	showIndicator.value = true;
}

function onVisibilitychange() {
	if (window.document.hidden) return;
}

onMounted(() => {
	initialize();
});

onActivated(() => {
	if (!initialized.value) {
		initialize();
	} else if (isDirectGroup.value && messages.value.length > 0) {
		markFederatedDmRead(getReadStateKeyForOtherIds(directPeerIds.value), messages.value[messages.value.length - 1].createdAt);
	} else if (user.value && messages.value.length > 0) {
		markFederatedDmRead(user.value.id, messages.value[messages.value.length - 1].createdAt);
	}
});

onBeforeUnmount(() => {
	cleanupStreams();
	window.document.removeEventListener('visibilitychange', onVisibilitychange);
});

async function inviteUser() {
	if (room.value == null) return;

	const invitee = await os.selectUser({ includeSelf: false, localOnly: instance.federation === 'none' });
	if (invitee.host != null) {
		const { canceled } = await os.confirm({
			type: 'question',
			text: getPakkiCopy('createGroupConfirmRemote'),
		});
		if (canceled) return;

		const memberships = await misskeyApi('chat/rooms/members', {
			roomId: room.value.id,
			limit: 50,
		});
		const nextPeerIds = [...new Set([
			room.value.ownerId,
			...memberships.map((m) => m.userId),
			invitee.id,
		])].filter((id) => id !== $i.id);
		if (nextPeerIds.length === 1) {
			router.push('/chat/user/:userId', {
				params: { userId: nextPeerIds[0] },
			});
		} else if (nextPeerIds.length > 1) {
			router.push('/chat/direct/:participants', {
				params: { participants: serializeDirectParticipantsParam(nextPeerIds) },
			});
		}
		return;
	}

	await os.apiWithDialog('chat/rooms/invitations/create', {
		roomId: room.value.id,
		userId: invitee.id,
	});
}

async function leaveRoom() {
	if (room.value == null) return;

	const { canceled } = await os.confirm({
		type: 'warning',
		text: i18n.ts.areYouSure,
	});
	if (canceled) return;

	misskeyApi('chat/rooms/leave', {
		roomId: room.value.id,
	});
	router.push('/chat');
}

function showMenu(ev: PointerEvent) {
	const menuItems: MenuItem[] = [];

	if (room.value) {
		if (room.value.ownerId === $i.id) {
			menuItems.push({
				text: i18n.ts._chat.inviteUser,
				icon: 'ti ti-user-plus',
				action: () => {
					inviteUser();
				},
			});
		} else {
			menuItems.push({
				text: i18n.ts._chat.leave,
				icon: 'ti ti-x',
				action: () => {
					leaveRoom();
				},
			});
		}
	}

	os.popupMenu(menuItems, ev.currentTarget ?? ev.target);
}

const tab = ref('chat');

const headerTabs = computed(() => room.value ? [{
	key: 'chat',
	title: i18n.ts._chat.messages,
	icon: 'ti ti-messages',
}, {
	key: 'members',
	title: i18n.ts._chat.members,
	icon: 'ti ti-users',
}, {
	key: 'search',
	title: i18n.ts.search,
	icon: 'ti ti-search',
}, {
	key: 'info',
	title: i18n.ts.info,
	icon: 'ti ti-info-circle',
}] : isDirectGroup.value ? [{
	key: 'chat',
	title: i18n.ts._chat.messages,
	icon: 'ti ti-messages',
}, {
	key: 'members',
	title: getPakkiCopy('groupMembers'),
	icon: 'ti ti-users-group',
}, {
	key: 'search',
	title: i18n.ts.search,
	icon: 'ti ti-search',
}] : [{
	key: 'chat',
	title: i18n.ts._chat.messages,
	icon: 'ti ti-messages',
}, {
	key: 'search',
	title: i18n.ts.search,
	icon: 'ti ti-search',
}]);

const headerActions = computed<PageHeaderItem[]>(() => room.value ? [{
	icon: 'ti ti-dots',
	handler: showMenu,
}] : []);

definePage(computed(() => {
	if (initialized.value) {
		if (isDirectGroup.value) {
			const names = directPeers.value.slice(0, 3).map((u) => u.name || `@${u.username}`);
			const suffix = directPeers.value.length > 3 ? ` (+${directPeers.value.length - 3})` : '';
			return {
				title: `${names.join(', ')}${suffix}`,
				icon: 'ti ti-users-group',
			};
		} else if (user.value) {
			return {
				userName: user.value,
				title: user.value.name ?? user.value.username,
				avatar: user.value,
			};
		} else if (room.value) {
			return {
				title: room.value.name,
				icon: 'ti ti-users',
			};
		} else {
			return {
				title: i18n.ts.directMessage,
			};
		}
	} else {
		return {
			title: i18n.ts.directMessage,
		};
	}
}));
</script>

<style lang="scss" module>
.timeline {
	overflow-anchor: none;
}

.root {
}

.more {
	margin: 0 auto;
}

.footer {
	width: 100%;
	padding-top: 8px;
}

.new {
	width: 100%;
	padding-bottom: 8px;
	text-align: center;
}

.newButton {
	display: inline-block;
	margin: 0;
	padding: 0 12px;
	line-height: 32px;
	font-size: 12px;
	border-radius: 16px;
}

:global(body[data-ui='pakki']) .newButton {
	border-radius: var(--pakki-radius-sm);
	corner-shape: var(--pakki-corner);
}

.newIcon {
	display: inline-block;
	margin-right: 8px;
}

.form {
	margin: 0 auto;
	width: 100%;
	max-width: 700px;
}

.fade-enter-active, .fade-leave-active {
	transition: opacity 0.1s;
}

.fade-enter-from, .fade-leave-to {
	transition: opacity 0.5s;
	opacity: 0;
}

.dateDivider {
	display: flex;
	font-size: 85%;
	align-items: center;
	justify-content: center;
	gap: 0.5em;
	opacity: 0.75;
	border: solid 0.5px var(--MI_THEME-divider);
	border-radius: 999px;
	width: fit-content;
	padding: 0.5em 1em;
	margin: 0 auto;
}
</style>
