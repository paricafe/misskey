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
import { disposeExperienceTelemetry, initExperienceTelemetry } from '@@/js/telemetry/index.js';
import type { TelemetryIngestPayload } from '@@/js/telemetry/buffer.js';
import {
	TIMELINE_SNAPSHOT_DB_NAME,
	closeTimelineSnapshotDbForTest,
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

	it('skips IDB snapshots and joins in-flight low-priority prewarm on tab switch', async () => {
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
						if (!stores.has(TIMELINE_SNAPSHOT_DB_NAME)) (req.onupgradeneeded as (() => void) | null)?.();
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
			let bgSignalAborted = false;
			const bgLocalDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
			const calls: Array<{ endpoint: string; priority?: string; allowPartial?: unknown }> = [];
			const runtime: PakkiApiRuntime = {
				request: vi.fn(async (endpoint, params, signal, _token, options) => {
					calls.push({ endpoint, priority: options?.priority, allowPartial: (params as Record<string, unknown> | undefined)?.allowPartial });
					if (endpoint === 'notes/timeline') return [makeNote('h1', 'Home note')] as never;
					if (endpoint === 'notes/local-timeline') {
						signal?.addEventListener('abort', () => {
							bgSignalAborted = true;
						}, { once: true });
						return await bgLocalDeferred.promise as never;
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
			expect(calls.some(c => c.endpoint === 'notes/local-timeline' && c.priority === 'low' && c.allowPartial === true)).toBe(true);
			expect(calls.some(c => c.endpoint === 'notes/timeline' && c.allowPartial === true)).toBe(true);

			await act(async () => {
				bridge.actions.setTimelineSrc('local');
				for (let i = 0; i < 8; i++) await Promise.resolve();
			});
			expect(el.textContent).not.toContain('Stale local snapshot');
			expect(bgSignalAborted).toBe(false);

			await act(async () => {
				bgLocalDeferred.resolve([makeNote('l-fresh', 'Fresh local note')]);
				for (let i = 0; i < 8; i++) await Promise.resolve();
			});
			expect(el.querySelector('[data-pakki-timeline-deck]')?.getAttribute('data-pakki-timeline-deck')).toBe('local');
			expect(el.textContent).toContain('Fresh local note');
		} finally {
			closeTimelineSnapshotDbForTest();
			if (prevAccount == null) window.localStorage.removeItem('account');
			else window.localStorage.setItem('account', prevAccount);
			if (prevIdb) Object.defineProperty(window, 'indexedDB', prevIdb);
			else Reflect.deleteProperty(window, 'indexedDB');
		}
	});

	it('skips stale IDB snapshots on both initial and secondary tabs while joining boot prefetch', async () => {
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
						if (!stores.has(TIMELINE_SNAPSHOT_DB_NAME)) (req.onupgradeneeded as (() => void) | null)?.();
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
			expect(el.textContent).not.toContain('Stale local snapshot');

			await act(async () => {
				localDeferred.resolve([makeNote('l-fresh', 'Fresh local note')]);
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

	it('renders explicit error UI and manual retry on cold-start network, 5xx, 401, and 403 failures without stale IDB fallback', async () => {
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
						if (!stores.has(TIMELINE_SNAPSHOT_DB_NAME)) (req.onupgradeneeded as (() => void) | null)?.();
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
			const failures = [
				new Error('network down'),
				new PakkiApiError(502, { code: 'PROXY_GATEWAY_ERROR' }),
				new PakkiApiError(401, { code: 'AUTHENTICATION_FAILED' }),
				new PakkiApiError(403, { code: 'ACCESS_DENIED' }),
			];
			for (const failure of failures) {
				let shouldFail = true;
				setPakkiApiRuntime({
					request: vi.fn(async () => {
						if (shouldFail) throw failure;
						return [makeNote('h-recovered', 'Recovered after manual retry')] as never;
					}),
					requestGet: vi.fn(async () => [] as never),
					connectChannel: () => makeDummyConnection(),
					subscribeNote: () => () => {},
				});
				armPakkiBootGate(3000);
				const { bridge } = createMockBridge('home');
				const el = window.document.createElement('div');
				window.document.body.appendChild(el);
				const root = createRoot(el);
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
					for (let i = 0; i < 12; i++) await Promise.resolve();
				});
				expect(el.textContent).not.toContain('Stale offline snapshot');
				const retryBtn = el.querySelector('button');
				expect(retryBtn).not.toBeNull();

				shouldFail = false;
				await act(async () => {
					retryBtn!.click();
					for (let i = 0; i < 12; i++) await Promise.resolve();
				});
				expect(el.textContent).toContain('Recovered after manual retry');

				act(() => root.unmount());
				el.remove();
				disposePakkiWarmup();
				clearPakkiEntityStore();
			}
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
		expect(target?.requestParams).toMatchObject({ limit: 15, allowPartial: true });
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
		expect(requestMock).toHaveBeenLastCalledWith(
			'notes/timeline',
			expect.objectContaining({ limit: 15, allowPartial: true }),
			expect.any(AbortSignal),
			undefined,
			{ timeoutMs: 11_000, maxRetries: 1, maxTransportRetries: 1 },
		);
		clearPakkiBootTimelinePrefetch();

		const claimAttemptFailed = vi.fn(async () => ({ status: 'attempt-failed' as const, reason: 'timeout' as const }));
		armPakkiBootGate(3000);
		startPakkiBootTimelinePrefetch({
			fullPath: '/',
			accountId: 'me',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			timelineSrc: 'home',
			rawFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
			claimPrefetch: claimAttemptFailed,
		});
		await act(async () => {
			for (let i = 0; i < 8; i++) await Promise.resolve();
		});
		expect(claimAttemptFailed).toHaveBeenCalledWith(target!.key, expect.any(AbortSignal));
		expect(requestMock).toHaveBeenLastCalledWith(
			'notes/timeline',
			expect.objectContaining({ limit: 15, allowPartial: true }),
			expect.any(AbortSignal),
			undefined,
			{ timeoutMs: 11_000, maxRetries: 0, maxTransportRetries: 0 },
		);
		clearPakkiBootTimelinePrefetch();
	});

	it('renders explicit sync error banner over loaded feed on 5xx, blocks auto infinite-scroll and stuck spinner, and recovers on retry', async () => {
		try {
			let serverDown = false;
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
						if (params?.sinceId) {
							return [makeNote('h-503', 'Recovered fresh home note')] as never;
						}
						return [makeNote('h-502', 'Loaded home note')] as never;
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
			expect(el.textContent).toContain('Loaded home note');

			serverDown = true;
			await act(async () => {
				window.document.dispatchEvent(new Event('visibilitychange'));
				for (let i = 0; i < 12; i++) await Promise.resolve();
			});

			expect(el.textContent).toContain('Loaded home note');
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
			expect(el.textContent).not.toContain('Loaded home note');
		} finally {
			clearPakkiBootTimelinePrefetch();
		}
	});

	it('emits sw_boot_prefetch_hit, miss, and fail counters for consumed Pakki boot prefetches only', async () => {
		const beacons: Blob[] = [];
		const sendBeaconSpy = vi.spyOn(navigator, 'sendBeacon').mockImplementation((_url, data) => {
			if (data instanceof Blob) beacons.push(data);
			return true;
		});
		try {
			disposeExperienceTelemetry();
			initExperienceTelemetry({ ui: 'pakki', apiUrl: '/api', version: '2026.12.1-pari.8', sampleRate: 1 });
			const runConsumeCase = async (
				claimPrefetch: Parameters<typeof startPakkiBootTimelinePrefetch>[0]['claimPrefetch'],
				timelineSrc: 'home' | 'local' = 'home',
			) => {
				setPakkiApiRuntime({
					request: vi.fn(async () => [makeNote('api-note', 'API note')]) as never,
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
					claimPrefetch,
				});
				const { bridge } = createMockBridge(timelineSrc);
				const el = window.document.createElement('div');
				window.document.body.appendChild(el);
				const root = createRoot(el);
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
				act(() => root.unmount());
				el.remove();
				disposePakkiWarmup();
				clearPakkiEntityStore();
				clearPakkiBootTimelinePrefetch();
			};

			await runConsumeCase(async () => ({ status: 'hit', items: [makeNote('sw-hit', 'SW hit')] }));
			await runConsumeCase(async () => ({ status: 'miss' }));
			await runConsumeCase(async () => ({ status: 'attempt-failed', reason: 'timeout' }));
			await runConsumeCase(async () => ({ status: 'hit', items: [makeNote('sw-mismatch', 'Mismatch')] }), 'local');

			armPakkiBootGate(3000);
			startPakkiBootTimelinePrefetch({
				fullPath: '/',
				accountId: 'me',
				signedIn: true,
				ltlAvailable: true,
				gtlAvailable: true,
				timelineSrc: 'home',
				rawFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
				claimPrefetch: async () => ({ status: 'hit', items: [makeNote('sw-unused', 'Unused')] }),
			});
			clearPakkiBootTimelinePrefetch();

			disposeExperienceTelemetry({ flush: true });
			const packets = await Promise.all(beacons.map(async (b) => JSON.parse(await b.text()) as TelemetryIngestPayload));
			const counterMap = Object.fromEntries(packets.flatMap((p) => p.counters).map((c) => [c.name, c.value]));
			expect(counterMap.sw_boot_prefetch_hit).toBe(1);
			expect(counterMap.sw_boot_prefetch_miss).toBe(2);
			expect(counterMap.sw_boot_prefetch_fail).toBe(1);
		} finally {
			disposeExperienceTelemetry();
			sendBeaconSpy.mockRestore();
			clearPakkiBootTimelinePrefetch();
		}
	});
});
