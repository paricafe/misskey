/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createMockDriveFile } from './drive-file-fixture.js';
import './setup-runtime-i18n.js';
import fs from 'node:fs';
import path from 'node:path';
import { act, lazy, useEffect } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { compile, themeProps, validateTheme } from '@@/js/theme.js';
import { getDomSelectionOffsets, serializeEditorDom } from '../src/composer/post-form-emoji-editor.js';
import { i18n } from '../src/runtime/i18n.js';
import * as haptics from '../src/core/pakki-haptics.js';
import * as settings from '../src/core/settings-context.js';
import { PAKKI_DARK_THEME, PAKKI_LIGHT_THEME, getPakkiBootThemeCache, getPakkiTheme } from '../src/core/pakki-palette.js';
import { getPakkiPopupOrigin } from '../src/overlays/popup-anchor.js';
import {
	clampPakkiDrawerOffset,
	resolvePakkiDrawerWidth,
	shouldOpenPakkiDrawerOnRelease,
} from '../src/shell/drawer-gesture.js';
import { h } from '../src/shell/h.js';
import { PAKKI_NAV_LONG_PRESS_MS, PAKKI_NAV_SLOT_HYSTERESIS_PX, resolveGapFreeSlotTarget } from '../src/shell/use-pakki-nav-drag.js';
import { PakkiApp } from '../src/shell/PakkiApp.js';
import { useOptionalPakkiShownRoute } from '../src/core/host-context.js';
import { registerPakkiReactRoute } from '../src/core/route-registry.js';
import { isPakkiRouteReadySync, lazyNamedExport } from '../src/pages/shared/lazy-route.js';
import { PakkiPageHeader } from '../src/ui/PakkiPageHeader.js';
import { holdOverlayHistory } from '../src/runtime/overlay-history.js';
import { bindShellScrollElement, commitRouteScroll, getCurrentFullPath, initRouter, navigateTo } from '../src/runtime/router.js';
import {
	canPublishQuickNote,
	classifyViewport,
	filterCommandItems,
	isPakkiPeerRoute,
	isRouteActive,
	isTimelinePath,
	isValidPollDraft,
	resolveSearchTarget,
	shouldHideMobileFab,
	shouldUseWideLayout,
} from '../src/shell/layout-rules.js';
import type { Root } from 'react-dom/client';
import type { PakkiBridge, PakkiBridgeActions, PakkiCommandItem, PakkiSnapshot } from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: true,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			username: 'alice',
			name: 'Alice',
			avatarUrl: 'https://example.com/avatar.png',
			followingCount: 15,
			followersCount: 88,
			chatAvailable: true,
			hasUnreadNotification: true,
			unreadNotificationsCount: 3,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		maxNoteTextLength: 1000,
		timelineSrc: 'home',
		timelineTabs: [
			{ key: 'home', label: i18n.ts._timelines.home, icon: 'ti ti-home' },
			{ key: 'local', label: i18n.ts._timelines.local, icon: 'ti ti-planet' },
			{ key: 'global', label: i18n.ts._timelines.global, icon: 'ti ti-whirl' },
		],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		pinnedChannelIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [
			{ id: 'timeline', label: i18n.ts.timeline, icon: 'ti ti-home', to: '/', exact: true },
			{ id: 'explore', label: i18n.ts.explore, icon: 'ti ti-hash', to: '/explore' },
			{
				id: 'notifications',
				label: i18n.ts.notifications,
				icon: 'ti ti-bell',
				to: '/my/notifications',
				indicated: true,
			},
			{ id: 'settings', label: i18n.ts.settings, icon: 'ti ti-settings', to: '/settings' },
		],
		navSecondary: [
			{ id: 'lists', label: i18n.ts.lists, icon: 'ti ti-list', to: '/my/lists', group: 'feeds' },
			{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about', group: 'more' },
		],
		navMobileDrawer: [
			{ id: 'announcements', label: i18n.ts.announcements, icon: 'ti ti-speakerphone', to: '/announcements' },
			{ id: 'profile', label: i18n.ts.profile, icon: 'ti ti-user', to: '/@alice' },
			{ id: 'settings', label: i18n.ts.settings, icon: 'ti ti-settings', to: '/settings' },
			{ id: 'lists', label: i18n.ts.lists, icon: 'ti ti-list', to: '/my/lists' },
		],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function createMockBridge(initial: PakkiSnapshot): {
	bridge: PakkiBridge;
	actions: PakkiBridgeActions;
	updateSnapshot: (next: Partial<PakkiSnapshot>) => void;
} {
	let current = initial;
	const listeners = new Set<() => void>();

	const actions: PakkiBridgeActions = {
		navigate: vi.fn(),
		goBack: vi.fn(),
		openCompose: vi.fn().mockResolvedValue(undefined),
		publishQuickNote: vi.fn().mockResolvedValue(true),
		uploadFiles: vi.fn().mockResolvedValue([]),
		pickDriveFiles: vi.fn().mockResolvedValue([]),
		toggleFileSensitive: vi.fn().mockResolvedValue(true),
		editFileCaption: vi.fn().mockResolvedValue('updated alt'),
		pickEmoji: vi.fn((_anchor, onChosen) => onChosen(':blobcat:')),
		pickUser: vi.fn().mockResolvedValue({
			id: 'u-bob',
			username: 'bob',
			host: null,
			name: 'Bob',
			avatarUrl: 'https://example.com/bob.png',
		}),
		switchUi: vi.fn(),
		toggleDarkMode: vi.fn().mockResolvedValue(undefined),
		setPakkiContrast: vi.fn(),
		setTimelineSrc: vi.fn(),
		setTimelineTabOrder: vi.fn(),
		triggerHaptic: vi.fn(),
		toggleTimelineFilter: vi.fn(),
		reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn().mockResolvedValue({
			lists: [{ id: 'l1', name: 'Artists' }],
			antennas: [{ id: 'a1', name: 'Rust News' }],
			channels: [{ id: 'c1', name: 'Synthwave' }],
		}),
		togglePinnedList: vi.fn().mockResolvedValue(undefined),
		togglePinnedAntenna: vi.fn().mockResolvedValue(undefined),
		togglePinnedChannel: vi.fn().mockResolvedValue(undefined),
		openListsMenu: vi.fn().mockResolvedValue(undefined),
		openAntennasMenu: vi.fn().mockResolvedValue(undefined),
		loadStoredAccounts: vi.fn().mockResolvedValue([
			{
				id: 'u-alice',
				host: 'example.com',
				username: 'alice',
				name: 'Alice',
				avatarUrl: 'https://example.com/avatar.png',
				isCurrent: true,
				needsSignin: false,
			},
			{
				id: 'u-alt',
				host: 'example.com',
				username: 'alice_alt',
				name: 'Alice Alt',
				avatarUrl: 'https://example.com/alt.png',
				isCurrent: false,
				needsSignin: false,
			},
		]),
		switchStoredAccount: vi.fn().mockResolvedValue(undefined),
		addExistingAccount: vi.fn().mockResolvedValue(undefined),
		createAdditionalAccount: vi.fn().mockResolvedValue(undefined),
		openInstanceMenu: vi.fn(),
		clearCache: vi.fn().mockResolvedValue(undefined),
		openSignin: vi.fn().mockResolvedValue(undefined),
		openSignup: vi.fn().mockResolvedValue(undefined),
		loadTrends: vi.fn().mockResolvedValue([
			{ tag: 'misskey', chart: [1, 3, 2, 5], usersCount: 12 },
		]),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderDrawerNav: vi.fn(),
		moveNavToMore: vi.fn(),
	};

	const bridge: PakkiBridge = {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		getSnapshot: () => current,
		actions,
		dispose: vi.fn(),
	};

	return {
		bridge,
		actions,
		updateSnapshot: (patch) => {
			current = { ...current, ...patch };
			for (const listener of listeners) {
				listener();
			}
		},
	};
}

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

afterEach(async () => {
	if (mountedRoot) {
		await act(async () => {
			mountedRoot?.unmount();
		});
		mountedRoot = null;
	}
	mountedContainer?.remove();
	mountedContainer = null;
	vi.restoreAllMocks();
});

function quickInputOf(container: HTMLElement): HTMLDivElement {
	return container.querySelector<HTMLDivElement>('[data-pakki-quick-composer-input="true"]')!;
}

function enterQuickText(input: HTMLElement, text: string, start = text.length, end = start) {
	input.focus();
	input.textContent = text;
	const range = window.document.createRange();
	range.setStart(input.firstChild!, start);
	range.setEnd(input.firstChild!, end);
	const selection = window.getSelection()!;
	selection.removeAllRanges();
	selection.addRange(range);
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mountPakkiApp(snapshot: PakkiSnapshot, opts?: { deferRouteScroll?: boolean; onShownRouteCommit?: (fullPath: string) => void; renderGlobalChrome?: () => ReactNode }) {
	const mock = createMockBridge(snapshot);
	let latestScrollContainer: HTMLElement | null = null;
	const container = window.document.createElement('div');
	window.document.body.appendChild(container);
	mountedContainer = container;
	const root = createRoot(container);
	mountedRoot = root;

	await act(async () => {
		root.render(h(PakkiApp, {
			bridge: mock.bridge,
			onScrollContainerReady: (el) => {
				latestScrollContainer = el;
				if (opts?.deferRouteScroll) {
					bindShellScrollElement(el, { deferRouteScroll: true });
				}
			},
			onShownRouteCommit: opts?.onShownRouteCommit ?? (opts?.deferRouteScroll ? commitRouteScroll : undefined),
			renderGlobalChrome: opts?.renderGlobalChrome,
		}));
	});

	return {
		...mock,
		container,
		getScrollContainer: () => latestScrollContainer,
	};
}

describe('layout-rules', () => {
	test('classifies timeline paths, wide routes, viewports, and active routes', () => {
		expect(isTimelinePath('/')).toBe(true);
		expect(isTimelinePath('/timeline?foo=1')).toBe(true);
		expect(isTimelinePath('/explore')).toBe(false);

		expect(shouldUseWideLayout('/', false, false)).toBe(false);
		expect(shouldUseWideLayout('/settings/profile', false, false)).toBe(false);
		expect(shouldUseWideLayout('/my/drive', false, false)).toBe(false);
		expect(shouldUseWideLayout('/admin/users', false, false)).toBe(true);
		expect(shouldUseWideLayout('/chat', false, false)).toBe(false);
		expect(shouldUseWideLayout('/chat/room/1', false, false)).toBe(false);
		expect(shouldUseWideLayout('/@alice', true, false)).toBe(true);
		expect(shouldUseWideLayout('/@alice', false, true)).toBe(true);

		expect(classifyViewport(1440, false)).toBe('desktop');
		expect(classifyViewport(900, false)).toBe('compact');
		expect(classifyViewport(640, false)).toBe('mobile');
		expect(classifyViewport(1440, true)).toBe('mobile');

		expect(isRouteActive('/settings/profile?x=1', '/settings')).toBe(true);
		expect(isRouteActive('/explore', '/', true)).toBe(false);
		expect(isRouteActive('/', '/', true)).toBe(true);
	});

	test('resolves search targets and ranks command palette items', () => {
		expect(resolveSearchTarget('@syuilo@misskey.io')).toEqual({ kind: 'route', path: '/@syuilo@misskey.io' });
		expect(resolveSearchTarget('#misskey')).toEqual({ kind: 'route', path: '/tags/misskey' });
		expect(resolveSearchTarget('hello world')).toEqual({ kind: 'route', path: '/search?q=hello%20world' });

		const items: PakkiCommandItem[] = [
			{ id: '1', label: 'Settings', icon: 'ti ti-settings', keywords: ['preferences'], group: 'navigation', run: vi.fn() },
			{ id: '2', label: 'Explore', icon: 'ti ti-hash', keywords: ['trends'], group: 'navigation', run: vi.fn() },
		];
		expect(filterCommandItems(items, 'set').map((i) => i.id)).toEqual(['1']);
		expect(filterCommandItems(items, 'trnd').map((i) => i.id)).toEqual(['2']);
		expect(filterCommandItems(items, '').map((i) => i.id)).toEqual(['1', '2']);
	});
});

describe('PakkiApp React 19 shell', () => {
	test.each(['mouse', 'touch'])('uses the first %s press only to dismiss a reading selection', async pointerType => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'desktop' }));
		const link = container.querySelector<HTMLButtonElement>('[data-pakki-nav-id="settings"]')!;
		const text = container.appendChild(window.document.createElement('span'));
		text.textContent = 'selected text';
		const selection = window.getSelection()!;
		selection.selectAllChildren(text);
		const press = () => act(() => {
			dispatchPointerEvent(link, 'pointerdown', { pointerType });
			dispatchPointerEvent(link, 'pointerup', { pointerType });
			link.click();
		});
		press();
		expect(selection.isCollapsed).toBe(true);
		expect(actions.navigate).not.toHaveBeenCalled();
		press();
		expect(actions.navigate).toHaveBeenCalledExactlyOnceWith('/settings', { mode: 'push' });
	});

	test('reserves only the outer WebKit edges on home for Pakki gestures', async () => {
		vi.spyOn(window.CSS, 'supports').mockReturnValue(true);
		const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const start = (x: number) => dispatchStageTouch(container, 'touchstart', x);
		expect(start(4)).toBe(true);
		expect(start(window.innerWidth - 4)).toBe(true);
		expect(start(145)).toBe(false);
		await act(async () => updateSnapshot({ isTimelineRoute: false, fullPath: '/explore' }));
		expect(start(4)).toBe(false);
	});

	test('keeps the stage still when a note menu claims a pending left-edge touch', async () => {
		const { container } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const stage = container.querySelector<HTMLElement>('[data-pakki-stage]')!;
		const drawer = container.querySelector('[data-pakki-drawer]')!;
		dispatchStageTouch(container, 'touchstart', 15);
		const menu = container.appendChild(window.document.createElement('div'));
		menu.dataset.pakkiNoteActionDrawerRoot = 'true';
		dispatchStageTouch(container, 'touchmove', 122);
		expect(stage.dataset.pakkiStageDragging).toBe('false');
		expect(drawer.hasAttribute('inert')).toBe(true);
		dispatchStageTouch(container, 'touchend', 122);
		expect(drawer.getAttribute('data-pakki-drawer-open')).toBe('false');
		menu.remove();
		dispatchStageTouch(container, 'touchstart', 15);
		dispatchStageTouch(container, 'touchmove', 23);
		expect(stage.dataset.pakkiStageDragging).toBe('false');
		dispatchStageTouch(container, 'touchmove', 152);
		expect(stage.dataset.pakkiStageDragging).toBe('true');
		expect(drawer.hasAttribute('inert')).toBe(true);
		dispatchStageTouch(container, 'touchend', 152);
		expect(drawer.getAttribute('data-pakki-drawer-open')).toBe('true');
		expect(drawer.hasAttribute('inert')).toBe(false);
		expect(container.querySelector('main')!.hasAttribute('inert')).toBe(true);
	});

	test('ends an edge drag after clearing a selection while still suppressing the click', async () => {
		const { container } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const stage = container.querySelector<HTMLElement>('[data-pakki-stage]')!;
		const text = container.appendChild(window.document.createElement('span'));
		text.textContent = 'selected text';
		window.getSelection()!.selectAllChildren(text);
		const clicked = vi.fn();
		stage.addEventListener('click', clicked);
		dispatchPointerEvent(stage, 'pointerdown', { pointerType: 'touch' });
		dispatchStageTouch(container, 'touchstart', 15);
		dispatchStageTouch(container, 'touchmove', 145);
		dispatchPointerEvent(stage, 'pointerup', { pointerType: 'touch' });
		expect(dispatchStageTouch(container, 'touchend', 145)).toBe(true);
		stage.click();
		expect(clicked).not.toHaveBeenCalled();
		expect(stage.dataset.pakkiStageDragging).toBe('false');
		expect(container.querySelector('[data-pakki-drawer-open="true"]')).not.toBeNull();
	});

	test('keeps shortcuts and focus out of the timeline behind the mobile drawer', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const trigger = container.querySelector<HTMLButtonElement>('[data-pakki-drawer-trigger]')!;
		const key = (key: string) => act(() => {
			window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		});
		act(() => trigger.click());
		const drawer = container.querySelector('[data-pakki-drawer]')!;
		expect(window.document.activeElement).toBe(drawer);
		key('n');
		key('/');
		expect(actions.openCompose).not.toHaveBeenCalled();
		expect(drawer.hasAttribute('inert')).toBe(false);
		key('Escape');
		expect(drawer.hasAttribute('inert')).toBe(true);
		expect(window.document.activeElement).toBe(trigger);
		key('n');
		expect(actions.openCompose).toHaveBeenCalledOnce();
	});

	test('keeps quick jump focus, selection and shortcuts inside the dialog', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'compact' }));
		const send = (key: string, options: KeyboardEventInit = {}) => act(() => {
			window.document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options }));
		});
		const trigger = container.querySelector<HTMLButtonElement>('[data-pakki-topbar] button:has(.ti-search)')!;
		trigger.focus();
		act(() => trigger.click());
		const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
		const list = container.querySelector<HTMLElement>('[role="listbox"]')!;
		const stage = container.querySelector('[data-pakki-stage]')!;
		expect(stage.hasAttribute('inert')).toBe(true);
		expect(window.document.activeElement).toBe(input);
		Object.defineProperty(list, 'clientHeight', { value: 70 });
		Object.defineProperties(list.children[1], { offsetTop: { value: 55 }, offsetHeight: { value: 35 } });
		send('ArrowDown');
		expect(list.scrollTop).toBe(20);
		expect(input.getAttribute('aria-activedescendant')).toBe(list.children[1].id);
		send('Tab', { shiftKey: true });
		expect(input.closest('[role="dialog"]')?.contains(window.document.activeElement)).toBe(true);
		send('n');
		expect(actions.openCompose).not.toHaveBeenCalled();
		send('Tab');
		expect(window.document.activeElement).toBe(input);
		send('Escape');
		expect(stage.hasAttribute('inert')).toBe(false);
		expect(window.document.activeElement).toBe(trigger);
	});

	test('keeps the outgoing page inert while loading and ignores a late route after a second navigation', async () => {
		const chunk = Promise.withResolvers<{ default: () => string }>();
		const slow = lazy(() => chunk.promise);
		const dispose = registerPakkiReactRoute({
			id: 'transition',
			match: path => path.startsWith('/transition/') ? { path } : null,
			render: ({ path }) => path === '/transition/slow' ? h(slow) : h('button', null, path),
		});
		try {
			const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot({
				fullPath: '/transition/first', isTimelineRoute: false,
			}));
			const slot = container.querySelector('[data-pakki-react-route="transition"]')!;
			const original = slot.firstElementChild;
			await act(async () => updateSnapshot({ fullPath: '/transition/slow' }));
			expect(slot.firstElementChild).toBe(original);
			expect(slot.hasAttribute('inert')).toBe(true);
			expect(slot.querySelector('[data-pakki-route-loading]')).toBeNull();
			await act(async () => updateSnapshot({ fullPath: '/transition/last' }));
			await act(async () => chunk.resolve({ default: () => 'too late' }));
			expect(slot.textContent).toBe('/transition/last');
			expect(slot.hasAttribute('inert')).toBe(false);
		} finally {
			act(() => dispose());
		}
	});

	test('preserves shell main and banners DOM node identity across route and wide-layout transitions', async () => {
		const { container, getScrollContainer, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const initialMain = getScrollContainer();
		const initialBanners = container.querySelector('#pakki-banners-slot');
		expect(initialMain).toBeInstanceOf(HTMLElement);
		expect(initialMain?.tagName).toBe('MAIN');
		expect(initialBanners).toBeInstanceOf(HTMLDivElement);
		expect(container.querySelector('#pakki-page-slot')).toBeNull();
		expect(container.querySelector('#pakki-widgets-slot')).toBeNull();
		expect(container.textContent).toContain('#misskey');

		await act(async () => {
			updateSnapshot({
				fullPath: '/settings/profile',
				isTimelineRoute: false,
			});
		});

		expect(getScrollContainer()).toBe(initialMain);
		expect(container.querySelector('#pakki-banners-slot')).toBe(initialBanners);
		expect(container.querySelector('[role="tablist"]')).toBeNull();
	});

	test('keeps search in the timeline bar on compact and wide desktop while moving it to the mobile dock center', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const hasTopSearch = () => Boolean(container.querySelector('[data-pakki-topbar] .ti-search'));
		expect(hasTopSearch()).toBe(false);
		await act(async () => updateSnapshot({ pageNeedWideArea: true }));
		expect(hasTopSearch()).toBe(true);
		await act(async () => updateSnapshot({ pageNeedWideArea: false, viewport: 'compact' }));
		expect(hasTopSearch()).toBe(true);
		await act(async () => updateSnapshot({ viewport: 'mobile' }));
		expect(hasTopSearch()).toBe(false);
		const dockButtons = container.querySelectorAll<HTMLButtonElement>('[data-pakki-mobile-dock="true"] button');
		expect(dockButtons).toHaveLength(5);
		expect(dockButtons[2]?.getAttribute('aria-label')).toBe(i18n.ts.search);
		await act(async () => { dockButtons[2]?.click(); });
		expect(actions.navigate).toHaveBeenCalledWith('/search', { mode: 'peer' });
		await act(async () => updateSnapshot({ viewport: 'desktop' }));
		expect(hasTopSearch()).toBe(false);
	});

	test('remounts PakkiTopBar cleanly across timeline route toggles and switches desktop/mobile viewport with 4-tab dock', async () => {
		const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const shellEl = container.querySelector('[data-pakki-viewport]');
		expect(shellEl?.getAttribute('data-pakki-viewport')).toBe('desktop');
		expect(window.document.body.dataset.pakkiViewport).toBe('desktop');
		expect(container.querySelector('[role="tablist"]')).not.toBeNull();

		await act(async () => {
			updateSnapshot({
				fullPath: '/explore',
				isTimelineRoute: false,
			});
		});
		expect(container.querySelector('[role="tablist"]')).toBeNull();

		await act(async () => {
			updateSnapshot({
				fullPath: '/',
				isTimelineRoute: true,
			});
		});
		expect(container.querySelector('[role="tablist"]')).not.toBeNull();

		await act(async () => {
			updateSnapshot({
				viewport: 'mobile',
			});
		});
		expect(shellEl?.getAttribute('data-pakki-viewport')).toBe('mobile');
		expect(window.document.body.dataset.pakkiViewport).toBe('mobile');
		expect(window.document.body.dataset.pakkiTimelineManaged).toBe('true');
		expect(container.querySelector('[data-pakki-quick-composer-input="true"]')).toBeNull();
		expect(container.querySelector('button[data-testid="open-post-form"]')).not.toBeNull();
		expect(container.querySelectorAll('[data-pakki-mobile-dock="true"] button')).toHaveLength(5);
		expect(container.querySelector('[data-pakki-mobile-dock="true"] .ti-menu-2')).toBeNull();
		expect(container.querySelector('[data-pakki-mobile-topbar="true"] button[data-pakki-drawer-trigger="true"]')).not.toBeNull();
	});

	test.each(['desktop', 'compact', 'mobile'] as const)('opens the full editor from the clicked %s compose button', async (viewport) => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport }));
		const button = container.querySelector<HTMLButtonElement>('button[data-testid="open-post-form"]')!;
		expect(button).toBeInstanceOf(HTMLButtonElement);
		await act(async () => {
			(button.firstElementChild ?? button).dispatchEvent(new MouseEvent('click', { bubbles: true }));
		});

		expect(actions.openCompose).toHaveBeenCalledOnce();
		const options = vi.mocked(actions.openCompose).mock.calls[0]![0];
		expect(options?.composeButton).toBe(button);
		expect(options?.quickCompose).toBeUndefined();
	});

	test.each(['desktop', 'compact', 'mobile'] as const)('omits lists and antennas shortcuts from the %s timeline filter menu', async viewport => {
		const { container } = await mountPakkiApp(makeSnapshot({ viewport, animation: false }));
		const trigger = container.querySelector<HTMLButtonElement>('[data-pakki-timeline-filter-trigger]')!;
		await act(async () => { trigger.click(); });
		const itemLabels = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-pakki-timeline-filter-menu] button'))
			.map(button => button.textContent);
		expect(itemLabels).not.toContain(i18n.ts.lists);
		expect(itemLabels).not.toContain(i18n.ts.antennas);
		expect(itemLabels).toContain(i18n.ts.reload);
	});

	test('dispatches navigation, timeline tabs, unified filter menu, and progressive composer submission without widgets or more menu', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot());

		expect(container.querySelectorAll('aside nav > button').length).toBeLessThanOrEqual(5);
		expect(container.querySelector(`button[aria-label="${i18n.ts.more}"]`)).toBeNull();
		expect(container.querySelector(`button[aria-label="${i18n.ts.widgets}"]`)).toBeNull();

		const exploreBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.explore}"]`);
		expect(exploreBtn).not.toBeNull();
		await act(async () => {
			exploreBtn?.click();
		});
		expect(actions.navigate).toHaveBeenCalledWith('/explore', { mode: 'peer' });

		const localTab = Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="tab"]'))
			.find((btn) => btn.textContent?.includes(i18n.ts._timelines.local));
		expect(localTab).not.toBeNull();
		await act(async () => {
			localTab?.click();
		});
		expect(actions.setTimelineSrc).toHaveBeenCalledWith('local');

		const filterBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.filter}"]`);
		await act(async () => {
			filterBtn?.click();
		});
		const renotesToggle = Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="menuitemcheckbox"]'))
			.find((btn) => btn.textContent?.includes(i18n.ts.showRenotes));
		await act(async () => {
			renotesToggle?.click();
		});
		expect(actions.toggleTimelineFilter).toHaveBeenCalledWith('withRenotes');
		expect(Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'))
			.find((btn) => btn.textContent?.includes(i18n.ts.lists))).toBeUndefined();
		expect(Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'))
			.find((btn) => btn.textContent?.includes(i18n.ts.antennas))).toBeUndefined();
		expect(Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'))
			.find((btn) => btn.textContent?.includes(i18n.ts.channel))).toBeUndefined();
		await act(async () => {
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});

		const composerSection = container.querySelector('[data-pakki-composer-expanded]');
		expect(composerSection?.getAttribute('data-pakki-composer-expanded')).toBe('false');
		expect(composerSection?.querySelectorAll('select').length).toBe(0);
		expect(composerSection?.querySelectorAll('button').length).toBe(0);

		const input = quickInputOf(container);
		expect(input.getAttribute('role')).toBe('textbox');
		expect(input.getAttribute('aria-label')).toBe(i18n.ts.note);
		await act(async () => { input.focus(); });
		expect(composerSection?.getAttribute('data-pakki-composer-expanded')).toBe('true');

		const submitBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-quick-submit="true"]');
		expect(submitBtn?.disabled).toBe(true);

		await act(async () => { enterQuickText(input, 'Hello from Pakki'); });

		expect(submitBtn?.disabled).toBe(false);
		await act(async () => {
			submitBtn?.click();
		});
		expect(actions.publishQuickNote).toHaveBeenCalledWith({
			text: 'Hello from Pakki',
			cw: null,
			visibility: 'public',
			localOnly: false,
		});
		const nextInput = quickInputOf(container);
		expect(nextInput.textContent).toBe('');
		expect(composerSection?.getAttribute('data-pakki-composer-expanded')).toBe('false');

		await act(async () => {
			nextInput.focus();
			nextInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
		});
		expect(nextInput.textContent).toBe('');
		expect(composerSection?.getAttribute('data-pakki-composer-expanded')).toBe('true');
		const expandBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts._pakki.openFullComposer}"]`);
		expect(expandBtn).not.toBeNull();
		await act(async () => { expandBtn?.click(); });
		expect(actions.openCompose).toHaveBeenCalledWith({
			quickCompose: expect.objectContaining({
				anchor: composerSection,
				draft: expect.objectContaining({ text: '', cw: null, visibility: 'public', localOnly: false }),
				selection: { start: 0, end: 0 },
			}),
		});
	});

	test('keeps edits and selection on return, protects scheduled notes and only clears after a confirmed post', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot());
		const input = quickInputOf(container);
		const expand = () => container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts._pakki.openFullComposer}"]`)!;
		const submit = () => container.querySelector<HTMLButtonElement>('button[data-pakki-quick-submit]');
		await act(async () => { enterQuickText(input, 'draft', 2, 4); });
		vi.mocked(actions.publishQuickNote).mockResolvedValueOnce(false);
		await act(async () => { submit()?.click(); });
		expect(input.textContent).toBe('draft');
		const closed = Promise.withResolvers<void>();
		vi.mocked(actions.openCompose).mockReturnValueOnce(closed.promise);
		await act(async () => { expand().click(); });
		const handoff = vi.mocked(actions.openCompose).mock.calls[0]![0]!.quickCompose!;
		expect(handoff.selection).toEqual({ start: 2, end: 4 });
		expect(handoff.draft.text).toBe('draft');
		const scheduledAt = Date.now() + 60000;
		await act(async () => {
			handoff.onReturn({ ...handoff.draft, text: 'edited draft', scheduledAt }, { start: 4, end: 6 });
			closed.resolve();
		});
		expect(input.textContent).toBe('edited draft');
		expect(getDomSelectionOffsets(input, window.getSelection())).toEqual({ start: 4, end: 6 });
		expect(submit()).toBeNull();
		vi.mocked(actions.openCompose).mockImplementationOnce(async (opts) => {
			expect(opts?.quickCompose?.draft.scheduledAt).toBe(scheduledAt);
			opts?.quickCompose?.onPosted();
		});
		await act(async () => { expand().click(); });
		expect(quickInputOf(container).textContent).toBe('');
		expect(actions.publishQuickNote).toHaveBeenCalledTimes(1);
	});

	test('opens MFM suggestions on the first dollar sign in the timeline composer', async () => {
		const { container } = await mountPakkiApp(makeSnapshot());
		const input = quickInputOf(container);
		await act(async () => { input.focus(); });
		await act(async () => { enterQuickText(input, '$'); });
		const options = () => Array.from(window.document.querySelectorAll<HTMLElement>('[data-pakki-autocomplete="mfmTag"] [role="option"]'));
		expect(options().some(option => option.textContent === 'spin')).toBe(true);
		await act(async () => { enterQuickText(input, '$sh'); });
		expect(options().map(option => option.textContent)).toEqual(['shake']);
		await act(async () => { options()[0]!.click(); });
		expect(serializeEditorDom(input)).toBe('$[shake ]');
		expect(window.getSelection()?.focusOffset).toBe('$[shake '.length);
		expect(container.querySelector('.ti-rocket, .ti-rocket-off')).toBeNull();
	});

	test('pastes MFM as source and uploads files from the same clipboard in the quick composer', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot());
		const input = quickInputOf(container);
		const file = new File(['photo'], 'photo.png', { type: 'image/png' });
		vi.mocked(actions.uploadFiles).mockResolvedValueOnce([createMockDriveFile({ id: 'pasted-file' })]);
		const paste = new Event('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(paste, 'clipboardData', {
			value: { files: [file], getData: (type: string) => type === 'text/plain' ? '$[spin 猫]' : '' },
		});
		await act(async () => { enterQuickText(input, 'A B', 2); });
		await act(async () => { input.dispatchEvent(paste); });
		expect(actions.uploadFiles).toHaveBeenCalledWith([file]);
		expect(input.textContent).toBe('A 猫B');
		await act(async () => {
			input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
		});
		expect(actions.publishQuickNote).toHaveBeenCalledWith(expect.objectContaining({
			text: 'A $[spin 猫]B', fileIds: ['pasted-file'],
		}));
	});

	test('hands off original MFM and caret offsets and submits the edited source from the compact composer', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'compact' }));
		const input = quickInputOf(container);
		const text = '✨ $[spin 猫] end';
		await act(async () => { enterQuickText(input, text); });
		expect(input.textContent).toBe('✨ 猫 end');
		expect(serializeEditorDom(input)).toBe(text);
		const closed = Promise.withResolvers<void>();
		vi.mocked(actions.openCompose).mockReturnValueOnce(closed.promise);
		await act(async () => {
			container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts._pakki.openFullComposer}"]`)!.click();
		});
		const handoff = vi.mocked(actions.openCompose).mock.calls[0]![0]!.quickCompose!;
		expect(handoff.selection).toEqual({ start: text.length, end: text.length });
		expect(handoff.draft.text).toBe(text);
		const next = 'updated 🐈 $[spin 小猫]';
		const caret = next.indexOf(']');
		await act(async () => {
			handoff.onReturn({ ...handoff.draft, text: next }, { start: caret, end: caret });
			closed.resolve();
		});
		expect(input.textContent).toBe(next);
		expect(getDomSelectionOffsets(input, window.getSelection())).toEqual({ start: caret, end: caret });
		await act(async () => {
			input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, isComposing: true }));
		});
		expect(actions.publishQuickNote).not.toHaveBeenCalled();
		await act(async () => {
			input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
		});
		expect(actions.publishQuickNote).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: next }));
	});

	test('supports push-right avatar drawer on desktop and mobile, UI switching, command palette, and visitor state', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const rootEl = container.querySelector('[data-pakki-drawer-open]');
		expect(rootEl?.getAttribute('data-pakki-drawer-open')).toBe('false');

		const accountBtn = container.querySelector<HTMLButtonElement>('aside button[data-pakki-drawer-trigger="true"]');
		expect(accountBtn).not.toBeNull();
		expect(accountBtn?.querySelector('.ti-chevron-right')).toBeNull();
		await act(async () => {
			accountBtn?.click();
		});
		expect(rootEl?.getAttribute('data-pakki-drawer-open')).toBe('true');
		const drawerEl = container.querySelector('[data-pakki-drawer="true"]');
		expect(drawerEl?.getAttribute('data-pakki-drawer-open')).toBe('true');
		expect(drawerEl?.querySelector('.ti-qrcode')).toBeNull();
		expect(drawerEl?.textContent).not.toContain(i18n.ts.realtimeMode);
		expect(drawerEl?.querySelector('.ti-bolt')).toBeNull();
		const deckBtn = Array.from(drawerEl?.querySelectorAll<HTMLButtonElement>('[role="group"] button') ?? [])
			.find((btn) => btn.textContent === i18n.ts.deck);
		expect(deckBtn).not.toBeNull();
		await act(async () => {
			deckBtn?.click();
		});
		expect(actions.switchUi).toHaveBeenCalledWith('deck');

		const dismissShield = container.querySelector<HTMLDivElement>('[data-pakki-stage-dismiss="true"]');
		expect(dismissShield).not.toBeNull();
		await act(async () => {
			dismissShield?.click();
		});
		expect(rootEl?.getAttribute('data-pakki-drawer-open')).toBe('false');

		await act(async () => {
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
		});
		const dialog = container.querySelector(`[role="dialog"][aria-label="${i18n.ts._pakki.quickJump}"]`);
		expect(dialog).not.toBeNull();
		const paletteInput = dialog?.querySelector<HTMLInputElement>('input[type="text"]');
		expect(paletteInput).not.toBeNull();

		const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		await act(async () => {
			inputSetter?.call(paletteInput, 'explore');
			paletteInput?.dispatchEvent(new Event('input', { bubbles: true }));
		});
		await act(async () => {
			paletteInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		});
		expect(actions.navigate).toHaveBeenCalledWith('/explore');

		await act(async () => {
			updateSnapshot({ user: null, isTimelineRoute: false });
		});
		expect(container.querySelector('[data-pakki-quick-composer-input="true"]')).toBeNull();
		const loginBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('aside nav ~ * button, aside button'))
			.find((btn) => btn.textContent === i18n.ts.login);
		await act(async () => {
			loginBtn?.click();
		});
		expect(actions.openSignin).toHaveBeenCalledOnce();

		await act(async () => {
			updateSnapshot({
				viewport: 'mobile',
				user: makeSnapshot().user,
				isTimelineRoute: true,
			});
		});
		const mobileAvatarBtn = container.querySelector<HTMLButtonElement>('[data-pakki-mobile-topbar="true"] button[data-pakki-drawer-trigger="true"]');
		await act(async () => {
			mobileAvatarBtn?.click();
		});
		expect(rootEl?.getAttribute('data-pakki-drawer-open')).toBe('true');
		expect(drawerEl?.textContent).toContain('88' + i18n.ts.followers);
		expect(drawerEl?.textContent).toContain('15');
		expect(drawerEl?.textContent).not.toContain(i18n.ts.followingCount);
		expect(drawerEl?.textContent).not.toContain(i18n.ts.followersCount);
		const notifMobileBtn = container.querySelector<HTMLButtonElement>(`[data-pakki-mobile-dock="true"] button[aria-label="${i18n.ts.notifications}"]`);
		expect(notifMobileBtn?.textContent).toBe('');
		expect(notifMobileBtn?.querySelectorAll('span')).toHaveLength(2);
	});

	test('navigates right-rail search submissions directly without lookup and shows announcements button on visitor mobile dock', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot());

		const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]');
		expect(searchInput).not.toBeNull();
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		await act(async () => {
			setter?.call(searchInput, 'misskey notes');
			searchInput?.dispatchEvent(new Event('input', { bubbles: true }));
		});
		const searchForm = searchInput?.closest('form');
		await act(async () => {
			searchForm?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		});
		expect(actions.navigate).toHaveBeenCalledWith('/search?q=misskey%20notes');

		await act(async () => {
			updateSnapshot({ viewport: 'mobile', user: null, isTimelineRoute: false });
		});
		const annBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.announcements}"]`);
		expect(annBtn).not.toBeNull();
		await act(async () => {
			annBtn?.click();
		});
		expect(actions.navigate).toHaveBeenCalledWith('/announcements', { mode: 'peer' });
	});

	test('defines all 62 themeProps in monochrome Pakki palettes without forbidden accent colors', () => {
		const forbidden = [
			'#86b300',
			'#b4e900',
			'#44a4c1',
			'#ff9156',
			'#229e82',
			'#ecb637',
			'#dd2e44',
			'#1d9bf0',
			'#00ba7c',
			'#f91880',
			'#ff002f',
			'#ff2a2a',
		];

		for (const theme of [PAKKI_LIGHT_THEME, PAKKI_DARK_THEME]) {
			expect(validateTheme(theme)).toBe(true);
			for (const prop of themeProps) {
				expect(theme.props[prop], `${theme.id} missing ${prop}`).toBeDefined();
			}
			const compiled = compile(theme);
			expect(Object.keys(compiled).length).toBe(themeProps.length);
			const serialized = JSON.stringify({ theme, compiled }).toLowerCase();
			for (const hex of forbidden) {
				expect(serialized).not.toContain(hex);
			}
		}
	});

	test('validates poll drafts, quick publish gate, and mobile FAB suppression routes', () => {
		expect(shouldHideMobileFab('/')).toBe(false);
		expect(shouldHideMobileFab('/explore')).toBe(false);
		expect(shouldHideMobileFab('/chat')).toBe(true);
		expect(shouldHideMobileFab('/chat/user/u2?foo=1')).toBe(true);
		expect(shouldHideMobileFab('/settings/preferences')).toBe(true);
		expect(shouldHideMobileFab('/admin/users')).toBe(true);

		expect(isValidPollDraft(null)).toBe(false);
		expect(isValidPollDraft({ choices: ['A', ''], multiple: false, expiredAfter: null, expiresAt: null })).toBe(false);
		expect(isValidPollDraft({ choices: ['A', 'A'], multiple: false, expiredAfter: null, expiresAt: null })).toBe(false);
		expect(isValidPollDraft({ choices: ['One', 'Two'], multiple: true, expiredAfter: 3600000, expiresAt: null })).toBe(true);

		expect(canPublishQuickNote({
			text: '',
			maxLength: 3000,
			filesCount: 0,
			poll: null,
			submitting: false,
			uploading: false,
		})).toBe(false);
		expect(canPublishQuickNote({
			text: '',
			maxLength: 3000,
			filesCount: 1,
			poll: null,
			submitting: false,
			uploading: false,
		})).toBe(true);
		expect(canPublishQuickNote({
			text: '',
			maxLength: 3000,
			filesCount: 0,
			poll: { choices: ['Yes', 'No'], multiple: false, expiredAfter: null, expiresAt: null },
			submitting: false,
			uploading: true,
		})).toBe(false);
	});

	test('supports full inline composer attachments, NSFW/ALT, polls, emoji, and reaction acceptance without mention or channel controls', async () => {
		const mockFile = createMockDriveFile({
			id: 'file-1',
			name: 'photo.png',
			type: 'image/png',
			url: 'https://example.com/photo.png',
			thumbnailUrl: 'https://example.com/photo.png',
			isSensitive: false,
			comment: null,
		});
		const { container, actions } = await mountPakkiApp(makeSnapshot());
		await act(async () => { quickInputOf(container).focus(); });
		const moreBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-composer-more="true"]');
		await act(async () => {
			moreBtn?.click();
		});
		expect(container.querySelector(`button[aria-label="${i18n.ts.mention}"]`)).toBeNull();
		expect(container.querySelector(`select[aria-label="${i18n.ts.channel}"]`)).toBeNull();
		vi.mocked(actions.pickDriveFiles).mockResolvedValueOnce([mockFile]);

		const attachBtns = container.querySelectorAll<HTMLButtonElement>(`button[aria-label="${i18n.ts.attachFile}"]`);
		expect(attachBtns).toHaveLength(1);
		expect(container.querySelector(`button[aria-label="${i18n.ts.attachFile} (${i18n.ts.fromDrive})"]`)).toBeNull();
		vi.useFakeTimers();
		try {
			await act(async () => { attachBtns[0]!.click(); });
			const choices = Array.from(window.document.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'));
			expect(choices.map(choice => choice.textContent)).toEqual([i18n.ts.upload, i18n.ts.fromDrive]);
			expect(attachBtns[0]!.isConnected).toBe(true);
			await act(async () => { choices[1]!.click(); });
			await act(async () => { await vi.advanceTimersByTimeAsync(350); });
		} finally {
			vi.useRealTimers();
		}
		expect(actions.pickDriveFiles).toHaveBeenCalledTimes(1);
		expect(container.querySelector('[data-pakki-attachments="true"]')).not.toBeNull();

		const nsfwBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.markAsSensitive}"]`);
		await act(async () => {
			nsfwBtn?.click();
		});
		expect(actions.toggleFileSensitive).toHaveBeenCalledWith('file-1', true);

		const altBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.describeFile}"]`);
		await act(async () => {
			altBtn?.click();
		});
		expect(actions.editFileCaption).toHaveBeenCalledWith('file-1', null);

		const pollBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.poll}"]`);
		await act(async () => {
			pollBtn?.click();
		});
		const pollInputs = container.querySelectorAll<HTMLInputElement>('[data-pakki-poll-editor="true"] input[type="text"]');
		expect(pollInputs.length).toBe(2);
		const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		await act(async () => {
			inputSetter?.call(pollInputs[0], 'Coffee');
			pollInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
			inputSetter?.call(pollInputs[1], 'Tea');
			pollInputs[1].dispatchEvent(new Event('input', { bubbles: true }));
		});

		const emojiBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.emoji}"]`);
		await act(async () => {
			emojiBtn?.click();
		});

		const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
		const reactionSelect = container.querySelector<HTMLSelectElement>(`select[aria-label="${i18n.ts.reactionAcceptance}"]`);
		if (reactionSelect) {
			await act(async () => {
				selectSetter?.call(reactionSelect, 'likeOnly');
				reactionSelect.dispatchEvent(new Event('change', { bubbles: true }));
			});
		}

		await act(async () => { moreBtn?.click(); });
		expect(moreBtn?.getAttribute('aria-expanded')).toBe('false');
		expect(container.querySelector(`select[aria-label="${i18n.ts.reactionAcceptance}"]`)).toBeNull();
		await act(async () => {
			container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts._pakki.openFullComposer}"]`)?.click();
		});
		expect(vi.mocked(actions.openCompose).mock.calls[0]?.[0]?.quickCompose?.draft).toMatchObject({
			text: ':blobcat:',
			files: [{ id: mockFile.id, isSensitive: true, comment: 'updated alt', size: mockFile.size }],
			poll: { choices: ['Coffee', 'Tea'], multiple: false },
			reactionAcceptance: 'likeOnly',
		});

		const submitBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-quick-submit="true"]');
		expect(submitBtn?.disabled).toBe(false);
		await act(async () => {
			submitBtn?.click();
		});

		expect(actions.publishQuickNote).toHaveBeenCalledWith({
			text: ':blobcat:',
			cw: null,
			visibility: 'public',
			localOnly: false,
			fileIds: ['file-1'],
			poll: {
				choices: ['Coffee', 'Tea'],
				multiple: false,
			},
			reactionAcceptance: 'likeOnly',
		});
	});

	test('keeps the add button beside the scrollable tabs and search and filter outside their group at every width', async () => {
		const { container, updateSnapshot, actions } = await mountPakkiApp(makeSnapshot({
			viewport: 'mobile',
			instanceIconUrl: '/instance-icon.png',
		}));
		const header = container.querySelector<HTMLElement>('[data-pakki-mobile-topbar]')!;
		expect(header.childElementCount).toBe(1);
		expect(header.querySelector('button[aria-label="Misskey"]')).toBeNull();
		expect(header.querySelectorAll('img')).toHaveLength(1);
		const tabs = header.querySelectorAll<HTMLButtonElement>('[role="tab"]');
		const add = header.querySelector<HTMLButtonElement>('[data-pakki-timeline-add]')!;
		expect(Array.from(header.querySelectorAll('button'))).toEqual([
			header.querySelector('[data-pakki-drawer-trigger]'),
			tabs[0], tabs[1], tabs[2], add,
			header.querySelector('[data-pakki-timeline-filter-trigger]'),
		]);
		expect(header.querySelector('[role="tablist"]')?.contains(add)).toBe(false);
		for (const [index, tab] of makeSnapshot().timelineTabs.entries()) {
			expect(tabs[index]?.querySelector('i[aria-hidden="true"]')?.classList.contains(tab.icon.split(' ')[1]!)).toBe(true);
			expect(tabs[index]?.textContent).toBe(tab.label);
		}
		const shell = container.querySelector<HTMLElement>('[data-pakki-shell]')!;
		const scroll = vi.spyOn(shell, 'scrollTo');
		tabs[0]!.click();
		expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
		await act(async () => { add.click(); });
		expect(actions.setTimelineSrc).not.toHaveBeenCalled();
		const menu = header.querySelector('[data-pakki-timeline-customizer="true"]');
		expect(menu).not.toBeNull();
		expect(header.querySelector('[role="tablist"]')?.parentElement?.contains(menu)).toBe(false);
		await act(async () => { add.click(); });
		for (const viewport of ['mobile', 'compact', 'desktop'] as const) {
			await act(async () => { updateSnapshot({ viewport }); });
			const bar = container.querySelector<HTMLElement>('[data-pakki-topbar]')!;
			const wrap = bar.querySelector('[role="tablist"]')!.parentElement!;
			const group = wrap.parentElement!;
			const filter = bar.querySelector('[data-pakki-timeline-filter-trigger]')!;
			const search = bar.querySelector(`[aria-label="${i18n.ts._pakki.quickJump}"]`);
			expect(wrap.nextElementSibling).toBe(bar.querySelector('[data-pakki-timeline-add]'));
			expect(group.nextElementSibling).toBe(filter.parentElement);
			if (viewport === 'compact') expect(search?.parentElement).toBe(filter.parentElement);
			else expect(search).toBeNull();
		}
		const desktopBrand = container.querySelector<HTMLButtonElement>('aside button[aria-label="Misskey"]')!;
		expect(desktopBrand.textContent).toBe('Misskey');
		expect(desktopBrand.querySelector('img')?.getAttribute('src')).toBe('/instance-icon.png');
		expect(container.querySelector('[role="tablist"] [data-pakki-timeline-add]')).toBeNull();
	});

	test('keeps the selected tab visible when only the space beside the add button shrinks', async () => {
		const listeners = new Map<Element, () => void>();
		vi.stubGlobal('ResizeObserver', class {
			constructor(private readonly notify: () => void) {}
			observe(el: Element) { listeners.set(el, this.notify); }
			unobserve(el: Element) { listeners.delete(el); }
			disconnect() { for (const [el, fn] of listeners) if (fn === this.notify) listeners.delete(el); }
		});
		try {
			const { container } = await mountPakkiApp(makeSnapshot({ viewport: 'compact', timelineSrc: 'global' }));
			const active = container.querySelector<HTMLElement>('[data-pakki-timeline-tab="global"]')!;
			const wrap = active.parentElement!.parentElement!;
			Object.defineProperties(active, { offsetLeft: { value: 240 }, offsetWidth: { value: 90 } });
			Object.defineProperty(wrap, 'clientWidth', { value: 280 });
			act(() => listeners.get(wrap)?.());
			expect(wrap.scrollLeft + wrap.clientWidth).toBeGreaterThanOrEqual(active.offsetLeft + active.offsetWidth);
			expect(wrap.parentElement?.scrollLeft).toBe(0);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	test('tracks the adjacent timeline and keeps the add control at the end without a global feed', async () => {
		const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot({
			viewport: 'mobile',
			timelineSrc: 'local',
		}));
		const list = container.querySelector<HTMLElement>('[data-pakki-mobile-topbar] [role="tablist"]')!;
		const tabs = list.querySelectorAll<HTMLElement>('[role="tab"]');
		const indicator = list.querySelector<HTMLElement>('div[aria-hidden="true"]')!;
		Object.defineProperty(tabs[1], 'offsetLeft', { value: 60 });
		Object.defineProperty(tabs[2], 'offsetLeft', { value: 160 });
		const pan = (detail: number) => list.dispatchEvent(new CustomEvent('pakki:timeline-pan', { bubbles: true, detail }));
		pan(0.5);
		expect(indicator.style.getPropertyValue('--pan-left')).toBe('110px');
		pan(0);
		expect(indicator.hasAttribute('data-panning')).toBe(false);
		await act(async () => { updateSnapshot({ timelineTabs: makeSnapshot().timelineTabs.slice(0, 2) }); });
		expect(list.parentElement?.nextElementSibling?.hasAttribute('data-pakki-timeline-add')).toBe(true);
	});

	test('renders the single-row mobile header and hides mobile FAB on chat and settings routes', async () => {
		const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot({
			viewport: 'mobile',
			fullPath: '/',
			isTimelineRoute: true,
		}));

		expect(container.querySelector('[data-pakki-mobile-topbar="true"]')).not.toBeNull();
		expect(container.querySelector('button[data-testid="open-post-form"]')).not.toBeNull();

		await act(async () => {
			updateSnapshot({ fullPath: '/chat/user/u2', isTimelineRoute: false });
		});
		expect(container.querySelector('button[data-testid="open-post-form"]')).toBeNull();

		await act(async () => {
			updateSnapshot({ fullPath: '/settings/preferences', isTimelineRoute: false });
		});
		expect(container.querySelector('button[data-testid="open-post-form"]')).toBeNull();
	});

	test('supports specified-visibility recipient management and hides federation toggle', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({
			defaultVisibility: 'specified',
			defaultLocalOnly: true,
		}));

		const input = quickInputOf(container);
		await act(async () => { input.focus(); });

		const addRecipientBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.recipient}: ${i18n.ts.add}"]`);
		expect(addRecipientBtn).not.toBeNull();
		await act(async () => {
			addRecipientBtn?.click();
			await Promise.resolve();
		});
		expect(container.textContent).toContain('@bob');
		expect(container.querySelector(`button[aria-label="${i18n.ts._visibility.disableFederation}"]`)).toBeNull();

		await act(async () => { enterQuickText(input, 'Direct note'); });
		const submitBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-quick-submit="true"]');
		await act(async () => {
			submitBtn?.click();
		});

		expect(actions.publishQuickNote).toHaveBeenCalledWith({
			text: 'Direct note',
			cw: null,
			visibility: 'specified',
			localOnly: false,
			visibleUserIds: ['u-bob'],
		});
	});

	test('opens the full editor without a button origin on "n" when the quick composer is absent', async () => {
		const { actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		await act(async () => {
			window.document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }));
		});
		expect(actions.openCompose).toHaveBeenCalledExactlyOnceWith();
	});

	test('focuses quick composer on capture-phase "n" hotkey and stops propagation before document listeners', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot());
		const docBubbleSpy = vi.fn();
		window.document.addEventListener('keydown', docBubbleSpy);

		try {
			await act(async () => {
				window.document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }));
			});
			const quickInput = quickInputOf(container);
			expect(window.document.activeElement).toBe(quickInput);
			expect(container.querySelector('[data-pakki-composer-expanded]')?.getAttribute('data-pakki-composer-expanded')).toBe('true');
			expect(actions.openCompose).not.toHaveBeenCalled();
			expect(docBubbleSpy).not.toHaveBeenCalled();
		} finally {
			window.document.removeEventListener('keydown', docBubbleSpy);
		}
	});

	test('supports top-bar + customizer to toggle lists and antennas on desktop and mobile', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const addBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-timeline-add="true"]');
		expect(addBtn).not.toBeNull();

		await act(async () => {
			addBtn?.click();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(actions.loadTimelineSources).toHaveBeenCalledTimes(1);
		const customizer = container.querySelector('[data-pakki-timeline-customizer="true"]');
		expect(customizer).not.toBeNull();

		const listItem = Array.from(customizer?.querySelectorAll<HTMLButtonElement>('button[role="menuitemcheckbox"]') ?? [])
			.find((btn) => btn.textContent?.includes('Artists'));
		expect(listItem?.getAttribute('aria-checked')).toBe('false');
		await act(async () => {
			listItem?.click();
		});
		expect(actions.togglePinnedList).toHaveBeenCalledWith('l1');

		const antennaItem = Array.from(customizer?.querySelectorAll<HTMLButtonElement>('button[role="menuitemcheckbox"]') ?? [])
			.find((btn) => btn.textContent?.includes('Rust News'));
		expect(antennaItem?.getAttribute('aria-checked')).toBe('false');
		await act(async () => {
			antennaItem?.click();
		});
		expect(actions.togglePinnedAntenna).toHaveBeenCalledWith('a1');

		const channelItem = Array.from(customizer?.querySelectorAll<HTMLButtonElement>('button[role="menuitemcheckbox"]') ?? [])
			.find((btn) => btn.textContent?.includes('Synthwave'));
		expect(channelItem?.getAttribute('aria-checked')).toBe('false');
		await act(async () => {
			channelItem?.click();
		});
		expect(actions.togglePinnedChannel).toHaveBeenCalledWith('c1');

		await act(async () => {
			updateSnapshot({
				pinnedListIds: ['l1'],
				pinnedAntennaIds: ['a1'],
				pinnedChannelIds: ['c1'],
				timelineTabs: [
					...makeSnapshot().timelineTabs,
					{ key: 'list:l1', label: 'Artists', icon: 'ti ti-list' },
					{ key: 'antenna:a1', label: 'Rust News', icon: 'ti ti-antenna' },
					{ key: 'channel:c1', label: 'Synthwave', icon: 'ti ti-device-tv' },
				],
			});
		});
		expect(container.querySelector('[role="tablist"]')?.textContent).toContain('Artists');
		expect(container.querySelector('[role="tablist"]')?.textContent).toContain('Rust News');
		expect(container.querySelector('[role="tablist"]')?.textContent).toContain('Synthwave');

		await act(async () => {
			updateSnapshot({ viewport: 'mobile' });
		});
		expect(container.querySelector('[data-pakki-mobile-topbar="true"] button[data-pakki-timeline-add="true"]')).not.toBeNull();

		await act(async () => {
			updateSnapshot({ user: null, isTimelineRoute: true });
		});
		expect(container.querySelector('button[data-pakki-timeline-add="true"]')).toBeNull();
	});

	test('dismisses top-bar + and filter menus cleanly on outside click without click-through onto underlying buttons', async () => {
		const { container } = await mountPakkiApp(makeSnapshot());
		const underlyingBtn = window.document.createElement('button');
		underlyingBtn.type = 'button';
		underlyingBtn.textContent = 'Underlying note link';
		const underlyingClick = vi.fn();
		const underlyingPointerDown = vi.fn();
		underlyingBtn.addEventListener('pointerdown', underlyingPointerDown);
		underlyingBtn.addEventListener('click', underlyingClick);
		container.appendChild(underlyingBtn);

		vi.useFakeTimers();
		try {
			const addBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-timeline-add="true"]')!;
			await act(async () => {
				addBtn.click();
				await Promise.resolve();
			});
			expect(container.querySelector('[data-pakki-timeline-customizer="true"]')).not.toBeNull();

			await act(async () => {
				underlyingBtn.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
				underlyingBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			});
			expect(container.querySelector('[data-pakki-timeline-customizer="true"]')).toBeNull();
			expect(underlyingPointerDown).not.toHaveBeenCalled();
			expect(underlyingClick).not.toHaveBeenCalled();

			act(() => {
				vi.advanceTimersByTime(20);
			});

			const filterBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-timeline-filter-trigger="true"]')!;
			await act(async () => {
				filterBtn.click();
				await Promise.resolve();
			});
			expect(container.querySelector('[data-pakki-timeline-filter-menu="true"]')).not.toBeNull();

			await act(async () => {
				underlyingBtn.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
				underlyingBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			});
			expect(container.querySelector('[data-pakki-timeline-filter-menu="true"]')).toBeNull();
			expect(underlyingPointerDown).not.toHaveBeenCalled();
			expect(underlyingClick).not.toHaveBeenCalled();

			act(() => {
				vi.advanceTimersByTime(20);
			});
			underlyingBtn.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
			underlyingBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			expect(underlyingPointerDown).toHaveBeenCalledTimes(1);
			expect(underlyingClick).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});
});

function dispatchStageTouch(container: HTMLElement, type: string, clientX: number): boolean {
	const point = { clientX, clientY: 240, identifier: 1 };
	const ev = new window.Event(type, { bubbles: true, cancelable: true });
	Object.assign(ev, { touches: type === 'touchend' ? [] : [point], changedTouches: [point] });
	act(() => { container.querySelector('[data-pakki-stage]')!.dispatchEvent(ev); });
	return ev.defaultPrevented;
}

function dispatchPointerEvent(
	target: EventTarget,
	type: string,
	init: { pointerId?: number; pointerType?: string; isPrimary?: boolean; button?: number; clientX?: number; clientY?: number } = {},
): void {
	const Ctor = (window.PointerEvent ?? window.MouseEvent) as typeof MouseEvent;
	const ev = new Ctor(type, {
		bubbles: true,
		cancelable: true,
		button: init.button ?? 0,
		clientX: init.clientX ?? 0,
		clientY: init.clientY ?? 0,
	}) as MouseEvent & { pointerId: number; pointerType: string };
	Object.defineProperty(ev, 'isPrimary', { value: init.isPrimary ?? true, configurable: true });
	Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1, configurable: true });
	Object.defineProperty(ev, 'pointerType', { value: init.pointerType ?? 'mouse', configurable: true });
	target.dispatchEvent(ev);
}

function mockRect(el: Element, top: number, bottom: number, left = 0, right = 200): void {
	vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
		top,
		bottom,
		height: bottom - top,
		left,
		right,
		width: right - left,
		x: left,
		y: top,
		toJSON: () => ({}),
	} as DOMRect);
}

describe('pakki nav customization', () => {
	test.each(['touch', 'mouse'])('reorders timeline tabs only on release after a %s hold and swallows the release click', async pointerType => {
		vi.useFakeTimers();
		try {
			const { container, actions } = await mountPakkiApp(makeSnapshot({
				viewport: pointerType === 'touch' ? 'mobile' : 'desktop',
				animation: false,
			}));
			const tabs = container.querySelectorAll<HTMLButtonElement>('[data-pakki-timeline-tab]');
			const [home, local, global] = [tabs[0]!, tabs[1]!, tabs[2]!];
			const list = home.parentElement!;
			mockRect(home, 10, 42, 52, 112);
			mockRect(local, 10, 42, 114, 184);
			mockRect(global, 10, 42, 186, 246);
			const scroll = vi.spyOn(container.querySelector<HTMLElement>('[data-pakki-shell]')!, 'scrollTo');
			dispatchPointerEvent(home, 'pointerdown', { pointerType, clientX: 82, clientY: 26 });
			expect(actions.triggerHaptic).not.toHaveBeenCalled();
			act(() => vi.advanceTimersByTime(390));
			expect(home.hasAttribute('data-grabbed')).toBe(true);
			dispatchPointerEvent(window, 'pointermove', { pointerType, clientX: 213, clientY: 26 });
			dispatchPointerEvent(window, 'pointermove', { pointerType, clientX: 216, clientY: 26 });
			expect(global.style.getPropertyValue('--sort-x')).toBe('-62px');
			expect(actions.setTimelineTabOrder).not.toHaveBeenCalled();
			dispatchPointerEvent(window, 'pointerup', { pointerType, clientX: 213, clientY: 26 });
			home.click();
			expect(actions.setTimelineTabOrder).toHaveBeenCalledExactlyOnceWith(['local', 'global', 'home']);
			expect(vi.mocked(actions.triggerHaptic!).mock.calls).toEqual(pointerType === 'touch' ? [['hold'], ['step']] : []);
			expect(actions.setTimelineSrc).not.toHaveBeenCalled();
			expect(scroll).not.toHaveBeenCalled();
			expect(list.hasAttribute('data-sorting')).toBe(false);
			expect(global.style.getPropertyValue('--sort-x')).toBe('');
			local.click();
			expect(actions.setTimelineSrc).toHaveBeenCalledWith('local');
		} finally {
			vi.useRealTimers();
		}
	});

	test.each(['escape', 'second touch'])('prevents the release click after canceling a held tab with %s', async method => {
		vi.useFakeTimers();
		try {
			const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
			const tabs = container.querySelectorAll<HTMLButtonElement>('[data-pakki-timeline-tab]');
			tabs.forEach((tab, i) => mockRect(tab, 10, 42, i * 62, i * 62 + 60));
			const local = tabs[1]!;
			dispatchPointerEvent(local, 'pointerdown', { pointerType: 'touch', clientX: 92 });
			act(() => vi.advanceTimersByTime(400));
			dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 20 });
			if (method === 'escape') {
				local.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
			} else {
				dispatchPointerEvent(tabs[2]!, 'pointerdown', { pointerType: 'touch', pointerId: 2, isPrimary: false });
			}
			expect(local.hasAttribute('data-grabbed')).toBe(false);
			dispatchPointerEvent(local, 'pointerup', { pointerType: 'touch', clientX: 20 });
			local.click();
			expect(actions.setTimelineTabOrder).not.toHaveBeenCalled();
			expect(actions.setTimelineSrc).not.toHaveBeenCalled();
			local.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
			local.click();
			expect(actions.setTimelineSrc).toHaveBeenCalledExactlyOnceWith('local');
		} finally {
			vi.useRealTimers();
		}
	});

	test('continues scrolling at the edge when the first animation frame predates the pointer move', async () => {
		vi.useFakeTimers();
		try {
			const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
			const tabs = container.querySelectorAll<HTMLButtonElement>('[data-pakki-timeline-tab]');
			tabs.forEach((tab, i) => mockRect(tab, 10, 42, i * 62, i * 62 + 60));
			const wrap = tabs[0]!.parentElement!.parentElement!;
			mockRect(wrap, 6, 46, 0, 124);
			let scrollLeft = 0;
			Object.defineProperties(wrap, {
				clientWidth: { value: 124 },
				scrollWidth: { value: 186 },
				scrollLeft: {
					get: () => scrollLeft,
					set: (x: number) => { scrollLeft = Math.min(62, Math.max(0, x)); },
				},
			});
			dispatchPointerEvent(tabs[1]!, 'pointerdown', { pointerType: 'touch', clientX: 92 });
			act(() => vi.advanceTimersByTime(400));
			const frames: FrameRequestCallback[] = [];
			const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback));
			dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 124 });
			const first = performance.now() - 2;
			for (let i = 0; i < 6; i++) frames.shift()?.(first + i * 16);
			raf.mockRestore();
			dispatchPointerEvent(window, 'pointerup', { pointerType: 'touch', clientX: 124 });
			expect(wrap.scrollLeft).toBeGreaterThan(20);
			expect(actions.setTimelineTabOrder).toHaveBeenCalledExactlyOnceWith(['home', 'global', 'local']);
		} finally {
			vi.useRealTimers();
		}
	});

	test('leaves normal scrolling alone and cancels a pending or interrupted sort', async () => {
		vi.useFakeTimers();
		try {
			const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
			const tabs = container.querySelectorAll<HTMLButtonElement>('[data-pakki-timeline-tab]');
			tabs.forEach((tab, i) => mockRect(tab, 10, 42, i * 62, i * 62 + 60));
			const local = tabs[1]!;
			const down = () => dispatchPointerEvent(local, 'pointerdown', { pointerType: 'touch', clientX: 92 });
			down();
			dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 128 });
			act(() => vi.advanceTimersByTime(400));
			expect(local.hasAttribute('data-grabbed')).toBe(false);
			down();
			act(() => vi.advanceTimersByTime(400));
			dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 20 });
			expect(local.hasAttribute('data-grabbed')).toBe(true);
			dispatchPointerEvent(window, 'pointercancel', { pointerType: 'touch' });
			expect(local.hasAttribute('data-grabbed')).toBe(false);
			expect(actions.setTimelineTabOrder).not.toHaveBeenCalled();
			down();
			dispatchPointerEvent(window, 'pointerup', { pointerType: 'touch', clientX: 92 });
			local.click();
			expect(actions.setTimelineSrc).toHaveBeenCalledExactlyOnceWith('local');
			local.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft', altKey: true, shiftKey: true }));
			expect(actions.setTimelineTabOrder).toHaveBeenCalledExactlyOnceWith(['local', 'home', 'global']);
		} finally {
			vi.useRealTimers();
		}
	});

	test('renders no +/-/grip icons and supports pointer drag across primary rail and desktop drawer', async () => {
		vi.useFakeTimers();
		try {
			const { container, actions } = await mountPakkiApp(makeSnapshot());
			const trigger = container.querySelector<HTMLButtonElement>('[data-pakki-drawer-trigger="true"]');
			expect(trigger).not.toBeNull();

			await act(async () => {
				trigger?.click();
			});

			expect(container.querySelector('[data-pakki-nav-add]')).toBeNull();
			expect(container.querySelector('[data-pakki-nav-remove]')).toBeNull();
			expect(container.querySelector('.ti-grip-vertical')).toBeNull();
			expect(container.querySelector('[draggable="true"]')).toBeNull();

			const navList = container.querySelector('[data-pakki-nav-list="true"]')!;
			const timelineBtn = container.querySelector('[data-pakki-nav-id="timeline"]')!;
			const exploreBtn = container.querySelector('[data-pakki-nav-id="explore"]')!;
			const settingsBtn = container.querySelector('[data-pakki-nav-id="settings"]')!;
			const listsBtn = container.querySelector('[data-pakki-drawer-nav-id="lists"]')!;
			const aboutBtn = container.querySelector('[data-pakki-drawer-nav-id="about"]')!;
			const drawerEl = container.querySelector('[data-pakki-drawer="true"]')!;
			const drawerList = container.querySelector('[data-pakki-drawer-list="true"]')!;

			mockRect(navList, 80, 420, 420, 620);
			mockRect(timelineBtn, 80, 120, 420, 620);
			mockRect(exploreBtn, 120, 160, 420, 620);
			mockRect(settingsBtn, 200, 240, 420, 620);
			mockRect(listsBtn, 140, 180, 12, 280);
			mockRect(aboutBtn, 182, 222, 12, 280);
			mockRect(drawerEl, 0, 720, 0, 300);
			mockRect(drawerList, 136, 226, 8, 284);

			await act(async () => {
				dispatchPointerEvent(settingsBtn, 'pointerdown', { pointerType: 'touch', clientX: 450, clientY: 220 });
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 470, clientY: 220 });
				vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 20);
				dispatchPointerEvent(window, 'pointerup', { pointerType: 'touch', clientX: 470, clientY: 220 });
			});
			expect(container.querySelector('[data-pakki-nav-ghost]')).toBeNull();
			expect(actions.reorderNavPrimary).not.toHaveBeenCalled();

			await act(async () => {
				dispatchPointerEvent(listsBtn, 'pointerdown', { pointerType: 'mouse', clientX: 60, clientY: 160 });
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'mouse', clientX: 60, clientY: 215 });
			});
			expect(container.querySelector('[data-pakki-nav-ghost="lists"]')).not.toBeNull();
			expect(container.querySelector('[data-pakki-drop-line]')).toBeNull();
			expect(aboutBtn.getAttribute('data-pakki-nav-shift-y')).toBe('-42');
			await act(async () => {
				dispatchPointerEvent(window, 'pointerup', { pointerType: 'mouse', clientX: 60, clientY: 215 });
			});
			expect(actions.reorderDrawerNav).toHaveBeenCalledWith('lists', 'about', 'after');

			await act(async () => {
				dispatchPointerEvent(listsBtn, 'pointerdown', { pointerType: 'mouse', clientX: 60, clientY: 160 });
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'mouse', clientX: 460, clientY: 150 });
				dispatchPointerEvent(window, 'pointerup', { pointerType: 'mouse', clientX: 460, clientY: 150 });
			});
			expect(actions.addNavPrimaryItem).toHaveBeenCalledWith('lists', 'settings', 'before');

			await act(async () => {
				dispatchPointerEvent(settingsBtn, 'pointerdown', { clientX: 460, clientY: 220 });
				vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 20);
			});
			expect(container.querySelector('[data-pakki-nav-ghost="settings"]')).not.toBeNull();

			await act(async () => {
				dispatchPointerEvent(window, 'pointermove', { clientX: 460, clientY: 130 });
				dispatchPointerEvent(window, 'pointerup', { clientX: 460, clientY: 130 });
			});
			expect(actions.reorderNavPrimary).toHaveBeenCalledWith('settings', 'explore', 'before');
			expect(container.querySelector('[data-pakki-nav-ghost]')).toBeNull();

			await act(async () => {
				dispatchPointerEvent(exploreBtn, 'pointerdown', { clientX: 460, clientY: 140 });
				vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 20);
				dispatchPointerEvent(window, 'pointermove', { clientX: 120, clientY: 300 });
				dispatchPointerEvent(window, 'pointerup', { clientX: 120, clientY: 300 });
			});
			expect(actions.removeNavPrimaryItem).toHaveBeenCalledWith('explore', 'about', 'after');

			await act(async () => {
				dispatchPointerEvent(timelineBtn, 'pointerdown', { clientX: 460, clientY: 100 });
				vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 20);
				dispatchPointerEvent(window, 'pointermove', { clientX: 120, clientY: 300 });
				dispatchPointerEvent(window, 'pointerup', { clientX: 120, clientY: 300 });
			});
			expect(actions.removeNavPrimaryItem).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	test('opens mobile drawer idempotently on pakki:open-drawer and ignores desktop', async () => {
		const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot({ viewport: 'desktop' }));
		await act(async () => {
			window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
		});
		expect(container.querySelector('[data-pakki-drawer-open]')?.getAttribute('data-pakki-drawer-open')).toBe('false');

		await act(async () => {
			updateSnapshot({ viewport: 'mobile' });
		});
		await act(async () => {
			window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
		});
		expect(container.querySelector('[data-pakki-drawer-open]')?.getAttribute('data-pakki-drawer-open')).toBe('true');

		await act(async () => {
			window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
		});
		expect(container.querySelector('[data-pakki-drawer-open]')?.getAttribute('data-pakki-drawer-open')).toBe('true');
	});

	test('validates medium and low contrast tiers on light and dark Pakki themes', () => {
		for (const darkMode of [false, true]) {
			const high = getPakkiTheme(darkMode, 'high');
			const medium = getPakkiTheme(darkMode, 'medium');
			const low = getPakkiTheme(darkMode, 'low');

			expect(validateTheme(medium)).toBe(true);
			expect(validateTheme(low)).toBe(true);
			expect(Object.keys(compile(medium)).length).toBeGreaterThan(0);
			expect(Object.keys(compile(low)).length).toBeGreaterThan(0);
			expect(medium.props.bg).not.toBe(high.props.bg);
			expect(low.props.bg).not.toBe(medium.props.bg);
			expect(medium.props.fg).not.toBe(high.props.fg);
			expect(low.props.fg).not.toBe(medium.props.fg);
		}
	});

	test('expands account switcher inline inside drawer and honors click priority', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		await act(async () => {
			window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
		});

		const drawer = container.querySelector('[data-pakki-drawer="true"]');
		expect(drawer?.getAttribute('data-pakki-drawer-open')).toBe('true');
		expect(drawer?.hasAttribute('inert')).toBe(false);
		const accountBtn = drawer?.querySelector<HTMLButtonElement>('[data-pakki-account-switcher="true"] > button');
		expect(accountBtn).not.toBeNull();

		await act(async () => {
			accountBtn?.click();
		});
		expect(accountBtn?.getAttribute('aria-expanded')).toBe('true');
		expect(actions.loadStoredAccounts).toHaveBeenCalledTimes(1);
		expect(container.querySelector('[data-pakki-drawer-open="true"]')).not.toBeNull();
		expect(drawer?.querySelector('[data-pakki-account-accordion="open"]')).not.toBeNull();

		const altAccountBtn = Array.from(drawer?.querySelectorAll<HTMLButtonElement>('[data-pakki-account-accordion="open"] button') ?? [])
			.find((btn) => btn.textContent?.includes('@alice_alt'));
		expect(altAccountBtn).not.toBeUndefined();
		await act(async () => {
			altAccountBtn?.click();
		});
		expect(actions.switchStoredAccount).toHaveBeenCalledWith('example.com', 'u-alt', false, 'alice_alt');

		const themeBtn = Array.from(drawer?.querySelectorAll<HTMLButtonElement>('button') ?? [])
			.find((btn) => btn.textContent?.includes(i18n.ts._pakki.toggleTheme));
		expect(themeBtn).not.toBeUndefined();
		await act(async () => {
			themeBtn?.click();
		});
		expect(drawer?.querySelector('[data-pakki-account-accordion="closed"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-drawer-open="true"]')).not.toBeNull();
		expect(actions.toggleDarkMode).not.toHaveBeenCalled();

		await act(async () => {
			accountBtn?.click();
		});
		expect(drawer?.querySelector('[data-pakki-account-accordion="open"]')).not.toBeNull();

		const dismissShield = container.querySelector<HTMLElement>('[data-pakki-stage-dismiss="true"]');
		expect(dismissShield).not.toBeNull();
		await act(async () => {
			dismissShield?.click();
		});
		expect(container.querySelector('[data-pakki-drawer-open="false"]')).not.toBeNull();
	});

	test('gently stretches the dock surface once between visible tabs and resumes a rapid reversal from the current shape', async () => {
		const initialMotion = vi.spyOn(window.HTMLElement.prototype, 'animate');
		const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const indicator = container.querySelector<HTMLElement>('[data-pakki-dock-indicator]')!;
		const surface = indicator.querySelector('span')!;
		expect(initialMotion.mock.contexts).not.toContain(surface);
		initialMotion.mockRestore();
		expect(surface.style.transformOrigin).toBe('0% 50%');
		const finish = vi.fn();
		const animate = vi.spyOn(surface, 'animate').mockReturnValue({ finish, playState: 'running' } as unknown as Animation);
		expect(surface.childElementCount).toBe(0);
		await act(async () => { updateSnapshot({ fullPath: '/chat' }); });
		expect(surface.style.transformOrigin).toBe('100% 50%');
		expect(animate).toHaveBeenCalledOnce();
		const frames = animate.mock.calls[0]![0] as Keyframe[];
		expect(frames).toHaveLength(3);
		const [width, height] = String(frames[1]!.transform).slice(6, -1).split(',').map(Number);
		expect(width).toBeGreaterThan(1);
		expect(width).toBeLessThanOrEqual(1.06);
		expect(height).toBeGreaterThanOrEqual(.97);
		expect(height).toBeLessThan(1);
		expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 238 });
		expect(frames.at(-1)!.transform).toBe('scale(1)');
		expect(indicator.querySelector('i')).toBeNull();

		const current = 'matrix(1.03, 0, 0, 0.985, 0, 0)';
		surface.style.transform = current;
		await act(async () => { updateSnapshot({ fullPath: '/' }); });
		expect(finish).toHaveBeenCalledOnce();
		expect((animate.mock.calls[1]![0] as Keyframe[])[0]!.transform).toBe(current);
		expect(surface.style.transformOrigin).toBe('0% 50%');

		await act(async () => { updateSnapshot({ fullPath: '/notes/n1' }); });
		await act(async () => { updateSnapshot({ fullPath: '/explore' }); });
		await act(async () => { updateSnapshot({ fullPath: '/chat', animation: false }); });
		expect(animate).toHaveBeenCalledTimes(2);
		expect(indicator.style.transform).toBe('translate3d(400%, 0, 0)');
		expect(indicator.style.transitionProperty).toBe('none');
	});

	test('returns from notifications to the saved timeline position before a second Home tap scrolls to the top', async () => {
		initRouter();
		navigateTo('/', { mode: 'replace' });
		const timelineKey = window.history.state.pakkiKey;
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }), { deferRouteScroll: true });
		const shell = container.querySelector<HTMLElement>('[data-pakki-shell]')!;
		Object.defineProperty(shell, 'scrollHeight', { value: 2400 });
		Object.defineProperty(shell, 'clientHeight', { value: 800 });
		const scroll = vi.spyOn(shell, 'scrollTo');
		vi.mocked(actions.navigate).mockImplementation((path, options) => {
			navigateTo(path, options);
			updateSnapshot({ fullPath: getCurrentFullPath(), isTimelineRoute: isTimelinePath(getCurrentFullPath()) });
		});
		const buttons = container.querySelectorAll<HTMLButtonElement>('[data-pakki-mobile-dock] button');
		shell.scrollTop = 920;
		await act(async () => { buttons[3]!.click(); });
		expect(getCurrentFullPath()).toBe('/my/notifications');
		shell.scrollTop = 140;
		await act(async () => {
			buttons[0]!.click();
			expect(shell.scrollTop).toBe(140);
		});
		expect(getCurrentFullPath()).toBe('/');
		expect(shell.scrollTop).toBe(920);
		expect(window.history.state.pakkiKey).toBe(timelineKey);
		expect(scroll).not.toHaveBeenCalled();

		await act(async () => { buttons[0]!.click(); });
		expect(actions.navigate).toHaveBeenCalledTimes(2);
		expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'smooth' });
	});

	test.each(['/', '/timeline?src=local#latest'])('scrolls only when tapping Home on the current timeline at %s', async (fullPath) => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot({
			viewport: 'mobile', fullPath: '/my/notifications', isTimelineRoute: false,
		}));
		const home = container.querySelector<HTMLButtonElement>('[data-pakki-mobile-dock] button')!;
		const scroll = vi.spyOn(container.querySelector<HTMLElement>('[data-pakki-shell]')!, 'scrollTo');

		await act(async () => { home.click(); });
		expect(actions.navigate).toHaveBeenCalledExactlyOnceWith('/', { mode: 'peer', restoreTimeline: true });
		await act(async () => { updateSnapshot({ fullPath, isTimelineRoute: true }); });
		expect(scroll).not.toHaveBeenCalled();
		expect(home.getAttribute('aria-current')).toBe('page');

		await act(async () => { home.click(); });
		expect(actions.navigate).toHaveBeenCalledOnce();
		expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'smooth' });
	});

	test('confirms a dock tap once when it changes the route, excluding current, keyboard and mouse clicks', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const buttons = container.querySelectorAll<HTMLButtonElement>('[data-pakki-mobile-dock] button');
		await act(async () => {
			dispatchPointerEvent(buttons[0]!, 'click', { pointerType: 'touch' });
			buttons[1]!.click();
			dispatchPointerEvent(buttons[1]!, 'click', { pointerType: 'mouse' });
		});
		expect(actions.triggerHaptic).not.toHaveBeenCalled();
		await act(async () => { dispatchPointerEvent(buttons[1]!, 'click', { pointerType: 'touch' }); });
		expect(actions.triggerHaptic).toHaveBeenCalledExactlyOnceWith('confirm');
		expect(actions.navigate).toHaveBeenLastCalledWith('/explore', { mode: 'peer' });
	});

	test('uses an accessible native switch on WebKit without double feedback and stops when disabled', async () => {
		vi.spyOn(haptics, 'supportsPakkiSwitchHaptics').mockReturnValue(true);
		const pref = vi.spyOn(settings, 'usePakkiPref').mockReturnValue([true, vi.fn()]);
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const dock = container.querySelector('[data-pakki-mobile-dock]')!;
		const labels = dock.querySelectorAll('label');
		expect(labels).toHaveLength(5);
		const control = labels[1]!.control!;
		expect(labels[0]!.control!.hasAttribute('switch')).toBe(false);
		expect(control.matches('input[switch][role="button"][aria-pressed="false"]')).toBe(true);
		const change = vi.fn();
		control.addEventListener('change', change);
		await act(async () => { dispatchPointerEvent(control, 'click', { pointerType: 'touch' }); });
		expect(change).toHaveBeenCalledOnce();
		expect(actions.navigate).toHaveBeenCalledExactlyOnceWith('/explore', { mode: 'peer' });
		expect(actions.triggerHaptic).not.toHaveBeenCalled();
		await act(async () => { updateSnapshot({ fullPath: '/explore' }); });
		expect(control.getAttribute('aria-pressed')).toBe('true');
		expect(control.hasAttribute('switch')).toBe(false);
		expect(labels[0]!.control!.hasAttribute('switch')).toBe(true);
		await act(async () => {
			labels[0]!.control!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		});
		expect(actions.navigate).toHaveBeenLastCalledWith('/', { mode: 'peer', restoreTimeline: true });
		pref.mockReturnValue([false, vi.fn()]);
		await act(async () => { updateSnapshot({ fullPath: '/' }); });
		expect(dock.querySelector('[switch]')).toBeNull();
		await act(async () => { dispatchPointerEvent(dock.querySelectorAll('button')[1]!, 'click', { pointerType: 'touch' }); });
		expect(actions.navigate).toHaveBeenLastCalledWith('/explore', { mode: 'peer' });
		expect(actions.triggerHaptic).not.toHaveBeenCalled();
	});

	test('does not activate the pressed switch again when releasing a dock drag', async () => {
		vi.spyOn(haptics, 'supportsPakkiSwitchHaptics').mockReturnValue(true);
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const dock = container.querySelector<HTMLElement>('[data-pakki-mobile-dock]')!;
		mockRect(dock, 700, 756, 0, 408);
		const control = dock.querySelectorAll('input')[2]!;
		const point = (type: string, clientX: number) => dispatchPointerEvent(control, type, { pointerType: 'touch', clientX, clientY: 728 });
		expect(control.hasAttribute('switch')).toBe(true);
		act(() => {
			point('pointerdown', 254);
			point('pointermove', 154);
		});
		expect(control.hasAttribute('switch')).toBe(false);
		act(() => {
			point('pointerup', 154);
			const release = new window.Event('touchend', { bubbles: true, cancelable: true });
			expect(control.dispatchEvent(release)).toBe(false);
			point('click', 154);
		});
		expect(actions.navigate).toHaveBeenCalledExactlyOnceWith('/explore', { mode: 'peer' });
	});

	test('accepts a short flick from the current dock slot and respects a drag back to its origin', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const dock = container.querySelector<HTMLElement>('[data-pakki-mobile-dock]')!;
		mockRect(dock, 700, 756, 0, 408);
		const point = (type: string, clientX: number) => dispatchPointerEvent(dock, type, { pointerType: 'touch', clientX, clientY: 728 });
		await act(async () => {
			point('pointerdown', 54);
			point('pointermove', 67);
			point('pointerup', 84);
		});
		expect(actions.navigate).toHaveBeenCalledExactlyOnceWith('/explore', { mode: 'peer' });
		expect(actions.triggerHaptic).toHaveBeenCalledExactlyOnceWith('step');
		await act(async () => { updateSnapshot({ fullPath: '/explore' }); });
		await act(async () => {
			point('pointerdown', 154);
			point('pointermove', 240);
			point('pointerup', 180);
		});
		expect(actions.navigate).toHaveBeenCalledOnce();
		await act(async () => {
			point('pointerdown', 154);
			point('pointermove', 123);
			point('pointerup', 94);
		});
		expect(actions.navigate).toHaveBeenLastCalledWith('/', { mode: 'peer' });
	});

	test('slides and drags mobile bottom dock indicator smoothly across routes', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot({
			viewport: 'mobile',
			fullPath: '/',
		}));

		const dock = container.querySelector<HTMLElement>('[data-pakki-mobile-dock="true"]');
		const indicator = container.querySelector<HTMLElement>('[data-pakki-dock-indicator="true"]');
		expect(dock).not.toBeNull();
		expect(indicator?.style.transform).toBe('translate3d(0%, 0, 0)');
		const surface = indicator!.querySelector('span')!;
		const animate = vi.spyOn(surface, 'animate');

		await act(async () => {
			updateSnapshot({ fullPath: '/explore' });
		});
		expect(indicator?.style.transform).toBe('translate3d(100%, 0, 0)');
		expect(actions.triggerHaptic).not.toHaveBeenCalled();

		mockRect(dock!, 700, 756, 8, 382);
		await act(async () => {
			dispatchPointerEvent(dock!, 'pointerdown', { pointerType: 'touch', clientX: 118, clientY: 728 });
			dispatchPointerEvent(dock!, 'pointermove', { pointerType: 'touch', clientX: 368, clientY: 728 });
			dispatchPointerEvent(dock!, 'pointermove', { pointerType: 'touch', clientX: 372, clientY: 728 });
			await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
		});
		expect(indicator?.getAttribute('data-pakki-dock-dragging')).toBe('true');
		expect(surface.style.transformOrigin).toBe('100% 50%');
		const dragged = surface.style.transform;
		expect(dragged).not.toBe('scale(1)');
		expect(Number.parseFloat(dragged.slice(6))).toBeLessThanOrEqual(1.04);

		await act(async () => {
			dispatchPointerEvent(dock!, 'pointerup', { pointerType: 'touch', clientX: 372, clientY: 728 });
			updateSnapshot({ fullPath: '/chat' });
		});
		const release = animate.mock.lastCall![0] as Keyframe[];
		expect(release).toMatchObject([{ transform: dragged }, { transform: 'scale(1)' }]);
		expect(surface.style.transform).toBe('scale(1)');
		expect(actions.triggerHaptic).toHaveBeenCalledExactlyOnceWith('step');
		expect(indicator?.getAttribute('data-pakki-dock-dragging')).toBe('false');
		expect(actions.navigate).toHaveBeenCalledWith('/chat', { mode: 'peer' });
	});

	test('keeps direct tracking but skips dock deformation and animated settling with reduced motion', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile', animation: false }));
		const dock = container.querySelector<HTMLElement>('[data-pakki-mobile-dock]')!;
		const indicator = dock.querySelector<HTMLElement>('[data-pakki-dock-indicator]')!;
		const surface = indicator.querySelector('span')!;
		const animate = vi.spyOn(surface, 'animate');
		mockRect(dock, 700, 756, 0, 408);
		await act(async () => {
			dispatchPointerEvent(dock, 'pointerdown', { pointerType: 'touch', clientX: 44 });
			dispatchPointerEvent(dock, 'pointermove', { pointerType: 'touch', clientX: 204 });
			await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
		});
		expect(indicator.style.transform).toBe('translate3d(200.00%, 0, 0)');
		expect(surface.style.transformOrigin).toBe('50% 50%');
		expect(surface.style.transform).toBe('scale(1)');
		await act(async () => { dispatchPointerEvent(dock, 'pointercancel', { pointerType: 'touch' }); });
		expect(indicator.style.transform).toBe('translate3d(0%, 0, 0)');
		expect(indicator.style.transitionProperty).toBe('none');
		expect(actions.navigate).not.toHaveBeenCalled();
		expect(animate).not.toHaveBeenCalled();
	});

	test('tracks finger drag offset 1:1 on stage and resolves release snap', async () => {
		expect(resolvePakkiDrawerWidth(390)).toBe(296);
		expect(clampPakkiDrawerOffset(400, 296)).toBe(296);
		expect(shouldOpenPakkiDrawerOnRelease({ offsetPx: 110, drawerWidth: 296, velocityX: 0, wasOpen: false })).toBe(true);
		expect(shouldOpenPakkiDrawerOnRelease({ offsetPx: 30, drawerWidth: 296, velocityX: 0, wasOpen: false })).toBe(false);
		expect(shouldOpenPakkiDrawerOnRelease({ offsetPx: 20, drawerWidth: 296, velocityX: 0.5, wasOpen: false })).toBe(true);
		expect(shouldOpenPakkiDrawerOnRelease({ offsetPx: 180, drawerWidth: 296, velocityX: 0, wasOpen: true })).toBe(false);

		const prevWidth = window.innerWidth;
		Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
		try {
			const { container } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
			const stage = container.querySelector<HTMLElement>('[data-pakki-stage="true"]');
			expect(stage).not.toBeNull();

			await act(async () => {
				window.dispatchEvent(new CustomEvent('pakki:drawer-drag', {
					detail: { phase: 'move', deltaX: 110 },
				}));
				await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
			});
			expect(stage?.style.transform).toBe('translate3d(110px, 0, 0)');
			expect((stage?.firstElementChild as HTMLElement).style.opacity).toBe('0.372');
			expect(stage?.getAttribute('data-pakki-stage-dragging')).toBe('true');
			expect(container.querySelector('[data-pakki-drawer="true"]')?.hasAttribute('aria-hidden')).toBe(false);

			await act(async () => {
				window.dispatchEvent(new CustomEvent('pakki:drawer-drag', {
					detail: { phase: 'end', deltaX: 110, velocityX: 0, canceled: false },
				}));
			});
			expect(container.querySelector('[data-pakki-drawer-open="true"]')).not.toBeNull();
			expect(window.document.body.dataset.pakkiDrawerOpen).toBe('true');
			expect(stage?.style.transform).toBe('');
			expect((stage?.firstElementChild as HTMLElement).style.opacity).toBe('');

			await act(async () => {
				window.dispatchEvent(new CustomEvent('pakki:toggle-drawer'));
				window.dispatchEvent(new CustomEvent('pakki:drawer-drag', {
					detail: { phase: 'end', deltaX: 30, velocityX: 0, canceled: false },
				}));
			});
			expect(container.querySelector('[data-pakki-drawer-open="false"]')).not.toBeNull();
		} finally {
			Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true });
		}
	});

	test('reorders mobile drawer uniformly via pointer drag', async () => {
		vi.useFakeTimers();
		try {
			const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
			await act(async () => {
				window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
			});

			const drawerEl = container.querySelector('[data-pakki-drawer="true"]')!;
			const announcementsBtn = container.querySelector('[data-pakki-drawer-nav-id="announcements"]')!;
			const profileBtn = container.querySelector('[data-pakki-drawer-nav-id="profile"]')!;
			const settingsBtn = container.querySelector('[data-pakki-drawer-nav-id="settings"]')!;
			expect(announcementsBtn).not.toBeNull();
			expect(settingsBtn).not.toBeNull();

			mockRect(drawerEl, 0, 844, 0, 296);
			mockRect(announcementsBtn, 220, 256, 10, 286);
			mockRect(profileBtn, 258, 294, 10, 286);
			mockRect(settingsBtn, 296, 332, 10, 286);

			await act(async () => {
				dispatchPointerEvent(settingsBtn, 'pointerdown', { pointerType: 'touch', clientX: 80, clientY: 310 });
				vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 20);
			});
			expect(container.querySelector('[data-pakki-nav-ghost="settings"]')).not.toBeNull();
			expect(actions.triggerHaptic).toHaveBeenCalledExactlyOnceWith('hold');

			await act(async () => {
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 80, clientY: 226 });
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 80, clientY: 228 });
			});
			expect(vi.mocked(actions.triggerHaptic!).mock.calls).toEqual([['hold'], ['step']]);
			expect(container.querySelectorAll('[data-pakki-drop-line]').length).toBe(0);
			expect(announcementsBtn.getAttribute('data-pakki-nav-shift-y')).toBe('38');
			await act(async () => {
				dispatchPointerEvent(window, 'pointerup', { pointerType: 'touch', clientX: 80, clientY: 226 });
			});
			expect(actions.reorderDrawerNav).toHaveBeenCalledWith('settings', 'announcements', 'before');
		} finally {
			vi.useRealTimers();
		}
	});

	test('resolveGapFreeSlotTarget avoids bottom jumps across 2px gaps and honors hysteresis', () => {
		const slotItems = [
			{ id: 'a', rect: { top: 100, bottom: 136, left: 10, right: 280, width: 270, height: 36 } },
			{ id: 'b', rect: { top: 138, bottom: 174, left: 10, right: 280, width: 270, height: 36 } },
			{ id: 'c', rect: { top: 176, bottom: 212, left: 10, right: 280, width: 270, height: 36 } },
		];
		const inGap = resolveGapFreeSlotTarget({
			kind: 'drawer',
			clientY: 137,
			items: slotItems,
			dragSource: 'drawer',
			dragItemId: 'c',
			prevSlotIndex: null,
		});
		expect(inGap?.slotIndex).toBe(1);
		expect(inGap?.id).toBe('b');
		expect(inGap?.position).toBe('before');

		const nearSelf = resolveGapFreeSlotTarget({
			kind: 'drawer',
			clientY: 194,
			items: slotItems,
			dragSource: 'drawer',
			dragItemId: 'c',
			prevSlotIndex: 1,
		});
		expect(nearSelf).toBeNull();

		const jitterWithinHysteresis = resolveGapFreeSlotTarget({
			kind: 'drawer',
			clientY: 118 + PAKKI_NAV_SLOT_HYSTERESIS_PX - 1,
			items: slotItems,
			dragSource: 'drawer',
			dragItemId: 'c',
			prevSlotIndex: 0,
		});
		expect(jitterWithinHysteresis?.slotIndex).toBe(0);
	});

	test('PakkiTopBar never invokes ancestor scrollIntoView during drawer open or tab updates', async () => {
		const scrollIntoViewMock = vi.fn();
		const proto = HTMLElement.prototype as { scrollIntoView?: typeof HTMLElement.prototype.scrollIntoView };
		const prevScrollIntoView = proto.scrollIntoView;
		proto.scrollIntoView = scrollIntoViewMock;
		try {
			const { container } = await mountPakkiApp(makeSnapshot({
				viewport: 'mobile',
				timelineSrc: 'local',
			}));
			expect(scrollIntoViewMock).not.toHaveBeenCalled();

			await act(async () => {
				window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
			});
			expect(container.querySelector('[data-pakki-drawer-open="true"]')).not.toBeNull();
			expect(scrollIntoViewMock).not.toHaveBeenCalled();
		} finally {
			if (prevScrollIntoView) {
				proto.scrollIntoView = prevScrollIntoView;
			} else {
				delete proto.scrollIntoView;
			}
		}
	});

	test('immediately submits command palette query search on rapid typing and Enter', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const searchBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts._pakki.quickJump}"]`);
		expect(searchBtn).not.toBeNull();
		await act(async () => {
			searchBtn?.click();
		});

		const paletteInput = container.querySelector<HTMLInputElement>(`input[placeholder="${i18n.ts._pakki.commandPalettePlaceholder}"]`);
		expect(paletteInput).not.toBeNull();
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		await act(async () => {
			setter?.call(paletteInput, 'pakki search');
			paletteInput?.dispatchEvent(new Event('input', { bubbles: true }));
		});
		await act(async () => {
			paletteInput?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		});
		expect(actions.navigate).toHaveBeenCalledWith('/search?q=pakki%20search');
	});

	test('defaults contrast to high, provides hex boot caches, and switches contrast inside side drawer below theme toggle', async () => {
		const lightHigh = getPakkiBootThemeCache(false);
		const darkLow = getPakkiBootThemeCache(true, 'low');
		expect(lightHigh).toEqual({
			id: 'pakki-light',
			bg: '#ffffff',
			fg: '#111113',
			accent: '#111113',
			htmlThemeColor: '#ffffff',
			colorScheme: 'light',
			contrast: 'high',
		});
		expect(darkLow.htmlThemeColor).toBe('#16161a');
		expect(getPakkiTheme(false).id).toBe('pakki-light');

		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile', pakkiContrast: 'high' }));
		await act(async () => {
			window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
		});

		const drawer = container.querySelector<HTMLElement>('[data-pakki-drawer="true"]');
		const themeBtn = Array.from(drawer?.querySelectorAll('button') ?? [])
			.find((b) => Boolean(b.querySelector('.ti-moon, .ti-sun')));
		const contrastGroup = drawer?.querySelector<HTMLElement>('[data-pakki-drawer-contrast="true"]');
		expect(themeBtn).toBeDefined();
		expect(contrastGroup).not.toBeNull();
		expect(Boolean((themeBtn!.compareDocumentPosition(contrastGroup!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);

		const lowBtn = contrastGroup?.querySelector<HTMLButtonElement>('[data-pakki-contrast-option="low"]');
		expect(contrastGroup?.querySelector('[data-pakki-contrast-option="high"]')?.getAttribute('aria-pressed')).toBe('true');
		await act(async () => {
			lowBtn?.click();
		});
		expect(actions.setPakkiContrast).toHaveBeenCalledWith('low');
		expect(container.querySelector('[data-pakki-drawer-open="true"]')).not.toBeNull();
	});

	test('separates peer tab navigation from hierarchical pushes and unwinds depth cleanly', async () => {
		expect(isPakkiPeerRoute('/', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/explore', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/search', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/my/notifications', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/chat', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/@alice', true, false, 'alice')).toBe(true);
		expect(isPakkiPeerRoute('/@bob', true, false, 'alice')).toBe(false);
		expect(isPakkiPeerRoute('/announcements', true, true)).toBe(false);
		expect(isPakkiPeerRoute('/settings', true, true)).toBe(false);
		expect(isPakkiPeerRoute('/announcements', false, false)).toBe(true);
		expect(isPakkiPeerRoute('/about', false, false)).toBe(true);

		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'desktop' }));
		const settingsNavBtn = container.querySelector<HTMLButtonElement>('[data-pakki-nav-id="settings"]');
		await act(async () => {
			settingsNavBtn?.click();
		});
		expect(actions.navigate).toHaveBeenCalledWith('/settings', { mode: 'push' });
	});

	test('splits Pakki Serif CJK font into CJK-only chunks under /static-assets/fonts/GenRyuMin/chunks/', () => {
		const pakkiStylesRoot = path.resolve(import.meta.dirname, '../src/styles');
		const themeScss = fs.readFileSync(
			path.resolve(pakkiStylesRoot, 'pakki-theme.scss'),
			'utf8',
		);
		expect(themeScss).not.toContain('GenRyuMin2TC-R.woff2');

		const cjkCss = fs.readFileSync(
			path.resolve(pakkiStylesRoot, 'pakki-cjk-font.css'),
			'utf8',
		);
		const faceMatches = Array.from(cjkCss.matchAll(/@font-face\s*\{([\s\S]*?)\}/g));
		expect(faceMatches.length).toBeGreaterThan(50);

		const chunksDir = path.resolve(import.meta.dirname, '../../backend/assets/fonts/GenRyuMin/chunks');
		for (const [, body] of faceMatches) {
			expect(body).toContain('font-family:\'PakkiCJK\'');
			const urlMatch = body.match(/url\('\/static-assets\/fonts\/GenRyuMin\/chunks\/([^']+)'\)/);
			expect(urlMatch).not.toBeNull();
			const chunkPath = path.resolve(chunksDir, urlMatch![1]);
			expect(fs.existsSync(chunkPath)).toBe(true);

			const rangeMatch = body.match(/unicode-range:([^;]+);/);
			expect(rangeMatch).not.toBeNull();
			for (const token of rangeMatch![1].split(',')) {
				const hex = token.trim().replace(/^U\+/i, '').split('-')[0];
				const cp = Number.parseInt(hex, 16);
				expect(cp).toBeGreaterThanOrEqual(0x2E80);
			}
		}
	});

	test('unwinds a nested home link and rejects abandoned forward routes without rendering them', () => {
		initRouter();
		navigateTo('/', { mode: 'replace' });
		const start = window.history.state;
		navigateTo('/@alice');
		navigateTo('/notes/a');
		const old = window.history.state;
		const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
		const visit = (state: unknown, path: string) => {
			window.history.replaceState(state, '', path);
			window.dispatchEvent(new window.PopStateEvent('popstate', { state }));
		};
		try {
			navigateTo('/timeline');
			expect(go).toHaveBeenCalledWith(-2);
			visit(start, '/');
			const home = window.history.state;
			expect(home.pakkiNavIdx).toBe(0);
			visit(old, '/notes/a');
			expect(go).toHaveBeenCalledTimes(2);
			expect(getCurrentFullPath()).toBe('/timeline');
			visit(home, '/timeline');
			navigateTo('/notes/new');
			expect(window.history.state.pakkiNavIdx).toBe(1);
			visit(home, '/timeline');
			expect(getCurrentFullPath()).toBe('/timeline');
		} finally {
			go.mockRestore();
			navigateTo('/', { mode: 'replace' });
		}
	});

	test('keeps the route and scroll key until the composer accepts Back', async () => {
		initRouter();
		navigateTo('/notes/draft', { mode: 'replace' });
		const base = window.history.state;
		const close = vi.fn<() => void>();
		const release = holdOverlayHistory(close);
		close.mockImplementationOnce(() => {}).mockImplementationOnce(release);
		const back = async () => {
			window.history.back();
			await Promise.resolve();
		};
		try {
			expect(window.history.state.pakkiKey).toBe(base.pakkiKey);
			await back();
			expect(window.history.state.pakkiOverlay).toBeDefined();
			expect(getCurrentFullPath()).toBe('/notes/draft');
			await back();
			expect(window.history.state).toEqual(base);
			expect(close).toHaveBeenCalledTimes(2);
			expect(getCurrentFullPath()).toBe('/notes/draft');
		} finally {
			release();
			navigateTo('/', { mode: 'replace' });
		}
	});

	test('reuses an overlay entry across a handoff and consumes it when navigating from the drawer', async () => {
		initRouter();
		navigateTo('/', { mode: 'replace' });
		const base = window.history.state;
		const close = vi.fn();
		const release = holdOverlayHistory(close);
		const first = window.history.state.pakkiOverlay;
		release();
		const next = holdOverlayHistory(close);
		try {
			await Promise.resolve();
			expect(window.history.state.pakkiOverlay).toBe(first);
			navigateTo('/notes/from-menu');
			next();
			await Promise.resolve();
			expect(window.history.state.pakkiOverlay).toBeUndefined();
			expect(window.history.state.pakkiNavIdx).toBe(1);
			window.history.back();
			await Promise.resolve();
			expect(window.history.state).toEqual(base);
			expect(getCurrentFullPath()).toBe('/');
			expect(close).not.toHaveBeenCalled();
		} finally {
			next();
			navigateTo('/', { mode: 'replace' });
		}
	});

	test('keeps the live scroll position when closing a lightbox on the same route', () => {
		initRouter();
		navigateTo('/feed-gallery', { mode: 'replace' });
		const shell = window.document.createElement('div');
		bindShellScrollElement(shell);
		const beforeRestore = vi.fn();
		window.addEventListener('pakki:before-history-restore', beforeRestore);
		try {
			shell.scrollTop = 493;
			window.history.pushState(null, '', '#pswp');
			window.history.back();
			window.dispatchEvent(new window.PopStateEvent('popstate', { state: window.history.state }));
			expect(shell.scrollTop).toBe(493);
			expect(beforeRestore).not.toHaveBeenCalled();
		} finally {
			window.removeEventListener('pakki:before-history-restore', beforeRestore);
			bindShellScrollElement(null);
			navigateTo('/', { mode: 'replace' });
		}
	});

	test('binds [data-pakki-shell] from main, avoids mobile scroll-to-0 on back nav, restores once on content growth, and aborts on user input', async () => {
		initRouter();
		navigateTo('/feed-a', { mode: 'replace' });

		const { container, getScrollContainer, updateSnapshot } = await mountPakkiApp(makeSnapshot({
			viewport: 'mobile',
			fullPath: '/feed-a',
		}));
		const mainEl = getScrollContainer()!;
		const shellEl = container.querySelector<HTMLElement>('[data-pakki-shell="true"]')!;
		expect(mainEl.tagName).toBe('MAIN');
		bindShellScrollElement(mainEl);

		let currentScrollTop = 920;
		let currentScrollHeight = 2400;
		const scrollWrites: number[] = [];
		Object.defineProperty(shellEl, 'clientHeight', { get: () => 800, configurable: true });
		Object.defineProperty(shellEl, 'scrollHeight', { get: () => currentScrollHeight, configurable: true });
		Object.defineProperty(shellEl, 'scrollTop', {
			get: () => currentScrollTop,
			set: (val: number) => {
				currentScrollTop = val;
				scrollWrites.push(val);
			},
			configurable: true,
		});

		const roCallbacks: ResizeObserverCallback[] = [];
		const OrigRO = window.ResizeObserver;
		window.ResizeObserver = class MockRO {
			private cb: ResizeObserverCallback;
			public constructor(cb: ResizeObserverCallback) {
				this.cb = cb;
				roCallbacks.push(cb);
			}
			public observe(): void {}
			public unobserve(): void {}
			public disconnect(): void {
				const idx = roCallbacks.indexOf(this.cb);
				if (idx >= 0) roCallbacks.splice(idx, 1);
			}
		} as unknown as typeof ResizeObserver;

		try {
			await act(async () => {
				navigateTo('/feed-b', { mode: 'push' });
				updateSnapshot({ fullPath: '/feed-b', isTimelineRoute: false });
			});
			expect(scrollWrites).toEqual([0]);
			scrollWrites.length = 0;

			currentScrollHeight = 600;
			await act(async () => {
				window.history.back();
				window.dispatchEvent(new window.PopStateEvent('popstate', { state: window.history.state }));
				updateSnapshot({ fullPath: '/feed-a', isTimelineRoute: true });
			});
			expect(scrollWrites).toEqual([]);

			currentScrollHeight = 2400;
			for (const cb of [...roCallbacks]) {
				cb([], {} as ResizeObserver);
			}
			expect(scrollWrites).toEqual([920]);

			scrollWrites.length = 0;
			currentScrollTop = 760;
			await act(async () => {
				navigateTo('/feed-c', { mode: 'push' });
				updateSnapshot({ fullPath: '/feed-c', isTimelineRoute: false });
			});
			scrollWrites.length = 0;
			currentScrollHeight = 500;
			await act(async () => {
				window.history.back();
				window.dispatchEvent(new window.PopStateEvent('popstate', { state: window.history.state }));
				updateSnapshot({ fullPath: '/feed-a', isTimelineRoute: true });
			});
			expect(scrollWrites).toEqual([]);

			window.dispatchEvent(new window.Event('wheel', { bubbles: true }));
			currentScrollHeight = 2400;
			for (const cb of [...roCallbacks]) {
				cb([], {} as ResizeObserver);
			}
			expect(scrollWrites).toEqual([]);
		} finally {
			window.ResizeObserver = OrigRO;
			bindShellScrollElement(null);
			navigateTo('/', { mode: 'replace' });
		}
	});

	test('waits past pre-commit outgoing route height on back navigation until target route commits and grows', async () => {
		initRouter();
		navigateTo('/feed-pre', { mode: 'replace' });

		const { container, getScrollContainer, updateSnapshot } = await mountPakkiApp(makeSnapshot({
			viewport: 'mobile',
			fullPath: '/feed-pre',
		}));
		const mainEl = getScrollContainer()!;
		const shellEl = container.querySelector<HTMLElement>('[data-pakki-shell="true"]')!;
		bindShellScrollElement(mainEl);

		let currentScrollTop = 920;
		let currentScrollHeight = 2400;
		const scrollWrites: number[] = [];
		Object.defineProperty(shellEl, 'clientHeight', { get: () => 800, configurable: true });
		Object.defineProperty(shellEl, 'scrollHeight', { get: () => currentScrollHeight, configurable: true });
		Object.defineProperty(shellEl, 'scrollTop', {
			get: () => currentScrollTop,
			set: (val: number) => {
				currentScrollTop = val;
				scrollWrites.push(val);
			},
			configurable: true,
		});

		const roCallbacks: ResizeObserverCallback[] = [];
		const OrigRO = window.ResizeObserver;
		window.ResizeObserver = class MockDelayedRO {
			private cb: ResizeObserverCallback;
			public constructor(cb: ResizeObserverCallback) {
				this.cb = cb;
				roCallbacks.push(cb);
			}
			public observe(): void {}
			public unobserve(): void {}
			public disconnect(): void {
				const idx = roCallbacks.indexOf(this.cb);
				if (idx >= 0) roCallbacks.splice(idx, 1);
			}
		} as unknown as typeof ResizeObserver;

		try {
			await act(async () => {
				navigateTo('/feed-other', { mode: 'push' });
				updateSnapshot({ fullPath: '/feed-other', isTimelineRoute: false });
			});
			scrollWrites.length = 0;

			// Outgoing page (/feed-other) still has scrollHeight=2400 at synchronous popstate time;
			// then target route (/feed-pre) commits a 400px skeleton before loading to 2400px.
			currentScrollHeight = 2400;
			await act(async () => {
				window.history.back();
				window.dispatchEvent(new window.PopStateEvent('popstate', { state: window.history.state }));
				currentScrollHeight = 400;
				currentScrollTop = 0;
				updateSnapshot({ fullPath: '/feed-pre', isTimelineRoute: true });
			});

			currentScrollTop = 0;
			scrollWrites.length = 0;

			currentScrollHeight = 2400;
			for (const cb of [...roCallbacks]) {
				cb([], {} as ResizeObserver);
			}
			expect(currentScrollTop).toBe(920);
		} finally {
			window.ResizeObserver = OrigRO;
			bindShellScrollElement(null);
			navigateTo('/', { mode: 'replace' });
		}
	});

	test('keeps PakkiTopBar, timeline-managed state, and outgoing PakkiPageHeader synchronized while a lazy destination suspends', async () => {
		let resolveChat!: (mod: { default: () => ReturnType<typeof h> }) => void;
		let resolveSettings!: (mod: { default: () => ReturnType<typeof h> }) => void;
		const LazyChat = lazy(() => new Promise<{ default: () => ReturnType<typeof h> }>((resolve) => {
			resolveChat = resolve;
		}));
		const LazySettings = lazy(() => new Promise<{ default: () => ReturnType<typeof h> }>((resolve) => {
			resolveSettings = resolve;
		}));
		const seenTimelineManaged: boolean[] = [];

		function TimelineStub() {
			const shown = useOptionalPakkiShownRoute();
			const managed = Boolean(shown?.isTimelineRoute);
			seenTimelineManaged.push(managed);
			return h('div', { 'data-testid': 'timeline-stub', 'data-managed': String(managed) });
		}

		function ExploreStub() {
			return h('div', { 'data-testid': 'explore-stub' },
				h(PakkiPageHeader, {
					metadata: { title: 'Explore' },
				}),
			);
		}

		const disposers = [
			registerPakkiReactRoute({
				id: 'test-sync-home',
				sharedMotion: true,
				match: (p) => (p === '/' ? {} : null),
				render: () => h(TimelineStub),
			}),
			registerPakkiReactRoute({
				id: 'test-sync-explore',
				match: (p) => (p === '/explore' ? {} : null),
				render: () => h(ExploreStub),
			}),
			registerPakkiReactRoute({
				id: 'test-sync-chat',
				match: (p) => (p === '/chat' ? {} : null),
				render: () => h(LazyChat),
			}),
			registerPakkiReactRoute({
				id: 'test-sync-settings',
				match: (p) => (p === '/settings' ? {} : null),
				render: () => h(LazySettings),
			}),
		];

		try {
			const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot({
				viewport: 'mobile',
				fullPath: '/',
				isTimelineRoute: true,
			}));

			expect(container.querySelector('[data-pakki-topbar="true"]')).not.toBeNull();
			expect(window.document.body.dataset.pakkiTimelineManaged).toBe('true');
			expect(container.querySelector('[data-testid="timeline-stub"]')?.getAttribute('data-managed')).toBe('true');

			// Switch from timeline to lazy /chat via bottom bar; while /chat suspends, timeline top bar must stay intact.
			await act(async () => {
				updateSnapshot({ fullPath: '/chat', isTimelineRoute: false });
			});
			expect(container.querySelector('[data-pakki-topbar="true"]')).not.toBeNull();
			expect(window.document.body.dataset.pakkiTimelineManaged).toBe('true');
			expect(container.querySelector('[data-testid="timeline-stub"]')?.getAttribute('data-managed')).toBe('true');
			expect(seenTimelineManaged.every((v) => v === true)).toBe(true);

			// Once /chat resolves, PakkiTopBar unmounts and /chat header renders cleanly.
			await act(async () => {
				resolveChat({
					default: () => h('div', { 'data-testid': 'chat-loaded' },
						h(PakkiPageHeader, { metadata: { title: 'Chat' } }),
					),
				});
				await Promise.resolve();
			});
			expect(container.querySelector('[data-pakki-topbar="true"]')).toBeNull();
			expect(window.document.body.dataset.pakkiTimelineManaged).toBe('false');
			expect(container.querySelector('[data-testid="chat-loaded"]')).not.toBeNull();
			expect(container.querySelector('[data-testid="chat-loaded"] [data-pakki-drawer-trigger="true"]')).not.toBeNull();

			// Navigate to eager /explore, then start navigating to lazy non-peer /settings.
			await act(async () => {
				updateSnapshot({ fullPath: '/explore', isTimelineRoute: false });
			});
			expect(container.querySelector('[data-testid="explore-stub"] [data-pakki-drawer-trigger="true"]')).not.toBeNull();
			expect(container.querySelector(`[data-testid="explore-stub"] button[aria-label="${i18n.ts.goBack}"]`)).toBeNull();

			await act(async () => {
				updateSnapshot({ fullPath: '/settings', isTimelineRoute: false });
			});
			// While /settings suspends, /explore header must NOT mutate its drawer button into a back arrow.
			expect(container.querySelector('[data-testid="explore-stub"] [data-pakki-drawer-trigger="true"]')).not.toBeNull();
			expect(container.querySelector(`[data-testid="explore-stub"] button[aria-label="${i18n.ts.goBack}"]`)).toBeNull();

			await act(async () => {
				resolveSettings({
					default: () => h('div', { 'data-testid': 'settings-loaded' },
						h(PakkiPageHeader, { metadata: { title: 'Settings' } }),
					),
				});
				await Promise.resolve();
			});
			expect(container.querySelector(`[data-testid="settings-loaded"] button[aria-label="${i18n.ts.goBack}"]`)).not.toBeNull();
		} finally {
			for (const dispose of disposers) dispose();
		}
	});

	test('keeps wideLayout, chromeless, right rail, and scrollTop aligned with shownReactRoute while lazy destinations suspend', async () => {
		initRouter();
		navigateTo('/normal-home', { mode: 'replace' });

		let resolveWide!: (mod: { default: () => ReturnType<typeof h> }) => void;
		let resolveChromeless!: (mod: { default: () => ReturnType<typeof h> }) => void;
		const LazyWide = lazy(() => new Promise<{ default: () => ReturnType<typeof h> }>((resolve) => {
			resolveWide = resolve;
		}));
		const LazyChromeless = lazy(() => new Promise<{ default: () => ReturnType<typeof h> }>((resolve) => {
			resolveChromeless = resolve;
		}));

		let chromeMounts = 0;

		function ChromeProbe() {
			useEffect(() => {
				chromeMounts += 1;
			}, []);

			return h('div', { 'data-testid': 'global-chrome-probe' });
		}

		const disposers = [
			registerPakkiReactRoute({
				id: 'test-defer-normal',
				match: (p) => (p === '/normal-home' ? {} : null),
				render: () => h('div', { 'data-testid': 'normal-home' }),
			}),
			registerPakkiReactRoute({
				id: 'test-defer-wide',
				wide: true,
				match: (p) => (p === '/explore' ? {} : null),
				render: () => h(LazyWide),
			}),
			registerPakkiReactRoute({
				id: 'test-defer-chromeless',
				chromeless: true,
				match: (p) => (p === '/chromeless-dest' ? {} : null),
				render: () => h(LazyChromeless),
			}),
		];

		try {
			const { bridge, container, updateSnapshot } = await mountPakkiApp(makeSnapshot({
				viewport: 'desktop',
				fullPath: '/normal-home',
				isTimelineRoute: false,
			}), {
				deferRouteScroll: true,
				renderGlobalChrome: () => h(ChromeProbe),
			});

			const shellEl = container.querySelector<HTMLElement>('[data-pakki-shell="true"]')!;
			let currentScrollTop = 640;
			Object.defineProperty(shellEl, 'clientHeight', { get: () => 800, configurable: true });
			Object.defineProperty(shellEl, 'scrollHeight', { get: () => 2400, configurable: true });
			Object.defineProperty(shellEl, 'scrollTop', {
				get: () => currentScrollTop,
				set: (v: number) => { currentScrollTop = v; },
				configurable: true,
			});

			const rightRailHidden = () => [...container.querySelectorAll<HTMLElement>('[data-pakki-shell="true"] aside')].at(-1)?.getAttribute('aria-hidden') ?? null;
			const exploreNavBtn = () => container.querySelector<HTMLButtonElement>('[data-pakki-nav-id="explore"]');
			const exploreNavCurrent = () => exploreNavBtn()?.getAttribute('aria-current') ?? null;
			expect(rightRailHidden()).toBeNull();
			expect(exploreNavCurrent()).toBeNull();
			expect(container.querySelector('[data-pakki-chromeless="true"]')).toBeNull();
			expect(chromeMounts).toBe(1);

			// Navigate to lazy wide /explore: right rail and scrollTop must stay intact until commit,
			// while the nav highlight moves immediately with a pending marker; duplicate nav must not pollute
			// the first /explore entry's scrollCache with /normal-home's 640px offset.
			await act(async () => {
				navigateTo('/explore', { mode: 'push' });
				updateSnapshot({ fullPath: '/explore', isTimelineRoute: false });
			});
			expect(rightRailHidden()).toBeNull();
			expect(exploreNavCurrent()).toBe('page');
			expect(exploreNavBtn()?.getAttribute('data-pakki-nav-pending')).toBe('true');
			expect(currentScrollTop).toBe(640);

			// Clicking the pending target nav item again must be a no-op (no duplicate navigate, no scrollToTop).
			const navigateSpy = vi.mocked(bridge.actions.navigate);
			navigateSpy.mockClear();
			await act(async () => {
				exploreNavBtn()?.click();
			});
			expect(navigateSpy).not.toHaveBeenCalled();
			expect(currentScrollTop).toBe(640);

			await act(async () => {
				navigateTo('/explore', { mode: 'push' });
				updateSnapshot({ fullPath: '/explore', isTimelineRoute: false });
			});
			expect(currentScrollTop).toBe(640);

			await act(async () => {
				resolveWide({ default: () => h('div', { 'data-testid': 'wide-loaded' }) });
				await Promise.resolve();
			});
			expect(container.querySelector('[data-testid="wide-loaded"]')).not.toBeNull();
			expect(rightRailHidden()).toBe('true');
			expect(exploreNavCurrent()).toBe('page');
			expect(exploreNavBtn()?.getAttribute('data-pakki-nav-pending')).toBeNull();
			expect(currentScrollTop).toBe(0);

			// Back to the first /explore entry must stay at 0 (not polluted with /normal-home's 640px).
			await act(async () => {
				window.history.back();
				window.dispatchEvent(new window.PopStateEvent('popstate', { state: window.history.state }));
				await new Promise((r) => window.requestAnimationFrame(r));
			});
			expect(currentScrollTop).toBe(0);

			// Same-path push + back restores saved scroll position even though fullPath stays '/explore'.
			currentScrollTop = 480;
			await act(async () => {
				navigateTo('/explore', { mode: 'push' });
				updateSnapshot({ fullPath: '/explore', isTimelineRoute: false });
			});
			expect(currentScrollTop).toBe(0);
			await act(async () => {
				window.history.back();
				window.dispatchEvent(new window.PopStateEvent('popstate', { state: window.history.state }));
				await new Promise((r) => window.requestAnimationFrame(r));
			});
			expect(currentScrollTop).toBe(480);

			// Navigate to lazy chromeless destination: shell must not flip chromeless before commit,
			// and global chrome must remain mounted across normal -> chromeless -> normal transitions.
			currentScrollTop = 320;
			await act(async () => {
				navigateTo('/chromeless-dest', { mode: 'push' });
				updateSnapshot({ fullPath: '/chromeless-dest', isTimelineRoute: false });
			});
			expect(container.querySelector('[data-pakki-chromeless="true"]')).toBeNull();
			expect(currentScrollTop).toBe(320);

			await act(async () => {
				resolveChromeless({ default: () => h('div', { 'data-testid': 'chromeless-loaded' }) });
				await Promise.resolve();
			});
			expect(container.querySelector('[data-pakki-chromeless="true"]')).not.toBeNull();
			expect(container.querySelector('[data-testid="chromeless-loaded"]')).not.toBeNull();
			expect(container.querySelector('[data-testid="global-chrome-probe"]')).not.toBeNull();
			expect(chromeMounts).toBe(1);

			// Navigating back from chromeless to normal shell must preserve and restore the saved scroll offset.
			await act(async () => {
				window.history.back();
				window.dispatchEvent(new window.PopStateEvent('popstate', { state: window.history.state }));
				updateSnapshot({ fullPath: '/explore', isTimelineRoute: false });
			});
			const restoredShell = container.querySelector<HTMLElement>('[data-pakki-shell="true"]')!;
			let restoredScrollTop = 0;
			Object.defineProperty(restoredShell, 'clientHeight', { get: () => 800, configurable: true });
			Object.defineProperty(restoredShell, 'scrollHeight', { get: () => 2400, configurable: true });
			Object.defineProperty(restoredShell, 'scrollTop', {
				get: () => restoredScrollTop,
				set: (v: number) => { restoredScrollTop = v; },
				configurable: true,
			});
			await act(async () => {
				restoredShell.appendChild(window.document.createElement('div'));
				await new Promise((r) => window.requestAnimationFrame(r));
			});
			expect(restoredScrollTop).toBe(320);
			expect(chromeMounts).toBe(1);
		} finally {
			for (const dispose of disposers) dispose();
			bindShellScrollElement(null);
			navigateTo('/', { mode: 'replace' });
		}
	});

	test('keeps search centered across chatAvailable, non-chat signed-in, and visitor mobile docks', async () => {
		const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		const labelsOf = () => Array.from(container.querySelectorAll<HTMLButtonElement>('[data-pakki-mobile-dock] button'))
			.map((btn) => btn.getAttribute('aria-label'));

		expect(labelsOf()).toEqual([
			i18n.ts.timeline,
			i18n.ts.explore,
			i18n.ts.search,
			i18n.ts.notifications,
			i18n.ts.directMessage_short,
		]);

		await act(async () => {
			updateSnapshot({
				user: { ...makeSnapshot().user!, chatAvailable: false },
			});
		});
		expect(labelsOf()).toEqual([
			i18n.ts.timeline,
			i18n.ts.explore,
			i18n.ts.search,
			i18n.ts.notifications,
			i18n.ts.profile,
		]);

		await act(async () => {
			updateSnapshot({ user: null });
		});
		expect(labelsOf()).toEqual([
			i18n.ts.timeline,
			i18n.ts.explore,
			i18n.ts.search,
			i18n.ts.announcements,
			i18n.ts.instanceInfo,
		]);
	});

	test('supports collapsible more folder in side drawer with long-press folder reorder and dragging items into and out of more', async () => {
		vi.useFakeTimers();
		try {
			const moreFolder = {
				id: 'more',
				label: i18n.ts.more,
				icon: 'ti ti-dots',
				indicated: true,
				children: [
					{ id: 'clips', label: i18n.ts.clip, icon: 'ti ti-paperclip', to: '/my/clips' },
					{ id: 'favorites', label: i18n.ts.favorites, icon: 'ti ti-star', to: '/my/favorites' },
					{ id: 'channels', label: i18n.ts.channel, icon: 'ti ti-device-tv', to: '/channels' },
					{ id: 'games', label: i18n.ts._pakki.games, icon: 'ti ti-device-gamepad-2', to: '/games' },
					{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about' },
				],
			};
			const { container, actions } = await mountPakkiApp(makeSnapshot({
				viewport: 'desktop',
				navSecondary: [
					{ id: 'lists', label: i18n.ts.lists, icon: 'ti ti-list', to: '/my/lists' },
					{ id: 'drive', label: i18n.ts.drive, icon: 'ti ti-cloud', to: '/my/drive' },
					moreFolder,
					{ id: 'clearCache', label: i18n.ts.clearCache, icon: 'ti ti-trash', actionId: 'clearCache' },
				],
			}));

			const avatarTrigger = container.querySelector<HTMLButtonElement>('button[data-pakki-drawer-trigger="true"]')!;
			await act(async () => { avatarTrigger.click(); });

			const drawer = container.querySelector<HTMLElement>('[data-pakki-drawer="true"]')!;
			const navList = container.querySelector<HTMLElement>('[data-pakki-nav-list="true"]')!;
			const listsBtn = drawer.querySelector<HTMLElement>('[data-pakki-drawer-nav-id="lists"]')!;
			const driveBtn = drawer.querySelector<HTMLElement>('[data-pakki-drawer-nav-id="drive"]')!;
			const moreWrap = drawer.querySelector<HTMLElement>('[data-pakki-drawer-more="true"]')!;
			const moreHeader = drawer.querySelector<HTMLElement>('[data-pakki-drawer-more-header="true"]')!;
			const clearBtn = drawer.querySelector<HTMLElement>('[data-pakki-drawer-nav-id="clearCache"]')!;
			const primaryButtons = Array.from(navList.querySelectorAll<HTMLElement>('[data-pakki-nav-id]'));
			primaryButtons.forEach((btn, idx) => {
				mockRect(btn, 46 + idx * 42, 84 + idx * 42, 324, 516);
			});

			expect(moreWrap.getAttribute('data-pakki-drawer-more-open')).toBe('false');
			expect(moreHeader.getAttribute('aria-expanded')).toBe('false');

			// 1. Drop an item directly onto collapsed "more" center zone -> moves into more
			mockRect(drawer, 0, 640, 0, 300);
			mockRect(navList, 40, 360, 320, 520);
			mockRect(listsBtn, 120, 156, 12, 288);
			mockRect(driveBtn, 158, 194, 12, 288);
			mockRect(moreWrap, 196, 232, 12, 288);
			mockRect(moreHeader, 196, 232, 12, 288);
			mockRect(clearBtn, 234, 270, 12, 288);

			dispatchPointerEvent(driveBtn, 'pointerdown', { pointerType: 'touch', clientX: 100, clientY: 176 });
			act(() => vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 10));
			act(() => {
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 100, clientY: 214 });
				dispatchPointerEvent(window, 'pointerup', { pointerType: 'touch', clientX: 100, clientY: 214 });
				vi.advanceTimersByTime(500);
			});
			expect(actions.moveNavToMore).toHaveBeenCalledWith('drive', null, 'after', false);

			// 2. Click "more" header to expand -> children render, then drag "channels" out to top-level drawer before "lists"
			await act(async () => {
				dispatchPointerEvent(moreHeader, 'pointerdown', { pointerType: 'touch', clientX: 100, clientY: 214 });
				dispatchPointerEvent(moreHeader, 'pointerup', { pointerType: 'touch', clientX: 100, clientY: 214 });
				moreHeader.click();
			});
			expect(moreWrap.getAttribute('data-pakki-drawer-more-open')).toBe('true');
			expect(moreHeader.getAttribute('aria-expanded')).toBe('true');

			const clipsChild = drawer.querySelector<HTMLElement>('[data-pakki-more-nav-id="clips"]')!;
			const favoritesChild = drawer.querySelector<HTMLElement>('[data-pakki-more-nav-id="favorites"]')!;
			const channelsChild = drawer.querySelector<HTMLElement>('[data-pakki-more-nav-id="channels"]')!;
			const gamesChild = drawer.querySelector<HTMLElement>('[data-pakki-more-nav-id="games"]')!;
			const aboutChild = drawer.querySelector<HTMLElement>('[data-pakki-more-nav-id="about"]')!;

			mockRect(moreWrap, 196, 426, 12, 288);
			mockRect(clipsChild, 236, 272, 24, 284);
			mockRect(favoritesChild, 274, 310, 24, 284);
			mockRect(channelsChild, 312, 348, 24, 284);
			mockRect(gamesChild, 350, 386, 24, 284);
			mockRect(aboutChild, 388, 424, 24, 284);
			mockRect(clearBtn, 428, 464, 12, 288);

			dispatchPointerEvent(channelsChild, 'pointerdown', { pointerType: 'touch', clientX: 100, clientY: 330 });
			act(() => vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 10));
			act(() => {
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 100, clientY: 126 });
				dispatchPointerEvent(window, 'pointerup', { pointerType: 'touch', clientX: 100, clientY: 126 });
			});
			expect(actions.reorderDrawerNav).toHaveBeenCalledWith('channels', 'lists', 'before');

			// 3. Drag "games" out of expanded "more" directly onto desktop primary rail
			dispatchPointerEvent(gamesChild, 'pointerdown', { pointerType: 'touch', clientX: 100, clientY: 368 });
			act(() => vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 10));
			act(() => {
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 400, clientY: 158 });
				dispatchPointerEvent(window, 'pointerup', { pointerType: 'touch', clientX: 400, clientY: 158 });
				vi.advanceTimersByTime(500);
			});
			expect(actions.addNavPrimaryItem).toHaveBeenCalledWith('games', 'settings', 'before');

			// 4. Long-press drag the "more" folder header itself -> auto-collapses and reorders before "lists"
			vi.mocked(actions.reorderDrawerNav).mockClear();
			dispatchPointerEvent(moreHeader, 'pointerdown', { pointerType: 'touch', clientX: 100, clientY: 214 });
			act(() => {
				mockRect(moreWrap, 196, 232, 12, 288);
				vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 10);
			});
			expect(moreWrap.getAttribute('data-pakki-drawer-more-open')).toBe('false');
			act(() => {
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 100, clientY: 124 });
				dispatchPointerEvent(window, 'pointerup', { pointerType: 'touch', clientX: 100, clientY: 124 });
			});
			expect(actions.reorderDrawerNav).toHaveBeenCalledWith('more', 'lists', 'before');
		} finally {
			vi.useRealTimers();
		}
	});

	test('bypasses useDeferredValue for eager and prewarmed lazy routes, restores timeline on desktop rail, and routes visitors to /timeline', async () => {
		const LazyPrewarmed = lazyNamedExport(
			async () => ({ PrewarmedPage: () => h('div', { 'data-testid': 'prewarmed-page' }, 'Ready') }),
			'PrewarmedPage',
		);
		await LazyPrewarmed.preload();
		const commits: string[] = [];
		const disposers = [
			registerPakkiReactRoute({
				id: 'test-ready-home',
				match: (p) => (p === '/' || p === '/timeline' ? {} : null),
				render: () => h('div', { 'data-testid': 'ready-home' }),
			}),
			registerPakkiReactRoute({
				id: 'test-ready-prewarmed',
				match: (p) => (p === '/explore' ? {} : null),
				render: () => h(LazyPrewarmed),
			}),
		];
		try {
			expect(isPakkiRouteReadySync({
				entry: {
					id: 'test-ready-prewarmed',
					match: () => ({}),
					render: () => h(LazyPrewarmed),
				},
				params: {},
				context: { pathname: '/explore', fullPath: '/explore', query: new URLSearchParams(), hash: '' },
			})).toBe(true);

			const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot({
				viewport: 'desktop',
				fullPath: '/timeline?src=local',
				isTimelineRoute: true,
			}), {
				onShownRouteCommit: (path) => commits.push(path),
			});

			const timelineBtn = container.querySelector<HTMLButtonElement>('[data-pakki-nav-id="timeline"]')!;
			const exploreBtn = container.querySelector<HTMLButtonElement>('[data-pakki-nav-id="explore"]')!;
			expect(timelineBtn.getAttribute('aria-current')).toBe('page');
			expect(commits).toEqual(['/timeline?src=local']);

			await act(async () => {
				updateSnapshot({ fullPath: '/explore', isTimelineRoute: false });
			});
			expect(container.querySelector('[data-pakki-route-loading="true"]')).toBeNull();
			expect(container.querySelector('[data-testid="prewarmed-page"]')).not.toBeNull();
			expect(exploreBtn.getAttribute('aria-current')).toBe('page');
			expect(exploreBtn.getAttribute('data-pakki-nav-pending')).toBeNull();
			expect(commits).toEqual(['/timeline?src=local', '/explore']);

			await act(async () => {
				timelineBtn.click();
			});
			expect(actions.navigate).toHaveBeenCalledExactlyOnceWith('/', { mode: 'peer', restoreTimeline: true });

			const visitor = await mountPakkiApp(makeSnapshot({
				viewport: 'mobile',
				user: null,
				fullPath: '/explore',
				isTimelineRoute: false,
			}));
			const visitorHomeBtn = visitor.container.querySelector<HTMLButtonElement>('[data-pakki-mobile-dock] button')!;
			await act(async () => {
				visitorHomeBtn.click();
			});
			expect(visitor.actions.navigate).toHaveBeenCalledExactlyOnceWith('/timeline', { mode: 'peer', restoreTimeline: true });
		} finally {
			for (const dispose of disposers) dispose();
		}
	});
});
