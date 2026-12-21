/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { getDirectMessageOtherIds, markAllFederatedDmRead, markFederatedDmRead, noteToUnifiedMessage } from '@/utility/unified-chat.js';

vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));

const makeUser = (id: string) => ({
	id,
	username: id,
	name: id,
	host: null,
	avatarUrl: '',
	avatarBlurhash: null,
	avatarDecorations: [],
	isBot: false,
	isCat: false,
	emojis: {},
	onlineStatus: 'unknown',
	badgeRoles: [],
}) as never;

describe('noteToUnifiedMessage', () => {
	test('does not attribute peer reactions on group DMs to me', () => {
		const me = makeUser('me');
		const bob = makeUser('bob');
		const eve = makeUser('eve');
		const note = {
			id: 'group-dm-1',
			userId: 'me',
			user: me,
			createdAt: '2026-01-01T00:00:00.000Z',
			text: '@bob @eve hello',
			visibility: 'specified',
			visibleUserIds: ['bob', 'eve'],
			reactions: { '👍': 1, '🎉': 2 },
			myReaction: '🎉',
			files: [],
		} as never;

		const message = noteToUnifiedMessage(note, me, new Map([['bob', bob], ['eve', eve]]));
		const thumbsUp = message.reactions.filter(r => r.reaction === '👍');
		const party = message.reactions.filter(r => r.reaction === '🎉');

		expect(thumbsUp).toHaveLength(1);
		expect(thumbsUp[0].user.id).not.toBe('me');
		expect(party.some(r => r.user.id === 'me')).toBe(true);
		expect(party.some(r => r.user.id !== 'me')).toBe(true);
	});

	test('getDirectMessageOtherIds excludes channel-scoped specified notes', () => {
		expect(getDirectMessageOtherIds({
			visibility: 'specified',
			userId: 'bob',
			visibleUserIds: ['me'],
			channelId: 'ch-1',
		}, 'me')).toEqual([]);
		expect(getDirectMessageOtherIds({
			visibility: 'specified',
			userId: 'bob',
			visibleUserIds: ['me'],
			channelId: null,
		}, 'me')).toEqual(['bob']);
	});

	test('markFederatedDmRead and markAllFederatedDmRead clear shared Pakki federatedDmUnreadOverrides entries', () => {
		window.localStorage.setItem('federatedDmUnreadOverrides:me-sync', JSON.stringify({
			bob: { receivedAt: 2000, createdAt: 1500 },
			eve: { receivedAt: 4000, createdAt: 3500 },
		}));
		markFederatedDmRead('me-sync', 'bob', 1500);
		expect(JSON.parse(window.localStorage.getItem('federatedDmUnreadOverrides:me-sync') ?? '{}')).toEqual({
			eve: { receivedAt: 4000, createdAt: 3500 },
		});

		markAllFederatedDmRead('me-sync', 5000);
		expect(window.localStorage.getItem('federatedDmUnreadOverrides:me-sync')).toBeNull();
	});
});
