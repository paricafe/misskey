/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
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

export function getFederatedDirectMessagePeerId(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
): string | null {
	if (note.visibility !== 'specified') return null;
	const visible = note.visibleUserIds ?? [];
	if (note.userId === myUserId) {
		const recipients = [...new Set(visible.filter((id) => id !== myUserId))];
		return recipients.length === 1 ? recipients[0] : null;
	}
	if (!visible.includes(myUserId)) return null;
	const others = visible.filter((id) => id !== myUserId && id !== note.userId);
	return others.length === 0 ? note.userId : null;
}

export function isDirectMessageNoteWithPeer(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
	peerId: string,
): boolean {
	return getFederatedDirectMessagePeerId(note, myUserId) === peerId;
}

export function formatCanonicalMention(recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'>): string {
	return recipient.host == null ? `@${recipient.username}` : `@${recipient.username}@${recipient.host}`;
}

export function formatFederatedDirectMessageText(
	text: string,
	recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'>,
): string {
	const canonical = formatCanonicalMention(recipient);
	const trimmed = text.trim();
	if (!trimmed) return canonical;
	const startsWithMention = new RegExp(`^${escapeRegExp(canonical)}(?:\\s|$)`, 'i');
	if (startsWithMention.test(trimmed)) return trimmed;
	return `${canonical} ${trimmed}`;
}

export function stripLeadingDirectMention(
	text: string | null | undefined,
	recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'> | null | undefined,
): string {
	if (!text) return '';
	if (!recipient) return text;
	const pattern = new RegExp(`^@${escapeRegExp(recipient.username)}(?:@[^\\s]+)?(?:\\s+|$)`, 'i');
	return text.replace(pattern, '');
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
	peer: Misskey.entities.UserLite,
): UnifiedChatMessage {
	const isMe = note.userId === me.id;
	const mentionTarget = isMe ? peer : me;
	const normalizedMyReaction = normalizeReactionKey(note.myReaction);
	const reactions: DirectMessageReaction[] = [];
	let matchedMyReaction = false;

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
			reactions.push({ reaction, user: isMe ? peer : note.user });
		}
	}

	const files = note.files ?? [];
	const toUser = isMe ? peer : me;

	return {
		id: note.id,
		createdAt: note.createdAt,
		fromUserId: note.userId,
		fromUser: note.user,
		toUserId: toUser.id,
		toUser,
		toRoomId: null,
		toRoom: null,
		text: stripLeadingDirectMention(note.text, mentionTarget) || null,
		fileId: files[0]?.id ?? null,
		file: files[0] ?? null,
		noteFiles: files,
		reactions,
		reactionEmojis: note.reactionEmojis,
		transport: 'federated',
		isRead: isMe || isFederatedDmRead(peer.id, note.createdAt),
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

export function markFederatedDmRead(peerId: string, createdAt: string | number): void {
	const ms = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
	if (!Number.isFinite(ms)) return;
	const map = readLastReadMap();
	const nextMs = Math.max(map[peerId] ?? 0, ms);
	if (map[peerId] === nextMs) return;
	map[peerId] = nextMs;
	miLocalStorage.setItem('federatedDmLastRead', JSON.stringify(map));
}

export function isFederatedDmRead(peerId: string, createdAt: string | number): boolean {
	const ms = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
	if (!Number.isFinite(ms)) return true;
	const map = readLastReadMap();
	return (map[peerId] ?? 0) >= ms;
}
