/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { IdService } from '@/core/IdService.js';
import type { UsersRepository } from '@/models/_.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';

export function resolveNoteCreatedAtIso(
	idService: Pick<IdService, 'parse'> | undefined,
	noteId: MiNote['id'],
): string | undefined {
	if (typeof noteId !== 'string' || typeof idService?.parse !== 'function') return undefined;
	try {
		const parsed = idService.parse(noteId).date;
		return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
	} catch {
		return undefined;
	}
}

export async function prepareStreamNote(
	note: MiNote,
	deps: {
		idService?: Pick<IdService, 'parse'>;
		usersRepository?: Pick<UsersRepository, 'findOne'>;
	},
	fallbackUser?: Partial<MiUser> | null,
): Promise<MiNote & { createdAt?: string }> {
	const existingCreatedAt = (note as MiNote & { createdAt?: string }).createdAt;
	const createdAt = existingCreatedAt ?? resolveNoteCreatedAtIso(deps.idService, note.id);
	const candidateFallback = fallbackUser && (
		fallbackUser.requireSigninToViewContents !== undefined
		|| fallbackUser.makeNotesFollowersOnlyBefore !== undefined
		|| fallbackUser.makeNotesHiddenBefore !== undefined
	) ? (fallbackUser as MiUser) : null;
	let author = note.user ?? candidateFallback;
	if (author == null && typeof deps.usersRepository?.findOne === 'function') {
		author = await deps.usersRepository.findOne({
			where: { id: note.userId },
			select: {
				id: true,
				requireSigninToViewContents: true,
				makeNotesFollowersOnlyBefore: true,
				makeNotesHiddenBefore: true,
			},
		});
	}
	return {
		...note,
		...(createdAt != null ? { createdAt } : {}),
		...(author != null ? { user: author } : {}),
	};
}
