/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore } from '../src/core/entity-store.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { parsePakkiRouteContext } from '../src/core/route-registry.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { pakkiStorage } from '../src/core/storage.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import {
	PakkiTimelinePage,
	isPakkiTimelineHiddenDirectMessage,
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
		expect(home.apiParams).toEqual({ withRenotes: true });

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
		expect(listFeed.apiParams).toEqual({ listId: 'l1', withRenotes: false, withFiles: true });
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
		const selfMemo = makeNote({ id: 'memo-1', userId: 'me-1', visibility: 'specified', visibleUserIds: [] });
		expect(isPakkiTimelineHiddenDirectMessage(dmNote, 'home', 'me-1', true)).toBe(true);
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
		pakkiStorage.removeItem('pakkiTimelineDismissedTips');
		pakkiStorage.removeItem('pakkiTimelineHideAllTips');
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

		// Clicking pill releases queue and smoothly scrolls container to top
		act(() => {
			queuePill?.click();
		});
		expect(container.querySelector('[data-pakki-timeline-queue="true"]')).toBeNull();
		expect(container.textContent).toContain('Queued note 1');
		expect(container.textContent).toContain('Queued note 2');
		expect(scrollSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });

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

	it('renders empty home CTAs, omits duplicate header when managed, and renders header + tip when unmanaged', async () => {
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

		// Guest unmanaged /timeline renders PakkiPageWithHeader + PakkiTip + Local/Global tabs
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
		expect(guestContainer.querySelector('[data-pakki-tip-key="tl.local"]')).not.toBeNull();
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
});
