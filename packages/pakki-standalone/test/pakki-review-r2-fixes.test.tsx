/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import {
	initSwOrderListener,
	resetSwOrderListenerForTests,
	resolveBootLoginIdIfPresent,
	signoutPakki,
} from '@/core/account-ops.js';
import { connectStreamChannel, disposeStream } from '@/core/api.js';
import {
	normalizeChatMessage,
	noteToUnifiedMessage,
	type UnifiedChatMessage,
} from '@/core/direct-message.js';
import {
	computeChatDraftKey,
	computePostDraftKey,
	readChatDraft,
	writeChatDraft,
	writePostDraft,
} from '@/core/drafts.js';
import {
	bindReloadBroadcastChannel,
	idbGet,
	idbSet,
	isSigningOut,
	resetSigningOutForTests,
} from '@/core/idb.js';
import { resetLegacyDeviceSyncForTests } from '@/core/legacy-device-sync.js';
import { closePostForm, openPostForm } from '@/core/overlay.js';
import {
	getStoreVal,
	hydrateLegacyAccountDeviceStore,
	initLegacyDeviceLiveSync,
	reloadPreferencesFromStorage,
	setRememberedPublishState,
	setStoreVal,
} from '@/core/preferences.js';
import { getRouteMatch, navigateTo } from '@/core/router.js';
import { getAccount, refreshCurrentAccount, setAccount, switchStoredAccount } from '@/core/session.js';
import { PostFormModal } from '@/modals/PostFormModal.js';
import { NoteActions } from '@/note/NoteActions.js';
import { canPublishQuickNote } from '@/shell/layout-rules.js';
import {
	fetchOlderDualStreamPage,
	loadInitialChatConversation,
	runScopedConversationSearch,
	type DualStreamState,
} from '@/views/chat-room-helpers.js';
import { ChatView } from '@/views/ChatView.js';
import { useChatRoom } from '@/views/use-chat-room.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeBroadcastChannelBus() {
	const channels = new Map<string, Set<MockChannel>>();
	const posted: Array<{ name: string; data: unknown }> = [];
	class MockChannel {
		public readonly name: string;
		private readonly listeners = new Set<(ev: MessageEvent) => void>();
		constructor(name: string) {
			this.name = name;
			let set = channels.get(name);
			if (!set) {
				set = new Set();
				channels.set(name, set);
			}
			set.add(this);
		}
		postMessage(data: unknown) {
			posted.push({ name: this.name, data });
			for (const peer of channels.get(this.name) ?? []) {
				if (peer === this) continue;
				for (const fn of peer.listeners) {
					fn({ data } as MessageEvent);
				}
			}
		}
		addEventListener(_type: string, fn: (ev: MessageEvent) => void) {
			this.listeners.add(fn);
		}
		removeEventListener(_type: string, fn: (ev: MessageEvent) => void) {
			this.listeners.delete(fn);
		}
		close() {
			channels.get(this.name)?.delete(this);
			this.listeners.clear();
		}
	}
	Object.defineProperty(window, 'BroadcastChannel', { configurable: true, value: MockChannel });
	return { MockChannel, posted };
}

function makeMe(id = 'u1', overrides: Partial<Misskey.entities.MeDetailed> = {}): Misskey.entities.MeDetailed {
	return {
		id,
		username: id,
		host: null,
		name: id,
		avatarUrl: 'https://example.com/a.png',
		avatarBlurhash: null,
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		url: null,
		uri: null,
		movedTo: null,
		alsoKnownAs: null,
		createdAt: '2026-01-01T00:00:00Z',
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
		followersCount: 0,
		followingCount: 0,
		notesCount: 0,
		pinnedNoteIds: [],
		pinnedNotes: [],
		pinnedPageId: null,
		pinnedPage: null,
		publicReactions: true,
		followersVisibility: 'public',
		followingVisibility: 'public',
		twoFactorEnabled: false,
		usePasswordLessLogin: false,
		securityKeys: false,
		roles: [],
		memo: null,
		avatarId: null,
		bannerId: null,
		followedMessage: null,
		isModerator: false,
		isAdmin: false,
		injectFeaturedNote: true,
		receiveAnnouncementEmail: true,
		alwaysMarkNsfw: false,
		autoSensitive: false,
		carefulBot: false,
		autoAcceptFollowed: false,
		noCrawle: false,
		preventAiLearning: false,
		isExplorable: true,
		isDeleted: false,
		twoFactorBackupCodesStock: 'none',
		hideOnlineStatus: false,
		hasUnreadSpecifiedNotes: false,
		hasUnreadMentions: false,
		hasUnreadAnnouncement: false,
		unreadAnnouncements: [],
		hasUnreadAntenna: false,
		hasUnreadChannel: false,
		hasUnreadChatMessages: false,
		hasUnreadNotification: false,
		unreadNotificationsCount: 0,
		hasPendingReceivedFollowRequest: false,
		unreadNotifications: 0,
		mutedWords: [],
		hardMutedWords: [],
		mutedInstances: [],
		notificationRecieveConfig: {},
		emailNotificationTypes: [],
		achievements: [],
		loggedInDays: 1,
		policies: {
			gtlAvailable: true,
			ltlAvailable: true,
			canPublicNote: true,
			mentionLimit: 10,
			canInvite: true,
			inviteLimit: 0,
			inviteLimitCycle: 0,
			inviteExpirationTime: 0,
			canManageCustomEmojis: false,
			canManageAvatarDecorations: false,
			canSearchNotes: true,
			canUseTranslator: false,
			canHideAds: false,
			driveCapacityMb: 100,
			maxFileSizeMb: 10,
			uploadableFileTypes: ['*/*'],
			alwaysMarkNsfw: false,
			canUpdateBioMedia: false,
			pinLimit: 5,
			antennaLimit: 5,
			wordMuteLimit: 100,
			webhookLimit: 5,
			clipLimit: 10,
			noteEachClipsLimit: 100,
			userListLimit: 10,
			userEachUserListsLimit: 100,
			rateLimitFactor: 1,
			avatarDecorationLimit: 1,
			chatAvailability: 'available',
			noteLimitPerDay: 1000,
		},
		...overrides,
	} as unknown as Misskey.entities.MeDetailed;
}

describe('pakki Round 2 review fixes', () => {
	const originalLocation = window.location;
	const originalFetch = window.fetch;
	const originalBroadcastChannel = window.BroadcastChannel;
	const originalIndexedDb = window.indexedDB;
	const originalWebSocket = window.WebSocket;
	const originalServiceWorker = window.navigator.serviceWorker;

	afterEach(() => {
		closePostForm();
		disposeStream();
		resetSigningOutForTests();
		resetSwOrderListenerForTests();
		resetLegacyDeviceSyncForTests();
		setAccount(null);
		window.localStorage.clear();
		reloadPreferencesFromStorage();
		Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
		window.fetch = originalFetch;
		Object.defineProperty(window, 'BroadcastChannel', { configurable: true, value: originalBroadcastChannel });
		Object.defineProperty(window, 'indexedDB', { configurable: true, value: originalIndexedDb });
		Object.defineProperty(window, 'WebSocket', { configurable: true, value: originalWebSocket });
		Object.defineProperty(window.navigator, 'serviceWorker', { configurable: true, value: originalServiceWorker });
		vi.restoreAllMocks();
	});

	test('#1 & #3: reload channel uses native:reload, broadcasts switchStoredAccount, and idb reads idbfallback::', async () => {
		const { MockChannel, posted } = makeBroadcastChannelBus();
		const reloadSpy = vi.fn();
		Object.defineProperty(window, 'location', {
			configurable: true,
			value: {
				...originalLocation,
				origin: 'https://example.com',
				host: 'example.com',
				href: 'https://example.com/?loginId=u2',
				pathname: '/',
				search: '?loginId=u2',
				hash: '',
				reload: reloadSpy,
				replace: vi.fn(),
			},
		});
		Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });

		bindReloadBroadcastChannel();
		const vueReload = new MockChannel('reload');
		vueReload.postMessage('/after-vue');
		expect(window.location.href).toBe('https://example.com/?loginId=u2');

		const nativeVueReload = new MockChannel('native:reload');
		nativeVueReload.postMessage(null);
		expect(reloadSpy).toHaveBeenCalledTimes(1);

		const stateKey = 'pizzax::base';
		window.localStorage.setItem(`idbfallback::${stateKey}`, JSON.stringify({
			accountTokens: { [`${host}/u2`]: 'tok-u2' },
		}));
		window.localStorage.setItem('idbfallback::pizzax::base::u2', JSON.stringify({
			visibility: 'followers',
			localOnly: true,
		}));
		window.fetch = vi.fn(async () => new Response(JSON.stringify(makeMe('u2')), { status: 200 }));

		await switchStoredAccount(host, 'u2');
		expect(posted.some((m) => m.name === 'native:reload' && m.data === null)).toBe(true);
		expect(getStoreVal('visibility')).toBe('followers');
		expect(getStoreVal('localOnly')).toBe(true);
		expect(await idbGet('pizzax::base::u2')).toEqual({ visibility: 'followers', localOnly: true });

		await idbSet('test-fallback', { ok: true });
		expect(JSON.parse(window.localStorage.getItem('idbfallback::test-fallback') ?? 'null')).toEqual({ ok: true });

		setAccount({ ...makeMe('u1'), token: 'tok-u1' });
		const switched = await resolveBootLoginIdIfPresent();
		expect(switched).toBe(true);
		expect(getAccount()?.id).toBe('u2');
	});

	test('#2: signoutPakki prevents in-flight /api/i and draft writes from repopulating localStorage', async () => {
		makeBroadcastChannelBus();
		Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
		Object.defineProperty(window, 'location', {
			configurable: true,
			value: { ...originalLocation, href: 'https://example.com/', pathname: '/', search: '', hash: '', reload: vi.fn(), replace: vi.fn() },
		});

		setAccount({ ...makeMe('u1'), token: 'tok-1' });
		let resolveRefresh!: (res: Response) => void;
		window.fetch = vi.fn(() => new Promise<Response>((res) => {
			resolveRefresh = res;
		}));
		const refreshPromise = refreshCurrentAccount();

		const signoutPromise = signoutPakki();
		resolveRefresh(new Response(JSON.stringify(makeMe('u1')), { status: 200 }));
		await refreshPromise;
		await signoutPromise;

		writeChatDraft('user:u2', 'should-not-write', null);
		setStoreVal('visibility', 'public');
		expect(window.localStorage.getItem('account')).toBeNull();
		expect(window.localStorage.getItem('chatMessageDrafts')).toBeNull();
	});

	test('#4 & #5: hydrateLegacyAccountDeviceStore refreshes stale cache and serializes writes', async () => {
		makeBroadcastChannelBus();
		Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
		setAccount({ ...makeMe('u1'), token: 'tok-1' });

		window.localStorage.setItem('miux:pakki:visibility:u1', 'public');
		window.localStorage.setItem('miux:pakki:localOnly:u1', 'false');
		reloadPreferencesFromStorage();
		expect(getStoreVal('visibility')).toBe('public');

		window.localStorage.setItem('idbfallback::pizzax::base::u1', JSON.stringify({
			visibility: 'followers',
			localOnly: true,
		}));
		await hydrateLegacyAccountDeviceStore('u1');
		expect(getStoreVal('visibility')).toBe('followers');
		expect(getStoreVal('localOnly')).toBe(true);
		expect(window.localStorage.getItem('miux:pakki:visibility:u1')).toBe('followers');

		setRememberedPublishState('home', false);
		await hydrateLegacyAccountDeviceStore('u1');
		expect(await idbGet('pizzax::base::u1')).toEqual({ visibility: 'home', localOnly: false });

		initLegacyDeviceLiveSync();
		const vuePizzax = new window.BroadcastChannel('native:pizzax::base');
		vuePizzax.postMessage({ where: 'deviceAccount', userId: 'u1', key: 'visibility', value: 'followers' });
		expect(getStoreVal('visibility')).toBe('followers');
	});

	test('#6: direct renote honors remembered visibility and localOnly instead of hardcoding public', async () => {
		Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
		setAccount({ ...makeMe('u1'), token: 'tok-1' });
		window.localStorage.setItem('preferences:pakki', JSON.stringify({
			version: '1',
			modifiedAt: 1,
			preferences: {
				rememberNoteVisibility: [[{}, true, {}]],
				defaultNoteVisibility: [[{}, 'public', {}]],
				defaultNoteLocalOnly: [[{}, false, {}]],
			},
		}));
		window.localStorage.setItem('miux:pakki:visibility:u1', 'followers');
		window.localStorage.setItem('miux:pakki:localOnly:u1', 'true');
		reloadPreferencesFromStorage();

		const createBodies: Array<Record<string, unknown>> = [];
		window.fetch = vi.fn(async (input, init) => {
			const url = String(input);
			if (url.endsWith('/notes/state')) return new Response(JSON.stringify({ myRenoteId: null }), { status: 200 });
			if (url.endsWith('/notes/create')) {
				createBodies.push(JSON.parse(String(init?.body ?? '{}')));
				return new Response(JSON.stringify({
					createdNote: { id: 'rn1', userId: 'u1', createdAt: '2026-01-01T00:00:00Z', visibility: 'followers', text: null, reactions: {} },
				}), { status: 200 });
			}
			return new Response(JSON.stringify({}), { status: 200 });
		});

		const hostEl = window.document.createElement('div');
		window.document.body.appendChild(hostEl);
		const root = createRoot(hostEl);
		const note = {
			id: 'n1',
			userId: 'u2',
			user: makeMe('u2'),
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'public',
			localOnly: false,
			renoteCount: 0,
			repliesCount: 0,
			reactions: {},
			reactionEmojis: {},
			files: [],
		} as unknown as Misskey.entities.Note;

		await act(async () => {
			root.render(<NoteActions rawNote={note} appearNote={note} initialIsMyPureRenote={false} />);
		});
		const btns = hostEl.querySelectorAll('button');
		await act(async () => {
			btns[1]?.click();
		});
		expect(createBodies).toHaveLength(1);
		expect(createBodies[0].visibility).toBe('followers');
		expect(createBodies[0].localOnly).toBe(true);

		act(() => root.unmount());
		hostEl.remove();
	});

	test('#7: connectStreamChannel multiplexes single main channel without opening duplicate backend channels', () => {
		const sent: Array<{ type: string; body?: { id?: string; channel?: string } }> = [];
		type MockWsHandle = {
			onopen: (() => void) | null;
			onmessage: ((ev: MessageEvent) => void) | null;
		};
		let activeWs: MockWsHandle | null = null;
		const registerWs = (inst: MockWsHandle) => {
			activeWs = inst;
		};
		class MockWS {
			static OPEN = 1;
			static CONNECTING = 0;
			readyState = 1;
			onopen: (() => void) | null = null;
			onmessage: ((ev: MessageEvent) => void) | null = null;
			onclose: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor() {
				registerWs(this as unknown as MockWsHandle);
			}
			send(raw: string) {
				sent.push(JSON.parse(raw));
			}
			close() {}
		}
		Object.defineProperty(window, 'WebSocket', { configurable: true, value: MockWS });

		const bootEvents: string[] = [];
		const chatEvents: string[] = [];
		const unsubBoot = connectStreamChannel('main', undefined, (type) => bootEvents.push(type));
		const wsHandle = activeWs as MockWsHandle | null;
		wsHandle?.onopen?.();
		const unsubChat = connectStreamChannel('main', undefined, (type) => chatEvents.push(type));

		const mainConnects = sent.filter((s) => s.type === 'connect' && s.body?.channel === 'main');
		expect(mainConnects).toHaveLength(1);
		const channelId = mainConnects[0].body?.id;

		wsHandle?.onmessage?.({
			data: JSON.stringify({ type: 'channel', body: { id: channelId, type: 'mention', body: { id: 'm1' } } }),
		} as MessageEvent);
		expect(bootEvents).toEqual(['mention']);
		expect(chatEvents).toEqual(['mention']);

		unsubChat();
		expect(sent.filter((s) => s.type === 'disconnect')).toHaveLength(0);
		unsubBoot();
		expect(sent.filter((s) => s.type === 'disconnect')).toHaveLength(1);
	});

	test('#8, #9, #10: dual-stream holdback cursor, 3-source chat home history, and scoped group search', async () => {
		const me = makeMe('me');
		setAccount({ ...me, token: 'tok' });
		const peer = makeMe('p1', { host: null });

		const recentChats = Array.from({ length: 20 }, (_, i) => ({
			id: `c${40 - i}`,
			createdAt: new Date(Date.UTC(2026, 4, 10, 12, 0 - i)).toISOString(),
			fromUserId: 'p1',
			toUserId: 'me',
			text: `chat-${40 - i}`,
			reactions: [],
		})) as unknown as Misskey.entities.ChatMessage[];
		const olderChats = Array.from({ length: 20 }, (_, i) => ({
			id: `c${20 - i}`,
			createdAt: new Date(Date.UTC(2026, 4, 10, 11, 40 - i)).toISOString(),
			fromUserId: 'p1',
			toUserId: 'me',
			text: `chat-${20 - i}`,
			reactions: [],
		})) as unknown as Misskey.entities.ChatMessage[];
		const oldFedDm = {
			id: 'd-old',
			userId: 'p1',
			user: peer,
			createdAt: '2026-03-01T00:00:00Z',
			visibility: 'specified',
			visibleUserIds: ['p1', 'me'],
			text: 'old-dm',
			reactions: {},
		} as unknown as Misskey.entities.Note;

		const apiCalls: Array<{ ep: string; body: Record<string, unknown> }> = [];
		window.fetch = vi.fn(async (input, init) => {
			const ep = String(input).replace(/^.*\/api\//, '');
			const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
			apiCalls.push({ ep, body });
			if (ep === 'chat/messages/user-timeline' && body.untilId === 'c21') {
				return new Response(JSON.stringify(olderChats), { status: 200 });
			}
			if (ep === 'notes/direct-messages' && body.query === 'hello') {
				return new Response(JSON.stringify([]), { status: 200 });
			}
			if (ep === 'chat/rooms/invitations/inbox') return new Response(JSON.stringify([]), { status: 200 });
			if (ep === 'chat/history' && body.room === false) {
				return new Response(JSON.stringify([recentChats[0]]), { status: 200 });
			}
			if (ep === 'chat/history' && body.room === true) {
				return new Response(JSON.stringify([
					{ id: 'r1', toRoomId: 'room-1', toRoom: { id: 'room-1', name: 'Lounge', owner: peer }, fromUserId: 'p1', text: 'room hi', createdAt: '2026-05-10T13:00:00Z', reactions: [] },
				]), { status: 200 });
			}
			if (ep === 'notes/direct-messages' && body.history === true) {
				return new Response(JSON.stringify([
					{ id: 'fed-group-1', userId: 'p2', user: makeMe('p2'), createdAt: '2026-05-10T14:00:00Z', visibility: 'specified', visibleUserIds: ['me', 'p1', 'p2'], text: '@p1 hi group', reactions: {} },
				]), { status: 200 });
			}
			if (ep === 'users/show') {
				return new Response(JSON.stringify([peer, makeMe('p2')]), { status: 200 });
			}
			return new Response(JSON.stringify([]), { status: 200 });
		});

		const buffer = new Map<string, UnifiedChatMessage>();
		for (const item of recentChats) {
			buffer.set(item.id, normalizeChatMessage(item, me, peer));
		}
		buffer.set('d-old', noteToUnifiedMessage(oldFedDm, me, peer));

		const dual: DualStreamState = {
			active: true,
			chatCursorId: 'c21',
			chatHasMore: true,
			chatFloorMs: new Date(recentChats[19].createdAt).getTime(),
			directCursorId: 'd-old',
			directHasMore: false,
			directFloorMs: new Date(oldFedDm.createdAt).getTime(),
			buffer,
		};
		const page2 = await fetchOlderDualStreamPage({
			dual,
			peer,
			me,
			limit: 30,
			captureDirectNotes: () => {},
		});
		expect(page2.messages).toHaveLength(41);
		expect(page2.messages[0].id).toBe('d-old');
		expect(page2.messages[1].id).toBe('c1');
		expect(page2.canMore).toBe(false);
		expect(apiCalls.some((c) => c.ep === 'chat/messages/user-timeline' && c.body.untilId === 'c21')).toBe(true);

		await runScopedConversationSearch({
			query: 'hello',
			kind: 'direct',
			me,
			peer: null,
			room: null,
			directPeerIds: ['p1', 'p2'],
			memberMap: new Map(),
		});
		expect(apiCalls.some((c) => c.ep === 'chat/messages/search')).toBe(false);
		expect(apiCalls.some((c) => c.ep === 'notes/direct-messages' && Array.isArray(c.body.participantIds))).toBe(true);

		const chatEl = window.document.createElement('div');
		window.document.body.appendChild(chatEl);
		const chatRoot = createRoot(chatEl);
		await act(async () => {
			chatRoot.render(<ChatView />);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(apiCalls.some((c) => c.ep === 'chat/history' && c.body.room === true)).toBe(true);
		expect(apiCalls.some((c) => c.ep === 'notes/direct-messages' && c.body.history === true)).toBe(true);
		expect(apiCalls.some((c) => c.ep === 'notes/mentions')).toBe(false);
		expect(chatEl.textContent).toContain('Lounge');
		act(() => chatRoot.unmount());
		chatEl.remove();
	});

	test('#11 & #12: PostFormModal gates multi-recipient lookup and restores/clears chat & post drafts', async () => {
		const me = makeMe('me');
		const author = makeMe('b');
		const coRecipient = makeMe('c');
		setAccount({ ...me, token: 'tok' });

		let resolveUsers!: (res: Response) => void;
		window.fetch = vi.fn((input) => {
			const ep = String(input).replace(/^.*\/api\//, '');
			if (ep === 'users/show') {
				return new Promise<Response>((res) => {
					resolveUsers = res;
				});
			}
			return Promise.resolve(new Response(JSON.stringify({
				createdNote: { id: 'n-created', userId: 'me', createdAt: '2026-01-01T00:00:00Z', visibility: 'public', text: 'drafted', reactions: {} },
			}), { status: 200 }));
		});

		const hostEl = window.document.createElement('div');
		window.document.body.appendChild(hostEl);
		const root = createRoot(hostEl);
		const replyNote = {
			id: 'rep-1',
			userId: 'b',
			user: author,
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'specified',
			visibleUserIds: ['me', 'b', 'c'],
			text: 'secret',
			reactions: {},
		} as unknown as Misskey.entities.Note;

		await act(async () => {
			openPostForm({ reply: replyNote, initialText: 'reply text' });
			root.render(<PostFormModal />);
		});
		const submitBtnWhileLoading = window.document.body.querySelector('button[data-pakki-quick-submit="true"]') as HTMLButtonElement | null;
		expect(submitBtnWhileLoading?.disabled).toBe(true);

		await act(async () => {
			resolveUsers(new Response(JSON.stringify([coRecipient]), { status: 200 }));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(window.document.body.textContent).toContain('@c');
		expect((window.document.body.querySelector('button[data-pakki-quick-submit="true"]') as HTMLButtonElement | null)?.disabled).toBe(false);
		act(() => closePostForm());

		window.fetch = vi.fn(() => Promise.reject(new Error('lookup failed')));
		await act(async () => {
			openPostForm({ reply: replyNote, initialText: 'reply text' });
			root.render(<PostFormModal />);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect((window.document.body.querySelector('button[data-pakki-quick-submit="true"]') as HTMLButtonElement | null)?.disabled).toBe(true);
		act(() => closePostForm());

		window.fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify({
			createdNote: { id: 'n-created', userId: 'me', createdAt: '2026-01-01T00:00:00Z', visibility: 'public', text: 'drafted', reactions: {} },
		}), { status: 200 })));

		await act(async () => {
			openPostForm({});
			root.render(<PostFormModal />);
		});
		const textarea = window.document.body.querySelector('textarea') as HTMLTextAreaElement;
		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
		await act(async () => {
			setter?.call(textarea, 'persisted note draft');
			textarea.dispatchEvent(new Event('input', { bubbles: true }));
		});
		const backdrop = window.document.body.querySelector('div[class*="backdrop"]') as HTMLElement;
		await act(async () => {
			backdrop.click();
		});
		expect(JSON.parse(window.localStorage.getItem('drafts') ?? '{}')['note:me']?.data?.text).toBe('persisted note draft');

		await act(async () => {
			openPostForm({});
			root.render(<PostFormModal />);
		});
		const restoredArea = window.document.body.querySelector('textarea') as HTMLTextAreaElement;
		expect(restoredArea.value).toBe('persisted note draft');

		const sendBtn = window.document.body.querySelector('button[data-pakki-quick-submit="true"]') as HTMLButtonElement | null;
		await act(async () => {
			sendBtn?.click();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(JSON.parse(window.localStorage.getItem('drafts') ?? '{}')['note:me']).toBeUndefined();

		const hookRef: { current: ReturnType<typeof useChatRoom> | null } = { current: null };

		function ChatHarness() {
			hookRef.current = useChatRoom('user', 'peer-draft');
			return null;
		}

		const chatHost = window.document.createElement('div');
		window.document.body.appendChild(chatHost);
		const chatRoot = createRoot(chatHost);
		await act(async () => {
			chatRoot.render(<ChatHarness />);
			await Promise.resolve();
			await Promise.resolve();
		});
		await act(async () => {
			hookRef.current?.setText('hello chat draft');
		});
		act(() => chatRoot.unmount());
		expect(readChatDraft(computeChatDraftKey('user', 'peer-draft', 'me'))?.text).toBe('hello chat draft');

		const chatRoot2 = createRoot(chatHost);
		await act(async () => {
			chatRoot2.render(<ChatHarness />);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(hookRef.current?.text).toBe('hello chat draft');
		act(() => chatRoot2.unmount());
		chatHost.remove();
		act(() => root.unmount());
		hostEl.remove();
	});

	test('Round 3 hardening: tx commit/abort fallback, cross-tab signout, message permalink, removed/missing recipients, account draft isolation, send race, scheduledAt, local group DM, SW order, empty CW', async () => {
		makeBroadcastChannelBus();
		const reloadSpy = vi.fn();
		Object.defineProperty(window, 'location', {
			configurable: true,
			value: {
				...originalLocation,
				origin: 'https://example.com',
				host,
				href: 'https://example.com/',
				pathname: '/',
				search: '',
				hash: '',
				reload: reloadSpy,
				replace: vi.fn(),
			},
		});

		const meA = makeMe('ua');
		const meB = makeMe('ub');
		setAccount({ ...meA, token: 'tok-a' });
		writeChatDraft(computeChatDraftKey('user', 'p1', 'ua'), 'draft-for-a', null);
		setAccount({ ...meB, token: 'tok-b' });
		expect(readChatDraft(computeChatDraftKey('user', 'p1', 'ub'))).toBeNull();
		const repKeyA = computePostDraftKey({ reply: { id: 'rep9' } as Misskey.entities.Note }, 'ua');
		const repKeyB = computePostDraftKey({ reply: { id: 'rep9' } as Misskey.entities.Note }, 'ub');
		expect(repKeyA).not.toBe(repKeyB);

		window.localStorage.setItem('idbfallback::tx-abort-key', JSON.stringify({ v: 'keep' }));
		const abortListeners: Record<string, Array<() => void>> = {};
		const reqObj: Record<string, unknown> = {};
		const txObj = {
			addEventListener: (ev: string, fn: () => void) => {
				abortListeners[ev] = abortListeners[ev] ?? [];
				abortListeners[ev].push(fn);
			},
			objectStore: () => ({
				put: () => {
					queueMicrotask(() => {
						(reqObj.onsuccess as (() => void) | undefined)?.();
						queueMicrotask(() => {
							for (const fn of abortListeners.abort ?? []) fn();
						});
					});
					return reqObj;
				},
			}),
		};
		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			value: {
				open: () => {
					const openReq: Record<string, unknown> = {
						result: {
							objectStoreNames: { contains: () => true },
							transaction: () => txObj,
							close: () => {},
						},
					};
					queueMicrotask(() => {
						(openReq.onsuccess as (() => void) | undefined)?.();
					});
					return openReq;
				},
			},
		});
		await idbSet('tx-abort-key', { v: 'new-fallback' });
		expect(JSON.parse(window.localStorage.getItem('idbfallback::tx-abort-key') ?? 'null')).toEqual({ v: 'new-fallback' });
		Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });

		bindReloadBroadcastChannel();
		window.localStorage.removeItem('account');
		const ch = new window.BroadcastChannel('native:reload');
		ch.postMessage('/');
		expect(isSigningOut()).toBe(true);
		writeChatDraft('ua:user:p1', 'must-not-resurrect', null);
		expect(window.localStorage.getItem('chatMessageDrafts')).not.toContain('must-not-resurrect');
		resetSigningOutForTests();

		setAccount({ ...meA, token: 'tok-a', policies: { ...meA.policies, chatAvailability: 'readonly' } });
		const peerLocal = makeMe('p-local', { host: null });
		const peerLocal2 = makeMe('p-local-2', { host: null });
		const createCalls: Array<{ ep: string; body: Record<string, unknown> }> = [];
		window.fetch = vi.fn(async (input, init) => {
			const ep = String(input).replace(/^.*\/api\//, '');
			const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
			createCalls.push({ ep, body });
			if (ep === 'chat/messages/show') {
				return new Response(JSON.stringify({ id: 'msg1', fromUserId: 'p-local', toUserId: 'ua', createdAt: '2026-01-01T00:00:00Z', text: 'hi' }), { status: 200 });
			}
			if (ep === 'users/show') {
				const ids = body.userIds as string[] | undefined;
				if (ids?.includes('missing-u')) return new Response(JSON.stringify([]), { status: 200 });
				return new Response(JSON.stringify(ids ? [peerLocal, peerLocal2] : peerLocal), { status: 200 });
			}
			if (ep === 'chat/messages/user-timeline') {
				return new Response(JSON.stringify([{ id: 'msg1', fromUserId: 'p-local', toUserId: 'ua', createdAt: '2026-01-01T00:00:00Z', text: 'hi', reactions: [] }]), { status: 200 });
			}
			if (ep === 'notes/direct-messages') return new Response(JSON.stringify([]), { status: 200 });
			if (ep === 'notes/create') {
				return new Response(JSON.stringify({ createdNote: { id: 'dm-note', userId: 'ua', user: meA, createdAt: '2026-01-01T00:00:00Z', visibility: 'specified', visibleUserIds: ['p-local', 'p-local-2'], text: '@p-local hi', reactions: {} } }), { status: 200 });
			}
			return new Response(JSON.stringify({}), { status: 200 });
		});

		const loadedMsg = await loadInitialChatConversation({ kind: 'message', target: 'msg1', me: meA });
		expect(loadedMsg.dualState.active).toBe(true);
		expect(loadedMsg.messages).toHaveLength(1);

		let resolveSend!: (r: Response) => void;
		let hookChat: ReturnType<typeof useChatRoom> | null = null;
		const chatRefObj: { current: ReturnType<typeof useChatRoom> | null } = { current: null };

		function GroupChatHarness() {
			hookChat = useChatRoom('direct', 'p-local,p-local-2');
			chatRefObj.current = hookChat;
			return null;
		}

		const cHost = window.document.createElement('div');
		window.document.body.appendChild(cHost);
		const cRoot = createRoot(cHost);
		await act(async () => {
			cRoot.render(<GroupChatHarness />);
			await Promise.resolve();
			await Promise.resolve();
		});
		window.fetch = vi.fn(async (input, init) => {
			const ep = String(input).replace(/^.*\/api\//, '');
			const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
			createCalls.push({ ep, body });
			return new Promise<Response>((res) => {
				resolveSend = res;
			});
		});
		await act(async () => {
			chatRefObj.current?.setText('first group msg');
		});
		let pendingSend!: Promise<void>;
		await act(async () => {
			pendingSend = chatRefObj.current?.sendMessage() ?? Promise.resolve();
		});
		await act(async () => {
			chatRefObj.current?.setText('second typed mid-flight');
		});
		await act(async () => {
			resolveSend(new Response(JSON.stringify({ createdNote: { id: 'gn1', userId: 'ua', user: meA, createdAt: '2026-01-01T00:00:00Z', visibility: 'specified', visibleUserIds: ['p-local', 'p-local-2'], text: '@p-local first group msg', reactions: {} } }), { status: 200 }));
			await pendingSend;
		});
		const groupSendCall = createCalls.find((c) => c.ep === 'notes/create');
		expect(groupSendCall?.body.localOnly).toBe(true);
		expect(chatRefObj.current?.text).toBe('second typed mid-flight');
		act(() => cRoot.unmount());
		cHost.remove();

		expect(canPublishQuickNote({ text: 'ok', maxLength: 100, filesCount: 0, poll: null, submitting: false, uploading: false, cwOpen: true, cw: '   ' })).toBe(false);
		expect(canPublishQuickNote({ text: 'ok', maxLength: 100, filesCount: 0, poll: null, submitting: false, uploading: false, cwOpen: true, cw: 'cw here' })).toBe(true);

		const scheduledCalls: Array<{ ep: string; body: Record<string, unknown> }> = [];
		window.fetch = vi.fn(async (input, init) => {
			const ep = String(input).replace(/^.*\/api\//, '');
			const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
			scheduledCalls.push({ ep, body });
			if (ep === 'users/show') {
				const ids = body.userIds as string[];
				if (ids.includes('missing-u')) return new Response(JSON.stringify([makeMe('b')]), { status: 200 });
				return new Response(JSON.stringify([makeMe('b')]), { status: 200 });
			}
			return new Response(JSON.stringify({ id: 'sched-1' }), { status: 200 });
		});

		const mHost = window.document.createElement('div');
		window.document.body.appendChild(mHost);
		const mRoot = createRoot(mHost);
		await act(async () => {
			openPostForm({
				reply: {
					id: 'rep-missing',
					userId: 'b',
					user: makeMe('b'),
					visibility: 'specified',
					visibleUserIds: ['ua', 'b', 'missing-u'],
				} as unknown as Misskey.entities.Note,
				initialText: 'secret',
			});
			mRoot.render(<PostFormModal />);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect((window.document.body.querySelector('button[data-pakki-quick-submit="true"]') as HTMLButtonElement | null)?.disabled).toBe(true);
		act(() => closePostForm());

		const repKey = computePostDraftKey({ reply: { id: 'rep-removed-c' } as Misskey.entities.Note }, 'ua');
		writePostDraft(repKey, {
			text: 'only for b',
			useCw: false,
			cw: null,
			visibility: 'specified',
			localOnly: false,
			files: [],
			poll: null,
			visibleUserIds: ['b'],
			reactionAcceptance: null,
		});
		await act(async () => {
			openPostForm({
				reply: {
					id: 'rep-removed-c',
					userId: 'b',
					user: makeMe('b'),
					visibility: 'specified',
					visibleUserIds: ['ua', 'b', 'c'],
				} as unknown as Misskey.entities.Note,
			});
			mRoot.render(<PostFormModal />);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(window.document.body.textContent).not.toContain('@c');
		act(() => closePostForm());

		writePostDraft('note:ua', {
			text: 'future note',
			useCw: false,
			cw: null,
			visibility: 'public',
			localOnly: false,
			files: [],
			poll: null,
			reactionAcceptance: null,
			scheduledAt: 1999999999000,
		});
		await act(async () => {
			openPostForm({});
			mRoot.render(<PostFormModal />);
		});
		await act(async () => {
			(window.document.body.querySelector('button[data-pakki-quick-submit="true"]') as HTMLButtonElement | null)?.click();
			await Promise.resolve();
			await Promise.resolve();
		});
		const draftCreate = scheduledCalls.find((c) => c.ep === 'notes/drafts/create');
		expect(draftCreate?.body.scheduledAt).toBe(1999999999000);
		expect(draftCreate?.body.isActuallyScheduled).toBe(true);

		const swListeners: Array<(ev: MessageEvent) => void> = [];
		Object.defineProperty(window.navigator, 'serviceWorker', {
			configurable: true,
			value: {
				addEventListener: (_type: string, fn: (ev: MessageEvent) => void) => swListeners.push(fn),
			},
		});
		initSwOrderListener();
		navigateTo('/');
		await act(async () => {
			for (const fn of swListeners) {
				fn({ data: { type: 'order', order: 'push', url: '/notes/note-sw-1', loginId: 'ua' } } as MessageEvent);
			}
			await Promise.resolve();
		});
		expect(getRouteMatch().fullPath).toBe('/notes/note-sw-1');

		act(() => mRoot.unmount());
		mHost.remove();
	});
});
