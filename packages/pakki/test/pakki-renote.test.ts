/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type * as Misskey from 'misskey-js';
import {
	applyMockReactionToNote,
	getPakkiMyRenoteId,
	getPakkiMyRenoted,
	isPakkiHeartReaction,
	resetPakkiRenoteTracker,
	setPakkiMyRenoteId,
	setPakkiMyRenoted,
	smallerRenoteVisibility,
} from '@/note/note-helpers.js';

describe('Pakki renote tracker & note helpers', () => {
	test('tracks and clears created renote IDs alongside my-renoted flag', () => {
		resetPakkiRenoteTracker();
		setPakkiMyRenoted('note-1', true);
		setPakkiMyRenoteId('note-1', 'rn-99');

		expect(getPakkiMyRenoted('note-1')).toBe(true);
		expect(getPakkiMyRenoteId('note-1')).toBe('rn-99');

		setPakkiMyRenoteId('note-1', null);
		expect(getPakkiMyRenoteId('note-1')).toBeUndefined();

		setPakkiMyRenoteId('note-2', 'rn-100');
		resetPakkiRenoteTracker();
		expect(getPakkiMyRenoted('note-1')).toBeUndefined();
		expect(getPakkiMyRenoteId('note-2')).toBeUndefined();
	});

	test('smallerRenoteVisibility picks more restrictive visibility and isPakkiHeartReaction matches hearts', () => {
		expect(smallerRenoteVisibility('public', 'home')).toBe('home');
		expect(smallerRenoteVisibility('home', 'followers')).toBe('followers');
		expect(smallerRenoteVisibility('followers', 'specified')).toBe('specified');
		expect(isPakkiHeartReaction('❤️')).toBe(true);
		expect(isPakkiHeartReaction('❤')).toBe(true);
		expect(isPakkiHeartReaction('👍')).toBe(false);
	});

	test('applyMockReactionToNote updates counts cleanly when toggling or switching reaction', () => {
		const base = {
			id: 'n1',
			reactionCount: 1,
			reactions: { '❤️': 1 },
			myReaction: '❤️',
		} as unknown as Misskey.entities.Note;

		const switched = applyMockReactionToNote(base, '🔥');
		expect(switched.reactionCount).toBe(1);
		expect(switched.reactions).toEqual({ '🔥': 1 });
		expect(switched.myReaction).toBe('🔥');

		const cleared = applyMockReactionToNote(switched, null);
		expect(cleared.reactionCount).toBe(0);
		expect(cleared.reactions).toEqual({});
		expect(cleared.myReaction).toBeNull();
	});
});
