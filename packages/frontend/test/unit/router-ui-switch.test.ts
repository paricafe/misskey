/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	rewindHook: null as null | ((onReady: () => void) => void),
}));

vi.mock('@/ui/ui-modes.js', () => ({
	registerUiSwitchHistoryRewind: vi.fn((hook: ((onReady: () => void) => void) | null) => {
		mocks.rewindHook = hook;
	}),
}));

vi.mock('@/analytics.js', () => ({
	analytics: {
		page: vi.fn(),
	},
}));

describe('frontend router UI switch history rewind', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	test('ignores deeper intermediate popstate, resets unwindingForUiSwitch on finalize, and resumes normal popstate handling', async () => {
		vi.resetModules();
		mocks.rewindHook = null;

		const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {});
		vi.spyOn(window.history, 'length', 'get').mockReturnValue(10);
		window.history.replaceState({ misskeyNavIdx: 0 }, '', '/');

		const { mainRouter } = await import('@/router.js');
		expect(mocks.rewindHook).toBeTypeOf('function');

		// Simulate two pushed navigations so sessionNavIdx becomes 2
		mainRouter.push('/settings');
		mainRouter.push('/explore');

		const onReady = vi.fn();
		mocks.rewindHook!(onReady);
		expect(goSpy).toHaveBeenCalledWith(-2);

		// Deeper intermediate popstate must not prematurely finalize
		window.dispatchEvent(new PopStateEvent('popstate', { state: { misskeyNavIdx: 1 } }));
		expect(onReady).not.toHaveBeenCalled();

		// Target depth popstate finalizes and resets unwindingForUiSwitch
		window.dispatchEvent(new PopStateEvent('popstate', { state: { misskeyNavIdx: 0 } }));
		expect(onReady).toHaveBeenCalledTimes(1);

		// Subsequent popstate must NOT be swallowed after finalize
		const replaceSpy = vi.spyOn(mainRouter, 'replaceByPath');
		window.history.replaceState({ misskeyNavIdx: 0 }, '', '/settings');
		window.dispatchEvent(new PopStateEvent('popstate', { state: { misskeyNavIdx: 0 } }));
		expect(replaceSpy).toHaveBeenCalledWith('/settings');
	});
});
