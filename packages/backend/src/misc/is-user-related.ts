/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiUser } from '@/models/_.js';

interface NoteLike {
	userId: MiUser['id'];
	reply?: NoteLike | null;
	renote?: NoteLike | null;
	replyUserId?: MiUser['id'] | null;
	renoteUserId?: MiUser['id'] | null;
}

export function isUserRelated(note: NoteLike | null | undefined, userIds: Set<string>, ignoreAuthor = false): boolean {
	if (!note) return false;
	if (!ignoreAuthor && userIds.has(note.userId)) return true;
	const replyUid = note.replyUserId ?? note.reply?.userId;
	if (replyUid != null && replyUid !== note.userId && userIds.has(replyUid)) return true;
	const renoteUid = note.renoteUserId ?? note.renote?.userId;
	return renoteUid != null && renoteUid !== note.userId && userIds.has(renoteUid);
}
