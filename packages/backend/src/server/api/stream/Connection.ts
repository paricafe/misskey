/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as WebSocket from 'ws';
import promiseLimit from 'promise-limit';
import { ContextIdFactory, ModuleRef, REQUEST } from '@nestjs/core';
import { Inject, Injectable, Optional, Scope } from '@nestjs/common';
import { RuntimeDiagnosticsService } from '@/core/telemetry/RuntimeDiagnosticsService.js';
import { DI } from '@/di-symbols.js';
import { canTokenReadDirectMessages, isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import { isJsonObject, type JsonObject, type JsonValue } from '@/misc/json-value.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { ChannelMutingService } from '@/core/ChannelMutingService.js';
import { ChannelFollowingService } from '@/core/ChannelFollowingService.js';
import type { GlobalEvents, StreamEventEmitter } from '@/core/GlobalEventService.js';
import type { MiFollowing, MiMeta, MiNote, MiUserProfile } from '@/models/_.js';
import { CacheService } from '@/core/CacheService.js';
import { bindThis } from '@/decorators.js';
import { NotificationService } from '@/core/NotificationService.js';
import { RoleService } from '@/core/RoleService.js';
import { AuthenticateService } from '@/server/api/AuthenticateService.js';
import type { MiAccessToken } from '@/models/user-models.js';
import type { MiUser } from '@/models/User.js';
import { STREAM_CHANNEL_MAP } from '@/server/api/stream/channels/feature-channels.js';
import type Channel from './channel.js';
import type { ChannelConstructor, ChannelRequest } from './channel.js';
import type { EventEmitter } from 'events';

const MAX_CHANNELS_PER_CONNECTION = 32;
const MAX_SUBSCRIBING_NOTES_PER_CONNECTION = 1536;
const MAX_BUFFERED_AMOUNT_PER_CONNECTION = 1024 * 1024 * 8;
export const CREDENTIAL_REVALIDATION_DELAY = 1000 * 60 * 6;

@Injectable({ scope: Scope.TRANSIENT })
export default class Connection {
	public user?: MiUser;
	public token?: MiAccessToken;
	private wsConnection: WebSocket.WebSocket;
	private messageQueue = promiseLimit<void>(1);
	public subscriber: StreamEventEmitter;
	private channels: Map<string, Channel> = new Map();
	private subscribingNotes: Map<string, number> = new Map();
	public userProfile: MiUserProfile | null = null;
	public following: Record<string, Pick<MiFollowing, 'withReplies'> | undefined> = {};
	public followingChannels: Set<string> = new Set();
	public mutingChannels: Set<string> = new Set();
	public userIdsWhoMeMuting: Set<string> = new Set();
	public userIdsWhoBlockingMe: Set<string> = new Set();
	public userIdsWhoMeMutingRenotes: Set<string> = new Set();
	public userMutedInstances: Set<string> = new Set();
	private lastMutedInstances: string[] | null = null;
	private fetchIntervalId: NodeJS.Timeout | null = null;
	private relationshipGeneration = 0;
	private subscriberBound = false;
	private credential: string | null = null;
	private createdAt = Date.now();

	constructor(
		private moduleRef: ModuleRef,
		private notificationService: NotificationService,
		private roleService: RoleService,
		private cacheService: CacheService,
		private channelFollowingService: ChannelFollowingService,
		private channelMutingService: ChannelMutingService,
		private authenticateService: AuthenticateService,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(REQUEST) request: ConnectionRequest,
		@Optional() private runtimeDiagnostics?: RuntimeDiagnosticsService,
	) {
		if (request.user) this.user = request.user;
		if (request.token) this.token = request.token;
		if (request.credential) this.credential = request.credential;
	}

	@bindThis
	public async fetch(retryDepth = 0) {
		if (this.user == null) return;
		if (this.credential != null && Date.now() - this.createdAt >= CREDENTIAL_REVALIDATION_DELAY) {
			const credential = this.credential;
			this.credential = null;
			void this.revalidateCredential(credential);
		}
		const startGeneration = this.relationshipGeneration;
		const uid = this.user.id;
		const [userProfile, following, followingChannels, mutingChannels, userIdsWhoMeMuting, userIdsWhoBlockingMe, userIdsWhoMeMutingRenotes] = await Promise.all([
			this.cacheService.userProfileCache.fetch(uid),
			this.cacheService.userFollowingsCache.fetch(uid),
			this.channelFollowingService.userFollowingChannelsCache.fetch(uid),
			this.channelMutingService.mutingChannelsCache.fetch(uid),
			this.cacheService.userMutingsCache.fetch(uid),
			this.cacheService.userBlockedCache.fetch(uid),
			this.cacheService.renoteMutingsCache.fetch(uid),
		]);
		Object.assign(this, { userProfile, followingChannels, mutingChannels, userIdsWhoMeMuting, userIdsWhoMeMutingRenotes });
		const nextMuted = userProfile.mutedInstances;
		if (this.lastMutedInstances !== nextMuted && (this.lastMutedInstances == null || this.lastMutedInstances.length !== nextMuted.length || nextMuted.some((host, idx) => host !== this.lastMutedInstances![idx]))) {
			this.lastMutedInstances = nextMuted;
			this.userMutedInstances = new Set(nextMuted);
		}
		if (this.relationshipGeneration !== startGeneration) {
			if (retryDepth < 1) {
				await this.fetch(retryDepth + 1);
			}
			return;
		}
		this.following = following;
		this.userIdsWhoBlockingMe = userIdsWhoBlockingMe;
	}

	@bindThis
	public bindSubscriber(subscriber: EventEmitter) {
		this.subscriber = subscriber;
		if (this.user != null && !this.subscriberBound) {
			this.subscriberBound = true;
			this.subscriber.on(`blocking:${this.user.id}`, this.onBlockingEvent);
			this.subscriber.on(`relationship:${this.user.id}`, this.onRelationshipEvent);
		}
	}

	@bindThis
	private onBlockingEvent(event: GlobalEvents['internal']['payload']) {
		if (this.user == null) return;
		if (event.type !== 'blockingCreated' && event.type !== 'blockingDeleted') return;
		if (event.body.blockeeId !== this.user.id) return;
		this.relationshipGeneration += 1;
		const nextBlocked = new Set(this.userIdsWhoBlockingMe);
		if (event.type === 'blockingCreated') {
			nextBlocked.add(event.body.blockerId);
			if (Object.hasOwn(this.following, event.body.blockerId)) {
				const nextFollowing = { ...this.following };
				delete nextFollowing[event.body.blockerId];
				this.following = nextFollowing;
			}
		} else {
			nextBlocked.delete(event.body.blockerId);
		}
		this.userIdsWhoBlockingMe = nextBlocked;
	}

	@bindThis
	private onRelationshipEvent(event: GlobalEvents['internal']['payload']) {
		if (this.user == null || event.type !== 'unfollow') return;
		if (event.body.followerId === this.user.id && Object.hasOwn(this.following, event.body.followeeId)) {
			this.relationshipGeneration += 1;
			const nextFollowing = { ...this.following };
			delete nextFollowing[event.body.followeeId];
			this.following = nextFollowing;
		}
	}

	@bindThis
	private async revalidateCredential(credential: string): Promise<void> {
		if (this.user == null) return;
		const valid = await this.authenticateService.isCredentialValid(credential, this.user.id, this.token ?? null).catch(() => null);
		if (valid == null) {
			this.credential = credential;
		} else if (!valid) {
			this.wsConnection?.close(1008);
		}
	}

	@bindThis
	public async init() {
		if (this.user != null) {
			await this.fetch();
		}
	}

	@bindThis
	public async listen(subscriber: EventEmitter, wsConnection: WebSocket.WebSocket) {
		this.bindSubscriber(subscriber);
		this.wsConnection = wsConnection;
		this.wsConnection.on('message', data => {
			void this.messageQueue(() => this.onWsConnectionMessage(data)).catch(() => {
				this.runtimeDiagnostics?.count('ws.terminate.message_error');
				this.wsConnection.terminate();
			});
		});
		this.subscriber.on('broadcast', data => this.sendMessageToWs(data.type, data.body));
		if (this.user != null && !this.fetchIntervalId) {
			this.fetchIntervalId = setInterval(this.fetch, 10_000);
		}
	}

	@bindThis
	private async onWsConnectionMessage(data: WebSocket.RawData) {
		if (this.wsConnection.readyState !== WebSocket.WebSocket.OPEN) return;
		const raw = data.toString();
		if (raw === 'ping') {
			this.wsConnection.send('pong');
			return;
		}
		if (raw === 'h') return;
		let obj: JsonObject;
		try { obj = JSON.parse(raw); } catch { return; }
		const { type, body } = obj;
		switch (type) {
			case 'ping': this.wsConnection.send('pong'); break;
			case 'h': if (obj.pong === true) this.wsConnection.send('pong'); break;
			case 'readNotification': await this.onReadNotification(body); break;
			case 'subNote': case 's': case 'sr': this.onSubscribeNote(body); break;
			case 'unsubNote': case 'un': this.onUnsubscribeNote(body); break;
			case 'connect': await this.onChannelConnectRequested(body); break;
			case 'disconnect': this.onChannelDisconnectRequested(body); break;
			case 'channel': case 'ch': await this.onChannelMessageRequested(body); break;
		}
	}

	@bindThis
	private async onReadNotification(_payload: JsonValue | undefined) {
		if (this.user && (!this.token || this.token.permission.includes('write:notifications'))) {
			await this.notificationService.readAllNotification(this.user.id);
		}
	}

	@bindThis
	private onSubscribeNote(payload: JsonValue | undefined) {
		if (!isJsonObject(payload) || !payload.id || typeof payload.id !== 'string') return;
		const current = this.subscribingNotes.get(payload.id) ?? 0;
		if (current === 0 && this.subscribingNotes.size >= MAX_SUBSCRIBING_NOTES_PER_CONNECTION) {
			const oldestId = this.subscribingNotes.keys().next().value;
			if (oldestId != null) {
				this.subscriber.off(`noteStream:${oldestId}`, this.onNoteStreamMessage);
				this.subscribingNotes.delete(oldestId);
			}
		} else {
			this.subscribingNotes.delete(payload.id);
		}
		const updated = current + 1;
		this.subscribingNotes.set(payload.id, updated);
		if (updated === 1) this.subscriber.on(`noteStream:${payload.id}`, this.onNoteStreamMessage);
	}

	@bindThis
	private onUnsubscribeNote(payload: JsonValue | undefined) {
		if (!isJsonObject(payload) || !payload.id || typeof payload.id !== 'string') return;
		const current = this.subscribingNotes.get(payload.id);
		if (current == null) return;
		const updated = current - 1;
		if (updated <= 0) {
			this.subscribingNotes.delete(payload.id);
			this.subscriber.off(`noteStream:${payload.id}`, this.onNoteStreamMessage);
		} else {
			this.subscribingNotes.set(payload.id, updated);
		}
	}

	private canViewNoteStreamVisibility(
		rawVisibility: MiNote['visibility'],
		body: GlobalEvents['note']['payload']['body'],
	): boolean {
		if (!canTokenReadDirectMessages(this.token) && isDirectMessageNote({ ...body, visibility: rawVisibility })) return false;
		if (this.user == null) {
			if (this.meta.ugcVisibilityForVisitor === 'none') return false;
			if (this.meta.ugcVisibilityForVisitor === 'local' && body.userHost != null) return false;
		}
		if (body.userId !== this.user?.id) {
			if (this.user != null && this.userIdsWhoBlockingMe.has(body.userId)) return false;
			if (this.user == null && body.authorPolicy?.requireSigninToViewContents) return false;
			if (body.createdAt && shouldHideNoteByTime(body.authorPolicy?.makeNotesHiddenBefore, body.createdAt)) return false;
			let effectiveVisibility = rawVisibility;
			if (
				(effectiveVisibility === 'public' || effectiveVisibility === 'home')
				&& body.createdAt
				&& shouldHideNoteByTime(body.authorPolicy?.makeNotesFollowersOnlyBefore, body.createdAt)
			) {
				effectiveVisibility = 'followers';
			}
			if (effectiveVisibility === 'specified' && (this.user == null || !body.visibleUserIds.includes(this.user.id))) return false;
			if (effectiveVisibility === 'followers') {
				if (this.user == null) return false;
				if (!Object.hasOwn(this.following, body.userId)
					&& body.replyUserId !== this.user.id
					&& !body.mentions?.includes(this.user.id)) return false;
			}
		}
		return true;
	}

	@bindThis
	private async onNoteStreamMessage(data: GlobalEvents['note']['payload']) {
		if (!this.canViewNoteStreamVisibility(data.body.visibility, data.body)) {
			if (
				data.type === 'updated'
				&& data.body.previousVisibility != null
				&& data.body.previousVisibility !== data.body.visibility
				&& this.canViewNoteStreamVisibility(data.body.previousVisibility, data.body)
			) {
				this.sendMessageToWs('noteUpdated', { id: data.body.id, type: 'deleted', body: { deletedAt: new Date().toISOString(), retracted: true } });
			}
			return;
		}
		this.sendMessageToWs('noteUpdated', { id: data.body.id, type: data.type, body: data.body.body });
	}

	@bindThis
	private async onChannelConnectRequested(payload: JsonValue | undefined) {
		if (!isJsonObject(payload)) return;
		const { channel, id, params, pong } = payload;
		if (typeof id !== 'string' || typeof channel !== 'string') return;
		if (typeof pong !== 'boolean' && typeof pong !== 'undefined' && pong !== null) return;
		if (typeof params !== 'undefined' && !isJsonObject(params)) return;
		await this.connectChannel(id, params, channel, pong ?? undefined);
	}

	@bindThis
	private onChannelDisconnectRequested(payload: JsonValue | undefined) {
		if (isJsonObject(payload) && typeof payload.id === 'string') this.disconnectChannel(payload.id);
	}

	@bindThis
	public sendMessageToWs(type: string, payload: JsonObject) {
		if (this.wsConnection.readyState !== WebSocket.WebSocket.OPEN) return;
		const message = JSON.stringify({ type, body: payload });
		if (this.wsConnection.bufferedAmount + Buffer.byteLength(message) > MAX_BUFFERED_AMOUNT_PER_CONNECTION) {
			this.runtimeDiagnostics?.count('ws.terminate.backpressure');
			this.wsConnection.terminate();
			return;
		}
		this.wsConnection.send(message);
	}

	@bindThis
	public async connectChannel(id: string, params: JsonObject | undefined, channel: string, pong = false) {
		if (this.channels.has(id)) this.disconnectChannel(id);
		if (this.channels.size >= MAX_CHANNELS_PER_CONNECTION) return;
		const channelConstructor = this.getChannelConstructor(channel);
		if (channelConstructor.requireCredential && this.user == null) return;
		if (this.token && ((channelConstructor.kind && !this.token.permission.includes(channelConstructor.kind)) || (!channelConstructor.kind && channelConstructor.requireCredential))) return;
		if (channelConstructor.requireModerator && !(await this.roleService.isModerator(this.user ?? null))) return;
		if (channelConstructor.shouldShare && [...this.channels.values()].some(c => c.chName === channel)) return;

		const contextId = ContextIdFactory.create();
		this.moduleRef.registerRequestByContextId<ChannelRequest>({ id, connection: this }, contextId);
		const ch: Channel = await this.moduleRef.create<Channel>(channelConstructor, contextId);
		if (this.wsConnection.readyState !== WebSocket.WebSocket.OPEN) return;

		this.channels.set(ch.id, ch);
		const valid = await ch.init(params ?? {});
		if (this.wsConnection.readyState !== WebSocket.WebSocket.OPEN) {
			ch.dispose?.();
			this.channels.delete(ch.id);
			return;
		}
		if (typeof valid === 'boolean' && !valid) { this.disconnectChannel(id); return; }
		if (pong) this.sendMessageToWs('connected', { id });
	}

	@bindThis
	public getChannelConstructor(name: string): ChannelConstructor<boolean> {
		if (!Object.hasOwn(STREAM_CHANNEL_MAP, name)) throw new Error(`no such channel: ${name}`);
		return STREAM_CHANNEL_MAP[name];
	}

	@bindThis
	public disconnectChannel(id: string) {
		const channel = this.channels.get(id);
		if (channel) {
			channel.dispose?.();
			this.channels.delete(id);
		}
	}

	@bindThis
	private async onChannelMessageRequested(data: JsonValue | undefined) {
		if (!isJsonObject(data) || typeof data.id !== 'string' || typeof data.type !== 'string' || typeof data.body === 'undefined') return;
		await this.channels.get(data.id)?.onMessage?.(data.type, data.body);
	}

	@bindThis
	public dispose() {
		if (this.fetchIntervalId) clearInterval(this.fetchIntervalId);
		if (this.user != null && this.subscriberBound && this.subscriber != null) {
			this.subscriber.off(`blocking:${this.user.id}`, this.onBlockingEvent);
			this.subscriber.off(`relationship:${this.user.id}`, this.onRelationshipEvent);
			this.subscriberBound = false;
		}
		for (const c of this.channels.values()) c.dispose?.();
		this.channels.clear();
		for (const id of this.subscribingNotes.keys()) this.subscriber.off(`noteStream:${id}`, this.onNoteStreamMessage);
		this.subscribingNotes.clear();
	}
}

export interface ConnectionRequest {
	user: MiUser | null | undefined;
	token: MiAccessToken | null | undefined;
	credential?: string | null;
}
