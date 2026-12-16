/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { normalizeLocalReaction } from '@@/js/emoji-name.js';
import { connectPakkiChannel, pakkiApi } from '../../core/api-client.js';
import { pakkiStorage } from '../../core/storage.js';
import { selectUser } from '../../drive/drive-launchers.js';
import type { PakkiAttachedFile, PakkiBridge, PakkiUserLite, PakkiUserSummary } from '../../core/types.js';
import type * as Misskey from 'misskey-js';

export type PakkiChatTransport = 'chat' | 'federated';
export type PakkiChatAvailability = 'available' | 'readonly' | 'unavailable';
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

export type PakkiParsedChatRoute =
	| { kind: 'list' }
	| { kind: 'room'; mode: 'user'; userId: string }
	| { kind: 'room'; mode: 'direct'; participants: string }
	| { kind: 'room'; mode: 'room'; roomId: string }
	| { kind: 'room'; mode: 'messages'; messageId: string };

function chatDraftsStorageKey(viewerId: string): string {
	return `chatMessageDrafts:${viewerId}`;
}

function lastReadStorageKey(viewerId: string): string {
	return `federatedDmLastRead:${viewerId}`;
}

export function resolvePakkiChatAvailability(
	user: Pick<PakkiUserSummary, 'chatAvailable' | 'chatAvailability'> | null | undefined,
): PakkiChatAvailability {
	if (!user) return 'unavailable';
	if (user.chatAvailability != null) return user.chatAvailability;
	return user.chatAvailable ? 'available' : 'unavailable';
}

export function canAccessPakkiDirectMessages(
	user: Pick<PakkiUserSummary, 'chatAvailable' | 'chatAvailability'> | null | undefined,
	federation: 'all' | 'specified' | 'none' | undefined,
): boolean {
	if (!user) return false;
	return resolvePakkiChatAvailability(user) !== 'unavailable' || federation !== 'none';
}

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

export function getDirectMessageParticipantIds(note: Pick<Misskey.entities.Note, 'userId' | 'visibleUserIds'>): string[] {
	const seen = new Set<string>([note.userId]);
	for (const id of note.visibleUserIds ?? []) seen.add(id);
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

export function serializeDirectParticipantsParam(peerIds: readonly string[]): string {
	return [...new Set(peerIds.filter(Boolean))].sort().join(',');
}

export function makeDirectConversationPath(peerIds: readonly string[]): string {
	const serialized = serializeDirectParticipantsParam(peerIds);
	if (!serialized.includes(',') && serialized !== '') return `/chat/user/${serialized}`;
	return `/chat/direct/${serialized}`;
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

export function markFederatedDmRead(viewerId: string, conversationKey: string, createdAt: string | number): void {
	if (!viewerId) return;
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
	return (readLastReadMap(viewerId)[conversationKey] ?? 0) >= ms;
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

function safeDecodeSegment(raw: string): string {
	try { return decodeURIComponent(raw); } catch { return raw; }
}

export function parsePakkiChatRoute(fullPath: string): PakkiParsedChatRoute | null {
	const withoutQuery = fullPath.split('?')[0]?.split('#')[0] ?? '';
	const normalized = withoutQuery.length > 1 && withoutQuery.endsWith('/') ? withoutQuery.slice(0, -1) : withoutQuery;
	if (normalized === '/chat') return { kind: 'list' };
	const userMatch = normalized.match(/^\/chat\/user\/([^/]+)$/);
	if (userMatch?.[1]) return { kind: 'room', mode: 'user', userId: safeDecodeSegment(userMatch[1]) };
	const directMatch = normalized.match(/^\/chat\/direct\/([^/]+)$/);
	if (directMatch?.[1]) return { kind: 'room', mode: 'direct', participants: safeDecodeSegment(directMatch[1]) };
	const roomMatch = normalized.match(/^\/chat\/room\/([^/]+)$/);
	if (roomMatch?.[1]) return { kind: 'room', mode: 'room', roomId: safeDecodeSegment(roomMatch[1]) };
	const msgMatch = normalized.match(/^\/chat\/messages\/([^/]+)$/);
	if (msgMatch?.[1]) return { kind: 'room', mode: 'messages', messageId: safeDecodeSegment(msgMatch[1]) };
	return null;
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
		const resolved = await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: [...missingUserIds] }).catch(() => []);
		if (Array.isArray(resolved)) for (const u of resolved) peerMap.set(u.id, u);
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
		return { kind: 'loaded', user: null, directPeers: [], room: rRes.value, messages: finalMsgs, directNotesToSubscribe: [], canFetchMore: rawMsgs.length === limit, highlightedMessageId };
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
	text: string; fileId?: string;
}): Promise<{ message: PakkiUnifiedChatMessage; shouldSubscribeNote: boolean } | null> {
	const { viewerEntity, chatAvailability, isDirectGroup, isFederated, directPeers, directPeersMap, user, room, latestDirectNoteId, text, fileId } = opts;
	if (isDirectGroup || (user && (isFederated || chatAvailability !== 'available'))) {
		const peers = isDirectGroup ? directPeers : [user!];
		const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
			visibility: 'specified',
			visibleUserIds: peers.map((u) => u.id),
			replyId: latestDirectNoteId ?? undefined,
			localOnly: peers.every((u) => u.host == null),
			text: isDirectGroup ? formatGroupDirectMessageText(text, directPeers) : formatFederatedDirectMessageText(text, user!),
			fileIds: fileId ? [fileId] : undefined,
		});
		return { message: noteToUnifiedMessage(res.createdNote, viewerEntity, isDirectGroup ? directPeersMap : user!), shouldSubscribeNote: true };
	}
	if (user) {
		const created = await pakkiApi<Misskey.entities.ChatMessageLite>('chat/messages/create-to-user', { toUserId: user.id, text: text || undefined, fileId });
		return { message: normalizeChatMessage(created, viewerEntity, user), shouldSubscribeNote: false };
	}
	if (room) {
		const created = await pakkiApi<Misskey.entities.ChatMessageLite>('chat/messages/create-to-room', { toRoomId: room.id, text: text || undefined, fileId });
		return { message: normalizeChatMessage(created, viewerEntity, null), shouldSubscribeNote: false };
	}
	return null;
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
	const onChannelMessage = (raw: unknown) => {
		if (!raw || typeof raw !== 'object') return;
		const msg = raw as Misskey.entities.ChatMessageLite;
		onMessage(normalizeChatMessage(msg, viewerEntity, user), false);
		if (msg.fromUserId !== viewerEntity.id && !window.document.hidden) {
			bridge?.actions.markChatMessagesReadLocally?.();
			const ack = room ? pakkiApi('chat/messages/room-timeline', { roomId: room.id, limit: 1 }) : (user && canLocalChat ? pakkiApi('chat/messages/user-timeline', { userId: user.id, limit: 1 }) : null);
			void ack?.then(() => bridge?.actions.refreshCurrentAccount?.()).catch(() => {});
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
			const onMention = (raw: unknown) => {
				if (!raw || typeof raw !== 'object') return;
				const note = raw as Misskey.entities.Note;
				const matchedGroup = isDirectGroup && isDirectMessageNoteWithParticipants(note, viewerEntity.id, directPeerIds);
				const matchedUser = !isDirectGroup && user != null && isDirectMessageNoteWithPeer(note, viewerEntity.id, user.id);
				if (!matchedGroup && !matchedUser) return;
				const unified = noteToUnifiedMessage(note, viewerEntity, isDirectGroup ? directPeersMap : user!);
				onMessage(unified, true);
				markFederatedDmRead(viewerEntity.id, isDirectGroup ? getReadStateKeyForOtherIds(directPeerIds) : user!.id, unified.createdAt);
				if (note.userId !== viewerEntity.id && !window.document.hidden) {
					bridge?.actions.markChatMessagesReadLocally?.();
					void pakkiApi('notes/direct-messages', isDirectGroup ? { participantIds: directPeerIds, limit: 1 } : { userId: user!.id, limit: 1 }).then(() => bridge?.actions.refreshCurrentAccount?.()).catch(() => {});
				}
			};
			mainConn.on('mention', onMention);
			disposers.push(() => { mainConn.off('mention', onMention); mainConn.dispose(); });
		} catch {}
	}
	return () => { for (const d of disposers) d(); };
}
