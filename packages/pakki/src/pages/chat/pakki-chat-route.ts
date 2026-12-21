/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiUserSummary } from '../../core/types.js';
import type * as Misskey from 'misskey-js';

export type PakkiChatAvailability = 'available' | 'readonly' | 'unavailable';

export type PakkiParsedChatRoute =
	| { kind: 'list' }
	| { kind: 'room'; mode: 'user'; userId: string }
	| { kind: 'room'; mode: 'direct'; participants: string }
	| { kind: 'room'; mode: 'room'; roomId: string }
	| { kind: 'room'; mode: 'messages'; messageId: string };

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

export function getDirectMessageParticipantIds(
	note: Pick<Misskey.entities.Note, 'userId' | 'visibleUserIds'>,
): string[] {
	const seen = new Set<string>([note.userId]);
	for (const id of note.visibleUserIds ?? []) seen.add(id);
	return [...seen].sort();
}

export function isDirectMessageNote(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds' | 'channelId'> | null | undefined,
): boolean {
	return note != null
		&& note.channelId == null
		&& note.visibility === 'specified'
		&& (note.visibleUserIds ?? []).some((id) => id !== note.userId);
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

export function serializeDirectParticipantsParam(peerIds: readonly string[]): string {
	return [...new Set(peerIds.filter(Boolean))].sort().join(',');
}

export function makeDirectConversationPath(peerIds: readonly string[]): string {
	const serialized = serializeDirectParticipantsParam(peerIds);
	if (!serialized.includes(',') && serialized !== '') return `/chat/user/${serialized}`;
	return `/chat/direct/${serialized}`;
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
