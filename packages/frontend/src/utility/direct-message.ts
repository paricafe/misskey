/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { lang } from '@@/js/config.js';
import { miLocalStorage } from '@/local-storage.js';

export type DirectMessageTransport = 'chat' | 'federated';

export type DirectMessageReaction = Misskey.entities.ChatMessageLite['reactions'][number] & {
	user: Misskey.entities.UserLite;
};

export type UnifiedChatMessage = Omit<Misskey.entities.ChatMessageLite, 'fromUser' | 'reactions'> & {
	transport: DirectMessageTransport;
	fromUser: Misskey.entities.UserLite;
	reactions: DirectMessageReaction[];
	noteFiles?: Misskey.entities.DriveFile[];
	reactionEmojis?: Record<string, string>;
	toUser?: Misskey.entities.UserLite | null;
	toRoom?: Misskey.entities.ChatRoom | null;
	isRead?: boolean;
};

export type DirectMessageUserTarget = Pick<Misskey.entities.UserLite, 'id' | 'host'> & {
	canChat?: boolean;
};

export type DirectMessageMeTarget = Pick<Misskey.entities.MeDetailed, 'id' | 'policies'>;

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeReactionKey(reaction: string | null | undefined): string {
	if (!reaction) return '';
	const normalized = reaction.replace(/^:(\w+):$/, ':$1@.:');
	return normalized.includes('\u200d') ? normalized : normalized.replace(/\ufe0f/g, '');
}

export function getDirectMessageTransport(user: Pick<Misskey.entities.UserLite, 'host'>): DirectMessageTransport {
	return user.host == null ? 'chat' : 'federated';
}

export function canAccessDirectMessages(
	me: DirectMessageMeTarget | null | undefined,
	federation: Misskey.entities.MetaDetailed['federation'] | undefined,
): boolean {
	if (me == null) return false;
	return me.policies.chatAvailability !== 'unavailable' || federation !== 'none';
}

export function canDirectMessageUser(
	target: DirectMessageUserTarget | null | undefined,
	me: DirectMessageMeTarget | null | undefined,
	federation: Misskey.entities.MetaDetailed['federation'] | undefined,
): boolean {
	if (me == null || target == null) return false;
	if (target.id === me.id) return false;
	if (target.host == null) {
		return me.policies.chatAvailability === 'available' && target.canChat !== false;
	}
	return federation !== 'none';
}

export function getDirectMessageParticipantIds(
	note: Pick<Misskey.entities.Note, 'userId' | 'visibleUserIds'>,
): string[] {
	const seen = new Set<string>([note.userId]);
	for (const id of note.visibleUserIds ?? []) {
		seen.add(id);
	}
	return [...seen].sort();
}

export function getDirectMessageOtherIds(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
): string[] {
	if (note.visibility !== 'specified') return [];
	const participants = getDirectMessageParticipantIds(note);
	if (participants.length < 2 || !participants.includes(myUserId)) return [];
	return participants.filter((id) => id !== myUserId);
}

export function getDirectMessageConversationKey(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
): string | null {
	const otherIds = getDirectMessageOtherIds(note, myUserId);
	if (otherIds.length === 0) return null;
	if (otherIds.length === 1) return `fed:${otherIds[0]}`;
	const allIds = getDirectMessageParticipantIds(note);
	return `fedGroup:${allIds.join(',')}`;
}

export function getFederatedDirectMessagePeerId(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
): string | null {
	const otherIds = getDirectMessageOtherIds(note, myUserId);
	return otherIds.length === 1 ? otherIds[0] : null;
}

export function isDirectMessageNoteWithPeer(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
	peerId: string,
): boolean {
	return getFederatedDirectMessagePeerId(note, myUserId) === peerId;
}

export function isDirectMessageNoteWithParticipants(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
	peerIds: readonly string[],
): boolean {
	const expected = [...new Set(peerIds.filter((id) => id && id !== myUserId))].sort();
	if (expected.length === 0) return false;
	const actual = getDirectMessageOtherIds(note, myUserId);
	if (actual.length !== expected.length) return false;
	return actual.every((id, index) => id === expected[index]);
}

export function serializeDirectParticipantsParam(peerIds: readonly string[]): string {
	return [...new Set(peerIds.filter(Boolean))].sort().join(',');
}

export function makeDirectConversationPath(peerIds: readonly string[]): string {
	const serialized = serializeDirectParticipantsParam(peerIds);
	if (!serialized.includes(',') && serialized !== '') {
		return `/chat/user/${serialized}`;
	}
	return `/chat/direct/${serialized}`;
}

export function parseDirectParticipantsParam(
	param: string | null | undefined,
	myUserId: string,
): string[] {
	if (!param) return [];
	const decoded = decodeURIComponent(param);
	return [...new Set(decoded.split(',').map((s) => s.trim()).filter((id) => id !== '' && id !== myUserId))].sort();
}

export function getReadStateKeyForOtherIds(otherIds: readonly string[]): string {
	const sorted = [...new Set(otherIds.filter(Boolean))].sort();
	if (sorted.length === 1) return sorted[0];
	return `group:${sorted.join(',')}`;
}

export function formatCanonicalMention(recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'>): string {
	return recipient.host == null ? `@${recipient.username}` : `@${recipient.username}@${recipient.host}`;
}

export function formatFederatedDirectMessageText(
	text: string,
	recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'>,
): string {
	return formatGroupDirectMessageText(text, [recipient]);
}

export function formatGroupDirectMessageText(
	text: string,
	recipients: readonly Pick<Misskey.entities.UserLite, 'username' | 'host'>[],
): string {
	const trimmed = text.trim();
	const prefixMentions: string[] = [];
	const seen = new Set<string>();

	for (const recipient of recipients) {
		const canonical = formatCanonicalMention(recipient);
		const normalizedKey = canonical.toLowerCase();
		if (seen.has(normalizedKey)) continue;
		seen.add(normalizedKey);
		const hasMention = trimmed !== '' && new RegExp(`(?:^|\\s)${escapeRegExp(canonical)}(?:\\s|$)`, 'i').test(trimmed);
		if (!hasMention) {
			prefixMentions.push(canonical);
		}
	}

	if (prefixMentions.length === 0) return trimmed;
	if (!trimmed) return prefixMentions.join(' ');
	return `${prefixMentions.join(' ')} ${trimmed}`;
}

export function stripLeadingDirectMention(
	text: string | null | undefined,
	recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'> | null | undefined,
): string {
	return recipient ? stripLeadingDirectMentions(text, [recipient]) : (text ?? '');
}

export function stripLeadingDirectMentions(
	text: string | null | undefined,
	recipients: readonly Pick<Misskey.entities.UserLite, 'username' | 'host'>[],
): string {
	if (!text) return '';
	if (recipients.length === 0) return text;

	let remaining = text;
	const patterns = recipients.map(
		(recipient) => new RegExp(`^@${escapeRegExp(recipient.username)}(?:@[^\\s]+)?(?:\\s+|$)`, 'i'),
	);

	let changed = true;
	while (changed && remaining.length > 0) {
		changed = false;
		for (const pattern of patterns) {
			const next = remaining.replace(pattern, '');
			if (next !== remaining) {
				remaining = next;
				changed = true;
			}
		}
	}

	return remaining;
}

export function normalizeChatMessage(
	message: Misskey.entities.ChatMessageLite | Misskey.entities.ChatMessage,
	me: Misskey.entities.UserLite,
	peer: Misskey.entities.UserLite | null,
): UnifiedChatMessage {
	const fallbackUser = message.fromUser ?? (message.fromUserId === me.id ? me : peer ?? me);
	return {
		...message,
		transport: 'chat',
		fromUser: fallbackUser,
		reactions: message.reactions.map((record) => ({
			...record,
			user: record.user ?? (message.fromUserId === me.id ? peer ?? me : me),
		})),
	};
}

export function noteToUnifiedMessage(
	note: Misskey.entities.Note,
	me: Misskey.entities.UserLite,
	peerOrMap: Misskey.entities.UserLite | ReadonlyMap<string, Misskey.entities.UserLite>,
): UnifiedChatMessage {
	const peersById: ReadonlyMap<string, Misskey.entities.UserLite> = peerOrMap instanceof Map
		? peerOrMap
		: ('get' in peerOrMap ? peerOrMap : new Map<string, Misskey.entities.UserLite>([[peerOrMap.id, peerOrMap]]));
	const otherIds = getDirectMessageOtherIds(note, me.id);
	const isSinglePeer = otherIds.length === 1;
	const singlePeer = isSinglePeer ? (peersById.get(otherIds[0]) ?? (note.userId !== me.id ? note.user : null)) : null;
	const isMe = note.userId === me.id;

	const mentionTargets: Pick<Misskey.entities.UserLite, 'username' | 'host'>[] = isMe
		? otherIds.map((id) => peersById.get(id)).filter((u): u is Misskey.entities.UserLite => u != null)
		: [me, ...otherIds.filter((id) => id !== note.userId).map((id) => peersById.get(id)).filter((u): u is Misskey.entities.UserLite => u != null)];

	const normalizedMyReaction = normalizeReactionKey(note.myReaction);
	const reactions: DirectMessageReaction[] = [];
	let matchedMyReaction = false;

	const fallbackReactionUser = isMe ? (singlePeer ?? note.user) : note.user;
	for (const [reaction, rawCount] of Object.entries(note.reactions ?? {})) {
		if (rawCount <= 0) continue;
		const normalizedKey = normalizeReactionKey(reaction);
		const isMine = normalizedMyReaction !== '' && !matchedMyReaction && normalizedKey === normalizedMyReaction;
		if (isMine) {
			matchedMyReaction = true;
			reactions.push({ reaction, user: me });
		}
		const remaining = isMine ? rawCount - 1 : rawCount;
		if (remaining > 0) {
			reactions.push({ reaction, user: fallbackReactionUser });
		}
	}

	const files = note.files ?? [];
	const toUser = isSinglePeer ? (isMe ? singlePeer : me) : null;
	const readKey = otherIds.length > 0
		? getReadStateKeyForOtherIds(otherIds)
		: (singlePeer?.id ?? note.userId);

	return {
		id: note.id,
		createdAt: note.createdAt,
		fromUserId: note.userId,
		fromUser: note.user,
		toUserId: toUser?.id ?? null,
		toUser,
		toRoomId: null,
		toRoom: null,
		text: stripLeadingDirectMentions(note.text, mentionTargets) || null,
		fileId: files[0]?.id ?? null,
		file: files[0] ?? null,
		noteFiles: files,
		reactions,
		reactionEmojis: note.reactionEmojis,
		transport: 'federated',
		isRead: isMe || isFederatedDmRead(readKey, note.createdAt),
	};
}

export function applyFederatedReactionUpdate(
	message: UnifiedChatMessage,
	actor: Misskey.entities.UserLite,
	reaction: string,
	added: boolean,
): UnifiedChatMessage {
	const targetKey = normalizeReactionKey(reaction);
	const withoutActor = added
		? message.reactions.filter((r) => r.user.id !== actor.id)
		: message.reactions.filter((r) => !(r.user.id === actor.id && (targetKey === '' || normalizeReactionKey(r.reaction) === targetKey)));

	if (!added) {
		return {
			...message,
			reactions: withoutActor,
		};
	}

	return {
		...message,
		reactions: [...withoutActor, { reaction, user: actor }],
	};
}

function readLastReadMap(): Record<string, number> {
	try {
		const raw = miLocalStorage.getItem('federatedDmLastRead');
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as Record<string, number>;
		}
	} catch {
	}
	return {};
}

export function markFederatedDmRead(conversationKey: string, createdAt: string | number): void {
	const ms = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
	if (!Number.isFinite(ms)) return;
	const map = readLastReadMap();
	const nextMs = Math.max(map[conversationKey] ?? 0, ms);
	if (map[conversationKey] === nextMs) return;
	map[conversationKey] = nextMs;
	miLocalStorage.setItem('federatedDmLastRead', JSON.stringify(map));
}

export function isFederatedDmRead(conversationKey: string, createdAt: string | number): boolean {
	const ms = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
	if (!Number.isFinite(ms)) return true;
	const map = readLastReadMap();
	return (map[conversationKey] ?? 0) >= ms;
}

type DirectMessageCopyEntry = {
	zh: string;
	zhTw: string;
	ja: string;
	en: string;
};

const DIRECT_MESSAGE_COPY = {
	startConversation: {
		zh: '发起私信',
		zhTw: '發起私訊',
		ja: '会話を作成',
		en: 'Start conversation',
	},
	selectParticipantsHint: {
		zh: '搜索并选择 1 位或多位成员（支持跨站组合）',
		zhTw: '搜尋並選擇 1 位或多位成員（支援跨站組合）',
		ja: '1人以上のユーザーを選択（リモート連携対応）',
		en: 'Select one or more users (local or federated)',
	},
	groupNameOptional: {
		zh: '群聊名称（纯本站多人时生效）',
		zhTw: '群組名稱（純本站多人時生效）',
		ja: 'グループ名（ローカル複数人の場合）',
		en: 'Group name (for local rooms)',
	},
	createGroupConfirmRemote: {
		zh: '远端用户无法加入纯本站聊天室，也无法查看此前的站内历史。是否改为用当前成员与对方新建跨站多人私信？',
		zhTw: '遠端使用者無法加入純本站聊天室，也無法查看此前的站內歷史。是否改為用目前成員與對方建立跨站多人私訊？',
		ja: '外部サーバーのユーザーをローカルグループに招待することはできないため、現在のメンバーと新しい複数人メッセージを作成しますか？（過去の履歴は引き継がれません）',
		en: 'Remote users cannot join local rooms or view past room history. Create a new cross-instance group DM with the current members instead?',
	},
	groupMembers: {
		zh: '对话成员',
		zhTw: '對話成員',
		ja: '参加メンバー',
		en: 'Members',
	},
	pendingInvitations: {
		zh: '待处理群聊邀请',
		zhTw: '待處理群組邀請',
		ja: '保留中の招待',
		en: 'Pending room invitations',
	},
} satisfies Record<string, DirectMessageCopyEntry>;

export type DirectMessageCopyKey = keyof typeof DIRECT_MESSAGE_COPY;

export function getDirectMessageCopy(key: DirectMessageCopyKey): string {
	const entry = DIRECT_MESSAGE_COPY[key];
	const code = (lang ?? 'en-US').toLowerCase();
	if (code.startsWith('zh-tw') || code.startsWith('zh-hk') || code.startsWith('zh-hant')) {
		return entry.zhTw;
	}
	if (code.startsWith('zh')) {
		return entry.zh;
	}
	if (code.startsWith('ja')) {
		return entry.ja;
	}
	return entry.en;
}
