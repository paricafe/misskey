/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp, defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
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
import OverviewQueue from '@/pages/admin/overview.queue.vue';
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
});
