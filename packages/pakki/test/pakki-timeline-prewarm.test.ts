/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot, PakkiTimelineSrc } from '../src/core/types.js';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore } from '../src/core/entity-store.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { host as configHost } from '@@/js/config.js';
import {
	TIMELINE_SNAPSHOT_STORE_NAME,
	captureTimelineSnapshotScope,
	closeTimelineSnapshotDbForTest,
	readTimelineSnapshot,
	writeTimelineSnapshot,
} from '@@/js/timeline-snapshot-cache.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import * as pakkiWarmup from '../src/core/pakki-warmup.js';
import { armPakkiBootGate, disposePakkiWarmup } from '../src/core/pakki-warmup.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import {
	PakkiTimelinePage,
	clearPakkiBootTimelinePrefetch,
	startPakkiBootTimelinePrefetch,
} from '../src/pages/timeline/index.js';
import { resolvePakkiBootTimelineTarget } from '../src/pages/timeline/PakkiTimelinePage.js';
import { PakkiApiError } from '../src/runtime/api.js';
import { createTestPakkiI18n } from './test-i18n.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function makeNote(id: string, text: string): Misskey.entities.Note {
	return {
		id,
		createdAt: '2026-03-15T10:00:00.000Z',
		text,
		userId: 'u1',
		user: {
			id: 'u1',
			username: 'alice',
			name: 'Alice',
			host: null,
			avatarUrl: '',
			avatarBlurhash: null,
			avatarDecorations: [],
			emojis: {},
			onlineStatus: 'online',
		},
		visibility: 'public',
		reactionAcceptance: null,
		reactionEmojis: {},
		reactions: {},
		reactionCount: 0,
		renoteCount: 0,
		repliesCount: 0,
	};
}

function makeSnapshot(timelineSrc: PakkiTimelineSrc): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			id: 'me',
			username: 'alice',
			name: 'Alice',
			avatarUrl: '',
			followingCount: 1,
			followersCount: 1,
			isAdmin: false,
			isModerator: false,
			canManageCustomEmojis: false,
			canManageAvatarDecorations: false,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
			hasUnreadDirectMessages: false,
			hasUnreadAnnouncement: false,
			noteEachClipsLimit: 10,
			pinnedPageId: null,
		},
		instanceName: 'Misskey Test',
		instanceIconUrl: '',
		localHost: 'example.com',
		federation: 'all',
		ltlAvailable: true,
		gtlAvailable: true,
		maxNoteTextLength: 3000,
		timelineSrc,
		timelineFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
		timelineTabs: [
			{ key: 'home', label: 'Home', icon: 'ti ti-home' },
			{ key: 'local', label: 'Local', icon: 'ti ti-planet' },
			{ key: 'global', label: 'Global', icon: 'ti ti-world' },
		],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		canFilterReplies: true,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		realtimeMode: false,
		enablePullToRefresh: false,
		enableInfiniteScroll: false,
		enableHorizontalSwipe: true,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiContrast: 'medium',
		pakkiFont: 'serif',
	};
}

function createMockBridge(initialSrc: PakkiTimelineSrc) {
	let snapshot = makeSnapshot(initialSrc);
	const listeners = new Set<() => void>();
	const actions = {
		setTimelineSrc: vi.fn((next: PakkiTimelineSrc) => {
			snapshot = { ...snapshot, timelineSrc: next };
			for (const fn of [...listeners]) fn();
		}),
		toggleTimelineFilter: vi.fn(),
		navigate: vi.fn(),
		subscribeGlobalEvent: () => () => {},
		emitGlobalEvent: vi.fn(),
	} as unknown as PakkiBridgeActions;
	const bridge: PakkiBridge = {
		getSnapshot: () => snapshot,
		subscribe: (cb) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
		actions,
		dispose: () => listeners.clear(),
	};
	return { bridge, actions };
}

function makeDummyConnection(): PakkiChannelConnection {
	return { on: () => {}, off: () => {}, send: () => {}, dispose: () => {} };
}

describe('PakkiTimelinePage inactive tab serialization and promotion', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		disposePakkiWarmup();
		clearPakkiEntityStore();
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) {
			el.remove();
		}
		disposePakkiWarmup();
		resetPakkiApiRuntime();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('serializes inactive local tab after boot settles with low priority and never prewarms global while inactive', async () => {
		const calls: Array<{ endpoint: string; priority?: string; silent?: boolean }> = [];
		const homeDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
		const runtime: PakkiApiRuntime = {
			request: vi.fn(async (endpoint, _params, _signal, _token, options) => {
				calls.push({ endpoint, priority: options?.priority, silent: options?.silent });
				if (endpoint === 'notes/timeline') return await homeDeferred.promise as never;
				if (endpoint === 'notes/local-timeline') return [makeNote('l1', 'Local note')] as never;
				if (endpoint === 'notes/global-timeline') return [makeNote('g1', 'Global note')] as never;
				return [] as never;
			}),
			requestGet: vi.fn(async () => [] as never),
			connectChannel: () => makeDummyConnection(),
			subscribeNote: () => () => {},
		};
		setPakkiApiRuntime(runtime);
		armPakkiBootGate(3000);

		const { bridge } = createMockBridge('home');
		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		const root = createRoot(el);
		roots.push(root);
		containers.push(el);

		await act(async () => {
			root.render(
				createElement(PakkiHostProvider, { bridge },
					createElement(PakkiMfmProvider, { value: {} },
						createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
							createElement(PakkiTimelinePage),
						),
					),
				),
			);
		});

		expect(calls.map(c => c.endpoint)).toEqual(['notes/timeline']);
		expect(calls[0]!.priority).toBeUndefined();

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1000);
		});
		expect(calls.map(c => c.endpoint)).toEqual(['notes/timeline']);

		await act(async () => {
			homeDeferred.resolve([makeNote('h1', 'Home note')]);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(calls.map(c => c.endpoint)).toEqual(['notes/timeline']);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
		});
		expect(calls).toEqual([
			{ endpoint: 'notes/timeline', priority: undefined, silent: undefined },
			{ endpoint: 'notes/local-timeline', priority: 'low', silent: true },
		]);
		expect(calls.some(c => c.endpoint === 'notes/global-timeline')).toBe(false);

		await act(async () => {
			bridge.actions.setTimelineSrc('global');
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(calls.at(-1)).toEqual({ endpoint: 'notes/global-timeline', priority: undefined, silent: undefined });
	});

	it('promotes a deferred inactive tab immediately on selection and keeps preview until loaded', async () => {
		let resolveLocal!: (items: Misskey.entities.Note[]) => void;
		const calls: Array<{ endpoint: string; priority?: string }> = [];
		const runtime: PakkiApiRuntime = {
			request: vi.fn(async (endpoint, _params, _signal, _token, options) => {
				calls.push({ endpoint, priority: options?.priority });
				if (endpoint === 'notes/timeline') return [makeNote('h1', 'Home note')] as never;
				if (endpoint === 'notes/local-timeline') {
					return await new Promise<Misskey.entities.Note[]>((resolve) => {
						resolveLocal = resolve;
					}) as never;
				}
				return [] as never;
			}),
			requestGet: vi.fn(async () => [] as never),
			connectChannel: () => makeDummyConnection(),
			subscribeNote: () => () => {},
		};
		setPakkiApiRuntime(runtime);
		armPakkiBootGate(3000);

		const { bridge } = createMockBridge('home');
		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		const root = createRoot(el);
		roots.push(root);
		containers.push(el);

		await act(async () => {
			root.render(
				createElement(PakkiHostProvider, { bridge },
					createElement(PakkiMfmProvider, { value: {} },
						createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
							createElement(PakkiTimelinePage),
						),
					),
				),
			);
		});

		expect(calls).toHaveLength(1);
		await act(async () => {
			bridge.actions.setTimelineSrc('local');
			await Promise.resolve();
		});

		const deck = el.querySelector('[data-pakki-timeline-deck]');
		expect(deck?.getAttribute('data-pakki-timeline-deck')).toBe('home');
		expect(calls.at(-1)).toEqual({ endpoint: 'notes/local-timeline', priority: undefined });

		await act(async () => {
			resolveLocal([makeNote('l1', 'Local ready')]);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(deck?.getAttribute('data-pakki-timeline-deck')).toBe('local');
		expect(el.textContent).toContain('Local ready');
	});

	it('completes tab switch without hanging when selecting a tab whose background prewarm is already in flight', async () => {
		const localDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
		const calls: Array<{ endpoint: string; priority?: string }> = [];
		const runtime: PakkiApiRuntime = {
			request: vi.fn(async (endpoint, _params, signal, _token, options) => {
				calls.push({ endpoint, priority: options?.priority });
				if (endpoint === 'notes/timeline') return [makeNote('h1', 'Home note')] as never;
				if (endpoint === 'notes/local-timeline') {
					return await new Promise<Misskey.entities.Note[]>((resolve, reject) => {
						const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
						signal?.addEventListener('abort', onAbort, { once: true });
						void localDeferred.promise.then((items) => {
							signal?.removeEventListener('abort', onAbort);
							resolve(items);
						});
					}) as never;
				}
				return [] as never;
			}),
			requestGet: vi.fn(async () => [] as never),
			connectChannel: () => makeDummyConnection(),
			subscribeNote: () => () => {},
		};
		setPakkiApiRuntime(runtime);
		armPakkiBootGate(3000);

		const { bridge } = createMockBridge('home');
		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		const root = createRoot(el);
		roots.push(root);
		containers.push(el);

		await act(async () => {
			root.render(
				createElement(PakkiHostProvider, { bridge },
					createElement(PakkiMfmProvider, { value: {} },
						createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
							createElement(PakkiTimelinePage),
						),
					),
				),
			);
		});

		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
		});
		expect(calls).toEqual([
			{ endpoint: 'notes/timeline', priority: undefined },
			{ endpoint: 'notes/local-timeline', priority: 'low' },
		]);

		await act(async () => {
			bridge.actions.setTimelineSrc('local');
			await Promise.resolve();
		});
		expect(el.querySelector('[data-pakki-timeline-deck]')?.getAttribute('data-pakki-timeline-deck')).toBe('home');

		await act(async () => {
			localDeferred.resolve([makeNote('l1', 'Local in-flight ready')]);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(el.querySelector('[data-pakki-timeline-deck]')?.getAttribute('data-pakki-timeline-deck')).toBe('local');
		expect(el.textContent).toContain('Local in-flight ready');
		expect(calls.filter(c => c.endpoint === 'notes/local-timeline')).toHaveLength(1);
	});

	it('hydrates 0-RTT IDB snapshot immediately and cancels in-flight low-priority prewarm on tab switch', async () => {
		const stores = new Map<string, Map<string, unknown>>();
		const getStore = (n: string) => {
			let s = stores.get(n);
			if (!s) {
				s = new Map();
				stores.set(n, s);
			}
			return s;
		};
		const prevIdb = Object.getOwnPropertyDescriptor(window, 'indexedDB');
		const makeReq = <T,>(run: () => T) => {
			const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
			queueMicrotask(() => {
				req.result = run();
				(req.onsuccess as (() => void) | null)?.();
			});
			return req;
		};
		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			value: {
				open: () => {
					const db = {
						objectStoreNames: { contains: (s: string) => stores.has(s) },
						createObjectStore: (s: string) => { getStore(s); return {}; },
						close: () => {},
						onversionchange: null,
						transaction: (s: string) => {
							const map = getStore(s);
							const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, abort: () => {} };
							let scheduled = false;
							const done = () => {
								if (scheduled) return;
								scheduled = true;
								queueMicrotask(() => queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.()));
							};
							tx.objectStore = () => ({
								get: (k: string) => { const r = makeReq(() => structuredClone(map.get(k))); done(); return r; },
								getAll: () => { const r = makeReq(() => [...map.values()].map((v) => structuredClone(v))); done(); return r; },
								put: (v: { storageKey: string }) => { map.set(v.storageKey, structuredClone(v)); done(); },
								delete: (k: string) => { map.delete(k); done(); },
								clear: () => { map.clear(); done(); },
							});
							return tx;
						},
					};
					const req: Record<string, unknown> = { result: db, onsuccess: null, onupgradeneeded: null, onerror: null, onblocked: null };
					queueMicrotask(() => {
						if (!stores.has(TIMELINE_SNAPSHOT_STORE_NAME)) (req.onupgradeneeded as (() => void) | null)?.();
						(req.onsuccess as (() => void) | null)?.();
					});
					return req;
				},
				deleteDatabase: () => makeReq(() => undefined),
			} as unknown as IDBFactory,
		});
		const prevAccount = window.localStorage.getItem('account');
		window.localStorage.setItem('account', JSON.stringify({ id: 'me' }));

		try {
			const scope = captureTimelineSnapshotScope(configHost, 'me');
			await writeTimelineSnapshot({
				scope,
				feedKey: 'local',
				filterSig: '1|0|0',
				notes: [makeNote('l-snap', 'Cached local snapshot')],
				canFetchOlder: false,
				rawOldestCursor: 'l-snap',
				mfmAsts: [],
			});

			let bgSignalAborted = false;
			const catchUpDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
			const calls: Array<{ endpoint: string; priority?: string }> = [];
			const runtime: PakkiApiRuntime = {
				request: vi.fn(async (endpoint, _params, signal, _token, options) => {
					calls.push({ endpoint, priority: options?.priority });
					if (endpoint === 'notes/timeline') return [makeNote('h1', 'Home note')] as never;
					if (endpoint === 'notes/local-timeline' && options?.priority === 'low') {
						return await new Promise<Misskey.entities.Note[]>((_resolve, reject) => {
							signal?.addEventListener('abort', () => {
								bgSignalAborted = true;
								reject(new DOMException('Aborted', 'AbortError'));
							}, { once: true });
						}) as never;
					}
					if (endpoint === 'notes/local-timeline') {
						return await catchUpDeferred.promise as never;
					}
					return [] as never;
				}),
				requestGet: vi.fn(async () => [] as never),
				connectChannel: () => makeDummyConnection(),
				subscribeNote: () => () => {},
			};
			setPakkiApiRuntime(runtime);
			armPakkiBootGate(3000);

			const { bridge } = createMockBridge('home');
			const el = window.document.createElement('div');
			window.document.body.appendChild(el);
			const root = createRoot(el);
			roots.push(root);
			containers.push(el);

			await act(async () => {
				root.render(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiMfmProvider, { value: {} },
							createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
								createElement(PakkiTimelinePage),
							),
						),
					),
				);
			});

			await act(async () => {
				await vi.advanceTimersByTimeAsync(500);
			});
			expect(calls.some(c => c.endpoint === 'notes/local-timeline' && c.priority === 'low')).toBe(true);

			await act(async () => {
				bridge.actions.setTimelineSrc('local');
				for (let i = 0; i < 8; i++) await Promise.resolve();
			});
			expect(el.querySelector('[data-pakki-timeline-deck]')?.getAttribute('data-pakki-timeline-deck')).toBe('local');
			expect(el.textContent).toContain('Cached local snapshot');
			expect(bgSignalAborted).toBe(true);

			await act(async () => {
				catchUpDeferred.resolve([makeNote('l-fresh', 'Fresh local note'), makeNote('l-snap', 'Cached local snapshot')]);
				for (let i = 0; i < 8; i++) await Promise.resolve();
			});
			expect(el.textContent).toContain('Fresh local note');
		} finally {
			closeTimelineSnapshotDbForTest();
			if (prevAccount == null) window.localStorage.removeItem('account');
			else window.localStorage.setItem('account', prevAccount);
			if (prevIdb) Object.defineProperty(window, 'indexedDB', prevIdb);
			else Reflect.deleteProperty(window, 'indexedDB');
		}
	});

	it('skips stale IDB snapshot on cold-start initial tab, joins boot prefetch, and keeps 0-RTT snapshot on secondary tab switch', async () => {
		const stores = new Map<string, Map<string, unknown>>();
		const getStore = (name: string) => {
			let map = stores.get(name);
			if (!map) {
				map = new Map();
				stores.set(name, map);
			}
			return map;
		};
		const prevIdb = Object.getOwnPropertyDescriptor(window, 'indexedDB');
		const makeReq = <T,>(run: () => T) => {
			const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
			queueMicrotask(() => {
				req.result = run();
				(req.onsuccess as (() => void) | null)?.();
			});
			return req;
		};
		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			value: {
				open: () => {
					const db = {
						objectStoreNames: { contains: (s: string) => stores.has(s) },
						createObjectStore: (s: string) => {
							getStore(s);
							return {};
						},
						close: () => {},
						onversionchange: null,
						transaction: (s: string) => {
							const map = getStore(s);
							const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, abort: () => {} };
							let scheduled = false;
							const done = () => {
								if (scheduled) return;
								scheduled = true;
								queueMicrotask(() => queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.()));
							};
							tx.objectStore = () => ({
								get: (k: string) => { const r = makeReq(() => structuredClone(map.get(k))); done(); return r; },
								getAll: () => { const r = makeReq(() => [...map.values()].map((v) => structuredClone(v))); done(); return r; },
								put: (v: { storageKey: string }) => { map.set(v.storageKey, structuredClone(v)); done(); },
								delete: (k: string) => { map.delete(k); done(); },
								clear: () => { map.clear(); done(); },
							});
							return tx;
						},
					};
					const req: Record<string, unknown> = { result: db, onsuccess: null, onupgradeneeded: null, onerror: null, onblocked: null };
					queueMicrotask(() => {
						if (!stores.has(TIMELINE_SNAPSHOT_STORE_NAME)) (req.onupgradeneeded as (() => void) | null)?.();
						(req.onsuccess as (() => void) | null)?.();
					});
					return req;
				},
				deleteDatabase: () => makeReq(() => undefined),
			} as unknown as IDBFactory,
		});
		const prevAccount = window.localStorage.getItem('account');
		window.localStorage.setItem('account', JSON.stringify({ id: 'me' }));

		try {
			const scope = captureTimelineSnapshotScope(configHost, 'me');
			await writeTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('h-stale', 'Stale home snapshot')],
				canFetchOlder: false,
				rawOldestCursor: 'h-stale',
				mfmAsts: [],
			});
			await writeTimelineSnapshot({
				scope,
				feedKey: 'local',
				filterSig: '1|0|0',
				notes: [makeNote('l-snap', 'Cached local snapshot')],
				canFetchOlder: false,
				rawOldestCursor: 'l-snap',
				mfmAsts: [],
			});

			const homeDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
			const localDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
			const settledSpy = vi.spyOn(pakkiWarmup, 'markPakkiBootSettled');
			const calls: Array<{ endpoint: string; priority?: string }> = [];
			setPakkiApiRuntime({
				request: vi.fn(async (endpoint, _params, _signal, _token, options) => {
					calls.push({ endpoint, priority: options?.priority });
					if (endpoint === 'notes/timeline') return await homeDeferred.promise as never;
					if (endpoint === 'notes/local-timeline') return await localDeferred.promise as never;
					return [] as never;
				}),
				requestGet: vi.fn(async () => [] as never),
				connectChannel: () => makeDummyConnection(),
				subscribeNote: () => () => {},
			});
			armPakkiBootGate(3000);
			startPakkiBootTimelinePrefetch({
				fullPath: '/',
				accountId: 'me',
				signedIn: true,
				ltlAvailable: true,
				gtlAvailable: true,
				timelineSrc: 'home',
				rawFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
			});
			await act(async () => {
				for (let i = 0; i < 4; i++) await Promise.resolve();
			});
			expect(calls.filter((c) => c.endpoint === 'notes/timeline')).toHaveLength(1);

			const { bridge } = createMockBridge('home');
			const el = window.document.createElement('div');
			window.document.body.appendChild(el);
			const root = createRoot(el);
			roots.push(root);
			containers.push(el);

			await act(async () => {
				root.render(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiMfmProvider, { value: {} },
							createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
								createElement(PakkiTimelinePage),
							),
						),
					),
				);
			});
			await act(async () => {
				for (let i = 0; i < 8; i++) await Promise.resolve();
			});
			expect(calls.filter((c) => c.endpoint === 'notes/timeline')).toHaveLength(1);
			expect(el.textContent).not.toContain('Stale home snapshot');

			await act(async () => {
				homeDeferred.resolve([makeNote('h-fresh', 'Fresh home note')]);
				for (let i = 0; i < 8; i++) await Promise.resolve();
			});
			expect(el.textContent).toContain('Fresh home note');
			expect(settledSpy).toHaveBeenCalledTimes(1);
			settledSpy.mockRestore();

			await act(async () => {
				bridge.actions.setTimelineSrc('local');
				for (let i = 0; i < 8; i++) await Promise.resolve();
			});
			expect(el.textContent).toContain('Cached local snapshot');

			await act(async () => {
				localDeferred.resolve([makeNote('l-fresh', 'Fresh local note'), makeNote('l-snap', 'Cached local snapshot')]);
				for (let i = 0; i < 8; i++) await Promise.resolve();
			});
			expect(el.textContent).toContain('Fresh local note');
		} finally {
			clearPakkiBootTimelinePrefetch();
			closeTimelineSnapshotDbForTest();
			if (prevAccount == null) window.localStorage.removeItem('account');
			else window.localStorage.setItem('account', prevAccount);
			if (prevIdb) Object.defineProperty(window, 'indexedDB', prevIdb);
			else Reflect.deleteProperty(window, 'indexedDB');
		}
	});

	it('falls back to cached IDB snapshot on cold-start non-auth error and purges on 401/403', async () => {
		const stores = new Map<string, Map<string, unknown>>();
		const getStore = (name: string) => {
			let map = stores.get(name);
			if (!map) {
				map = new Map();
				stores.set(name, map);
			}
			return map;
		};
		const prevIdb = Object.getOwnPropertyDescriptor(window, 'indexedDB');
		const makeReq = <T,>(run: () => T) => {
			const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
			queueMicrotask(() => {
				req.result = run();
				(req.onsuccess as (() => void) | null)?.();
			});
			return req;
		};
		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			value: {
				open: () => {
					const db = {
						objectStoreNames: { contains: (s: string) => stores.has(s) },
						createObjectStore: (s: string) => {
							getStore(s);
							return {};
						},
						close: () => {},
						onversionchange: null,
						transaction: (s: string) => {
							const map = getStore(s);
							const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, abort: () => {} };
							let scheduled = false;
							const done = () => {
								if (scheduled) return;
								scheduled = true;
								queueMicrotask(() => queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.()));
							};
							tx.objectStore = () => ({
								get: (k: string) => { const r = makeReq(() => structuredClone(map.get(k))); done(); return r; },
								getAll: () => { const r = makeReq(() => [...map.values()].map((v) => structuredClone(v))); done(); return r; },
								put: (v: { storageKey: string }) => { map.set(v.storageKey, structuredClone(v)); done(); },
								delete: (k: string) => { map.delete(k); done(); },
								clear: () => { map.clear(); done(); },
							});
							return tx;
						},
					};
					const req: Record<string, unknown> = { result: db, onsuccess: null, onupgradeneeded: null, onerror: null, onblocked: null };
					queueMicrotask(() => {
						if (!stores.has(TIMELINE_SNAPSHOT_STORE_NAME)) (req.onupgradeneeded as (() => void) | null)?.();
						(req.onsuccess as (() => void) | null)?.();
					});
					return req;
				},
				deleteDatabase: () => makeReq(() => undefined),
			} as unknown as IDBFactory,
		});
		const prevAccount = window.localStorage.getItem('account');
		window.localStorage.setItem('account', JSON.stringify({ id: 'me' }));

		try {
			const scope = captureTimelineSnapshotScope(configHost, 'me');
			await writeTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('h-offline', 'Offline home snapshot')],
				canFetchOlder: false,
				rawOldestCursor: 'h-offline',
				mfmAsts: [],
			});

			let rejectRevalidate = false;
			setPakkiApiRuntime({
				request: vi.fn(async (endpoint, _params, _signal, _token, options) => {
					if (endpoint === 'notes/local-timeline' && options?.priority === 'low') {
						return [] as never;
					}
					if (rejectRevalidate) {
						throw new PakkiApiError(401, { code: 'AUTHENTICATION_FAILED' });
					}
					throw new Error('network down');
				}),
				requestGet: vi.fn(async () => [] as never),
				connectChannel: () => makeDummyConnection(),
				subscribeNote: () => () => {},
			});
			armPakkiBootGate(3000);
			const netBridge = createMockBridge('home').bridge;
			const netSavedFeeds = new Map<string, any>();
			const netEl = window.document.createElement('div');
			window.document.body.appendChild(netEl);
			const netRoot = createRoot(netEl);
			roots.push(netRoot);
			containers.push(netEl);
			await act(async () => {
				netRoot.render(
					createElement(PakkiHostProvider, { bridge: netBridge },
						createElement(PakkiMfmProvider, { value: {} },
							createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
								createElement(PakkiTimelinePage, { savedFeeds: netSavedFeeds }),
							),
						),
					),
				);
			});
			await act(async () => {
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});
			expect(netEl.textContent).toContain('Offline home snapshot');

			act(() => netRoot.render(null));
			expect(netSavedFeeds.size).toBe(0);
			await act(async () => {
				netRoot.render(
					createElement(PakkiHostProvider, { bridge: netBridge },
						createElement(PakkiMfmProvider, { value: {} },
							createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
								createElement(PakkiTimelinePage, { savedFeeds: netSavedFeeds }),
							),
						),
					),
				);
			});
			await act(async () => {
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});
			expect(netEl.textContent).toContain('Offline home snapshot');

			rejectRevalidate = true;
			await act(async () => {
				await vi.advanceTimersByTimeAsync(10_000);
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});
			expect(netEl.textContent).not.toContain('Offline home snapshot');
			expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(configHost, 'me'), feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
			act(() => netRoot.unmount());
			roots.pop();

			disposePakkiWarmup();
			clearPakkiEntityStore();
			await writeTimelineSnapshot({
				scope: captureTimelineSnapshotScope(configHost, 'me'),
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('h-bg-403', 'Home before bg 403')],
				canFetchOlder: false,
				rawOldestCursor: 'h-bg-403',
				mfmAsts: [],
			});
			setPakkiApiRuntime({
				request: vi.fn(async (endpoint, _params, _signal, _token, options) => {
					if (endpoint === 'notes/local-timeline' && options?.priority === 'low') {
						throw new PakkiApiError(403, { code: 'ACCESS_DENIED' });
					}
					return [makeNote('h-ok', 'Home ok')] as never;
				}),
				requestGet: vi.fn(async () => [] as never),
				connectChannel: () => makeDummyConnection(),
				subscribeNote: () => () => {},
			});
			armPakkiBootGate(3000);
			const bgBridge = createMockBridge('home').bridge;
			const bgEl = window.document.createElement('div');
			window.document.body.appendChild(bgEl);
			const bgRoot = createRoot(bgEl);
			roots.push(bgRoot);
			containers.push(bgEl);
			await act(async () => {
				bgRoot.render(
					createElement(PakkiHostProvider, { bridge: bgBridge },
						createElement(PakkiMfmProvider, { value: {} },
							createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
								createElement(PakkiTimelinePage),
							),
						),
					),
				);
			});
			await act(async () => {
				await vi.advanceTimersByTimeAsync(600);
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});
			expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(configHost, 'me'), feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
			act(() => bgRoot.unmount());
			roots.pop();

			disposePakkiWarmup();
			clearPakkiEntityStore();
			await writeTimelineSnapshot({
				scope: captureTimelineSnapshotScope(configHost, 'me'),
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('h-offline', 'Offline home snapshot')],
				canFetchOlder: false,
				rawOldestCursor: 'h-offline',
				mfmAsts: [],
			});
			setPakkiApiRuntime({
				request: vi.fn(async () => {
					throw new PakkiApiError(401, { code: 'AUTHENTICATION_FAILED' });
				}),
				requestGet: vi.fn(async () => [] as never),
				connectChannel: () => makeDummyConnection(),
				subscribeNote: () => () => {},
			});
			armPakkiBootGate(3000);
			const authBridge = createMockBridge('home').bridge;
			const authEl = window.document.createElement('div');
			window.document.body.appendChild(authEl);
			const authRoot = createRoot(authEl);
			roots.push(authRoot);
			containers.push(authEl);
			await act(async () => {
				authRoot.render(
					createElement(PakkiHostProvider, { bridge: authBridge },
						createElement(PakkiMfmProvider, { value: {} },
							createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
								createElement(PakkiTimelinePage),
							),
						),
					),
				);
			});
			await act(async () => {
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});
			expect(authEl.textContent).not.toContain('Offline home snapshot');
			expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(configHost, 'me'), feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
		} finally {
			clearPakkiBootTimelinePrefetch();
			closeTimelineSnapshotDbForTest();
			if (prevAccount == null) window.localStorage.removeItem('account');
			else window.localStorage.setItem('account', prevAccount);
			if (prevIdb) Object.defineProperty(window, 'indexedDB', prevIdb);
			else Reflect.deleteProperty(window, 'indexedDB');
		}
	});

	it('consumes SW parallel boot prefetch when claimPrefetch resolves and falls back to pakkiApi when null', async () => {
		const target = resolvePakkiBootTimelineTarget({
			fullPath: '/',
			accountId: 'me',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			timelineSrc: 'home',
			rawFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
		});
		expect(target).not.toBeNull();
		expect(target?.endpoint).toBe('notes/timeline');
		expect(target?.key.startsWith('pakki:me:notes/timeline:')).toBe(true);

		const requestMock = vi.fn(async () => [makeNote('api-1', 'From API')]);
		setPakkiApiRuntime({
			request: requestMock as never,
			requestGet: vi.fn(async () => [] as never),
			connectChannel: () => makeDummyConnection(),
			subscribeNote: () => () => {},
		});

		const claimHit = vi.fn(async () => [makeNote('sw-1', 'From SW')]);
		armPakkiBootGate(3000);
		startPakkiBootTimelinePrefetch({
			fullPath: '/',
			accountId: 'me',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			timelineSrc: 'home',
			rawFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
			claimPrefetch: claimHit,
		});
		await act(async () => {
			for (let i = 0; i < 6; i++) await Promise.resolve();
		});
		expect(claimHit).toHaveBeenCalledWith(target!.key, expect.any(AbortSignal));
		expect(requestMock).not.toHaveBeenCalled();

		const { bridge } = createMockBridge('home');
		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		const root = createRoot(el);
		roots.push(root);
		containers.push(el);
		await act(async () => {
			root.render(
				createElement(PakkiHostProvider, { bridge },
					createElement(PakkiMfmProvider, { value: {} },
						createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
							createElement(PakkiTimelinePage),
						),
					),
				),
			);
		});
		await act(async () => {
			for (let i = 0; i < 8; i++) await Promise.resolve();
		});
		expect(el.textContent).toContain('From SW');
		expect(requestMock).not.toHaveBeenCalled();

		clearPakkiBootTimelinePrefetch();
		const claimMiss = vi.fn(async () => null);
		armPakkiBootGate(3000);
		startPakkiBootTimelinePrefetch({
			fullPath: '/',
			accountId: 'me',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			timelineSrc: 'home',
			rawFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
			claimPrefetch: claimMiss,
		});
		await act(async () => {
			for (let i = 0; i < 8; i++) await Promise.resolve();
		});
		expect(claimMiss).toHaveBeenCalledWith(target!.key, expect.any(AbortSignal));
		expect(requestMock).toHaveBeenCalledTimes(1);
		clearPakkiBootTimelinePrefetch();
	});

	it('renders explicit sync error banner over cached snapshot on 5xx, blocks auto infinite-scroll and stuck spinner, and recovers on retry', async () => {
		const stores = new Map<string, Map<string, unknown>>();
		const getStore = (name: string) => {
			let map = stores.get(name);
			if (!map) {
				map = new Map();
				stores.set(name, map);
			}
			return map;
		};
		const prevIdb = Object.getOwnPropertyDescriptor(window, 'indexedDB');
		const makeReq = <T,>(run: () => T) => {
			const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
			queueMicrotask(() => {
				req.result = run();
				(req.onsuccess as (() => void) | null)?.();
			});
			return req;
		};
		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			value: {
				open: () => {
					const db = {
						objectStoreNames: { contains: (s: string) => stores.has(s) },
						createObjectStore: (s: string) => {
							getStore(s);
							return {};
						},
						close: () => {},
						onversionchange: null,
						transaction: (s: string) => {
							const map = getStore(s);
							const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, abort: () => {} };
							let scheduled = false;
							const done = () => {
								if (scheduled) return;
								scheduled = true;
								queueMicrotask(() => queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.()));
							};
							tx.objectStore = () => ({
								get: (k: string) => { const r = makeReq(() => structuredClone(map.get(k))); done(); return r; },
								getAll: () => { const r = makeReq(() => [...map.values()].map((v) => structuredClone(v))); done(); return r; },
								put: (v: { storageKey: string }) => { map.set(v.storageKey, structuredClone(v)); done(); },
								delete: (k: string) => { map.delete(k); done(); },
								clear: () => { map.clear(); done(); },
							});
							return tx;
						},
					};
					const req: Record<string, unknown> = { result: db, onsuccess: null, onupgradeneeded: null, onerror: null, onblocked: null };
					queueMicrotask(() => {
						if (!stores.has(TIMELINE_SNAPSHOT_STORE_NAME)) (req.onupgradeneeded as (() => void) | null)?.();
						(req.onsuccess as (() => void) | null)?.();
					});
					return req;
				},
				deleteDatabase: () => makeReq(() => undefined),
			} as unknown as IDBFactory,
		});
		const prevAccount = window.localStorage.getItem('account');
		window.localStorage.setItem('account', JSON.stringify({ id: 'me' }));

		try {
			const scope = captureTimelineSnapshotScope(configHost, 'me');
			await writeTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('h-502', 'Cached 502 home note')],
				canFetchOlder: true,
				rawOldestCursor: 'h-502',
				mfmAsts: [],
			});

			let serverDown = true;
			const timelineCalls: Array<Record<string, unknown>> = [];
			setPakkiApiRuntime({
				request: vi.fn(async (endpoint, params, _signal, _token, options) => {
					if (endpoint === 'notes/local-timeline' && options?.priority === 'low') {
						return [] as never;
					}
					if (endpoint === 'notes/timeline') {
						timelineCalls.push({ ...(params as Record<string, unknown>) });
						if (serverDown) {
							throw new PakkiApiError(502, { code: 'PROXY_GATEWAY_ERROR' });
						}
						return [
							makeNote('h-503', 'Recovered fresh home note'),
							makeNote('h-502', 'Cached 502 home note'),
						] as never;
					}
					return [] as never;
				}),
				requestGet: vi.fn(async () => [] as never),
				connectChannel: () => makeDummyConnection(),
				subscribeNote: () => () => {},
			});

			armPakkiBootGate(3000);
			const mock = createMockBridge('home');
			const realtimeSnap = {
				...mock.bridge.getSnapshot(),
				realtimeMode: true,
				enableInfiniteScroll: true,
			};
			vi.spyOn(mock.bridge, 'getSnapshot').mockReturnValue(realtimeSnap);

			const el = window.document.createElement('div');
			window.document.body.appendChild(el);
			const root = createRoot(el);
			roots.push(root);
			containers.push(el);

			await act(async () => {
				root.render(
					createElement(PakkiHostProvider, { bridge: mock.bridge },
						createElement(PakkiMfmProvider, { value: {} },
							createElement(PakkiNoteProvider, { value: { pluginsReady: true } },
								createElement(PakkiTimelinePage),
							),
						),
					),
				);
			});
			await act(async () => {
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});

			expect(el.textContent).toContain('Cached 502 home note');
			const banner = el.querySelector('[data-testid="pakki-sync-error-banner"]');
			expect(banner).not.toBeNull();
			expect(banner?.getAttribute('role')).toBe('alert');
			expect(banner?.getAttribute('data-pakki-sync-error')).toBe('server');
			expect(el.querySelector('[data-pakki-timeline-queue]')).toBeNull();
			expect(timelineCalls.some((p) => p.untilId != null)).toBe(false);

			serverDown = false;
			const retryBtn = banner?.querySelector('button');
			expect(retryBtn).not.toBeNull();
			await act(async () => {
				retryBtn!.click();
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});

			expect(el.querySelector('[data-testid="pakki-sync-error-banner"]')).toBeNull();
			expect(el.textContent).toContain('Recovered fresh home note');

			let rejectWith401 = false;
			setPakkiApiRuntime({
				request: vi.fn(async (endpoint) => {
					if (endpoint === 'notes/timeline' && rejectWith401) {
						throw new PakkiApiError(401, { code: 'AUTHENTICATION_FAILED' });
					}
					return [] as never;
				}),
				requestGet: vi.fn(async () => [] as never),
				connectChannel: () => makeDummyConnection(),
				subscribeNote: () => () => {},
			});
			rejectWith401 = true;
			await act(async () => {
				window.document.dispatchEvent(new Event('visibilitychange'));
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});
			expect(el.textContent).not.toContain('Recovered fresh home note');
			expect(el.textContent).not.toContain('Cached 502 home note');
			expect(await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
		} finally {
			clearPakkiBootTimelinePrefetch();
			closeTimelineSnapshotDbForTest();
			if (prevAccount == null) window.localStorage.removeItem('account');
			else window.localStorage.setItem('account', prevAccount);
			if (prevIdb) Object.defineProperty(window, 'indexedDB', prevIdb);
			else Reflect.deleteProperty(window, 'indexedDB');
		}
	});
});
