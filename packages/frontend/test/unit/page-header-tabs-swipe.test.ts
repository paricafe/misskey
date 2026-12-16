/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, h, nextTick, provide, ref, shallowRef, type Ref } from 'vue';
import MkPageHeaderTabs, { type Tab } from '@/components/global/MkPageHeader.tabs.vue';
import MkTabs from '@/components/MkTabs.vue';
import MkTimelineSwiper, { type TimelineSwipeHint } from '@/components/MkTimelineSwiper.vue';
import { DI } from '@/di.js';
import { prefer } from '@/preferences.js';

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn().mockResolvedValue([]),
}));

const originalPreferSnapshot = {
	s: { ...prefer.s },
	rKeys: Object.keys(prefer.r),
	animationRef: (prefer.r as Record<string, Ref<unknown> | undefined>).animation,
};

function setPreferAnimation(enabled: boolean) {
	(prefer.s as Record<string, unknown>).animation = enabled;
	const r = prefer.r as Record<string, Ref<unknown> | undefined>;
	if (r.animation) {
		r.animation.value = enabled;
	} else {
		r.animation = ref(enabled);
	}
}

function installTabLayoutMock(root: HTMLElement, containerWidth: number, fullTitleWidths: Record<string, number>) {
	const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
	const innerEl = buttons[0]?.parentElement as HTMLElement;
	const tabsEl = innerEl?.parentElement as HTMLElement;
	let rectReads = 0;

	const getTitleCurrentWidth = (btn: HTMLElement, idx: number): number => {
		const titleEl = btn.querySelector<HTMLElement>('div > div');
		if (!titleEl || titleEl.style.display === 'none') return 0;
		if (titleEl.style.width !== '') {
			return Number.parseFloat(titleEl.style.width) || 0;
		}
		const keys = Object.keys(fullTitleWidths);
		return fullTitleWidths[keys[idx] ?? ''] ?? 30;
	};

	const computeMetrics = () => {
		const btnWidths = buttons.map((btn, idx) => 38 + getTitleCurrentWidth(btn, idx));
		const innerWidth = btnWidths.reduce((acc, w) => acc + w, 0);
		const startLeft = tabsEl.style.textAlign === 'left' ? 0 : Math.max(0, (containerWidth - innerWidth) / 2);
		const lefts: number[] = [];
		let cursor = startLeft;
		for (const w of btnWidths) {
			lefts.push(cursor);
			cursor += w;
		}
		return { btnWidths, innerWidth, startLeft, lefts };
	};

	Object.defineProperty(tabsEl, 'clientWidth', { configurable: true, get: () => containerWidth });
	Object.defineProperty(tabsEl, 'scrollLeft', { configurable: true, value: 0, writable: true });

	vi.spyOn(tabsEl, 'getBoundingClientRect').mockImplementation(() => {
		rectReads++;
		return new DOMRect(0, 0, containerWidth, 44);
	});
	vi.spyOn(innerEl, 'getBoundingClientRect').mockImplementation(() => {
		rectReads++;
		const { innerWidth, startLeft } = computeMetrics();
		return new DOMRect(startLeft, 0, innerWidth, 44);
	});

	buttons.forEach((btn, idx) => {
		vi.spyOn(btn, 'getBoundingClientRect').mockImplementation(() => {
			rectReads++;
			const { btnWidths, lefts } = computeMetrics();
			return new DOMRect(lefts[idx] ?? 0, 0, btnWidths[idx] ?? 38, 44);
		});
		const titleEl = btn.querySelector<HTMLElement>('div > div');
		if (titleEl) {
			const key = Object.keys(fullTitleWidths)[idx] ?? '';
			const naturalWidth = fullTitleWidths[key] ?? 30;
			vi.spyOn(titleEl, 'getBoundingClientRect').mockImplementation(() => {
				rectReads++;
				if (titleEl.style.display === 'none') return new DOMRect(0, 0, 0, 20);
				const w = titleEl.style.width !== '' ? (Number.parseFloat(titleEl.style.width) || 0) : naturalWidth;
				return new DOMRect(0, 0, w, 20);
			});
		}
	});

	return {
		buttons,
		tabsEl,
		getRectReads: () => rectReads,
		resetRectReads: () => { rectReads = 0; },
	};
}

describe('timeline tab underline swipe continuity', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		setPreferAnimation(true);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
		for (const key of Object.keys(prefer.s)) {
			if (!(key in originalPreferSnapshot.s)) {
				delete (prefer.s as Record<string, unknown>)[key];
			}
		}
		Object.assign(prefer.s, originalPreferSnapshot.s);
		const r = prefer.r as Record<string, Ref<unknown> | undefined>;
		for (const key of Object.keys(r)) {
			if (!originalPreferSnapshot.rKeys.includes(key)) {
				delete r[key];
			}
		}
		if (originalPreferSnapshot.animationRef) {
			r.animation = originalPreferSnapshot.animationRef;
		}
	});

	test('MkPageHeader.tabs keeps equal-width iconOnly tab underline at constant full length across drag, commit, and settle without per-frame reflows', async () => {
		const tabs: Tab[] = [
			{ key: 'home', title: '主页', icon: 'ti ti-home', iconOnly: true },
			{ key: 'local', title: '本地', icon: 'ti ti-planet', iconOnly: true },
			{ key: 'list1', title: '特别关注', icon: 'ti ti-star', iconOnly: true },
		];
		const activeTab = ref('home');
		const swipeHint = shallowRef<TimelineSwipeHint | null>(null);
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				provide(DI.timelineSwipeHint, swipeHint);
				return () => h(MkPageHeaderTabs, {
					tabs,
					tab: activeTab.value,
					'onUpdate:tab': (val: string) => { activeTab.value = val; },
				});
			},
		});
		app.directive('tooltip', {});
		app.mount(host);
		await nextTick();

		try {
			const layout = installTabLayoutMock(host, 390, { home: 30, local: 30, list1: 56 });
			const allDivs = Array.from(host.querySelectorAll<HTMLElement>('div'));
			const hl = allDivs.at(-1)!;
			const homeTitle = layout.buttons[0]!.querySelector<HTMLElement>('div > div')!;
			const localTitle = layout.buttons[1]!.querySelector<HTMLElement>('div > div')!;

			swipeHint.value = { fromKey: 'home', toKey: 'local', progress: 0.1 };
			expect(Number.parseFloat(hl.style.width)).toBeCloseTo(68, 3);
			expect(Number.parseFloat(homeTitle.style.width)).toBeCloseTo(27, 3);
			expect(Number.parseFloat(localTitle.style.width)).toBeCloseTo(3, 3);

			layout.resetRectReads();

			for (const p of [0.25, 0.4, 0.65, 0.85]) {
				swipeHint.value = { fromKey: 'home', toKey: 'local', progress: p };
				expect(Number.parseFloat(hl.style.width)).toBeCloseTo(68, 3);
			}
			expect(layout.getRectReads()).toBe(0);

			activeTab.value = 'local';
			await nextTick();

			for (const p of [0.9, 0.98, 0.999, 1]) {
				swipeHint.value = { fromKey: 'home', toKey: 'local', progress: p };
				expect(Number.parseFloat(hl.style.width)).toBeCloseTo(68, 3);
			}
			expect(layout.getRectReads()).toBe(0);
			const settledLocalRect = layout.buttons[1]!.getBoundingClientRect();
			expect(Number.parseFloat(hl.style.left)).toBeCloseTo(settledLocalRect.left, 3);
			expect(Number.parseFloat(hl.style.width)).toBeCloseTo(settledLocalRect.width, 3);

			swipeHint.value = null;
			await nextTick();
			await nextTick();

			expect(homeTitle.style.display).toBe('none');
			expect(homeTitle.style.width).toBe('');
			expect(localTitle.style.display).toBe('');
			expect(localTitle.style.width).toBe('');
		} finally {
			app.unmount();
			host.remove();
		}
	});

	test('MkPageHeader.tabs interpolates monotonically between differently sized iconOnly tabs and restores cleanly on canceled swipe', async () => {
		const tabs: Tab[] = [
			{ key: 'home', title: '主页', icon: 'ti ti-home', iconOnly: true },
			{ key: 'local', title: '本地', icon: 'ti ti-planet', iconOnly: true },
			{ key: 'list1', title: '特别关注', icon: 'ti ti-star', iconOnly: true },
		];
		const activeTab = ref('local');
		const swipeHint = shallowRef<TimelineSwipeHint | null>(null);
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				provide(DI.timelineSwipeHint, swipeHint);
				return () => h(MkPageHeaderTabs, {
					tabs,
					tab: activeTab.value,
					'onUpdate:tab': (val: string) => { activeTab.value = val; },
				});
			},
		});
		app.directive('tooltip', {});
		app.mount(host);
		await nextTick();

		try {
			const layout = installTabLayoutMock(host, 390, { home: 30, local: 30, list1: 56 });
			const hl = Array.from(host.querySelectorAll<HTMLElement>('div')).at(-1)!;
			const localTitle = layout.buttons[1]!.querySelector<HTMLElement>('div > div')!;
			const listTitle = layout.buttons[2]!.querySelector<HTMLElement>('div > div')!;

			const widths: number[] = [];
			for (const p of [0, 0.25, 0.5, 0.75, 1]) {
				swipeHint.value = { fromKey: 'local', toKey: 'list1', progress: p };
				widths.push(Number.parseFloat(hl.style.width));
			}
			expect(widths[0]).toBeCloseTo(68, 3);
			expect(widths[4]).toBeCloseTo(94, 3);
			for (let i = 1; i < widths.length; i++) {
				expect(widths[i]!).toBeGreaterThan(widths[i - 1]!);
			}

			swipeHint.value = { fromKey: 'local', toKey: 'list1', progress: 0.15 };
			swipeHint.value = { fromKey: 'local', toKey: 'list1', progress: 0 };
			swipeHint.value = null;
			await nextTick();
			await nextTick();

			expect(localTitle.style.display).toBe('');
			expect(listTitle.style.display).toBe('none');
		} finally {
			app.unmount();
			host.remove();
		}
	});

	test('MkTabs and MkTimelineSwiper preserve stable swipeHint pair and full underline width across entire spring settlement', async () => {
		const tabs = [
			{ key: 'home', title: '主页', icon: 'ti ti-home', iconOnly: true },
			{ key: 'local', title: '本地', icon: 'ti ti-planet', iconOnly: true },
		];
		const activeTab = ref('home');
		const swipeHint = shallowRef<TimelineSwipeHint | null>(null);
		const hints: Array<TimelineSwipeHint | null> = [];
		const widthsDuringSpring: number[] = [];
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				provide(DI.timelineSwipeHint, swipeHint);
				return () => h('div', [
					h(MkTabs, {
						tabs,
						tab: activeTab.value,
						centered: true,
						'onUpdate:tab': (val: string | undefined) => { if (val) activeTab.value = val; },
					}),
					h(MkTimelineSwiper, {
						tabs,
						tab: activeTab.value,
						enabled: true,
						'onUpdate:tab': (val: string) => { activeTab.value = val; },
						onSwipeHint: (hVal: TimelineSwipeHint | null) => {
							hints.push(hVal ? { ...hVal } : null);
							swipeHint.value = hVal;
							if (hVal && host.firstElementChild?.firstElementChild) {
								const hlEl = Array.from(host.firstElementChild.firstElementChild.querySelectorAll<HTMLElement>('div')).at(-1);
								if (hlEl?.style.width) {
									widthsDuringSpring.push(Number.parseFloat(hlEl.style.width));
								}
							}
						},
					}, {
						slide: ({ tabKey }: { tabKey: string }) => h('div', { 'data-slide': tabKey }),
					}),
				]);
			},
		});
		app.directive('tooltip', {});
		app.mount(host);
		await nextTick();

		try {
			const tabsRoot = host.firstElementChild!.firstElementChild as HTMLElement;
			const swiperViewport = host.firstElementChild!.lastElementChild as HTMLElement;
			Object.defineProperty(swiperViewport, 'clientWidth', { configurable: true, get: () => 390 });
			installTabLayoutMock(tabsRoot, 390, { home: 30, local: 30 });

			activeTab.value = 'local';
			await nextTick();
			await vi.advanceTimersByTimeAsync(600);
			await nextTick();

			expect(hints[0]).toEqual({ fromKey: 'home', toKey: 'local', progress: 0 });
			expect(hints.at(-1)).toBeNull();

			const nonNullHints = hints.filter((item): item is TimelineSwipeHint => item != null);
			expect(nonNullHints.length).toBeGreaterThan(5);
			for (const item of nonNullHints) {
				expect(item.fromKey).toBe('home');
				expect(item.toKey).toBe('local');
			}
			for (const w of widthsDuringSpring) {
				expect(w).toBeCloseTo(68, 3);
			}
		} finally {
			app.unmount();
			host.remove();
		}
	});

	test('MkTimelineSwiper keeps viewport-intersecting slides visible during rapid A -> B -> C switch and blocks CSS-class pan-x controls', async () => {
		const tabs = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
		const activeTab = ref('a');
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				return () => h(MkTimelineSwiper, {
					tabs,
					tab: activeTab.value,
					enabled: true,
					'onUpdate:tab': (val: string) => { activeTab.value = val; },
				}, {
					slide: ({ tabKey }: { tabKey: string }) => h('div', { 'data-slide-content': tabKey },
						tabKey === 'a' ? h('div', { class: 'css-pan-x-control' }) : undefined,
					),
				});
			},
		});
		app.mount(host);
		await nextTick();

		try {
			const viewport = host.firstElementChild as HTMLElement;
			Object.defineProperty(viewport, 'clientWidth', { configurable: true, get: () => 400 });

			// Start spring a -> b, advance a couple frames so trackX is mid-way between a and b, then jump to c.
			activeTab.value = 'b';
			await nextTick();
			await vi.advanceTimersByTimeAsync(32);
			await nextTick();
			const slideA = viewport.querySelector<HTMLElement>('[data-timeline-slide="a"]')!;
			const slideB = viewport.querySelector<HTMLElement>('[data-timeline-slide="b"]')!;
			expect(slideA.hasAttribute('inert')).toBe(false);
			expect(slideB.hasAttribute('inert')).toBe(false);

			// Jump to c mid-spring: settle finishes cleanly without leaving stale inert slides.
			activeTab.value = 'c';
			await nextTick();
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();
			expect(viewport.querySelector<HTMLElement>('[data-timeline-slide="c"]')!.hasAttribute('inert')).toBe(false);

			// Switch back to a and verify a CSS-class touch-action: pan-x child without overflow blocks swiping.
			activeTab.value = 'a';
			await nextTick();
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();
			const panXChild = viewport.querySelector<HTMLElement>('.css-pan-x-control')!;
			const origGcs = window.getComputedStyle;
			vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
				const st = origGcs.call(window, el, pseudo);
				if (el === panXChild) {
					return new Proxy(st, {
						get(target, prop, receiver) {
							if (prop === 'touchAction') return 'pan-x';
							const val = Reflect.get(target, prop, receiver);
							return typeof val === 'function' ? val.bind(target) : val;
						},
					});
				}
				return st;
			});

			const makeTouchEvent = (type: string, clientX: number, targetEl: HTMLElement) => {
				const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
				Object.defineProperty(ev, 'touches', { value: [{ clientX, clientY: 100 }] });
				Object.defineProperty(ev, 'changedTouches', { value: [{ clientX, clientY: 100 }] });
				Object.defineProperty(ev, 'target', { value: targetEl });
				return ev;
			};
			panXChild.dispatchEvent(makeTouchEvent('touchstart', 200, panXChild));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 120, panXChild));
			expect(viewport.querySelector<HTMLElement>('[data-timeline-slide="b"]')!.hasAttribute('inert')).toBe(true);
		} finally {
			app.unmount();
			host.remove();
		}
	});

	test('MkPageHeader.tabs collapses unrelated active iconOnly title during cross-pair B -> C swipe and restores on cancel', async () => {
		const tabs: Tab[] = [
			{ key: 'home', title: '主页', icon: 'ti ti-home', iconOnly: true },
			{ key: 'local', title: '本地', icon: 'ti ti-planet', iconOnly: true },
			{ key: 'list1', title: '特别关注', icon: 'ti ti-star', iconOnly: true },
		];
		const activeTab = ref('home');
		const swipeHint = shallowRef<TimelineSwipeHint | null>(null);
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				provide(DI.timelineSwipeHint, swipeHint);
				return () => h(MkPageHeaderTabs, {
					tabs,
					tab: activeTab.value,
					'onUpdate:tab': (val: string) => { activeTab.value = val; },
				});
			},
		});
		app.directive('tooltip', {});
		app.mount(host);
		await nextTick();

		try {
			const layout = installTabLayoutMock(host, 390, { home: 30, local: 30, list1: 56 });
			const hl = Array.from(host.querySelectorAll<HTMLElement>('div')).at(-1)!;
			const homeTitle = layout.buttons[0]!.querySelector<HTMLElement>('div > div')!;

			// Swipe crosses directly into local -> list1 while activeTab is still 'home'.
			swipeHint.value = { fromKey: 'local', toKey: 'list1', progress: 0 };
			expect(homeTitle.style.display).toBe('none');
			// Expected left of local when ONLY local is expanded:
			// baseInnerW = 38*3 = 114, with local expanded = 144, startFrom = (390 - 144)/2 = 123, relFrom = 38 => 161.
			expect(Number.parseFloat(hl.style.left)).toBeCloseTo(161, 3);
			expect(Number.parseFloat(hl.style.width)).toBeCloseTo(68, 3);

			swipeHint.value = { fromKey: 'local', toKey: 'list1', progress: 1 };
			// With ONLY list1 expanded: innerW = 114 + 56 = 170, startTo = (390 - 170)/2 = 110, relTo = 76 => 186.
			expect(Number.parseFloat(hl.style.left)).toBeCloseTo(186, 3);
			expect(Number.parseFloat(hl.style.width)).toBeCloseTo(94, 3);

			// Canceling swipe restores active 'home' title cleanly.
			swipeHint.value = null;
			await nextTick();
			await nextTick();
			expect(homeTitle.style.display).toBe('');
		} finally {
			app.unmount();
			host.remove();
		}
	});

	test('MkTabs invalidates cached title width on font size change and scrolls overflowing active tab into view', async () => {
		const tabs = [
			{ key: 't1', title: 'First', icon: 'ti ti-home', iconOnly: true },
			{ key: 't2', title: 'Second', icon: 'ti ti-planet', iconOnly: true },
			{ key: 't3', title: 'Third', icon: 'ti ti-star', iconOnly: true },
		];
		const activeTab = ref('t1');
		const swipeHint = shallowRef<TimelineSwipeHint | null>(null);
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				provide(DI.timelineSwipeHint, swipeHint);
				return () => h(MkTabs, {
					tabs,
					tab: activeTab.value,
					'onUpdate:tab': (val: string | undefined) => { if (val) activeTab.value = val; },
				});
			},
		});
		app.directive('tooltip', {});
		app.mount(host);
		await nextTick();

		try {
			const tabsRoot = host.firstElementChild as HTMLElement;
			const buttons = Array.from(tabsRoot.querySelectorAll<HTMLButtonElement>('button'));
			const scrollToSpy = vi.fn();
			Object.defineProperty(tabsRoot, 'clientWidth', { configurable: true, get: () => 200 });
			Object.defineProperty(tabsRoot, 'scrollWidth', { configurable: true, get: () => 450 });
			Object.defineProperty(tabsRoot, 'scrollLeft', { configurable: true, value: 0, writable: true });
			tabsRoot.scrollTo = scrollToSpy as unknown as typeof tabsRoot.scrollTo;
			Object.defineProperty(buttons[2]!, 'offsetLeft', { configurable: true, get: () => 300 });
			Object.defineProperty(buttons[2]!, 'offsetWidth', { configurable: true, get: () => 90 });

			activeTab.value = 't3';
			await nextTick();
			await nextTick();
			expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ left: 214 }));

			// Verify font-size change invalidates cached title width during subsequent swipe measurement.
			let mockFontSize = '14px';
			let mockTitleWidth = 40;
			const origGcs = window.getComputedStyle;
			vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
				const st = origGcs.call(window, el, pseudo);
				return new Proxy(st, {
					get(target, prop, receiver) {
						if (prop === 'fontSize') return mockFontSize;
						const val = Reflect.get(target, prop, receiver);
						return typeof val === 'function' ? val.bind(target) : val;
					},
				});
			});
			const t2Title = buttons[1]!.querySelector<HTMLElement>('div > div')!;
			vi.spyOn(buttons[0]!, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 38, 40));
			vi.spyOn(buttons[1]!, 'getBoundingClientRect').mockImplementation(() => new DOMRect(38, 0, 38, 40));
			vi.spyOn(t2Title, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, t2Title.style.display === 'none' ? 0 : mockTitleWidth, 20));
			const hl = Array.from(tabsRoot.querySelectorAll<HTMLElement>('div')).at(-1)!;

			swipeHint.value = { fromKey: 't1', toKey: 't2', progress: 1 };
			expect(Number.parseFloat(hl.style.width)).toBeCloseTo(78, 3);
			swipeHint.value = null;
			await nextTick();

			mockFontSize = '12px';
			mockTitleWidth = 32;
			swipeHint.value = { fromKey: 't1', toKey: 't2', progress: 1 };
			expect(Number.parseFloat(hl.style.width)).toBeCloseTo(70, 3);
		} finally {
			app.unmount();
			host.remove();
		}
	});

	test('MkTimelineSwiper rescales track/visibility on resize during drag and cancels cleanly when dragged tab is removed', async () => {
		const resizeCallbacks: ResizeObserverCallback[] = [];
		const OrigRO = globalThis.ResizeObserver;
		class FakeResizeObserver {
			cb: ResizeObserverCallback;
			constructor(cb: ResizeObserverCallback) {
				this.cb = cb;
				resizeCallbacks.push(cb);
			}
			observe() {}
			unobserve() {}
			disconnect() {}
		}
		vi.stubGlobal('ResizeObserver', FakeResizeObserver);

		const tabs = ref([{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }]);
		const activeTab = ref('b');
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				return () => h(MkTimelineSwiper, {
					tabs: tabs.value,
					tab: activeTab.value,
					enabled: true,
					'onUpdate:tab': (val: string) => { activeTab.value = val; },
				}, {
					slide: ({ tabKey }: { tabKey: string }) => h('div', { 'data-slide-content': tabKey }),
				});
			},
		});
		app.mount(host);
		await nextTick();

		try {
			const viewport = host.firstElementChild as HTMLElement;
			const track = viewport.firstElementChild as HTMLElement;
			let viewportWidth = 400;
			Object.defineProperty(viewport, 'clientWidth', { configurable: true, get: () => viewportWidth });
			for (const cb of resizeCallbacks) cb([], {} as ResizeObserver);
			await nextTick();

			const makeTouchEvent = (type: string, clientX: number, touchesCount = 1) => {
				const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
				Object.defineProperty(ev, 'touches', { value: touchesCount > 0 ? [{ clientX, clientY: 100 }] : [] });
				Object.defineProperty(ev, 'changedTouches', { value: [{ clientX, clientY: 100 }] });
				return ev;
			};

			// Drag horizontally from b toward c (400px -> trackX around -450px).
			viewport.dispatchEvent(makeTouchEvent('touchstart', 200));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 180));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 130));
			await nextTick();
			expect(viewport.querySelector<HTMLElement>('[data-timeline-slide="b"]')!.hasAttribute('inert')).toBe(false);
			expect(viewport.querySelector<HTMLElement>('[data-timeline-slide="c"]')!.hasAttribute('inert')).toBe(false);

			// Shrink viewport mid-drag from 400px to 200px: track scales to ~-225px, keeping b/c visible with no out-of-range blank.
			viewportWidth = 200;
			for (const cb of resizeCallbacks) cb([], {} as ResizeObserver);
			await nextTick();
			expect(track.style.transform).toContain('translate3d(-225px, 0, 0)');
			expect(viewport.querySelector<HTMLElement>('[data-timeline-slide="b"]')!.hasAttribute('inert')).toBe(false);
			expect(viewport.querySelector<HTMLElement>('[data-timeline-slide="c"]')!.hasAttribute('inert')).toBe(false);
			viewport.dispatchEvent(makeTouchEvent('touchend', 130, 0));
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();

			// Now start dragging on tab 'c', remove 'c' and 'd' while dragging, and verify track settles cleanly onto valid 'b'.
			activeTab.value = 'c';
			await nextTick();
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();

			viewport.dispatchEvent(makeTouchEvent('touchstart', 150));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 130));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 120));
			await nextTick();

			tabs.value = [{ key: 'a' }, { key: 'b' }];
			activeTab.value = 'b';
			await nextTick();
			// Next animation frame must stay clamped at -200px (old spring closure must not fling back past -200px).
			await vi.advanceTimersByTimeAsync(16);
			await nextTick();
			expect(track.style.transform).toBe('translateX(-200px)');
			viewport.dispatchEvent(makeTouchEvent('touchend', 120, 0));
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();

			expect(track.style.transform).toBe('translateX(-200px)');
			expect(viewport.querySelector<HTMLElement>('[data-timeline-slide="b"]')!.hasAttribute('inert')).toBe(false);

			// Resize between touchstart and horizontal direction lock must keep dragStartTrackX synced (no whole-page jump).
			tabs.value = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
			activeTab.value = 'b';
			viewportWidth = 400;
			for (const cb of resizeCallbacks) cb([], {} as ResizeObserver);
			await nextTick();
			viewport.dispatchEvent(makeTouchEvent('touchstart', 200));
			viewportWidth = 200;
			for (const cb of resizeCallbacks) cb([], {} as ResizeObserver);
			await nextTick();
			viewport.dispatchEvent(makeTouchEvent('touchmove', 190));
			await nextTick();
			expect(track.style.transform).toBe('translate3d(-200px, 0, 0)');
			viewport.dispatchEvent(makeTouchEvent('touchend', 190, 0));
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();

			// Removing adjacent target tab ('c') while dragging from 'b' toward 'c' immediately clamps trackX without transient blank frame.
			viewport.dispatchEvent(makeTouchEvent('touchstart', 180));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 160));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 80));
			await nextTick();
			tabs.value = [{ key: 'a' }, { key: 'b' }];
			await nextTick();
			expect(track.style.transform).toBe('translateX(-200px)');

			// Residual touchend after an external activeIndex switch must not turn off isTrackAnimating while spring runs.
			tabs.value = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
			activeTab.value = 'b';
			await nextTick();
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();
			viewport.dispatchEvent(makeTouchEvent('touchstart', 100));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 120));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 180));
			await nextTick();
			activeTab.value = 'c';
			await nextTick();
			viewport.dispatchEvent(makeTouchEvent('touchend', 180, 0));
			await nextTick();
			expect(viewport.querySelector<HTMLElement>('[data-timeline-slide="a"]')!.hasAttribute('inert')).toBe(false);
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();
			expect(track.style.transform).toBe('translateX(-400px)');

			// Edge rubber-band drag on the first tab must spring back smoothly instead of snapping to 0 immediately.
			activeTab.value = 'a';
			await nextTick();
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();
			viewport.dispatchEvent(makeTouchEvent('touchstart', 50));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 70));
			viewport.dispatchEvent(makeTouchEvent('touchmove', 170));
			await nextTick();
			viewport.dispatchEvent(makeTouchEvent('touchend', 170, 0));
			await vi.advanceTimersByTimeAsync(16);
			await nextTick();
			expect(track.style.transform).toMatch(/^translate3d\((?!0px)/);
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();
			expect(track.style.transform).toBe('');

			// Multi-tab jump a -> c glides inward from inside valid track bounds (not past -400px into blank space).
			activeTab.value = 'c';
			await nextTick();
			await vi.advanceTimersByTimeAsync(16);
			await nextTick();
			const glideMatch = /translate3d\(([-\d.]+)px/.exec(track.style.transform);
			expect(glideMatch).not.toBeNull();
			const glideX = Number.parseFloat(glideMatch![1]!);
			expect(glideX).toBeGreaterThan(-400);
			expect(glideX).toBeLessThan(0);
			await vi.advanceTimersByTimeAsync(700);
			await nextTick();
			expect(track.style.transform).toBe('translateX(-400px)');
		} finally {
			app.unmount();
			host.remove();
			vi.stubGlobal('ResizeObserver', OrigRO);
		}
	});

	test('MkPageHeader.tabs does not expand third iconOnly title when tab jumps to C mid A->B swipe', async () => {
		const tabs: Tab[] = [
			{ key: 'a', title: 'Tab A', icon: 'ti ti-home', iconOnly: true },
			{ key: 'b', title: 'Tab B', icon: 'ti ti-planet', iconOnly: true },
			{ key: 'c', title: 'Tab C', icon: 'ti ti-star', iconOnly: true },
		];
		const activeTab = ref('a');
		const swipeHint = shallowRef<TimelineSwipeHint | null>(null);
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				provide(DI.timelineSwipeHint, swipeHint);
				return () => h(MkPageHeaderTabs, {
					tabs,
					tab: activeTab.value,
					'onUpdate:tab': (val: string) => { activeTab.value = val; },
				});
			},
		});
		app.directive('tooltip', {});
		app.mount(host);
		await nextTick();

		try {
			const layout = installTabLayoutMock(host, 390, { a: 40, b: 40, c: 40 });
			const cTitle = layout.buttons[2]!.querySelector<HTMLElement>('div > div')!;

			swipeHint.value = { fromKey: 'a', toKey: 'b', progress: 0.45 };
			await nextTick();
			expect(cTitle.style.display).toBe('none');

			// Active tab jumps to 'c' while swipeHint is still interpolating ('a', 'b').
			activeTab.value = 'c';
			swipeHint.value = { fromKey: 'a', toKey: 'b', progress: 0.6 };
			await nextTick();
			expect(cTitle.style.display).toBe('none');

			// Finishing swipe reveals active 'c' cleanly.
			swipeHint.value = null;
			await nextTick();
			await nextTick();
			expect(cTitle.style.display).toBe('');
		} finally {
			app.unmount();
			host.remove();
		}
	});

	test('MkTabs handles RTL overflow reveal, re-reveals after title expand transition, and ignores zero-width cache pollution', async () => {
		const tabs = [
			{ key: 't1', title: 'First', icon: 'ti ti-home', iconOnly: true },
			{ key: 't2', title: 'Second', icon: 'ti ti-planet', iconOnly: true },
			{ key: 't3', title: 'Third Long', icon: 'ti ti-star', iconOnly: true },
		];
		const activeTab = ref('t1');
		const swipeHint = shallowRef<TimelineSwipeHint | null>(null);
		const host = document.createElement('div');
		document.body.append(host);

		const app = createApp({
			setup() {
				provide(DI.timelineSwipeHint, swipeHint);
				return () => h(MkTabs, {
					tabs,
					tab: activeTab.value,
					'onUpdate:tab': (val: string | undefined) => { if (val) activeTab.value = val; },
				});
			},
		});
		app.directive('tooltip', {});
		app.mount(host);
		await nextTick();

		try {
			const tabsRoot = host.firstElementChild as HTMLElement;
			const buttons = Array.from(tabsRoot.querySelectorAll<HTMLButtonElement>('button'));
			const t2Title = buttons[1]!.querySelector<HTMLElement>('div > div')!;
			const t3Title = buttons[2]!.querySelector<HTMLElement>('div > div')!;

			// 1. Zero-width measurement (hidden KeepAlive container) must not pollute knownTitleWidths cache.
			let hidden = true;
			vi.spyOn(buttons[0]!, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, hidden ? 0 : 38, 40));
			vi.spyOn(buttons[1]!, 'getBoundingClientRect').mockImplementation(() => new DOMRect(38, 0, hidden ? 0 : 38, 40));
			vi.spyOn(t2Title, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, hidden || t2Title.style.display === 'none' ? 0 : 44, 20));
			const hl = Array.from(tabsRoot.querySelectorAll<HTMLElement>('div')).at(-1)!;

			swipeHint.value = { fromKey: 't1', toKey: 't2', progress: 1 };
			swipeHint.value = null;
			await nextTick();

			hidden = false;
			swipeHint.value = { fromKey: 't1', toKey: 't2', progress: 1 };
			expect(Number.parseFloat(hl.style.width)).toBeCloseTo(82, 3);
			swipeHint.value = null;
			await nextTick();

			// 2. RTL scrolling uses negative scrollLeft range [-maxScroll, 0].
			let dir = 'rtl';
			const origGcs = window.getComputedStyle;
			vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
				const st = origGcs.call(window, el, pseudo);
				if (el === tabsRoot) {
					return new Proxy(st, {
						get(target, prop, receiver) {
							if (prop === 'direction') return dir;
							const val = Reflect.get(target, prop, receiver);
							return typeof val === 'function' ? val.bind(target) : val;
						},
					});
				}
				return st;
			});
			const scrollToSpy = vi.fn();
			Object.defineProperty(tabsRoot, 'clientWidth', { configurable: true, get: () => 200 });
			Object.defineProperty(tabsRoot, 'scrollWidth', { configurable: true, get: () => 450 });
			Object.defineProperty(tabsRoot, 'scrollLeft', { configurable: true, value: 0, writable: true });
			tabsRoot.scrollTo = scrollToSpy as unknown as typeof tabsRoot.scrollTo;
			vi.spyOn(tabsRoot, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 200, 40));
			vi.spyOn(buttons[1]!, 'getBoundingClientRect').mockImplementation(() => new DOMRect(-120, 0, 80, 40));

			activeTab.value = 't2';
			await nextTick();
			await nextTick();
			expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ left: -144 }));

			// 3. LTR: iconOnly tab fits before title expansion, then overflows after expansion completes -> re-revealed at transition end.
			dir = 'ltr';
			scrollToSpy.mockClear();
			let t3Expanded = false;
			vi.spyOn(t3Title, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 70, 20));
			vi.spyOn(buttons[2]!, 'getBoundingClientRect').mockImplementation(() => new DOMRect(130, 0, t3Expanded ? 110 : 38, 40));

			activeTab.value = 't3';
			await nextTick();
			await nextTick();
			// Before expansion: right = 130 + 38 = 168, 168 + 24 = 192 <= 200 => no scroll yet.
			expect(scrollToSpy).not.toHaveBeenCalled();

			// Title expansion finishes after 180ms fallback timer: right = 130 + 110 = 240, 240 + 24 = 264 > 200 => scrolls to +64.
			t3Expanded = true;
			await vi.advanceTimersByTimeAsync(200);
			await nextTick();
			expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ left: 64 }));

			// 4. Interrupting an in-flight enter transition with leave must NOT overwrite knownTitleWidths with mid-animation width.
			vi.spyOn(buttons[1]!, 'getBoundingClientRect').mockImplementation(() => new DOMRect(38, 0, 38, 40));
			let t2ReportedWidth = 44;
			vi.spyOn(t2Title, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, t2Title.style.display === 'none' ? 0 : t2ReportedWidth, 20));
			activeTab.value = 't2';
			await nextTick();
			// Mid-animation width is smaller (16px) while enter transition is still pending.
			t2ReportedWidth = 16;
			activeTab.value = 't1';
			await nextTick();
			await vi.advanceTimersByTimeAsync(200);
			await nextTick();
			// Natural full width is still 44px; swipe measurement must still read 44px (38 + 44 = 82), not 16px.
			t2ReportedWidth = 44;
			swipeHint.value = { fromKey: 't1', toKey: 't2', progress: 1 };
			expect(Number.parseFloat(hl.style.width)).toBeCloseTo(82, 3);
		} finally {
			app.unmount();
			host.remove();
		}
	});
});
