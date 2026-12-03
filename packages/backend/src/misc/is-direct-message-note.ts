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

export function isFederatedDirectMessageNote(
	note: {
		visibility: string;
		userId: string;
		userHost?: string | null;
		visibleUserIds?: readonly string[] | null;
	},
	knownUsers?: readonly { id: string; host: string | null }[] | null,
): boolean {
	if (note.visibility !== 'specified') return false;
	const others = getSpecifiedOtherRecipientIds(note);
	if (others.length !== 1) return false;
	if (note.userHost != null) return true;
	if (knownUsers != null) {
		return knownUsers.some(u => u.id === others[0] && u.host != null);
	}
	return false;
}

export function excludeFederatedDirectMessages(query: SelectQueryBuilder<any>, alias = 'note'): void {
	query.andWhere(new Brackets(qb => {
		qb
			.where(`${alias}.visibility != 'specified'`)
			.orWhere(`cardinality(array_remove(${alias}.visibleUserIds, ${alias}.userId)) != 1`)
			.orWhere(new Brackets(localQb => {
				localQb
					.where(`${alias}.userHost IS NULL`)
					.andWhere(`NOT EXISTS (SELECT 1 FROM "user" "dm_peer" WHERE "dm_peer"."id" = (array_remove(${alias}.visibleUserIds, ${alias}.userId))[1] AND "dm_peer"."host" IS NOT NULL)`);
			}));
	}));
}
