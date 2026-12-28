/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import * as mfm from 'mfm-js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';
import * as telemetry from '@@/js/telemetry/index.js';
import {
	TIMELINE_SNAPSHOT_STORE_NAME,
	captureTimelineSnapshotScope,
	closeTimelineSnapshotDbForTest,
	flushPendingTimelineSnapshots,
	prepareNotesWindowForTimelineSnapshot,
	readTimelineSnapshot,
	scheduleTimelineSnapshotSave,
	writeTimelineSnapshot,
} from '@@/js/timeline-snapshot-cache.js';
import {
	applyNoteUpdatedEvent,
	clearPakkiEntityStore,
	getPakkiHydratedRawServerNote,
	getPakkiNote,
	getPakkiRawServerNote,
	ingestPakkiNotes,
	invalidatePakkiTimelineCache,
	isPakkiNoteDeleted,
	isPakkiNotePermanentlyDeleted,
	markPakkiNoteDeleted,
	subscribeNoteEvents,
	visiblePageItems,
} from '../src/core/entity-store.js';
import {
	clearMfmParseCacheForTest,
	collectPakkiMfmAstEntriesForNotes,
	parseMfmCached,
	seedPakkiMfmParseCache,
} from '../src/mfm/mfm-context.js';
import { trimPakkiSnapshotWindow, usePakkiPaginator } from '../src/pages/shared/use-pakki-paginator.js';
import type { PakkiPaginatorHandle } from '../src/pages/shared/use-pakki-paginator.js';
import { PakkiTimelineQueue } from '../src/pages/shared/PakkiTimelineQueue.js';
import { PakkiApiError } from '../src/runtime/api.js';
import { setPakkiReactionRemoteSyncHandler } from '../src/core/note-reactions.js';

vi.mock('mfm-js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('mfm-js')>();
	return {
		...actual,
		parse: vi.fn(actual.parse),
		parseSimple: vi.fn(actual.parseSimple),
	};
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeNote(id: string, overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id,
		createdAt: '2026-03-15T10:00:00.000Z',
		text: `Note ${id}`,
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
		reactions: { '👍': 1 },
		reactionEmojis: {},
		reactionCount: 1,
		renoteCount: 0,
		repliesCount: 0,
		myReaction: null,
		...overrides,
	};
}

const roots: Root[] = [];
const els: HTMLElement[] = [];

beforeEach(() => {
	clearPakkiEntityStore();
	clearMfmParseCacheForTest();
});

afterEach(() => {
	for (const root of roots.splice(0)) act(() => root.unmount());
	for (const el of els.splice(0)) el.remove();
	vi.restoreAllMocks();
});

describe('Pakki timeline snapshot support', () => {
	it('measures a cached outage until recovery without counting aborted or no-op retries', async () => {
		let handle!: PakkiPaginatorHandle<Misskey.entities.Note>;
		const fetcher = vi.fn(async () => [makeNote('n10')])
			.mockRejectedValueOnce(new Error('network'))
			.mockRejectedValueOnce(new Error('network'))
			.mockRejectedValueOnce(new DOMException('aborted', 'AbortError'));

		function Harness() {
			handle = usePakkiPaginator<Misskey.entities.Note>({ endpoint: 'notes/timeline', params: {}, enabled: false, fetcher });
			return null;
		}

		const el = window.document.createElement('div');
		els.push(el);
		const root = createRoot(el);
		roots.push(root);
		act(() => root.render(createElement(Harness)));
		const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
		const histogram = vi.spyOn(telemetry, 'recordTelemetryHistogram');
		act(() => handle.hydrateFromSnapshot!([makeNote('n09')], { canFetchOlder: false, rawOldestCursor: 'n09' }));
		const catchUp = async () => { await handle.catchUpFromSnapshot!({ atTopAtCommit: () => true }); };
		await act(catchUp);
		await act(() => handle.timelineTelemetry!.retry(catchUp));
		await act(() => handle.timelineTelemetry!.retry(catchUp));
		await act(() => handle.timelineTelemetry!.retry(() => {}));
		await act(() => handle.timelineTelemetry!.retry(catchUp));
		expect(counter.mock.calls).toEqual([
			['tl_sync_fail', 'global'], ['tl_cache_fallback', 'global'], ['tl_retry_fail', 'global'], ['tl_retry_ok', 'global'],
		]);
		expect(histogram).toHaveBeenCalledExactlyOnceWith('tl_sync_recover_ms', 'global', expect.any(Number));
	});

	it('seeds Pakki MFM cache so parseMfmCached performs zero mfm.parse calls', () => {
		const note = makeNote('n1', { text: 'Pakki **MFM**' });
		const preParsed = mfm.parse(note.text!);
		vi.mocked(mfm.parse).mockClear();
		seedPakkiMfmParseCache([{ mode: 'full', text: note.text!, ast: preParsed }]);
		expect(parseMfmCached(note.text!, false)).toBe(preParsed);
		expect(mfm.parse).not.toHaveBeenCalled();
		expect(collectPakkiMfmAstEntriesForNotes([note])).toHaveLength(1);
	});

	it('keeps raw un-overlaid server note separately from optimistic reaction patches', () => {
		const server = makeNote('n9', { myReaction: null, reactions: { '👍': 1 }, reactionCount: 1 });
		ingestPakkiNotes([server]);
		expect(getPakkiRawServerNote('n9')?.myReaction).toBeNull();
		expect(getPakkiNote('n9')?.myReaction).toBeNull();
		invalidatePakkiTimelineCache();
		expect(typeof setPakkiReactionRemoteSyncHandler).toBe('function');
	});

	it('hydrates snapshot, commits staged full-gap page on releaseQueue with 16 items, and clears on 403', async () => {
		let handle!: PakkiPaginatorHandle<Misskey.entities.Note>;
		const fresh = Array.from({ length: 16 }, (_, i) => makeNote(`n${String(50 - i).padStart(2, '0')}`));
		let mode: 'gap' | 'forbidden' = 'gap';
		const fetcher = vi.fn(async () => {
			if (mode === 'forbidden') throw new PakkiApiError(403, { code: 'ACCESS_DENIED' });
			return fresh;
		});

		function Harness() {
			handle = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'notes/timeline',
				params: {},
				enabled: false,
				fetcher,
			});
			return null;
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		els.push(el);
		const root = createRoot(el);
		roots.push(root);
		act(() => root.render(createElement(Harness)));

		act(() => {
			handle.hydrateFromSnapshot!([makeNote('n10'), makeNote('n09')], { canFetchOlder: true, rawOldestCursor: 'n09' });
		});
		expect(handle.items.map((n) => n.id)).toEqual(['n10', 'n09']);

		await act(async () => {
			await handle.catchUpFromSnapshot!({ atTopAtCommit: () => false });
		});
		expect(fetcher).toHaveBeenCalledWith('notes/timeline', expect.objectContaining({ limit: 16, allowPartial: false }), expect.any(AbortSignal));
		expect(handle.items.map((n) => n.id)).toEqual(['n10', 'n09']);
		expect(handle.aheadQueueCount).toBe(16);

		act(() => handle.releaseQueue());
		expect(handle.items).toHaveLength(16);
		expect(handle.rawOldestCursor).toBe('n35');
		expect(handle.aheadQueueCount).toBe(0);

		mode = 'forbidden';
		const onAuthError = vi.fn();
		await act(async () => {
			await handle.catchUpFromSnapshot!({ atTopAtCommit: () => true, onAuthError });
		});
		expect(onAuthError).toHaveBeenCalledWith(403);
		expect(handle.items).toHaveLength(0);
		expect(handle.error).toBe(true);
	});

	it('P1-4 & P1-6: preserves visible live WS note and resets fetchingOlder on staged gap releaseQueue', async () => {
		let handle!: PakkiPaginatorHandle<Misskey.entities.Note>;
		const fresh = Array.from({ length: 16 }, (_, i) => makeNote(`n${String(50 - i).padStart(2, '0')}`));
		let resolveOlder!: (v: Misskey.entities.Note[]) => void;
		let callCount = 0;
		const fetcher = vi.fn(async () => {
			callCount += 1;
			if (callCount === 1) return fresh;
			if (callCount === 2) {
				return await new Promise<Misskey.entities.Note[]>((resolve) => {
					resolveOlder = resolve;
				});
			}
			return [makeNote('n34')];
		});

		function Harness() {
			handle = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'notes/timeline',
				params: {},
				enabled: false,
				fetcher,
			});
			return null;
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		els.push(el);
		const root = createRoot(el);
		roots.push(root);
		act(() => root.render(createElement(Harness)));

		act(() => {
			handle.hydrateFromSnapshot!([makeNote('n10'), makeNote('n09')], { canFetchOlder: true, rawOldestCursor: 'n09' });
			handle.prepend(makeNote('n51'));
		});
		await act(async () => {
			await handle.catchUpFromSnapshot!({ atTopAtCommit: () => false });
		});

		let olderPromise!: Promise<void>;
		act(() => {
			olderPromise = handle.fetchOlder();
		});
		expect(handle.fetchingOlder).toBe(true);

		act(() => handle.releaseQueue());
		expect(handle.fetchingOlder).toBe(false);
		expect(handle.items[0]?.id).toBe('n51');
		expect(handle.items[1]?.id).toBe('n50');

		await act(async () => {
			resolveOlder([makeNote('n08')]);
			await olderPromise;
		});
		expect(handle.fetchingOlder).toBe(false);

		await act(async () => {
			await handle.fetchOlder();
		});
		expect(handle.items.at(-1)?.id).toBe('n34');
	});

	it('P1-8: useRecordedBaselines=false prevents stale snapshot baseline from overwriting fresh Pakki server reactions', async () => {
		const stores = new Map<string, Map<string, unknown>>();
		const getStore = (n: string) => {
			let s = stores.get(n);
			if (!s) {
				s = new Map();
				stores.set(n, s);
			}
			return s;
		};
		const prevIdb = window.indexedDB;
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
		window.localStorage.setItem('account', JSON.stringify({ id: 'acc-p' }));
		try {
			const scope = captureTimelineSnapshotScope('example.com', 'acc-p');
			await writeTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|1|0',
				notes: [makeNote('n10', { myReaction: null, reactions: { '👍': 1 }, reactionCount: 1 })],
				canFetchOlder: false,
				rawOldestCursor: 'n10',
				mfmAsts: [],
			});
			const loaded = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
			expect(loaded?.notes[0]?.myReaction).toBeNull();

			const fresh = makeNote('n10', { myReaction: '👍', reactions: { '👍': 3 }, reactionCount: 3 });
			ingestPakkiNotes([fresh]);
			applyNoteUpdatedEvent({ type: 'reacted', id: 'n10', body: { userId: 'u2', reaction: '🎉' } }, 'acc-p');
			expect(getPakkiRawServerNote('n10')?.reactions['🎉']).toBe(1);

			scheduleTimelineSnapshotSave({
				scope,
				feedKey: 'home',
				filterSig: '1|1|0',
				notes: [getPakkiRawServerNote('n10')!],
				canFetchOlder: false,
				rawOldestCursor: 'n10',
				mfmAsts: [],
				useRecordedBaselines: false,
			});
			flushPendingTimelineSnapshots();
			await new Promise((resolve) => window.setTimeout(resolve, 20));
			const updated = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
			expect(updated?.notes[0]?.myReaction).toBe('👍');
			expect(updated?.notes[0]?.reactions['👍']).toBe(3);
			expect(updated?.notes[0]?.reactions['🎉']).toBe(1);
		} finally {
			closeTimelineSnapshotDbForTest();
			window.localStorage.clear();
			Object.defineProperty(window, 'indexedDB', { configurable: true, value: prevIdb });
		}
	});

	it('R2-4 & R2-7: resets fetchingOlder on top resetCursor and preserves early live WS notes on miss init', async () => {
		let handle!: PakkiPaginatorHandle<Misskey.entities.Note>;
		let resolveOlder!: (v: Misskey.entities.Note[]) => void;
		let call = 0;
		const fetcher = vi.fn(async () => {
			call += 1;
			if (call === 1) {
				return await new Promise<Misskey.entities.Note[]>((resolve) => {
					resolveOlder = resolve;
				});
			}
			if (call === 2) {
				return Array.from({ length: 16 }, (_, i) => makeNote(`n${String(50 - i).padStart(2, '0')}`));
			}
			if (call === 3) {
				return [makeNote('n34')];
			}
			return [makeNote('n10'), makeNote('n09')];
		});

		function Harness() {
			handle = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'notes/timeline',
				params: {},
				enabled: false,
				fetcher,
			});
			return null;
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		els.push(el);
		const root = createRoot(el);
		roots.push(root);
		act(() => root.render(createElement(Harness)));

		act(() => {
			handle.hydrateFromSnapshot!([makeNote('n10'), makeNote('n09')], { canFetchOlder: true, rawOldestCursor: 'n09' });
		});
		let olderPromise!: Promise<void>;
		act(() => {
			olderPromise = handle.fetchOlder();
		});
		expect(handle.fetchingOlder).toBe(true);

		await act(async () => {
			await handle.catchUpFromSnapshot!({ atTopAtCommit: () => true });
		});
		expect(handle.fetchingOlder).toBe(false);
		expect(handle.items[0]?.id).toBe('n50');

		await act(async () => {
			resolveOlder([makeNote('n08')]);
			await olderPromise;
		});
		expect(handle.fetchingOlder).toBe(false);
		await act(async () => {
			await handle.fetchOlder();
		});
		expect(handle.items.at(-1)?.id).toBe('n34');
	});

	it('R2-7: preserves early live WS notes arriving before cold-start snapshot miss init', async () => {
		let handle!: PakkiPaginatorHandle<Misskey.entities.Note>;
		const fetcher = vi.fn(async () => [makeNote('n10'), makeNote('n09')]);

		function Harness() {
			handle = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'notes/timeline',
				params: {},
				enabled: false,
				fetcher,
			});
			return null;
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		els.push(el);
		const root = createRoot(el);
		roots.push(root);
		act(() => root.render(createElement(Harness)));

		act(() => {
			handle.prepend(makeNote('n99'));
		});
		await act(async () => {
			await handle.init({ skipNextAutoInit: true, preserveLiveItems: true });
		});
		expect(handle.items.map((n) => n.id)).toEqual(['n99', 'n10', 'n09']);
	});

	it('C9 & F7: syncs edited text and poll votes to rawServerNotesById and recovers visibility-retracted notes after timeline cache invalidation while keeping explicit deletions tombstoned', () => {
		const initial = makeNote('n-edit-1', {
			text: 'Before edit',
			poll: {
				expiresAt: null,
				multiple: false,
				choices: [
					{ text: 'Red', votes: 1, isVoted: false },
					{ text: 'Blue', votes: 0, isVoted: false },
				],
			},
		});
		ingestPakkiNotes([initial]);

		applyNoteUpdatedEvent({
			id: 'n-edit-1',
			type: 'updated',
			body: {
				cw: null,
				text: 'After edit',
				updatedAt: '2026-03-15T11:00:00.000Z',
				visibility: 'public',
			},
		}, 'acc-p');
		applyNoteUpdatedEvent({
			id: 'n-edit-1',
			type: 'pollVoted',
			body: {
				userId: 'acc-p',
				choice: 1,
			},
		}, 'acc-p');

		expect(getPakkiNote('n-edit-1')?.text).toBe('After edit');
		expect(getPakkiRawServerNote('n-edit-1')?.text).toBe('After edit');
		expect(getPakkiRawServerNote('n-edit-1')?.poll?.choices[1]).toEqual({
			text: 'Blue',
			votes: 1,
			isVoted: true,
		});

		const permanent = makeNote('n-perm-del');
		ingestPakkiNotes([permanent]);
		markPakkiNoteDeleted('n-perm-del');

		applyNoteUpdatedEvent({
			id: 'n-edit-1',
			type: 'deleted',
			body: { deletedAt: '2026-03-15T11:05:00.000Z', retracted: true },
		}, 'acc-p');
		expect(isPakkiNoteDeleted('n-edit-1')).toBe(true);
		expect(getPakkiNote('n-edit-1')).toBeUndefined();
		expect(visiblePageItems([initial])).toEqual([]);

		invalidatePakkiTimelineCache();
		expect(isPakkiNoteDeleted('n-edit-1')).toBe(false);
		expect(isPakkiNoteDeleted('n-perm-del')).toBe(true);

		const reauthorized = makeNote('n-edit-1', { text: 'Reauthorized followers note', visibility: 'followers' });
		ingestPakkiNotes([reauthorized]);
		expect(getPakkiNote('n-edit-1')?.text).toBe('Reauthorized followers note');
		expect(visiblePageItems([reauthorized])).toHaveLength(1);
	});

	it('F9, R4 & NC5b: preserves original read headCursorId on history trim without fabricating unread queue items, clears hydrated items on 400 LTL_DISABLED, and renders gap retry pill when count is 0', async () => {
		const fullItems = Array.from({ length: 160 }, (_, i) => makeNote(String(160 - i).padStart(4, '0')));
		const trimmed = trimPakkiSnapshotWindow({
			items: fullItems,
			aheadQueueItems: [],
			canFetchOlder: false,
			canFetchNewer: false,
			order: 'newest',
			retrySinceId: null,
		}, { anchorId: '0030' });

		expect(trimmed.items).toHaveLength(120);
		expect(trimmed.items[0]?.id).toBe('0120');
		expect(trimmed.headCursorId).toBe('0160');
		expect(trimmed.retrySinceId).toBeNull();
		expect(trimmed.canFetchNewer).toBe(true);

		let handle!: PakkiPaginatorHandle<Misskey.entities.Note>;
		let throwDisabled = false;
		const fetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			if (throwDisabled) {
				throw new PakkiApiError(400, { code: 'LTL_DISABLED', message: 'Local timeline has been disabled.' });
			}
			const sinceId = typeof params.sinceId === 'string' ? params.sinceId : '';
			return fullItems.filter((n) => n.id > sinceId).reverse();
		});

		function Harness() {
			handle = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'notes/local-timeline',
				params: {},
				enabled: true,
				resume: trimmed,
				historyCache: false,
				fetcher,
			});
			return null;
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		els.push(el);
		const root = createRoot(el);
		roots.push(root);
		act(() => root.render(createElement(Harness)));

		await act(async () => {
			await handle.fetchNewer({ catchUp: true, toQueue: true });
		});
		expect(fetcher).toHaveBeenCalledWith('notes/local-timeline', expect.objectContaining({ sinceId: '0160' }), expect.any(AbortSignal));
		expect(handle.aheadQueueCount).toBe(0);
		expect(handle.hasTrimmedHead).toBe(true);

		act(() => {
			handle.hydrateFromSnapshot!([makeNote('0010')], { canFetchOlder: false, rawOldestCursor: '0010' });
		});
		throwDisabled = true;
		const onFeedDenied = vi.fn();
		await act(async () => {
			const ok = await handle.catchUpFromSnapshot!({
				atTopAtCommit: () => true,
				onFeedDenied,
			});
			expect(ok).toBe(false);
		});
		expect(onFeedDenied).toHaveBeenCalledWith('LTL_DISABLED');
		expect(handle.items).toHaveLength(0);
		expect(handle.error).toBe(true);

		const queueEl = window.document.createElement('div');
		window.document.body.appendChild(queueEl);
		els.push(queueEl);
		const queueRoot = createRoot(queueEl);
		roots.push(queueRoot);
		const onShow = vi.fn();
		act(() => {
			queueRoot.render(createElement(PakkiTimelineQueue, {
				count: 0,
				hasGap: true,
				syncing: false,
				show: onShow,
			}));
		});
		const retryBtn = queueEl.querySelector('button');
		expect(retryBtn).not.toBeNull();
		act(() => retryBtn!.click());
		expect(onShow).toHaveBeenCalledTimes(1);
	});

	it('covers C9 nested hydration and pollVoted ordering, F7 retracted vs deleted, F9 fetchNewer disabled, F6 concurrent catchUp, and R4 second-back/retry', async () => {
		const child = makeNote('child-1', {
			text: 'Child v1',
			poll: {
				expiresAt: null,
				multiple: false,
				choices: [{ text: 'Yes', votes: 0, isVoted: false }],
			},
		});
		const parentQuote = makeNote('parent-q', {
			text: 'Quoting child',
			renoteId: 'child-1',
			renote: child,
		});
		ingestPakkiNotes([child, parentQuote]);

		let observedVotesInListener = -1;
		let observedIsVotedInListener = false;
		const unsubEvents = subscribeNoteEvents((ev) => {
			if (ev.type === 'pollVoted' && ev.id === 'child-1') {
				const hydrated = getPakkiHydratedRawServerNote(parentQuote);
				observedVotesInListener = hydrated?.renote?.poll?.choices[0]?.votes ?? -1;
				observedIsVotedInListener = Boolean(hydrated?.renote?.poll?.choices[0]?.isVoted);
			}
		});
		applyNoteUpdatedEvent({
			id: 'child-1',
			type: 'pollVoted',
			body: { choice: 0, userId: 'viewer-1' },
		}, 'viewer-1');
		unsubEvents();
		expect(observedVotesInListener).toBe(1);
		expect(observedIsVotedInListener).toBe(true);

		applyNoteUpdatedEvent({
			id: 'child-1',
			type: 'updated',
			body: { cw: null, text: 'Child v2', updatedAt: '2026-03-15T12:00:00.000Z' },
		});
		expect(getPakkiHydratedRawServerNote(parentQuote)?.renote?.text).toBe('Child v2');

		const rootPollFull = makeNote('root-poll-full', {
			text: 'Root with poll',
			hasPoll: true,
			myReaction: '👍',
			clippedCount: 2,
			poll: {
				expiresAt: null,
				multiple: false,
				choices: [{ text: 'Keep me', votes: 3, isVoted: true }],
			},
		});
		ingestPakkiNotes([rootPollFull]);
		const secondReplyWithSummaryRoot = makeNote('second-reply-summary', {
			text: 'Second reply',
			replyId: 'mid-reply-1',
			threadId: 'root-poll-full',
			threadRoot: makeNote('root-poll-full', {
				text: 'Root with poll',
				hasPoll: true,
				poll: undefined,
				myReaction: undefined,
				clippedCount: undefined,
			}),
		});
		ingestPakkiNotes([secondReplyWithSummaryRoot]);
		expect(getPakkiHydratedRawServerNote(rootPollFull)?.poll?.choices[0]).toEqual({
			text: 'Keep me',
			votes: 3,
			isVoted: true,
		});
		expect(getPakkiHydratedRawServerNote(rootPollFull)?.myReaction).toBe('👍');

		const editedSummaryRoot = JSON.parse(JSON.stringify(makeNote('root-poll-full', {
			text: 'Root with reset poll options',
			updatedAt: '2026-12-27T19:00:00.000Z',
			hasPoll: true,
		}))) as Misskey.entities.Note;
		delete (editedSummaryRoot as { poll?: unknown }).poll;
		delete (editedSummaryRoot as { myReaction?: unknown }).myReaction;
		delete (editedSummaryRoot as { clippedCount?: unknown }).clippedCount;
		ingestPakkiNotes([makeNote('third-reply-edited-summary', {
			text: 'Third reply carrying edited summary root',
			replyId: 'mid-reply-1',
			threadId: 'root-poll-full',
			threadRoot: editedSummaryRoot,
		})]);
		expect(getPakkiHydratedRawServerNote(rootPollFull)?.text).toBe('Root with reset poll options');
		expect(getPakkiHydratedRawServerNote(rootPollFull)?.poll).toBeUndefined();
		expect(getPakkiNote('root-poll-full')?.text).toBe('Root with reset poll options');
		expect(getPakkiNote('root-poll-full')?.poll).toBeUndefined();

		const chainA = makeNote('0010-chain-a', { text: 'Chain A', myReaction: '👍' });
		const chainB = makeNote('0020-chain-b', {
			text: 'Chain B',
			replyId: chainA.id,
			reply: makeNote('0010-chain-a', { text: 'Chain A', myReaction: undefined }),
			myReaction: '❤️',
		});
		const chainC = makeNote('0030-chain-c', {
			text: 'Chain C',
			replyId: chainB.id,
			threadId: chainA.id,
			reply: makeNote('0020-chain-b', { text: 'Chain B', replyId: chainA.id, myReaction: undefined }),
			threadRoot: makeNote('0010-chain-a', { text: 'Chain A', myReaction: undefined }),
			myReaction: null,
		});
		const chainD = makeNote('0040-chain-d', {
			text: 'Chain D',
			replyId: chainC.id,
			threadId: chainA.id,
			reply: makeNote('0030-chain-c', { text: 'Chain C', replyId: chainB.id, threadId: chainA.id, myReaction: undefined }),
			threadRoot: makeNote('0010-chain-a', { text: 'Chain A', myReaction: undefined }),
			myReaction: null,
		});
		ingestPakkiNotes([chainA, chainB, chainC, chainD]);
		const hydratedD = getPakkiHydratedRawServerNote(chainD);
		expect(hydratedD?.reply?.id).toBe(chainC.id);
		expect(hydratedD?.reply?.reply?.id).toBe(chainB.id);
		expect(hydratedD?.reply?.reply?.replyId).toBe(chainA.id);
		expect(hydratedD?.reply?.reply?.myReaction).toBe('❤️');
		expect(hydratedD?.reply?.reply?.reply).toBeUndefined();
		const windowForChain = prepareNotesWindowForTimelineSnapshot(
			'https://pari.example::viewer-1',
			[hydratedD!, getPakkiHydratedRawServerNote(chainC)!, getPakkiHydratedRawServerNote(chainB)!, getPakkiHydratedRawServerNote(chainA)!],
		);
		expect(windowForChain.notes.map((n) => n.id)).toEqual([chainD.id, chainC.id, chainB.id, chainA.id]);

		applyNoteUpdatedEvent({
			id: 'child-1',
			type: 'deleted',
			body: { deletedAt: '2026-03-15T12:01:00.000Z', retracted: true },
		});
		expect(isPakkiNoteDeleted('child-1')).toBe(true);
		expect(isPakkiNotePermanentlyDeleted('child-1')).toBe(false);
		expect(getPakkiHydratedRawServerNote(parentQuote)?.renote).toBeUndefined();
		invalidatePakkiTimelineCache();
		expect(isPakkiNoteDeleted('child-1')).toBe(false);

		const hardDel = makeNote('hard-del-1');
		ingestPakkiNotes([hardDel]);
		applyNoteUpdatedEvent({
			id: 'hard-del-1',
			type: 'deleted',
			body: { deletedAt: '2026-03-15T12:02:00.000Z' },
		});
		expect(isPakkiNotePermanentlyDeleted('hard-del-1')).toBe(true);
		invalidatePakkiTimelineCache();
		expect(isPakkiNotePermanentlyDeleted('hard-del-1')).toBe(true);

		const fullItems = Array.from({ length: 160 }, (_, i) => (
			makeNote(String(160 - i).padStart(4, '0'))
		));
		const firstTrimmed = trimPakkiSnapshotWindow({
			items: fullItems,
			aheadQueueItems: [],
			canFetchOlder: false,
			canFetchNewer: false,
			order: 'newest',
			rawOldestCursor: '0001',
		}, { anchorId: '0030' });

		let failCatchUp = true;
		let throwDisabledOnNewer = false;
		const firstCatchUp = Promise.withResolvers<Misskey.entities.Note[]>();
		const secondCatchUp = Promise.withResolvers<Misskey.entities.Note[]>();
		let catchUpCall = 0;
		const onFeedDeniedConfig = vi.fn();
		let handle!: PakkiPaginatorHandle<Misskey.entities.Note>;
		const fetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			if (params.allowPartial === false) {
				catchUpCall++;
				return catchUpCall === 1 ? firstCatchUp.promise : secondCatchUp.promise;
			}
			if (throwDisabledOnNewer) {
				throw new PakkiApiError(403, { code: 'LTL_DISABLED', message: 'Disabled' });
			}
			if (failCatchUp) {
				throw new Error('offline');
			}
			const sinceId = typeof params.sinceId === 'string' ? params.sinceId : '';
			return fullItems.filter((n) => n.id > sinceId).reverse();
		});

		function Harness() {
			handle = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'notes/local-timeline',
				params: {},
				enabled: true,
				resume: firstTrimmed,
				historyCache: false,
				fetcher,
				onFeedDenied: onFeedDeniedConfig,
			});
			return null;
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		els.push(el);
		const root = createRoot(el);
		roots.push(root);
		act(() => root.render(createElement(Harness)));

		expect(handle.headCursorId).toBe('0160');
		const secondTrimmed = trimPakkiSnapshotWindow({
			items: [...handle.items],
			aheadQueueItems: [...handle.aheadQueueItems],
			canFetchOlder: handle.canFetchOlder,
			canFetchNewer: handle.canFetchNewer,
			order: handle.order,
			rawOldestCursor: handle.rawOldestCursor,
			headCursorId: handle.headCursorId,
		}, { anchorId: '0030' });
		expect(secondTrimmed.headCursorId).toBe('0160');

		await act(async () => {
			await handle.fetchNewer({ catchUp: true, toQueue: true });
		});
		expect(handle.hasCatchUpGap).toBe(true);

		failCatchUp = false;
		await act(async () => {
			handle.releaseQueue(false);
		});
		expect(handle.items[0]?.id).toBe('0160');
		expect(handle.hasCatchUpGap).toBe(false);

		let pullHandle!: PakkiPaginatorHandle<Misskey.entities.Note>;
		const pullFetcher = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			const sinceId = typeof params.sinceId === 'string' ? params.sinceId : '';
			return fullItems.filter((n) => n.id > sinceId).reverse().slice(0, 30);
		});

		function PullHarness() {
			pullHandle = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'notes/local-timeline',
				params: {},
				enabled: true,
				resume: firstTrimmed,
				historyCache: false,
				fetcher: pullFetcher,
			});
			return null;
		}

		const pullEl = window.document.createElement('div');
		window.document.body.appendChild(pullEl);
		els.push(pullEl);
		const pullRoot = createRoot(pullEl);
		roots.push(pullRoot);
		act(() => pullRoot.render(createElement(PullHarness)));
		await act(async () => {
			await pullHandle.fetchNewer({ catchUp: true, fromVisible: true, toQueue: () => false });
			pullHandle.releaseQueue(false);
		});
		expect(pullFetcher.mock.calls.map(([, p]) => p.sinceId)).toEqual(['0120', '0150']);
		expect(pullHandle.items[0]?.id).toBe('0160');
		expect(pullHandle.aheadQueueCount).toBe(0);
		expect(pullHandle.hasTrimmedHead).toBe(false);

		throwDisabledOnNewer = true;
		await act(async () => {
			await handle.fetchNewer({ catchUp: true, toQueue: true });
		});
		expect(onFeedDeniedConfig).toHaveBeenCalledWith('LTL_DISABLED');
		expect(handle.items).toHaveLength(0);
		expect(handle.error).toBe(true);

		act(() => {
			handle.hydrateFromSnapshot!([makeNote('0500', { text: 'v0' })], { canFetchOlder: false, rawOldestCursor: '0500' });
		});
		let run1!: Promise<boolean>;
		let run2!: Promise<boolean>;
		act(() => {
			run1 = handle.catchUpFromSnapshot!({ atTopAtCommit: () => true });
			run2 = handle.catchUpFromSnapshot!({ atTopAtCommit: () => true });
		});
		await act(async () => {
			secondCatchUp.resolve([makeNote('0500', { text: 'new' })]);
			expect(await run2).toBe(true);
		});
		expect(handle.items[0]?.text).toBe('new');
		await act(async () => {
			firstCatchUp.resolve([makeNote('0500', { text: 'old' })]);
			expect(await run1).toBe(false);
		});
		expect(handle.items[0]?.text).toBe('new');
	});
});
