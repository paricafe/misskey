/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	misskeyApi: vi.fn(),
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: mocks.misskeyApi,
}));

vi.mock('@/i.js', () => ({
	$i: {
		id: 'u1',
		movedTo: null,
		achievements: [],
		policies: {
			chatAvailability: 'available',
		},
	},
	iAmModerator: false,
	iAmAdmin: false,
}));

describe('background Load failed resilience', () => {
	afterEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
		vi.useRealTimers();
	});

	test('claimAchievement catches transient TypeError Load failed and removes item so retry succeeds without unhandledrejection', async () => {
		vi.useFakeTimers();
		const unhandled: unknown[] = [];
		const onUnhandled = (event: PromiseRejectionEvent) => {
			event.preventDefault();
			unhandled.push(event.reason);
		};
		window.addEventListener('unhandledrejection', onUnhandled);
		try {
			mocks.misskeyApi.mockRejectedValueOnce(new TypeError('Load failed'));
			const { claimAchievement, claimedAchievements } = await import('@/utility/achievements.js');
			const firstClaim = claimAchievement('notes1');
			await vi.advanceTimersByTimeAsync(600);
			await firstClaim;
			expect(unhandled).toEqual([]);
			expect(claimedAchievements).not.toContain('notes1');

			mocks.misskeyApi.mockResolvedValueOnce(undefined);
			const secondClaim = claimAchievement('notes1');
			await vi.advanceTimersByTimeAsync(600);
			await secondClaim;
			expect(claimedAchievements).toContain('notes1');
			expect(mocks.misskeyApi).toHaveBeenCalledTimes(2);
		} finally {
			window.removeEventListener('unhandledrejection', onUnhandled);
		}
	});

	test('PreferencesManager catches transient cloudGetBulk Load failed without unhandledrejection', async () => {
		const unhandled: unknown[] = [];
		const onUnhandled = (event: PromiseRejectionEvent) => {
			event.preventDefault();
			unhandled.push(event.reason);
		};
		window.addEventListener('unhandledrejection', onUnhandled);
		try {
			const { PreferencesManager } = await import('@/preferences/manager.js');
			const manager = new PreferencesManager({
				load: () => null,
				save: () => {},
				cloudSet: async () => {},
				cloudGet: async () => null,
				cloudGetBulk: async () => {
					throw new TypeError('Load failed');
				},
			}, { id: 'u1' } as never);
			await manager.cloudReady;
			expect(unhandled).toEqual([]);
		} finally {
			window.removeEventListener('unhandledrejection', onUnhandled);
		}
	});
});
