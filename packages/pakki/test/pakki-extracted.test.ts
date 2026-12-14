/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	PAKKI_DARK_THEME,
	PAKKI_LIGHT_THEME,
	PAKKI_NAV_CASCADE_STEP_MS,
	PakkiApp,
	buildTimelineThreadEntries,
	canPublishQuickNote,
	clampPakkiDrawerOffset,
	classifyViewport,
	compactPakkiThreadTree,
	computeNavDragMotion,
	filterCommandItems,
	getPakkiBootThemeCache,
	getPakkiTheme,
	groupSecondaryNavItems,
	h,
	isPakkiPeerRoute,
	isTimelinePath,
	pakkiI18n,
	resolveGapFreeSlotTarget,
	resolvePakkiDrawerWidth,
	resolveSearchTarget,
	setPakkiI18n,
	setPakkiThreadConversationLookup,
	shouldHideMobileFab,
	shouldOpenPakkiDrawerOnRelease,
	shouldUseWideLayout,
} from '../src/index.js';
import { resolveViewportMode } from '../src/core/viewport.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiSnapshot,
} from '../src/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeNote(
	id: string,
	userId: string,
	createdAt: string,
	overrides: Partial<Misskey.entities.Note> = {},
): Misskey.entities.Note {
	return {
		id,
		createdAt,
		userId,
		user: {
			id: userId,
			name: userId,
			username: userId,
			host: null,
			avatarUrl: 'https://example.test/avatar.png',
			avatarBlurhash: null,
			avatarDecorations: [],
			isBot: false,
			isCat: false,
			emojis: {},
			onlineStatus: 'online',
			badgeRoles: [],
		},
		text: `note-${id}`,
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactionCount: 0,
		reactions: {},
		reactionEmojis: {},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
		...overrides,
	} as Misskey.entities.Note;
}

const createTestI18n = () => createTestPakkiI18n();

function createMockBridge(snapshotOverrides: Partial<PakkiSnapshot> = {}): {
	bridge: PakkiBridge;
	actions: PakkiBridgeActions;
} {
	const actions: PakkiBridgeActions = {
		navigate: vi.fn(),
		goBack: vi.fn(),
		openCompose: vi.fn(async () => {}),
		publishQuickNote: vi.fn(async () => true),
		uploadFiles: vi.fn(async () => []),
		pickDriveFiles: vi.fn(async () => []),
		toggleFileSensitive: vi.fn(async () => true),
		editFileCaption: vi.fn(async () => null),
		pickEmoji: vi.fn(),
		pickUser: vi.fn(async () => null),
		switchUi: vi.fn(),
		toggleDarkMode: vi.fn(async () => {}),
		setPakkiContrast: vi.fn(),
		toggleTimelineFilter: vi.fn(),
		setTimelineSrc: vi.fn(),
		reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
		togglePinnedList: vi.fn(async () => {}),
		togglePinnedAntenna: vi.fn(async () => {}),
		openListsMenu: vi.fn(async () => {}),
		openAntennasMenu: vi.fn(async () => {}),
		loadStoredAccounts: vi.fn(async () => []),
		switchStoredAccount: vi.fn(async () => {}),
		addExistingAccount: vi.fn(async () => {}),
		createAdditionalAccount: vi.fn(async () => {}),
		openInstanceMenu: vi.fn(),
		clearCache: vi.fn(async () => {}),
		openSignin: vi.fn(async () => {}),
		openSignup: vi.fn(async () => {}),
		loadTrends: vi.fn(async () => [{ tag: 'misskey', chart: [1, 2], usersCount: 7 }]),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderDrawerNav: vi.fn(),
	};

	const snapshot: PakkiSnapshot = {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			username: 'alice',
			name: 'Alice',
			avatarUrl: 'https://example.test/alice.png',
			followingCount: 12,
			followersCount: 34,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'PakkiTest',
		instanceIconUrl: '/favicon.ico',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [
			{ key: 'home', label: 'Home', icon: 'ti ti-home' },
			{ key: 'local', label: 'Local', icon: 'ti ti-planet' },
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
			{ id: 'timeline', label: 'Timeline', icon: 'ti ti-home', to: '/', exact: true },
			{ id: 'explore', label: 'Explore', icon: 'ti ti-hash', to: '/explore' },
		],
		navSecondary: [
			{ id: 'lists', label: 'Lists', icon: 'ti ti-list', to: '/my/lists', group: 'feeds' },
			{ id: 'settings', label: 'Settings', icon: 'ti ti-settings', to: '/settings', group: 'personal' },
		],
		navMobileDrawer: [
			{ id: 'settings', label: 'Settings', icon: 'ti ti-settings', to: '/settings', group: 'personal' },
		],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...snapshotOverrides,
	};

	return {
		actions,
		bridge: {
			subscribe: () => () => {},
			getSnapshot: () => snapshot,
			actions,
			dispose: () => {},
		},
	};
}

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

afterEach(() => {
	if (mountedRoot) {
		act(() => {
			mountedRoot?.unmount();
		});
		mountedRoot = null;
	}
	mountedContainer?.remove();
	mountedContainer = null;
	setPakkiI18n(null);
	setPakkiThreadConversationLookup(null);
});

describe('packages/pakki standalone extraction', () => {
	test('pakki-palette returns exact high/medium/low themes and boot cache', () => {
		for (const dark of [false, true]) {
			for (const level of ['high', 'medium', 'low'] as const) {
				expect(getPakkiTheme(dark, level).author).toBe('pari.cafe');
			}
		}
		expect(getPakkiTheme(false, 'high')).toBe(PAKKI_LIGHT_THEME);
		expect(getPakkiTheme(true, 'high')).toBe(PAKKI_DARK_THEME);
		expect(getPakkiTheme(false, 'medium').id).toBe('pakki-light-medium');
		expect(getPakkiTheme(true, 'low').id).toBe('pakki-dark-low');

		const bootCache = getPakkiBootThemeCache(true, 'medium');
		expect(bootCache.id).toBe('pakki-dark-medium');
		expect(bootCache.colorScheme).toBe('dark');
		expect(bootCache.contrast).toBe('medium');
		expect(bootCache.bg).toBe('#0c0c0e');
	});

	test('shares the shell breakpoints and keeps the mobile drawer in landscape', () => {
		expect([719, 720, 1199, 1200].map(width => classifyViewport(width, false))).toEqual(['mobile', 'compact', 'compact', 'desktop']);
		try {
			vi.stubGlobal('screen', { width: 844, height: 390 });
			vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
			expect(resolveViewportMode(844)).toBe('mobile');
			expect(resolvePakkiDrawerWidth(844)).toBe(296);
			vi.stubGlobal('screen', { width: 1024, height: 768 });
			expect(resolveViewportMode(1024)).toBe('compact');
			vi.stubGlobal('matchMedia', () => ({ matches: false }));
			vi.stubGlobal('screen', { width: 844, height: 390 });
			expect(resolveViewportMode(844)).toBe('compact');
		} finally {
			vi.unstubAllGlobals();
		}
	});

	test('layout-rules and pakkiI18n work without Vue', () => {
		expect(classifyViewport(1440, false)).toBe('desktop');
		expect(classifyViewport(900, false)).toBe('compact');
		expect(classifyViewport(390, false)).toBe('mobile');
		expect(isTimelinePath('/?tab=1')).toBe(true);
		expect(shouldUseWideLayout('/admin/users', false, false)).toBe(true);
		expect(shouldHideMobileFab('/settings/profile')).toBe(true);
		expect(isPakkiPeerRoute('/chat', true, true)).toBe(true);
		expect(resolveSearchTarget('@alice')).toEqual({ kind: 'route', path: '/@alice' });
		expect(resolveSearchTarget('#pakki')).toEqual({ kind: 'route', path: '/tags/pakki' });
		expect(canPublishQuickNote({
			text: 'hello',
			maxLength: 100,
			filesCount: 0,
			poll: null,
			submitting: false,
			uploading: false,
		})).toBe(true);

		const grouped = groupSecondaryNavItems([
			{ id: 'about', label: 'About', icon: 'ti ti-info-circle', group: 'more' },
			{ id: 'lists', label: 'Lists', icon: 'ti ti-list', group: 'feeds' },
		]);
		expect(grouped.map((bucket) => bucket[0]?.id)).toEqual(['lists', 'about']);

		const filtered = filterCommandItems([
			{ id: '1', label: 'Settings', icon: 'ti ti-settings', keywords: ['prefs'], group: 'navigation', run: () => {} },
			{ id: '2', label: 'Explore', icon: 'ti ti-hash', keywords: ['discover'], group: 'navigation', run: () => {} },
		], 'set');
		expect(filtered.map((item) => item.id)).toEqual(['1']);
		expect(pakkiI18n.ts._pakki.expandThread.length).toBeGreaterThan(0);
	});

	test('drawer-gesture handles width, clamping, and release thresholds', () => {
		expect(resolvePakkiDrawerWidth(1280)).toBe(300);
		expect(resolvePakkiDrawerWidth(360)).toBe(288);
		expect(clampPakkiDrawerOffset(-12, 300)).toBe(0);
		expect(clampPakkiDrawerOffset(400, 300)).toBe(300);
		expect(shouldOpenPakkiDrawerOnRelease({
			offsetPx: 120,
			drawerWidth: 300,
			velocityX: 0,
			wasOpen: false,
		})).toBe(true);
		expect(shouldOpenPakkiDrawerOnRelease({
			offsetPx: 120,
			drawerWidth: 300,
			velocityX: -0.5,
			wasOpen: true,
		})).toBe(false);
	});

	test('timeline-thread and pakki-thread-budget group threads using runtime lookup', () => {
		const root = makeNote('n1', 'u1', '2026-01-01T00:00:00.000Z');
		const mid = makeNote('n2', 'u2', '2026-01-01T00:01:00.000Z', { replyId: 'n1', reply: root });
		const mid2 = makeNote('n3', 'u1', '2026-01-01T00:02:00.000Z', { replyId: 'n2', reply: mid });
		const leaf = makeNote('n4', 'u2', '2026-01-01T00:03:00.000Z', { replyId: 'n3', reply: mid2 });

		// Connect leaf back to root solely via runtime conversation lookup (no threadRoot on leaf)
		const leafWithoutRoot = makeNote('n4', 'u2', '2026-01-01T00:03:00.000Z', {
			replyId: 'n3',
			reply: makeNote('n3', 'u1', '2026-01-01T00:02:00.000Z', { replyId: 'n2' }),
		});
		setPakkiThreadConversationLookup((noteId) => (noteId === 'n4' ? [root, mid, mid2] : null));

		const bridgedEntries = buildTimelineThreadEntries([leafWithoutRoot, root]);
		expect(bridgedEntries).toHaveLength(1);
		expect(bridgedEntries[0]?.threadTree?.note.id).toBe('n1');
		expect(bridgedEntries[0]?.threadTree?.children[0]?.hasCollapsedGapAbove).toBe(true);

		const fullEntries = buildTimelineThreadEntries([leaf, mid2, mid, root]);
		expect(fullEntries).toHaveLength(1);
		const compacted = compactPakkiThreadTree(fullEntries[0]!.threadTree!, { maxSerialChainNodes: 3 });
		expect(compacted.note.id).toBe('n1');
		expect(compacted.children).toHaveLength(1);
		expect(compacted.children[0]?.note.id).toBe('n4');
		expect(compacted.children[0]?.inlineCollapsedAbove.map((n) => n.id)).toEqual(['n2', 'n3']);
	});

	test('PakkiApp mounts cleanly inside packages/pakki with zero Vue dependency', async () => {
		setPakkiI18n(createTestI18n());
		const { bridge, actions } = createMockBridge();
		let scrollContainer: HTMLElement | null = null;

		mountedContainer = window.document.createElement('div');
		window.document.body.appendChild(mountedContainer);
		mountedRoot = createRoot(mountedContainer);

		await act(async () => {
			mountedRoot!.render(h(PakkiApp, {
				bridge,
				onScrollContainerReady: (el: HTMLElement | null) => {
					scrollContainer = el;
				},
			}));
			await Promise.resolve();
		});

		expect(scrollContainer).toBe(mountedContainer.querySelector('main'));
		expect(mountedContainer.querySelector('#pakki-banners-slot')).not.toBeNull();
		expect(mountedContainer.querySelector('#pakki-page-slot')).toBeNull();
		expect(mountedContainer.textContent).toContain('PakkiTest');
		expect(mountedContainer.textContent).toContain('Home');
		expect(mountedContainer.textContent).toContain('#misskey');
		expect(mountedContainer.textContent).toContain('7 users');

		const localTab = Array.from(mountedContainer.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
			.find((btn) => btn.textContent?.includes('Local'));
		expect(localTab).not.toBeUndefined();

		act(() => {
			localTab!.click();
		});
		expect(actions.setTimelineSrc).toHaveBeenCalledWith('local');
	});

	test('resolveGapFreeSlotTarget resolves drawer reorder slots cleanly', () => {
		const slotItems = [
			{ id: 'lists', rect: { top: 120, bottom: 156, left: 12, right: 284, width: 272, height: 36 } },
			{ id: 'antennas', rect: { top: 158, bottom: 194, left: 12, right: 284, width: 272, height: 36 } },
			{ id: 'clips', rect: { top: 196, bottom: 232, left: 12, right: 284, width: 272, height: 36 } },
		];
		const movedDown = resolveGapFreeSlotTarget({
			kind: 'drawer',
			clientY: 220,
			items: slotItems,
			dragSource: 'drawer',
			dragItemId: 'lists',
			prevSlotIndex: null,
		});
		expect(movedDown).toEqual({
			kind: 'drawer',
			id: 'clips',
			position: 'after',
			slotIndex: 3,
		});
	});

	test('computeNavDragMotion produces per-item staggered cascade shifts across same-list and cross-list drags', () => {
		const primaryIds = ['timeline', 'explore', 'announcements', 'notifications', 'settings'];
		const drawerIds = ['lists', 'antennas', 'clips', 'drive'];

		// Same-list drag down (explore -> after notifications): wave starts at vacated neighbor (announcements)
		const sameDown = computeNavDragMotion({
			active: { source: 'primary', item: { id: 'explore', label: 'Explore', icon: 'ti ti-hash' } },
			dropTarget: { kind: 'primary', id: 'notifications', position: 'after', slotIndex: 4 },
			primaryIds,
			drawerIds,
			primaryStride: 44,
			drawerStride: 38,
			animate: true,
		});
		expect(sameDown.primary.shifts.explore).toEqual({ offsetY: 0, delayMs: 0, isPlaceholder: true });
		expect(sameDown.primary.shifts.announcements).toEqual({ offsetY: -44, delayMs: 0, isPlaceholder: false });
		expect(sameDown.primary.shifts.notifications).toEqual({ offsetY: -44, delayMs: PAKKI_NAV_CASCADE_STEP_MS, isPlaceholder: false });
		expect(sameDown.primary.trailingShift).toEqual({ offsetY: 0, delayMs: 0 });

		// Single-step incremental move keeps newly displaced item at 0ms when prior item already shifted
		const stepFurther = computeNavDragMotion({
			active: { source: 'primary', item: { id: 'explore', label: 'Explore', icon: 'ti ti-hash' } },
			dropTarget: { kind: 'primary', id: 'settings', position: 'after', slotIndex: 5 },
			primaryIds,
			drawerIds,
			primaryStride: 44,
			drawerStride: 38,
			prevPrimaryOffsets: { announcements: -44, notifications: -44 },
			animate: true,
		});
		expect(stepFurther.primary.shifts.announcements.delayMs).toBe(0);
		expect(stepFurther.primary.shifts.notifications.delayMs).toBe(0);
		expect(stepFurther.primary.shifts.settings).toEqual({ offsetY: -44, delayMs: 0, isPlaceholder: false });

		// Same-list drag up (notifications -> before explore): wave starts at vacated edge (announcements)
		const sameUp = computeNavDragMotion({
			active: { source: 'primary', item: { id: 'notifications', label: 'Notif', icon: 'ti ti-bell' } },
			dropTarget: { kind: 'primary', id: 'explore', position: 'before', slotIndex: 1 },
			primaryIds,
			drawerIds,
			primaryStride: 44,
			drawerStride: 38,
			animate: true,
		});
		expect(sameUp.primary.shifts.notifications.isPlaceholder).toBe(true);
		expect(sameUp.primary.shifts.announcements).toEqual({ offsetY: 44, delayMs: 0, isPlaceholder: false });
		expect(sameUp.primary.shifts.explore).toEqual({ offsetY: 44, delayMs: PAKKI_NAV_CASCADE_STEP_MS, isPlaceholder: false });

		// Cross-list add (drawer lists -> primary before explore): drawer shrinks up, primary + postCta shift down in cascade
		const crossAdd = computeNavDragMotion({
			active: { source: 'drawer', item: { id: 'lists', label: 'Lists', icon: 'ti ti-list' } },
			dropTarget: { kind: 'primary', id: 'explore', position: 'before', slotIndex: 1 },
			primaryIds,
			drawerIds,
			primaryStride: 44,
			drawerStride: 38,
			animate: true,
		});
		expect(crossAdd.drawer.shifts.lists.isPlaceholder).toBe(true);
		expect(crossAdd.drawer.shifts.antennas).toEqual({ offsetY: -38, delayMs: 0, isPlaceholder: false });
		expect(crossAdd.drawer.shifts.clips).toEqual({ offsetY: -38, delayMs: PAKKI_NAV_CASCADE_STEP_MS, isPlaceholder: false });
		expect(crossAdd.drawer.trailingShift.offsetY).toBe(-38);
		expect(crossAdd.primary.shifts.explore).toEqual({ offsetY: 44, delayMs: 0, isPlaceholder: false });
		expect(crossAdd.primary.shifts.announcements).toEqual({ offsetY: 44, delayMs: PAKKI_NAV_CASCADE_STEP_MS, isPlaceholder: false });
		expect(crossAdd.primary.trailingShift.offsetY).toBe(44);
		expect(crossAdd.primary.trailingShift.delayMs).toBeGreaterThan(0);

		// Cross-list remove + reduced motion disables stagger delays
		const crossRemoveStatic = computeNavDragMotion({
			active: { source: 'primary', item: { id: 'explore', label: 'Explore', icon: 'ti ti-hash' } },
			dropTarget: { kind: 'drawer', id: 'antennas', position: 'before', slotIndex: 1 },
			primaryIds,
			drawerIds,
			primaryStride: 44,
			drawerStride: 38,
			animate: false,
		});
		expect(crossRemoveStatic.primary.shifts.announcements).toEqual({ offsetY: -44, delayMs: 0, isPlaceholder: false });
		expect(crossRemoveStatic.primary.trailingShift).toEqual({ offsetY: -44, delayMs: 0 });
		expect(crossRemoveStatic.drawer.shifts.antennas).toEqual({ offsetY: 38, delayMs: 0, isPlaceholder: false });
		expect(crossRemoveStatic.drawer.trailingShift).toEqual({ offsetY: 38, delayMs: 0 });
	});

	test('supports immediate mouse drag, touch-scroll cancellation before hold, and desktop intra-drawer reorder', async () => {
		setPakkiI18n(createTestI18n());
		vi.useFakeTimers();
		try {
			const { bridge, actions } = createMockBridge({ viewport: 'desktop' });
			mountedContainer = window.document.createElement('div');
			window.document.body.appendChild(mountedContainer);
			mountedRoot = createRoot(mountedContainer);

			await act(async () => {
				mountedRoot!.render(h(PakkiApp, { bridge }));
			});

			const trigger = mountedContainer.querySelector<HTMLButtonElement>('[data-pakki-drawer-trigger="true"]');
			expect(trigger).not.toBeNull();
			await act(async () => {
				trigger!.click();
			});

			const navList = mountedContainer.querySelector<HTMLElement>('[data-pakki-nav-list="true"]')!;
			const timelineBtn = mountedContainer.querySelector<HTMLElement>('[data-pakki-nav-id="timeline"]')!;
			const exploreBtn = mountedContainer.querySelector<HTMLElement>('[data-pakki-nav-id="explore"]')!;
			const drawerEl = mountedContainer.querySelector<HTMLElement>('[data-pakki-drawer="true"]')!;
			const drawerList = mountedContainer.querySelector<HTMLElement>('[data-pakki-drawer-list="true"]')!;
			const listsBtn = mountedContainer.querySelector<HTMLElement>('[data-pakki-drawer-nav-id="lists"]')!;
			const settingsBtn = mountedContainer.querySelector<HTMLElement>('[data-pakki-drawer-nav-id="settings"]')!;

			const setRect = (el: Element, top: number, bottom: number, left: number, right: number) => {
				Object.defineProperty(el, 'getBoundingClientRect', {
					configurable: true,
					value: () => ({
						top,
						bottom,
						left,
						right,
						width: right - left,
						height: bottom - top,
						x: left,
						y: top,
						toJSON: () => ({}),
					}),
				});
			};
			const firePointer = (
				target: EventTarget,
				type: string,
				init: { pointerType?: string; clientX?: number; clientY?: number },
			) => {
				const Ctor = (window.PointerEvent ?? window.MouseEvent) as typeof MouseEvent;
				const ev = new Ctor(type, {
					bubbles: true,
					cancelable: true,
					button: 0,
					clientX: init.clientX ?? 0,
					clientY: init.clientY ?? 0,
				}) as MouseEvent & { pointerId: number; pointerType: string };
				Object.defineProperty(ev, 'pointerId', { value: 1, configurable: true });
				Object.defineProperty(ev, 'pointerType', { value: init.pointerType ?? 'mouse', configurable: true });
				target.dispatchEvent(ev);
			};

			setRect(navList, 80, 168, 432, 636);
			setRect(timelineBtn, 80, 122, 432, 636);
			setRect(exploreBtn, 124, 166, 432, 636);
			setRect(drawerEl, 0, 800, 0, 300);
			setRect(drawerList, 130, 210, 12, 288);
			setRect(listsBtn, 134, 170, 16, 284);
			setRect(settingsBtn, 172, 208, 16, 284);

			// Touch movement > 8px before hold cancels drag so drawer scrolling keeps working
			await act(async () => {
				firePointer(listsBtn, 'pointerdown', { pointerType: 'touch', clientX: 60, clientY: 150 });
				firePointer(window, 'pointermove', { pointerType: 'touch', clientX: 60, clientY: 170 });
				vi.advanceTimersByTime(320);
				firePointer(window, 'pointerup', { pointerType: 'touch', clientX: 60, clientY: 170 });
			});
			expect(mountedContainer.querySelector('[data-pakki-nav-ghost]')).toBeNull();
			expect(actions.reorderDrawerNav).not.toHaveBeenCalled();

			// Mouse immediate drag (> 8px without waiting 280ms) shows cascade placeholder shift instead of drop line
			await act(async () => {
				firePointer(listsBtn, 'pointerdown', { pointerType: 'mouse', clientX: 60, clientY: 150 });
				firePointer(window, 'pointermove', { pointerType: 'mouse', clientX: 60, clientY: 202 });
			});
			expect(mountedContainer.querySelector('[data-pakki-nav-ghost="lists"]')).not.toBeNull();
			expect(mountedContainer.querySelector('[data-pakki-drop-line]')).toBeNull();
			expect(settingsBtn.getAttribute('data-pakki-nav-shift-y')).toBe('-38');
			expect(settingsBtn.style.transform).toBe('translate3d(0, -38px, 0)');

			await act(async () => {
				firePointer(window, 'pointerup', { pointerType: 'mouse', clientX: 60, clientY: 202 });
			});
			expect(actions.reorderDrawerNav).toHaveBeenCalledWith('lists', 'settings', 'after');
			expect(mountedContainer.querySelector('[data-pakki-nav-ghost]')).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	test('buildTimelineThreadEntries preserves multi-root sibling branches and absorbed 2-hop ancestors', () => {
		setPakkiThreadConversationLookup(null);

		// Multi-root cluster sharing an unavailable rootId should keep both branches
		const p1 = makeNote('p1', 'u1', '2026-01-01T00:01:00.000Z', { replyId: 'missing-root' });
		const p2 = makeNote('p2', 'u2', '2026-01-01T00:02:00.000Z', { replyId: 'missing-root' });
		const leaf1 = makeNote('l1', 'u1', '2026-01-01T00:03:00.000Z', { replyId: 'p1', reply: p1 });
		const leaf2 = makeNote('l2', 'u2', '2026-01-01T00:04:00.000Z', { replyId: 'p2', reply: p2 });

		const collectNodeIds = (node: ReturnType<typeof buildTimelineThreadEntries>[number]['threadTree']): string[] => {
			if (!node) return [];
			return [node.note.id, ...node.children.flatMap((c) => collectNodeIds(c))];
		};

		const multiRootEntries = buildTimelineThreadEntries([leaf2, leaf1]);
		const multiRootIds = multiRootEntries.flatMap((e) => (e.threadTree ? collectNodeIds(e.threadTree) : [e.note.id]));
		expect(multiRootIds).toContain('l1');
		expect(multiRootIds).toContain('l2');

		// Absorbed 2-hop ancestor must be retained in the emitted cluster tree
		const ancRoot = makeNote('a-root', 'u0', '2026-01-01T00:00:00.000Z');
		const ancStandalone = makeNote('a-anc', 'u1', '2026-01-01T00:01:00.000Z', { replyId: 'a-root' });
		const ancMid = makeNote('a-mid', 'u2', '2026-01-01T00:02:00.000Z', { replyId: 'a-anc', reply: ancStandalone });
		const deepLeaf = makeNote('a-leaf', 'u3', '2026-01-01T00:03:00.000Z', { replyId: 'a-mid', reply: ancMid });
		setPakkiThreadConversationLookup((noteId) => (noteId === 'a-leaf' ? [ancRoot, ancStandalone, ancMid] : null));

		const absorbedEntries = buildTimelineThreadEntries([deepLeaf, ancStandalone, ancRoot]);
		const absorbedIds = absorbedEntries.flatMap((e) => (e.threadTree ? collectNodeIds(e.threadTree) : [e.note.id]));
		expect(absorbedIds).toContain('a-anc');
		expect(absorbedIds).toContain('a-leaf');
		expect(absorbedIds).toContain('a-root');
	});
});
