/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import * as Bull from 'bullmq';
import { In } from 'typeorm';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { UserFollowingService } from '@/core/UserFollowingService.js';
import { ChannelFederationService } from '@/core/ChannelFederationService.js';
import { ReactionService } from '@/core/ReactionService.js';
import { RelayService } from '@/core/RelayService.js';
import { NotePiningService } from '@/core/NotePiningService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { NoteDeleteService } from '@/core/NoteDeleteService.js';
import { NoteCreateService } from '@/core/NoteCreateService.js';
import { NOTE_HISTORY_LIMIT_ERROR_ID, NOTE_NO_CONTENT_ERROR_ID, NOTE_NOT_FOUND_ERROR_ID } from '@/core/NoteUpdateService.js';
import { acquireApObjectLock } from '@/misc/distributed-lock.js';
import { concat, toArray, toSingle, unique } from '@/misc/prelude/array.js';
import type Logger from '@/logger.js';
import { IdService } from '@/core/IdService.js';
import { StatusError } from '@/misc/status-error.js';
import { UtilityService } from '@/core/UtilityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { QueueService } from '@/core/QueueService.js';
import type { ChannelsRepository, UsersRepository, NotesRepository, FollowingsRepository, FollowRequestsRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import type { MiRemoteUser } from '@/models/User.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { AbuseReportService } from '@/core/AbuseReportService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { ApiError } from '@/server/api/error.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import {
	getApHrefNullable, getApId, getApIds, getApType, isAccept, isActor, isAdd, isAnnounce, isBlock,
	isCollection, isCollectionOrOrderedCollection, isCreate, isDelete, isFlag, isFollow, isLike,
	isMove, isPost, isReject, isRemove, isTombstone, isUndo, isUpdate, validActor, validPost,
} from './type.js';
import { ApNoteService } from './models/ApNoteService.js';
import { ApLoggerService } from './ApLoggerService.js';
import { ApDbResolverService } from './ApDbResolverService.js';
import { ApResolverService } from './ApResolverService.js';
import { ApAudienceService } from './ApAudienceService.js';
import { ApPersonService } from './models/ApPersonService.js';
import { ApQuestionService } from './models/ApQuestionService.js';
import type { Resolver } from './ApResolverService.js';
import type {
	IAccept, IAdd, IAnnounce, IBlock, ICreate, IDelete, IFlag, IFollow, ILike,
	IObject, IReject, IRemove, IUndo, IUpdate, IMove, IPost,
} from './type.js';

function isRoutineRemoteFetchError(err: unknown): boolean {
	if (err instanceof StatusError) {
		return !err.isRetryable || err.statusCode === 429;
	}
	return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

function isPermanentQuestionValidationError(err: unknown): boolean {
	if (err instanceof StatusError && !err.isRetryable) {
		return true;
	}
	return err instanceof Error
		&& /^(?:uri is null|uri points local|Question is not registered|object is not a Question|Refusing to ingest update|invalid apChoices|invalid newCount)/.test(err.message);
}

@Injectable()
export class ApInboxService {
	private logger: Logger;
	private readonly staleActorRefreshes = new Set<string>();

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.followRequestsRepository) private followRequestsRepository: FollowRequestsRepository,
		private userEntityService: UserEntityService,
		private noteEntityService: NoteEntityService,
		private utilityService: UtilityService,
		private idService: IdService,
		private abuseReportService: AbuseReportService,
		private userFollowingService: UserFollowingService,
		private apAudienceService: ApAudienceService,
		private reactionService: ReactionService,
		private relayService: RelayService,
		private notePiningService: NotePiningService,
		private userBlockingService: UserBlockingService,
		private noteCreateService: NoteCreateService,
		private noteDeleteService: NoteDeleteService,
		private apResolverService: ApResolverService,
		private apDbResolverService: ApDbResolverService,
		private apLoggerService: ApLoggerService,
		private apNoteService: ApNoteService,
		private apPersonService: ApPersonService,
		private apQuestionService: ApQuestionService,
		private queueService: QueueService,
		private globalEventService: GlobalEventService,
		@Optional() @Inject(DI.channelsRepository) private channelsRepository?: ChannelsRepository,
		@Optional() private channelFederationService?: ChannelFederationService,
	) {
		this.logger = this.apLoggerService.logger;
	}

	private logWarn(msg: string): void {
		const warnFn = this.logger.warn ?? this.logger.debug ?? this.logger.error;
		warnFn?.call(this.logger, msg);
	}

	private async resolveActivityObject(activity: { object: IObject | string }, resolver?: Resolver): Promise<{ resolver: Resolver; object: IObject }> {
		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const object = await resolver.resolve(activity.object).catch(err => {
			if (isRoutineRemoteFetchError(err)) {
				this.logWarn(`Resolution failed: ${err}`);
			} else {
				this.logger.error(`Resolution failed: ${err}`);
			}
			throw err;
		});
		return { resolver, object };
	}

	@bindThis
	public async performActivity(actor: MiRemoteUser, activity: IObject, resolver?: Resolver): Promise<string | void> {
		let result = undefined as string | void;
		if (isCollectionOrOrderedCollection(activity)) {
			const results = [] as [string, string | void][];
			// eslint-disable-next-line no-param-reassign
			resolver ??= await this.apResolverService.createResolver();
			const items = toArray(isCollection(activity) ? activity.items : activity.orderedItems);
			if (items.length >= resolver.getRecursionLimit()) {
				throw new Error(`skipping activity: collection would surpass recursion limit: ${this.utilityService.extractDbHost(actor.uri)}`);
			}
			for (const item of items) {
				if (item == null || (typeof item !== 'string' && typeof item !== 'object')) {
					this.logger.debug('skipping activity: activity id is null or mismatching');
					continue;
				}
				let itemId = typeof item === 'string'
					? item
					: (typeof item.id === 'string' ? item.id : '<anonymous>');
				try {
					const act = await resolver.resolve(item);
					if (act?.id == null || typeof act.id !== 'string' || this.utilityService.extractDbHost(act.id) !== this.utilityService.extractDbHost(actor.uri)) {
						this.logger.debug('skipping activity: activity id is null or mismatching');
						continue;
					}
					itemId = act.id;
					results.push([itemId, await this.performOneActivity(actor, act, resolver)]);
				} catch (err) {
					if (err instanceof IdentifiableError || err instanceof ApiError || err instanceof Bull.UnrecoverableError) {
						this.logWarn(String(err));
						results.push([itemId, `skip: ${err.message}`]);
						continue;
					}
					if (err instanceof StatusError && !err.isRetryable) {
						this.logWarn(String(err));
						results.push([itemId, `skip: ${err.statusCode}`]);
						continue;
					}
					if (isRoutineRemoteFetchError(err)) {
						this.logWarn(String(err));
					} else if (err instanceof Error || typeof err === 'string') {
						this.logger.error(err);
					}
					throw err;
				}
			}
			if (results.some(([, reason]) => reason != null && !reason.startsWith('ok'))) {
				result = results.map(([id, reason]) => `${id}: ${reason}`).join('\n');
			}
		} else {
			result = await this.performOneActivity(actor, activity, resolver);
		}

		const actorUri = actor.uri;
		if (actorUri && !this.staleActorRefreshes.has(actorUri)
			&& (actor.lastFetchedAt == null || Date.now() - actor.lastFetchedAt.getTime() > 1000 * 60 * 60 * 24)) {
			this.staleActorRefreshes.add(actorUri);
			setImmediate(async () => {
				try {
					// 同一ユーザーの情報を再度処理するので、使用済みのresolverを再利用してはいけない
					await this.apPersonService.updatePerson(actorUri);
				} catch (err) {
					if (isRoutineRemoteFetchError(err)) {
						this.logWarn(`Failed to refresh remote actor ${actorUri}: ${err}`);
					} else {
						this.logger.error(err instanceof Error || typeof err === 'string' ? err : new Error('Stale actor refresh failed', { cause: err }));
					}
				} finally {
					this.staleActorRefreshes.delete(actorUri);
				}
			});
		}
		return result;
	}

	@bindThis
	public async performOneActivity(actor: MiRemoteUser, activity: IObject, resolver?: Resolver): Promise<string | void> {
		if (actor.isSuspended) return;
		if (isCreate(activity)) return await this.create(actor, activity, resolver);
		if (isDelete(activity)) return await this.delete(actor, activity);
		if (isUpdate(activity)) return await this.update(actor, activity, resolver);
		if (isFollow(activity)) return await this.follow(actor, activity);
		if (isAccept(activity)) return await this.handleFollowResponse(actor, activity, true, resolver);
		if (isReject(activity)) return await this.handleFollowResponse(actor, activity, false, resolver);
		if (isAdd(activity)) return await this.handleFeaturedPin(actor, activity, 'add', resolver);
		if (isRemove(activity)) return await this.handleFeaturedPin(actor, activity, 'remove', resolver);
		if (isAnnounce(activity)) return await this.announce(actor, activity, resolver);
		if (isLike(activity)) return await this.like(actor, activity);
		if (isUndo(activity)) return await this.undo(actor, activity, resolver);
		if (isBlock(activity)) return await this.block(actor, activity);
		if (isFlag(activity)) return await this.flag(actor, activity);
		if (isMove(activity)) return await this.move(actor, activity, resolver);
		return `unrecognized activity type: ${activity.type}`;
	}

	@bindThis
	private async follow(actor: MiRemoteUser, activity: IFollow): Promise<string> {
		const followee = await this.apDbResolverService.getUserFromApId(activity.object);
		if (followee == null) {
			const channelId = this.channelFederationService?.parseLocalChannelIdFromUri(activity.object);
			if (channelId && this.channelFederationService) {
				return await this.channelFederationService.handleRemoteFollow(actor, channelId, activity);
			}
			return 'skip: followee not found';
		}
		if (followee.host != null) return 'skip: フォローしようとしているユーザーはローカルユーザーではありません';
		await this.userFollowingService.follow(actor, followee, { requestId: activity.id });
		return 'ok';
	}

	@bindThis
	private async like(actor: MiRemoteUser, activity: ILike): Promise<string> {
		const targetUri = getApId(activity.object);
		const note = await this.apNoteService.fetchNote(targetUri);
		if (!note) return `skip: target note not found ${targetUri}`;

		await this.apNoteService.extractEmojis(activity.tag ?? [], actor.host).catch(() => null);
		try {
			await this.reactionService.create(actor, note, activity._misskey_reaction ?? activity.content ?? activity.name);
			return 'ok';
		} catch (err) {
			if (err instanceof IdentifiableError && err.id === '51c42bb4-931a-456b-bff7-e5a8a70dd298') return 'skip: already reacted';
			throw err;
		}
	}

	@bindThis
	private async handleFollowResponse(actor: MiRemoteUser, activity: IAccept | IReject, accept: boolean, resolver?: Resolver): Promise<string> {
		this.logger.info(`${accept ? 'Accept' : 'Reject'}: ${activity.id ?? activity}`);
		const { object } = await this.resolveActivityObject(activity, resolver);
		if (!isFollow(object)) return `skip: Unknown ${accept ? 'Accept' : 'Reject'} type: ${getApType(object)}`;

		const follower = await this.apDbResolverService.getUserFromApId(object.actor);
		if (follower == null) return 'skip: follower not found';
		const match = object.id?.match(/follow-relay\/(\w+)/);
		if (accept) {
			if (follower.host != null) return 'skip: follower is not a local user';
			if (match) return await this.relayService.relayAccepted(match[1], actor);
			await this.userFollowingService.acceptFollowRequest(actor, follower);
			return 'ok';
		}
		if (!this.userEntityService.isLocalUser(follower)) return 'skip: follower is not a local user';
		if (match) return await this.relayService.relayRejected(match[1], actor);
		await this.userFollowingService.remoteReject(actor, follower);
		return 'ok';
	}

	@bindThis
	private async handleFeaturedPin(actor: MiRemoteUser, activity: IAdd | IRemove, mode: 'add' | 'remove', resolver?: Resolver): Promise<string | void> {
		if (actor.uri !== getApId(activity.actor)) return 'invalid actor';
		if (activity.target == null) return 'target is null';
		if (activity.target !== actor.featured) return `unknown target: ${activity.target}`;
		const note = await this.apNoteService.resolveNote(activity.object, { resolver });
		if (note == null) return 'note not found';
		await (mode === 'add' ? this.notePiningService.addPinned(actor, note.id) : this.notePiningService.removePinned(actor, note.id));
	}

	@bindThis
	private async announce(actor: MiRemoteUser, activity: IAnnounce, resolver?: Resolver): Promise<string | void> {
		this.logger.info(`Announce: ${getApId(activity)}`);
		if (!activity.object) return 'skip: activity has no object property';
		if (getApId(activity.object).startsWith('bear:')) return 'skip: bearcaps url not supported.';

		const { object } = await this.resolveActivityObject(activity, resolver);
		return isPost(object) ? await this.announceNote(actor, activity, object) : `skip: unknown object type ${getApType(object)}`;
	}

	@bindThis
	private async announceNote(actor: MiRemoteUser, activity: IAnnounce, target: IPost, resolver?: Resolver): Promise<string | void> {
		if (actor.isSuspended) return;

		const fromRelay = await this.relayService.isRelayActor(actor);
		const uri = getApId(fromRelay ? target : activity);
		if (!this.utilityService.isFederationAllowedUri(uri)) return;

		const unlock = await acquireApObjectLock(this.redisClient, getApId(activity));
		try {
			if (await this.apNoteService.fetchNote(uri)) return;

			let renote;
			try {
				renote = await this.apNoteService.resolveNote(target, { resolver });
				if (renote == null) return 'announce target is null';
			} catch (err) {
				if (err instanceof StatusError && !err.isRetryable) return `Ignored announce target ${target.id} - ${err.statusCode}`;
				throw err;
			}

			if (fromRelay) {
				this.logger.info(`Publishing relay-delivered note: ${uri}`);
				this.globalEventService.publishNotesStream(await this.noteEntityService.pack(renote, null, { skipHide: true, withReactionAndUserPairCache: true }));
				return;
			}

			if (isRenote(renote) && !isQuote(renote)) {
				return 'skip: cannot renote pure renote';
			}

			if ((renote.userHost === null && renote.localOnly) || !await this.noteEntityService.isVisibleForMe(renote, actor.id)) {
				return 'skip: invalid actor for this activity';
			}

			this.logger.info(`Creating the (Re)Note: ${uri}`);
			const activityAudience = await this.apAudienceService.parseAudience(actor, activity.to, activity.cc, resolver);
			const createdAt = activity.published ? new Date(activity.published) : null;
			if (createdAt && createdAt < this.idService.parse(renote.id).date) return 'skip: malformed createdAt';

			await this.noteCreateService.create(actor, {
				createdAt,
				renote,
				visibility: activityAudience.visibility,
				visibleUsers: activityAudience.visibleUsers,
				uri,
			});
		} finally {
			await unlock();
		}
	}

	@bindThis
	private async block(actor: MiRemoteUser, activity: IBlock): Promise<string> {
		const blockee = await this.apDbResolverService.getUserFromApId(activity.object);
		if (blockee == null) return 'skip: blockee not found';
		if (blockee.host != null) return 'skip: ブロックしようとしているユーザーはローカルユーザーではありません';
		await this.userBlockingService.block(await this.usersRepository.findOneByOrFail({ id: actor.id }), await this.usersRepository.findOneByOrFail({ id: blockee.id }));
		return 'ok';
	}

	@bindThis
	private async create(actor: MiRemoteUser, activity: ICreate, resolver?: Resolver): Promise<string | void> {
		this.logger.info(`Create: ${getApId(activity)}`);
		if (!activity.object) return 'skip: activity has no object property';
		if (getApId(activity.object).startsWith('bear:')) return 'skip: bearcaps url not supported.';

		if (typeof activity.object === 'object') {
			const to = unique(concat([toArray(activity.to), toArray(activity.object.to)]));
			const cc = unique(concat([toArray(activity.cc), toArray(activity.object.cc)]));
			activity.to = activity.object.to = to;
			activity.cc = activity.object.cc = cc;
			if (!activity.object.attributedTo) activity.object.attributedTo = activity.actor;
		}

		const { resolver: res, object } = await this.resolveActivityObject(activity, resolver);
		if (isPost(object)) {
			await this.createNote(res, actor, object, false, activity);
		} else {
			return `Unknown type: ${getApType(object)}`;
		}
	}

	@bindThis
	private async createNote(resolver: Resolver, actor: MiRemoteUser, note: IObject, silent = false, _activity?: ICreate): Promise<string> {
		const uri = getApId(note);
		if (typeof note === 'object') {
			if (actor.uri !== note.attributedTo) return 'skip: actor.uri !== note.attributedTo';
			if (typeof note.id !== 'string') return 'skip: note.id is not a string';
			if (this.utilityService.extractDbHost(actor.uri) !== this.utilityService.extractDbHost(note.id)) {
				return 'skip: host in actor.uri !== note.id';
			}
		}

		const unlock = await acquireApObjectLock(this.redisClient, uri);
		try {
			const existing = await this.apNoteService.fetchNote(note);
			if (existing) {
				if (!silent && existing.channelId && !existing.localOnly && this.channelsRepository && this.channelFederationService) {
					const ch = await this.channelsRepository.findOneBy({ id: existing.channelId });
					if (ch && this.channelFederationService.isChannelFederatable(ch)) {
						void this.channelFederationService.announceNoteToFollowers(ch, existing, actor).catch(() => {});
					}
				}
				return 'skip: note exists';
			}
			await this.apNoteService.createNote(note, actor, resolver, silent);
			return 'ok';
		} catch (err) {
			if (err instanceof StatusError && !err.isRetryable) return `skip ${err.statusCode}`;
			throw err;
		} finally {
			await unlock();
		}
	}

	@bindThis
	private async delete(actor: MiRemoteUser, activity: IDelete): Promise<string> {
		if (actor.uri !== getApId(activity.actor)) return 'invalid actor';

		let formerType = typeof activity.object === 'string'
			? undefined
			: toSingle(isTombstone(activity.object) ? activity.object.formerType : activity.object.type);
		const uri = getApId(activity.object);
		if (!formerType) formerType = actor.uri === uri ? 'Person' : 'Note';

		if (validPost.includes(formerType)) return await this.deleteNote(actor, uri);
		if (validActor.includes(formerType)) return await this.deleteActor(actor, uri);
		return `Unknown type ${formerType}`;
	}

	@bindThis
	private async deleteActor(actor: MiRemoteUser, uri: string): Promise<string> {
		this.logger.info(`Deleting the Actor: ${uri}`);
		if (actor.uri !== uri) return `skip: delete actor ${actor.uri} !== ${uri}`;
		if (!await this.usersRepository.existsBy({ id: actor.id })) return 'skip: actor not found';

		const job = await this.queueService.createDeleteAccountJob(actor);
		await this.usersRepository.update({ id: actor.id }, { isDeleted: true });
		this.globalEventService.publishInternalEvent('remoteUserUpdated', { id: actor.id });
		return `ok: queued ${job.name} ${job.id}`;
	}

	@bindThis
	private async deleteNote(actor: MiRemoteUser, uri: string): Promise<string> {
		this.logger.info(`Deleting the Note: ${uri}`);
		const unlock = await acquireApObjectLock(this.redisClient, uri);
		try {
			const note = await this.apDbResolverService.getNoteFromApId(uri);
			if (note == null) return 'message not found';
			if (note.userId !== actor.id) return '投稿を削除しようとしているユーザーは投稿の作成者ではありません';
			await this.noteDeleteService.delete(actor, note);
			return 'ok: note deleted';
		} finally {
			await unlock();
		}
	}

	@bindThis
	private async flag(actor: MiRemoteUser, activity: IFlag): Promise<string> {
		const uris = getApIds(activity.object);
		const userIds = uris
			.filter(uri => uri.startsWith(this.config.url + '/users/'))
			.map(uri => uri.split('/').at(-1))
			.filter(x => x != null);
		const users = await this.usersRepository.findBy({ id: In(userIds) });
		if (users.length < 1) return 'skip';

		await this.abuseReportService.report([{
			targetUserId: users[0].id,
			targetUserHost: users[0].host,
			reporterId: actor.id,
			reporterHost: actor.host,
			comment: `${activity.content}\n${JSON.stringify(uris, null, 2)}`,
		}]);
		return 'ok';
	}

	@bindThis
	private async undo(actor: MiRemoteUser, activity: IUndo, resolver?: Resolver): Promise<string> {
		if (actor.uri !== getApId(activity.actor)) return 'invalid actor';
		this.logger.info(`Undo: ${activity.id ?? activity}`);
		const { object } = await this.resolveActivityObject(activity, resolver);

		if (isFollow(object)) return await this.undoFollow(actor, object);
		if (isBlock(object)) return await this.undoBlock(actor, object);
		if (isLike(object)) return await this.undoLike(actor, object);
		if (isAnnounce(object)) return await this.undoAnnounce(actor, object);
		if (isAccept(object)) return await this.undoAccept(actor, object);
		return `skip: unknown object type ${getApType(object)}`;
	}

	@bindThis
	private async undoAccept(actor: MiRemoteUser, activity: IAccept): Promise<string> {
		const follower = await this.apDbResolverService.getUserFromApId(activity.object);
		if (follower == null) return 'skip: follower not found';
		if (await this.followingsRepository.exists({ where: { followerId: follower.id, followeeId: actor.id } })) {
			await this.userFollowingService.unfollow(follower, actor);
			return 'ok: unfollowed';
		}
		return 'skip: フォローされていない';
	}

	@bindThis
	private async undoAnnounce(actor: MiRemoteUser, activity: IAnnounce): Promise<string> {
		const note = await this.notesRepository.findOneBy({ uri: getApId(activity), userId: actor.id });
		if (!note) return 'skip: no such Announce';
		await this.noteDeleteService.delete(actor, note);
		return 'ok: deleted';
	}

	@bindThis
	private async undoBlock(actor: MiRemoteUser, activity: IBlock): Promise<string> {
		const blockee = await this.apDbResolverService.getUserFromApId(activity.object);
		if (blockee == null) return 'skip: blockee not found';
		if (blockee.host != null) return 'skip: ブロック解除しようとしているユーザーはローカルユーザーではありません';
		await this.userBlockingService.unblock(await this.usersRepository.findOneByOrFail({ id: actor.id }), blockee);
		return 'ok';
	}

	@bindThis
	private async undoFollow(actor: MiRemoteUser, activity: IFollow): Promise<string> {
		const followee = await this.apDbResolverService.getUserFromApId(activity.object);
		if (followee == null) {
			const channelId = this.channelFederationService?.parseLocalChannelIdFromUri(activity.object);
			if (channelId && this.channelFederationService) {
				return await this.channelFederationService.handleRemoteUndoFollow(actor, channelId);
			}
			return 'skip: followee not found';
		}
		if (followee.host != null) return 'skip: フォロー解除しようとしているユーザーはローカルユーザーではありません';

		const where = { followerId: actor.id, followeeId: followee.id };
		const [requestExist, isFollowing] = await Promise.all([
			this.followRequestsRepository.exists({ where }),
			this.followingsRepository.exists({ where }),
		]);

		if (requestExist) {
			await this.userFollowingService.cancelFollowRequest(followee, actor);
			return 'ok: follow request canceled';
		}
		if (isFollowing) {
			await this.userFollowingService.unfollow(actor, followee);
			return 'ok: unfollowed';
		}
		return 'skip: リクエストもフォローもされていない';
	}

	@bindThis
	private async undoLike(actor: MiRemoteUser, activity: ILike): Promise<string> {
		const targetUri = getApId(activity.object);
		const note = await this.apNoteService.fetchNote(targetUri);
		if (!note) return `skip: target note not found ${targetUri}`;

		await this.reactionService.delete(actor, note).catch(e => {
			if (e.id === '60527ec9-b4cb-4a88-a6bd-32d3ad26817d') return;
			throw e;
		});
		return 'ok';
	}

	@bindThis
	private async update(actor: MiRemoteUser, activity: IUpdate, resolver?: Resolver): Promise<string> {
		if (actor.uri !== getApId(activity.actor)) return 'skip: invalid actor';
		this.logger.debug('Update');

		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		let object: IObject;
		try {
			object = await resolver.resolve(activity.object);
		} catch (err) {
			if (err instanceof StatusError && !err.isRetryable) return `skip: ${err.statusCode}`;
			if (isRoutineRemoteFetchError(err)) {
				this.logWarn(`Resolution failed: ${err}`);
			} else {
				this.logger.error(`Resolution failed: ${err}`);
			}
			throw err;
		}

		if (getApType(object) === 'Question' || isPost(object)) {
			const author = object.attributedTo == null ? undefined : toArray(object.attributedTo)[0];
			const authorUri = typeof author === 'string' ? author : author?.id;
			if (authorUri == null || actor.uri !== authorUri) return 'skip: actor does not match object author';
		}

		if (isActor(object)) {
			await this.apPersonService.updatePerson(actor.uri, resolver, object);
			return 'ok: Person updated';
		}
		if (getApType(object) === 'Question') {
			if (object.updated !== undefined) {
				try {
					const noteRes = await this.apNoteService.updateNote(object, resolver);
					if (typeof noteRes === 'string' && noteRes.startsWith('skip:')) {
						return noteRes;
					}
					return 'ok: Question updated';
				} catch (err) {
					if (err instanceof IdentifiableError) {
						return `skip: ${err.message}`;
					}
					if (err instanceof StatusError && !err.isRetryable) {
						return `skip: ${err.statusCode}`;
					}
					if (isPermanentQuestionValidationError(err)) {
						this.logWarn(`Skipped invalid Question update ${getApId(object)}: ${err}`);
						return `skip: ${err instanceof Error ? err.message : String(err)}`;
					}
					throw err;
				}
			}
			try {
				await this.apQuestionService.updateQuestion(object, actor, resolver);
			} catch (err) {
				if (isPermanentQuestionValidationError(err)) {
					this.logWarn(`Skipped invalid Question update ${getApId(object)}: ${err}`);
					return `skip: ${err instanceof Error ? err.message : String(err)}`;
				}
				throw err;
			}
			return 'ok: Question updated';
		}
		if (isPost(object)) {
			try {
				return await this.apNoteService.updateNote(object, resolver) ?? 'ok: Post updated';
			} catch (err) {
				if (err instanceof IdentifiableError) {
					return `skip: ${err.message}`;
				}
				if (err instanceof StatusError && !err.isRetryable) return `skip: ${err.statusCode}`;
				throw err;
			}
		}
		return `skip: Unknown type: ${getApType(object)}`;
	}

	@bindThis
	private async move(actor: MiRemoteUser, activity: IMove, resolver?: Resolver): Promise<string> {
		if (!getApHrefNullable(activity.target)) return 'skip: invalid activity target';
		return await this.apPersonService.updatePerson(actor.uri, resolver) ?? 'skip: nothing to do';
	}
}
