/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, h, KeepAlive, nextTick, provide, ref } from 'vue';
import { VirtualListLayout } from '@@/js/virtual-list-layout.js';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { DI } from '@/di.js';
import {
	buildClassicHistoryScrollKey,
	clearClassicHistoryScrollForTest,
	getClassicSessionHistoryEntryId,
	registerClassicMainHistoryRouter,
	setClassicHistoryScroll,
} from '@/utility/history-scroll-store.js';

const observers: TestResizeObserver[] = [];
const heights = new Map<string, number>();
let scrollContainer: HTMLElement;
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
const animations: { element: HTMLElement; keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> }[] = [];

class TestResizeObserver {
	observed = new Set<Element>();
	disconnected = false;
	constructor(private callback: ResizeObserverCallback) { observers.push(this); }
	observe(element: Element) { this.observed.add(element); }
	unobserve(element: Element) { this.observed.delete(element); }
	disconnect() { this.disconnected = true; this.observed.clear(); }
	notify(element: Element) {
		this.callback([{ target: element } as ResizeObserverEntry], this as unknown as ResizeObserver);
	}
}

beforeEach(() => {
	vi.useFakeTimers();
	observers.length = 0;
	heights.clear();
	animations.length = 0;
	Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: vi.fn(function (this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
		const animation = { element: this, keyframes, options, cancel: vi.fn(), onfinish: null, oncancel: null };
		animations.push(animation);
		return animation;
	}) });
	vi.stubGlobal('ResizeObserver', TestResizeObserver);
	scrollContainer = document.createElement('div');
	scrollContainer.style.overflowY = 'auto';
	Object.defineProperty(scrollContainer, 'clientHeight', { value: 300 });
	document.body.append(scrollContainer);
	vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
		let top = this === scrollContainer ? 20 : this.hasAttribute('data-virtual-list') ? 120 - scrollContainer.scrollTop : 0;
		if (this.hasAttribute('data-virtual-item')) {
			top = 120 - scrollContainer.scrollTop;
			for (const sibling of Array.from(this.parentElement!.children)) {
				if (sibling === this) break;
				const element = sibling as HTMLElement;
				top += element.hasAttribute('data-virtual-item') ? heights.get(element.dataset.virtualItem!) ?? 100 : parseFloat(element.style.height) || 0;
			}
		}
		const height = this.hasAttribute('data-virtual-item') ? heights.get(this.dataset.virtualItem!) ?? 100 : 300;
		return { x: 0, y: top, top, bottom: top + height, left: 0, right: 100, width: 100, height, toJSON: () => ({}) } as DOMRect;
	});
});

afterEach(() => {
	scrollContainer.remove();
	vi.restoreAllMocks();
	if (originalAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
	else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

async function flush() {
	await nextTick();
	await vi.advanceTimersByTimeAsync(50);
	await nextTick();
}

function mountList(overscan = 200, animationEnabled = false) {
	const animate = ref(animationEnabled);
	const items = ref(Array.from({ length: 500 }, (_, i) => ({ id: `note-${i}` })));
	const visible = ref(true);
	const app = createApp({
		render: () => h(KeepAlive, () => visible.value ? h(MkVirtualList, { items: items.value, estimatedHeight: 100, overscan, animate: animate.value }, {
			default: ({ item }: { item: { id: string } }) => h('button', item.id),
		}) : null),
	});
	app.mount(scrollContainer);
	return { app, items, visible, animate };
}

function renderedIds() {
	return Array.from(scrollContainer.querySelectorAll<HTMLElement>('[data-virtual-item]'), el => el.dataset.virtualItem!);
}

describe('MkVirtualList', () => {
	test('retains only the focused row when it scrolls away, then releases it on blur', async () => {
		const { app } = mountList();
		try {
			await flush();
			const button = scrollContainer.querySelector<HTMLButtonElement>('[data-virtual-item="note-0"] button')!;
			button.focus();
			expect(document.activeElement).toBe(button);
			scrollContainer.scrollTop = 10100;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(document.activeElement).toBe(button);
			expect(renderedIds()).toContain('note-0');
			expect(renderedIds()).toContain('note-100');
			expect(renderedIds()).not.toContain('note-50');
			expect(renderedIds().length).toBeLessThan(20);
			button.blur();
			await flush();
			expect(renderedIds()).not.toContain('note-0');
			expect(renderedIds()).toContain('note-100');
		} finally {
			app.unmount();
		}
	});

	test('mounts a bounded set and follows its nested scroll container', async () => {
		const { app } = mountList();
		try {
			await flush();
			expect(renderedIds()).toContain('note-0');
			expect(renderedIds().length).toBeLessThan(20);
			scrollContainer.scrollTop = 10100;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(renderedIds()).toContain('note-100');
			expect(renderedIds()).not.toContain('note-0');
			expect(renderedIds().length).toBeLessThan(20);
		} finally {
			app.unmount();
		}
	});

	test('retains the visible position when earlier items change height or are inserted', async () => {
		const { app, items } = mountList(500);
		try {
			scrollContainer.scrollTop = 325;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			const first = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="note-0"]')!;
			expect(first).toBeTruthy();
			heights.set('note-0', 150);
			observers.at(-1)!.notify(first);
			await flush();
			expect(scrollContainer.scrollTop).toBe(375);
			items.value = [{ id: 'new' }, ...items.value];
			await flush();
			expect(scrollContainer.scrollTop).toBe(475);
		} finally {
			app.unmount();
		}
	});

	test('animates visible new rows and displaced rows only when animation is enabled', async () => {
		const { app, items } = mountList(200, true);
		try {
			await flush();
			expect(animations).toHaveLength(0);
			items.value = [{ id: 'new' }, ...items.value];
			await flush();
			const entrance = animations.find(animation => animation.element.dataset.virtualItem === 'new');
			expect(entrance?.keyframes[0].opacity).toBe(0);
			expect(entrance?.keyframes.at(-1)?.opacity).toBe(1);
			expect(entrance?.options.duration).toBe(700);
			const displaced = animations.find(animation => animation.element.dataset.virtualItem === 'note-0');
			expect(displaced?.keyframes[0].transform).toBe('translateY(-100px)');
			expect(displaced?.keyframes.at(-1)?.transform).toBe('translateY(0)');
		} finally {
			app.unmount();
		}
	});

	test('keeps a new row animation running when its measured height changes', async () => {
		const { app, items } = mountList(200, true);
		try {
			await flush();
			items.value = [{ id: 'new' }, ...items.value];
			await flush();
			const row = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="new"]')!;
			const entrance = animations.find(animation => animation.element === row);
			expect(entrance).toBeDefined();
			heights.set('new', 150);
			observers.at(-1)!.notify(row);
			await flush();
			expect(scrollContainer.querySelector('[data-virtual-item="new"]')).toBe(row);
			expect(entrance!.cancel).not.toHaveBeenCalled();
		} finally {
			app.unmount();
		}
	});

	test('does not animate a new row when animation is disabled', async () => {
		const { app, items } = mountList();
		try {
			await flush();
			items.value = [{ id: 'new' }, ...items.value];
			await flush();
			expect(renderedIds()).toContain('new');
			expect(animations).toHaveLength(0);
		} finally {
			app.unmount();
		}
	});

	test('cancels running animations when the animation preference is disabled', async () => {
		const { app, items, animate } = mountList(200, true);
		try {
			await flush();
			items.value = [{ id: 'new-1' }, ...items.value];
			await flush();
			const running = [...animations];
			expect(running.length).toBeGreaterThan(0);
			animate.value = false;
			await flush();
			expect(running.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true);
			const count = animations.length;
			items.value = [{ id: 'new-2' }, ...items.value];
			await flush();
			expect(animations).toHaveLength(count);
		} finally {
			app.unmount();
		}
	});

	test('does not animate older appended rows or rows mounted again after scrolling', async () => {
		const { app, items } = mountList(200, true);
		try {
			await flush();
			scrollContainer.scrollTop = 49900;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			items.value = [...items.value, { id: 'older' }];
			await flush();
			expect(renderedIds()).toContain('older');
			scrollContainer.scrollTop = 10100;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(renderedIds()).toContain('note-100');
			scrollContainer.scrollTop = 0;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(renderedIds()).toContain('note-0');
			expect(animations).toHaveLength(0);
		} finally {
			app.unmount();
		}
	});

	test('cancels active row animations on deactivation and unmount', async () => {
		const { app, items, visible } = mountList(200, true);
		let unmounted = false;
		try {
			await flush();
			items.value = [{ id: 'new-1' }, ...items.value];
			await flush();
			const beforeDeactivation = [...animations];
			expect(beforeDeactivation.length).toBeGreaterThan(0);
			visible.value = false;
			await flush();
			expect(beforeDeactivation.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true);
			visible.value = true;
			await flush();
			const count = animations.length;
			items.value = [{ id: 'new-2' }, ...items.value];
			await flush();
			const beforeUnmount = animations.slice(count);
			expect(beforeUnmount.length).toBeGreaterThan(0);
			app.unmount();
			unmounted = true;
			expect(beforeUnmount.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true);
		} finally {
			if (!unmounted) app.unmount();
		}
	});

	test('releases observation and scroll listeners on deactivation and unmount', async () => {
		const added = vi.spyOn(scrollContainer, 'addEventListener');
		const removed = vi.spyOn(scrollContainer, 'removeEventListener');
		const { app, visible } = mountList();
		const assertReleased = () => {
			for (const [type, listener] of added.mock.calls) {
				if (type === 'scroll') expect(removed.mock.calls.some(([removedType, removedListener]) => removedType === type && removedListener === listener)).toBe(true);
			}
		};
		try {
			await flush();
			visible.value = false;
			await flush();
			expect(observers[0].disconnected).toBe(true);
			assertReleased();
			visible.value = true;
			await flush();
			expect(observers.length).toBeGreaterThanOrEqual(2);
		} finally {
			app.unmount();
		}
		expect(observers.every(observer => observer.disconnected)).toBe(true);
		assertReleased();
	});

	test('does not push scrollTop back down when prepending items while scrolling to top', async () => {
		const { app, items } = mountList(200);
		try {
			scrollContainer.scrollTop = 500;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			items.value = [{ id: 'new-1' }, { id: 'new-2' }, ...items.value];
			scrollContainer.scrollTop = 0;
			await flush();
			expect(scrollContainer.scrollTop).toBe(0);
		} finally {
			app.unmount();
		}
	});

	test('ignores zero-sized measurements while hidden', async () => {
		const { app } = mountList(200);
		try {
			await flush();
			const beforeCount = renderedIds().length;
			const first = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="note-0"]')!;
			const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
				x: 0, y: 0, top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, toJSON: () => ({}),
			} as DOMRect);
			observers.at(-1)!.notify(first);
			await flush();
			rectSpy.mockRestore();
			expect(renderedIds().length).toBe(beforeCount);
		} finally {
			app.unmount();
		}
	});

	test('skips slot re-rendering while scrolling within an unchanged visible range', async () => {
		let slotCalls = 0;
		const items = ref(Array.from({ length: 50 }, (_, i) => ({ id: `note-${i}` })));
		const app = createApp({
			render: () => h(MkVirtualList, { items: items.value, estimatedHeight: 100, overscan: 200 }, {
				default: ({ item }: { item: { id: string } }) => {
					slotCalls++;
					return h('button', item.id);
				},
			}),
		});
		app.mount(scrollContainer);
		try {
			await flush();
			const initialCalls = slotCalls;
			for (let px = 1; px <= 10; px++) {
				scrollContainer.scrollTop = px;
				scrollContainer.dispatchEvent(new Event('scroll'));
				await flush();
			}
			expect(slotCalls).toBe(initialCalls);
		} finally {
			app.unmount();
		}
	});

	test('updates layout when ResizeObserver reports borderBoxSize changes', async () => {
		const { app } = mountList(200);
		try {
			await flush();
			const root = scrollContainer.querySelector<HTMLElement>('[data-virtual-list]')!;
			const bottomSpacer = () => root.lastElementChild as HTMLElement;
			const beforeBottom = parseFloat(bottomSpacer().style.height);
			const first = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="note-0"]')!;
			heights.set('note-0', 180);
			const observer = observers.at(-1)!;
			(observer as unknown as { callback: ResizeObserverCallback }).callback(
				[{ target: first, borderBoxSize: [{ inlineSize: 100, blockSize: 180 }] } as unknown as ResizeObserverEntry],
				observer as unknown as ResizeObserver,
			);
			await flush();
			expect(parseFloat(bottomSpacer().style.height)).toBe(beforeBottom + 100);
		} finally {
			app.unmount();
		}
	});

	test('reversed mode keeps reading anchor on older prepend and bottom append while staying pinned at bottom', async () => {
		const items = ref(Array.from({ length: 100 }, (_, i) => ({ id: `msg-${i}` })));
		const reversedContainer = document.createElement('div');
		reversedContainer.style.overflowY = 'auto';
		Object.defineProperty(reversedContainer, 'clientHeight', { value: 300 });
		document.body.append(reversedContainer);
		const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === reversedContainer) {
				return { x: 0, y: 20, top: 20, bottom: 320, left: 0, right: 100, width: 100, height: 300, toJSON: () => ({}) } as DOMRect;
			}
			if (this.hasAttribute('data-virtual-list')) {
				let totalHeight = 0;
				for (const child of Array.from(this.children)) {
					const el = child as HTMLElement;
					totalHeight += el.hasAttribute('data-virtual-item') ? 100 : parseFloat(el.style.height) || 0;
				}
				const top = 320 - totalHeight - reversedContainer.scrollTop;
				return { x: 0, y: top, top, bottom: top + totalHeight, left: 0, right: 100, width: 100, height: totalHeight, toJSON: () => ({}) } as DOMRect;
			}
			return { x: 0, y: 0, top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100, toJSON: () => ({}) } as DOMRect;
		});
		const app = createApp({
			render: () => h(MkVirtualList, { items: items.value, estimatedHeight: 100, overscan: 200, reversed: true }, {
				default: ({ item }: { item: { id: string } }) => h('div', item.id),
			}),
		});
		app.mount(reversedContainer);
		const ids = () => Array.from(reversedContainer.querySelectorAll<HTMLElement>('[data-virtual-item]'), el => el.dataset.virtualItem!);
		try {
			await flush();
			expect(ids()).toContain('msg-99');
			expect(ids()).not.toContain('msg-0');

			items.value = [...items.value, { id: 'msg-100' }];
			await flush();
			expect(reversedContainer.scrollTop).toBe(0);
			expect(ids()).toContain('msg-100');

			reversedContainer.scrollTop = -5000;
			reversedContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(ids()).toContain('msg-48');

			items.value = [
				...Array.from({ length: 10 }, (_, i) => ({ id: `older-${i}` })),
				...items.value,
			];
			await flush();
			expect(reversedContainer.scrollTop).toBe(-5000);
			expect(ids()).toContain('msg-48');

			items.value = [...items.value, { id: 'msg-101' }];
			await flush();
			expect(reversedContainer.scrollTop).toBe(-5100);
		} finally {
			app.unmount();
			rectSpy.mockRestore();
			reversedContainer.remove();
		}
	});

	test('expands overscan in scroll direction on fast scroll and decays back when idle', async () => {
		const { app } = mountList(200);
		try {
			await flush();
			scrollContainer.scrollTop = 2000;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await nextTick();
			expect(renderedIds()).toContain('note-26');
			await vi.advanceTimersByTimeAsync(350);
			await nextTick();
			expect(renderedIds()).not.toContain('note-26');
		} finally {
			app.unmount();
		}
	});

	test('skips child item re-rendering when ResizeObserver updates an item height within an unchanged range', async () => {
		let childRenderCalls = 0;
		const { defineComponent } = await import('vue');
		const RowProbe = defineComponent({
			props: { id: { type: String, required: true } },
			render() {
				childRenderCalls++;
				return h('button', this.id);
			},
		});
		const items = ref(Array.from({ length: 50 }, (_, i) => ({ id: `note-${i}` })));
		const app = createApp({
			render: () => h(MkVirtualList, { items: items.value, estimatedHeight: 100, overscan: 650 }, {
				default: ({ item }: { item: { id: string } }) => h(RowProbe, { id: item.id }),
			}),
		});
		app.mount(scrollContainer);
		try {
			await flush();
			const beforeIds = renderedIds();
			const initialChildCalls = childRenderCalls;
			const root = scrollContainer.querySelector<HTMLElement>('[data-virtual-list]')!;
			const bottomSpacer = () => root.lastElementChild as HTMLElement;
			const beforeBottom = parseFloat(bottomSpacer().style.height);
			const first = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="note-0"]')!;
			heights.set('note-0', 140);
			const observer = observers.at(-1)!;
			(observer as unknown as { callback: ResizeObserverCallback }).callback(
				[{ target: first, borderBoxSize: [{ inlineSize: 100, blockSize: 140 }] } as unknown as ResizeObserverEntry],
				observer as unknown as ResizeObserver,
			);
			await flush();
			expect(renderedIds()).toEqual(beforeIds);
			expect(parseFloat(bottomSpacer().style.height)).toBe(beforeBottom);
			expect(childRenderCalls).toBe(initialChildCalls);
		} finally {
			app.unmount();
		}
	});

	test('suppresses scrollTop anchoring during smooth scroll to top on prepend and ResizeObserver', async () => {
		const items = ref(Array.from({ length: 500 }, (_, i) => ({ id: `note-${i}` })));
		const suppressAnchoring = ref(false);
		const app = createApp({
			render: () => h(MkVirtualList, {
				items: items.value,
				estimatedHeight: 100,
				overscan: 200,
				suppressAnchoring: suppressAnchoring.value,
			}, {
				default: ({ item }: { item: { id: string } }) => h('button', item.id),
			}),
		});
		app.mount(scrollContainer);
		try {
			scrollContainer.scrollTop = 500;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();

			suppressAnchoring.value = true;
			await nextTick();

			items.value = [{ id: 'new-1' }, { id: 'new-2' }, ...items.value];
			await flush();
			expect(scrollContainer.scrollTop).toBe(500);

			const first = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="note-0"]')!;
			expect(first).toBeTruthy();
			heights.set('note-0', 180);
			observers.at(-1)!.notify(first);
			await flush();
			expect(scrollContainer.scrollTop).toBe(500);

			suppressAnchoring.value = false;
			await flush();
			items.value = [{ id: 'new-3' }, ...items.value];
			await flush();
			expect(scrollContainer.scrollTop).toBe(600);
		} finally {
			app.unmount();
		}
	});

	test('setAnchoringSuppressed cancels already-queued nextTick scroll adjustment', async () => {
		const items = ref(Array.from({ length: 500 }, (_, i) => ({ id: `note-${i}` })));
		const listRef = ref<{ setAnchoringSuppressed: (suppressed: boolean) => void } | null>(null);
		const app = createApp({
			render: () => h(MkVirtualList, {
				ref: listRef,
				items: items.value,
				estimatedHeight: 100,
				overscan: 200,
			}, {
				default: ({ item }: { item: { id: string } }) => h('button', item.id),
			}),
		});
		app.mount(scrollContainer);
		try {
			scrollContainer.scrollTop = 500;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();

			items.value = [{ id: 'new-1' }, { id: 'new-2' }, ...items.value];
			await nextTick();
			listRef.value!.setAnchoringSuppressed(true);
			await flush();
			expect(scrollContainer.scrollTop).toBe(500);
		} finally {
			app.unmount();
		}
	});

	test('compensates scrollTop on KeepAlive reactivation when items above viewport resize or change while deactivated', async () => {
		const { app, items, visible } = mountList(300, false);
		try {
			scrollContainer.scrollTop = 600;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();

			visible.value = false;
			await flush();

			heights.set('note-3', 140);
			items.value = items.value.filter(item => item.id !== 'note-0');
			await nextTick();

			visible.value = true;
			scrollContainer.scrollTop = 600;
			await nextTick();
			await nextTick();

			expect(scrollContainer.scrollTop).toBe(540);
		} finally {
			app.unmount();
		}
	});

	test('does not jump scrollTop on initial ResizeObserver of bottom-appended older items, while still compensating later resizes', async () => {
		const items = ref(Array.from({ length: 10 }, (_, i) => ({ id: `note-${i}` })));
		const app = createApp({
			render: () => h(MkVirtualList, { items: items.value, estimatedHeight: 100, overscan: 400 }, {
				default: ({ item }: { item: { id: string } }) => h('button', item.id),
			}),
		});
		app.mount(scrollContainer);
		try {
			await flush();
			// Simulate two-column profile layout / momentum scroll where viewport.top (1150) exceeds initial 10-item height (1000).
			scrollContainer.scrollTop = 1250;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();

			const olderBatch1 = Array.from({ length: 15 }, (_, i) => ({ id: `older-${i}` }));
			for (const item of olderBatch1) heights.set(item.id, 340);
			items.value = [...items.value, ...olderBatch1];
			await nextTick();

			// Advance one rAF (~16ms) and append a second batch before firing initial ResizeObserver for both batches.
			await vi.advanceTimersByTimeAsync(16);
			const olderBatch2 = Array.from({ length: 15 }, (_, i) => ({ id: `older-${i + 15}` }));
			for (const item of olderBatch2) heights.set(item.id, 420);
			items.value = [...items.value, ...olderBatch2];
			await nextTick();

			const observer = observers.at(-1)!;
			for (const el of scrollContainer.querySelectorAll<HTMLElement>('[data-virtual-item^="older-"]')) {
				observer.notify(el);
			}
			await flush();
			expect(scrollContainer.scrollTop).toBe(1250);

			// Subsequent dynamic resize of an already-measured item above viewport.top must still compensate scrollTop.
			scrollContainer.scrollTop = 1600;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			const older0 = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="older-0"]')!;
			expect(older0).toBeTruthy();
			heights.set('older-0', 400);
			observer.notify(older0);
			await flush();
			expect(scrollContainer.scrollTop).toBe(1660);
		} finally {
			app.unmount();
		}
	});

	test('compensates scrollTop on initial ResizeObserver when scrolling back up into items previously virtualized in topSpacer', async () => {
		const { app } = mountList(200);
		try {
			scrollContainer.scrollTop = 3000;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(renderedIds()).not.toContain('note-1');

			heights.set('note-1', 180);
			scrollContainer.scrollTop = 400;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await nextTick();

			const row1 = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="note-1"]')!;
			expect(row1).toBeTruthy();
			observers.at(-1)!.notify(row1);
			await flush();
			expect(scrollContainer.scrollTop).toBe(480);
		} finally {
			app.unmount();
		}
	});

	test('settles first ResizeObserver delta for prepended items inside overscan when scrollTop > 0', async () => {
		const { app, items } = mountList(800);
		try {
			scrollContainer.scrollTop = 350;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();

			heights.set('prep-0', 280);
			heights.set('prep-1', 240);
			items.value = [{ id: 'prep-0' }, { id: 'prep-1' }, ...items.value];
			await flush();
			expect(scrollContainer.scrollTop).toBe(550);

			const prep0 = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="prep-0"]')!;
			const prep1 = scrollContainer.querySelector<HTMLElement>('[data-virtual-item="prep-1"]')!;
			observers.at(-1)!.notify(prep0);
			observers.at(-1)!.notify(prep1);
			await flush();
			expect(scrollContainer.scrollTop).toBe(870);
		} finally {
			app.unmount();
		}
	});

	test('anchors below sticky header occlusion and updates viewport on container ResizeObserver', async () => {
		const host = document.createElement('div');
		host.style.overflowY = 'auto';
		host.dataset.stickyContainerHeaderHeight = '56';
		let hostHeight = 300;
		Object.defineProperty(host, 'clientHeight', { configurable: true, get: () => hostHeight });
		document.body.append(host);
		const origGetRect = HTMLElement.prototype.getBoundingClientRect;
		const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === host) {
				return new DOMRect(0, 20, 100, hostHeight);
			}
			if (this.hasAttribute('data-virtual-list') && host.contains(this)) {
				return new DOMRect(0, 120 - host.scrollTop, 100, 300);
			}
			if (this.hasAttribute('data-virtual-item') && host.contains(this)) {
				let top = 120 - host.scrollTop;
				for (const sibling of Array.from(this.parentElement!.children)) {
					if (sibling === this) break;
					const el = sibling as HTMLElement;
					top += el.hasAttribute('data-virtual-item') ? heights.get(el.dataset.virtualItem!) ?? 100 : parseFloat(el.style.height) || 0;
				}
				const hVal = heights.get(this.dataset.virtualItem!) ?? 100;
				return new DOMRect(0, top, 100, hVal);
			}
			return origGetRect.call(this);
		});
		const items = ref(Array.from({ length: 100 }, (_, i) => ({ id: `note-${i}` })));
		const app = createApp({
			render: () => h(MkVirtualList, { items: items.value, estimatedHeight: 100, overscan: 200 }, {
				default: ({ item }: { item: { id: string } }) => h('button', item.id),
			}),
		});
		app.mount(host);
		try {
			host.scrollTop = 160;
			host.dispatchEvent(new Event('scroll'));
			await flush();

			const occludedRow = host.querySelector<HTMLElement>('[data-virtual-item="note-1"]')!;
			heights.set('note-1', 210);
			observers.at(-1)!.notify(occludedRow);
			await flush();
			expect(host.scrollTop).toBe(270);

			const beforeCount = host.querySelectorAll('[data-virtual-item]').length;
			hostHeight = 700;
			observers.at(-1)!.notify(host);
			await flush();
			expect(host.querySelectorAll('[data-virtual-item]').length).toBeGreaterThan(beforeCount);
		} finally {
			app.unmount();
			rectSpy.mockRestore();
			host.remove();
		}
	});

	test('does not double-subtract above-viewport row shrinkage after browser clamps scrollTop on sticky-header pages', async () => {
		for (const fireClampScrollEvent of [false, true]) {
			const host = document.createElement('div');
			host.style.overflowY = 'auto';
			host.dataset.stickyContainerHeaderHeight = '100';
			const hostHeight = 500;
			const rowHeights = new Map<string, number>([
				['a', 560],
				['b', 560],
				['c', 140],
			]);
			const totalListHeight = () => (rowHeights.get('a') ?? 0) + (rowHeights.get('b') ?? 0) + (rowHeights.get('c') ?? 0);
			Object.defineProperty(host, 'clientHeight', { configurable: true, get: () => hostHeight });
			Object.defineProperty(host, 'scrollHeight', { configurable: true, get: () => totalListHeight() });
			document.body.append(host);

			const origGetRect = HTMLElement.prototype.getBoundingClientRect;
			const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
				if (this === host) {
					return new DOMRect(0, 0, 360, hostHeight);
				}
				if (this.hasAttribute('data-virtual-list') && host.contains(this)) {
					return new DOMRect(0, -host.scrollTop, 360, totalListHeight());
				}
				if (this.hasAttribute('data-virtual-item') && host.contains(this)) {
					let top = -host.scrollTop;
					for (const sibling of Array.from(this.parentElement!.children)) {
						if (sibling === this) break;
						const el = sibling as HTMLElement;
						top += el.hasAttribute('data-virtual-item') ? rowHeights.get(el.dataset.virtualItem!) ?? 200 : parseFloat(el.style.height) || 0;
					}
					const hVal = rowHeights.get(this.dataset.virtualItem!) ?? 200;
					return new DOMRect(0, top, 360, hVal);
				}
				return origGetRect.call(this);
			});

			const items = ref([{ id: 'a' }, { id: 'b' }]);
			const app = createApp({
				render: () => h(MkVirtualList, { items: items.value, estimatedHeight: 200, overscan: 600 }, {
					default: ({ item }: { item: { id: string } }) => h('div', item.id),
				}),
			});
			app.mount(host);
			try {
				await flush();
				for (const id of ['a', 'b']) {
					observers.at(-1)!.notify(host.querySelector<HTMLElement>(`[data-virtual-item="${id}"]`)!);
				}
				await flush();

				host.scrollTop = 620;
				host.dispatchEvent(new Event('scroll'));
				await flush();

				items.value = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
				await flush();
				observers.at(-1)!.notify(host.querySelector<HTMLElement>('[data-virtual-item="c"]')!);
				await flush();
				expect(host.scrollTop).toBe(620);

				rowHeights.set('a', 140);
				host.scrollTop = 340;
				if (fireClampScrollEvent) {
					host.dispatchEvent(new Event('scroll'));
				}
				observers.at(-1)!.notify(host.querySelector<HTMLElement>('[data-virtual-item="a"]')!);
				await flush();

				expect(host.scrollTop).toBe(200);
			} finally {
				app.unmount();
				rectSpy.mockRestore();
				host.remove();
			}
		}
	});

	test('does not rewind deep scroll position on same-ID update when top row stays mounted via focus and scroll event has not fired', async () => {
		const items = ref(Array.from({ length: 75 }, (_, i) => ({ id: `note-${i}` })));
		const app = createApp({
			render: () => h(MkVirtualList, { items: items.value, estimatedHeight: 200, overscan: 400 }, {
				default: ({ item }: { item: { id: string } }) => h('div', { 'data-scroll-anchor': `sub-${item.id}` }, [
					h('button', item.id),
				]),
			}),
		});
		for (let i = 0; i < 75; i++) {
			heights.set(`note-${i}`, 200);
		}
		app.mount(scrollContainer);
		try {
			await flush();
			scrollContainer.scrollTop = 128;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();

			const topButton = scrollContainer.querySelector<HTMLButtonElement>('[data-virtual-item="note-1"] button')!;
			topButton.focus();
			expect(document.activeElement).toBe(topButton);

			scrollContainer.scrollTop = 14200;
			items.value = items.value.map(item => ({ ...item }));
			await flush();

			expect(scrollContainer.scrollTop).toBe(14200);
		} finally {
			app.unmount();
		}
	});

	test('compensates scrollTop synchronously when above-list content wrapper expands while scrolled into the list', async () => {
		const wrapper = document.createElement('div');
		scrollContainer.append(wrapper);
		let aboveOffset = 200;
		const origGetRect = HTMLElement.prototype.getBoundingClientRect;
		const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === scrollContainer) {
				return new DOMRect(0, 0, 390, 600);
			}
			if (this === wrapper) {
				return new DOMRect(0, -scrollContainer.scrollTop, 390, aboveOffset + 2000);
			}
			if (this.hasAttribute('data-virtual-list')) {
				return new DOMRect(0, aboveOffset - scrollContainer.scrollTop, 390, 2000);
			}
			return origGetRect.call(this);
		});
		const items = ref(Array.from({ length: 20 }, (_, i) => ({ id: `post-${i}` })));
		const app = createApp({
			render: () => h(MkVirtualList, { items: items.value, estimatedHeight: 100, overscan: 200 }, {
				default: ({ item }: { item: { id: string } }) => h('div', item.id),
			}),
		});
		app.mount(wrapper);
		try {
			await flush();
			scrollContainer.scrollTop = 500;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();

			aboveOffset = 440;
			observers.at(-1)!.notify(wrapper);
			expect(scrollContainer.scrollTop).toBe(740);
		} finally {
			app.unmount();
			rectSpy.mockRestore();
			wrapper.remove();
		}
	});

	test('advances estimated prefix scanning monotonically and resets prefix on prepend', async () => {
		const hasMeasuredSpy = vi.spyOn(VirtualListLayout.prototype, 'hasMeasured');
		const { app, items } = mountList(200);
		try {
			await flush();
			scrollContainer.scrollTop = 1500;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			hasMeasuredSpy.mockClear();

			scrollContainer.scrollTop = 3000;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(hasMeasuredSpy).not.toHaveBeenCalledWith('note-0');

			scrollContainer.scrollTop = 4500;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(hasMeasuredSpy).not.toHaveBeenCalledWith('note-0');
			expect(hasMeasuredSpy).not.toHaveBeenCalledWith('note-10');

			hasMeasuredSpy.mockClear();
			items.value = [{ id: 'prepended-0' }, ...items.value];
			await flush();
			expect(hasMeasuredSpy).toHaveBeenCalledWith('prepended-0');
		} finally {
			app.unmount();
		}
	});

	test('NC5a: seeds initial virtual range around persisted history reading anchor when head items were trimmed', async () => {
		const fakeRouter = { getCurrentFullPath: () => '/tags/test' };
		registerClassicMainHistoryRouter(fakeRouter);
		const historyKey = buildClassicHistoryScrollKey(getClassicSessionHistoryEntryId(), '/tags/test');
		setClassicHistoryScroll(historyKey, {
			anchorId: '0030',
			anchorItemId: '0030',
			anchorLocalY: 0,
			scrollTop: 28_080,
			axis: 'normal',
		});
		const trimmedItems = ref(
			Array.from({ length: 120 }, (_, i) => ({ id: String(120 - i).padStart(4, '0') })),
		);
		const app = createApp({
			setup() {
				provide(DI.router, fakeRouter as never);
				return () => h(MkVirtualList, {
					items: trimmedItems.value,
					estimatedHeight: 200,
					overscan: 600,
				}, {
					default: ({ item }: { item: { id: string } }) => h('div', item.id),
				});
			},
		});
		app.mount(scrollContainer);
		try {
			await nextTick();
			expect(renderedIds()).toContain('0030');
		} finally {
			app.unmount();
			registerClassicMainHistoryRouter(null as never);
			clearClassicHistoryScrollForTest();
		}
	});

	test('NC5a: appending older page during active scrolling does not unmount visible rows due to throttled history anchor', async () => {
		const fakeRouter = { getCurrentFullPath: () => '/tags/live-paging' };
		registerClassicMainHistoryRouter(fakeRouter);
		const historyKey = buildClassicHistoryScrollKey(getClassicSessionHistoryEntryId(), '/tags/live-paging');
		const liveItems = ref(
			Array.from({ length: 100 }, (_, i) => ({ id: `row-${i}` })),
		);
		const mountCounts = new Map<string, number>();
		const { defineComponent } = await import('vue');
		const RowTracker = defineComponent({
			props: { id: { type: String, required: true } },
			setup(p) {
				mountCounts.set(p.id, (mountCounts.get(p.id) ?? 0) + 1);
				return () => h('div', p.id);
			},
		});
		const app = createApp({
			setup() {
				provide(DI.router, fakeRouter as never);
				return () => h(MkVirtualList, {
					items: liveItems.value,
					estimatedHeight: 100,
					overscan: 200,
				}, {
					default: ({ item }: { item: { id: string } }) => h(RowTracker, { id: item.id }),
				});
			},
		});
		app.mount(scrollContainer);
		try {
			await flush();
			scrollContainer.scrollTop = 9000;
			scrollContainer.dispatchEvent(new Event('scroll'));
			await flush();
			expect(renderedIds()).toContain('row-92');
			expect(mountCounts.get('row-92')).toBe(1);

			setClassicHistoryScroll(historyKey, {
				anchorId: 'row-20',
				anchorItemId: 'row-20',
				anchorLocalY: 0,
				scrollTop: 2000,
				axis: 'normal',
			});
			liveItems.value = [
				...liveItems.value,
				...Array.from({ length: 20 }, (_, i) => ({ id: `row-${100 + i}` })),
			];
			await nextTick();
			expect(renderedIds()).toContain('row-92');
			expect(mountCounts.get('row-92')).toBe(1);
		} finally {
			app.unmount();
			registerClassicMainHistoryRouter(null as never);
			clearClassicHistoryScrollForTest();
		}
	});
});
