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

	test('does not snap pull height to zero when touched during retract animation and resumes smoothly if pulled again', async () => {
		let now = 0;
		vi.spyOn(performance, 'now').mockImplementation(() => now);
		const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
		let nextRafId = 1;
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			const id = nextRafId++;
			rafQueue.push({ id, cb });
			return id;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
			const idx = rafQueue.findIndex(item => item.id === id);
			if (idx >= 0) rafQueue.splice(idx, 1);
		});
		const stepFrame = async (timeMs: number) => {
			now = timeMs;
			const next = rafQueue.shift();
			if (next) next.cb(timeMs);
			await nextTick();
		};

		const scrollHost = document.createElement('div');
		scrollHost.style.overflowY = 'auto';
		scrollHost.scrollTop = 0;
		document.body.appendChild(scrollHost);

		const app = createApp({
			render: () => h(MkPullToRefresh, { refresher: vi.fn(async () => {}) }, {
				default: () => h('div', { 'data-content': 'true' }, 'Body'),
			}),
		});
		app.mount(scrollHost);
		await nextTick();

		try {
			const rootEl = scrollHost.firstElementChild as HTMLElement;
			const frameHeight = () => {
				const frame = rootEl.querySelector<HTMLElement>('[style*="--frame-min-height"]');
				const match = frame?.getAttribute('style')?.match(/--frame-min-height:\s*(\d+)px/);
				return match ? Number(match[1]) : 0;
			};

			// 1. Pull 120px and release -> mid-retract -> tap must not snap height to 0px and must finish retracting.
			rootEl.dispatchEvent(makeTouchEvent('touchstart', 0));
			window.dispatchEvent(makeTouchEvent('touchmove', 120));
			await nextTick();
			expect(frameHeight()).toBeGreaterThan(0);

			window.dispatchEvent(new Event('touchend'));
			await stepFrame(100);
			const midHeight = frameHeight();
			expect(midHeight).toBeGreaterThan(0);

			rootEl.dispatchEvent(makeTouchEvent('touchstart', 50));
			await nextTick();
			expect(frameHeight()).toBe(midHeight);
			window.dispatchEvent(new Event('touchend'));
			await stepFrame(250);
			await Promise.resolve();
			await nextTick();
			expect(frameHeight()).toBe(0);

			// 2. Re-pulling down during retract continues smoothly from remaining distance.
			now = 300;
			rootEl.dispatchEvent(makeTouchEvent('touchstart', 0));
			window.dispatchEvent(makeTouchEvent('touchmove', 120));
			window.dispatchEvent(new Event('touchend'));
			await stepFrame(400);
			const heightBeforeRePull = frameHeight();
			expect(heightBeforeRePull).toBeGreaterThan(0);

			rootEl.dispatchEvent(makeTouchEvent('touchstart', 100));
			window.dispatchEvent(makeTouchEvent('touchmove', 140));
			await nextTick();
			expect(frameHeight()).toBeGreaterThan(heightBeforeRePull);

			window.dispatchEvent(new Event('touchend'));
			await stepFrame(700);
			await Promise.resolve();
			await nextTick();
			expect(frameHeight()).toBe(0);
		} finally {
			app.unmount();
			scrollHost.remove();
		}
	});

	test('keeps vertical overscroll disabled when scrolled away from top and clears inline styles on unmount', async () => {
		const scrollHost = document.createElement('div');
		scrollHost.style.overflowY = 'auto';
		scrollHost.scrollTop = 0;
		document.body.appendChild(scrollHost);

		const app = createApp({
			render: () => h(MkPullToRefresh, { refresher: vi.fn(async () => {}) }, {
				default: () => h('div', { 'data-content': 'true' }, 'Body'),
			}),
		});
		app.mount(scrollHost);
		await nextTick();

		try {
			const rootEl = scrollHost.firstElementChild as HTMLElement;
			expect(scrollHost.style.overscrollBehavior).toBe('contain none');

			scrollHost.scrollTop = 480;
			rootEl.dispatchEvent(makeTouchEvent('touchstart', 300));
			rootEl.dispatchEvent(new Event('touchend'));
			expect(scrollHost.style.overscrollBehavior).toBe('contain none');
			expect(scrollHost.style.touchAction).toBe('');
		} finally {
			app.unmount();
			expect(scrollHost.style.overscrollBehavior).toBe('');
			expect(scrollHost.style.touchAction).toBe('');
			scrollHost.remove();
		}
	});
});
