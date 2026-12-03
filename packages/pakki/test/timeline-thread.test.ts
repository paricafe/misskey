/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test } from 'vitest';
import { clearThreadConversationCache } from '../src/core/caches.js';
import { SAME_PAGE_MAX_INDEX_DISTANCE, buildTimelineThreadEntries } from '../src/core/timeline-thread.js';
import type { entities } from 'misskey-js';

function makeUser(id: string, username: string, host: string | null = null): entities.UserLite {
	return {
		id,
		name: username,
		username,
		host,
		avatarUrl: `/avatar/@${username}`,
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
	};
}

function makeNote(partial: Partial<entities.Note> & { id: string; user?: entities.UserLite }): entities.Note {
	const user = partial.user ?? makeUser(`u-${partial.id}`, `user_${partial.id}`);
	return {
		createdAt: '2026-12-01T10:00:00.000Z',
		text: `Post ${partial.id}`,
		cw: null,
		userId: user.id,
		user,
		replyId: null,
		reply: null,
		renoteId: null,
		renote: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactionCount: 0,
		reactions: {},
		reactionEmojis: {},
		emojis: {},
		fileIds: [],
		files: [],
		tags: [],
		visibleUserIds: [],
		mentions: [],
		...partial,
	};
}

afterEach(() => {
	clearThreadConversationCache();
});

describe('timeline-thread same-page clustering', () => {
	test('clusters replies within SAME_PAGE_MAX_INDEX_DISTANCE and 24h window and absorbs nearby root', () => {
		const root = makeNote({ id: 'n1', createdAt: '2026-12-01T10:00:00.000Z' });
		const mid = makeNote({ id: 'n2', createdAt: '2026-12-01T10:02:00.000Z' });
		const reply = makeNote({
			id: 'n3',
			createdAt: '2026-12-01T10:05:00.000Z',
			replyId: root.id,
			reply: root,
		});

		const entries = buildTimelineThreadEntries([reply, mid, root]);
		expect(entries.length).toBe(2);
		const cluster = entries.find((e) => e.threadTree != null);
		expect(cluster?.threadTree?.note.id).toBe('n1');
		expect(cluster?.threadTree?.children.map((c) => c.note.id)).toEqual(['n3']);
	});

	test('keeps standalone root unabsorbed beyond SAME_PAGE_MAX_INDEX_DISTANCE and leaves pure renotes ungrouped', () => {
		const root = makeNote({ id: 'root', createdAt: '2026-12-01T10:00:00.000Z' });
		const filler = Array.from({ length: SAME_PAGE_MAX_INDEX_DISTANCE + 2 }, (_, idx) => (
			makeNote({ id: `pad-${idx}`, createdAt: '2026-12-01T10:01:00.000Z' })
		));
		const reply = makeNote({
			id: 'late-reply',
			createdAt: '2026-12-01T10:03:00.000Z',
			replyId: 'root',
			reply: root,
		});
		const pureRenote = makeNote({
			id: 'rn-1',
			text: null,
			renoteId: root.id,
			renote: root,
		});

		const entries = buildTimelineThreadEntries([pureRenote, reply, ...filler, root]);
		expect(entries[0].note.id).toBe('rn-1');
		expect(entries[0].threadTree).toBeNull();
		expect(entries.some((e) => e.id === 'root' && e.threadTree == null)).toBe(true);
		const threadEntry = entries.find((e) => e.threadTree?.note.id === 'root');
		expect(threadEntry?.threadTree?.children.map((c) => c.note.id)).toEqual(['late-reply']);
	});
});
