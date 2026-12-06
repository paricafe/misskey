/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import { createPakkiProfileFromExisting, isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { getPakkiTheme } from '@/core/pakki-palette.js';
import { compileTheme } from '@/runtime/theme-compiler.js';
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
	subscribePakkiNote,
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
	getPref,
	getPrefMeta,
	reloadPreferencesFromStorage,
} from '@/runtime/preferences.js';
import {
	getServerContextClip,
	getServerContextNote,
	getServerContextUser,
	normalizeUiMode,
} from '@/runtime/session.js';
import { isWideAreaRoutePath } from '@/runtime/router.js';

describe('pakki runtime foundations', () => {
	beforeEach(() => {
		clearPakkiEntityStore();
	});

	afterEach(() => {
		disposeStream();
		vi.useRealTimers();
		vi.restoreAllMocks();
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

	it('bounds stream reconnect backoff with jitter, reloads timeline on reconnect, and cleans up on dispose', () => {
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

		let reloadCount = 0;
		const unsubReload = subscribeGlobalEvent('reloadTimeline', () => {
			reloadCount += 1;
		});

		try {
			const runtime = createPakkiApiRuntime();
			const conn = runtime.connectChannel('main', undefined);
			expect(sockets).toHaveLength(1);

			sockets[0]!.readyState = 1;
			sockets[0]!.onopen?.();
			expect(reloadCount).toBe(0);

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
			expect(reloadCount).toBe(1);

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
});
