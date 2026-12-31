/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	pakkiApi,
	pakkiIntentPrefetchStore,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
} from '../src/core/api-client.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import {
	cancelPakkiRouteOnHover,
	consumePakkiPrimaryNavIntent,
	disposePakkiWarmup,
	fetchPakkiNoteDetailWithIntent,
	fetchPakkiUserDetailWithIntent,
	prefetchPakkiRoute,
	prefetchPakkiRouteOnHover,
} from '../src/core/pakki-warmup.js';
import { invalidatePakkiTimelineCache } from '../src/core/entity-store.js';
import { clearPakkiReactRoutes, registerPakkiReactRoute } from '../src/core/route-registry.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { commitPref } from '../src/runtime/preferences.js';
import { setAccount } from '../src/runtime/session.js';
import type { AccountWithToken } from '../src/runtime/session.js';
import { lazyNamedExport } from '../src/pages/shared/lazy-route.js';
import { usePakkiPaginator } from '../src/pages/shared/use-pakki-paginator.js';
import type { PakkiBridge, PakkiSnapshot } from '../src/core/types.js';
import { PakkiApp } from '../src/shell/PakkiApp.js';
import { PakkiSideDrawer } from '../src/shell/PakkiSideDrawer.js';
import type { PakkiNavDragController } from '../src/shell/use-pakki-nav-drag.js';
import { PakkiButton } from '../src/ui/PakkiButton.js';
import { createTestPakkiI18n } from './test-i18n.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Pakki intent data prefetch', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		Object.defineProperty(window.document, 'visibilityState', {
			value: 'visible',
			configurable: true,
		});
		Object.defineProperty(window.navigator, 'onLine', {
			value: true,
			configurable: true,
		});
		Object.defineProperty(window.navigator, 'connection', {
			value: { saveData: false, effectiveType: '4g' },
			configurable: true,
		});
	});

	afterEach(() => {
		disposePakkiWarmup();
		clearPakkiReactRoutes();
		resetPakkiApiRuntime();
		setAccount(null);
		vi.useRealTimers();
	});

	it('cancels hover < 120ms, shares single notes/detail call after 120ms hover, and clears cache on mutations', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/detail') {
				return {
					note: { id: 'n-pakki-1' },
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
					user: { id: 'u-pakki-1' },
					notes: [],
					mediaNotes: null,
					featuredNotes: null,
				};
			}
			return {};
		});
		setPakkiApiRuntime({ request } as unknown as PakkiApiRuntime);

		prefetchPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(119);
		cancelPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(200);
		expect(request).not.toHaveBeenCalled();

		prefetchPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(120);
		expect(request).toHaveBeenCalledTimes(1);
		expect(request).toHaveBeenCalledWith(
			'notes/detail',
			{ noteId: 'npakki1', forceClips: false },
			undefined,
			undefined,
			{ silent: true, deferIngest: true },
		);

		const res = await fetchPakkiNoteDetailWithIntent({ noteId: 'npakki1', forceClips: false });
		expect(res.note.id).toBe('n-pakki-1');
		expect(request).toHaveBeenCalledTimes(1);

		prefetchPakkiRoute('/@alice');
		await Promise.resolve();
		expect(request).toHaveBeenCalledTimes(2);
		expect(request).toHaveBeenLastCalledWith(
			'users/detail',
			{ username: 'alice', host: null, notesLimit: 10, filesLimit: 0, skipViewCount: true },
			undefined,
			undefined,
			{ silent: true },
		);
		expect(pakkiIntentPrefetchStore.size).toBe(1);

		await pakkiApi('notes/reactions/create', { noteId: 'npakki1', reaction: '👍' });
		expect(pakkiIntentPrefetchStore.size).toBe(0);

		const userRes = await fetchPakkiUserDetailWithIntent({
			username: 'alice',
			host: null,
			notesLimit: 10,
			filesLimit: 0,
		});
		expect(userRes.user.id).toBe('u-pakki-1');
		expect(request.mock.calls.filter(call => call[0] === 'users/detail')).toHaveLength(2);
	});

	it('skips touch pointer prefetch on PakkiApp and PakkiButton routerLink while firing on mouse and cancelling on leave or unmount', async () => {
		setPakkiI18n(createTestPakkiI18n());
		const request = vi.fn(async () => ({
			note: { id: 'n-pakki-ui' },
			conversation: [],
			children: [],
			childrenPreviews: {},
			hasChildrenNoteIds: [],
			clips: [],
			state: null,
		}));
		setPakkiApiRuntime({ request } as unknown as PakkiApiRuntime);

		const snap: PakkiSnapshot = {
			fullPath: '/settings',
			isTimelineRoute: false,
			pageNeedWideArea: false,
			darkMode: false,
			animation: false,
			viewport: 'desktop',
			uiMode: 'pakki',
			user: null,
			instanceName: 'Test',
			instanceIconUrl: '/favicon.ico',
			maxNoteTextLength: 3000,
			timelineSrc: 'home',
			timelineTabs: [],
			pinnedListIds: [],
			pinnedAntennaIds: [],
			timelineFilter: {
				withRenotes: true,
				withReplies: true,
				withSensitive: false,
				onlyFiles: false,
			},
			canFilterReplies: true,
			defaultVisibility: 'public',
			defaultLocalOnly: false,
			navPrimary: [],
			navSecondary: [],
			navMobileDrawer: [],
			hasSecondaryUnread: false,
			themePreviewMode: false,
			allowSignup: false,
			pakkiFont: 'serif',
			pakkiContrast: 'high',
		};
		const bridge: PakkiBridge = {
			subscribe: () => () => {},
			getSnapshot: () => snap,
			actions: { navigate: vi.fn() } as unknown as PakkiBridge['actions'],
			dispose: () => {},
		};

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		try {
			act(() => {
				root.render(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiApp, {
							bridge,
							renderBanners: () => createElement('div', null,
								createElement('a', { href: '/notes/napp1', 'data-testid': 'app-anchor' }, 'App anchor'),
								createElement(PakkiButton, { type: 'routerLink', to: '/notes/nbtn1', dataTestId: 'router-btn' }, 'Button link'),
							),
						}),
					),
				);
			});

			const appAnchor = container.querySelector<HTMLAnchorElement>('[data-testid="app-anchor"]')!;
			const btnAnchor = container.querySelector<HTMLAnchorElement>('[data-testid="router-btn"]')!;

			act(() => {
				appAnchor.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }));
				appAnchor.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', button: 0 }));
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }));
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerenter', { bubbles: false, pointerType: 'touch' }));
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', button: 0 }));
			});
			await vi.advanceTimersByTimeAsync(200);
			expect(request).not.toHaveBeenCalled();

			act(() => {
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerover', {
					bubbles: true,
					pointerType: 'mouse',
					relatedTarget: window.document.body,
				}));
			});
			await vi.advanceTimersByTimeAsync(60);
			act(() => {
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerout', {
					bubbles: true,
					pointerType: 'mouse',
					relatedTarget: window.document.body,
				}));
			});
			await vi.advanceTimersByTimeAsync(200);
			expect(request).not.toHaveBeenCalled();

			act(() => {
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerover', {
					bubbles: true,
					pointerType: 'mouse',
					relatedTarget: window.document.body,
				}));
			});
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(1);
			expect(request).toHaveBeenLastCalledWith(
				'notes/detail',
				{ noteId: 'nbtn1', forceClips: false },
				undefined,
				undefined,
				{ silent: true, deferIngest: true },
			);

			pakkiIntentPrefetchStore.clear();
			act(() => {
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0 }));
			});
			await Promise.resolve();
			expect(request).toHaveBeenCalledTimes(2);
			expect(request).toHaveBeenLastCalledWith(
				'notes/detail',
				{ noteId: 'nbtn1', forceClips: false },
				undefined,
				undefined,
				{ silent: true, deferIngest: true },
			);

			act(() => {
				appAnchor.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
			});
			await vi.advanceTimersByTimeAsync(60);
			act(() => {
				root.unmount();
			});
			await vi.advanceTimersByTimeAsync(200);
			expect(request).toHaveBeenCalledTimes(2);

			const standaloneContainer = window.document.createElement('div');
			window.document.body.appendChild(standaloneContainer);
			const standaloneRoot = createRoot(standaloneContainer);
			try {
				act(() => {
					standaloneRoot.render(
						createElement(PakkiHostProvider, { bridge },
							createElement(PakkiButton, {
								type: 'routerLink',
								to: '/notes/nstandalone1',
								dataTestId: 'standalone-btn',
							}, 'Standalone'),
						),
					);
				});
				const standaloneAnchor = standaloneContainer.querySelector<HTMLAnchorElement>('[data-testid="standalone-btn"]')!;
				act(() => {
					standaloneAnchor.dispatchEvent(new window.PointerEvent('pointerover', {
						bubbles: true,
						pointerType: 'mouse',
						relatedTarget: window.document.body,
					}));
				});
				await vi.advanceTimersByTimeAsync(60);
				act(() => {
					standaloneAnchor.dispatchEvent(new window.PointerEvent('pointerout', {
						bubbles: true,
						pointerType: 'mouse',
						relatedTarget: window.document.body,
					}));
				});
				await vi.advanceTimersByTimeAsync(200);
				expect(request).toHaveBeenCalledTimes(2);
			} finally {
				act(() => standaloneRoot.unmount());
				standaloneContainer.remove();
			}
		} finally {
			container.remove();
		}
	});

	it('prefetches [data-pakki-note-open-id] cards on desktop mouse hover >= 120ms and cancels on inner buttons or quick leave', async () => {
		setPakkiI18n(createTestPakkiI18n());
		const request = vi.fn(async () => ({
			note: { id: 'ncard1' },
			conversation: [],
			children: [],
			childrenPreviews: {},
			hasChildrenNoteIds: [],
			clips: [],
			state: null,
		}));
		setPakkiApiRuntime({ request } as unknown as PakkiApiRuntime);
		const snap: PakkiSnapshot = {
			fullPath: '/',
			isTimelineRoute: true,
			pageNeedWideArea: false,
			darkMode: false,
			animation: false,
			viewport: 'desktop',
			uiMode: 'pakki',
			user: null,
			instanceName: 'Test',
			instanceIconUrl: '/favicon.ico',
			maxNoteTextLength: 3000,
			timelineSrc: 'home',
			timelineTabs: [],
			pinnedListIds: [],
			pinnedAntennaIds: [],
			timelineFilter: { withRenotes: true, withReplies: true, withSensitive: false, onlyFiles: false },
			canFilterReplies: true,
			defaultVisibility: 'public',
			defaultLocalOnly: false,
			navPrimary: [],
			navSecondary: [],
			navMobileDrawer: [],
			hasSecondaryUnread: false,
			themePreviewMode: false,
			allowSignup: false,
			pakkiFont: 'serif',
			pakkiContrast: 'high',
		};
		const bridge: PakkiBridge = {
			subscribe: () => () => {},
			getSnapshot: () => snap,
			actions: { navigate: vi.fn(), loadTrends: vi.fn(async () => []) } as unknown as PakkiBridge['actions'],
			dispose: () => {},
		};
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		try {
			act(() => {
				root.render(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiApp, {
							bridge,
							renderBanners: () => createElement('div', { 'data-pakki-note-open-id': 'ncard1', 'data-testid': 'card' },
								createElement('div', { 'data-testid': 'card-space' }, 'Quote body'),
								createElement('button', { type: 'button', 'data-testid': 'card-btn' }, 'React'),
							),
						}),
					),
				);
			});
			const space = container.querySelector<HTMLElement>('[data-testid="card-space"]')!;
			const btn = container.querySelector<HTMLButtonElement>('[data-testid="card-btn"]')!;

			act(() => {
				space.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
			});
			await vi.advanceTimersByTimeAsync(80);
			act(() => {
				space.dispatchEvent(new window.PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: btn }));
				btn.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
			});
			await vi.advanceTimersByTimeAsync(200);
			expect(request).not.toHaveBeenCalled();

			act(() => {
				btn.dispatchEvent(new window.PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: space }));
				space.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
			});
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(1);
			expect(request).toHaveBeenCalledWith(
				'notes/detail',
				{ noteId: 'ncard1', forceClips: false },
				undefined,
				undefined,
				{ silent: true, deferIngest: true },
			);
		} finally {
			act(() => root.unmount());
			container.remove();
		}
	});

	it('preloads static route chunks on touch pointerdown across shell surfaces while sending zero API requests', async () => {
		setPakkiI18n(createTestPakkiI18n());
		const request = vi.fn(async () => []);
		setPakkiApiRuntime({ request } as unknown as PakkiApiRuntime);
		const noteChunk = vi.fn(async () => ({ Page: () => null }));
		const exploreChunk = vi.fn(async () => ({ Page: () => null }));
		const notifChunk = vi.fn(async () => ({ Page: () => null }));
		const annChunk = vi.fn(async () => ({ Page: () => null }));
		const LazyNote = lazyNamedExport(noteChunk, 'Page');
		const LazyExplore = lazyNamedExport(exploreChunk, 'Page');
		const LazyNotif = lazyNamedExport(notifChunk, 'Page');
		const LazyAnn = lazyNamedExport(annChunk, 'Page');
		registerPakkiReactRoute({ id: 't-note', match: (p) => (p.startsWith('/notes/') ? {} : null), render: () => createElement(LazyNote) });
		registerPakkiReactRoute({ id: 't-exp', match: (p) => (p === '/explore' ? {} : null), render: () => createElement(LazyExplore) });
		registerPakkiReactRoute({ id: 't-notif', match: (p) => (p === '/my/notifications' ? {} : null), render: () => createElement(LazyNotif) });
		registerPakkiReactRoute({ id: 't-ann', match: (p) => (p === '/announcements' ? {} : null), render: () => createElement(LazyAnn) });
		setAccount({ id: 'touch-u1', username: 'alice', token: 'tok-1', hasUnreadNotification: true, unreadNotificationsCount: 2 } as AccountWithToken);

		const makeSnap = (viewport: 'desktop' | 'mobile'): PakkiSnapshot => ({
			fullPath: '/',
			isTimelineRoute: true,
			pageNeedWideArea: false,
			darkMode: false,
			animation: false,
			viewport,
			uiMode: 'pakki',
			user: {
				id: 'touch-u1',
				username: 'alice',
				name: 'Alice',
				avatarUrl: '',
				followingCount: 1,
				followersCount: 1,
				chatAvailable: false,
				hasUnreadNotification: true,
				unreadNotificationsCount: 2,
				hasUnreadChatMessages: false,
			},
			instanceName: 'Test',
			instanceIconUrl: '/favicon.ico',
			maxNoteTextLength: 3000,
			timelineSrc: 'home',
			timelineTabs: [],
			pinnedListIds: [],
			pinnedAntennaIds: [],
			timelineFilter: { withRenotes: true, withReplies: true, withSensitive: false, onlyFiles: false },
			canFilterReplies: true,
			defaultVisibility: 'public',
			defaultLocalOnly: false,
			navPrimary: [
				{ id: 'explore', label: 'Explore', icon: 'ti ti-hash', to: '/explore' },
				{ id: 'notifications', label: 'Notifications', icon: 'ti ti-bell', to: '/my/notifications' },
			],
			navSecondary: [
				{ id: 'announcements', label: 'Announcements', icon: 'ti ti-speakerphone', to: '/announcements' },
			],
			navMobileDrawer: [
				{ id: 'announcements', label: 'Announcements', icon: 'ti ti-speakerphone', to: '/announcements' },
			],
			hasSecondaryUnread: false,
			themePreviewMode: false,
			allowSignup: false,
			pakkiFont: 'serif',
			pakkiContrast: 'high',
		});
		const makeBridge = (snap: PakkiSnapshot): PakkiBridge => ({
			subscribe: () => () => {},
			getSnapshot: () => snap,
			actions: { navigate: vi.fn(), loadTrends: vi.fn(async () => []), loadStoredAccounts: vi.fn(async () => []) } as unknown as PakkiBridge['actions'],
			dispose: () => {},
		});

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		try {
			const deskSnap = makeSnap('desktop');
			const deskBridge = makeBridge(deskSnap);
			act(() => {
				root.render(
					createElement(PakkiHostProvider, { bridge: deskBridge },
						createElement(PakkiApp, {
							bridge: deskBridge,
							renderBanners: () => createElement('div', null,
								createElement('div', { 'data-pakki-note-open-id': 'ntouch1', 'data-testid': 'touch-note' }, 'Note'),
								createElement(PakkiButton, { type: 'routerLink', to: '/notes/ntouch2', dataTestId: 'touch-btn' }, 'Btn'),
							),
						}),
					),
				);
			});
			const touchNote = container.querySelector<HTMLElement>('[data-testid="touch-note"]')!;
			const touchBtn = container.querySelector<HTMLElement>('[data-testid="touch-btn"]')!;
			const navExplore = container.querySelector<HTMLElement>('[data-pakki-nav-id="explore"]')!;
			const navNotif = container.querySelector<HTMLElement>('[data-pakki-nav-id="notifications"]')!;

			act(() => {
				touchNote.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }));
				touchNote.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
				touchBtn.dispatchEvent(new window.PointerEvent('pointerenter', { bubbles: true, pointerType: 'touch' }));
				touchBtn.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
				navExplore.dispatchEvent(new window.PointerEvent('pointerenter', { bubbles: true, pointerType: 'touch' }));
				navExplore.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
				navNotif.dispatchEvent(new window.PointerEvent('pointerenter', { bubbles: true, pointerType: 'touch' }));
				navNotif.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
			});
			await vi.advanceTimersByTimeAsync(250);
			expect(noteChunk).toHaveBeenCalledTimes(1);
			expect(exploreChunk).toHaveBeenCalledTimes(1);
			expect(notifChunk).toHaveBeenCalledTimes(1);
			expect(request).not.toHaveBeenCalled();

			const mobileSnap = makeSnap('mobile');
			const mobileBridge = makeBridge(mobileSnap);
			const dockEl = container;
			act(() => {
				root.render(
					createElement(PakkiHostProvider, { bridge: mobileBridge },
						createElement(PakkiApp, { bridge: mobileBridge }),
					),
				);
			});
			const dock = dockEl.querySelector<HTMLElement>('[data-pakki-mobile-dock="true"]')!;
			vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 56));
			act(() => {
				dock.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 150, clientY: 20 }));
				dock.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 350, clientY: 20 }));
			});
			await vi.advanceTimersByTimeAsync(250);
			expect(request).not.toHaveBeenCalled();

			const noopDrag = {
				active: null,
				isSettling: false,
				dropTarget: null,
				motion: { primary: { shifts: {}, trailingShift: { offsetY: 0, delayMs: 0 } }, drawer: { shifts: {}, trailingShift: { offsetY: 0, delayMs: 0 } } },
				startPress: vi.fn(),
				shouldSuppressClick: () => false,
				setGhostRef: vi.fn(),
			} as unknown as PakkiNavDragController;
			act(() => {
				root.render(
					createElement(PakkiSideDrawer, {
						isOpen: true,
						snapshot: deskSnap,
						actions: deskBridge.actions,
						wideOverride: false,
						navDrag: noopDrag,
						onToggleWide: vi.fn(),
						onDismiss: vi.fn(),
					}),
				);
			});
			const drawerAnn = container.querySelector<HTMLElement>('[data-pakki-drawer-nav-id="announcements"]')!;
			act(() => {
				drawerAnn.dispatchEvent(new window.PointerEvent('pointerenter', { bubbles: true, pointerType: 'touch' }));
				drawerAnn.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
			});
			await vi.advanceTimersByTimeAsync(250);
			expect(annChunk).toHaveBeenCalledTimes(1);
			expect(request).not.toHaveBeenCalled();
		} finally {
			act(() => root.unmount());
			container.remove();
		}
	});

	it('prefetches /explore and /my/notifications on mouse hover with cooldown, unread bypass, weak-network guard, and single consumption in usePakkiPaginator', async () => {
		commitPref('useGroupedNotifications', true);
		setAccount({ id: 'nav-u1', username: 'alice', token: 'tok-1', hasUnreadNotification: false, unreadNotificationsCount: 0 } as AccountWithToken);
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/featured') return [{ id: 'f-1' }];
			if (endpoint === 'i/notifications-grouped') return [{ id: 'nt-1' }];
			return [];
		});
		setPakkiApiRuntime({ request } as unknown as PakkiApiRuntime);

		prefetchPakkiRouteOnHover('/explore');
		await vi.advanceTimersByTimeAsync(120);
		expect(request).toHaveBeenCalledTimes(1);
		expect(request).toHaveBeenCalledWith('notes/featured', { limit: 10 }, undefined, undefined, { silent: true });

		let paginatorItems: string[] = [];
		function ExploreConsumeProbe() {
			const p = usePakkiPaginator<{ id: string }>({ endpoint: 'notes/featured', initialLimit: 10, params: {} });
			paginatorItems = p.items.map((x) => x.id);
			return null;
		}
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		try {
			await act(async () => {
				root.render(createElement(ExploreConsumeProbe));
				await Promise.resolve();
			});
			expect(paginatorItems).toEqual(['f-1']);
			expect(request).toHaveBeenCalledTimes(1);

			prefetchPakkiRouteOnHover('/explore');
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(15_001);
			prefetchPakkiRouteOnHover('/explore');
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(2);
			expect(consumePakkiPrimaryNavIntent('notes/featured', { limit: 10 })).not.toBeNull();

			prefetchPakkiRouteOnHover('/my/notifications');
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(3);
			expect(request).toHaveBeenLastCalledWith(
				'i/notifications-grouped',
				{ excludeDirectMessages: true, markAsRead: false, limit: 20 },
				undefined,
				undefined,
				{ silent: true },
			);

			pakkiIntentPrefetchStore.clear();
			prefetchPakkiRouteOnHover('/my/notifications');
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(3);

			setAccount({ id: 'nav-u1', username: 'alice', token: 'tok-1', hasUnreadNotification: true, unreadNotificationsCount: 1 } as AccountWithToken);
			prefetchPakkiRouteOnHover('/my/notifications');
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(4);

			invalidatePakkiTimelineCache();
			Object.defineProperty(window.navigator, 'connection', { value: { saveData: true, effectiveType: '2g' }, configurable: true });
			prefetchPakkiRouteOnHover('/explore');
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(4);
		} finally {
			act(() => root.unmount());
			container.remove();
		}
	});
});
