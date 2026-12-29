/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NetworkTimeoutError } from '@@/js/network.js';
import {
	applyOverlayNoteReaction,
	clearNoteReactionOutboxForAccount,
	createNoteReactionOutbox,
	makePersistentOutboxStorageKey,
	NOTE_REACTION_OUTBOX_NAMESPACE,
} from '@@/js/note-reaction-outbox.js';

describe('PersistentIntentOutbox + NoteReactionOutbox', () => {
	let online = true;
	let hidden = false;

	beforeEach(() => {
		vi.useFakeTimers();
		window.localStorage.clear();
		window.localStorage.setItem('account', JSON.stringify({ id: 'acc-1' }));
		online = true;
		hidden = false;
		Object.defineProperty(window.navigator, 'onLine', {
			configurable: true,
			get: () => online,
		});
		Object.defineProperty(document, 'hidden', {
			configurable: true,
			get: () => hidden,
		});
		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			get: () => (hidden ? 'hidden' : 'visible'),
		});
	});

	afterEach(() => {
		window.localStorage.clear();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	test('coalesces rapid reaction taps while in flight and skips superseded intermediate states', async () => {
		const calls: Array<{ op: 'create' | 'delete'; noteId: string; reaction?: string; key: string }> = [];
		let resolveFirst!: () => void;

		const outbox = createNoteReactionOutbox({
			sendCreate: async ({ noteId, reaction, idempotencyKey }) => {
				calls.push({ op: 'create', noteId, reaction, key: idempotencyKey });
				if (calls.length === 1) {
					await new Promise<void>((resolve) => {
						resolveFirst = resolve;
					});
				}
			},
			sendDelete: async ({ noteId, idempotencyKey }) => {
				calls.push({ op: 'delete', noteId, key: idempotencyKey });
			},
		});

		// Tap 1: 👍 (starts immediately)
		outbox.enqueue({ targetKey: 'note-1', currentConfirmed: null, desired: '👍' });
		expect(calls).toHaveLength(1);
		expect(calls[0]?.op).toBe('create');
		expect(calls[0]?.reaction).toBe('👍');

		// Tap 2: ❤️, Tap 3: null (undo) while Tap 1 is still in flight -> ❤️ is coalesced away
		outbox.enqueue({ targetKey: 'note-1', currentConfirmed: null, desired: '❤️' });
		outbox.enqueue({ targetKey: 'note-1', currentConfirmed: null, desired: null });
		expect(outbox.getPending('note-1')?.desired).toBeNull();

		resolveFirst();
		await vi.advanceTimersByTimeAsync(0);

		expect(calls).toHaveLength(2);
		expect(calls[1]?.op).toBe('delete');
		expect(outbox.isPending('note-1')).toBe(false);
		expect(window.localStorage.getItem(makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1'))).toBeNull();
		outbox.dispose();
	});

	test('short-circuits pre-dispatch offline undo with zero requests, but sends delete after timed-out ambiguous dispatch', async () => {
		online = false;
		const calls: Array<{ op: 'create' | 'delete'; key: string }> = [];

		const outbox = createNoteReactionOutbox({
			sendCreate: async ({ idempotencyKey }) => {
				calls.push({ op: 'create', key: idempotencyKey });
				throw new NetworkTimeoutError(4500);
			},
			sendDelete: async ({ idempotencyKey }) => {
				calls.push({ op: 'delete', key: idempotencyKey });
				// Simulate server never received create -> returns NOT_REACTED
				throw { code: 'NOT_REACTED', id: '92f4426d-4196-4125-aa5b-02943e2ec8fc', httpStatus: 400 };
			},
		});

		// 1. Offline tap 👍 then undo before any bytes left browser -> 0 network requests on reconnect
		outbox.enqueue({ targetKey: 'note-offline', currentConfirmed: null, desired: '👍' });
		expect(outbox.isPending('note-offline')).toBe(true);
		outbox.enqueue({ targetKey: 'note-offline', currentConfirmed: null, desired: null });
		expect(outbox.isPending('note-offline')).toBe(false);

		online = true;
		window.dispatchEvent(new window.Event('online'));
		await vi.advanceTimersByTimeAsync(100);
		expect(calls).toHaveLength(0);

		// 2. Online tap 👍 -> Attempt 1 times out (maybeDispatched = true) -> user undoes during backoff -> sends delete & converges on NOT_REACTED
		outbox.enqueue({ targetKey: 'note-ambiguous', currentConfirmed: null, desired: '👍' });
		await vi.advanceTimersByTimeAsync(10);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.op).toBe('create');
		expect(outbox.getPending('note-ambiguous')?.maybeDispatched).toBe(true);

		outbox.enqueue({ targetKey: 'note-ambiguous', currentConfirmed: null, desired: null });
		await vi.advanceTimersByTimeAsync(10);
		expect(calls).toHaveLength(2);
		expect(calls[1]?.op).toBe('delete');
		expect(outbox.isPending('note-ambiguous')).toBe(false);

		outbox.dispose();
	});

	test('waits out 429 rate-limit resetMs without dropping, retries 5xx with same Idempotency-Key, and silently dequeues terminal 4xx', async () => {
		const createKeys: string[] = [];
		let createAttempts = 0;
		let deleteAttempts = 0;
		const settled: Array<{ noteId: string; outcome: string }> = [];

		const outbox = createNoteReactionOutbox({
			sendCreate: async ({ noteId, idempotencyKey }) => {
				if (noteId === 'note-blocked') {
					throw { code: 'YOU_HAVE_BEEN_BLOCKED', id: '20ef5475-9f38-4e4c-bd33-de6d979498ec', httpStatus: 400 };
				}
				createKeys.push(idempotencyKey);
				createAttempts += 1;
				if (createAttempts < 3) {
					throw { code: 'PROXY_GATEWAY_ERROR', httpStatus: 502 };
				}
			},
			sendDelete: async () => {
				deleteAttempts += 1;
				if (deleteAttempts === 1) {
					throw {
						code: 'RATE_LIMIT_EXCEEDED',
						httpStatus: 429,
						info: { resetMs: Date.now() + 2500 },
					};
				}
			},
			onSettled: ({ noteId, outcome }) => {
				settled.push({ noteId, outcome });
			},
		});

		// 1. 502 retries keep exact same Idempotency-Key until 204 success
		outbox.enqueue({ targetKey: 'note-502', currentConfirmed: null, desired: ':blobcat:' });
		await vi.advanceTimersByTimeAsync(5000);
		expect(createAttempts).toBe(3);
		expect(new Set(createKeys).size).toBe(1);
		expect(outbox.isPending('note-502')).toBe(false);

		// 2. 429 rate-limit sleeps until resetMs then delivers automatically
		outbox.enqueue({ targetKey: 'note-429', currentConfirmed: '❤️', desired: null });
		await vi.advanceTimersByTimeAsync(1000);
		expect(deleteAttempts).toBe(1);
		expect(outbox.isPending('note-429')).toBe(true);
		await vi.advanceTimersByTimeAsync(2200);
		expect(deleteAttempts).toBe(2);
		expect(outbox.isPending('note-429')).toBe(false);

		// 3. Terminal 4xx (blocked / deleted) silently dequeues immediately with 0 retries
		outbox.enqueue({ targetKey: 'note-blocked', currentConfirmed: null, desired: '❤️' });
		await vi.advanceTimersByTimeAsync(5000);
		expect(outbox.isPending('note-blocked')).toBe(false);
		expect(settled).toContainEqual({ noteId: 'note-blocked', outcome: 'terminal' });

		outbox.dispose();
	});

	test('persists across PWA restart / UI switch with identical Idempotency-Key and idempotent note overlay', async () => {
		online = false;
		const outboxPakki = createNoteReactionOutbox({
			sendCreate: async () => {},
			sendDelete: async () => {},
		});

		outboxPakki.enqueue({
			targetKey: 'note-restart',
			currentConfirmed: '👍',
			desired: ':party:',
			meta: { emoji: { name: 'party@.', url: 'https://cdn.example/party.webp' } },
		});
		const savedKey = outboxPakki.getPending('note-restart')?.idempotencyKey;
		expect(savedKey).toBeTruthy();
		outboxPakki.dispose();

		// Simulate PWA restart or UI switch into Classic Vue while now online
		const delivered: Array<{ noteId: string; reaction: string; key: string }> = [];
		let releaseDelivery!: () => void;
		online = true;
		const outboxClassic = createNoteReactionOutbox({
			sendCreate: async ({ noteId, reaction, idempotencyKey }) => {
				delivered.push({ noteId, reaction, key: idempotencyKey });
				await new Promise<void>((resolve) => {
					releaseDelivery = resolve;
				});
			},
			sendDelete: async () => {},
		});

		// Pending record is immediately available on frame 0 for note overlay without double-counting
		const pending = outboxClassic.getPending('note-restart');
		expect(pending?.desired).toBe(':party@.:');
		expect(pending?.idempotencyKey).toBe(savedKey);

		const serverStaleNote = {
			reactions: { '👍': 2 },
			reactionCount: 2,
			reactionEmojis: {},
			myReaction: '👍' as string | null,
		};
		const overlaidOnce = applyOverlayNoteReaction(serverStaleNote, pending?.desired ?? null, pending?.meta);
		expect(overlaidOnce.myReaction).toBe(':party@.:');
		expect(overlaidOnce.reactions).toEqual({ '👍': 1, ':party@.:': 1 });
		expect(overlaidOnce.reactionCount).toBe(2);
		expect(overlaidOnce.reactionEmojis).toEqual({
			party: 'https://cdn.example/party.webp',
			'party@.': 'https://cdn.example/party.webp',
		});

		// Overlaying onto a note that already reflects server convergence is a pure no-op (never +2)
		const overlaidTwice = applyOverlayNoteReaction(overlaidOnce, pending?.desired ?? null, pending?.meta);
		expect(overlaidTwice.reactions).toEqual({ '👍': 1, ':party@.:': 1 });
		expect(overlaidTwice.reactionCount).toBe(2);

		expect(delivered).toEqual([{ noteId: 'note-restart', reaction: ':party:', key: savedKey }]);
		releaseDelivery();
		await vi.advanceTimersByTimeAsync(0);
		expect(outboxClassic.isPending('note-restart')).toBe(false);

		clearNoteReactionOutboxForAccount('acc-1');
		outboxClassic.dispose();
	});

	test('clears stale custom-emoji meta on unreact, deduplicates visibility+pagehide keepalive sprint, and avoids multi-tab duplicate storm while preserving concurrent sibling writes', async () => {
		const gateA = Promise.withResolvers<void>();
		const callsA: Array<{ type: 'create' | 'delete'; noteId: string; keepalive: boolean }> = [];
		const callsB: Array<{ type: 'create' | 'delete'; noteId: string; keepalive: boolean }> = [];
		const remoteUpdatesB: Array<{ noteId: string; desired: string | null; hasEntry: boolean; meta: unknown }> = [];

		const tabA = createNoteReactionOutbox({
			sendCreate: async ({ noteId, keepalive }) => {
				callsA.push({ type: 'create', noteId, keepalive });
				if (!keepalive) await gateA.promise;
			},
			sendDelete: async ({ noteId, keepalive }) => {
				callsA.push({ type: 'delete', noteId, keepalive });
			},
		});
		const tabB = createNoteReactionOutbox({
			sendCreate: async ({ noteId, keepalive }) => {
				callsB.push({ type: 'create', noteId, keepalive });
			},
			sendDelete: async ({ noteId, keepalive }) => {
				callsB.push({ type: 'delete', noteId, keepalive });
			},
			onRemoteUpdate: (ev) => {
				remoteUpdatesB.push({ noteId: ev.noteId, desired: ev.desired, hasEntry: ev.hasEntry, meta: ev.meta });
			},
		});

		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1');

		// 1. Tab A enqueues custom emoji reaction (in-flight), then Tab B concurrently enqueues another note before StorageEvent arrives
		tabA.enqueue({
			targetKey: 'note-1',
			currentConfirmed: null,
			desired: ':blob:',
			meta: { emoji: { name: 'blob@.', url: 'https://cdn.example/blob.webp' } },
		});
		online = false;
		tabB.enqueue({
			targetKey: 'note-2',
			currentConfirmed: null,
			desired: '❤️',
		});
		online = true;

		// Tab A now updates note-1 to null (unreact) while create is still in-flight:
		// must clear stale custom-emoji meta AND preserve Tab B's concurrent note-2 record in localStorage
		tabA.enqueue({
			targetKey: 'note-1',
			currentConfirmed: null,
			desired: null,
		});
		expect(tabA.getPending('note-1')?.meta).toBeUndefined();
		const storedAfterConcurrentWrites = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]') as Array<{ targetKey: string; meta?: unknown }>;
		expect(storedAfterConcurrentWrites.map((r) => r.targetKey).sort()).toEqual(['note-1', 'note-2']);
		expect(storedAfterConcurrentWrites.find((r) => r.targetKey === 'note-1')?.meta).toBeUndefined();

		// 2. Delivering StorageEvent to visible Tab B updates Tab B's optimistic state immediately without firing an immediate duplicate HTTP dispatch
		window.dispatchEvent(new StorageEvent('storage', {
			key: storageKey,
			newValue: window.localStorage.getItem(storageKey),
		}));
		expect(remoteUpdatesB).toContainEqual({ noteId: 'note-1', desired: null, hasEntry: true, meta: undefined });
		expect(callsB).toHaveLength(0);

		// Finish Tab A's note-1 flight -> converges cleanly
		gateA.resolve();
		await vi.advanceTimersByTimeAsync(0);
		expect(callsA.map((c) => `${c.type}:${c.noteId}`)).toEqual(['create:note-1', 'delete:note-1']);

		// 3. Back-to-back visibilitychange(hidden) + pagehide during unload fires keepalive sprint ONLY ONCE per pending entry
		hidden = true;
		document.dispatchEvent(new Event('visibilitychange'));
		window.dispatchEvent(new Event('pagehide'));
		expect(callsB.filter((c) => c.keepalive && c.noteId === 'note-2')).toHaveLength(1);

		tabA.dispose();
		tabB.dispose();
	});

	test('clearNoteReactionOutboxForAccount wipes live in-memory outbox entries so sign-out pagehide never re-persists or dispatches', () => {
		const calls: string[] = [];
		online = false;
		const liveOutbox = createNoteReactionOutbox({
			sendCreate: async ({ noteId }) => {
				calls.push(noteId);
			},
			sendDelete: async () => {},
		});

		liveOutbox.enqueue({
			targetKey: 'note-signout',
			currentConfirmed: null,
			desired: '👍',
		});
		expect(liveOutbox.isPending('note-signout')).toBe(true);

		// Sign-out sequence: clearNoteReactionOutboxForAccount -> localStorage.clear() -> pagehide on reload
		online = true;
		clearNoteReactionOutboxForAccount('acc-1');
		window.localStorage.clear();
		window.dispatchEvent(new Event('pagehide'));

		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1');
		expect(window.localStorage.getItem(storageKey)).toBeNull();
		expect(calls).toHaveLength(0);
		expect(liveOutbox.isPending('note-signout')).toBe(false);

		liveOutbox.dispose();
	});

	test('stale completion in tab A does not delete or cancel a newer reaction retry from tab B', async () => {
		const gateA = Promise.withResolvers<void>();
		const calls: Array<{ tab: 'A' | 'B'; reaction: string }> = [];
		let serverReaction: string | null = null;
		let failBFirst = true;

		const tabA = createNoteReactionOutbox({
			sendCreate: async ({ reaction }) => {
				calls.push({ tab: 'A', reaction });
				await gateA.promise;
				serverReaction = reaction;
			},
			sendDelete: async () => {},
		});
		const tabB = createNoteReactionOutbox({
			sendCreate: async ({ reaction }) => {
				calls.push({ tab: 'B', reaction });
				if (failBFirst) {
					failBFirst = false;
					throw { httpStatus: 502, code: 'PROXY_GATEWAY_ERROR' };
				}
				serverReaction = reaction;
			},
			sendDelete: async () => {},
		});

		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1');

		tabA.enqueue({ targetKey: 'note-race', currentConfirmed: null, desired: '👍' });
		await vi.advanceTimersByTimeAsync(1);
		tabB.enqueue({ targetKey: 'note-race', currentConfirmed: null, desired: '🎉' });
		await vi.advanceTimersByTimeAsync(1);

		// Simulate cross-tab storage delivery of Tab B's newer intent to Tab A (while Tab A is still in flight)
		window.dispatchEvent(new StorageEvent('storage', {
			key: storageKey,
			newValue: window.localStorage.getItem(storageKey),
		}));

		// Tab A's older 👍 request now succeeds
		gateA.resolve();
		await vi.advanceTimersByTimeAsync(1);

		// Storage must still retain Tab B's 🎉 intent and Tab B must still be pending
		const storedAfterA = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]') as Array<{ desired: string }>;
		expect(storedAfterA).toHaveLength(1);
		expect(storedAfterA[0]?.desired).toBe('🎉');
		expect(tabB.isPending('note-race')).toBe(true);

		// Deliver storage update to Tab B and advance timers for Tab B's backoff retry (~400ms) to converge
		window.dispatchEvent(new StorageEvent('storage', {
			key: storageKey,
			newValue: window.localStorage.getItem(storageKey),
		}));
		await vi.advanceTimersByTimeAsync(1_000);

		expect(serverReaction).toBe('🎉');
		expect(tabB.isPending('note-race')).toBe(false);
		expect(window.localStorage.getItem(storageKey)).toBeNull();

		// Deliver Tab B's removal StorageEvent to Tab A so Tab A cancels its 4.5s fallback takeover
		window.dispatchEvent(new StorageEvent('storage', {
			key: storageKey,
			newValue: null,
		}));
		await vi.advanceTimersByTimeAsync(5_000);

		expect(tabA.isPending('note-race')).toBe(false);
		expect(calls.map((c) => `${c.tab}:${c.reaction}`)).toEqual(['A:👍', 'B:🎉', 'B:🎉']);

		tabA.dispose();
		tabB.dispose();
	});

	test('late 502 from an older tab A request does not retry and overwrite a newer confirmed reaction from tab B', async () => {
		const gateA = Promise.withResolvers<void>();
		const calls: Array<{ tab: 'A' | 'B'; reaction: string }> = [];
		let serverReaction: string | null = null;
		let failAFirst = true;

		const tabA = createNoteReactionOutbox({
			sendCreate: async ({ reaction }) => {
				calls.push({ tab: 'A', reaction });
				if (failAFirst) {
					failAFirst = false;
					await gateA.promise;
					throw { httpStatus: 502, code: 'PROXY_GATEWAY_ERROR' };
				}
				serverReaction = reaction;
			},
			sendDelete: async () => {},
		});
		const tabB = createNoteReactionOutbox({
			sendCreate: async ({ reaction }) => {
				calls.push({ tab: 'B', reaction });
				serverReaction = reaction;
			},
			sendDelete: async () => {},
		});

		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1');

		// Tab A dispatches 👍 (hangs in flight before failing with 502)
		tabA.enqueue({ targetKey: 'note-reverse', currentConfirmed: null, desired: '👍' });
		await vi.advanceTimersByTimeAsync(1);

		// Tab B updates to 🎉 and converges immediately, clearing storage
		tabB.enqueue({ targetKey: 'note-reverse', currentConfirmed: null, desired: '🎉' });
		await vi.advanceTimersByTimeAsync(1);
		expect(serverReaction).toBe('🎉');
		expect(window.localStorage.getItem(storageKey)).toBeNull();

		// Deliver cross-tab removal event to Tab A while 👍 is still in flight
		window.dispatchEvent(new StorageEvent('storage', {
			key: storageKey,
			newValue: null,
		}));

		// Tab A's older 👍 request now fails with 502; it must NOT schedule a retry
		gateA.resolve();
		await vi.advanceTimersByTimeAsync(10_000);

		expect(serverReaction).toBe('🎉');
		expect(tabA.isPending('note-reverse')).toBe(false);
		expect(tabB.isPending('note-reverse')).toBe(false);
		expect(window.localStorage.getItem(storageKey)).toBeNull();
		expect(calls.map((c) => `${c.tab}:${c.reaction}`)).toEqual(['A:👍', 'B:🎉']);

		tabA.dispose();
		tabB.dispose();
	});

	test('keeps retrying a transient 502 reaction when localStorage throws QuotaExceededError after an earlier write succeeded', async () => {
		let failSecondFirstAttempt = true;
		const calls: Array<{ noteId: string; reaction: string }> = [];
		const outbox = createNoteReactionOutbox({
			sendCreate: async ({ noteId, reaction }) => {
				calls.push({ noteId, reaction });
				if (noteId === 'note-quota-2' && failSecondFirstAttempt) {
					failSecondFirstAttempt = false;
					throw { httpStatus: 502, code: 'PROXY_GATEWAY_ERROR' };
				}
			},
			sendDelete: async () => {},
		});

		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1');

		// First reaction succeeds and writes to localStorage normally.
		outbox.enqueue({ targetKey: 'note-quota-1', currentConfirmed: null, desired: '👍' });
		await vi.advanceTimersByTimeAsync(1);
		expect(outbox.isPending('note-quota-1')).toBe(false);

		// Simulate localStorage hitting quota on subsequent setItem calls while remaining readable.
		const quotaSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
			throw new DOMException('Quota exceeded', 'QuotaExceededError');
		});

		outbox.enqueue({ targetKey: 'note-quota-2', currentConfirmed: null, desired: '🎉' });
		await vi.advanceTimersByTimeAsync(1);
		expect(quotaSpy).toHaveBeenCalled();
		expect(window.localStorage.getItem(storageKey)).toBeNull();
		expect(outbox.isPending('note-quota-2')).toBe(true);

		quotaSpy.mockRestore();
		await vi.advanceTimersByTimeAsync(2_000);

		expect(outbox.isPending('note-quota-2')).toBe(false);
		expect(calls).toEqual([
			{ noteId: 'note-quota-1', reaction: '👍' },
			{ noteId: 'note-quota-2', reaction: '🎉' },
			{ noteId: 'note-quota-2', reaction: '🎉' },
		]);

		outbox.dispose();
	});

	test('operating on another note in tab A before StorageEvent arrives does not overwrite tab B newer reaction for an in-flight note', async () => {
		const gateA1 = Promise.withResolvers<void>();
		let failBFirst = true;
		let serverNote1: string | null = null;
		const calls: Array<{ tab: 'A' | 'B'; noteId: string; reaction: string }> = [];

		const tabA = createNoteReactionOutbox({
			sendCreate: async ({ noteId, reaction }) => {
				calls.push({ tab: 'A', noteId, reaction });
				if (noteId === 'note-1') {
					await gateA1.promise;
					serverNote1 = reaction;
				}
			},
			sendDelete: async () => {},
		});
		const tabB = createNoteReactionOutbox({
			sendCreate: async ({ noteId, reaction }) => {
				calls.push({ tab: 'B', noteId, reaction });
				if (noteId === 'note-1' && failBFirst) {
					failBFirst = false;
					throw { httpStatus: 502, code: 'PROXY_GATEWAY_ERROR' };
				}
				if (noteId === 'note-1') serverNote1 = reaction;
			},
			sendDelete: async () => {},
		});

		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1');

		tabA.enqueue({ targetKey: 'note-1', currentConfirmed: null, desired: '👍' });
		await vi.advanceTimersByTimeAsync(1);

		// Tab B writes 🎉 to note-1 and fails with 502, awaiting retry (no StorageEvent delivered to Tab A yet).
		tabB.enqueue({ targetKey: 'note-1', currentConfirmed: null, desired: '🎉' });
		await vi.advanceTimersByTimeAsync(1);

		// Tab A reacts to note-2 before processing Tab B's StorageEvent; must NOT clobber note-1's 🎉 in localStorage.
		tabA.enqueue({ targetKey: 'note-2', currentConfirmed: null, desired: '❤️' });
		await vi.advanceTimersByTimeAsync(1);

		const stored = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]') as Array<{ targetKey: string; desired: string }>;
		expect(stored.find((r) => r.targetKey === 'note-1')?.desired).toBe('🎉');

		// Tab A's older 👍 finishes, then Tab B's 🎉 retry runs and converges.
		gateA1.resolve();
		await vi.advanceTimersByTimeAsync(1_500);

		expect(serverNote1).toBe('🎉');
		expect(tabB.isPending('note-1')).toBe(false);

		tabA.dispose();
		tabB.dispose();
	});

	test('operating on another note in tab A does not resurrect a note already settled by tab B before StorageEvent arrives', async () => {
		const gateA1 = Promise.withResolvers<void>();
		let serverNote1: string | null = null;
		const calls: Array<{ tab: 'A' | 'B'; noteId: string; reaction: string }> = [];

		const tabA = createNoteReactionOutbox({
			sendCreate: async ({ noteId, reaction }) => {
				calls.push({ tab: 'A', noteId, reaction });
				if (noteId === 'note-settled') {
					await gateA1.promise;
					throw { httpStatus: 502, code: 'PROXY_GATEWAY_ERROR' };
				}
			},
			sendDelete: async () => {},
		});
		const tabB = createNoteReactionOutbox({
			sendCreate: async ({ noteId, reaction }) => {
				calls.push({ tab: 'B', noteId, reaction });
				if (noteId === 'note-settled') serverNote1 = reaction;
			},
			sendDelete: async () => {},
		});

		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1');

		tabA.enqueue({ targetKey: 'note-settled', currentConfirmed: null, desired: '👍' });
		await vi.advanceTimersByTimeAsync(1);

		// Tab B writes 🎉 and settles it immediately, removing note-settled from localStorage.
		tabB.enqueue({ targetKey: 'note-settled', currentConfirmed: null, desired: '🎉' });
		await vi.advanceTimersByTimeAsync(1);
		expect(serverNote1).toBe('🎉');
		expect(window.localStorage.getItem(storageKey)).toBeNull();

		// Tab A writes an unrelated note before processing Tab B's StorageEvent; must NOT resurrect 👍.
		tabA.enqueue({ targetKey: 'note-other', currentConfirmed: null, desired: '🤔' });
		await vi.advanceTimersByTimeAsync(1);
		expect(window.localStorage.getItem(storageKey)).toBeNull();

		// Tab A's stale 👍 returns 502 late; must NOT retry or overwrite 🎉.
		gateA1.resolve();
		await vi.advanceTimersByTimeAsync(2_000);

		expect(serverNote1).toBe('🎉');
		expect(tabA.isPending('note-settled')).toBe(false);
		expect(calls).toEqual([
			{ tab: 'A', noteId: 'note-settled', reaction: '👍' },
			{ tab: 'B', noteId: 'note-settled', reaction: '🎉' },
			{ tab: 'A', noteId: 'note-other', reaction: '🤔' },
		]);

		tabA.dispose();
		tabB.dispose();
	});

	test('backfills localStorage on retry after QuotaExceededError recovers so an ungraceful restart keeps the latest reaction', async () => {
		let networkRecovered = false;
		let serverNote: string | null = null;
		const storageKey = makePersistentOutboxStorageKey(NOTE_REACTION_OUTBOX_NAMESPACE, 'acc-1');

		const tabA = createNoteReactionOutbox({
			sendCreate: async ({ reaction }) => {
				if (!networkRecovered) throw { httpStatus: 502, code: 'PROXY_GATEWAY_ERROR' };
				serverNote = reaction;
			},
			sendDelete: async () => {},
		});

		tabA.enqueue({ targetKey: 'note-recover', currentConfirmed: null, desired: '👍' });
		await vi.advanceTimersByTimeAsync(1);

		const quotaSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
			throw new DOMException('Quota exceeded', 'QuotaExceededError');
		});
		tabA.enqueue({ targetKey: 'note-recover', currentConfirmed: null, desired: '🎉' });
		await vi.advanceTimersByTimeAsync(1);
		expect(quotaSpy).toHaveBeenCalled();
		const stalePersisted = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]') as Array<{ targetKey: string; desired: string }>;
		expect(stalePersisted.find((r) => r.targetKey === 'note-recover')?.desired).toBe('👍');
		quotaSpy.mockRestore();

		// Subsequent retry while network is still down backfills 🎉 into recovered localStorage.
		await vi.advanceTimersByTimeAsync(2_000);
		const persisted = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]') as Array<{ targetKey: string; desired: string }>;
		expect(persisted.find((r) => r.targetKey === 'note-recover')?.desired).toBe('🎉');

		// Simulate ungraceful restart (no pagehide) after network recovers.
		tabA.dispose();
		networkRecovered = true;
		const tabB = createNoteReactionOutbox({
			sendCreate: async ({ reaction }) => {
				serverNote = reaction;
			},
			sendDelete: async () => {},
		});
		await vi.advanceTimersByTimeAsync(100);

		expect(serverNote).toBe('🎉');
		tabB.dispose();
	});

	test('aborts in-flight execute signal when switching accounts or clearing account and converges ALREADY_REACTED / NOT_REACTED without rollback', async () => {
		let activeAccount = 'acc-1';
		let abortedSignal: AbortSignal | undefined;
		const settled: Array<{ noteId: string; outcome: string }> = [];
		const outbox = createNoteReactionOutbox({
			getAccountId: () => activeAccount,
			sendCreate: async ({ noteId, signal }) => {
				if (noteId === 'note-abort') {
					abortedSignal = signal;
					await new Promise<void>((_, reject) => {
						signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
					});
					return;
				}
				throw { httpStatus: 400, code: 'ALREADY_REACTED', kind: 'client' };
			},
			sendDelete: async () => {
				throw { httpStatus: 400, code: 'NOT_REACTED', kind: 'client' };
			},
			onSettled: ({ noteId, outcome }) => settled.push({ noteId, outcome }),
		});

		outbox.enqueue({ targetKey: 'note-abort', currentConfirmed: null, desired: '👍', accountId: 'acc-1' });
		await vi.advanceTimersByTimeAsync(1);
		expect(abortedSignal?.aborted).toBe(false);
		activeAccount = 'acc-2';
		outbox.clearAccount('acc-1');
		expect(abortedSignal?.aborted).toBe(true);

		outbox.enqueue({ targetKey: 'note-already', currentConfirmed: null, desired: '🎉', accountId: 'acc-2' });
		outbox.enqueue({ targetKey: 'note-not-reacted', currentConfirmed: '👍', desired: null, accountId: 'acc-2' });
		await vi.advanceTimersByTimeAsync(10);
		expect(settled).toEqual([
			{ noteId: 'note-already', outcome: 'converged' },
			{ noteId: 'note-not-reacted', outcome: 'converged' },
		]);
		outbox.dispose();
	});
});
