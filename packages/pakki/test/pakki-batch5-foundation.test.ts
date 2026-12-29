/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	PakkiApp,
	PakkiHostProvider,
	clearPakkiEntityStore,
	clearPakkiReactRoutes,
	pakkiApi,
	registerPakkiReactRoute,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import {
	PakkiDoughnutChart,
	PakkiLineChart,
	PakkiMatrixHeatmap,
	PakkiMiniChart,
	PakkiStreamingNotesTimeline,
	resetPakkiInstanceMetaCache,
	usePakkiInstanceMeta,
} from '../src/pages/shared/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiGlobalEventMap, PakkiSnapshot } from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/signup',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: null,
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		noteSearchableScope: 'local',
		notesSearchAvailable: true,
		usersSearchAvailable: true,
		ltlAvailable: true,
		gtlAvailable: true,
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: false,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		realtimeMode: true,
		pollingInterval: 60_000,
		enablePullToRefresh: false,
		enableInfiniteScroll: false,
		enableHorizontalSwipe: false,
		useGroupedNotifications: true,
		useStickyIcons: false,
		chatSendOnEnter: true,
		chatShowSenderName: true,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'sans',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function createBridge(snapshot: PakkiSnapshot): {
	bridge: PakkiBridge;
	emitGlobal: <K extends keyof PakkiGlobalEventMap>(event: K, payload: PakkiGlobalEventMap[K]) => void;
} {
	const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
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
		loadTrends: vi.fn(async () => []),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderDrawerNav: vi.fn(),
		subscribeGlobalEvent: (event, listener) => {
			let set = eventListeners.get(event);
			if (!set) {
				set = new Set();
				eventListeners.set(event, set);
			}
			const fn = listener as (payload: unknown) => void;
			set.add(fn);
			return () => {
				set?.delete(fn);
			};
		},
	};
	return {
		bridge: {
			subscribe: () => () => {},
			getSnapshot: () => snapshot,
			actions,
			dispose: () => {},
		},
		emitGlobal: (event, payload) => {
			for (const fn of [...(eventListeners.get(event) ?? [])]) {
				fn(payload);
			}
		},
	};
}

describe('Pakki Batch 5 foundation primitives', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		clearPakkiReactRoutes();
		clearPakkiEntityStore();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		window.localStorage.clear();
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		clearPakkiReactRoutes();
		clearPakkiEntityStore();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		vi.restoreAllMocks();
	});

	it('forwards tokenOverride only when explicitly supplied in pakkiApi', async () => {
		const request = vi.fn(async () => ({ ok: true })) as unknown as PakkiApiRuntime['request'];
		const runtime: PakkiApiRuntime = {
			request,
			requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		};
		setPakkiApiRuntime(runtime);

		await pakkiApi('meta', { detail: false });
		expect(request).toHaveBeenNthCalledWith(1, 'meta', { detail: false }, undefined);

		await pakkiApi('miauth/gen-token', { session: 's1' }, undefined, 'alt-token');
		expect(request).toHaveBeenNthCalledWith(2, 'miauth/gen-token', { session: 's1' }, undefined, 'alt-token');

		await pakkiApi('endpoint', { endpoint: 'notes/show' }, undefined, null);
		expect(request).toHaveBeenNthCalledWith(3, 'endpoint', { endpoint: 'notes/show' }, undefined, null);
	});

	it('renders chromeless routes in PakkiApp without nav rails, topbar, or mobile nav', () => {
		const unsub = registerPakkiReactRoute({
			id: 'test-chromeless',
			chromeless: true,
			match: (path) => (path === '/signup' ? {} : null),
			render: () => createElement('section', { 'data-testid': 'chromeless-body' }, 'Signup Flow'),
		});
		const { bridge } = createBridge(createSnapshot({ fullPath: '/signup' }));

		act(() => {
			root.render(createElement(PakkiApp, {
				bridge,
			}));
		});

		expect(container.querySelector('[data-pakki-chromeless="true"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="chromeless-body"]')?.textContent).toBe('Signup Flow');
		expect(container.querySelector('[data-pakki-nav-rail="true"]')).toBeNull();
		expect(container.querySelector('[data-pakki-topbar="true"]')).toBeNull();
		expect(container.querySelector('[data-pakki-mobile-nav="true"]')).toBeNull();
		unsub();
	});

	it('hydrates instance meta from storage/DOM and refreshes cleanly via usePakkiInstanceMeta', async () => {
		window.localStorage.setItem('instance', JSON.stringify({
			name: 'CachedMisskey',
			maintainerName: 'Admin',
		}));
		const request = vi.fn(async () => ({
			name: 'LiveMisskey',
			maintainerName: 'UpdatedAdmin',
		}));
		setPakkiApiRuntime({
			request: request as unknown as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		function Probe() {
			const { meta } = usePakkiInstanceMeta();
			return createElement('div', { 'data-testid': 'meta-name' }, meta?.name ?? 'none');
		}

		await act(async () => {
			root.render(createElement(Probe));
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(request).toHaveBeenCalledWith('meta', { detail: false }, undefined);
		expect(container.querySelector('[data-testid="meta-name"]')?.textContent).toBe('LiveMisskey');
	});

	it('streams channel notes and reacts to noteRemovedFromAntenna events in PakkiStreamingNotesTimeline', async () => {
		const listeners = new Map<string, Set<(payload: unknown) => void>>();
		const conn: PakkiChannelConnection = {
			on: (ev, cb) => {
				let set = listeners.get(ev);
				if (!set) {
					set = new Set();
					listeners.set(ev, set);
				}
				set.add(cb);
			},
			off: (ev, cb) => {
				listeners.get(ev)?.delete(cb);
			},
			send: () => {},
			dispose: vi.fn(),
		};
		const note1 = {
			id: 'n1',
			createdAt: '2026-01-01T00:00:00.000Z',
			text: 'Initial antenna note',
			userId: 'u1',
			user: { id: 'u1', username: 'alice', host: null, avatarUrl: '/a.png', avatarBlurhash: null, emojis: {}, onlineStatus: 'online', badgeRoles: [] },
			visibility: 'public',
			localOnly: false,
			renoteCount: 0,
			repliesCount: 0,
			reactions: {},
			reactionEmojis: {},
			emojis: {},
		} as unknown as Misskey.entities.Note;

		const note2 = {
			...note1,
			id: 'n2',
			createdAt: '2026-01-01T00:01:00.000Z',
			text: 'Streamed note',
		} as unknown as Misskey.entities.Note;

		setPakkiApiRuntime({
			request: vi.fn(async () => [note1]) as unknown as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
			connectChannel: () => conn,
			subscribeNote: () => () => {},
		});

		const { bridge, emitGlobal } = createBridge(createSnapshot({ fullPath: '/my/antennas/ant1' }));

		await act(async () => {
			root.render(createElement(PakkiApp, {
				bridge,
				renderRouteProviders: (children) => children,
			}));
		});

		const unsub = registerPakkiReactRoute({
			id: 'antenna-probe',
			match: () => ({}),
			render: () => createElement(PakkiStreamingNotesTimeline, {
				src: 'antenna',
				antennaId: 'ant1',
			}),
		});

		await act(async () => {
			root.render(createElement(PakkiApp, {
				bridge,
			}));
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(container.textContent).toContain('Initial antenna note');

		await act(async () => {
			for (const cb of [...(listeners.get('note') ?? [])]) {
				cb(note2);
			}
			await Promise.resolve();
		});

		expect(container.textContent).toContain('Streamed note');

		await act(async () => {
			emitGlobal('noteRemovedFromAntenna', { antennaId: 'ant1', noteId: 'n1' });
			await Promise.resolve();
		});

		expect(container.textContent).not.toContain('Initial antenna note');
		unsub();
	});

	it('renders PakkiMiniChart, PakkiLineChart, PakkiMatrixHeatmap, and PakkiDoughnutChart SVGs', () => {
		const onSelect = vi.fn();

		act(() => {
			root.render(createElement('div', null,
				createElement(PakkiMiniChart, { src: [1, 4, 2, 8] }),
				createElement(PakkiLineChart, {
					series: [{
						key: 'local',
						label: 'Local',
						area: true,
						points: [
							{ label: '01-01', value: 12 },
							{ label: '01-02', value: 24 },
						],
					}],
				}),
				createElement(PakkiMatrixHeatmap, {
					cols: ['W1', 'W2'],
					rows: ['Mon', 'Tue'],
					cells: [
						{ col: 0, row: 0, value: 3, max: 5, label: '2026-01-01' },
						{ col: 1, row: 1, value: 5, max: 5, label: '2026-01-09' },
					],
				}),
				createElement(PakkiDoughnutChart, {
					title: 'Pub',
					slices: [
						{ id: 'example.org', label: 'example.org', value: 70 },
						{ id: 'other.org', label: 'other.org', value: 30 },
					],
					onSelectSlice: onSelect,
				}),
			));
		});

		expect(container.querySelector('[data-pakki-line-chart="true"] svg')).not.toBeNull();
		expect(container.querySelector('[data-pakki-matrix-heatmap="true"] svg')).not.toBeNull();
		const sliceRow = container.querySelector('[data-pakki-doughnut-chart="true"] button');
		expect(sliceRow).not.toBeNull();
		act(() => {
			(sliceRow as HTMLButtonElement).click();
		});
		expect(onSelect).toHaveBeenCalledWith({ id: 'example.org', label: 'example.org', value: 70 });
	});

	it('reloads PakkiStreamingNotesTimeline on listId change and avoids streaming reconnect on equal inline paginationFilter', async () => {
		let connectCount = 0;
		const requestMock = vi.fn(async () => []);
		setPakkiApiRuntime({
			request: requestMock as unknown as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
			connectChannel: () => {
				connectCount += 1;
				return {
					on: () => {},
					off: () => {},
					send: () => {},
					dispose: () => {},
				};
			},
			subscribeNote: () => () => {},
		});

		const { bridge } = createBridge(createSnapshot({ fullPath: '/my/lists/list-1' }));

		await act(async () => {
			root.render(createElement(
				PakkiHostProvider,
				{ bridge },
				createElement(PakkiStreamingNotesTimeline, {
					src: 'list',
					listId: 'list-1',
					paginationFilter: { withReplies: false },
				}),
			));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(connectCount).toBe(1);
		expect(requestMock).toHaveBeenCalledWith(
			'notes/user-list-timeline',
			expect.objectContaining({ listId: 'list-1', withReplies: false }),
			expect.any(AbortSignal),
			undefined,
			{ timeoutMs: 11_000, maxRetries: 1, maxTransportRetries: 1 },
		);
		const initialRequests = requestMock.mock.calls.length;

		// Equivalent inline filter object should not reconnect streaming or refetch
		await act(async () => {
			root.render(createElement(
				PakkiHostProvider,
				{ bridge },
				createElement(PakkiStreamingNotesTimeline, {
					src: 'list',
					listId: 'list-1',
					paginationFilter: { withReplies: false },
				}),
			));
			await Promise.resolve();
		});
		expect(connectCount).toBe(1);
		expect(requestMock.mock.calls.length).toBe(initialRequests);

		// Changing listId should reload with the new listId
		await act(async () => {
			root.render(createElement(
				PakkiHostProvider,
				{ bridge },
				createElement(PakkiStreamingNotesTimeline, {
					src: 'list',
					listId: 'list-2',
					paginationFilter: { withReplies: false },
				}),
			));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(requestMock).toHaveBeenCalledWith(
			'notes/user-list-timeline',
			expect.objectContaining({ listId: 'list-2' }),
			expect.any(AbortSignal),
			undefined,
			{ timeoutMs: 11_000, maxRetries: 1, maxTransportRetries: 1 },
		);
	});
});
