/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import * as Redis from 'ioredis';
import * as WebSocket from 'ws';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { RuntimeDiagnosticsService } from '@/core/telemetry/RuntimeDiagnosticsService.js';
import { DI } from '@/di-symbols.js';
import type { MiAccessToken } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import type { MiLocalUser } from '@/models/User.js';
import { UserService } from '@/core/UserService.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { subscribeRedisMessage } from '@/misc/redis-pubsub-bus.js';
import { AuthenticateService, AuthenticationError } from './AuthenticateService.js';
import MainStreamConnection, { ConnectionRequest } from './stream/Connection.js';
import { ChannelEventBus } from './stream/ChannelEventBus.js';
import type * as http from 'node:http';
import type { Duplex } from 'node:stream';
import type { EventEmitter } from 'node:events';

class AuthorizationTimeoutError extends Error {
	constructor() {
		super('Authorization check timed out');
		this.name = 'AuthorizationTimeoutError';
	}
}

export function isNativeStreamingPath(url: string): boolean {
	try { return new URL(url, 'http://localhost').pathname === '/streaming'; } catch { return false; }
}

const rejectUpgrade = (socket: Duplex, lines: string[]) => {
	socket.write(lines.join('\r\n') + '\r\n\r\n');
	socket.destroy();
};

@Injectable()
export class StreamingApiServerService {
	#wss: WebSocket.WebSocketServer;
	#connections = new Map<WebSocket.WebSocket, number>();
	#cleanConnectionsIntervalId: NodeJS.Timeout | null = null;
	#authorizationIntervalId: NodeJS.Timeout | null = null;
	#authorizations = new Map<WebSocket.WebSocket, () => Promise<void>>();
	#authorizationChecks = new Map<string, Promise<[MiLocalUser | null, MiAccessToken | null]>>();
	#server?: http.Server;
	#upgradeListener?: (request: http.IncomingMessage, socket: Duplex, head: Buffer) => void;
	#unsubscribeRedis?: () => void;
	#pendingUpgrades = new Set<Duplex>();
	#pendingInitializations = new Set<Promise<void>>();
	#detaching = false;
	#detachPromise?: Promise<void>;
	#activeUsers = new Map<MiLocalUser['id'], { connections: number; intervalId: NodeJS.Timeout }>();

	constructor(
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		private moduleRef: ModuleRef,
		private authenticateService: AuthenticateService,
		private usersService: UserService,
		@Optional() private runtimeDiagnostics?: RuntimeDiagnosticsService,
	) {}

	@bindThis
	public attach(server: http.Server): void {
		this.#server = server;
		this.#wss = new WebSocket.WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, perMessageDeflate: false });
		const events = new ChannelEventBus();

		const handleUpgrade = async (request: http.IncomingMessage, socket: Duplex, head: Buffer) => {
			if (request.url == null) {
				this.runtimeDiagnostics?.count('ws.upgrade.bad_request');
				return rejectUpgrade(socket, ['HTTP/1.1 400 Bad Request']);
			}
			if (!isNativeStreamingPath(request.url)) return;

			const q = new URL(request.url, `http://${request.headers.host}`).searchParams;
			const token = request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : q.get('i');
			let user: MiLocalUser | null = null;
			let app: MiAccessToken | null = null;

			try {
				[user, app] = await this.authenticateService.authenticate(token);
				if (app !== null && !app.permission.includes('read:account')) {
					throw new AuthenticationError('Your app does not have necessary permissions to use websocket API.');
				}
			} catch (e) {
				this.runtimeDiagnostics?.count(e instanceof AuthenticationError ? 'ws.upgrade.unauthorized' : 'ws.upgrade.auth_error');
				return rejectUpgrade(socket, e instanceof AuthenticationError
					? ['HTTP/1.1 401 Unauthorized', 'WWW-Authenticate: Bearer realm="Misskey", error="invalid_token", error_description="Failed to authenticate"']
					: ['HTTP/1.1 500 Internal Server Error']);
			}

			if (user?.isSuspended || user?.isDeleted || user?.approved === false) {
				this.runtimeDiagnostics?.count('ws.upgrade.forbidden');
				return rejectUpgrade(socket, ['HTTP/1.1 403 Forbidden']);
			}

			const ev = events.createSubscriber();
			let connection: WebSocket.WebSocket | undefined;
			let invalidated = false;
			const invalidate = () => {
				if (invalidated) return;
				invalidated = true;
				ev.removeAllListeners();
				if (connection) connection.close(1008);
				else socket.destroy();
			};
			if (user) {
				ev.on(`authorization:${user.id}`, (event: GlobalEvents['internal']['payload']) => {
					if ((event.type === 'accessTokenRevoked' && app != null && event.body.id === app.id)
						|| (event.type === 'userTokenRegenerated' && app == null)
						|| (event.type === 'userChangeSuspendedState' && event.body.id === user.id && event.body.isSuspended)
						|| (event.type === 'userChangeDeletedState' && event.body.id === user.id && event.body.isDeleted)) {
						invalidate();
					}
				});
			}

			let authFailureCount = 0;
			const authorize = async (reusePending = true) => {
				if (!user || !token || invalidated || this.#detaching) return;
				try {
					const [currentUser, currentApp] = await this.authenticateFresh(token, reusePending);
					authFailureCount = 0;
					if (currentUser?.id !== user.id || currentUser.isSuspended || currentUser.isDeleted || currentUser.approved === false
						|| (currentApp?.id ?? null) !== (app?.id ?? null)
						|| (app != null && app.permission.some(p => !currentApp?.permission.includes(p)))) {
						invalidate();
					}
				} catch (err) {
					if (err instanceof AuthenticationError || !reusePending || ++authFailureCount >= 3) invalidate();
				}
			};

			const contextId = ContextIdFactory.create();
			this.moduleRef.registerRequestByContextId<ConnectionRequest>({ user, token: app, credential: token }, contextId);
			let stream: MainStreamConnection | undefined;
			let adopted = false;
			try {
				stream = await this.moduleRef.create(MainStreamConnection, contextId);
				stream.bindSubscriber?.(ev);
				await stream.init();
				await authorize(false);
				if (invalidated || this.#detaching || socket.destroyed) {
					this.runtimeDiagnostics?.count(invalidated ? 'ws.upgrade.revalidation_failed' : 'ws.upgrade.aborted');
					return;
				}
				this.#wss.handleUpgrade(request, socket, head, ws => {
					connection = ws;
					adopted = true;
					this.runtimeDiagnostics?.count('ws.upgrade.connected');
					if (user) this.#authorizations.set(ws, authorize);
					this.#wss.emit('connection', ws, request, { stream, user, app, ev });
				});
				if (!adopted) this.runtimeDiagnostics?.count('ws.upgrade.rejected');
			} finally {
				if (!adopted) {
					ev.removeAllListeners();
					stream?.dispose();
				}
			}
		};

		this.#upgradeListener = (request, socket, head) => {
			if (request.url != null && !isNativeStreamingPath(request.url)) return;
			if (this.#detaching) { socket.destroy(); return; }
			this.runtimeDiagnostics?.count('ws.upgrade.attempt');
			this.#pendingUpgrades.add(socket);
			const initialization = handleUpgrade(request, socket, head).catch(() => {
				this.runtimeDiagnostics?.count('ws.upgrade.init_error');
				socket.destroy();
			}).finally(() => {
				this.#pendingUpgrades.delete(socket);
				this.#pendingInitializations.delete(initialization);
			});
			this.#pendingInitializations.add(initialization);
		};
		server.on('upgrade', this.#upgradeListener);

		this.#unsubscribeRedis = subscribeRedisMessage(this.redisForSub, parsed => {
			if (parsed.channel === 'internal') {
				const event = parsed.message as GlobalEvents['internal']['payload'];
				if (event.type === 'accessTokenRevoked') {
					events.emit(`authorization:${event.body.userId}`, event);
				} else if (event.type === 'userTokenRegenerated' || event.type === 'userChangeSuspendedState' || event.type === 'userChangeDeletedState') {
					events.emit(`authorization:${event.body.id}`, event);
				} else if (event.type === 'chatRoomMemberLeft') {
					events.emit(`chatRoomMembership:${event.body.roomId}:${event.body.userId}`, event);
				} else if (event.type === 'blockingCreated' || event.type === 'blockingDeleted') {
					events.emit(`blocking:${event.body.blockeeId}`, event);
				} else if (event.type === 'unfollow') {
					events.emit(`relationship:${event.body.followerId}`, event);
				}
			}
			events.emit(parsed.channel, parsed.message);
		});

		this.#wss.on('connection', async (connection: WebSocket.WebSocket, _request: http.IncomingMessage, ctx: {
			stream: MainStreamConnection;
			user: MiLocalUser | null;
			app: MiAccessToken | null;
			ev: EventEmitter;
		}) => {
			const { stream, user, ev } = ctx;
			this.#connections.set(connection, Date.now());
			if (user) this.onUserConnected(user);
			connection.once('close', code => {
				const reason = this.#detaching ? 'shutdown'
					: code === 1000 || code === 1001 ? 'normal'
					: code === 1008 ? 'policy'
					: code === 1006 ? 'abnormal'
					: 'other';
				this.runtimeDiagnostics?.count(`ws.close.${reason}`);
				ev.removeAllListeners();
				stream.dispose();
				this.#connections.delete(connection);
				this.#authorizations.delete(connection);
				if (user) this.onUserDisconnected(user);
			});
			connection.on('pong', () => { this.#connections.set(connection, Date.now()); });
			connection.on('message', () => {
				if (this.#connections.has(connection)) {
					this.#connections.set(connection, Date.now());
				}
			});
			try {
				await stream.listen(ev, connection);
			} catch {
				this.runtimeDiagnostics?.count('ws.terminate.listen_error');
				connection.terminate();
			}
		});

		this.#cleanConnectionsIntervalId = setInterval(() => {
			const now = Date.now();
			for (const [connection, lastActive] of this.#connections.entries()) {
				if (now - lastActive > 120_000) {
					this.runtimeDiagnostics?.count('ws.terminate.heartbeat_timeout');
					connection.terminate();
					this.#connections.delete(connection);
				} else {
					connection.ping();
				}
			}
		}, 60_000);
		this.#authorizationIntervalId = setInterval(() => {
			for (const authorize of this.#authorizations.values()) void authorize();
		}, 10_000);
	}

	private authenticateFresh(token: string, reusePending: boolean): Promise<[MiLocalUser | null, MiAccessToken | null]> {
		const pending = reusePending ? this.#authorizationChecks.get(token) : undefined;
		if (pending) return pending;
		let timeout: NodeJS.Timeout;
		const check = Promise.race([
			this.authenticateService.authenticate(token, { fresh: true, updateLastUsedAt: false }),
			new Promise<never>((_, reject) => {
				timeout = setTimeout(() => reject(new AuthorizationTimeoutError()), 10_000);
				timeout.unref();
			}),
		]).finally(() => {
			clearTimeout(timeout);
			if (this.#authorizationChecks.get(token) === check) this.#authorizationChecks.delete(token);
		});
		if (reusePending) this.#authorizationChecks.set(token, check);
		return check;
	}

	@bindThis
	private onUserConnected(user: MiLocalUser): void {
		const activeUser = this.#activeUsers.get(user.id);
		if (activeUser) { activeUser.connections++; return; }
		this.usersService.updateLastActiveDate(user);
		this.#activeUsers.set(user.id, {
			connections: 1,
			intervalId: setInterval(() => { this.usersService.updateLastActiveDate(user); }, 300_000),
		});
	}

	@bindThis
	private onUserDisconnected(user: MiLocalUser): void {
		const activeUser = this.#activeUsers.get(user.id);
		if (activeUser && --activeUser.connections <= 0) {
			clearInterval(activeUser.intervalId);
			this.#activeUsers.delete(user.id);
		}
	}

	@bindThis
	public detach(): Promise<void> {
		if (this.#detachPromise) return this.#detachPromise;
		this.#detaching = true;
		if (this.#upgradeListener) this.#server?.off('upgrade', this.#upgradeListener);
		this.#unsubscribeRedis?.();
		this.#unsubscribeRedis = undefined;
		for (const id of [this.#cleanConnectionsIntervalId, this.#authorizationIntervalId]) if (id) clearInterval(id);
		this.#cleanConnectionsIntervalId = this.#authorizationIntervalId = null;
		for (const socket of this.#pendingUpgrades) socket.destroy();
		const close = new Promise<void>(resolve => {
			const timeout = setTimeout(() => { for (const c of this.#wss.clients) c.terminate(); }, 1_000);
			this.#wss.close(() => { clearTimeout(timeout); resolve(); });
			for (const c of this.#wss.clients) c.close(1001, 'Server shutting down');
		});
		this.#detachPromise = Promise.all([close, Promise.allSettled(this.#pendingInitializations)]).then(() => undefined);
		return this.#detachPromise;
	}
}
