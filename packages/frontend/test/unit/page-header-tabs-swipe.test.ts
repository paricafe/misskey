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
});
