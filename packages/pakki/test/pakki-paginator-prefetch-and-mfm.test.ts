/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

const parseCounter = vi.hoisted(() => ({ count: 0 }));

vi.mock('mfm-js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('mfm-js')>();
	return {
		...actual,
		parse: (text: string) => {
			parseCounter.count += 1;
			return actual.parse(text);
		},
	};
});

import {
	clearMfmAstCachesForTest,
	parseMfmCached as parseSharedMfmCached,
	warmMfmCached,
} from '@@/js/mfm-renderer.js';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import {
	clearPakkiEntityStore,
	getPakkiNote,
	ingestPakkiNotes,
	markPakkiNoteDeleted,
	patchPakkiNote,
} from '../src/core/entity-store.js';
import {
	clearMfmParseCacheForTest,
	parseMfmCached as parsePakkiMfmCached,
	warmPakkiMfmCached,
} from '../src/mfm/mfm-context.js';
import { usePakkiPaginator } from '../src/pages/shared/use-pakki-paginator.js';
import type { PakkiApiRequestOptions, PakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiPaginatorHandle, PakkiPaginatorWarmupAdapter } from '../src/pages/shared/use-pakki-paginator.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type RecordedCall = {
	endpoint: string;
	params: Record<string, unknown>;
	signal: AbortSignal | undefined;
	options: PakkiApiRequestOptions | undefined;
	resolve: (data: unknown) => void;
};

function makeNote(num: number, text = `note ${num}`): Misskey.entities.Note {
	const id = String(num).padStart(5, '0');
	return {
		id,
		createdAt: new Date(1_700_000_000_000 + num * 1000).toISOString(),
		text,
		cw: null,
		userId: 'u1',
		user: {
			id: 'u1',
			username: 'alice',
			name: 'Alice',
			host: null,
			avatarUrl: '',
			avatarBlurhash: null,
			avatarDecorations: [],
			isBot: false,
			isCat: false,
			emojis: {},
			onlineStatus: 'online',
			badgeRoles: [],
		},
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactions: {},
		reactionCount: 0,
		reactionEmojis: {},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
	};
}

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mountPaginator(
	endpoint: string,
	warmup: PakkiPaginatorWarmupAdapter,
	params: Record<string, unknown> = {},
): { getHandle: () => PakkiPaginatorHandle<Misskey.entities.Note>; unmount: () => void } {
	let current!: PakkiPaginatorHandle<Misskey.entities.Note>;

	function Harness() {
		current = usePakkiPaginator<Misskey.entities.Note>({
			endpoint,
			params,
			warmup,
			historyCache: false,
		});
		return null;
	}

	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(createElement(Harness));
	});
	roots.push(root);
	containers.push(el);
	return {
		getHandle: () => current,
		unmount: () => {
			act(() => root.unmount());
			el.remove();
		},
	};
}

describe('Pakki paginator speculative older-page prefetch', () => {
	let calls: RecordedCall[];

	beforeEach(() => {
		calls = [];
		clearPakkiEntityStore();
		setPakkiApiRuntime({
			request: <T = unknown>(endpoint: string, params?: Record<string, unknown>, signal?: AbortSignal, _token?: string | null, options?: PakkiApiRequestOptions) => new Promise<T>((resolve) => {
				calls.push({
					endpoint,
					params: params ?? {},
					signal,
					options,
					resolve: (data) => resolve(data as T),
				});
			}),
			requestGet: async () => [],
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		} as PakkiApiRuntime);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			try {
				act(() => root.unmount());
			} catch {
			}
		}
		for (const el of containers.splice(0)) {
			el.remove();
		}
		resetPakkiApiRuntime();
		vi.restoreAllMocks();
	});

	it('enforces allowlist, defers entity ingestion until commit, filters deleted notes, and joins in-flight prefetch', async () => {
		const cpuTasks: Array<() => void> = [];
		const warmup: PakkiPaginatorWarmupAdapter = {
			enqueue: (spec) => {
				void spec.run(new AbortController().signal);
			},
			cancelGroup: () => {},
			enqueueChunkedCpu: (spec) => {
				cpuTasks.push(() => {
					for (const item of spec.items) spec.processItem(item);
				});
			},
		};

		const notif = mountPaginator('i/notifications', warmup);
		await act(async () => {
			calls[0]!.resolve([makeNote(100), makeNote(99)]);
		});
		expect(notif.getHandle().canSpeculativePrefetchOlder?.()).toBe(false);
		notif.unmount();

		const antenna = mountPaginator('antennas/notes', warmup, { antennaId: 'a1' });
		await act(async () => {
			calls[1]!.resolve([makeNote(100), makeNote(99)]);
		});
		expect(antenna.getHandle().canSpeculativePrefetchOlder?.()).toBe(false);
		antenna.unmount();

		const tl = mountPaginator('notes/timeline', warmup);
		await act(async () => {
			calls[2]!.resolve([makeNote(100), makeNote(99)]);
		});
		expect(tl.getHandle().canSpeculativePrefetchOlder?.()).toBe(true);

		act(() => {
			tl.getHandle().prefetchOlder?.();
		});
		expect(calls).toHaveLength(4);
		expect(calls[3]!.options).toMatchObject({
			silent: true,
			priority: 'low',
			deferIngest: true,
		});

		await act(async () => {
			calls[3]!.resolve([makeNote(98, 'keep me'), makeNote(97, 'delete me')]);
		});
		expect(getPakkiNote('00098')).toBeUndefined();
		expect(getPakkiNote('00097')).toBeUndefined();
		expect(cpuTasks).toHaveLength(1);

		markPakkiNoteDeleted('00097');
		await act(async () => {
			await tl.getHandle().fetchOlder();
		});
		expect(calls).toHaveLength(4);
		expect(getPakkiNote('00098')?.id).toBe('00098');
		expect(getPakkiNote('00097')).toBeUndefined();
		expect(tl.getHandle().items.map((n) => n.id)).toEqual(['00100', '00099', '00098']);
		expect(tl.getHandle().items.map((n) => n.id)).not.toContain('00097');

		act(() => {
			tl.getHandle().prefetchOlder?.();
		});
		expect(calls).toHaveLength(5);
		let olderPromise!: Promise<void>;
		act(() => {
			olderPromise = tl.getHandle().fetchOlder();
		});
		expect(calls).toHaveLength(5);
		await act(async () => {
			calls[4]!.resolve([makeNote(96)]);
			await olderPromise;
		});
		expect(tl.getHandle().items.map((n) => n.id)).toContain('00096');

		act(() => {
			tl.getHandle().prefetchOlder?.();
		});
		const unmountPrefetch = calls[5]!;
		tl.unmount();
		expect(unmountPrefetch.signal?.aborted).toBe(true);
	});

	it('discards prefetched batch when a note inside it mutates before consumption and supports allowSpeculativePrefetch with custom fetcher', async () => {
		const warmup: PakkiPaginatorWarmupAdapter = {
			enqueue: (spec) => {
				void spec.run(new AbortController().signal);
			},
			cancelGroup: () => {},
		};
		let current!: PakkiPaginatorHandle<Misskey.entities.Note>;

		function Harness() {
			current = usePakkiPaginator<Misskey.entities.Note>({
				endpoint: 'users/notes',
				params: { userId: 'u1' },
				warmup,
				fetcher: async (ep, params, signal) => new Promise((resolve) => {
					calls.push({
						endpoint: ep,
						params,
						signal,
						options: undefined,
						resolve: (data) => resolve(data as Misskey.entities.Note[]),
					});
				}),
				allowSpeculativePrefetch: true,
				historyCache: false,
			});
			return null;
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		const root = createRoot(el);
		act(() => {
			root.render(createElement(Harness));
		});
		roots.push(root);
		containers.push(el);

		const originalNote = { ...makeNote(90, 'original'), myReaction: '👍', reactions: { '👍': 1 }, reactionCount: 1 };
		const quoteNote = { ...makeNote(91, 'quote'), renoteId: originalNote.id, renote: originalNote };
		const renoteWrapper = { ...makeNote(92, ''), renoteId: quoteNote.id, renote: quoteNote };
		ingestPakkiNotes([renoteWrapper]);
		await act(async () => {
			calls[0]!.resolve([makeNote(100)]);
		});
		expect(current.canSpeculativePrefetchOlder?.()).toBe(true);

		act(() => {
			current.prefetchOlder?.();
		});
		expect(calls).toHaveLength(2);
		await act(async () => {
			calls[1]!.resolve([renoteWrapper]);
		});

		patchPakkiNote('00090', { myReaction: null, reactions: {}, reactionCount: 0 });
		let olderPromise!: Promise<void>;
		act(() => {
			olderPromise = current.fetchOlder();
		});
		expect(calls).toHaveLength(3);
		await act(async () => {
			calls[2]!.resolve([{ ...renoteWrapper, renote: { ...quoteNote, renote: { ...originalNote, myReaction: null, reactions: {}, reactionCount: 0 } } }]);
			await olderPromise;
		});
		expect(getPakkiNote('00090')?.myReaction).toBeNull();
		expect(getPakkiNote('00090')?.reactionCount).toBe(0);
	});
});

describe('Bounded speculative MFM probation caches', () => {
	afterEach(() => {
		clearMfmAstCachesForTest();
		clearMfmParseCacheForTest();
		vi.restoreAllMocks();
	});

	it('caps shared speculative cache at 512, skips >8192 chars, preserves 2048 foreground entries, and promotes hits', () => {
		clearMfmAstCachesForTest();
		parseCounter.count = 0;

		for (let i = 0; i < 2048; i++) {
			parseSharedMfmCached(`fg-${i}`);
		}
		parseCounter.count = 0;

		warmMfmCached('x'.repeat(8193));
		expect(parseCounter.count).toBe(0);

		for (let i = 0; i < 1000; i++) {
			warmMfmCached(`spec-${i}`);
		}
		expect(parseCounter.count).toBe(1000);

		parseCounter.count = 0;
		parseSharedMfmCached('fg-0');
		expect(parseCounter.count).toBe(0);

		parseSharedMfmCached('spec-999');
		expect(parseCounter.count).toBe(0);

		parseSharedMfmCached('spec-0');
		expect(parseCounter.count).toBe(1);
	});

	it('caps Pakki speculative cache at 100, skips >8192 chars, preserves 400 foreground entries, and promotes hits', () => {
		clearMfmParseCacheForTest();
		parseCounter.count = 0;

		for (let i = 0; i < 400; i++) {
			parsePakkiMfmCached(`pfg-${i}`);
		}
		parseCounter.count = 0;

		warmPakkiMfmCached('y'.repeat(8193));
		expect(parseCounter.count).toBe(0);

		for (let i = 0; i < 300; i++) {
			warmPakkiMfmCached(`pspec-${i}`);
		}
		expect(parseCounter.count).toBe(300);

		parseCounter.count = 0;
		parsePakkiMfmCached('pfg-0');
		expect(parseCounter.count).toBe(0);

		parsePakkiMfmCached('pspec-299');
		expect(parseCounter.count).toBe(0);

		parsePakkiMfmCached('pspec-0');
		expect(parseCounter.count).toBe(1);
	});
});
