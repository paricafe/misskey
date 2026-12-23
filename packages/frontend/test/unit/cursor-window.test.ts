/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { CursorWindowCore } from '@@/js/cursor-window.js';

function makeItems(start: number, count: number) {
	return Array.from({ length: count }, (_, i) => ({
		id: String(start - i).padStart(4, '0'),
	}));
}

describe('CursorWindowCore', () => {
	test('invalidates in-flight fetchOlder epoch when head release trims the window to 30 items', () => {
		const core = new CursorWindowCore();
		const initial = makeItems(100, 50);
		core.seedInitialBoundaries({
			rawHeadCursor: initial[0]!.id,
			rawTailCursor: initial.at(-1)!.id,
			rawCount: 50,
			requestedLimit: 50,
			direction: 'older',
		});

		const olderRequestEpoch = core.beginRequest();
		expect(core.oldestFetchedCursor).toBe('0051');

		const release = core.applyHeadItems({
			currentItems: initial,
			incomingItems: [{ id: '0101' }],
			isPinnedAtEntryEdge: true,
			maxWindowItems: 30,
		});

		expect(release.trimmed).toBe(true);
		expect(release.items).toHaveLength(30);
		expect(release.items[0]!.id).toBe('0101');
		expect(release.items.at(-1)!.id).toBe('0072');
		expect(core.oldestFetchedCursor).toBe('0072');
		expect(core.isEpochCurrent(olderRequestEpoch)).toBe(false);

		const staleResult = core.advanceBoundary({
			requestEpoch: olderRequestEpoch,
			direction: 'older',
			rawBoundaryCursor: '0021',
			rawCount: 30,
			requestedLimit: 30,
		});
		expect(staleResult.accepted).toBe(false);
		expect(core.oldestFetchedCursor).toBe('0072');
	});

	test('queues or preserves reading window without destructive trim when user is not pinned at top', () => {
		const core = new CursorWindowCore();
		const current = makeItems(100, 45);
		core.seedInitialBoundaries({
			rawHeadCursor: '0100',
			rawTailCursor: '0056',
			rawCount: 45,
			requestedLimit: 30,
			direction: 'older',
		});

		const queued = core.applyHeadItems({
			currentItems: current,
			incomingItems: [{ id: '0101' }],
			isPinnedAtEntryEdge: false,
			toQueueWhenUnpinned: true,
			maxWindowItems: 30,
		});
		expect(queued.trimmed).toBe(false);
		expect(queued.items).toHaveLength(45);
		expect(queued.items.at(-1)!.id).toBe('0056');
		expect(queued.queuedItems.map((x) => x.id)).toEqual(['0101']);

		const directUnpinned = core.applyHeadItems({
			currentItems: current,
			incomingItems: [{ id: '0101' }],
			isPinnedAtEntryEdge: false,
			toQueueWhenUnpinned: false,
			maxWindowItems: 30,
		});
		expect(directUnpinned.trimmed).toBe(false);
		expect(directUnpinned.items).toHaveLength(46);
		expect(directUnpinned.items.at(-1)!.id).toBe('0056');
	});

	test('replaces non-overlapping keepItems refresh instead of leaving permanent feed gap', () => {
		const core = new CursorWindowCore();
		const current = makeItems(100, 10);
		core.seedInitialBoundaries({
			rawHeadCursor: '0100',
			rawTailCursor: '0091',
			rawCount: 10,
			requestedLimit: 10,
			direction: 'older',
		});
		const oldEpoch = core.epoch;

		const nonOverlapping = makeItems(115, 10);
		const result = core.applyHeadItems({
			currentItems: current,
			incomingItems: nonOverlapping,
			rawHeadCursor: '0115',
			rawTailCursor: '0106',
			rawFetchedCount: 10,
			requestedLimit: 10,
			isPinnedAtEntryEdge: true,
			requireOverlapToKeepTail: true,
		});

		expect(result.replacedForGap).toBe(true);
		expect(result.epoch).toBeGreaterThan(oldEpoch);
		expect(result.items.map((x) => x.id)).toEqual(nonOverlapping.map((x) => x.id));
		expect(core.oldestFetchedCursor).toBe('0106');
	});

	test('advances raw cursor when entire page is filtered out and pauses on stalled duplicate cursor', () => {
		const core = new CursorWindowCore();
		core.seedInitialBoundaries({
			rawHeadCursor: '0090',
			rawTailCursor: '0071',
			rawCount: 20,
			requestedLimit: 20,
			direction: 'older',
		});

		const req1 = core.beginRequest();
		const filteredOutAdvance = core.advanceBoundary({
			requestEpoch: req1,
			direction: 'older',
			rawBoundaryCursor: '0051',
			rawCount: 20,
			requestedLimit: 20,
		});
		expect(filteredOutAdvance).toEqual({
			accepted: true,
			advanced: true,
			hasMore: true,
			paused: false,
		});
		expect(core.oldestFetchedCursor).toBe('0051');

		const req2 = core.beginRequest();
		const duplicateStall = core.advanceBoundary({
			requestEpoch: req2,
			direction: 'older',
			rawBoundaryCursor: '0051',
			rawCount: 20,
			requestedLimit: 20,
		});
		expect(duplicateStall.paused).toBe(true);
		expect(core.fetchOlderPaused).toBe(true);
	});

	test('pauses fetchNewer on failure or duplicate boundary and uses actual requestedLimit for exact-limit detection', () => {
		const core = new CursorWindowCore();
		core.seedInitialBoundaries({
			rawHeadCursor: '0020',
			rawTailCursor: '0001',
			rawCount: 20,
			requestedLimit: 30,
			direction: 'older',
			mode: 'exact-limit',
		});
		expect(core.canFetchOlder).toBe(false);

		core.reset({
			oldestFetchedCursor: '0001',
			newestFetchedCursor: '0015',
			canFetchOlder: false,
			canFetchNewer: true,
		});
		const epoch = core.beginRequest();
		core.recordFailure('newer', epoch);
		expect(core.fetchNewerPaused).toBe(true);

		core.resumePaused('newer');
		expect(core.fetchNewerPaused).toBe(false);

		const stalledNewer = core.advanceBoundary({
			requestEpoch: core.beginRequest(),
			direction: 'newer',
			rawBoundaryCursor: '0015',
			rawCount: 15,
			requestedLimit: 15,
		});
		expect(stalledNewer.paused).toBe(true);
		expect(core.fetchNewerPaused).toBe(true);
	});
});
