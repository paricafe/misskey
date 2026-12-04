/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { i18n } from '@/core/i18n.js';
import { THEME_PROP_KEYS, compileTheme, getPakkiBootThemeCache, getPakkiTheme, PAKKI_DARK_THEME, PAKKI_LIGHT_THEME } from '@/core/palette.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiCommandItem, PakkiSlotTargets, PakkiSnapshot } from '@/core/types.js';
import { clampPakkiDrawerOffset, resolvePakkiDrawerWidth, shouldOpenPakkiDrawerOnRelease } from '@/shell/drawer-gesture.js';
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
} from '@/shell/layout-rules.js';
import { PAKKI_NAV_LONG_PRESS_MS, PAKKI_NAV_SLOT_HYSTERESIS_PX, resolveGapFreeSlotTarget } from '@/shell/nav-drag-targets.js';
import {
	DEFAULT_PAKKI_PRIMARY_NAV_IDS,
	addItemToPrimaryNav,
	buildNavItems,
	groupSecondaryNavItems,
	removeItemFromPrimaryNav,
	reorderPrimaryNav,
} from '@/shell/nav-model.js';
import { PakkiApp } from '@/shell/PakkiApp.js';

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
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [
			{ id: 'timeline', label: i18n.ts.timeline, icon: 'ti ti-home', to: '/', exact: true },
			{ id: 'explore', label: i18n.ts.explore, icon: 'ti ti-hash', to: '/explore' },
			{ id: 'notifications', label: i18n.ts.notifications, icon: 'ti ti-bell', to: '/my/notifications', indicated: true },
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

function createMockBridge(initial: PakkiSnapshot) {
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
			{ id: 'u-alice', host: 'example.com', username: 'alice', name: 'Alice', avatarUrl: 'https://example.com/avatar.png', isCurrent: true, needsSignin: false },
			{ id: 'u-alt', host: 'example.com', username: 'alice_alt', name: 'Alice Alt', avatarUrl: 'https://example.com/alt.png', isCurrent: false, needsSignin: false },
		]),
		switchStoredAccount: vi.fn().mockResolvedValue(undefined),
		addExistingAccount: vi.fn().mockResolvedValue(undefined),
		createAdditionalAccount: vi.fn().mockResolvedValue(undefined),
		openInstanceMenu: vi.fn(),
		clearCache: vi.fn().mockResolvedValue(undefined),
		openSignin: vi.fn().mockResolvedValue(undefined),
		openSignup: vi.fn().mockResolvedValue(undefined),
		loadTrends: vi.fn().mockResolvedValue([{ tag: 'misskey', chart: [1, 3, 2, 5], usersCount: 12 }]),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderMobileDrawerNav: vi.fn(),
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
		updateSnapshot: (patch: Partial<PakkiSnapshot>) => {
			current = { ...current, ...patch };
			for (const fn of listeners) fn();
		},
	};
}

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

afterEach(async () => {
	if (mountedRoot) {
		await act(async () => mountedRoot?.unmount());
		mountedRoot = null;
	}
	mountedContainer?.remove();
	mountedContainer = null;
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
		root.render(
			<PakkiApp
				bridge={mock.bridge}
				onSlotsReady={(slots) => {
					latestSlots = slots;
				}}
			/>,
		);
	});
	return { ...mock, container, getSlots: () => latestSlots };
}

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

describe('pakki layout-rules and nav-model', () => {
	test('classifies timeline paths, wide routes, viewports, peer routes, and poll gates', () => {
		expect(isTimelinePath('/')).toBe(true);
		expect(isTimelinePath('/timeline?foo=1')).toBe(true);
		expect(isTimelinePath('/explore')).toBe(false);
		expect(shouldUseWideLayout('/', false, false)).toBe(false);
		expect(shouldUseWideLayout('/admin/users', false, false)).toBe(true);
		expect(shouldUseWideLayout('/@alice', true, false)).toBe(true);
		expect(classifyViewport(1440, false)).toBe('desktop');
		expect(classifyViewport(900, false)).toBe('compact');
		expect(classifyViewport(640, false)).toBe('mobile');
		expect(classifyViewport(1440, true)).toBe('mobile');
		expect(isRouteActive('/settings/profile?x=1', '/settings')).toBe(true);
		expect(isRouteActive('/explore', '/', true)).toBe(false);
		expect(isPakkiPeerRoute('/', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/chat', true, true)).toBe(true);
		expect(isPakkiPeerRoute('/settings', true, true)).toBe(false);
		expect(shouldHideMobileFab('/chat/user/u2')).toBe(true);
		expect(shouldHideMobileFab('/')).toBe(false);
		expect(isValidPollDraft({ choices: ['One', 'Two'], multiple: true, expiredAfter: 3600000 })).toBe(true);
		expect(isValidPollDraft({ choices: ['A', 'A'], multiple: false, expiredAfter: null })).toBe(false);
		expect(canPublishQuickNote({ text: '', maxLength: 3000, filesCount: 0, poll: null, submitting: false, uploading: false })).toBe(false);
		expect(canPublishQuickNote({ text: '', maxLength: 3000, filesCount: 1, poll: null, submitting: false, uploading: false })).toBe(true);
	});

	test('resolves search targets and filters command palette items', () => {
		expect(resolveSearchTarget('@syuilo@misskey.io')).toEqual({ kind: 'route', path: '/@syuilo@misskey.io' });
		expect(resolveSearchTarget('#misskey')).toEqual({ kind: 'route', path: '/tags/misskey' });
		expect(resolveSearchTarget('hello world')).toEqual({ kind: 'route', path: '/search?q=hello%20world' });

		const items: PakkiCommandItem[] = [
			{ id: '1', label: 'Settings', icon: 'ti ti-settings', keywords: ['preferences'], group: 'navigation', run: vi.fn() },
			{ id: '2', label: 'Explore', icon: 'ti ti-hash', keywords: ['trends'], group: 'navigation', run: vi.fn() },
		];
		expect(filterCommandItems(items, 'set').map((i) => i.id)).toEqual(['1']);
		expect(filterCommandItems(items, 'trnd').map((i) => i.id)).toEqual(['2']);
	});

	test('reorders, adds, removes, and groups nav items cleanly', () => {
		expect(DEFAULT_PAKKI_PRIMARY_NAV_IDS).toHaveLength(8);
		expect(reorderPrimaryNav(['timeline', 'explore', 'notifications'], 'timeline', 'notifications', 'after')).toEqual([
			'explore', 'notifications', 'timeline',
		]);
		expect(addItemToPrimaryNav(['timeline', 'explore'], 'lists')).toEqual(['timeline', 'explore', 'lists']);
		expect(removeItemFromPrimaryNav(['timeline', 'explore'], 'timeline')).toEqual(['timeline', 'explore']);
		expect(removeItemFromPrimaryNav(['timeline', 'explore'], 'explore')).toEqual(['timeline']);

		const grouped = groupSecondaryNavItems([
			{ id: 'about', label: 'About', icon: 'ti ti-info-circle', to: '/about' },
			{ id: 'lists', label: 'Lists', icon: 'ti ti-list', to: '/my/lists', group: 'feeds' },
			{ id: 'drive', label: 'Drive', icon: 'ti ti-cloud', to: '/my/drive', group: 'personal' },
		]);
		expect(grouped.map((b) => b.map((x) => x.id))).toEqual([['lists'], ['drive'], ['about']]);

		const built = buildNavItems({
			username: 'alice',
			isAdmin: false,
			isModerator: false,
			hasUnreadNotification: false,
			unreadNotificationsCount: 4,
			hasUnreadChatMessages: false,
			hasPendingReceivedFollowRequest: false,
			hasUnreadAnnouncement: false,
			policies: { chatAvailability: 'available', ltlAvailable: true, gtlAvailable: true },
		} as never, null);
		expect(built.primary.find((i) => i.id === 'notifications')?.indicated).toBe(true);
		const allIds = [...built.primary, ...built.secondary].map((i) => i.id);
		expect(allIds).not.toContain('widgets');
	});
});

describe('PakkiApp React 19 shell', () => {
	test('preserves slot identity, remounts topbar cleanly, and drives progressive quick composer', async () => {
		const { container, getSlots, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot());
		const initialSlots = getSlots();
		expect(initialSlots.page).toBeInstanceOf(HTMLDivElement);
		expect(initialSlots.banners).toBeInstanceOf(HTMLDivElement);

		const textarea = container.querySelector<HTMLTextAreaElement>('textarea[data-pakki-quick-composer-input="true"]')!;
		expect(container.querySelector('[data-pakki-composer-expanded]')?.getAttribute('data-pakki-composer-expanded')).toBe('false');
		await act(async () => textarea.focus());
		expect(container.querySelector('[data-pakki-composer-expanded]')?.getAttribute('data-pakki-composer-expanded')).toBe('true');

		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
		await act(async () => {
			setter?.call(textarea, 'Hello from Pakki');
			textarea.dispatchEvent(new Event('input', { bubbles: true }));
		});
		await act(async () => {
			container.querySelector<HTMLButtonElement>('button[data-pakki-quick-submit="true"]')?.click();
		});
		expect(actions.publishQuickNote).toHaveBeenCalledWith({
			text: 'Hello from Pakki',
			cw: null,
			visibility: 'public',
			localOnly: false,
		});

		await act(async () => updateSnapshot({ fullPath: '/settings/profile', isTimelineRoute: false }));
		expect(getSlots().page).toBe(initialSlots.page);
		expect(container.querySelector('[role="tablist"]')).toBeNull();
	});

	test('supports push-right drawer, contrast switcher, account accordion, mobile dock, and command palette', async () => {
		const { container, actions, updateSnapshot } = await mountPakkiApp(makeSnapshot({ viewport: 'mobile' }));
		await act(async () => {
			window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
		});
		const drawer = container.querySelector('[data-pakki-drawer="true"]')!;
		expect(drawer.getAttribute('data-pakki-drawer-open')).toBe('true');

		const contrastLow = drawer.querySelector<HTMLButtonElement>('[data-pakki-contrast-option="low"]');
		await act(async () => contrastLow?.click());
		expect(actions.setPakkiContrast).toHaveBeenCalledWith('low');

		const accountBtn = drawer.querySelector<HTMLButtonElement>('[data-pakki-account-switcher="true"] > button');
		await act(async () => accountBtn?.click());
		expect(drawer.querySelector('[data-pakki-account-accordion="open"]')).not.toBeNull();

		await act(async () => {
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
		});
		const paletteInput = container.querySelector<HTMLInputElement>(`input[placeholder="${i18n.ts._pakki.commandPalettePlaceholder}"]`);
		expect(paletteInput).not.toBeNull();

		const dock = container.querySelector<HTMLElement>('[data-pakki-mobile-dock="true"]')!;
		mockRect(dock, 700, 756, 8, 382);
		await act(async () => {
			dispatchPointerEvent(dock, 'pointerdown', { clientX: 145, clientY: 728 });
			dispatchPointerEvent(dock, 'pointermove', { clientX: 330, clientY: 728 });
			dispatchPointerEvent(dock, 'pointerup', { clientX: 330, clientY: 728 });
		});
		expect(actions.navigate).toHaveBeenCalledWith('/chat', { mode: 'peer' });

		expect(resolvePakkiDrawerWidth(390)).toBe(296);
		expect(clampPakkiDrawerOffset(400, 296)).toBe(296);
		expect(shouldOpenPakkiDrawerOnRelease({ offsetPx: 110, drawerWidth: 296, velocityX: 0, wasOpen: false })).toBe(true);

		await act(async () => updateSnapshot({ user: null, isTimelineRoute: false }));
		expect(container.querySelector('[data-pakki-composer-expanded]')).toBeNull();
	});

	test('supports long-press drag reordering between rail and drawer and resolves gap-free slots', async () => {
		const slotItems = [
			{ id: 'a', rect: { top: 100, bottom: 136, left: 10, right: 280, width: 270, height: 36 } },
			{ id: 'b', rect: { top: 138, bottom: 174, left: 10, right: 280, width: 270, height: 36 } },
			{ id: 'c', rect: { top: 176, bottom: 212, left: 10, right: 280, width: 270, height: 36 } },
		];
		const inGap = resolveGapFreeSlotTarget({
			kind: 'mobileDrawer',
			clientY: 137,
			items: slotItems,
			listTop: 100,
			dragSource: 'mobileDrawer',
			dragItemId: 'c',
			prevSlotIndex: null,
		});
		expect(inGap?.slotIndex).toBe(1);
		expect(inGap?.indicatorY).toBe(36);

		const jitter = resolveGapFreeSlotTarget({
			kind: 'mobileDrawer',
			clientY: 118 + PAKKI_NAV_SLOT_HYSTERESIS_PX - 1,
			items: slotItems,
			listTop: 100,
			dragSource: 'mobileDrawer',
			dragItemId: 'c',
			prevSlotIndex: 0,
		});
		expect(jitter?.slotIndex).toBe(0);

		vi.useFakeTimers();
		try {
			const { container, actions } = await mountPakkiApp(makeSnapshot());
			await act(async () => {
				container.querySelector<HTMLButtonElement>('[data-pakki-drawer-trigger="true"]')?.click();
			});
			const navList = container.querySelector('[data-pakki-nav-list="true"]')!;
			const exploreBtn = container.querySelector('[data-pakki-nav-id="explore"]')!;
			const settingsBtn = container.querySelector('[data-pakki-nav-id="settings"]')!;
			mockRect(navList, 80, 420, 320, 520);
			mockRect(exploreBtn, 120, 160, 320, 520);
			mockRect(settingsBtn, 200, 240, 320, 520);

			await act(async () => {
				dispatchPointerEvent(settingsBtn, 'pointerdown', { clientX: 360, clientY: 220 });
				vi.advanceTimersByTime(PAKKI_NAV_LONG_PRESS_MS + 20);
			});
			expect(container.querySelector('[data-pakki-nav-ghost="settings"]')).not.toBeNull();
			await act(async () => {
				dispatchPointerEvent(window, 'pointermove', { clientX: 360, clientY: 130 });
				dispatchPointerEvent(window, 'pointerup', { clientX: 360, clientY: 130 });
			});
			expect(actions.reorderNavPrimary).toHaveBeenCalledWith('settings', 'explore', 'before');
		} finally {
			vi.useRealTimers();
		}
	});

	test('defines monochrome palettes across high/medium/low contrasts and CJK serif chunks', () => {
		const forbidden = ['#86b300', '#44a4c1', '#ff9156', '#229e82', '#1d9bf0', '#00ba7c', '#f91880'];
		for (const theme of [PAKKI_LIGHT_THEME, PAKKI_DARK_THEME]) {
			const compiled = compileTheme(theme);
			expect(Object.keys(compiled).length).toBe(THEME_PROP_KEYS.length);
			const serialized = JSON.stringify({ theme, compiled }).toLowerCase();
			for (const hex of forbidden) expect(serialized).not.toContain(hex);
		}
		expect(getPakkiBootThemeCache(false)).toEqual({
			bg: '#f8f8fa',
			fg: '#26262c',
			accent: '#2b2b33',
			htmlThemeColor: '#f8f8fa',
			colorScheme: 'light',
			contrast: 'medium',
		});
		expect(getPakkiTheme(false).id).toBe('pakki-light-medium');

		const cjkCssPath = path.resolve(import.meta.dirname, '../src/styles/pakki-cjk-font.css');
		const cjkCss = fs.readFileSync(cjkCssPath, 'utf8');
		const faceMatches = Array.from(cjkCss.matchAll(/@font-face\s*\{([\s\S]*?)\}/g));
		expect(faceMatches.length).toBeGreaterThan(50);
	});
});
