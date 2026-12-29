/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, createApp, defineComponent, h, KeepAlive, markRaw, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const streamMocks = vi.hoisted(() => ({
	connections: [] as Array<{
		on: ReturnType<typeof vi.fn>;
		off: ReturnType<typeof vi.fn>;
		send: ReturnType<typeof vi.fn>;
		dispose: ReturnType<typeof vi.fn>;
	}>,
	useChannel: vi.fn(),
}));

vi.mock('@/stream.js', () => ({
	useStream: () => ({
		useChannel: (...args: unknown[]) => streamMocks.useChannel(...args),
	}),
}));

vi.mock('@/os.js', () => ({
	contextMenu: vi.fn(),
}));

vi.mock('@/preferences.js', () => ({
	prefer: {
		s: {
			numberOfPageCache: 5,
			enablePullToRefresh: false,
			animation: false,
		},
		r: {
			enableInfiniteScroll: { value: true },
		},
	},
}));

vi.mock('@/pages/admin/overview.queue.chart.vue', () => ({
	default: defineComponent({
		name: 'OverviewQueueChartStub',
		setup(_props, { expose }) {
			expose({
				pushData: vi.fn(),
				setData: vi.fn(),
			});
			return () => h('div', { 'data-chart-stub': 'true' });
		},
	}),
}));

import NestedRouterView from '@/components/global/NestedRouterView.vue';
import MkPagination from '@/components/MkPagination.vue';
import OverviewQueue from '@/pages/admin/overview.queue.vue';
import { useScrollPositionKeeper } from '@/composables/use-scroll-position-keeper.js';
import {
	buildClassicHistoryScrollKey,
	clearClassicHistoryScrollForTest,
	consumeClassicHistoryPaginatorWindow,
	getClassicHistoryScroll,
	MAX_SINGLE_SNAPSHOT_ITEMS,
	MAX_TOTAL_HISTORY_ITEMS,
	notifyBeforeClassicHistoryStep,
	pruneClassicHistoryFromNavIdx,
	setClassicHistoryPaginatorWindow,
	setClassicHistoryScroll,
	setClassicSessionNavIdx,
} from '@/utility/history-scroll-store.js';
import { deepEqual } from '@/utility/deep-equal.js';
import { Paginator, type IPaginator } from '@/utility/paginator.js';
import { mainRouter } from '@/router.js';
import { DI } from '@/di.js';

describe('Classic KeepAlive lifecycle fixes', () => {
	beforeEach(() => {
		streamMocks.connections.length = 0;
		streamMocks.useChannel.mockReset().mockImplementation(() => {
			const conn = {
				on: vi.fn(),
				off: vi.fn(),
				send: vi.fn(),
				dispose: vi.fn(),
			};
			streamMocks.connections.push(conn);
			return conn;
		});
	});

	test('NestedRouterView ignores route changes belonging to a different parent route while kept alive', async () => {
		const SettingsProfile = defineComponent({ name: 'SettingsProfile', render: () => h('div', { 'data-page': 'settings-profile' }, 'Profile') });
		const SettingsDrive = defineComponent({ name: 'SettingsDrive', render: () => h('div', { 'data-page': 'settings-drive' }, 'Drive') });
		const AdminOverview = defineComponent({ name: 'AdminOverview', render: () => h('div', { 'data-page': 'admin-overview' }, 'Admin') });

		const settingsRoute = { path: '/settings', name: 'settings', component: {} };
		const adminRoute = { path: '/admin', component: {} };
		const profileRoute = { path: '/profile', name: 'profile', component: SettingsProfile };
		const driveRoute = { path: '/drive', name: 'drive', component: SettingsDrive };
		const overviewRoute = { path: '/overview', name: 'overview', component: AdminOverview };

		let currentFullPath = '/settings/profile';
		const listeners = new Set<(payload: { resolved: any }) => void>();
		const fakeRouter: any = {
			current: {
				route: settingsRoute,
				props: new Map(),
				child: { route: profileRoute, props: new Map() },
			},
			getCurrentFullPath: () => currentFullPath,
			useListener: (_ev: string, fn: (payload: { resolved: any }) => void) => {
				listeners.add(fn);
			},
		};

		const emitChange = (resolved: any, fullPath: string) => {
			currentFullPath = fullPath;
			fakeRouter.current = resolved;
			for (const fn of listeners) fn({ resolved });
		};

		const showSettings = ref(true);
		const Host = defineComponent({
			setup() {
				return () => h(KeepAlive, null, {
					default: () => showSettings.value
						? h(NestedRouterView, { key: 'settings-nested', router: fakeRouter })
						: h('div', { 'data-page': 'other-host' }, 'Other'),
				});
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(Host);
		app.provide(DI.routerCurrentDepth, 1);
		app.mount(container);

		try {
			await nextTick();
			expect(container.querySelector('[data-page="settings-profile"]')).not.toBeNull();

			// Deactivate settings host and navigate to /admin/overview at the same depth=1.
			showSettings.value = false;
			await nextTick();
			emitChange({
				route: adminRoute,
				props: new Map(),
				child: { route: overviewRoute, props: new Map() },
			}, '/admin/overview');
			await nextTick();

			// Reactivate settings host on /settings/profile: must NOT have mounted AdminOverview inside settings.
			emitChange({
				route: settingsRoute,
				props: new Map(),
				child: { route: profileRoute, props: new Map() },
			}, '/settings/profile');
			showSettings.value = true;
			await nextTick();
			expect(container.querySelector('[data-page="admin-overview"]')).toBeNull();
			expect(container.querySelector('[data-page="settings-profile"]')).not.toBeNull();

			// Navigating within the same owner route (/settings/drive) still updates normally.
			emitChange({
				route: settingsRoute,
				props: new Map(),
				child: { route: driveRoute, props: new Map() },
			}, '/settings/drive');
			await nextTick();
			expect(container.querySelector('[data-page="settings-drive"]')).not.toBeNull();
		} finally {
			app.unmount();
			container.remove();
		}
	});

	test('NestedRouterView isolates parent route params and mounts safely when router depth is shallower than currentDepth', async () => {
		const ChildA = defineComponent({ name: 'ChildA', render: () => h('div', { 'data-page': 'child-a' }, 'A') });
		const ChildB = defineComponent({ name: 'ChildB', render: () => h('div', { 'data-page': 'child-b' }, 'B') });

		const parentRoute = { path: '/group/:id', component: {} };
		const childARoute = { path: '/a', component: ChildA };
		const childBRoute = { path: '/b', component: ChildB };

		let currentFullPath = '/group/1/a';
		const listeners = new Set<(payload: { resolved: any }) => void>();
		const fakeRouter: any = {
			current: {
				route: parentRoute,
				props: new Map([['id', '1']]),
				child: { route: childARoute, props: new Map() },
			},
			getCurrentFullPath: () => currentFullPath,
			useListener: (_ev: string, fn: (payload: { resolved: any }) => void) => {
				listeners.add(fn);
			},
		};

		const emitChange = (resolved: any, fullPath: string) => {
			currentFullPath = fullPath;
			fakeRouter.current = resolved;
			for (const fn of listeners) fn({ resolved });
		};

		const container1 = document.createElement('div');
		document.body.appendChild(container1);
		const app1 = createApp(defineComponent({
			setup: () => () => h(NestedRouterView, { router: fakeRouter }),
		}));
		app1.provide(DI.routerCurrentDepth, 1);
		app1.mount(container1);

		try {
			await nextTick();
			expect(container1.querySelector('[data-page="child-a"]')).not.toBeNull();

			// Same parent route object with different :id param must NOT update this instance.
			emitChange({
				route: parentRoute,
				props: new Map([['id', '2']]),
				child: { route: childBRoute, props: new Map() },
			}, '/group/2/b');
			await nextTick();
			expect(container1.querySelector('[data-page="child-b"]')).toBeNull();
			expect(container1.querySelector('[data-page="child-a"]')).not.toBeNull();
		} finally {
			app1.unmount();
			container1.remove();
		}

		// Mounting with ownerPath when router.current has no child (depth 0) must not throw.
		const shallowListeners = new Set<(payload: { resolved: any }) => void>();
		const settingsRoute = { path: '/settings', name: 'settings', component: {} };
		const noteRoute = { path: '/notes/:noteId', component: {} };
		const shallowRouter: any = {
			current: {
				route: noteRoute,
				props: new Map([['noteId', 'n1']]),
			},
			getCurrentFullPath: () => '/notes/n1',
			useListener: (_ev: string, fn: (payload: { resolved: any }) => void) => {
				shallowListeners.add(fn);
			},
		};

		const container2 = document.createElement('div');
		document.body.appendChild(container2);
		const app2 = createApp(defineComponent({
			setup: () => () => h(NestedRouterView, { router: shallowRouter, ownerPath: '/settings' }),
		}));
		app2.provide(DI.routerCurrentDepth, 1);
		expect(() => app2.mount(container2)).not.toThrow();
		try {
			await nextTick();
			const settingsResolved = {
				route: settingsRoute,
				props: new Map(),
				child: { route: childARoute, props: new Map() },
			};
			shallowRouter.current = settingsResolved;
			for (const fn of shallowListeners) fn({ resolved: settingsResolved });
			await nextTick();
			expect(container2.querySelector('[data-page="child-a"]')).not.toBeNull();
		} finally {
			app2.unmount();
			container2.remove();
		}
	});

	test('NestedRouterView tightens internal KeepAlive to retain only the active sub-tab when parent deactivates, then restores max 4 on activation', async () => {
		const counts = {
			a: { mount: 0, unmount: 0, activated: 0, deactivated: 0 },
			b: { mount: 0, unmount: 0, activated: 0, deactivated: 0 },
			c: { mount: 0, unmount: 0, activated: 0, deactivated: 0 },
			d: { mount: 0, unmount: 0, activated: 0, deactivated: 0 },
		};
		const makeTab = (id: keyof typeof counts) => defineComponent({
			name: `Tab_${id}`,
			setup() {
				const localNote = ref(`state-${id}`);
				onMounted(() => { counts[id].mount++; });
				onUnmounted(() => { counts[id].unmount++; });
				onActivated(() => { counts[id].activated++; });
				onDeactivated(() => { counts[id].deactivated++; });
				return () => h('div', { 'data-tab': id }, localNote.value);
			},
		});

		const settingsRoute = { path: '/settings', name: 'settings', component: {} };
		const otherRoute = { path: '/other', name: 'other', component: {} };
		const tabRoutes = {
			a: { path: '/a', component: makeTab('a') },
			b: { path: '/b', component: makeTab('b') },
			c: { path: '/c', component: makeTab('c') },
			d: { path: '/d', component: makeTab('d') },
		};

		let currentFullPath = '/settings/a';
		const listeners = new Set<(payload: { resolved: any }) => void>();
		const fakeRouter: any = {
			current: { route: settingsRoute, props: new Map(), child: { route: tabRoutes.a, props: new Map() } },
			getCurrentFullPath: () => currentFullPath,
			useListener: (_ev: string, fn: (payload: { resolved: any }) => void) => { listeners.add(fn); },
		};
		const navigate = (resolved: any, fullPath: string) => {
			currentFullPath = fullPath;
			fakeRouter.current = resolved;
			for (const fn of listeners) fn({ resolved });
		};

		const showSettings = ref(true);
		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(defineComponent({
			setup() {
				return () => h(KeepAlive, null, {
					default: () => showSettings.value
						? h(NestedRouterView, { key: 'settings', router: fakeRouter })
						: h('div', { 'data-page': 'away' }, 'Away'),
				});
			},
		}));
		app.provide(DI.routerCurrentDepth, 1);
		app.mount(container);

		try {
			await nextTick();
			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.b, props: new Map() } }, '/settings/b');
			await nextTick();
			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.c, props: new Map() } }, '/settings/c');
			await nextTick();
			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.d, props: new Map() } }, '/settings/d');
			await nextTick();

			expect([counts.a.mount, counts.b.mount, counts.c.mount, counts.d.mount]).toEqual([1, 1, 1, 1]);
			expect([counts.a.unmount, counts.b.unmount, counts.c.unmount, counts.d.unmount]).toEqual([0, 0, 0, 0]);

			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.a, props: new Map() } }, '/settings/a');
			await nextTick();
			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.d, props: new Map() } }, '/settings/d');
			await nextTick();
			expect([counts.a.mount, counts.b.mount, counts.c.mount, counts.d.mount]).toEqual([1, 1, 1, 1]);

			showSettings.value = false;
			navigate({ route: otherRoute, props: new Map() }, '/other');
			await nextTick();
			await nextTick();

			expect(counts.a.unmount).toBe(1);
			expect(counts.b.unmount).toBe(1);
			expect(counts.c.unmount).toBe(1);
			expect(counts.d.unmount).toBe(0);

			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.d, props: new Map() } }, '/settings/d');
			showSettings.value = true;
			await nextTick();
			await nextTick();

			expect(counts.d.mount).toBe(1);
			expect(container.querySelector('[data-tab="d"]')).not.toBeNull();

			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.a, props: new Map() } }, '/settings/a');
			await nextTick();
			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.b, props: new Map() } }, '/settings/b');
			await nextTick();
			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.c, props: new Map() } }, '/settings/c');
			await nextTick();
			navigate({ route: settingsRoute, props: new Map(), child: { route: tabRoutes.d, props: new Map() } }, '/settings/d');
			await nextTick();

			expect(counts.d.mount).toBe(1);
			expect([counts.a.mount, counts.b.mount, counts.c.mount]).toEqual([2, 2, 2]);
			expect([counts.a.unmount, counts.b.unmount, counts.c.unmount]).toEqual([1, 1, 1]);
		} finally {
			app.unmount();
			container.remove();
		}
	});

	test('NestedRouterView prunes inactive parameterized sibling sharing the same component definition', async () => {
		const mountedIds: string[] = [];
		const unmountedIds: string[] = [];
		const SharedChild = defineComponent({
			name: 'SharedChild',
			props: { id: { type: String, required: true } },
			setup(props) {
				onMounted(() => { mountedIds.push(props.id); });
				onUnmounted(() => { unmountedIds.push(props.id); });
				return () => h('div', { 'data-shared-id': props.id }, props.id);
			},
		});

		const parentRoute = { path: '/admin', component: {} };
		const childRoute = { path: '/roles/:id', component: SharedChild };
		let currentFullPath = '/admin/roles/1';
		const listeners = new Set<(payload: { resolved: any }) => void>();
		const fakeRouter: any = {
			current: { route: parentRoute, props: new Map(), child: { route: childRoute, props: new Map([['id', '1']]) } },
			getCurrentFullPath: () => currentFullPath,
			useListener: (_ev: string, fn: (payload: { resolved: any }) => void) => { listeners.add(fn); },
		};
		const navigate = (resolved: any, fullPath: string) => {
			currentFullPath = fullPath;
			fakeRouter.current = resolved;
			for (const fn of listeners) fn({ resolved });
		};

		const showParent = ref(true);
		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(defineComponent({
			setup() {
				return () => h(KeepAlive, null, {
					default: () => showParent.value
						? h(NestedRouterView, { key: 'admin', router: fakeRouter })
						: h('div', { 'data-away': 'true' }),
				});
			},
		}));
		app.provide(DI.routerCurrentDepth, 1);
		app.mount(container);

		try {
			await nextTick();
			navigate({ route: parentRoute, props: new Map(), child: { route: childRoute, props: new Map([['id', '2']]) } }, '/admin/roles/2');
			await nextTick();
			expect(mountedIds).toEqual(['1', '2']);
			expect(unmountedIds).toEqual([]);

			showParent.value = false;
			await nextTick();
			await nextTick();

			expect(unmountedIds).toEqual(['1']);

			showParent.value = true;
			await nextTick();
			expect(container.querySelector('[data-shared-id="2"]')).not.toBeNull();
			expect(mountedIds).toEqual(['1', '2']);
		} finally {
			app.unmount();
			container.remove();
		}
	});

	test('overview.queue.vue disconnects queueStats on deactivation and reconnects on reactivation', async () => {
		const active = ref(true);
		const Host = defineComponent({
			setup() {
				return () => h(KeepAlive, null, {
					default: () => active.value
						? h(OverviewQueue, { key: 'deliver', domain: 'deliver' })
						: h('div', 'away'),
				});
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(Host);
		app.mount(container);

		try {
			await nextTick();

			// Initial mount + initial onActivated must connect exactly once.
			expect(streamMocks.connections).toHaveLength(1);
			const firstConn = streamMocks.connections[0]!;
			expect(firstConn.send).toHaveBeenCalledWith('requestLog', expect.objectContaining({ length: 100 }));
			expect(firstConn.dispose).not.toHaveBeenCalled();

			// Deactivating disposes the queueStats WebSocket subscription.
			active.value = false;
			await nextTick();
			expect(firstConn.off).toHaveBeenCalledWith('stats', expect.any(Function));
			expect(firstConn.off).toHaveBeenCalledWith('statsLog', expect.any(Function));
			expect(firstConn.dispose).toHaveBeenCalledTimes(1);

			// Reactivating creates a fresh connection and re-requests logs.
			active.value = true;
			await nextTick();
			expect(streamMocks.connections).toHaveLength(2);
			const secondConn = streamMocks.connections[1]!;
			expect(secondConn.send).toHaveBeenCalledWith('requestLog', expect.objectContaining({ length: 100 }));

			// Unmounting disposes the active connection cleanly.
			app.unmount();
			expect(secondConn.dispose).toHaveBeenCalledTimes(1);
		} finally {
			container.remove();
		}
	});

	test('MkPagination computedParams deepEqual guard skips spurious paginator reload when background users/show replaces user reference on KeepAlive reactivation', async () => {
		expect(deepEqual({ a: undefined }, { b: undefined })).toBe(false);

		const userRef = ref({ id: 'u-bob', username: 'bob', followersCount: 10 });
		const tabRef = ref<'all' | 'notes'>('all');
		const reloadSpy = vi.fn(async () => {});
		const initSpy = vi.fn(async () => {});

		const computedParams = computed(() => ({
			userId: userRef.value.id,
			withRenotes: tabRef.value === 'all',
			withReplies: tabRef.value === 'all',
		}));

		const fakePaginator = {
			items: ref([{ id: 'n-1', createdAt: '2026-01-01T00:00:00.000Z' }]),
			queuedAheadItemsCount: ref(0),
			fetching: ref(false),
			fetchingOlder: ref(false),
			fetchingNewer: ref(false),
			refreshing: ref(false),
			canFetchOlder: ref(false),
			canFetchNewer: ref(false),
			canSearch: false,
			error: ref(false),
			fetchOlderFailed: ref(false),
			computedParams: computedParams as unknown as IPaginator['computedParams'],
			initialId: null,
			initialDate: null,
			initialDirection: 'older',
			noPaging: false,
			searchQuery: ref(''),
			order: ref('newest'),
			init: initSpy,
			reload: reloadSpy,
			softReload: vi.fn(async () => {}),
			fetchOlder: vi.fn(async () => {}),
			fetchNewer: vi.fn(async () => {}),
			trim: vi.fn(),
			unshiftItems: vi.fn(),
			pushItems: vi.fn(),
			prepend: vi.fn(),
			enqueue: vi.fn(),
			releaseQueue: vi.fn(),
			removeItem: vi.fn(),
			updateItem: vi.fn(),
		} as unknown as IPaginator;

		const active = ref(true);
		const Host = defineComponent({
			setup() {
				return () => h(KeepAlive, null, {
					default: () => active.value
						? h(MkPagination as any, {
							key: '/@bob',
							paginator: fakePaginator,
							pullToRefresh: false,
							forceDisableInfiniteScroll: true,
						}, {
							default: ({ items }: { items: Array<{ id: string }> }) => h('div', { 'data-items-count': String(items.length) }),
						})
						: h('div', { 'data-note-detail': 'true' }, 'Note'),
				});
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(Host);
		app.directive('appear', {});
		app.mount(container);

		try {
			await nextTick();
			expect(initSpy).toHaveBeenCalledTimes(1);
			expect(reloadSpy).not.toHaveBeenCalled();

			// Navigate to Note Detail and back (KeepAlive deactivate -> activate)
			active.value = false;
			await nextTick();
			active.value = true;
			await nextTick();

			// Background users/show refresh replaces userRef.value with a brand-new object reference for the same user
			userRef.value = { id: 'u-bob', username: 'bob', followersCount: 11 };
			await nextTick();
			expect(reloadSpy).not.toHaveBeenCalled();

			// Switching timeline filter genuinely changes computedParams values -> triggers reload exactly once
			tabRef.value = 'notes';
			await nextTick();
			expect(reloadSpy).toHaveBeenCalledTimes(1);
		} finally {
			app.unmount();
			container.remove();
		}
	});

	test('useScrollPositionKeeper preserves scrollTop across KeepAlive detached scroll reset and profile-header mid-scroll without anchors above midpoint', async () => {
		const active = ref(true);

		const ScrollableProfileStub = defineComponent({
			name: 'ScrollableProfileStub',
			setup() {
				const scrollerRef = ref<HTMLElement | null>(null);
				useScrollPositionKeeper(scrollerRef);
				return () => h('div', {
					ref: scrollerRef,
					'data-profile-scroller': 'true',
					style: { overflowY: 'auto', height: '400px' },
				}, [
					h('div', { 'data-profile-header': 'true', style: { height: '700px' } }),
					h('div', { 'data-scroll-anchor': 'note-1', style: { height: '200px' } }),
				]);
			},
		});

		const Host = defineComponent({
			setup() {
				return () => h(KeepAlive, null, {
					default: () => active.value
						? h(ScrollableProfileStub, { key: '/@bob' })
						: h('div', { 'data-note-page': 'true' }),
				});
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(Host);
		app.mount(container);

		try {
			await nextTick();
			const scroller = container.querySelector<HTMLElement>('[data-profile-scroller="true"]')!;
			const anchorEl = scroller.querySelector<HTMLElement>('[data-scroll-anchor="note-1"]')!;
			expect(scroller).not.toBeNull();

			scroller.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400);
			anchorEl.getBoundingClientRect = () => new DOMRect(0, 700 - scroller.scrollTop, 400, 200);

			// 1. Scroll deep enough to lock onto anchor note-1 (700 - 550 = 150 <= midpoint 200)
			scroller.scrollTop = 550;
			scroller.dispatchEvent(new Event('pointerdown'));

			// 2. Scroll back up into profile header region (scrollTop = 320 >= 100, anchorTop = 380 > midpoint 200)
			// Must clear stale anchorId and remember savedScrollTop = 320!
			scroller.scrollTop = 320;
			scroller.dispatchEvent(new Event('scroll'));
			scroller.dispatchEvent(new Event('pointerdown'));

			// 3. Navigate away: KeepAlive moves scroller to offscreen storageContainer; browsers reset detached scrollTop to 0
			active.value = false;
			scroller.scrollTop = 0;
			await nextTick();

			// 4. Return via Back: Frame 0 onActivated must immediately restore scrollTop = 320 (not 0 and not stale 550!)
			active.value = true;
			await nextTick();
			expect(scroller.scrollTop).toBe(320);
		} finally {
			app.unmount();
			container.remove();
		}
	});

	test('useScrollPositionKeeper cancels delayed 100ms restore once user scrolls and clears pending timers on deactivate', async () => {
		vi.useFakeTimers();
		const active = ref(true);

		const ScrollableStub = defineComponent({
			name: 'ScrollableStub',
			setup() {
				const scrollerRef = ref<HTMLElement | null>(null);
				useScrollPositionKeeper(scrollerRef);
				return () => h('div', {
					ref: scrollerRef,
					'data-stub-scroller': 'true',
					style: { overflowY: 'auto', height: '400px' },
				}, [h('div', { style: { height: '2000px' } })]);
			},
		});

		const Host = defineComponent({
			setup() {
				return () => h(KeepAlive, null, {
					default: () => active.value
						? h(ScrollableStub, { key: '/timeline' })
						: h('div', { 'data-other-page': 'true' }),
				});
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(Host);
		app.mount(container);

		try {
			await nextTick();
			const scroller = container.querySelector<HTMLElement>('[data-stub-scroller="true"]')!;

			// Scroll to 600px and navigate away.
			scroller.scrollTop = 600;
			scroller.dispatchEvent(new Event('scroll'));
			active.value = false;
			await nextTick();
			scroller.scrollTop = 0;

			// Return to cached page: immediately restores 600px.
			active.value = true;
			await nextTick();
			expect(scroller.scrollTop).toBe(600);

			// User immediately scrolls down to 720px before the 100ms restore fires.
			scroller.scrollTop = 720;
			scroller.dispatchEvent(new Event('scroll'));
			vi.advanceTimersByTime(150);
			expect(scroller.scrollTop).toBe(720);

			// Navigating away and returning again restores the new 720px position.
			active.value = false;
			await nextTick();
			scroller.scrollTop = 0;
			active.value = true;
			await nextTick();
			expect(scroller.scrollTop).toBe(720);

			// Rapidly leaving before 100ms cancels the stale timer cleanly.
			active.value = false;
			await nextTick();
			scroller.scrollTop = 0;
			vi.advanceTimersByTime(150);
			expect(scroller.scrollTop).toBe(0);
		} finally {
			app.unmount();
			container.remove();
			vi.useRealTimers();
		}
	});

	test('useScrollPositionKeeper skips 0x0 hidden anchors, tolerates virtualAnchorAdjusted stamps, restores negative column-reverse scrollTop, and stores bounded LRU history entries', async () => {
		vi.useFakeTimers();
		clearClassicHistoryScrollForTest();

		for (let i = 0; i < 125; i++) {
			setClassicHistoryScroll(buildClassicHistoryScrollKey(i, `/p/${i}`), {
				anchorId: null,
				anchorLocalY: 0,
				scrollTop: i * 10,
				axis: 'normal',
			});
		}
		expect(getClassicHistoryScroll(buildClassicHistoryScrollKey(0, '/p/0'))).toBeUndefined();
		expect(getClassicHistoryScroll(buildClassicHistoryScrollKey(124, '/p/124'))?.scrollTop).toBe(1240);

		const active = ref(true);
		let headerExtra = 0;

		const ProfileAndChatProbe = defineComponent({
			props: { reversed: { type: Boolean, default: false } },
			setup(props) {
				const scrollerRef = ref<HTMLElement | null>(null);
				useScrollPositionKeeper(scrollerRef, { reversed: () => props.reversed });
				return () => h('div', {
					ref: scrollerRef,
					class: props.reversed ? '_pageScrollableReversed' : '_pageScrollable',
					style: { overflowY: 'auto', height: '400px' },
				}, [
					h('div', { 'data-inner': 'true' }, [
						h('div', { 'data-visible-note': 'true', 'data-scroll-anchor': 'note-vis' }),
						h('div', { 'data-hidden-file': 'true', 'data-scroll-anchor': 'file-hidden' }),
					]),
				]);
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const reversedMode = ref(false);
		const app = createApp({
			render: () => h(KeepAlive, null, {
				default: () => active.value
					? h(ProfileAndChatProbe, { key: reversedMode.value ? 'chat' : 'profile', reversed: reversedMode.value })
					: h('div', { 'data-detail': 'true' }),
			}),
		});
		app.mount(container);

		try {
			await nextTick();
			const scroller = container.querySelector<HTMLElement>('._pageScrollable')!;
			const visNote = scroller.querySelector<HTMLElement>('[data-visible-note="true"]')!;
			const hiddenFile = scroller.querySelector<HTMLElement>('[data-hidden-file="true"]')!;

			scroller.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400);
			visNote.getBoundingClientRect = () => new DOMRect(0, 420 + headerExtra - scroller.scrollTop, 400, 140);
			hiddenFile.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);

			scroller.scrollTop = 360;
			scroller.dispatchEvent(new Event('pointerdown'));

			active.value = false;
			scroller.scrollTop = 0;
			await nextTick();

			active.value = true;
			await nextTick();
			expect(scroller.scrollTop).toBe(360);

			scroller.dataset.virtualAnchorAdjusted = '390';
			scroller.scrollTop = 390;
			scroller.dispatchEvent(new Event('scroll'));

			headerExtra = 85;
			vi.advanceTimersByTime(110);
			expect(scroller.scrollTop).toBe(445);

			reversedMode.value = true;
			await nextTick();
			const chatScroller = container.querySelector<HTMLElement>('._pageScrollableReversed')!;
			chatScroller.scrollTop = -640;
			chatScroller.dispatchEvent(new Event('scroll'));

			active.value = false;
			chatScroller.scrollTop = 0;
			await nextTick();

			active.value = true;
			await nextTick();
			expect(chatScroller.scrollTop).toBe(-640);
		} finally {
			app.unmount();
			container.remove();
			clearClassicHistoryScrollForTest();
			vi.useRealTimers();
		}
	});

	test('KeepAlive :max eviction restores both Paginator window and scroll position keyed by misskeyNavIdx on Back', async () => {
		clearClassicHistoryScrollForTest();
		const activeKey = ref('/@alice');
		const getPathSpy = vi.spyOn(mainRouter, 'getCurrentFullPath').mockImplementation(() => activeKey.value);
		const replaceSpy = vi.spyOn(mainRouter, 'replace').mockImplementation(() => {});
		let mountCount = 0;
		let initNetworkCalls = 0;

		const EvictablePage = defineComponent({
			name: 'EvictablePage',
			setup() {
				mountCount += 1;
				const scrollerRef = ref<HTMLElement | null>(null);
				const paginator = markRaw(new Paginator('users/notes', {
					params: { userId: 'u-alice' },
					limit: 10,
				}));
				const origInit = paginator.init;
				paginator.init = async () => {
					initNetworkCalls += 1;
					paginator.fetching.value = false;
					paginator.pushItems(
						Array.from({ length: 25 }, (_, idx) => ({
							id: `n-${String(25 - idx).padStart(2, '0')}`,
							createdAt: '2026-01-01T00:00:00.000Z',
						})) as any,
					);
					paginator.canFetchOlder.value = true;
					return Promise.resolve();
				};
				void origInit;
				paginator.order.value = 'oldest';
				useScrollPositionKeeper(scrollerRef);
				return () => h('div', {
					ref: scrollerRef,
					'data-evictable-scroller': 'true',
					style: { overflowY: 'auto', height: '400px' },
				}, [
					h(MkPagination as any, {
						paginator,
						pullToRefresh: false,
						forceDisableInfiniteScroll: true,
					}, {
						default: ({ items }: { items: Array<{ id: string }> }) => h(
							'div',
							{ 'data-rendered-count': String(items.length) },
							items.map(item => h('div', { key: item.id, 'data-scroll-anchor': item.id }, item.id)),
						),
					}),
				]);
			},
		});

		const DetailStubPage = defineComponent({
			name: 'DetailStubPage',
			props: { label: { type: String, required: true } },
			render() {
				return h('div', { 'data-detail-stub': this.label }, this.label);
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp({
			setup() {
				return () => h(KeepAlive, { max: 1 }, {
					default: () => activeKey.value === '/@alice'
						? h(EvictablePage, { key: '/@alice' })
						: activeKey.value === '/notes/1'
							? h(DetailStubPage, { key: '/notes/1', label: '1' })
							: h(DetailStubPage, { key: '/notes/2', label: '2' }),
				});
			},
		});
		window.dispatchEvent(new PopStateEvent('popstate', { state: { misskeyNavIdx: 40 } }));
		app.provide(DI.router, mainRouter);
		app.directive('appear', {});
		app.mount(container);

		try {
			await nextTick();
			await nextTick();
			expect(mountCount).toBe(1);
			expect(initNetworkCalls).toBe(1);

			const scroller1 = container.querySelector<HTMLElement>('[data-evictable-scroller="true"]')!;
			scroller1.scrollTop = 540;
			scroller1.dispatchEvent(new Event('scroll'));

			window.dispatchEvent(new PopStateEvent('popstate', { state: { misskeyNavIdx: 41 } }));
			activeKey.value = '/notes/1';
			await nextTick();

			window.dispatchEvent(new PopStateEvent('popstate', { state: { misskeyNavIdx: 42 } }));
			activeKey.value = '/notes/2';
			await nextTick();

			window.dispatchEvent(new PopStateEvent('popstate', { state: { misskeyNavIdx: 40 } }));
			activeKey.value = '/@alice';
			await nextTick();
			await nextTick();

			expect(mountCount).toBe(2);
			expect(initNetworkCalls).toBe(1);
			const restoredList = container.querySelector<HTMLElement>('[data-rendered-count]')!;
			expect(restoredList.getAttribute('data-rendered-count')).toBe('25');
			const scroller2 = container.querySelector<HTMLElement>('[data-evictable-scroller="true"]')!;
			expect(scroller2.scrollTop).toBe(540);
		} finally {
			getPathSpy.mockRestore();
			replaceSpy.mockRestore();
			app.unmount();
			container.remove();
			clearClassicHistoryScrollForTest();
		}
	});

	test('column-reverse chat with data-scroll-anchor restores exact negative scrollTop without half-screen offset', async () => {
		clearClassicHistoryScrollForTest();
		const active = ref(true);

		const ReversedChatProbe = defineComponent({
			setup() {
				const scrollerRef = ref<HTMLElement | null>(null);
				useScrollPositionKeeper(scrollerRef, { reversed: true });
				return () => h('div', {
					ref: scrollerRef,
					class: '_pageScrollableReversed',
					style: { overflowY: 'auto', height: '800px' },
				}, [
					h('div', { 'data-chat-inner': 'true' }, [
						h('div', { 'data-scroll-anchor': 'msg-1' }, 'msg-1'),
						h('div', { 'data-scroll-anchor': 'msg-2' }, 'msg-2'),
					]),
				]);
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp({
			render: () => h(KeepAlive, null, {
				default: () => active.value
					? h(ReversedChatProbe, { key: '/chat/u1' })
					: h('div', { key: '/other' }),
			}),
		});
		app.mount(container);

		try {
			await nextTick();
			const scroller = container.querySelector<HTMLElement>('._pageScrollableReversed')!;
			const msg1 = scroller.querySelector<HTMLElement>('[data-scroll-anchor="msg-1"]')!;
			const msg2 = scroller.querySelector<HTMLElement>('[data-scroll-anchor="msg-2"]')!;

			scroller.getBoundingClientRect = () => new DOMRect(0, 0, 500, 800);
			msg1.getBoundingClientRect = () => new DOMRect(0, 800 - 1040 - scroller.scrollTop, 500, 120);
			msg2.getBoundingClientRect = () => new DOMRect(0, 800 - 840 - scroller.scrollTop, 500, 120);

			scroller.scrollTop = -640;
			scroller.dispatchEvent(new Event('pointerdown'));
			expect(msg2.getBoundingClientRect().top).toBe(600);

			active.value = false;
			scroller.scrollTop = 0;
			await nextTick();

			active.value = true;
			await nextTick();
			expect(scroller.scrollTop).toBe(-640);
			expect(msg2.getBoundingClientRect().top).toBe(600);
		} finally {
			app.unmount();
			container.remove();
			clearClassicHistoryScrollForTest();
		}
	});

	test('isolates bidirectional note-context paginator slot keys, allows active in-page re-search, and isolates KeepAlive same-path multi-visit entries', async () => {
		clearClassicHistoryScrollForTest();

		const olderCtx = new Paginator('users/notes', {
			params: { userId: 'u-author' },
			initialId: 'n-100',
			initialDirection: 'older',
		});
		const newerCtx = new Paginator('users/notes', {
			params: { userId: 'u-author' },
			initialId: 'n-100',
			initialDirection: 'newer',
		});
		expect(olderCtx.getHistorySlotKey()).not.toBe(newerCtx.getHistorySlotKey());
		olderCtx.fetching.value = false;
		olderCtx.pushItems([{ id: 'n-099', createdAt: '2026-01-01T00:00:00.000Z' } as any]);
		const olderSnap = olderCtx.exportHistorySnapshot()!;
		expect(newerCtx.restoreHistorySnapshot(olderSnap)).toBe(false);

		let activePath = '/@alice';
		const activeRouteRef = ref('/@alice');
		const searchSeqRef = ref(0);
		const searchTermRef = ref('coffee');
		let searchInitCount = 0;
		let profileInitCount = 0;
		let profilePaginatorRef: Paginator<'users/notes'> | null = null;

		const getPathSpy = vi.spyOn(mainRouter, 'getCurrentFullPath').mockImplementation(() => activePath);
		const replaceSpy = vi.spyOn(mainRouter, 'replace').mockImplementation(() => {});

		const ProfilePage = defineComponent({
			name: 'ProfilePage',
			setup() {
				const scrollerRef = ref<HTMLElement | null>(null);
				const paginator = markRaw(new Paginator('users/notes', {
					params: { userId: 'u-alice' },
					limit: 10,
				}));
				profilePaginatorRef = paginator;
				paginator.init = async () => {
					profileInitCount += 1;
					paginator.fetching.value = false;
					paginator.items.value = Array.from({ length: 10 }, (_, i) => ({
						id: `p-${profileInitCount}-${i}`,
						createdAt: '2026-01-01T00:00:00.000Z',
					})) as any;
					return Promise.resolve();
				};
				useScrollPositionKeeper(scrollerRef);
				return () => h('div', {
					ref: scrollerRef,
					'data-profile-multi-scroller': 'true',
					style: { overflowY: 'auto', height: '400px' },
				}, [
					h(MkPagination as any, {
						paginator,
						pullToRefresh: false,
						forceDisableInfiniteScroll: true,
					}, {
						default: ({ items }: { items: Array<{ id: string }> }) => h('div', { 'data-profile-count': String(items.length) }),
					}),
				]);
			},
		});

		const SearchPage = defineComponent({
			name: 'SearchPage',
			setup() {
				const makePaginator = () => {
					const p = markRaw(new Paginator('notes/search', {
						params: { query: searchTermRef.value },
						limit: 10,
					}));
					p.init = async () => {
						searchInitCount += 1;
						p.fetching.value = false;
						p.pushItems([{ id: `hit-${searchInitCount}`, createdAt: '2026-01-01T00:00:00.000Z' } as any]);
						return Promise.resolve();
					};
					return p;
				};
				const paginatorRef = shallowRef(makePaginator());
				watch(searchSeqRef, () => {
					paginatorRef.value = makePaginator();
				});
				return () => h('div', null, [
					h(MkPagination as any, {
						key: `${searchSeqRef.value}:${searchTermRef.value}`,
						paginator: paginatorRef.value,
						pullToRefresh: false,
						forceDisableInfiniteScroll: true,
					}, {
						default: ({ items }: { items: Array<{ id: string }> }) => h('div', { 'data-search-count': String(items.length) }),
					}),
				]);
			},
		});

		const NotePage = defineComponent({
			name: 'NotePage',
			render: () => h('div', { 'data-note-stub': 'true' }, 'note'),
		});

		setClassicSessionNavIdx(1);
		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp({
			setup() {
				return () => h(KeepAlive, { max: 6 }, {
					default: () => activeRouteRef.value === '/@alice'
						? h(ProfilePage, { key: '/@alice' })
						: activeRouteRef.value === '/search'
							? h(SearchPage, { key: '/search' })
							: h(NotePage, { key: '/notes/n1' }),
				});
			},
		});
		app.provide(DI.router, mainRouter);
		app.directive('appear', {});
		app.mount(container);

		try {
			await nextTick();
			await nextTick();
			const scroller = () => container.querySelector<HTMLElement>('[data-profile-multi-scroller="true"]')!;
			profilePaginatorRef!.pushItems(Array.from({ length: 10 }, (_, i) => ({
				id: `p-extra1-${i}`,
				createdAt: '2026-01-01T00:00:00.000Z',
			})) as any);
			await nextTick();
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('20');
			scroller().scrollTop = 640;
			scroller().dispatchEvent(new Event('scroll'));

			notifyBeforeClassicHistoryStep();
			pruneClassicHistoryFromNavIdx(2);
			setClassicSessionNavIdx(2);
			activePath = '/notes/n1';
			activeRouteRef.value = '/notes/n1';
			await nextTick();

			notifyBeforeClassicHistoryStep();
			pruneClassicHistoryFromNavIdx(3);
			setClassicSessionNavIdx(3);
			activePath = '/@alice';
			activeRouteRef.value = '/@alice';
			await nextTick();
			await nextTick();

			expect(scroller().scrollTop).toBe(0);
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('10');

			profilePaginatorRef!.pushItems(Array.from({ length: 20 }, (_, i) => ({
				id: `p-extra3-${i}`,
				createdAt: '2026-01-01T00:00:00.000Z',
			})) as any);
			await nextTick();
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('30');
			scroller().scrollTop = 1240;
			scroller().dispatchEvent(new Event('scroll'));

			notifyBeforeClassicHistoryStep();
			setClassicSessionNavIdx(2);
			activePath = '/notes/n1';
			activeRouteRef.value = '/notes/n1';
			await nextTick();

			notifyBeforeClassicHistoryStep();
			setClassicSessionNavIdx(1);
			activePath = '/@alice';
			activeRouteRef.value = '/@alice';
			await nextTick();
			await nextTick();

			expect(scroller().scrollTop).toBe(640);
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('20');

			notifyBeforeClassicHistoryStep();
			pruneClassicHistoryFromNavIdx(2);
			setClassicSessionNavIdx(2);
			activePath = '/search';
			activeRouteRef.value = '/search';
			await nextTick();
			await nextTick();
			expect(searchInitCount).toBe(1);

			searchSeqRef.value += 1;
			await nextTick();
			await nextTick();
			expect(searchInitCount).toBe(2);

			searchTermRef.value = 'tea';
			searchSeqRef.value += 1;
			await nextTick();
			await nextTick();
			expect(searchInitCount).toBe(3);

			searchTermRef.value = 'coffee';
			searchSeqRef.value += 1;
			await nextTick();
			await nextTick();
			expect(searchInitCount).toBe(4);

			clearClassicHistoryScrollForTest();
			window.history.replaceState({ misskeyNavIdx: 0, misskeyEntryId: 0 }, '', '/');

			mainRouter.pushByPath('/@alice');
			const state1 = window.history.state as { misskeyNavIdx: number; misskeyEntryId: number };
			activePath = '/@alice';
			activeRouteRef.value = '/@alice';
			await nextTick();
			await nextTick();
			expect(scroller().scrollTop).toBe(0);
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('10');
			profilePaginatorRef!.pushItems(Array.from({ length: 10 }, (_, i) => ({
				id: `p-origin1-${i}`,
				createdAt: '2026-01-01T00:00:00.000Z',
			})) as any);
			await nextTick();
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('20');
			scroller().scrollTop = 0;
			scroller().dispatchEvent(new Event('scroll'));

			mainRouter.pushByPath('/notes/n1');
			const state2 = window.history.state as { misskeyNavIdx: number; misskeyEntryId: number };
			activePath = '/notes/n1';
			activeRouteRef.value = '/notes/n1';
			await nextTick();

			mainRouter.pushByPath('/@alice');
			const state3First = window.history.state as { misskeyNavIdx: number; misskeyEntryId: number };
			activePath = '/@alice';
			activeRouteRef.value = '/@alice';
			await nextTick();
			await nextTick();
			expect(scroller().scrollTop).toBe(0);
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('10');
			profilePaginatorRef!.pushItems(Array.from({ length: 20 }, (_, i) => ({
				id: `p-repush-old-${i}`,
				createdAt: '2026-01-01T00:00:00.000Z',
			})) as any);
			await nextTick();
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('30');
			scroller().scrollTop = 1240;
			scroller().dispatchEvent(new Event('scroll'));

			window.history.replaceState(state2, '', '/notes/n1');
			window.dispatchEvent(new PopStateEvent('popstate', { state: state2 }));
			activePath = '/notes/n1';
			activeRouteRef.value = '/notes/n1';
			await nextTick();

			mainRouter.pushByPath('/@alice');
			const state3Second = window.history.state as { misskeyNavIdx: number; misskeyEntryId: number };
			expect(state3Second.misskeyNavIdx).toBe(state3First.misskeyNavIdx);
			expect(state3Second.misskeyEntryId).not.toBe(state3First.misskeyEntryId);
			activePath = '/@alice';
			activeRouteRef.value = '/@alice';
			await nextTick();
			await nextTick();
			expect(scroller().scrollTop).toBe(0);
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('10');

			scroller().scrollTop = 980;
			scroller().dispatchEvent(new Event('scroll'));

			window.history.replaceState(state2, '', '/notes/n1');
			window.dispatchEvent(new PopStateEvent('popstate', { state: state2 }));
			activePath = '/notes/n1';
			activeRouteRef.value = '/notes/n1';
			await nextTick();

			window.history.replaceState(state1, '', '/@alice');
			window.dispatchEvent(new PopStateEvent('popstate', { state: state1 }));
			activePath = '/@alice';
			activeRouteRef.value = '/@alice';
			await nextTick();
			await nextTick();
			expect(container.querySelector('[data-profile-count]')?.getAttribute('data-profile-count')).toBe('20');
			expect(scroller().scrollTop).toBe(0);
		} finally {
			getPathSpy.mockRestore();
			replaceSpy.mockRestore();
			app.unmount();
			container.remove();
			clearClassicHistoryScrollForTest();
		}
	});

	test('captures a fresh sticky-aware anchor before history step inside the scroll throttle window without pointerdown', async () => {
		clearClassicHistoryScrollForTest();
		const active = ref(true);
		let topShift = 0;

		const FeedProbe = defineComponent({
			name: 'FeedProbe',
			setup() {
				const scrollerRef = ref<HTMLElement | null>(null);
				useScrollPositionKeeper(scrollerRef);
				return () => h('div', {
					ref: scrollerRef,
					class: '_pageScrollable',
					style: { '--MI-stickyTop': '100px' },
				}, [
					h('div', { 'data-feed-inner': 'true' }, [
						h('div', { 'data-scroll-anchor': 'stale-row' }, 'stale'),
						h('div', { 'data-scroll-anchor': 'fresh-row' }, 'fresh'),
					]),
				]);
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp({
			render: () => h(KeepAlive, null, {
				default: () => active.value
					? h(FeedProbe, { key: '/@alice/notes' })
					: h('div', { key: '/notes/detail' }),
			}),
		});
		app.provide(DI.router, mainRouter);
		app.mount(container);

		try {
			await nextTick();
			const scroller = container.querySelector<HTMLElement>('._pageScrollable')!;
			const staleEl = scroller.querySelector<HTMLElement>('[data-scroll-anchor="stale-row"]')!;
			const freshEl = scroller.querySelector<HTMLElement>('[data-scroll-anchor="fresh-row"]')!;
			Object.defineProperty(scroller, 'clientHeight', { value: 700, configurable: true });
			scroller.getBoundingClientRect = () => new DOMRect(0, 0, 390, 700);
			staleEl.getBoundingClientRect = () => new DOMRect(0, 200 + topShift - scroller.scrollTop, 390, 120);
			freshEl.getBoundingClientRect = () => new DOMRect(0, 1400 + topShift - scroller.scrollTop, 390, 120);

			scroller.scrollTop = 180;
			scroller.dispatchEvent(new Event('scroll'));
			scroller.scrollTop = 1280;
			scroller.dispatchEvent(new Event('scroll'));

			notifyBeforeClassicHistoryStep();
			active.value = false;
			await nextTick();

			topShift = 200;
			scroller.scrollTop = 0;
			active.value = true;
			await nextTick();

			expect(scroller.scrollTop).toBe(1480);
		} finally {
			app.unmount();
			container.remove();
			clearClassicHistoryScrollForTest();
		}
	});

	test('slices non-offset cold history snapshots around anchor to 120 items and caps total pool at 600', () => {
		clearClassicHistoryScrollForTest();
		try {
			const makeItems = (prefix: string, count: number) => Array.from({ length: count }, (_, idx) => ({
				id: `${prefix}-${String(idx).padStart(4, '0')}`,
			}));
			const makeSnap = (items: Array<{ id: string }>, offsetMode = false) => ({
				endpoint: 'notes/timeline',
				queryState: {
					baseParams: {},
					configuredInitialId: null,
					configuredInitialDirection: 'older' as const,
					order: 'newest' as const,
					initialId: null,
					initialDate: null,
					initialDirection: 'older' as const,
					searchQuery: null,
				},
				cursorBoundary: {
					oldestFetchedCursor: items.at(-1)?.id ?? null,
					newestFetchedCursor: items[0]?.id ?? null,
					canFetchOlder: false,
					canFetchNewer: false,
					fetchOlderPaused: false,
					fetchNewerPaused: false,
				},
				items,
				canFetchOlder: false,
				canFetchNewer: false,
				offsetMode,
			});

			const anchoredKey = '10:/home';
			setClassicHistoryScroll(anchoredKey, {
				anchorId: 'n-0200',
				anchorLocalY: 0,
				scrollTop: 500,
				axis: 'normal',
			});
			setClassicHistoryPaginatorWindow(anchoredKey, 'slot-a', makeSnap(makeItems('n', 300)));
			const restored = consumeClassicHistoryPaginatorWindow(anchoredKey, 'slot-a')!;
			expect(restored.items).toHaveLength(MAX_SINGLE_SNAPSHOT_ITEMS);
			expect((restored.items[0] as { id: string }).id).toBe('n-0140');
			expect((restored.items.at(-1) as { id: string }).id).toBe('n-0259');
			expect(restored.canFetchOlder).toBe(true);
			expect(restored.canFetchNewer).toBe(true);
			expect(restored.cursorBoundary.newestFetchedCursor).toBe('n-0140');
			expect(restored.cursorBoundary.oldestFetchedCursor).toBe('n-0259');

			const offsetKey = '11:/search';
			setClassicHistoryPaginatorWindow(offsetKey, 'slot-offset', makeSnap(makeItems('s', 180), true));
			const offsetRestored = consumeClassicHistoryPaginatorWindow(offsetKey, 'slot-offset')!;
			expect(offsetRestored.items).toHaveLength(180);

			for (let k = 0; k < 8; k++) {
				setClassicHistoryPaginatorWindow(`2${k}:/p${k}`, 'slot', makeSnap(makeItems(`p${k}`, 120)));
			}
			let totalRetained = 0;
			for (let k = 0; k < 8; k++) {
				const got = consumeClassicHistoryPaginatorWindow(`2${k}:/p${k}`, 'slot');
				if (got) totalRetained += got.items.length;
			}
			expect(totalRetained).toBeLessThanOrEqual(MAX_TOTAL_HISTORY_ITEMS);
			expect(totalRetained).toBe(600);
		} finally {
			clearClassicHistoryScrollForTest();
		}
	});

	test('R3: MkPagination with direction=down exposes upward load-more when restoring a head-trimmed history window', async () => {
		const { Paginator } = await import('@/utility/paginator.js');
		const paginator = new Paginator('notes/search-by-tag', {
			params: { tag: 'misskey' },
		});
		const trimmedItems = Array.from({ length: 120 }, (_, i) => ({
			id: String(120 - i).padStart(4, '0'),
			createdAt: '2026-03-15T10:00:00.000Z',
		}));
		const restored = paginator.restoreHistorySnapshot({
			endpoint: 'notes/search-by-tag',
			queryState: {
				baseParams: { tag: 'misskey' },
				configuredInitialId: null,
				configuredInitialDirection: 'older',
				order: 'newest',
				initialId: null,
				initialDate: null,
				initialDirection: 'older',
				searchQuery: '',
			},
			cursorBoundary: {
				newestFetchedCursor: '0120',
				oldestFetchedCursor: '0001',
				canFetchNewer: true,
				canFetchOlder: false,
				fetchOlderPaused: false,
				fetchNewerPaused: false,
			},
			items: trimmedItems,
			canFetchOlder: false,
			canFetchNewer: true,
			offsetMode: false,
		});
		expect(restored).toBe(true);
		expect(paginator.canFetchNewer.value).toBe(true);

		const hostEl = document.createElement('div');
		document.body.appendChild(hostEl);
		const app = createApp({
			render: () => h(MkPagination as any, {
				paginator,
				direction: 'down',
				autoLoad: false,
			}, {
				default: ({ items }: { items: Array<{ id: string }> }) => h('div', { 'data-count': items.length }),
			}),
		});
		app.mount(hostEl);
		try {
			await nextTick();
			const buttons = hostEl.querySelectorAll('button');
			expect(buttons.length).toBeGreaterThanOrEqual(1);
			const fetchNewerSpy = vi.spyOn(paginator, 'fetchNewer').mockResolvedValue(undefined);
			(buttons[0] as HTMLButtonElement).click();
			expect(fetchNewerSpy).toHaveBeenCalledTimes(1);
		} finally {
			app.unmount();
			hostEl.remove();
		}
	});
});
