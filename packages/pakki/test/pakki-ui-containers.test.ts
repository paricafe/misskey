/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import {
	PakkiHostProvider,
	setPakkiI18n,
	setPakkiMotionEnabledGetter,
} from '../src/index.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiI18nProvider,
	PakkiPageWithHeaderHandle,
	PakkiSnapshot,
	PakkiTab,
} from '../src/index.js';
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
} from '../src/ui/index.js';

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
	const provider: PakkiI18nProvider = {
		ts: {
			_pakki: {
				commandPalettePlaceholder: 'Jump',
				noResults: 'None',
				openFullComposer: 'Full',
				quickJump: 'Quick',
				toggleTheme: 'Theme',
				wideView: 'Wide',
			},
			_poll: { canMultipleVote: 'Multi', expiration: 'Exp', infinite: 'Inf' },
			_postForm: { _placeholders: { a: 'Post' } },
			_signup: { hidePassword: 'Hide', showPassword: 'Show' },
			_time: { day: 'day', hour: 'hour' },
			_visibility: { disableFederation: 'Local', followers: 'Followers', home: 'Home', public: 'Public', specified: 'Direct' },
			_widgets: { trends: 'Trends' },
			account: 'Account',
			active: 'Active',
			add: 'Add',
			addAccount: 'Add account',
			annotation: 'CW',
			announcements: 'Announcements',
			antennas: 'Antennas',
			attachFile: 'Attach',
			close: 'Close',
			createAccount: 'Create',
			dark: 'Dark',
			deck: 'Deck',
			default: 'Default',
			describeFile: 'Describe',
			directMessage_short: 'Chat',
			emoji: 'Emoji',
			existingAccount: 'Existing',
			explore: 'Explore',
			fileAttachedOnly: 'Files',
			filter: 'Filter',
			followersCount: 'Followers',
			followingCount: 'Following',
			fromDrive: 'Drive',
			goBack: 'Go back',
			itsOff: 'Off',
			itsOn: 'On',
			light: 'Light',
			likeOnly: 'Like',
			likeOnlyForRemote: 'Like remote',
			lists: 'Lists',
			loading: 'Loading',
			login: 'Sign in',
			manageAccounts: 'Manage',
			manageAntennas: 'Manage antennas',
			manageLists: 'Manage lists',
			markAsSensitive: 'Sensitive',
			menu: 'Menu',
			nonSensitiveOnly: 'Non-sensitive',
			nonSensitiveOnlyForLocalLikeOnlyForRemote: 'Mixed',
			note: 'Note',
			nothing: 'Nothing',
			notifications: 'Notifications',
			offline: 'Offline',
			online: 'Online',
			options: 'Options',
			pakki: 'Pakki',
			pakkiStandalone: 'Pakki Standalone',
			poll: 'Poll',
			preview: 'Preview',
			pullDownToRefresh: 'Pull down to refresh',
			reactionAcceptance: 'Reactions',
			recipient: 'Recipient',
			refreshing: 'Refreshing',
			releaseToRefresh: 'Release to refresh',
			reload: 'Reload',
			remove: 'Remove',
			save: 'Save',
			search: 'Search',
			showRenotes: 'Renotes',
			showRepliesToOthersInTimeline: 'Replies',
			signup: 'Sign up',
			somethingHappened: 'Error',
			switchUi: 'Switch UI',
			timeline: 'Timeline',
			unmarkAsSensitive: 'Unsensitive',
			upload: 'Upload',
			useCw: 'CW',
			visibility: 'Visibility',
			withSensitive: 'With sensitive',
		},
	};
	setPakkiI18n(provider);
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
		act(() => {
			catSpan.click();
		});
		expect(onClick).toHaveBeenCalledOnce();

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

		const moveEv = new window.Event('touchmove', { bubbles: true });
		Object.defineProperty(moveEv, 'touches', { value: [{ clientX: 70, screenX: 70, screenY: 102 }] });
		act(() => swiperEl.dispatchEvent(moveEv));
		expect(getPakkiHorizontalSwipeActive()).toBe(true);

		const endEv = new window.Event('touchend', { bubbles: true });
		Object.defineProperty(endEv, 'changedTouches', { value: [{ screenX: 70, screenY: 102 }] });
		act(() => swiperEl.dispatchEvent(endEv));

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
});
