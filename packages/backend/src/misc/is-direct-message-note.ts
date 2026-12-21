/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, type SelectQueryBuilder } from 'typeorm';

type NoteVisibility = { visibility: string; userId: string; visibleUserIds?: readonly string[] | null; channelId?: string | null };

export function getSpecifiedOtherRecipientIds(note: Pick<NoteVisibility, 'userId' | 'visibleUserIds'>): string[] {
	const seen = new Set<string>();
	return (note.visibleUserIds ?? []).filter(id => id !== note.userId && !seen.has(id) && !!seen.add(id));
}

export function getDirectMessageParticipantIds(note: Pick<NoteVisibility, 'userId' | 'visibleUserIds'>): string[] {
	return [...new Set([note.userId, ...(note.visibleUserIds ?? [])])].sort();
}

export function getDirectMessageConversationKey(note: NoteVisibility, viewerId: string): string | null {
	if (note.channelId != null || note.visibility !== 'specified') return null;
	const participants = getDirectMessageParticipantIds(note);
	if (participants.length < 2 || !participants.includes(viewerId)) return null;
	if (participants.length === 2) {
		const peerId = participants.find(id => id !== viewerId);
		return peerId ? `fed:${peerId}` : null;
	}
	return `fedGroup:${participants.join(',')}`;
}

export const isDirectMessageNote = (note: NoteVisibility): boolean =>
	note.channelId == null && note.visibility === 'specified' && getSpecifiedOtherRecipientIds(note).length >= 1;

export function canTokenReadDirectMessages(token?: { permission?: readonly string[] } | null): boolean {
	return token == null || (token.permission?.includes('read:account') ?? false);
}

export function excludeDirectMessages(query: SelectQueryBuilder<any>, alias = 'note'): void {
	query.andWhere(new Brackets(qb => {
		qb.where(`${alias}.visibility != 'specified'`)
			.orWhere(`${alias}.channelId IS NOT NULL`)
			.orWhere(`cardinality(array_remove(${alias}.visibleUserIds, ${alias}.userId)) = 0`);
	}));
}
