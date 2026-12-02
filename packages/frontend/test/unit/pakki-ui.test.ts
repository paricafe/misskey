/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import type { Root } from 'react-dom/client';
import type { PakkiBridge, PakkiBridgeActions, PakkiCommandItem, PakkiSlotTargets, PakkiSnapshot } from '@/ui/pakki/types.js';
import { i18n } from '@/i18n.js';
import { h } from '@/ui/pakki/h.js';
import { PakkiApp } from '@/ui/pakki/PakkiApp.js';
import {
	classifyViewport,
	filterCommandItems,
	isRouteActive,
	isTimelinePath,
	resolveSearchTarget,
	shouldUseWideLayout,
} from '@/ui/pakki/layout-rules.js';

const uiModeSpies = vi.hoisted(() => ({
	setItem: vi.fn(),
	unisonReload: vi.fn(),
}));

vi.mock('@/local-storage.js', () => ({
	miLocalStorage: {
		getItem: vi.fn(() => null),
		setItem: uiModeSpies.setItem,
		removeItem: vi.fn(),
	},
}));

vi.mock('@/utility/unison-reload.js', () => ({
	unisonReload: uiModeSpies.unisonReload,
}));

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		realtimeMode: true,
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
				badge: '3',
			},
			{ id: 'settings', label: i18n.ts.settings, icon: 'ti ti-settings', to: '/settings' },
		],
		navSecondary: [
			{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about' },
			{ id: 'lookup', label: i18n.ts.lookup, icon: 'ti ti-world-search', actionId: 'lookup' },
		],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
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
		openCompose: vi.fn().mockResolvedValue(undefined),
		publishQuickNote: vi.fn().mockResolvedValue(true),
		switchUi: vi.fn(),
		toggleDarkMode: vi.fn().mockResolvedValue(undefined),
		toggleRealtimeMode: vi.fn(),
		setTimelineSrc: vi.fn(),
		toggleTimelineFilter: vi.fn(),
		reloadTimeline: vi.fn(),
		openListsMenu: vi.fn().mockResolvedValue(undefined),
		openAntennasMenu: vi.fn().mockResolvedValue(undefined),
		openChannelsMenu: vi.fn().mockResolvedValue(undefined),
		openAccountMenu: vi.fn().mockResolvedValue(undefined),
		openInstanceMenu: vi.fn(),
		openLaunchPad: vi.fn().mockResolvedValue(undefined),
		openLookup: vi.fn().mockResolvedValue(undefined),
		openToolsMenu: vi.fn(),
		clearCache: vi.fn().mockResolvedValue(undefined),
		openWidgetsDrawer: vi.fn(),
		openSignin: vi.fn().mockResolvedValue(undefined),
		openSignup: vi.fn().mockResolvedValue(undefined),
		loadTrends: vi.fn().mockResolvedValue([
			{ tag: 'misskey', chart: [1, 3, 2, 5], usersCount: 12 },
		]),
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
	uiModeSpies.setItem.mockReset();
	uiModeSpies.unisonReload.mockReset();
	vi.restoreAllMocks();
});

async function mountPakkiApp(snapshot: PakkiSnapshot) {
	const mock = createMockBridge(snapshot);
	let latestSlots: PakkiSlotTargets = { page: null, banners: null, widgets: null };
	const container = window.document.createElement('div');
	window.document.body.appendChild(container);
	mountedContainer = container;
	const root = createRoot(container);
	mountedRoot = root;

	await act(async () => {
		root.render(h(PakkiApp, {
			bridge: mock.bridge,
			onSlotsReady: (slots) => {
				latestSlots = slots;
			},
		}));
	});

	return {
		...mock,
		container,
		getSlots: () => latestSlots,
	};
}

describe('ui-modes', () => {
	test('maps raw ui storage values and switches to Pakki cleanly', async () => {
		const { createSwitchUiMenuItems, getCurrentUiMode, switchUiMode } = await import('@/ui/ui-modes.js');

		expect(getCurrentUiMode(null)).toBe('default');
		expect(getCurrentUiMode('default')).toBe('default');
		expect(getCurrentUiMode('deck')).toBe('deck');
		expect(getCurrentUiMode('pakki')).toBe('pakki');

		const items = createSwitchUiMenuItems('pakki');
		expect(items).toHaveLength(3);
		expect(items.map((item) => 'active' in item ? item.active : false)).toEqual([false, false, true]);

		switchUiMode('pakki');
		expect(uiModeSpies.setItem).toHaveBeenCalledWith('ui', 'pakki');
		expect(uiModeSpies.unisonReload).toHaveBeenCalledOnce();
	});
});

describe('layout-rules', () => {
	test('classifies timeline paths, wide routes, viewports, and active routes', () => {
		expect(isTimelinePath('/')).toBe(true);
		expect(isTimelinePath('/timeline?foo=1')).toBe(true);
		expect(isTimelinePath('/explore')).toBe(false);

		expect(shouldUseWideLayout('/', false, false)).toBe(false);
		expect(shouldUseWideLayout('/settings/profile', false, false)).toBe(true);
		expect(shouldUseWideLayout('/admin/users', false, false)).toBe(true);
		expect(shouldUseWideLayout('/chat/room/1', false, false)).toBe(true);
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
		expect(resolveSearchTarget('https://misskey.io/notes/123')).toEqual({ kind: 'lookup', query: 'https://misskey.io/notes/123' });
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
	test('preserves teleport slot DOM node identity across route and wide-layout transitions', async () => {
		const { container, getSlots, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const initialSlots = getSlots();
		expect(initialSlots.page).toBeInstanceOf(HTMLDivElement);
		expect(initialSlots.banners).toBeInstanceOf(HTMLDivElement);
		expect(initialSlots.widgets).toBeInstanceOf(HTMLDivElement);
		expect(container.textContent).toContain('#misskey');

		await act(async () => {
			updateSnapshot({
				fullPath: '/settings/profile',
				isTimelineRoute: false,
			});
		});

		const afterSlots = getSlots();
		expect(afterSlots.page).toBe(initialSlots.page);
		expect(afterSlots.banners).toBe(initialSlots.banners);
		expect(afterSlots.widgets).toBe(initialSlots.widgets);
		expect(container.querySelector('[role="tablist"]')).toBeNull();
	});

	test('remounts PakkiTopBar cleanly across timeline route toggles and switches desktop/mobile viewport', async () => {
		const { container, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const shellEl = container.querySelector('[data-pakki-viewport]');
		expect(shellEl?.getAttribute('data-pakki-viewport')).toBe('desktop');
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
		expect(container.querySelector('button[data-testid="open-post-form"]')).not.toBeNull();
		expect(container.querySelector(`button[aria-label="${i18n.ts.menu}"][aria-expanded]`)).not.toBeNull();
	});

	test('dispatches navigation, timeline tabs, filters, and quick composer submission', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot());

		const exploreBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.explore}"]`);
		expect(exploreBtn).not.toBeNull();
		await act(async () => {
			exploreBtn?.click();
		});
		expect(actions.navigate).toHaveBeenCalledWith('/explore');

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

		const textarea = container.querySelector<HTMLTextAreaElement>('textarea[data-pakki-quick-composer-input="true"]');
		const submitBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-quick-submit="true"]');
		expect(textarea).not.toBeNull();
		expect(submitBtn?.disabled).toBe(true);

		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
		await act(async () => {
			setter?.call(textarea, 'Hello from Pakki');
			textarea?.dispatchEvent(new Event('input', { bubbles: true }));
		});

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
		expect(textarea?.value).toBe('');

		const expandBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts._pakki.openFullComposer}"]`);
		await act(async () => {
			expandBtn?.click();
		});
		expect(actions.openCompose).toHaveBeenCalledWith({
			initialText: undefined,
			initialCw: undefined,
			initialVisibility: 'public',
			initialLocalOnly: false,
		});
	});

	test('supports UI switching, command palette shortcuts, visitor state, and mobile drawer', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot());

		const moreBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.more}"]`);
		await act(async () => {
			moreBtn?.click();
		});
		const deckBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="group"] button'))
			.find((btn) => btn.textContent === i18n.ts.deck);
		expect(deckBtn).not.toBeNull();
		await act(async () => {
			deckBtn?.click();
		});
		expect(actions.switchUi).toHaveBeenCalledWith('deck');

		await act(async () => {
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
		});
		const dialog = container.querySelector('[role="dialog"]');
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
		expect(container.querySelector('textarea[data-pakki-quick-composer-input="true"]')).toBeNull();
		const loginBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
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
		const menuBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.menu}"][aria-expanded]`);
		await act(async () => {
			menuBtn?.click();
		});
		expect(container.textContent).toContain('88');
		expect(container.textContent).toContain('15');
	});

	test('passes resolved URL query to openLookup and shows announcements button on visitor mobile bottom bar', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot());

		const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]');
		expect(searchInput).not.toBeNull();
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		await act(async () => {
			setter?.call(searchInput, 'https://misskey.io/notes/123');
			searchInput?.dispatchEvent(new Event('input', { bubbles: true }));
		});
		const searchForm = searchInput?.closest('form');
		await act(async () => {
			searchForm?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		});
		expect(actions.openLookup).toHaveBeenCalledWith('https://misskey.io/notes/123');

		await act(async () => {
			updateSnapshot({ viewport: 'mobile', user: null, isTimelineRoute: false });
		});
		const annBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.announcements}"]`);
		expect(annBtn).not.toBeNull();
		await act(async () => {
			annBtn?.click();
		});
		expect(actions.navigate).toHaveBeenCalledWith('/announcements');
	});
});
