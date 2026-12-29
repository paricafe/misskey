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
						<XMessage :message="message" @deleted="onDeleted" @reacted="onMessageReacted" @unreacted="onMessageUnreacted"/>
					</div>
				</MkVirtualList>
			</div>

			<div v-if="showOtherUnavailableWarn">
				<MkInfo warn>{{ i18n.ts._chat.chatNotAvailableInOtherAccount }}</MkInfo>
			</div>

			<MkInfo v-if="room && $i.policies.chatAvailability !== 'available'" warn>{{ $i.policies.chatAvailability === 'readonly' ? i18n.ts._chat.chatIsReadOnlyForThisAccountOrServer : i18n.ts._chat.chatNotAvailableForThisAccountOrServer }}</MkInfo>
		</div>
	</div>

	<div v-else-if="tab === 'search'" class="_spacer" style="--MI_SPACER-w: 700px;">
		<XSearch :userId="user?.id ?? userId" :roomId="room?.id ?? roomId" :peer="user" :directPeers="directPeers" :isFederated="isFederated"/>
	</div>

	<div v-else-if="tab === 'members'" class="_spacer" style="--MI_SPACER-w: 700px;">
		<XMembers v-if="room != null" :room="room" @inviteUser="inviteUser"/>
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
					v-if="initialized"
					:user="user"
					:room="room"
					:directPeers="directPeers"
					:latestDirectNoteId="latestDirectNoteId"
					:disabled="formDisabled"
					:class="$style.form"
					@sent="onSent"
				/>
			</div>
		</div>
	</template>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { ref, isShallow, shallowReactive, shallowRef, toRaw, nextTick, useTemplateRef, computed, onMounted, onBeforeUnmount, onDeactivated, onActivated } from 'vue';
import * as Misskey from 'misskey-js';
import { getScrollContainer } from '@@/js/scroll.js';
import XMessage from './XMessage.vue';
import XForm from './room.form.vue';
import XSearch from './room.search.vue';
import XMembers from './room.members.vue';
import XInfo from './room.info.vue';
import type { MenuItem } from '@/types/menu.js';
import type { PageHeaderItem } from '@/types/page-header.js';
import type { NormalizedChatMessage } from '@/utility/unified-chat.js';
import * as os from '@/os.js';
import { useStream } from '@/stream.js';
import * as sound from '@/utility/sound.js';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { definePage } from '@/page.js';
import MkButton from '@/components/MkButton.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { useRouter } from '@/router.js';
import MkInfo from '@/components/MkInfo.vue';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';
import { instance } from '@/instance.js';
import { refreshCurrentAccount } from '@/accounts.js';
import { store } from '@/store.js';
import {
	applyUnifiedReactionUpdate,
	buildGroupEntryTitle,
	getDirectMessageTransport,
	getReadStateKeyForOtherIds,
	isDirectMessageNoteWithParticipants,
	isDirectMessageNoteWithPeer,
	markFederatedDmRead,
	mergeChatMessagesAscending,
	normalizeChatMessage,
	noteToUnifiedMessage,
	parseDirectParticipantsParam,
	
} from '@/utility/unified-chat.js';

export type { NormalizedChatMessage };

const $i = ensureSignin();
const router = useRouter();

const props = defineProps<{
	userId?: string;
	roomId?: string;
	participants?: string;
}>();

const initializing = ref(false);
const initialized = ref(false);
const fetchError = ref<'notFound' | 'error' | null>(null);
const moreFetching = ref(false);
const messages = shallowRef<NormalizedChatMessage[]>([]);
const canFetchMore = ref(false);
const canFetchMoreChat = ref(false);
const canFetchMoreDirect = ref(false);

function toShallowReactivePeer(target: Misskey.entities.UserDetailed | null): Misskey.entities.UserDetailed | null {
	if (target == null) return null;
	return isShallow(target) ? target : shallowReactive({ ...toRaw(target) });
}

const user = shallowRef<Misskey.entities.UserDetailed | null>(null);
const directParticipantIds = shallowRef<string[]>([]);
const directPeers = shallowRef<Misskey.entities.UserLite[]>([]);
const room = shallowRef<Misskey.entities.ChatRoom | null>(null);
const connection = shallowRef<Misskey.IChannelConnection<Misskey.Channels['chatUser']> | Misskey.IChannelConnection<Misskey.Channels['chatRoom']> | null>(null);
const mainConnection = shallowRef<Misskey.IChannelConnection<Misskey.Channels['main']> | null>(null);
const showIndicator = ref(false);
const timelineEl = useTemplateRef('timelineEl');

const canLocalChat = computed(() => $i.policies.chatAvailability !== 'unavailable');
const isFederated = computed(() => user.value != null && getDirectMessageTransport(user.value) === 'federated');
const isDirectGroup = computed(() => directParticipantIds.value.length >= 2);
const directPeerIds = computed(() => directParticipantIds.value);
const directPeersMap = computed(() => new Map<string, Misskey.entities.UserLite>(directPeers.value.map(u => [u.id, u])));
const hasFederatedParticipant = computed(() => isFederated.value || directPeers.value.some(u => u.host != null));
const showOtherUnavailableWarn = computed(() => (
	(hasFederatedParticipant.value && instance.federation === 'none')
	|| (user.value != null && !isFederated.value && !user.value.canChat && $i.policies.chatAvailability === 'available')
));
const formDisabled = computed(() => (
	showOtherUnavailableWarn.value
	|| (room.value != null && $i.policies.chatAvailability !== 'available')
));
const latestDirectNoteId = computed<string | null>(() => {
	for (let i = messages.value.length - 1; i >= 0; i--) {
		const m = messages.value[i];
		if (m && m.transport === 'federated') return m.id;
	}
	return null;
});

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

function normalizeMessage(message: Misskey.entities.ChatMessageLite | Misskey.entities.ChatMessage): NormalizedChatMessage {
	return normalizeChatMessage(message, $i, user.value);
}

function toFetchError(err: unknown): 'notFound' | 'error' {
	const code = (err as { code?: string } | null)?.code;
	return code === 'NO_SUCH_ROOM' || code === 'NO_SUCH_USER' ? 'notFound' : 'error';
}

function appendUnifiedMessage(incoming: NormalizedChatMessage, playSfx: boolean) {
	if (playSfx) {
		sound.playMisskeySfx('chatMessage');
	}

	const shouldStickToBottom = (() => {
		if (timelineEl.value == null) return true;
		const scrollContainer = getScrollContainer(timelineEl.value);
		return scrollContainer != null && -scrollContainer.scrollTop < SCROLL_HEAD_THRESHOLD;
	})();

	if (messages.value.some(m => m.id === incoming.id)) {
		return;
	}

	messages.value = mergeChatMessagesAscending([...messages.value, incoming]);

	if (shouldStickToBottom) {
		nextTick(() => {
			scrollToBottomIfNearHead();
		});
	}
}

let pendingNativeReadId: string | null = null;
let pendingDirectRead: { readKey: string; createdAt: string } | null = null;

function ackDirectRead(readKey: string, createdAt: string) {
	markFederatedDmRead($i.id, readKey, createdAt);
	void misskeyApi('notes/direct-messages', isDirectGroup.value
		? { participantIds: directPeerIds.value, limit: 1 }
		: { userId: user.value!.id, limit: 1 }).then(() => {
		syncUnreadBadgeIfNonRealtime();
	}).catch(() => {});
}

function flushPendingReadAcks() {
	if (window.document.hidden || !isActivated) return;
	if (pendingNativeReadId != null) {
		const id = pendingNativeReadId;
		pendingNativeReadId = null;
		connection.value?.send('read', { id });
	}
	if (pendingDirectRead != null) {
		const pending = pendingDirectRead;
		pendingDirectRead = null;
		ackDirectRead(pending.readKey, pending.createdAt);
	}
}

function subscribeMainMentions() {
	mainConnection.value?.dispose();
	const mainConn = useStream().useChannel('main');
	mainConn.on('mention', onMainDirectNote);
	mainConn.on('reply', onMainDirectNote);
	mainConn.on('renote', onMainDirectNote);
	mainConnection.value = mainConn;
}

function onMainDirectNote(note: Misskey.entities.Note) {
	const matchedGroup = isDirectGroup.value && isDirectMessageNoteWithParticipants(note, $i.id, directPeerIds.value);
	const matchedUser = !isDirectGroup.value && user.value != null && isDirectMessageNoteWithPeer(note, $i.id, user.value.id);
	if (!matchedGroup && !matchedUser) return;
	if (messages.value.some(m => m.id === note.id)) return;

	const unified = noteToUnifiedMessage(note, $i, isDirectGroup.value ? directPeersMap.value : user.value!);
	appendUnifiedMessage(unified, note.userId !== $i.id);

	const readKey = isDirectGroup.value ? getReadStateKeyForOtherIds(directPeerIds.value) : user.value!.id;
	if (note.userId === $i.id) {
		markFederatedDmRead($i.id, readKey, unified.createdAt);
	} else if (window.document.hidden || !isActivated) {
		const prevMs = pendingDirectRead ? Date.parse(pendingDirectRead.createdAt) : -Infinity;
		const nextMs = Date.parse(unified.createdAt);
		if (!pendingDirectRead || !Number.isFinite(prevMs) || (Number.isFinite(nextMs) && nextMs >= prevMs)) {
			pendingDirectRead = { readKey, createdAt: unified.createdAt };
		}
	} else {
		ackDirectRead(readKey, unified.createdAt);
	}
}

function syncUnreadBadgeIfNonRealtime() {
	if (!store.s.realtimeMode && ($i.hasUnreadChatMessages || Boolean($i.hasUnreadDirectMessages))) {
		void refreshCurrentAccount().catch(() => {});
	}
}

async function initialize() {
	const LIMIT = 20;

	if (initializing.value) return;

	initializing.value = true;
	initialized.value = false;
	fetchError.value = null;
	canFetchMore.value = false;
	canFetchMoreChat.value = false;
	canFetchMoreDirect.value = false;
	user.value = null;
	directParticipantIds.value = [];
	directPeers.value = [];
	room.value = null;
	pendingNativeReadId = null;
	pendingDirectRead = null;
	connection.value?.dispose();
	connection.value = null;
	mainConnection.value?.dispose();
	mainConnection.value = null;

	const parsedParticipantIds = parseDirectParticipantsParam(props.participants, $i.id);
	const resolvedUserId = props.userId ?? (parsedParticipantIds.length === 1 ? parsedParticipantIds[0] : undefined);

	if (parsedParticipantIds.length >= 2) {
		const [users, notes] = await Promise.all([
			misskeyApi('users/show', { userIds: parsedParticipantIds }).catch(err => {
				fetchError.value = toFetchError(err);
				return null;
			}),
			misskeyApi('notes/direct-messages', { participantIds: parsedParticipantIds, limit: LIMIT }).catch(err => {
				fetchError.value = toFetchError(err);
				return null;
			}),
		]);
		if (notes == null) {
			initializing.value = false;
			return;
		}
		const others = (users ?? []).filter(u => u.id !== $i.id);
		if (others.length === 0 && notes.length === 0) {
			fetchError.value = 'notFound';
			initializing.value = false;
			return;
		}
		directParticipantIds.value = parsedParticipantIds;
		directPeers.value = others;
		const peersMap = new Map<string, Misskey.entities.UserLite>(others.map(u => [u.id, u]));
		const ordered = notes.map(n => noteToUnifiedMessage(n, $i, peersMap)).reverse();
		messages.value = ordered;
		canFetchMore.value = notes.length === LIMIT;
		canFetchMoreDirect.value = notes.length === LIMIT;
		if (ordered.length > 0) {
			markFederatedDmRead($i.id, getReadStateKeyForOtherIds(parsedParticipantIds), ordered[ordered.length - 1]!.createdAt);
		}
		syncUnreadBadgeIfNonRealtime();
		subscribeMainMentions();
	} else if (resolvedUserId) {
		const targetUser = await misskeyApi('users/show', { userId: resolvedUserId }).catch(err => {
			fetchError.value = toFetchError(err);
			return null;
		});

		if (targetUser == null) {
			initializing.value = false;
			return;
		}

		user.value = toShallowReactivePeer(targetUser);

		if (getDirectMessageTransport(targetUser) === 'federated') {
			const notes = await misskeyApi('notes/direct-messages', { userId: targetUser.id, limit: LIMIT }).catch(err => {
				fetchError.value = toFetchError(err);
				return null;
			});

			if (notes == null) {
				initializing.value = false;
				return;
			}

			const ordered = notes.map(n => noteToUnifiedMessage(n, $i, targetUser)).reverse();
			messages.value = ordered;
			canFetchMore.value = notes.length === LIMIT;
			canFetchMoreDirect.value = notes.length === LIMIT;
			if (ordered.length > 0) {
				markFederatedDmRead($i.id, targetUser.id, ordered[ordered.length - 1]!.createdAt);
			}
			syncUnreadBadgeIfNonRealtime();
			subscribeMainMentions();
		} else {
			const [chatRes, directRes] = await Promise.allSettled([
				canLocalChat.value
					? misskeyApi('chat/messages/user-timeline', { userId: targetUser.id, limit: LIMIT })
					: Promise.resolve([] as Misskey.entities.ChatMessageLite[]),
				misskeyApi('notes/direct-messages', { userId: targetUser.id, limit: LIMIT }),
			]);

			if (chatRes.status === 'rejected' && directRes.status === 'rejected') {
				fetchError.value = toFetchError(chatRes.reason);
				initializing.value = false;
				return;
			}

			const chatList = chatRes.status === 'fulfilled'
				? chatRes.value.map(x => normalizeMessage(x))
				: [];
			const directList = directRes.status === 'fulfilled'
				? directRes.value.map(n => noteToUnifiedMessage(n, $i, targetUser))
				: [];

			if (directList.length > 0) {
				const latestDirect = directList.reduce((a, b) => (new Date(b.createdAt).getTime() > new Date(a.createdAt).getTime() ? b : a));
				markFederatedDmRead($i.id, targetUser.id, latestDirect.createdAt);
			}

			messages.value = mergeChatMessagesAscending([...chatList, ...directList]);
			canFetchMoreChat.value = chatRes.status === 'fulfilled' && chatRes.value.length === LIMIT;
			canFetchMoreDirect.value = directRes.status === 'fulfilled' && directRes.value.length === LIMIT;
			canFetchMore.value = canFetchMoreChat.value || canFetchMoreDirect.value;
			syncUnreadBadgeIfNonRealtime();

			if (canLocalChat.value) {
				connection.value = useStream().useChannel('chatUser', {
					otherId: targetUser.id,
				});
				connection.value.on('message', onMessage);
				connection.value.on('deleted', onDeleted);
				connection.value.on('react', onReact);
				connection.value.on('unreact', onUnreact);
			}
			subscribeMainMentions();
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
		messages.value = m.map(x => normalizeMessage(x)).reverse();

		if (messages.value.length === LIMIT) {
			canFetchMore.value = true;
		}
		syncUnreadBadgeIfNonRealtime();

		connection.value = useStream().useChannel('chatRoom', {
			roomId: room.value.id,
		});
		connection.value.on('message', onMessage);
		connection.value.on('deleted', onDeleted);
		connection.value.on('react', onReact);
		connection.value.on('unreact', onUnreact);
	}

	initialized.value = true;
	initializing.value = false;
}

let isActivated = true;

onActivated(() => {
	isActivated = true;
	if (!initialized.value) {
		initialize();
	} else {
		flushPendingReadAcks();
	}
});

onDeactivated(() => {
	isActivated = false;
});

async function fetchMore() {
	const LIMIT = 30;
	const oldest = messages.value[0];
	if (oldest == null) return;

	moreFetching.value = true;

	try {
		if (isDirectGroup.value || (isFederated.value && user.value)) {
			const notes = await misskeyApi('notes/direct-messages', isDirectGroup.value
				? { participantIds: directPeerIds.value, limit: LIMIT, untilId: oldest.id }
				: { userId: user.value!.id, limit: LIMIT, untilId: oldest.id });
			const older = notes.map(n => noteToUnifiedMessage(n, $i, isDirectGroup.value ? directPeersMap.value : user.value!));
			messages.value = mergeChatMessagesAscending([...older, ...messages.value]);
			canFetchMoreDirect.value = notes.length === LIMIT;
			canFetchMore.value = canFetchMoreDirect.value;
		} else if (user.value) {
			const oldestChat = messages.value.find(m => m.transport !== 'federated');
			const oldestDirect = messages.value.find(m => m.transport === 'federated');
			const shouldFetchChat = canLocalChat.value && canFetchMoreChat.value && oldestChat != null;
			const shouldFetchDirect = canFetchMoreDirect.value && oldestDirect != null;
			const [chatRes, directRes] = await Promise.all([
				shouldFetchChat
					? misskeyApi('chat/messages/user-timeline', { userId: user.value.id, limit: LIMIT, untilId: oldestChat.id })
					: Promise.resolve(null),
				shouldFetchDirect
					? misskeyApi('notes/direct-messages', { userId: user.value.id, limit: LIMIT, untilId: oldestDirect.id })
					: Promise.resolve(null),
			]);
			const olderChat = (chatRes ?? []).map(x => normalizeMessage(x));
			const olderDirect = (directRes ?? []).map(n => noteToUnifiedMessage(n, $i, user.value!));
			messages.value = mergeChatMessagesAscending([...olderChat, ...olderDirect, ...messages.value]);
			canFetchMoreChat.value = chatRes != null && chatRes.length === LIMIT;
			canFetchMoreDirect.value = directRes != null && directRes.length === LIMIT;
			canFetchMore.value = canFetchMoreChat.value || canFetchMoreDirect.value;
		} else if (room.value) {
			const newMessages = await misskeyApi('chat/messages/room-timeline', {
				roomId: room.value.id,
				limit: LIMIT,
				untilId: oldest.id,
			});
			messages.value = [...newMessages.map(x => normalizeMessage(x)).reverse(), ...messages.value];
			canFetchMore.value = newMessages.length === LIMIT;
		}
	} finally {
		moreFetching.value = false;
	}
}

function onSent(sentMessage: NormalizedChatMessage) {
	appendUnifiedMessage(sentMessage, false);
}

function replaceItemAt<T>(items: readonly T[], index: number, next: T): T[] {
	return items.map((item, i) => (i === index ? next : item));
}

function removeItemAt<T>(items: readonly T[], index: number): T[] {
	return items.filter((_, i) => i !== index);
}

function onMessageReacted(payload: { messageId: string; reaction: string }) {
	const index = messages.value.findIndex(m => m.id === payload.messageId);
	if (index === -1) return;
	const target = messages.value[index]!;
	if (target.transport !== 'federated') return;
	messages.value = replaceItemAt(messages.value, index, applyUnifiedReactionUpdate(target, $i, payload.reaction, true));
}

function onMessageUnreacted(payload: { messageId: string; reaction: string }) {
	const index = messages.value.findIndex(m => m.id === payload.messageId);
	if (index === -1) return;
	const target = messages.value[index]!;
	if (target.transport !== 'federated') return;
	messages.value = replaceItemAt(messages.value, index, applyUnifiedReactionUpdate(target, $i, payload.reaction, false));
}

function onMessage(message: Misskey.entities.ChatMessageLite) {
	appendUnifiedMessage(normalizeMessage(message), true);

	if (message.fromUserId !== $i.id) {
		if (!window.document.hidden && isActivated) {
			connection.value?.send('read', {
				id: message.id,
			});
		} else {
			pendingNativeReadId = message.id;
		}
	}
}

function onDeleted(id: string) {
	const index = messages.value.findIndex(m => m.id === id);
	if (index !== -1) {
		messages.value = removeItemAt(messages.value, index);
	}
}

function onReact(ctx: Parameters<Misskey.Channels['chatUser']['events']['react']>[0] | Parameters<Misskey.Channels['chatRoom']['events']['react']>[0]) {
	const index = messages.value.findIndex(m => m.id === ctx.messageId);
	if (index === -1) return;
	const message = messages.value[index];
	const added = room.value == null
		? { reaction: ctx.reaction, user: message.fromUserId === $i.id ? user.value! : $i }
		: { reaction: ctx.reaction, user: ctx.user! };
	messages.value = replaceItemAt(messages.value, index, {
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
	messages.value = replaceItemAt(messages.value, index, {
		...message,
		reactions: removeItemAt(message.reactions, reactionIndex),
	});
}

function onIndicatorClick() {
	showIndicator.value = false;
}

function notifyNewMessage() {
	showIndicator.value = true;
}

function onVisibilitychange() {
	flushPendingReadAcks();
}

onMounted(() => {
	window.document.addEventListener('visibilitychange', onVisibilitychange);
	initialize();
});

onBeforeUnmount(() => {
	connection.value?.dispose();
	mainConnection.value?.dispose();
	window.document.removeEventListener('visibilitychange', onVisibilitychange);
});

async function inviteUser() {
	if (room.value == null) return;

	const invitee = await os.selectUser({ includeSelf: false, localOnly: true });
	os.apiWithDialog('chat/rooms/invitations/create', {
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
}] : [{
	key: 'chat',
	title: i18n.ts._chat.messages,
	icon: 'ti ti-messages',
}, {
	key: 'search',
	title: i18n.ts.search,
	icon: 'ti ti-search',
}]);

const headerActions = computed<PageHeaderItem[]>(() => [{
	icon: 'ti ti-dots',
	handler: showMenu,
}]);

definePage(computed(() => {
	if (initialized.value) {
		if (user.value) {
			return {
				userName: user.value,
				title: user.value.name ?? user.value.username,
				avatar: user.value,
			};
		} else if (isDirectGroup.value) {
			return {
				title: buildGroupEntryTitle(directPeers.value),
				icon: 'ti ti-users',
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

.newIcon {
	display: inline-block;
	margin-right: 8px;
}

.footer {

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
