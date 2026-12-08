/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, h, KeepAlive, nextTick, ref } from 'vue';
import MkTimelineSwiper, { type TimelineSwipeHint } from '@/components/MkTimelineSwiper.vue';

const { animationPref } = vi.hoisted(() => ({
	animationPref: { value: true },
}));

vi.mock('@/preferences.js', () => ({
	prefer: {
		r: {
			animation: animationPref,
		},
	},
}));

function makeTouchEvent(type: string, x: number, y: number, activeTouches = type === 'touchend' || type === 'touchcancel' ? 0 : 1): TouchEvent {
	const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
	const touchList = activeTouches > 0 ? [{ clientX: x, clientY: y }] : [];
	Object.defineProperty(ev, 'touches', { value: touchList });
	Object.defineProperty(ev, 'changedTouches', { value: [{ clientX: x, clientY: y }] });
	return ev;
}

describe('MkTimelineSwiper', () => {
	let container: HTMLElement;
	let rafTime = 0;
	let rafCallbacks: Map<number, FrameRequestCallback>;
	let nextRafId = 1;
	const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

	beforeEach(() => {
		animationPref.value = true;
		rafTime = 0;
		rafCallbacks = new Map();
		nextRafId = 1;
		vi.spyOn(performance, 'now').mockImplementation(() => rafTime);
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
			const id = nextRafId++;
			rafCallbacks.set(id, cb);
			return id;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
			rafCallbacks.delete(id);
		});
		Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 400 });
		container = document.createElement('div');
		document.body.append(container);
	});

	afterEach(() => {
		container.remove();
		vi.restoreAllMocks();
		if (originalClientWidth) {
			Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
		} else {
			Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
		}
	});

	function stepRaf(dtMs: number) {
		rafTime += dtMs;
		const batch = Array.from(rafCallbacks.entries());
		rafCallbacks.clear();
		for (const [, cb] of batch) {
			cb(rafTime);
		}
	}

	function mountSwiper(options: { keepAlive?: boolean } = {}) {
		const tab = ref('home');
		const visible = ref(true);
		const hints: (TimelineSwipeHint | null)[] = [];
		const tabs = [{ key: 'home' }, { key: 'local' }, { key: 'social' }];

		const app = createApp({
			render() {
				const swiper = h(MkTimelineSwiper, {
					tabs,
					tab: tab.value,
					'onUpdate:tab': (next: string) => {
						tab.value = next;
					},
					onSwipeHint: (hint: TimelineSwipeHint | null) => {
						hints.push(hint);
					},
				}, {
					slide: ({ tabKey }: { tabKey: string }) => h('div', { 'data-tab': tabKey }, tabKey),
				});
				if (!options.keepAlive) return swiper;
				return h(KeepAlive, () => (visible.value ? swiper : null));
			},
		});
		app.mount(container);
		const viewport = container.firstElementChild as HTMLElement;
		return { app, tab, visible, hints, viewport };
	}

	test('defers tab model commit until spring settles and clears swiping class + hint', async () => {
		const { app, tab, hints, viewport } = mountSwiper();
		try {
			await nextTick();
			expect(viewport.className).not.toContain('swiping');

			viewport.dispatchEvent(makeTouchEvent('touchstart', 300, 100));
			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchmove', 280, 100));
			expect(viewport.className).toContain('swiping');

			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchmove', 120, 100));
			expect(tab.value).toBe('home');
			expect(hints.some(h => h != null && h.fromKey === 'home' && h.toKey === 'local')).toBe(true);

			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchend', 120, 100));
			// Still mid-spring immediately after release: tab must NOT commit yet.
			expect(tab.value).toBe('home');
			expect(viewport.className).toContain('swiping');

			for (let i = 0; i < 40 && rafCallbacks.size > 0; i++) {
				stepRaf(16);
			}
			await nextTick();

			expect(tab.value).toBe('local');
			expect(viewport.className).not.toContain('swiping');
			expect(hints.at(-1)).toBeNull();
		} finally {
			app.unmount();
		}
	});

	test('commits tab immediately when animation preference is disabled', async () => {
		animationPref.value = false;
		const { app, tab, hints, viewport } = mountSwiper();
		try {
			await nextTick();
			viewport.dispatchEvent(makeTouchEvent('touchstart', 300, 100));
			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchmove', 280, 100));
			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchmove', 120, 100));
			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchend', 120, 100));
			await nextTick();

			expect(tab.value).toBe('local');
			expect(viewport.className).not.toContain('swiping');
			expect(hints.at(-1)).toBeNull();
		} finally {
			app.unmount();
		}
	});

	test('commits pending target tab cleanly on KeepAlive deactivation mid-spring', async () => {
		const { app, tab, visible, viewport } = mountSwiper({ keepAlive: true });
		try {
			await nextTick();
			viewport.dispatchEvent(makeTouchEvent('touchstart', 300, 100));
			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchmove', 280, 100));
			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchmove', 120, 100));
			rafTime += 16;
			viewport.dispatchEvent(makeTouchEvent('touchend', 120, 100));
			expect(tab.value).toBe('home');

			visible.value = false;
			await nextTick();

			expect(tab.value).toBe('local');
			expect(viewport.className).not.toContain('swiping');
		} finally {
			app.unmount();
		}
	});
});
