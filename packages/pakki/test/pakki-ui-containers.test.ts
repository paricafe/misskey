/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, createRef, Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import {
	PakkiHostProvider,
	PakkiShownRouteProvider,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
	setPakkiMotionEnabledGetter,
} from '../src/index.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import { PakkiExplorePage } from '../src/pages/discovery/PakkiExplorePage.js';
import { PakkiNotePage } from '../src/pages/note/PakkiNotePage.js';
import { PakkiNotificationsPage } from '../src/pages/notifications/PakkiNotificationsPage.js';
import { PakkiUserPage } from '../src/pages/user/PakkiUserPage.js';
import {
	PakkiAvatar,
	PakkiPageHeader,
	PakkiPageWithHeader,
	PakkiPullToRefresh,
	PakkiStickyContainer,
	PakkiSwiper,
	PakkiTabs,
	PakkiUserOnlineIndicator,
	PakkiVirtualList,
	PakkiVirtualListLayout,
	calcPakkiPullFrameHeight,
	getPakkiHorizontalSwipeActive,
	hasScrolledNestedContainer,
} from '../src/ui/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiPageWithHeaderHandle,
	PakkiSnapshot,
	PakkiTab,
	PakkiVirtualListSnapshot,
} from '../src/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

function installContainerI18n() {
	setPakkiI18n(createTestPakkiI18n());
}

function makeContainerBridge(overrides: Partial<PakkiSnapshot> = {}): {
	bridge: PakkiBridge;
	navigate: ReturnType<typeof vi.fn>;
	goBack: ReturnType<typeof vi.fn>;
} {
	const navigate = vi.fn();
	const goBack = vi.fn();
	const snapshot: PakkiSnapshot = {
		fullPath: '/explore',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			username: 'alice',
			name: 'Alice',
			avatarUrl: '/alice.png',
			followingCount: 1,
			followersCount: 2,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Misskey',
		instanceIconUrl: '/icon.png',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...overrides,
	};
	const actions = {
		navigate,
		goBack,
	} as unknown as PakkiBridgeActions;
	return {
		navigate,
		goBack,
		bridge: {
			subscribe: () => () => {},
			getSnapshot: () => snapshot,
			actions,
			dispose: () => {},
		},
	};
}

afterEach(() => {
	act(() => {
		while (roots.length > 0) roots.pop()?.unmount();
	});
	while (containers.length > 0) containers.pop()?.remove();
	vi.restoreAllMocks();
	setPakkiMotionEnabledGetter(null);
});

describe('PakkiAvatar & PakkiUserOnlineIndicator', () => {
	it('suppresses unknown indicator, keeps cat ears, blocks avatar decorations, and navigates on link click', () => {
		installContainerI18n();
		const { bridge, navigate } = makeContainerBridge();
		const onClick = vi.fn();

		const container = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement('div', null,
					createElement(PakkiUserOnlineIndicator, { onlineStatus: 'unknown' }),
					createElement(PakkiUserOnlineIndicator, { onlineStatus: 'online' }),
					createElement(PakkiAvatar, {
						user: {
							id: 'u1',
							username: 'alice',
							host: null,
							avatarUrl: '/alice.png',
							isCat: true,
							onlineStatus: 'active',
						},
						indicator: true,
						forceShowDecoration: true,
						onClick,
					}),
					createElement(PakkiAvatar, {
						user: {
							id: 'u2',
							username: 'carol',
							host: 'remote.example',
							avatarUrl: '/carol.png',
						},
						link: true,
					}),
				),
			),
		);

		expect(container.querySelectorAll('[aria-label="Online"]').length).toBe(1);
		expect(container.querySelectorAll('[aria-label="Active"]').length).toBe(1);
		expect(container.querySelector('[data-pakki-avatar-cat="true"]')).not.toBeNull();
		expect(container.querySelectorAll('img').length).toBe(2);

		const catSpan = container.querySelector('[data-pakki-avatar-cat="true"]') as HTMLElement;
		const catChildren = Array.from(catSpan.children) as HTMLElement[];
		expect(catChildren.length).toBe(3);
		const [catEars, catImg] = catChildren;
		expect(catEars.children.length).toBe(2);
		expect(catImg.tagName).toBe('IMG');
		expect(catEars.compareDocumentPosition(catImg) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
		act(() => {
			catSpan.click();
		});
		expect(onClick).toHaveBeenCalledOnce();

		const decoratedContainer = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiAvatar, {
					user: {
						id: 'u3',
						username: 'nyan',
						host: null,
						avatarUrl: '/nyan.png',
						isCat: true,
						onlineStatus: 'online',
					},
					indicator: true,
					forceShowDecoration: true,
					decorations: [{
						url: '/deco.png',
						angle: 0.25,
						flipH: true,
						offsetX: 0.1,
						offsetY: -0.2,
					}],
				}),
			),
		);
		const decoratedRoot = decoratedContainer.querySelector('[data-pakki-avatar-cat="true"]') as HTMLElement;
		const [earsEl, innerImgEl, onlineEl, decoImgEl] = Array.from(decoratedRoot.children) as HTMLElement[];
		expect(earsEl.children.length).toBe(2);
		expect(innerImgEl.getAttribute('src')).toBe('/nyan.png');
		expect(onlineEl.getAttribute('aria-label')).toBe('Online');
		expect(decoImgEl.getAttribute('data-pakki-avatar-decoration')).toBe('true');
		expect(decoImgEl.style.rotate).toBe('90deg');
		expect(decoImgEl.style.scale).toBe('-1 1');
		expect(decoImgEl.style.translate).toBe('10% -20%');

		const remoteLink = container.querySelector('a[href="/@carol@remote.example"]') as HTMLAnchorElement;
		expect(remoteLink).not.toBeNull();
		act(() => {
			remoteLink.click();
		});
		expect(navigate).toHaveBeenCalledWith('/@carol@remote.example');
	});
});

describe('PakkiTabs, PakkiPageHeader & PakkiStickyContainer', () => {
	it('renders segmented tabs, iconOnly label reveal, wheel scroll, and sticky container markers', () => {
		const onTabChange = vi.fn();
		const customAction = vi.fn();
		const tabs: PakkiTab[] = [
			{ key: 'a', title: 'Alpha', icon: 'ti ti-home' },
			{ key: 'b', title: 'Beta', icon: 'ti ti-star', iconOnly: true },
			{ key: 'c', title: 'Custom', onClick: customAction },
		];

		const container = mount(
			createElement(PakkiStickyContainer, {
				header: createElement('div', null, 'StickyHeader'),
				footer: createElement('div', null, 'StickyFooter'),
			},
			createElement(PakkiTabs, {
				tabs,
				tab: 'a',
				variant: 'header',
				onTabChange,
			}),
			),
		);

		expect(container.querySelector('[data-sticky-container-header]')?.textContent).toBe('StickyHeader');
		expect(container.querySelector('[data-sticky-container-footer]')?.textContent).toBe('StickyFooter');
		expect(container.textContent).not.toContain('Beta');

		const buttons = container.querySelectorAll('button');
		act(() => {
			buttons[2]?.click();
		});
		expect(customAction).toHaveBeenCalledOnce();
		expect(onTabChange).not.toHaveBeenCalledWith('c');

		act(() => {
			buttons[1]?.click();
		});
		expect(onTabChange).toHaveBeenCalledWith('b');

		const tabsWrap = container.querySelector('[data-sticky-container-header-height]')?.firstElementChild as HTMLElement;
		const scrollByMock = vi.fn();
		tabsWrap.scrollBy = scrollByMock;
		act(() => {
			tabsWrap.dispatchEvent(new window.WheelEvent('wheel', { deltaY: 40, deltaX: 0, bubbles: true, cancelable: true }));
		});
		expect(scrollByMock).toHaveBeenCalledWith({ left: 40, behavior: 'instant' });
	});

	it('positions PakkiTabs sliding indicator with aria-hidden, real width, and post-enter-frame transition enablement', () => {
		const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
		let nextId = 1;
		const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			const id = nextId++;
			rafQueue.push({ id, cb });
			return id;
		});
		const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
			const idx = rafQueue.findIndex((item) => item.id === id);
			if (idx >= 0) rafQueue.splice(idx, 1);
		});
		const leftSpy = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
			const title = this.getAttribute('title');
			if (title === 'Alpha') return 4;
			if (title === 'Beta') return 72;
			return 0;
		});
		const widthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
			const title = this.getAttribute('title');
			if (title === 'Alpha') return 64;
			if (title === 'Beta') return 88;
			return 0;
		});

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		const root = createRoot(el);
		roots.push(root);
		containers.push(el);
		const tabs: PakkiTab[] = [
			{ key: 'a', title: 'Alpha' },
			{ key: 'b', title: 'Beta' },
		];

		try {
			act(() => {
				root.render(createElement(PakkiTabs, { tabs, tab: 'a' }));
			});

			const indicator = el.querySelector<HTMLDivElement>('[data-pakki-tab-indicator="true"]')!;
			expect(indicator).not.toBeNull();
			expect(indicator.getAttribute('aria-hidden')).toBe('true');
			expect(indicator.style.opacity).toBe('1');
			expect(indicator.style.width).toBe('64px');
			expect(indicator.style.translate).toBe('4px 0');
			const animate = vi.fn();
			indicator.animate = animate;
			expect(indicator.className).toContain('tabIndicatorInstant');

			act(() => {
				rafQueue.shift()!.cb(16);
			});
			expect(indicator.className).toContain('tabIndicatorInstant');

			act(() => {
				rafQueue.shift()!.cb(32);
			});
			expect(indicator.className).not.toContain('tabIndicatorInstant');

			act(() => {
				root.render(createElement(PakkiTabs, { tabs, tab: 'b' }));
			});
			expect(indicator.style.width).toBe('88px');
			expect(indicator.style.translate).toBe('72px 0');
			expect(animate).toHaveBeenCalledWith([{ scale: `${64 / 88} 1` }, { scale: '1 1' }], expect.objectContaining({ duration: 180 }));
		} finally {
			leftSpy.mockRestore();
			widthSpy.mockRestore();
			rafSpy.mockRestore();
			cancelSpy.mockRestore();
		}
	});

	it('renders desktop back button and mobile drawer trigger per PakkiPageHeader rules', () => {
		installContainerI18n();
		const { bridge: desktopBridge, goBack } = makeContainerBridge({ fullPath: '/explore', viewport: 'desktop' });
		const actionClick = vi.fn();

		const desktopContainer = mount(
			createElement(PakkiHostProvider, { bridge: desktopBridge },
				createElement(PakkiPageHeader, {
					metadata: { title: 'Explore', icon: 'ti ti-hash' },
					actions: [{ icon: 'ti ti-plus', text: 'New', highlighted: true, handler: actionClick }],
				}),
			),
		);

		const backBtn = desktopContainer.querySelector('button[aria-label="Go back"]') as HTMLButtonElement;
		expect(backBtn).not.toBeNull();
		act(() => {
			backBtn.click();
		});
		expect(goBack).toHaveBeenCalledOnce();

		const actionBtn = desktopContainer.querySelector('button[aria-label="New"]') as HTMLButtonElement;
		act(() => {
			actionBtn.click();
		});
		expect(actionClick).toHaveBeenCalledOnce();

		const { bridge: mobileBridge } = makeContainerBridge({ fullPath: '/explore', viewport: 'mobile' });
		const drawerEvents: string[] = [];
		window.addEventListener('pakki:toggle-drawer', () => drawerEvents.push('toggled'));

		const mobileContainer = mount(
			createElement(PakkiHostProvider, { bridge: mobileBridge },
				createElement(PakkiPageHeader, {
					metadata: { title: 'Explore', icon: 'ti ti-hash' },
				}),
			),
		);
		const drawerBtn = mobileContainer.querySelector('[data-pakki-drawer-trigger="true"]') as HTMLButtonElement;
		expect(drawerBtn).not.toBeNull();
		act(() => {
			drawerBtn.click();
		});
		expect(drawerEvents).toEqual(['toggled']);
	});

	it('places centered tabs on the second row for both desktop and mobile when title is shown, and in upper row only when title is omitted', () => {
		installContainerI18n();
		const tabs: PakkiTab[] = [
			{ key: 'all', title: 'All', icon: 'ti ti-point' },
			{ key: 'mentions', title: 'Mentions', icon: 'ti ti-at' },
		];

		for (const viewport of ['desktop', 'mobile'] as const) {
			const { bridge } = makeContainerBridge({ fullPath: '/my/notifications', viewport });
			const withTitle = mount(
				createElement(PakkiHostProvider, { bridge },
					createElement(PakkiPageHeader, {
						metadata: { title: 'Notifications', icon: 'ti ti-bell' },
						tabs,
						tab: 'all',
					}),
				),
			);
			const upper = withTitle.querySelector('[class*="pageHeaderUpper"]')!;
			const lower = withTitle.querySelector('[class*="pageHeaderLower"]')!;
			expect(upper.querySelector('[role="tablist"]') ?? upper.querySelector('[class*="tabs"]')).toBeNull();
			expect(lower).not.toBeNull();
			expect(lower.querySelector('[class*="tabsCentered"]')).not.toBeNull();

			const omittedTitle = mount(
				createElement(PakkiHostProvider, { bridge },
					createElement(PakkiPageHeader, {
						metadata: { title: 'Timeline', icon: 'ti ti-home' },
						tabs,
						tab: 'all',
						canOmitTitle: true,
					}),
				),
			);
			expect(omittedTitle.querySelector('[class*="pageHeaderLower"]')).toBeNull();
			expect(omittedTitle.querySelector('[class*="pageHeaderUpper"] [class*="tabsCentered"]')).not.toBeNull();
		}
	});
});

describe('PakkiPullToRefresh, PakkiSwiper & PakkiPageWithHeader', () => {
	it('computes rubber-band frame height and fires refresher after 200px pull release', async () => {
		installContainerI18n();
		setPakkiMotionEnabledGetter(() => false);
		expect(calcPakkiPullFrameHeight(200)).toBe(75);

		let resolveRefresh!: () => void;
		const refresher = vi.fn(() => new Promise<void>((resolve) => {
			resolveRefresh = resolve;
		}));

		const scrollHost = window.document.createElement('div');
		scrollHost.style.overflowY = 'auto';
		window.document.body.appendChild(scrollHost);
		containers.push(scrollHost);

		const child = window.document.createElement('div');
		scrollHost.appendChild(child);
		const root = createRoot(child);
		act(() => {
			root.render(
				createElement(PakkiPullToRefresh, { refresher },
					createElement('div', null, 'Feed'),
				),
			);
		});
		roots.push(root);

		const ptrEl = child.firstElementChild as HTMLElement;
		const startEv = new window.Event('touchstart', { bubbles: true });
		Object.defineProperty(startEv, 'touches', { value: [{ screenY: 100 }] });
		act(() => {
			ptrEl.dispatchEvent(startEv);
		});

		const moveEv = new window.Event('touchmove', { bubbles: true });
		Object.defineProperty(moveEv, 'touches', { value: [{ screenY: 320 }] });
		act(() => {
			window.dispatchEvent(moveEv);
		});
		expect(ptrEl.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Release to refresh');

		act(() => {
			window.dispatchEvent(new window.Event('touchend', { bubbles: true }));
		});
		expect(refresher).toHaveBeenCalledOnce();
		expect(ptrEl.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Refreshing');

		await act(async () => {
			resolveRefresh();
			await Promise.resolve();
		});
		expect(ptrEl.querySelector('[role="status"]')).toBeNull();
		expect(scrollHost.style.overscrollBehavior).toBe('');

		// Continuous swipe starting mid-scroll hands off cleanly at scrollTop === 0
		scrollHost.scrollTop = 240;
		const midStart = new window.Event('touchstart', { bubbles: true });
		Object.defineProperty(midStart, 'touches', { value: [{ identifier: 2, clientY: 120 }] });
		act(() => {
			ptrEl.dispatchEvent(midStart);
		});

		const stillScrolling = new window.Event('touchmove', { bubbles: true, cancelable: true });
		Object.defineProperty(stillScrolling, 'touches', { value: [{ identifier: 2, clientY: 220 }] });
		act(() => {
			window.dispatchEvent(stillScrolling);
		});
		expect(ptrEl.querySelector('[role="status"]')).toBeNull();

		scrollHost.scrollTop = 0;
		const arriveTop = new window.Event('touchmove', { bubbles: true, cancelable: true });
		Object.defineProperty(arriveTop, 'touches', { value: [{ identifier: 2, clientY: 320 }] });
		act(() => {
			window.dispatchEvent(arriveTop);
		});
		expect(arriveTop.defaultPrevented).toBe(true);
		expect(ptrEl.querySelector('[role="status"]')).toBeNull();

		const pullPastThreshold = new window.Event('touchmove', { bubbles: true, cancelable: true });
		Object.defineProperty(pullPastThreshold, 'touches', { value: [{ identifier: 2, clientY: 540 }] });
		act(() => {
			window.dispatchEvent(pullPastThreshold);
		});
		expect(pullPastThreshold.defaultPrevented).toBe(true);
		expect(ptrEl.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Release to refresh');

		act(() => {
			window.dispatchEvent(new window.Event('touchend', { bubbles: true }));
		});
		expect(refresher).toHaveBeenCalledTimes(2);
		await act(async () => {
			resolveRefresh();
			await Promise.resolve();
		});

		const nestedScroller = window.document.createElement('div');
		nestedScroller.style.overflowY = 'auto';
		Object.defineProperty(nestedScroller, 'scrollHeight', { value: 400, configurable: true });
		Object.defineProperty(nestedScroller, 'clientHeight', { value: 120, configurable: true });
		nestedScroller.scrollTop = 50;
		ptrEl.appendChild(nestedScroller);
		expect(hasScrolledNestedContainer(nestedScroller, scrollHost)).toBe(true);
		nestedScroller.scrollTop = 0;
		expect(hasScrolledNestedContainer(nestedScroller, scrollHost)).toBe(false);
	});

	it('finishes retract animation on tap during release and resumes smoothly if pulled again', () => {
		installContainerI18n();
		setPakkiMotionEnabledGetter(() => true);

		let now = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => now);
		const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
		let nextRafId = 1;
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			const id = nextRafId++;
			rafQueue.push({ id, cb });
			return id;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
			const idx = rafQueue.findIndex(entry => entry.id === id);
			if (idx >= 0) rafQueue.splice(idx, 1);
		});
		const stepFrame = (timeMs: number) => {
			now = timeMs;
			const next = rafQueue.shift();
			if (next) {
				act(() => { next.cb(timeMs); });
			}
		};

		const scrollHost = window.document.createElement('div');
		scrollHost.style.overflowY = 'auto';
		window.document.body.appendChild(scrollHost);
		containers.push(scrollHost);

		const child = window.document.createElement('div');
		scrollHost.appendChild(child);
		const root = createRoot(child);
		act(() => {
			root.render(createElement(PakkiPullToRefresh, { refresher: vi.fn(async () => {}) }, createElement('div', null, 'Feed')));
		});
		roots.push(root);

		const ptrEl = child.firstElementChild as HTMLElement;
		const touch = (type: string, y: number, target: EventTarget = window) => {
			const ev = new window.Event(type, { bubbles: true, cancelable: true });
			Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ identifier: 1, clientY: y, screenY: y, clientX: 50, screenX: 50 }] });
			act(() => { target.dispatchEvent(ev); });
		};
		const frameHeight = () => {
			const raw = ptrEl.querySelector<HTMLElement>('[role="status"]')?.style.getPropertyValue('--frame-min-height') ?? '';
			return Number.parseInt(raw, 10) || 0;
		};

		// 1. Pull below threshold (120px) and release -> mid-retract -> tap & release must NOT freeze bar.
		touch('touchstart', 100, ptrEl);
		touch('touchmove', 220);
		expect(frameHeight()).toBeGreaterThan(0);
		touch('touchend', 220);
		stepFrame(80);
		const midHeight = frameHeight();
		expect(midHeight).toBeGreaterThan(0);

		touch('touchstart', 150, ptrEl);
		touch('touchend', 150);
		expect(rafQueue.length).toBeGreaterThan(0);
		stepFrame(260);
		expect(ptrEl.querySelector('[role="status"]')).toBeNull();

		// 2. Pull again, release, and re-pull mid-retract -> continues from midHeight without snapping to 0.
		now = 300;
		touch('touchstart', 100, ptrEl);
		touch('touchmove', 220);
		touch('touchend', 220);
		stepFrame(380);
		const heightBeforeRePull = frameHeight();
		expect(heightBeforeRePull).toBeGreaterThan(0);

		touch('touchstart', 100, ptrEl);
		touch('touchmove', 130);
		expect(frameHeight()).toBeGreaterThan(heightBeforeRePull);
		touch('touchend', 130);
		stepFrame(700);
		expect(ptrEl.querySelector('[role="status"]')).toBeNull();
	});

	it('ramps into a 1:1 pan, samples one move stream and releases from the full gesture', () => {
		const onSwipeProgress = vi.fn();
		const onTabChange = vi.fn();
		const container = mount(createElement(PakkiSwiper, {
			tabs: [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }, { key: 'c', title: 'C' }],
			tab: 'b', onSwipeProgress, onTabChange,
		}));
		const swiper = container.firstElementChild as HTMLElement;
		Object.defineProperty(swiper, 'clientWidth', { value: 390 });
		const send = (type: string, dx: number, time: number, dy = 0) => {
			const ev = new window.Event(type, { bubbles: true });
			const point = { clientX: 200 + dx, screenX: 200 + dx, screenY: 300 + dy };
			Object.defineProperty(ev, 'timeStamp', { value: time });
			Object.assign(ev, point, { isPrimary: true, pointerType: 'touch', touches: [point], changedTouches: [point] });
			act(() => { swiper.dispatchEvent(ev); });
		};
		send('touchstart', 0, 0);
		send('pointermove', -2, 4);
		send('pointermove', -4, 8, 3);
		expect(onSwipeProgress).not.toHaveBeenCalled();
		send('pointermove', -5, 12);
		send('pointermove', -8, 16);
		send('pointermove', -9, 32);
		send('pointermove', -10, 48);
		send('pointermove', -17, 64);
		send('touchmove', -16, 65);
		send('pointermove', -9, 80);
		expect(onSwipeProgress.mock.calls.map(([x]) => x)).toEqual([-0.375, -1.5, -49 / 24, -64 / 24, -9, -49 / 24]);
		send('touchcancel', -9, 90);
		expect(getPakkiHorizontalSwipeActive()).toBe(false);

		onSwipeProgress.mockClear();
		send('touchstart', 0, 100);
		send('touchmove', 9, 120);
		send('touchmove', 10, 140);
		send('touchmove', 110, 700);
		expect(onSwipeProgress.mock.calls.map(([x]) => x)).toEqual([49 / 24, 64 / 24, 102]);
		send('touchend', 110, 910);
		expect(onTabChange).toHaveBeenCalledExactlyOnceWith('a');

		onSwipeProgress.mockClear();
		send('touchstart', 0, 1000);
		send('pointermove', 10, 1020, 1);
		send('pointercancel', 11, 1030, 24);
		send('touchmove', 120, 1040, 210);
		send('touchend', 120, 1050, 210);
		expect(onSwipeProgress.mock.calls.map(([x]) => x)).toEqual([64 / 24, null]);
		expect(onTabChange).toHaveBeenCalledTimes(1);

		onSwipeProgress.mockClear();
		send('touchstart', 0, 1100);
		send('pointermove', -6, 1400);
		const drawer = window.document.createElement('div');
		drawer.setAttribute('data-pakki-note-action-drawer-root', 'true');
		container.appendChild(drawer);
		send('pointermove', -130, 1510);
		send('touchend', -130, 1520);
		expect(getPakkiHorizontalSwipeActive()).toBe(false);
		expect(onSwipeProgress.mock.calls.map(([x]) => x)).toEqual([-16 / 24, null]);
		expect(onTabChange).toHaveBeenCalledTimes(1);
		drawer.remove();
	});

	it('recognizes short horizontal flicks through a slow last sample, but rejects hesitant, vertical and canceled touches', () => {
		const onTabChange = vi.fn();
		const container = mount(createElement(PakkiSwiper, {
			tabs: [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }],
			tab: 'a', onTabChange, onSwipeProgress: vi.fn(),
		}));
		const swiper = container.firstElementChild as HTMLElement;
		Object.defineProperty(swiper, 'clientWidth', { value: 390 });
		const send = (type: string, time: number, x: number, y = 200) => {
			const ev = new window.Event(type, { bubbles: true });
			const touches = [{ clientX: x, screenX: x, screenY: y }];
			Object.defineProperty(ev, 'timeStamp', { value: time });
			Object.assign(ev, { touches: type === 'touchend' ? [] : touches, changedTouches: touches });
			act(() => { swiper.dispatchEvent(ev); });
		};
		send('touchstart', 0, 240);
		send('touchmove', 34, 222);
		send('touchmove', 68, 205);
		send('touchmove', 94, 206);
		send('touchend', 103, 202);
		expect(onTabChange).toHaveBeenCalledExactlyOnceWith('b');
		send('touchstart', 140, 240);
		send('touchend', 188, 216);
		expect(onTabChange).toHaveBeenCalledTimes(2);
		send('touchstart', 250, 240);
		send('touchmove', 300, 204);
		send('touchend', 460, 204);
		send('touchstart', 510, 240);
		send('touchend', 550, 215, 260);
		send('touchstart', 600, 240);
		send('touchmove', 650, 206);
		send('touchcancel', 670, 190);
		send('touchstart', 700, 240);
		send('touchmove', 720, 210);
		send('touchmove', 740, 224);
		send('touchend', 760, 224);
		send('touchstart', 820, 240);
		send('touchmove', 870, 105);
		send('touchend', 910, 130);
		expect(onTabChange).toHaveBeenCalledTimes(2);
		expect(getPakkiHorizontalSwipeActive()).toBe(false);
	});

	it('switches tabs on horizontal swipe while ignoring left-edge drags and scrolling PageWithHeader', () => {
		installContainerI18n();
		setPakkiMotionEnabledGetter(() => false);
		const onTabChange = vi.fn();
		const onSwiped = vi.fn();
		const onOverswipeStart = vi.fn();
		const tabs: PakkiTab[] = [
			{ key: 'one', title: 'One' },
			{ key: 'two', title: 'Two' },
		];

		const container = mount(
			createElement(PakkiSwiper, {
				tabs,
				tab: 'one',
				allowOverswipeStart: true,
				onTabChange,
				onSwiped,
				onOverswipeStart,
			}, createElement('div', null, 'Tab content')),
		);
		const swiperEl = container.firstElementChild as HTMLElement;

		// Left-edge drag (clientX <= 28) is ignored
		const edgeStart = new window.Event('touchstart', { bubbles: true });
		Object.defineProperty(edgeStart, 'touches', { value: [{ clientX: 12, screenX: 12, screenY: 100 }] });
		act(() => swiperEl.dispatchEvent(edgeStart));
		const edgeEnd = new window.Event('touchend', { bubbles: true });
		Object.defineProperty(edgeEnd, 'changedTouches', { value: [{ screenX: 160, screenY: 100 }] });
		act(() => swiperEl.dispatchEvent(edgeEnd));
		expect(onOverswipeStart).not.toHaveBeenCalled();
		expect(onTabChange).not.toHaveBeenCalled();

		// Horizontal swipe left past threshold switches one -> two
		const startEv = new window.Event('touchstart', { bubbles: true });
		Object.defineProperty(startEv, 'touches', { value: [{ clientX: 180, screenX: 180, screenY: 100 }] });
		act(() => swiperEl.dispatchEvent(startEv));

		const slide = swiperEl.firstElementChild as HTMLElement;
		for (const [distance, travel] of [[2, 0], [5, 0.375], [8, 1.5], [14, 6], [20, 12], [8, 1.5], [2, 0]] as const) {
			const ev = new window.Event('touchmove', { bubbles: true });
			Object.assign(ev, { touches: [{ screenX: 180 - distance, screenY: 101 }] });
			act(() => swiperEl.dispatchEvent(ev));
			expect(slide.style.transform).toBe(`translateX(${-travel}px)`);
		}
		const moveEv = new window.Event('touchmove', { bubbles: true });
		Object.defineProperty(moveEv, 'touches', { value: [{ clientX: 70, screenX: 70, screenY: 102 }] });
		act(() => swiperEl.dispatchEvent(moveEv));
		expect(getPakkiHorizontalSwipeActive()).toBe(true);
		expect(slide.style.transform).toBe('translateX(-102px)');

		const endEv = new window.Event('touchend', { bubbles: true });
		Object.defineProperty(endEv, 'changedTouches', { value: [{ screenX: 70, screenY: 102 }] });
		act(() => swiperEl.dispatchEvent(endEv));

		expect(slide.style.transform).toBe('translateX(0px)');
		expect(onTabChange).toHaveBeenCalledWith('two');
		expect(onSwiped).toHaveBeenCalledWith('two', 'left');
		expect(getPakkiHorizontalSwipeActive()).toBe(false);

		const pageRef = createRef<PakkiPageWithHeaderHandle>();
		const scrollSpy = vi.spyOn(window, 'scroll').mockImplementation(() => {});
		const pageContainer = mount(
			createElement(PakkiPageWithHeader, {
				ref: pageRef,
				metadata: { title: 'Chat' },
				tabs,
				tab: 'one',
				reversed: true,
				showPageTabBarBottom: true,
			}, createElement('div', null, 'Messages')),
		);
		expect(pageContainer.querySelector('._pageScrollableReversed')).not.toBeNull();
		act(() => {
			pageRef.current?.scrollToTop();
		});
		expect(scrollSpy).toHaveBeenCalled();
	});
});

describe('PakkiVirtualListLayout & PakkiVirtualList', () => {
	it('computes prefix sums, ranges, and anchors accurately', () => {
		const layout = new PakkiVirtualListLayout(100);
		layout.update(['a', 'b', 'c', 'd', 'e']);
		expect(layout.totalHeight).toBe(500);

		layout.measure('b', 180);
		layout.measure('d', 50);
		expect(layout.totalHeight).toBe(530);
		expect(layout.offset(2)).toBe(280);

		const anchor = layout.anchor(300);
		expect(anchor).toEqual({ id: 'c', offset: 20 });

		layout.update(['z', 'a', 'b', 'c', 'd', 'e']);
		expect(layout.position(anchor!)).toBe(400);

		const win = layout.range(150, 200, 50);
		expect(win.start).toBe(1);
		expect(win.end).toBeGreaterThanOrEqual(4);

		const directional = layout.range(200, 100, { before: 0, after: 200 });
		expect(directional.start).toBe(2);
		expect(directional.end).toBe(5);
	});

	it('windows long item arrays in DOM, keeps bottom spacer, and retains focused item', () => {
		const items = Array.from({ length: 40 }, (_, i) => ({ id: `row-${i}`, label: `Row ${i}` }));
		const container = mount(
			createElement(PakkiVirtualList<{ id: string; label: string }>, {
				items,
				estimatedHeight: 100,
				overscan: 0,
				gap: 12,
				renderItem: (item) => createElement('button', { type: 'button', tabIndex: 0 }, item.label),
			}),
		);

		const listRoot = container.querySelector('[data-virtual-list]') as HTMLDivElement;
		expect(listRoot).not.toBeNull();
		expect(listRoot.getAttribute('data-total-items')).toBe('40');
		const renderedRows = listRoot.querySelectorAll('[data-virtual-item]');
		expect(renderedRows.length).toBeGreaterThan(0);
		expect(renderedRows.length).toBeLessThan(20);

		// Focus navigation event mounts target row outside initial range
		act(() => {
			listRoot.dispatchEvent(new window.CustomEvent('virtual-list-focus', {
				bubbles: true,
				detail: { fromId: 'row-25', direction: 1, scroll: 'nearest' },
			}));
		});
		expect(listRoot.querySelector('[data-virtual-item="row-26"]')).not.toBeNull();
	});

	it('preserves a visible note and its animations when the virtual window moves', async () => {
		const items = Array.from({ length: 40 }, (_, i) => ({ id: `note-${i}` }));
		const container = mount(createElement(PakkiVirtualList, {
			items,
			estimatedHeight: 100,
			overscan: 0,
			renderItem: (item) => createElement('article', null, item.id),
		}));
		const list = container.querySelector<HTMLElement>('[data-virtual-list]')!;
		const note = list.querySelector('[data-virtual-item="note-3"] article');
		expect(note).not.toBeNull();
		vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -310, 390, 4000));
		await act(async () => {
			window.dispatchEvent(new window.Event('resize'));
			await new Promise(resolve => window.requestAnimationFrame(resolve));
		});
		expect(list.querySelector('[data-virtual-item="note-0"]')).toBeNull();
		expect(list.querySelector('[data-virtual-item="note-3"] article')).toBe(note);
		const spacer = list.firstElementChild;
		expect(spacer?.getAttribute('aria-hidden')).toBe('true');
		vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -610, 390, 4000));
		await act(async () => {
			window.dispatchEvent(new window.Event('resize'));
			await new Promise(resolve => window.requestAnimationFrame(resolve));
		});
		expect(list.firstElementChild).toBe(spacer);
		expect(list.style.minHeight).toBe('4000px');
		expect((spacer as HTMLElement).style.height).toBe('600px');
	});

	it('records exact scroll positions without rendering or re-observing unchanged rows', async () => {
		const observe = vi.spyOn(window.ResizeObserver.prototype, 'observe');
		const unobserve = vi.spyOn(window.ResizeObserver.prototype, 'unobserve');
		const snapshotRef = createRef<PakkiVirtualListSnapshot>();
		const items = Array.from({ length: 20 }, (_, index) => ({ id: String(index), text: 'Before' }));
		const renderItem = vi.fn((item: typeof items[number]) => createElement('article', null, item.text));
		const view = (rows: typeof items) => createElement('div', { style: { overflowY: 'auto' } },
			createElement(PakkiVirtualList<typeof items[number]>, {
				items: rows, estimatedHeight: 100, overscan: 0, snapshotRef, renderItem,
			}),
		);
		const scroller = mount(view(items)).firstElementChild as HTMLElement;
		const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
		Object.defineProperty(scroller, 'clientHeight', { value: 240 });
		vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 2000));
		const scroll = async (top: number) => act(async () => {
			scroller.scrollTop = top;
			scroller.dispatchEvent(new window.Event('scroll'));
			await new Promise(resolve => window.requestAnimationFrame(resolve));
		});
		await scroll(10);
		expect(list.querySelectorAll('[data-virtual-item]')).toHaveLength(3);
		renderItem.mockClear();
		observe.mockClear();
		unobserve.mockClear();
		await scroll(14);
		await scroll(31);
		expect(snapshotRef.current?.viewport).toEqual({ top: 31, height: 240 });
		expect(renderItem).not.toHaveBeenCalled();
		expect(observe).not.toHaveBeenCalled();
		expect(unobserve).not.toHaveBeenCalled();

		await scroll(75);
		expect(list.querySelectorAll('[data-virtual-item]')).toHaveLength(4);
		expect(observe).toHaveBeenCalledExactlyOnceWith(list.querySelector('[data-virtual-item="3"]'));
		expect(unobserve).not.toHaveBeenCalled();
		act(() => roots.at(-1)!.render(view([{ ...items[0]!, text: 'Edited' }, ...items.slice(1)])));
		expect(list.querySelector('article')?.textContent).toBe('Edited');
		expect(observe).toHaveBeenCalledTimes(1);
		expect(unobserve).not.toHaveBeenCalled();
	});

	it('restores visible rows before refilling the scroll buffer on return and tab resume', async () => {
		const items = Array.from({ length: 40 }, (_, i) => ({ id: String(i) }));
		const layout = new PakkiVirtualListLayout(100);
		const ids = items.map(item => item.id);
		layout.update(ids);
		const snapshotRef = { current: { ids, layout, viewport: { top: 1010, height: 260 } } };
		const view = (suspended: boolean) => createElement('div', { style: { overflowY: 'auto' } },
			createElement(PakkiVirtualList<typeof items[number]>, {
				items, snapshotRef, suspended, overscan: 300, renderItem: item => item.id,
			}));
		const scroller = mount(view(false)).firstElementChild as HTMLElement;
		Object.defineProperty(scroller, 'clientHeight', { value: 260 });
		scroller.scrollTop = 1010;
		const rendered = () => Array.from(scroller.querySelectorAll<HTMLElement>('[data-virtual-item]'), el => el.dataset.virtualItem);
		for (const resume of [false, true]) {
			if (resume) {
				act(() => roots.at(-1)!.render(view(true)));
				expect(rendered()).toEqual([]);
				act(() => roots.at(-1)!.render(view(false)));
			}
			const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
			vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 4000));
			expect(rendered()).toEqual(['10', '11', '12']);
			await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
			expect(rendered()).toEqual(ids.slice(7, 16));
			expect(scroller.scrollTop).toBe(1010);
		}
	});

	it('mounts the destination before paint when a scroll jump skips the overscan', () => {
		const scroller = mount(createElement('div', { style: { overflowY: 'auto' } },
			createElement(PakkiVirtualList, {
				items: Array.from({ length: 150 }, (_, i) => ({ id: String(i) })),
				estimatedHeight: 100, renderItem: item => item.id,
			}),
		)).firstElementChild as HTMLElement;
		const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
		Object.defineProperty(scroller, 'clientHeight', { value: 500 });
		vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 15000));
		for (const top of [9500, 1100, 14500, 0]) {
			act(() => {
				scroller.scrollTop = top;
				scroller.dispatchEvent(new window.Event('scroll'));
				expect(list.querySelector(`[data-virtual-item="${top / 100}"]`)).not.toBeNull();
				expect(list.querySelector(`[data-virtual-item="${top / 100 + 4}"]`)).not.toBeNull();
			});
		}
	});

	it('mounts only visible rows synchronously on large jumps and refills overscan on the next frame', async () => {
		const scroller = mount(createElement('div', { style: { overflowY: 'auto' } },
			createElement(PakkiVirtualList, {
				items: Array.from({ length: 150 }, (_, i) => ({ id: String(i) })),
				estimatedHeight: 100,
				overscan: 600,
				renderItem: item => item.id,
			}),
		)).firstElementChild as HTMLElement;
		const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
		Object.defineProperty(scroller, 'clientHeight', { value: 500 });
		vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 15000));

		act(() => {
			scroller.scrollTop = 9500;
			scroller.dispatchEvent(new window.Event('scroll'));
		});
		const immediateCount = list.querySelectorAll('[data-virtual-item]').length;
		expect(list.querySelector('[data-virtual-item="95"]')).not.toBeNull();
		expect(list.querySelector('[data-virtual-item="99"]')).not.toBeNull();
		expect(immediateCount).toBeLessThanOrEqual(7);

		await act(async () => {
			await new Promise(resolve => window.requestAnimationFrame(resolve));
		});
		const refilledCount = list.querySelectorAll('[data-virtual-item]').length;
		expect(refilledCount).toBeGreaterThan(immediateCount);
		expect(list.querySelector('[data-virtual-item="89"]')).not.toBeNull();
		expect(list.querySelector('[data-virtual-item="105"]')).not.toBeNull();
	});

	it('does not undo a newer scroll while committing a virtual window change', async () => {
		const scroller = mount(createElement('div', { style: { overflowY: 'auto' } },
			createElement(PakkiVirtualList, {
				items: Array.from({ length: 20 }, (_, index) => ({ id: String(index) })),
				estimatedHeight: 100, overscan: 0, renderItem: item => item.id,
			}),
		)).firstElementChild as HTMLElement;
		Object.defineProperty(scroller, 'clientHeight', { value: 280 });
		const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
		const first = list.querySelector<HTMLElement>('[data-virtual-item="0"]')!;
		vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 2000));
		vi.spyOn(first, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 100));
		await act(async () => {
			scroller.scrollTop = 10;
			scroller.dispatchEvent(new window.Event('scroll'));
			scroller.scrollTop = 35;
			await new Promise(resolve => window.requestAnimationFrame(resolve));
		});
		expect(scroller.scrollTop).toBe(35);
	});

	it('keeps a reversed list pinned at the bottom or anchored to the older row being read', () => {
		const view = (length: number) => createElement('div', { style: { overflowY: 'auto' } },
			createElement(PakkiVirtualList, {
				items: Array.from({ length }, (_, index) => ({ id: String(index) })),
				reversed: true, estimatedHeight: 100, renderItem: item => item.id,
			}),
		);
		const scroller = mount(view(20)).firstElementChild as HTMLElement;
		act(() => roots.at(-1)!.render(view(21)));
		expect(scroller.scrollTop).toBe(0);
		scroller.scrollTop = -350;
		act(() => roots.at(-1)!.render(view(22)));
		expect(scroller.scrollTop).toBe(-450);
	});

	it('preserves restored pixels on first measurement and compensates subsequent growth above the viewport', () => {
		const OriginalResizeObserver = window.ResizeObserver;
		let roCallback: ResizeObserverCallback | null = null;
		class MockResizeObserver {
			constructor(cb: ResizeObserverCallback) {
				roCallback = cb;
			}
			public observe(): void {}
			public unobserve(): void {}
			public disconnect(): void {}
		}
		window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

		try {
			const items = Array.from({ length: 20 }, (_, i) => ({ id: `row-${i}`, label: `Row ${i}` }));
			const container = mount(
				createElement('div', { style: { overflowY: 'auto', height: '400px' } },
					createElement(PakkiVirtualList<{ id: string; label: string }>, {
						items,
						estimatedHeight: 100,
						overscan: 600,
						renderItem: (item) => createElement('div', null, item.label),
					}),
				),
			);

			const scroller = container.firstElementChild as HTMLDivElement;
			scroller.scrollTop = 350;

			const row0 = container.querySelector('[data-virtual-item="row-0"]') as HTMLDivElement;
			expect(row0).not.toBeNull();
			expect(roCallback).not.toBeNull();

			const resize = (height: number) => act(() => {
				roCallback!([{
					target: row0,
					borderBoxSize: [{ inlineSize: 320, blockSize: height }],
					contentBoxSize: [],
					devicePixelContentBoxSize: [],
					contentRect: new DOMRect(0, 0, 320, height),
				}], {} as ResizeObserver);
			});

			resize(163);
			expect(scroller.scrollTop).toBe(350);
			resize(263);
			expect(scroller.scrollTop).toBe(450);
		} finally {
			window.ResizeObserver = OriginalResizeObserver;
		}
	});

	it('does not jump scrollTop on initial ResizeObserver of bottom-appended older rows, while compensating subsequent resizes', () => {
		const OriginalResizeObserver = window.ResizeObserver;
		let roCallback: ResizeObserverCallback | null = null;
		class MockResizeObserver {
			constructor(cb: ResizeObserverCallback) {
				roCallback = cb;
			}
			public observe(): void {}
			public unobserve(): void {}
			public disconnect(): void {}
		}
		window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

		try {
			const initialItems = Array.from({ length: 10 }, (_, i) => ({ id: `row-${i}` }));
			const view = (rows: Array<{ id: string }>) => createElement('div', { style: { overflowY: 'auto', height: '300px' } },
				createElement(PakkiVirtualList<{ id: string }>, {
					items: rows,
					estimatedHeight: 100,
					overscan: 400,
					renderItem: (item) => createElement('div', null, item.id),
				}),
			);
			const container = mount(view(initialItems));
			const scroller = container.firstElementChild as HTMLDivElement;
			Object.defineProperty(scroller, 'clientHeight', { value: 300 });
			const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
			vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 4000));

			const notifyHeight = (el: HTMLElement, height: number) => act(() => {
				roCallback!([{
					target: el,
					borderBoxSize: [{ inlineSize: 320, blockSize: height }],
					contentBoxSize: [],
					devicePixelContentBoxSize: [],
					contentRect: new DOMRect(0, 0, 320, height),
				}], {} as ResizeObserver);
			});

			for (const el of list.querySelectorAll<HTMLElement>('[data-virtual-item]')) {
				notifyHeight(el, 100);
			}

			act(() => {
				scroller.scrollTop = 1150;
				scroller.dispatchEvent(new window.Event('scroll'));
			});

			const olderItems = Array.from({ length: 20 }, (_, i) => ({ id: `older-${i}` }));
			act(() => {
				roots.at(-1)!.render(view([...initialItems, ...olderItems]));
			});

			for (const el of list.querySelectorAll<HTMLElement>('[data-virtual-item^="older-"]')) {
				notifyHeight(el, 340);
			}
			expect(scroller.scrollTop).toBe(1150);

			act(() => {
				scroller.scrollTop = 1500;
				scroller.dispatchEvent(new window.Event('scroll'));
			});
			const older0 = list.querySelector<HTMLElement>('[data-virtual-item="older-0"]')!;
			expect(older0).not.toBeNull();
			notifyHeight(older0, 410);
			expect(scroller.scrollTop).toBe(1570);
		} finally {
			window.ResizeObserver = OriginalResizeObserver;
		}
	});

	it('compensates scrollTop on initial ResizeObserver when scrolling back up into unmeasured topSpacer rows', async () => {
		const OriginalResizeObserver = window.ResizeObserver;
		let roCallback: ResizeObserverCallback | null = null;
		class MockResizeObserver {
			constructor(cb: ResizeObserverCallback) {
				roCallback = cb;
			}
			public observe(): void {}
			public unobserve(): void {}
			public disconnect(): void {}
		}
		window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

		try {
			const items = Array.from({ length: 60 }, (_, i) => ({ id: `row-${i}` }));
			const container = mount(
				createElement('div', { style: { overflowY: 'auto', height: '300px' } },
					createElement(PakkiVirtualList<{ id: string }>, {
						items,
						estimatedHeight: 100,
						overscan: 100,
						renderItem: (item) => createElement('div', null, item.id),
					}),
				),
			);
			const scroller = container.firstElementChild as HTMLDivElement;
			Object.defineProperty(scroller, 'clientHeight', { value: 300 });
			const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
			vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 6000));

			act(() => {
				scroller.scrollTop = 3000;
				scroller.dispatchEvent(new window.Event('scroll'));
			});
			expect(list.querySelector('[data-virtual-item="row-1"]')).toBeNull();

			await act(async () => {
				scroller.scrollTop = 250;
				scroller.dispatchEvent(new window.Event('scroll'));
				await new Promise(resolve => window.requestAnimationFrame(resolve));
			});
			const row1 = list.querySelector<HTMLElement>('[data-virtual-item="row-1"]')!;
			expect(row1).not.toBeNull();

			act(() => {
				roCallback!([{
					target: row1,
					borderBoxSize: [{ inlineSize: 320, blockSize: 180 }],
					contentBoxSize: [],
					devicePixelContentBoxSize: [],
					contentRect: new DOMRect(0, 0, 320, 180),
				}], {} as ResizeObserver);
			});
			expect(scroller.scrollTop).toBe(330);
		} finally {
			window.ResizeObserver = OriginalResizeObserver;
		}
	});

	it('settles first ResizeObserver delta for prepended overscan rows, flushes short-list updates immediately, anchors intra-thread sub-notes, and supports forward anchorAtOrigin', () => {
		const OriginalResizeObserver = window.ResizeObserver;
		let roCallback: ResizeObserverCallback | null = null;
		class MockResizeObserver {
			constructor(cb: ResizeObserverCallback) {
				roCallback = cb;
			}
			public observe(): void {}
			public unobserve(): void {}
			public disconnect(): void {}
		}
		window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

		try {
			const baseItems = Array.from({ length: 8 }, (_, i) => ({ id: `row-${i}`, extraAncestor: false }));
			let ancestorHeight = 0;

			const view = (rows: typeof baseItems, anchorAtOrigin = false) => createElement('div', { style: { overflowY: 'auto', height: '300px' } },
				createElement(PakkiVirtualList<typeof baseItems[number]>, {
					items: rows,
					estimatedHeight: 100,
					overscan: 900,
					anchorAtOrigin,
					renderItem: (item) => item.id === 'row-3'
						? createElement('div', { 'data-pakki-thread-card': 'true' },
							createElement('div', { 'data-scroll-anchor': 'row-3', 'data-sub': 'head' }, 'Head'),
							item.extraAncestor && createElement('div', { 'data-scroll-anchor': 'anc-1', 'data-sub': 'anc' }, 'Anc'),
							createElement('article', { 'data-scroll-anchor': 'reply-2', 'data-sub': 'reply' }, 'Reply'),
						)
						: createElement('div', null, item.id),
				}),
			);

			const container = mount(view(baseItems));
			const scroller = container.firstElementChild as HTMLDivElement;
			Object.defineProperty(scroller, 'clientHeight', { value: 300 });
			Object.defineProperty(scroller, 'clientTop', { value: 0 });
			vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 300));

			const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
			vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, 1200));

			act(() => {
				scroller.scrollTop = 250;
				scroller.dispatchEvent(new window.Event('scroll'));
			});

			const withPrepend = [{ id: 'prep-0', extraAncestor: false }, ...baseItems];
			act(() => {
				roots.at(-1)!.render(view(withPrepend));
			});
			expect(scroller.scrollTop).toBe(350);

			const prep0 = list.querySelector<HTMLElement>('[data-virtual-item="prep-0"]')!;
			act(() => {
				roCallback!([{
					target: prep0,
					borderBoxSize: [{ inlineSize: 320, blockSize: 280 }],
					contentBoxSize: [],
					devicePixelContentBoxSize: [],
					contentRect: new DOMRect(0, 0, 320, 280),
				}], {} as ResizeObserver);
			});
			expect(scroller.scrollTop).toBe(530);

			const row3 = list.querySelector<HTMLElement>('[data-virtual-item="row-3"]')!;
			const headEl = row3.querySelector<HTMLElement>('[data-sub="head"]')!;
			const replyEl = row3.querySelector<HTMLElement>('[data-sub="reply"]')!;
			vi.spyOn(row3, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 580 - scroller.scrollTop, 390, 220 + ancestorHeight));
			vi.spyOn(headEl, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 580 - scroller.scrollTop, 390, 100));
			vi.spyOn(replyEl, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 680 + ancestorHeight - scroller.scrollTop, 390, 120));

			act(() => {
				scroller.scrollTop = 640;
				scroller.dispatchEvent(new window.Event('scroll'));
			});

			ancestorHeight = 165;
			const expandedSameIds = withPrepend.map((it) => it.id === 'row-3' ? { ...it, extraAncestor: true } : it);
			act(() => {
				roots.at(-1)!.render(view(expandedSameIds));
			});
			expect(scroller.scrollTop).toBe(805);

			act(() => {
				roCallback!([{
					target: row3,
					borderBoxSize: [{ inlineSize: 390, blockSize: 385 }],
					contentBoxSize: [],
					devicePixelContentBoxSize: [],
					contentRect: new DOMRect(0, 0, 390, 385),
				}], {} as ResizeObserver);
			});
			expect(scroller.scrollTop).toBe(805);

			act(() => {
				scroller.scrollTop = 0;
				scroller.dispatchEvent(new window.Event('scroll'));
			});
			const upwardPrepended = [{ id: 'up-0', extraAncestor: false }, { id: 'up-1', extraAncestor: false }, ...expandedSameIds];
			act(() => {
				roots.at(-1)!.render(view(upwardPrepended, true));
			});
			expect(scroller.scrollTop).toBe(200);
		} finally {
			window.ResizeObserver = OriginalResizeObserver;
		}
	});

	it('does not jump to top when an undelivered scroll precedes tail append or when a removed bottom row shares a sub-anchor ID with a focused top row', () => {
		const initialRows = Array.from({ length: 75 }, (_, i) => ({ id: `n${i}` }));
		const renderList = (rows: typeof initialRows) => createElement('div', { style: { overflowY: 'auto', height: '600px' } },
			createElement(PakkiVirtualList<typeof initialRows[number]>, {
				items: rows,
				estimatedHeight: 200,
				gap: 12,
				overscan: 400,
				renderItem: (item) => item.id === 'n0'
					? createElement('div', null,
						createElement('div', { 'data-scroll-anchor': 'n71', 'data-top-preview': 'true' }, 'Parent preview'),
						createElement('button', { type: 'button' }, 'Reply n0'),
					)
					: createElement('div', { 'data-scroll-anchor': item.id, 'data-leaf': item.id }, item.id),
			}),
		);

		const container = mount(renderList(initialRows));
		const scroller = container.firstElementChild as HTMLDivElement;
		Object.defineProperty(scroller, 'clientHeight', { value: 600 });
		Object.defineProperty(scroller, 'clientTop', { value: 0 });
		vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 600));

		const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
		let activeRows = initialRows;
		vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 390, activeRows.length * 212));

		const bindRowRects = () => {
			for (const rowEl of Array.from(list.querySelectorAll<HTMLElement>('[data-virtual-item]'))) {
				const id = rowEl.dataset.virtualItem!;
				const getTop = () => activeRows.findIndex((r) => r.id === id) * 212 - scroller.scrollTop;
				rowEl.getBoundingClientRect = () => new DOMRect(0, getTop(), 390, 212);
				for (const sub of Array.from(rowEl.querySelectorAll<HTMLElement>('[data-scroll-anchor]'))) {
					sub.getBoundingClientRect = () => new DOMRect(0, getTop() + 12, 390, 180);
				}
			}
		};
		bindRowRects();

		act(() => {
			scroller.scrollTop = 8;
			scroller.dispatchEvent(new window.Event('scroll'));
		});
		bindRowRects();

		const topBtn = list.querySelector<HTMLButtonElement>('[data-virtual-item="n0"] button')!;
		act(() => {
			topBtn.focus();
		});

		scroller.scrollTop = 254;
		const afterPureTail = [...initialRows, { id: 'n75' }, { id: 'n76' }];
		activeRows = afterPureTail;
		act(() => {
			roots.at(-1)!.render(renderList(afterPureTail));
		});
		expect(scroller.scrollTop).toBe(254);

		act(() => {
			scroller.scrollTop = 15052;
			scroller.dispatchEvent(new window.Event('scroll'));
		});
		bindRowRects();
		expect(list.querySelector('[data-virtual-item="n0"]')).not.toBeNull();
		expect(list.querySelector('[data-virtual-item="n71"]')).not.toBeNull();

		const appendedWithoutN71 = [
			...afterPureTail.filter((r) => r.id !== 'n71'),
			...Array.from({ length: 10 }, (_, idx) => ({ id: `older-${idx}` })),
		];
		activeRows = appendedWithoutN71;
		act(() => {
			roots.at(-1)!.render(renderList(appendedWithoutN71));
		});
		expect(scroller.scrollTop).toBe(15052);
	});

	it('preserves before overscan on downward scroll, compensates upward-remounted rows before paint, and compensates above-list shifts', () => {
		const OriginalResizeObserver = window.ResizeObserver;
		let roCallback: ResizeObserverCallback | null = null;
		class MockResizeObserver {
			constructor(cb: ResizeObserverCallback) {
				roCallback = cb;
			}
			public observe(): void {}
			public unobserve(): void {}
			public disconnect(): void {}
		}
		window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

		try {
			const items = Array.from({ length: 40 }, (_, i) => ({ id: `r-${i}` }));
			const rowHeights = new Map<string, number>();
			let aboveOffset = 100;
			const view = () => createElement('div', { style: { overflowY: 'auto', height: '400px' } },
				createElement('div', { 'data-wrap': 'true' },
					createElement(PakkiVirtualList<{ id: string }>, {
						items,
						estimatedHeight: 100,
						overscan: 200,
						renderItem: (item) => createElement('div', null, item.id),
					}),
				),
			);

			const container = mount(view());
			const scroller = container.firstElementChild as HTMLDivElement;
			const wrapper = scroller.firstElementChild as HTMLDivElement;
			const list = scroller.querySelector<HTMLElement>('[data-virtual-list]')!;
			Object.defineProperty(scroller, 'clientHeight', { value: 400 });
			Object.defineProperty(scroller, 'clientTop', { value: 0 });
			vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 400));
			vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, aboveOffset - scroller.scrollTop, 390, 4000));

			const origGetRect = window.HTMLElement.prototype.getBoundingClientRect;
			const rectSpy = vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
				if (this.hasAttribute('data-virtual-item')) {
					const id = this.dataset.virtualItem!;
					return new DOMRect(0, 0, 390, rowHeights.get(id) ?? 100);
				}
				return origGetRect.call(this);
			});

			try {
				act(() => {
					for (const top of [300, 600, 900, 1200]) {
						scroller.scrollTop = top;
						scroller.dispatchEvent(new window.Event('scroll'));
					}
				});
				expect(list.querySelector('[data-virtual-item="r-9"]')).not.toBeNull();

				aboveOffset = 280;
				act(() => {
					roCallback!([{
						target: wrapper,
						borderBoxSize: [{ inlineSize: 390, blockSize: 4280 }],
						contentBoxSize: [],
						devicePixelContentBoxSize: [],
						contentRect: new DOMRect(0, 0, 390, 4280),
					}], {} as ResizeObserver);
				});
				expect(scroller.scrollTop).toBe(1380);

				rowHeights.set('r-8', 138);
				act(() => {
					scroller.scrollTop = 1290;
					scroller.dispatchEvent(new window.Event('scroll'));
				});
				expect(list.querySelector('[data-virtual-item="r-8"]')).not.toBeNull();
				expect(scroller.scrollTop).toBe(1328);
			} finally {
				rectSpy.mockRestore();
			}
		} finally {
			window.ResizeObserver = OriginalResizeObserver;
		}
	});
});

describe('Fine-grained snapshot subscriptions', () => {
	it('skips re-renders of PakkiPageHeader, PakkiExplorePage, PakkiNotePage, and PakkiNotificationsPage on unrelated snapshot changes', async () => {
		installContainerI18n();
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint: string) => {
				if (endpoint === 'notes/detail') {
					return {
						note: {
							id: 'n-snap-1',
							createdAt: '2026-04-01T12:00:00.000Z',
							userId: 'u-1',
							user: {
								id: 'u-1',
								username: 'alice',
								name: 'Alice',
								host: null,
								avatarUrl: '/alice.png',
								avatarBlurhash: null,
								avatarDecorations: [],
								emojis: {},
								onlineStatus: 'online',
							},
							text: 'Snapshot note',
							cw: null,
							visibility: 'public',
							localOnly: false,
							reactionAcceptance: null,
							renoteCount: 0,
							repliesCount: 0,
							reactionCount: 0,
							reactions: {},
							reactionEmojis: {},
							emojis: {},
							fileIds: [],
							files: [],
							replyId: null,
							renoteId: null,
						},
						conversation: [],
						children: [],
						childrenPreviews: {},
						hasChildrenNoteIds: [],
						clips: [],
						state: null,
					};
				}
				if (endpoint === 'users/detail') {
					return {
						user: {
							id: 'u-1',
							username: 'alice',
							name: 'Alice',
							host: null,
							avatarUrl: '/alice.png',
							avatarBlurhash: null,
							avatarDecorations: [],
							emojis: {},
							onlineStatus: 'online',
							bannerUrl: null,
							bannerBlurhash: null,
							isLocked: false,
							isSilenced: false,
							isSuspended: false,
							description: null,
							fields: [],
							verifiedLinks: [],
							followersCount: 0,
							followingCount: 0,
							notesCount: 0,
							pinnedNoteIds: [],
							pinnedNotes: [],
							publicReactions: true,
							followingVisibility: 'public',
							followersVisibility: 'public',
							chatScope: 'everyone',
							canChat: true,
							roles: [],
							createdAt: '2024-01-01T00:00:00.000Z',
						},
						notes: [],
						mediaNotes: null,
						featuredNotes: null,
					};
				}
				return [];
			}) as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: vi.fn(() => ({ id: 'ch', dispose: vi.fn(), on: vi.fn(), off: vi.fn(), send: vi.fn() })),
			subscribeNote: vi.fn(() => () => {}),
		});

		const base = makeContainerBridge().bridge.getSnapshot();
		let current = base;
		const listeners = new Set<() => void>();
		const bridge: PakkiBridge = {
			subscribe: (cb) => {
				listeners.add(cb);
				return () => listeners.delete(cb);
			},
			getSnapshot: () => current,
			actions: {
				navigate: vi.fn(),
				goBack: vi.fn(),
				setPageMetadata: vi.fn(),
				subscribeGlobalEvent: vi.fn(() => () => {}),
			} as unknown as PakkiBridgeActions,
			dispose: vi.fn(),
		};
		const emit = (patch: Partial<PakkiSnapshot>) => {
			current = { ...current, ...patch };
			act(() => {
				for (const listener of [...listeners]) listener();
			});
		};

		const targets: Array<{ id: string; path: string; node: React.ReactElement }> = [
			{
				id: 'header',
				path: '/explore',
				node: createElement(PakkiPageHeader, { metadata: { title: 'Explore', icon: 'ti ti-hash' } }),
			},
			{
				id: 'explore',
				path: '/explore',
				node: createElement(PakkiExplorePage, {}),
			},
			{
				id: 'note',
				path: '/notes/n-snap-1',
				node: createElement(PakkiMfmProvider, { value: { localHost: 'example.com', localUrl: 'https://example.com' } },
					createElement(PakkiNoteProvider, { value: { localHost: 'example.com', enableUrlPreview: false } },
						createElement(PakkiNotePage, { noteId: 'n-snap-1' }),
					),
				),
			},
			{
				id: 'notifications',
				path: '/my/notifications',
				node: createElement(PakkiNotificationsPage, {}),
			},
			{
				id: 'user',
				path: '/@alice',
				node: createElement(PakkiMfmProvider, { value: { localHost: 'example.com', localUrl: 'https://example.com' } },
					createElement(PakkiNoteProvider, { value: { localHost: 'example.com', enableUrlPreview: false } },
						createElement(PakkiUserPage, { acct: 'alice' }),
					),
				),
			},
		];

		try {
			for (const target of targets) {
				let commits = 0;
				mount(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiShownRouteProvider, { value: { fullPath: target.path, isTimelineRoute: false } },
							createElement(Profiler, {
								id: target.id,
								onRender: () => { commits += 1; },
							}, target.node),
						),
					),
				);
				await act(async () => {
					for (let i = 0; i < 6; i += 1) await Promise.resolve();
				});
				const before = commits;
				emit({
					darkMode: !current.darkMode,
					timelineFilter: {
						...current.timelineFilter,
						withRenotes: !current.timelineFilter.withRenotes,
					},
				});
				expect(commits, `${target.id} should ignore unrelated snapshot changes`).toBe(before);

				if (target.id === 'header') {
					emit({ viewport: current.viewport === 'desktop' ? 'mobile' : 'desktop' });
					expect(commits).toBeGreaterThan(before);
				} else if (target.id === 'note') {
					emit({ animation: !current.animation });
					expect(commits).toBeGreaterThan(before);
				} else if (target.id === 'explore') {
					emit({ federation: current.federation === 'all' ? 'none' : 'all' });
					expect(commits).toBeGreaterThan(before);
				} else if (target.id === 'notifications') {
					emit({ useGroupedNotifications: !current.useGroupedNotifications });
					expect(commits).toBeGreaterThan(before);
				} else if (target.id === 'user') {
					emit({ devMode: !current.devMode });
					expect(commits).toBeGreaterThan(before);
				}
			}
		} finally {
			resetPakkiApiRuntime();
		}
	});
});
