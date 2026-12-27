/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { normalizeLocalReaction } from '@@/js/emoji-name.js';
import { createSubmissionIdempotencyTracker, isIdempotencyKeyTerminalError } from '@@/js/network.js';
import { connectPakkiChannel, pakkiApi } from '../../core/api-client.js';
import type { SubmissionIdempotencyTracker } from '@@/js/network.js';
import { pakkiStorage } from '../../core/storage.js';
import { selectUser } from '../../drive/drive-launchers.js';
import {
	canAccessPakkiDirectMessages,
	getDirectMessageOtherIds,
	getDirectMessageParticipantIds,
	makeDirectConversationPath,
	parsePakkiChatRoute,
	resolvePakkiChatAvailability,
	serializeDirectParticipantsParam,
} from './pakki-chat-route.js';
import type { PakkiAttachedFile, PakkiBridge, PakkiUserLite, PakkiUserSummary } from '../../core/types.js';
import type { PakkiChatAvailability, PakkiParsedChatRoute } from './pakki-chat-route.js';
import type * as Misskey from 'misskey-js';

export {
	canAccessPakkiDirectMessages,
	getDirectMessageOtherIds,
	getDirectMessageParticipantIds,
	makeDirectConversationPath,
	parsePakkiChatRoute,
	resolvePakkiChatAvailability,
	serializeDirectParticipantsParam,
};
export type { PakkiChatAvailability, PakkiParsedChatRoute };

export type PakkiChatTransport = 'chat' | 'federated';
export type PakkiChatMode = 'user' | 'direct' | 'room' | 'messages';
export type PakkiChatListTab = 'home' | 'invitations' | 'joiningRooms' | 'ownedRooms';
export type PakkiChatRoomTab = 'chat' | 'search' | 'members' | 'info';

export type PakkiChatReactionRecord = Misskey.entities.ChatMessageLite['reactions'][number] & {
	user: Misskey.entities.UserLite;
};

export type PakkiUnifiedChatMessage = Omit<Misskey.entities.ChatMessageLite, 'fromUser' | 'reactions'> & {
	transport: PakkiChatTransport;
	fromUser: Misskey.entities.UserLite;
	reactions: PakkiChatReactionRecord[];
	noteFiles?: Misskey.entities.DriveFile[];
	reactionEmojis?: Record<string, string>;
	toUser?: Misskey.entities.UserLite | null;
	toRoom?: Misskey.entities.ChatRoom | null;
	isRead?: boolean;
};

export type PakkiChatHistoryEntry = {
	id: string;
	key: string;
	to: string;
	message: PakkiUnifiedChatMessage;
	other: Misskey.entities.UserLite | null;
	groupPeers: Misskey.entities.UserLite[];
	groupTitle: string;
	isMe: boolean;
	isRead: boolean;
};

export type PakkiChatDraftEntry = {
	updatedAt: string;
	data: { text: string; file: Misskey.entities.DriveFile | null };
};

function chatDraftsStorageKey(viewerId: string): string {
	return `chatMessageDrafts:${viewerId}`;
}

function lastReadStorageKey(viewerId: string): string {
	return `federatedDmLastRead:${viewerId}`;
}

function readAllStorageKey(viewerId: string): string {
	return `federatedDmReadAllAt:${viewerId}`;
}

function unreadOverridesStorageKey(viewerId: string): string {
	return `federatedDmUnreadOverrides:${viewerId}`;
}

function activeReadAllStorageKey(viewerId: string): string {
	return `federatedDmActiveReadAll:${viewerId}`;
}

type ActiveDirectReadAllState = {
	id: string;
	clickedAt: number;
	hasIncoming: boolean;
	completedAt: number | null;
	echoConsumedAt: number | null;
};

const READ_ALL_IN_FLIGHT_TTL_MS = 30_000;
const READ_ALL_ECHO_GRACE_MS = 5_000;
const READ_ALL_SAME_DISPATCH_MS = 250;
let activeReadAllSeq = 0;

export function viewerToUserLite(
	user: Pick<PakkiUserSummary, 'id' | 'name' | 'username' | 'avatarUrl'>,
): Misskey.entities.UserLite {
	return {
		id: user.id ?? '', name: user.name, username: user.username, host: null, avatarUrl: user.avatarUrl,
		avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'online', isCat: false, isBot: false, badgeRoles: [],
	};
}

export function pakkiUserLiteToEntity(user: PakkiUserLite): Misskey.entities.UserLite {
	return {
		id: user.id, name: user.name, username: user.username, host: user.host, avatarUrl: user.avatarUrl,
		avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'unknown', isCat: false, isBot: false, badgeRoles: [],
	};
}

export function attachedFileToDriveFile(file: PakkiAttachedFile, ownerId?: string): Misskey.entities.DriveFile {
	return {
		id: file.id, createdAt: new Date().toISOString(), name: file.name, type: file.type, md5: '', size: 0,
		isSensitive: file.isSensitive, blurhash: null, properties: {}, url: file.url, thumbnailUrl: file.thumbnailUrl,
		comment: file.comment, folderId: null, folder: null, userId: ownerId ?? null, user: null,
	};
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeReactionKey(reaction: string | null | undefined): string {
	if (!reaction) return '';
	const normalized = normalizeLocalReaction(reaction);
	if (normalized.startsWith(':')) return normalized;
	return normalized.includes('\u200d') ? normalized : normalized.replace(/\ufe0f/g, '');
}

export function getDirectMessageTransport(user: Pick<Misskey.entities.UserLite, 'host'>): PakkiChatTransport {
	return user.host == null ? 'chat' : 'federated';
}

export function getDirectMessageConversationKey(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
): string | null {
	const otherIds = getDirectMessageOtherIds(note, myUserId);
	if (otherIds.length === 0) return null;
	if (otherIds.length === 1) return `fed:${otherIds[0]}`;
	return `fedGroup:${getDirectMessageParticipantIds(note).join(',')}`;
}

export function isDirectMessageNoteWithPeer(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
	peerId: string,
): boolean {
	const otherIds = getDirectMessageOtherIds(note, myUserId);
	return otherIds.length === 1 && otherIds[0] === peerId;
}

export function isDirectMessageNoteWithParticipants(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	myUserId: string,
	peerIds: readonly string[],
): boolean {
	const expected = [...new Set(peerIds.filter((id) => id && id !== myUserId))].sort();
	if (expected.length === 0) return false;
	const actual = getDirectMessageOtherIds(note, myUserId);
	return actual.length === expected.length && actual.every((id, index) => id === expected[index]);
}

export function parseDirectParticipantsParam(param: string | null | undefined, myUserId: string): string[] {
	if (!param) return [];
	let decoded = param;
	try { decoded = decodeURIComponent(param); } catch { decoded = param; }
	return [...new Set(decoded.split(',').map((s) => s.trim()).filter((id) => id !== '' && id !== myUserId))].sort();
}

export function getReadStateKeyForOtherIds(otherIds: readonly string[]): string {
	const sorted = [...new Set(otherIds.filter(Boolean))].sort();
	return sorted.length === 1 ? sorted[0]! : `group:${sorted.join(',')}`;
}

export function formatCanonicalMention(recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'>): string {
	return recipient.host == null ? `@${recipient.username}` : `@${recipient.username}@${recipient.host}`;
}

export function formatFederatedDirectMessageText(text: string, recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'>): string {
	return formatGroupDirectMessageText(text, [recipient]);
}

export function formatGroupDirectMessageText(text: string, recipients: readonly Pick<Misskey.entities.UserLite, 'username' | 'host'>[]): string {
	const trimmed = text.trim();
	const prefixMentions: string[] = [];
	const seen = new Set<string>();
	for (const recipient of recipients) {
		const canonical = formatCanonicalMention(recipient);
		const normalizedKey = canonical.toLowerCase();
		if (seen.has(normalizedKey)) continue;
		seen.add(normalizedKey);
		const hasMention = trimmed !== '' && new RegExp(`(?:^|\\s)${escapeRegExp(canonical)}(?:\\s|$)`, 'i').test(trimmed);
		if (!hasMention) prefixMentions.push(canonical);
	}
	if (prefixMentions.length === 0) return trimmed;
	return trimmed ? `${prefixMentions.join(' ')} ${trimmed}` : prefixMentions.join(' ');
}

export function stripLeadingDirectMentions(text: string | null | undefined, recipients: readonly Pick<Misskey.entities.UserLite, 'username' | 'host'>[]): string {
	if (!text) return '';
	if (recipients.length === 0) return text;
	let remaining = text;
	const patterns = recipients.map((recipient) => new RegExp(`^@${escapeRegExp(recipient.username)}(?:@[^\\s]+)?(?:\\s+|$)`, 'i'));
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
): PakkiUnifiedChatMessage {
	const fallbackUser = message.fromUser ?? (message.fromUserId === me.id ? me : peer ?? me);
	const reactions: PakkiChatReactionRecord[] = (message.reactions ?? []).map((record) => ({
		...record,
		user: record.user ?? (message.fromUserId === me.id ? (peer ?? me) : me),
	}));
	const fullMsg = message as Misskey.entities.ChatMessage;
	return {
		...message,
		transport: 'chat',
		fromUser: fallbackUser,
		reactions,
		toRoom: fullMsg.toRoom ?? null,
		toUser: fullMsg.toUser ?? null,
		isRead: fullMsg.isRead,
	};
}

function isUserLiteMap(value: unknown): value is ReadonlyMap<string, Misskey.entities.UserLite> {
	return value != null && typeof value === 'object' && typeof (value as ReadonlyMap<string, Misskey.entities.UserLite>).get === 'function';
}

export function noteToUnifiedMessage(
	note: Misskey.entities.Note,
	me: Misskey.entities.UserLite,
	peerOrMap: Misskey.entities.UserLite | ReadonlyMap<string, Misskey.entities.UserLite>,
): PakkiUnifiedChatMessage {
	const peersById: ReadonlyMap<string, Misskey.entities.UserLite> = isUserLiteMap(peerOrMap)
		? peerOrMap
		: new Map<string, Misskey.entities.UserLite>([[peerOrMap.id, peerOrMap]]);
	const otherIds = getDirectMessageOtherIds(note, me.id);
	const isSinglePeer = otherIds.length === 1;
	const singlePeer = isSinglePeer ? (peersById.get(otherIds[0]!) ?? (note.userId !== me.id ? note.user : null)) : null;
	const isMe = note.userId === me.id;
	const mentionTargets: Pick<Misskey.entities.UserLite, 'username' | 'host'>[] = isMe
		? otherIds.map((id) => peersById.get(id)).filter((u): u is Misskey.entities.UserLite => u != null)
		: [me, ...otherIds.filter((id) => id !== note.userId).map((id) => peersById.get(id)).filter((u): u is Misskey.entities.UserLite => u != null)];
	const normalizedMyReaction = normalizeReactionKey(note.myReaction);
	const reactions: PakkiChatReactionRecord[] = [];
	let matchedMyReaction = false;
	const unknownPeerUser: Misskey.entities.UserLite = {
		...note.user,
		id: `unknown-peer:${note.id}`,
		name: null,
		username: '',
		avatarUrl: '',
		avatarBlurhash: null,
		avatarDecorations: [],
	};
	const fallbackReactionUser = isSinglePeer
		? (isMe ? (singlePeer ?? unknownPeerUser) : note.user)
		: unknownPeerUser;
	for (const [reaction, rawCount] of Object.entries(note.reactions ?? {})) {
		if (rawCount <= 0) continue;
		const normalizedKey = normalizeReactionKey(reaction);
		const isMine = normalizedMyReaction !== '' && !matchedMyReaction && normalizedKey === normalizedMyReaction;
		if (isMine) {
			matchedMyReaction = true;
			reactions.push({ reaction, user: me });
		}
		const remaining = isMine ? rawCount - 1 : rawCount;
		if (remaining > 0) reactions.push({ reaction, user: fallbackReactionUser });
	}
	const files = note.files ?? [];
	const toUser = isSinglePeer ? (isMe ? singlePeer : me) : null;
	const readKey = otherIds.length > 0 ? getReadStateKeyForOtherIds(otherIds) : (singlePeer?.id ?? note.userId);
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
		isRead: isMe || isFederatedDmRead(me.id, readKey, note.createdAt),
	};
}

export function applyFederatedReactionUpdate(
	message: PakkiUnifiedChatMessage,
	actor: Misskey.entities.UserLite,
	reaction: string,
	added: boolean,
): PakkiUnifiedChatMessage {
	const targetKey = normalizeReactionKey(reaction);
	const withoutActor = added
		? message.reactions.filter((r) => r.user.id !== actor.id)
		: message.reactions.filter((r) => !(r.user.id === actor.id && (targetKey === '' || normalizeReactionKey(r.reaction) === targetKey)));
	return added ? { ...message, reactions: [...withoutActor, { reaction, user: actor }] } : { ...message, reactions: withoutActor };
}

export function isUnknownChatReactionPeerId(userId: string): boolean {
	return userId.startsWith('unknown-peer:');
}

export function reconcileFederatedChatMessageDiff(
	message: PakkiUnifiedChatMessage,
	diff: { reactions: Record<string, number>; reactionEmojis?: Record<string, string>; myReaction?: string | null },
	me: Misskey.entities.UserLite,
	peerOrMap: Misskey.entities.UserLite | ReadonlyMap<string, Misskey.entities.UserLite> | null,
): PakkiUnifiedChatMessage {
	if (message.transport !== 'federated') return message;
	const existingMine = message.reactions.find((r) => r.user.id === me.id)?.reaction ?? null;
	const normalizedMine = diff.myReaction !== undefined
		? normalizeReactionKey(diff.myReaction)
		: normalizeReactionKey(existingMine);
	const peersById: ReadonlyMap<string, Misskey.entities.UserLite> = peerOrMap == null
		? new Map()
		: isUserLiteMap(peerOrMap)
			? peerOrMap
			: new Map<string, Misskey.entities.UserLite>([[peerOrMap.id, peerOrMap]]);
	const isSinglePeer = peersById.size === 1 || (peersById.size === 0 && (message.fromUserId !== me.id || (message.toUser != null && message.toUser.id !== me.id)));
	const singlePeer = peersById.size === 1
		? [...peersById.values()][0]!
		: (message.fromUserId !== me.id
			? message.fromUser
			: (message.toUser && message.toUser.id !== me.id ? message.toUser : null));
	const existingNonMeByKey = new Map<string, PakkiChatReactionRecord[]>();
	for (const rec of message.reactions) {
		if (rec.user.id === me.id) continue;
		const key = normalizeReactionKey(rec.reaction);
		const bucket = existingNonMeByKey.get(key);
		if (bucket) {
			if (!bucket.some((x) => x.user.id === rec.user.id)) bucket.push(rec);
		} else {
			existingNonMeByKey.set(key, [rec]);
		}
	}
	const makeUnknownPeerUser = (slot: number): Misskey.entities.UserLite => ({
		...message.fromUser,
		id: `unknown-peer:${message.id}:${slot}`,
		name: null,
		username: '',
		avatarUrl: '',
		avatarDecorations: [],
		avatarBlurhash: null,
	});
	const nextReactions: PakkiChatReactionRecord[] = [];
	const usedUserIds = new Set<string>(normalizedMine !== '' ? [me.id] : []);
	let matchedMine = false;
	let unknownSlot = 0;
	for (const [reaction, rawCount] of Object.entries(diff.reactions ?? {})) {
		if (rawCount <= 0) continue;
		const normKey = normalizeReactionKey(reaction);
		const isMine = normalizedMine !== '' && !matchedMine && normKey === normalizedMine;
		if (isMine) {
			matchedMine = true;
			nextReactions.push({ reaction, user: me });
		}
		const remaining = isMine ? rawCount - 1 : rawCount;
		if (remaining <= 0) continue;
		const preserved = (existingNonMeByKey.get(normKey) ?? []).filter((rec) => !usedUserIds.has(rec.user.id));
		let filled = 0;
		if (isSinglePeer || preserved.length === remaining) {
			for (const rec of preserved) {
				if (filled >= remaining) break;
				usedUserIds.add(rec.user.id);
				nextReactions.push({ reaction, user: rec.user });
				filled++;
			}
		}
		while (filled < remaining) {
			if (isSinglePeer && singlePeer != null && !usedUserIds.has(singlePeer.id)) {
				usedUserIds.add(singlePeer.id);
				nextReactions.push({ reaction, user: singlePeer });
			} else {
				nextReactions.push({ reaction, user: makeUnknownPeerUser(unknownSlot++) });
			}
			filled++;
		}
	}
	const nextEmojis = diff.reactionEmojis != null
		? { ...message.reactionEmojis, ...diff.reactionEmojis }
		: message.reactionEmojis;
	const sameReactions = nextReactions.length === message.reactions.length
		&& nextReactions.every((rec, idx) => rec.reaction === message.reactions[idx]?.reaction && rec.user.id === message.reactions[idx]?.user.id);
	const prevEmojiKeys = Object.keys(message.reactionEmojis ?? {});
	const nextEmojiKeys = Object.keys(nextEmojis ?? {});
	const sameEmojis = prevEmojiKeys.length === nextEmojiKeys.length
		&& nextEmojiKeys.every((k) => message.reactionEmojis?.[k] === nextEmojis?.[k]);
	if (sameReactions && sameEmojis) {
		return message;
	}
	return {
		...message,
		reactions: nextReactions,
		reactionEmojis: nextEmojis,
	};
}

export function applyChatReactionUpdate(
	message: PakkiUnifiedChatMessage,
	actor: Misskey.entities.UserLite,
	reaction: string,
	added: boolean,
): PakkiUnifiedChatMessage {
	if (message.transport === 'federated') return applyFederatedReactionUpdate(message, actor, reaction, added);
	if (added) {
		if (message.reactions.some((r) => r.reaction === reaction && r.user.id === actor.id)) return message;
		return { ...message, reactions: [...message.reactions, { reaction, user: actor }] };
	}
	const idx = message.reactions.findIndex((r) => r.reaction === reaction && r.user.id === actor.id);
	if (idx === -1) return message;
	return { ...message, reactions: [...message.reactions.slice(0, idx), ...message.reactions.slice(idx + 1)] };
}

function readLastReadMap(viewerId: string): Record<string, number> {
	const parsed = pakkiStorage.getJson<unknown>(lastReadStorageKey(viewerId));
	return parsed != null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, number> : {};
}

type FederatedDmUnreadOverride = {
	receivedAt: number;
	createdAt: number;
};

function readUnreadOverridesMap(viewerId: string): Record<string, FederatedDmUnreadOverride> {
	const parsed = pakkiStorage.getJson<unknown>(unreadOverridesStorageKey(viewerId));
	if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
	const result: Record<string, FederatedDmUnreadOverride> = {};
	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (value != null && typeof value === 'object' && !Array.isArray(value)) {
			const entry = value as { receivedAt?: unknown; createdAt?: unknown };
			if (typeof entry.receivedAt === 'number' && Number.isFinite(entry.receivedAt)
				&& typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)) {
				result[key] = { receivedAt: entry.receivedAt, createdAt: entry.createdAt };
			}
		}
	}
	return result;
}

function writeUnreadOverridesMap(viewerId: string, map: Record<string, FederatedDmUnreadOverride>): void {
	if (Object.keys(map).length === 0) {
		pakkiStorage.removeItem(unreadOverridesStorageKey(viewerId));
	} else {
		pakkiStorage.setJson(unreadOverridesStorageKey(viewerId), map);
	}
}

function getFederatedDmReadAllAt(viewerId: string): number {
	const raw = pakkiStorage.getItem(readAllStorageKey(viewerId));
	const parsed = raw == null ? 0 : Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function readActiveDirectReadAllState(viewerId: string): ActiveDirectReadAllState | null {
	const parsed = pakkiStorage.getJson<unknown>(activeReadAllStorageKey(viewerId));
	if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
	const raw = parsed as Partial<ActiveDirectReadAllState>;
	if (typeof raw.id !== 'string' || typeof raw.clickedAt !== 'number' || !Number.isFinite(raw.clickedAt)) return null;
	return {
		id: raw.id,
		clickedAt: raw.clickedAt,
		hasIncoming: raw.hasIncoming === true,
		completedAt: typeof raw.completedAt === 'number' && Number.isFinite(raw.completedAt) ? raw.completedAt : null,
		echoConsumedAt: typeof raw.echoConsumedAt === 'number' && Number.isFinite(raw.echoConsumedAt) ? raw.echoConsumedAt : null,
	};
}

function writeActiveDirectReadAllState(viewerId: string, state: ActiveDirectReadAllState | null): void {
	if (!state) {
		pakkiStorage.removeItem(activeReadAllStorageKey(viewerId));
	} else {
		pakkiStorage.setJson(activeReadAllStorageKey(viewerId), state);
	}
}

export function beginFederatedDmReadAll(
	viewerId: string,
	clickedAt = Date.now(),
): { finish: (succeeded: boolean, finishedAt?: number) => { hasIncoming: boolean } } {
	const id = `${Date.now()}:${++activeReadAllSeq}`;
	const baseClickedAt = Number.isFinite(clickedAt) ? Math.trunc(clickedAt) : Date.now();
	const initialState: ActiveDirectReadAllState = {
		id,
		clickedAt: baseClickedAt,
		hasIncoming: false,
		completedAt: null,
		echoConsumedAt: null,
	};
	if (viewerId) {
		writeActiveDirectReadAllState(viewerId, initialState);
	}
	let finished = false;
	let lastHasIncoming = false;
	return {
		finish: (succeeded: boolean, finishedAt = Date.now()) => {
			if (finished) return { hasIncoming: lastHasIncoming };
			finished = true;
			if (!viewerId) return { hasIncoming: false };
			const current = readActiveDirectReadAllState(viewerId);
			const isSame = current?.id === id;
			const state = isSame ? current : initialState;
			lastHasIncoming = state.hasIncoming;
			if (succeeded) {
				markAllFederatedDmRead(viewerId, state.clickedAt);
				if (isSame) {
					const finishedMs = Number.isFinite(finishedAt) ? Math.trunc(finishedAt) : Date.now();
					const echoWindowExpired = state.echoConsumedAt !== null && finishedMs - state.echoConsumedAt > READ_ALL_SAME_DISPATCH_MS;
					if (state.hasIncoming && !echoWindowExpired) {
						writeActiveDirectReadAllState(viewerId, {
							...state,
							completedAt: finishedMs,
						});
					} else {
						writeActiveDirectReadAllState(viewerId, null);
					}
				}
			} else if (isSame) {
				writeActiveDirectReadAllState(viewerId, null);
			}
			return { hasIncoming: lastHasIncoming };
		},
	};
}

function getLiveDirectReadAllState(viewerId: string, now = Date.now()): ActiveDirectReadAllState | null {
	const active = readActiveDirectReadAllState(viewerId);
	if (!active) return null;
	if (active.completedAt === null && now - active.clickedAt > READ_ALL_IN_FLIGHT_TTL_MS) {
		writeActiveDirectReadAllState(viewerId, null);
		return null;
	}
	if (active.echoConsumedAt !== null && now - active.echoConsumedAt > READ_ALL_SAME_DISPATCH_MS) {
		writeActiveDirectReadAllState(viewerId, null);
		return null;
	}
	if (active.completedAt !== null && now - active.completedAt > READ_ALL_ECHO_GRACE_MS) {
		writeActiveDirectReadAllState(viewerId, null);
		return null;
	}
	return active;
}

export function markFederatedDmUnread(
	viewerId: string,
	conversationKey: string,
	createdAt: string | number,
	receivedAt = Date.now(),
): void {
	if (!viewerId || !conversationKey || !Number.isFinite(receivedAt)) return;
	const createdMs = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
	if (!Number.isFinite(createdMs)) return;
	let effectiveMs = Math.trunc(receivedAt);
	const active = getLiveDirectReadAllState(viewerId, effectiveMs);
	if (active && active.completedAt === null) {
		if (!active.hasIncoming) {
			writeActiveDirectReadAllState(viewerId, { ...active, hasIncoming: true });
		}
		effectiveMs = Math.max(effectiveMs, active.clickedAt + 1);
	}
	const readAllAt = getFederatedDmReadAllAt(viewerId);
	if (effectiveMs <= readAllAt) {
		effectiveMs = readAllAt + 1;
	}
	const overrides = readUnreadOverridesMap(viewerId);
	const prev = overrides[conversationKey];
	const next: FederatedDmUnreadOverride = prev && prev.receivedAt > readAllAt
		? { receivedAt: Math.max(prev.receivedAt, effectiveMs), createdAt: Math.min(prev.createdAt, createdMs) }
		: { receivedAt: effectiveMs, createdAt: createdMs };
	if (prev && prev.receivedAt === next.receivedAt && prev.createdAt === next.createdAt) return;
	overrides[conversationKey] = next;
	writeUnreadOverridesMap(viewerId, overrides);
}

export function handleReadAllDirectMessagesEvent(viewerId: string, at = Date.now()): boolean {
	if (!viewerId) return true;
	const active = getLiveDirectReadAllState(viewerId, at);
	if (active) {
		if (active.echoConsumedAt === null) {
			writeActiveDirectReadAllState(viewerId, {
				...active,
				echoConsumedAt: Number.isFinite(at) ? Math.trunc(at) : Date.now(),
			});
		}
		markAllFederatedDmRead(viewerId, active.clickedAt);
		return !active.hasIncoming;
	}
	markAllFederatedDmRead(viewerId, at);
	return true;
}

export function markAllFederatedDmRead(viewerId: string, at = Date.now()): void {
	if (!viewerId || !Number.isFinite(at)) return;
	const next = Math.max(getFederatedDmReadAllAt(viewerId), Math.trunc(at));
	pakkiStorage.setItem(readAllStorageKey(viewerId), String(next));
	const overrides = readUnreadOverridesMap(viewerId);
	let changed = false;
	for (const [key, override] of Object.entries(overrides)) {
		if (!Number.isFinite(override.receivedAt) || override.receivedAt <= next) {
			delete overrides[key];
			changed = true;
		}
	}
	if (changed) writeUnreadOverridesMap(viewerId, overrides);
}

export function markFederatedDmRead(
	viewerId: string,
	conversationKey: string,
	createdAt: string | number,
	opts?: { maxUnreadAt?: number },
): void {
	if (!viewerId) return;
	const overrides = readUnreadOverridesMap(viewerId);
	const existingOverride = overrides[conversationKey];
	if (existingOverride !== undefined && (opts?.maxUnreadAt == null || existingOverride.receivedAt <= opts.maxUnreadAt)) {
		delete overrides[conversationKey];
		writeUnreadOverridesMap(viewerId, overrides);
	}
	const ms = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
	if (!Number.isFinite(ms)) return;
	const map = readLastReadMap(viewerId);
	const nextMs = Math.max(map[conversationKey] ?? 0, ms);
	if (map[conversationKey] === nextMs) return;
	map[conversationKey] = nextMs;
	pakkiStorage.setJson(lastReadStorageKey(viewerId), map);
}

export function isFederatedDmRead(viewerId: string, conversationKey: string, createdAt: string | number): boolean {
	if (!viewerId) return false;
	const ms = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
	if (!Number.isFinite(ms)) return true;
	const readAllAt = getFederatedDmReadAllAt(viewerId);
	const unreadOverride = readUnreadOverridesMap(viewerId)[conversationKey];
	if (unreadOverride !== undefined && unreadOverride.receivedAt > readAllAt && ms >= unreadOverride.createdAt) {
		return false;
	}
	const readAt = Math.max(readAllAt, readLastReadMap(viewerId)[conversationKey] ?? 0);
	return readAt >= ms;
}

export function mergeChatMessagesAscending(list: readonly PakkiUnifiedChatMessage[]): PakkiUnifiedChatMessage[] {
	const byId = new Map<string, PakkiUnifiedChatMessage>();
	for (const item of list) byId.set(item.id, item);
	return [...byId.values()].sort((a, b) => {
		const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
		return diff !== 0 ? diff : a.id.localeCompare(b.id);
	});
}

export function readChatDraft(viewerId: string, draftKey: string): PakkiChatDraftEntry['data'] | null {
	if (!viewerId || !draftKey) return null;
	const entry = pakkiStorage.getJson<Record<string, PakkiChatDraftEntry>>(chatDraftsStorageKey(viewerId))?.[draftKey];
	return entry?.data ? { text: typeof entry.data.text === 'string' ? entry.data.text : '', file: entry.data.file ?? null } : null;
}

export function writeChatDraft(viewerId: string, draftKey: string, text: string, file: Misskey.entities.DriveFile | null): void {
	if (!viewerId || !draftKey) return;
	const drafts = pakkiStorage.getJson<Record<string, PakkiChatDraftEntry>>(chatDraftsStorageKey(viewerId)) ?? {};
	if (!text && !file) delete drafts[draftKey];
	else drafts[draftKey] = { updatedAt: new Date().toISOString(), data: { text, file } };
	pakkiStorage.setJson(chatDraftsStorageKey(viewerId), drafts);
}

export function deleteChatDraft(viewerId: string, draftKey: string, sent?: { text: string; fileId?: string }): void {
	if (!viewerId || !draftKey) return;
	const drafts = pakkiStorage.getJson<Record<string, PakkiChatDraftEntry>>(chatDraftsStorageKey(viewerId));
	if (drafts && draftKey in drafts) {
		const draft = drafts[draftKey]?.data;
		if (sent && (draft?.text !== sent.text || draft.file?.id !== sent.fileId)) return;
		delete drafts[draftKey];
		pakkiStorage.setJson(chatDraftsStorageKey(viewerId), drafts);
	}
}

export function formatPastedChatFilename(lastModified: number, originalName: string): string {
	const date = new Date(Number.isFinite(lastModified) && lastModified > 0 ? lastModified : Date.now());
	const pad2 = (n: number) => String(n).padStart(2, '0');
	const stem = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}-${pad2(date.getMinutes())}-${pad2(date.getSeconds())} [1]`;
	const dot = originalName.lastIndexOf('.');
	return `${stem}${dot >= 0 ? originalName.slice(dot) : ''}`;
}

export function toChatFetchErrorType(err: unknown): 'notFound' | 'error' {
	const code = (err as { code?: unknown } | null)?.code;
	return code === 'NO_SUCH_ROOM' || code === 'NO_SUCH_USER' || code === 'NO_SUCH_MESSAGE' ? 'notFound' : 'error';
}

export function toChatErrorMessage(err: unknown, fallback: string): string {
	if (err instanceof Error && err.message) return err.message;
	if (err && typeof err === 'object' && 'message' in err) {
		const msg = (err as { message?: unknown }).message;
		if (typeof msg === 'string' && msg) return msg;
	}
	return fallback;
}

export function sortHistoryEntries(entries: readonly PakkiChatHistoryEntry[]): PakkiChatHistoryEntry[] {
	return [...entries].sort((a, b) => new Date(b.message.createdAt).getTime() - new Date(a.message.createdAt).getTime());
}

export async function resolveDirectNotePeers(
	notes: readonly Misskey.entities.Note[],
	myId: string,
): Promise<Map<string, Misskey.entities.UserLite>> {
	const peerMap = new Map<string, Misskey.entities.UserLite>();
	const missingUserIds = new Set<string>();
	for (const note of notes) peerMap.set(note.userId, note.user);
	for (const note of notes) {
		for (const id of getDirectMessageOtherIds(note, myId)) {
			if (!peerMap.has(id)) missingUserIds.add(id);
		}
	}
	if (missingUserIds.size > 0) {
		const ids = [...missingUserIds];
		for (let offset = 0; offset < ids.length; offset += 100) {
			const resolved = await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: ids.slice(offset, offset + 100) }).catch(() => []);
			if (Array.isArray(resolved)) for (const u of resolved) peerMap.set(u.id, u);
		}
	}
	return peerMap;
}

export function buildGroupEntryTitle(peers: readonly Misskey.entities.UserLite[]): string {
	const visibleNames = peers.slice(0, 3).map((u) => u.name || `@${u.username}`);
	return `${visibleNames.join(', ')}${peers.length > 3 ? ` (+${peers.length - 3})` : ''}`;
}

function upsertHistoryRecord(entryByKey: Map<string, PakkiChatHistoryEntry>, entry: PakkiChatHistoryEntry): void {
	const prev = entryByKey.get(entry.key);
	if (prev && new Date(prev.message.createdAt).getTime() >= new Date(entry.message.createdAt).getTime()) return;
	entryByKey.set(entry.key, entry);
}

export function toChatHistoryEntryFromStreamMessage(msg: Misskey.entities.ChatMessage, me: Misskey.entities.UserLite): PakkiChatHistoryEntry | null {
	const isMe = msg.fromUserId === me.id;
	const isRead = isMe || Boolean(msg.isRead);
	if (msg.toRoomId != null) {
		return { id: msg.id, key: `room:${msg.toRoomId}`, to: `/chat/room/${msg.toRoomId}`, message: normalizeChatMessage(msg, me, null), other: null, groupPeers: [], groupTitle: '', isMe, isRead };
	}
	const otherId = isMe ? msg.toUserId : msg.fromUserId;
	const other = isMe ? (msg.toUser ?? null) : (msg.fromUser ?? null);
	const resolvedId = other?.id ?? otherId;
	if (!resolvedId) return null;
	return { id: msg.id, key: `user:${resolvedId}`, to: `/chat/user/${resolvedId}`, message: normalizeChatMessage(msg, me, other), other, groupPeers: [], groupTitle: '', isMe, isRead };
}

export function buildUnifiedHistory(
	userMessages: readonly Misskey.entities.ChatMessage[],
	roomMessages: readonly Misskey.entities.ChatMessage[],
	directNotes: readonly Misskey.entities.Note[],
	me: Misskey.entities.UserLite,
	peerMap: ReadonlyMap<string, Misskey.entities.UserLite>,
): PakkiChatHistoryEntry[] {
	const entryByKey = new Map<string, PakkiChatHistoryEntry>();
	for (const m of [...userMessages, ...roomMessages]) {
		const isMe = m.fromUserId === me.id;
		if (m.toRoomId == null && !(isMe ? m.toUser : m.fromUser)) continue;
		const entry = toChatHistoryEntryFromStreamMessage(m, me);
		if (entry) upsertHistoryRecord(entryByKey, entry);
	}
	for (const note of directNotes) {
		const otherIds = getDirectMessageOtherIds(note, me.id);
		if (otherIds.length === 0) continue;
		const peers = otherIds.map((id) => peerMap.get(id)).filter((u): u is Misskey.entities.UserLite => u != null);
		if (peers.length === 0) continue;
		const message = noteToUnifiedMessage(note, me, peerMap);
		const isMe = note.userId === me.id;
		const isSingle = otherIds.length === 1;
		const key = isSingle ? `user:${peers[0]!.id}` : `group:${otherIds.join(',')}`;
		upsertHistoryRecord(entryByKey, {
			id: isSingle ? `note:${note.id}` : key, key, to: makeDirectConversationPath(otherIds), message,
			other: peers[0] ?? null, groupPeers: isSingle ? [] : peers, groupTitle: isSingle ? '' : buildGroupEntryTitle(peers),
			isMe, isRead: isMe || Boolean(message.isRead),
		});
	}
	return sortHistoryEntries([...entryByKey.values()]);
}

export async function fetchChatListHomeData(opts: { canLocalChat: boolean; me: Misskey.entities.UserLite }) {
	const { canLocalChat, me } = opts;
	const [invs, userMsgs, roomMsgs, directNotes] = await Promise.all([
		canLocalChat ? pakkiApi<Misskey.entities.ChatRoomInvitation[]>('chat/rooms/invitations/inbox', {}).catch(() => []) : Promise.resolve([]),
		canLocalChat ? pakkiApi<Misskey.entities.ChatMessage[]>('chat/history', { room: false }).catch(() => []) : Promise.resolve([]),
		canLocalChat ? pakkiApi<Misskey.entities.ChatMessage[]>('chat/history', { room: true }).catch(() => []) : Promise.resolve([]),
		pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { history: true, limit: 30 }).catch(() => []),
	]);
	const safeNotes = Array.isArray(directNotes) ? directNotes : [];
	const peerMap = await resolveDirectNotePeers(safeNotes, me.id);
	return {
		invitations: Array.isArray(invs) ? invs : [],
		history: buildUnifiedHistory(Array.isArray(userMsgs) ? userMsgs : [], Array.isArray(roomMsgs) ? roomMsgs : [], safeNotes, me, peerMap),
	};
}

export async function searchUnifiedChatMessages(opts: {
	query: string;
	me: Misskey.entities.UserLite;
	canLocalChat: boolean;
	userId?: string;
	roomId?: string;
	isFederated?: boolean;
	peer?: Misskey.entities.UserLite | null;
	participantIds?: readonly string[];
	peersMap?: ReadonlyMap<string, Misskey.entities.UserLite>;
}): Promise<PakkiUnifiedChatMessage[]> {
	const trimmed = opts.query.trim();
	if (!trimmed) return [];
	if (opts.participantIds && opts.participantIds.length >= 2) {
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { query: trimmed, participantIds: [...opts.participantIds], limit: 20 }).catch(() => []);
		const map = opts.peersMap ?? new Map<string, Misskey.entities.UserLite>();
		return (Array.isArray(notes) ? notes : []).map((n) => noteToUnifiedMessage(n, opts.me, map));
	}
	if (opts.isFederated && opts.userId && opts.peer) {
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { query: trimmed, userId: opts.userId, limit: 20 }).catch(() => []);
		return (Array.isArray(notes) ? notes : []).map((n) => noteToUnifiedMessage(n, opts.me, opts.peer!));
	}
	const [chatRes, directRes] = await Promise.all([
		opts.canLocalChat
			? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/search', { query: trimmed, roomId: opts.roomId, userId: opts.userId }).catch(() => [])
			: Promise.resolve([] as Misskey.entities.ChatMessage[]),
		!opts.roomId
			? pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { query: trimmed, userId: opts.userId, limit: 20 }).catch(() => [])
			: Promise.resolve([] as Misskey.entities.Note[]),
	]);
	const safeChat = Array.isArray(chatRes) ? chatRes : [];
	const safeNotes = Array.isArray(directRes) ? directRes : [];
	const noteMap = opts.peer ? new Map<string, Misskey.entities.UserLite>([[opts.peer.id, opts.peer]]) : await resolveDirectNotePeers(safeNotes, opts.me.id);
	const convertedChat = safeChat.map((m) => normalizeChatMessage(m, opts.me, opts.peer ?? null));
	const convertedDirect = safeNotes.flatMap((note) => (
		getDirectMessageOtherIds(note, opts.me.id).length === 0 ? [] : [noteToUnifiedMessage(note, opts.me, noteMap)]
	));
	return [...convertedChat, ...convertedDirect].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function resolvePickedChatUser(
	bridge: PakkiBridge | null | undefined,
	opts: { includeSelf?: boolean; localOnly?: boolean } = {},
): Promise<(PakkiUserLite | Misskey.entities.UserDetailed) | null> {
	if (bridge?.actions.pickUserWithOptions) return await bridge.actions.pickUserWithOptions(opts);
	if (bridge?.actions.pickUser) return await bridge.actions.pickUser();
	return await selectUser(opts);
}

export type PakkiChatConversationLoadResult =
	| { kind: 'error'; errorType: 'notFound' | 'error' }
	| { kind: 'invitationPrompt'; room: Misskey.entities.ChatRoomsShowResponse }
	| {
		kind: 'loaded';
		user: Misskey.entities.UserDetailed | null;
		directPeers: Misskey.entities.UserLite[];
		room: Misskey.entities.ChatRoom | null;
		messages: PakkiUnifiedChatMessage[];
		directNotesToSubscribe: PakkiUnifiedChatMessage[];
		canFetchMore: boolean;
		canFetchMoreChat?: boolean;
		canFetchMoreDirect?: boolean;
		chatCursorId?: string | null;
		directCursorId?: string | null;
		highlightedMessageId: string | null;
	};

async function safeFetchChat<T>(promise: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; errorType: 'notFound' | 'error' }> {
	try { return { ok: true, value: await promise }; } catch (err: unknown) { return { ok: false, errorType: toChatFetchErrorType(err) }; }
}

export async function loadChatRoomConversation(opts: {
	viewerEntity: Misskey.entities.UserLite; canLocalChat: boolean; resolvedSingleUserId?: string;
	parsedParticipantIds: readonly string[]; rawRoomId?: string; rawMessageId?: string; limit: number;
}): Promise<PakkiChatConversationLoadResult> {
	const { viewerEntity, canLocalChat, resolvedSingleUserId, parsedParticipantIds, rawRoomId, rawMessageId, limit } = opts;
	let targetUserId = resolvedSingleUserId;
	let targetRoomId = rawRoomId;
	let highlightedMessageId: string | null = null;
	let anchorChatMessage: Misskey.entities.ChatMessage | null = null;

	if (rawMessageId) {
		const msgRes = await safeFetchChat(pakkiApi<Misskey.entities.ChatMessage>('chat/messages/show', { messageId: rawMessageId }));
		if (!msgRes.ok) return { kind: 'error', errorType: msgRes.errorType };
		anchorChatMessage = msgRes.value;
		highlightedMessageId = msgRes.value.id;
		if (msgRes.value.toRoomId) targetRoomId = msgRes.value.toRoomId;
		else targetUserId = msgRes.value.fromUserId === viewerEntity.id ? (msgRes.value.toUserId ?? undefined) : msgRes.value.fromUserId;
	}

	if (parsedParticipantIds.length >= 2 && !rawMessageId) {
		const usersRes = await safeFetchChat(pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: [...parsedParticipantIds] }));
		if (!usersRes.ok) return { kind: 'error', errorType: usersRes.errorType };
		if (!usersRes.value || usersRes.value.length === 0) return { kind: 'error', errorType: 'notFound' };
		const others = usersRes.value.filter((u) => u.id !== viewerEntity.id);
		const otherIds = others.map((u) => u.id).sort();
		const notesRes = await safeFetchChat(pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { participantIds: otherIds, limit }));
		if (!notesRes.ok) return { kind: 'error', errorType: notesRes.errorType };
		const map = new Map<string, Misskey.entities.UserLite>(others.map((u) => [u.id, u]));
		const ordered = notesRes.value.map((n) => noteToUnifiedMessage(n, viewerEntity, map)).reverse();
		if (ordered.length > 0) markFederatedDmRead(viewerEntity.id, getReadStateKeyForOtherIds(otherIds), ordered[ordered.length - 1]!.createdAt);
		return { kind: 'loaded', user: null, directPeers: others, room: null, messages: ordered, directNotesToSubscribe: ordered, canFetchMore: notesRes.value.length === limit, highlightedMessageId };
	}

	if (targetUserId) {
		const userRes = await safeFetchChat(pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: targetUserId }));
		if (!userRes.ok) return { kind: 'error', errorType: userRes.errorType };
		const targetUser = userRes.value;
		if (getDirectMessageTransport(targetUser) === 'federated') {
			const notesRes = await safeFetchChat(pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: targetUser.id, limit }));
			if (!notesRes.ok) return { kind: 'error', errorType: notesRes.errorType };
			const ordered = notesRes.value.map((n) => noteToUnifiedMessage(n, viewerEntity, targetUser)).reverse();
			if (ordered.length > 0) markFederatedDmRead(viewerEntity.id, targetUser.id, ordered[ordered.length - 1]!.createdAt);
			return { kind: 'loaded', user: targetUser, directPeers: [], room: null, messages: ordered, directNotesToSubscribe: ordered, canFetchMore: notesRes.value.length === limit, highlightedMessageId };
		}
		const [chatRes, directRes] = await Promise.allSettled([
			canLocalChat ? pakkiApi<Misskey.entities.ChatMessageLite[]>('chat/messages/user-timeline', { userId: targetUser.id, limit }) : Promise.resolve([] as Misskey.entities.ChatMessageLite[]),
			pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: targetUser.id, limit }),
		]);
		if (chatRes.status === 'rejected' && directRes.status === 'rejected') return { kind: 'error', errorType: toChatFetchErrorType(chatRes.reason) };
		const chatList = chatRes.status === 'fulfilled' && Array.isArray(chatRes.value) ? chatRes.value.map((x) => normalizeChatMessage(x, viewerEntity, targetUser)) : [];
		const directList = directRes.status === 'fulfilled' && Array.isArray(directRes.value) ? directRes.value.map((n) => noteToUnifiedMessage(n, viewerEntity, targetUser)) : [];
		if (directList.length > 0) {
			const latestDirect = directList.reduce((a, b) => (new Date(b.createdAt).getTime() > new Date(a.createdAt).getTime() ? b : a));
			markFederatedDmRead(viewerEntity.id, targetUser.id, latestDirect.createdAt);
		}
		const mergedBase = anchorChatMessage ? [...chatList, ...directList, normalizeChatMessage(anchorChatMessage, viewerEntity, targetUser)] : [...chatList, ...directList];
		const canMoreChat = chatRes.status === 'fulfilled' && Array.isArray(chatRes.value) && chatRes.value.length === limit;
		const canMoreDirect = directRes.status === 'fulfilled' && Array.isArray(directRes.value) && directRes.value.length === limit;
		const canMore = canMoreChat || canMoreDirect;
		const chatCursorId = chatList.length > 0 ? chatList[chatList.length - 1]!.id : null;
		const directCursorId = directList.length > 0 ? directList[directList.length - 1]!.id : null;
		return {
			kind: 'loaded',
			user: targetUser,
			directPeers: [],
			room: null,
			messages: mergeChatMessagesAscending(mergedBase),
			directNotesToSubscribe: directList,
			canFetchMore: canMore,
			canFetchMoreChat: canMoreChat,
			canFetchMoreDirect: canMoreDirect,
			chatCursorId,
			directCursorId,
			highlightedMessageId,
		};
	}

	if (targetRoomId) {
		const [rRes, mRes] = await Promise.allSettled([
			pakkiApi<Misskey.entities.ChatRoomsShowResponse>('chat/rooms/show', { roomId: targetRoomId }),
			pakkiApi<Misskey.entities.ChatMessagesRoomTimelineResponse>('chat/messages/room-timeline', { roomId: targetRoomId, limit }),
		]);
		if (rRes.status === 'rejected') return { kind: 'error', errorType: toChatFetchErrorType(rRes.reason) };
		if (rRes.value.invitationExists) return { kind: 'invitationPrompt', room: rRes.value };
		if (mRes.status === 'rejected') return { kind: 'error', errorType: toChatFetchErrorType(mRes.reason) };
		const rawMsgs = Array.isArray(mRes.value) ? mRes.value : [];
		const list = rawMsgs.map((x) => normalizeChatMessage(x, viewerEntity, null)).reverse();
		const finalMsgs = anchorChatMessage ? mergeChatMessagesAscending([...list, normalizeChatMessage(anchorChatMessage, viewerEntity, null)]) : list;
		const chatCursorId = list.length > 0 ? list[0]!.id : null;
		return { kind: 'loaded', user: null, directPeers: [], room: rRes.value, messages: finalMsgs, directNotesToSubscribe: [], canFetchMore: rawMsgs.length === limit, chatCursorId, highlightedMessageId };
	}

	const soloMsgs = anchorChatMessage ? [normalizeChatMessage(anchorChatMessage, viewerEntity, null)] : [];
	return { kind: 'loaded', user: null, directPeers: [], room: null, messages: soloMsgs, directNotesToSubscribe: [], canFetchMore: false, highlightedMessageId };
}

export async function fetchOlderChatMessagesPage(opts: {
	viewerEntity: Misskey.entities.UserLite; canLocalChat: boolean; isDirectGroup: boolean; isFederated: boolean;
	directPeerIds: readonly string[]; directPeersMap: ReadonlyMap<string, Misskey.entities.UserLite>;
	user: Misskey.entities.UserDetailed | null; room: Misskey.entities.ChatRoom | null; untilId: string; limit: number;
	chatUntilId?: string; directUntilId?: string; canFetchMoreChat?: boolean; canFetchMoreDirect?: boolean;
}, signal?: AbortSignal): Promise<{ older: PakkiUnifiedChatMessage[]; directNotesToSubscribe: PakkiUnifiedChatMessage[]; canFetchMore: boolean; canFetchMoreChat?: boolean; canFetchMoreDirect?: boolean }> {
	const { viewerEntity, canLocalChat, isDirectGroup, isFederated, directPeerIds, directPeersMap, user, room, untilId, limit } = opts;
	if (isDirectGroup || (isFederated && user)) {
		const params = isDirectGroup ? { participantIds: [...directPeerIds], limit, untilId } : { userId: user!.id, limit, untilId };
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', params, signal);
		const older = notes.map((n) => noteToUnifiedMessage(n, viewerEntity, isDirectGroup ? directPeersMap : user!)).reverse();
		return { older, directNotesToSubscribe: older, canFetchMore: notes.length === limit };
	}
	if (user) {
		const resolvedChatUntilId = opts.chatUntilId ?? untilId;
		const resolvedDirectUntilId = opts.directUntilId ?? untilId;
		const shouldFetchChat = canLocalChat && (opts.canFetchMoreChat ?? true) && Boolean(resolvedChatUntilId);
		const shouldFetchDirect = (opts.canFetchMoreDirect ?? true) && Boolean(resolvedDirectUntilId);
		const [chatRes, directRes] = await Promise.all([
			shouldFetchChat ? pakkiApi<Misskey.entities.ChatMessageLite[]>('chat/messages/user-timeline', { userId: user.id, limit, untilId: resolvedChatUntilId }, signal) : Promise.resolve(null),
			shouldFetchDirect ? pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: user.id, limit, untilId: resolvedDirectUntilId }, signal) : Promise.resolve(null),
		]);
		const olderChat = (chatRes ?? []).map((x) => normalizeChatMessage(x, viewerEntity, user));
		const olderDirect = (directRes ?? []).map((n) => noteToUnifiedMessage(n, viewerEntity, user));
		const nextChatMore = chatRes != null && chatRes.length === limit;
		const nextDirectMore = directRes != null && directRes.length === limit;
		return {
			older: [...olderChat, ...olderDirect],
			directNotesToSubscribe: olderDirect,
			canFetchMore: nextChatMore || nextDirectMore,
			canFetchMoreChat: nextChatMore,
			canFetchMoreDirect: nextDirectMore,
		};
	}
	if (room) {
		const older = await pakkiApi<Misskey.entities.ChatMessageLite[]>('chat/messages/room-timeline', { roomId: room.id, limit, untilId }, signal);
		return { older: older.map((x) => normalizeChatMessage(x, viewerEntity, null)).reverse(), directNotesToSubscribe: [], canFetchMore: older.length === limit };
	}
	return { older: [], directNotesToSubscribe: [], canFetchMore: false };
}

export async function sendChatRoomMessage(opts: {
	viewerEntity: Misskey.entities.UserLite; chatAvailability: PakkiChatAvailability; isDirectGroup: boolean;
	isFederated: boolean; directPeers: readonly Misskey.entities.UserLite[]; directPeersMap: ReadonlyMap<string, Misskey.entities.UserLite>;
	user: Misskey.entities.UserDetailed | null; room: Misskey.entities.ChatRoom | null; latestDirectNoteId: string | null;
	text: string; fileId?: string; idempotencyTracker?: SubmissionIdempotencyTracker;
}): Promise<{ message: PakkiUnifiedChatMessage; shouldSubscribeNote: boolean } | null> {
	const {
		viewerEntity, chatAvailability, isDirectGroup, isFederated, directPeers, directPeersMap,
		user, room, latestDirectNoteId, text, fileId, idempotencyTracker,
	} = opts;
	const tracker = idempotencyTracker ?? createSubmissionIdempotencyTracker();
	try {
		if (isDirectGroup || (user && (isFederated || chatAvailability !== 'available'))) {
			const peers = isDirectGroup ? directPeers : [user!];
			const intentPayload = {
				visibility: 'specified' as const,
				visibleUserIds: peers.map((u) => u.id),
				localOnly: peers.every((u) => u.host == null),
				text: isDirectGroup ? formatGroupDirectMessageText(text, directPeers) : formatFederatedDirectMessageText(text, user!),
				fileIds: fileId ? [fileId] : undefined,
			};
			const { payload, idempotencyKey } = tracker.resolveSubmission(
				'notes/create',
				{ ...intentPayload, replyId: latestDirectNoteId ?? undefined },
				viewerEntity.id,
				intentPayload,
			);
			const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', payload, undefined, undefined, { idempotencyKey });
			idempotencyTracker?.reset();
			return { message: noteToUnifiedMessage(res.createdNote, viewerEntity, isDirectGroup ? directPeersMap : user!), shouldSubscribeNote: true };
		}
		if (user) {
			const payload = { toUserId: user.id, text: text || undefined, fileId };
			const idempotencyKey = tracker.resolveKey('chat/messages/create-to-user', payload, viewerEntity.id);
			const created = await pakkiApi<Misskey.entities.ChatMessageLite>('chat/messages/create-to-user', payload, undefined, undefined, { idempotencyKey });
			idempotencyTracker?.reset();
			return { message: normalizeChatMessage(created, viewerEntity, user), shouldSubscribeNote: false };
		}
		if (room) {
			const payload = { toRoomId: room.id, text: text || undefined, fileId };
			const idempotencyKey = tracker.resolveKey('chat/messages/create-to-room', payload, viewerEntity.id);
			const created = await pakkiApi<Misskey.entities.ChatMessageLite>('chat/messages/create-to-room', payload, undefined, undefined, { idempotencyKey });
			idempotencyTracker?.reset();
			return { message: normalizeChatMessage(created, viewerEntity, null), shouldSubscribeNote: false };
		}
		return null;
	} catch (err) {
		if (isIdempotencyKeyTerminalError(err)) {
			idempotencyTracker?.reset();
		}
		throw err;
	}
}

export function subscribeChatRoomRealtime(opts: {
	viewerEntity: Misskey.entities.UserLite; canLocalChat: boolean; isDirectGroup: boolean; isFederated: boolean;
	directPeerIds: readonly string[]; directPeersMap: ReadonlyMap<string, Misskey.entities.UserLite>;
	user: Misskey.entities.UserDetailed | null; room: Misskey.entities.ChatRoom | null; bridge: PakkiBridge | null | undefined;
	onMessage: (msg: PakkiUnifiedChatMessage, isDirectNote: boolean) => void;
	onDeleted: (messageId: string) => void;
	onReaction: (messageId: string, actor: Misskey.entities.UserLite, reaction: string, added: boolean) => void;
}): () => void {
	const { viewerEntity, canLocalChat, isDirectGroup, isFederated, directPeerIds, directPeersMap, user, room, bridge, onMessage, onDeleted, onReaction } = opts;
	const disposers: Array<() => void> = [];
	let pendingNativeReadAck = false;
	let pendingDirectRead: { readKey: string; createdAt: string } | null = null;

	const ackNativeRead = () => {
		bridge?.actions.markChatMessagesReadLocally?.('chat');
		const ack = room ? pakkiApi('chat/messages/room-timeline', { roomId: room.id, limit: 1 }) : (user && canLocalChat ? pakkiApi('chat/messages/user-timeline', { userId: user.id, limit: 1 }) : null);
		void ack?.then(() => bridge?.actions.refreshCurrentAccount?.()).catch(() => {});
	};
	const ackDirectRead = (readKey: string, createdAt: string) => {
		markFederatedDmRead(viewerEntity.id, readKey, createdAt);
		bridge?.actions.markChatMessagesReadLocally?.('direct');
		void pakkiApi('notes/direct-messages', isDirectGroup ? { participantIds: directPeerIds, limit: 1 } : { userId: user!.id, limit: 1 }).then(() => bridge?.actions.refreshCurrentAccount?.()).catch(() => {});
	};

	const onVisibilityChange = () => {
		if (window.document.hidden) return;
		if (pendingNativeReadAck) {
			pendingNativeReadAck = false;
			ackNativeRead();
		}
		if (pendingDirectRead) {
			const pending = pendingDirectRead;
			pendingDirectRead = null;
			ackDirectRead(pending.readKey, pending.createdAt);
		}
	};
	window.document.addEventListener('visibilitychange', onVisibilityChange);
	disposers.push(() => window.document.removeEventListener('visibilitychange', onVisibilityChange));

	const onChannelMessage = (raw: unknown) => {
		if (!raw || typeof raw !== 'object') return;
		const msg = raw as Misskey.entities.ChatMessageLite;
		onMessage(normalizeChatMessage(msg, viewerEntity, user), false);
		if (msg.fromUserId !== viewerEntity.id) {
			if (window.document.hidden) {
				pendingNativeReadAck = true;
			} else {
				ackNativeRead();
			}
		}
	};
	const onChannelDeleted = (raw: unknown) => {
		const delId = typeof raw === 'string' ? raw : (raw && typeof raw === 'object' && 'id' in raw ? String((raw as { id: unknown }).id) : '');
		if (delId) onDeleted(delId);
	};
	const onChannelReact = (added: boolean) => (raw: unknown) => {
		if (!raw || typeof raw !== 'object') return;
		const ctx = raw as { messageId: string; reaction: string; user?: Misskey.entities.UserLite };
		onReaction(ctx.messageId, ctx.user ?? viewerEntity, ctx.reaction, added);
	};
	const onReact = onChannelReact(true);
	const onUnreact = onChannelReact(false);
	const attach = (conn: ReturnType<typeof connectPakkiChannel>) => {
		conn.on('message', onChannelMessage);
		conn.on('deleted', onChannelDeleted);
		conn.on('react', onReact);
		conn.on('unreact', onUnreact);
		disposers.push(() => { conn.off('message', onChannelMessage); conn.off('deleted', onChannelDeleted); conn.off('react', onReact); conn.off('unreact', onUnreact); conn.dispose(); });
	};
	if (room && canLocalChat) { try { attach(connectPakkiChannel('chatRoom', { roomId: room.id })); } catch {} } else if (user && !isFederated && canLocalChat) { try { attach(connectPakkiChannel('chatUser', { otherId: user.id })); } catch {} }
	if (isDirectGroup || user != null) {
		try {
			const mainConn = connectPakkiChannel('main');
			const seenDirectNoteIds = new Set<string>();
			const onDirectNote = (raw: unknown) => {
				if (!raw || typeof raw !== 'object') return;
				const note = raw as Misskey.entities.Note;
				if (!note.id || seenDirectNoteIds.has(note.id)) return;
				const matchedGroup = isDirectGroup && isDirectMessageNoteWithParticipants(note, viewerEntity.id, directPeerIds);
				const matchedUser = !isDirectGroup && user != null && isDirectMessageNoteWithPeer(note, viewerEntity.id, user.id);
				if (!matchedGroup && !matchedUser) return;
				seenDirectNoteIds.add(note.id);
				if (seenDirectNoteIds.size > 64) {
					const oldest = seenDirectNoteIds.values().next().value;
					if (oldest != null) seenDirectNoteIds.delete(oldest);
				}
				const unified = noteToUnifiedMessage(note, viewerEntity, isDirectGroup ? directPeersMap : user!);
				onMessage(unified, true);
				const readKey = isDirectGroup ? getReadStateKeyForOtherIds(directPeerIds) : user!.id;
				if (note.userId === viewerEntity.id) {
					markFederatedDmRead(viewerEntity.id, readKey, unified.createdAt);
				} else if (window.document.hidden) {
					const prevMs = pendingDirectRead ? Date.parse(pendingDirectRead.createdAt) : -Infinity;
					const nextMs = Date.parse(unified.createdAt);
					if (!pendingDirectRead || !Number.isFinite(prevMs) || (Number.isFinite(nextMs) && nextMs >= prevMs)) {
						pendingDirectRead = { readKey, createdAt: unified.createdAt };
					}
				} else {
					ackDirectRead(readKey, unified.createdAt);
				}
			};
			mainConn.on('mention', onDirectNote);
			mainConn.on('reply', onDirectNote);
			mainConn.on('renote', onDirectNote);
			disposers.push(() => {
				mainConn.off('mention', onDirectNote);
				mainConn.off('reply', onDirectNote);
				mainConn.off('renote', onDirectNote);
				mainConn.dispose();
			});
		} catch {}
	}
	return () => { for (const d of disposers) d(); };
}
