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
import {
	TIMELINE_SNAPSHOT_STORE_NAME,
	captureTimelineSnapshotScope,
	closeTimelineSnapshotDbForTest,
	flushPendingTimelineSnapshots,
	readTimelineSnapshot,
	scheduleTimelineSnapshotSave,
	writeTimelineSnapshot,
} from '@@/js/timeline-snapshot-cache.js';
import {
	applyNoteUpdatedEvent,
	clearPakkiEntityStore,
	getPakkiNote,
	getPakkiRawServerNote,
	ingestPakkiNotes,
	invalidatePakkiTimelineCache,
} from '../src/core/entity-store.js';
import {
	clearMfmParseCacheForTest,
	collectPakkiMfmAstEntriesForNotes,
	parseMfmCached,
	seedPakkiMfmParseCache,
} from '../src/mfm/mfm-context.js';
import { usePakkiPaginator } from '../src/pages/shared/use-pakki-paginator.js';
import type { PakkiPaginatorHandle } from '../src/pages/shared/use-pakki-paginator.js';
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
			await new Promise((resolve) => setTimeout(resolve, 20));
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
});
