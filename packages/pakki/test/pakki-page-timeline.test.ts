/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import {
	clearPakkiEntityStore, getPakkiNote, invalidatePakkiTimelineCache, isPakkiNoteDeleted, markPakkiNoteDeleted, setPakkiChannelMuted,
	subscribePakkiNote, subscribePakkiUser,
} from '../src/core/entity-store.js';
import { createPakkiApiRuntime, pakkiApi } from '../src/runtime/api.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { matchPakkiReactRoute, parsePakkiRouteContext } from '../src/core/route-registry.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import * as notes from '../src/note/PakkiNoteBody.js';
import * as threads from '../src/note/PakkiThreadCard.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import { registerPakkiBatch3Routes } from '../src/pages/core-routes.js';
import { bindShellScrollElement, getCurrentFullPath, goBack, initRouter, navigateTo, subscribeRoute } from '../src/runtime/router.js';
import {
	PakkiTimelinePage,
	isPakkiTimelineHiddenDirectMessage,
	matchesPakkiNotePostedForFeed,
	passesPakkiTimelineStreamFilter,
	resolvePakkiTimelineFeed,
} from '../src/pages/timeline/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiSnapshot,
	PakkiTimelineSrc,
} from '../src/core/types.js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement, parent: HTMLElement = window.document.body): HTMLDivElement {
	const el = window.document.createElement('div');
	parent.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

function makeUserLite(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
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
		...overrides,
	};
}

function makeDriveFile(overrides: Partial<Misskey.entities.DriveFile> = {}): Misskey.entities.DriveFile {
	return {
		id: 'file-1',
		createdAt: '2026-03-15T10:00:00.000Z',
		name: 'photo.png',
		type: 'image/png',
		md5: 'abc',
		size: 1024,
		isSensitive: false,
		blurhash: null,
		properties: { width: 100, height: 100 },
		url: TINY_IMG,
		thumbnailUrl: TINY_IMG,
		comment: null,
		folderId: null,
		folder: null,
		userId: null,
		user: null,
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'n1',
		createdAt: '2026-03-15T10:00:00.000Z',
		text: 'Timeline note',
		userId: 'u1',
		user: makeUserLite(),
		visibility: 'public',
		reactionAcceptance: null,
		reactionEmojis: {},
		reactions: {},
		reactionCount: 0,
		renoteCount: 0,
		repliesCount: 0,
		...overrides,
	};
}

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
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
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'PakkiNet',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		ltlAvailable: true,
		gtlAvailable: true,
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [
			{ key: 'home', label: 'Home', icon: 'ti ti-home' },
			{ key: 'local', label: 'Local', icon: 'ti ti-planet' },
			{ key: 'global', label: 'Global', icon: 'ti ti-whirl' },
		],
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
		realtimeMode: true,
		enablePullToRefresh: false,
		enableInfiniteScroll: false,
		enableHorizontalSwipe: true,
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

function makeTestBridge(
	snapshotOverrides: Partial<PakkiSnapshot> = {},
	actionOverrides: Partial<PakkiBridgeActions> = {},
) {
	let snapshot = makeSnapshot(snapshotOverrides);
	const snapshotListeners = new Set<() => void>();
	const globalEventListeners = new Map<keyof PakkiGlobalEventMap, Set<(payload: never) => void>>();

	const setTimelineSrc = vi.fn((src: PakkiTimelineSrc) => {
		snapshot = { ...snapshot, timelineSrc: src };
		for (const listener of [...snapshotListeners]) listener();
	});

	const setPageMetadata = vi.fn();
	const playSfx = vi.fn();
	const navigate = vi.fn();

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
		payload?: PakkiGlobalEventMap[K],
	) => {
		const set = globalEventListeners.get(event);
		if (!set) return;
		for (const listener of [...set]) {
			(listener as (p: PakkiGlobalEventMap[K] | undefined) => void)(payload);
		}
	};

	const actions = {
		navigate,
		goBack: vi.fn(),
		setTimelineSrc,
		setPageMetadata,
		playSfx,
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
		setTimelineSrc,
		setPageMetadata,
		playSfx,
		emitGlobalEvent,
		emitSnapshot: (next: Partial<PakkiSnapshot>) => {
			snapshot = { ...snapshot, ...next };
			for (const listener of [...snapshotListeners]) listener();
		},
	};
}

function makeChannelRegistry() {
	const connections: Array<{
		channel: string;
		params: Record<string, unknown> | undefined;
		emit: (event: string, payload: unknown) => void;
		connection: PakkiChannelConnection;
	}> = [];

	const connectChannel = vi.fn((channel: string, params?: Record<string, unknown>) => {
		const handlers = new Map<string, Set<(payload: unknown) => void>>();
		const connection: PakkiChannelConnection = {
			on: vi.fn((event, cb) => {
				let set = handlers.get(event);
				if (!set) {
					set = new Set();
					handlers.set(event, set);
				}
				set.add(cb);
			}),
			off: vi.fn((event, cb) => {
				handlers.get(event)?.delete(cb);
			}),
			send: vi.fn(),
			dispose: vi.fn(() => {
				handlers.clear();
			}),
		};
		const emit = (event: string, payload: unknown) => {
			for (const fn of [...(handlers.get(event) ?? [])]) {
				fn(payload);
			}
		};
		connections.push({ channel, params, emit, connection });
		return connection;
	});

	return {
		connectChannel,
		connections,
		latest: () => connections[connections.length - 1],
	};
}

function withProviders(node: React.ReactElement, bridge: PakkiBridge): React.ReactElement {
	return createElement(
		PakkiHostProvider,
		{ bridge },
		createElement(
			PakkiMfmProvider,
			{ value: { localHost: 'example.com', localUrl: 'https://example.com' } },
			createElement(
				PakkiNoteProvider,
				{ value: { localHost: 'example.com', enableUrlPreview: false, currentUser: makeUserLite({ id: 'me-1', username: 'viewer' }) } },
				node,
				createElement(PakkiOverlayHost),
			),
		),
	);
}

async function flushMicrotasks(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

function mountTimelineRoutes(request: PakkiApiRuntime['request'], snapshotOverrides?: Partial<PakkiSnapshot>) {
	const channels = makeChannelRegistry();
	setPakkiApiRuntime({
		request, requestGet: vi.fn(),
		connectChannel: channels.connectChannel, subscribeNote: () => () => {},
	});
	const disposeRoutes = registerPakkiBatch3Routes();
	const { bridge, emitSnapshot } = makeTestBridge(snapshotOverrides);
	const host = window.document.createElement('div');
	window.document.body.append(host);
	const root = createRoot(host);
	const { state } = window.history;
	const url = window.location.href;
	return {
		host,
		channels,
		show: async (fullPath: string, pakkiKey: string) => {
			await act(async () => {
				window.history.replaceState({ pakkiKey }, '', fullPath);
				emitSnapshot({ fullPath, isTimelineRoute: fullPath === '/' });
				const match = matchPakkiReactRoute(fullPath);
				if (!match) throw new Error('Unexpected route ' + fullPath);
				root.render(withProviders(match.entry.render(match.params, match.context) as React.ReactElement, bridge));
			});
		},
		dispose: () => {
			act(() => root.unmount());
			host.remove();
			disposeRoutes();
			window.history.replaceState(state, '', url);
		},
	};
}

describe('PakkiTimelinePage feed resolution & filters', () => {
	it('resolves endpoints, channels, availability fallbacks, and mutual exclusion on local/social', () => {
		const baseFilter = { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false };

		const home = resolvePakkiTimelineFeed({
			rawSrc: 'home',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			rawFilter: baseFilter,
		});
		expect(home.endpoint).toBe('notes/timeline');
		expect(home.channel).toBe('homeTimeline');
		expect(home.apiParams).toEqual({ withRenotes: true, excludeDirectMessages: true });

		const localMutual = resolvePakkiTimelineFeed({
			rawSrc: 'local',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			rawFilter: { ...baseFilter, onlyFiles: true },
			localSocialPreferred: 'onlyFiles',
		});
		expect(localMutual.endpoint).toBe('notes/local-timeline');
		expect(localMutual.channel).toBe('localTimeline');
		expect(localMutual.apiParams).toEqual({ withRenotes: true, withReplies: false, withFiles: true });

		const social = resolvePakkiTimelineFeed({
			rawSrc: 'hybrid',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			rawFilter: baseFilter,
		});
		expect(social.kind).toBe('social');
		expect(social.endpoint).toBe('notes/hybrid-timeline');
		expect(social.channel).toBe('hybridTimeline');

		const localFallback = resolvePakkiTimelineFeed({
			rawSrc: 'local',
			signedIn: false,
			ltlAvailable: false,
			gtlAvailable: true,
			rawFilter: baseFilter,
		});
		expect(localFallback.kind).toBe('global');
		expect(localFallback.endpoint).toBe('notes/global-timeline');
		expect(localFallback.fallbackApplied).toBe(true);

		const globalFallback = resolvePakkiTimelineFeed({
			rawSrc: 'global',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: false,
			rawFilter: baseFilter,
		});
		expect(globalFallback.kind).toBe('home');
		expect(globalFallback.fallbackApplied).toBe(true);

		const listFeed = resolvePakkiTimelineFeed({
			rawSrc: 'list:l1',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			rawFilter: { ...baseFilter, withRenotes: false, onlyFiles: true },
		});
		expect(listFeed.endpoint).toBe('notes/user-list-timeline');
		expect(listFeed.channel).toBe('userList');
		expect(listFeed.apiParams).toEqual({ listId: 'l1', withRenotes: false, withFiles: true, excludeDirectMessages: true });
		expect(listFeed.channelParams).toEqual({ listId: 'l1', withRenotes: false, withFiles: true });

		const antennaMissing = resolvePakkiTimelineFeed({
			rawSrc: 'antenna:',
			signedIn: true,
			ltlAvailable: true,
			gtlAvailable: true,
			rawFilter: baseFilter,
		});
		expect(antennaMissing.kind).toBe('home');
		expect(antennaMissing.fallbackApplied).toBe(true);

		const channelFeed = resolvePakkiTimelineFeed({
			rawSrc: 'channel:ch1',
			signedIn: false,
			ltlAvailable: false,
			gtlAvailable: false,
			rawFilter: baseFilter,
		});
		expect(channelFeed.endpoint).toBe('channels/timeline');
		expect(channelFeed.channel).toBe('channel');
		expect(channelFeed.apiParams).toEqual({ channelId: 'ch1' });
	});

	it('hides DM specified notes while preserving self-memo specified notes and enforces stream filters', () => {
		const dmNote = makeNote({ id: 'dm-1', userId: 'u2', visibility: 'specified', visibleUserIds: ['me-1'] });
		const channelSpecified = makeNote({ id: 'ch-spec-1', userId: 'u2', visibility: 'specified', visibleUserIds: ['me-1'], channelId: 'ch1' });
		const selfMemo = makeNote({ id: 'memo-1', userId: 'me-1', visibility: 'specified', visibleUserIds: [] });
		expect(isPakkiTimelineHiddenDirectMessage(dmNote, 'home', 'me-1', true)).toBe(true);
		expect(isPakkiTimelineHiddenDirectMessage(channelSpecified, 'home', 'me-1', true)).toBe(false);
		expect(isPakkiTimelineHiddenDirectMessage(selfMemo, 'home', 'me-1', true)).toBe(false);
		expect(isPakkiTimelineHiddenDirectMessage(selfMemo, 'local', '', false)).toBe(true);

		const pureRenote = makeNote({
			id: 'rn-1',
			text: null,
			renoteId: 'orig-1',
			renote: makeNote({ id: 'orig-1', text: 'Original' }),
		});
		const quoteNote = makeNote({
			id: 'qt-1',
			text: 'Quote text',
			renoteId: 'orig-1',
			renote: makeNote({ id: 'orig-1', text: 'Original' }),
		});
		const fileNote = makeNote({ id: 'f-1', files: [makeDriveFile()] });
		const thirdPartyReply = makeNote({
			id: 'rep-1',
			userId: 'u2',
			replyId: 'p-1',
			reply: makeNote({ id: 'p-1', userId: 'u3' }),
		});
		const selfReply = makeNote({
			id: 'rep-self',
			userId: 'u2',
			replyId: 'p-2',
			reply: makeNote({ id: 'p-2', userId: 'u2' }),
		});

		expect(passesPakkiTimelineStreamFilter(pureRenote, 'home', 'me-1', { withRenotes: false, withReplies: true, withSensitive: true, onlyFiles: false })).toBe(false);
		expect(passesPakkiTimelineStreamFilter(quoteNote, 'home', 'me-1', { withRenotes: false, withReplies: true, withSensitive: true, onlyFiles: false })).toBe(true);
		expect(passesPakkiTimelineStreamFilter(quoteNote, 'home', 'me-1', { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: true })).toBe(false);
		expect(passesPakkiTimelineStreamFilter(fileNote, 'home', 'me-1', { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: true })).toBe(true);
		expect(passesPakkiTimelineStreamFilter(thirdPartyReply, 'local', 'me-1', { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false })).toBe(false);
		expect(passesPakkiTimelineStreamFilter(selfReply, 'local', 'me-1', { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false })).toBe(true);
	});
});

describe('PakkiTimelinePage component behavior', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		window.document.title = 'Initial';
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) el.remove();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		resetPakkiApiRuntime();
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it.each([
		{ kind: 'header' }, { kind: 'nested' }, { kind: 'reduced' },
		{ kind: 'rotated', newTop: 436 },
		{ kind: 'rotated-reduced', newTop: 330 },
		{ kind: 'rotated-visible', newTop: 100 },
	])('restores a second-page post before the network responds on $kind back', async ({ kind, newTop }) => {
		const motion = !kind.endsWith('reduced');
		const rotated = newTop != null;
		const initialScroll = rotated ? 3510 : 3000;
		let rowTop = rotated ? 510 : 280;
		const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(rotated ? 390 : 480);
		const height = vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(rotated ? 844 : 600);
		setPakkiMotionEnabledGetter(() => motion);
		const channels = makeChannelRegistry();
		const oldest = makeNote({ id: 'n15', text: 'Beyond the initial page' });
		const waiting = Promise.withResolvers<Misskey.entities.Note[]>();
		const request = vi.fn(async (ep: string, params: Record<string, unknown>) => {
			if (ep === 'notes/detail') {
				const target = params.noteId === oldest.id ? oldest : makeNote({ id: 'other' });
				return { note: target, conversation: [], children: [], childrenPreviews: {}, hasChildrenNoteIds: [], clips: [], state: null };
			}
			if (ep !== 'notes/timeline') return [];
			if (params.sinceId) return waiting.promise;
			if (params.untilId) return [oldest];
			return Array.from({ length: 15 }, (_, i) => makeNote({ id: 'n' + (30 - i) }));
		});
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'], requestGet: vi.fn(),
			connectChannel: channels.connectChannel, subscribeNote: () => () => {},
		});
		const host = window.document.createElement('div');
		host.dataset.pakkiShell = 'true';
		host.style.overflowY = 'auto';
		window.document.body.append(host);
		containers.push(host);
		Object.defineProperties(host, { clientHeight: { get: () => window.innerHeight }, scrollHeight: { value: 4500 } });
		const originalRect = window.HTMLElement.prototype.getBoundingClientRect;
		vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === host) return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
			if (this.dataset.pakkiTopbar) return new DOMRect(0, 0, window.innerWidth, 52);
			if (this.dataset.pakkiMobileDock) return new DOMRect(8, window.innerHeight - 64, window.innerWidth - 16, 56);
			if (this.hasAttribute('data-virtual-list')) return new DOMRect(0, 100 - host.scrollTop, 480, 3600);
			if (this.hasAttribute('data-pakki-note-article')) return new DOMRect(0, 80, 480, 240);
			if (this.dataset.pakkiProfileNote === 'n15') return new DOMRect(0, initialScroll + rowTop - host.scrollTop, 480, 200);
			return originalRect.call(this);
		});
		const moves: { el: HTMLElement; frames: Keyframe[] }[] = [];
		vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames) {
			moves.push({ el: this, frames: frames as Keyframe[] });
			return Object.assign(new EventTarget(), { cancel: vi.fn() }) as unknown as Animation;
		});
		const frame = () => act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
		const disposeRoutes = registerPakkiBatch3Routes();
		initRouter();
		navigateTo('/', { mode: 'replace' });
		const entry = window.history.state;
		const { bridge, emitSnapshot } = makeTestBridge({ animation: motion, viewport: kind === 'header' ? 'mobile' : 'desktop' }, { navigate: navigateTo, goBack });
		const root = createRoot(host);
		const render = () => {
			const fullPath = getCurrentFullPath();
			emitSnapshot({ fullPath, isTimelineRoute: fullPath === '/' });
			const match = matchPakkiReactRoute(fullPath);
			if (!match) throw new Error('Unexpected route ' + fullPath);
			root.render(createElement('div', { 'data-pakki-stage': 'true' },
				createElement('header', { 'data-pakki-topbar': 'true' }),
				withProviders(match.entry.render(match.params, match.context) as React.ReactElement, bridge),
				createElement('nav', { 'data-pakki-mobile-dock': 'true' }),
			));
		};
		bindShellScrollElement(host);
		const unsubscribe = subscribeRoute(render);
		try {
			await act(async () => render());
			await act(async () => host.querySelector<HTMLButtonElement>('[data-pakki-infinite-sentinel] button')?.click());
			host.scrollTop = initialScroll;
			host.dispatchEvent(new Event('scroll'));
			await frame();
			const selector = '[data-virtual-item="n15"] header a[href="/notes/n15"]';
			expect(host.querySelector(selector)).not.toBeNull();
			await act(async () => host.querySelector<HTMLAnchorElement>(selector)?.click());
			expect(host.querySelector('[data-pakki-note-article="n15"]')).not.toBeNull();
			expect(host.querySelector('[data-pakki-timeline-page]')).toBeNull();
			expect(channels.connections[0].connection.dispose).toHaveBeenCalledOnce();
			if (rotated) {
				rowTop = newTop;
				width.mockReturnValue(844);
				height.mockReturnValue(390);
				window.dispatchEvent(new Event('resize'));
			}
			if (kind === 'nested') {
				const detail = window.history.state;
				await act(async () => navigateTo('/notes/other'));
				expect(host.querySelector('[data-pakki-note-article="other"]')).not.toBeNull();
				await act(async () => {
					window.history.replaceState(detail, '', '/notes/n15');
					window.dispatchEvent(new window.PopStateEvent('popstate', { state: detail }));
				});
				expect(host.querySelector('[data-pakki-note-article="n15"]')).not.toBeNull();
			}
			moves.length = 0;
			const pop = () => {
				window.history.replaceState(entry, '', '/');
				window.dispatchEvent(new window.PopStateEvent('popstate', { state: entry }));
			};
			if (kind === 'header' || rotated) {
				const back = vi.spyOn(window.history, 'back').mockImplementation(pop);
				await act(async () => host.querySelector('.ti-arrow-left')?.closest('button')?.click());
				expect(back).toHaveBeenCalledOnce();
			} else {
				await act(async () => pop());
			}
			await frame();
			const landedTop = rotated && newTop >= 326 ? 88 : rowTop;
			const restoredScroll = initialScroll + rowTop - landedTop;
			expect(host.scrollTop).toBe(restoredScroll);
			expect(host.querySelector(selector)).not.toBeNull();
			expect(request.mock.calls.filter(([ep, p]) => ep === 'notes/timeline' && !p.sinceId && !p.untilId)).toHaveLength(1);
			expect(request.mock.calls.some(([ep, p]) => ep === 'notes/timeline' && p.sinceId === 'n30')).toBe(true);
			const returned = moves.find(m => m.el.closest('[data-virtual-item="n15"]'));
			if (motion) expect(returned?.frames[0].translate).toBe(`0px ${80 - landedTop}px`);
			else expect(returned).toBeUndefined();
			window.dispatchEvent(new Event('touchstart'));
			expect(host.querySelector('[data-pakki-note-moving]')).toBeNull();
			await act(async () => waiting.resolve([makeNote({ id: 'n31' })]));
			expect(host.querySelector('[data-pakki-timeline-queue]')).not.toBeNull();
			expect(host.scrollTop).toBe(restoredScroll);
		} finally {
			window.dispatchEvent(new Event('pointerdown'));
			unsubscribe();
			bindShellScrollElement(null);
			act(() => root.unmount());
			waiting.resolve([]);
			disposeRoutes();
		}
	});

	it.each([0, 150])('previews a cached feed and replaces it in one request on a fresh home visit after %i new posts', async (count) => {
		const old = makeNote({ id: '099', text: 'Previous text' });
		const arrivals = Array.from({ length: count }, (_, i) => makeNote({ id: String(100 + i), text: 'New post ' + i }));
		const fresh = Promise.withResolvers<Misskey.entities.Note[]>();
		const pages: Record<string, unknown>[] = [];
		const { host, show, dispose } = mountTimelineRoutes((async (ep: string, params: Record<string, unknown>) => {
			if (ep !== 'notes/timeline') return [];
			pages.push(params);
			if (pages.length === 1) return [old, makeNote({ id: '098', text: 'Removed post' })];
			if (params.sinceId) return arrivals.filter(note => note.id > String(params.sinceId)).slice(0, Number(params.limit));
			return fresh.promise;
		}) as PakkiApiRuntime['request']);
		try {
			await show('/', 'home');
			await show('/my/notifications', 'notifications');
			await show('/', 'new-home');
			expect(host.textContent).toContain(old.text);
			expect(host.querySelector('[data-pakki-infinite-sentinel]')).toBeNull();
			expect(pages).toHaveLength(2);
			expect(pages[1]).toEqual(pages[0]);
			expect(pages[1]).not.toHaveProperty('sinceId');
			await act(async () => fresh.resolve(count
				? arrivals.slice(-15).reverse()
				: [{ ...old, text: 'Edited text' }]));
			expect(host.textContent).toContain(count ? 'New post 149' : 'Edited text');
			expect(host.textContent).not.toContain(old.text);
			expect(host.textContent).not.toContain('Removed post');
			expect(pages).toHaveLength(2);
		} finally {
			dispose();
		}
	});

	it('filters deleted posts from both the reading position and the pending queue before catching up', async () => {
		const historyPages: Record<string, unknown>[] = [];
		const { host, show, dispose, channels } = mountTimelineRoutes((async (ep: string, params: Record<string, unknown>) => {
			if (ep !== 'notes/timeline') return [];
			historyPages.push(params);
			return params.sinceId ? [] : [makeNote({ id: 'n2', text: 'Old post' }), makeNote({ id: 'n1', text: 'Kept post' })];
		}) as PakkiApiRuntime['request']);
		try {
			await show('/', 'home');
			vi.spyOn(window, 'scrollY', 'get').mockReturnValue(200);
			act(() => channels.latest()?.emit('note', makeNote({ id: 'n3', text: 'Queued post' })));
			expect(host.querySelector('[data-pakki-timeline-queue]')).not.toBeNull();
			await show('/my/notifications', 'notifications');
			markPakkiNoteDeleted('n2');
			markPakkiNoteDeleted('n3');
			await show('/', 'home');
			expect(host.textContent).toContain('Kept post');
			expect(host.textContent).not.toContain('Old post');
			expect(host.querySelector('[data-pakki-timeline-queue]')).toBeNull();
			expect(historyPages[1]?.sinceId).toBe('n1');
		} finally {
			dispose();
		}
	});

	it.each(['home', 'detail'])('discards mounted and saved feeds after a successful mute on %s', async (location) => {
		const old = makeNote({ text: 'Muted account' });
		const fresh = Promise.withResolvers<Misskey.entities.Note[]>();
		const pages: Record<string, unknown>[] = [];
		let muted = false;
		const { host, show, dispose } = mountTimelineRoutes((async (ep: string, params: Record<string, unknown>) => {
			if (ep === 'notes/detail') {
				return { note: old, conversation: [], children: [], childrenPreviews: {}, hasChildrenNoteIds: [], clips: [], state: null };
			}
			if (ep !== 'notes/timeline') return [];
			pages.push(params);
			return muted ? fresh.promise : [old];
		}) as PakkiApiRuntime['request']);
		try {
			await show('/', 'home');
			expect(host.textContent).toContain(old.text);
			if (location === 'detail') await show('/notes/n1', 'detail');
			vi.spyOn(window, 'fetch').mockResolvedValueOnce(new Response(null, { status: 204 }));
			muted = true;
			await act(async () => { await pakkiApi('mute/create', { userId: old.userId }); });
			if (location === 'home') {
				expect(host.textContent).not.toContain(old.text);
				await show('/my/notifications', 'notifications');
			}
			await show('/', location === 'detail' ? 'home' : 'new-home');
			expect(host.textContent).not.toContain(old.text);
			expect(pages.at(-1)).toEqual(pages[0]);
			await act(async () => fresh.resolve([makeNote({ id: 'n2', userId: 'other', text: 'Visible post' })]));
			expect(host.textContent).toContain('Visible post');
			expect(host.textContent).not.toContain(old.text);
		} finally {
			dispose();
		}
	});

	it('keeps deleted notes and pure renotes out of a late HTTP page without discarding quote text', async () => {
		const stale = makeNote({ id: 'gone', text: 'Deleted before arrival' });
		const quote = makeNote({ id: 'quote', text: 'Keep the comment', renoteId: stale.id, renote: stale });
		const ordinary = makeNote({ id: 'regular', userId: 'u-regular', user: makeUserLite({ id: 'u-regular' }) });
		const response = Promise.withResolvers<Response>();
		vi.spyOn(window, 'fetch').mockImplementation(async input => String(input).endsWith('/notes/timeline')
			? response.promise
			: new Response('[]'));
		setPakkiApiRuntime({
			...createPakkiApiRuntime(),
			connectChannel: makeChannelRegistry().connectChannel,
			subscribeNote: () => () => {},
		});
		const onNote = vi.fn();
		const onQuote = vi.fn();
		const onUser = vi.fn();
		const offNote = subscribePakkiNote(ordinary.id, onNote);
		const offQuote = subscribePakkiNote(quote.id, onQuote);
		const offUser = subscribePakkiUser(ordinary.userId, onUser);
		try {
			const { bridge } = makeTestBridge();
			const el = mount(withProviders(createElement(PakkiTimelinePage), bridge));
			await flushMicrotasks();
			markPakkiNoteDeleted(stale.id);
			response.resolve(new Response(JSON.stringify([
				stale, { ...quote, id: 'pure', text: null }, quote, ordinary,
			])));
			await flushMicrotasks();
			expect(isPakkiNoteDeleted(stale.id)).toBe(true);
			expect(getPakkiNote(stale.id)).toBeUndefined();
			expect(getPakkiNote(quote.id)?.renote).toBeNull();
			expect(el.querySelector('[data-virtual-item="pure"]')).toBeNull();
			expect(el.textContent).not.toContain(stale.text);
			expect(el.textContent).toContain(quote.text);
			expect(onNote).toHaveBeenCalledTimes(1);
			expect(onQuote).toHaveBeenCalledTimes(1);
			expect(onUser).toHaveBeenCalledTimes(1);
		} finally {
			offNote();
			offQuote();
			offUser();
		}
	});

	it('warms independent tabs, restores their offsets and catches missed notes without remounting the first page', async () => {
		const channels = makeChannelRegistry();
		const request = vi.fn(async (ep: string, params: Record<string, unknown>) => {
			if (params.sinceId) return ep === 'notes/timeline' ? [makeNote({ id: 'z-missed', text: 'While away' })] : [];
			return [makeNote({ id: ep.split('/')[1], text: ep })];
		});
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});
		const host = window.document.createElement('div');
		host.style.overflowY = 'auto';
		window.document.body.appendChild(host);
		containers.push(host);
		const { bridge, emitSnapshot, emitGlobalEvent } = makeTestBridge();
		const el = mount(withProviders(createElement(PakkiTimelinePage), bridge), host);
		await flushMicrotasks();
		const initial = () => request.mock.calls.filter(([, params]) => !params.sinceId).map(([ep]) => ep);
		expect(initial()).toEqual(['notes/timeline', 'notes/local-timeline', 'notes/global-timeline']);
		expect(channels.connections).toHaveLength(1);
		expect(el.querySelectorAll('article')).toHaveLength(1);
		expect(el.querySelector('[data-pakki-timeline-pane="global"]')?.hasAttribute('inert')).toBe(true);
		const scrollTo = (top: number) => act(() => {
			host.scrollTop = top;
			host.dispatchEvent(new window.Event('scroll'));
		});
		scrollTo(528);
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		expect(host.scrollTop).toBe(0);
		expect(channels.connections[0]?.connection.dispose).toHaveBeenCalledOnce();
		expect(el.textContent).toContain('notes/local-timeline');
		expect(el.textContent).not.toContain('notes/timeline');
		act(() => {
			markPakkiNoteDeleted('global-timeline');
			emitGlobalEvent('noteDeleted', 'global-timeline');
		});
		scrollTo(126);
		act(() => emitSnapshot({ timelineSrc: 'home' }));
		await flushMicrotasks();
		expect(host.scrollTop).toBe(528);
		expect(request).toHaveBeenCalledWith('notes/timeline', expect.objectContaining({ sinceId: 'timeline' }), expect.any(AbortSignal));
		expect(el.textContent).not.toContain('While away');
		scrollTo(0);
		expect(el.textContent).toContain('While away');
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		expect(host.scrollTop).toBe(126);
		expect(initial()).toHaveLength(3);
		act(() => emitSnapshot({ timelineSrc: 'global' }));
		await flushMicrotasks();
		expect(el.querySelectorAll('article')).toHaveLength(0);
	});

	it('keeps the visible feed while a slow destination loads and ignores a late response after a newer selection', async () => {
		const channels = makeChannelRegistry();
		const local = Promise.withResolvers<Misskey.entities.Note[]>();
		const request = vi.fn(async (ep: string, params: Record<string, unknown>) => {
			if (params.sinceId) return [];
			if (ep === 'notes/local-timeline') return local.promise;
			return [makeNote({ id: ep.split('/')[1], text: ep })];
		});
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});
		const { bridge, emitSnapshot } = makeTestBridge();
		const el = mount(withProviders(createElement(PakkiTimelinePage), bridge));
		await flushMicrotasks();
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		expect(el.querySelector('[data-pakki-timeline-deck="home"][aria-busy="true"]')).not.toBeNull();
		expect(el.textContent).toContain('notes/timeline');
		expect(el.querySelector('[data-pakki-system-icon="waiting"]')).toBeNull();
		act(() => emitSnapshot({ timelineSrc: 'global' }));
		await flushMicrotasks();
		local.resolve([makeNote({ id: 'late', text: 'Late local' })]);
		await flushMicrotasks();
		expect(el.querySelector('[data-pakki-timeline-deck="global"]')).not.toBeNull();
		expect(el.textContent).toContain('notes/global-timeline');
		expect(el.textContent).not.toContain('Late local');
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		expect(el.textContent).toContain('Late local');
		expect(request.mock.calls.filter(([ep, params]) => ep === 'notes/local-timeline' && !params.sinceId)).toHaveLength(1);
	});

	it('slides both timelines together, cancels a reversal into the drawer and removes offscreen rows after settling', async () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const channels = makeChannelRegistry();
		const request = vi.fn(async (ep: string) => [makeNote({ id: ep.split('/')[1], text: ep })]);
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});
		const { bridge, setTimelineSrc } = makeTestBridge({ animation: true, viewport: 'mobile' });
		const el = mount(withProviders(createElement(PakkiTimelinePage), bridge));
		await flushMicrotasks();
		const deck = el.querySelector<HTMLElement>('[data-pakki-timeline-deck]')!;
		const swiper = deck.parentElement!;
		Object.defineProperty(swiper, 'clientWidth', { value: 390 });
		const drag = (type: string, x: number) => {
			const ev = new window.Event(type, { bubbles: true });
			const touches = [{ screenX: x, screenY: 200, clientX: x }];
			Object.assign(ev, { touches: type === 'touchend' ? [] : touches, changedTouches: touches });
			act(() => { swiper.dispatchEvent(ev); });
		};
		const drawer = vi.fn();
		window.addEventListener('pakki:drawer-drag', drawer);
		try {
			drag('touchstart', 150);
			drag('touchmove', 270);
			drag('touchmove', 110);
			expect(drawer.mock.calls.at(-1)?.[0].detail).toEqual({ phase: 'end', canceled: true, deltaX: 0, velocityX: 0 });
			act(() => vi.advanceTimersByTime(160));
			drag('touchend', 110);
			expect(setTimelineSrc).not.toHaveBeenCalled();
			expect(deck.style.getPropertyValue('--pan-x')).toBe('');
			drag('touchstart', 280);
			drag('touchmove', 105);
			expect(deck.style.getPropertyValue('--pan-x')).toBe('-167px');
			expect(el.querySelectorAll('article')).toHaveLength(2);
			expect(el.querySelector('[data-pakki-timeline-pane="local"]')?.hasAttribute('inert')).toBe(true);
			drag('touchend', 105);
			await flushMicrotasks();
			expect(setTimelineSrc).toHaveBeenCalledWith('local');
			expect(deck.dataset.pakkiTimelineDeck).toBe('local');
			act(() => vi.advanceTimersByTime(450));
			expect(el.querySelectorAll('article')).toHaveLength(1);
			expect(el.textContent).toContain('notes/local-timeline');
			expect(el.textContent).not.toContain('notes/timeline');
		} finally {
			window.removeEventListener('pakki:drawer-drag', drawer);
		}
	});

	it('takes over a moving timeline without skipping the second flick or losing the trailing pane on reversal', async () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const channels = makeChannelRegistry();
		setPakkiApiRuntime({
			request: vi.fn(async (ep: string, params: Record<string, unknown>) => params.sinceId ? [] : [makeNote({ id: ep, text: ep })]) as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});
		const { bridge, setTimelineSrc } = makeTestBridge({ animation: true, viewport: 'mobile' });
		const el = mount(withProviders(createElement(PakkiTimelinePage), bridge));
		await flushMicrotasks();
		const deck = el.querySelector<HTMLElement>('[data-pakki-timeline-deck]')!;
		const swiper = deck.parentElement!;
		Object.defineProperty(swiper, 'clientWidth', { value: 390 });
		const visible = () => Array.from(deck.querySelectorAll<HTMLElement>('[data-visible="true"][data-pakki-timeline-pane]'), pane => pane.dataset.pakkiTimelinePane);
		const drag = (type: string, x: number) => {
			const ev = new window.Event(type, { bubbles: true });
			const touches = [{ screenX: x, screenY: 200, clientX: x }];
			Object.assign(ev, { touches: type === 'touchend' ? [] : touches, changedTouches: touches });
			act(() => { swiper.dispatchEvent(ev); });
		};
		const start = (offset: number, x: number, travel: number) => {
			const pane = deck.querySelector<HTMLElement>('[data-current="true"]')!;
			pane.getBoundingClientRect = () => new window.DOMRect(offset, 0, 390, 800);
			drag('touchstart', 230);
			drag('touchmove', x);
			expect(deck.style.getPropertyValue('--pan-x')).toBe(`${offset + travel}px`);
		};
		start(0, 192, -30);
		drag('touchend', 192);
		await flushMicrotasks();
		expect(deck.dataset.pakkiTimelineDeck).toBe('local');
		start(96, 192, -30);
		expect(visible()).toEqual(['home', 'local', 'global']);
		drag('touchend', 192);
		await flushMicrotasks();
		expect(deck.dataset.pakkiTimelineDeck).toBe('global');
		expect(deck.querySelector<HTMLElement>('[data-pakki-timeline-pane="home"]')?.style.getPropertyValue('--slot')).toBe('-2');
		start(412, 264, 26);
		expect(visible()).toEqual(['home', 'local', 'global']);
		drag('touchend', 264);
		await flushMicrotasks();
		expect(setTimelineSrc.mock.calls.map(args => args[0])).toEqual(['local', 'global', 'local']);
		act(() => vi.advanceTimersByTime(450));
		expect(visible()).toEqual(['local']);
		expect(deck.style.getPropertyValue('--pan-motion')).toBe('');
	});

	it('keeps just one adjacent pane during rapid taps, reverses the pair and settles on the final selection', async () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const channels = makeChannelRegistry();
		setPakkiApiRuntime({
			request: vi.fn(async (ep: string, params: Record<string, unknown>) => params.sinceId ? [] : [makeNote({ id: ep, text: ep })]) as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});
		const { bridge, emitSnapshot } = makeTestBridge({ animation: true });
		const el = mount(withProviders(createElement(PakkiTimelinePage), bridge));
		await flushMicrotasks();
		const visible = () => Array.from(el.querySelectorAll<HTMLElement>('[data-pakki-timeline-pane][data-visible="true"]'), pane => pane.dataset.pakkiTimelinePane);
		const current = () => el.querySelector<HTMLElement>('[data-pakki-timeline-deck]')?.dataset.pakkiTimelineDeck;
		act(() => emitSnapshot({ timelineSrc: 'global' }));
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		expect(visible()).toEqual(['home', 'global']);
		act(() => emitSnapshot({ timelineSrc: 'home' }));
		expect(current()).toBe('home');
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		expect(visible()).toEqual(['home', 'global']);
		act(() => vi.advanceTimersByTime(400));
		expect(current()).toBe('local');
		expect(visible()).toEqual(['home', 'local']);
		act(() => vi.advanceTimersByTime(400));
		expect(visible()).toEqual(['local']);
		await flushMicrotasks();
	});

	it('fetches feed, streams real-time notes, queues when scrolled down, and releases on click or scroll-to-top', async () => {
		const channels = makeChannelRegistry();
		const requestMock = vi.fn(async () => [
			makeNote({ id: 'n-initial', text: 'Initial home note' }),
			makeNote({ id: 'n-dm-hidden', userId: 'u2', visibility: 'specified', visibleUserIds: ['me-1'], text: 'Secret DM' }),
		]);

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		const scrollHost = window.document.createElement('div');
		scrollHost.style.overflowY = 'auto';
		window.document.body.appendChild(scrollHost);
		containers.push(scrollHost);
		const scrollSpy = vi.spyOn(scrollHost, 'scroll').mockImplementation(() => {});

		const { bridge, playSfx, setPageMetadata } = makeTestBridge({ timelineSrc: 'home' });
		const container = mount(withProviders(createElement(PakkiTimelinePage), bridge), scrollHost);
		await flushMicrotasks();

		expect(requestMock).toHaveBeenCalledWith(
			'notes/timeline',
			expect.objectContaining({ withRenotes: true, limit: 15 }),
			expect.any(AbortSignal),
		);
		expect(channels.latest()?.channel).toBe('homeTimeline');
		expect(setPageMetadata).toHaveBeenCalledWith({ title: 'Timeline', icon: 'ti ti-home' });
		expect(container.textContent).toContain('Initial home note');
		expect(container.textContent).not.toContain('Secret DM');

		// At top -> streamed note prepends immediately
		act(() => {
			channels.latest()?.emit('note', makeNote({ id: 'n-live-top', text: 'Live at top' }));
		});
		expect(container.textContent).toContain('Live at top');
		expect(playSfx).toHaveBeenCalledWith('note');

		// DM streamed note is ignored
		act(() => {
			channels.latest()?.emit('note', makeNote({ id: 'n-live-dm', userId: 'u2', visibility: 'specified', visibleUserIds: ['me-1'], text: 'Stream DM' }));
		});
		expect(container.textContent).not.toContain('Stream DM');

		// Scrolled down -> streamed note goes to queue pill
		scrollHost.scrollTop = 260;
		act(() => {
			channels.latest()?.emit('note', makeNote({ id: 'n-queued-1', text: 'Queued note 1' }));
			channels.latest()?.emit('note', makeNote({ id: 'n-queued-2', text: 'Queued note 2' }));
		});
		const queuePill = container.querySelector<HTMLButtonElement>('[data-pakki-timeline-queue="true"] button');
		expect(queuePill?.textContent).toContain('New notes (2)');
		expect(container.textContent).not.toContain('Queued note 1');

		// Leave the current rows intact until the scroll actually reaches the top.
		act(() => { queuePill?.click(); });
		expect(container.textContent).not.toContain('Queued note 1');
		act(() => {
			scrollHost.scrollTop = 0;
			scrollHost.dispatchEvent(new window.Event('scroll'));
		});
		expect(container.querySelector('[data-pakki-timeline-queue="true"]')).toBeNull();
		expect(container.textContent).toContain('Queued note 1');
		expect(container.textContent).toContain('Queued note 2');
		expect(scrollSpy).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });

		// Scroll back to top auto-releases queued notes
		scrollHost.scrollTop = 180;
		act(() => {
			channels.latest()?.emit('note', makeNote({ id: 'n-queued-3', text: 'Auto released note' }));
		});
		expect(container.querySelector('[data-pakki-timeline-queue="true"]')).not.toBeNull();

		scrollHost.scrollTop = 0;
		act(() => {
			scrollHost.dispatchEvent(new window.Event('scroll'));
		});
		expect(container.querySelector('[data-pakki-timeline-queue="true"]')).toBeNull();
		expect(container.textContent).toContain('Auto released note');
	});

	async function mountPostingTimeline() {
		const channels = makeChannelRegistry();
		setPakkiApiRuntime({
			request: vi.fn(async () => []) as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});
		const scrollHost = window.document.createElement('div');
		scrollHost.style.overflowY = 'auto';
		window.document.body.appendChild(scrollHost);
		containers.push(scrollHost);
		const hostBounds = new DOMRect(0, 0, 420, 660);
		const rect = window.HTMLElement.prototype.getBoundingClientRect;
		vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === scrollHost) return hostBounds;
			if (this.hasAttribute('data-virtual-item')) {
				const index = Array.from(this.parentElement!.children).indexOf(this);
				return new DOMRect(0, 140 + 130 * index, 420, 130);
			}
			if (this.parentElement?.hasAttribute('data-virtual-item')) {
				const y = this.parentElement.getBoundingClientRect().top;
				return new DOMRect(0, y + (parseFloat(this.style.translate.split(' ')[1]) || 0), 420, 118);
			}
			if (this.previousElementSibling?.hasAttribute('data-pakki-date-separator')) {
				return new DOMRect(0, this.parentElement!.getBoundingClientRect().top + 42, 420, 76);
			}
			if (this.parentElement?.hasAttribute('data-pakki-thread-node') || this.matches('article[data-pakki-reaction-origin]')) {
				const row = this.closest('[data-virtual-item]');
				if (row) {
					const index = Array.from(row.querySelectorAll('[data-pakki-thread-node]')).indexOf(this.closest('[data-pakki-thread-node]')!);
					return new DOMRect(0, row.getBoundingClientRect().top + index * 38, 420, 38);
				}
			}
			return rect.call(this);
		});
		setPakkiMotionEnabledGetter(() => true);
		const { bridge, emitGlobalEvent, emitSnapshot } = makeTestBridge({ animation: true });
		const container = mount(withProviders(createElement(PakkiTimelinePage), bridge), scrollHost);
		await flushMicrotasks();
		const animate = vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(() => ({ cancel: vi.fn() } as unknown as Animation));
		return { channels, container, scrollHost, hostBounds, animate, emitGlobalEvent, emitSnapshot };
	}

	it('skips unchanged cards while queuing posts and still renders edits and date boundaries', async () => {
		const renderNote = vi.spyOn(notes, 'PakkiNoteBody');
		const renderThread = vi.spyOn(threads, 'PakkiThreadCard');
		const { channels, container, scrollHost, emitGlobalEvent } = await mountPostingTimeline();
		const original = makeNote({ id: 'original', text: 'Original text' });
		const reply = makeNote({ id: 'reply', replyId: 'root', reply: makeNote({ id: 'root' }) });
		const latest = makeNote({ id: 'latest', createdAt: '2026-03-17T10:00:00.000Z' });
		act(() => {
			for (const note of [reply, original, latest]) channels.latest()?.emit('note', note);
		});
		await flushMicrotasks();
		expect(renderNote).toHaveBeenCalled();
		expect(renderThread).toHaveBeenCalled();
		renderNote.mockClear();
		renderThread.mockClear();

		scrollHost.scrollTop = 230;
		act(() => channels.latest()?.emit('note', makeNote({ id: 'queued' })));
		expect(container.querySelector('[data-pakki-timeline-queue]')?.textContent).toContain('(1)');
		expect(renderNote).not.toHaveBeenCalled();
		expect(renderThread).not.toHaveBeenCalled();

		act(() => emitGlobalEvent('noteUpdated', { ...original, text: 'Edited text' }));
		expect(container.textContent).toContain('Edited text');
		expect(renderNote.mock.calls.map(([props]) => props.note.id)).toEqual(['original']);
		expect(scrollHost.scrollTop).toBe(230);
		const separator = () => container.querySelector('[data-pakki-date-separator]')?.closest('[data-virtual-item]')?.getAttribute('data-virtual-item');
		expect(separator()).toBe('original');
		act(() => emitGlobalEvent('noteDeleted', 'original'));
		expect(separator()).toBe('reply');
		act(() => emitGlobalEvent('noteUpdated', { ...reply, text: 'Edited reply' }));
		expect(container.textContent).toContain('Edited reply');
	});

	it('ignores late stream and composer events after deletion without starting another entrance', async () => {
		const { channels, container, animate, emitGlobalEvent } = await mountPostingTimeline();
		const stale = makeNote({ id: 'gone', userId: 'me-1' });
		act(() => {
			markPakkiNoteDeleted(stale.id);
			channels.latest()?.emit('note', stale);
			emitGlobalEvent('notePosted', stale);
		});
		await flushMicrotasks();
		expect(container.querySelector('[data-virtual-item="gone"]')).toBeNull();
		expect(animate).not.toHaveBeenCalled();
	});

	it('reveals a local post once and only adds a highlight when the socket wins the race', async () => {
		const { channels, container, animate, emitGlobalEvent } = await mountPostingTimeline();
		const first = makeNote({ id: 'first', userId: 'me-1' });
		act(() => emitGlobalEvent('notePosted', first));
		await flushMicrotasks();
		const firstCard = container.querySelector('[data-virtual-item="first"]')?.firstElementChild;
		expect(animate).toHaveBeenCalledOnce();
		expect(animate.mock.contexts[0]).toBe(firstCard);
		expect(animate.mock.calls[0]?.[0]).toMatchObject([
			{ clipPath: 'inset(0 0 100% 0)', opacity: .48 }, { clipPath: 'inset(0)', opacity: 1 },
		]);
		expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: 240 });
		expect(firstCard?.className).toContain('postedGlow');
		firstCard?.dispatchEvent(new window.Event('animationend'));
		expect(firstCard?.className).not.toContain('postedGlow');
		act(() => {
			channels.latest()?.emit('note', first);
			emitGlobalEvent('notePosted', first);
		});
		await flushMicrotasks();
		expect(animate).toHaveBeenCalledOnce();
		const second = makeNote({ id: 'second', userId: 'me-1' });
		act(() => channels.latest()?.emit('note', second));
		await flushMicrotasks();
		expect(animate).toHaveBeenCalledTimes(3);
		const secondCard = container.querySelector('[data-virtual-item="second"]')?.firstElementChild;
		expect(secondCard?.className).not.toContain('postedGlow');
		act(() => emitGlobalEvent('notePosted', second));
		act(() => emitGlobalEvent('notePosted', second));
		await flushMicrotasks();
		expect(container.querySelectorAll('[data-virtual-item="second"]')).toHaveLength(1);
		expect(animate).toHaveBeenCalledTimes(3);
		expect(secondCard?.className).toContain('postedGlow');
	});

	it('retires one visible card for duplicate deletion events and only moves cards below it', async () => {
		const { channels, container, animate, scrollHost, emitGlobalEvent } = await mountPostingTimeline();
		act(() => {
			for (const id of ['bottom', 'middle', 'top']) channels.latest()?.emit('note', makeNote({ id }));
		});
		await flushMicrotasks();
		for (const motion of animate.mock.results) motion.value.onfinish();
		animate.mockClear();
		act(() => {
			markPakkiNoteDeleted('middle');
			emitGlobalEvent('noteDeleted', 'middle');
		});
		await flushMicrotasks();
		expect(container.querySelector('[data-virtual-item="middle"]')).toBeNull();
		const exit = container.querySelector<HTMLElement>('[data-pakki-timeline-exit]')!;
		expect(exit.getAttribute('aria-hidden')).toBe('true');
		expect(exit.style.pointerEvents).toBe('none');
		expect(animate).toHaveBeenCalledTimes(2);
		expect(animate.mock.contexts[0]).toBe(exit);
		expect(animate.mock.calls[0]?.[0]).toMatchObject([{}, { opacity: 0 }]);
		expect(animate.mock.contexts[1]).toBe(container.querySelector('[data-virtual-item="bottom"]')?.firstElementChild);
		expect(animate.mock.calls[1]?.[0]).toEqual([{ translate: '0 130px' }, { translate: '0 0' }]);
		expect(animate.mock.calls[0]?.[1]).toEqual(animate.mock.calls[1]?.[1]);
		expect(scrollHost.scrollTop).toBe(0);
		for (const motion of animate.mock.results) motion.value.onfinish();
		expect(exit.isConnected).toBe(false);
	});

	it('counts the disappearing date separator and clears a running exit when motion is disabled', async () => {
		const { channels, container, animate, emitGlobalEvent, emitSnapshot } = await mountPostingTimeline();
		act(() => {
			channels.latest()?.emit('note', makeNote({ id: 'yesterday', createdAt: '2026-03-14T10:00:00.000Z' }));
			channels.latest()?.emit('note', makeNote({ id: 'today' }));
		});
		await flushMicrotasks();
		for (const motion of animate.mock.results) motion.value.onfinish();
		animate.mockClear();
		expect(container.querySelector('[data-pakki-date-separator]')).not.toBeNull();
		act(() => emitGlobalEvent('noteDeleted', 'today'));
		await flushMicrotasks();
		expect(container.querySelector('[data-pakki-date-separator]')).toBeNull();
		expect(animate.mock.calls[1]?.[0]).toMatchObject([{ translate: '0 172px' }, { translate: '0 0' }]);
		act(() => emitSnapshot({ animation: false }));
		expect(container.querySelector('[data-pakki-timeline-exit]')).toBeNull();
		for (const motion of animate.mock.results) expect(motion.value.cancel).toHaveBeenCalledOnce();
	});

	it('retires a pure renote with its original and keeps the quote and its own text', async () => {
		const { channels, container } = await mountPostingTimeline();
		const original = makeNote({ id: 'original' });
		const renote = makeNote({ id: 'pure', text: null, renoteId: original.id, renote: original });
		act(() => {
			channels.latest()?.emit('note', renote);
			channels.latest()?.emit('note', { ...renote, id: 'quote', text: 'My comment' });
		});
		await flushMicrotasks();
		act(() => markPakkiNoteDeleted(original.id));
		await flushMicrotasks();
		expect(container.querySelectorAll('[data-pakki-timeline-exit]')).toHaveLength(1);
		act(() => channels.latest()?.emit('note', renote));
		await flushMicrotasks();
		expect(container.querySelector('[data-virtual-item="pure"]')).toBeNull();
		expect(container.querySelector('[data-virtual-item="quote"]')?.textContent).toContain('My comment');
	});

	it.each(['reply1', 'reply2'])('retires just %s when a grouped thread stays visible', async (id) => {
		const { channels, container, emitGlobalEvent } = await mountPostingTimeline();
		const parent = makeNote({ id: 'parent', text: 'Shared context' });
		act(() => {
			for (const reply of ['reply1', 'reply2']) {
				channels.latest()?.emit('note', makeNote({ id: reply, text: reply, replyId: parent.id, reply: parent }));
			}
		});
		await flushMicrotasks();
		expect(container.querySelectorAll('[data-virtual-item]')).toHaveLength(1);
		act(() => emitGlobalEvent('noteDeleted', id));
		await flushMicrotasks();
		const exit = container.querySelector('[data-pakki-timeline-exit]');
		expect(exit?.textContent).toContain(id);
		expect(exit?.textContent).not.toContain('Shared context');
		expect(container.querySelector('[data-virtual-item]')?.textContent).toContain('Shared context');
		expect(container.querySelector('[data-virtual-item]')?.textContent).not.toContain(id);
	});

	it('returns directly to the final positions for offscreen, queued and reduced-motion deletes', async () => {
		const { channels, container, animate, scrollHost, hostBounds, emitGlobalEvent } = await mountPostingTimeline();
		act(() => {
			for (const id of ['outside', 'inside']) channels.latest()?.emit('note', makeNote({ id }));
		});
		await flushMicrotasks();
		for (const motion of animate.mock.results) motion.value.onfinish();
		animate.mockClear();
		hostBounds.height = 260;
		scrollHost.scrollTop = 270;
		act(() => channels.latest()?.emit('note', makeNote({ id: 'queued' })));
		act(() => emitGlobalEvent('noteDeleted', 'queued'));
		act(() => emitGlobalEvent('noteDeleted', 'outside'));
		await flushMicrotasks();
		expect(container.querySelector('[data-virtual-item="inside"]')).not.toBeNull();
		expect(container.querySelector('[data-virtual-item="outside"]')).toBeNull();
		setPakkiMotionEnabledGetter(() => false);
		act(() => emitGlobalEvent('noteDeleted', 'inside'));
		await flushMicrotasks();
		expect(container.querySelector('[data-virtual-item]')).toBeNull();
		expect(container.querySelector('[data-pakki-timeline-exit]')).toBeNull();
		expect(animate).not.toHaveBeenCalled();
		expect(scrollHost.scrollTop).toBe(270);
	});

	it('moves only visible cards by the full arrival height and continues an interrupted push', async () => {
		const { channels, container, animate, hostBounds, scrollHost } = await mountPostingTimeline();
		act(() => {
			for (const id of ['offscreen', 'partial', 'visible']) channels.latest()?.emit('note', makeNote({ id }));
		});
		await flushMicrotasks();
		for (const motion of animate.mock.results) motion.value.onfinish();
		animate.mockClear();
		hostBounds.height = 310;
		act(() => channels.latest()?.emit('note', makeNote({ id: 'new' })));
		await flushMicrotasks();
		expect(container.querySelector('[data-virtual-item="offscreen"]')).not.toBeNull();
		expect(animate).toHaveBeenCalledTimes(3);
		const timing = animate.mock.calls[0]?.[1];
		expect(timing).toMatchObject({ duration: 360 });
		for (const [index, id] of ['visible', 'partial'].entries()) {
			const row = container.querySelector(`[data-virtual-item="${id}"]`);
			expect(animate.mock.contexts[index + 1]).toBe(row?.firstElementChild);
			expect(animate.mock.calls[index + 1]).toEqual([
				[{ translate: '0 -130px' }, { translate: '0 0' }], timing,
			]);
		}
		expect(scrollHost.scrollTop).toBe(0);
		const movingCard = container.querySelector<HTMLElement>('[data-virtual-item="visible"] > :first-child')!;
		movingCard.style.translate = '0 -110px';
		act(() => channels.latest()?.emit('note', makeNote({ id: 'next' })));
		await flushMicrotasks();
		for (const previous of animate.mock.results.slice(0, 3)) expect(previous.value.cancel).toHaveBeenCalledOnce();
		expect(animate.mock.calls[5]?.[0]).toMatchObject([{ translate: '0 -240px' }, { translate: '0 0' }]);
	});

	it('reveals a queued batch together after returning to the top, including a local post', async () => {
		const { channels, container, animate, scrollHost, emitGlobalEvent } = await mountPostingTimeline();
		act(() => channels.latest()?.emit('note', makeNote({ id: 'initial' })));
		await flushMicrotasks();
		animate.mock.results[0].value.onfinish();
		animate.mockClear();
		scrollHost.scrollTop = 230;
		act(() => {
			channels.latest()?.emit('note', makeNote({ id: 'remote' }));
			emitGlobalEvent('notePosted', makeNote({ id: 'local', userId: 'me-1' }));
		});
		await flushMicrotasks();
		expect(container.querySelector('[data-pakki-timeline-queue]')?.textContent).toContain('(2)');
		expect(animate).not.toHaveBeenCalled();
		const spacer = container.querySelector<HTMLElement>('[data-pakki-timeline-spacer]')!;
		spacer.getBoundingClientRect = () => new DOMRect(0, 90, 420, 420);
		scrollHost.scrollTop = 50;
		act(() => { scrollHost.dispatchEvent(new window.Event('scroll')); });
		expect(container.querySelector('[data-pakki-timeline-queue]')).not.toBeNull();
		scrollHost.scrollTop = 0;
		act(() => { scrollHost.dispatchEvent(new window.Event('scroll')); });
		await flushMicrotasks();
		expect(animate.mock.calls[2]?.[0]).toMatchObject([{ translate: '0 -260px' }, { translate: '0 0' }]);
		expect(container.querySelector('[data-pakki-timeline-queue]')).toBeNull();
	});

	it('skips arrival motion when scrolled away or motion is disabled without replaying it later', async () => {
		const { container, scrollHost, hostBounds, animate, emitGlobalEvent, emitSnapshot } = await mountPostingTimeline();
		const post = (id: string) => act(() => emitGlobalEvent('notePosted', makeNote({ id, userId: 'me-1' })));
		scrollHost.scrollTop = 210;
		post('while-reading');
		await flushMicrotasks();
		expect(scrollHost.scrollTop).toBe(210);
		setPakkiMotionEnabledGetter(() => false);
		scrollHost.scrollTop = 0;
		act(() => { scrollHost.dispatchEvent(new Event('scroll')); });
		await flushMicrotasks();
		setPakkiMotionEnabledGetter(() => true);
		hostBounds.height = 100;
		post('below-viewport');
		await flushMicrotasks();
		hostBounds.height = 660;
		setPakkiMotionEnabledGetter(() => false);
		post('reduced');
		await flushMicrotasks();
		setPakkiMotionEnabledGetter(() => true);
		act(() => emitSnapshot({ animation: false }));
		post('disabled');
		await flushMicrotasks();
		act(() => emitSnapshot({ animation: true }));
		await flushMicrotasks();
		expect(container.querySelector('[data-virtual-item="disabled"]')).not.toBeNull();
		expect(container.querySelector('[data-virtual-item="disabled"]')?.firstElementChild?.className).not.toContain('postedGlow');
		expect(animate).not.toHaveBeenCalled();
	});

	it('handles feed switching, missing antenna fallback, routeContext query overrides, and global events', async () => {
		const channels = makeChannelRegistry();
		const requestMock = vi.fn(async (endpoint: string, params: Record<string, unknown>) => {
			if (endpoint === 'antennas/notes' && params.antennaId === 'missing-ant') {
				throw Object.assign(new Error('No such antenna.'), { code: 'NO_SUCH_ANTENNA' });
			}
			if (endpoint === 'antennas/notes') {
				return [makeNote({ id: 'ant-note-1', text: 'Antenna note' })];
			}
			if (endpoint === 'notes/local-timeline') {
				return [makeNote({ id: 'local-note-1', text: 'Local note' })];
			}
			return [makeNote({ id: 'home-note-1', text: 'Home fallback note' })];
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		const { bridge, emitGlobalEvent, emitSnapshot, setPageMetadata, setTimelineSrc } = makeTestBridge({
			timelineSrc: 'antenna:ant-1',
		});

		const container = mount(withProviders(createElement(PakkiTimelinePage), bridge));
		await flushMicrotasks();

		expect(requestMock).toHaveBeenCalledWith('antennas/notes', expect.objectContaining({ antennaId: 'ant-1' }), expect.any(AbortSignal));
		expect(channels.latest()?.channel).toBe('antenna');
		expect(channels.latest()?.params).toEqual({ antennaId: 'ant-1' });
		expect(setPageMetadata).toHaveBeenCalledWith({ title: 'Timeline', icon: 'ti ti-antenna' });
		expect(container.textContent).toContain('Antenna note');

		// noteRemovedFromAntenna removes only when antennaId matches
		act(() => {
			emitGlobalEvent('noteRemovedFromAntenna', { antennaId: 'other-ant', noteId: 'ant-note-1' });
		});
		expect(container.textContent).toContain('Antenna note');

		act(() => {
			emitGlobalEvent('noteRemovedFromAntenna', { antennaId: 'ant-1', noteId: 'ant-note-1' });
		});
		expect(container.textContent).not.toContain('Antenna note');

		// Missing antenna falls back cleanly to home
		act(() => {
			emitSnapshot({ timelineSrc: 'antenna:missing-ant' });
		});
		await flushMicrotasks();
		expect(setTimelineSrc).toHaveBeenCalledWith('home');
		expect(requestMock).toHaveBeenCalledWith('notes/timeline', expect.anything(), expect.any(AbortSignal));
		expect(container.textContent).toContain('Home fallback note');

		// Switch to local and test notePosted + reloadTimeline
		act(() => {
			emitSnapshot({ timelineSrc: 'local' });
		});
		await flushMicrotasks();
		expect(channels.latest()?.channel).toBe('localTimeline');
		expect(setPageMetadata).toHaveBeenLastCalledWith({ title: 'Timeline', icon: 'ti ti-planet' });

		// Home-visibility note should NOT prepend on local
		act(() => {
			emitGlobalEvent('notePosted', makeNote({ id: 'posted-home-only', visibility: 'home', text: 'Home only post' }));
		});
		expect(container.textContent).not.toContain('Home only post');

		// Public local note prepends on local
		act(() => {
			emitGlobalEvent('notePosted', makeNote({ id: 'posted-local', visibility: 'public', text: 'Fresh local post' }));
		});
		expect(container.textContent).toContain('Fresh local post');

		const callsBeforeReload = requestMock.mock.calls.length;
		act(() => {
			emitGlobalEvent('reloadTimeline');
		});
		await flushMicrotasks();
		expect(requestMock.mock.calls.length).toBeGreaterThan(callsBeforeReload);

		// routeContext query parameter override
		mount(
			withProviders(
				createElement(PakkiTimelinePage, {
					routeContext: parsePakkiRouteContext('/timeline?src=list&listId=list-9'),
				}),
				bridge,
			),
		);
		await flushMicrotasks();
		expect(requestMock).toHaveBeenCalledWith(
			'notes/user-list-timeline',
			expect.objectContaining({ listId: 'list-9' }),
			expect.any(AbortSignal),
		);
		expect(channels.latest()?.channel).toBe('userList');
	});

	it('renders empty home CTAs, omits duplicate header when managed, and renders the guest header without tips when unmanaged', async () => {
		const channels = makeChannelRegistry();
		const requestMock = vi.fn(async () => []);

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		const { bridge: managedBridge, setTimelineSrc } = makeTestBridge({
			isTimelineRoute: true,
			timelineSrc: 'home',
		});

		const managedContainer = mount(withProviders(createElement(PakkiTimelinePage), managedBridge));
		await flushMicrotasks();

		// Managed timeline should not render duplicate header/tip
		expect(managedContainer.querySelector('[data-pakki-timeline-page="true"]')).not.toBeNull();
		expect(managedContainer.querySelector('[data-sticky-container-header]')).toBeNull();
		expect(managedContainer.querySelector('[data-pakki-tip-key]')).toBeNull();
		expect(managedContainer.textContent).toContain('Home timeline is empty.');

		const viewLocalBtn = Array.from(managedContainer.querySelectorAll('button'))
			.find((btn) => btn.textContent?.includes('View Local timeline'));
		expect(viewLocalBtn).not.toBeUndefined();
		act(() => {
			viewLocalBtn?.click();
		});
		expect(setTimelineSrc).toHaveBeenCalledWith('local');

		// Guest unmanaged /timeline renders PakkiPageWithHeader + Local/Global tabs
		const { bridge: guestBridge } = makeTestBridge({
			fullPath: '/timeline',
			isTimelineRoute: false,
			user: null,
			timelineSrc: 'home',
			timelineTabs: [],
		});

		const guestContainer = mount(withProviders(createElement(PakkiTimelinePage), guestBridge));
		await flushMicrotasks();

		expect(requestMock).toHaveBeenCalledWith('notes/local-timeline', expect.anything(), expect.any(AbortSignal));
		expect(guestContainer.querySelector('[data-sticky-container-header]')).not.toBeNull();
		expect(guestContainer.querySelector('[data-pakki-tip-key]')).toBeNull();
	});

	it('polls via fetchNewer when realtimeMode is false and applies withSensitive soft-mute in PakkiNoteProvider', async () => {
		vi.useFakeTimers();
		const channels = makeChannelRegistry();
		const requestMock = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			if (params.sinceId) {
				return [makeNote({ id: 'n-polled', text: 'Polled note' })];
			}
			return [
				makeNote({
					id: 'n-sens',
					text: 'Sensitive text',
					files: [makeDriveFile({ isSensitive: true })],
				}),
			];
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		const { bridge } = makeTestBridge({
			realtimeMode: false,
			pollingInterval: 3,
			timelineFilter: {
				withRenotes: true,
				withReplies: true,
				withSensitive: false,
				onlyFiles: false,
			},
		});

		const container = mount(withProviders(createElement(PakkiTimelinePage), bridge));
		await flushMicrotasks();

		expect(channels.connectChannel).not.toHaveBeenCalled();
		// Soft-muted by withSensitive: false in PakkiNoteProvider
		expect(container.textContent).toContain('posted sensitive media');
		expect(container.textContent).not.toContain('Sensitive text');

		await act(async () => {
			vi.advanceTimersByTime(10_000);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(requestMock).toHaveBeenCalledWith(
			'notes/timeline',
			expect.objectContaining({ sinceId: 'n-sens' }),
			expect.any(AbortSignal),
		);
		expect(container.textContent).toContain('Polled note');
	});

	it('does not trigger reveal motion when replacing a cached preview with the fresh first page', async () => {
		setPakkiMotionEnabledGetter(() => true);
		const animateMock = vi.fn(() => ({ onfinish: null, oncancel: null, cancel: vi.fn() } as unknown as Animation));
		const origAnimate = HTMLElement.prototype.animate;
		const origRect = HTMLElement.prototype.getBoundingClientRect;
		HTMLElement.prototype.animate = animateMock as unknown as typeof HTMLElement.prototype.animate;
		HTMLElement.prototype.getBoundingClientRect = () => ({
			top: 0, left: 0, bottom: 100, right: 400, width: 400, height: 100, x: 0, y: 0, toJSON: () => ({}),
		} as DOMRect);

		const old = makeNote({ id: '099', text: 'Cached preview note' });
		const freshNote = makeNote({ id: '100', text: 'Fresh top note' });
		const liveNote = makeNote({ id: '101', text: 'Live streamed note' });
		const fresh = Promise.withResolvers<Misskey.entities.Note[]>();
		let calls = 0;
		const { host, show, dispose, channels } = mountTimelineRoutes((async (ep: string) => {
			if (ep !== 'notes/timeline') return [];
			calls += 1;
			return calls === 1 ? [old] : fresh.promise;
		}) as PakkiApiRuntime['request'], { animation: true });

		try {
			await show('/', 'home');
			await show('/my/notifications', 'notifications');
			await show('/', 'new-home');
			expect(host.textContent).toContain('Cached preview note');

			animateMock.mockClear();
			await act(async () => {
				fresh.resolve([freshNote, old]);
				await Promise.resolve();
			});
			await flushMicrotasks();
			expect(host.textContent).toContain('Fresh top note');
			expect(animateMock).not.toHaveBeenCalled();

			// Subsequent real-time prepend after fresh page settled still triggers reveal motion.
			act(() => channels.latest()?.emit('note', liveNote));
			await flushMicrotasks();
			expect(host.textContent).toContain('Live streamed note');
			expect(animateMock).toHaveBeenCalled();
		} finally {
			dispose();
			HTMLElement.prototype.animate = origAnimate;
			HTMLElement.prototype.getBoundingClientRect = origRect;
			setPakkiMotionEnabledGetter(() => false);
		}
	});

	it('matches broadcast public channel notes for non-channel timelines while keeping quiet home channel notes scoped to their channel', () => {
		const rawFilter = { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false };
		const homeFeed = resolvePakkiTimelineFeed({ rawSrc: 'home', signedIn: true, ltlAvailable: true, gtlAvailable: true, rawFilter });
		const socialFeed = resolvePakkiTimelineFeed({ rawSrc: 'social', signedIn: true, ltlAvailable: true, gtlAvailable: true, rawFilter });
		const localFeed = resolvePakkiTimelineFeed({ rawSrc: 'local', signedIn: true, ltlAvailable: true, gtlAvailable: true, rawFilter });
		const globalFeed = resolvePakkiTimelineFeed({ rawSrc: 'global', signedIn: true, ltlAvailable: true, gtlAvailable: true, rawFilter });
		const ch1Feed = resolvePakkiTimelineFeed({ rawSrc: 'channel:ch1', signedIn: true, ltlAvailable: true, gtlAvailable: true, rawFilter });
		const ch2Feed = resolvePakkiTimelineFeed({ rawSrc: 'channel:ch2', signedIn: true, ltlAvailable: true, gtlAvailable: true, rawFilter });

		const broadcastChannelNote = makeNote({ id: 'bc1', channelId: 'ch1', visibility: 'public' });
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, homeFeed, 'u1', true)).toBe(true);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, socialFeed, 'u1', true)).toBe(true);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, localFeed, 'u1', true)).toBe(true);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, globalFeed, 'u1', true)).toBe(true);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, ch1Feed, 'u1', true)).toBe(true);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, ch2Feed, 'u1', true)).toBe(false);

		const quietChannelNote = makeNote({ id: 'qc1', channelId: 'ch1', visibility: 'home' });
		expect(matchesPakkiNotePostedForFeed(quietChannelNote, homeFeed, 'u1', true)).toBe(false);
		expect(matchesPakkiNotePostedForFeed(quietChannelNote, socialFeed, 'u1', true)).toBe(false);
		expect(matchesPakkiNotePostedForFeed(quietChannelNote, localFeed, 'u1', true)).toBe(false);
		expect(matchesPakkiNotePostedForFeed(quietChannelNote, globalFeed, 'u1', true)).toBe(false);
		expect(matchesPakkiNotePostedForFeed(quietChannelNote, ch1Feed, 'u1', true)).toBe(true);

		// Muted broadcast channel notes stay scoped to their channel and do not leak into non-channel feeds.
		setPakkiChannelMuted('ch1', true);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, homeFeed, 'u1', true)).toBe(false);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, socialFeed, 'u1', true)).toBe(false);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, localFeed, 'u1', true)).toBe(false);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, globalFeed, 'u1', true)).toBe(false);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, ch1Feed, 'u1', true)).toBe(true);
		setPakkiChannelMuted('ch1', false);
		expect(matchesPakkiNotePostedForFeed(broadcastChannelNote, globalFeed, 'u1', true)).toBe(true);
	});

	it('resolves unknown channel mute state via channels/show before inserting public channel replies into non-channel timelines', async () => {
		const channels = makeChannelRegistry();
		const channelShows: string[] = [];
		const racedShow = Promise.withResolvers<{ id: string; isMuting: boolean }>();
		const requestMock = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'notes/timeline') return [makeNote({ id: 'n-base', text: 'Base note' })];
			if (endpoint === 'channels/show') {
				const id = String(params?.channelId ?? '');
				channelShows.push(id);
				if (id === 'ch-raced') return racedShow.promise;
				return { id, isMuting: id === 'ch-muted' };
			}
			return [];
		});
		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		const { bridge, emitGlobalEvent } = makeTestBridge({ timelineSrc: 'home' });
		const container = mount(withProviders(createElement(PakkiTimelinePage), bridge));
		await flushMicrotasks();

		// Cold session: muted channel status is unknown until channels/show resolves.
		await act(async () => {
			emitGlobalEvent('notePosted', makeNote({ id: 'n-muted-reply', channelId: 'ch-muted', visibility: 'public', text: 'Muted channel reply' }));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(channelShows).toEqual(['ch-muted']);
		expect(container.textContent).not.toContain('Muted channel reply');

		// If the user mutes a channel while channels/show is still in flight, stale false must not overwrite true.
		await act(async () => {
			emitGlobalEvent('notePosted', makeNote({ id: 'n-raced-reply', channelId: 'ch-raced', visibility: 'public', text: 'Raced muted reply' }));
		});
		setPakkiChannelMuted('ch-raced', true);
		await act(async () => {
			racedShow.resolve({ id: 'ch-raced', isMuting: false });
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(container.textContent).not.toContain('Raced muted reply');

		// Unmuted channel resolves once and caches false so a second post needs no extra lookup.
		await act(async () => {
			emitGlobalEvent('notePosted', makeNote({ id: 'n-open-reply-1', channelId: 'ch-open', visibility: 'public', text: 'Open channel reply 1' }));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(channelShows).toEqual(['ch-muted', 'ch-raced', 'ch-open']);
		expect(container.textContent).toContain('Open channel reply 1');

		await act(async () => {
			emitGlobalEvent('notePosted', makeNote({ id: 'n-open-reply-2', channelId: 'ch-open', visibility: 'public', text: 'Open channel reply 2' }));
		});
		expect(channelShows).toEqual(['ch-muted', 'ch-raced', 'ch-open']);
		expect(container.textContent).toContain('Open channel reply 2');
	});

	it('silently refreshes timelines in place on cache invalidation without unmounting PakkiTabDeck or polluting savedFeeds', async () => {
		const channels = makeChannelRegistry();
		let homeCalls = 0;
		let localCalls = 0;
		const deferredHomeRefresh = Promise.withResolvers<Misskey.entities.Note[]>();
		const requestMock = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (params?.sinceId) return [];
			if (endpoint === 'notes/timeline') {
				homeCalls += 1;
				if (homeCalls === 1) {
					return [
						makeNote({ id: 'h-muted', text: 'Soon muted home note' }),
						makeNote({ id: 'h-keep', text: 'Kept home note' }),
					];
				}
				return deferredHomeRefresh.promise;
			}
			if (endpoint === 'notes/local-timeline') {
				localCalls += 1;
				return localCalls === 1
					? [makeNote({ id: 'l-old', text: 'Old local note' })]
					: [makeNote({ id: 'l-fresh', text: 'Fresh local note' })];
			}
			return [];
		});
		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		const savedFeeds = new Map<string, any>();
		const { bridge, emitSnapshot } = makeTestBridge({ timelineSrc: 'home' });
		const container = mount(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
		await flushMicrotasks();

		const deckBefore = container.querySelector<HTMLElement>('[data-pakki-timeline-deck]')!;
		expect(container.textContent).toContain('Soon muted home note');

		// Warm up local tab, then return to home so local stays mounted as a background warm pane.
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		expect(localCalls).toBe(1);
		act(() => emitSnapshot({ timelineSrc: 'home' }));
		await flushMicrotasks();

		// Trigger timeline cache invalidation: deck stays mounted (no full subtree remount),
		// muted/stale notes are hidden immediately, and background warm pane ('local') does not refetch yet.
		act(() => {
			invalidatePakkiTimelineCache();
		});
		await flushMicrotasks();
		expect(container.querySelector<HTMLElement>('[data-pakki-timeline-deck]')).toBe(deckBefore);
		expect(homeCalls).toBe(2);
		expect(localCalls).toBe(1);
		expect(container.textContent).not.toContain('Soon muted home note');

		// Even after home finishes refreshing while staying on home, background warm pane ('local') stays mounted
		// and does NOT prematurely refetch until activated.
		act(() => {
			deferredHomeRefresh.resolve([makeNote({ id: 'h-keep', text: 'Kept home note' })]);
		});
		await flushMicrotasks();
		expect(container.querySelector<HTMLElement>('[data-pakki-timeline-deck]')).toBe(deckBefore);
		expect(container.textContent).toContain('Kept home note');
		expect(container.textContent).not.toContain('Soon muted home note');
		expect(localCalls).toBe(1);

		// Activating the warm 'local' pane triggers its deferred refresh and swaps in fresh items.
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		expect(localCalls).toBe(2);
		expect(container.textContent).toContain('Fresh local note');
		expect(container.textContent).not.toContain('Old local note');

		// While another refresh is still in flight on home, switching away must NOT save stale pre-invalidation items into savedFeeds.
		act(() => emitSnapshot({ timelineSrc: 'home' }));
		await flushMicrotasks();
		const inflightHome = Promise.withResolvers<Misskey.entities.Note[]>();
		requestMock.mockImplementationOnce(async () => inflightHome.promise);
		act(() => {
			invalidatePakkiTimelineCache();
		});
		await flushMicrotasks();
		savedFeeds.clear();
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		expect(savedFeeds.size).toBe(0);
		act(() => {
			inflightHome.resolve([makeNote({ id: 'h-keep-2', text: 'Kept home note 2' })]);
		});
		await flushMicrotasks();

		// If a post-invalidation refresh fails, switching away and back automatically retries and recovers.
		let failNextLocal = true;
		requestMock.mockImplementation(async (endpoint: string, params?: Record<string, unknown>) => {
			if (params?.sinceId) return [];
			if (endpoint === 'notes/local-timeline') {
				localCalls += 1;
				if (failNextLocal) {
					failNextLocal = false;
					throw new Error('temporary network error');
				}
				return [makeNote({ id: 'l-recovered', text: 'Recovered local note' })];
			}
			return [makeNote({ id: 'h-keep-2', text: 'Kept home note 2' })];
		});
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		act(() => {
			invalidatePakkiTimelineCache();
		});
		await flushMicrotasks();
		expect(container.querySelector('[data-pakki-timeline-queue]')).toBeNull();
		// Switch away to home and back to local -> triggers automatic retry on re-activation.
		act(() => emitSnapshot({ timelineSrc: 'home' }));
		await flushMicrotasks();
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		expect(container.textContent).toContain('Recovered local note');
	});

	it('avoids timeline rerenders on unrelated snapshot/unread updates and preserves warm panes in savedFeeds across route round-trips', async () => {
		const channels = makeChannelRegistry();
		let homeInitialCalls = 0;
		let localInitialCalls = 0;
		let localCatchUpReady = false;
		const request = vi.fn(async (ep: string, params: Record<string, unknown>) => {
			if (params.sinceId) {
				if (ep === 'notes/local-timeline' && localCatchUpReady) {
					return [makeNote({ id: 'l2', text: 'Fresh local post while away' })];
				}
				return [];
			}
			if (ep === 'notes/timeline') {
				homeInitialCalls += 1;
				return [makeNote({ id: 'h1', text: 'Home warm test note' })];
			}
			if (ep === 'notes/local-timeline') {
				localInitialCalls += 1;
				return [makeNote({ id: 'l1', text: 'Local warm test note' })];
			}
			return [];
		});
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		const bodySpy = vi.spyOn(notes, 'PakkiNoteBody');
		const savedFeeds = new Map<string, any>();
		const { bridge, emitSnapshot } = makeTestBridge({ timelineSrc: 'home' });

		// Mount timeline page so home is active and local warms in the background.
		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		containers.push(host);
		const root = createRoot(host);
		roots.push(root);
		act(() => {
			root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
		});
		await flushMicrotasks();
		expect(homeInitialCalls).toBe(1);
		expect(localInitialCalls).toBe(1);
		expect(host.textContent).toContain('Home warm test note');

		// Emit unrelated snapshot updates (unread notification count, chat unread, darkMode, fullPath):
		// PakkiTimelinePage, TimelinePane, and PakkiNotesTimeline must NOT re-render the note list.
		const rendersBefore = bodySpy.mock.calls.length;
		const prevUser = bridge.getSnapshot().user!;
		act(() => {
			emitSnapshot({
				user: { ...prevUser, hasUnreadNotification: true, unreadNotificationsCount: 5, hasUnreadChatMessages: true },
				darkMode: true,
				fullPath: '/?unrelated=1',
			});
		});
		await flushMicrotasks();
		expect(bodySpy.mock.calls.length).toBe(rendersBefore);

		// Simulate navigating away (unmounting PakkiTimelinePage) and returning to the same history entry:
		// BOTH active 'home' and background warm 'local' must be saved and restored without refetching initial pages.
		act(() => {
			root.render(null);
		});
		await flushMicrotasks();
		expect(savedFeeds.size).toBeGreaterThanOrEqual(2);

		// Simulate scrolled warm pane snapshot with stale viewport.top and queued note before returning:
		for (const [key, entry] of savedFeeds.entries()) {
			if (key.startsWith('local|')) {
				savedFeeds.set(key, {
					...entry,
					list: { viewport: { top: 1500, height: 600 }, heights: new Map([['l1', 120]]) },
					page: {
						...entry.page,
						aheadQueueItems: [makeNote({ id: 'l1-queued', text: 'Previously queued local post' })],
					},
				});
			}
		}
		localCatchUpReady = true;

		act(() => {
			root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
		});
		await flushMicrotasks();
		expect(homeInitialCalls).toBe(1);
		expect(localInitialCalls).toBe(1);
		expect(host.textContent).toContain('Home warm test note');

		// Switching to restored warm 'local' pane shows cached + merged queued posts + new catch-up post
		// directly at top without an initial refetch or stuck queue pill.
		act(() => emitSnapshot({ timelineSrc: 'local' }));
		await flushMicrotasks();
		expect(localInitialCalls).toBe(1);
		expect(host.querySelector('[data-pakki-timeline-queue]')).toBeNull();
		expect(host.textContent).toContain('Local warm test note');
		expect(host.textContent).toContain('Previously queued local post');
		expect(host.textContent).toContain('Fresh local post while away');
	});

	it('preserves history-restored 45 notes when IndexedDB snapshot storage is enabled', async () => {
		const prevIdb = window.indexedDB;
		const stores = new Map<string, Map<string, unknown>>();
		const getStore = (s: string) => {
			let m = stores.get(s);
			if (!m) {
				m = new Map();
				stores.set(s, m);
			}
			return m;
		};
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
						if (!stores.has('snapshots')) (req.onupgradeneeded as (() => void) | null)?.();
						(req.onsuccess as (() => void) | null)?.();
					});
					return req;
				},
				deleteDatabase: () => makeReq(() => undefined),
			} as unknown as IDBFactory,
		});
		try {
			const notes45 = Array.from({ length: 45 }, (_, i) => makeNote({ id: `n${String(100 - i).padStart(3, '0')}`, text: `Restored ${100 - i}` }));
			let initialCalls = 0;
			const request = vi.fn(async (ep: string, params: Record<string, unknown>) => {
				if (params.sinceId) return [];
				if (ep === 'notes/timeline') {
					initialCalls += 1;
					return notes45.slice(0, 15);
				}
				return [];
			});
			setPakkiApiRuntime({
				request: request as PakkiApiRuntime['request'],
				requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
				connectChannel: makeChannelRegistry().connectChannel,
				subscribeNote: vi.fn(() => () => {}),
			});
			const savedFeeds = new Map<string, any>();
			const { bridge } = makeTestBridge({ timelineSrc: 'home' });
			const host = window.document.createElement('div');
			window.document.body.appendChild(host);
			containers.push(host);
			const root = createRoot(host);
			roots.push(root);
			act(() => {
				root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
			});
			await flushMicrotasks();
			const firstInitialCalls = initialCalls;

			act(() => {
				root.render(null);
			});
			await flushMicrotasks();
			for (const [key, entry] of savedFeeds.entries()) {
				if (key.startsWith('home|')) {
					savedFeeds.set(key, {
						...entry,
						page: {
							...entry.page,
							items: notes45,
							aheadQueueItems: [],
							canFetchOlder: true,
							canFetchNewer: false,
						},
					});
				}
			}

			act(() => {
				root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
			});
			await flushMicrotasks();
			expect(initialCalls).toBe(firstInitialCalls);
			expect(host.textContent).toContain('Restored 100');
			act(() => {
				root.render(null);
			});
			await flushMicrotasks();
			const restoredHome = [...savedFeeds.entries()].find(([key]) => key.startsWith('home|'))?.[1];
			expect(restoredHome?.page.items).toHaveLength(45);
			expect(restoredHome?.page.items.at(-1)?.id).toBe('n056');
		} finally {
			Object.defineProperty(window, 'indexedDB', { configurable: true, value: prevIdb });
		}
	});

	it('trims non-offset Pakki history snapshots around anchor to 120 items and keeps offset snapshots intact', async () => {
		const { trimPakkiSnapshotWindow, PAKKI_MAX_SINGLE_SNAPSHOT_ITEMS } = await import('../src/pages/shared/use-pakki-paginator.js');
		const items = Array.from({ length: 300 }, (_, i) => ({
			id: `n-${String(i).padStart(4, '0')}`,
			createdAt: '2026-01-01T00:00:00.000Z',
		}));
		const snap = {
			items,
			aheadQueueItems: [],
			canFetchOlder: false,
			canFetchNewer: false,
			order: 'newest' as const,
			rawOldestCursor: 'n-0299',
		};
		const trimmed = trimPakkiSnapshotWindow(snap, { anchorId: 'n-0200' });
		expect(trimmed.items).toHaveLength(PAKKI_MAX_SINGLE_SNAPSHOT_ITEMS);
		expect(trimmed.items[0]?.id).toBe('n-0140');
		expect(trimmed.items.at(-1)?.id).toBe('n-0259');
		expect(trimmed.canFetchOlder).toBe(true);
		expect(trimmed.canFetchNewer).toBe(true);
		expect(trimmed.rawOldestCursor).toBe('n-0259');

		const untouchedOffset = trimPakkiSnapshotWindow(snap, { anchorId: 'n-0200', offsetMode: true });
		expect(untouchedOffset.items).toHaveLength(300);

		const headTrimmedWithQueue = trimPakkiSnapshotWindow({
			...snap,
			aheadQueueItems: [{ id: 'n-9999', createdAt: '2026-01-01T00:00:00.000Z' }],
		}, { anchorId: 'n-0180' });
		expect(headTrimmedWithQueue.items[0]?.id).toBe('n-0120');
		expect(headTrimmedWithQueue.aheadQueueItems).toEqual([]);
		expect(headTrimmedWithQueue.canFetchNewer).toBe(true);
		expect(headTrimmedWithQueue.headCursorId).toBe('n-0299');
		expect(headTrimmedWithQueue.retrySinceId).toBeUndefined();
	});

	it('rewinds retrySinceId to the visible newest note when clearing queued notes after a failed catch-up on unmount', async () => {
		const channels = makeChannelRegistry();
		const catchUpSinceIds: string[] = [];
		let failNextCatchUp = true;
		const requestMock = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'notes/timeline' && params?.sinceId != null) {
				catchUpSinceIds.push(String(params.sinceId));
				if (failNextCatchUp) {
					failNextCatchUp = false;
					throw new Error('network down');
				}
				return [
					makeNote({ id: 'n-105', text: 'Queued 105' }),
					makeNote({ id: 'n-104', text: 'Queued 104' }),
					makeNote({ id: 'n-103', text: 'Queued 103' }),
					makeNote({ id: 'n-102', text: 'Queued 102' }),
					makeNote({ id: 'n-101', text: 'Queued 101' }),
				];
			}
			if (endpoint === 'notes/timeline') {
				return [makeNote({ id: 'n-100', text: 'Visible 100' })];
			}
			return [];
		});
		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		const scrollHost = window.document.createElement('div');
		scrollHost.style.overflowY = 'auto';
		const host = window.document.createElement('div');
		scrollHost.appendChild(host);
		window.document.body.appendChild(scrollHost);
		containers.push(scrollHost);
		const root = createRoot(host);
		roots.push(root);

		const savedFeeds = new Map<string, any>();
		const { bridge } = makeTestBridge({ timelineSrc: 'home' });
		act(() => {
			root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
		});
		await flushMicrotasks();
		expect(host.textContent).toContain('Visible 100');

		scrollHost.scrollTop = 260;
		act(() => {
			for (let id = 101; id <= 105; id += 1) {
				channels.latest()?.emit('note', makeNote({ id: `n-${id}`, text: `Queued ${id}` }));
			}
		});
		await flushMicrotasks();
		expect(host.textContent).not.toContain('Queued 105');

		await act(async () => {
			window.document.dispatchEvent(new window.Event('visibilitychange'));
			await Promise.resolve();
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(catchUpSinceIds).toEqual(['n-105']);

		act(() => {
			root.render(null);
		});
		await flushMicrotasks();
		const homeEntry = [...savedFeeds.entries()].find(([key]) => key.startsWith('home|'))?.[1];
		expect(homeEntry?.page.aheadQueueItems).toEqual([]);
		expect(homeEntry?.page.retrySinceId).toBe('n-100');

		act(() => {
			root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
		});
		await flushMicrotasks();
		expect(catchUpSinceIds).toEqual(['n-105', 'n-100']);

		act(() => {
			scrollHost.scrollTop = 0;
			scrollHost.dispatchEvent(new window.Event('scroll'));
		});
		await flushMicrotasks();
		expect(host.textContent).toContain('Queued 101');
		expect(host.textContent).toContain('Queued 105');
	});

	it('updates and scrubs IndexedDB snapshots across history-back resume and threadRoot deletion without resurrecting deleted threadRoot', async () => {
		const {
			TIMELINE_SNAPSHOT_STORE_NAME,
			captureTimelineSnapshotScope,
			closeTimelineSnapshotDbForTest,
			flushPendingTimelineSnapshots,
			readTimelineSnapshot,
			writeTimelineSnapshot,
		} = await import('@@/js/timeline-snapshot-cache.js');
		const { host: localHost } = await import('@@/js/config.js');
		const { ingestPakkiNotes } = await import('../src/core/entity-store.js');

		const prevIdb = window.indexedDB;
		const stores = new Map<string, Map<string, unknown>>();
		const getStore = (s: string) => {
			let m = stores.get(s);
			if (!m) {
				m = new Map();
				stores.set(s, m);
			}
			return m;
		};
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
		window.localStorage.setItem('account', JSON.stringify({ id: 'me-1' }));

		try {
			const rootNote = makeNote({ id: 'n-root', text: 'Secret thread root' });
			const midNote = makeNote({ id: 'n-mid', text: 'Mid parent', replyId: 'n-root' });
			const leafNote = makeNote({
				id: 'n-leaf',
				text: 'Second-level reply',
				replyId: 'n-mid',
				threadId: 'n-root',
				reply: midNote,
				threadRoot: rootNote,
			});
			const standaloneNote = makeNote({ id: 'n-top', text: 'Top standalone note' });

			let failInitialOffline = false;
			const request = vi.fn(async (ep: string, params: Record<string, unknown>) => {
				if (failInitialOffline) throw new TypeError('offline');
				if (params.sinceId) return [];
				if (ep === 'notes/timeline') return [standaloneNote, leafNote];
				return [];
			});
			setPakkiApiRuntime({
				request: request as PakkiApiRuntime['request'],
				requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
				connectChannel: makeChannelRegistry().connectChannel,
				subscribeNote: vi.fn(() => () => {}),
			});

			const savedFeeds = new Map<string, any>();
			const { bridge } = makeTestBridge({ timelineSrc: 'home' });
			const host = window.document.createElement('div');
			window.document.body.appendChild(host);
			containers.push(host);
			const root = createRoot(host);
			roots.push(root);

			act(() => {
				root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
			});
			await flushMicrotasks();
			flushPendingTimelineSnapshots();
			await flushMicrotasks();

			const scope = captureTimelineSnapshotScope(localHost, 'me-1');
			const initialSnap = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
			expect(initialSnap?.notes.map((n) => n.id)).toEqual(['n-top', 'n-leaf']);
			expect(initialSnap?.notes[1]?.threadRoot?.text).toBe('Secret thread root');

			act(() => {
				root.render(null);
			});
			await flushMicrotasks();
			const savedHome = [...savedFeeds.entries()].find(([key]) => key.startsWith('home|'))?.[1];
			expect(savedHome?.confirmedScope).toMatchObject({ accountId: 'me-1' });

			act(() => {
				ingestPakkiNotes([makeNote({
					id: 'n-root',
					text: 'Edited thread root while away',
					updatedAt: '2026-12-27T16:00:00.000Z',
				})]);
			});

			act(() => {
				root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
			});
			await flushMicrotasks();

			act(() => {
				root.render(null);
			});
			await flushMicrotasks();
			const refreshedSavedHome = [...savedFeeds.entries()].find(([key]) => key.startsWith('home|'))?.[1];
			expect(refreshedSavedHome?.page.items[1]?.threadRoot?.text).toBe('Edited thread root while away');

			act(() => {
				root.render(withProviders(createElement(PakkiTimelinePage, { savedFeeds }), bridge));
			});
			await flushMicrotasks();

			act(() => {
				markPakkiNoteDeleted('n-root');
				markPakkiNoteDeleted('n-top');
			});
			await flushMicrotasks();
			flushPendingTimelineSnapshots();
			await flushMicrotasks();

			expect(getPakkiNote('n-leaf')?.threadRoot).toBeNull();
			ingestPakkiNotes([{ ...leafNote, threadRoot: undefined, myReaction: undefined, clippedCount: undefined }]);
			expect(getPakkiNote('n-leaf')?.threadRoot).toBeNull();

			const resumedSnap = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
			expect(resumedSnap?.notes.map((n) => n.id)).toEqual(['n-leaf']);
			expect(resumedSnap?.notes[0]?.threadRoot).toBeNull();

			act(() => {
				root.render(null);
			});
			await flushMicrotasks();
			savedFeeds.clear();

			const coldNote = makeNote({ id: 'n-cold', text: 'Cold cached note' });
			await writeTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|1|0',
				notes: [coldNote],
				canFetchOlder: false,
				rawOldestCursor: 'n-cold',
				mfmAsts: [],
			});
			failInitialOffline = true;

			act(() => {
				root.render(withProviders(createElement(PakkiTimelinePage), bridge));
			});
			await flushMicrotasks();
			await flushMicrotasks();
			expect(host.textContent).toContain('Cold cached note');

			act(() => {
				markPakkiNoteDeleted('n-cold');
			});
			await flushMicrotasks();
			flushPendingTimelineSnapshots();
			await flushMicrotasks();

			expect(await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' })).toBeNull();
		} finally {
			closeTimelineSnapshotDbForTest();
			window.localStorage.clear();
			Object.defineProperty(window, 'indexedDB', { configurable: true, value: prevIdb });
		}
	});

	it('drops stale poll details on cross-version threadRoot summary and refreshes reset poll into timeline and snapshot', async () => {
		const {
			TIMELINE_SNAPSHOT_STORE_NAME,
			captureTimelineSnapshotScope,
			closeTimelineSnapshotDbForTest,
			flushPendingTimelineSnapshots,
			readTimelineSnapshot,
		} = await import('@@/js/timeline-snapshot-cache.js');
		const { host: localHost } = await import('@@/js/config.js');

		const prevIdb = window.indexedDB;
		const stores = new Map<string, Map<string, unknown>>();
		const getStore = (s: string) => {
			let m = stores.get(s);
			if (!m) {
				m = new Map();
				stores.set(s, m);
			}
			return m;
		};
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
		closeTimelineSnapshotDbForTest();
		window.localStorage.setItem('account', JSON.stringify({ id: 'me-1' }));

		const channels = makeChannelRegistry();
		const pollRootV1 = makeNote({
			id: '0100-poll-root',
			text: 'Poll root v1',
			hasPoll: true,
			myReaction: null,
			poll: {
				expiresAt: null,
				multiple: false,
				choices: [{ text: 'Old option', votes: 4, isVoted: true }],
			},
		});
		const pollMid = makeNote({
			id: '0200-poll-mid',
			text: 'Mid reply',
			replyId: pollRootV1.id,
		});
		const editedSummary = JSON.parse(JSON.stringify(makeNote({
			id: '0100-poll-root',
			text: 'Poll root v2 edited',
			updatedAt: '2026-12-27T20:00:00.000Z',
			hasPoll: true,
		}))) as Misskey.entities.Note;
		delete (editedSummary as { poll?: unknown }).poll;
		delete (editedSummary as { myReaction?: unknown }).myReaction;
		delete (editedSummary as { clippedCount?: unknown }).clippedCount;
		const pollLeaf = makeNote({
			id: '0300-poll-leaf',
			text: 'Second-level reply in polling mode',
			replyId: pollMid.id,
			threadId: pollRootV1.id,
			reply: pollMid,
			threadRoot: editedSummary,
			myReaction: null,
		});
		const pollLeaf2 = makeNote({
			id: '0400-poll-leaf-2',
			text: 'Follow-up reply after network recovery',
			replyId: pollMid.id,
			threadId: pollRootV1.id,
			reply: { ...pollMid },
			threadRoot: { ...editedSummary },
			myReaction: null,
		});
		const pollRootV2Full = makeNote({
			id: '0100-poll-root',
			text: 'Poll root v2 edited',
			updatedAt: '2026-12-27T20:00:00.000Z',
			hasPoll: true,
			myReaction: null,
			poll: {
				expiresAt: null,
				multiple: false,
				choices: [{ text: 'Reset option', votes: 0, isVoted: false }],
			},
		});

		let pollBatch: Misskey.entities.Note[] = [];
		let failNotesShow = true;
		let notesShowCalls = 0;
		const requestMock = vi.fn(async (ep: string, params?: Record<string, unknown>) => {
			if (ep === 'notes/timeline') {
				if (params?.sinceId) {
					const out = pollBatch;
					pollBatch = [];
					return out;
				}
				return [pollRootV1];
			}
			if (ep === 'notes/show' && params?.noteId === pollRootV1.id) {
				notesShowCalls += 1;
				if (failNotesShow) {
					throw new Error('offline during notes/show');
				}
				return pollRootV2Full;
			}
			return [];
		});

		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => []) as PakkiApiRuntime['requestGet'],
			connectChannel: channels.connectChannel,
			subscribeNote: vi.fn(() => () => {}),
		});

		try {
			const { bridge } = makeTestBridge({
				timelineSrc: 'home',
				realtimeMode: false,
				pollingInterval: 3,
			});
			vi.useFakeTimers();
			const host = window.document.createElement('div');
			window.document.body.appendChild(host);
			containers.push(host);
			const root = createRoot(host);
			roots.push(root);

			act(() => {
				root.render(withProviders(createElement(PakkiTimelinePage), bridge));
			});
			await flushMicrotasks();
			expect(host.textContent).toContain('Old option');

			pollBatch = [pollLeaf];
			await act(async () => {
				vi.advanceTimersByTime(10_000);
			});
			await flushMicrotasks();
			flushPendingTimelineSnapshots();
			await flushMicrotasks();

			const scope = captureTimelineSnapshotScope(localHost, 'me-1');
			const interimSnap = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
			const interimRoot = interimSnap?.notes.find((n) => n.id === pollRootV1.id);
			expect(interimRoot?.text).toBe('Poll root v2 edited');
			expect(interimRoot?.poll).toBeUndefined();
			expect(notesShowCalls).toBe(1);

			await act(async () => {
				await vi.advanceTimersByTimeAsync(5_000);
			});
			await flushMicrotasks();
			expect(notesShowCalls).toBe(3);

			failNotesShow = false;
			pollBatch = [pollLeaf2];
			await act(async () => {
				vi.advanceTimersByTime(10_000);
			});
			await flushMicrotasks();
			flushPendingTimelineSnapshots();
			await flushMicrotasks();

			expect(notesShowCalls).toBe(4);
			expect(host.textContent).toContain('Reset option');
			expect(host.textContent).not.toContain('Old option');
			const refreshedSnap = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
			const refreshedRoot = refreshedSnap?.notes.find((n) => n.id === pollRootV1.id);
			expect(refreshedRoot?.poll?.choices).toEqual([{ text: 'Reset option', votes: 0, isVoted: false }]);
		} finally {
			vi.useRealTimers();
			closeTimelineSnapshotDbForTest();
			window.localStorage.clear();
			Object.defineProperty(window, 'indexedDB', { configurable: true, value: prevIdb });
		}
	});
});
