/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { normalizeReactionKey } from './emojis.js';
import { readJson, writeJson } from './storage.js';
import type { entities } from 'misskey-js';

export type DirectMessageTransport = 'chat' | 'federated';

export type DirectMessageReaction = entities.ChatMessageLite['reactions'][number] & {
	user: entities.UserLite;
};

export type UnifiedChatMessage = Omit<entities.ChatMessageLite, 'fromUser' | 'reactions'> & {
	transport: DirectMessageTransport;
	fromUser: entities.UserLite;
	reactions: DirectMessageReaction[];
	noteFiles?: entities.DriveFile[];
	reactionEmojis?: Record<string, string>;
	toUser?: entities.UserLite | null;
	toRoom?: entities.ChatRoom | null;
	isRead?: boolean;
};

export type DirectMessageUserTarget = Pick<entities.UserLite, 'id' | 'host'> & {
	canChat?: boolean;
};

export type DirectMessageMeTarget = Pick<entities.MeDetailed, 'id' | 'policies'>;

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getDirectMessageTransport(user: Pick<entities.UserLite, 'host'>): DirectMessageTransport {
	return user.host == null ? 'chat' : 'federated';
}

export function canAccessDirectMessages(
	me: DirectMessageMeTarget | null | undefined,
	federation: entities.MetaDetailed['federation'] | undefined,
): boolean {
	if (me == null) return false;
	return me.policies.chatAvailability !== 'unavailable' || federation !== 'none';
}

export function canDirectMessageUser(
	target: DirectMessageUserTarget | null | undefined,
	me: DirectMessageMeTarget | null | undefined,
	federation: entities.MetaDetailed['federation'] | undefined,
): boolean {
	if (me == null || target == null) return false;
	if (target.id === me.id) return false;
	if (target.host == null) {
		return me.policies.chatAvailability === 'available' && target.canChat !== false;
	}
	return federation !== 'none';
}

export function getDirectMessageParticipantIds(
	note: Pick<entities.Note, 'userId' | 'visibleUserIds'>,
): string[] {
	const seen = new Set<string>([note.userId]);
	for (const id of note.visibleUserIds ?? []) {
		seen.add(id);
	}
	return [...seen].sort();
}

export function getDirectMessageOtherIds(
	note: Pick<entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
): string[] {
	if (note.visibility !== 'specified') return [];
	const participants = getDirectMessageParticipantIds(note);
	if (participants.length < 2 || !participants.includes(myUserId)) return [];
	return participants.filter((id) => id !== myUserId);
}

export function isHiddenDirectMessage(
	note: Pick<entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string | null | undefined,
): boolean {
	if (!myUserId || note.visibility !== 'specified') return false;
	return getDirectMessageOtherIds(note, myUserId).length > 0;
}

export function getDirectMessageConversationKey(
	note: Pick<entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
): string | null {
	const otherIds = getDirectMessageOtherIds(note, myUserId);
	if (otherIds.length === 0) return null;
	if (otherIds.length === 1) return `fed:${otherIds[0]}`;
	const allIds = getDirectMessageParticipantIds(note);
	return `fedGroup:${allIds.join(',')}`;
}

export function getFederatedDirectMessagePeerId(
	note: Pick<entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
): string | null {
	const otherIds = getDirectMessageOtherIds(note, myUserId);
	return otherIds.length === 1 ? otherIds[0] : null;
}

export function isDirectMessageNoteWithPeer(
	note: Pick<entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
	peerId: string,
): boolean {
	return getFederatedDirectMessagePeerId(note, myUserId) === peerId;
}

export function isDirectMessageNoteWithParticipants(
	note: Pick<entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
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

export function formatCanonicalMention(recipient: Pick<entities.UserLite, 'username' | 'host'>): string {
	return recipient.host == null ? `@${recipient.username}` : `@${recipient.username}@${recipient.host}`;
}

export function formatGroupDirectMessageText(
	text: string,
	recipients: readonly Pick<entities.UserLite, 'username' | 'host'>[],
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

export function formatFederatedDirectMessageText(
	text: string,
	recipient: Pick<entities.UserLite, 'username' | 'host'>,
): string {
	return formatGroupDirectMessageText(text, [recipient]);
}

export function stripLeadingDirectMentions(
	text: string | null | undefined,
	recipients: readonly Pick<entities.UserLite, 'username' | 'host'>[],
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

export function stripLeadingDirectMention(
	text: string | null | undefined,
	recipient: Pick<entities.UserLite, 'username' | 'host'> | null | undefined,
): string {
	return recipient ? stripLeadingDirectMentions(text, [recipient]) : (text ?? '');
}

export function normalizeChatMessage(
	message: entities.ChatMessageLite | entities.ChatMessage,
	me: entities.UserLite,
	peer: entities.UserLite | null,
): UnifiedChatMessage {
	const fallbackUser = message.fromUser ?? (message.fromUserId === me.id ? me : peer ?? me);
	return {
		...message,
		transport: 'chat',
		fromUser: fallbackUser,
		reactions: (message.reactions ?? []).map((record) => ({
			...record,
			user: (record as { user?: entities.UserLite }).user ?? (message.fromUserId === me.id ? peer ?? me : me),
		})),
	};
}

export function noteToUnifiedMessage(
	note: entities.Note,
	me: entities.UserLite,
	peerOrMap: entities.UserLite | ReadonlyMap<string, entities.UserLite>,
): UnifiedChatMessage {
	const peersById: ReadonlyMap<string, entities.UserLite> = 'id' in peerOrMap
		? new Map<string, entities.UserLite>([[peerOrMap.id, peerOrMap]])
		: peerOrMap;
	const otherIds = getDirectMessageOtherIds(note, me.id);
	const isSinglePeer = otherIds.length === 1;
	const singlePeer = isSinglePeer ? (peersById.get(otherIds[0]) ?? (note.userId !== me.id ? note.user : null)) : null;
	const isMe = note.userId === me.id;

	const mentionTargets: Pick<entities.UserLite, 'username' | 'host'>[] = isMe
		? otherIds.map((id) => peersById.get(id)).filter((u): u is entities.UserLite => u != null)
		: [me, ...otherIds.filter((id) => id !== note.userId).map((id) => peersById.get(id)).filter((u): u is entities.UserLite => u != null)];

	const normalizedMyReaction = normalizeReactionKey(note.myReaction ?? '');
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
	actor: entities.UserLite,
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
	const parsed = readJson<Record<string, number>>('federatedDmLastRead');
	if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
		return parsed;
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
	writeJson('federatedDmLastRead', map);
}

export function isFederatedDmRead(conversationKey: string, createdAt: string | number): boolean {
	const ms = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
	if (!Number.isFinite(ms)) return true;
	const map = readLastReadMap();
	return (map[conversationKey] ?? 0) >= ms;
}
