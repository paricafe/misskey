/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { createPakkiApiClient } from './api.js';
import { readJson, readString, removeKey, writeJson, writeString } from './storage.js';
import type { PakkiApiClientLike } from './api.js';
import type { Channels, IChannelConnection, IStream, entities } from 'misskey-js';
import type { NoteUpdatedEvent } from 'misskey-js/streaming.types.js';

export type PakkiSessionAccount = entities.MeDetailed & {
	token: string;
};

export type PakkiStoredAccountEntry = {
	id: string;
	username: string;
	name?: string | null;
	avatarUrl?: string | null;
	token?: string | null;
};

export type PakkiClientContext = {
	user?: entities.UserDetailed;
	note?: entities.Note;
	clip?: entities.Clip;
};

export type PakkiInstanceMeta = Partial<entities.MetaDetailed> & {
	name: string;
	iconUrl: string | null;
	version: string;
	disableRegistration: boolean;
	uri: string;
};

export type PakkiSessionSnapshot = {
	account: PakkiSessionAccount | null;
	accounts: readonly PakkiStoredAccountEntry[];
	meta: PakkiInstanceMeta;
	clientCtx: PakkiClientContext;
	streamState: 'offline' | 'initializing' | 'reconnecting' | 'connected';
	signingIn: boolean;
	syncing: boolean;
};

export type PakkiBroadcastHandlers = {
	onNoteUpdated: (listener: (ev: NoteUpdatedEvent) => void) => () => void;
	onEmojiAdded: (listener: (emoji: entities.EmojiSimple) => void) => () => void;
	onEmojiUpdated: (listener: (emojis: entities.EmojiSimple[]) => void) => () => void;
	onEmojiDeleted: (listener: (emojis: entities.EmojiSimple[]) => void) => () => void;
	onAnnouncementCreated: (listener: (payload: entities.AnnouncementCreated) => void) => () => void;
};

export type PakkiSessionStore = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiSessionSnapshot;
	getClient: () => PakkiApiClientLike;
	getStream: () => IStream | null;
	useChannel: <C extends keyof Channels>(channel: C, params?: Channels[C]['params'], name?: string) => IChannelConnection<Channels[C]> | null;
	subscribeNote: (noteId: string) => () => void;
	broadcasts: PakkiBroadcastHandlers;
	refresh: () => Promise<void>;
	signIn: (input: { username: string; password: string; token?: string }) => Promise<PakkiSessionAccount>;
	switchAccount: (accountId: string) => Promise<boolean>;
	removeStoredAccount: (accountId: string) => void;
	signOut: () => void;
	dispose: () => void;
};

const HEARTBEAT_INTERVAL_MS = 60_000;

function readInitialMeta(): PakkiInstanceMeta {
	const fallbackOrigin = typeof window !== 'undefined' ? window.location.origin : '';
	const fallbackName = typeof window !== 'undefined' ? window.location.host : 'Misskey';
	const fallback: PakkiInstanceMeta = {
		name: fallbackName || 'Misskey',
		iconUrl: null,
		version: _VERSION_,
		disableRegistration: false,
		uri: fallbackOrigin,
	};

	if (typeof window === 'undefined') return fallback;
	const el = window.document.getElementById('misskey_meta');
	const raw = el?.textContent;
	if (!raw) return fallback;
	try {
		const parsed = JSON.parse(raw) as Partial<entities.MetaDetailed>;
		return {
			...parsed,
			name: typeof parsed.name === 'string' && parsed.name.length > 0 ? parsed.name : fallback.name,
			iconUrl: typeof parsed.iconUrl === 'string' && parsed.iconUrl.length > 0 ? parsed.iconUrl : null,
			version: typeof parsed.version === 'string' && parsed.version.length > 0 ? parsed.version : fallback.version,
			disableRegistration: Boolean(parsed.disableRegistration),
			uri: typeof parsed.uri === 'string' && parsed.uri.length > 0 ? parsed.uri : fallback.uri,
		};
	} catch {
		return fallback;
	}
}

function readClientCtx(): PakkiClientContext {
	if (typeof window === 'undefined') return {};
	const el = window.document.getElementById('misskey_clientCtx');
	const raw = el?.textContent;
	if (!raw) return {};
	try {
		const parsed = JSON.parse(raw) as PakkiClientContext | null;
		return (parsed && typeof parsed === 'object') ? parsed : {};
	} catch {
		return {};
	}
}

function readStoredAccount(): PakkiSessionAccount | null {
	const parsed = readJson<Partial<PakkiSessionAccount>>('account');
	if (!parsed || typeof parsed.id !== 'string' || typeof parsed.username !== 'string' || typeof parsed.token !== 'string') {
		return null;
	}
	return parsed as PakkiSessionAccount;
}

function readStoredAccounts(): PakkiStoredAccountEntry[] {
	const parsed = readJson<unknown>('accounts');
	if (!Array.isArray(parsed)) return [];
	return parsed.filter((item): item is PakkiStoredAccountEntry => {
		return Boolean(item && typeof item === 'object' && typeof (item as PakkiStoredAccountEntry).id === 'string');
	});
}

function upsertStoredAccount(
	currentList: readonly PakkiStoredAccountEntry[],
	account: PakkiSessionAccount,
): PakkiStoredAccountEntry[] {
	const entry: PakkiStoredAccountEntry = {
		id: account.id,
		username: account.username,
		name: account.name,
		avatarUrl: account.avatarUrl,
		token: account.token,
	};
	const filtered = currentList.filter((item) => item.id !== account.id);
	const next = [entry, ...filtered];
	writeJson('accounts', next);
	return next;
}

export function createPakkiSessionStore(options?: {
	origin?: string;
	autoBoot?: boolean;
	createClient?: (opts: { origin: string; credential: string | null }) => PakkiApiClientLike;
	createStream?: (origin: string, token: string | null) => IStream;
}): PakkiSessionStore {
	const listeners = new Set<() => void>();
	const noteUpdatedListeners = new Set<(ev: NoteUpdatedEvent) => void>();
	const emojiAddedListeners = new Set<(emoji: entities.EmojiSimple) => void>();
	const emojiUpdatedListeners = new Set<(emojis: entities.EmojiSimple[]) => void>();
	const emojiDeletedListeners = new Set<(emojis: entities.EmojiSimple[]) => void>();
	const announcementListeners = new Set<(payload: entities.AnnouncementCreated) => void>();

	const origin = options?.origin ?? (typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
	const initialAccount = readStoredAccount();
	let storedAccounts = readStoredAccounts();
	if (initialAccount) {
		storedAccounts = upsertStoredAccount(storedAccounts, initialAccount);
	}

	const client: PakkiApiClientLike = options?.createClient
		? options.createClient({ origin, credential: initialAccount?.token ?? null })
		: createPakkiApiClient(origin, initialAccount?.token ?? null);

	let stream: IStream | null = null;
	let mainChannel: IChannelConnection<Channels['main']> | null = null;
	let heartbeatTimer: number | null = null;
	let lastHeartbeatAt = 0;
	const noteSubRefCounts = new Map<string, number>();

	let snapshot: PakkiSessionSnapshot = {
		account: initialAccount,
		accounts: storedAccounts,
		meta: readInitialMeta(),
		clientCtx: readClientCtx(),
		streamState: 'offline',
		signingIn: false,
		syncing: false,
	};

	const emit = (patch: Partial<PakkiSessionSnapshot>) => {
		snapshot = {
			...snapshot,
			...patch,
		};
		for (const listener of listeners) {
			listener();
		}
	};

	const updateAccount = (updater: (cur: PakkiSessionAccount) => PakkiSessionAccount) => {
		const cur = snapshot.account;
		if (!cur) return;
		const merged = updater(cur);
		writeJson('account', merged);
		const accounts = upsertStoredAccount(snapshot.accounts, merged);
		emit({ account: merged, accounts });
	};

	const runHeartbeat = () => {
		if (stream && typeof window !== 'undefined' && window.document.visibilityState === 'visible') {
			if (typeof (stream as unknown as { heartbeat?: () => void }).heartbeat === 'function') {
				stream.heartbeat();
			}
		}
		lastHeartbeatAt = Date.now();
		if (heartbeatTimer != null && typeof window !== 'undefined') {
			window.clearTimeout(heartbeatTimer);
			heartbeatTimer = window.setTimeout(runHeartbeat, HEARTBEAT_INTERVAL_MS);
		}
	};

	const onVisibilityChange = () => {
		if (!stream || typeof window === 'undefined') return;
		if (window.document.visibilityState === 'visible' && Date.now() - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS) {
			runHeartbeat();
		}
	};

	const disconnectStream = () => {
		if (heartbeatTimer != null && typeof window !== 'undefined') {
			window.clearTimeout(heartbeatTimer);
			heartbeatTimer = null;
		}
		if (typeof window !== 'undefined') {
			window.document.removeEventListener('visibilitychange', onVisibilityChange);
		}
		if (mainChannel) {
			try {
				if (typeof mainChannel.dispose === 'function') {
					mainChannel.dispose();
				}
			} catch {
			}
			mainChannel = null;
		}
		if (stream) {
			stream.close();
			stream = null;
		}
	};

	const connectStream = (token: string | null) => {
		disconnectStream();
		if (typeof window === 'undefined' && !options?.createStream) return;
		const nextStream = options?.createStream
			? options.createStream(origin, token)
			: new Misskey.Stream(origin, token ? { token } : null);
		stream = nextStream;
		emit({ streamState: nextStream.state });

		nextStream.on('_connected_', () => {
			if (stream !== nextStream) return;
			emit({ streamState: 'connected' });
			if (typeof nextStream.send === 'function') {
				for (const noteId of noteSubRefCounts.keys()) {
					nextStream.send('sr', { id: noteId });
				}
			}
		});
		nextStream.on('_disconnected_', () => {
			if (stream === nextStream) emit({ streamState: 'reconnecting' });
		});

		nextStream.on('noteUpdated', (ev) => {
			for (const listener of noteUpdatedListeners) listener(ev);
		});
		nextStream.on('emojiAdded', (ev) => {
			for (const listener of emojiAddedListeners) listener(ev.emoji);
		});
		nextStream.on('emojiUpdated', (ev) => {
			for (const listener of emojiUpdatedListeners) listener(ev.emojis);
		});
		nextStream.on('emojiDeleted', (ev) => {
			for (const listener of emojiDeletedListeners) listener(ev.emojis);
		});
		nextStream.on('announcementCreated', (ev) => {
			for (const listener of announcementListeners) listener(ev);
		});

		if (token) {
			const channel = nextStream.useChannel('main', null, 'PakkiStandaloneMain');
			mainChannel = channel;
			channel.on('meUpdated', (updated) => {
				updateAccount((cur) => ({ ...cur, ...updated, token: cur.token }));
			});
			channel.on('unreadNotification', () => {
				updateAccount((cur) => ({
					...cur,
					hasUnreadNotification: true,
					unreadNotificationsCount: (cur.unreadNotificationsCount ?? 0) + 1,
				}));
			});
			channel.on('readAllNotifications', () => {
				updateAccount((cur) => ({
					...cur,
					hasUnreadNotification: false,
					unreadNotificationsCount: 0,
				}));
			});
			channel.on('newChatMessage', () => {
				updateAccount((cur) => ({ ...cur, hasUnreadChatMessages: true }));
			});
			channel.on('receiveFollowRequest', () => {
				updateAccount((cur) => ({ ...cur, hasPendingReceivedFollowRequest: true }));
			});
			channel.on('announcementCreated', (announcement) => {
				updateAccount((cur) => ({ ...cur, hasUnreadAnnouncement: true }));
				for (const listener of announcementListeners) listener(announcement);
			});
			channel.on('readAllAnnouncements', () => {
				updateAccount((cur) => ({ ...cur, hasUnreadAnnouncement: false }));
			});
		}

		if (typeof window !== 'undefined') {
			heartbeatTimer = window.setTimeout(runHeartbeat, HEARTBEAT_INTERVAL_MS);
			window.document.addEventListener('visibilitychange', onVisibilityChange);
		}
	};

	const refresh = async () => {
		emit({ syncing: true });
		try {
			const metaRes = await client.request('meta', { detail: true });
			const nextMeta: PakkiInstanceMeta = {
				...metaRes,
				name: typeof metaRes.name === 'string' && metaRes.name.length > 0 ? metaRes.name : snapshot.meta.name,
				iconUrl: typeof metaRes.iconUrl === 'string' && metaRes.iconUrl.length > 0 ? metaRes.iconUrl : null,
				version: typeof metaRes.version === 'string' && metaRes.version.length > 0 ? metaRes.version : snapshot.meta.version,
				disableRegistration: Boolean(metaRes.disableRegistration),
				uri: typeof metaRes.uri === 'string' && metaRes.uri.length > 0 ? metaRes.uri : snapshot.meta.uri,
			};
			emit({ meta: nextMeta });

			const curAccount = snapshot.account;
			if (curAccount) {
				const me = await client.request('i', {}, { credential: curAccount.token });
				const nextAccount: PakkiSessionAccount = {
					...me,
					token: curAccount.token,
				};
				writeJson('account', nextAccount);
				writeString('v', nextMeta.version);
				const accounts = upsertStoredAccount(snapshot.accounts, nextAccount);
				emit({ account: nextAccount, accounts });
			}
		} catch {
		} finally {
			emit({ syncing: false });
		}
	};

	const applyAuthenticatedToken = async (token: string): Promise<PakkiSessionAccount> => {
		client.credential = token;
		const me = await client.request('i', {}, { credential: token });
		const nextAccount: PakkiSessionAccount = {
			...me,
			token,
		};
		writeJson('account', nextAccount);
		writeString('v', readString('v') ?? snapshot.meta.version);
		const accounts = upsertStoredAccount(snapshot.accounts, nextAccount);
		emit({ account: nextAccount, accounts });
		connectStream(token);
		return nextAccount;
	};

	const signIn = async (input: { username: string; password: string; token?: string }): Promise<PakkiSessionAccount> => {
		const trimmedUser = input.username.trim();
		const trimmedToken = input.token?.trim() ?? '';
		emit({ signingIn: true });
		try {
			const flowRes = await client.requestSigninFlow({
				username: trimmedUser,
				password: input.password,
				...(trimmedToken.length > 0 ? { token: trimmedToken } : {}),
			});
			if (!flowRes.finished) {
				throw new Error(
					flowRes.next === 'totp'
						? 'Two-factor authentication token is required.'
						: `Additional verification (${flowRes.next}) is required. Complete sign-in via /auth.`,
				);
			}
			return await applyAuthenticatedToken(flowRes.i);
		} finally {
			emit({ signingIn: false });
		}
	};

	const switchAccount = async (accountId: string): Promise<boolean> => {
		const target = snapshot.accounts.find((item) => item.id === accountId);
		if (!target?.token) return false;
		await applyAuthenticatedToken(target.token);
		return true;
	};

	const removeStoredAccount = (accountId: string) => {
		const next = snapshot.accounts.filter((item) => item.id !== accountId);
		writeJson('accounts', next);
		emit({ accounts: next });
		if (snapshot.account?.id === accountId) {
			disconnectStream();
			client.credential = null;
			removeKey('account');
			emit({ account: null, streamState: 'offline' });
		}
	};

	const signOut = () => {
		disconnectStream();
		client.credential = null;
		removeKey('account');
		emit({ account: null, streamState: 'offline' });
	};

	if (options?.autoBoot !== false) {
		connectStream(initialAccount?.token ?? null);
		void refresh();
	}

	const subscribeSet = <T>(set: Set<T>, item: T): (() => void) => {
		set.add(item);
		return () => {
			set.delete(item);
		};
	};

	return {
		subscribe: (listener) => subscribeSet(listeners, listener),
		getSnapshot: () => snapshot,
		getClient: () => client,
		getStream: () => stream,
		useChannel: (channel, params, name) => {
			if (!stream) return null;
			return stream.useChannel(channel, params, name);
		},
		subscribeNote: (noteId) => {
			const prev = noteSubRefCounts.get(noteId) ?? 0;
			noteSubRefCounts.set(noteId, prev + 1);
			if (prev === 0 && stream?.state === 'connected' && typeof stream.send === 'function') {
				stream.send('sr', { id: noteId });
			}
			return () => {
				const cur = noteSubRefCounts.get(noteId) ?? 0;
				if (cur <= 1) {
					noteSubRefCounts.delete(noteId);
					if (stream?.state === 'connected' && typeof stream.send === 'function') {
						stream.send('un', { id: noteId });
					}
				} else {
					noteSubRefCounts.set(noteId, cur - 1);
				}
			};
		},
		broadcasts: {
			onNoteUpdated: (listener) => subscribeSet(noteUpdatedListeners, listener),
			onEmojiAdded: (listener) => subscribeSet(emojiAddedListeners, listener),
			onEmojiUpdated: (listener) => subscribeSet(emojiUpdatedListeners, listener),
			onEmojiDeleted: (listener) => subscribeSet(emojiDeletedListeners, listener),
			onAnnouncementCreated: (listener) => subscribeSet(announcementListeners, listener),
		},
		refresh,
		signIn,
		switchAccount,
		removeStoredAccount,
		signOut,
		dispose: () => {
			disconnectStream();
			noteSubRefCounts.clear();
			listeners.clear();
			noteUpdatedListeners.clear();
			emojiAddedListeners.clear();
			emojiUpdatedListeners.clear();
			emojiDeletedListeners.clear();
			announcementListeners.clear();
		},
	};
}
