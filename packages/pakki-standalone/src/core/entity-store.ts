/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import {
	clearPakkiEntityStore,
	getPakkiNote,
	getPakkiUser,
	ingestPakkiNotes,
	ingestPakkiUsers,
	isPakkiNoteDeleted,
	markPakkiNoteDeleted,
	patchPakkiNote,
	subscribePakkiNote,
	subscribePakkiNoteDeleted,
	subscribePakkiUser,
} from '@pakki/core/entity-store.js';

export type PakkiNoteUpdatedEvent =
	| { id: string; type: 'reacted'; body: { reaction: string; emoji?: { name: string; url: string } | null; userId: string } }
	| { id: string; type: 'unreacted'; body: { reaction: string; userId: string } }
	| { id: string; type: 'deleted'; body: { deletedAt?: string } }
	| { id: string; type: 'pollVoted'; body: { choice: number; userId: string } };

const anyNoteEventListeners = new Set<(event: PakkiNoteUpdatedEvent) => void>();

export function ingestUser(user: Misskey.entities.UserLite | Misskey.entities.UserDetailed | null | undefined): void {
	if (!user?.id) return;
	ingestPakkiUsers([user]);
}

export function ingestNote(note: Misskey.entities.Note | null | undefined): Misskey.entities.Note | null {
	if (!note?.id) return null;
	ingestPakkiNotes([note]);
	return getPakkiNote(note.id) ?? note;
}

export function ingestNotes(notes: readonly Misskey.entities.Note[] | null | undefined): void {
	ingestPakkiNotes(notes);
}

export function subscribeNoteEvents(listener: (event: PakkiNoteUpdatedEvent) => void): () => void {
	anyNoteEventListeners.add(listener);
	return () => anyNoteEventListeners.delete(listener);
}

export function applyNoteUpdatedEvent(event: PakkiNoteUpdatedEvent, myUserId?: string | null): void {
	for (const fn of anyNoteEventListeners) fn(event);
	if (event.type === 'deleted') {
		markPakkiNoteDeleted(event.id);
		return;
	}

	const prev = getPakkiNote(event.id);
	if (!prev) return;

	if (event.type === 'reacted') {
		const { reaction, emoji, userId } = event.body;
		patchPakkiNote(event.id, (current) => {
			const nextReactions = { ...(current.reactions ?? {}) };
			nextReactions[reaction] = (nextReactions[reaction] ?? 0) + 1;
			const prevReactionCount = typeof current.reactionCount === 'number'
				? current.reactionCount
				: Object.values(current.reactions ?? {}).reduce((sum, count) => sum + count, 0);
			const nextEmojis = emoji?.name && emoji?.url
				? { ...(current.reactionEmojis ?? {}), [emoji.name]: emoji.url }
				: current.reactionEmojis;
			return {
				...current,
				reactions: nextReactions,
				reactionCount: prevReactionCount + 1,
				reactionEmojis: nextEmojis,
				myReaction: myUserId && userId === myUserId ? reaction : current.myReaction,
			};
		});
		return;
	}

	if (event.type === 'unreacted') {
		const { reaction, userId } = event.body;
		patchPakkiNote(event.id, (current) => {
			const nextReactions = { ...(current.reactions ?? {}) };
			const nextCount = (nextReactions[reaction] ?? 0) - 1;
			if (nextCount > 0) {
				nextReactions[reaction] = nextCount;
			} else {
				delete nextReactions[reaction];
			}
			const prevReactionCount = typeof current.reactionCount === 'number'
				? current.reactionCount
				: Object.values(current.reactions ?? {}).reduce((sum, count) => sum + count, 0);
			return {
				...current,
				reactions: nextReactions,
				reactionCount: Math.max(0, prevReactionCount - 1),
				myReaction: myUserId && userId === myUserId && current.myReaction === reaction ? null : current.myReaction,
			};
		});
		return;
	}

	if (event.type === 'pollVoted' && prev.poll) {
		const choiceIdx = event.body.choice;
		patchPakkiNote(event.id, (current) => {
			if (!current.poll) return current;
			const nextChoices = current.poll.choices.map((c, idx) => (
				idx !== choiceIdx
					? c
					: {
						...c,
						votes: c.votes + 1,
						isVoted: myUserId && event.body.userId === myUserId ? true : c.isVoted,
					}
			));
			return {
				...current,
				poll: {
					...current.poll,
					choices: nextChoices,
				},
			};
		});
	}
}

export {
	clearPakkiEntityStore as clearEntityStore,
	getPakkiNote as getNoteEntity,
	getPakkiUser as getUserEntity,
	isPakkiNoteDeleted as isNoteDeleted,
	markPakkiNoteDeleted as markNoteDeleted,
	subscribePakkiNote as subscribeNoteEntity,
	subscribePakkiNoteDeleted as subscribeNoteDeleted,
	subscribePakkiUser as subscribeUserEntity,
};
