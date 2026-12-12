/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { IncomingMessage, Server } from 'node:http';
import { createConnection } from 'node:net';
import type { Duplex } from 'node:stream';
import type { FastifyInstance, FastifyReply } from 'fastify';
import WebSocket, { WebSocketServer } from 'ws';
import { LocalEmojiCache } from './emoji-cache.js';
import { mergeUser, notificationNote, type EntityConverter } from './entities.js';
import { applyFilters, conversationFromNote, conversationState, isDirectMessageNote, latestConversationNote } from './features.js';
import { collectNoteUserIds, decorateStatus, hydrateStatus, preloadedStatusStore, statusStoreKeys, type StatusStore } from './metadata.js';
import { NativeError } from './native-client.js';
import type { NativeClient } from './native-client.js';
import { boolean, HttpError } from './parameters.js';
import { allowsScope, toNativePermissions } from './scopes.js';
import type { CompatStore, Grant } from './store.js';
import type { Json } from './types.js';

export interface StreamingDependencies {
	native: Pick<NativeClient, 'call' | 'socketUrl' | 'socketPath'>;
	entities: EntityConverter;
	store: CompatStore;
	publicUrl: string;
	localEmojis?: LocalEmojiCache;
	heartbeatMs?: number;
}

type UserGrant = Grant & { kind: 'user'; userId: string; nativeToken: string };
type Subscription = {
	key: string;
	stream: string;
	identity: string[];
	tag?: string;
	list?: string;
	media: boolean;
};
type NativeChannel = { id: string; descriptor: string; targets: Set<string> };
type Delivery = { targets: Set<string>; nestedIds: Set<string>; conversation?: Json };

const MAX_SUBSCRIPTIONS = 32;
const MAX_TRACKED_NOTES = 1000;
const MAX_NATIVE_NOTE_SUBSCRIPTIONS = 1536;
const MAX_PENDING_EVENTS = 256;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const HEARTBEAT_MS = 15_000;
const streamNames = new Set(['user', 'user:notification', 'public', 'public:local', 'public:remote', 'public:media', 'public:local:media', 'public:remote:media', 'hashtag', 'hashtag:local', 'list', 'direct']);

class StreamError extends Error {
	constructor(readonly status: number, message: string) { super(message); }
}

function object(value: unknown): value is Json {
	return value != null && typeof value === 'object' && !Array.isArray(value);
}

function identifier(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

function subscription(input: Json): Subscription {
	if (typeof input.stream !== 'string' || !streamNames.has(input.stream)) throw new StreamError(400, 'Unknown stream type');
	const stream = input.stream;
	const identity = [stream];
	let tag: string | undefined;
	let list: string | undefined;
	if (stream.startsWith('hashtag')) {
		if (typeof input.tag !== 'string' || !input.tag.trim() || input.tag.length > 128 || /[\s#]/u.test(input.tag)) throw new StreamError(400, 'A hashtag is required');
		tag = input.tag.normalize('NFKC').toLowerCase();
		identity.push(tag);
	}
	if (stream === 'list') {
		if (!identifier(input.list)) throw new StreamError(400, 'A list ID is required');
		list = input.list;
		identity.push(list);
	}
	return { key: JSON.stringify(identity), stream, identity, tag, list, media: stream.endsWith(':media') };
}

async function authorizedGrant(store: StreamingDependencies['store'], token: string): Promise<UserGrant> {
	const grant = await store.getGrant(token);
	if (!grant || grant.kind !== 'user' || !identifier(grant.userId) || !grant.nativeToken) throw new StreamError(401, 'The access token is invalid');
	if (!allowsScope(grant.scopes, 'read:statuses') && !allowsScope(grant.scopes, 'read:notifications') && !allowsScope(grant.scopes, 'read:lists')) throw new StreamError(403, 'A read scope is required');
	return grant as UserGrant;
}

function authorizeSubscription(grant: UserGrant, target: Subscription): void {
	const required = target.stream === 'user:notification' ? 'read:notifications' : target.stream === 'list' ? 'read:lists' : 'read:statuses';
	if (target.stream === 'user') {
		if (allowsScope(grant.scopes, 'read:statuses') || allowsScope(grant.scopes, 'read:notifications')) return;
	}
	if (!allowsScope(grant.scopes, required)) throw new StreamError(403, `Scope ${required} is required`);
}

function credential(request: IncomingMessage, url: URL): { token: string; protocol?: string } {
	const tokens = url.searchParams.getAll('access_token');
	if (tokens.length > 1) throw new StreamError(401, 'The access token is invalid');
	const authorization = request.headers.authorization;
	const bearer = authorization == null ? undefined : /^Bearer ([^\s]+)$/iu.exec(authorization)?.[1];
	if (authorization != null && !bearer) throw new StreamError(401, 'The access token is invalid');
	const rawProtocol = request.headers['sec-websocket-protocol'];
	const protocolEntries = rawProtocol == null
		? []
		: (Array.isArray(rawProtocol) ? rawProtocol : [rawProtocol])
			.flatMap(entry => entry.split(','))
			.map(entry => entry.trim());
	if (rawProtocol != null && (protocolEntries.length !== 1 || !protocolEntries[0] || /\s/u.test(protocolEntries[0]))) {
		throw new StreamError(401, 'The access token is invalid');
	}
	const protocolToken = protocolEntries[0];
	const provided = [bearer, tokens[0], protocolToken].filter((value): value is string => Boolean(value));
	if (!provided.length || new Set(provided).size > 1 || provided[0].length > 4096) throw new StreamError(401, 'The access token is invalid');
	return { token: provided[0], protocol: protocolToken };
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
	if (socket.destroyed) return;
	const body = JSON.stringify({ error: message });
	const reason = ({ 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 502: 'Bad Gateway', 503: 'Service Unavailable' } as Record<number, string>)[status] ?? 'Bad Request';
	socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nCache-Control: no-store\r\n\r\n${body}`);
}

async function openNative(native: StreamingDependencies['native'], token: string, signal: AbortSignal): Promise<WebSocket> {
	const socketPath = native.socketPath;
	const socket = new WebSocket(native.socketUrl(token), {
		handshakeTimeout: 10_000, maxPayload: MAX_BUFFERED_BYTES, followRedirects: false,
		...(socketPath ? { createConnection: () => createConnection({ path: socketPath }) } : {}),
	});
	socket.on('error', () => undefined);
	await new Promise<void>((resolve, reject) => {
		const abort = () => { cleanup(); socket.terminate(); reject(new StreamError(503, 'The streaming connection was cancelled')); };
		const failed = () => { cleanup(); reject(new StreamError(502, 'The native streaming service is unavailable')); };
		const cleanup = () => {
			signal.removeEventListener('abort', abort);
			socket.off('open', ready);
			socket.off('error', failed);
			socket.off('close', failed);
		};
		const ready = () => { cleanup(); resolve(); };
		socket.once('open', ready);
		socket.once('error', failed);
		socket.once('close', failed);
		signal.addEventListener('abort', abort, { once: true });
		if (signal.aborted) abort();
	}).catch(error => { socket.terminate(); throw error; });
	return socket;
}

interface ClientSink {
	isOpen(): boolean;
	isOverloaded(): boolean;
	sendEvent(target: Subscription, event: string, payload?: Json | string): void;
	sendError(message: string, status: number): void;
	ping(): boolean;
	close(code: number, reason: string): void;
}

function wsSink(client: WebSocket): ClientSink {
	return {
		isOpen: () => client.readyState === WebSocket.OPEN,
		isOverloaded: () => client.bufferedAmount > MAX_BUFFERED_BYTES,
		sendEvent: (target, event, payload) => {
			client.send(JSON.stringify({ stream: target.identity, event, ...(payload === undefined ? {} : { payload: typeof payload === 'string' ? payload : JSON.stringify(payload) }) }));
		},
		sendError: (message, status) => {
			client.send(JSON.stringify({ error: message, status }));
		},
		ping: () => {
			client.ping();
			return false;
		},
		close: (code, reason) => {
			if (client.readyState === WebSocket.OPEN) {
				client.close(code, reason);
				const forceClose = setTimeout(() => client.terminate(), 1000);
				forceClose.unref();
			} else client.terminate();
		},
	};
}

function sseSink(reply: FastifyReply): ClientSink {
	return {
		isOpen: () => !reply.raw.destroyed && !reply.raw.writableEnded,
		isOverloaded: () => reply.raw.writableLength > MAX_BUFFERED_BYTES,
		sendEvent: (_target, event, payload) => {
			const data = payload === undefined ? '' : typeof payload === 'string' ? payload : JSON.stringify(payload);
			reply.raw.write(`event: ${event}\ndata: ${data}\n\n`);
		},
		sendError: () => undefined,
		ping: () => {
			if (reply.raw.destroyed || reply.raw.writableEnded) return false;
			reply.raw.write(':thump\n\n');
			return true;
		},
		close: () => {
			if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.end();
			else reply.raw.destroy();
		},
	};
}

class StreamingSession {
	private readonly subscriptions = new Map<string, Subscription>();
	private readonly desiredSubscriptions = new Map<string, Subscription>();
	private readonly channels = new Map<string, NativeChannel>();
	private readonly channelsById = new Map<string, NativeChannel>();
	private readonly delivered = new Map<string, Delivery>();
	private readonly nativeNoteIds = new Map<string, Set<string>>();
	private filterCache?: { revision: unknown; filters: Array<{ key: string; value: unknown }> };
	private channelSequence = 0;
	private queue: Promise<void> = Promise.resolve();
	private pendingEvents = 0;
	private ended = false;
	private alive = true;
	private validating = false;
	private readonly heartbeat: NodeJS.Timeout;
	private readonly controller = new AbortController();

	private filterRevision: unknown;
	private readonly localEmojis: LocalEmojiCache;
	constructor(
		private readonly sink: ClientSink,
		private readonly upstream: WebSocket,
		private readonly deps: StreamingDependencies,
		private readonly token: string,
		private readonly grant: UserGrant,
		filterRevision: unknown,
		private readonly onClosed: () => void,
	) {
		this.filterRevision = filterRevision;
		this.localEmojis = deps.localEmojis ?? new LocalEmojiCache(deps.native, deps.publicUrl);
		upstream.on('message', (data, binary) => {
			if (!binary) this.enqueue(() => this.nativeFrame(data.toString()));
		});
		upstream.on('error', () => this.close(1011, 'The native streaming connection failed'));
		upstream.on('close', () => this.close(1012, 'The native streaming connection closed'));
		this.heartbeat = setInterval(() => {
			if (this.validating || this.ended) return;
			if (!this.alive) { this.close(); return; }
			this.validating = true;
			void (async () => {
				if (await this.currentGrant() == null) return;
				if (this.ended || !this.sink.isOpen()) return;
				this.enqueue(() => Promise.resolve());
				this.alive = this.sink.ping();
				if (this.upstream.readyState === WebSocket.OPEN) this.upstream.ping();
				await this.native('ping');
			})().catch(error => {
				if (error instanceof NativeError && (error.status === 401 || error.status === 403)) this.close(1008, 'The native authorization is unavailable');
			}).finally(() => { this.validating = false; });
		}, deps.heartbeatMs ?? HEARTBEAT_MS);
		this.heartbeat.unref();
	}

	get userId(): string { return this.grant.userId; }

	deliverLocalDirectMessage(note: Json): void {
		if (this.ended || !isDirectMessageNote(note)) return;
		this.enqueue(async () => {
			const keys = [...this.subscriptions.values()]
				.filter(target => target.stream === 'direct' || (target.stream === 'user' && allowsScope(this.grant.scopes, 'read:statuses')))
				.map(target => target.key);
			if (keys.length > 0) await this.deliverNote(note, keys, 'update');
		});
	}

	attachWebSocket(client: WebSocket): void {
		client.on('error', () => this.close());
		client.on('close', () => this.close());
		client.on('pong', () => { this.alive = true; });
		client.on('message', (data, binary) => {
			if (binary) { this.enqueue(() => this.sendError(new StreamError(400, 'Only JSON text messages are supported'))); return; }
			try {
				const input: unknown = JSON.parse(data.toString());
				if (!object(input) || !['subscribe', 'unsubscribe'].includes(input.type)) throw new StreamError(400, 'Invalid subscription request');
				const target = subscription(input);
				if (input.type === 'unsubscribe') {
					this.desiredSubscriptions.delete(target.key);
					this.enqueue(() => this.unsubscribe(target));
				} else this.requestSubscription(target);
			} catch (error) { this.enqueue(() => this.sendError(error)); }
		});
	}

	requestSubscription(target: Subscription): void {
		const existing = this.subscriptions.get(target.key);
		if (existing && this.desiredSubscriptions.get(target.key) === existing) return;
		this.desiredSubscriptions.set(target.key, target);
		this.enqueue(() => this.subscribe(target));
	}

	private async subscribe(target: Subscription): Promise<void> {
		if (this.desiredSubscriptions.get(target.key) !== target) return;
		try {
			const grant = await this.currentGrant();
			if (!grant) return;
			authorizeSubscription(grant, target);
			if (this.subscriptions.has(target.key)) return;
			if (this.subscriptions.size >= MAX_SUBSCRIPTIONS) throw new StreamError(400, 'Too many stream subscriptions');
			if (target.list) {
				try {
					await this.native('users/lists/show', { listId: target.list });
				} catch (error) {
					if (error instanceof NativeError && (error.status === 400 || error.status === 404)) throw new StreamError(404, 'Record not found');
					throw error;
				}
			}
			if (this.ended || this.desiredSubscriptions.get(target.key) !== target) return;
			this.subscriptions.set(target.key, target);
			if (target.stream === 'user') {
				if (allowsScope(grant.scopes, 'read:statuses')) {
					this.connect(target, 'homeTimeline');
					this.connect(target, 'main');
				} else if (allowsScope(grant.scopes, 'read:notifications')) {
					this.connect(target, 'main');
				}
			} else if (target.stream === 'direct') this.connect(target, 'main');
			else if (target.stream === 'user:notification') this.connect(target, 'main');
			else if (target.stream.startsWith('hashtag')) this.connect(target, 'hashtag', { q: [[target.tag]] });
			else if (target.list) this.connect(target, 'userList', { listId: target.list, withRenotes: true });
			else this.connect(target, target.stream.startsWith('public:local') ? 'localTimeline' : 'globalTimeline', { withRenotes: true, withFiles: false });
		} catch (error) {
			if (this.desiredSubscriptions.get(target.key) === target) this.desiredSubscriptions.delete(target.key);
			throw error;
		}
	}

	close(code = 1001, reason = 'The streaming connection closed'): void {
		if (this.ended) return;
		this.ended = true;
		clearInterval(this.heartbeat);
		this.controller.abort();
		this.subscriptions.clear();
		this.desiredSubscriptions.clear();
		this.delivered.clear();
		this.nativeNoteIds.clear();
		this.channels.clear();
		this.channelsById.clear();
		this.upstream.terminate();
		this.sink.close(code, reason);
		this.onClosed();
	}

	private async currentGrant(): Promise<UserGrant | null> {
		if (this.ended) return null;
		try {
			const grant = await authorizedGrant(this.deps.store, this.token);
			if (this.ended) return null;
			if (grant.userId !== this.grant.userId || grant.nativeToken !== this.grant.nativeToken) throw new StreamError(401, 'The access token is invalid');
			return grant;
		} catch {
			this.close(1008, 'The access token is invalid');
			return null;
		}
	}

	private async native<T>(endpoint: string, body: Json = {}): Promise<T> {
		return await this.deps.native.call<T>(endpoint, body, this.grant.nativeToken, { signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(10_000)]) });
	}

	private connect(target: Subscription, name: string, params: Json = {}): void {
		const descriptor = JSON.stringify([name, params]);
		const existing = this.channels.get(descriptor);
		if (existing) { existing.targets.add(target.key); return; }
		const channel = { id: `mc_${++this.channelSequence}`, descriptor, targets: new Set([target.key]) };
		this.channels.set(descriptor, channel);
		this.channelsById.set(channel.id, channel);
		this.nativeSend({ type: 'connect', body: { id: channel.id, channel: name, params, pong: true } });
	}

	private async unsubscribe(target: Subscription): Promise<void> {
		if (!await this.currentGrant()) return;
		if (!this.subscriptions.delete(target.key)) return;
		for (const channel of this.channels.values()) {
			channel.targets.delete(target.key);
			if (channel.targets.size > 0) continue;
			this.channels.delete(channel.descriptor);
			this.channelsById.delete(channel.id);
			this.nativeSend({ type: 'disconnect', body: { id: channel.id } });
		}
		for (const [noteId, delivery] of this.delivered) {
			delivery.targets.delete(target.key);
			if (delivery.targets.size === 0) this.forget(noteId);
		}
	}

	private nativeSend(message: Json): void {
		if (this.ended || this.upstream.readyState !== WebSocket.OPEN) return;
		if (this.upstream.bufferedAmount > MAX_BUFFERED_BYTES) { this.close(1013, 'The streaming client is too slow'); return; }
		this.upstream.send(JSON.stringify(message));
	}

	private enqueue(action: () => Promise<void>): void {
		if (this.ended) return;
		if (++this.pendingEvents > MAX_PENDING_EVENTS) { this.close(1013, 'Too many pending streaming events'); return; }
		this.queue = this.queue.then(async () => {
			if (this.ended) return;
			await this.checkFilters();
			if (!this.ended) await action();
		}).catch(async error => {
			if (error instanceof NativeError && [401, 403].includes(error.status)) this.close(1008, 'The native authorization is unavailable');
			else if (error instanceof StreamError) await this.sendError(error);
		}).finally(() => { this.pendingEvents--; });
	}

	private async sendError(error: unknown): Promise<void> {
		if (!await this.currentGrant() || !this.sink.isOpen()) return;
		const failure = error instanceof StreamError ? error : new StreamError(400, 'Invalid subscription request');
		this.sink.sendError(failure.message, failure.status);
	}

	private async checkFilters(): Promise<void> {
		const revision = await this.deps.store.get('filter-revision', this.grant.userId, 'current');
		if (revision === this.filterRevision) return;
		this.filterRevision = revision;
		for (const target of this.subscriptions.values()) {
			if (target.stream === 'user') await this.send(target, 'filters_changed');
		}
	}

	private async filters(): Promise<Array<{ key: string; value: unknown }>> {
		const revision = this.filterRevision;
		if (!this.filterCache || this.filterCache.revision !== revision) {
			this.filterCache = { revision, filters: await this.deps.store.list('filter', this.grant.userId) };
		}
		return this.filterCache.filters;
	}

	private async statusStore(status: Json): Promise<StatusStore> {
		const [entries, filters] = await Promise.all([
			this.deps.store.getMany(statusStoreKeys([status], this.grant.userId).keys),
			this.filters(),
		]);
		return preloadedStatusStore(this.deps.store, entries, filters);
	}

	private async send(target: Subscription, event: string, payload?: Json | string): Promise<boolean> {
		const grant = await this.currentGrant();
		return grant != null && this.emit(grant, target, event, payload);
	}

	private emit(grant: UserGrant, target: Subscription, event: string, payload?: Json | string): boolean {
		if (this.ended || this.desiredSubscriptions.get(target.key) !== target || this.subscriptions.get(target.key) !== target || !this.sink.isOpen()) return false;
		const required = event === 'notification' ? 'read:notifications' : target.stream === 'list' ? 'read:lists' : 'read:statuses';
		if (event !== 'filters_changed' && !allowsScope(grant.scopes, required)) return false;
		if (this.sink.isOverloaded()) { this.close(1013, 'The streaming client is too slow'); return false; }
		this.sink.sendEvent(target, event, payload);
		return true;
	}

	private async nativeFrame(data: string): Promise<void> {
		let frame: unknown;
		try { frame = JSON.parse(data); } catch { return; }
		if (!object(frame) || !object(frame.body)) return;
		if (frame.type === 'noteUpdated' && identifier(frame.body.id)) {
			if (frame.body.type === 'updated' || frame.body.type === 'deleted') await this.noteChanged(frame.body.id);
			return;
		}
		if (frame.type !== 'channel' || typeof frame.body.id !== 'string') return;
		const channel = this.channelsById.get(frame.body.id);
		if (!channel || !object(frame.body.body)) return;
		if (frame.body.type === 'notification') await this.notification(channel, frame.body.body);
		else if (['note', 'mention', 'reply', 'renote'].includes(frame.body.type) && identifier(frame.body.body.id)) {
			const candidate = frame.body.body;
			const isMainNoteEvent = frame.body.type !== 'note';
			if (isMainNoteEvent && typeof candidate.visibility === 'string' && candidate.visibility !== 'specified') return;
			const keys = (isMainNoteEvent
				? [...channel.targets].filter(key => {
					const target = this.subscriptions.get(key);
					return target?.stream === 'direct' || (target?.stream === 'user' && allowsScope(this.grant.scopes, 'read:statuses'));
				})
				: [...channel.targets]
			).filter(key => {
				const target = this.subscriptions.get(key);
				if (!target) return false;
				if (typeof candidate.visibility !== 'string') return true;
				if (target.stream === 'direct' && !Array.isArray(candidate.visibleUserIds)) return candidate.visibility === 'specified';
				return this.matches(target, candidate);
			});
			if (!keys.length) return;
			const note = await this.visibleNote(candidate.id);
			if (!note) return;
			if (isMainNoteEvent && !isDirectMessageNote(note)) return;
			await this.deliverNote(note, keys, 'update');
		}
	}

	private async visibleNote(noteId: string): Promise<Json | null> {
		try {
			const note = await this.native<Json>('notes/show', { noteId });
			return object(note) && note.id === noteId && this.deps.entities.status(note, { viewerId: this.grant.userId }) != null ? note : null;
		} catch (error) {
			if (error instanceof NativeError && (error.status === 404 || error.code === 'NO_SUCH_NOTE')) return null;
			throw error;
		}
	}

	private matches(target: Subscription, note: Json): boolean {
		if (target.stream === 'user:notification') return false;
		const direct = isDirectMessageNote(note);
		if (target.stream === 'direct') return direct;
		if (target.stream === 'user') return true;
		if (direct) return false;
		if (target.stream.startsWith('public') || target.stream.startsWith('hashtag')) {
			if (note.visibility !== 'public' || note.channelId != null) return false;
		}
		if (target.stream.includes(':local') && note.user?.host != null) return false;
		if (target.stream.includes(':remote') && note.user?.host == null) return false;
		if (target.media && !note.files?.length) return false;
		if (target.tag && (!Array.isArray(note.tags) || !note.tags.some((tag: unknown) => typeof tag === 'string' && tag.normalize('NFKC').toLowerCase() === target.tag))) return false;
		return true;
	}

	private async fetchUsers(ids: string[]): Promise<Map<string, Json>> {
		const usersMap = new Map<string, Json>();
		const unique = [...new Set(ids.filter(id => typeof id === 'string' && id !== ''))];
		for (let offset = 0; offset < unique.length; offset += 100) {
			try {
				const users = await this.native<Json[]>('users/show', { userIds: unique.slice(offset, offset + 100) });
				if (Array.isArray(users)) for (const user of users) if (user && typeof user.id === 'string') usersMap.set(user.id, user);
			} catch (error) {
				if (!(error instanceof NativeError && (error.status === 404 || error.code === 'NO_SUCH_USER'))) throw error;
			}
		}
		return usersMap;
	}

	private async convertStatus(note: Json, prefetchedUsers?: Map<string, Json>): Promise<Json | null> {
		const { authors, mentions } = collectNoteUserIds([note]);
		const ids = [...new Set([...authors, ...mentions])];
		const missing = prefetchedUsers ? ids.filter(id => !prefetchedUsers.has(id)) : ids;
		const users = prefetchedUsers ? new Map(prefetchedUsers) : new Map<string, Json>();
		if (missing.length) {
			for (const [uid, user] of await this.fetchUsers(missing)) users.set(uid, user);
		}
		const localEmojis = await this.localEmojis.forNotes([note], users.values(), { signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(10_000)]) });
		return this.deps.entities.status(note, { viewerId: this.grant.userId, mentionUsers: users, users, localEmojis });
	}

	private async deliverNote(note: Json, keys: string[], event: 'update' | 'status.update'): Promise<void> {
		const status = await this.convertStatus(note);
		if (!status) return;
		const direct = isDirectMessageNote(note);
		let store: StatusStore | undefined;
		let hydrated: Json | undefined;
		let cachedConversation: Json | null | undefined;
		const conversations: Array<[Subscription, Json]> = [];
		const updates: Array<[Subscription, Json]> = [];
		for (const key of keys) {
			const target = this.subscriptions.get(key);
			if (!target || !this.matches(target, note)) continue;
			if (event === 'update' && this.delivered.get(note.id)?.targets.has(key)) continue;
			const asConversation = target.stream === 'direct' || (target.stream === 'user' && direct);
			if (asConversation) {
				if (!allowsScope(this.grant.scopes, 'read:statuses')) continue;
				if (cachedConversation === undefined) cachedConversation = await this.conversation(note, status);
				if (cachedConversation) conversations.push([target, cachedConversation]);
			} else if (!direct) {
				const context = target.stream.startsWith('public') || target.stream.startsWith('hashtag') ? 'public' : 'home';
				store ??= await this.statusStore(status);
				hydrated ??= await this.hydratedStatus(status, store);
				updates.push([target, await applyFilters(store, this.grant.userId, hydrated, context)]);
			}
		}
		if (conversations.length === 0 && updates.length === 0) return;
		const grant = await this.currentGrant();
		if (!grant) return;
		for (const [target, payload] of conversations) {
			if (this.emit(grant, target, 'conversation', payload)) this.remember(note, target, payload);
		}
		for (const [target, payload] of updates) {
			if (this.emit(grant, target, event, payload)) this.remember(note, target);
		}
	}

	private async notification(channel: NativeChannel, source: Json): Promise<void> {
		if (!allowsScope(this.grant.scopes, 'read:notifications')) return;
		let note: Json | null = null;
		if (object(source.note)) {
			if (!identifier(source.note.id)) return;
			note = await this.visibleNote(source.note.id);
			if (!note) return;
		}
		const targetNote = note ? notificationNote({ ...source, note }) : null;
		if (targetNote && targetNote !== note && this.deps.entities.status(targetNote, { viewerId: this.grant.userId }) == null) return;
		const ids = new Set<string>();
		if (object(source.user) && typeof source.user.id === 'string' && source.user.id) ids.add(source.user.id);
		if (targetNote) {
			const noteUsers = collectNoteUserIds([targetNote]);
			for (const uid of [...noteUsers.authors, ...noteUsers.mentions]) ids.add(uid);
		}
		const users = await this.fetchUsers([...ids]);
		const rawActor = object(source.user) ? source.user : targetNote?.user;
		const actor = rawActor && typeof rawActor.id === 'string' ? mergeUser(rawActor, users.get(rawActor.id)) : rawActor;
		const localEmojis = await this.localEmojis.forNotes(targetNote ? [targetNote] : [], actor ? [actor] : undefined, { signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(10_000)]) });
		const converted = this.deps.entities.notification({ ...source, ...(note ? { note } : {}) }, { viewerId: this.grant.userId, users, mentionUsers: users, localEmojis });
		if (!converted) return;
		if (targetNote) {
			const status = await this.convertStatus(targetNote, users);
			if (!status) return;
			const store = await this.statusStore(status);
			converted.status = await applyFilters(store, this.grant.userId, await this.hydratedStatus(status, store), 'notifications');
		}
		const grant = await this.currentGrant();
		if (!grant) return;
		for (const key of channel.targets) {
			const target = this.subscriptions.get(key);
			if (target && ['user', 'user:notification'].includes(target.stream)) this.emit(grant, target, 'notification', converted);
		}
	}

	private remember(note: Json, target: Subscription, conversation?: Json): void {
		let delivery = this.delivered.get(note.id);
		if (!delivery) {
			delivery = { targets: new Set(), nestedIds: new Set() };
		} else {
			this.delivered.delete(note.id);
		}
		this.delivered.set(note.id, delivery);
		delivery.targets.add(target.key);
		if (conversation) delivery.conversation = conversation;
		const ids = new Set<string>();
		let current: unknown = note;
		for (let depth = 0; depth < 3 && object(current) && identifier(current.id); depth++) {
			ids.add(current.id);
			current = current.renote;
		}
		for (const id of delivery.nestedIds) {
			if (!ids.has(id)) this.releaseNoteReference(id, note.id);
		}
		delivery.nestedIds = ids;
		const pendingSubIds: string[] = [];
		for (const id of ids) {
			const targets = this.nativeNoteIds.get(id);
			if (targets) targets.add(note.id);
			else pendingSubIds.push(id);
		}
		while (this.delivered.size > 1 && this.nativeNoteIds.size + pendingSubIds.length > MAX_NATIVE_NOTE_SUBSCRIPTIONS) {
			const oldestId = this.delivered.keys().next().value!;
			if (oldestId === note.id) break;
			this.forget(oldestId);
		}
		for (const id of pendingSubIds) {
			this.nativeNoteIds.set(id, new Set([note.id]));
			this.nativeSend({ type: 'subNote', body: { id } });
		}
		while (this.delivered.size > MAX_TRACKED_NOTES) this.forget(this.delivered.keys().next().value!);
	}

	private forget(noteId: string): void {
		const delivery = this.delivered.get(noteId);
		if (!delivery) return;
		this.delivered.delete(noteId);
		for (const id of delivery.nestedIds) this.releaseNoteReference(id, noteId);
	}

	private releaseNoteReference(id: string, noteId: string): void {
		const targets = this.nativeNoteIds.get(id);
		if (!targets) return;
		targets.delete(noteId);
		if (targets.size === 0) {
			this.nativeNoteIds.delete(id);
			this.nativeSend({ type: 'unsubNote', body: { id } });
		}
	}

	private async noteChanged(changedId: string): Promise<void> {
		const affected = [...this.nativeNoteIds.get(changedId) ?? []];
		for (const noteId of affected) {
			const delivery = this.delivered.get(noteId);
			if (!delivery) continue;
			const note = await this.visibleNote(noteId);
			if (!note) {
				for (const key of delivery.targets) {
					const target = this.subscriptions.get(key);
					if (target?.stream === 'direct' || (target?.stream === 'user' && delivery.conversation != null)) await this.refreshConversation(target, delivery, noteId);
					else if (target) await this.send(target, 'delete', noteId);
				}
				this.forget(noteId);
				continue;
			}
			for (const key of [...delivery.targets]) {
				const target = this.subscriptions.get(key);
				if (!target || this.matches(target, note)) continue;
				if (target.stream === 'direct' || (target.stream === 'user' && delivery.conversation != null)) await this.refreshConversation(target, delivery, noteId);
				else await this.send(target, 'delete', noteId);
				delivery.targets.delete(key);
			}
			if (delivery.targets.size === 0) this.forget(noteId);
			else await this.deliverNote(note, [...delivery.targets], 'status.update');
		}
	}

	private async refreshConversation(target: Subscription, delivery: Delivery, removedId: string): Promise<void> {
		const previous = delivery.conversation;
		if (!previous) return;
		const note = await latestConversationNote(this.deps.store, this.grant.userId, previous.id, this.native.bind(this), removedId);
		if (note) {
			const status = await this.convertStatus(note);
			const conversation = status ? await this.conversation(note, status) : null;
			if (conversation && await this.send(target, 'conversation', conversation)) this.remember(note, target, conversation);
		} else if (!(await conversationState(this.deps.store, this.grant.userId, previous.id, { id: removedId })).hidden) {
			await this.send(target, 'conversation', { ...previous, last_status: null, unread: false });
		}
	}

	private async conversation(note: Json, status: Json): Promise<Json | null> {
		const conversation = await conversationFromNote(this.deps.store, this.grant.userId, note, this.native.bind(this), this.deps.entities, { status: await decorateStatus(this.deps.store, status, this.grant.userId), localEmojiCache: this.localEmojis });
		if (conversation?.last_status) {
			const store = await this.statusStore(conversation.last_status);
			const hydrated = await this.hydratedStatus(conversation.last_status, store);
			conversation.last_status = await applyFilters(store, this.grant.userId, hydrated, 'home');
		}
		return conversation;
	}

	private async hydratedStatus(status: Json, store: StatusStore): Promise<Json> {
		const grant = this.grant;
		const reads = new Map<string, Promise<Json>>();
		return await hydrateStatus(store, await decorateStatus(store, status, grant.userId), grant.userId, toNativePermissions(grant.scopes).includes('read:account'), (endpoint, body) => {
			const key = JSON.stringify([endpoint, body]);
			let response = reads.get(key);
			if (!response) { response = this.native<Json>(endpoint, body); reads.set(key, response); }
			return response;
		});
	}
}

export interface StreamingController {
	close(): Promise<void>;
	registerHttp(app: FastifyInstance): void;
	notifyDirectMessage(userId: string, note: Json): void;
}

export function attachStreaming(server: Server, deps: StreamingDependencies): StreamingController {
	const selectedProtocols = new WeakMap<IncomingMessage, string>();
	const wss = new WebSocketServer({
		noServer: true,
		maxPayload: 64 * 1024,
		perMessageDeflate: false,
		handleProtocols: (protocols, request) => {
			const selected = selectedProtocols.get(request);
			return selected && protocols.has(selected) ? selected : false;
		},
	});
	const sessions = new Set<StreamingSession>();
	const pending = new Map<Duplex, AbortController>();
	const pendingHttp = new Set<AbortController>();
	let closed = false;

	async function prepareSession(token: string, initial: Subscription | null, signal: AbortSignal): Promise<{ upstream: WebSocket; grant: UserGrant; filterRevision: unknown }> {
		const grant = await authorizedGrant(deps.store, token);
		if (initial) authorizeSubscription(grant, initial);
		const context = { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) };
		const user = await deps.native.call<Json>('i', {}, grant.nativeToken, context);
		if (user.id !== grant.userId || user.isSuspended === true || user.isDeleted === true) throw new StreamError(401, 'The access token is invalid');
		if (initial?.list) {
			try {
				await deps.native.call('users/lists/show', { listId: initial.list }, grant.nativeToken, context);
			} catch (error) {
				if (error instanceof NativeError && (error.status === 400 || error.status === 404)) throw new StreamError(404, 'Record not found');
				throw error;
			}
		}
		const upstream = await openNative(deps.native, grant.nativeToken, signal);
		try {
			if (closed || signal.aborted) { upstream.terminate(); throw new StreamError(503, 'The streaming connection was cancelled'); }
			if (upstream.readyState !== WebSocket.OPEN) throw new StreamError(502, 'The native streaming connection closed');
			const filterRevision = await deps.store.get('filter-revision', grant.userId, 'current');
			const current = await authorizedGrant(deps.store, token);
			if (current.userId !== grant.userId || current.nativeToken !== grant.nativeToken) throw new StreamError(401, 'The access token is invalid');
			if (initial) authorizeSubscription(current, initial);
			if (closed || signal.aborted) { upstream.terminate(); throw new StreamError(503, 'The streaming connection was cancelled'); }
			if (upstream.readyState !== WebSocket.OPEN) throw new StreamError(502, 'The native streaming connection closed');
			return { upstream, grant: current, filterRevision };
		} catch (error) {
			upstream.terminate();
			throw error;
		}
	}

	const upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
		let url: URL;
		try { url = new URL(request.url ?? '/', deps.publicUrl); } catch { return; }
		if (url.pathname !== '/api/v1/streaming' && url.pathname !== '/api/v1/streaming/') return;
		if (closed) { rejectUpgrade(socket, 503, 'The streaming service is shutting down'); return; }
		const controller = new AbortController();
		pending.set(socket, controller);
		const disconnect = () => controller.abort();
		socket.once('close', disconnect);
		void (async () => {
			let upstream: WebSocket | undefined;
			let adopted = false;
			try {
				const { token, protocol } = credential(request, url);
				if (['stream', 'tag', 'list'].some(name => url.searchParams.getAll(name).length > 1)) throw new StreamError(400, 'A subscription parameter was repeated');
				const initial = url.searchParams.has('stream') ? subscription(Object.fromEntries(url.searchParams)) : null;
				const ready = await prepareSession(token, initial, controller.signal);
				upstream = ready.upstream;
				if (closed || socket.destroyed || controller.signal.aborted) { upstream.terminate(); return; }
				if (protocol) selectedProtocols.set(request, protocol);
				wss.handleUpgrade(request, socket, head, client => {
					adopted = true;
					const session = new StreamingSession(wsSink(client), upstream!, deps, token, ready.grant, ready.filterRevision, () => sessions.delete(session));
					session.attachWebSocket(client);
					sessions.add(session);
					if (initial) session.requestSubscription(initial);
				});
			} catch (error) {
				upstream?.terminate();
				if (error instanceof StreamError) rejectUpgrade(socket, error.status, error.message);
				else if (error instanceof NativeError && [401, 403, 404].includes(error.status)) rejectUpgrade(socket, error.status, 'Native authorization or stream access was denied');
				else rejectUpgrade(socket, 502, 'The native streaming service is unavailable');
			} finally {
				if (!adopted) upstream?.terminate();
				pending.delete(socket);
				socket.off('close', disconnect);
			}
		})();
	};
	server.on('upgrade', upgrade);

	const sseRoutes: Array<[string, (query: Json) => Json]> = [
		['/api/v1/streaming/user', () => ({ stream: 'user' })],
		['/api/v1/streaming/user/notification', () => ({ stream: 'user:notification' })],
		['/api/v1/streaming/public', query => ({ stream: boolean(query.only_media) ? 'public:media' : 'public' })],
		['/api/v1/streaming/public/local', query => ({ stream: boolean(query.only_media) ? 'public:local:media' : 'public:local' })],
		['/api/v1/streaming/public/remote', query => ({ stream: boolean(query.only_media) ? 'public:remote:media' : 'public:remote' })],
		['/api/v1/streaming/hashtag', query => ({ stream: 'hashtag', tag: query.tag })],
		['/api/v1/streaming/hashtag/local', query => ({ stream: 'hashtag:local', tag: query.tag })],
		['/api/v1/streaming/list', query => ({ stream: 'list', list: query.list })],
		['/api/v1/streaming/direct', () => ({ stream: 'direct' })],
	];

	return {
		registerHttp(app: FastifyInstance) {
			for (const [path, build] of sseRoutes) {
				app.get(path, async (request, reply) => {
					if (closed) throw new HttpError(503, 'The streaming service is shutting down');
					const url = new URL(request.url, deps.publicUrl);
					const controller = new AbortController();
					pendingHttp.add(controller);
					const disconnect = () => controller.abort();
					reply.raw.once('close', disconnect);
					let upstream: WebSocket | undefined;
					let adopted = false;
					try {
						const { token } = credential(request.raw, url);
						const initial = subscription(build(request.query as Json));
						const ready = await prepareSession(token, initial, controller.signal);
						upstream = ready.upstream;
						if (closed) {
							upstream.terminate();
							if (!reply.raw.destroyed && !reply.raw.writableEnded) throw new HttpError(503, 'The streaming service is shutting down');
							return;
						}
						if (reply.raw.destroyed || reply.raw.writableEnded || controller.signal.aborted) {
							upstream.terminate();
							return;
						}
						reply.hijack();
						reply.raw.writeHead(200, {
							'Content-Type': 'text/event-stream; charset=utf-8',
							'Cache-Control': 'no-cache, no-store, must-revalidate',
							Connection: 'keep-alive',
							'X-Accel-Buffering': 'no',
							'Access-Control-Allow-Origin': '*',
						});
						reply.raw.write(':thump\n\n');
						const session = new StreamingSession(sseSink(reply), upstream, deps, token, ready.grant, ready.filterRevision, () => sessions.delete(session));
						adopted = true;
						sessions.add(session);
						reply.raw.once('close', () => session.close());
						reply.raw.once('error', () => session.close());
						session.requestSubscription(initial);
					} catch (error) {
						upstream?.terminate();
						if (error instanceof StreamError) throw new HttpError(error.status, error.message);
						if (error instanceof NativeError && [401, 403, 404].includes(error.status)) throw new HttpError(error.status, 'Native authorization or stream access was denied');
						throw error;
					} finally {
						if (!adopted) upstream?.terminate();
						pendingHttp.delete(controller);
						reply.raw.off('close', disconnect);
					}
				});
			}
		},
		notifyDirectMessage(userId: string, note: Json) {
			if (closed) return;
			for (const session of sessions) {
				if (session.userId === userId) session.deliverLocalDirectMessage(note);
			}
		},
		async close() {
			if (closed) return;
			closed = true;
			server.off('upgrade', upgrade);
			for (const [socket, controller] of pending) { controller.abort(); socket.destroy(); }
			for (const controller of pendingHttp) controller.abort();
			for (const session of [...sessions]) session.close();
			for (const client of wss.clients) client.terminate();
			await new Promise<void>(resolve => wss.close(() => resolve()));
		},
	};
}
