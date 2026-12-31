/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createMockDriveFile } from './drive-file-fixture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PakkiVirtualList } from '../src/ui/PakkiVirtualList.js';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore, invalidatePakkiTimelineCache } from '../src/core/entity-store.js';
import { setAccount } from '../src/runtime/session.js';
import type { AccountWithToken } from '../src/runtime/session.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { matchPakkiReactRoute } from '../src/core/route-registry.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { pakkiStorage } from '../src/core/storage.js';
import { resetPakkiDriveLaunchersForTest } from '../src/drive/index.js';
import { pakkiReactionPicker, resetPakkiEmojiPickerRuntimeForTest, resetPakkiEmojiPickersForTest, setPakkiEmojiPickerRuntime } from '../src/emoji/index.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import { getPakkiPopupOrigin } from '../src/overlays/popup-anchor.js';
import * as messageItems from '../src/pages/chat/PakkiChatMessageItem.js';
import {
	PakkiChatListPage,
	PakkiChatMessageItem,
	PakkiChatRoomPage,
	PakkiChatRoutePage,
	formatFederatedDirectMessageText,
	formatGroupDirectMessageText,
	isFederatedDmRead,
	markFederatedDmRead,
	noteToUnifiedMessage,
	parsePakkiChatRoute,
	readChatDraft,
	registerPakkiChatRoutes,
	stripLeadingDirectMentions,
	writeChatDraft,
} from '../src/pages/chat/index.js';
import { clearPakkiChatListPeerSwrCache, getPakkiChatListPeerSwrEntryCount } from '../src/pages/chat/PakkiChatListPage.js';
import {
	applyChatReactionUpdate,
	beginFederatedDmReadAll,
	handleReadAllDirectMessagesEvent,
	isUnknownChatReactionPeerId,
	markAllFederatedDmRead,
	markFederatedDmUnread,
	reconcileFederatedChatMessageDiff,
	subscribeChatRoomRealtime,
} from '../src/pages/chat/pakki-chat-types.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiGlobalEventMap, PakkiSnapshot } from '../src/core/types.js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	el.setAttribute('data-pakki-react-route', 'true');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => { root.render(element); });
	roots.push(root);
	containers.push(el);
	return el;
}

async function flushMicrotasks(rounds = 4): Promise<void> {
	await act(async () => {
		for (let i = 0; i < rounds; i++) await Promise.resolve();
	});
}

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/chat',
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
			chatAvailable: true,
			chatAvailability: 'available',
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
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: true,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		realtimeMode: true,
		pollingInterval: 3,
		enablePullToRefresh: true,
		enableInfiniteScroll: true,
		enableHorizontalSwipe: false,
		useGroupedNotifications: true,
		chatSendOnEnter: false,
		chatShowSenderName: false,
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
	const listeners = new Set<() => void>();
	const globalListeners = new Map<keyof PakkiGlobalEventMap, Set<(payload: never) => void>>();

	const navigate = vi.fn((path: string) => {
		snapshot = { ...snapshot, fullPath: path };
		for (const listener of [...listeners]) listener();
	});

	const subscribeGlobalEvent = vi.fn(<K extends keyof PakkiGlobalEventMap>(
		event: K,
		listener: (payload: PakkiGlobalEventMap[K]) => void,
	) => {
		let set = globalListeners.get(event);
		if (!set) { set = new Set(); globalListeners.set(event, set); }
		set.add(listener as (payload: never) => void);
		return () => { set?.delete(listener as (payload: never) => void); };
	});

	const actions = {
		navigate,
		goBack: vi.fn(),
		openSignin: vi.fn(async () => {}),
		setPageMetadata: vi.fn(),
		markChatMessagesReadLocally: vi.fn(),
		refreshCurrentAccount: vi.fn(async () => {}),
		playSfx: vi.fn(),
		subscribeGlobalEvent,
		...actionOverrides,
	} as unknown as PakkiBridgeActions;

	const bridge: PakkiBridge = {
		subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
		getSnapshot: () => snapshot,
		actions,
		dispose: vi.fn(),
	};

	return { bridge, actions, navigate };
}

function makeStandaloneChurnBridge(
	snapshotOverrides: Partial<PakkiSnapshot> = {},
	actionOverrides: Partial<PakkiBridgeActions> = {},
) {
	let snapshot = makeSnapshot(snapshotOverrides);
	const listeners = new Set<() => void>();
	const globalListeners = new Map<keyof PakkiGlobalEventMap, Set<(payload: never) => void>>();

	const emitSnapshotChurn = (mutate?: (current: PakkiSnapshot) => PakkiSnapshot) => {
		const base = mutate ? mutate(snapshot) : snapshot;
		snapshot = {
			...base,
			user: base.user ? { ...base.user } : null,
		};
		for (const listener of [...listeners]) listener();
	};

	const navigate = vi.fn((path: string) => {
		emitSnapshotChurn((prev) => ({ ...prev, fullPath: path }));
	});

	const subscribeGlobalEvent = vi.fn(<K extends keyof PakkiGlobalEventMap>(
		event: K,
		listener: (payload: PakkiGlobalEventMap[K]) => void,
	) => {
		let set = globalListeners.get(event);
		if (!set) { set = new Set(); globalListeners.set(event, set); }
		set.add(listener as (payload: never) => void);
		return () => { set?.delete(listener as (payload: never) => void); };
	});

	const actions = {
		navigate,
		goBack: vi.fn(),
		openSignin: vi.fn(async () => {}),
		setPageMetadata: vi.fn(() => {
			emitSnapshotChurn();
		}),
		markChatMessagesReadLocally: vi.fn((scope: 'chat' | 'direct' | 'all' = 'all') => {
			emitSnapshotChurn((prev) => ({
				...prev,
				user: prev.user
					? {
						...prev.user,
						...(scope !== 'direct' ? { hasUnreadChatMessages: false } : {}),
						...(scope !== 'chat' ? { hasUnreadDirectMessages: false } : {}),
					}
					: null,
			}));
		}),
		refreshCurrentAccount: vi.fn(async () => {}),
		playSfx: vi.fn(),
		subscribeGlobalEvent,
		...actionOverrides,
	} as unknown as PakkiBridgeActions;

	const bridge: PakkiBridge = {
		subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
		getSnapshot: () => snapshot,
		actions,
		dispose: vi.fn(),
	};

	return {
		bridge,
		actions,
		switchViewer: (id: string) => emitSnapshotChurn((prev) => ({ ...prev, user: { ...prev.user!, id } })),
		emitUnrelatedSnapshotUpdate: () => emitSnapshotChurn((prev) => ({ ...prev, darkMode: !prev.darkMode })),
	};
}

function withProviders(node: React.ReactElement, bridge?: PakkiBridge): React.ReactElement {
	return createElement(
		PakkiHostProvider,
		{ bridge: bridge ?? makeTestBridge().bridge },
		createElement(
			PakkiMfmProvider,
			{ value: { localHost: 'example.com', localUrl: 'https://example.com' } },
			createElement(
				PakkiNoteProvider,
				{ value: { localHost: 'example.com', enableUrlPreview: false } },
				node,
				createElement(PakkiOverlayHost),
			),
		),
	);
}

function makeUserLite(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u-alice',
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

function makeUserDetailed(overrides: Partial<Misskey.entities.UserDetailedNotMe> = {}): Misskey.entities.UserDetailedNotMe {
	return {
		...makeUserLite(overrides),
		url: null,
		uri: null,
		movedTo: null,
		alsoKnownAs: null,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: null,
		lastFetchedAt: null,
		bannerUrl: null,
		bannerBlurhash: null,
		isLocked: false,
		isSilenced: false,
		isSuspended: false,
		description: null,
		location: null,
		birthday: null,
		lang: null,
		fields: [],
		verifiedLinks: [],
		followersCount: 1,
		followingCount: 1,
		notesCount: 1,
		pinnedNoteIds: [],
		pinnedNotes: [],
		pinnedPageId: null,
		pinnedPage: null,
		publicReactions: false,
		followingVisibility: 'public',
		followersVisibility: 'public',
		chatScope: 'everyone',
		roles: [],
		...overrides,
	} as Misskey.entities.UserDetailedNotMe;
}

function makeRoom(overrides: Partial<Misskey.entities.ChatRoom> = {}): Misskey.entities.ChatRoom {
	const owner = makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' });
	return {
		id: 'room-1',
		createdAt: '2026-03-10T09:00:00.000Z',
		ownerId: 'me-1',
		owner,
		name: 'General Room',
		description: 'Test chat room',
		isMuted: false,
		...overrides,
	};
}

function makeChatMessage(overrides: Partial<Misskey.entities.ChatMessage> = {}): Misskey.entities.ChatMessage {
	const alice = makeUserLite();
	return {
		id: 'cm-1',
		createdAt: '2026-03-15T10:00:00.000Z',
		fromUserId: alice.id,
		fromUser: alice,
		toUserId: 'me-1',
		toUser: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
		toRoomId: null,
		toRoom: null,
		text: 'Hello there',
		fileId: null,
		file: null,
		isRead: false,
		reactions: [],
		...overrides,
	};
}

function makeDirectNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	const remote = makeUserLite({ id: 'u-remote', username: 'bob', name: 'Bob', host: 'remote.example' });
	return {
		id: 'note-1',
		createdAt: '2026-03-15T11:00:00.000Z',
		text: '@viewer Federated hello',
		userId: remote.id,
		user: remote,
		visibility: 'specified',
		visibleUserIds: ['me-1', remote.id],
		reactionAcceptance: null,
		reactionEmojis: {},
		reactions: {},
		reactionCount: 0,
		renoteCount: 0,
		repliesCount: 0,
		files: [],
		...overrides,
	};
}

function makeChannelStub() {
	const handlers = new Map<string, Set<(payload: unknown) => void>>();
	const connection: PakkiChannelConnection = {
		on: vi.fn((event, cb) => {
			let set = handlers.get(event);
			if (!set) { set = new Set(); handlers.set(event, set); }
			set.add(cb);
		}),
		off: vi.fn((event, cb) => { handlers.get(event)?.delete(cb); }),
		send: vi.fn(),
		dispose: vi.fn(() => { handlers.clear(); }),
	};
	const emit = (event: string, payload?: unknown) => {
		for (const fn of [...(handlers.get(event) ?? [])]) fn(payload);
	};
	return { connection, emit };
}

function makeApiRuntime(
	requestImpl: (endpoint: string, params?: Record<string, unknown>) => Promise<unknown>,
) {
	const channels: Array<ReturnType<typeof makeChannelStub> & { channel: string; params?: Record<string, unknown> }> = [];
	const noteSubs = new Map<string, (type: string, body: unknown) => void>();
	const request = vi.fn(requestImpl) as unknown as PakkiApiRuntime['request'];
	const uploadFile = vi.fn(async (file: File) => ({
		id: `uploaded-${file.name}`,
		createdAt: '2026-03-15T12:00:00.000Z',
		name: file.name,
		type: file.type || 'image/png',
		md5: 'abc',
		size: 100,
		isSensitive: false,
		blurhash: null,
		properties: { width: 100, height: 100 },
		url: TINY_IMG,
		thumbnailUrl: TINY_IMG,
		comment: null,
		folderId: null,
		folder: null,
		userId: 'me-1',
		user: null,
	}));
	const connectChannel = vi.fn((channel: string, params?: Record<string, unknown>) => {
		const stub = makeChannelStub();
		channels.push({ ...stub, channel, params });
		return stub.connection;
	});
	const subscribeNote = vi.fn((noteId: string, onEvent: (type: string, body: unknown) => void) => {
		noteSubs.set(noteId, onEvent);
		return () => { noteSubs.delete(noteId); };
	});

	setPakkiApiRuntime({
		request,
		requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
		uploadFile,
		connectChannel,
		subscribeNote,
		sendStream: vi.fn(),
	});

	return {
		request: request as unknown as ReturnType<typeof vi.fn>,
		uploadFile,
		connectChannel,
		channels,
		noteSubs,
		emitNoteEvent: (noteId: string, type: string, body: unknown) => noteSubs.get(noteId)?.(type, body),
	};
}

describe('pakki-chat helpers & route wrappers', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) act(() => root.unmount());
		for (const el of containers.splice(0)) el.remove();
		window.localStorage.clear();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		resetPakkiApiRuntime();
		resetPakkiDriveLaunchersForTest();
		resetPakkiEmojiPickerRuntimeForTest();
		resetPakkiEmojiPickersForTest();
		setPakkiMotionEnabledGetter(null);
	});

	it('parses all chat route paths and registers React routes cleanly', () => {
		expect(parsePakkiChatRoute('/chat')).toEqual({ kind: 'list' });
		expect(parsePakkiChatRoute('/chat/user/u1?foo=1')).toEqual({ kind: 'room', mode: 'user', userId: 'u1' });
		expect(parsePakkiChatRoute('/chat/direct/u1%2Cu2')).toEqual({ kind: 'room', mode: 'direct', participants: 'u1,u2' });
		expect(parsePakkiChatRoute('/chat/room/r99')).toEqual({ kind: 'room', mode: 'room', roomId: 'r99' });
		expect(parsePakkiChatRoute('/chat/messages/m42')).toEqual({ kind: 'room', mode: 'messages', messageId: 'm42' });
		expect(parsePakkiChatRoute('/notes/123')).toBeNull();

		const dispose = registerPakkiChatRoutes();
		expect(matchPakkiReactRoute('/chat')?.entry.id).toBe('pakki-chat-list');
		expect(matchPakkiReactRoute('/chat/user/abc')?.params).toEqual({ userId: 'abc' });
		expect(matchPakkiReactRoute('/chat/direct/u1,u2')?.params).toEqual({ participants: 'u1,u2' });
		expect(matchPakkiReactRoute('/chat/room/r1')?.params).toEqual({ roomId: 'r1' });
		expect(matchPakkiReactRoute('/chat/messages/m1')?.params).toEqual({ messageId: 'm1' });
		dispose();
		expect(matchPakkiReactRoute('/chat')).toBeNull();
	});

	it('renders PakkiChatRoutePage for unauthenticated chat route and prompts signin', async () => {
		const { bridge, actions } = makeTestBridge({ user: null, fullPath: '/chat/user/u1' });
		const { request } = makeApiRuntime(async () => []);
		const el = mount(withProviders(createElement(PakkiChatRoutePage), bridge));
		await flushMicrotasks();

		expect(actions.openSignin).toHaveBeenCalledTimes(1);
		expect(request).not.toHaveBeenCalled();
		expect(el.textContent).toContain('Sign in required');
	});

	it('formats mentions, drafts, and federated read watermarks accurately', () => {
		const remote = { username: 'bob', host: 'remote.example' };
		const local = { username: 'alice', host: null };
		expect(formatFederatedDirectMessageText('hi there', remote)).toBe('@bob@remote.example hi there');
		expect(formatGroupDirectMessageText('group msg', [local, remote])).toBe('@alice @bob@remote.example group msg');
		expect(stripLeadingDirectMentions('@alice @bob@remote.example clean text', [local, remote])).toBe('clean text');

		writeChatDraft('me-1', 'user:u1', 'draft text', null);
		expect(readChatDraft('me-1', 'user:u1')?.text).toBe('draft text');
		markFederatedDmRead('me-1', 'u-remote', '2026-03-15T11:00:00.000Z');
		expect(isFederatedDmRead('me-1', 'u-remote', '2026-03-15T10:00:00.000Z')).toBe(true);
		expect(isFederatedDmRead('me-1', 'u-remote', '2026-03-15T12:00:00.000Z')).toBe(false);
	});
});

describe('PakkiChatListPage', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) act(() => root.unmount());
		for (const el of containers.splice(0)) el.remove();
		window.localStorage.clear();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		resetPakkiApiRuntime();
		resetPakkiDriveLaunchersForTest();
		setPakkiMotionEnabledGetter(null);
	});

	it('merges native chat history and federated direct notes sorted by time with unread badges and main stream updates', async () => {
		const userMsg = makeChatMessage({ id: 'cm-old', createdAt: '2026-03-15T09:00:00.000Z', text: 'Local old', isRead: false });
		const roomMsg = makeChatMessage({
			id: 'cm-room', createdAt: '2026-03-15T10:30:00.000Z', toUserId: null, toUser: null,
			toRoomId: 'room-1', toRoom: makeRoom(), text: 'Room msg', isRead: true,
		});
		const directNote = makeDirectNote({ id: 'note-latest', createdAt: '2026-03-15T11:00:00.000Z', text: '@viewer Federated newest' });

		let readAllParams: Record<string, unknown> | undefined;
		const { channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/rooms/invitations/inbox') return [];
			if (endpoint === 'chat/history') return params?.room ? [roomMsg] : [userMsg];
			if (endpoint === 'notes/direct-messages') return [directNote];
			if (endpoint === 'chat/read-all') { readAllParams = params; return {}; }
			return [];
		});
		const { bridge, actions } = makeTestBridge();
		const el = mount(withProviders(createElement(PakkiChatListPage), bridge));
		await flushMicrotasks();

		const items = Array.from(el.querySelectorAll<HTMLElement>('[data-pakki-chat-history-item]'));
		expect(items.map((item) => item.getAttribute('data-pakki-chat-history-item'))).toEqual([
			'user:u-remote',
			'room:room-1',
			'user:u-alice',
		]);
		expect(items[0]?.getAttribute('data-unread')).toBe('true');
		expect(items[1]?.getAttribute('data-unread')).toBe('false');
		expect(items[2]?.getAttribute('data-unread')).toBe('true');

		const mainChannel = channels.find((c) => c.channel === 'main');
		expect(mainChannel).toBeTruthy();

		// Incoming newChatMessage moves room-1 to top with unread badge
		await act(async () => {
			mainChannel?.emit('newChatMessage', makeChatMessage({
				id: 'cm-live', createdAt: '2026-03-15T12:00:00.000Z', toUserId: null, toUser: null,
				toRoomId: 'room-1', toRoom: makeRoom(), text: 'Live room update', isRead: false,
			}));
		});
		const updatedItems = Array.from(el.querySelectorAll<HTMLElement>('[data-pakki-chat-history-item]'));
		expect(updatedItems[0]?.getAttribute('data-pakki-chat-history-item')).toBe('room:room-1');
		expect(updatedItems[0]?.getAttribute('data-unread')).toBe('true');

		// Mark all as read calls chat/read-all and bridge markChatMessagesReadLocally
		const markReadBtn = el.querySelector<HTMLButtonElement>('[data-testid="chat-mark-all-read-btn"]');
		expect(markReadBtn).not.toBeNull();
		await act(async () => { markReadBtn?.click(); });
		await flushMicrotasks();
		expect(readAllParams).toEqual({ includeDirectMessages: true });
		expect(actions.markChatMessagesReadLocally).toHaveBeenCalledWith('all');
		expect(el.querySelector('[data-unread="true"]')).toBeNull();
		expect(isFederatedDmRead('me-1', directNote.userId, directNote.createdAt)).toBe(true);
	});

	it('syncs federated read state on readAllDirectMessages and allows mark-all-read when local chat is unavailable', async () => {
		const directNote = makeDirectNote({ createdAt: '2026-03-15T11:00:00.000Z' });
		let readAllParams: Record<string, unknown> | undefined;
		const { channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'notes/direct-messages') return [directNote];
			if (endpoint === 'chat/read-all') { readAllParams = params; return {}; }
			return [];
		});
		const { bridge, actions } = makeStandaloneChurnBridge({
			user: {
				...makeSnapshot().user!,
				chatAvailable: true,
				chatAvailability: 'unavailable',
				hasUnreadChatMessages: false,
				hasUnreadDirectMessages: true,
			},
		});
		const el = mount(withProviders(createElement(PakkiChatListPage), bridge));
		await flushMicrotasks();

		const markReadBtn = el.querySelector<HTMLButtonElement>('[data-testid="chat-mark-all-read-btn"]');
		expect(markReadBtn).not.toBeNull();
		expect(el.querySelector('[data-unread="true"]')).not.toBeNull();

		const mainChannel = channels.find((c) => c.channel === 'main');
		// Unrelated meUpdated with hasUnreadDirectMessages:false must not wipe local federated DM unread state
		await act(async () => {
			mainChannel?.emit('meUpdated', { hasUnreadDirectMessages: false });
		});
		expect(el.querySelector('[data-unread="true"]')).not.toBeNull();
		expect(isFederatedDmRead('me-1', directNote.userId, directNote.createdAt)).toBe(false);

		await act(async () => {
			mainChannel?.emit('readAllDirectMessages', undefined);
		});
		expect(el.querySelector('[data-unread="true"]')).toBeNull();
		expect(isFederatedDmRead('me-1', directNote.userId, directNote.createdAt)).toBe(true);

		// Still clickable when viewer has unread direct badge and local chat is disabled
		await act(async () => { markReadBtn?.click(); });
		await flushMicrotasks();
		expect(readAllParams).toEqual({ includeDirectMessages: true });
		expect(actions.markChatMessagesReadLocally).toHaveBeenCalledWith('all');
	});

	it('preserves unread state for delayed federated DMs and DMs arriving mid-mark-all-read even with global readAllDirectMessages echo', () => {
		const viewerId = 'me-delayed';
		// 1. Delayed federated DM: createdAt 900 arrives at 1200 after read-all at 1000
		markAllFederatedDmRead(viewerId, 1000);
		expect(isFederatedDmRead(viewerId, 'remote-1', 900)).toBe(true);
		markFederatedDmUnread(viewerId, 'remote-1', 900, 1200);
		expect(isFederatedDmRead(viewerId, 'remote-1', 800)).toBe(true);
		expect(isFederatedDmRead(viewerId, 'remote-1', 900)).toBe(false);
		markFederatedDmRead(viewerId, 'remote-1', 900);
		expect(isFederatedDmRead(viewerId, 'remote-1', 900)).toBe(true);

		// 2. Mid-flight mark-all-read race (HTTP 204 returns before WebSocket readAllDirectMessages echo across tabs)
		const tracker = beginFederatedDmReadAll(viewerId, 2000);
		markFederatedDmUnread(viewerId, 'remote-2', 1950, 2010);
		const finished = tracker.finish(true, 2020);
		expect(finished.hasIncoming).toBe(true);
		// Tab A listeners + Tab B listener (same shared storage) all receive the delayed echo within dispatch window
		expect(handleReadAllDirectMessagesEvent(viewerId, 2030)).toBe(false);
		expect(handleReadAllDirectMessagesEvent(viewerId, 2030)).toBe(false);
		expect(handleReadAllDirectMessagesEvent(viewerId, 2040)).toBe(false);
		expect(isFederatedDmRead(viewerId, 'remote-2', 1950)).toBe(false);
		expect(isFederatedDmRead(viewerId, 'remote-old', 1950)).toBe(true);

		// 3. Subsequent independent cross-device readAllDirectMessages clears everything cleanly
		expect(handleReadAllDirectMessagesEvent(viewerId, 2500)).toBe(true);
		expect(isFederatedDmRead(viewerId, 'remote-2', 1950)).toBe(true);

		// 3b. Cross-tab interleaved echo ordering: Tab A echo -> HTTP finish -> Tab B echo (and reverse)
		const interleavedA = beginFederatedDmReadAll(viewerId, 2600);
		markFederatedDmUnread(viewerId, 'remote-2b', 2550, 2610);
		expect(handleReadAllDirectMessagesEvent(viewerId, 2620)).toBe(false);
		expect(interleavedA.finish(true, 2630).hasIncoming).toBe(true);
		expect(handleReadAllDirectMessagesEvent(viewerId, 2640)).toBe(false);
		expect(isFederatedDmRead(viewerId, 'remote-2b', 2550)).toBe(false);
		expect(handleReadAllDirectMessagesEvent(viewerId, 2900)).toBe(true);
		expect(isFederatedDmRead(viewerId, 'remote-2b', 2550)).toBe(true);

		// 3c. Both tabs receive echo before HTTP finishes, then later cross-device event still clears
		const interleavedB = beginFederatedDmReadAll(viewerId, 2910);
		markFederatedDmUnread(viewerId, 'remote-2c', 2850, 2920);
		expect(handleReadAllDirectMessagesEvent(viewerId, 2930)).toBe(false);
		expect(handleReadAllDirectMessagesEvent(viewerId, 2940)).toBe(false);
		expect(interleavedB.finish(true, 2950).hasIncoming).toBe(true);
		expect(isFederatedDmRead(viewerId, 'remote-2c', 2850)).toBe(false);
		expect(handleReadAllDirectMessagesEvent(viewerId, 3200)).toBe(true);
		expect(isFederatedDmRead(viewerId, 'remote-2c', 2850)).toBe(true);

		// 4. Hidden chat room window does not clear unread override on incoming delayed peer DM,
		//    and acknowledges it once the tab returns to foreground via visibilitychange
		markAllFederatedDmRead(viewerId, 3300);
		const delayedNote = makeDirectNote({
			id: 'delayed-room-note',
			userId: 'remote-3',
			visibleUserIds: [viewerId],
			createdAt: new Date(3250).toISOString(),
		});
		const { channels, request } = makeApiRuntime(async () => []);
		const hiddenSpy = vi.spyOn(window.document, 'hidden', 'get').mockReturnValue(true);
		const unsubscribe = subscribeChatRoomRealtime({
			viewerEntity: { id: viewerId, username: 'me', host: null } as Misskey.entities.UserLite,
			canLocalChat: true,
			isDirectGroup: false,
			isFederated: true,
			directPeerIds: [],
			directPeersMap: new Map(),
			user: { id: 'remote-3', username: 'r3', host: 'remote.example' } as Misskey.entities.UserDetailed,
			room: null,
			bridge: null,
			onMessage: vi.fn(),
			onDeleted: vi.fn(),
			onReaction: vi.fn(),
		});
		try {
			markFederatedDmUnread(viewerId, 'remote-3', delayedNote.createdAt, 3400);
			channels.find((c) => c.channel === 'main')?.emit('mention', delayedNote);
			expect(isFederatedDmRead(viewerId, 'remote-3', delayedNote.createdAt)).toBe(false);
			expect(request).not.toHaveBeenCalledWith('notes/direct-messages', { userId: 'remote-3', limit: 1 }, undefined);

			hiddenSpy.mockReturnValue(false);
			window.document.dispatchEvent(new window.Event('visibilitychange'));
			expect(isFederatedDmRead(viewerId, 'remote-3', delayedNote.createdAt)).toBe(true);
			expect(request).toHaveBeenCalledWith('notes/direct-messages', { userId: 'remote-3', limit: 1 }, undefined);
		} finally {
			unsubscribe();
			hiddenSpy.mockRestore();
		}
	});

	it('delivers non-mention DM reply/renote stream events and deduplicates mention+reply for the same note', async () => {
		const replyOnlyNote = makeDirectNote({
			id: 'dm-reply-only',
			userId: 'remote-4',
			visibleUserIds: ['me-1'],
			text: 'reply without mention',
			createdAt: '2026-04-02T00:00:00.000Z',
		});
		const quoteNote = makeDirectNote({
			id: 'dm-quote-only',
			userId: 'remote-4',
			visibleUserIds: ['me-1'],
			text: 'quoted dm',
			createdAt: '2026-04-02T00:01:00.000Z',
		});
		const onMessage = vi.fn();
		const { channels, request } = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'users/show') return [{ id: 'remote-4', username: 'r4', host: 'remote.example' }];
			return [];
		});

		const unsubscribe = subscribeChatRoomRealtime({
			viewerEntity: { id: 'me-1', username: 'me', host: null } as Misskey.entities.UserLite,
			canLocalChat: true,
			isDirectGroup: false,
			isFederated: true,
			directPeerIds: [],
			directPeersMap: new Map(),
			user: { id: 'remote-4', username: 'r4', host: 'remote.example' } as Misskey.entities.UserDetailed,
			room: null,
			bridge: null,
			onMessage,
			onDeleted: vi.fn(),
			onReaction: vi.fn(),
		});
		try {
			const mainChannel = channels.find((c) => c.channel === 'main');
			// Emitting both mention and reply for the same DM note must process once
			mainChannel?.emit('mention', replyOnlyNote);
			mainChannel?.emit('reply', replyOnlyNote);
			// Pure renote/quote without mention still delivers once
			mainChannel?.emit('renote', quoteNote);
			expect(onMessage).toHaveBeenCalledTimes(2);
			expect(onMessage.mock.calls.map(([msg]) => msg.id)).toEqual(['dm-reply-only', 'dm-quote-only']);
			const ackCalls = request.mock.calls.filter(([ep]) => ep === 'notes/direct-messages');
			expect(ackCalls).toHaveLength(2);
		} finally {
			unsubscribe();
		}

		// PakkiChatListPage also receives reply-only DM notes and deduplicates mention+reply
		const listRuntime = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'users/show') return [{ id: 'remote-4', username: 'r4', host: 'remote.example' }];
			return [];
		});
		const { bridge } = makeStandaloneChurnBridge();
		const el = mount(withProviders(createElement(PakkiChatListPage), bridge));
		await flushMicrotasks();
		const listMain = listRuntime.channels.find((c) => c.channel === 'main');
		await act(async () => {
			listMain?.emit('reply', replyOnlyNote);
			listMain?.emit('mention', replyOnlyNote);
			await flushMicrotasks();
		});
		expect(el.textContent).toContain('reply without mention');
		expect(el.querySelectorAll('[data-unread="true"]')).toHaveLength(1);
	});

	it('keeps the badge and messages unread on failure and lets the viewer retry once', async () => {
		const pending = Promise.withResolvers<void>();
		const retry = Promise.withResolvers<void>();
		const readAll = vi.fn().mockReturnValueOnce(pending.promise).mockReturnValueOnce(retry.promise);
		const note = makeDirectNote();
		makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/read-all') return readAll();
			if (endpoint === 'chat/history' && !params?.room) return [makeChatMessage()];
			if (endpoint === 'notes/direct-messages') return [note];
			return [];
		});
		const { bridge, actions } = makeStandaloneChurnBridge({ user: { ...makeSnapshot().user!, hasUnreadChatMessages: true } });
		const el = mount(withProviders(createElement(PakkiChatListPage), bridge));
		const button = () => el.querySelector<HTMLButtonElement>('[data-testid="chat-mark-all-read-btn"]');
		expect(button()?.disabled).toBe(true);
		await flushMicrotasks();
		expect(bridge.getSnapshot().user?.hasUnreadChatMessages).toBe(true);
		await act(async () => { button()!.click(); button()!.click(); });
		expect(readAll).toHaveBeenCalledTimes(1);
		expect(button()?.disabled).toBe(true);
		expect(el.querySelectorAll('[data-unread="true"]')).toHaveLength(2);
		await act(async () => pending.reject(new Error('API error 500')));
		expect(el.querySelector('[role="alert"]')?.textContent).toContain('API error 500');
		expect(window.document.body.textContent).not.toContain('Done');
		expect(button()?.disabled).toBe(false);
		expect(actions.markChatMessagesReadLocally).not.toHaveBeenCalled();
		expect(actions.refreshCurrentAccount).not.toHaveBeenCalled();
		expect(el.querySelectorAll('[data-unread="true"]')).toHaveLength(2);
		expect(isFederatedDmRead('me-1', note.userId, note.createdAt)).toBe(false);
		await act(async () => button()!.click());
		expect(readAll).toHaveBeenCalledTimes(2);
		expect(el.querySelector('[role="alert"]')).toBeNull();
		expect(button()?.disabled).toBe(true);
		await act(async () => retry.resolve());
		expect(bridge.getSnapshot().user?.hasUnreadChatMessages).toBe(false);
		expect(el.querySelector('[data-unread="true"]')).toBeNull();
		expect(button()).toBeNull();
		expect(window.document.body.textContent).toContain('Done');
	});

	it('only marks entries present at click time, preserving newer local and group messages plus invitations', async () => {
		const pending = Promise.withResolvers<void>();
		const group = makeDirectNote({ visibleUserIds: ['me-1', 'u-alice', 'u-remote'] });
		const { channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/read-all') return pending.promise;
			if (endpoint === 'chat/history') return params?.room ? [makeChatMessage({ id: 'room-msg', toRoomId: 'room-1', toRoom: makeRoom() })] : [makeChatMessage()];
			if (endpoint === 'notes/direct-messages') return [group];
			if (endpoint === 'users/show') return [makeUserDetailed()];
			return [];
		});
		const { bridge, actions } = makeStandaloneChurnBridge({ user: { ...makeSnapshot().user!, hasUnreadChatMessages: true } });
		const el = mount(withProviders(createElement(PakkiChatListPage), bridge));
		await flushMicrotasks();
		expect(el.querySelectorAll('[data-unread="true"]')).toHaveLength(3);
		await act(async () => el.querySelector<HTMLButtonElement>('[data-testid="chat-mark-all-read-btn"]')!.click());
		const main = channels.find(c => c.channel === 'main')!;
		const newer = '2026-03-15T13:00:00.000Z';
		await act(async () => {
			main.emit('newChatMessage', makeChatMessage({ id: 'cm-new', createdAt: newer }));
			main.emit('mention', { ...group, id: 'note-new', createdAt: newer });
			main.emit('chatRoomInvitationReceived', { id: 'invite', roomId: 'room-2', room: makeRoom({ id: 'room-2', name: 'Pending invitation' }) });
		});
		await act(async () => pending.resolve());
		expect(actions.markChatMessagesReadLocally).not.toHaveBeenCalled();
		expect(bridge.getSnapshot().user?.hasUnreadChatMessages).toBe(true);
		expect(el.textContent).toContain('Pending invitation');
		expect(el.querySelector('[data-pakki-chat-history-item="room:room-1"]')?.getAttribute('data-unread')).toBe('false');
		expect(el.querySelectorAll('[data-unread="true"]')).toHaveLength(2);
		expect(isFederatedDmRead('me-1', 'group:u-alice,u-remote', group.createdAt)).toBe(true);
		expect(isFederatedDmRead('me-1', 'group:u-alice,u-remote', newer)).toBe(false);
	});

	it('ignores an old read-all response after switching accounts', async () => {
		const pending = Promise.withResolvers<void>();
		makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/read-all') return pending.promise;
			if (endpoint === 'chat/history' && !params?.room) return [makeChatMessage()];
			return [];
		});
		const { bridge, actions, switchViewer } = makeStandaloneChurnBridge();
		const el = mount(withProviders(createElement(PakkiChatListPage), bridge));
		await flushMicrotasks();
		const button = () => el.querySelector<HTMLButtonElement>('[data-testid="chat-mark-all-read-btn"]');
		await act(async () => button()!.click());
		await act(async () => switchViewer('me-2'));
		await act(async () => pending.resolve());
		expect(button()?.disabled).toBe(false);
		expect(actions.markChatMessagesReadLocally).not.toHaveBeenCalled();
		expect(window.document.querySelector('[role="status"]')).toBeNull();
		expect(el.querySelector('[data-unread="true"]')).not.toBeNull();
	});

	it('handles pickUserWithOptions start DM, create room modal, invitations join, and room tabs', async () => {
		const pickedUser = makeUserLite({ id: 'u-picked', username: 'charlie', name: 'Charlie' });
		const invRoom = makeRoom({ id: 'room-inv', name: 'Invited Room' });
		const createdRoom = makeRoom({ id: 'room-created', name: 'New Room' });
		const pickUserWithOptions = vi.fn(async () => pickedUser);

		const { request } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/rooms/invitations/inbox') {
				return [{ id: 'inv-1', createdAt: '2026-03-15T08:00:00.000Z', userId: 'me-1', user: makeUserLite({ id: 'me-1' }), roomId: invRoom.id, room: invRoom }];
			}
			if (endpoint === 'chat/history') return [];
			if (endpoint === 'notes/direct-messages') return [];
			if (endpoint === 'chat/rooms/join') return {};
			if (endpoint === 'chat/rooms/create') return createdRoom;
			if (endpoint === 'chat/rooms/joining') return [{ id: 'mem-1', createdAt: '2026-03-10T00:00:00.000Z', userId: 'me-1', roomId: 'room-1', room: makeRoom() }];
			if (endpoint === 'chat/rooms/owned') return [makeRoom()];
			if (endpoint === 'chat/messages/search' && params?.query) return [makeChatMessage({ text: 'Match query' })];
			return [];
		});

		const onNavigate = vi.fn();
		const { bridge } = makeTestBridge({}, { pickUserWithOptions });
		const el = mount(withProviders(createElement(PakkiChatListPage, { onNavigate }), bridge));
		await flushMicrotasks();

		// Start DM via pickUserWithOptions -> /chat/user/u-picked
		await act(async () => {
			el.querySelector<HTMLButtonElement>('[data-testid="chat-start-dm-btn"]')?.click();
		});
		await flushMicrotasks();
		expect(pickUserWithOptions).toHaveBeenCalledWith({ includeSelf: false, localOnly: false });
		expect(onNavigate).toHaveBeenCalledWith('/chat/user/u-picked');

		// Accept invitation -> chat/rooms/join -> /chat/room/room-inv
		const joinBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Join');
		await act(async () => { joinBtn?.click(); });
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/rooms/join', { roomId: 'room-inv' }, undefined);
		expect(onNavigate).toHaveBeenCalledWith('/chat/room/room-inv');

		// Create room modal
		await act(async () => {
			el.querySelector<HTMLButtonElement>('[data-testid="chat-create-room-btn"]')?.click();
		});
		await flushMicrotasks();
		const nameInput = window.document.querySelector<HTMLInputElement>('input[name="roomName"]');
		expect(nameInput).not.toBeNull();
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
			setter?.call(nameInput, 'New Room');
			nameInput?.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		await act(async () => {
			const doneBtn = Array.from(window.document.querySelectorAll('button')).find((b) => b.textContent?.includes('Done'));
			expect(doneBtn).toBeDefined();
			doneBtn?.click();
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/rooms/create', { name: 'New Room', description: undefined }, undefined);
		expect(onNavigate).toHaveBeenCalledWith('/chat/room/room-created');

		// Switch to Joined rooms tab
		const joinedTab = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Joined rooms'));
		await act(async () => { joinedTab?.click(); });
		await flushMicrotasks();
		expect(el.textContent).toContain('General Room');
	});

	it('hides room tabs and shows readonly/unavailable banner per chatAvailability policy', async () => {
		makeApiRuntime(async (endpoint) => (endpoint === 'notes/direct-messages' ? [] : []));
		const { bridge } = makeTestBridge({
			user: {
				id: 'me-1', username: 'viewer', name: 'Viewer', avatarUrl: TINY_IMG,
				followingCount: 0, followersCount: 0, chatAvailable: false, chatAvailability: 'unavailable',
				hasUnreadNotification: false, unreadNotificationsCount: 0, hasUnreadChatMessages: false,
			},
		});
		const el = mount(withProviders(createElement(PakkiChatListPage), bridge));
		await flushMicrotasks();

		expect(el.textContent).toContain('Chat unavailable.');
		expect(el.textContent).not.toContain('Joined rooms');
		expect(el.querySelector('[data-testid="chat-create-room-btn"]')).toBeNull();
	});
});

describe('PakkiChatRoomPage & PakkiChatMessageItem', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		setPakkiEmojiPickerRuntime({ customEmojis: [], additionalUnicodeEmojiIndexes: {} });
	});

	afterEach(() => {
		for (const root of roots.splice(0)) act(() => root.unmount());
		for (const el of containers.splice(0)) el.remove();
		window.localStorage.clear();
		clearPakkiOverlaysForTest();
		clearPakkiEntityStore();
		resetPakkiApiRuntime();
		resetPakkiDriveLaunchersForTest();
		resetPakkiEmojiPickerRuntimeForTest();
		resetPakkiEmojiPickersForTest();
		setPakkiMotionEnabledGetter(null);
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	function typeText(textarea: HTMLTextAreaElement, next: string) {
		act(() => {
			Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set?.call(textarea, next);
			textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
	}

	it('skips rendering the existing message rows during input and coalesces draft writes', async () => {
		const peer = makeUserDetailed();
		const messages = Array.from({ length: 20 }, (_, i) => makeChatMessage({ id: `m-${i}` }));
		const { channels } = makeApiRuntime(async endpoint => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'chat/messages/user-timeline') return messages;
			return [];
		});
		const renderRow = vi.spyOn(messageItems, 'PakkiChatMessageItem');
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id })));
		await flushMicrotasks();
		expect(renderRow.mock.calls.length).toBeGreaterThan(0);
		expect(renderRow.mock.calls.length).toBeLessThan(20);
		expect(el.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('20');
		renderRow.mockClear();
		const read = vi.spyOn(pakkiStorage, 'getJson');
		const write = vi.spyOn(pakkiStorage, 'setJson');
		const calls = (spy: typeof read | typeof write) => spy.mock.calls.filter(([key]) => key === 'chatMessageDrafts:me-1').length;
		const input = el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		vi.useFakeTimers();
		for (const letter of 'hello') typeText(input, input.value + letter);
		expect(input.value).toBe('hello');
		expect(renderRow).not.toHaveBeenCalled();
		expect([calls(read), calls(write)]).toEqual([0, 0]);
		act(() => { vi.advanceTimersByTime(350); });
		expect([calls(read), calls(write)]).toEqual([1, 1]);
		expect(readChatDraft('me-1', `user:${peer.id}`)?.text).toBe('hello');
		act(() => channels.find(c => c.channel === 'chatUser')?.emit('message', makeChatMessage({ id: 'new', text: 'Live update' })));
		expect(renderRow.mock.calls.map(([props]) => props.message.id)).toEqual(['new']);
		expect(el.textContent).toContain('Live update');
		expect(input.value).toBe('hello');
	});

	it('updates only the reacted direct message and keeps the date boundary correct after deletion', async () => {
		const peer = makeUserDetailed({ id: 'u-remote', host: 'remote.example' });
		const messages = Array.from({ length: 8 }, (_, i) => makeDirectNote({
			id: `dm-${i}`,
			createdAt: new Date(Date.UTC(2026, 2, i === 7 ? 14 : 15, 10, 20 - i)).toISOString(),
		}));
		const { noteSubs } = makeApiRuntime(async endpoint => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'notes/direct-messages') return messages;
			return [];
		});
		const renderRow = vi.spyOn(messageItems, 'PakkiChatMessageItem');
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id })));
		await flushMicrotasks();
		const row = el.querySelector('[data-pakki-chat-message="dm-3"]')!;
		expect(el.querySelectorAll('[data-pakki-date-separator]')).toHaveLength(1);
		for (const type of ['reacted', 'unreacted']) {
			renderRow.mockClear();
			act(() => noteSubs.get('dm-3')!(type, { userId: peer.id, reaction: '👍' }));
			expect(renderRow.mock.calls.map(([props]) => props.message.id)).toEqual(['dm-3']);
			expect(el.querySelector('[data-pakki-chat-message="dm-3"]')).toBe(row);
			expect(row.querySelectorAll('[data-pakki-chat-reaction="👍"]')).toHaveLength(type === 'reacted' ? 1 : 0);
		}
		act(() => noteSubs.get('dm-7')!('deleted', {}));
		expect(el.querySelectorAll('[data-pakki-date-separator]')).toHaveLength(0);
	});

	it('keeps composing Enter local and flushes unsent changes on pagehide or unmount', async () => {
		const peer = makeUserDetailed();
		const { request } = makeApiRuntime(async endpoint => endpoint === 'users/show' ? peer : []);
		const { bridge } = makeTestBridge({ chatSendOnEnter: true });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id }), bridge));
		await flushMicrotasks();
		const input = el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		typeText(input, '输入');
		act(() => { input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })); });
		expect(request.mock.calls.some(([endpoint]) => endpoint === 'chat/messages/create-to-user')).toBe(false);
		window.dispatchEvent(new window.Event('pagehide'));
		expect(readChatDraft('me-1', `user:${peer.id}`)?.text).toBe('输入');
		typeText(input, '输入完成');
		act(() => roots.pop()!.unmount());
		expect(readChatDraft('me-1', `user:${peer.id}`)?.text).toBe('输入完成');
	});

	it('retains a failed send and cancels the pending draft write on a successful retry', async () => {
		const peer = makeUserDetailed();
		let attempts = 0;
		makeApiRuntime(async endpoint => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'chat/messages/create-to-user') {
				if (++attempts === 1) throw new Error('offline');
				return makeChatMessage({ id: 'sent' });
			}
			return [];
		});
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id })));
		await flushMicrotasks();
		const input = el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		const send = el.querySelector<HTMLButtonElement>('[data-testid="chat-send-button"]')!;
		vi.useFakeTimers();
		typeText(input, 'first');
		await act(async () => { send.click(); });
		act(() => { vi.advanceTimersByTime(350); });
		expect(input.value).toBe('first');
		expect(readChatDraft('me-1', `user:${peer.id}`)?.text).toBe('first');
		typeText(input, 'retry');
		await act(async () => { send.click(); });
		expect(input.value).toBe('');
		expect(readChatDraft('me-1', `user:${peer.id}`)).toBeNull();
		act(() => { vi.advanceTimersByTime(350); });
		expect(readChatDraft('me-1', `user:${peer.id}`)).toBeNull();
	});

	it('keeps drafts and attachments separate when switching accounts in an open direct group', async () => {
		const peers = [makeUserDetailed({ id: 'c' }), makeUserDetailed({ id: 'd' })];
		makeApiRuntime(async (endpoint) => endpoint === 'users/show' ? peers : []);
		const file = createMockDriveFile({ id: 'file-1', name: 'private.png', type: 'image/png', url: TINY_IMG, thumbnailUrl: TINY_IMG, isSensitive: false, comment: null });
		const { bridge, switchViewer } = makeStandaloneChurnBridge({}, { pickDriveFiles: async () => [file] });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { participants: 'd,c' }), bridge));
		const input = () => el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		const attachment = () => el.querySelector('[data-testid="chat-attached-file"]');
		await flushMicrotasks();
		await act(async () => {
			Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set?.call(input(), 'A only');
			input().dispatchEvent(new window.Event('input', { bubbles: true }));
			el.querySelector<HTMLButtonElement>('[data-testid="chat-drive-button"]')!.click();
		});
		expect(attachment()?.textContent).toContain(file.name);
		await act(async () => { switchViewer('me-2'); });
		expect(input().value).toBe('');
		expect(attachment()).toBeNull();
		await act(async () => { switchViewer('me-1'); });
		expect(input().value).toBe('A only');
		expect(attachment()?.textContent).toContain(file.name);
	});

	it('ignores an attachment picked for the previous account while the same room is open', async () => {
		const room = makeRoom();
		makeApiRuntime(async (endpoint) => endpoint === 'chat/rooms/show' ? room : []);
		const pick = Promise.withResolvers<Misskey.entities.DriveFile[]>();
		const { bridge, switchViewer } = makeStandaloneChurnBridge({}, { pickDriveFiles: () => pick.promise });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { roomId: room.id }), bridge));
		await flushMicrotasks();
		await act(async () => { el.querySelector<HTMLButtonElement>('[data-testid="chat-drive-button"]')!.click(); });
		await act(async () => { switchViewer('me-2'); });
		await act(async () => {
			pick.resolve([createMockDriveFile({ id: 'private', name: 'private.png', type: 'image/png', url: TINY_IMG, thumbnailUrl: TINY_IMG, isSensitive: false, comment: null })]);
		});
		expect(el.querySelector('[data-testid="chat-attached-file"]')).toBeNull();
		expect(readChatDraft('me-2', `room:${room.id}`)).toBeNull();
	});

	it('does not resubscribe to direct notes when older messages arrive after leaving the conversation', async () => {
		const peer = makeUserDetailed({ id: 'u-remote', host: 'remote.example' });
		const older = Promise.withResolvers<Misskey.entities.Note[]>();
		const { noteSubs, request } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint !== 'notes/direct-messages') return [];
			if (params?.untilId) return older.promise;
			return Array.from({ length: 20 }, (_, i) => makeDirectNote({ id: `current-${i}` }));
		});
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id })));
		await flushMicrotasks();
		expect(noteSubs.size).toBe(20);
		act(() => el.querySelector<HTMLButtonElement>('[data-testid="chat-load-more-btn"]')!.click());
		const signal = request.mock.calls.find(([endpoint, params]) => endpoint === 'notes/direct-messages' && params?.untilId)?.[2];
		expect(signal?.aborted).toBe(false);
		act(() => roots.pop()!.unmount());
		expect(signal.aborted).toBe(true);
		expect(noteSubs.size).toBe(0);
		await act(async () => {
			older.resolve(Array.from({ length: 30 }, (_, i) => makeDirectNote({ id: `older-${i}` })));
		});
		expect(noteSubs.size).toBe(0);
	});

	async function startPendingDirectSend(actions: Partial<PakkiBridgeActions> = {}) {
		const peer = makeUserDetailed({ id: 'u-remote', host: 'remote.example' });
		const key = `user:${peer.id}`;
		const sent = Promise.withResolvers<{ createdNote: Misskey.entities.Note }>();
		const { noteSubs, request } = makeApiRuntime(async endpoint => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'notes/create') return sent.promise;
			return [];
		});
		writeChatDraft('me-1', key, 'sending', null);
		const { bridge, switchViewer } = makeStandaloneChurnBridge({}, actions);
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id }), bridge));
		await flushMicrotasks();
		act(() => el.querySelector<HTMLButtonElement>('[data-testid="chat-send-button"]')!.click());
		expect(request).toHaveBeenCalledWith(
			'notes/create',
			expect.objectContaining({ visibleUserIds: [peer.id] }),
			undefined,
			undefined,
			{ idempotencyKey: expect.any(String) },
		);
		return { el, key, noteSubs, sent, switchViewer };
	}

	it.each([null, 'next message'])('keeps the new account and any newer draft intact after a late send (new draft %s)', async (nextDraft) => {
		const { el, key, noteSubs, sent, switchViewer } = await startPendingDirectSend();
		writeChatDraft('me-2', key, 'other account', null);
		await act(async () => { switchViewer('me-2'); });
		if (nextDraft) writeChatDraft('me-1', key, nextDraft, null);
		await act(async () => { sent.resolve({ createdNote: makeDirectNote({ id: 'sent' }) }); });
		expect(readChatDraft('me-1', key)?.text ?? null).toBe(nextDraft);
		expect(el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!.value).toBe('other account');
		expect(noteSubs.size).toBe(0);
	});

	it('preserves the next message typed while a direct send is pending', async () => {
		const { el, key, noteSubs, sent } = await startPendingDirectSend();
		const textarea = el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		typeText(textarea, 'second message');
		await act(async () => { sent.resolve({ createdNote: makeDirectNote({ id: 'sent' }) }); });
		expect(textarea.value).toBe('second message');
		expect(readChatDraft('me-1', key)?.text).toBe('second message');
		expect(noteSubs.has('sent')).toBe(true);
	});

	it('preserves the next attachment if the picker and send finish together', async () => {
		const file = createMockDriveFile({ id: 'next', name: 'next.png', type: 'image/png', url: TINY_IMG, thumbnailUrl: TINY_IMG, isSensitive: false, comment: null });
		const { el, key, sent } = await startPendingDirectSend({ pickDriveFiles: async () => [file] });
		await act(async () => {
			el.querySelector<HTMLButtonElement>('[data-testid="chat-drive-button"]')!.click();
			sent.resolve({ createdNote: makeDirectNote({ id: 'sent' }) });
		});
		expect(el.querySelector('[data-testid="chat-attached-file"]')?.textContent).toContain(file.name);
		expect(readChatDraft('me-1', key)).toMatchObject({ text: '', file: { id: file.id } });
	});

	it('leaves unowned legacy drafts and read marks untouched and does not restore them', async () => {
		const drafts = JSON.stringify({ 'user:u-remote': { data: { text: 'legacy', file: null } } });
		const reads = JSON.stringify({ 'u-remote': Date.parse('2026-03-16T00:00:00Z') });
		window.localStorage.setItem('chatMessageDrafts', drafts);
		window.localStorage.setItem('federatedDmLastRead', reads);
		const peer = makeUserDetailed({ id: 'u-remote', host: 'remote.example' });
		const note = makeDirectNote();
		const me = makeUserLite({ id: 'me-1' });
		expect(noteToUnifiedMessage(note, me, peer).isRead).toBe(false);
		makeApiRuntime(async (endpoint) => endpoint === 'users/show' ? peer : [note]);
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id })));
		await flushMicrotasks();
		expect(el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!.value).toBe('');
		expect(noteToUnifiedMessage(note, me, peer).isRead).toBe(true);
		const other = makeUserLite({ id: 'me-2' });
		expect(noteToUnifiedMessage({ ...note, visibleUserIds: [other.id, peer.id] }, other, peer).isRead).toBe(false);
		expect(window.localStorage.getItem('chatMessageDrafts')).toBe(drafts);
		expect(window.localStorage.getItem('federatedDmLastRead')).toBe(reads);
	});

	it('gates /chat/room and /chat/messages when chatAvailability is unavailable and warns on federation none', async () => {
		const { request } = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'users/show') return makeUserDetailed({ id: 'u-remote', username: 'bob', host: 'remote.example' });
			if (endpoint === 'notes/direct-messages') return [];
			return [];
		});
		const { bridge } = makeTestBridge({
			federation: 'none',
			user: {
				id: 'me-1', username: 'viewer', name: 'Viewer', avatarUrl: TINY_IMG,
				followingCount: 0, followersCount: 0, chatAvailable: false, chatAvailability: 'unavailable',
				hasUnreadNotification: false, unreadNotificationsCount: 0, hasUnreadChatMessages: false,
			},
		});

		const roomEl = mount(withProviders(createElement(PakkiChatRoomPage, { roomId: 'r-1' }), bridge));
		await flushMicrotasks();
		expect(request).not.toHaveBeenCalled();
		expect(roomEl.textContent).toContain('Not found');

		const msgEl = mount(withProviders(createElement(PakkiChatRoomPage, { messageId: 'm-1' }), bridge));
		await flushMicrotasks();
		expect(msgEl.textContent).toContain('Not found');

		const fedEl = mount(withProviders(createElement(PakkiChatRoomPage, { userId: 'u-remote' }), bridge));
		await flushMicrotasks();
		expect(fedEl.textContent).toContain('Chat unavailable in other account.');
		expect(fedEl.querySelector('[data-testid="chat-composer-textarea"]')).toBeNull();
	});

	it('supports 1:1 user mode reversed container, pagination, date separators, live stream, Enter send, drive attach, and emoji picker', async () => {
		const peer = makeUserDetailed({ id: 'u-alice', username: 'alice', name: 'Alice' });
		const page1 = Array.from({ length: 20 }, (_, i) => makeChatMessage({
			id: `cm-${20 - i}`,
			createdAt: new Date(Date.UTC(2026, 2, i === 0 ? 15 : 14, 10, 20 - i)).toISOString(),
			text: `Message ${20 - i}`,
		}));
		const olderMsg = makeChatMessage({ id: 'cm-0', createdAt: '2026-03-13T09:00:00.000Z', text: 'Older history' });
		const pickedDriveFile = createMockDriveFile({
			id: 'file-drive-1', name: 'photo.png', type: 'image/png', url: TINY_IMG, thumbnailUrl: TINY_IMG, isSensitive: false, comment: null,
		});

		const { request, channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'chat/messages/user-timeline') {
				if (params?.untilId) return [olderMsg];
				if (params?.limit === 1) return [];
				return page1;
			}
			if (endpoint === 'notes/direct-messages') return [];
			if (endpoint === 'chat/messages/create-to-user') {
				return makeChatMessage({
					id: 'cm-created',
					createdAt: '2026-03-15T12:00:00.000Z',
					fromUserId: 'me-1',
					fromUser: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
					toUserId: peer.id,
					text: String(params?.text ?? ''),
					fileId: params?.fileId ? String(params.fileId) : null,
				});
			}
			return [];
		});

		const pickDriveFiles = vi.fn(async () => [pickedDriveFile]);
		const { bridge, actions } = makeTestBridge({ chatSendOnEnter: true }, { pickDriveFiles });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: 'u-alice' }), bridge));
		await flushMicrotasks();

		// Reversed container + _pageContainer structure matching pakki-surfaces.scss
		expect(el.querySelector('._pageContainer')).not.toBeNull();
		expect(el.querySelector('._pageScrollableReversed')).not.toBeNull();
		expect(el.querySelectorAll('[data-pakki-date-separator]').length).toBeGreaterThanOrEqual(1);
		expect(actions.markChatMessagesReadLocally).toHaveBeenCalled();

		// Load older button prepends older messages
		const loadMoreBtn = el.querySelector<HTMLButtonElement>('[data-testid="chat-load-more-btn"]');
		expect(loadMoreBtn).not.toBeNull();
		await act(async () => { loadMoreBtn?.click(); });
		await flushMicrotasks();
		expect(el.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('21');
		expect(request).toHaveBeenCalledWith('chat/messages/user-timeline', expect.objectContaining({ untilId: expect.any(String) }), expect.anything());

		// Live message on chatUser channel appends and marks read locally
		const chatUserChannel = channels.find((c) => c.channel === 'chatUser');
		expect(chatUserChannel?.params).toEqual({ otherId: 'u-alice' });
		await act(async () => {
			chatUserChannel?.emit('message', makeChatMessage({ id: 'cm-live-2', createdAt: '2026-03-15T11:30:00.000Z', text: 'Incoming live DM' }));
		});
		await flushMicrotasks();
		expect(el.textContent).toContain('Incoming live DM');

		// Pick drive file, open emoji picker popover, choose emoji, send on Enter
		await act(async () => { el.querySelector<HTMLButtonElement>('[data-testid="chat-drive-button"]')?.click(); });
		await flushMicrotasks();
		expect(el.querySelector('[data-testid="chat-attached-file"]')?.textContent).toContain('photo.png');

		await act(async () => { el.querySelector<HTMLButtonElement>('[data-testid="chat-emoji-button"]')?.click(); });
		expect(el.querySelector('[data-testid="chat-emoji-popover"]')).not.toBeNull();

		const emojiOption = el.querySelector<HTMLButtonElement>('[data-testid="chat-emoji-popover"] button[data-emoji]');
		if (emojiOption) {
			await act(async () => { emojiOption.click(); });
		}

		const textarea = el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
			setter?.call(textarea, 'Hello from Enter');
			textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		await act(async () => {
			textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('chat/messages/create-to-user', {
			toUserId: 'u-alice',
			text: 'Hello from Enter',
			fileId: 'file-drive-1',
		}, undefined, undefined, { idempotencyKey: expect.any(String) });
		expect(el.textContent).toContain('Hello from Enter');
		expect(readChatDraft('me-1', 'user:u-alice')).toBeNull();
	});

	it('respects chatSendOnEnter false (Ctrl+Enter sends) and enforces single file attachment on upload', async () => {
		const peer = makeUserDetailed({ id: 'u-alice', username: 'alice', name: 'Alice' });
		const { request, uploadFile } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'chat/messages/user-timeline') return [];
			if (endpoint === 'notes/direct-messages') return [];
			if (endpoint === 'chat/messages/create-to-user') {
				return makeChatMessage({
					id: 'cm-ctrl',
					createdAt: '2026-03-15T12:00:00.000Z',
					fromUserId: 'me-1',
					fromUser: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
					toUserId: peer.id,
					text: String(params?.text ?? ''),
					fileId: params?.fileId ? String(params.fileId) : null,
				});
			}
			return [];
		});
		const { bridge } = makeTestBridge({ chatSendOnEnter: false });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: 'u-alice' }), bridge));
		await flushMicrotasks();

		const fileInput = el.querySelector<HTMLInputElement>('[data-testid="chat-file-input"]')!;
		const f1 = new window.File(['a'], 'first.png', { type: 'image/png' });
		const f2 = new window.File(['b'], 'second.png', { type: 'image/png' });
		Object.defineProperty(fileInput, 'files', { configurable: true, value: [f1, f2] });
		await act(async () => {
			fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));
		});
		await flushMicrotasks();
		expect(uploadFile).not.toHaveBeenCalled();
		expect(window.document.body.textContent).toContain('Only one file can be attached.');

		Object.defineProperty(fileInput, 'files', { configurable: true, value: [f1] });
		await act(async () => {
			fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));
		});
		await flushMicrotasks();
		expect(uploadFile).toHaveBeenCalledTimes(1);
		expect(el.querySelector('[data-testid="chat-attached-file"]')?.textContent).toContain('first.png');

		const textarea = el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
			setter?.call(textarea, 'Ctrl enter test');
			textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		await act(async () => {
			textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();
		expect(request).not.toHaveBeenCalledWith('chat/messages/create-to-user', expect.anything(), undefined, undefined, expect.anything());

		await act(async () => {
			textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/messages/create-to-user', {
			toUserId: 'u-alice',
			text: 'Ctrl enter test',
			fileId: 'uploaded-first.png',
		}, undefined, undefined, { idempotencyKey: expect.any(String) });
	});

	it('handles direct group mode, room mode with chatRoom stream & members/info tabs, and messages anchor highlight', async () => {
		const bob = makeUserDetailed({ id: 'u-bob', username: 'bob', name: 'Bob', host: 'remote.example' });
		const carol = makeUserDetailed({ id: 'u-carol', username: 'carol', name: 'Carol', host: 'other.example' });
		const room = makeRoom({ id: 'room-1', name: 'Team Room' });
		const anchorMsg = makeChatMessage({
			id: 'cm-anchor', createdAt: '2026-03-15T09:30:00.000Z', toUserId: null, toUser: null,
			toRoomId: room.id, toRoom: room, text: 'Highlighted target message',
		});

		const { request, channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show' && Array.isArray(params?.userIds)) return [bob, carol];
			if (endpoint === 'notes/direct-messages' && Array.isArray(params?.participantIds)) {
				return [makeDirectNote({
					id: 'group-note-1',
					text: '@bob@remote.example @carol@other.example Group hello',
					userId: bob.id,
					user: bob,
					visibleUserIds: ['me-1', bob.id, carol.id],
				})];
			}
			if (endpoint === 'notes/create') {
				return {
					createdNote: makeDirectNote({
						id: 'group-note-created',
						text: String(params?.text ?? ''),
						userId: 'me-1',
						user: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
						visibleUserIds: ['me-1', bob.id, carol.id],
					}),
				};
			}
			if (endpoint === 'chat/messages/show') return anchorMsg;
			if (endpoint === 'chat/rooms/show') return { ...room, invitationExists: false };
			if (endpoint === 'chat/messages/room-timeline') return [];
			if (endpoint === 'chat/rooms/members') return [];
			if (endpoint === 'chat/rooms/invitations/outbox') return [];
			if (endpoint === 'chat/rooms/update') return { ...room, name: String(params?.name ?? room.name) };
			return [];
		});

		// 1) Direct group mode
		const { bridge } = makeTestBridge({ chatShowSenderName: true });
		const directEl = mount(withProviders(createElement(PakkiChatRoomPage, { participants: 'u-bob,u-carol' }), bridge));
		await flushMicrotasks();
		expect(directEl.textContent).toContain('Group hello');

		const textarea = directEl.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
			setter?.call(textarea, 'Group reply');
			textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		await act(async () => { directEl.querySelector<HTMLButtonElement>('[data-testid="chat-send-button"]')?.click(); });
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('notes/create', expect.objectContaining({
			visibility: 'specified',
			visibleUserIds: ['u-bob', 'u-carol'],
			replyId: 'group-note-1',
			localOnly: false,
			text: '@bob@remote.example @carol@other.example Group reply',
		}), undefined, undefined, { idempotencyKey: expect.any(String) });

		// 2) Messages anchor mode loads room context & highlights target message
		const msgEl = mount(withProviders(createElement(PakkiChatRoomPage, { messageId: 'cm-anchor' }), bridge));
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/messages/show', { messageId: 'cm-anchor' }, undefined);
		expect(msgEl.querySelector('[data-pakki-chat-message="cm-anchor"]')?.getAttribute('data-highlighted-message')).toBe('true');

		const chatRoomChannel = channels.find((c) => c.channel === 'chatRoom');
		expect(chatRoomChannel?.params).toEqual({ roomId: 'room-1' });
	});

	it('handles room invitation prompt on open, members invite, info update, and room search tab', async () => {
		const room = makeRoom({ id: 'room-edit', name: 'Initial Room', description: 'Desc' });
		const invitee = makeUserLite({ id: 'u-local', username: 'dave', name: 'Dave', host: null });
		let joined = false;
		const pickUserWithOptions = vi.fn(async () => invitee);

		const { request } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/rooms/show') return { ...room, invitationExists: !joined };
			if (endpoint === 'chat/rooms/join') { joined = true; return {}; }
			if (endpoint === 'chat/messages/room-timeline') return [];
			if (endpoint === 'chat/rooms/members') return [];
			if (endpoint === 'chat/rooms/invitations/outbox') return [];
			if (endpoint === 'chat/rooms/invitations/create') return {};
			if (endpoint === 'chat/rooms/update') return { ...room, name: String(params?.name ?? room.name), description: String(params?.description ?? '') };
			if (endpoint === 'chat/messages/search') return [makeChatMessage({ id: 'sr-1', toRoomId: room.id, toRoom: room, text: 'Found room hit' })];
			return [];
		});

		const { bridge } = makeTestBridge({}, { pickUserWithOptions });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { roomId: 'room-edit' }), bridge));
		await flushMicrotasks();

		// Confirm room invitation dialog -> calls chat/rooms/join and reloads timeline
		const okBtn = Array.from(window.document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'OK');
		expect(okBtn).toBeDefined();
		await act(async () => { okBtn?.click(); });
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/rooms/join', { roomId: 'room-edit' }, undefined);

		// Members tab -> invite user -> chat/rooms/invitations/create
		const membersTab = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Members'));
		await act(async () => { membersTab?.click(); });
		await flushMicrotasks();
		await act(async () => { el.querySelector<HTMLButtonElement>('[data-testid="chat-invite-user-btn"]')?.click(); });
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/rooms/invitations/create', { roomId: 'room-edit', userId: 'u-local' }, undefined);

		// Info tab -> save -> chat/rooms/update
		const infoTab = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Info'));
		await act(async () => { infoTab?.click(); });
		await flushMicrotasks();
		await act(async () => { el.querySelector<HTMLButtonElement>('[data-testid="chat-room-save-btn"]')?.click(); });
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/rooms/update', { roomId: 'room-edit', name: 'Initial Room', description: 'Desc' }, undefined);

		// Search tab -> query -> chat/messages/search
		const searchTab = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Search'));
		await act(async () => { searchTab?.click(); });
		await flushMicrotasks();
		const searchInput = el.querySelector<HTMLInputElement>('input[type="search"]')!;
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
			setter?.call(searchInput, 'Found');
			searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		await act(async () => { el.querySelector<HTMLButtonElement>('[data-testid="chat-room-search-btn"]')?.click(); });
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/messages/search', { query: 'Found', roomId: 'room-edit', userId: undefined }, undefined);
		expect(el.textContent).toContain('Found room hit');
	});

	it.each(['desktop', 'compact', 'mobile'] as const)('keeps the %s reaction picker anchored when the chat context menu closes', async viewport => {
		const { bridge } = makeTestBridge({ viewport });
		const el = mount(withProviders(createElement(PakkiChatMessageItem, { message: makeChatMessage() }), bridge));
		const body = el.querySelector('[data-pakki-chat-message]')!.lastElementChild!;
		await act(async () => {
			body.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
		});
		const row = Array.from(window.document.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'))
			.find(button => button.textContent === 'Reaction')!;
		const rect = new DOMRect(120, 300, 200, 40);
		const measure = vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(rect);
		const picker = vi.spyOn(pakkiReactionPicker, 'show').mockImplementation(() => {});
		try {
			await act(async () => { row.querySelector('i')!.click(); });
			expect(picker.mock.calls[0]?.[0]).toBe(viewport === 'mobile' ? row : body);
			if (viewport === 'mobile') expect(getPakkiPopupOrigin(row)).toEqual(rect);
		} finally {
			measure.mockRestore();
			picker.mockRestore();
		}
	});

	it('renders PakkiChatMessageItem sender name on preference, toggles reactions, and deletes messages via menu', async () => {
		const msg = makeChatMessage({
			id: 'cm-item',
			fromUserId: 'me-1',
			fromUser: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
			reactions: [{ reaction: '👍', user: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }) }],
		});
		const incoming = makeChatMessage({
			id: 'cm-incoming',
			text: 'Incoming sender',
			fromUserId: 'u-alice',
			fromUser: makeUserLite({ id: 'u-alice', username: 'alice', name: 'Alice' }),
			reactions: [],
		});

		const { request } = makeApiRuntime(async () => ({}));
		const onDeleted = vi.fn();
		const onUnreacted = vi.fn();
		const { bridge } = makeTestBridge({ chatShowSenderName: true });

		const el = mount(withProviders(createElement('div', null,
			createElement(PakkiChatMessageItem, { message: msg, onDeleted, onUnreacted }),
			createElement(PakkiChatMessageItem, { message: incoming }),
		), bridge));
		await flushMicrotasks();

		// Incoming displays sender name when chatShowSenderName is true
		expect(el.querySelector('[data-pakki-chat-message="cm-incoming"]')?.textContent).toContain('Alice');

		// Clicking own reaction calls chat/messages/unreact
		await act(async () => {
			el.querySelector<HTMLButtonElement>('[data-pakki-chat-reaction="👍"]')?.click();
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/messages/unreact', { messageId: 'cm-item', reaction: '👍' }, undefined);
		expect(onUnreacted).toHaveBeenCalledWith({ messageId: 'cm-item', reaction: '👍' });

		// Opening message menu and clicking Delete calls chat/messages/delete
		await act(async () => {
			el.querySelector<HTMLButtonElement>('[data-pakki-chat-message="cm-item"] [data-testid="chat-message-menu"]')?.click();
		});
		await flushMicrotasks();
		const deleteBtn = Array.from(window.document.querySelectorAll('button')).find((b) => b.textContent?.includes('Delete'));
		await act(async () => { deleteBtn?.click(); });
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('chat/messages/delete', { messageId: 'cm-item' }, undefined);
		expect(onDeleted).toHaveBeenCalledWith('cm-item');
	});

	it('does not reload PakkiChatRoomPage in a loop or reconnect when standalone bridge allocates fresh snapshot.user references', async () => {
		const alice = makeUserDetailed({ id: 'u-alice', username: 'alice', name: 'Alice' });
		const msg = makeChatMessage({ id: 'cm-loop-1', text: 'Stable conversation' });
		let userShowCalls = 0;
		let timelineCalls = 0;

		const { channels } = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'users/show') {
				userShowCalls += 1;
				return alice;
			}
			if (endpoint === 'chat/messages/user-timeline') {
				timelineCalls += 1;
				return [msg];
			}
			if (endpoint === 'notes/direct-messages') return [];
			return [];
		});

		const { bridge, actions, emitUnrelatedSnapshotUpdate } = makeStandaloneChurnBridge({
			user: {
				id: 'me-1',
				username: 'viewer',
				name: 'Viewer',
				avatarUrl: TINY_IMG,
				followingCount: 5,
				followersCount: 10,
				chatAvailable: true,
				chatAvailability: 'available',
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				hasUnreadChatMessages: false,
			},
		});

		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: 'u-alice' }), bridge));
		await flushMicrotasks(12);

		expect(el.textContent).toContain('Stable conversation');
		expect(userShowCalls).toBe(1);
		expect(timelineCalls).toBe(1);
		expect(actions.markChatMessagesReadLocally).toHaveBeenCalledTimes(1);
		const channelCountAfterLoad = channels.length;

		await act(async () => {
			emitUnrelatedSnapshotUpdate();
			await Promise.resolve();
		});
		await flushMicrotasks(8);

		expect(userShowCalls).toBe(1);
		expect(timelineCalls).toBe(1);
		expect(channels.length).toBe(channelCountAfterLoad);
	});

	it('does not reload PakkiChatListPage or reconnect main channel on unrelated snapshot.user churn', async () => {
		let directHistoryCalls = 0;
		let roomHistoryCalls = 0;
		const { channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/history') {
				if (params?.room === true) roomHistoryCalls += 1;
				else directHistoryCalls += 1;
				return [];
			}
			if (endpoint === 'chat/rooms/invitations/inbox') return [];
			if (endpoint === 'notes/direct-messages') return [];
			return [];
		});

		const { bridge, emitUnrelatedSnapshotUpdate } = makeStandaloneChurnBridge({
			user: {
				id: 'me-1',
				username: 'viewer',
				name: 'Viewer',
				avatarUrl: TINY_IMG,
				followingCount: 5,
				followersCount: 10,
				chatAvailable: true,
				chatAvailability: 'available',
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				hasUnreadChatMessages: false,
			},
		});

		mount(withProviders(createElement(PakkiChatListPage, {}), bridge));
		await flushMicrotasks(10);

		expect(directHistoryCalls).toBe(1);
		expect(roomHistoryCalls).toBe(1);
		const mainConnections = channels.filter((c) => c.channel === 'main');
		expect(mainConnections).toHaveLength(1);

		await act(async () => {
			emitUnrelatedSnapshotUpdate();
			await Promise.resolve();
		});
		await flushMicrotasks(8);

		expect(directHistoryCalls).toBe(1);
		expect(roomHistoryCalls).toBe(1);
		expect(channels.filter((c) => c.channel === 'main')).toHaveLength(1);
		expect(mainConnections[0]!.connection.dispose).not.toHaveBeenCalled();
	});

	it('uses independent untilId cursors and stops querying exhausted transport in hybrid 1v1 fetchMore, and handles chat/rooms/join errors', async () => {
		const peer = makeUserDetailed({ id: 'u-alice', username: 'alice', name: 'Alice' });
		const chatPage1 = Array.from({ length: 20 }, (_, i) => makeChatMessage({
			id: `cm-${String(20 - i).padStart(2, '0')}`,
			createdAt: new Date(Date.UTC(2026, 2, 10, 12, 20 - i)).toISOString(),
			text: `Chat ${20 - i}`,
		}));
		const directPage1 = [{
			id: 'dn-01',
			createdAt: '2026-03-10T01:00:00.000Z',
			userId: 'u-alice',
			user: makeUserLite({ id: 'u-alice', username: 'alice', name: 'Alice' }),
			text: '@viewer@example.com Direct old note',
			cw: null,
			visibility: 'specified',
			visibleUserIds: ['me-1', 'u-alice'],
			localOnly: false,
			renoteCount: 0,
			repliesCount: 0,
			reactionCount: 0,
			reactions: {},
			reactionEmojis: {},
			fileIds: [],
			files: [],
		} as unknown as Misskey.entities.Note];

		let directCallsAfterInit = 0;
		const { request } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'chat/messages/user-timeline') {
				if (params?.untilId) {
					return [makeChatMessage({
						id: 'cm-00',
						createdAt: '2026-03-10T11:00:00.000Z',
						text: 'Older chat page',
					})];
				}
				return chatPage1;
			}
			if (endpoint === 'notes/direct-messages') {
				if (params?.untilId) {
					directCallsAfterInit += 1;
					return [];
				}
				return directPage1;
			}
			return [];
		});

		const { bridge } = makeTestBridge();
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: 'u-alice' }), bridge));
		await flushMicrotasks(12);

		const loadMoreBtn = el.querySelector<HTMLButtonElement>('[data-testid="chat-load-more-btn"]')!;
		expect(loadMoreBtn).not.toBeNull();
		await act(async () => {
			loadMoreBtn.click();
		});
		await flushMicrotasks(10);

		expect(request).toHaveBeenCalledWith(
			'chat/messages/user-timeline',
			expect.objectContaining({ userId: 'u-alice', untilId: 'cm-01' }),
			expect.objectContaining({ aborted: false }),
		);
		expect(directCallsAfterInit).toBe(0);

		// Room invitation accept error clears initializing spinner and shows error state
		const { bridge: bridgeRoom } = makeTestBridge();
		makeApiRuntime(async (endpoint) => {
			if (endpoint === 'chat/rooms/show') {
				return { ...makeRoom({ id: 'room-fail', name: 'InviteRoom' }), invitationExists: true };
			}
			if (endpoint === 'chat/rooms/join') {
				throw Object.assign(new Error('Join forbidden'), { status: 403 });
			}
			if (endpoint === 'chat/messages/room-timeline') return [];
			return [];
		});
		const roomEl = mount(withProviders(createElement(PakkiChatRoomPage, { roomId: 'room-fail' }), bridgeRoom));
		await flushMicrotasks(8);

		const acceptOk = window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		expect(acceptOk).not.toBeNull();
		await act(async () => {
			acceptOk.click();
		});
		await flushMicrotasks(8);
		expect(roomEl.querySelector('[role="status"]')).toBeNull();
	});

	it('keeps continuous pagination cursor when opening an older anchored message link', async () => {
		const peer = makeUserDetailed({ id: 'u-peer', username: 'peer', name: 'Peer' });
		const me = makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' });
		const timeline = Array.from({ length: 40 }, (_, i) => makeChatMessage({
			id: String(40 - i).padStart(2, '0'),
			createdAt: new Date(Date.UTC(2026, 3, 1, 8, 40 - i)).toISOString(),
			fromUserId: peer.id,
			fromUser: peer,
			toUserId: me.id,
			toUser: me,
			text: `Message ${40 - i}`,
		}));

		const { request } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/messages/show') return timeline.find(m => m.id === params?.messageId);
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'notes/direct-messages') return [];
			if (endpoint === 'chat/messages/user-timeline') {
				const untilId = typeof params?.untilId === 'string' ? params.untilId : undefined;
				const limit = typeof params?.limit === 'number' ? params.limit : 20;
				return timeline.filter(m => !untilId || m.id < untilId).slice(0, limit);
			}
			return [];
		});

		const { bridge } = makeTestBridge({ enableInfiniteScroll: false });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { messageId: '05' }), bridge));
		await flushMicrotasks(10);

		expect(el.querySelector('[data-highlighted-message="true"]')?.getAttribute('data-pakki-chat-message')).toBe('05');
		for (let i = 0; i < 3; i++) {
			const btn = el.querySelector<HTMLButtonElement>('[data-testid="chat-load-more-btn"]');
			if (!btn) break;
			await act(async () => { btn.click(); });
			await flushMicrotasks(10);
		}

		const loadedIds = [...el.querySelectorAll('[data-pakki-chat-message]')].map(node => node.getAttribute('data-pakki-chat-message'));
		expect(loadedIds.length).toBeLessThan(40);
		expect(el.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('40');
		expect(request).toHaveBeenCalledWith('chat/messages/user-timeline', expect.objectContaining({ untilId: '21' }), expect.anything());
	});

	it('sends notes/reactions/create when clicking a peer reaction on my group DM', async () => {
		const me = makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' });
		const bob = makeUserLite({ id: 'u-bob', username: 'bob', name: 'Bob' });
		const eve = makeUserLite({ id: 'u-eve', username: 'eve', name: 'Eve' });
		const { request } = makeApiRuntime(async () => undefined);
		const note = makeDirectNote({
			id: 'group-dm-react',
			userId: me.id,
			user: me,
			visibleUserIds: [bob.id, eve.id],
			reactions: { '👍': 1 },
			myReaction: null,
		});
		const message = noteToUnifiedMessage(note, me, new Map([[bob.id, bob], [eve.id, eve]]));
		expect(message.reactions[0].user.id).not.toBe(me.id);

		const { bridge } = makeTestBridge();
		const el = mount(withProviders(createElement(PakkiChatMessageItem, { message }), bridge));
		const chip = el.querySelector<HTMLButtonElement>('[data-pakki-chat-reaction="👍"]')!;
		await act(async () => { chip.click(); });
		await flushMicrotasks(4);

		expect(request).toHaveBeenCalledWith(
			'notes/reactions/create',
			{ noteId: 'group-dm-react', reaction: '👍' },
			expect.any(AbortSignal),
			undefined,
			expect.objectContaining({ idempotencyKey: expect.any(String) }),
		);
	});

	it('reuses Idempotency-Key across manual retries of a failed chat send and rotates on edit or after success', async () => {
		const peer = makeUserDetailed({ id: 'u-alice', username: 'alice', name: 'Alice' });
		let attempt = 0;
		const { request } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'chat/messages/user-timeline') return [];
			if (endpoint === 'notes/direct-messages') return [];
			if (endpoint === 'chat/messages/create-to-user') {
				attempt += 1;
				if (attempt === 1 || attempt === 3) {
					throw new Error('Request timed out');
				}
				return makeChatMessage({
					id: `cm-idemp-${attempt}`,
					createdAt: '2026-03-15T12:00:00.000Z',
					fromUserId: 'me-1',
					fromUser: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
					toUserId: peer.id,
					text: String(params?.text ?? ''),
				});
			}
			return [];
		});

		const { bridge } = makeTestBridge({ chatSendOnEnter: true });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: 'u-alice' }), bridge));
		await flushMicrotasks();

		const textarea = el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		const sendBtn = el.querySelector<HTMLButtonElement>('[data-testid="chat-send-button"]')!;

		typeText(textarea, 'hello tunnel');
		await act(async () => { sendBtn.click(); });
		await flushMicrotasks();

		await act(async () => { sendBtn.click(); });
		await flushMicrotasks();

		typeText(textarea, 'hello tunnel');
		await act(async () => { sendBtn.click(); });
		await flushMicrotasks();

		typeText(textarea, 'hello tunnel v2');
		await act(async () => { sendBtn.click(); });
		await flushMicrotasks();

		const createCalls = vi.mocked(request).mock.calls.filter(([ep]) => ep === 'chat/messages/create-to-user');
		expect(createCalls).toHaveLength(4);
		const keys = createCalls.map((call) => call[4]?.idempotencyKey);
		expect(keys[0]).toEqual(expect.any(String));
		expect(keys[1]).toBe(keys[0]);
		expect(keys[2]).toEqual(expect.any(String));
		expect(keys[2]).not.toBe(keys[0]);
		expect(keys[3]).toEqual(expect.any(String));
		expect(keys[3]).not.toBe(keys[2]);
	});

	it('freezes original replyId and Idempotency-Key when retrying a federated DM after an incoming peer note updates latestDirectNoteId', async () => {
		const remotePeer = makeUserDetailed({ id: 'u-remote', username: 'bob', name: 'Bob', host: 'remote.example' });
		const noteA = makeDirectNote({
			id: 'peer-note-A',
			createdAt: '2026-03-15T10:00:00.000Z',
			userId: remotePeer.id,
			user: remotePeer,
			visibleUserIds: ['me-1', remotePeer.id],
			text: '@viewer initial',
		});
		let attempt = 0;
		const { request, channels } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return remotePeer;
			if (endpoint === 'notes/direct-messages') return [noteA];
			if (endpoint === 'notes/create') {
				attempt += 1;
				if (attempt === 1) {
					throw new Error('Request timed out');
				}
				return {
					createdNote: makeDirectNote({
						id: 'dm-created-fed',
						createdAt: '2026-03-15T10:02:00.000Z',
						userId: 'me-1',
						user: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
						visibleUserIds: [remotePeer.id],
						text: String(params?.text ?? ''),
					}),
				};
			}
			return [];
		});

		const { bridge } = makeTestBridge({ chatSendOnEnter: true });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: remotePeer.id }), bridge));
		await flushMicrotasks();

		const textarea = el.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')!;
		const sendBtn = el.querySelector<HTMLButtonElement>('[data-testid="chat-send-button"]')!;

		typeText(textarea, 'federated retry');
		await act(async () => { sendBtn.click(); });
		await flushMicrotasks();

		const mainChannel = channels.find((c) => c.channel === 'main');
		await act(async () => {
			mainChannel?.emit('mention', makeDirectNote({
				id: 'peer-note-B',
				createdAt: '2026-03-15T10:01:00.000Z',
				userId: remotePeer.id,
				user: remotePeer,
				visibleUserIds: ['me-1', remotePeer.id],
				text: '@viewer intervening message',
			}));
		});
		await flushMicrotasks();

		await act(async () => { sendBtn.click(); });
		await flushMicrotasks();

		const createCalls = vi.mocked(request).mock.calls.filter(([ep]) => ep === 'notes/create');
		expect(createCalls).toHaveLength(2);
		expect(createCalls[0][1]?.replyId).toBe('peer-note-A');
		expect(createCalls[1][1]?.replyId).toBe('peer-note-A');
		expect(createCalls[0][4]?.idempotencyKey).toEqual(expect.any(String));
		expect(createCalls[1][4]?.idempotencyKey).toBe(createCalls[0][4]?.idempotencyKey);
	});

	it('anchors historical reading position with negative column-reverse delta when a live message arrives while scrolled up', async () => {
		const peer = makeUserDetailed({ id: 'u-hist', username: 'hist', name: 'Hist Peer' });
		const initialMessages = Array.from({ length: 20 }, (_, idx) => makeChatMessage({
			id: `hm-${String(20 - idx).padStart(2, '0')}`,
			createdAt: new Date(Date.UTC(2026, 2, 15, 10, 20 - idx)).toISOString(),
			fromUserId: peer.id,
			fromUser: peer,
			text: `History line ${20 - idx}`,
		}));

		const { channels } = makeApiRuntime(async (endpoint) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'chat/messages/user-timeline') return initialMessages;
			return [];
		});

		const styleEl = window.document.createElement('style');
		styleEl.textContent = '._pageScrollableReversed { overflow-y: auto; }';
		window.document.head.appendChild(styleEl);

		const { bridge } = makeTestBridge();
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id }), bridge));
		await flushMicrotasks();

		const reversedScroller = el.querySelector<HTMLElement>('._pageScrollableReversed')!;
		expect(reversedScroller).not.toBeNull();
		reversedScroller.style.overflowY = 'auto';

		let currentScrollTop = -800;
		Object.defineProperty(reversedScroller, 'clientHeight', { get: () => 600, configurable: true });
		Object.defineProperty(reversedScroller, 'scrollHeight', { get: () => 2400, configurable: true });
		Object.defineProperty(reversedScroller, 'scrollTop', {
			get: () => currentScrollTop,
			set: (v: number) => { currentScrollTop = v; },
			configurable: true,
		});
		reversedScroller.getBoundingClientRect = () => new DOMRect(0, 0, 500, 600);

		const bindRowGeometry = () => {
			const rows = Array.from(el.querySelectorAll<HTMLElement>('[data-scroll-anchor]'));
			const totalRows = rows.length;
			rows.forEach((row, idx) => {
				const distanceFromBottom = (totalRows - idx) * 96;
				row.getBoundingClientRect = () => new DOMRect(
					0,
					600 - distanceFromBottom - currentScrollTop,
					500,
					96,
				);
			});
		};
		bindRowGeometry();

		const targetHistoryRow = el.querySelector<HTMLElement>('[data-scroll-anchor="hm-15"]')!;
		expect(targetHistoryRow).not.toBeNull();

		const mo = new window.MutationObserver(() => bindRowGeometry());
		mo.observe(el, { childList: true, subtree: true });

		try {
			const chatChannel = channels.find((c) => c.channel === 'chatUser')!;
			expect(chatChannel).toBeDefined();
			let lastTailId = el.querySelectorAll<HTMLElement>('[data-scroll-anchor]')[el.querySelectorAll('[data-scroll-anchor]').length - 1]?.getAttribute('data-scroll-anchor') ?? '';
			const origQsa = HTMLElement.prototype.querySelectorAll;
			vi.spyOn(HTMLElement.prototype, 'querySelectorAll').mockImplementation(function (this: HTMLElement, selector: string) {
				const list = origQsa.call(this, selector);
				const tailId = (list[list.length - 1] as HTMLElement | undefined)?.getAttribute('data-scroll-anchor') ?? '';
				if (selector === '[data-scroll-anchor]' && tailId !== lastTailId) {
					lastTailId = tailId;
					Array.from(list).forEach((node, idx) => {
						const htmlNode = node as HTMLElement;
						const distanceFromBottom = (list.length - idx) * 96;
						htmlNode.getBoundingClientRect = () => new DOMRect(
							0,
							600 - distanceFromBottom - currentScrollTop,
							500,
							96,
						);
					});
				}
				return list;
			});

			await act(async () => {
				chatChannel.emit('message', makeChatMessage({
					id: 'hm-21',
					createdAt: '2026-03-15T11:00:00.000Z',
					fromUserId: peer.id,
					fromUser: peer,
					text: 'New incoming message at bottom',
				}));
			});
			await flushMicrotasks();

			expect(currentScrollTop).toBeLessThan(-800);
			expect(currentScrollTop).toBe(-912);
		} finally {
			mo.disconnect();
			styleEl.remove();
		}
	});

	it('virtualizes large federated DM lists and caps active note subscriptions to the newest 40 notes', async () => {
		const peer = makeUserDetailed({ id: 'u-cap', host: 'remote.example' });
		const allNotes = Array.from({ length: 170 }, (_, i) => makeDirectNote({
			id: `dm-${String(170 - i).padStart(4, '0')}`,
			createdAt: new Date(Date.UTC(2026, 2, 15, 10, 0, 170 - i)).toISOString(),
			text: `Federated DM ${170 - i}`,
		}));
		const { noteSubs } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'notes/direct-messages') {
				const limit = typeof params?.limit === 'number' ? params.limit : 20;
				const untilId = typeof params?.untilId === 'string' ? params.untilId : null;
				const startIdx = untilId ? allNotes.findIndex((n) => n.id < untilId) : 0;
				if (startIdx < 0) return [];
				return allNotes.slice(startIdx, startIdx + limit);
			}
			return [];
		});
		const { bridge } = makeTestBridge({ enableInfiniteScroll: false });
		const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id }), bridge));
		await flushMicrotasks(8);

		for (let i = 0; i < 4; i++) {
			const btn = el.querySelector<HTMLButtonElement>('[data-testid="chat-load-more-btn"]');
			expect(btn).not.toBeNull();
			await act(async () => { btn?.click(); });
			await flushMicrotasks(8);
		}

		expect(el.querySelectorAll('[data-pakki-chat-message]').length).toBeLessThanOrEqual(35);
		expect(el.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('140');
		expect(noteSubs.size).toBe(40);
		expect(noteSubs.has('dm-0170')).toBe(true);
		expect(noteSubs.has('dm-0131')).toBe(true);
		expect(noteSubs.has('dm-0130')).toBe(false);

		const loadMoreBtn = el.querySelector<HTMLButtonElement>('[data-testid="chat-load-more-btn"]');
		expect(loadMoreBtn).not.toBeNull();
		await act(async () => { loadMoreBtn?.click(); });
		await flushMicrotasks(8);

		expect(el.querySelectorAll('[data-pakki-chat-message]').length).toBeLessThanOrEqual(35);
		expect(el.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('170');
		expect(noteSubs.size).toBe(40);
		expect(noteSubs.has('dm-0170')).toBe(true);
		expect(noteSubs.has('dm-0001')).toBe(false);
	});

	it('prioritizes subscribing to visible older federated DMs within the 40-note cap so remote deletion removes them', async () => {
		const peer = makeUserDetailed({ id: 'u-vis-cap', host: 'remote.example' });
		const allNotes = Array.from({ length: 170 }, (_, i) => makeDirectNote({
			id: `dm-${String(170 - i).padStart(4, '0')}`,
			createdAt: new Date(Date.UTC(2026, 2, 15, 10, 0, 170 - i)).toISOString(),
			text: `Visible old DM ${170 - i}`,
		}));
		const { noteSubs } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'notes/direct-messages') {
				const limit = typeof params?.limit === 'number' ? params.limit : 20;
				const untilId = typeof params?.untilId === 'string' ? params.untilId : null;
				const startIdx = untilId ? allNotes.findIndex((n) => n.id < untilId) : 0;
				if (startIdx < 0) return [];
				return allNotes.slice(startIdx, startIdx + limit);
			}
			return [];
		});
		const styleEl = window.document.createElement('style');
		styleEl.textContent = '._pageScrollableReversed { overflow-y: auto; }';
		window.document.head.appendChild(styleEl);
		try {
			const { bridge } = makeTestBridge({ enableInfiniteScroll: false });
			const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id }), bridge));
			await flushMicrotasks(8);
			for (let i = 0; i < 5; i++) {
				const btn = el.querySelector<HTMLButtonElement>('[data-testid="chat-load-more-btn"]');
				if (!btn) break;
				await act(async () => { btn.click(); });
				await flushMicrotasks(8);
			}
			const listEl = el.querySelector<HTMLElement>('[data-virtual-list]')!;
			const scroller = el.querySelector<HTMLElement>('._pageScrollableReversed')!;
			Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 });
			Object.defineProperty(scroller, 'clientTop', { configurable: true, value: 0 });
			vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({
				top: 0, bottom: 600, left: 0, right: 400, width: 400, height: 600, x: 0, y: 0, toJSON: () => ({}),
			});
			vi.spyOn(listEl, 'getBoundingClientRect').mockReturnValue({
				top: 0, bottom: 19000, left: 0, right: 400, width: 400, height: 19000, x: 0, y: 0, toJSON: () => ({}),
			});
			await act(async () => {
				scroller.dispatchEvent(new Event('scroll'));
			});
			await flushMicrotasks(8);

			expect(noteSubs.size).toBe(40);
			expect(noteSubs.has('dm-0001')).toBe(true);
			expect(el.querySelector('[data-pakki-chat-message="dm-0001"]')).not.toBeNull();

			await act(async () => {
				noteSubs.get('dm-0001')?.('deleted', {});
			});
			await flushMicrotasks(4);
			expect(el.querySelector('[data-pakki-chat-message="dm-0001"]')).toBeNull();
		} finally {
			styleEl.remove();
		}
	});

	it('R2: batch-revalidates older federated DMs via notes/show-partial-bulk when scrolling back after 40-note subscription eviction', async () => {
		const peer = makeUserDetailed({ id: 'u-reval', host: 'remote.example' });
		const allNotes = Array.from({ length: 60 }, (_, i) => makeDirectNote({
			id: `dm-${String(60 - i).padStart(4, '0')}`,
			createdAt: new Date(Date.UTC(2026, 2, 15, 10, 0, 60 - i)).toISOString(),
			text: `Reval DM ${60 - i}`,
		}));
		const partialBulkCalls: string[][] = [];
		const { noteSubs } = makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/show') return peer;
			if (endpoint === 'notes/direct-messages') {
				const limit = typeof params?.limit === 'number' ? params.limit : 20;
				const untilId = typeof params?.untilId === 'string' ? params.untilId : null;
				const startIdx = untilId ? allNotes.findIndex((n) => n.id < untilId) : 0;
				if (startIdx < 0) return [];
				return allNotes.slice(startIdx, startIdx + limit);
			}
			if (endpoint === 'notes/show-partial-bulk') {
				const noteIds = Array.isArray(params?.noteIds) ? (params.noteIds as string[]) : [];
				partialBulkCalls.push(noteIds);
				return noteIds
					.filter((id) => id !== 'dm-0005')
					.map((id) => ({
						id,
						reactions: id === 'dm-0006' ? { '❤️': 1 } : {},
						reactionEmojis: {},
						repliesCount: 0,
						renoteCount: 0,
					}));
			}
			return [];
		});
		const styleEl = window.document.createElement('style');
		styleEl.textContent = '._pageScrollableReversed { overflow-y: auto; }';
		window.document.head.appendChild(styleEl);
		try {
			const { bridge } = makeTestBridge({ enableInfiniteScroll: false });
			const el = mount(withProviders(createElement(PakkiChatRoomPage, { userId: peer.id }), bridge));
			await flushMicrotasks(8);
			for (let i = 0; i < 2; i++) {
				const btn = el.querySelector<HTMLButtonElement>('[data-testid="chat-load-more-btn"]');
				if (!btn) break;
				await act(async () => { btn.click(); });
				await flushMicrotasks(8);
			}
			const listEl = el.querySelector<HTMLElement>('[data-virtual-list]')!;
			const scroller = el.querySelector<HTMLElement>('._pageScrollableReversed')!;
			Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 });
			Object.defineProperty(scroller, 'clientTop', { configurable: true, value: 0 });
			let listRectTop = 0;
			vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({
				top: 0, bottom: 600, left: 0, right: 400, width: 400, height: 600, x: 0, y: 0, toJSON: () => ({}),
			});
			vi.spyOn(listEl, 'getBoundingClientRect').mockImplementation(() => ({
				top: listRectTop, bottom: listRectTop + 7000, left: 0, right: 400, width: 400, height: 7000, x: 0, y: listRectTop, toJSON: () => ({}),
			}));

			await act(async () => {
				scroller.dispatchEvent(new Event('scroll'));
			});
			await flushMicrotasks(8);
			expect(noteSubs.has('dm-0005')).toBe(true);

			listRectTop = -5200;
			await act(async () => {
				scroller.dispatchEvent(new Event('scroll'));
			});
			await flushMicrotasks(8);
			expect(noteSubs.has('dm-0005')).toBe(false);

			listRectTop = 0;
			await act(async () => {
				scroller.dispatchEvent(new Event('scroll'));
			});
			await flushMicrotasks(10);
			expect(partialBulkCalls.some((ids) => ids.includes('dm-0005'))).toBe(true);
			expect(el.querySelector('[data-pakki-chat-message="dm-0005"]')).toBeNull();
			expect(el.querySelector('[data-pakki-chat-message="dm-0006"] [data-pakki-chat-reaction="❤️"]')).not.toBeNull();
		} finally {
			styleEl.remove();
		}

		const meLite = makeUserDetailed({ id: 'u-me', username: 'me' });
		const peerA = makeUserDetailed({ id: 'u-a', username: 'alice', host: 'remote.example' });
		const peerB = makeUserDetailed({ id: 'u-b', username: 'bob', host: 'remote.example' });
		const peersMap = new Map<string, Misskey.entities.UserLite>([
			[peerA.id, peerA],
			[peerB.id, peerB],
		]);
		let groupMsg = noteToUnifiedMessage(
			makeDirectNote({ id: 'g-1', user: peerA, userId: peerA.id, visibleUserIds: [meLite.id, peerA.id, peerB.id], reactions: {} }),
			meLite,
			peersMap,
		);
		groupMsg = applyChatReactionUpdate(groupMsg, peerA, '❤️', true);
		groupMsg = applyChatReactionUpdate(groupMsg, peerB, '❤️', true);
		expect(groupMsg.reactions.map((r) => r.user.id)).toEqual(['u-a', 'u-b']);

		const reconciledSame = reconcileFederatedChatMessageDiff(
			groupMsg,
			{ reactions: { '❤️': 2 }, reactionEmojis: {} },
			meLite,
			peersMap,
		);
		expect(reconciledSame.reactions.map((r) => r.user.id)).toEqual(['u-a', 'u-b']);

		const afterBobUnreact = applyChatReactionUpdate(reconciledSame, peerB, '❤️', false);
		expect(afterBobUnreact.reactions.map((r) => r.user.id)).toEqual(['u-a']);

		const reconciledAmbiguous = reconcileFederatedChatMessageDiff(
			groupMsg,
			{ reactions: { '❤️': 1 }, reactionEmojis: {} },
			meLite,
			peersMap,
		);
		expect(reconciledAmbiguous.reactions).toHaveLength(1);
		expect(isUnknownChatReactionPeerId(reconciledAmbiguous.reactions[0]!.user.id)).toBe(true);
		expect(isUnknownChatReactionPeerId('unknown-peer:g-1')).toBe(true);
	});

	it('R9: keeps visible rows mounted across reversed PakkiVirtualList older-page prepend', async () => {
		const mountCounts = new Map<string, number>();
		function TrackedRow({ id }: { id: string }) {
			useEffect(() => {
				mountCounts.set(id, (mountCounts.get(id) ?? 0) + 1);
			}, [id]);
			return createElement('div', { 'data-tracked-row': id }, id);
		}
		let setItemsExternal!: (next: Array<{ id: string }>) => void;
		const initialItems = Array.from({ length: 20 }, (_, i) => ({ id: `dm-${30 + i}` }));
		function Harness() {
			const [items, setItems] = useState(initialItems);
			setItemsExternal = setItems;
			return createElement('div', { className: '_pageScrollableReversed', style: { overflowY: 'auto' } },
				createElement(PakkiVirtualList<{ id: string }>, {
					items,
					reversed: true,
					estimatedHeight: 100,
					overscan: 100,
					renderItem: (item) => createElement(TrackedRow, { id: item.id }),
				}),
			);
		}
		const styleEl = window.document.createElement('style');
		styleEl.textContent = '._pageScrollableReversed { overflow-y: auto; }';
		window.document.head.appendChild(styleEl);
		try {
			const el = mount(createElement(Harness));
			const scroller = el.querySelector<HTMLElement>('._pageScrollableReversed')!;
			const listEl = el.querySelector<HTMLElement>('[data-virtual-list]')!;
			Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 400 });
			Object.defineProperty(scroller, 'clientTop', { configurable: true, value: 0 });
			Object.defineProperty(scroller, 'scrollTop', { configurable: true, writable: true, value: -1300 });
			let listTop = -200;
			vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({
				top: 0, bottom: 400, left: 0, right: 400, width: 400, height: 400, x: 0, y: 0, toJSON: () => ({}),
			});
			vi.spyOn(listEl, 'getBoundingClientRect').mockImplementation(() => ({
				top: listTop, bottom: listTop + 5000, left: 0, right: 400, width: 400, height: 5000, x: 0, y: listTop, toJSON: () => ({}),
			}));
			await act(async () => {
				scroller.dispatchEvent(new Event('scroll'));
			});
			await flushMicrotasks(4);
			expect(el.querySelector('[data-tracked-row="dm-33"]')).not.toBeNull();
			expect(mountCounts.get('dm-33')).toBe(1);

			const olderItems = Array.from({ length: 30 }, (_, i) => ({ id: `dm-${i}` }));
			await act(async () => {
				listTop = -3200;
				setItemsExternal([...olderItems, ...initialItems]);
			});
			await flushMicrotasks(4);
			expect(el.querySelector('[data-tracked-row="dm-33"]')).not.toBeNull();
			expect(mountCounts.get('dm-33')).toBe(1);
		} finally {
			styleEl.remove();
		}
	});

	it('renders /chat list from peer SWR snapshot in 0ms, revalidates silently, and purges on invalidation and account switch', async () => {
		clearPakkiChatListPeerSwrCache();
		setAccount({ id: 'me-1', username: 'viewer', token: 'tok-me' } as AccountWithToken);
		let historyCalls = 0;
		let resolveHistory!: (items: unknown[]) => void;
		const peer = makeUserLite({ id: 'u-swr-peer', username: 'peer_swr', name: 'Peer SWR' });
		makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'chat/history' && params?.room === false) {
				historyCalls += 1;
				if (historyCalls === 1) {
					return [{
						id: 'cm-swr-1',
						createdAt: '2026-12-28T10:00:00.000Z',
						fromUserId: peer.id,
						fromUser: peer,
						toUserId: 'me-1',
						toUser: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
						toRoomId: null,
						toRoom: null,
						text: 'Cached hello',
						fileId: null,
						file: null,
						isRead: true,
						reactions: [],
					}];
				}
				return new Promise((resolve) => {
					resolveHistory = resolve;
				});
			}
			if (endpoint === 'chat/history' && params?.room === true) return [];
			if (endpoint === 'chat/rooms/invitations/inbox') return [];
			if (endpoint === 'notes/direct-messages') return [];
			return [];
		});
		const { bridge } = makeTestBridge();
		try {
			const c1 = mount(withProviders(createElement(PakkiChatListPage), bridge));
			await flushMicrotasks(4);
			expect(c1.textContent).toContain('Cached hello');
			expect(getPakkiChatListPeerSwrEntryCount()).toBe(1);
			act(() => {
				roots.pop()!.unmount();
			});

			const c2 = mount(withProviders(createElement(PakkiChatListPage), bridge));
			expect(c2.textContent).toContain('Cached hello');
			await act(async () => {
				resolveHistory([{
					id: 'cm-swr-2',
					createdAt: '2026-12-28T10:05:00.000Z',
					fromUserId: peer.id,
					fromUser: peer,
					toUserId: 'me-1',
					toUser: makeUserLite({ id: 'me-1', username: 'viewer', name: 'Viewer' }),
					toRoomId: null,
					toRoom: null,
					text: 'Fresh hello',
					fileId: null,
					file: null,
					isRead: true,
					reactions: [],
				}]);
			});
			await flushMicrotasks(4);
			expect(c2.textContent).toContain('Fresh hello');

			invalidatePakkiTimelineCache();
			expect(getPakkiChatListPeerSwrEntryCount()).toBe(0);

			act(() => {
				roots.pop()!.unmount();
			});
			historyCalls = 0;
			mount(withProviders(createElement(PakkiChatListPage), bridge));
			await flushMicrotasks(4);
			expect(getPakkiChatListPeerSwrEntryCount()).toBe(1);

			setAccount({ id: 'u-other', username: 'other', token: 'tok-other' } as AccountWithToken);
			expect(getPakkiChatListPeerSwrEntryCount()).toBe(0);
		} finally {
			clearPakkiChatListPeerSwrCache();
			setAccount(null);
		}
	});
});
