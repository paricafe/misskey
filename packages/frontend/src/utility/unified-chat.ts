/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { normalizeLocalReaction } from '@@/js/emoji-name.js';
import { extractApiErrorStatusAndCode, isMissingApiEndpointError } from '@@/js/network.js';
import { fetchUsersByIds } from '@/utility/fetch-users-by-ids.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { miLocalStorage } from '@/local-storage.js';

export type ClassicChatTransport = 'chat' | 'federated';

export type NormalizedChatReactionRecord = Misskey.entities.ChatMessageLite['reactions'][number] & {
	user: Misskey.entities.UserLite;
};

export type NormalizedChatMessage = Omit<Misskey.entities.ChatMessageLite, 'fromUser' | 'reactions'> & {
	transport?: ClassicChatTransport;
	fromUser: Misskey.entities.UserLite;
	reactions: NormalizedChatReactionRecord[];
	noteFiles?: Misskey.entities.DriveFile[];
	reactionEmojis?: Record<string, string>;
	toUser?: Misskey.entities.UserLite | null;
	toRoom?: Misskey.entities.ChatRoom | null;
	isRead?: boolean;
};

export type UnifiedChatHistoryEntry = {
	id: string;
	key: string;
	to: string;
	message: NormalizedChatMessage;
	other: Misskey.entities.UserLite | null;
	groupPeers: Misskey.entities.UserLite[];
	groupTitle: string;
	isMe: boolean;
	isRead: boolean;
};

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeReactionKey(reaction: string | null | undefined): string {
	if (!reaction) return '';
	const normalized = normalizeLocalReaction(reaction);
	if (normalized.startsWith(':')) return normalized;
	return normalized.includes('\u200d') ? normalized : normalized.replace(/\ufe0f/g, '');
}

function lastReadStorageKey(viewerId: string): `federatedDmLastRead:${string}` {
	return `federatedDmLastRead:${viewerId}`;
}

function readAllStorageKey(viewerId: string): `federatedDmReadAllAt:${string}` {
	return `federatedDmReadAllAt:${viewerId}`;
}

function unreadOverridesStorageKey(viewerId: string): `federatedDmUnreadOverrides:${string}` {
	return `federatedDmUnreadOverrides:${viewerId}`;
}

function activeReadAllStorageKey(viewerId: string): `federatedDmActiveReadAll:${string}` {
	return `federatedDmActiveReadAll:${viewerId}`;
}

type FederatedDmUnreadOverride = {
	receivedAt: number;
	createdAt: number;
};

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

function readStorageJson(key: Parameters<typeof miLocalStorage.getItemAsJson>[0]): unknown {
	try {
		return miLocalStorage.getItemAsJson(key);
	} catch {
		return undefined;
	}
}

function readLastReadMap(viewerId: string): Record<string, number> {
	const parsed = readStorageJson(lastReadStorageKey(viewerId));
	return parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)
		? parsed as Record<string, number>
		: {};
}

function readUnreadOverridesMap(viewerId: string): Record<string, FederatedDmUnreadOverride> {
	const parsed = readStorageJson(unreadOverridesStorageKey(viewerId));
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
		miLocalStorage.removeItem(unreadOverridesStorageKey(viewerId));
	} else {
		miLocalStorage.setItemAsJson(unreadOverridesStorageKey(viewerId), map);
	}
}

function getFederatedDmReadAllAt(viewerId: string): number {
	const raw = miLocalStorage.getItem(readAllStorageKey(viewerId));
	const parsed = raw == null ? 0 : Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function readActiveDirectReadAllState(viewerId: string): ActiveDirectReadAllState | null {
	const parsed = readStorageJson(activeReadAllStorageKey(viewerId));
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
		miLocalStorage.removeItem(activeReadAllStorageKey(viewerId));
	} else {
		miLocalStorage.setItemAsJson(activeReadAllStorageKey(viewerId), state);
	}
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
	miLocalStorage.setItem(readAllStorageKey(viewerId), String(next));
	const overrides = readUnreadOverridesMap(viewerId);
	let changed = false;
	for (const [key, entry] of Object.entries(overrides)) {
		if (!Number.isFinite(entry.receivedAt) || entry.receivedAt <= next) {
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
	miLocalStorage.setItemAsJson(lastReadStorageKey(viewerId), map);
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

export function getDirectMessageTransport(user: Pick<Misskey.entities.UserLite, 'host'>): ClassicChatTransport {
	return user.host == null ? 'chat' : 'federated';
}

export function isDirectMessageNote(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds' | 'channelId'> | null | undefined,
): boolean {
	return note != null
		&& note.channelId == null
		&& note.visibility === 'specified'
		&& (note.visibleUserIds ?? []).some((id) => id !== note.userId);
}

export function getDirectMessageParticipantIds(note: Pick<Misskey.entities.Note, 'userId' | 'visibleUserIds'>): string[] {
	const seen = new Set<string>([note.userId]);
	for (const id of note.visibleUserIds ?? []) seen.add(id);
	return [...seen].sort();
}

export function getDirectMessageOtherIds(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'> & { channelId?: string | null },
	myUserId: string,
): string[] {
	if (note.channelId != null || note.visibility !== 'specified') return [];
	const participants = getDirectMessageParticipantIds(note);
	if (participants.length < 2 || !participants.includes(myUserId)) return [];
	return participants.filter((id) => id !== myUserId);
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
	return actual.length === expected.length && actual.every((id, idx) => id === expected[idx]);
}

export function parseDirectParticipantsParam(param: string | null | undefined, myUserId: string): string[] {
	if (!param) return [];
	let decoded = param;
	try { decoded = decodeURIComponent(param); } catch { decoded = param; }
	return [...new Set(decoded.split(',').map((s) => s.trim()).filter((id) => id !== '' && id !== myUserId))].sort();
}

export function makeDirectConversationPath(peerIds: readonly string[]): string {
	const serialized = [...new Set(peerIds.filter(Boolean))].sort().join(',');
	if (!serialized.includes(',') && serialized !== '') return `/chat/user/${serialized}`;
	return `/chat/direct/${serialized}`;
}

export function getReadStateKeyForOtherIds(otherIds: readonly string[]): string {
	const sorted = [...new Set(otherIds.filter(Boolean))].sort();
	return sorted.length === 1 ? sorted[0]! : `group:${sorted.join(',')}`;
}

export function buildGroupEntryTitle(peers: readonly Misskey.entities.UserLite[]): string {
	const visibleNames = peers.slice(0, 3).map((u) => u.name || `@${u.username}`);
	return `${visibleNames.join(', ')}${peers.length > 3 ? ` (+${peers.length - 3})` : ''}`;
}

export function formatCanonicalMention(recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'>): string {
	return recipient.host == null ? `@${recipient.username}` : `@${recipient.username}@${recipient.host}`;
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
		const key = canonical.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		const hasMention = trimmed !== '' && new RegExp(`(?:^|\\s)${escapeRegExp(canonical)}(?:\\s|$)`, 'i').test(trimmed);
		if (!hasMention) prefixMentions.push(canonical);
	}
	if (prefixMentions.length === 0) return trimmed;
	return trimmed ? `${prefixMentions.join(' ')} ${trimmed}` : prefixMentions.join(' ');
}

export function formatFederatedDirectMessageText(
	text: string,
	recipient: Pick<Misskey.entities.UserLite, 'username' | 'host'>,
): string {
	return formatGroupDirectMessageText(text, [recipient]);
}

export function stripLeadingDirectMentions(
	text: string | null | undefined,
	recipients: readonly Pick<Misskey.entities.UserLite, 'username' | 'host'>[],
): string {
	if (!text) return '';
	if (recipients.length === 0) return text;
	let remaining = text;
	const patterns = recipients.map((r) => new RegExp(`^@${escapeRegExp(r.username)}(?:@[^\\s]+)?(?:\\s+|$)`, 'i'));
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
): NormalizedChatMessage {
	const fallbackUser = message.fromUser ?? (message.fromUserId === me.id ? me : peer ?? me);
	const reactions: NormalizedChatReactionRecord[] = (message.reactions ?? []).map((record) => ({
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
): NormalizedChatMessage {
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
	const reactions: NormalizedChatReactionRecord[] = [];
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

export function applyUnifiedReactionUpdate(
	message: NormalizedChatMessage,
	actor: Misskey.entities.UserLite,
	reaction: string,
	added: boolean,
): NormalizedChatMessage {
	if (message.transport === 'federated') {
		const targetKey = normalizeReactionKey(reaction);
		const withoutActor = added
			? message.reactions.filter((r) => r.user.id !== actor.id)
			: message.reactions.filter((r) => !(r.user.id === actor.id && (targetKey === '' || normalizeReactionKey(r.reaction) === targetKey)));
		return added
			? { ...message, reactions: [...withoutActor, { reaction, user: actor }] }
			: { ...message, reactions: withoutActor };
	}
	if (added) {
		if (message.reactions.some((r) => r.reaction === reaction && r.user.id === actor.id)) return message;
		return { ...message, reactions: [...message.reactions, { reaction, user: actor }] };
	}
	const idx = message.reactions.findIndex((r) => r.reaction === reaction && r.user.id === actor.id);
	if (idx === -1) return message;
	return { ...message, reactions: message.reactions.filter((_, i) => i !== idx) };
}

export function mergeChatMessagesAscending(list: readonly NormalizedChatMessage[]): NormalizedChatMessage[] {
	const byId = new Map<string, NormalizedChatMessage>();
	for (const item of list) byId.set(item.id, item);
	return [...byId.values()].sort((a, b) => {
		const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
		return diff !== 0 ? diff : a.id.localeCompare(b.id);
	});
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
		const resolved = await fetchUsersByIds([...missingUserIds]).catch(() => []);
		if (Array.isArray(resolved)) {
			for (const u of resolved) peerMap.set(u.id, u);
		}
	}
	return peerMap;
}

function upsertHistoryRecord(
	entryByKey: Map<string, UnifiedChatHistoryEntry>,
	entry: UnifiedChatHistoryEntry,
): void {
	const prev = entryByKey.get(entry.key);
	if (prev && new Date(prev.message.createdAt).getTime() >= new Date(entry.message.createdAt).getTime()) return;
	entryByKey.set(entry.key, entry);
}

let combinedHistoryAvailable = true;

async function fetchHistorySources(canLocalChat: boolean): Promise<[Misskey.entities.ChatMessage[], Misskey.entities.ChatMessage[], Misskey.entities.Note[]]> {
	const directNotes = () => misskeyApi('notes/direct-messages', { history: true, limit: 50 }).catch(() => []);
	if (!canLocalChat) return [[], [], await directNotes()];

	if (combinedHistoryAvailable) {
		try {
			const { users, rooms, notes } = await misskeyApi('chat/history-combined', { limit: 50 });
			return [users ?? [], rooms ?? [], notes ?? []];
		} catch (error) {
			if (extractApiErrorStatusAndCode(error).errorCode === 'PERMISSION_DENIED') return [[], [], await directNotes()];
			if (!isMissingApiEndpointError(error)) return [[], [], []];
			combinedHistoryAvailable = false;
		}
	}

	return Promise.all([
		misskeyApi('chat/history', { room: false, limit: 50 }).catch(() => []),
		misskeyApi('chat/history', { room: true, limit: 50 }).catch(() => []),
		directNotes(),
	]);
}

export async function fetchUnifiedChatHistory(
	me: Misskey.entities.UserLite,
	canLocalChat: boolean,
): Promise<UnifiedChatHistoryEntry[]> {
	const [userMsgs, roomMsgs, directNotes] = await fetchHistorySources(canLocalChat);
	const safeNotes = Array.isArray(directNotes) ? directNotes : [];
	const peerMap = await resolveDirectNotePeers(safeNotes, me.id);
	const entryByKey = new Map<string, UnifiedChatHistoryEntry>();

	for (const m of [...(Array.isArray(userMsgs) ? userMsgs : []), ...(Array.isArray(roomMsgs) ? roomMsgs : [])]) {
		const isMe = m.fromUserId === me.id;
		const isRead = isMe || Boolean(m.isRead);
		if (m.toRoomId != null) {
			upsertHistoryRecord(entryByKey, {
				id: m.id,
				key: `room:${m.toRoomId}`,
				to: `/chat/room/${m.toRoomId}`,
				message: normalizeChatMessage(m, me, null),
				other: null,
				groupPeers: [],
				groupTitle: '',
				isMe,
				isRead,
			});
			continue;
		}
		const other = isMe ? (m.toUser ?? null) : (m.fromUser ?? null);
		const otherId = other?.id ?? (isMe ? m.toUserId : m.fromUserId);
		if (!otherId || !other) continue;
		upsertHistoryRecord(entryByKey, {
			id: m.id,
			key: `user:${otherId}`,
			to: `/chat/user/${otherId}`,
			message: normalizeChatMessage(m, me, other),
			other,
			groupPeers: [],
			groupTitle: '',
			isMe,
			isRead,
		});
	}

	for (const note of safeNotes) {
		const otherIds = getDirectMessageOtherIds(note, me.id);
		if (otherIds.length === 0) continue;
		const peers = otherIds.map((id) => peerMap.get(id)).filter((u): u is Misskey.entities.UserLite => u != null);
		if (peers.length === 0) continue;
		const message = noteToUnifiedMessage(note, me, peerMap);
		const isMe = note.userId === me.id;
		const isSingle = otherIds.length === 1;
		const key = isSingle ? `user:${peers[0]!.id}` : `group:${otherIds.join(',')}`;
		upsertHistoryRecord(entryByKey, {
			id: isSingle ? `note:${note.id}` : key,
			key,
			to: makeDirectConversationPath(otherIds),
			message,
			other: peers[0] ?? null,
			groupPeers: isSingle ? [] : peers,
			groupTitle: isSingle ? '' : buildGroupEntryTitle(peers),
			isMe,
			isRead: isMe || Boolean(message.isRead),
		});
	}

	return [...entryByKey.values()].sort(
		(a, b) => new Date(b.message.createdAt).getTime() - new Date(a.message.createdAt).getTime(),
	);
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
}): Promise<NormalizedChatMessage[]> {
	const trimmed = opts.query.trim();
	if (!trimmed) return [];

	if (opts.participantIds && opts.participantIds.length >= 2) {
		const notes = await misskeyApi('notes/direct-messages', {
			query: trimmed,
			participantIds: [...opts.participantIds],
			limit: 20,
		}).catch(() => [] as Misskey.entities.Note[]);
		const map = opts.peersMap ?? new Map<string, Misskey.entities.UserLite>();
		return (Array.isArray(notes) ? notes : []).map((n) => noteToUnifiedMessage(n, opts.me, map));
	}

	if (opts.isFederated && opts.userId && opts.peer) {
		const notes = await misskeyApi('notes/direct-messages', {
			query: trimmed,
			userId: opts.userId,
			limit: 20,
		}).catch(() => [] as Misskey.entities.Note[]);
		return (Array.isArray(notes) ? notes : []).map((n) => noteToUnifiedMessage(n, opts.me, opts.peer!));
	}

	const [chatRes, directRes] = await Promise.all([
		opts.canLocalChat
			? misskeyApi('chat/messages/search', {
				query: trimmed,
				roomId: opts.roomId,
				userId: opts.userId,
			}).catch(() => [] as Misskey.entities.ChatMessage[])
			: Promise.resolve([] as Misskey.entities.ChatMessage[]),
		!opts.roomId
			? misskeyApi('notes/direct-messages', {
				query: trimmed,
				userId: opts.userId,
				limit: 20,
			}).catch(() => [] as Misskey.entities.Note[])
			: Promise.resolve([] as Misskey.entities.Note[]),
	]);

	const safeChat = Array.isArray(chatRes) ? chatRes : [];
	const safeNotes = Array.isArray(directRes) ? directRes : [];
	const noteMap = opts.peer
		? new Map<string, Misskey.entities.UserLite>([[opts.peer.id, opts.peer]])
		: await resolveDirectNotePeers(safeNotes, opts.me.id);
	const convertedChat = safeChat.map((m) => normalizeChatMessage(m, opts.me, opts.peer ?? null));
	const convertedDirect = safeNotes.flatMap((note) => (
		getDirectMessageOtherIds(note, opts.me.id).length === 0 ? [] : [noteToUnifiedMessage(note, opts.me, noteMap)]
	));

	return [...convertedChat, ...convertedDirect].sort(
		(a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
	);
}
