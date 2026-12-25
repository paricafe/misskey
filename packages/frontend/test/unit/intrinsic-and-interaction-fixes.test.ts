/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApp, h, nextTick, ref, withDirectives } from 'vue';
import MkSwiper from '@/components/MkSwiper.vue';
import MkMediaList from '@/components/MkMediaList.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { appearDirective } from '@/directives/appear.js';
import { focusOrScroll } from '@/utility/focus.js';
import { isHorizontalSwipeSwiping } from '@/utility/touch.js';
import { prefer } from '@/preferences.js';
import type * as Misskey from 'misskey-js';

const mountedHosts: HTMLElement[] = [];

afterEach(() => {
	while (mountedHosts.length > 0) {
		mountedHosts.pop()?.remove();
	}
	isHorizontalSwipeSwiping.value = false;
	vi.restoreAllMocks();
});

function makeDriveFile(overrides: Partial<Misskey.entities.DriveFile>): Misskey.entities.DriveFile {
	return {
		id: 'file-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		name: 'sample',
		type: 'image/png',
		md5: '00000000000000000000000000000000',
		size: 1024,
		isSensitive: false,
		blurhash: null,
		properties: {
			width: 1600,
			height: 900,
		},
		url: 'https://example.com/sample.png',
		thumbnailUrl: 'https://example.com/sample-thumb.png',
		comment: null,
		folderId: null,
		folder: null,
		userId: null,
		user: null,
		...overrides,
	};
}

describe('PR-6 intrinsic sizing and targeted interaction fixes', () => {
	test('MkSwiper resets pull offset and global horizontal swipe lock on touchcancel and unmount', async () => {
		const r = prefer.r as Record<string, ReturnType<typeof ref> | undefined>;
		const prevSwipeRef = r.enableHorizontalSwipe;
		const prevAnimRef = r.animation;
		r.enableHorizontalSwipe = ref(true);
		r.animation = ref(false);
		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		mountedHosts.push(host);

		const currentTab = ref('a');
		const tabs = [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }];
		const app = createApp({
			render: () => h(MkSwiper, {
				tab: currentTab.value,
				'onUpdate:tab': (v?: string) => {
					if (v) currentTab.value = v;
				},
				tabs,
			}, {
				default: () => h('div', 'content'),
			}),
		});
		app.mount(host);

		const root = host.firstElementChild as HTMLElement;
		const dispatchTouch = (type: string, x: number, y: number) => {
			const ev = new window.Event(type) as TouchEvent;
			Object.defineProperty(ev, 'touches', { value: [{ screenX: x, screenY: y }] });
			root.dispatchEvent(ev);
		};

		dispatchTouch('touchstart', 200, 100);
		dispatchTouch('touchmove', 140, 102);
		await nextTick();

		expect(isHorizontalSwipeSwiping.value).toBe(true);

		root.dispatchEvent(new window.Event('touchcancel'));
		await nextTick();
		expect(isHorizontalSwipeSwiping.value).toBe(false);

		dispatchTouch('touchstart', 200, 100);
		dispatchTouch('touchmove', 140, 102);
		await nextTick();
		expect(isHorizontalSwipeSwiping.value).toBe(true);

		app.unmount();
		expect(isHorizontalSwipeSwiping.value).toBe(false);
		if (prevSwipeRef) r.enableHorizontalSwipe = prevSwipeRef;
		else delete r.enableHorizontalSwipe;
		if (prevAnimRef) r.animation = prevAnimRef;
		else delete r.animation;
	});

	test('focusOrScroll scrolls relative to nested Deck column bounds instead of window.innerHeight', () => {
		vi.stubGlobal('innerHeight', 1000);
		const columnScroller = window.document.createElement('div');
		columnScroller.style.overflowY = 'auto';
		Object.defineProperty(columnScroller, 'clientTop', { value: 0 });
		Object.defineProperty(columnScroller, 'clientHeight', { value: 400 });
		columnScroller.scrollTop = 150;

		const targetBtn = window.document.createElement('button');
		columnScroller.appendChild(targetBtn);
		window.document.body.appendChild(columnScroller);
		mountedHosts.push(columnScroller);

		vi.spyOn(columnScroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 60, 360, 400));
		vi.spyOn(targetBtn, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 520, 320, 48));
		const scrollToSpy = vi.spyOn(columnScroller, 'scrollTo').mockImplementation(() => {});

		focusOrScroll(targetBtn, true);

		expect(scrollToSpy).toHaveBeenCalledWith({ top: 258, behavior: 'instant' });
	});

	test('MkMediaList assigns Frame-0 aspect-ratio for single image and single video while leaving audio untouched', () => {
		const prevAppearance = prefer.s.mediaListWithOneImageAppearance;
		prefer.s.mediaListWithOneImageAppearance = 'expand';

		const mountWithFile = (file: Misskey.entities.DriveFile) => {
			const host = window.document.createElement('div');
			window.document.body.appendChild(host);
			mountedHosts.push(host);
			const app = createApp({
				render: () => h(MkMediaList, { mediaList: [file] }),
			});
			app.mount(host);
			const gallery = host.querySelector<HTMLElement>('[style*="aspect-ratio"]');
			return { app, host, gallery };
		};

		const videoMount = mountWithFile(makeDriveFile({
			id: 'vid-1',
			type: 'video/mp4',
			properties: { width: 1280, height: 720 },
		}));
		expect(videoMount.gallery?.style.aspectRatio).toBe('1280 / 720');
		videoMount.app.unmount();

		const unknownImgMount = mountWithFile(makeDriveFile({
			id: 'remote-img',
			type: 'image/webp',
			properties: {},
		}));
		expect(unknownImgMount.gallery?.style.aspectRatio).toBe('16 / 9');
		unknownImgMount.app.unmount();

		const audioMount = mountWithFile(makeDriveFile({
			id: 'aud-1',
			type: 'audio/mpeg',
			properties: {},
		}));
		expect(audioMount.gallery).toBeNull();
		audioMount.app.unmount();

		prefer.s.mediaListWithOneImageAppearance = prevAppearance;
	});

	test('appearDirective binds IntersectionObserver root to enclosing scroll container with 260px margin and detaches on null update', async () => {
		const createdObservers: Array<{
			options: IntersectionObserverInit | undefined;
			observed: Set<Element>;
			trigger: (target: Element, isIntersecting: boolean) => void;
		}> = [];

		class RecordingIntersectionObserver {
			public observed = new Set<Element>();
			constructor(
				private cb: IntersectionObserverCallback,
				public options?: IntersectionObserverInit,
			) {
				createdObservers.push({
					options,
					observed: this.observed,
					trigger: (target: Element, isIntersecting: boolean) => {
						this.cb([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
					},
				});
			}
			public observe(el: Element): void {
				this.observed.add(el);
			}
			public unobserve(el: Element): void {
				this.observed.delete(el);
			}
			public disconnect(): void {
				this.observed.clear();
			}
		}

		vi.stubGlobal('IntersectionObserver', RecordingIntersectionObserver);

		const scrollHost = window.document.createElement('div');
		scrollHost.style.overflowY = 'scroll';
		window.document.body.appendChild(scrollHost);
		mountedHosts.push(scrollHost);

		const enabled = ref(true);
		const onAppear = vi.fn();

		const app = createApp({
			render: () => withDirectives(
				h('div', { 'data-sentinel': 'true' }),
				[[appearDirective, enabled.value ? onAppear : null]],
			),
		});
		app.mount(scrollHost);
		await nextTick();

		const sentinel = scrollHost.querySelector<HTMLElement>('[data-sentinel="true"]')!;
		expect(createdObservers).toHaveLength(1);
		expect(createdObservers[0]?.options?.root).toBe(scrollHost);
		expect(createdObservers[0]?.options?.rootMargin).toBe('260px 0px');
		expect(createdObservers[0]?.observed.has(sentinel)).toBe(true);

		createdObservers[0]!.trigger(sentinel, true);
		expect(onAppear).toHaveBeenCalledTimes(1);

		enabled.value = false;
		await nextTick();
		expect(createdObservers[0]?.observed.has(sentinel)).toBe(false);

		app.unmount();
		vi.unstubAllGlobals();
	});

	test('MkVirtualList does not apply stale intra-frame sub-anchor scroll delta on pure tail append', async () => {
		const rafQueue: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			rafQueue.push(cb);
			return rafQueue.length;
		});

		const scrollHost = window.document.createElement('div');
		scrollHost.style.overflowY = 'scroll';
		Object.defineProperty(scrollHost, 'clientHeight', { value: 400 });
		Object.defineProperty(scrollHost, 'clientTop', { value: 0 });
		window.document.body.appendChild(scrollHost);
		mountedHosts.push(scrollHost);

		let currentScrollTop = 200;
		Object.defineProperty(scrollHost, 'scrollTop', {
			configurable: true,
			get: () => currentScrollTop,
			set: (v: number) => {
				currentScrollTop = v;
			},
		});
		vi.spyOn(scrollHost, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 400));

		const items = ref(Array.from({ length: 5 }, (_, idx) => ({ id: `row-${idx}` })));
		const app = createApp({
			render: () => h(MkVirtualList as any, { items: items.value, estimatedHeight: 200 }, {
				default: ({ item }: { item: { id: string } }) => h('div', { 'data-scroll-anchor': `inner-${item.id}` }, item.id),
			}),
		});
		app.mount(scrollHost);
		await nextTick();

		const listRoot = scrollHost.querySelector<HTMLElement>('[data-virtual-list]')!;
		vi.spyOn(listRoot, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -currentScrollTop, 400, 2000));
		for (const [idx, rowEl] of Array.from(listRoot.querySelectorAll<HTMLElement>('[data-virtual-item]')).entries()) {
			vi.spyOn(rowEl, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, idx * 200 - currentScrollTop, 400, 200));
			const inner = rowEl.querySelector<HTMLElement>('[data-scroll-anchor]');
			if (inner) {
				vi.spyOn(inner, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, idx * 200 - currentScrollTop, 400, 200));
			}
		}

		currentScrollTop = 260;
		scrollHost.dispatchEvent(new Event('scroll'));
		currentScrollTop = 210;
		scrollHost.dispatchEvent(new Event('scroll'));

		items.value = [
			...items.value,
			{ id: 'row-5' },
			{ id: 'row-6' },
			{ id: 'row-7' },
		];
		await nextTick();
		await nextTick();

		expect(currentScrollTop).toBe(210);
		app.unmount();
	});

	test('MkSwiper blocks horizontal swipe on SVG descendants of absolute containers and clears blocked target cache', async () => {
		const r = prefer.r as Record<string, ReturnType<typeof ref> | undefined>;
		const prevSwipeRef = r.enableHorizontalSwipe;
		const prevAnimRef = r.animation;
		r.enableHorizontalSwipe = ref(true);
		r.animation = ref(false);
		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		mountedHosts.push(host);

		const currentTab = ref('a');
		const tabs = [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }];
		const app = createApp({
			render: () => h(MkSwiper, {
				tab: currentTab.value,
				'onUpdate:tab': (v?: string) => {
					if (v) currentTab.value = v;
				},
				tabs,
			}, {
				default: () => h('div', [
					h('div', { style: { position: 'absolute' } }, [
						h('svg', { 'data-testid': 'abs-svg' }, [
							h('circle', { 'data-testid': 'abs-circle' }),
						]),
					]),
					h('div', { 'data-testid': 'dynamic-target', style: { position: 'absolute' } }, 'item'),
				]),
			}),
		});
		app.mount(host);

		const circle = host.querySelector('[data-testid="abs-circle"]')!;
		const dynamicTarget = host.querySelector<HTMLElement>('[data-testid="dynamic-target"]')!;
		expect(circle instanceof window.SVGElement).toBe(true);
		expect(circle instanceof window.HTMLElement).toBe(false);

		const dispatchTouch = (target: EventTarget, type: string, x: number, y: number, ended = false) => {
			const ev = new window.Event(type, { bubbles: true }) as TouchEvent;
			Object.defineProperty(ev, 'touches', { value: ended ? [] : [{ screenX: x, screenY: y }] });
			Object.defineProperty(ev, 'changedTouches', { value: [{ screenX: x, screenY: y }] });
			target.dispatchEvent(ev);
		};

		dispatchTouch(circle, 'touchstart', 200, 100);
		dispatchTouch(circle, 'touchmove', 90, 100);
		dispatchTouch(circle, 'touchend', 90, 100, true);
		await nextTick();
		expect(isHorizontalSwipeSwiping.value).toBe(false);
		expect(currentTab.value).toBe('a');

		const styleSpy = vi.spyOn(window, 'getComputedStyle');
		dispatchTouch(dynamicTarget, 'touchstart', 200, 100);
		dispatchTouch(dynamicTarget, 'touchend', 200, 100, true);

		dynamicTarget.style.position = 'static';
		styleSpy.mockClear();
		dispatchTouch(dynamicTarget, 'touchstart', 200, 100);
		const callsAfterStart = styleSpy.mock.calls.length;
		expect(callsAfterStart).toBeGreaterThan(0);

		dispatchTouch(dynamicTarget, 'touchmove', 160, 100);
		dispatchTouch(dynamicTarget, 'touchmove', 130, 100);
		dispatchTouch(dynamicTarget, 'touchmove', 100, 100);
		expect(styleSpy.mock.calls.length).toBe(callsAfterStart);

		dispatchTouch(dynamicTarget, 'touchend', 100, 100, true);
		await nextTick();
		expect(styleSpy.mock.calls.length).toBe(callsAfterStart);
		expect(currentTab.value).toBe('b');

		app.unmount();
		if (prevSwipeRef) r.enableHorizontalSwipe = prevSwipeRef;
		else delete r.enableHorizontalSwipe;
		if (prevAnimRef) r.animation = prevAnimRef;
		else delete r.animation;
	});
});
