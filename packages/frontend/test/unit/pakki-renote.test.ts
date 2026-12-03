/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import { Paginator } from '@/utility/paginator.js';
import {
	getPakkiMyRenoteId,
	getPakkiMyRenoted,
	resetPakkiRenoteTracker,
	setPakkiMyRenoteId,
	setPakkiMyRenoted,
} from '@/composables/use-pakki-renote.js';

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(async () => []),
}));

describe('Pakki renote & timeline paginator removal', () => {
	test('Paginator.removeItemsBy removes matching items from items and aheadQueue while preserving quotes', () => {
		const paginator = new Paginator('notes/timeline', {});
		const pureRenote = {
			id: 'rn-1',
			createdAt: '2026-01-01T00:00:00.000Z',
			userId: 'u1',
			renoteId: 'target-1',
			text: null,
			cw: null,
			files: [],
		} as unknown as Misskey.entities.Note;
		const quoteNote = {
			id: 'qt-1',
			createdAt: '2026-01-01T00:00:01.000Z',
			userId: 'u1',
			renoteId: 'target-1',
			text: 'Quoting this',
			cw: null,
			files: [],
		} as unknown as Misskey.entities.Note;
		const otherRenote = {
			id: 'rn-2',
			createdAt: '2026-01-01T00:00:02.000Z',
			userId: 'u2',
			renoteId: 'target-1',
			text: null,
			cw: null,
			files: [],
		} as unknown as Misskey.entities.Note;
		const queuedRenote = {
			id: 'rn-queued',
			createdAt: '2026-01-01T00:00:03.000Z',
			userId: 'u1',
			renoteId: 'target-1',
			text: null,
			cw: null,
			files: [],
		} as unknown as Misskey.entities.Note;

		paginator.items.value = [pureRenote, quoteNote, otherRenote];
		paginator.enqueue(queuedRenote);
		expect(paginator.queuedAheadItemsCount.value).toBe(1);

		paginator.removeItemsBy((item) =>
			item.userId === 'u1' && item.renoteId === 'target-1' && item.text == null && item.cw == null && (item.files == null || item.files.length === 0),
		);

		expect(paginator.items.value.map((x) => x.id)).toEqual(['qt-1', 'rn-2']);
		expect(paginator.queuedAheadItemsCount.value).toBe(0);
	});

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
});
