/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp, h, nextTick } from 'vue';
import { afterEach, describe, expect, test, vi } from 'vitest';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';

function makeTouchEvent(type: string, screenY: number): Event {
	const ev = new Event(type, { bubbles: true, cancelable: true });
	Object.defineProperty(ev, 'touches', {
		value: [{ screenY }],
	});
	return ev;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('MkPullToRefresh', () => {
	test('recovers from rejected refresher, handles touchcancel without refreshing, and cleans up window listeners on unmount', async () => {
		const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			cb(performance.now() + 1000);
			return 1;
		});

		let attempt = 0;
		const refresher = vi.fn(() => {
			attempt += 1;
			if (attempt === 1) {
				return Promise.reject(new Error('network down'));
			}
			return Promise.resolve();
		});

		const scrollHost = document.createElement('div');
		scrollHost.style.overflowY = 'auto';
		scrollHost.scrollTop = 0;
		document.body.appendChild(scrollHost);

		const app = createApp({
			render: () => h(MkPullToRefresh, { refresher }, {
				default: () => h('div', { 'data-content': 'true' }, 'Body'),
			}),
		});
		app.mount(scrollHost);
		await nextTick();

		try {
			const rootEl = scrollHost.firstElementChild as HTMLElement;
			expect(rootEl).not.toBeNull();

			// 1. touchcancel aborts pull cleanly without calling refresher.
			rootEl.dispatchEvent(makeTouchEvent('touchstart', 0));
			window.dispatchEvent(makeTouchEvent('touchmove', 260));
			window.dispatchEvent(new Event('touchcancel'));
			await Promise.resolve();
			await Promise.resolve();
			expect(refresher).not.toHaveBeenCalled();

			// 2. Pull beyond threshold whose refresher rejects must release isRefreshing so next pull still triggers.
			rootEl.dispatchEvent(makeTouchEvent('touchstart', 0));
			window.dispatchEvent(makeTouchEvent('touchmove', 260));
			window.dispatchEvent(new Event('touchend'));
			await new Promise((r) => setTimeout(r, 0));
			expect(refresher).toHaveBeenCalledTimes(1);
			expect(consoleErrorSpy).toHaveBeenCalled();

			// Second pull succeeds (proving isRefreshing was not wedged).
			rootEl.dispatchEvent(makeTouchEvent('touchstart', 0));
			window.dispatchEvent(makeTouchEvent('touchmove', 260));
			window.dispatchEvent(new Event('touchend'));
			await new Promise((r) => setTimeout(r, 0));
			expect(refresher).toHaveBeenCalledTimes(2);

			// 3. Unmounting mid-drag removes active window touch listeners cleanly.
			const removeSpy = vi.spyOn(window, 'removeEventListener');
			rootEl.dispatchEvent(makeTouchEvent('touchstart', 0));
			app.unmount();
			expect(removeSpy).toHaveBeenCalledWith('touchmove', expect.any(Function));
			expect(removeSpy).toHaveBeenCalledWith('touchend', expect.any(Function));
			expect(removeSpy).toHaveBeenCalledWith('touchcancel', expect.any(Function));
		} finally {
			scrollHost.remove();
		}
	});
});
