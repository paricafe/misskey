/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, defineComponent, h, inject, KeepAlive, nextTick, provide, ref, type Ref } from 'vue';
import type * as Misskey from 'misskey-js';
import { getStickyBottom, getStickyTop } from '@@/js/scroll.js';
import { $i } from '@/i.js';
import { DI } from '@/di.js';
import { prefer } from '@/preferences.js';
import { Paginator } from '@/utility/paginator.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { TimelineCacheEntry } from '@/utility/timeline-cache.js';
import { createBoundedIncomingBuffer } from '@@/js/bounded-incoming-buffer.js';

const mockChannels: MockChannel[] = [];
const mockSoundPlay = vi.fn();

class MockChannel {
	public listeners = new Map<string, Set<(payload: unknown) => void>>();
	public disposed = false;

	constructor(
		public readonly channel: string,
		public readonly params: Record<string, unknown> | undefined,
	) {}

	public on(event: string, fn: (payload: unknown) => void): void {
		let set = this.listeners.get(event);
		if (!set) {
			set = new Set();
			this.listeners.set(event, set);
		}
		set.add(fn);
	}

	public emit(event: string, payload: unknown): void {
		const set = this.listeners.get(event);
		if (!set) return;
		for (const fn of set) fn(payload);
	}

	public dispose(): void {
		this.disposed = true;
		this.listeners.clear();
	}
}

const mockStream = {
	useChannel: vi.fn((channel: string, params?: Record<string, unknown>) => {
		const ch = new MockChannel(channel, params);
		mockChannels.push(ch);
		return ch;
	}),
	on: vi.fn(),
	off: vi.fn(),
};

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(),
}));

vi.mock('@/stream.js', () => ({
	useStream: () => mockStream,
}));

vi.mock('@/store.js', () => ({
	store: {
		s: { realtimeMode: true },
		r: { realtimeMode: ref(true) },
	},
}));

vi.mock('@/instance.js', () => ({
	instance: { notesPerOneAd: 0 },
}));

vi.mock('@/i.js', () => ({
	$i: {
		id: 'me',
		policies: {
			chatAvailability: 'available',
		},
	},
	iAmModerator: false,
	iAmAdmin: false,
	ensureSignin: vi.fn(),
	notesCount: 0,
	incNotesCount: vi.fn(),
}));

vi.mock('@/utility/sound.js', () => ({
	playMisskeySfx: (...args: unknown[]) => mockSoundPlay(...args),
	playMisskeySfxFile: (...args: unknown[]) => mockSoundPlay(...args),
}));

vi.mock('@/components/MkNote.vue', () => ({
	default: defineComponent({
		name: 'MkNote',
		props: {
			note: { type: Object, required: true },
		},
		setup(props) {
			return () => h('div', { 'data-mock-note': (props.note as { id: string }).id }, (props.note as { id: string }).id);
		},
	}),
}));

vi.mock('@/components/MkSkeletonNote.vue', () => ({
	default: defineComponent({
		name: 'MkSkeletonNote',
		setup() {
			return () => h('div', { 'data-mock-skeleton': 'true' });
		},
	}),
}));

vi.mock('@/components/MkPullToRefresh.vue', () => ({
	default: defineComponent({
		name: 'MkPullToRefresh',
		setup(_props, { slots }) {
			return () => h('div', { 'data-mock-ptr': 'true' }, slots.default?.());
		},
	}),
}));

const { default: MkStreamingNotesTimeline } = await import('@/components/MkStreamingNotesTimeline.vue');
const { default: MkTimelineSwiper } = await import('@/components/MkTimelineSwiper.vue');

type Note = Misskey.entities.Note;

class TestResizeObserver {
	public observed = new Set<Element>();
	public disconnected = false;
	constructor(private callback: ResizeObserverCallback) {
		observers.push(this);
	}
	public observe(el: Element): void {
		this.observed.add(el);
	}
	public unobserve(el: Element): void {
		this.observed.delete(el);
	}
	public disconnect(): void {
		this.disconnected = true;
		this.observed.clear();
	}
	public notify(el: Element): void {
		this.callback([{ target: el } as ResizeObserverEntry], this as unknown as ResizeObserver);
	}
}

const observers: TestResizeObserver[] = [];
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
const originalPreferSnapshot = {
	s: { ...prefer.s },
	rKeys: Object.keys(prefer.r),
	animationRef: (prefer.r as Record<string, Ref<unknown> | undefined>).animation,
};

function getNewNoteButton(root: ParentNode): HTMLButtonElement | null {
	return root.querySelector<HTMLElement>('button i.ti-circle-arrow-up')?.closest('button') ?? null;
}

function createTouchEvent(
	type: 'touchstart' | 'touchmove' | 'touchend',
	touches: { clientX: number; clientY: number }[],
	changedTouches: { clientX: number; clientY: number }[] = touches,
): TouchEvent {
	const ev = new Event(type, { cancelable: true }) as TouchEvent;
	Object.defineProperty(ev, 'touches', { value: touches });
	Object.defineProperty(ev, 'changedTouches', { value: changedTouches });
	return ev;
}

function makeNote(num: number): Note {
	return {
		id: String(num).padStart(5, '0'),
		createdAt: new Date(1_700_000_000_000 + num * 1000).toISOString(),
		userId: 'user-1',
	} as Note;
}

function createTestCacheEntry(notes: Note[]): TimelineCacheEntry {
	let nowMs = 1_000;
	const entry = new TimelineCacheEntry(
		'home',
		{ withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
		{
			getStream: () => mockStream as unknown as ReturnType<typeof import('@/stream.js').useStream>,
			isRealtimeMode: () => true,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 10_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
			createPaginator: () => new Paginator('notes/timeline', { useShallowRef: true }),
			now: () => nowMs++,
			prewarmAfterInitDelayMs: 120,
			prewarmStaggerMs: 300,
			reconnectStaggerMs: 200,
			highTrafficDisconnectDelayMs: 5_000,
		},
	);
	entry.paginator.fetching.value = false;
	entry.paginator.pushItems(notes);
	entry.initialized.value = true;
	return entry;
}

async function flush() {
	await nextTick();
	await vi.advanceTimersByTimeAsync(32);
	await nextTick();
}

function setPreferAnimation(enabled: boolean) {
	(prefer.s as Record<string, unknown>).animation = enabled;
	const r = prefer.r as Record<string, Ref<unknown> | undefined>;
	if (r.animation) {
		r.animation.value = enabled;
	} else {
		r.animation = ref(enabled);
	}
}

beforeEach(() => {
	vi.useFakeTimers();
	observers.length = 0;
	mockChannels.length = 0;
	mockSoundPlay.mockClear();
	vi.mocked(misskeyApi).mockReset();
	vi.mocked(misskeyApi).mockResolvedValue([] as never);

	(prefer.s as Record<string, unknown>).enablePullToRefresh = false;
	(prefer.s as Record<string, unknown>).enableInfiniteScroll = false;
	(prefer.s as Record<string, unknown>).pollingInterval = 3;
	setPreferAnimation(true);

	vi.stubGlobal('ResizeObserver', TestResizeObserver);
	Object.defineProperty(HTMLElement.prototype, 'animate', {
		configurable: true,
		value: vi.fn(() => ({ cancel: vi.fn(), onfinish: null, oncancel: null })),
	});
	vi.stubGlobal('matchMedia', vi.fn(() => ({
		matches: false,
		media: '(prefers-reduced-motion: reduce)',
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	})));
});

afterEach(() => {
	vi.restoreAllMocks();
	if (originalAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
	else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
	vi.unstubAllGlobals();
	vi.useRealTimers();
	for (const key of Object.keys(prefer.s)) {
		if (!(key in originalPreferSnapshot.s)) {
			delete (prefer.s as Record<string, unknown>)[key];
		}
	}
	Object.assign(prefer.s, originalPreferSnapshot.s);
	const r = prefer.r as Record<string, Ref<unknown> | undefined>;
	if (originalPreferSnapshot.animationRef) {
		r.animation = originalPreferSnapshot.animationRef;
	} else {
		delete r.animation;
	}
});

describe('MkStreamingNotesTimeline & MkTimelineSwiper fixes', () => {
	test('renders zero-height floating .new anchor without .newBg1/.newBg2 blur layers', async () => {
		const entry = createTestCacheEntry([makeNote(1), makeNote(2), makeNote(3)]);
		const container = document.createElement('div');
		container.style.overflowY = 'auto';
		document.body.append(container);

		const scrollToSpy = vi.fn();
		Object.defineProperty(container, 'scrollTo', { value: scrollToSpy, configurable: true });
		Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true });
		container.scrollTop = 500;

		const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === container) {
				return { x: 0, y: 0, top: 0, bottom: 400, left: 0, right: 360, width: 360, height: 400, toJSON: () => ({}) } as DOMRect;
			}
			const top = 60 - container.scrollTop;
			return { x: 0, y: top, top, bottom: top + 600, left: 0, right: 360, width: 360, height: 600, toJSON: () => ({}) } as DOMRect;
		});

		const app = createApp({
			render: () => h(MkStreamingNotesTimeline, {
				src: 'home',
				cacheEntry: entry,
				active: true,
				scrollContainerEl: container,
			}),
		});
		app.config.globalProperties = {};
		app.directive('appear', {});
		app.component('MkError', defineComponent({ setup: () => () => h('div') }));
		app.component('MkResult', defineComponent({ setup: () => () => h('div') }));
		app.component('MkAd', defineComponent({ setup: () => () => h('div') }));
		app.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
		app.provide(DI.currentStickyTop, ref(51));

		const host = document.createElement('div');
		container.append(host);
		app.mount(host);
		await flush();

		try {
			entry.enqueueIncomingNote(makeNote(4) as Note & { id: string; createdAt: string });
			await flush();

			const btn = getNewNoteButton(container)!;
			expect(btn).toBeTruthy();
			const newAnchor = btn.parentElement!;
			expect(newAnchor.children).toHaveLength(1);
			expect(newAnchor.firstElementChild).toBe(btn);
			expect(container.innerHTML).not.toContain('newBg1');
			expect(container.innerHTML).not.toContain('newBg2');

			const sfc = readFileSync(
				resolve(import.meta.dirname, '../../src/components/MkStreamingNotesTimeline.vue'),
				'utf8',
			);
			expect(sfc).not.toContain('newBg1');
			expect(sfc).not.toContain('newBg2');
			expect(sfc).toMatch(/\.new\s*\{[\s\S]*height:\s*0;[\s\S]*overflow:\s*visible;[\s\S]*pointer-events:\s*none;/);
			expect(sfc).toMatch(/\.newButton\s*\{[\s\S]*pointer-events:\s*auto;/);
		} finally {
			app.unmount();
			rectSpy.mockRestore();
			container.remove();
			entry.dispose();
		}
	});

	test('isTop subtracts stickyTop for both scrollContainerEl and non-scrollContainerEl paths', async () => {
		const stickyTop = ref(51);

		// 1) scrollContainerEl path (e.g. PageWithHeader independentScroll)
		const entry = createTestCacheEntry([makeNote(1), makeNote(2)]);
		const container = document.createElement('div');
		container.style.overflowY = 'auto';
		document.body.append(container);
		Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true });
		Object.defineProperty(container, 'clientTop', { value: 0, configurable: true });

		const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === container) {
				return { x: 0, y: 10, top: 10, bottom: 410, left: 0, right: 360, width: 360, height: 400, toJSON: () => ({}) } as DOMRect;
			}
			// Simulate top spacer of 19px below sticky header: at scrollTop=0, rootTop = 10 + 51 + 19 = 80
			const rootTop = 80 - container.scrollTop;
			return { x: 0, y: rootTop, top: rootTop, bottom: rootTop + 500, left: 0, right: 360, width: 360, height: 500, toJSON: () => ({}) } as DOMRect;
		});

		const app = createApp({
			render: () => h(MkStreamingNotesTimeline, {
				src: 'home',
				cacheEntry: entry,
				active: true,
				scrollContainerEl: container,
			}),
		});
		app.directive('appear', {});
		app.component('MkError', defineComponent({ setup: () => () => h('div') }));
		app.component('MkResult', defineComponent({ setup: () => () => h('div') }));
		app.component('MkAd', defineComponent({ setup: () => () => h('div') }));
		app.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
		app.provide(DI.currentStickyTop, stickyTop);

		const host = document.createElement('div');
		container.append(host);
		app.mount(host);
		await flush();

		try {
			// scrollTop = 25 -> rootTop = 55; container visibleTop = 10 + 51 = 61 -> below stickyTop threshold (57) => NOT at top
			container.scrollTop = 25;
			container.dispatchEvent(new Event('scroll'));
			await flush();
			expect(entry.isAtTop.value).toBe(false);

			entry.enqueueIncomingNote(makeNote(3) as Note & { id: string; createdAt: string });
			await flush();
			expect(entry.paginator.queuedAheadItemsCount.value).toBe(1);

			// scrollTop = 10 -> rootTop = 70 >= 61 - 4 (57) => AT top, releases queue
			container.scrollTop = 10;
			container.dispatchEvent(new Event('scroll'));
			await flush();
			expect(entry.isAtTop.value).toBe(true);
			expect(entry.paginator.queuedAheadItemsCount.value).toBe(0);
		} finally {
			app.unmount();
			rectSpy.mockRestore();
			container.remove();
			entry.dispose();
		}

		// 2) non-scrollContainerEl path (e.g. MkStickyContainer inside _pageScrollable with mismatched offsetParent)
		vi.mocked(misskeyApi).mockResolvedValue([makeNote(1), makeNote(2)] as never);
		const legacyScroll = document.createElement('div');
		legacyScroll.style.overflowY = 'auto';
		document.body.append(legacyScroll);
		Object.defineProperty(legacyScroll, 'clientHeight', { value: 400, configurable: true });
		Object.defineProperty(legacyScroll, 'clientTop', { value: 0, configurable: true });
		Object.defineProperty(legacyScroll, 'offsetTop', { value: 100, configurable: true });

		const stickyBody = document.createElement('div');
		stickyBody.style.position = 'relative';
		legacyScroll.append(stickyBody);

		const legacyRectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === legacyScroll) {
				return { x: 0, y: 100, top: 100, bottom: 500, left: 0, right: 360, width: 360, height: 400, toJSON: () => ({}) } as DOMRect;
			}
			// rootEl sits 19px below sticky header inside legacyScroll: at scrollTop=0, rootTop = 100 + 51 + 19 = 170
			const rootTop = 170 - legacyScroll.scrollTop;
			return { x: 0, y: rootTop, top: rootTop, bottom: rootTop + 500, left: 0, right: 360, width: 360, height: 500, toJSON: () => ({}) } as DOMRect;
		});

		const legacyApp = createApp({
			render: () => h(MkStreamingNotesTimeline, {
				src: 'antenna',
				antenna: 'ant-1',
				active: true,
			}),
		});
		legacyApp.directive('appear', {});
		legacyApp.component('MkError', defineComponent({ setup: () => () => h('div') }));
		legacyApp.component('MkResult', defineComponent({ setup: () => () => h('div') }));
		legacyApp.component('MkAd', defineComponent({ setup: () => () => h('div') }));
		legacyApp.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
		legacyApp.provide(DI.currentStickyTop, stickyTop);

		legacyApp.mount(stickyBody);
		await flush();
		await flush();

		try {
			const antennaChannel = mockChannels.find(c => c.channel === 'antenna')!;
			expect(antennaChannel).toBeTruthy();

			// Emulate offsetTop mismatch from nested offsetParent
			const tlRoot = stickyBody.querySelector<HTMLElement>('div')!;
			Object.defineProperty(tlRoot, 'offsetTop', { value: 20, configurable: true });

			// scrollTop = 25 -> rootTop = 145 < visibleTop - 4 (100 + 51 - 4 = 147) => NOT at top, note should enqueue
			legacyScroll.scrollTop = 25;
			legacyScroll.dispatchEvent(new Event('scroll'));
			await flush();

			antennaChannel.emit('note', makeNote(3));
			await flush();
			const legacyNewBtn = getNewNoteButton(legacyScroll)!;
			expect(legacyNewBtn).toBeTruthy();

			// Clicking .newButton on non-scrollContainerEl path also scrolls to top and releases queue on scrollend
			const legacyScrollToCalls: ScrollToOptions[] = [];
			Object.defineProperty(legacyScroll, 'scrollTo', {
				configurable: true,
				value: vi.fn((opts: ScrollToOptions) => {
					legacyScrollToCalls.push(opts);
				}),
			});
			legacyNewBtn.click();
			await nextTick();
			expect(legacyScrollToCalls.at(-1)).toEqual({ top: 0, behavior: 'smooth' });
			expect(getNewNoteButton(legacyScroll)).toBeNull();
			legacyScroll.scrollTop = 10;
			legacyScroll.dispatchEvent(new Event('scrollend'));
			await flush();
			expect(legacyScroll.scrollTop).toBe(0);
			expect(getNewNoteButton(legacyScroll)).toBeNull();
		} finally {
			legacyApp.unmount();
			legacyRectSpy.mockRestore();
			legacyScroll.remove();
		}
	});

	test('scrolls to top before releasing queue, suppresses anchoring mid-scroll, and cancels on user touch/wheel', async () => {
		const initialNotes = Array.from({ length: 10 }, (_, i) => makeNote(100 - i));
		const mountTimeline = async (options?: {
			smoothBehavior?: 'defer' | 'instant';
			useReducedMotion?: boolean;
		}) => {
			const entry = createTestCacheEntry(initialNotes);
			const container = document.createElement('div');
			container.style.overflowY = 'auto';
			document.body.append(container);
			Object.defineProperty(container, 'clientHeight', { value: 300, configurable: true });
			Object.defineProperty(container, 'clientTop', { value: 0, configurable: true });
			container.scrollTop = 800;

			let scrollToCalls: ScrollToOptions[] = [];
			Object.defineProperty(container, 'scrollTo', {
				configurable: true,
				value: vi.fn((opts: ScrollToOptions) => {
					scrollToCalls.push(opts);
					if (opts.behavior === 'instant' || options?.smoothBehavior === 'instant') {
						container.scrollTop = opts.top ?? 0;
						container.dispatchEvent(new Event('scroll'));
					}
				}),
			});

			const itemHeights = new Map<string, number>();
			const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
				if (this === container) {
					return { x: 0, y: 0, top: 0, bottom: 300, left: 0, right: 360, width: 360, height: 300, toJSON: () => ({}) } as DOMRect;
				}
				if (this.hasAttribute('data-virtual-item')) {
					let y = 60 - container.scrollTop;
					for (const sibling of Array.from(this.parentElement!.children)) {
						if (sibling === this) break;
						const sib = sibling as HTMLElement;
						y += sib.hasAttribute('data-virtual-item')
							? (itemHeights.get(sib.dataset.virtualItem!) ?? 200)
							: (Number.parseFloat(sib.style.height) || 0);
					}
					const hPx = itemHeights.get(this.dataset.virtualItem!) ?? 200;
					return { x: 0, y, top: y, bottom: y + hPx, left: 0, right: 360, width: 360, height: hPx, toJSON: () => ({}) } as DOMRect;
				}
				const top = 60 - container.scrollTop;
				return { x: 0, y: top, top, bottom: top + 2000, left: 0, right: 360, width: 360, height: 2000, toJSON: () => ({}) } as DOMRect;
			});

			if (options?.useReducedMotion) {
				vi.stubGlobal('matchMedia', vi.fn(() => ({
					matches: true,
					media: '(prefers-reduced-motion: reduce)',
					addEventListener: vi.fn(),
					removeEventListener: vi.fn(),
				})));
			}

			const tlRef = ref<{ scrollToTopAndReleaseQueue: () => void } | null>(null);
			const app = createApp({
				render: () => h(MkStreamingNotesTimeline, {
					ref: tlRef,
					src: 'home',
					cacheEntry: entry,
					active: true,
					scrollContainerEl: container,
				}),
			});
			app.directive('appear', {});
			app.component('MkError', defineComponent({ setup: () => () => h('div') }));
			app.component('MkResult', defineComponent({ setup: () => () => h('div') }));
			app.component('MkAd', defineComponent({ setup: () => () => h('div') }));
			app.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
			app.provide(DI.currentStickyTop, ref(51));

			const host = document.createElement('div');
			container.append(host);
			app.mount(host);
			await flush();

			entry.enqueueIncomingNote(makeNote(201) as Note & { id: string; createdAt: string });
			entry.enqueueIncomingNote(makeNote(202) as Note & { id: string; createdAt: string });
			await flush();

			return {
				entry,
				container,
				itemHeights,
				scrollToCalls,
				tlRef,
				cleanup: () => {
					app.unmount();
					rectSpy.mockRestore();
					container.remove();
					entry.dispose();
				},
			};
		};

		// A) Smooth scroll arrives at top -> suppresses ResizeObserver pushback -> releases queue at top
		const ctxA = await mountTimeline({ smoothBehavior: 'defer' });
		try {
			expect(ctxA.entry.paginator.queuedAheadItemsCount.value).toBe(2);
			const btn = getNewNoteButton(ctxA.container)!;
			expect(btn).toBeTruthy();
			btn.click();
			await nextTick();

			expect(ctxA.scrollToCalls.at(-1)).toEqual({ top: 0, behavior: 'smooth' });
			expect(ctxA.entry.paginator.queuedAheadItemsCount.value).toBe(2);
			expect(getNewNoteButton(ctxA.container)).toBeNull();

			// Mid-scroll ResizeObserver height change must not push scrollTop back down
			ctxA.container.scrollTop = 300;
			const firstRendered = ctxA.container.querySelector<HTMLElement>('[data-virtual-item]')!;
			ctxA.itemHeights.set(firstRendered.dataset.virtualItem!, 320);
			observers.at(-1)!.notify(firstRendered);
			await flush();
			expect(ctxA.container.scrollTop).toBe(300);
			expect(ctxA.entry.paginator.queuedAheadItemsCount.value).toBe(2);

			// Arrival at top
			ctxA.container.scrollTop = 0;
			ctxA.container.dispatchEvent(new Event('scroll'));
			await flush();

			expect(ctxA.container.scrollTop).toBe(0);
			expect(ctxA.entry.paginator.queuedAheadItemsCount.value).toBe(0);
			expect(ctxA.entry.paginator.items.value[0].id).toBe('00202');
			expect(ctxA.entry.paginator.items.value[1].id).toBe('00201');
		} finally {
			ctxA.cleanup();
		}

		// B) User touchstart / wheel mid-scroll cancels smoothly and preserves aheadQueue
		for (const interruptEvent of ['touchstart', 'wheel'] as const) {
			const ctxB = await mountTimeline({ smoothBehavior: 'defer' });
			try {
				ctxB.tlRef.value!.scrollToTopAndReleaseQueue();
				await nextTick();
				expect(getNewNoteButton(ctxB.container)).toBeNull();

				ctxB.container.scrollTop = 420;
				ctxB.container.dispatchEvent(new Event(interruptEvent));
				await flush();

				expect(ctxB.container.scrollTop).toBe(420);
				expect(ctxB.entry.paginator.queuedAheadItemsCount.value).toBe(2);
				expect(getNewNoteButton(ctxB.container)).toBeTruthy();
			} finally {
				ctxB.cleanup();
			}
		}

		// C) Fallback timer completes scrollToTop when neither scroll <= 1 nor scrollend fires
		const ctxC = await mountTimeline({ smoothBehavior: 'defer' });
		try {
			getNewNoteButton(ctxC.container)!.click();
			await nextTick();
			ctxC.container.scrollTop = 250;
			await vi.advanceTimersByTimeAsync(1200);
			await flush();

			expect(ctxC.container.scrollTop).toBe(0);
			expect(ctxC.entry.paginator.queuedAheadItemsCount.value).toBe(0);
			expect(ctxC.entry.paginator.items.value[0].id).toBe('00202');
		} finally {
			ctxC.cleanup();
		}

		// D) Disabled animation / reduced motion snaps to top synchronously and releases queue immediately
		setPreferAnimation(false);
		const ctxD = await mountTimeline({ smoothBehavior: 'defer' });
		try {
			getNewNoteButton(ctxD.container)!.click();
			await flush();
			expect(ctxD.scrollToCalls.at(-1)).toEqual({ top: 0, behavior: 'instant' });
			expect(ctxD.container.scrollTop).toBe(0);
			expect(ctxD.entry.paginator.queuedAheadItemsCount.value).toBe(0);
			expect(ctxD.entry.paginator.items.value[0].id).toBe('00202');
		} finally {
			ctxD.cleanup();
		}
	});

	test('MkTimelineSwiper guards tab scroll restoration race and tightens .track compositing', async () => {
		const tabs = [
			{ key: 'home' },
			{ key: 'social' },
			{ key: 'global' },
			{ key: 'local' },
		];
		const activeTab = ref('home');
		const savedScroll = new Map<string, number>([['local', 800]]);
		const localEntry = createTestCacheEntry(Array.from({ length: 15 }, (_, i) => makeNote(50 - i)));
		localEntry.isAtTop.value = false;
		localEntry.scrollTop = 800;
		localEntry.enqueueIncomingNote(makeNote(99) as Note & { id: string; createdAt: string });
		await flush();
		expect(localEntry.paginator.queuedAheadItemsCount.value).toBe(1);

		const viewportRectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this.dataset.timelineSlide) {
				return { x: 0, y: 0, top: 0, bottom: 400, left: 0, right: 360, width: 360, height: 400, toJSON: () => ({}) } as DOMRect;
			}
			const slide = this.closest('[data-timeline-slide]') as HTMLElement | null;
			const st = slide?.scrollTop ?? 0;
			const top = 60 - st;
			return { x: 0, y: top, top, bottom: top + 1200, left: 0, right: 360, width: 360, height: 1200, toJSON: () => ({}) } as DOMRect;
		});

		const wrapper = document.createElement('div');
		document.body.append(wrapper);

		let swiperHostEl: HTMLElement | null = null;
		const app = createApp({
			render: () => h(MkTimelineSwiper, {
				tab: activeTab.value,
				'onUpdate:tab': (val: string) => { activeTab.value = val; },
				tabs,
				enabled: true,
				getSavedScrollTop: (k: string) => savedScroll.get(k) ?? 0,
			}, {
				slide: ({ tabKey, isActive, isRevealed, scrollEl, restoringScroll }: {
					tabKey: string;
					isActive: boolean;
					isRevealed: boolean;
					scrollEl: HTMLElement | null;
					restoringScroll: boolean;
				}) => {
					if (scrollEl) {
						Object.defineProperty(scrollEl, 'scrollHeight', { value: 2000, configurable: true });
						Object.defineProperty(scrollEl, 'clientHeight', { value: 400, configurable: true });
					}
					if (tabKey === 'local') {
						return h(MkStreamingNotesTimeline, {
							src: 'local',
							cacheEntry: localEntry,
							active: isActive,
							revealed: isRevealed,
							scrollContainerEl: scrollEl,
							restoringScroll,
						});
					}
					return h('div', { 'data-tab-placeholder': tabKey }, tabKey);
				},
			}),
		});
		app.directive('appear', {});
		app.component('MkError', defineComponent({ setup: () => () => h('div') }));
		app.component('MkResult', defineComponent({ setup: () => () => h('div') }));
		app.component('MkAd', defineComponent({ setup: () => () => h('div') }));
		app.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
		app.provide(DI.currentStickyTop, ref(51));

		app.mount(wrapper);
		swiperHostEl = wrapper.firstElementChild as HTMLElement;
		await flush();

		try {
			const trackEl = swiperHostEl.firstElementChild as HTMLElement;
			Object.defineProperty(swiperHostEl, 'clientWidth', { value: 360, configurable: true });
			const baseTrackClass = trackEl.className;

			// Idle at tab 0: no trackAnimating class and empty transform
			expect(trackEl.className.split(/\s+/).filter(Boolean)).toHaveLength(1);
			expect(trackEl.style.transform).toBe('');

			// Vertical scroll gesture must not promote trackAnimating
			swiperHostEl.dispatchEvent(createTouchEvent('touchstart', [{ clientX: 100, clientY: 100 }]));
			swiperHostEl.dispatchEvent(createTouchEvent('touchmove', [{ clientX: 101, clientY: 140 }]));
			await nextTick();
			expect(trackEl.className).toBe(baseTrackClass);
			swiperHostEl.dispatchEvent(createTouchEvent('touchend', [], [{ clientX: 101, clientY: 140 }]));

			// Horizontal drag promotes trackAnimating and uses translate3d
			swiperHostEl.dispatchEvent(createTouchEvent('touchstart', [{ clientX: 200, clientY: 100 }]));
			swiperHostEl.dispatchEvent(createTouchEvent('touchmove', [{ clientX: 150, clientY: 101 }]));
			await nextTick();

			expect(trackEl.className).not.toBe(baseTrackClass);
			expect(trackEl.style.transform).toContain('translate3d(');

			// Cancel horizontal drag with small distance -> settles back to tab 0 cleanly
			swiperHostEl.dispatchEvent(createTouchEvent('touchend', [], [{ clientX: 195, clientY: 100 }]));
			await vi.advanceTimersByTimeAsync(1200);
			await flush();
			expect(trackEl.className).toBe(baseTrackClass);
			expect(trackEl.style.transform).toBe('');

			// Switch to previously unmounted 'local' tab with savedScrollTop=800 & queued note
			setPreferAnimation(false);
			activeTab.value = 'local';
			await nextTick();
			// Immediately after mount, before rAF restoration finishes, queue and isAtTop must be preserved
			expect(localEntry.isAtTop.value).toBe(false);
			expect(localEntry.paginator.queuedAheadItemsCount.value).toBe(1);

			await flush();
			const localSlide = swiperHostEl.querySelector<HTMLElement>('[data-timeline-slide="local"]')!;
			expect(localSlide.scrollTop).toBe(800);
			expect(localEntry.isAtTop.value).toBe(false);
			expect(localEntry.paginator.queuedAheadItemsCount.value).toBe(1);

			// Static settled tab > 0 uses translateX without trackAnimating
			expect(trackEl.className).toBe(baseTrackClass);
			expect(trackEl.style.transform).toMatch(/^translateX\(/);
		} finally {
			app.unmount();
			viewportRectSpy.mockRestore();
			wrapper.remove();
			localEntry.dispose();
		}
	});

	test('MkTimelineSwiper mounts only the active slide and omits non-passive touchmove when enabled=false', async () => {
		const tabs = [
			{ key: '__pari_event__' },
			{ key: 'home' },
			{ key: 'local' },
		];
		const activeTab = ref('home');
		const enabled = ref(false);
		const mountedSlides = new Set<string>();
		const wrapper = document.createElement('div');
		document.body.append(wrapper);

		const addListenerSpy = vi.spyOn(HTMLElement.prototype, 'addEventListener');
		const SlideProbe = defineComponent({
			props: { tabKey: { type: String, required: true } },
			setup(props) {
				mountedSlides.add(props.tabKey);
				return () => h('div', { 'data-probe': props.tabKey });
			},
		});

		const app = createApp({
			render: () => h(MkTimelineSwiper, {
				tab: activeTab.value,
				'onUpdate:tab': (val: string) => { activeTab.value = val; },
				tabs,
				enabled: enabled.value,
			}, {
				slide: ({ tabKey }: { tabKey: string }) => h(SlideProbe, { key: tabKey, tabKey }),
			}),
		});

		app.mount(wrapper);
		await flush();

		try {
			expect([...mountedSlides]).toEqual(['home']);
			const nonPassiveTouchMoveCalls = addListenerSpy.mock.calls.filter(
				([type, , opts]) => type === 'touchmove' && typeof opts === 'object' && opts != null && (opts as AddEventListenerOptions).passive === false,
			);
			expect(nonPassiveTouchMoveCalls).toHaveLength(0);

			enabled.value = true;
			await flush();
			expect(mountedSlides.has('__pari_event__')).toBe(true);
			expect(mountedSlides.has('local')).toBe(true);
			const eventSlide = wrapper.querySelector<HTMLElement>('[data-timeline-slide="__pari_event__"]')!;
			expect(eventSlide.hasAttribute('inert')).toBe(true);
		} finally {
			app.unmount();
			addListenerSpy.mockRestore();
			wrapper.remove();
		}
	});

	test('MkTimelineSwiper restores saved scrollTop and preserves queued notes on KeepAlive reactivation', async () => {
		const tabs = [
			{ key: 'home' },
			{ key: 'local' },
		];
		const activeTab = ref('home');
		const showTimeline = ref(true);
		const savedScrolls: Record<string, number> = { home: 0, local: 0 };
		const homeEntry = createTestCacheEntry([makeNote(1), makeNote(2), makeNote(3)]);
		await homeEntry.ensureInitialized();
		homeEntry.isActive.value = true;

		const wrapper = document.createElement('div');
		document.body.append(wrapper);

		const TimelinePageProbe = defineComponent({
			name: 'TimelinePageProbe',
			setup() {
				return () => h(MkTimelineSwiper, {
					tab: activeTab.value,
					'onUpdate:tab': (val: string) => { activeTab.value = val; },
					tabs,
					enabled: true,
					getSavedScrollTop: (key: string) => savedScrolls[key] ?? 0,
					onScrollChange: (key: string, top: number) => {
						savedScrolls[key] = top;
					},
				}, {
					slide: ({ tabKey, isActive, isRevealed, scrollEl, restoringScroll }: {
						tabKey: string;
						isActive: boolean;
						isRevealed: boolean;
						scrollEl: HTMLElement | null;
						restoringScroll: boolean;
					}) => tabKey === 'home'
						? h(MkStreamingNotesTimeline, {
							src: 'home',
							cacheEntry: homeEntry,
							active: isActive,
							revealed: isRevealed,
							scrollContainerEl: scrollEl,
							restoringScroll,
						})
						: h('div', { 'data-slide-placeholder': tabKey }),
				});
			},
		});

		const NoteDetailProbe = defineComponent({
			name: 'NoteDetailProbe',
			setup: () => () => h('div', { 'data-note-detail': 'true' }),
		});

		const app = createApp({
			render: () => h(KeepAlive, null, {
				default: () => showTimeline.value
					? h(TimelinePageProbe, { key: 'timeline' })
					: h(NoteDetailProbe, { key: 'note-detail' }),
			}),
		});

		app.mount(wrapper);
		await flush();

		try {
			const homeSlide = wrapper.querySelector<HTMLElement>('[data-timeline-slide="home"]')!;
			Object.defineProperty(homeSlide, 'clientHeight', { configurable: true, get: () => 600 });
			Object.defineProperty(homeSlide, 'scrollHeight', { configurable: true, get: () => 4000 });

			homeSlide.scrollTop = 1200;
			homeSlide.dispatchEvent(new Event('scroll'));
			await flush();

			expect(savedScrolls.home).toBe(1200);
			expect(homeEntry.isAtTop.value).toBe(false);

			homeEntry.paginator.enqueue(makeNote(4));
			expect(homeEntry.paginator.queuedAheadItemsCount.value).toBe(1);

			showTimeline.value = false;
			await nextTick();
			homeSlide.scrollTop = 0;
			homeSlide.dispatchEvent(new Event('scroll'));
			await flush();

			expect(savedScrolls.home).toBe(1200);

			showTimeline.value = true;
			await nextTick();
			expect(homeSlide.scrollTop).toBe(1200);

			homeSlide.scrollTop = 1236;

			await flush();
			expect(homeSlide.scrollTop).toBe(1236);
			expect(savedScrolls.home).toBe(1236);
			expect(homeEntry.isAtTop.value).toBe(false);
			expect(homeEntry.paginator.queuedAheadItemsCount.value).toBe(1);
		} finally {
			app.unmount();
			wrapper.remove();
			homeEntry.dispose();
		}
	});

	test('MkTimelineSwiper does not overwrite saved scrollTop with clamped short height before slide content settles', async () => {
		const tabs = [{ key: 'home' }, { key: 'local' }, { key: 'social' }, { key: 'global' }];
		const activeTab = ref('home');
		const savedScrolls: Record<string, number> = { home: 0, local: 0, social: 0, global: 12000 };
		let globalScrollHeight = 9000;

		const wrapper = document.createElement('div');
		document.body.append(wrapper);

		const mockedSlides = new WeakSet<HTMLElement>();
		const app = createApp({
			render: () => h(MkTimelineSwiper, {
				tab: activeTab.value,
				'onUpdate:tab': (val: string) => { activeTab.value = val; },
				tabs,
				enabled: false,
				getSavedScrollTop: (key: string) => savedScrolls[key] ?? 0,
				onScrollChange: (key: string, top: number) => {
					savedScrolls[key] = top;
				},
			}, {
				slide: ({ tabKey, scrollEl }: { tabKey: string; scrollEl: HTMLElement | null }) => {
					if (scrollEl && tabKey === 'global' && !mockedSlides.has(scrollEl)) {
						mockedSlides.add(scrollEl);
						let currentTop = 0;
						Object.defineProperty(scrollEl, 'clientHeight', { configurable: true, get: () => 600 });
						Object.defineProperty(scrollEl, 'scrollHeight', { configurable: true, get: () => globalScrollHeight });
						Object.defineProperty(scrollEl, 'scrollTop', {
							configurable: true,
							get: () => currentTop,
							set: (val: number) => {
								currentTop = Math.max(0, Math.min(val, globalScrollHeight - 600));
							},
						});
					}
					return h('div', { 'data-slide': tabKey }, tabKey);
				},
			}),
		});

		app.mount(wrapper);
		await flush();

		try {
			activeTab.value = 'global';
			await flush();
			expect(savedScrolls.global).toBe(12000);

			const globalSlide = wrapper.querySelector<HTMLElement>('[data-timeline-slide="global"]')!;
			globalScrollHeight = 14000;
			observers.at(-1)?.notify(globalSlide.firstElementChild as Element);
			await flush();
			expect(globalSlide.scrollTop).toBe(12000);
			expect(savedScrolls.global).toBe(12000);
		} finally {
			app.unmount();
			wrapper.remove();
		}
	});

	test('keeps Load More button accessible when all first-page notes are hard-muted and snapshots virtual heights on non-adjacent unmount', async () => {
		const prevHardMute = ($i as unknown as { hardMutedWords?: Array<string | string[]> }).hardMutedWords;
		($i as unknown as { hardMutedWords?: Array<string | string[]> }).hardMutedWords = [['forbidden']];

		const mutedEntry = createTestCacheEntry(
			Array.from({ length: 15 }, (_, idx) => ({
				...makeNote(200 - idx),
				text: `forbidden post ${idx}`,
			})),
		);
		mutedEntry.paginator.canFetchOlder.value = true;

		const wrapper = document.createElement('div');
		document.body.append(wrapper);

		const showTimeline = ref(true);
		const heightEntry = createTestCacheEntry(
			Array.from({ length: 20 }, (_, idx) => makeNote(500 - idx)),
		);

		const app = createApp({
			render: () => h('div', null, [
				h(MkStreamingNotesTimeline, {
					src: 'home',
					cacheEntry: mutedEntry,
					active: true,
				}),
				showTimeline.value
					? h(MkStreamingNotesTimeline, {
						key: 'local-tl',
						src: 'local',
						cacheEntry: heightEntry,
						active: true,
					})
					: null,
			]),
		});
		app.directive('appear', {});
		app.mount(wrapper);
		await flush();

		try {
			const moreButtons = Array.from(wrapper.querySelectorAll<HTMLButtonElement>('button'))
				.filter((btn) => !btn.querySelector('i.ti-circle-arrow-up'));
			expect(moreButtons.length).toBeGreaterThanOrEqual(1);

			const localNoteEl = wrapper.querySelector<HTMLElement>('[data-virtual-item="00500"]');
			expect(localNoteEl).not.toBeNull();
			const localListRoot = localNoteEl!.closest<HTMLElement>('[data-virtual-list]');
			expect(localListRoot).not.toBeNull();
			localListRoot!.getBoundingClientRect = () => new DOMRect(0, 0, 500, 2000);
			localNoteEl!.getBoundingClientRect = () => new DOMRect(0, 0, 500, 312);
			for (const obs of observers) {
				if (obs.observed.has(localNoteEl!)) {
					obs.notify(localNoteEl!);
				}
			}
			await flush();

			showTimeline.value = false;
			await flush();

			expect(heightEntry.measuredHeights.get('00500')).toBe(312);
		} finally {
			($i as unknown as { hardMutedWords?: Array<string | string[]> }).hardMutedWords = prevHardMute;
			app.unmount();
			wrapper.remove();
		}
	});

	test('standalone antenna timeline omits redundant inner row anchors and skips reload when computedParams value is unchanged', async () => {
		vi.mocked(misskeyApi).mockClear();
		vi.mocked(misskeyApi).mockResolvedValue([makeNote(10), makeNote(9)]);

		const wrapper = document.createElement('div');
		wrapper.style.overflowY = 'auto';
		Object.defineProperty(wrapper, 'clientHeight', { value: 600 });
		document.body.append(wrapper);

		const antennaId = ref('ant-1');
		const tick = ref(0);
		const app = createApp({
			render: () => {
				void tick.value;
				return h(MkStreamingNotesTimeline, {
					src: 'antenna',
					antenna: `${antennaId.value}`,
					active: true,
				});
			},
		});
		app.directive('appear', {});
		app.mount(wrapper);
		await flush();

		try {
			expect(misskeyApi).toHaveBeenCalledTimes(1);
			expect(wrapper.querySelector('[data-virtual-item][data-scroll-anchor="00010"]')).not.toBeNull();
			expect(wrapper.querySelector('[data-virtual-item] [data-scroll-anchor]')).toBeNull();

			tick.value++;
			await flush();
			expect(misskeyApi).toHaveBeenCalledTimes(1);
		} finally {
			app.unmount();
			wrapper.remove();
		}
	});

	test('MkTimelineSwiper clears pending 450ms settle timer on cancel or user wheel input instead of overwriting new scrollTop', async () => {
		const wrapper = document.createElement('div');
		document.body.append(wrapper);

		const activeTab = ref('home');
		const tabs = ref([{ key: 'home' }, { key: 'local' }, { key: 'global' }]);
		let savedHomeTop = 60;
		let homeScrollHeight = 400;

		const app = createApp({
			render: () => h(MkTimelineSwiper, {
				tab: activeTab.value,
				'onUpdate:tab': (v: string) => { activeTab.value = v; },
				tabs: tabs.value,
				enabled: true,
				getSavedScrollTop: (k: string) => (k === 'home' ? savedHomeTop : 0),
			}, {
				slide: ({ tabKey }: { tabKey: string }) => h('div', { 'data-slide-body': tabKey }, tabKey),
			}),
		});
		app.mount(wrapper);
		try {
			const homeSlide = wrapper.querySelector<HTMLElement>('[data-timeline-slide="home"]')!;
			Object.defineProperty(homeSlide, 'clientHeight', { configurable: true, get: () => 500 });
			Object.defineProperty(homeSlide, 'scrollHeight', { configurable: true, get: () => homeScrollHeight });

			app.unmount();
			const app2 = createApp({
				render: () => h(MkTimelineSwiper, {
					tab: activeTab.value,
					'onUpdate:tab': (v: string) => { activeTab.value = v; },
					tabs: tabs.value,
					enabled: true,
					getSavedScrollTop: (k: string) => (k === 'home' ? savedHomeTop : 0),
				}, {
					slide: ({ tabKey }: { tabKey: string }) => h('div', { 'data-slide-body': tabKey }, tabKey),
				}),
			});
			app2.mount(wrapper);
			try {
				const slide = wrapper.querySelector<HTMLElement>('[data-timeline-slide="home"]')!;
				Object.defineProperty(slide, 'clientHeight', { configurable: true, get: () => 500 });
				Object.defineProperty(slide, 'scrollHeight', { configurable: true, get: () => homeScrollHeight });

				activeTab.value = 'global';
				await flush();
				savedHomeTop = 4000;
				homeScrollHeight = 6000;
				activeTab.value = 'home';
				await flush();
				expect(slide.scrollTop).toBe(4000);

				await vi.advanceTimersByTimeAsync(500);
				await nextTick();
				expect(slide.scrollTop).toBe(4000);

				savedHomeTop = 80;
				homeScrollHeight = 400;
				activeTab.value = 'global';
				await flush();
				activeTab.value = 'home';
				await flush();

				homeScrollHeight = 6000;
				slide.scrollTop = 3200;
				slide.dispatchEvent(new Event('wheel'));
				await vi.advanceTimersByTimeAsync(500);
				await nextTick();
				expect(slide.scrollTop).toBe(3200);
			} finally {
				app2.unmount();
			}
		} finally {
			wrapper.remove();
		}
	});

	test('keeps load-more label in flow while fetchingOlder and propagates sticky insets through MkTimelineSwiper', async () => {
		const entry = createTestCacheEntry([makeNote(1), makeNote(2)]);
		entry.paginator.canFetchOlder.value = true;
		entry.paginator.fetchingOlder.value = false;

		const container = document.createElement('div');
		container.style.overflowY = 'auto';
		document.body.append(container);

		const app = createApp({
			render: () => h(MkStreamingNotesTimeline, {
				src: 'home',
				cacheEntry: entry,
				active: true,
			}),
		});
		app.component('MkLoading', defineComponent({
			props: { em: Boolean },
			setup: (p) => () => h('div', { 'data-loading-spinner': String(Boolean(p.em)) }),
		}));
		app.directive('appear', {});
		app.mount(container);
		await flush();

		try {
			const moreBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
				.find((btn) => !btn.querySelector('i.ti-circle-arrow-up'))!;
			expect(moreBtn).toBeTruthy();
			const idleLabel = moreBtn.querySelector('span');
			expect(idleLabel).not.toBeNull();
			expect(idleLabel!.textContent?.trim().length).toBeGreaterThan(0);
			expect(moreBtn.querySelector('[data-loading-spinner]')).toBeNull();

			entry.paginator.fetchingOlder.value = true;
			await flush();

			const spans = moreBtn.querySelectorAll(':scope > span');
			expect(spans).toHaveLength(2);
			expect(spans[0]).toBe(idleLabel);
			expect(spans[0].className).toContain('moreLabelHidden');
			expect(spans[1].querySelector('[data-loading-spinner="true"]')).not.toBeNull();
		} finally {
			app.unmount();
			container.remove();
			entry.dispose();
		}

		const swiperHost = document.createElement('div');
		document.body.append(swiperHost);
		const stickyTop = ref(94);
		const stickyBottom = ref(48);
		const swiperApp = createApp({
			setup() {
				provide(DI.currentStickyTop, stickyTop);
				provide(DI.currentStickyBottom, stickyBottom);
				return () => h(MkTimelineSwiper, {
					tab: 'home',
					'onUpdate:tab': () => {},
					tabs: [{ key: 'home' }],
					enabled: false,
				}, {
					slide: () => h('div', { 'data-slide-probe': 'true' }),
				});
			},
		});
		swiperApp.mount(swiperHost);
		await flush();

		try {
			const slideEl = swiperHost.querySelector<HTMLElement>('[data-timeline-slide="home"]')!;
			const probeEl = swiperHost.querySelector<HTMLElement>('[data-slide-probe="true"]')!;
			expect(getStickyTop(probeEl, slideEl)).toBe(94);
			expect(getStickyBottom(probeEl, slideEl)).toBe(48);
		} finally {
			swiperApp.unmount();
			swiperHost.remove();
		}
	});

	test('bounds hidden standalone stream buffer to 100 items when rAF is paused and catches up on return', async () => {
		const initialNotes = [makeNote(1)];
		vi.mocked(misskeyApi).mockResolvedValueOnce(initialNotes as never);
		const origRaf = window.requestAnimationFrame;
		const rafSpy = vi.fn(() => 999);
		vi.stubGlobal('requestAnimationFrame', rafSpy);

		const setVisibility = (state: DocumentVisibilityState) => {
			Object.defineProperty(window.document, 'visibilityState', {
				configurable: true,
				get: () => state,
			});
			window.document.dispatchEvent(new Event('visibilitychange'));
		};

		const container = document.createElement('div');
		document.body.append(container);
		const app = createApp({
			render: () => h(MkStreamingNotesTimeline, {
				src: 'home',
				active: true,
			}),
		});
		app.component('MkLoading', { render: () => h('div') });
		app.directive('appear', {});
		app.mount(container);

		try {
			await Promise.resolve();
			await nextTick();
			await Promise.resolve();
			await nextTick();
			const homeChannel = mockChannels.find((ch) => ch.channel === 'homeTimeline')!;
			expect(homeChannel).toBeTruthy();

			vi.mocked(misskeyApi).mockClear();
			vi.mocked(misskeyApi).mockResolvedValue([] as never);
			rafSpy.mockClear();

			setVisibility('hidden');
			await nextTick();

			for (let i = 2; i <= 5001; i++) {
				homeChannel.emit('note', makeNote(i));
			}

			expect(rafSpy).not.toHaveBeenCalled();

			await vi.advanceTimersByTimeAsync(150);
			await nextTick();

			expect(container.querySelectorAll('[data-mock-note]').length).toBeLessThanOrEqual(101);
			const queuedBtn = getNewNoteButton(container);
			expect(queuedBtn).not.toBeNull();

			setVisibility('visible');
			await Promise.resolve();
			await nextTick();
			await Promise.resolve();
			await nextTick();

			expect(container.querySelectorAll('[data-mock-note]').length).toBeLessThanOrEqual(30);
			expect(misskeyApi).toHaveBeenCalledTimes(1);
			expect(misskeyApi).toHaveBeenCalledWith(
				'notes/timeline',
				expect.objectContaining({ sinceId: expect.any(String) }),
				undefined,
				expect.anything(),
			);
		} finally {
			setVisibility('visible');
			vi.stubGlobal('requestAnimationFrame', origRaf);
			app.unmount();
			container.remove();
		}
	});

	test('preserves monotonic order and keeps newest item when resuming from hidden with queued and buffered notes', async () => {
		const initialNotes = [makeNote(1)];
		vi.mocked(misskeyApi).mockResolvedValueOnce(initialNotes as never);
		const origRaf = window.requestAnimationFrame;
		const rafSpy = vi.fn(() => 999);
		vi.stubGlobal('requestAnimationFrame', rafSpy);

		const setVisibility = (state: DocumentVisibilityState) => {
			Object.defineProperty(window.document, 'visibilityState', {
				configurable: true,
				get: () => state,
			});
			window.document.dispatchEvent(new Event('visibilitychange'));
		};

		const container = document.createElement('div');
		document.body.append(container);
		const app = createApp({
			render: () => h(MkStreamingNotesTimeline, {
				src: 'home',
				active: true,
			}),
		});
		app.component('MkLoading', { render: () => h('div') });
		app.directive('appear', {});
		app.mount(container);

		try {
			await Promise.resolve();
			await nextTick();
			await Promise.resolve();
			await nextTick();
			const homeChannel = mockChannels.find((ch) => ch.channel === 'homeTimeline')!;
			setVisibility('hidden');
			await nextTick();

			for (let i = 2; i <= 31; i++) {
				homeChannel.emit('note', makeNote(i));
			}
			await vi.advanceTimersByTimeAsync(150);
			await nextTick();

			homeChannel.emit('note', makeNote(32));
			setVisibility('visible');
			await Promise.resolve();
			await nextTick();
			await Promise.resolve();
			await nextTick();

			const renderedIds = Array.from(container.querySelectorAll('[data-mock-note]'))
				.map((el) => el.getAttribute('data-mock-note')!);
			expect(renderedIds.length).toBeGreaterThanOrEqual(5);
			expect(renderedIds[0]).toBe(makeNote(32).id);
			expect(renderedIds[1]).toBe(makeNote(31).id);
			expect(renderedIds[2]).toBe(makeNote(30).id);
			for (let i = 1; i < renderedIds.length; i++) {
				expect(renderedIds[i - 1] > renderedIds[i]).toBe(true);
			}
		} finally {
			setVisibility('visible');
			vi.stubGlobal('requestAnimationFrame', origRaf);
			app.unmount();
			container.remove();
		}
	});

	test('createBoundedIncomingBuffer deduplicates by id, drops oldest over maxItems, and latches overflowed', () => {
		const buffer = createBoundedIncomingBuffer<{ id: string; v: number }>({ maxItems: 100 });
		for (let i = 1; i <= 5000; i++) {
			buffer.push({ id: `n-${i}`, v: i });
		}
		buffer.push({ id: 'n-5000', v: 9999 });
		expect(buffer.size).toBe(100);
		expect(buffer.hasOverflowed).toBe(true);
		const flushed = buffer.flush();
		expect(flushed.overflowed).toBe(true);
		expect(flushed.items).toHaveLength(100);
		expect(flushed.items[0]).toEqual({ id: 'n-4901', v: 4901 });
		expect(flushed.items[99]).toEqual({ id: 'n-5000', v: 9999 });
		expect(buffer.size).toBe(0);
		expect(buffer.hasOverflowed).toBe(false);
	});

	test('propagates KeepAlive deactivation to DI.timelinePanelVisible', async () => {
		const showTimeline = ref(true);
		const observedVisibility: boolean[] = [];
		const entry = createTestCacheEntry([makeNote(1)]);
		const container = document.createElement('div');
		document.body.append(container);

		const probe: { visibleRef: Ref<boolean> | null } = { visibleRef: null };
		const ProbeTimeline = defineComponent({
			setup() {
				probe.visibleRef = inject(DI.timelinePanelVisible, null);
				return () => h('div', { 'data-probe': 'true' });
			},
		});
		const app = createApp({
			render: () => h(KeepAlive, null, {
				default: () => showTimeline.value
					? h(MkStreamingNotesTimeline, { key: 'tl', src: 'home', cacheEntry: entry, active: true }, { empty: () => h(ProbeTimeline) })
					: h('div', { key: 'other' }),
			}),
		});
		app.component('MkLoading', { render: () => h('div') });
		app.component('MkError', { render: () => h('div') });
		app.component('MkResult', { render: () => h('div') });
		app.directive('appear', {});
		app.mount(container);

		try {
			await flush();
			entry.paginator.items.value = [];
			await flush();
			expect(probe.visibleRef?.value).toBe(true);
			observedVisibility.push(Boolean(probe.visibleRef?.value));
			showTimeline.value = false;
			await flush();
			observedVisibility.push(Boolean(probe.visibleRef?.value));
			showTimeline.value = true;
			await flush();
			observedVisibility.push(Boolean(probe.visibleRef?.value));
			expect(observedVisibility).toEqual([true, false, true]);
		} finally {
			app.unmount();
			container.remove();
			entry.dispose();
		}
	});

	test('surfaces alert banner over cached notes on 5xx refresh failure, suppresses infinite scroll and sync pill, and recovers on retry', async () => {
		(prefer.s as Record<string, unknown>).enableInfiniteScroll = true;
		let appearHook: (() => void) | null = null;
		const entry = createTestCacheEntry([makeNote(10), makeNote(9), makeNote(8)]);
		entry.paginator.canFetchOlder.value = true;

		vi.mocked(misskeyApi).mockRejectedValueOnce({ code: 'PROXY_GATEWAY_ERROR', httpStatus: 502 });
		await entry.softRefresh();
		expect(entry.paginator.syncError?.value).toBe('server');
		expect(entry.isSyncing.value).toBe(false);
		expect(entry.paginator.canSpeculativePrefetchOlder?.()).toBe(false);

		const container = document.createElement('div');
		document.body.append(container);
		const app = createApp({
			render: () => h(MkStreamingNotesTimeline, {
				src: 'home',
				cacheEntry: entry,
				active: true,
			}),
		});
		app.component('MkLoading', { render: () => h('div', { 'data-mock-loading': 'true' }) });
		app.component('MkError', { render: () => h('div', { 'data-mock-error': 'true' }) });
		app.component('MkResult', { render: () => h('div') });
		app.directive('appear', {
			mounted(_el, binding) {
				if (typeof binding.value === 'function') {
					appearHook = binding.value as () => void;
				}
			},
		});
		app.mount(container);

		try {
			await flush();
			const banner = container.querySelector('[data-testid="mk-sync-error-banner"]');
			expect(banner).not.toBeNull();
			expect(banner?.getAttribute('role')).toBe('alert');
			expect(banner?.getAttribute('data-sync-error')).toBe('server');
			expect(container.querySelector('[role="status"]')).toBeNull();
			expect(appearHook).toBeNull();
			expect(container.querySelectorAll('[data-mock-note]').length).toBeGreaterThan(0);

			vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote(11), makeNote(10), makeNote(9)] as never);
			const retryBtn = banner?.querySelector('button');
			expect(retryBtn).not.toBeNull();
			retryBtn!.click();

			await flush();
			expect(entry.paginator.syncError?.value).toBeNull();
			expect(container.querySelector('[data-testid="mk-sync-error-banner"]')).toBeNull();
			expect(container.textContent).toContain('00011');
		} finally {
			app.unmount();
			container.remove();
			entry.dispose();
		}
	});

	test('keeps fetchOlderError independent from empty fetchNewer polls and evicts items on in-session 401', async () => {
		const entry = createTestCacheEntry([makeNote(10), makeNote(9)]);
		entry.paginator.canFetchOlder.value = true;

		vi.mocked(misskeyApi).mockRejectedValueOnce({ code: 'PROXY_GATEWAY_ERROR', httpStatus: 502 });
		await entry.paginator.fetchOlder();
		expect(entry.paginator.fetchOlderError?.value).toBe('server');
		expect(entry.paginator.syncError?.value).toBeNull();

		vi.mocked(misskeyApi).mockResolvedValueOnce([] as never);
		await entry.paginator.fetchNewer({ catchUp: true, silent: true });
		expect(entry.paginator.fetchOlderError?.value).toBe('server');

		vi.mocked(misskeyApi).mockRejectedValueOnce({ code: 'PROXY_GATEWAY_ERROR', httpStatus: 503 });
		await entry.paginator.fetchNewer({ silent: true });
		expect(entry.paginator.syncError?.value).toBe('server');
		expect(entry.paginator.fetchOlderError?.value).toBe('server');

		vi.mocked(misskeyApi).mockResolvedValueOnce([] as never);
		await entry.paginator.fetchNewer({ silent: true });
		expect(entry.paginator.syncError?.value).toBeNull();
		expect(entry.paginator.fetchOlderError?.value).toBe('server');

		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote(8)] as never);
		await entry.paginator.fetchOlder();
		expect(entry.paginator.fetchOlderError?.value).toBeNull();

		const authPurged = vi.fn();
		entry.paginator.onAuthError = authPurged;
		entry.paginator.canFetchOlder.value = true;
		vi.mocked(misskeyApi).mockRejectedValueOnce({ code: 'AUTHENTICATION_FAILED', httpStatus: 401 });
		await entry.paginator.fetchOlder();
		expect(entry.paginator.items.value).toHaveLength(0);
		expect(entry.paginator.error.value).toBe(true);
		expect(entry.paginator.fetchOlderError?.value).toBeNull();
		expect(authPurged).toHaveBeenCalledWith(401);
		entry.dispose();
	});

	test('standalone list timeline inside KeepAlive queues background notes and preserves >30 items until pageScrollRestoring settles', async () => {
		const initial35 = Array.from({ length: 35 }, (_, idx) => makeNote(100 - idx));
		vi.mocked(misskeyApi).mockImplementation(async (ep: string, params?: Record<string, unknown>) => {
			if (ep === 'notes/show-partial-bulk') {
				const ids = (params?.noteIds as string[] | undefined) ?? [];
				return ids.map(id => ({ id, updatedAt: null, reactions: {}, reactionEmojis: {} })) as never;
			}
			if (params && 'untilId' in params) {
				return initial35.slice(10) as never;
			}
			if (params && 'sinceId' in params) {
				return [makeNote(205)] as never;
			}
			return initial35.slice(0, 10) as never;
		});

		const scrollBox = document.createElement('div');
		scrollBox.style.overflowY = 'auto';
		document.body.append(scrollBox);
		Object.defineProperty(scrollBox, 'clientHeight', { value: 400, configurable: true });
		Object.defineProperty(scrollBox, 'clientTop', { value: 0, configurable: true });

		const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === scrollBox) {
				return { x: 0, y: 0, top: 0, bottom: 400, left: 0, right: 360, width: 360, height: 400, toJSON: () => ({}) } as DOMRect;
			}
			if (this.hasAttribute('data-virtual-item')) {
				return { x: 0, y: 0, top: 0, bottom: 200, left: 0, right: 360, width: 360, height: 200, toJSON: () => ({}) } as DOMRect;
			}
			const top = 60 - scrollBox.scrollTop;
			return { x: 0, y: top, top: top, bottom: top + 7000, left: 0, right: 360, width: 360, height: 7000, toJSON: () => ({}) } as DOMRect;
		});

		const activePage = ref<'list' | 'home'>('list');
		const pageScrollRestoring = ref(false);
		const Host = defineComponent({
			setup() {
				provide(DI.pageScrollRestoring, pageScrollRestoring);
				return () => h(KeepAlive, null, {
					default: () => activePage.value === 'list'
						? h(MkStreamingNotesTimeline, {
							key: 'list-tl',
							src: 'list',
							list: 'list-1',
							active: true,
						})
						: h('div', { key: 'home-view' }, 'Home'),
				});
			},
		});

		const app = createApp(Host);
		app.directive('appear', {});
		app.component('MkError', defineComponent({ setup: () => () => h('div') }));
		app.component('MkResult', defineComponent({ setup: () => () => h('div') }));
		app.component('MkAd', defineComponent({ setup: () => () => h('div') }));
		app.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
		app.provide(DI.currentStickyTop, ref(51));

		const mountEl = document.createElement('div');
		scrollBox.append(mountEl);
		app.mount(mountEl);
		await flush();
		await flush();

		try {
			const loadMoreBtn = Array.from(scrollBox.querySelectorAll('button')).find(b => b.classList.contains('_button'))!;
			expect(loadMoreBtn).toBeTruthy();
			loadMoreBtn.click();
			await flush();
			expect(scrollBox.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('35');

			scrollBox.scrollTop = 640;
			scrollBox.dispatchEvent(new Event('scroll'));
			await flush();

			pageScrollRestoring.value = true;
			activePage.value = 'home';
			await flush();

			const listChannel = mockChannels.find(c => c.channel === 'userList')!;
			expect(listChannel).toBeTruthy();
			listChannel.emit('note', makeNote(201));
			listChannel.emit('note', makeNote(202));
			await flush();

			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			window.document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(40_000);
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			window.document.dispatchEvent(new Event('visibilitychange'));
			await flush();

			scrollBox.scrollTop = 0;
			activePage.value = 'list';
			await nextTick();
			expect(scrollBox.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('35');

			scrollBox.scrollTop = 640;
			pageScrollRestoring.value = false;
			await flush();
			await flush();

			expect(scrollBox.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('35');
			expect(getNewNoteButton(scrollBox)).not.toBeNull();
		} finally {
			Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
			app.unmount();
			rectSpy.mockRestore();
			scrollBox.remove();
		}

		vi.mocked(misskeyApi).mockResolvedValue([] as never);
		const emptyHost = document.createElement('div');
		document.body.append(emptyHost);
		const emptyApp = createApp({
			render: () => h(MkStreamingNotesTimeline, {
				src: 'antenna',
				antenna: 'ant-empty',
				active: true,
			}),
		});
		emptyApp.directive('appear', {});
		emptyApp.component('MkError', defineComponent({ setup: () => () => h('div') }));
		emptyApp.component('MkResult', defineComponent({ setup: () => () => h('div', { 'data-empty': 'true' }, 'empty') }));
		emptyApp.component('MkAd', defineComponent({ setup: () => () => h('div') }));
		emptyApp.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
		emptyApp.mount(emptyHost);
		await flush();
		await flush();

		try {
			expect(emptyHost.querySelector('[data-empty="true"]')).not.toBeNull();
			const emptyAntChannel = mockChannels.find(c => c.channel === 'antenna' && c.params?.antennaId === 'ant-empty')!;
			emptyAntChannel.emit('note', makeNote(301));
			await flush();
			expect(emptyHost.querySelector('[data-mock-note="00301"]')).not.toBeNull();
		} finally {
			emptyApp.unmount();
			emptyHost.remove();
		}

		let emptyListPhase = 0;
		vi.mocked(misskeyApi).mockImplementation(async (ep: string, params?: Record<string, unknown>) => {
			if (ep === 'notes/show-partial-bulk') {
				const ids = (params?.noteIds as string[] | undefined) ?? [];
				return ids.map(id => ({ id, updatedAt: null, reactions: {}, reactionEmojis: {} })) as never;
			}
			emptyListPhase += 1;
			if (emptyListPhase === 1) return [] as never;
			return [makeNote(402), makeNote(401)] as never;
		});
		const gapHost = document.createElement('div');
		document.body.append(gapHost);
		const gapActive = ref<'list' | 'other'>('list');
		const gapApp = createApp({
			render: () => h(KeepAlive, null, {
				default: () => gapActive.value === 'list'
					? h(MkStreamingNotesTimeline, { key: 'gap-list', src: 'list', list: 'list-gap', active: true })
					: h('div', { key: 'other' }, 'other'),
			}),
		});
		gapApp.directive('appear', {});
		gapApp.component('MkError', defineComponent({ setup: () => () => h('div') }));
		gapApp.component('MkResult', defineComponent({ setup: () => () => h('div', { 'data-empty': 'true' }, 'empty') }));
		gapApp.component('MkAd', defineComponent({ setup: () => () => h('div') }));
		gapApp.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
		gapApp.mount(gapHost);
		await flush();
		await flush();

		try {
			expect(gapHost.querySelector('[data-empty="true"]')).not.toBeNull();
			gapActive.value = 'other';
			await flush();

			const dcHandler = mockStream.on.mock.calls.filter(c => c[0] === '_disconnected_').at(-1)?.[1] as (() => void) | undefined;
			const rcHandler = mockStream.on.mock.calls.filter(c => c[0] === '_connected_').at(-1)?.[1] as (() => void) | undefined;
			dcHandler?.();
			rcHandler?.();

			const gapChannel = mockChannels.find(c => c.channel === 'userList' && c.params?.listId === 'list-gap')!;
			gapChannel.emit('note', makeNote(402));
			await flush();

			gapActive.value = 'list';
			await flush();
			await flush();
			expect(gapHost.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('2');
		} finally {
			gapApp.unmount();
			gapHost.remove();
		}

		let resolveInitialInFlight!: (notes: Note[]) => void;
		let inFlightListCalls = 0;
		vi.mocked(misskeyApi).mockImplementation((ep: string, params?: Record<string, unknown>) => {
			if (ep === 'notes/show-partial-bulk') {
				const ids = (params?.noteIds as string[] | undefined) ?? [];
				return Promise.resolve(ids.map(id => ({ id, updatedAt: null, reactions: {}, reactionEmojis: {} })) as never);
			}
			inFlightListCalls += 1;
			if (inFlightListCalls === 1) {
				return new Promise<Note[]>((resolve) => {
					resolveInitialInFlight = resolve;
				}) as never;
			}
			return Promise.resolve([makeNote(502), makeNote(501)] as never);
		});
		const inFlightHost = document.createElement('div');
		document.body.append(inFlightHost);
		const inFlightApp = createApp({
			render: () => h(MkStreamingNotesTimeline, { src: 'list', list: 'list-inflight', active: true }),
		});
		inFlightApp.directive('appear', {});
		inFlightApp.component('MkError', defineComponent({ setup: () => () => h('div') }));
		inFlightApp.component('MkResult', defineComponent({ setup: () => () => h('div', { 'data-empty': 'true' }, 'empty') }));
		inFlightApp.component('MkAd', defineComponent({ setup: () => () => h('div') }));
		inFlightApp.component('MkLoading', defineComponent({ setup: () => () => h('div') }));
		inFlightApp.mount(inFlightHost);
		await flush();

		try {
			expect(inFlightListCalls).toBe(1);
			const dcInFlight = mockStream.on.mock.calls.filter(c => c[0] === '_disconnected_').at(-1)?.[1] as (() => void) | undefined;
			const rcInFlight = mockStream.on.mock.calls.filter(c => c[0] === '_connected_').at(-1)?.[1] as (() => void) | undefined;
			dcInFlight?.();
			rcInFlight?.();
			await flush();
			expect(inFlightListCalls).toBe(1);

			resolveInitialInFlight([]);
			await flush();
			await flush();

			expect(inFlightListCalls).toBe(2);
			expect(inFlightHost.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('2');
		} finally {
			inFlightApp.unmount();
			inFlightHost.remove();
		}
	});
});
