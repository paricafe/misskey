/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import {
	applyNoteUpdatedEvent,
	clearPakkiEntityStore,
	getPakkiNote,
	markPakkiNoteDeleted,
	subscribeNoteEvents,
} from '../src/core/entity-store.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import {
	PakkiNoteProvider,
	clearPakkiThreadConversationCache,
	clearPakkiUrlPreviewCacheForTest,
	getPakkiThreadConversation,
	resetPakkiRenoteTracker,
} from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import {
	PakkiNoteDetailed,
	PakkiNotePage,
} from '../src/pages/note/index.js';
import { pakkiOpenSigninDialog } from '../src/overlays/PakkiAuthDialogs.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiNoteContextValue } from '../src/note/index.js';
import type { PakkiMfmContextValue } from '../src/mfm/index.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiPageMetadataInput,
	PakkiSnapshot,
} from '../src/core/types.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

async function flushAsync(turns = 5): Promise<void> {
	for (let i = 0; i < turns; i += 1) {
		await act(async () => {
			await Promise.resolve();
		});
	}
}

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/notes/n-main',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			id: 'me-1',
			username: 'viewer',
			name: 'Viewer',
			avatarUrl: TINY_IMG,
			followingCount: 5,
			followersCount: 10,
			noteEachClipsLimit: 10,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'PakkiNet',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: true,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		enablePullToRefresh: true,
		enableInfiniteScroll: true,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function makeTestBridge(snapshotOverrides: Partial<PakkiSnapshot> = {}, actionOverrides: Partial<PakkiBridgeActions> = {}) {
	const snapshot = makeSnapshot(snapshotOverrides);
	const snapshotListeners = new Set<() => void>();
	const globalEventListeners = new Map<keyof PakkiGlobalEventMap, Set<(payload: never) => void>>();

	const navigate = vi.fn();
	const setPageMetadata = vi.fn((_meta: PakkiPageMetadataInput | null) => {});
	const openPleaseLogin = vi.fn<NonNullable<PakkiBridgeActions['openPleaseLogin']>>(async () => false);
	const subscribeGlobalEvent = vi.fn(<K extends keyof PakkiGlobalEventMap>(
		event: K,
		listener: (payload: PakkiGlobalEventMap[K]) => void,
	) => {
		let set = globalEventListeners.get(event);
		if (!set) {
			set = new Set();
			globalEventListeners.set(event, set);
		}
		set.add(listener as (payload: never) => void);
		return () => {
			set?.delete(listener as (payload: never) => void);
		};
	});

	const emitGlobalEvent = <K extends keyof PakkiGlobalEventMap>(
		event: K,
		payload: PakkiGlobalEventMap[K],
	) => {
		const set = globalEventListeners.get(event);
		if (!set) return;
		for (const listener of [...set]) {
			(listener as (p: PakkiGlobalEventMap[K]) => void)(payload);
		}
	};

	const actions = {
		navigate,
		goBack: vi.fn(),
		openSignin: vi.fn(async () => {}),
		openPleaseLogin,
		setPageMetadata,
		subscribeGlobalEvent,
		...actionOverrides,
	} as unknown as PakkiBridgeActions;

	const bridge: PakkiBridge = {
		subscribe: (listener) => {
			snapshotListeners.add(listener);
			return () => snapshotListeners.delete(listener);
		},
		getSnapshot: () => snapshot,
		actions,
		dispose: vi.fn(),
	};

	return {
		bridge,
		actions,
		navigate,
		setPageMetadata,
		openPleaseLogin,
		emitGlobalEvent,
	};
}

function withProviders(
	node: React.ReactElement,
	opts: {
		bridge?: PakkiBridge;
		mfmCtx?: PakkiMfmContextValue;
		noteCtx?: PakkiNoteContextValue;
	} = {},
): React.ReactElement {
	return createElement(
		PakkiHostProvider,
		{ bridge: opts.bridge ?? makeTestBridge().bridge },
		createElement(
			PakkiMfmProvider,
			{
				value: {
					localHost: 'example.com',
					localUrl: 'https://example.com',
					...opts.mfmCtx,
				},
			},
			createElement(
				PakkiNoteProvider,
				{
					value: {
						localHost: 'example.com',
						enableUrlPreview: false,
						...opts.noteCtx,
					},
				},
				node,
				createElement(PakkiOverlayHost),
			),
		),
	);
}

function makeUser(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: TINY_IMG,
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		isBot: false,
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	const user = overrides.user ?? makeUser();
	return {
		id: 'n-main',
		createdAt: '2026-04-01T12:00:00.000Z',
		userId: user.id,
		user,
		text: 'Detailed note content',
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 2,
		repliesCount: 1,
		reactionCount: 2,
		reactions: { '👍': 2 },
		reactionEmojis: {},
		emojis: {},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
		...overrides,
	};
}

function makeClip(overrides: Partial<Misskey.entities.Clip> = {}): Misskey.entities.Clip {
	const user = overrides.user ?? makeUser({ id: 'u-clipper', username: 'clipper', name: 'Clipper' });
	return {
		id: 'clip-1',
		createdAt: '2026-03-01T00:00:00.000Z',
		lastClippedAt: '2026-04-01T10:00:00.000Z',
		userId: user.id,
		user,
		name: 'Saved Threads',
		description: 'Best reads',
		isPublic: true,
		favoritedCount: 3,
		isFavorited: false,
		notesCount: 4,
		...overrides,
	};
}

function installRuntimeMock(
	handler: (endpoint: string, params: Record<string, unknown>) => Promise<unknown> | unknown,
) {
	const apiCalls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
	const noteSubs = new Map<string, Set<(type: string, body: unknown) => void>>();

	const runtime: PakkiApiRuntime = {
		request: vi.fn(async (endpoint: string, params: Record<string, unknown> = {}) => {
			apiCalls.push({ endpoint, params });
			return await handler(endpoint, params);
		}) as PakkiApiRuntime['request'],
		requestGet: vi.fn(async () => ({})) as PakkiApiRuntime['requestGet'],
		connectChannel: vi.fn(() => ({
			id: 'ch-mock',
			dispose: vi.fn(),
			on: vi.fn(() => () => {}),
			off: vi.fn(),
			send: vi.fn(),
		})),
		subscribeNote: vi.fn((noteId: string, fn: (type: string, body: unknown) => void) => {
			let set = noteSubs.get(noteId);
			if (!set) {
				set = new Set();
				noteSubs.set(noteId, set);
			}
			set.add(fn);
			return () => {
				set?.delete(fn);
			};
		}),
	};

	setPakkiApiRuntime(runtime);

	const emitNoteEvent = (noteId: string, type: string, body: unknown = {}) => {
		const set = noteSubs.get(noteId);
		if (!set) return;
		for (const fn of [...set]) {
			fn(type, body);
		}
	};

	return {
		apiCalls,
		noteSubs,
		emitNoteEvent,
	};
}

beforeEach(() => {
	setPakkiI18n(createTestPakkiI18n());
	setPakkiMotionEnabledGetter(() => false);
	clearPakkiEntityStore();
	clearPakkiOverlaysForTest();
	clearPakkiUrlPreviewCacheForTest();
	clearPakkiThreadConversationCache();
	resetPakkiRenoteTracker();
});

afterEach(() => {
	vi.useRealTimers();
	resetPakkiApiRuntime();
	for (const root of roots.splice(0)) {
		act(() => {
			root.unmount();
		});
	}
	for (const container of containers.splice(0)) {
		container.remove();
	}
	clearPakkiEntityStore();
	clearPakkiOverlaysForTest();
	clearPakkiUrlPreviewCacheForTest();
	clearPakkiThreadConversationCache();
	resetPakkiRenoteTracker();
	vi.restoreAllMocks();
});

function makeDetailResponse(note: Misskey.entities.Note, overrides: Partial<Misskey.Endpoints['notes/detail']['res']> = {}): Misskey.Endpoints['notes/detail']['res'] {
	return {
		note,
		conversation: [],
		children: [],
		childrenPreviews: {},
		hasChildrenNoteIds: [],
		clips: [],
		state: null,
		...overrides,
	};
}

describe('Pakki Note Detail Page & PakkiNoteDetailed', () => {
	it.each(['before', 'after'])('counts each reaction once when streaming arrives %s the HTTP response', async (order) => {
		const note = makeNote();
		const me = makeUser({ id: 'me' });
		const { apiCalls, emitNoteEvent } = installRuntimeMock(endpoint => endpoint === 'notes/detail' ? makeDetailResponse(note) : []);
		const unsub = subscribeNoteEvents(ev => emitNoteEvent(ev.id, ev.type, ev.body));
		const send = (type: 'reacted' | 'unreacted', reaction: string, userId = me.id) => {
			applyNoteUpdatedEvent({ id: note.id, type, body: { userId, reaction } }, me.id);
		};
		const pending: (() => void)[] = [];
		const el = mount(withProviders(createElement(PakkiNotePage, { noteId: note.id }), {
			noteCtx: {
				currentUser: me,
				showReactionsCount: true,
				onToggleReaction: (_id, reaction, old) => {
					const echo = () => {
						if (old) send('unreacted', old);
						if (reaction !== old) send('reacted', reaction);
					};
					if (order === 'before') echo();
					else pending.push(echo);
				},
			},
		}));
		await flushAsync();
		const check = (counts: Record<string, number>, mine: string | null) => {
			const total = Object.values(counts).reduce((n, value) => n + value, 0);
			expect(getPakkiNote(note.id)).toMatchObject({ reactionCount: total, myReaction: mine });
			expect(getPakkiNote(note.id)?.reactions).toEqual(counts);
			expect(el.querySelector('[data-pakki-react-button]')?.textContent).toBe(String(total));
			expect([...el.querySelectorAll('[data-pakki-reactions] button')].map(b => b.textContent)).toEqual(Object.values(counts).map(String));
		};
		const click = async (index: number, counts: Record<string, number>, mine: string | null) => {
			await act(async () => el.querySelectorAll<HTMLButtonElement>('[data-pakki-reactions] button')[index]!.click());
			check(counts, mine);
			act(() => { pending.shift()?.(); });
			check(counts, mine);
		};
		try {
			await click(0, { '👍': 3 }, '👍');
			act(() => {
				send('reacted', '🔥', 'other');
				send('reacted', '🔥', 'other');
			});
			check({ '👍': 3, '🔥': 1 }, '👍');
			await click(1, { '👍': 2, '🔥': 2 }, '🔥');
			await click(1, { '👍': 2, '🔥': 1 }, null);
			await act(async () => el.querySelector<HTMLButtonElement>('[data-pakki-note-tab="reactions"]')!.click());
			await act(async () => el.querySelector<HTMLButtonElement>('[data-pakki-reaction-filter="🔥"]')!.click());
			const lastFilter = () => apiCalls.filter(c => c.endpoint === 'notes/reactions').at(-1)?.params.type;
			expect(lastFilter()).toBe('🔥');
			act(() => {
				send('unreacted', '🔥', 'other');
				send('unreacted', '🔥', 'other');
			});
			await flushAsync();
			check({ '👍': 2 }, null);
			expect(lastFilter()).toBeUndefined();
			expect(el.querySelector('[data-pakki-reaction-filter="🔥"]')).toBeNull();
		} finally {
			unsub();
		}
	});

	it.each(['🔥', ':cat:'])('offers a reaction for %s in the note text', async (emoji) => {
		const note = makeNote({ text: 'Look ' + emoji });
		const { apiCalls } = installRuntimeMock(() => []);
		const el = mount(withProviders(createElement(PakkiNoteDetailed, { note }), {
			noteCtx: { currentUser: makeUser({ id: 'reader' }) },
			mfmCtx: { emojiStyle: 'twemoji', hasLocalEmoji: () => true, getLocalCustomEmojiUrl: () => '/cat.png' },
		}));
		await flushAsync();
		await act(async () => el.querySelector<HTMLElement>('[data-pakki-note-body] img')!.click());
		const action = Array.from(window.document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Add reaction');
		expect(action).toBeDefined();
		await act(async () => action!.click());
		await flushAsync();
		expect(apiCalls.filter(call => call.endpoint === 'notes/reactions/create')).toEqual([
			{ endpoint: 'notes/reactions/create', params: { noteId: note.id, reaction: emoji } },
		]);
	});

	it('keeps copy available without offering restricted custom emoji as reactions', async () => {
		const note = makeNote({ text: 'Look :cat:' });
		installRuntimeMock(() => []);
		const isLocalEmojiAvailable = vi.fn(() => false);
		const el = mount(withProviders(createElement(PakkiNoteDetailed, { note }), {
			noteCtx: { currentUser: makeUser({ id: 'reader' }), isLocalEmojiAvailable },
			mfmCtx: { hasLocalEmoji: () => true, getLocalCustomEmojiUrl: () => '/cat.png' },
		}));
		await flushAsync();
		await act(async () => el.querySelector<HTMLElement>('[data-pakki-note-body] img')!.click());
		expect(isLocalEmojiAvailable).toHaveBeenCalledWith('cat', note);
		expect(window.document.body.textContent).toContain('Copy');
		expect(window.document.body.textContent).not.toContain('Add reaction');
	});

	it('hydrates synchronously from getServerContextNote, fetches details cleanly, renders chronological ancestors, clips, remote caution, and metadata', async () => {
		const rootAncestor = makeNote({ id: 'n-root', text: 'Root ancestor note' });
		const parentAncestor = makeNote({ id: 'n-parent', replyId: 'n-root', reply: rootAncestor, text: 'Parent reply note' });
		const remoteUser = makeUser({ id: 'u-remote', username: 'bob', name: 'Bob', host: 'remote.example' });
		const ctxNote = makeNote({
			id: 'n-ctx',
			userId: remoteUser.id,
			user: remoteUser,
			url: 'https://remote.example/notes/n-ctx',
			text: 'Synchronously hydrated detailed note',
			replyId: 'n-parent',
			reply: parentAncestor,
			clippedCount: 1,
		});
		const refreshedNote = makeNote({
			...ctxNote,
			text: 'Refreshed detailed note content',
		});
		const clip = makeClip({ id: 'clip-a', name: 'Bookmarks' });

		let resolveDetail!: (value: Misskey.Endpoints['notes/detail']['res']) => void;
		const detailPromise = new Promise<Misskey.Endpoints['notes/detail']['res']>((resolve) => {
			resolveDetail = resolve;
		});

		const { apiCalls } = installRuntimeMock(async (endpoint) => {
			if (endpoint === 'notes/detail') return await detailPromise;
			return [];
		});

		const getServerContextNote = vi.fn((id: string) => (id === 'n-ctx' ? ctxNote : null));
		const tb = makeTestBridge({}, { getServerContextNote });

		const el = mount(withProviders(
			createElement(PakkiNotePage, { noteId: 'n-ctx' }),
			{ bridge: tb.bridge },
		));

		expect(getServerContextNote).toHaveBeenCalledWith('n-ctx');
		expect(el.textContent).toContain('Synchronously hydrated detailed note');
		expect(getPakkiNote('n-ctx')?.text).toBe('Synchronously hydrated detailed note');

		await act(async () => {
			resolveDetail(makeDetailResponse(refreshedNote, {
				conversation: [parentAncestor, rootAncestor],
				clips: [clip],
				children: [],
				childrenPreviews: {},
				hasChildrenNoteIds: [],
				state: { isFavorited: false, isMutedThread: false, myRenoteId: null },
			}));
		});
		await flushAsync();

		expect(el.textContent).toContain('Refreshed detailed note content');
		expect(apiCalls.map((c) => c.endpoint)).toEqual(['notes/detail']);

		expect(getPakkiNote('n-root')?.text).toBe('Root ancestor note');
		expect(getPakkiNote('n-parent')?.text).toBe('Parent reply note');

		const threadStack = el.querySelector('[data-pakki-thread-stack="true"]');
		expect(threadStack).not.toBeNull();
		const textOrder = threadStack?.textContent ?? '';
		expect(textOrder.indexOf('Root ancestor note')).toBeGreaterThanOrEqual(0);
		expect(textOrder.indexOf('Parent reply note')).toBeGreaterThan(textOrder.indexOf('Root ancestor note'));
		expect(textOrder.indexOf('Refreshed detailed note content')).toBeGreaterThan(textOrder.indexOf('Parent reply note'));
		expect(el.querySelector('[data-pakki-thread-parent="true"]')?.textContent).toContain('Parent reply note');

		const remoteCaution = el.querySelector('[data-pakki-remote-caution="true"]');
		expect(remoteCaution).not.toBeNull();
		expect(remoteCaution?.querySelector('a')?.getAttribute('href')).toBe('https://remote.example/notes/n-ctx');
		act(() => { remoteCaution!.querySelector('a')!.click(); });
		expect(window.document.querySelector('[data-pakki-external="menu"] a')?.getAttribute('href')).toBe('https://remote.example/notes/n-ctx');

		const clipsSection = el.querySelector('[data-pakki-note-clips-section="true"]');
		expect(clipsSection?.querySelector('[data-pakki-clip-preview="clip-a"]')?.textContent).toContain('Bookmarks');

		const lastMeta = tb.setPageMetadata.mock.calls.at(-1)?.[0];
		expect(lastMeta?.title).toContain('Bob');
		expect(lastMeta?.subtitle).toBeTruthy();
	});

	it('renders notFound for NO_SUCH_NOTE, 404, and b2a9d221-* errors and clears metadata cleanly on unmount', async () => {
		const errorCases = [
			{ id: '24fcbfc6-2e37-42b6-8388-c29b3861a08d', code: 'NO_SUCH_NOTE' },
			{ id: 'b2a9d221-aaaa-bbbb-cccc-000000000001' },
			Object.assign(new Error('HTTP 404'), { status: 404 }),
		];

		for (const apiErr of errorCases) {
			installRuntimeMock(() => {
				throw apiErr;
			});
			const tb = makeTestBridge();
			const el = mount(withProviders(
				createElement(PakkiNotePage, { noteId: 'missing-1' }),
				{ bridge: tb.bridge },
			));
			await flushAsync();
			expect(el.querySelector('[data-pakki-result="notFound"]')).not.toBeNull();
		}

		const unmountedBridge = makeTestBridge();
		installRuntimeMock(() => makeNote({ id: 'n-unmount' }));
		mount(withProviders(createElement(PakkiNotePage, { noteId: 'n-unmount' }), { bridge: unmountedBridge.bridge }));
		await flushAsync();
		for (const root of roots.splice(0)) {
			act(() => { root.unmount(); });
		}
		expect(unmountedBridge.setPageMetadata.mock.calls.at(-1)?.[0]).toBeNull();
	});

	it('triggers openPleaseLogin lookup flow on restricted errors and recovers via Retry button on generic failure', async () => {
		let shouldFail = true;
		const loaded = makeNote({ id: 'n-auth', text: 'Unlocked after login' });
		installRuntimeMock((endpoint) => {
			if (endpoint === 'notes/detail') {
				if (shouldFail) throw Object.assign(new Error('signin required by author'), { id: '3a8d5f24-9c61-4b7e-8d42-6f1a9c3e5b74' });
				return makeDetailResponse(loaded);
			}
			return [];
		});

		const tb1 = makeTestBridge();
		tb1.openPleaseLogin.mockImplementationOnce(async () => {
			shouldFail = false;
			return true;
		});

		const el1 = mount(withProviders(createElement(PakkiNotePage, { noteId: 'n-auth' }), { bridge: tb1.bridge }));
		await flushAsync();

		expect(tb1.openPleaseLogin).toHaveBeenCalledWith(expect.objectContaining({
			path: '/',
			openOnRemote: {
				type: 'lookup',
				url: 'https://example.com/notes/n-auth',
			},
		}));
		expect(el1.textContent).toContain('Unlocked after login');

		let serverError = true;
		installRuntimeMock((endpoint) => {
			if (endpoint === 'notes/detail') {
				if (serverError) throw Object.assign(new Error('signin required by server'), { id: '9e2b7c46-1d83-4f5a-b390-4c6e8a2d9f18' });
				return makeDetailResponse(makeNote({ id: 'n-retry', text: 'Recovered via retry' }));
			}
			return [];
		});

		const tb2 = makeTestBridge();
		tb2.openPleaseLogin.mockResolvedValue(false);
		const el2 = mount(withProviders(createElement(PakkiNotePage, { noteId: 'n-retry' }), { bridge: tb2.bridge }));
		await flushAsync();

		expect(tb2.openPleaseLogin).toHaveBeenCalledTimes(1);
		const errorBox = el2.querySelector('[data-pakki-result="error"]');
		expect(errorBox).not.toBeNull();

		serverError = false;
		const retryBtn = errorBox?.querySelector('button');
		expect(retryBtn).not.toBeNull();
		await act(async () => {
			retryBtn?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		await flushAsync();
		expect(el2.textContent).toContain('Recovered via retry');
	});

	it('aborts openPleaseLogin and cancels delayed signin dialog when navigating back before auth resolves', async () => {
		let capturedSignal: AbortSignal | undefined;
		let resolveLogin!: (val: boolean) => void;
		installRuntimeMock((endpoint) => {
			if (endpoint === 'notes/detail') {
				throw Object.assign(new Error('signin required by author'), { id: '3a8d5f24-9c61-4b7e-8d42-6f1a9c3e5b74' });
			}
			return [];
		});
		const tb = makeTestBridge();
		tb.openPleaseLogin.mockImplementationOnce(async (opts) => {
			capturedSignal = opts?.signal;
			return new Promise<boolean>((resolve) => {
				resolveLogin = resolve;
			});
		});

		mount(withProviders(createElement(PakkiNotePage, { noteId: 'n-back-auth' }), { bridge: tb.bridge }));
		await flushAsync();
		expect(tb.openPleaseLogin).toHaveBeenCalledTimes(1);
		expect(capturedSignal?.aborted).toBe(false);

		const root = roots.pop()!;
		act(() => {
			root.unmount();
		});
		expect(capturedSignal?.aborted).toBe(true);

		resolveLogin(true);
		await flushAsync();

		mount(createElement(PakkiOverlayHost));
		const onCanceled = vi.fn();
		const dialogAbort = new AbortController();
		const dialogPromise = pakkiOpenSigninDialog({
			onCanceled,
			signal: dialogAbort.signal,
		});
		await flushAsync();
		dialogAbort.abort();
		expect(await dialogPromise).toBeNull();
		expect(onCanceled).not.toHaveBeenCalled();

		const preAborted = new AbortController();
		preAborted.abort();
		expect(await pakkiOpenSigninDialog({ onCanceled, signal: preAborted.signal })).toBeNull();
		expect(onCanceled).not.toHaveBeenCalled();
	});

	it('renders detailed chrome, CW toggle, renote header, soft mute, deleted states, and subscribes with forceNoteCapture', async () => {
		const author = makeUser({
			id: 'u-author',
			username: 'carol',
			name: 'Carol',
			isBot: true,
			badgeRoles: [{ name: 'Moderator', iconUrl: TINY_IMG, displayOrder: 1 }],
		});
		const oldTimestamp = '2020-01-01T00:00:00.000Z';
		const quoted = makeNote({ id: 'n-quote', text: 'Quoted note text' });
		const targetNote = makeNote({
			id: 'n-target',
			createdAt: oldTimestamp,
			updatedAt: '2020-01-02T00:00:00.000Z',
			userId: author.id,
			user: author,
			visibility: 'home',
			localOnly: true,
			cw: 'Spoiler alert',
			text: 'Hidden body inside CW',
			renoteId: quoted.id,
			renote: quoted,
			poll: {
				multiple: false,
				expiresAt: null,
				choices: [{ text: 'Option A', votes: 3, isVoted: false }],
			},
			files: [
				{
					id: 'file-1',
					createdAt: oldTimestamp,
					name: 'image.png',
					type: 'image/png',
					md5: 'abc',
					size: 100,
					isSensitive: false,
					blurhash: null,
					properties: { width: 10, height: 10 },
					url: TINY_IMG,
					thumbnailUrl: TINY_IMG,
					comment: null,
					folderId: null,
					folder: null,
					userId: null,
					user: null,
				},
			],
		});
		const renotingUser = makeUser({ id: 'u-renoter', username: 'dave', name: 'Dave' });
		const pureRenote = makeNote({
			id: 'n-rn',
			createdAt: oldTimestamp,
			userId: renotingUser.id,
			user: renotingUser,
			text: null,
			cw: null,
			renoteId: targetNote.id,
			renote: targetNote,
		});

		const { noteSubs, emitNoteEvent } = installRuntimeMock((endpoint) => {
			if (endpoint === 'notes/children') return [];
			return [];
		});

		const tb = makeTestBridge({ realtimeMode: false });
		const el = mount(withProviders(
			createElement(PakkiNoteDetailed, { note: pureRenote }),
			{
				bridge: tb.bridge,
				noteCtx: {
					localHost: 'example.com',
					enableUrlPreview: false,
					showClipButtonInNoteFooter: true,
				},
			},
		));
		await flushAsync();

		// forceNoteCapture subscribes despite old createdAt + realtimeMode=false
		expect(noteSubs.has(targetNote.id)).toBe(true);
		expect(el.textContent).toContain('Dave');
		expect(el.textContent).toContain('Carol');
		expect(el.querySelector('header a[data-pakki-note-time][href="/notes/n-target"]')).not.toBeNull();
		expect(el.querySelector('footer time')).toBeNull();
		const renoteTime = el.querySelector('a[data-pakki-note-time][href="/notes/n-rn"]');
		expect(renoteTime).not.toBeNull();
		expect(renoteTime?.closest('button')).toBeNull();
		expect(el.textContent).toContain('bot');
		expect(el.querySelector('img[alt="Moderator"]')).not.toBeNull();
		expect(el.textContent).toContain('Spoiler alert');
		expect(el.textContent).not.toContain('Hidden body inside CW');

		const cwBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Show more'));
		expect(cwBtn).toBeDefined();
		act(() => {
			cwBtn?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		expect(el.textContent).toContain('Hidden body inside CW');
		expect(el.textContent).toContain('Quoted note text');
		expect(el.textContent).toContain('Option A');

		// Emit stream 'deleted' event on targetNote
		act(() => {
			emitNoteEvent(targetNote.id, 'deleted');
		});
		expect(el.querySelector('[data-pakki-note-deleted="true"]')).not.toBeNull();

		// Deleted renote target (renote === null) renders deleted placeholder cleanly
		const missingRn = makeNote({
			id: 'n-rn-missing',
			text: null,
			renoteId: 'n-gone',
			renote: null,
		});
		const elMissing = mount(withProviders(createElement(PakkiNoteDetailed, { note: missingRn, mock: true })));
		expect(elMissing.querySelector('[data-pakki-note-deleted="true"]')).not.toBeNull();
		expect(elMissing.querySelector('[data-pakki-note-tabs="true"]')).toBeNull();

		// Soft mute via mutedWords renders PakkiNoteMutedView and unmutes on click
		const mutedNote = makeNote({ id: 'n-muted', text: 'Contains secretword inside' });
		const elMuted = mount(withProviders(
			createElement(PakkiNoteDetailed, { note: mutedNote, mock: true }),
			{
				noteCtx: {
					localHost: 'example.com',
					enableUrlPreview: false,
					currentUser: makeUser({ id: 'me-viewer', username: 'viewer', name: 'Viewer' }),
					mutedWords: [['secretword']],
				},
			},
		));
		expect(elMuted.textContent).not.toContain('Contains secretword inside');
		const unmuteTarget = elMuted.querySelector('small')?.parentElement;
		expect(unmuteTarget).not.toBeNull();
		act(() => {
			unmuteTarget?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		expect(elMuted.textContent).toContain('Contains secretword inside');

		// Missing reply parent renders deleted note sub placeholder above detailed note
		const orphanReply = makeNote({ id: 'n-orphan', replyId: 'missing-parent', reply: null, text: 'Orphan reply body' });
		const elOrphan = mount(withProviders(createElement(PakkiNoteDetailed, { note: orphanReply, mock: true })));
		expect(elOrphan.textContent).toContain('Orphan reply body');
		expect(elOrphan.textContent).toContain(createTestPakkiI18n().ts.deletedNote);

		// Global noteDeleted updates PakkiNotePage to deleted state
		const pageNote = makeNote({ id: 'n-page-del', text: 'Soon deleted' });
		installRuntimeMock((endpoint) => (endpoint === 'notes/detail' ? makeDetailResponse(pageNote) : []));
		const pageBridge = makeTestBridge();
		const elPage = mount(withProviders(createElement(PakkiNotePage, { noteId: 'n-page-del' }), { bridge: pageBridge.bridge }));
		await flushAsync();
		expect(elPage.textContent).toContain('Soon deleted');
		act(() => {
			markPakkiNoteDeleted('n-page-del');
			pageBridge.emitGlobalEvent('noteDeleted', 'n-page-del');
		});
		expect(elPage.querySelector('[data-pakki-note-deleted="true"]')).not.toBeNull();
	});

	it('handles replies tab with 1000ms throttled childrenChanged refresh, renotes tab, reactions filtering, clips tab retry, and pluginsReady gate', async () => {
		vi.useFakeTimers();

		const baseNote = makeNote({
			id: 'n-tabs',
			text: 'Tab host note',
			reactions: { '👍': 2, ':blobcat@.:': 1 },
			reactionEmojis: { blobcat: TINY_IMG },
		});
		const reply1 = makeNote({ id: 'reply-1', replyId: baseNote.id, text: 'First reply' });
		const reply2 = makeNote({ id: 'reply-2', replyId: baseNote.id, text: 'Second reply' });
		const reply3 = makeNote({ id: 'reply-3', replyId: baseNote.id, text: 'Third new reply' });
		const renoteNote = makeNote({ id: 'rn-u1', user: makeUser({ id: 'u-rn1', username: 'renoter', name: 'Renoter' }), renoteId: baseNote.id, renote: baseNote, text: null });

		let childrenPhase = 0;
		let clipsShouldFail = true;
		const { apiCalls, emitNoteEvent } = installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/children') {
				if (params.noteId !== baseNote.id) return [];
				if (childrenPhase === 0) return [reply1, reply2];
				return [reply3, reply1];
			}
			if (endpoint === 'notes/renotes') return [renoteNote];
			if (endpoint === 'notes/reactions') {
				if (params.type === ':blobcat@.:') {
					return [{ id: 'rx-2', createdAt: '2026-04-01T12:02:00.000Z', type: ':blobcat@.:', user: makeUser({ id: 'u-rx2', username: 'catfan', name: 'Cat Fan' }) }];
				}
				return [
					{ id: 'rx-1', createdAt: '2026-04-01T12:01:00.000Z', type: '👍', user: makeUser({ id: 'u-rx1', username: 'thumbsfan', name: 'Thumbs Fan' }) },
					{ id: 'rx-2', createdAt: '2026-04-01T12:02:00.000Z', type: ':blobcat@.:', user: makeUser({ id: 'u-rx2', username: 'catfan', name: 'Cat Fan' }) },
				];
			}
			if (endpoint === 'notes/clips') {
				if (clipsShouldFail) throw new Error('clips fail');
				return [makeClip({ id: 'clip-tab-1', name: 'Clip Tab Item' })];
			}
			return [];
		});

		// pluginsReady=false shows loading gate
		const elNotReady = mount(withProviders(createElement(PakkiNoteDetailed, { note: baseNote, pluginsReady: false })));
		expect(elNotReady.textContent).not.toContain('Tab host note');

		const onTabChange = vi.fn();
		const el = mount(withProviders(createElement(PakkiNoteDetailed, {
			note: baseNote,
			pluginsReady: true,
			onTabChange,
		})));
		await flushAsync();

		expect(el.textContent).toContain('First reply');
		expect(el.textContent).toContain('Second reply');

		// Emit childrenChanged (removed reply-2 + added reply-3): removes reply-2 immediately and coalesces refresh at 1000ms
		const childrenCallsBefore = apiCalls.filter((c) => c.endpoint === 'notes/children' && c.params.noteId === baseNote.id).length;
		childrenPhase = 1;
		act(() => {
			emitNoteEvent(baseNote.id, 'childrenChanged', { action: 'removed', childId: 'reply-2' });
			emitNoteEvent(baseNote.id, 'childrenChanged', { action: 'added', childId: 'reply-3' });
		});
		expect(el.textContent).not.toContain('Second reply');

		await act(async () => {
			vi.advanceTimersByTime(900);
		});
		expect(apiCalls.filter((c) => c.endpoint === 'notes/children' && c.params.noteId === baseNote.id).length).toBe(childrenCallsBefore);

		await act(async () => {
			vi.advanceTimersByTime(100);
		});
		await flushAsync();
		expect(apiCalls.filter((c) => c.endpoint === 'notes/children' && c.params.noteId === baseNote.id).length).toBe(childrenCallsBefore + 1);
		expect(el.textContent).toContain('Third new reply');

		// Switch to renotes tab
		const renotesTab = el.querySelector('[data-pakki-note-tab="renotes"]');
		await act(async () => {
			renotesTab?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		await flushAsync();
		expect(onTabChange).toHaveBeenCalledWith('renotes');
		expect(el.querySelector('[data-pakki-note-tab-panel="renotes"]')?.textContent).toContain('Renoter');

		// Switch to reactions tab and filter by :blobcat@.:
		const reactionsTab = el.querySelector('[data-pakki-note-tab="reactions"]');
		await act(async () => {
			reactionsTab?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		await flushAsync();
		expect(el.textContent).toContain('Thumbs Fan');
		expect(el.textContent).toContain('Cat Fan');

		const catFilter = el.querySelector('[data-pakki-reaction-filter=":blobcat@.:"]');
		await act(async () => {
			catFilter?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		await flushAsync();
		const reactionCalls = apiCalls.filter((c) => c.endpoint === 'notes/reactions');
		expect(reactionCalls.at(-1)?.params.type).toBe(':blobcat@.:');
		expect(el.textContent).toContain('Cat Fan');
		expect(el.textContent).not.toContain('Thumbs Fan');

		// Switch to clips tab -> fails -> retry loads Clip Tab Item
		const clipsTab = el.querySelector('[data-pakki-note-tab="clips"]');
		await act(async () => {
			clipsTab?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		await flushAsync();
		const clipsErrorEl = el.querySelector('[data-pakki-note-tab-panel="clips"] [data-pakki-result="error"]');
		expect(clipsErrorEl).not.toBeNull();

		clipsShouldFail = false;
		await act(async () => {
			clipsErrorEl?.querySelector('button')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		await flushAsync();
		expect(el.querySelector('[data-pakki-note-tab-panel="clips"]')?.textContent).toContain('Clip Tab Item');
	});

	it('wires user and channel prev/next paginators and respects initialTab="clips" without duplicating bottom clips block', async () => {
		const channelNote = makeNote({
			id: 'n-chan',
			channelId: 'ch-1',
			channel: { id: 'ch-1', name: 'Random', color: '#000', isSensitive: false, allowRenoteToExternal: true, userId: 'u1' },
			clippedCount: 1,
		});
		const nextUserNote = makeNote({ id: 'n-next-user', text: 'Newer user note' });
		const prevChannelNote = makeNote({ id: 'n-prev-chan', text: 'Older channel note' });
		const clip = makeClip({ id: 'clip-init', name: 'Initial Tab Clip' });

		const { apiCalls } = installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/detail') return makeDetailResponse(channelNote, { clips: [clip] });
			if (endpoint === 'users/notes' && params.sinceId === 'n-chan') return [nextUserNote];
			if (endpoint === 'channels/timeline' && params.untilId === 'n-chan') return [prevChannelNote];
			return [];
		});

		const el = mount(withProviders(createElement(PakkiNotePage, { noteId: 'n-chan', initialTab: 'clips' })));
		await flushAsync();

		// initialTab="clips" selects clips tab and hides the duplicate bottom clips section
		expect(el.querySelector('[data-pakki-note-tab="clips"]')?.getAttribute('aria-selected')).toBe('true');
		expect(el.querySelector('[data-pakki-note-tab-panel="clips"]')?.textContent).toContain('Initial Tab Clip');
		expect(el.querySelector('[data-pakki-note-clips-section="true"]')).toBeNull();

		// Trigger next-user and prev-channel paginators
		await act(async () => {
			el.querySelector('[data-testid="note-load-next-user"]')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
			el.querySelector('[data-testid="note-load-prev-channel"]')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		await flushAsync();

		expect(apiCalls.some((c) => c.endpoint === 'users/notes' && c.params.sinceId === 'n-chan')).toBe(true);
		expect(apiCalls.some((c) => c.endpoint === 'channels/timeline' && c.params.untilId === 'n-chan')).toBe(true);
		expect(el.textContent).toContain('Newer user note');
		expect(el.textContent).toContain('Older channel note');
	});

	it('purges stale poll on authoritative isHidden replacement and preserves in-flight user renote toggle over stale detail state', async () => {
		const { ingestPakkiNotes } = await import('../src/core/entity-store.js');
		const { getPakkiMyRenoted, getPakkiRenoteMutationVersion, seedPakkiServerRenoteState } = await import('../src/note/pakki-note-actions.js');

		ingestPakkiNotes([makeNote({
			id: 'n-poll-hide',
			text: 'Visible poll text',
			poll: { multiple: false, expiresAt: null, choices: [{ text: 'A', votes: 1, isVoted: false }] },
		})]);
		ingestPakkiNotes([makeNote({
			id: 'n-poll-hide',
			text: null,
			cw: null,
			files: [],
			fileIds: [],
			poll: undefined,
			isHidden: true,
		})]);
		expect(getPakkiNote('n-poll-hide')?.poll).toBeUndefined();
		expect(getPakkiNote('n-poll-hide')?.text).toBeNull();
		expect(getPakkiNote('n-poll-hide')?.isHidden).toBe(true);

		const targetId = 'n-rn-race';
		const initialVersion = getPakkiRenoteMutationVersion(targetId);
		const targetNote = makeNote({ id: targetId, text: 'Race target' });
		const { apiCalls } = installRuntimeMock((endpoint) => {
			if (endpoint === 'notes/detail') return makeDetailResponse(targetNote, { state: { isFavorited: false, isMutedThread: false, myRenoteId: null } });
			if (endpoint === 'notes/children') return [];
			return [];
		});
		const el = mount(withProviders(createElement(PakkiNotePage, { noteId: targetId })));
		await flushAsync();
		expect(apiCalls.map(c => c.endpoint)).toEqual(['notes/detail']);
		expect(seedPakkiServerRenoteState(targetId, 'stale-rn', initialVersion - 1)).toBe(false);
		expect(getPakkiMyRenoted(targetId)).toBe(false);
		expect(el.textContent).toContain('Race target');
	});

	it('does not let stale notes/detail overwrite a committed renote toggle, keeps unreact working after shallow child.reply, handles hidden quote-renote and page-2 replies', async () => {
		const { ingestPakkiNotes } = await import('../src/core/entity-store.js');
		const { getPakkiMyRenoted, setPakkiMyRenoteId, setPakkiMyRenoted } = await import('../src/note/pakki-note-actions.js');
		const { resetPakkiNoteReactionOutbox } = await import('../src/core/note-reactions.js');
		resetPakkiNoteReactionOutbox();

		const targetId = 'n-rn-commit-race';
		const cached = makeNote({
			id: targetId,
			text: 'Renote race target',
			myReaction: '👍',
			reactions: { '👍': 1 },
			reactionCount: 1,
			clippedCount: 0,
		});
		ingestPakkiNotes([cached]);

		let resolveDetail!: (res: Misskey.Endpoints['notes/detail']['res']) => void;
		const detailPromise = new Promise<Misskey.Endpoints['notes/detail']['res']>((resolve) => {
			resolveDetail = resolve;
		});
		const { apiCalls } = installRuntimeMock(async (endpoint, params) => {
			if (endpoint === 'notes/detail') return await detailPromise;
			if (endpoint === 'notes/children' && params.noteId === 'reply-31') return [makeNote({ id: 'reply-31-sub', text: 'Page 2 child sub' })];
			return [];
		});

		const el = mount(withProviders(createElement(PakkiNotePage, { noteId: targetId }), {
			noteCtx: { currentUser: makeUser({ id: 'me-1' }) },
		}));
		await flushAsync();

		act(() => {
			setPakkiMyRenoteId(targetId, 'committed-rn-9');
			setPakkiMyRenoted(targetId, true);
		});

		const shallowParentRef = { ...cached } as unknown as Misskey.entities.Note;
		delete (shallowParentRef as Record<string, unknown>).myReaction;
		delete (shallowParentRef as Record<string, unknown>).clippedCount;
		const first30Replies = Array.from({ length: 30 }, (_, idx) => makeNote({
			id: `reply-${String(30 - idx).padStart(2, '0')}`,
			replyId: targetId,
			reply: idx === 0 ? shallowParentRef : undefined,
			text: `Reply ${idx}`,
		}));

		await act(async () => {
			resolveDetail(makeDetailResponse(cached, {
				children: first30Replies,
				childrenPreviews: Object.fromEntries(first30Replies.map((r) => [r.id, []])),
				state: { isFavorited: false, isMutedThread: false, myRenoteId: null },
			}));
		});
		await flushAsync();

		expect(getPakkiMyRenoted(targetId)).toBe(true);
		expect(getPakkiNote(targetId)?.myReaction).toBe('👍');

		const reactBtn = el.querySelector<HTMLButtonElement>('[data-pakki-reactions] button');
		expect(reactBtn).not.toBeNull();
		await act(async () => {
			reactBtn!.click();
		});
		await flushAsync();
		expect(apiCalls.some((c) => c.endpoint === 'notes/reactions/delete' && c.params.noteId === targetId)).toBe(true);

		const hiddenQuote = makeNote({
			id: 'n-hidden-quote-ui',
			text: null,
			cw: null,
			fileIds: [],
			files: [],
			renoteId: 'some-target',
			renote: undefined,
			isHidden: true,
		});
		const elHidden = mount(withProviders(createElement(PakkiNoteDetailed, { note: hiddenQuote, mock: true })));
		expect(elHidden.querySelector('[data-pakki-note-deleted="true"]')).toBeNull();
		expect(elHidden.textContent).not.toContain('Deleted');

		const deletedReply = makeNote({ id: 'reply-del-30', replyId: targetId, text: 'Deleted before detail' });
		markPakkiNoteDeleted(deletedReply.id);
		const raw30WithDeleted = [
			deletedReply,
			...Array.from({ length: 29 }, (_, idx) => makeNote({
				id: `reply-k-${String(29 - idx).padStart(2, '0')}`,
				replyId: targetId,
				text: `Kept reply ${idx}`,
			})),
		];
		const paginationDetail = mount(withProviders(createElement(PakkiNoteDetailed, {
			note: cached,
			contextState: 'ready',
			detailSeed: {
				appearNoteId: targetId,
				children: raw30WithDeleted,
				childrenPreviews: Object.fromEntries(raw30WithDeleted.map((r) => [r.id, []])),
				hasChildrenNoteIds: new Set<string>(),
			},
		})));
		await flushAsync();
		expect(paginationDetail.textContent).not.toContain('Deleted before detail');
		expect(paginationDetail.textContent).toContain('Load more');

		const reply31 = makeNote({ id: 'reply-31', replyId: targetId, text: 'Older reply 31' });
		const olderDetail = mount(withProviders(createElement(PakkiNoteDetailed, {
			note: cached,
			contextState: 'ready',
			detailSeed: {
				appearNoteId: targetId,
				children: [...first30Replies, reply31],
				childrenPreviews: Object.fromEntries(first30Replies.map((r) => [r.id, []])),
				hasChildrenNoteIds: new Set<string>(),
			},
		})));
		await flushAsync();
		expect(olderDetail.textContent).toContain('Page 2 child sub');
	});

	it('batches sub-reply previews for 30 older childless replies in a single request and caches empty previews across tab switches', async () => {
		const rootNote = makeNote({ id: 'n-batch-root', text: 'Batch root note', repliesCount: 60, renoteCount: 1 });
		const page1Replies = Array.from({ length: 30 }, (_, idx) => makeNote({
			id: `p1-r-${String(30 - idx).padStart(2, '0')}`,
			replyId: rootNote.id,
			text: `Page 1 reply ${idx}`,
			repliesCount: 0,
		}));
		const page2Replies = Array.from({ length: 30 }, (_, idx) => makeNote({
			id: `p2-r-${String(30 - idx).padStart(2, '0')}`,
			replyId: rootNote.id,
			text: `Page 2 reply ${idx}`,
			repliesCount: 0,
		}));
		const renoteItem = makeNote({
			id: 'rn-batch-1',
			renoteId: rootNote.id,
			renote: rootNote,
			text: null,
		});

		const batchGate = Promise.withResolvers<{
			childrenPreviews: Record<string, Misskey.entities.Note[]>;
			hasChildrenNoteIds: string[];
		}>();
		let pendingBatchIds: string[] = [];

		const { apiCalls } = installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/detail') {
				return makeDetailResponse(rootNote, {
					children: page1Replies,
					childrenPreviews: Object.fromEntries(page1Replies.map((r) => [r.id, []])),
					hasChildrenNoteIds: [],
				});
			}
			if (endpoint === 'notes/children' && params.noteId === rootNote.id && params.untilId) {
				return page2Replies;
			}
			if (endpoint === 'notes/children-previews') {
				pendingBatchIds = (params.noteIds as string[]) ?? [];
				return batchGate.promise;
			}
			if (endpoint === 'notes/renotes') {
				return [renoteItem];
			}
			return [];
		});

		const el = mount(withProviders(createElement(PakkiNotePage, { noteId: rootNote.id })));
		await flushAsync();

		expect(apiCalls.map((c) => c.endpoint)).toEqual(['notes/detail']);

		const loadMoreBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Load more'));
		expect(loadMoreBtn).toBeDefined();
		await act(async () => {
			loadMoreBtn!.click();
		});
		await flushAsync();

		expect(el.querySelector('[data-pakki-expand-replies]')).toBeNull();
		await act(async () => {
			batchGate.resolve({
				childrenPreviews: Object.fromEntries(pendingBatchIds.map((id) => [id, []])),
				hasChildrenNoteIds: [],
			});
		});
		await flushAsync();

		const afterLoadMore = apiCalls.slice(1);
		expect(afterLoadMore.map((c) => c.endpoint)).toEqual(['notes/children', 'notes/children-previews']);
		expect((afterLoadMore[1]?.params.noteIds as string[])?.length).toBe(30);
		expect(apiCalls.filter((c) => c.endpoint === 'notes/children' && c.params.noteId !== rootNote.id)).toHaveLength(0);

		const callsBeforeSwitch = apiCalls.length;
		await act(async () => {
			el.querySelector<HTMLElement>('[data-pakki-note-tab="renotes"]')?.click();
		});
		await flushAsync();
		await act(async () => {
			el.querySelector<HTMLElement>('[data-pakki-note-tab="replies"]')?.click();
		});
		await flushAsync();

		const switchCalls = apiCalls.slice(callsBeforeSwitch);
		expect(switchCalls.filter((c) => c.endpoint === 'notes/children' || c.endpoint === 'notes/children-previews')).toHaveLength(0);

		const fallbackRoot = makeNote({ id: 'n-fallback-root', text: 'Fallback root' });
		const depth1 = makeNote({ id: 'fb-d1', replyId: fallbackRoot.id, text: 'Fallback depth 1' });
		const depth2 = makeNote({ id: 'fb-d2', replyId: depth1.id, text: 'Fallback depth 2' });
		const depth3 = makeNote({ id: 'fb-d3', replyId: depth2.id, text: 'Fallback depth 3' });
		installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/children-previews') {
				throw Object.assign(new Error('No such endpoint'), { code: 'NO_SUCH_ENDPOINT', httpStatus: 404 });
			}
			if (endpoint === 'notes/children') {
				if (params.noteId === fallbackRoot.id) return [depth1];
				if (params.noteId === depth1.id) return [depth2];
				if (params.noteId === depth2.id) return [depth3];
			}
			return [];
		});
		const fbEl = mount(withProviders(createElement(PakkiNoteDetailed, { note: fallbackRoot })));
		await flushAsync();
		await flushAsync();
		expect(fbEl.textContent).toContain('Fallback depth 1');
		expect(fbEl.textContent).toContain('Fallback depth 2');
		expect(fbEl.textContent).toContain('Fallback depth 3');
	});

	it('does not issue duplicate per-item notes/children requests alongside batch previews when returning via history to a 2-page thread', async () => {
		const { clearPakkiPaginatorHistoryCache } = await import('../src/pages/shared/use-pakki-paginator.js');
		const prevHistoryState = window.history.state;
		clearPakkiPaginatorHistoryCache();

		const rootNote = makeNote({ id: 'n-hist-2p-root', text: 'History 2-page root', repliesCount: 50 });
		const page1Replies = Array.from({ length: 30 }, (_, idx) => makeNote({
			id: `r-${String(50 - idx).padStart(4, '0')}`,
			replyId: rootNote.id,
			text: `Hist page 1 reply ${idx}`,
			repliesCount: 1,
		}));
		const page2Replies = Array.from({ length: 20 }, (_, idx) => makeNote({
			id: `r-${String(20 - idx).padStart(4, '0')}`,
			replyId: rootNote.id,
			text: `Hist page 2 reply ${idx}`,
			repliesCount: 1,
		}));

		const { apiCalls } = installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/detail') {
				return makeDetailResponse(rootNote, {
					children: page1Replies,
					childrenPreviews: Object.fromEntries(page1Replies.map((r) => [r.id, []])),
					hasChildrenNoteIds: [],
				});
			}
			if (endpoint === 'notes/children' && params.noteId === rootNote.id && params.untilId) {
				return page2Replies;
			}
			if (endpoint === 'notes/children-previews') {
				const ids = (params.noteIds as string[]) ?? [];
				return {
					childrenPreviews: Object.fromEntries(ids.map((id) => [id, [makeNote({ id: `${id}-sub`, replyId: id, text: `Sub of ${id}` })]])),
					hasChildrenNoteIds: [],
				};
			}
			return [];
		});

		const detailHistKey = '/notes/n-hist-2p-root#1';
		window.history.replaceState({ pakkiKey: detailHistKey, pakkiNavIdx: 1 }, '');

		try {
			const container = mount(withProviders(createElement(PakkiNotePage, { noteId: rootNote.id })));
			const root = roots.at(-1)!;
			await flushAsync();

			const loadMoreBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Load more'));
			expect(loadMoreBtn).toBeDefined();
			await act(async () => {
				loadMoreBtn!.click();
			});
			await flushAsync();
			expect(container.textContent).toContain('Hist page 2 reply 0');

			act(() => {
				window.dispatchEvent(new window.Event('pakki:before-history-save'));
				window.history.replaceState({ pakkiKey: '/notes/other#2', pakkiNavIdx: 2 }, '');
				root.render(createElement('div', null, 'away'));
			});
			await flushAsync();

			apiCalls.length = 0;
			act(() => {
				window.history.replaceState({ pakkiKey: detailHistKey, pakkiNavIdx: 1 }, '');
				root.render(withProviders(createElement(PakkiNotePage, { noteId: rootNote.id })));
			});
			await flushAsync();
			await flushAsync();

			expect(container.textContent).toContain('Sub of r-0020');
			expect(apiCalls.filter((c) => c.endpoint === 'notes/children')).toHaveLength(0);
			const batchCalls = apiCalls.filter((c) => c.endpoint === 'notes/children-previews');
			expect(batchCalls).toHaveLength(1);
			expect((batchCalls[0]!.params.noteIds as string[]).length).toBe(20);
		} finally {
			clearPakkiPaginatorHistoryCache();
			window.history.replaceState(prevHistoryState, '');
		}

		const fallbackPageGate = Promise.withResolvers<Misskey.entities.Note[]>();
		const root3 = makeNote({ id: 'n-3p-root', text: '3-page root', repliesCount: 70 });
		const p1 = Array.from({ length: 30 }, (_, idx) => makeNote({ id: `t-${String(70 - idx).padStart(4, '0')}`, replyId: root3.id, text: `P1 ${idx}` }));
		const p2 = Array.from({ length: 30 }, (_, idx) => makeNote({ id: `t-${String(40 - idx).padStart(4, '0')}`, replyId: root3.id, text: `P2 ${idx}` }));
		const p3 = Array.from({ length: 10 }, (_, idx) => makeNote({ id: `t-${String(10 - idx).padStart(4, '0')}`, replyId: root3.id, text: `P3 ${idx}` }));
		let batchAttempt = 0;

		const { apiCalls: calls3 } = installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/detail') {
				return makeDetailResponse(root3, {
					children: p1,
					childrenPreviews: Object.fromEntries(p1.map((r) => [r.id, []])),
					hasChildrenNoteIds: [],
				});
			}
			if (endpoint === 'notes/children' && params.noteId === root3.id) {
				if (params.untilId === p1.at(-1)!.id) return p2;
				if (params.untilId === p2.at(-1)!.id) return p3;
				return [];
			}
			if (endpoint === 'notes/children') {
				return fallbackPageGate.promise;
			}
			if (endpoint === 'notes/children-previews') {
				batchAttempt += 1;
				if (batchAttempt === 1) {
					throw Object.assign(new Error('Service Unavailable'), { httpStatus: 503 });
				}
				const ids = (params.noteIds as string[]) ?? [];
				return {
					childrenPreviews: Object.fromEntries(ids.map((id) => [id, []])),
					hasChildrenNoteIds: [],
				};
			}
			return [];
		});

		const el3 = mount(withProviders(createElement(PakkiNotePage, { noteId: root3.id })));
		await flushAsync();

		const moreBtn1 = Array.from(el3.querySelectorAll('button')).find((b) => b.textContent?.includes('Load more'))!;
		await act(async () => {
			moreBtn1.click();
		});
		await flushAsync();
		await flushAsync();

		const moreBtn2 = Array.from(el3.querySelectorAll('button')).find((b) => b.textContent?.includes('Load more'))!;
		await act(async () => {
			moreBtn2.click();
		});
		await flushAsync();

		const batchNoteIdBatches = calls3
			.filter((c) => c.endpoint === 'notes/children-previews')
			.map((c) => c.params.noteIds as string[]);
		expect(batchNoteIdBatches).toHaveLength(2);
		expect(batchNoteIdBatches[0]).toHaveLength(30);
		expect(batchNoteIdBatches[1]).toHaveLength(10);
		const p2Set = new Set(p2.map((r) => r.id));
		expect(batchNoteIdBatches[1]!.some((id) => p2Set.has(id))).toBe(false);

		await act(async () => {
			fallbackPageGate.resolve([]);
		});
		await flushAsync();
	});

	it('expands long ancestor chains upward in steps of 10 with scroll anchoring, clean termination, and cache sync', async () => {
		const chain = Array.from({ length: 25 }, (_, idx) => {
			const num = idx + 1;
			const id = `a-${String(num).padStart(2, '0')}`;
			const replyId = num > 1 ? `a-${String(num - 1).padStart(2, '0')}` : null;
			return makeNote({ id, replyId, text: `Ancestor ${num}` });
		});
		const mainNote = makeNote({
			id: 'n-chain-main',
			replyId: 'a-25',
			reply: chain[24],
			text: 'Main note text',
		});
		const detailConversation = [...chain.slice(5)].reverse();
		const olderConversation = [...chain.slice(0, 5)].reverse();

		const { apiCalls } = installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/detail') {
				return makeDetailResponse(mainNote, { conversation: detailConversation });
			}
			if (endpoint === 'notes/conversation' && params.noteId === 'a-06') {
				return olderConversation;
			}
			return [];
		});

		const scroller = window.document.createElement('div');
		scroller.style.overflowY = 'auto';
		scroller.style.height = '600px';
		Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true });
		scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
		window.document.body.appendChild(scroller);
		containers.push(scroller);
		const root = createRoot(scroller);
		roots.push(root);

		const rowHeight = 120;
		const rectSpy = vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === scroller) return new DOMRect(0, 0, 600, 600);
			if (this.hasAttribute('data-scroll-anchor')) {
				const anchors = Array.from(scroller.querySelectorAll<HTMLElement>('[data-scroll-anchor]'));
				const idx = anchors.indexOf(this);
				if (idx >= 0) {
					return new DOMRect(0, idx * rowHeight - scroller.scrollTop, 600, rowHeight);
				}
			}
			return new DOMRect(0, 0, 600, 40);
		});

		try {
			await act(async () => {
				root.render(withProviders(createElement(PakkiNotePage, { noteId: mainNote.id })));
			});
			await flushAsync();

			const getAncestorNodes = () => Array.from(scroller.querySelectorAll<HTMLElement>('[data-pakki-thread-node="true"]'));
			expect(getAncestorNodes()).toHaveLength(10);
			expect(scroller.textContent).toContain('Ancestor 16');
			expect(scroller.textContent).toContain('Ancestor 25');
			expect(scroller.textContent).not.toContain('Ancestor 15');

			const mainArticle = () => scroller.querySelector<HTMLElement>(`[data-pakki-note-article="${mainNote.id}"]`)!;
			scroller.scrollTop = 720;
			const topBeforeStep1 = mainArticle().getBoundingClientRect().top;

			const loadBtn1 = scroller.querySelector<HTMLButtonElement>('[data-pakki-load-conversation="true"] button')!;
			expect(loadBtn1.textContent).toContain('Load more earlier posts');
			await act(async () => {
				loadBtn1.click();
			});
			await flushAsync();

			expect(apiCalls.filter((c) => c.endpoint === 'notes/conversation')).toHaveLength(0);
			expect(getAncestorNodes()).toHaveLength(20);
			expect(scroller.textContent).toContain('Ancestor 6');
			expect(scroller.textContent).not.toContain('Ancestor 5');
			expect(scroller.scrollTop).toBe(1920);
			expect(mainArticle().getBoundingClientRect().top).toBe(topBeforeStep1);

			const topBeforeStep2 = mainArticle().getBoundingClientRect().top;
			const loadBtn2 = scroller.querySelector<HTMLButtonElement>('[data-pakki-load-conversation="true"] button')!;
			await act(async () => {
				loadBtn2.click();
			});
			await flushAsync();

			const convCalls = apiCalls.filter((c) => c.endpoint === 'notes/conversation');
			expect(convCalls).toHaveLength(1);
			expect(convCalls[0]!.params).toEqual({ noteId: 'a-06', limit: 100 });
			expect(getAncestorNodes()).toHaveLength(25);
			expect(scroller.textContent).toContain('Ancestor 1');
			expect(scroller.scrollTop).toBe(2520);
			expect(mainArticle().getBoundingClientRect().top).toBe(topBeforeStep2);
			expect(scroller.querySelector('[data-pakki-load-conversation="true"]')).toBeNull();

			const cachedAfterPrepend = getPakkiThreadConversation(mainNote.id);
			expect(cachedAfterPrepend?.map((n) => n.id)).toEqual(chain.map((n) => n.id));

			act(() => {
				applyNoteUpdatedEvent({
					id: 'a-02',
					type: 'updated',
					body: {
						cw: null,
						text: 'Edited ancestor 2',
						updatedAt: '2026-04-01T00:00:00.000Z',
					},
				});
			});
			expect(getPakkiThreadConversation(mainNote.id)?.find((n) => n.id === 'a-02')?.text).toBe('Edited ancestor 2');

			act(() => {
				markPakkiNoteDeleted('a-02');
			});
			expect(getPakkiThreadConversation(mainNote.id)).toBeNull();

			clearPakkiEntityStore();
			expect(getPakkiThreadConversation(mainNote.id)).toBeNull();
		} finally {
			rectSpy.mockRestore();
		}
	});

	it('terminates cleanly without looping when a remote parent conversation is deleted or invisible', async () => {
		const chain = Array.from({ length: 10 }, (_, idx) => {
			const num = idx + 1;
			const id = `m-${String(num).padStart(2, '0')}`;
			const replyId = num > 1 ? `m-${String(num - 1).padStart(2, '0')}` : 'missing-parent';
			return makeNote({ id, replyId, text: `Visible ${num}` });
		});
		const mainNote = makeNote({
			id: 'n-missing-parent-main',
			replyId: 'm-10',
			reply: chain[9],
			text: 'Child note',
		});

		const { apiCalls } = installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/detail') {
				return makeDetailResponse(mainNote, { conversation: [...chain].reverse() });
			}
			if (endpoint === 'notes/conversation' && params.noteId === 'm-01') {
				return [];
			}
			return [];
		});

		const el = mount(withProviders(createElement(PakkiNotePage, { noteId: mainNote.id })));
		await flushAsync();

		const loadBtn = el.querySelector<HTMLButtonElement>('[data-pakki-load-conversation="true"] button')!;
		expect(loadBtn).not.toBeNull();
		await act(async () => {
			loadBtn.click();
		});
		await flushAsync();

		const convCalls = apiCalls.filter((c) => c.endpoint === 'notes/conversation');
		expect(convCalls).toHaveLength(1);
		expect(convCalls[0]!.params).toEqual({ noteId: 'm-01', limit: 100 });
		expect(el.querySelector('[data-pakki-load-conversation="true"]')).toBeNull();
		expect(el.querySelectorAll('[data-pakki-thread-node="true"]')).toHaveLength(10);
	});

	it('does not pollute or evict the 64-entry conversation cache when opening root notes with empty conversation', async () => {
		const anc = makeNote({ id: 'keep-anc-1', replyId: null, text: 'Keep ancestor' });
		const replyMain = makeNote({ id: 'keep-main', replyId: 'keep-anc-1', reply: anc, text: 'Keep main' });
		const rootNotes = Array.from({ length: 70 }, (_, idx) => makeNote({
			id: `root-empty-${idx}`,
			replyId: null,
			text: `Root ${idx}`,
		}));
		const byId = new Map<string, Misskey.entities.Note>([
			[replyMain.id, replyMain],
			...rootNotes.map((n) => [n.id, n] as const),
		]);

		installRuntimeMock((endpoint, params) => {
			if (endpoint === 'notes/detail') {
				const note = byId.get(String(params.noteId))!;
				return makeDetailResponse(note, {
					conversation: note.id === replyMain.id ? [anc] : [],
				});
			}
			return [];
		});

		const el = mount(withProviders(createElement(PakkiNotePage, { noteId: replyMain.id })));
		const root = roots.at(-1)!;
		await flushAsync();
		expect(getPakkiThreadConversation(replyMain.id)?.map((n) => n.id)).toEqual([anc.id]);

		for (const rootNote of rootNotes) {
			await act(async () => {
				root.render(withProviders(createElement(PakkiNotePage, { noteId: rootNote.id })));
			});
			await flushAsync(2);
		}

		expect(el.textContent).toContain('Root 69');
		expect(getPakkiThreadConversation('root-empty-69')).toBeNull();
		expect(getPakkiThreadConversation(replyMain.id)?.map((n) => n.id)).toEqual([anc.id]);
	});
});
