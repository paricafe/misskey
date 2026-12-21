/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type DirectMessageNoteLike = {
	userId: string;
	visibility: string;
	visibleUserIds?: readonly string[] | null;
	channelId?: string | null;
};

export function isDirectMessageNote(note: DirectMessageNoteLike | null | undefined): boolean {
	return note != null
		&& note.channelId == null
		&& note.visibility === 'specified'
		&& (note.visibleUserIds ?? []).some(id => id !== note.userId);
}

export function getDirectMessageChatPath(
	note: DirectMessageNoteLike | null | undefined,
	loginId: string | null | undefined,
): string | null {
	if (!isDirectMessageNote(note) || !note || !loginId) return null;
	const participants = [...new Set([note.userId, ...(note.visibleUserIds ?? [])])].sort();
	if (participants.length < 2 || !participants.includes(loginId)) return null;
	const otherIds = participants.filter(id => id !== loginId);
	if (otherIds.length === 0) return null;
	return otherIds.length === 1 ? `/chat/user/${otherIds[0]}` : `/chat/direct/${otherIds.join(',')}`;
}

export function getDirectMessageNotificationTag(
	recipientUserId: string | null | undefined,
	dmChatPath: string | null | undefined,
): string | undefined {
	if (!recipientUserId || !dmChatPath) return undefined;
	return `chat:direct:${recipientUserId}:${dmChatPath}`;
}

export function shouldSuppressDirectMessagePush(
	note: DirectMessageNoteLike | null | undefined,
	recipientUserId: string | null | undefined,
	clients: readonly { visibilityState?: string; url: string }[],
	storedAccountIds: readonly string[],
): boolean {
	if (!recipientUserId) return false;
	const uniqueAccounts = new Set(storedAccountIds.filter(Boolean));
	if (uniqueAccounts.size !== 1 || !uniqueAccounts.has(recipientUserId)) return false;

	const dmChatPath = getDirectMessageChatPath(note, recipientUserId);
	if (!dmChatPath) return false;

	return clients.some(c => {
		if (c.visibilityState !== 'visible') return false;
		try {
			const pathname = new URL(c.url).pathname.replace(/\/+$/, '') || '/';
			return pathname === dmChatPath;
		} catch {
			return false;
		}
	});
}
