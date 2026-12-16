/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { IsNull, Not, type FindOptionsWhere } from 'typeorm';
import type * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type {
	ChannelBlocksRepository,
	ChannelFollowingsRepository,
	ChannelsRepository,
	FollowingsRepository,
	MiChannel,
	MiChannelBlock,
	MiMeta,
	MiNote,
	MiUser,
	NotesRepository,
	PollsRepository,
	UsedUsernamesRepository,
	UsersRepository,
} from '@/models/_.js';
import type { MiRemoteUser } from '@/models/User.js';
import { IdService } from '@/core/IdService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { QueueService } from '@/core/QueueService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import { ChannelFollowingService } from '@/core/ChannelFollowingService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { getApId, getApIds, type IFollow, type IObject, type IPost } from '@/core/activitypub/type.js';
import { bindThis } from '@/decorators.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { toArray } from '@/misc/prelude/array.js';
import type Logger from '@/logger.js';

export const CHANNEL_HANDLE_PREFIX = 'ch_';
const CHANNEL_SLUG_RE = /^[a-zA-Z0-9_]{2,32}$/;
const ANNOUNCE_DEDUP_TTL_SEC = 60 * 60 * 24 * 7;

export const CHANNEL_HANDLE_INVALID_ERROR_ID = 'f1e02b49-415d-4f88-a76f-98e57c6f2d01';
export const CHANNEL_HANDLE_TAKEN_ERROR_ID = 'f1e02b49-415d-4f88-a76f-98e57c6f2d02';
export const CHANNEL_FEDERATION_REQUIRES_EXTERNAL_RENOTE_ERROR_ID = 'f1e02b49-415d-4f88-a76f-98e57c6f2d03';
export const CHANNEL_FEDERATION_DISABLED_BY_SERVER_ERROR_ID = 'f1e02b49-415d-4f88-a76f-98e57c6f2d04';
export const CHANNEL_FEDERATION_BLOCKED_ERROR_ID = 'f1e02b49-415d-4f88-a76f-98e57c6f2d05';
export const CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID = 'f1e02b49-415d-4f88-a76f-98e57c6f2d08';

export function normalizeChannelHandle(raw: string): { handle: string; handleLower: string } | null {
	const trimmed = raw.trim();
	const slug = trimmed.toLowerCase().startsWith(CHANNEL_HANDLE_PREFIX)
		? trimmed.slice(CHANNEL_HANDLE_PREFIX.length)
		: trimmed;
	if (!CHANNEL_SLUG_RE.test(slug)) return null;
	const handle = `${CHANNEL_HANDLE_PREFIX}${slug}`;
	return { handle, handleLower: handle.toLowerCase() };
}

@Injectable()
export class ChannelFederationService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.channelsRepository) private channelsRepository: ChannelsRepository,
		@Inject(DI.channelFollowingsRepository) private channelFollowingsRepository: ChannelFollowingsRepository,
		@Inject(DI.channelBlocksRepository) private channelBlocksRepository: ChannelBlocksRepository,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.usedUsernamesRepository) private usedUsernamesRepository: UsedUsernamesRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		private idService: IdService,
		private utilityService: UtilityService,
		private queueService: QueueService,
		private apRendererService: ApRendererService,
		loggerService: LoggerService,
		@Optional() @Inject(DI.followingsRepository) private followingsRepository?: FollowingsRepository,
		@Optional() @Inject(DI.pollsRepository) private pollsRepository?: PollsRepository,
		@Optional() private fanoutTimelineService?: FanoutTimelineService,
		@Optional() private featuredService?: FeaturedService,
		@Optional() private channelFollowingService?: ChannelFollowingService,
		@Optional() private globalEventService?: GlobalEventService,
	) {
		this.logger = loggerService.getLogger('channel-federation');
	}

	@bindThis
	public isGloballyEnabled(): boolean {
		return this.meta.federation !== 'none';
	}

	@bindThis
	public isChannelFederatable(channel: Pick<MiChannel, 'federationEnabled' | 'isArchived' | 'allowRenoteToExternal'>): boolean {
		return this.isGloballyEnabled()
			&& channel.federationEnabled
			&& !channel.isArchived
			&& channel.allowRenoteToExternal;
	}

	@bindThis
	public genChannelUri(channelId: MiChannel['id']): string {
		return `${this.config.url}/channels/${channelId}`;
	}

	@bindThis
	public parseLocalChannelIdFromUri(value: string | IObject | undefined): string | null {
		if (value == null) return null;
		let uri: string;
		try {
			uri = getApId(value);
		} catch {
			return null;
		}
		try {
			const parsed = new URL(uri);
			const base = new URL(this.config.url);
			if (parsed.origin.toLowerCase() !== base.origin.toLowerCase()) return null;
			const basePath = base.pathname.replace(/\/+$/, '');
			const relPath = basePath && parsed.pathname.startsWith(basePath)
				? parsed.pathname.slice(basePath.length)
				: parsed.pathname;
			const match = /^\/channels\/([a-zA-Z0-9]+)(?:\/.*)?$/.exec(relPath);
			return match ? match[1] : null;
		} catch {
			return null;
		}
	}

	@bindThis
	public normalizeAndValidateHandle(raw: string): { handle: string; handleLower: string } {
		const normalized = normalizeChannelHandle(raw);
		if (!normalized) {
			throw new IdentifiableError(
				CHANNEL_HANDLE_INVALID_ERROR_ID,
				'Channel handle must be 2-32 alphanumeric or underscore characters (automatically prefixed with ch_).',
			);
		}
		return normalized;
	}

	@bindThis
	public async assertHandleAvailable(handleLower: string, excludeChannelId?: MiChannel['id']): Promise<void> {
		const existingChannel = await this.channelsRepository.findOne({
			where: excludeChannelId ? { handleLower, id: Not(excludeChannelId) } : { handleLower },
			select: { id: true },
		});
		if (existingChannel != null) {
			throw new IdentifiableError(CHANNEL_HANDLE_TAKEN_ERROR_ID, 'This channel handle is already in use.');
		}
		const [userExists, usedExists] = await Promise.all([
			this.usersRepository.exists({ where: { usernameLower: handleLower, host: IsNull() } }),
			this.usedUsernamesRepository.exists({ where: { username: handleLower } }),
		]);
		if (userExists || usedExists) {
			throw new IdentifiableError(CHANNEL_HANDLE_TAKEN_ERROR_ID, 'This handle conflicts with an existing username.');
		}
	}

	@bindThis
	public async reserveUsedHandle(handleLower: string): Promise<void> {
		try {
			await this.usedUsernamesRepository.insert({
				createdAt: new Date(),
				username: handleLower.toLowerCase(),
			});
		} catch (err) {
			if (!isDuplicateKeyValueError(err)) throw err;
		}
	}

	@bindThis
	public generateKeypair(): { publicKeyPem: string; privateKeyPem: string } {
		const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
			modulusLength: 2048,
			publicKeyEncoding: { type: 'spki', format: 'pem' },
			privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
		});
		return { publicKeyPem: publicKey, privateKeyPem: privateKey };
	}

	@bindThis
	public async ensureChannelKeypair(channel: MiChannel): Promise<MiChannel> {
		if (channel.publicKeyPem && channel.privateKeyPem) return channel;
		const { publicKeyPem, privateKeyPem } = this.generateKeypair();
		const res = await this.channelsRepository.update(
			{ id: channel.id, privateKeyPem: IsNull() },
			{ publicKeyPem, privateKeyPem },
		);
		if (res.affected === 0) {
			const existing = await this.channelsRepository.findOneBy({ id: channel.id });
			if (existing?.publicKeyPem && existing.privateKeyPem) return existing;
		}
		return { ...channel, publicKeyPem, privateKeyPem };
	}

	@bindThis
	public async isBlocked(channelId: MiChannel['id'], user: Pick<MiUser, 'id' | 'host'>): Promise<boolean> {
		const host = user.host ? this.utilityService.toPuny(user.host) : null;
		const where: FindOptionsWhere<MiChannelBlock>[] = [{ channelId, userId: user.id }];
		if (host) where.push({ channelId, host });
		return await this.channelBlocksRepository.exists({ where });
	}

	private buildNormalizedFollow(actor: MiRemoteUser, channelId: MiChannel['id'], activity: IFollow): IFollow {
		return {
			...(activity.id ? { id: activity.id } : {}),
			type: 'Follow',
			actor: actor.uri,
			object: this.genChannelUri(channelId),
		};
	}

	@bindThis
	public async handleRemoteFollow(actor: MiRemoteUser, channelId: MiChannel['id'], activity: IFollow): Promise<string> {
		const channel = await this.channelsRepository.findOneBy({ id: channelId });
		if (channel == null) return 'skip: channel not found';

		const normalizedFollow = this.buildNormalizedFollow(actor, channelId, activity);
		const rejectFollow = async (reason: string): Promise<string> => {
			if (channel.privateKeyPem && actor.inbox) {
				const content = this.apRendererService.addContext(this.apRendererService.renderChannelReject(normalizedFollow, channel));
				await this.queueService.deliver({ id: channel.id, actorType: 'channel' }, content, actor.inbox, false);
			}
			this.logger.info(`Rejected remote follow for channel ${channel.id} from ${actor.uri}: ${reason}`);
			return reason;
		};

		if (!this.isChannelFederatable(channel)) {
			return await rejectFollow('skip: channel federation disabled');
		}
		if (await this.isBlocked(channel.id, actor)) {
			return await rejectFollow('skip: actor blocked by channel');
		}

		const readyChannel = await this.ensureChannelKeypair(channel);
		try {
			await this.channelFollowingsRepository.insert({
				id: this.idService.gen(),
				followerId: actor.id,
				followeeId: readyChannel.id,
			});
		} catch (err) {
			if (!isDuplicateKeyValueError(err)) throw err;
		}

		if (actor.inbox) {
			const content = this.apRendererService.addContext(this.apRendererService.renderChannelAccept(normalizedFollow, readyChannel));
			await this.queueService.deliver({ id: readyChannel.id, actorType: 'channel' }, content, actor.inbox, false);
		}
		this.logger.info(`Accepted remote follow for channel ${readyChannel.id} (@${readyChannel.handle}) from ${actor.uri}`);
		return 'ok: channel followed';
	}

	@bindThis
	public async handleRemoteUndoFollow(actor: MiRemoteUser, channelId: MiChannel['id']): Promise<string> {
		const res = await this.channelFollowingsRepository.delete({
			followerId: actor.id,
			followeeId: channelId,
		});
		const removed = Boolean(res.affected && res.affected > 0);
		this.logger.info(`Remote undo follow for channel ${channelId} from ${actor.uri}: ${removed ? 'unfollowed' : 'not following'}`);
		return removed ? 'ok: channel unfollowed' : 'skip: not following channel';
	}

	@bindThis
	public async resolveTargetChannelForInboundNote(
		actor: MiRemoteUser,
		note: IPost,
		reply: MiNote | null,
		visibility?: MiNote['visibility'],
	): Promise<MiChannel | null> {
		if (!this.isGloballyEnabled()) return null;
		if (visibility != null && visibility !== 'public' && visibility !== 'home') return null;

		const candidateIds = new Set<string>();
		for (const uri of [...getApIds(note.audience), ...getApIds(note.to), ...getApIds(note.cc)]) {
			const id = this.parseLocalChannelIdFromUri(uri);
			if (id) candidateIds.add(id);
		}
		for (const tag of toArray(note.tag ?? [])) {
			if (tag?.type === 'Mention' && typeof tag.href === 'string') {
				const id = this.parseLocalChannelIdFromUri(tag.href);
				if (id) candidateIds.add(id);
			}
		}
		if (reply?.channelId) candidateIds.add(reply.channelId);
		if (candidateIds.size === 0) return null;

		// Prefer the reply's channel when replying inside a channel thread, otherwise first explicit target.
		const targetId = reply?.channelId && candidateIds.has(reply.channelId)
			? reply.channelId
			: candidateIds.values().next().value!;

		const channel = await this.channelsRepository.findOneBy({ id: targetId });
		if (channel == null || !this.isChannelFederatable(channel)) return null;
		if (actor.uri && actor.uri === this.genChannelUri(channel.id)) return null;
		if (await this.isBlocked(channel.id, actor)) return null;

		if (channel.postPolicy === 'local_only') return null;
		if (channel.postPolicy === 'followers') {
			const isFollower = await this.channelFollowingsRepository.exists({
				where: { followeeId: channel.id, followerId: actor.id },
			});
			if (!isFollower) return null;
		}

		return channel;
	}

	@bindThis
	public async collectRemoteFollowerInboxes(
		channelId: MiChannel['id'],
		author?: Pick<MiUser, 'id' | 'host'>,
	): Promise<Map<string, boolean>> {
		const rows = await this.channelFollowingsRepository.createQueryBuilder('cf')
			.innerJoin('user', 'u', 'u.id = cf."followerId"')
			.select('u.inbox', 'inbox')
			.addSelect('u."sharedInbox"', 'sharedInbox')
			.where('cf."followeeId" = :channelId', { channelId })
			.andWhere('u.host IS NOT NULL')
			.andWhere('u."isSuspended" = FALSE')
			.getRawMany<{ inbox: string | null; sharedInbox: string | null }>();

		const inboxes = new Map<string, boolean>();
		for (const row of rows) {
			if (row.sharedInbox) {
				inboxes.set(row.sharedInbox, true);
			} else if (row.inbox && !inboxes.has(row.inbox)) {
				inboxes.set(row.inbox, false);
			}
		}

		if (author && author.host == null && this.followingsRepository) {
			const authorSharedRows = await this.followingsRepository.createQueryBuilder('f')
				.select('DISTINCT f."followerSharedInbox"', 'sharedInbox')
				.where('f."followeeId" = :authorId', { authorId: author.id })
				.andWhere('f."followerHost" IS NOT NULL')
				.andWhere('f."isFollowerHibernated" = FALSE')
				.andWhere('f."followerSharedInbox" IS NOT NULL')
				.getRawMany<{ sharedInbox: string | null }>();
			for (const row of authorSharedRows) {
				if (row.sharedInbox && !inboxes.has(row.sharedInbox)) {
					inboxes.set(row.sharedInbox, true);
				}
			}
		}
		return inboxes;
	}

	@bindThis
	public async collectFederatedChannelInboxes(channelId: MiChannel['id']): Promise<Map<string, boolean>> {
		if (!this.isGloballyEnabled()) return new Map();
		const channel = await this.channelsRepository.findOne({ where: { id: channelId }, select: { id: true, federationEnabled: true } });
		if (channel == null || !channel.federationEnabled) return new Map();
		return this.collectRemoteFollowerInboxes(channel.id);
	}

	@bindThis
	public async announceNoteToFollowers(
		channel: MiChannel,
		note: MiNote,
		author?: Pick<MiUser, 'id' | 'uri' | 'host' | 'inbox' | 'sharedInbox'>,
	): Promise<void> {
		if (!this.isChannelFederatable(channel)) return;
		if (note.localOnly || !['public', 'home'].includes(note.visibility)) return;
		if (isRenote(note) && !isQuote(note)) return;

		const channelUri = this.genChannelUri(channel.id);
		if (author?.uri === channelUri) return;

		// Prevent duplicate Announce bursts across retries or federation loops.
		const dedupKey = `pari:ap:ch:ann:${channel.id}:${note.id}`;
		const acquired = await this.redisClient.set(dedupKey, '1', 'EX', ANNOUNCE_DEDUP_TTL_SEC, 'NX');
		if (acquired !== 'OK') return;

		const readyChannel = await this.ensureChannelKeypair(channel);
		const inboxes = await this.collectRemoteFollowerInboxes(
			readyChannel.id,
			note.visibility === 'public' ? author : undefined,
		);
		if (inboxes.size === 0) {
			this.logger.debug(`Skipped channel Announce for note ${note.id} in channel ${readyChannel.id}: no remote target inboxes`);
			return;
		}

		const authorUri = author?.host != null
			? author.uri ?? undefined
			: `${this.config.url}/users/${note.userId}`;
		const announce = this.apRendererService.addContext(
			this.apRendererService.renderChannelAnnounce(readyChannel, note, authorUri, new Date()),
		);
		this.logger.info(`Announcing note ${note.id} for channel ${readyChannel.id} (@${readyChannel.handle}) to ${inboxes.size} inbox(es)`);
		await this.queueService.deliverMany({ id: readyChannel.id, actorType: 'channel' }, announce, inboxes);
	}

	@bindThis
	public async undoAnnounceNote(
		channel: MiChannel,
		note: Pick<MiNote, 'id' | 'uri' | 'userId'> & Partial<Pick<MiNote, 'userHost' | 'visibility' | 'localOnly' | 'renoteId' | 'text' | 'cw' | 'replyId' | 'fileIds' | 'hasPoll'>>,
		author?: Pick<MiUser, 'id' | 'uri' | 'host'>,
	): Promise<void> {
		if (!this.isGloballyEnabled() || !channel.federationEnabled || !channel.privateKeyPem) return;
		const noteLike = note as MiNote;
		if (note.localOnly || (note.visibility != null && !['public', 'home'].includes(note.visibility))) return;
		if (isRenote(noteLike) && !isQuote(noteLike)) return;

		await this.redisClient.del(`pari:ap:ch:ann:${channel.id}:${note.id}`).catch(() => {});

		const effectiveAuthor = author ?? { id: note.userId, host: note.userHost ?? null };
		const inboxes = await this.collectRemoteFollowerInboxes(
			channel.id,
			note.visibility === 'public' ? effectiveAuthor : undefined,
		);
		if (inboxes.size === 0) return;

		const authorUri = effectiveAuthor.host != null
			? author?.uri ?? undefined
			: `${this.config.url}/users/${note.userId}`;
		const announce = this.apRendererService.renderChannelAnnounce(channel, note, authorUri);
		const undo = this.apRendererService.addContext(this.apRendererService.renderChannelUndo(announce, channel));
		await this.queueService.deliverMany({ id: channel.id, actorType: 'channel' }, undo, inboxes);
	}

	@bindThis
	public async broadcastChannelUpdate(channel: MiChannel): Promise<void> {
		if (!this.isChannelFederatable(channel)) return;
		const readyChannel = await this.ensureChannelKeypair(channel);
		const inboxes = await this.collectRemoteFollowerInboxes(readyChannel.id);
		if (inboxes.size === 0) return;

		const group = await this.apRendererService.renderGroup(readyChannel);
		const update = this.apRendererService.addContext(this.apRendererService.renderChannelUpdate(group, readyChannel));
		await this.queueService.deliverMany({ id: readyChannel.id, actorType: 'channel' }, update, inboxes);
	}

	@bindThis
	public async removeNoteFromChannel(channel: MiChannel, note: MiNote): Promise<void> {
		if (note.channelId !== channel.id) return;
		const notePatch: Partial<MiNote> = {
			channelId: null,
			...(note.visibility === 'specified' ? { visibleUserIds: [] } : {}),
		};
		const res = await this.notesRepository.update({ id: note.id, channelId: channel.id }, notePatch);
		if (res.affected === 1) {
			if (note.visibility === 'public' || note.visibility === 'home') {
				await this.channelsRepository.createQueryBuilder()
					.update()
					.set({ notesCount: () => 'GREATEST("notesCount" - 1, 0)' })
					.where('id = :id', { id: channel.id })
					.execute();
			}
			if (Array.isArray(channel.pinnedNoteIds) && channel.pinnedNoteIds.includes(note.id)) {
				const nextPinned = channel.pinnedNoteIds.filter(id => id !== note.id);
				await this.channelsRepository.update({ id: channel.id }, { pinnedNoteIds: nextPinned });
			}
			if (note.hasPoll && this.pollsRepository) {
				await this.pollsRepository.update({ noteId: note.id, channelId: channel.id }, { channelId: null }).catch(() => {});
			}
			await Promise.all([
				this.fanoutTimelineService?.remove(`channelTimeline:${channel.id}`, note.id).catch(() => {}),
				this.fanoutTimelineService?.remove(`userTimelineWithChannel:${note.userId}`, note.id).catch(() => {}),
				this.featuredService?.removeInChannelNoteFromRanking(channel.id, note.id).catch(() => {}),
			]);
			const author = note.userHost != null
				? (await this.usersRepository.findOne({ where: { id: note.userId }, select: { id: true, uri: true, host: true } })) ?? undefined
				: { id: note.userId, uri: null, host: null };
			await this.undoAnnounceNote(channel, note, author).catch(err => {
				this.logger.warn(`Failed to undo channel Announce for note ${note.id}: ${err}`);
			});
		}
	}

	@bindThis
	public async addBlock(
		channel: MiChannel,
		params: { userId?: MiUser['id'] | null; host?: string | null },
	): Promise<MiChannelBlock> {
		const userId = params.userId ?? null;
		const host = params.host ? this.utilityService.toPuny(params.host.trim().toLowerCase()) : null;
		if ((userId == null && host == null) || (userId != null && host != null)) {
			throw new IdentifiableError('f1e02b49-415d-4f88-a76f-98e57c6f2d06', 'Provide either userId or host.');
		}
		if (userId != null && userId === channel.userId) {
			throw new IdentifiableError('f1e02b49-415d-4f88-a76f-98e57c6f2d07', 'Cannot block channel owner.');
		}

		const existing = await this.channelBlocksRepository.findOneBy(
			userId ? { channelId: channel.id, userId } : { channelId: channel.id, host: host! },
		);
		if (existing) return existing;

		const created = await this.channelBlocksRepository.insertOne({
			id: this.idService.gen(),
			channelId: channel.id,
			userId,
			host,
		});

		// Remove blocked user / host followers from channel_following so they stop receiving broadcasts.
		if (userId) {
			await this.channelFollowingsRepository.delete({ followeeId: channel.id, followerId: userId });
			await this.channelFollowingService?.userFollowingChannelsCache.delete(userId).catch(() => {});
			this.globalEventService?.publishInternalEvent('unfollowChannel', { userId, channelId: channel.id });
		} else if (host) {
			await this.channelFollowingsRepository.createQueryBuilder()
				.delete()
				.where('"followeeId" = :channelId', { channelId: channel.id })
				.andWhere('"followerId" IN (SELECT id FROM "user" WHERE host = :host)', { host })
				.execute();
		}
		return created;
	}

	@bindThis
	public async removeBlock(channelId: MiChannel['id'], blockId: MiChannelBlock['id']): Promise<boolean> {
		const res = await this.channelBlocksRepository.delete({ id: blockId, channelId });
		return (res.affected ?? 0) > 0;
	}

	@bindThis
	public async listBlocks(channelId: MiChannel['id']): Promise<MiChannelBlock[]> {
		return await this.channelBlocksRepository.find({
			where: { channelId },
			order: { id: 'DESC' },
		});
	}
}
