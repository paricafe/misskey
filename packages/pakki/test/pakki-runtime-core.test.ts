/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import type { AccountWithToken } from '@/runtime/session.js';
import { createPakkiProfileFromExisting, isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { getPakkiTheme } from '@/core/pakki-palette.js';
import { compileTheme, toHexColorString } from '@/runtime/theme.js';
import { createNoteReactionOutbox, makePersistentOutboxStorageKey, NOTE_REACTION_OUTBOX_NAMESPACE } from '@@/js/note-reaction-outbox.js';
import { isPakkiNoteReactionPending } from '@/core/note-reactions.js';
import {
	PAKKI_MAX_CACHED_NOTES,
	PAKKI_MAX_DELETED_NOTE_IDS,
	applyNoteUpdatedEvent,
	clearPakkiEntityStore,
	getPakkiNote,
	getPakkiUser,
	ingestPakkiNotes,
	isPakkiNoteDeleted,
	markPakkiNoteDeleted,
	subscribeNoteEventsForId,
	subscribePakkiNote,
	subscribePakkiUser,
} from '@/core/entity-store.js';
import {
	computeStreamReconnectDelayMs,
	createPakkiApiRuntime,
	disposeStream,
	isMisskeyNoteEntity,
	pakkiApi,
} from '@/runtime/api.js';
import { subscribeGlobalEvent } from '@/runtime/global-events.js';
import {
	commitPref,
	getPref,
	getPrefMeta,
	getStoreVal,
	reloadPreferencesFromStorage,
	resetAnyPref,
	setStoreVal,
} from '@/runtime/preferences.js';
import {
	getAccount,
	getServerContextClip,
	getServerContextNote,
	getServerContextUser,
	normalizeUiMode,
	patchAccount,
	recordClientVersion,
	setAccount,
	subscribeSession,
} from '@/runtime/session.js';
import { isWideAreaRoutePath } from '@/runtime/router.js';
import { pakkiStorage } from '@/runtime/storage.js';

describe('pakki runtime foundations', () => {
	beforeEach(() => {
		clearPakkiEntityStore();
	});

	afterEach(() => {
		disposeStream();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it.each([
		[null, null, false],
		[null, '2026.12.0-pari.8', true],
		['2026.12.0-pari.9', null, true],
		['2026.12.0-pari.10', '2026.12.0-pari.7', false],
		['2026.12.0-pari.11', null, false],
		['invalid', null, false],
	] as const)('records the client upgrade once from %s with cached server %s', (last, cached, expected) => {
		const storage = new Map<string, string | null>([['lastVersion', last], ['v', cached]]);
		vi.spyOn(pakkiStorage, 'getItem').mockImplementation(key => storage.get(key) ?? null);
		vi.spyOn(pakkiStorage, 'setItem').mockImplementation((key, value) => { storage.set(key, value); });
		expect(recordClientVersion('2026.12.0-pari.10')).toBe(expected);
		expect(recordClientVersion('2026.12.0-pari.10')).toBe(false);
	});

	it('compiles monochrome light and dark contrast themes cleanly', () => {
		const lightMed = compileTheme(getPakkiTheme(false, 'medium'));
		expect(lightMed.bg).toBe('rgb(248, 248, 250)');
		expect(lightMed.panel).toBe('rgb(239, 239, 243)');
		expect(lightMed.panelBorder).toBe('none');

		const darkHigh = compileTheme(getPakkiTheme(true, 'high'));
		expect(darkHigh.bg).toBe('rgb(0, 0, 0)');
		expect(darkHigh.panel).toBe('rgb(20, 20, 22)');
	});

	it('enforces pakki lock policy defaults on cloned profile', () => {
		expect(isPakkiLockedPrefKey('instanceTicker')).toBe(true);
		const profile = createPakkiProfileFromExisting(null);
		expect(profile.preferences.instanceTicker[0][1]).toBe('none');
		expect(profile.preferences.squareAvatars[0][1]).toBe(true);
		expect(profile.preferences.collapseRenotes[0][1]).toBe(true);
	});

	it('starts with independent palettes and migrates copied themes only once without losing Pakki choices', () => {
		const storage = window.localStorage;
		const original = storage.getItem('preferences');
		const pakki = storage.getItem('preferences:pakki');
		const light = { id: 'original-light', name: 'Light', author: 'test', base: 'light' as const, props: { bg: '#eee' } };
		const dark = { id: 'original-dark', name: 'Dark', author: 'test', base: 'dark' as const, props: { bg: '#222' } };
		const custom = { ...dark, props: { bg: '#111' } };
		const preferences = {
			lightTheme: [[{}, light, {}]],
			darkTheme: [[{}, dark, {}]],
			themes: [[{}, [light, dark], {}]],
		};
		const base = JSON.stringify({ id: 'original', preferences });
		try {
			storage.setItem('preferences', base);
			storage.removeItem('preferences:pakki');
			reloadPreferencesFromStorage();
			expect(getPref('pakkiFont')).toBe('rcmd');
			expect(getPref('emojiStyle')).toBe('twemoji');
			expect(getPref('lightTheme')).toBeNull();
			expect(getPref('darkTheme')).toBeNull();
			expect(getPref('themes')).toEqual([light, dark]);

			storage.setItem('preferences:pakki', JSON.stringify({
				id: 'existing', preferences: {
					...preferences, darkTheme: [[{}, custom, {}]], pakkiFont: [[{}, 'serif', {}]], emojiStyle: [[{}, 'blobmoji', {}]],
				},
			}));
			reloadPreferencesFromStorage();
			expect(getPref('lightTheme')).toBeNull();
			expect(getPref('darkTheme')).toEqual(custom);
			expect(getPref('pakkiFont')).toBe('serif');
			expect(getPref('emojiStyle')).toBe('blobmoji');
			resetAnyPref('emojiStyle');
			commitPref('lightTheme', light);
			reloadPreferencesFromStorage();
			expect(getPref('lightTheme')).toEqual(light);
			expect(getPref('emojiStyle')).toBe('twemoji');
			expect(storage.getItem('preferences')).toBe(base);
		} finally {
			if (original == null) storage.removeItem('preferences');
			else storage.setItem('preferences', original);
			if (pakki == null) storage.removeItem('preferences:pakki');
			else storage.setItem('preferences:pakki', pakki);
			reloadPreferencesFromStorage();
		}
	});

	it('updates normalized notes without touching unrelated note listeners', () => {
		const noteA = {
			id: 'n1',
			userId: 'u1',
			reactions: { '👍': 1 },
			text: 'hello',
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'public',
			localOnly: false,
			reactionEmojis: {},
			renoteCount: 0,
			repliesCount: 0,
		} as never;
		const noteB = {
			id: 'n2',
			userId: 'u1',
			reactions: {},
			text: 'world',
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'public',
			localOnly: false,
			reactionEmojis: {},
			renoteCount: 0,
			repliesCount: 0,
		} as never;
		ingestPakkiNotes([noteA, noteB]);

		let callsA = 0;
		let callsB = 0;
		const unsubA = subscribePakkiNote('n1', () => {
			callsA++;
		});
		const unsubB = subscribePakkiNote('n2', () => {
			callsB++;
		});

		applyNoteUpdatedEvent({ id: 'n1', type: 'reacted', body: { reaction: '👍', userId: 'u2' } }, 'u1');
		expect(callsA).toBe(1);
		expect(callsB).toBe(0);
		expect(getPakkiNote('n1')?.reactions['👍']).toBe(2);

		unsubA();
		unsubB();
	});

	it('retains a cross-tab confirmed reaction when WebSocket update arrives before StorageEvent clears outbox', async () => {
		const me = 'viewer-ws-first';
		const noteId = 'note-ws-first';
		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, me);
		window.localStorage.setItem('account', JSON.stringify({ id: me }));
		ingestPakkiNotes([{
			id: noteId,
			userId: 'author',
			visibility: 'public',
			createdAt: '2026-01-01T00:00:00Z',
			text: 'hello',
			reactions: {},
			reactionCount: 0,
			myReaction: null,
			repliesCount: 0,
			renoteCount: 0,
		} as never]);

		const done = Promise.withResolvers<void>();
		const sender = createNoteReactionOutbox({
			sendCreate: () => done.promise,
			sendDelete: async () => { throw new Error('unexpected delete'); },
		});
		try {
			sender.enqueue({ targetKey: noteId, currentConfirmed: null, desired: '👍' });
			window.dispatchEvent(new window.StorageEvent('storage', { key: storageKey, newValue: window.localStorage.getItem(storageKey) }));
			expect(isPakkiNoteReactionPending(noteId, me)).toBe(true);
			expect(getPakkiNote(noteId)?.myReaction).toBe('👍');

			applyNoteUpdatedEvent({ id: noteId, type: 'reacted', body: { reaction: '👍', userId: me } }, me);
			done.resolve();
			await Promise.resolve();
			await new Promise(resolve => setTimeout(resolve, 0));
			expect(window.localStorage.getItem(storageKey)).toBeNull();
			window.dispatchEvent(new window.StorageEvent('storage', { key: storageKey, newValue: null }));

			expect(isPakkiNoteReactionPending(noteId, me)).toBe(false);
			expect(getPakkiNote(noteId)?.myReaction).toBe('👍');
			expect(getPakkiNote(noteId)?.reactionCount).toBe(1);
		} finally {
			sender.dispose();
		}
	});

	it('skips redundant subscriber notifications when re-ingesting newly deserialized identical nested note/user JSON', () => {
		const makeDeserializedNote = (overrides: Record<string, unknown> = {}) => ({
			id: 'n-deep-1',
			userId: 'u-deep-1',
			user: {
				id: 'u-deep-1',
				username: 'alice',
				host: null,
				avatarUrl: 'https://example.com/a.png',
				avatarDecorations: [{ id: 'd1', url: 'https://example.com/d.png' }],
			},
			text: 'hello',
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'public',
			localOnly: false,
			reactions: { '👍': 2 },
			reactionEmojis: { custom: 'https://example.com/e.png' },
			emojis: { star: 'https://example.com/s.png' },
			files: [{ id: 'f1', url: 'https://example.com/f.png', isSensitive: false }],
			poll: {
				multiple: false,
				expiresAt: null,
				choices: [{ text: 'A', votes: 1, isVoted: false }],
			},
			renoteCount: 0,
			repliesCount: 0,
			...overrides,
		}) as never;

		ingestPakkiNotes([makeDeserializedNote()]);
		let noteNotifies = 0;
		let userNotifies = 0;
		const unsubNote = subscribePakkiNote('n-deep-1', () => { noteNotifies += 1; });
		const unsubUser = subscribePakkiUser('u-deep-1', () => { userNotifies += 1; });

		try {
			// Freshly deserialized identical JSON objects/arrays must NOT trigger redundant notifications.
			ingestPakkiNotes([makeDeserializedNote()]);
			expect(noteNotifies).toBe(0);
			expect(userNotifies).toBe(0);

			// Real nested changes (poll vote count, reactions, files sensitivity) MUST still notify.
			ingestPakkiNotes([makeDeserializedNote({
				poll: {
					multiple: false,
					expiresAt: null,
					choices: [{ text: 'A', votes: 2, isVoted: true }],
				},
			})]);
			expect(noteNotifies).toBe(1);
			expect(userNotifies).toBe(0);

			ingestPakkiNotes([makeDeserializedNote({
				poll: {
					multiple: false,
					expiresAt: null,
					choices: [{ text: 'A', votes: 2, isVoted: true }],
				},
				reactions: { '👍': 3 },
			})]);
			expect(noteNotifies).toBe(2);
		} finally {
			unsubNote();
			unsubUser();
		}
	});

	it('normalizes UI modes including legacy pakki-standalone and classifies wide routes', () => {
		expect(normalizeUiMode(null)).toBe('default');
		expect(normalizeUiMode('default')).toBe('default');
		expect(normalizeUiMode('deck')).toBe('deck');
		expect(normalizeUiMode('pakki')).toBe('pakki');
		expect(normalizeUiMode('pakki-standalone')).toBe('pakki');

		expect(isWideAreaRoutePath('/')).toBe(false);
		expect(isWideAreaRoutePath('/admin/users')).toBe(true);
		expect(isWideAreaRoutePath('/scratchpad')).toBe(true);
	});

	it('reads server context entities from #misskey_clientCtx', () => {
		const script = window.document.createElement('script');
		script.id = 'misskey_clientCtx';
		script.type = 'application/json';
		script.textContent = JSON.stringify({
			note: { id: 'ctx-note-1', text: 'from server' },
			user: { id: 'ctx-user-1', username: 'Alice', host: null },
			clip: { id: 'ctx-clip-1', name: 'Clips' },
		});
		window.document.body.appendChild(script);
		try {
			expect(getServerContextNote('ctx-note-1')?.text).toBe('from server');
			expect(getServerContextUser('alice', null)?.id).toBe('ctx-user-1');
			expect(getServerContextClip('ctx-clip-1')?.name).toBe('Clips');
		} finally {
			script.remove();
		}
	});

	it('evicts oldest unpinned notes and bounds deleted note tombstones', () => {
		const makeNote = (id: string): Misskey.entities.Note => ({
			id,
			userId: 'u-cache',
			reactions: {},
			reactionEmojis: {},
			reactionCount: 0,
			text: id,
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'public',
			localOnly: false,
			renoteCount: 0,
			repliesCount: 0,
		} as unknown as Misskey.entities.Note);

		ingestPakkiNotes([makeNote('pinned-oldest')]);
		const unsubPinned = subscribePakkiNote('pinned-oldest', () => {});

		const batch: Misskey.entities.Note[] = [];
		for (let i = 0; i < PAKKI_MAX_CACHED_NOTES + 5; i += 1) {
			batch.push(makeNote(`note-${i}`));
		}
		ingestPakkiNotes(batch);

		expect(getPakkiNote('pinned-oldest')?.id).toBe('pinned-oldest');
		expect(getPakkiNote('note-0')).toBeUndefined();
		expect(getPakkiNote('note-5')).toBeUndefined();
		expect(getPakkiNote(`note-${PAKKI_MAX_CACHED_NOTES + 4}`)?.id).toBe(`note-${PAKKI_MAX_CACHED_NOTES + 4}`);
		unsubPinned();

		for (let i = 0; i < PAKKI_MAX_DELETED_NOTE_IDS + 5; i += 1) {
			markPakkiNoteDeleted(`del-${i}`);
		}
		expect(isPakkiNoteDeleted('del-0')).toBe(false);
		expect(isPakkiNoteDeleted('del-4')).toBe(false);
		expect(isPakkiNoteDeleted(`del-${PAKKI_MAX_DELETED_NOTE_IDS + 4}`)).toBe(true);
	});

	it('rejects non-note entities in autoIngestValue while ingesting valid notes and users', async () => {
		expect(isMisskeyNoteEntity({ id: 'chat1', userId: 'u1', text: 'hi', createdAt: '2026-01-01T00:00:00Z' })).toBe(false);

		const realNote = {
			id: 'real-note-1',
			userId: 'u-real-1',
			text: 'valid note',
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'public',
			reactions: {},
			reactionEmojis: {},
			reactionCount: 0,
			repliesCount: 0,
			renoteCount: 0,
			user: {
				id: 'u-real-1',
				username: 'realuser',
				host: null,
				avatarUrl: '/avatar.png',
			},
		};
		const chatMessage = {
			id: 'chat-msg-1',
			userId: 'u-chat',
			text: 'dm body',
			createdAt: '2026-01-01T00:00:00Z',
		};
		const fetchSpy = vi.spyOn(window, 'fetch')
			.mockResolvedValueOnce(new Response(JSON.stringify([chatMessage]), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify({ createdNote: realNote }), { status: 200 }));

		await pakkiApi('chat/messages/user-timeline', {});
		expect(getPakkiNote('chat-msg-1')).toBeUndefined();

		await pakkiApi('notes/create', { text: 'valid note' });
		expect(getPakkiNote('real-note-1')?.text).toBe('valid note');
		expect(getPakkiUser('u-real-1')?.username).toBe('realuser');
		expect(fetchSpy).toHaveBeenCalledTimes(2);
	});

	it('bounds stream reconnect backoff with jitter, requests timeline catch-up, and cleans up on dispose', () => {
		expect(computeStreamReconnectDelayMs(0, () => 0)).toBe(250);
		expect(computeStreamReconnectDelayMs(0, () => 0.99)).toBe(990);
		expect(computeStreamReconnectDelayMs(1, () => 0.9)).toBe(1800);
		expect(computeStreamReconnectDelayMs(10, () => 0.99)).toBe(29700);
		expect(computeStreamReconnectDelayMs(10, () => 0.5)).toBe(15000);

		vi.useFakeTimers();
		vi.spyOn(Math, 'random').mockReturnValue(0.9);

		const sockets: Array<{
			readyState: number;
			send: ReturnType<typeof vi.fn>;
			close: ReturnType<typeof vi.fn>;
			onopen: (() => void) | null;
			onmessage: ((ev: { data: string }) => void) | null;
			onclose: (() => void) | null;
			onerror: (() => void) | null;
		}> = [];

		class MockWebSocket {
			public static readonly CONNECTING = 0;
			public static readonly OPEN = 1;
			public static readonly CLOSING = 2;
			public static readonly CLOSED = 3;
			public readyState = 0;
			public send = vi.fn();
			public close = vi.fn(() => {
				this.readyState = 3;
			});
			public onopen: (() => void) | null = null;
			public onmessage: ((ev: { data: string }) => void) | null = null;
			public onclose: (() => void) | null = null;
			public onerror: (() => void) | null = null;
			constructor(_url: string) {
				sockets.push(this);
			}
		}

		const originalWs = window.WebSocket;
		window.WebSocket = MockWebSocket as unknown as typeof WebSocket;

		const refresh = vi.fn();
		const unsubReload = subscribeGlobalEvent('reloadTimeline', refresh);

		try {
			const runtime = createPakkiApiRuntime();
			const conn = runtime.connectChannel('main', undefined);
			expect(sockets).toHaveLength(1);

			sockets[0]!.readyState = 1;
			sockets[0]!.onopen?.();
			expect(refresh).not.toHaveBeenCalled();

			sockets[0]!.readyState = 3;
			sockets[0]!.onclose?.();
			vi.advanceTimersByTime(899);
			expect(sockets).toHaveLength(1);
			vi.advanceTimersByTime(1);
			expect(sockets).toHaveLength(2);

			sockets[1]!.readyState = 3;
			sockets[1]!.onclose?.();
			vi.advanceTimersByTime(1799);
			expect(sockets).toHaveLength(2);
			vi.advanceTimersByTime(1);
			expect(sockets).toHaveLength(3);

			sockets[2]!.readyState = 1;
			sockets[2]!.onopen?.();
			expect(refresh).toHaveBeenCalledExactlyOnceWith('reconnect');

			sockets[2]!.readyState = 3;
			sockets[2]!.onclose?.();
			vi.advanceTimersByTime(900);
			expect(sockets).toHaveLength(4);

			conn.dispose();
			disposeStream();
			window.dispatchEvent(new window.Event('online'));
			vi.advanceTimersByTime(60_000);
			expect(sockets).toHaveLength(4);
		} finally {
			unsubReload();
			disposeStream();
			window.WebSocket = originalWs;
		}
	});

	it('enforces locked pref values and disabled meta at read time without mutating stored profile', () => {
		const rawStored = {
			id: 'stored-1',
			version: '1.0',
			type: 'main',
			modifiedAt: 1,
			name: 'Pakki',
			preferences: {
				squareAvatars: [[{}, false, { sync: true }]],
			},
		};
		window.localStorage.setItem('preferences:pakki', JSON.stringify(rawStored));
		try {
			reloadPreferencesFromStorage();
			expect(getPref('squareAvatars')).toBe(true);
			expect(getPrefMeta('squareAvatars')).toEqual({
				isAccountOverrided: false,
				isSyncEnabled: false,
			});

			const persisted = JSON.parse(window.localStorage.getItem('preferences:pakki') ?? '{}') as {
				preferences?: { squareAvatars?: Array<[unknown, unknown, { sync?: boolean }]> };
			};
			expect(persisted.preferences?.squareAvatars?.[0]?.[1]).toBe(false);
			expect(persisted.preferences?.squareAvatars?.[0]?.[2]?.sync).toBe(true);
		} finally {
			window.localStorage.clear();
			reloadPreferencesFromStorage();
		}
	});

	it('patchAccount skips emitSessionChange when all patched fields match currentAccount via Object.is', () => {
		const account = {
			id: 'acc-patch-1',
			username: 'patcher',
			token: 'tok-patch-1',
			hasUnreadChatMessages: false,
			notesCount: 3,
		} as unknown as AccountWithToken;

		setAccount(account);
		const onChange = vi.fn();
		const unsubscribe = subscribeSession(onChange);
		try {
			patchAccount({ hasUnreadChatMessages: false, notesCount: 3 });
			expect(onChange).not.toHaveBeenCalled();

			patchAccount({ hasUnreadChatMessages: true });
			expect(onChange).toHaveBeenCalledTimes(1);

			patchAccount({ hasUnreadChatMessages: true });
			expect(onChange).toHaveBeenCalledTimes(1);
		} finally {
			unsubscribe();
			setAccount(null);
			window.localStorage.clear();
		}
	});
});

describe('Pakki safe URL and redirect hardening (Unit 1)', () => {
	it('blocks dangerous protocols and malformed URLs in navigateTo while allowing valid paths', async () => {
		const { navigateTo } = await import('@/runtime/router.js');
		const originalLocation = window.location;
		const assignedUrls: string[] = [];
		const mockLocation = {
			origin: originalLocation.origin,
			pathname: '/',
			search: '',
			hash: '',
			assign: (url: string) => {
				assignedUrls.push(url);
			},
			reload: () => {},
			href: `${originalLocation.origin}/`,
		};
		Object.defineProperty(window, 'location', {
			configurable: true,
			writable: true,
			value: mockLocation,
		});
		try {
			navigateTo('javascript:alert(1)');
			expect(() => navigateTo('http://[invalid')).not.toThrow();
			expect(assignedUrls).toEqual([]);
		} finally {
			Object.defineProperty(window, 'location', {
				configurable: true,
				writable: true,
				value: originalLocation,
			});
		}
	});

	it('rejects protocol-relative and external redirects in loginWithToken while preserving same-origin paths', async () => {
		const { vi } = await import('vitest');
		const { loginWithToken } = await import('@/runtime/session.js');
		const originalLocation = window.location;
		const hrefValues: string[] = [];
		let reloadCount = 0;
		const mockLocation = {
			origin: 'https://example.com',
			pathname: '/',
			search: '',
			hash: '',
			assign: () => {},
			reload: () => {
				reloadCount += 1;
			},
			get href(): string {
				return hrefValues.at(-1) ?? 'https://example.com/';
			},
			set href(next: string) {
				hrefValues.push(next);
			},
		};
		Object.defineProperty(window, 'location', {
			configurable: true,
			writable: true,
			value: mockLocation,
		});
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async () => ({
			ok: true,
			status: 200,
			json: async () => ({
				id: 'u-unit1',
				username: 'unit1',
				name: 'Unit1',
				avatarUrl: null,
			}),
		} as unknown as Response));
		try {
			await loginWithToken('tok-1', '//evil.com');
			expect(hrefValues).toEqual([]);
			expect(reloadCount).toBe(1);

			await loginWithToken('tok-1', '/\\evil.com');
			expect(hrefValues).toEqual([]);
			expect(reloadCount).toBe(2);

			await loginWithToken('tok-1', 'https://evil.com/phish');
			expect(hrefValues).toEqual([]);
			expect(reloadCount).toBe(3);

			await loginWithToken('tok-1', '/notes/123?tab=1');
			expect(hrefValues).toEqual(['/notes/123?tab=1']);
		} finally {
			fetchSpy.mockRestore();
			Object.defineProperty(window, 'location', {
				configurable: true,
				writable: true,
				value: originalLocation,
			});
		}
	});
});

describe('Pakki timeline selection by account', () => {
	const initialAccount = getAccount();
	const alice = { id: 'tl-a', token: 'token-a' } as AccountWithToken;
	const bob = { id: 'tl-b', token: 'token-b' } as AccountWithToken;
	const list = { id: 'list-a', name: 'Alice' } as Misskey.entities.UserList;
	const read = () => getStoreVal('tl');

	beforeEach(() => {
		window.localStorage.clear();
		setAccount(alice);
		reloadPreferencesFromStorage();
	});

	afterEach(() => {
		window.localStorage.clear();
		setAccount(initialAccount);
		reloadPreferencesFromStorage();
	});

	it('restores each account and guest before session listeners see a new identity', () => {
		setStoreVal('tl', { src: 'list:list-a', userList: list, filter: { ...read().filter, withRenotes: false } });
		const saved = read();
		const onChange = vi.fn(read);
		const unsubscribe = subscribeSession(onChange);
		try {
			setAccount(bob);
			expect(onChange).toHaveLastReturnedWith(expect.objectContaining({
				src: 'home', userList: null, filter: expect.objectContaining({ withRenotes: true }),
			}));
			setStoreVal('tl', { ...read(), src: 'antenna:b' });
			setAccount(null);
			expect(read().src).toBe('home');
			setStoreVal('tl', { ...read(), src: 'global' });
			setAccount(alice);
			expect(onChange).toHaveLastReturnedWith(saved);
			reloadPreferencesFromStorage();
			expect(read()).toEqual(saved);
			setAccount(bob);
			expect(read().src).toBe('antenna:b');
			setAccount(null);
			expect(read().src).toBe('global');
		} finally {
			unsubscribe();
		}
	});

	it('keeps local writes with the active session while another tab switches the stored account', () => {
		setAccount(bob);
		setStoreVal('tl', { ...read(), src: 'antenna:b' });
		setAccount(alice);
		window.localStorage.setItem('account', JSON.stringify(bob));
		reloadPreferencesFromStorage();
		expect(read().src).toBe('home');
		setStoreVal('tl', { ...read(), src: 'list:list-a', userList: list });
		setAccount(bob);
		expect(read()).toMatchObject({ src: 'antenna:b', userList: null });
		setAccount(alice);
		expect(read()).toMatchObject({ src: 'list:list-a', userList: list });
	});

	it('retains legacy basic feeds and filters, recovering lists and antennas only for their owner', () => {
		const legacy = (src: string) => {
			window.localStorage.setItem('miux:pakki:tl', JSON.stringify({
				src, userList: { id: list.id, name: 'Outdated' }, filter: { onlyFiles: true },
			}));
			reloadPreferencesFromStorage();
		};
		legacy('local');
		expect(read()).toMatchObject({ src: 'local', userList: null, filter: { onlyFiles: true, withRenotes: true } });
		commitPref('pinnedUserLists', [list]);
		commitPref('pinnedAntennas', [{ id: 'weather' } as Misskey.entities.Antenna]);
		legacy('list:list-a');
		expect(read()).toMatchObject({ src: 'list:list-a', userList: list });
		setAccount(bob);
		expect(read()).toMatchObject({ src: 'home', userList: null, filter: { onlyFiles: true } });
		legacy('antenna:weather');
		expect(read().src).toBe('home');
		setAccount(alice);
		expect(read()).toMatchObject({ src: 'antenna:weather', userList: null });
	});
});

describe('Pakki preferences export and account override isolation (Unit 4)', () => {
	it('strips preferences.accounts from exported profile without removing stored runtime accounts', async () => {
		const { commitPref, getPakkiPreferencesProfile, getPref } = await import('@/runtime/preferences.js');
		const prevAccounts = getPref('accounts');
		try {
			commitPref('accounts', [['example.com', { id: 'u-priv' } as never]]);
			const exported = getPakkiPreferencesProfile();
			expect((exported.preferences as Record<string, unknown>).accounts).toBeUndefined();
			expect(getPref('accounts')).toHaveLength(1);
		} finally {
			commitPref('accounts', prevAccounts);
		}
	});

	it('writes and resets account-overridden preferences on the active account record without mutating global scope', async () => {
		const {
			commitPref,
			getPref,
			getPrefMeta,
			resetAnyPref,
			setAccountOverride,
		} = await import('@/runtime/preferences.js');
		const { getAccount, setAccount } = await import('@/runtime/session.js');
		const prevAccount = getAccount();
		const prevGlobalNsfw = getPref('nsfw');
		const userA = { id: 'u-pref-a', username: 'alice', token: 'tok-a' } as never;
		const userB = { id: 'u-pref-b', username: 'bob', token: 'tok-b' } as never;
		try {
			setAccount(null);
			commitPref('nsfw', 'respect');

			setAccount(userA);
			setAccountOverride('nsfw', true);
			expect(getPrefMeta('nsfw').isAccountOverrided).toBe(true);

			commitPref('nsfw', 'force');
			expect(getPref('nsfw')).toBe('force');

			setAccount(userB);
			expect(getPref('nsfw')).toBe('respect');

			setAccount(userA);
			resetAnyPref('nsfw');
			expect(getPref('nsfw')).toBe('respect');

			commitPref('nsfw', 'ignore');
			setAccount(userB);
			expect(getPref('nsfw')).toBe('respect');
		} finally {
			setAccount(userA);
			setAccountOverride('nsfw', false);
			setAccount(null);
			commitPref('nsfw', prevGlobalNsfw);
			setAccount(prevAccount);
		}
	});
});

describe('Pakki legacy IDB account deletion (Unit 5)', () => {
	it('removes deleted active account from legacy IDB accounts without resurrecting via /i', async () => {
		const { vi } = await import('vitest');
		const { host } = await import('@@/js/config.js');
		const { idbGet, idbSet } = await import('@/runtime/idb.js');
		const { commitPref, getPref } = await import('@/runtime/preferences.js');
		const { getAccount, removeStoredAccount, setAccount } = await import('@/runtime/session.js');

		const prevAccount = getAccount();
		const prevAccountsPref = getPref('accounts');
		const prevLegacy = await idbGet('accounts');
		const originalLocation = window.location;
		const hrefValues: string[] = [];
		Object.defineProperty(window, 'location', {
			configurable: true,
			writable: true,
			value: {
				origin: 'https://example.com',
				pathname: '/settings',
				search: '',
				hash: '',
				assign: () => {},
				reload: () => {},
				get href(): string {
					return hrefValues.at(-1) ?? 'https://example.com/settings';
				},
				set href(next: string) {
					hrefValues.push(next);
				},
			},
		});

		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async () => ({
			ok: true,
			status: 200,
			json: async () => ({
				id: 'u-legacy-active',
				username: 'leg',
				name: 'Legacy User',
				avatarUrl: null,
			}),
		} as unknown as Response));

		try {
			commitPref('accounts', []);
			await idbSet('accounts', [{ id: 'u-legacy-active', token: 'tok-legacy' }]);
			setAccount({
				id: 'u-legacy-active',
				username: 'leg',
				name: 'Legacy User',
				token: 'tok-legacy',
			} as never);

			await removeStoredAccount(host, 'u-legacy-active');

			const remainingLegacy = (await idbGet('accounts')) as Array<{ id?: string }> | undefined;
			expect(remainingLegacy ?? []).toEqual([]);
			expect(fetchSpy).not.toHaveBeenCalled();
			expect(getAccount()).toBeNull();
			expect(hrefValues).toEqual(['/']);
		} finally {
			fetchSpy.mockRestore();
			Object.defineProperty(window, 'location', {
				configurable: true,
				writable: true,
				value: originalLocation,
			});
			await idbSet('accounts', prevLegacy ?? []);
			commitPref('accounts', prevAccountsPref);
			setAccount(prevAccount);
		}
	});
});

describe('Pakki entity patch isolation and WebSocket CLOSING race (Unit 1)', () => {
	it('does not clobber newer nested cached notes or resurrect deleted nested notes in patchPakkiNote', async () => {
		const {
			clearPakkiEntityStore,
			getPakkiNote,
			getPakkiUser,
			ingestPakkiNotes,
			isPakkiNoteDeleted,
			markPakkiNoteDeleted,
			patchPakkiNote,
		} = await import('@/core/entity-store.js');

		clearPakkiEntityStore();
		const targetAuthor = { id: 'u-target', username: 'target', name: 'New Target Name' };
		const freshTarget = {
			id: 'n-target',
			createdAt: '2026-01-01T00:00:00.000Z',
			userId: targetAuthor.id,
			user: targetAuthor,
			text: 'Fresh target text',
			cw: null,
			visibility: 'public',
			localOnly: false,
			reactions: { '🎉': 5 },
			reactionEmojis: {},
			repliesCount: 2,
			renoteCount: 1,
		} as unknown as Misskey.entities.Note;
		const staleEmbeddedTarget = {
			...freshTarget,
			user: { id: 'u-target', username: 'target', name: 'Stale Target Name' },
			reactions: {},
		} as unknown as Misskey.entities.Note;
		const deletedReply = {
			id: 'n-deleted',
			createdAt: '2026-01-01T00:00:00.000Z',
			userId: 'u-del',
			user: { id: 'u-del', username: 'del', name: 'Del' },
			text: 'Should stay deleted',
			cw: null,
			visibility: 'public',
			localOnly: false,
			reactions: {},
			reactionEmojis: {},
			repliesCount: 0,
			renoteCount: 0,
		} as unknown as Misskey.entities.Note;
		const wrapperNote = {
			id: 'n-wrapper',
			createdAt: '2026-01-01T00:01:00.000Z',
			userId: 'u-wrap',
			user: { id: 'u-wrap', username: 'wrap', name: 'Wrapper' },
			text: 'Wrapper reply',
			cw: null,
			visibility: 'public',
			localOnly: false,
			reactions: {},
			reactionEmojis: {},
			repliesCount: 0,
			renoteCount: 0,
			renoteId: 'n-target',
			renote: staleEmbeddedTarget,
			replyId: 'n-deleted',
			reply: deletedReply,
		} as unknown as Misskey.entities.Note;

		try {
			ingestPakkiNotes([wrapperNote]);
			ingestPakkiNotes([freshTarget]);
			markPakkiNoteDeleted('n-deleted');

			patchPakkiNote('n-wrapper', { reactions: { '👍': 1 }, reactionCount: 1 });

			expect(getPakkiNote('n-target')?.reactions).toEqual({ '🎉': 5 });
			expect(getPakkiUser('u-target')?.name).toBe('New Target Name');
			expect(isPakkiNoteDeleted('n-deleted')).toBe(true);
			expect(getPakkiNote('n-deleted')).toBeUndefined();
		} finally {
			clearPakkiEntityStore();
		}
	});

	it('ignores stale onclose from a CLOSING socket after ensureStreamConnected opens a replacement socket', async () => {
		vi.useFakeTimers();
		const {
			connectStreamChannel,
			createPakkiApiRuntime,
			disposeStream,
			ensureStreamConnected,
		} = await import('@/runtime/api.js');

		disposeStream();
		const sockets: Array<{
			readyState: number;
			send: ReturnType<typeof vi.fn>;
			close: ReturnType<typeof vi.fn>;
			onopen: (() => void) | null;
			onmessage: ((ev: { data: string }) => void) | null;
			onclose: (() => void) | null;
			onerror: (() => void) | null;
		}> = [];

		class MockRaceWebSocket {
			public static readonly CONNECTING = 0;
			public static readonly OPEN = 1;
			public static readonly CLOSING = 2;
			public static readonly CLOSED = 3;
			public readyState = 0;
			public send = vi.fn();
			public close = vi.fn(() => {
				this.readyState = 2;
			});
			public onopen: (() => void) | null = null;
			public onmessage: ((ev: { data: string }) => void) | null = null;
			public onclose: (() => void) | null = null;
			public onerror: (() => void) | null = null;
			constructor(_url: string) {
				sockets.push(this);
			}
		}

		const originalWs = window.WebSocket;
		window.WebSocket = MockRaceWebSocket as unknown as typeof WebSocket;

		try {
			const disconnect = connectStreamChannel('main', undefined, () => {});
			expect(sockets).toHaveLength(1);
			const sock1 = sockets[0]!;
			const staleOnClose = sock1.onclose;
			sock1.readyState = 1;
			sock1.onopen?.();

			sock1.onerror?.();
			expect(sock1.readyState).toBe(2);

			ensureStreamConnected();
			expect(sockets).toHaveLength(2);
			const sock2 = sockets[1]!;
			sock2.readyState = 1;
			sock2.onopen?.();

			sock1.readyState = 3;
			staleOnClose?.();

			const runtime = createPakkiApiRuntime();
			runtime.sendStream?.('ping', { ok: true });
			expect(sock2.send).toHaveBeenCalledWith(JSON.stringify({ type: 'ping', body: { ok: true } }));

			vi.advanceTimersByTime(60_000);
			expect(sockets).toHaveLength(2);
			expect(sock2.send).toHaveBeenCalledWith(expect.stringContaining('"type":"h"'));
			disconnect();
		} finally {
			disposeStream();
			window.WebSocket = originalWs;
			vi.useRealTimers();
		}
	});
});

describe('Pakki theme base merge, persistence, CSS var cleanup and contrast selector (Unit 2)', () => {
	it('merges base theme props in compileTheme so partial custom themes resolve @refs against base', () => {
		const partialDark = {
			id: 'custom-partial-dark',
			name: 'Partial Dark',
			author: 'tester',
			base: 'dark' as const,
			props: {
				accent: '#ff0000',
				panelHighlight: ':lighten<10<@panel',
			},
		};
		const compiled = compileTheme(partialDark);
		expect(compiled.bg).toBe('rgb(0, 0, 0)');
		expect(compiled.fg).toBe('rgb(218, 218, 218)');
		expect(compiled.panelHighlight).toBeTruthy();
		expect(compiled.panelHighlight).not.toBe('rgb(0, 0, 0)');
		expect(compiled.panelHighlight).not.toBe('rgb(26, 26, 26)');
	});

	it('cleans up stale --MI_THEME-* CSS variables across applyThemeCssVars switches', async () => {
		const { applyThemeCssVars } = await import('@/runtime/theme.js');
		const htmlStyle = window.document.documentElement.style;
		applyThemeCssVars(getPakkiTheme(false, 'high'));
		expect(htmlStyle.getPropertyValue('--MI_THEME-panelBorder')).toBeTruthy();

		applyThemeCssVars({
			id: 'custom-no-panel-border',
			name: 'No Border',
			author: 'tester',
			base: 'dark',
			props: {
				accent: '#3366ff',
				panelBorder: '',
			},
		});
		expect(htmlStyle.getPropertyValue('--MI_THEME-panelBorder')).toBe('');

		// Simulate previous theme having a property removed when a custom compiled object omits keys
		htmlStyle.setProperty('--MI_THEME-deckBg', 'rgb(1, 2, 3)');
		applyThemeCssVars({
			id: 'custom-sparse',
			name: 'Sparse',
			author: 'tester',
			base: 'light',
			props: {
				accent: '#123456',
			},
		});
		const deckValAfter = htmlStyle.getPropertyValue('--MI_THEME-deckBg');
		expect(deckValAfter).not.toBe('rgb(1, 2, 3)');

		// Explicit removal check: switch from theme with panelBorder to custom theme that clears panelBorder
		applyThemeCssVars(getPakkiTheme(false, 'high'));
		expect(htmlStyle.getPropertyValue('--MI_THEME-panelBorder')).toBeTruthy();
		applyThemeCssVars({
			id: 'custom-base-dark',
			name: 'Base Dark',
			author: 'tester',
			base: 'dark',
			props: { accent: '#4488ff', panelBorder: '' },
		});
		expect(htmlStyle.getPropertyValue('--MI_THEME-panelBorder')).toBe('');
	});

	it('compiles refs, guards LRU cache copies, converts rgb to hex, and keeps active theme intact on invalid preview', async () => {
		const { setPreviewTheme } = await import('@/runtime/theme.js');
		const baseTheme = getPakkiTheme(true, 'high');
		const first = compileTheme({
			id: 'lru-check',
			name: 'LRU Check',
			author: 'tester',
			base: 'dark',
			props: {
				accent: '#336699',
				panel: '@accent',
				panelHighlight: ':alpha<0.5<@panel',
			},
		});
		expect(first.panel).toBe('rgb(51, 102, 153)');
		expect(first.panelHighlight).toBe('rgba(51, 102, 153, 0.5)');
		first.accent = 'rgb(0, 0, 0)';
		const second = compileTheme({
			id: 'lru-check',
			name: 'LRU Check',
			author: 'tester',
			base: 'dark',
			props: {
				accent: '#336699',
				panel: '@accent',
				panelHighlight: ':alpha<0.5<@panel',
			},
		});
		expect(second.accent).toBe('rgb(51, 102, 153)');
		expect(toHexColorString('rgb(51, 102, 153)')).toBe('#336699');
		expect(toHexColorString('rgba(255, 0, 128, 0.5)')).toBe('#ff0080');
		expect(toHexColorString('#abcdef')).toBe('#abcdef');

		try {
			setPreviewTheme(baseTheme);
			const activeAccent = window.document.documentElement.style.getPropertyValue('--MI_THEME-accent');
			expect(() => setPreviewTheme({
				id: 'bad-cycle',
				name: 'Bad Cycle',
				author: 'tester',
				base: 'dark',
				props: {
					accent: '@panel',
					panel: '@accent',
				},
			})).toThrow(/circular/i);
			expect(window.document.documentElement.style.getPropertyValue('--MI_THEME-accent')).toBe(activeAccent);
		} finally {
			setPreviewTheme(null);
		}
	});

	it('ignores saved non-Pakki themes outside the editor preview and guards pakki-contrast.scss dark mode', async () => {
		const fs = await import('node:fs');
		const path = await import('node:path');
		const { commitPref, setStoreVal } = await import('@/runtime/preferences.js');
		const { applyPakkiDocumentState, setPreviewTheme } = await import('@/runtime/theme.js');

		const prevDark = getPref('darkTheme' as never);
		const prevLight = getPref('lightTheme' as never);
		const prevDarkMode = (await import('@/runtime/preferences.js')).getStoreVal('darkMode');
		try {
			setStoreVal('darkMode', true);
			commitPref('darkTheme', {
				id: 'persisted-dark',
				name: 'Persisted Dark',
				author: 'tester',
				base: 'dark',
				props: { accent: '#ff5500' },
			});
			applyPakkiDocumentState({ isTimelineRoute: false });
			const boot = window.localStorage.getItem('pakkiBootTheme');
			expect(JSON.parse(boot!)).toMatchObject({ accent: getPakkiTheme(true, getPref('pakkiContrast')).props.accent, colorScheme: 'dark' });
			expect(window.document.body.dataset.pakkiCustomTheme).toBe('false');
			expect(window.document.documentElement.style.getPropertyValue('--MI_THEME-accent')).not.toBe('rgb(255, 85, 0)');
			setPreviewTheme(getPref('darkTheme'));
			expect(window.document.documentElement.style.getPropertyValue('--MI_THEME-accent')).toBe('rgb(255, 85, 0)');
			expect(window.localStorage.getItem('pakkiBootTheme')).toBe(boot);
			setPreviewTheme(null);

			expect(getPref('darkTheme')?.id).toBe('persisted-dark');
			expect(window.document.documentElement.style.getPropertyValue('--MI_THEME-accent')).not.toBe('rgb(255, 85, 0)');
			expect(window.document.body.dataset.pakkiCustomTheme).toBe('false');
			expect(JSON.parse(window.localStorage.getItem('pakkiBootTheme')!).accent).toBe(getPakkiTheme(true, getPref('pakkiContrast')).props.accent);
		} finally {
			setPreviewTheme(null);
			commitPref('darkTheme', prevDark as never);
			commitPref('lightTheme', prevLight as never);
			setStoreVal('darkMode', prevDarkMode);
			applyPakkiDocumentState({ isTimelineRoute: false });
		}

		const contrastScss = fs.readFileSync(
			path.resolve(process.cwd(), 'src/styles/pakki-contrast.scss'),
			'utf8',
		);
		expect(contrastScss).not.toMatch(/^\s*body\[data-ui='pakki'\]\[data-pakki-contrast='(?:medium|low)'\]:not\(\[data-color-scheme='dark'\]\)/m);
	});
});

describe('Pakki router history scroll, peer unwind key stability, and paginator LRU window cap', () => {
	it('preserves outgoing scroll on popstate for Browser Forward, keeps historyKey stable across peer unwind, and realigns post-restore header shifts', async () => {
		const {
			bindShellScrollElement,
			clearPakkiRouterScrollCacheForTest,
			commitRouteScroll,
			getActivePakkiHistoryKey,
			initRouter,
			navigateTo,
		} = await import('@/runtime/router.js');
		const { historyKey } = await import('@/ui/pakki-profile-origin.js');

		clearPakkiRouterScrollCacheForTest();
		initRouter();
		navigateTo('/search?q=cat', { mode: 'replace' });
		const searchState = window.history.state;

		const shell = window.document.createElement('div');
		shell.dataset.pakkiShell = 'true';
		const lead = window.document.createElement('div');
		lead.setAttribute('data-pakki-page-lead', '');
		const anchorNode = window.document.createElement('div');
		anchorNode.setAttribute('data-scroll-anchor', 'note-anchor-1');
		shell.append(lead, anchorNode);
		window.document.body.appendChild(shell);

		let currentScrollTop = 0;
		let headerExtra = 0;
		Object.defineProperty(shell, 'clientHeight', { get: () => 800, configurable: true });
		Object.defineProperty(shell, 'scrollHeight', { get: () => 4000, configurable: true });
		Object.defineProperty(shell, 'scrollTop', {
			get: () => currentScrollTop,
			set: (v: number) => { currentScrollTop = v; },
			configurable: true,
		});
		shell.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
		anchorNode.getBoundingClientRect = () => new DOMRect(0, 1520 + headerExtra - currentScrollTop, 600, 140);

		const roCallbacks: ResizeObserverCallback[] = [];
		const OrigRO = window.ResizeObserver;
		window.ResizeObserver = class MockGuardRO {
			private cb: ResizeObserverCallback;
			public constructor(cb: ResizeObserverCallback) {
				this.cb = cb;
				roCallbacks.push(cb);
			}
			public observe(): void {}
			public unobserve(): void {}
			public disconnect(): void {
				const idx = roCallbacks.indexOf(this.cb);
				if (idx >= 0) roCallbacks.splice(idx, 1);
			}
		} as unknown as typeof ResizeObserver;

		const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {});

		try {
			bindShellScrollElement(shell, { deferRouteScroll: true });
			commitRouteScroll('/search?q=cat');

			currentScrollTop = 1400;
			navigateTo('/notes/n-detail');
			const detailState = window.history.state;
			commitRouteScroll('/notes/n-detail');
			expect(currentScrollTop).toBe(0);

			currentScrollTop = 640;
			window.history.replaceState(searchState, '', '/search?q=cat');
			window.dispatchEvent(new window.PopStateEvent('popstate', { state: searchState }));
			commitRouteScroll('/search?q=cat');
			expect(currentScrollTop).toBe(1400);

			headerExtra = 95;
			for (const cb of [...roCallbacks]) {
				cb([], {} as ResizeObserver);
			}
			expect(currentScrollTop).toBe(1495);

			window.history.replaceState(detailState, '', '/notes/n-detail');
			window.dispatchEvent(new window.PopStateEvent('popstate', { state: detailState }));
			headerExtra = 0;
			anchorNode.removeAttribute('data-scroll-anchor');
			commitRouteScroll('/notes/n-detail');
			expect(currentScrollTop).toBe(640);

			navigateTo('/', { mode: 'peer' });
			const keyDuringUnwind = historyKey();
			expect(keyDuringUnwind).toBe(getActivePakkiHistoryKey());
			expect(keyDuringUnwind.startsWith('/#')).toBe(true);

			window.history.replaceState(searchState, '', '/');
			window.dispatchEvent(new window.PopStateEvent('popstate', { state: searchState }));
			expect(historyKey()).toBe(keyDuringUnwind);
			expect((window.history.state as { pakkiKey?: string }).pakkiKey).toBe(keyDuringUnwind);
		} finally {
			goSpy.mockRestore();
			window.ResizeObserver = OrigRO;
			bindShellScrollElement(null);
			shell.remove();
			clearPakkiRouterScrollCacheForTest();
			navigateTo('/', { mode: 'replace' });
		}
	});

	it('caps usePakkiPaginator history window snapshots at LRU capacity 20 across 50 deep routes', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		const { act, createElement } = await import('react');
		const { createRoot } = await import('react-dom/client');
		const {
			PAKKI_MAX_PAGINATOR_HISTORY_ENTRIES,
			clearPakkiPaginatorHistoryCache,
			getPakkiPaginatorHistoryEntryCount,
			usePakkiPaginator,
		} = await import('@/pages/shared/use-pakki-paginator.js');
		const { initRouter, navigateTo } = await import('@/runtime/router.js');

		clearPakkiPaginatorHistoryCache();
		initRouter();
		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		const root = createRoot(host);

		function RoutePaginatorProbe({ step }: { step: number }) {
			const paginator = usePakkiPaginator<{ id: string }>({
				endpoint: 'clips/notes',
				params: { clipId: `clip-${step}` },
				fetcher: async () => [{ id: `item-${step}-1` }, { id: `item-${step}-2` }],
			});
			return createElement('div', { 'data-count': String(paginator.items.length) });
		}

		try {
			for (let i = 0; i < 50; i += 1) {
				await act(async () => {
					navigateTo(`/clips/clip-${i}`);
					root.render(createElement(RoutePaginatorProbe, { key: i, step: i }));
				});
				await act(async () => {
					await Promise.resolve();
				});
			}
			await act(async () => {
				root.unmount();
			});
			expect(PAKKI_MAX_PAGINATOR_HISTORY_ENTRIES).toBe(20);
			expect(getPakkiPaginatorHistoryEntryCount()).toBe(20);
		} finally {
			host.remove();
			clearPakkiPaginatorHistoryCache();
			navigateTo('/', { mode: 'replace' });
		}
	});

	it('applies stream noteUpdated edits to entity-store and prevents older snapshots from reverting newer updatedAt edits', () => {
		const baseNote = {
			id: 'edit-sync-1',
			userId: 'u1',
			user: { id: 'u1', username: 'alice', host: null, avatarUrl: 'https://example.com/a.png' },
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: null,
			text: 'Before edit',
			cw: null,
			visibility: 'public',
			localOnly: false,
			reactions: {},
			reactionEmojis: {},
			repliesCount: 0,
			renoteCount: 0,
		} as unknown as Misskey.entities.Note;
		ingestPakkiNotes([baseNote]);

		applyNoteUpdatedEvent({
			id: 'edit-sync-1',
			type: 'updated',
			body: {
				cw: 'Spoiler',
				text: 'After stream edit',
				updatedAt: '2026-01-02T00:00:00.000Z',
				tags: ['updated'],
			},
		}, 'u1');

		expect(getPakkiNote('edit-sync-1')).toMatchObject({
			cw: 'Spoiler',
			text: 'After stream edit',
			updatedAt: '2026-01-02T00:00:00.000Z',
			tags: ['updated'],
		});

		ingestPakkiNotes([baseNote]);
		expect(getPakkiNote('edit-sync-1')).toMatchObject({
			cw: 'Spoiler',
			text: 'After stream edit',
			updatedAt: '2026-01-02T00:00:00.000Z',
		});

		const listener = vi.fn();
		const unsub = subscribeNoteEventsForId('edit-sync-1', listener);
		applyNoteUpdatedEvent({
			id: 'edit-sync-1',
			type: 'updated',
			body: {
				cw: null,
				text: 'Stale delayed stream frame',
				updatedAt: '2026-01-01T12:00:00.000Z',
			},
		}, 'u1');
		unsub();
		expect(listener).not.toHaveBeenCalled();
		expect(getPakkiNote('edit-sync-1')?.text).toBe('After stream edit');
	});

	it('records nav_chunk_ms as 0 on warm routes and measures cold lazy route preload latency', async () => {
		const { act, createElement } = await import('react');
		const {
			disposeExperienceTelemetry,
			initExperienceTelemetry,
		} = await import('@@/js/telemetry/index.js');
		const { registerPakkiReactRoute } = await import('@/core/route-registry.js');
		const { lazyNamedExport } = await import('@/pages/shared/lazy-route.js');
		const { commitRouteScroll, navigateTo } = await import('@/runtime/router.js');

		const beacons: Blob[] = [];
		const sendBeaconSpy = vi.spyOn(navigator, 'sendBeacon').mockImplementation((_url, data) => {
			if (data instanceof Blob) beacons.push(data);
			return true;
		});
		Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
		const origRaf = window.requestAnimationFrame;
		window.requestAnimationFrame = (cb: FrameRequestCallback) => {
			cb(16);
			return 1;
		};

		let resolveChunk: (() => void) | null = null;
		const ColdPage = lazyNamedExport(
			() => new Promise<{ ColdPage: () => null }>((resolve) => {
				resolveChunk = () => resolve({ ColdPage: () => null });
			}),
			'ColdPage',
		);
		const disposeStatic = registerPakkiReactRoute({
			id: 'test-static-nav-chunk',
			match: (p) => (p === '/explore' ? {} : null),
			render: () => createElement('div'),
		});
		const disposeLazy = registerPakkiReactRoute({
			id: 'test-lazy-nav-chunk',
			match: (p) => (p === '/settings/profile' ? {} : null),
			render: () => createElement(ColdPage),
		});

		try {
			initExperienceTelemetry({
				ui: 'pakki',
				version: '1.2.3',
				apiUrl: '/api',
				sampleRate: 1.0,
				getRoutePath: () => window.location.pathname,
			});

			navigateTo('/explore');
			commitRouteScroll('/explore');

			navigateTo('/settings/profile');
			commitRouteScroll('/settings/profile');
			expect(ColdPage.isLoaded?.()).toBe(false);
			await act(async () => {
				await new Promise((r) => window.setTimeout(r, 20));
				resolveChunk?.();
				await Promise.resolve();
				await Promise.resolve();
			});
			expect(ColdPage.isLoaded?.()).toBe(true);

			disposeExperienceTelemetry({ flush: true });
			const packets = await Promise.all(beacons.map(async (b) => JSON.parse(await b.text()) as {
				histograms: Array<{ name: string; scope: string; sum: number; max: number }>;
			}));
			const histograms = packets.flatMap((p) => p.histograms);
			expect(histograms).toContainEqual(expect.objectContaining({
				name: 'nav_chunk_ms',
				scope: 'explore',
				sum: 0,
				max: 0,
			}));
			const settingsChunk = histograms.find((h) => h.name === 'nav_chunk_ms' && h.scope === 'settings');
			expect(settingsChunk).toBeDefined();
			expect(settingsChunk!.sum).toBeGreaterThanOrEqual(10);
		} finally {
			disposeStatic();
			disposeLazy();
			disposeExperienceTelemetry();
			window.requestAnimationFrame = origRaf;
			sendBeaconSpy.mockRestore();
			navigateTo('/', { mode: 'replace' });
		}
	});
});
