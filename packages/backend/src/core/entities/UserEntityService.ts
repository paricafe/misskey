/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import _Ajv from 'ajv';
import { ModuleRef } from '@nestjs/core';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { Packed } from '@/misc/json-schema.js';
import type { Promiseable } from '@/misc/prelude/await-all.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import { USER_ACTIVE_THRESHOLD, USER_ONLINE_THRESHOLD } from '@/const.js';
import type { MiLocalUser, MiPartialLocalUser, MiPartialRemoteUser, MiRemoteUser, MiUser } from '@/models/User.js';
import {
	birthdaySchema,
	descriptionSchema,
	localUsernameSchema,
	locationSchema,
	nameSchema,
	passwordSchema,
} from '@/models/User.js';
import type {
	BlockingsRepository,
	FollowingsRepository,
	FollowRequestsRepository,
	MiFollowing,
	MiMeta,
	MiUserNotePining,
	MiUserProfile,
	MutingsRepository,
	RenoteMutingsRepository,
	UserMemoRepository,
	UserNotePiningsRepository,
	UserProfilesRepository,
	UserSecurityKeysRepository,
	UsersRepository,
} from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { RoleService } from '@/core/RoleService.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { IdService } from '@/core/IdService.js';
import type { AnnouncementService } from '@/core/AnnouncementService.js';
import type { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { AvatarDecorationService } from '@/core/AvatarDecorationService.js';
import { CacheService } from '@/core/CacheService.js';
import { ChatService } from '@/core/ChatService.js';
import type { OnModuleInit } from '@nestjs/common';
import type { NoteEntityService } from './NoteEntityService.js';
import type { PageEntityService } from './PageEntityService.js';
import { toArray } from '@/misc/prelude/array.js';

const Ajv = _Ajv.default;
const ajv = new Ajv();

function isLocalUser(user: MiUser): user is MiLocalUser;
function isLocalUser<T extends { host: MiUser['host'] }>(user: T): user is (T & { host: null; });

function isLocalUser(user: MiUser | { host: MiUser['host'] }): boolean {
	return user.host == null;
}

function isRemoteUser(user: MiUser): user is MiRemoteUser;
function isRemoteUser<T extends { host: MiUser['host'] }>(user: T): user is (T & { host: string; });

function isRemoteUser(user: MiUser | { host: MiUser['host'] }): boolean {
	return !isLocalUser(user);
}

export type UserRelation = {
	id: MiUser['id']
	following: MiFollowing | null,
	isFollowing: boolean
	isFollowed: boolean
	hasPendingFollowRequestFromYou: boolean
	hasPendingFollowRequestToYou: boolean
	isBlocking: boolean
	isBlocked: boolean
	isMuted: boolean
	isRenoteMuted: boolean
};

@Injectable()
export class UserEntityService implements OnModuleInit {
	private apPersonService: ApPersonService;
	private noteEntityService: NoteEntityService;
	private pageEntityService: PageEntityService;
	private customEmojiService: CustomEmojiService;
	private announcementService: AnnouncementService;
	private roleService: RoleService;
	private federatedInstanceService: FederatedInstanceService;
	private idService: IdService;
	private avatarDecorationService: AvatarDecorationService;
	private cacheService: CacheService;
	private chatService: ChatService;

	constructor(
		private moduleRef: ModuleRef,

		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userSecurityKeysRepository)
		private userSecurityKeysRepository: UserSecurityKeysRepository,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		@Inject(DI.followRequestsRepository)
		private followRequestsRepository: FollowRequestsRepository,

		@Inject(DI.blockingsRepository)
		private blockingsRepository: BlockingsRepository,

		@Inject(DI.mutingsRepository)
		private mutingsRepository: MutingsRepository,

		@Inject(DI.renoteMutingsRepository)
		private renoteMutingsRepository: RenoteMutingsRepository,

		@Inject(DI.userNotePiningsRepository)
		private userNotePiningsRepository: UserNotePiningsRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.userMemosRepository)
		private userMemosRepository: UserMemoRepository,
	) {
	}

	onModuleInit() {
		this.apPersonService = this.moduleRef.get('ApPersonService');
		this.noteEntityService = this.moduleRef.get('NoteEntityService');
		this.pageEntityService = this.moduleRef.get('PageEntityService');
		this.customEmojiService = this.moduleRef.get('CustomEmojiService');
		this.announcementService = this.moduleRef.get('AnnouncementService');
		this.roleService = this.moduleRef.get('RoleService');
		this.federatedInstanceService = this.moduleRef.get('FederatedInstanceService');
		this.idService = this.moduleRef.get('IdService');
		this.avatarDecorationService = this.moduleRef.get('AvatarDecorationService');
		this.cacheService = this.moduleRef.get('CacheService');
		this.chatService = this.moduleRef.get('ChatService');
	}

	public validateLocalUsername = ajv.compile(localUsernameSchema);
	public validatePassword = ajv.compile(passwordSchema);
	public validateName = ajv.compile(nameSchema);
	public validateDescription = ajv.compile(descriptionSchema);
	public validateLocation = ajv.compile(locationSchema);
	public validateBirthday = ajv.compile(birthdaySchema);

	public isLocalUser = isLocalUser;
	public isRemoteUser = isRemoteUser;

	@bindThis
	public async getRelation(me: MiUser['id'], target: MiUser['id']): Promise<UserRelation> {
		const [
			following,
			isFollowed,
			hasPendingFollowRequestFromYou,
			hasPendingFollowRequestToYou,
			isBlocking,
			isBlocked,
			isMuted,
			isRenoteMuted,
		] = await Promise.all([
			this.followingsRepository.findOneBy({
				followerId: me,
				followeeId: target,
			}),
			this.followingsRepository.exists({
				where: {
					followerId: target,
					followeeId: me,
				},
			}),
			this.followRequestsRepository.exists({
				where: {
					followerId: me,
					followeeId: target,
				},
			}),
			this.followRequestsRepository.exists({
				where: {
					followerId: target,
					followeeId: me,
				},
			}),
			this.cacheService?.userBlockingCache
				? this.cacheService.userBlockingCache.fetch(me).then(set => set.has(target))
				: this.blockingsRepository.exists({
					where: {
						blockerId: me,
						blockeeId: target,
					},
				}),
			this.cacheService?.userBlockedCache
				? this.cacheService.userBlockedCache.fetch(me).then(set => set.has(target))
				: this.blockingsRepository.exists({
					where: {
						blockerId: target,
						blockeeId: me,
					},
				}),
			this.cacheService?.userMutingsCache
				? this.cacheService.userMutingsCache.fetch(me).then(set => set.has(target))
				: this.mutingsRepository.exists({
					where: {
						muterId: me,
						muteeId: target,
					},
				}),
			this.cacheService?.renoteMutingsCache
				? this.cacheService.renoteMutingsCache.fetch(me).then(set => set.has(target))
				: this.renoteMutingsRepository.exists({
					where: {
						muterId: me,
						muteeId: target,
					},
				}),
		]);

		return {
			id: target,
			following,
			isFollowing: following != null,
			isFollowed,
			hasPendingFollowRequestFromYou,
			hasPendingFollowRequestToYou,
			isBlocking,
			isBlocked,
			isMuted,
			isRenoteMuted,
		};
	}

	@bindThis
	public async getRelations(me: MiUser['id'], targets: MiUser['id'][]): Promise<Map<MiUser['id'], UserRelation>> {
		if (targets.length === 0) return new Map();

		const [
			followers,
			followees,
			followersRequests,
			followeesRequests,
			blockers,
			blockees,
			muters,
			renoteMuters,
		] = await Promise.all([
			this.followingsRepository.findBy({ followerId: me, followeeId: In(targets) })
				.then(f => new Map(f.map(it => [it.followeeId, it]))),
			this.followingsRepository.createQueryBuilder('f')
				.select('f.followerId')
				.where('f.followeeId = :me', { me })
				.andWhere('f.followerId IN (:...targets)', { targets })
				.getRawMany<{ f_followerId: string }>()
				.then(it => new Set(it.map(it => it.f_followerId))),
			this.followRequestsRepository.createQueryBuilder('f')
				.select('f.followeeId')
				.where('f.followerId = :me', { me })
				.andWhere('f.followeeId IN (:...targets)', { targets })
				.getRawMany<{ f_followeeId: string }>()
				.then(it => new Set(it.map(it => it.f_followeeId))),
			this.followRequestsRepository.createQueryBuilder('f')
				.select('f.followerId')
				.where('f.followeeId = :me', { me })
				.andWhere('f.followerId IN (:...targets)', { targets })
				.getRawMany<{ f_followerId: string }>()
				.then(it => new Set(it.map(it => it.f_followerId))),
			this.cacheService?.userBlockingCache
				? this.cacheService.userBlockingCache.fetch(me)
				: this.blockingsRepository.createQueryBuilder('b')
					.select('b.blockeeId')
					.where('b.blockerId = :me', { me })
					.andWhere('b.blockeeId IN (:...targets)', { targets })
					.getRawMany<{ b_blockeeId: string }>()
					.then(it => new Set(it.map(it => it.b_blockeeId))),
			this.cacheService?.userBlockedCache
				? this.cacheService.userBlockedCache.fetch(me)
				: this.blockingsRepository.createQueryBuilder('b')
					.select('b.blockerId')
					.where('b.blockeeId = :me', { me })
					.andWhere('b.blockerId IN (:...targets)', { targets })
					.getRawMany<{ b_blockerId: string }>()
					.then(it => new Set(it.map(it => it.b_blockerId))),
			this.cacheService?.userMutingsCache
				? this.cacheService.userMutingsCache.fetch(me)
				: this.mutingsRepository.createQueryBuilder('m')
					.select('m.muteeId')
					.where('m.muterId = :me', { me })
					.andWhere('m.muteeId IN (:...targets)', { targets })
					.getRawMany<{ m_muteeId: string }>()
					.then(it => new Set(it.map(it => it.m_muteeId))),
			this.cacheService?.renoteMutingsCache
				? this.cacheService.renoteMutingsCache.fetch(me)
				: this.renoteMutingsRepository.createQueryBuilder('m')
					.select('m.muteeId')
					.where('m.muterId = :me', { me })
					.andWhere('m.muteeId IN (:...targets)', { targets })
					.getRawMany<{ m_muteeId: string }>()
					.then(it => new Set(it.map(it => it.m_muteeId))),
		]);

		return new Map(
			targets.map(target => {
				const following = followers.get(target) ?? null;

				return [
					target,
					{
						id: target,
						following: following,
						isFollowing: following != null,
						isFollowed: followees.has(target),
						hasPendingFollowRequestFromYou: followersRequests.has(target),
						hasPendingFollowRequestToYou: followeesRequests.has(target),
						isBlocking: blockers.has(target),
						isBlocked: blockees.has(target),
						isMuted: muters.has(target),
						isRenoteMuted: renoteMuters.has(target),
					},
				];
			}),
		);
	}

	@bindThis
	public async getHasUnreadAntenna(userId: MiUser['id']): Promise<boolean> {
		return false;
	}

	@bindThis
	public async getNotificationsInfo(userId: MiUser['id']): Promise<{
		hasUnread: boolean;
		unreadCount: number;
	}> {
		const response = {
			hasUnread: false,
			unreadCount: 0,
		};

		const latestReadNotificationId = await this.redisClient.get(`latestReadNotification:${userId}`);

		if (!latestReadNotificationId) {
			response.unreadCount = await this.redisClient.xlen(`notificationTimeline:${userId}`);
		} else {
			const latestNotificationIdsRes = await this.redisClient.xrevrange(
				`notificationTimeline:${userId}`,
				'+',
				latestReadNotificationId,
			);

			response.unreadCount = (latestNotificationIdsRes.length - 1 >= 0) ? latestNotificationIdsRes.length - 1 : 0;
		}

		if (response.unreadCount > 0) {
			response.hasUnread = true;
		}

		return response;
	}

	@bindThis
	public async getPendingReceivedFollowRequestsCount(userId: MiUser['id']): Promise<number> {
		return await this.followRequestsRepository.countBy({
			followeeId: userId,
		});
	}

	@bindThis
	public async getHasPendingReceivedFollowRequest(userId: MiUser['id']): Promise<boolean> {
		const count = await this.getPendingReceivedFollowRequestsCount(userId);

		return count > 0;
	}

	@bindThis
	public getOnlineStatus(user: MiUser): 'unknown' | 'online' | 'active' | 'offline' {
		if (user.hideOnlineStatus) return 'unknown';
		if (user.lastActiveDate == null) return 'unknown';
		const elapsed = Date.now() - user.lastActiveDate.getTime();
		return (
			elapsed < USER_ONLINE_THRESHOLD ? 'online' :
			elapsed < USER_ACTIVE_THRESHOLD ? 'active' :
			'offline'
		);
	}

	@bindThis
	public getIdenticonUrl(user: MiUser): string {
		if ((user.host == null || user.host === this.config.host) && user.username.includes('.') && this.meta.iconUrl) {
			return this.meta.iconUrl;
		} else {
			return `${this.config.url}/identicon/${user.username.toLowerCase()}@${user.host ?? this.config.host}`;
		}
	}

	@bindThis
	public getUserUri(user: MiLocalUser | MiPartialLocalUser | MiRemoteUser | MiPartialRemoteUser): string {
		return this.isRemoteUser(user)
			? user.uri : this.genLocalUserUri(user.id);
	}

	@bindThis
	public genLocalUserUri(userId: string): string {
		return `${this.config.url}/users/${userId}`;
	}

	@bindThis
	private async getRemoteUserDecorations(user: { id: MiUser['id']; host: string }) {
		if (!this.config.avatarDecorationAllowedHosts?.includes(user.host)) return [];
		const cache = this.cacheService.pariRemoteUserDecorationsCache;
		const memCached = cache.getFromMemory?.(user.id);
		if (memCached !== undefined) return memCached;
		const cached = await cache.get(user.id);
		if (cached !== undefined) return cached;
		cache.fetch(user.id).catch(() => {});
		return [];
	}

	public async pack<S extends 'MeDetailed' | 'UserDetailedNotMe' | 'UserDetailed' | 'UserLite' = 'UserLite'>(
		src: MiUser['id'] | MiUser,
		me?: { id: MiUser['id']; } | null | undefined,
		options?: {
			schema?: S,
			includeSecrets?: boolean,
			userProfile?: MiUserProfile,
			userRelations?: Map<MiUser['id'], UserRelation>,
			userMemos?: Map<MiUser['id'], string | null>,
			pinNotes?: Map<MiUser['id'], MiUserNotePining[]>,
			iAmModerator?: boolean,
			_missingEmojiKeys?: ReadonlySet<string>,
		},
	): Promise<Packed<S>> {
		const opts = {
			includeSecrets: false,
			...options,
			schema: options?.schema ?? 'UserLite',
		};

		const user = typeof src === 'object' ? src : await this.usersRepository.findOneByOrFail({ id: src });

		const isDetailed = opts.schema !== 'UserLite';
		const meId = me ? me.id : null;
		const isMe = meId === user.id;

		let iAmModerator = opts.iAmModerator;
		let profile: MiUserProfile | null = isDetailed ? (opts.userProfile ?? null) : null;
		let relation: UserRelation | null = (meId && !isMe && isDetailed && opts.userRelations)
			? (opts.userRelations.get(user.id) ?? null)
			: null;
		let memo: string | null = (isDetailed && meId && opts.userMemos)
			? (opts.userMemos.get(user.id) ?? null)
			: null;
		let pins: MiUserNotePining[] = (isDetailed && opts.pinNotes)
			? (opts.pinNotes.get(user.id) ?? [])
			: [];
		let unreadAnnouncements: Array<{ createdAt: string; [key: string]: any }> | null = null;
		let notificationsInfo: { hasUnread: boolean; unreadCount: number } | null = null;
		let pendingReceivedFollowRequestsCountPromise: Promise<number> | null = null;

		const needModerator = iAmModerator === undefined;
		const needProfile = isDetailed && profile == null;
		const needRelation = meId != null && !isMe && isDetailed && opts.userRelations == null;
		const needMemo = isDetailed && meId != null && opts.userMemos == null;
		const needPins = isDetailed && opts.pinNotes == null;
		const needMeExtra = isMe && isDetailed;

		if (needMeExtra) {
			pendingReceivedFollowRequestsCountPromise = this.getPendingReceivedFollowRequestsCount(user.id);
		}

		if (needModerator || needProfile || needRelation || needMemo || needPins || needMeExtra) {
			const [
				modRes,
				profRes,
				relRes,
				memoRes,
				pinsRes,
				unreadRes,
				notifRes,
			] = await Promise.all([
				needModerator ? (me ? this.roleService.isModerator(me as MiUser) : false) : iAmModerator,
				needProfile ? this.userProfilesRepository.findOneByOrFail({ userId: user.id }) : profile,
				needRelation ? this.getRelation(meId!, user.id) : relation,
				needMemo ? this.userMemosRepository.findOneBy({ userId: meId!, targetUserId: user.id }).then(row => row?.memo ?? null) : memo,
				needPins ? this.userNotePiningsRepository.createQueryBuilder('pin')
					.where('pin.userId = :userId', { userId: user.id })
					.innerJoinAndSelect('pin.note', 'note')
					.orderBy('pin.id', 'DESC')
					.getMany() : pins,
				needMeExtra ? this.announcementService.getUnreadAnnouncements(user).then(xs => xs.map((announcement) => ({
					createdAt: this.idService.parse(announcement.id).date.toISOString(),
					...announcement,
				}))) : null,
				needMeExtra ? this.getNotificationsInfo(user.id) : null,
			]);
			iAmModerator = modRes;
			profile = profRes;
			relation = relRes;
			memo = memoRes;
			pins = pinsRes;
			unreadAnnouncements = unreadRes;
			notificationsInfo = notifRes;
		}

		const followingCount = profile == null ? null :
			(profile.followingVisibility === 'public') || isMe || iAmModerator ? user.followingCount :
			(profile.followingVisibility === 'followers') && (relation && relation.isFollowing) ? user.followingCount :
			null;

		const followersCount = profile == null ? null :
			(profile.followersVisibility === 'public') || isMe || iAmModerator ? user.followersCount :
			(profile.followersVisibility === 'followers') && (relation && relation.isFollowing) ? user.followersCount :
			null;

		const isModerator = isMe && isDetailed ? this.roleService.isModerator(user) : undefined;
		const isAdmin = isMe && isDetailed ? this.roleService.isAdministrator(user) : undefined;
		const userPoliciesPromise = isDetailed ? this.roleService.getUserPolicies(user.id, user) : undefined;

		const getLocalUserDecorations = () => {
			if (user.avatarDecorations.length === 0) return [];
			if (typeof this.avatarDecorationService.getAllMap === 'function') {
				return this.avatarDecorationService.getAllMap().then(decorationsMap => {
					const out = [];
					for (const ud of user.avatarDecorations) {
						const d = decorationsMap.get(ud.id);
						if (d == null) continue;
						out.push({
							id: ud.id,
							angle: ud.angle || undefined,
							flipH: ud.flipH || undefined,
							offsetX: ud.offsetX || undefined,
							offsetY: ud.offsetY || undefined,
							url: d.url,
						});
					}
					return out;
				});
			}
			return this.avatarDecorationService.getAll().then(
				decorations => user.avatarDecorations.filter(
					ud => decorations.some(d => d.id === ud.id))
					.map(ud => ({
						id: ud.id,
						angle: ud.angle || undefined,
						flipH: ud.flipH || undefined,
						offsetX: ud.offsetX || undefined,
						offsetY: ud.offsetY || undefined,
						url: decorations.find(d => d.id === ud.id)!.url,
					})));
		};
		const avatarDecorations = user.host == null
			? getLocalUserDecorations()
			: this.getRemoteUserDecorations(user as MiUser & { host: string }).then(res => res.map(ad => ({
				...ad,
				url: ad.url && this.config.mediaProxy
					? `${this.config.mediaProxy}/static.webp?url=${(encodeURIComponent(ad.url))}`
					: ad.url,
			})));

		let instance: Promise<Packed<'UserLite'>['instance']> | Packed<'UserLite'>['instance'] | undefined;
		if (user.host) {
			const memInstance = this.federatedInstanceService.federatedInstanceCache.getFromMemory?.(user.host);
			if (memInstance !== undefined) {
				instance = memInstance ? {
					name: memInstance.name,
					softwareName: memInstance.softwareName,
					softwareVersion: memInstance.softwareVersion,
					iconUrl: memInstance.iconUrl,
					faviconUrl: memInstance.faviconUrl,
					themeColor: memInstance.themeColor,
				} : undefined;
			} else {
				instance = this.federatedInstanceService.federatedInstanceCache.fetch(user.host).then(inst => inst ? {
					name: inst.name,
					softwareName: inst.softwareName,
					softwareVersion: inst.softwareVersion,
					iconUrl: inst.iconUrl,
					faviconUrl: inst.faviconUrl,
					themeColor: inst.themeColor,
				} : undefined);
			}
		}

		const emojis = user.emojis.length === 0
			? {}
			: (opts._missingEmojiKeys && opts._missingEmojiKeys.size > 0)
				? this.customEmojiService.populateEmojis(user.emojis, user.host, opts._missingEmojiKeys)
				: this.customEmojiService.populateEmojis(user.emojis, user.host);

		const packed = {
			id: user.id,
			name: user.name,
			username: user.username,
			host: user.host,
			avatarUrl: (user.avatarId == null ? null : user.avatarUrl) ?? this.getIdenticonUrl(user),
			avatarBlurhash: (user.avatarId == null ? null : user.avatarBlurhash),
			avatarDecorations,
			isBot: user.isBot,
			isCat: user.isCat,
			requireSigninToViewContents: user.requireSigninToViewContents === false ? undefined : true,
			makeNotesFollowersOnlyBefore: user.makeNotesFollowersOnlyBefore ?? undefined,
			makeNotesHiddenBefore: user.makeNotesHiddenBefore ?? undefined,
			approved: user.approved,
			instance,
			emojis,
			onlineStatus: this.getOnlineStatus(user),
			badgeRoles: (this.meta.showRoleBadgesOfRemoteUsers || user.host == null) ? this.roleService.getUserBadgeRoles(user.id, user).then((rs) => rs
				.filter((r) => r.isPublic || iAmModerator)
				.sort((a, b) => b.displayOrder - a.displayOrder)
				.map((r) => ({
					name: r.name,
					iconUrl: r.iconUrl,
					displayOrder: r.displayOrder,
				})),
			) : undefined,

			...(isDetailed ? {
				url: profile!.url,
				uri: user.uri,
				movedTo: user.movedToUri ? this.apPersonService.resolvePerson(user.movedToUri).then(user => user.id).catch(() => null) : null,
				alsoKnownAs: user.alsoKnownAs ?
					Promise.all(toArray(user.alsoKnownAs).map(uri => this.apPersonService.fetchPerson(uri).then(user => user?.id).catch(() => null)))
				.then(xs => xs.length === 0 ? null : xs.filter(x => x != null))
				: null,
				createdAt: this.idService.parse(user.id).date.toISOString(),
				updatedAt: user.updatedAt ? user.updatedAt.toISOString() : null,
				lastFetchedAt: user.lastFetchedAt ? user.lastFetchedAt.toISOString() : null,
				bannerUrl: user.bannerId == null ? null : user.bannerUrl,
				bannerBlurhash: user.bannerId == null ? null : user.bannerBlurhash,
				isLocked: user.isLocked,
				isSilenced: userPoliciesPromise!.then(r => !r.canPublicNote),
				isSuspended: user.isSuspended,
				description: profile!.description,
				location: profile!.location,
				birthday: profile!.birthday,
				lang: profile!.lang,
				fields: profile!.fields,
				verifiedLinks: profile!.verifiedLinks,
				followersCount: followersCount ?? 0,
				followingCount: followingCount ?? 0,
				notesCount: user.notesCount,
				pinnedNoteIds: pins.map(pin => pin.noteId),
				pinnedNotes: pins.length > 0 ? this.noteEntityService.packMany(pins.map(pin => pin.note!), me, {
					detail: true,
				}) : [],
				pinnedPageId: profile!.pinnedPageId,
				pinnedPage: profile!.pinnedPageId ? this.pageEntityService.pack(profile!.pinnedPageId, me) : null,
				publicReactions: this.isLocalUser(user) ? profile!.publicReactions : false,
				followersVisibility: profile!.followersVisibility,
				followingVisibility: profile!.followingVisibility,
				chatScope: user.chatScope,
				canChat: userPoliciesPromise!.then(r => r.chatAvailability === 'available'),
				roles: this.roleService.getUserRoles(user.id, user).then(roles => roles.filter(role => role.isPublic).sort((a, b) => b.displayOrder - a.displayOrder).map(role => ({
					id: role.id,
					name: role.name,
					color: role.color,
					iconUrl: role.iconUrl,
					description: role.description,
					isModerator: role.isModerator,
					isAdministrator: role.isAdministrator,
					displayOrder: role.displayOrder,
				}))),
				memo: memo,
				moderationNote: iAmModerator ? (profile!.moderationNote ?? '') : undefined,
			} : {}),

			...(isDetailed && (isMe || iAmModerator) ? {
				twoFactorEnabled: profile!.twoFactorEnabled,
				usePasswordLessLogin: profile!.usePasswordLessLogin,
				securityKeys: profile!.twoFactorEnabled
					? this.userSecurityKeysRepository.countBy({ userId: user.id }).then(result => result >= 1)
					: false,
			} : {}),

			...(isDetailed && isMe ? {
				avatarId: user.avatarId,
				bannerId: user.bannerId,
				followedMessage: profile!.followedMessage,
				isModerator: isModerator,
				isAdmin: isAdmin,
				injectFeaturedNote: profile!.injectFeaturedNote,
				receiveAnnouncementEmail: profile!.receiveAnnouncementEmail,
				alwaysMarkNsfw: profile!.alwaysMarkNsfw,
				autoSensitive: profile!.autoSensitive,
				carefulBot: profile!.carefulBot,
				autoAcceptFollowed: profile!.autoAcceptFollowed,
				followApprovalLocalSeconds: profile!.followApprovalLocalSeconds,
				followApprovalRemoteSeconds: profile!.followApprovalRemoteSeconds,
				noCrawle: profile!.noCrawle,
				preventAiLearning: profile!.preventAiLearning,
				isExplorable: user.isExplorable,
				isDeleted: user.isDeleted,
				twoFactorBackupCodesStock: profile?.twoFactorBackupSecret?.length === 5 ? 'full' : (profile?.twoFactorBackupSecret?.length ?? 0) > 0 ? 'partial' : 'none',
				hideOnlineStatus: user.hideOnlineStatus,
				hasUnreadSpecifiedNotes: false,
				hasUnreadMentions: false,
				hasUnreadChatMessages: this.chatService.hasUnreadMessages(user.id),
				hasUnreadAnnouncement: unreadAnnouncements!.length > 0,
				unreadAnnouncements,
				hasUnreadAntenna: this.getHasUnreadAntenna(user.id),
				hasUnreadChannel: false,
				hasUnreadNotification: notificationsInfo?.hasUnread,
				hasPendingReceivedFollowRequest: pendingReceivedFollowRequestsCountPromise!.then(count => count > 0),
				pendingReceivedFollowRequestsCount: pendingReceivedFollowRequestsCountPromise!,
				unreadNotificationsCount: notificationsInfo?.unreadCount,
				mutedWords: profile!.mutedWords,
				hardMutedWords: profile!.hardMutedWords,
				mutedInstances: profile!.mutedInstances,
				mutingNotificationTypes: [],
				notificationRecieveConfig: profile!.notificationRecieveConfig,
				emailNotificationTypes: profile!.emailNotificationTypes,
				achievements: profile!.achievements,
				loggedInDays: profile!.loggedInDates.length,
				policies: userPoliciesPromise!,
			} : {}),

			...(opts.includeSecrets ? {
				email: profile!.email,
				emailVerified: profile!.emailVerified,
				signupReason: user.signupReason,
				securityKeysList: profile!.twoFactorEnabled
					? this.userSecurityKeysRepository.find({
						where: {
							userId: user.id,
						},
						select: {
							id: true,
							name: true,
							lastUsed: true,
						},
					})
					: [],
			} : {}),

			...(relation ? {
				isFollowing: relation.isFollowing,
				isFollowed: relation.isFollowed,
				hasPendingFollowRequestFromYou: relation.hasPendingFollowRequestFromYou,
				hasPendingFollowRequestToYou: relation.hasPendingFollowRequestToYou,
				isBlocking: relation.isBlocking,
				isBlocked: relation.isBlocked,
				isMuted: relation.isMuted,
				isRenoteMuted: relation.isRenoteMuted,
				notify: relation.following?.notify ?? 'none',
				withReplies: relation.following?.withReplies ?? false,
				followedMessage: relation.isFollowing ? profile!.followedMessage : undefined,
			} : {}),
		} as Promiseable<Packed<S>>;

		return await awaitAll(packed);
	}

	public async packMany<S extends 'MeDetailed' | 'UserDetailedNotMe' | 'UserDetailed' | 'UserLite' = 'UserLite'>(
		users: (MiUser['id'] | MiUser)[],
		me?: { id: MiUser['id'] } | null | undefined,
		options?: {
			schema?: S,
			includeSecrets?: boolean,
			_missingEmojiKeys?: ReadonlySet<string>,
		},
	): Promise<Packed<S>[]> {
		if (users.length === 0) return [];

		const schema = (options?.schema ?? 'UserLite') as S;

		const loadedById = new Map<MiUser['id'], MiUser>();
		const missingIds = new Set<MiUser['id']>();
		for (const user of users) {
			if (typeof user === 'string') {
				if (!loadedById.has(user)) missingIds.add(user);
			} else {
				loadedById.set(user.id, user);
				missingIds.delete(user.id);
			}
		}
		const _users = [...loadedById.values()];
		const [fetchedMissingUsers, iAmModerator] = await Promise.all([
			missingIds.size > 0
				? this.usersRepository.findBy({ id: In([...missingIds]) })
				: Promise.resolve([]),
			me ? this.roleService.isModerator(me as MiUser) : Promise.resolve(false),
		]);
		if (fetchedMissingUsers.length > 0) {
			_users.push(...fetchedMissingUsers);
		}

		const _userIds = _users.map(u => u.id);
		const badgeUserIds: MiUser['id'][] = [];
		const remoteHostSet = new Set<string>();
		const remoteUserEmojis: { name: string; host: string }[] = [];
		const shouldPrefetchEmojis = options?._missingEmojiKeys == null
			&& typeof this.customEmojiService?.parseEmojiStr === 'function'
			&& typeof this.customEmojiService?.prefetchEmojis === 'function';

		for (const u of _users) {
			if (this.meta.showRoleBadgesOfRemoteUsers || u.host == null) {
				badgeUserIds.push(u.id);
			}
			if (u.host != null) {
				remoteHostSet.add(u.host);
			}
			if (shouldPrefetchEmojis && u.emojis.length > 0) {
				for (const e of u.emojis) {
					const parsed = this.customEmojiService.parseEmojiStr(e, u.host);
					if (parsed.name != null && parsed.host != null) {
						remoteUserEmojis.push({ name: parsed.name, host: parsed.host });
					}
				}
			}
		}

		const meId = me ? me.id : null;
		const isDetailed = schema !== 'UserLite';

		const [
			,
			,
			prefetchedMissingEmojiKeys,
			profilesMap,
			userMemos,
			userRelations,
			pinNotes,
		] = await Promise.all([
			typeof this.roleService?.prefetchUserAssigns === 'function' && badgeUserIds.length > 0
				? this.roleService.prefetchUserAssigns(badgeUserIds)
				: undefined,
			typeof this.federatedInstanceService?.prefetchHosts === 'function' && remoteHostSet.size > 0
				? this.federatedInstanceService.prefetchHosts([...remoteHostSet])
				: undefined,
			remoteUserEmojis.length > 0
				? this.customEmojiService.prefetchEmojis(remoteUserEmojis)
				: undefined,
			isDetailed
				? this.userProfilesRepository.findBy({ userId: In(_userIds) })
					.then(profiles => new Map(profiles.map(p => [p.userId, p])))
				: new Map<MiUser['id'], MiUserProfile>(),
			isDetailed && meId && _userIds.length > 0
				? this.userMemosRepository.findBy({ userId: meId, targetUserId: In(_userIds) })
					.then(memos => new Map(memos.map(memo => [memo.targetUserId, memo.memo])))
				: new Map<MiUser['id'], string | null>(),
			isDetailed && meId && _userIds.length > 0
				? this.getRelations(meId, _userIds)
				: new Map<MiUser['id'], UserRelation>(),
			isDetailed && _userIds.length > 0
				? this.userNotePiningsRepository.createQueryBuilder('pin')
					.where('pin.userId IN (:...userIds)', { userIds: _userIds })
					.innerJoinAndSelect('pin.note', 'note')
					.getMany()
					.then(pinsNotes => {
						const map = new Map<MiUser['id'], MiUserNotePining[]>();
						for (const note of pinsNotes) {
							let notes = map.get(note.userId);
							if (notes == null) {
								notes = [note];
								map.set(note.userId, notes);
							} else {
								notes.push(note);
							}
						}
						for (const [, notes] of map.entries()) {
							notes.sort((a, b) => b.id.localeCompare(a.id));
						}
						return map;
					})
				: new Map<MiUser['id'], MiUserNotePining[]>(),
		]);

		const missingEmojiKeys = options?._missingEmojiKeys ?? prefetchedMissingEmojiKeys;

		return Promise.all(
			_users.map(u => this.pack(
				u,
				me,
				{
					...options,
					schema,
					userProfile: profilesMap?.get(u.id),
					userRelations: userRelations,
					userMemos: userMemos,
					pinNotes: pinNotes,
					iAmModerator,
					_missingEmojiKeys: missingEmojiKeys,
				},
			)),
		);
	}
}
