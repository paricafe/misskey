/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { ref } from 'vue';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { compile, themeProps, validateTheme } from '@@/js/theme.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import type { Root } from 'react-dom/client';
import type { PakkiBridge, PakkiBridgeActions, PakkiCommandItem, PakkiSlotTargets, PakkiSnapshot } from '@pakki/core/types.js';
import { PAKKI_DARK_THEME, PAKKI_LIGHT_THEME, getPakkiBootThemeCache, getPakkiTheme } from '@pakki/core/pakki-palette.js';
import { setPakkiI18n } from '@pakki/core/runtime.js';
import {
	clampPakkiDrawerOffset,
	resolvePakkiDrawerWidth,
	shouldOpenPakkiDrawerOnRelease,
} from '@pakki/shell/drawer-gesture.js';
import { i18n } from '@/i18n.js';
import { h } from '@pakki/shell/h.js';
import { instance } from '@/instance.js';
import { prefer } from '@/preferences.js';
import {
	DEFAULT_PAKKI_PRIMARY_NAV_IDS,
	addItemToPrimaryNav,
	buildNavItems,
	buildTimelineTabs,
	groupSecondaryNavItems,
	removeItemFromPrimaryNav,
	reorderDrawerNavIds,
	reorderPrimaryNav,
} from '@/ui/pakki/nav-model.js';
import { PAKKI_NAV_LONG_PRESS_MS, PAKKI_NAV_SLOT_HYSTERESIS_PX, resolveGapFreeSlotTarget } from '@pakki/shell/use-pakki-nav-drag.js';
import { PakkiApp } from '@pakki/shell/PakkiApp.js';
import {
	PAKKI_DEFAULT_REACTION,
	PAKKI_LONG_PRESS_MS,
	PAKKI_MOVE_CANCEL_PX,
	isPakkiHeartReaction,
	usePakkiReactButton,
} from '@/composables/use-pakki-react-button.js';
import {
	resetPakkiRenoteTracker,
	smallerRenoteVisibility,
	usePakkiRenote,
} from '@/composables/use-pakki-renote.js';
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
} from '@pakki/shell/layout-rules.js';
import { openInstanceMenu } from '@/ui/_common_/common.js';
import * as os from '@/os.js';
import { mainRouter, getInAppHistoryDepth, navigatePeerRoot, goBackInApp } from '@/router.js';

setPakkiI18n(i18n);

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
		toggleTimelineFilter: vi.fn(),
		reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn().mockResolvedValue({
			lists: [{ id: 'l1', name: 'Artists' }],
			antennas: [{ id: 'a1', name: 'Rust News' }],
		}),
		togglePinnedList: vi.fn().mockResolvedValue(undefined),
		togglePinnedAntenna: vi.fn().mockResolvedValue(undefined),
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
	let latestSlots: PakkiSlotTargets = { page: null, banners: null };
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
		expect(getCurrentUiMode('pakki-standalone')).toBe('pakki-standalone');

		const items = createSwitchUiMenuItems('pakki');
		expect(items).toHaveLength(4);
		expect(items.map((item) => 'active' in item ? item.active : false)).toEqual([false, false, true, false]);

		const standaloneItems = createSwitchUiMenuItems('pakki-standalone');
		expect(standaloneItems.map((item) => 'active' in item ? item.active : false)).toEqual([false, false, false, true]);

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

	test('groups secondary nav items across feeds, personal, and more buckets', () => {
		const grouped = groupSecondaryNavItems([
			{ id: 'about', label: 'About', icon: 'ti ti-info-circle', to: '/about' },
			{ id: 'lists', label: 'Lists', icon: 'ti ti-list', to: '/my/lists', group: 'feeds' },
			{ id: 'drive', label: 'Drive', icon: 'ti ti-cloud', to: '/my/drive', group: 'personal' },
			{ id: 'antennas', label: 'Antennas', icon: 'ti ti-antenna', to: '/my/antennas', group: 'feeds' },
		]);
		expect(grouped.map((bucket) => bucket.map((item) => item.id))).toEqual([
			['lists', 'antennas'],
			['drive'],
			['about'],
		]);

		const signedInUser = {
			username: 'alice',
			isAdmin: false,
			isModerator: false,
			hasUnreadNotification: false,
			unreadNotificationsCount: 4,
			hasUnreadChatMessages: false,
			hasPendingReceivedFollowRequest: false,
			hasUnreadAnnouncement: false,
			policies: {
				chatAvailability: 'available',
				ltlAvailable: true,
				gtlAvailable: true,
			},
		} as never;
		const nav = buildNavItems(signedInUser);
		const notifItem = nav.primary.find((item) => item.id === 'notifications');
		expect(notifItem?.indicated).toBe(true);
		expect(notifItem?.badge).toBeUndefined();
		const allIds = [...nav.primary, ...nav.secondary].map((item) => item.id);
		for (const banned of ['channels', 'pages', 'gallery', 'play', 'games', 'achievements', 'tools', 'lookup', 'launchPad', 'widgets', 'qr']) {
			expect(allIds).not.toContain(banned);
		}
		const targetInstance = instance as { federation?: string; policies?: { ltlAvailable: boolean; gtlAvailable: boolean } };
		const prevFederation = targetInstance.federation;
		const prevPolicies = targetInstance.policies;
		const preferMap = prefer.r as unknown as Record<string, unknown>;
		const prevLists = preferMap.pinnedUserLists;
		const prevAntennas = preferMap.pinnedAntennas;
		targetInstance.federation = 'all';
		targetInstance.policies = { ltlAvailable: true, gtlAvailable: true };
		preferMap.pinnedUserLists = ref([{ id: 'l1', name: 'Artists' }]);
		preferMap.pinnedAntennas = ref([{ id: 'a1', name: 'Rust News' }]);
		try {
			const chatFallbackNav = buildNavItems({
				...(signedInUser as Record<string, unknown>),
				policies: {
					chatAvailability: 'unavailable',
					ltlAvailable: true,
					gtlAvailable: true,
				},
			} as never);
			expect(chatFallbackNav.primary.some((item) => item.id === 'chat')).toBe(true);
			targetInstance.federation = 'none';
			const chatDisabledNav = buildNavItems({
				...(signedInUser as Record<string, unknown>),
				policies: {
					chatAvailability: 'unavailable',
					ltlAvailable: true,
					gtlAvailable: true,
				},
			} as never);
			expect(chatDisabledNav.primary.some((item) => item.id === 'chat')).toBe(false);
			targetInstance.federation = 'all';

			const tabs = buildTimelineTabs(signedInUser).map((tab) => tab.key);
			expect(tabs).toContain('local');
			expect(tabs).toContain('global');
			expect(tabs).not.toContain('social');
			expect(tabs).toContain('list:l1');
			expect(tabs).toContain('antenna:a1');
		} finally {
			if (prevLists !== undefined) preferMap.pinnedUserLists = prevLists;
			else delete preferMap.pinnedUserLists;
			if (prevAntennas !== undefined) preferMap.pinnedAntennas = prevAntennas;
			else delete preferMap.pinnedAntennas;
			targetInstance.federation = prevFederation;
			targetInstance.policies = prevPolicies;
		}
	});
});

describe('PakkiApp React 19 shell', () => {
	test('preserves teleport slot DOM node identity across route and wide-layout transitions', async () => {
		const { container, getSlots, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const initialSlots = getSlots();
		expect(initialSlots.page).toBeInstanceOf(HTMLDivElement);
		expect(initialSlots.banners).toBeInstanceOf(HTMLDivElement);
		expect(container.querySelector('#pakki-widgets-slot')).toBeNull();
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
		expect(container.querySelector('[role="tablist"]')).toBeNull();
	});

	test('remounts PakkiTopBar cleanly across timeline route toggles and switches desktop/mobile viewport with 4-tab dock', async () => {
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
		expect(container.querySelector('textarea[data-pakki-quick-composer-input="true"]')).toBeNull();
		expect(container.querySelector('button[data-testid="open-post-form"]')).not.toBeNull();
		expect(container.querySelectorAll('[data-pakki-mobile-dock="true"] button')).toHaveLength(4);
		expect(container.querySelector('[data-pakki-mobile-dock="true"] .ti-menu-2')).toBeNull();
		expect(container.querySelector('[data-pakki-mobile-topbar="true"] button[data-pakki-drawer-trigger="true"]')).not.toBeNull();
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
		const listsMenuItem = Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'))
			.find((btn) => btn.textContent?.includes(i18n.ts.lists));
		expect(listsMenuItem).not.toBeNull();
		await act(async () => {
			listsMenuItem?.click();
		});
		expect(actions.openListsMenu).toHaveBeenCalledOnce();
		expect(Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'))
			.find((btn) => btn.textContent?.includes(i18n.ts.channel))).toBeUndefined();

		const composerSection = container.querySelector('[data-pakki-composer-expanded]');
		expect(composerSection?.getAttribute('data-pakki-composer-expanded')).toBe('false');
		expect(composerSection?.querySelectorAll('select').length).toBe(0);
		expect(composerSection?.querySelectorAll('button').length).toBe(0);

		const textarea = container.querySelector<HTMLTextAreaElement>('textarea[data-pakki-quick-composer-input="true"]');
		expect(textarea).not.toBeNull();
		await act(async () => {
			textarea?.focus();
		});
		expect(composerSection?.getAttribute('data-pakki-composer-expanded')).toBe('true');

		const submitBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-quick-submit="true"]');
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
		expect(composerSection?.getAttribute('data-pakki-composer-expanded')).toBe('false');

		await act(async () => {
			textarea?.click();
		});
		expect(composerSection?.getAttribute('data-pakki-composer-expanded')).toBe('true');
		const moreBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-composer-more="true"]');
		await act(async () => {
			moreBtn?.click();
		});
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
		expect(container.querySelector('textarea[data-pakki-quick-composer-input="true"]')).toBeNull();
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
		expect(drawerEl?.textContent).toContain('88');
		expect(drawerEl?.textContent).toContain('15');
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
		expect(isValidPollDraft({ choices: ['A', ''], multiple: false, expiredAfter: null })).toBe(false);
		expect(isValidPollDraft({ choices: ['A', 'A'], multiple: false, expiredAfter: null })).toBe(false);
		expect(isValidPollDraft({ choices: ['One', 'Two'], multiple: true, expiredAfter: 3600000 })).toBe(true);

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
			poll: { choices: ['Yes', 'No'], multiple: false, expiredAfter: null },
			submitting: false,
			uploading: true,
		})).toBe(false);
	});

	test('supports full inline composer attachments, NSFW/ALT, polls, emoji, and reaction acceptance without mention or channel controls', async () => {
		const mockFile = {
			id: 'file-1',
			name: 'photo.png',
			type: 'image/png',
			url: 'https://example.com/photo.png',
			thumbnailUrl: 'https://example.com/photo.png',
			isSensitive: false,
			comment: null,
		};
		const { container, actions } = await mountPakkiApp(makeSnapshot());
		const textarea = container.querySelector<HTMLTextAreaElement>('textarea[data-pakki-quick-composer-input="true"]');
		await act(async () => {
			textarea?.focus();
		});
		const moreBtn = container.querySelector<HTMLButtonElement>('button[data-pakki-composer-more="true"]');
		await act(async () => {
			moreBtn?.click();
		});
		expect(container.querySelector(`button[aria-label="${i18n.ts.mention}"]`)).toBeNull();
		expect(container.querySelector(`select[aria-label="${i18n.ts.channel}"]`)).toBeNull();
		vi.mocked(actions.pickDriveFiles).mockResolvedValueOnce([mockFile]);

		const driveBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.attachFile} (${i18n.ts.fromDrive})"]`);
		await act(async () => {
			driveBtn?.click();
		});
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

	test('renders two-tier mobile header and hides mobile FAB on chat and settings routes', async () => {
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

		const initialTextarea = container.querySelector<HTMLTextAreaElement>('textarea[data-pakki-quick-composer-input="true"]');
		await act(async () => {
			initialTextarea?.focus();
		});

		const addRecipientBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.recipient}: ${i18n.ts.add}"]`);
		expect(addRecipientBtn).not.toBeNull();
		await act(async () => {
			addRecipientBtn?.click();
			await Promise.resolve();
		});
		expect(container.textContent).toContain('@bob');
		expect(container.querySelector(`button[aria-label="${i18n.ts._visibility.disableFederation}"]`)).toBeNull();

		const textarea = container.querySelector<HTMLTextAreaElement>('textarea[data-pakki-quick-composer-input="true"]');
		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
		await act(async () => {
			setter?.call(textarea, 'Direct note');
			textarea?.dispatchEvent(new Event('input', { bubbles: true }));
		});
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

	test('focuses quick composer on capture-phase "n" hotkey and stops propagation before document listeners', async () => {
		const { container, actions } = await mountPakkiApp(makeSnapshot());
		const docBubbleSpy = vi.fn();
		window.document.addEventListener('keydown', docBubbleSpy);

		try {
			await act(async () => {
				window.document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }));
			});
			const quickInput = container.querySelector<HTMLTextAreaElement>('textarea[data-pakki-quick-composer-input="true"]');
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

		await act(async () => {
			updateSnapshot({
				pinnedListIds: ['l1'],
				pinnedAntennaIds: ['a1'],
				timelineTabs: [
					...makeSnapshot().timelineTabs,
					{ key: 'list:l1', label: 'Artists', icon: 'ti ti-list' },
					{ key: 'antenna:a1', label: 'Rust News', icon: 'ti ti-antenna' },
				],
			});
		});
		expect(container.querySelector('[role="tablist"]')?.textContent).toContain('Artists');
		expect(container.querySelector('[role="tablist"]')?.textContent).toContain('Rust News');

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
				vi.advanceTimersByTime(360);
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
				vi.advanceTimersByTime(360);
			});
			underlyingBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			expect(underlyingClick).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('usePakkiRenote', () => {
	test('toggles renote state directly, hydrates server state, and guards failed calls', async () => {
		resetPakkiRenoteTracker();
		let count = 0;
		const checkServer = vi.fn().mockResolvedValue(false);
		const onCreate = vi.fn(async () => {
			count++;
			return true;
		});
		const onDelete = vi.fn(async () => {
			count = Math.max(0, count - 1);
			return true;
		});

		const state = usePakkiRenote({
			getNoteId: () => 'n1',
			getRenoteCount: () => count,
			canRenote: () => true,
			checkServerRenoteState: checkServer,
			onCreateRenote: onCreate,
			onDeleteRenote: onDelete,
		});

		expect(state.isRenoted.value).toBe(false);
		await state.toggle();
		expect(checkServer).not.toHaveBeenCalled();
		expect(onCreate).toHaveBeenCalledTimes(1);
		expect(state.isRenoted.value).toBe(true);

		await state.toggle();
		expect(onDelete).toHaveBeenCalledTimes(1);
		expect(state.isRenoted.value).toBe(false);

		resetPakkiRenoteTracker();
		count = 2;
		checkServer.mockResolvedValueOnce(true);
		const existingState = usePakkiRenote({
			getNoteId: () => 'n2',
			getRenoteCount: () => count,
			canRenote: () => true,
			checkServerRenoteState: checkServer,
			onCreateRenote: onCreate,
			onDeleteRenote: onDelete,
		});
		await existingState.toggle();
		expect(checkServer).toHaveBeenCalledTimes(1);
		expect(onDelete).toHaveBeenCalledTimes(2);
		expect(existingState.isRenoted.value).toBe(false);

		resetPakkiRenoteTracker();
		const pureOwn = usePakkiRenote({
			getNoteId: () => 'n3',
			getRenoteCount: () => 1,
			canRenote: () => true,
			initialIsMyPureRenote: true,
			checkServerRenoteState: checkServer,
			onCreateRenote: onCreate,
			onDeleteRenote: onDelete,
		});
		expect(pureOwn.isRenoted.value).toBe(true);
		await pureOwn.toggle();
		expect(onDelete).toHaveBeenCalledTimes(3);
		expect(pureOwn.isRenoted.value).toBe(false);

		const abortedCreate = vi.fn(async () => false);
		const abortedState = usePakkiRenote({
			getNoteId: () => 'n4',
			getRenoteCount: () => 0,
			canRenote: () => true,
			checkServerRenoteState: checkServer,
			onCreateRenote: abortedCreate,
			onDeleteRenote: onDelete,
		});
		await abortedState.toggle();
		expect(abortedState.isRenoted.value).toBe(false);

		expect(smallerRenoteVisibility('public', 'home')).toBe('home');
		expect(smallerRenoteVisibility('home', 'followers')).toBe('followers');
		expect(smallerRenoteVisibility('followers', 'specified')).toBe('specified');
	});
});

describe('usePakkiReactButton', () => {
	test('identifies heart variants and toggles quick heart/undo without long-press picker', () => {
		expect(isPakkiHeartReaction('❤️')).toBe(true);
		expect(isPakkiHeartReaction('❤')).toBe(true);
		expect(isPakkiHeartReaction('🎉')).toBe(false);
		expect(isPakkiHeartReaction(':blobcat@.:')).toBe(false);
		expect(isPakkiHeartReaction(null)).toBe(false);
		expect(PAKKI_DEFAULT_REACTION).toBe('❤️');

		vi.useFakeTimers();
		try {
			let myReaction: string | null = null;
			const onQuickHeart = vi.fn(() => {
				myReaction = PAKKI_DEFAULT_REACTION;
			});
			const onUndo = vi.fn(() => {
				myReaction = null;
			});
			const onOpenPicker = vi.fn();

			const handlers = usePakkiReactButton({
				getMyReaction: () => myReaction,
				canPickCustom: () => true,
				onQuickHeart,
				onUndo,
				onOpenPicker,
			});

			handlers.onClick({ stopPropagation: vi.fn() } as unknown as Event);
			expect(onQuickHeart).toHaveBeenCalledTimes(1);
			expect(onOpenPicker).not.toHaveBeenCalled();

			handlers.onPointerDown();
			vi.advanceTimersByTime(PAKKI_LONG_PRESS_MS + 50);
			handlers.onPointerEnd();
			expect(onOpenPicker).not.toHaveBeenCalled();

			myReaction = ':blobcat@.:';
			handlers.onClick({ stopPropagation: vi.fn() } as unknown as Event);
			expect(onUndo).toHaveBeenCalledTimes(1);
			expect(myReaction).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});
});

function dispatchPointerEvent(
	target: EventTarget,
	type: string,
	init: { pointerId?: number; pointerType?: string; button?: number; clientX?: number; clientY?: number } = {},
): void {
	const Ctor = (window.PointerEvent ?? window.MouseEvent) as typeof MouseEvent;
	const ev = new Ctor(type, {
		bubbles: true,
		cancelable: true,
		button: init.button ?? 0,
		clientX: init.clientX ?? 0,
		clientY: init.clientY ?? 0,
	}) as MouseEvent & { pointerId: number; pointerType: string };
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
	test('uses requested 8 default nav items and keeps primary and secondary disjoint', () => {
		expect(DEFAULT_PAKKI_PRIMARY_NAV_IDS).toEqual([
			'timeline',
			'explore',
			'announcements',
			'notifications',
			'chat',
			'followRequests',
			'profile',
			'settings',
		]);

		expect(reorderPrimaryNav(['timeline', 'explore', 'notifications', 'chat', 'profile'], 'chat', 'explore', 'before')).toEqual([
			'timeline', 'chat', 'explore', 'notifications', 'profile',
		]);
		expect(reorderPrimaryNav(['timeline', 'explore', 'notifications'], 'timeline', 'notifications', 'after')).toEqual([
			'explore', 'notifications', 'timeline',
		]);

		expect(addItemToPrimaryNav(['timeline', 'explore', 'notifications'], 'lists', 'explore', 'after')).toEqual([
			'timeline', 'explore', 'lists', 'notifications',
		]);
		expect(addItemToPrimaryNav(['timeline', 'explore'], 'lists')).toEqual(['timeline', 'explore', 'lists']);

		expect(removeItemFromPrimaryNav(['timeline', 'explore', 'notifications'], 'timeline')).toEqual([
			'timeline', 'explore', 'notifications',
		]);
		expect(removeItemFromPrimaryNav(['timeline', 'explore', 'notifications'], 'explore')).toEqual([
			'timeline', 'notifications',
		]);

		const oldChatAvailable = instance.federation;
		instance.federation = 'all';
		try {
			const defaultBuilt = buildNavItems(
				{
					username: 'alice',
					isAdmin: false,
					isModerator: false,
					hasUnreadNotification: false,
					unreadNotificationsCount: 0,
					hasUnreadChatMessages: false,
					hasPendingReceivedFollowRequest: false,
					hasUnreadAnnouncement: false,
					policies: { chatAvailability: 'available' },
				} as never,
				null,
			);
			expect(defaultBuilt.primary.map((item) => item.id)).toEqual(Array.from(DEFAULT_PAKKI_PRIMARY_NAV_IDS));
			const primarySet = new Set(defaultBuilt.primary.map((item) => item.id));
			expect(defaultBuilt.secondary.some((item) => primarySet.has(item.id))).toBe(false);

			const built = buildNavItems(
				{
					username: 'alice',
					isAdmin: false,
					isModerator: false,
					hasUnreadNotification: false,
					unreadNotificationsCount: 0,
					hasUnreadChatMessages: false,
					hasPendingReceivedFollowRequest: false,
					hasUnreadAnnouncement: false,
					policies: { chatAvailability: 'available' },
				} as never,
				['lists', 'explore'],
			);
			expect(built.primary.map((item) => item.id)).toEqual(['timeline', 'lists', 'explore']);
			expect(built.secondary.some((item) => item.id === 'lists')).toBe(false);
			expect(built.secondary.some((item) => item.id === 'chat')).toBe(true);
		} finally {
			instance.federation = oldChatAvailable;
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

	test('orders basic timelines ahead of pinned lists and antennas in buildTimelineTabs', () => {
		const targetInstance = instance as { policies?: { ltlAvailable: boolean; gtlAvailable: boolean } };
		const prevPolicies = targetInstance.policies;
		const preferMap = prefer.r as unknown as Record<string, unknown>;
		const prevLists = preferMap.pinnedUserLists;
		const prevAntennas = preferMap.pinnedAntennas;
		targetInstance.policies = { ltlAvailable: true, gtlAvailable: true };
		preferMap.pinnedUserLists = ref([{ id: 'list-1', name: 'List 1' }]);
		preferMap.pinnedAntennas = ref([{ id: 'ant-1', name: 'Antenna 1' }]);
		try {
			const tabs = buildTimelineTabs({ username: 'alice', policies: { ltlAvailable: true, gtlAvailable: true } } as never);
			expect(tabs[0]?.key).toBe('home');
			const firstPinnedIdx = tabs.findIndex((t) => t.key === 'list:list-1');
			expect(firstPinnedIdx).toBeGreaterThan(0);
			expect(tabs.findIndex((t) => t.key === 'antenna:ant-1')).toBeGreaterThan(firstPinnedIdx);
		} finally {
			if (prevLists !== undefined) preferMap.pinnedUserLists = prevLists;
			else delete preferMap.pinnedUserLists;
			if (prevAntennas !== undefined) preferMap.pinnedAntennas = prevAntennas;
			else delete preferMap.pinnedAntennas;
			targetInstance.policies = prevPolicies;
		}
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

	test('slides and drags mobile bottom dock indicator smoothly across routes', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot({
			viewport: 'mobile',
			fullPath: '/',
		}));

		const dock = container.querySelector<HTMLElement>('[data-pakki-mobile-dock="true"]');
		const indicator = container.querySelector<HTMLElement>('[data-pakki-dock-indicator="true"]');
		expect(dock).not.toBeNull();
		expect(indicator?.style.transform).toBe('translate3d(0%, 0, 0)');

		await act(async () => {
			updateSnapshot({ fullPath: '/explore' });
		});
		expect(indicator?.style.transform).toBe('translate3d(100%, 0, 0)');

		mockRect(dock!, 700, 756, 8, 382);
		await act(async () => {
			dispatchPointerEvent(dock!, 'pointerdown', { clientX: 145, clientY: 728 });
			dispatchPointerEvent(dock!, 'pointermove', { clientX: 330, clientY: 728 });
		});
		expect(indicator?.getAttribute('data-pakki-dock-dragging')).toBe('true');

		await act(async () => {
			dispatchPointerEvent(dock!, 'pointerup', { clientX: 330, clientY: 728 });
		});
		expect(indicator?.getAttribute('data-pakki-dock-dragging')).toBe('false');
		expect(actions.navigate).toHaveBeenCalledWith('/chat', { mode: 'peer' });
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

	test('includes non-dock items in buildNavItems().mobileDrawer, preserves hidden items in reorderDrawerNavIds, and reorders drawer uniformly', async () => {
		const prevFed = instance.federation;
		instance.federation = 'all';
		try {
			const built = buildNavItems(
				{
					username: 'alice',
					isAdmin: false,
					isModerator: false,
					hasUnreadNotification: false,
					unreadNotificationsCount: 0,
					hasUnreadChatMessages: false,
					hasPendingReceivedFollowRequest: false,
					hasUnreadAnnouncement: false,
					policies: { chatAvailability: 'available' },
				} as never,
				null,
				['settings', 'announcements'],
			);
			const drawerIds = built.mobileDrawer.map((item) => item.id);
			expect(drawerIds[0]).toBe('settings');
			expect(drawerIds[1]).toBe('announcements');
			expect(drawerIds).toContain('followRequests');
			expect(drawerIds).toContain('profile');
			expect(drawerIds).toContain('lists');
			expect(drawerIds).toContain('drive');
			expect(drawerIds).not.toContain('timeline');
			expect(drawerIds).not.toContain('explore');
			expect(drawerIds).not.toContain('notifications');
			expect(drawerIds).not.toContain('chat');

			const reorderedCatalog = reorderDrawerNavIds(
				['timeline', 'settings', 'lists', 'antennas', 'clearCache'],
				['lists', 'antennas', 'clearCache'],
				'clearCache',
				'lists',
				'before',
			);
			expect(reorderedCatalog).toEqual(['clearCache', 'lists', 'antennas', 'timeline', 'settings']);
			const rebuiltSecondary = buildNavItems(
				{
					username: 'alice',
					isAdmin: false,
					isModerator: false,
					hasUnreadNotification: false,
					unreadNotificationsCount: 0,
					hasUnreadChatMessages: false,
					hasPendingReceivedFollowRequest: false,
					hasUnreadAnnouncement: false,
					policies: { chatAvailability: 'available' },
				} as never,
				null,
				reorderedCatalog,
			);
			expect(rebuiltSecondary.secondary[0]?.id).toBe('clearCache');
			expect(rebuiltSecondary.secondary[1]?.id).toBe('lists');
		} finally {
			instance.federation = prevFed;
		}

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

			await act(async () => {
				dispatchPointerEvent(window, 'pointermove', { pointerType: 'touch', clientX: 80, clientY: 226 });
			});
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

	test('defaults contrast to medium, provides hex boot caches, and switches contrast inside side drawer below theme toggle', async () => {
		const lightMed = getPakkiBootThemeCache(false);
		const darkLow = getPakkiBootThemeCache(true, 'low');
		expect(lightMed).toEqual({
			bg: '#f8f8fa',
			fg: '#26262c',
			accent: '#2b2b33',
			htmlThemeColor: '#f8f8fa',
			colorScheme: 'light',
			contrast: 'medium',
		});
		expect(darkLow.htmlThemeColor).toBe('#16161a');
		expect(getPakkiTheme(false).id).toBe('pakki-light-medium');

		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile', pakkiContrast: 'medium' }));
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
		expect(contrastGroup?.querySelector('[data-pakki-contrast-option="medium"]')?.getAttribute('aria-pressed')).toBe('true');
		await act(async () => {
			lowBtn?.click();
		});
		expect(actions.setPakkiContrast).toHaveBeenCalledWith('low');
		expect(container.querySelector('[data-pakki-drawer-open="true"]')).not.toBeNull();
	});

	test('separates peer tab navigation from hierarchical pushes and unwinds depth cleanly', async () => {
		expect(isPakkiPeerRoute('/', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/explore', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/my/notifications', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/chat', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/announcements', true, true)).toBe(false);
		expect(isPakkiPeerRoute('/settings', true, true)).toBe(false);
		expect(isPakkiPeerRoute('/announcements', false, false)).toBe(true);

		const { container, actions } = await mountPakkiApp(makeSnapshot({ viewport: 'desktop' }));
		const settingsNavBtn = container.querySelector<HTMLButtonElement>('[data-pakki-nav-id="settings"]');
		await act(async () => {
			settingsNavBtn?.click();
		});
		expect(actions.navigate).toHaveBeenCalledWith('/settings', { mode: 'push' });

		window.history.replaceState({ __mkDepth: 0 }, '', '/');
		mainRouter.replaceByPath('/');
		expect(getInAppHistoryDepth()).toBe(0);
		navigatePeerRoot('/explore');
		expect(getInAppHistoryDepth()).toBe(0);
		expect(mainRouter.getCurrentFullPath()).toBe('/explore');

		mainRouter.pushByPath('/notes/test-1');
		expect(getInAppHistoryDepth()).toBe(1);
		goBackInApp('/fallback');
		vi.useFakeTimers();
		try {
			navigatePeerRoot('/explore');
			vi.advanceTimersByTime(220);
			expect(getInAppHistoryDepth()).toBe(0);
			expect(mainRouter.getCurrentFullPath()).toBe('/explore');
		} finally {
			vi.useRealTimers();
		}
	});

	test('omits ads entries from instance menu when Pakki UI is active', () => {
		const popupSpy = vi.spyOn(os, 'popupMenu').mockImplementation(() => ({ dispose: vi.fn() }) as never);
		window.document.documentElement.dataset.ui = 'pakki';
		try {
			openInstanceMenu(null);
			expect(popupSpy).toHaveBeenCalledOnce();
			const menuItems = popupSpy.mock.calls[0]?.[0] ?? [];
			expect(menuItems.some((item) => item && 'to' in item && item.to === '/ads')).toBe(false);
		} finally {
			delete window.document.documentElement.dataset.ui;
			popupSpy.mockRestore();
		}
	});

	test('splits Pakki Serif CJK font into CJK-only chunks under /static-assets/fonts/GenRyuMin/chunks/', () => {
		const frontendRoot = fs.existsSync(path.resolve(process.cwd(), '../pakki/src/styles/pakki-theme.scss'))
			? process.cwd()
			: path.resolve(process.cwd(), 'packages/frontend');
		const pakkiStylesRoot = path.resolve(frontendRoot, '../pakki/src/styles');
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

		const chunksDir = path.resolve(frontendRoot, '../backend/assets/fonts/GenRyuMin/chunks');
		for (const [, body] of faceMatches) {
			expect(body).toContain("font-family:'PakkiCJK'");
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
});
