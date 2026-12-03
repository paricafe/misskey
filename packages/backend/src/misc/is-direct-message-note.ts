/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, type SelectQueryBuilder } from 'typeorm';

export function getSpecifiedOtherRecipientIds(note: {
	userId: string;
	visibleUserIds?: readonly string[] | null;
}): string[] {
	const result: string[] = [];
	const seen = new Set<string>();
	for (const id of note.visibleUserIds ?? []) {
		if (id === note.userId || seen.has(id)) continue;
		seen.add(id);
		result.push(id);
	}
	return result;
}

export function getDirectMessageParticipantIds(note: {
	userId: string;
	visibleUserIds?: readonly string[] | null;
}): string[] {
	const seen = new Set<string>([note.userId]);
	for (const id of note.visibleUserIds ?? []) {
		seen.add(id);
	}
	return [...seen].sort();
}

export function getDirectMessageConversationKey(
	note: {
		visibility: string;
		userId: string;
		visibleUserIds?: readonly string[] | null;
	},
	viewerId: string,
): string | null {
	if (note.visibility !== 'specified') return null;
	const participants = getDirectMessageParticipantIds(note);
	if (participants.length < 2 || !participants.includes(viewerId)) return null;
	if (participants.length === 2) {
		const peerId = participants.find(id => id !== viewerId);
		return peerId ? `fed:${peerId}` : null;
	}
	return `fedGroup:${participants.join(',')}`;
}

export function isDirectMessageNote(note: {
	visibility: string;
	userId: string;
	visibleUserIds?: readonly string[] | null;
}): boolean {
	if (note.visibility !== 'specified') return false;
	return getSpecifiedOtherRecipientIds(note).length >= 1;
}

export function excludeDirectMessages(query: SelectQueryBuilder<any>, alias = 'note'): void {
	query.andWhere(new Brackets(qb => {
		qb
			.where(`${alias}.visibility != 'specified'`)
			.orWhere(`cardinality(array_remove(${alias}.visibleUserIds, ${alias}.userId)) = 0`);
	}));
}
