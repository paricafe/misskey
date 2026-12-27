/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import crypto from 'node:crypto';
import type * as Redis from 'ioredis';
import Xev from 'xev';
import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { reversiUpdateKeys } from 'misskey-js';
import type { ChatRoomsRepository, ClipsRepository, MiReversiGame } from '@/models/_.js';
import { GlobalEventService, type AdminEventTypes, type DriveEventTypes, type EventTypesToEventPayload, type GlobalEvents, type MainEventTypes, type PariDashEventTypes } from '@/core/GlobalEventService.js';
import { ChatService } from '@/core/ChatService.js';
import { ReversiService } from '@/core/ReversiService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { isInstanceMuted, isUserFromMutedInstance } from '@/misc/is-instance-muted.js';
import { isJsonObject, type JsonObject, type JsonValue } from '@/misc/json-value.js';
import Channel, { type ChannelConstructor, type ChannelRequest } from '../channel.js';
import { AntennaChannel, ChannelChannel, GlobalTimelineChannel, HashtagChannel, HomeTimelineChannel, HybridTimelineChannel, LocalTimelineChannel, RoleTimelineChannel, UserListChannel } from './timeline-channels.js';

const statsEv = new Xev();

abstract class XevStatsChannel extends Channel {
	public static shouldShare = true;
	public static requireCredential: boolean = false;
	protected abstract readonly statsEvent: string;
	protected abstract readonly logPrefix: string;
	protected abstract readonly requestEvent: string;
	protected abstract readonly strictBody: boolean;

	constructor(request: ChannelRequest) { super(request); }

	@bindThis public async init(_params: JsonObject) { statsEv.addListener(this.statsEvent, this.onStats); }
	@bindThis private onStats(stats: JsonObject) { this.send('stats', stats); }

	@bindThis
	public onMessage(type: string, body: JsonValue) {
		if (type !== 'requestLog' || !isJsonObject(body)) return;
		if (this.strictBody && (typeof body.id !== 'string' || typeof body.length !== 'number')) return;
		statsEv.once(`${this.logPrefix}:${body.id}`, statsLog => { this.send('statsLog', statsLog); });
		statsEv.emit(this.requestEvent, { id: body.id, length: body.length });
	}

	@bindThis public dispose() { statsEv.removeListener(this.statsEvent, this.onStats); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class MainChannel extends Channel {
	public readonly chName = 'main';
	public static shouldShare = true;
	public static requireCredential = true as const;
	public static kind = 'read:account';

	constructor(@Inject(REQUEST) request: ChannelRequest, private noteEntityService: NoteEntityService) { super(request); }

	@bindThis
	public async init(_params: JsonObject): Promise<boolean> {
		if (!this.user) return false;
		this.subscriber.on(`mainStream:${this.user.id}`, this.onData);
		return true;
	}

	@bindThis
	private async onData(data: EventTypesToEventPayload<MainEventTypes>) {
		if (data.type === 'notification') {
			if (isUserFromMutedInstance(data.body, this.userMutedInstances)) return;
			if (data.body.userId && this.userIdsWhoMeMuting.has(data.body.userId)) return;
			if (data.body.note?.isHidden) data.body.note = await this.noteEntityService.pack(data.body.note.id, this.user, { detail: true });
		} else if (data.type === 'mention') {
			if (isInstanceMuted(data.body, this.userMutedInstances) || !this.isNoteVisibleForMe(data.body) || this.isNoteMutedOrBlocked(data.body)) return;
			if (data.body.isHidden) data.body = await this.noteEntityService.pack(data.body.id, this.user, { detail: true });
		}
		this.send(data.type, data.body);
	}

	@bindThis public dispose() { this.subscriber.off(`mainStream:${this.user?.id}`, this.onData); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class AdminChannel extends Channel {
	public readonly chName = 'admin';
	public static shouldShare = true;
	public static requireCredential = true as const;
	public static requireModerator = true;
	public static kind = 'read:admin:stream';
	constructor(@Inject(REQUEST) request: ChannelRequest) { super(request); }
	@bindThis public async init(_params: JsonObject) { this.subscriber.on(`adminStream:${this.user!.id}`, this.onData); }
	@bindThis private onData(data: EventTypesToEventPayload<AdminEventTypes>) { this.send(data); }
	@bindThis public dispose() { this.subscriber.off(`adminStream:${this.user?.id}`, this.onData); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class DriveChannel extends Channel {
	public readonly chName = 'drive';
	public static shouldShare = true;
	public static requireCredential = true as const;
	public static kind = 'read:account';
	constructor(@Inject(REQUEST) request: ChannelRequest) { super(request); }
	@bindThis public async init(_params: JsonObject) { this.subscriber.on(`driveStream:${this.user!.id}`, this.onData); }
	@bindThis private onData(data: EventTypesToEventPayload<DriveEventTypes>) { this.send(data); }
	@bindThis public dispose() { this.subscriber.off(`driveStream:${this.user?.id}`, this.onData); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class ReversiChannel extends Channel {
	public readonly chName = 'reversi';
	public static shouldShare = true;
	public static requireCredential = true as const;
	public static kind = 'read:account';
	constructor(@Inject(REQUEST) request: ChannelRequest) { super(request); }
	@bindThis public async init(_params: JsonObject) { this.subscriber.on(`reversiStream:${this.user!.id}`, this.send); }
	@bindThis public dispose() { this.subscriber.off(`reversiStream:${this.user!.id}`, this.send); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class ServerStatsChannel extends XevStatsChannel {
	public readonly chName = 'serverStats';
	public static requireCredential = true as const;
	public static requireModerator = true;
	public static kind = 'read:admin:server-info';
	protected readonly statsEvent = 'serverStats';
	protected readonly logPrefix = 'serverStatsLog';
	protected readonly requestEvent = 'requestServerStatsLog';
	protected readonly strictBody = false;
	constructor(@Inject(REQUEST) request: ChannelRequest) { super(request); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class QueueStatsChannel extends XevStatsChannel {
	public readonly chName = 'queueStats';
	public static requireCredential = true as const;
	public static requireModerator = true;
	public static kind = 'read:admin:queue';
	protected readonly statsEvent = 'queueStats';
	protected readonly logPrefix = 'queueStatsLog';
	protected readonly requestEvent = 'requestQueueStatsLog';
	protected readonly strictBody = true;
	constructor(@Inject(REQUEST) request: ChannelRequest) { super(request); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class ClipChannel extends Channel {
	public readonly chName = 'clip';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private clipId: string;

	constructor(@Inject(DI.clipsRepository) private clipsRepository: ClipsRepository, @Inject(REQUEST) request: ChannelRequest) { super(request); }

	@bindThis
	public async init(params: JsonObject): Promise<boolean> {
		if (typeof params.clipId !== 'string') return false;
		this.clipId = params.clipId;
		const clip = await this.clipsRepository.findOneBy({ id: this.clipId });
		if (clip == null || (!clip.isPublic && (this.user == null || clip.userId !== this.user.id))) return false;
		this.subscriber.on(`clipStream:${this.clipId}`, this.onEvent);
		return true;
	}

	@bindThis private onEvent(data: GlobalEvents['clip']['payload']) {
		if (data.type === 'updated' || data.type === 'deleted') this.send(data.type, null);
	}

	@bindThis public dispose() { this.subscriber.off(`clipStream:${this.clipId}`, this.onEvent); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class ChatUserChannel extends Channel {
	public readonly chName = 'chatUser';
	public static shouldShare = false;
	public static requireCredential = true as const;
	public static kind = 'read:chat';
	private otherId: string;

	constructor(@Inject(REQUEST) request: ChannelRequest, private chatService: ChatService) { super(request); }

	@bindThis
	public async init(params: JsonObject): Promise<boolean> {
		if (typeof params.otherId !== 'string' || !this.user || params.otherId === this.user.id) return false;
		this.otherId = params.otherId;
		this.subscriber.on(`chatUserStream:${this.user.id}-${this.otherId}`, this.onEvent);
		return true;
	}

	@bindThis private onEvent(data: GlobalEvents['chatUser']['payload']) { this.send(data.type, data.body); }

	@bindThis public async onMessage(type: string, _body: JsonValue) {
		if (type === 'read' && this.otherId) await this.chatService.readUserChatMessage(this.user!.id, this.otherId);
	}

	@bindThis public dispose() { this.subscriber.off(`chatUserStream:${this.user!.id}-${this.otherId}`, this.onEvent); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class ChatRoomChannel extends Channel {
	public readonly chName = 'chatRoom';
	public static shouldShare = false;
	public static requireCredential = true as const;
	public static kind = 'read:chat';
	private roomId: string;
	private disposed = false;
	private permissionExpiresAt = 0;
	private permissionCheck: Promise<boolean> | null = null;
	private permissionIntervalId: NodeJS.Timeout | null = null;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		@Inject(DI.chatRoomsRepository) private chatRoomsRepository: ChatRoomsRepository,
		private chatService: ChatService,
	) {
		super(request);
	}

	@bindThis
	public async init(params: JsonObject): Promise<boolean> {
		if (typeof params.roomId !== 'string' || !this.user) return false;
		this.roomId = params.roomId;
		this.subscriber.on(`chatRoomMembership:${this.roomId}:${this.user.id}`, this.onInternalEvent);
		if (!(await this.checkPermission()) || this.disposed) return false;
		this.subscriber.on(`chatRoomStream:${this.roomId}`, this.onEvent);
		this.permissionIntervalId = setInterval(() => { void this.checkPermission(true); }, 10_000);
		return true;
	}

	@bindThis
	private async onEvent(data: GlobalEvents['chatRoom']['payload']) {
		if ((await this.checkPermission()) && !this.disposed) this.send(data.type, data.body);
	}

	@bindThis
	private onInternalEvent(event: GlobalEvents['internal']['payload']) {
		if (event.type === 'chatRoomMemberLeft' && event.body.roomId === this.roomId && event.body.userId === this.user?.id) {
			this.connection.disconnectChannel(this.id);
		}
	}

	private checkPermission(force = false): Promise<boolean> {
		if (this.disposed || !this.user) return Promise.resolve(false);
		if (this.permissionCheck) return this.permissionCheck;
		if (!force && Date.now() < this.permissionExpiresAt) return Promise.resolve(true);
		this.permissionCheck = (async () => {
			try {
				if (typeof this.chatService.getChatAvailability === 'function' && !(await this.chatService.getChatAvailability(this.user!.id)).read) {
					this.connection.disconnectChannel(this.id);
					return false;
				}
				const room = await this.chatRoomsRepository.findOneBy({ id: this.roomId });
				if (!room || !(await this.chatService.hasPermissionToViewRoomTimeline(this.user!.id, room))) {
					this.connection.disconnectChannel(this.id);
					return false;
				}
				this.permissionExpiresAt = Date.now() + 10_000;
				return !this.disposed;
			} catch {
				this.connection.disconnectChannel(this.id);
				return false;
			} finally {
				this.permissionCheck = null;
			}
		})();
		return this.permissionCheck;
	}

	@bindThis
	public async onMessage(type: string, _body: JsonValue) {
		if ((await this.checkPermission()) && !this.disposed && type === 'read' && this.roomId) {
			await this.chatService.readRoomChatMessage(this.user!.id, this.roomId);
		}
	}

	@bindThis
	public dispose() {
		this.disposed = true;
		if (this.permissionIntervalId) clearInterval(this.permissionIntervalId);
		this.subscriber.off(`chatRoomMembership:${this.roomId}:${this.user?.id}`, this.onInternalEvent);
		this.subscriber.off(`chatRoomStream:${this.roomId}`, this.onEvent);
	}
}

@Injectable({ scope: Scope.TRANSIENT })
export class ReversiGameChannel extends Channel {
	public readonly chName = 'reversiGame';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private gameId: MiReversiGame['id'] | null = null;

	constructor(@Inject(REQUEST) request: ChannelRequest, private reversiService: ReversiService) { super(request); }

	@bindThis
	public async init(params: JsonObject) {
		if (typeof params.gameId !== 'string') return;
		this.gameId = params.gameId;
		this.subscriber.on(`reversiGameStream:${this.gameId}`, this.send);
	}

	@bindThis
	public onMessage(type: string, body: JsonValue) {
		if (this.user == null) return;
		const me = this.user;
		const gameId = this.gameId!;
		if (type === 'ready' && typeof body === 'boolean') void this.reversiService.gameReady(gameId, me, body);
		else if (type === 'updateSettings' && isJsonObject(body) && this.reversiService.isValidReversiUpdateKey(body.key) && this.reversiService.isValidReversiUpdateValue(body.key, body.value)) {
			void this.reversiService.updateSettings(gameId, me, body.key as typeof reversiUpdateKeys[number], body.value as MiReversiGame[typeof reversiUpdateKeys[number]]);
		} else if (type === 'cancel') void this.reversiService.cancelGame(gameId, me);
		else if (type === 'putStone' && isJsonObject(body) && typeof body.pos === 'number' && typeof body.id === 'string') {
			void this.reversiService.putStoneToGame(gameId, me, body.pos, body.id);
		} else if (type === 'claimTimeIsUp') void this.reversiService.checkTimeout(gameId);
	}

	@bindThis public dispose() { this.subscriber.off(`reversiGameStream:${this.gameId}`, this.send); }
}

const PARI_DASH_CAR_KEY_RE = /^-?\d{1,10}:[0-3]$/;
const PARI_DASH_CLAIMED_WINDOW_MS = 5 * 60_000;

@Injectable({ scope: Scope.TRANSIENT })
export class PariDashChannel extends Channel {
	public readonly chName = 'pariDash';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private playerId = '';
	private worldSeed = 0;
	private lastStateAt = 0;
	private lastHitAt = 0;
	private lastRamAt = 0;
	private hasBroadcast = false;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		private globalEventService: GlobalEventService,
		@Inject(DI.redis) private redis: Redis.Redis,
	) { super(request); }

	private getDisplayName(): string {
		if (this.user) {
			const raw = (this.user.name || this.user.username || '').trim();
			if (raw.length > 0) return raw.slice(0, 24);
		}
		return `访客-${this.playerId.slice(0, 4)}`;
	}

	private claimedKey(): string {
		return `pari:dash:claimed:${this.worldSeed}`;
	}

	@bindThis
	public async init(_params: JsonObject) {
		const now = Date.now();
		this.playerId = crypto.randomBytes(6).toString('hex');
		this.worldSeed = Math.floor(now / 86_400_000);
		this.subscriber.on('pariDashStream', this.onStreamEvent);
		let claimedPickups: number[] = [];
		try {
			const minTs = now - PARI_DASH_CLAIMED_WINDOW_MS;
			const raw = await this.redis.zrangebyscore(this.claimedKey(), minTs, '+inf');
			claimedPickups = raw.map((v) => Number(v)).filter((n) => Number.isInteger(n));
		} catch {
			claimedPickups = [];
		}
		this.send('welcome', {
			playerId: this.playerId,
			serverNow: now,
			worldSeed: this.worldSeed,
			claimedPickups,
		});
	}

	@bindThis
	private onStreamEvent(ev: EventTypesToEventPayload<PariDashEventTypes>) {
		if (ev.type === 'state' && ev.body.playerId === this.playerId) return;
		if (ev.type === 'leave' && ev.body.playerId === this.playerId) return;
		if (ev.type === 'hit' && ev.body.fromPlayerId === this.playerId) return;
		if (ev.type === 'pickup' && ev.body.playerId === this.playerId) return;
		if (ev.type === 'ram' && ev.body.playerId === this.playerId) return;
		this.send(ev);
	}

	@bindThis
	public onMessage(type: string, body: JsonValue) {
		const now = Date.now();
		if (type === 'state' && isJsonObject(body)) {
			if (now - this.lastStateAt < 35) return;
			const x = typeof body.x === 'number' && Number.isFinite(body.x) ? Math.max(-5, Math.min(5, body.x)) : null;
			const trackPos = typeof body.trackPos === 'number' && Number.isFinite(body.trackPos) ? Math.max(-1e12, Math.min(1e12, body.trackPos)) : null;
			const speed = typeof body.speed === 'number' && Number.isFinite(body.speed) ? Math.max(0, Math.min(240, body.speed)) : null;
			const themeId = typeof body.themeId === 'number' && Number.isInteger(body.themeId) ? Math.max(0, Math.min(15, body.themeId)) : 0;
			const nitro = body.nitro === true;
			const playing = body.playing === true;
			if (x == null || trackPos == null || speed == null) return;
			this.lastStateAt = now;
			this.hasBroadcast = true;
			this.globalEventService.publishPariDashStream('state', {
				playerId: this.playerId,
				name: this.getDisplayName(),
				x,
				trackPos,
				speed,
				themeId,
				nitro,
				playing,
				ts: now,
			});
		} else if (type === 'hit' && isJsonObject(body)) {
			if (now - this.lastHitAt < 180) return;
			const targetPlayerId = typeof body.targetPlayerId === 'string' && body.targetPlayerId.length > 0 && body.targetPlayerId.length <= 32 ? body.targetPlayerId : null;
			const kind = body.kind === 'side' || body.kind === 'nitro' || body.kind === 'rear' ? body.kind : null;
			if (!targetPlayerId || !kind || targetPlayerId === this.playerId) return;
			this.lastHitAt = now;
			this.globalEventService.publishPariDashStream('hit', {
				fromPlayerId: this.playerId,
				fromName: this.getDisplayName(),
				targetPlayerId,
				kind,
			});
		} else if (type === 'pickup' && isJsonObject(body)) {
			const pickupId = typeof body.pickupId === 'number' && Number.isInteger(body.pickupId) && body.pickupId >= -1e9 && body.pickupId <= 1e9 ? body.pickupId : null;
			if (pickupId == null) return;
			const key = this.claimedKey();
			const name = this.getDisplayName();
			void this.redis.zadd(key, 'NX', now, String(pickupId)).then((added) => {
				if (added === 1) {
					void this.redis.zremrangebyscore(key, '-inf', now - PARI_DASH_CLAIMED_WINDOW_MS).catch(() => undefined);
					void this.redis.expire(key, 600).catch(() => undefined);
					this.globalEventService.publishPariDashStream('pickup', {
						pickupId,
						playerId: this.playerId,
						name,
					});
				}
			}).catch(() => {
				this.globalEventService.publishPariDashStream('pickup', {
					pickupId,
					playerId: this.playerId,
					name,
				});
			});
		} else if (type === 'ram' && isJsonObject(body)) {
			if (now - this.lastRamAt < 50) return;
			const carKey = typeof body.carKey === 'string' && PARI_DASH_CAR_KEY_RE.test(body.carKey) ? body.carKey : null;
			const fromX = typeof body.fromX === 'number' && Number.isFinite(body.fromX) ? Math.max(-5, Math.min(5, body.fromX)) : null;
			if (!carKey || fromX == null) return;
			this.lastRamAt = now;
			this.globalEventService.publishPariDashStream('ram', {
				carKey,
				fromX,
				playerId: this.playerId,
			});
		} else if (type === 'ping' && isJsonObject(body)) {
			const ts = typeof body.ts === 'number' && Number.isFinite(body.ts) ? body.ts : null;
			if (ts == null) return;
			this.send('pong', { ts, serverNow: now });
		} else if (type === 'leave') {
			if (this.hasBroadcast) {
				this.hasBroadcast = false;
				this.globalEventService.publishPariDashStream('leave', { playerId: this.playerId });
			}
		}
	}

	@bindThis
	public dispose() {
		this.subscriber.off('pariDashStream', this.onStreamEvent);
		if (this.hasBroadcast && this.playerId) {
			this.hasBroadcast = false;
			this.globalEventService.publishPariDashStream('leave', { playerId: this.playerId });
		}
	}
}

export const STREAM_CHANNEL_MAP: Record<string, ChannelConstructor<boolean>> = {
	main: MainChannel, homeTimeline: HomeTimelineChannel, localTimeline: LocalTimelineChannel,
	hybridTimeline: HybridTimelineChannel, globalTimeline: GlobalTimelineChannel, userList: UserListChannel,
	clip: ClipChannel, hashtag: HashtagChannel, roleTimeline: RoleTimelineChannel,
	antenna: AntennaChannel, channel: ChannelChannel, drive: DriveChannel,
	serverStats: ServerStatsChannel, queueStats: QueueStatsChannel, admin: AdminChannel,
	chatUser: ChatUserChannel, chatRoom: ChatRoomChannel, reversi: ReversiChannel, reversiGame: ReversiGameChannel,
	pariDash: PariDashChannel,
};

export const ALL_STREAM_CHANNELS = Object.values(STREAM_CHANNEL_MAP);
