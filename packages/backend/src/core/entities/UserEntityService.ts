/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import * as Redis from 'ioredis';
import _Ajv from 'ajv';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { MAX_USER_EMOJIS, USER_ACTIVE_THRESHOLD, USER_ONLINE_THRESHOLD } from '@/const.js';
import { bindThis } from '@/decorators.js';
import type { AnnouncementService } from '@/core/AnnouncementService.js';
import { AvatarDecorationService } from '@/core/AvatarDecorationService.js';
import { CacheService } from '@/core/CacheService.js';
import { ChatService } from '@/core/ChatService.js';
import type { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { IdService } from '@/core/IdService.js';
import { RoleService } from '@/core/RoleService.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';
import type { Packed } from '@/misc/json-schema.js';
import { toArray } from '@/misc/prelude/array.js';
import { awaitAll, type Promiseable } from '@/misc/prelude/await-all.js';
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
import type { MiInstance } from '@/models/system-models.js';
import type { MiLocalUser, MiPartialLocalUser, MiPartialRemoteUser, MiRemoteUser, MiUser } from '@/models/User.js';
import { birthdaySchema, descriptionSchema, localUsernameSchema, locationSchema, nameSchema, passwordSchema } from '@/models/User.js';
import { isoIdDate, loadEntity } from './entity-helpers.js';
import type { NoteEntityService } from './NoteEntityService.js';
import type { PageEntityService } from './creative-content-entities.js';

const ajv = new _Ajv.default();

function isLocalUser(user: MiUser): user is MiLocalUser;
function isLocalUser<T extends { host: MiUser['host'] }>(user: T): user is T & { host: null };

function isLocalUser(user: MiUser | { host: MiUser['host'] }): boolean { return user.host == null; }

function isRemoteUser(user: MiUser): user is MiRemoteUser;
function isRemoteUser<T extends { host: MiUser['host'] }>(user: T): user is T & { host: string };

function isRemoteUser(user: MiUser | { host: MiUser['host'] }): boolean { return !isLocalUser(user); }

export type UserRelation = {
	id: MiUser['id'];
	following: MiFollowing | null;
	isFollowing: boolean;
	isFollowed: boolean;
	hasPendingFollowRequestFromYou: boolean;
	hasPendingFollowRequestToYou: boolean;
	isBlocking: boolean;
	isBlocked: boolean;
	isMuted: boolean;
	isRenoteMuted: boolean;
};

type PairRepo = {
	createQueryBuilder(alias: string): {
		select(s: string): {
			where(w: string, p: Record<string, unknown>): {
				andWhere(w: string, p: Record<string, unknown>): {
					getRawMany<T>(): Promise<T[]>;
				};
			};
		};
	};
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
	private readonly legacyProxyPrefixLower: string | null;
	private readonly externalMediaProxyBase: string | null;

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userSecurityKeysRepository) private userSecurityKeysRepository: UserSecurityKeysRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.followRequestsRepository) private followRequestsRepository: FollowRequestsRepository,
		@Inject(DI.blockingsRepository) private blockingsRepository: BlockingsRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		@Inject(DI.renoteMutingsRepository) private renoteMutingsRepository: RenoteMutingsRepository,
		@Inject(DI.userNotePiningsRepository) private userNotePiningsRepository: UserNotePiningsRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.userMemosRepository) private userMemosRepository: UserMemoRepository,
	) {
		const canRewrite = this.config.externalMediaProxyEnabled === true
			&& typeof this.config.mediaProxy === 'string'
			&& this.config.mediaProxy.length > 0
			&& typeof this.config.url === 'string'
			&& this.config.url.length > 0;
		this.legacyProxyPrefixLower = canRewrite ? `${this.config.url.replace(/\/+$/, '').toLowerCase()}/proxy/` : null;
		this.externalMediaProxyBase = canRewrite ? `${this.config.mediaProxy.replace(/\/+$/, '')}/` : null;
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

	private async fetchTargetSet(
		repo: PairRepo,
		alias: string,
		ownerCol: string,
		targetCol: string,
		me: MiUser['id'],
		targets: MiUser['id'][],
		cache?: { fetch(key: string): Promise<Set<string>> },
	): Promise<Set<string>> {
		if (cache) return cache.fetch(me);
		const rows = await repo.createQueryBuilder(alias)
			.select(`${alias}.${targetCol}`)
			.where(`${alias}.${ownerCol} = :me`, { me })
			.andWhere(`${alias}.${targetCol} IN (:...targets)`, { targets })
			.getRawMany<Record<string, string>>();
		return new Set(rows.map(row => row[`${alias}_${targetCol}`]));
	}

	@bindThis
	public async getRelation(me: MiUser['id'], target: MiUser['id']): Promise<UserRelation> {
		const c = this.cacheService;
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
			this.followingsRepository.findOneBy({ followerId: me, followeeId: target }),
			this.followingsRepository.exists({ where: { followerId: target, followeeId: me } }),
			this.followRequestsRepository.exists({ where: { followerId: me, followeeId: target } }),
			this.followRequestsRepository.exists({ where: { followerId: target, followeeId: me } }),
			c?.userBlockingCache ? c.userBlockingCache.fetch(me).then(s => s.has(target)) : this.blockingsRepository.exists({ where: { blockerId: me, blockeeId: target } }),
			c?.userBlockedCache ? c.userBlockedCache.fetch(me).then(s => s.has(target)) : this.blockingsRepository.exists({ where: { blockerId: target, blockeeId: me } }),
			c?.userMutingsCache ? c.userMutingsCache.fetch(me).then(s => s.has(target)) : this.mutingsRepository.exists({ where: { muterId: me, muteeId: target } }),
			c?.renoteMutingsCache ? c.renoteMutingsCache.fetch(me).then(s => s.has(target)) : this.renoteMutingsRepository.exists({ where: { muterId: me, muteeId: target } }),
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
		const c = this.cacheService;
		const [followers, followees, reqOut, reqIn, blockers, blockees, muters, renoteMuters] = await Promise.all([
			this.followingsRepository.findBy({ followerId: me, followeeId: In(targets) }).then(f => new Map(f.map(it => [it.followeeId, it]))),
			this.fetchTargetSet(this.followingsRepository, 'f', 'followeeId', 'followerId', me, targets),
			this.fetchTargetSet(this.followRequestsRepository, 'f', 'followerId', 'followeeId', me, targets),
			this.fetchTargetSet(this.followRequestsRepository, 'f', 'followeeId', 'followerId', me, targets),
			this.fetchTargetSet(this.blockingsRepository, 'b', 'blockerId', 'blockeeId', me, targets, c?.userBlockingCache),
			this.fetchTargetSet(this.blockingsRepository, 'b', 'blockeeId', 'blockerId', me, targets, c?.userBlockedCache),
			this.fetchTargetSet(this.mutingsRepository, 'm', 'muterId', 'muteeId', me, targets, c?.userMutingsCache),
			this.fetchTargetSet(this.renoteMutingsRepository, 'm', 'muterId', 'muteeId', me, targets, c?.renoteMutingsCache),
		]);
		return new Map(targets.map(target => {
			const following = followers.get(target) ?? null;
			return [target, {
				id: target,
				following,
				isFollowing: following != null,
				isFollowed: followees.has(target),
				hasPendingFollowRequestFromYou: reqOut.has(target),
				hasPendingFollowRequestToYou: reqIn.has(target),
				isBlocking: blockers.has(target),
				isBlocked: blockees.has(target),
				isMuted: muters.has(target),
				isRenoteMuted: renoteMuters.has(target),
			}];
		}));
	}

	@bindThis public async getHasUnreadAntenna(_userId: MiUser['id']): Promise<boolean> { return false; }

	@bindThis
	public async getNotificationsInfo(userId: MiUser['id']): Promise<{ hasUnread: boolean; unreadCount: number; unreadNonDirectCount: number }> {
		const key = `notificationTimeline:${userId}`;
		const latestReadId = await this.redisClient.get(`latestReadNotification:${userId}`);
		if (typeof this.redisClient.xrevrange !== 'function') {
			const unreadCount = await this.redisClient.xlen(key);
			return { hasUnread: unreadCount > 0, unreadCount, unreadNonDirectCount: unreadCount };
		}
		const rawEntries = !latestReadId
			? await this.redisClient.xrevrange(key, '+', '-')
			: (await this.redisClient.xrevrange(key, '+', latestReadId)).filter(([id]) => id !== latestReadId);
		const unreadCount = rawEntries.length;
		let unreadNonDirectCount = 0;
		for (const [, fields] of rawEntries) {
			const dataIdx = Array.isArray(fields) ? fields.indexOf('data') : -1;
			const raw = dataIdx >= 0 ? fields[dataIdx + 1] : fields?.[1];
			let isDirect = false;
			if (typeof raw === 'string' && raw.includes('"isDirectMessage"') && !raw.includes('"isDirectMessage":false')) {
				try {
					isDirect = (JSON.parse(raw) as { isDirectMessage?: unknown })?.isDirectMessage === true;
				} catch {
				}
			}
			if (!isDirect) unreadNonDirectCount++;
		}
		return { hasUnread: unreadCount > 0, unreadCount, unreadNonDirectCount };
	}

	@bindThis public getPendingReceivedFollowRequestsCount(userId: MiUser['id']): Promise<number> { return this.followRequestsRepository.countBy({ followeeId: userId }); }
	@bindThis public async getHasPendingReceivedFollowRequest(userId: MiUser['id']): Promise<boolean> { return (await this.getPendingReceivedFollowRequestsCount(userId)) > 0; }

	@bindThis
	public getOnlineStatus(user: MiUser): 'unknown' | 'online' | 'active' | 'offline' {
		if (user.hideOnlineStatus || user.lastActiveDate == null) return 'unknown';
		const elapsed = Date.now() - user.lastActiveDate.getTime();
		return elapsed < USER_ONLINE_THRESHOLD ? 'online' : elapsed < USER_ACTIVE_THRESHOLD ? 'active' : 'offline';
	}

	private rewriteLegacyInternalProxyUrl(rawUrl: string | null | undefined): string | null {
		if (!rawUrl) return null;
		if (this.legacyProxyPrefixLower === null || this.externalMediaProxyBase === null) return rawUrl;
		if (rawUrl.length <= this.legacyProxyPrefixLower.length) return rawUrl;
		if (rawUrl.slice(0, this.legacyProxyPrefixLower.length).toLowerCase() !== this.legacyProxyPrefixLower) return rawUrl;
		if (/[?&]origin(?:=|&|$)/.test(rawUrl)) return rawUrl;
		const suffix = rawUrl.slice(this.legacyProxyPrefixLower.length).replace(/^[\\/]+/, '');
		if (suffix.length === 0) return rawUrl;
		return `${this.externalMediaProxyBase}${suffix}`;
	}

	@bindThis
	public getIdenticonUrl(user: MiUser): string {
		if ((user.host == null || user.host === this.config.host) && user.username.includes('.') && this.meta.iconUrl) {
			return this.meta.iconUrl;
		}
		return `${this.config.url}/identicon/${user.username.toLowerCase()}@${user.host ?? this.config.host}`;
	}

	@bindThis public getUserUri(user: MiLocalUser | MiPartialLocalUser | MiRemoteUser | MiPartialRemoteUser): string { return this.isRemoteUser(user) ? user.uri : this.genLocalUserUri(user.id); }
	@bindThis public genLocalUserUri(userId: string): string { return `${this.config.url}/users/${userId}`; }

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

	private getLocalUserDecorations(user: MiUser) {
		if (user.avatarDecorations.length === 0) return [];
		const mapItem = (ud: MiUser['avatarDecorations'][number], url: string) => ({
			id: ud.id,
			angle: ud.angle || undefined,
			flipH: ud.flipH || undefined,
			offsetX: ud.offsetX || undefined,
			offsetY: ud.offsetY || undefined,
			url,
		});
		if (typeof this.avatarDecorationService.getAllMap === 'function') {
			return this.avatarDecorationService.getAllMap().then(m => user.avatarDecorations.flatMap(ud => {
				const d = m.get(ud.id);
				return d ? [mapItem(ud, d.url)] : [];
			}));
		}
		return this.avatarDecorationService.getAll().then(ds => user.avatarDecorations
			.filter(ud => ds.some(d => d.id === ud.id))
			.map(ud => mapItem(ud, ds.find(d => d.id === ud.id)!.url)));
	}

	private formatInstance(inst: MiInstance | null | undefined): Packed<'UserLite'>['instance'] | undefined {
		if (!inst) return undefined;
		return {
			name: inst.name,
			softwareName: inst.softwareName,
			softwareVersion: inst.softwareVersion,
			iconUrl: inst.iconUrl,
			faviconUrl: inst.faviconUrl,
			themeColor: inst.themeColor,
		};
	}

	public async pack<S extends 'MeDetailed' | 'UserDetailedNotMe' | 'UserDetailed' | 'UserLite' = 'UserLite'>(
		src: MiUser['id'] | MiUser,
		me?: { id: MiUser['id'] } | null,
		options?: {
			schema?: S;
			includeSecrets?: boolean;
			skipCardExtras?: boolean;
			userProfile?: MiUserProfile;
			userRelations?: Map<MiUser['id'], UserRelation>;
			userMemos?: Map<MiUser['id'], string | null>;
			pinNotes?: Map<MiUser['id'], MiUserNotePining[]>;
			iAmModerator?: boolean;
			_missingEmojiKeys?: ReadonlySet<string>;
		},
	): Promise<Packed<S>> {
		const opts = { includeSecrets: false, skipCardExtras: false, ...options, schema: options?.schema ?? 'UserLite' };
		const user = await loadEntity(this.usersRepository, src);
		const isDetailed = opts.schema !== 'UserLite';
		const meId = me ? me.id : null;
		const isMe = meId === user.id;

		let iAmModerator = opts.iAmModerator;
		let profile: MiUserProfile | null = isDetailed ? (opts.userProfile ?? null) : null;
		let relation: UserRelation | null = (meId && !isMe && isDetailed && opts.userRelations) ? (opts.userRelations.get(user.id) ?? null) : null;
		let memo: string | null = (isDetailed && meId && opts.userMemos) ? (opts.userMemos.get(user.id) ?? null) : null;
		let pins: MiUserNotePining[] = (isDetailed && !opts.skipCardExtras && opts.pinNotes) ? (opts.pinNotes.get(user.id) ?? []) : [];
		let unreadAnnouncements: Array<{ createdAt: string; [key: string]: any }> | null = null;
		let notificationsInfo: { hasUnread: boolean; unreadCount: number; unreadNonDirectCount: number } | null = null;
		const pendingReqCountPromise = isMe && isDetailed ? this.getPendingReceivedFollowRequestsCount(user.id) : null;

		const needMod = iAmModerator === undefined;
		const needProf = isDetailed && profile == null;
		const needRel = meId != null && !isMe && isDetailed && opts.userRelations == null;
		const needMemo = isDetailed && meId != null && opts.userMemos == null;
		const needPins = isDetailed && !opts.skipCardExtras && opts.pinNotes == null;
		const needMeExtra = isMe && isDetailed;

		if (needMod || needProf || needRel || needMemo || needPins || needMeExtra) {
			[iAmModerator, profile, relation, memo, pins, unreadAnnouncements, notificationsInfo] = await Promise.all([
				needMod ? (me ? this.roleService.isModerator(me as MiUser) : false) : iAmModerator,
				needProf ? this.userProfilesRepository.findOneByOrFail({ userId: user.id }) : profile,
				needRel ? this.getRelation(meId!, user.id) : relation,
				needMemo ? this.userMemosRepository.findOneBy({ userId: meId!, targetUserId: user.id }).then(r => r?.memo ?? null) : memo,
				needPins ? this.userNotePiningsRepository.createQueryBuilder('pin').where('pin.userId = :userId', { userId: user.id }).innerJoinAndSelect('pin.note', 'note').orderBy('pin.id', 'DESC').getMany() : pins,
				needMeExtra ? this.announcementService.getUnreadAnnouncements(user).then(xs => xs.map(a => ({ createdAt: isoIdDate(this.idService, a.id), ...a }))) : null,
				needMeExtra ? this.getNotificationsInfo(user.id) : null,
			]);
		}

		const canSeeCount = (vis: string) => vis === 'public' || isMe || iAmModerator || (vis === 'followers' && relation?.isFollowing);
		const followingCount = profile && canSeeCount(profile.followingVisibility) ? user.followingCount : null;
		const followersCount = profile && canSeeCount(profile.followersVisibility) ? user.followersCount : null;
		const userPoliciesPromise = isDetailed ? this.roleService.getUserPolicies(user.id, user) : undefined;
		const unreadChatFlagsPromise = isDetailed && isMe
			? this.chatService.getUnreadFlags(user.id)
			: null;

		const avatarDecorations = user.host == null
			? this.getLocalUserDecorations(user)
			: this.getRemoteUserDecorations(user as MiUser & { host: string }).then(res => res.map(ad => ({
				...ad,
				url: ad.url && this.config.mediaProxy ? `${this.config.mediaProxy}/static.webp?url=${encodeURIComponent(ad.url)}` : ad.url,
			})));

		let instance: Promise<Packed<'UserLite'>['instance']> | Packed<'UserLite'>['instance'] | undefined;
		if (user.host) {
			const mem = this.federatedInstanceService.federatedInstanceCache.getFromMemory?.(user.host);
			instance = mem !== undefined
				? this.formatInstance(mem)
				: this.federatedInstanceService.federatedInstanceCache.fetch(user.host).then(inst => this.formatInstance(inst));
		}

		const limitedEmojis = user.emojis.slice(0, MAX_USER_EMOJIS);
		const emojis = limitedEmojis.length === 0
			? {}
			: (opts._missingEmojiKeys && opts._missingEmojiKeys.size > 0)
				? this.customEmojiService.populateEmojis(limitedEmojis, user.host, opts._missingEmojiKeys)
				: this.customEmojiService.populateEmojis(limitedEmojis, user.host);

		return awaitAll({
			id: user.id,
			name: user.name,
			username: user.username,
			host: user.host,
			avatarUrl: (user.avatarId == null ? null : this.rewriteLegacyInternalProxyUrl(user.avatarUrl)) ?? this.getIdenticonUrl(user),
			avatarBlurhash: user.avatarId == null ? null : user.avatarBlurhash,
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
			badgeRoles: (this.meta.showRoleBadgesOfRemoteUsers || user.host == null)
				? this.roleService.getUserBadgeRoles(user.id, user).then(rs => rs
					.filter(r => r.isPublic || iAmModerator)
					.sort((a, b) => b.displayOrder - a.displayOrder)
					.map(r => ({ name: r.name, iconUrl: r.iconUrl, displayOrder: r.displayOrder })))
				: undefined,

			...(isDetailed ? {
				url: profile!.url,
				uri: user.uri,
				movedTo: !opts.skipCardExtras && user.movedToUri ? this.apPersonService.resolvePerson(user.movedToUri).then(u => u.id).catch(() => null) : null,
				alsoKnownAs: !opts.skipCardExtras && user.alsoKnownAs
					? Promise.all(toArray(user.alsoKnownAs).map(uri => this.apPersonService.fetchPerson(uri).then(u => u?.id).catch(() => null))).then(xs => xs.length === 0 ? null : xs.filter(x => x != null))
					: null,
				createdAt: isoIdDate(this.idService, user.id),
				updatedAt: user.updatedAt ? user.updatedAt.toISOString() : null,
				lastFetchedAt: user.lastFetchedAt ? user.lastFetchedAt.toISOString() : null,
				bannerUrl: user.bannerId == null ? null : this.rewriteLegacyInternalProxyUrl(user.bannerUrl),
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
				pinnedNoteIds: opts.skipCardExtras ? [] : pins.map(pin => pin.noteId),
				pinnedNotes: !opts.skipCardExtras && pins.length > 0 ? this.noteEntityService.packMany(pins.map(pin => pin.note!), me, { detail: true }) : [],
				pinnedPageId: opts.skipCardExtras ? null : profile!.pinnedPageId,
				pinnedPage: !opts.skipCardExtras && profile!.pinnedPageId ? this.pageEntityService.pack(profile!.pinnedPageId, me) : null,
				publicReactions: this.isLocalUser(user) ? profile!.publicReactions : false,
				followersVisibility: profile!.followersVisibility,
				followingVisibility: profile!.followingVisibility,
				chatScope: user.chatScope,
				canChat: userPoliciesPromise!.then(r => r.chatAvailability === 'available'),
				roles: this.roleService.getUserRoles(user.id, user).then(rs => rs.filter(r => r.isPublic).sort((a, b) => b.displayOrder - a.displayOrder).map(r => ({
					id: r.id, name: r.name, color: r.color, iconUrl: r.iconUrl, description: r.description,
					isModerator: r.isModerator, isAdministrator: r.isAdministrator, displayOrder: r.displayOrder,
				}))),
				memo,
				moderationNote: iAmModerator ? (profile!.moderationNote ?? '') : undefined,
			} : {}),

			...(isDetailed && (isMe || iAmModerator) ? {
				twoFactorEnabled: profile!.twoFactorEnabled,
				usePasswordLessLogin: profile!.usePasswordLessLogin,
				securityKeys: profile!.twoFactorEnabled ? this.userSecurityKeysRepository.countBy({ userId: user.id }).then(n => n >= 1) : false,
			} : {}),

			...(isDetailed && isMe ? {
				avatarId: user.avatarId,
				bannerId: user.bannerId,
				followedMessage: profile!.followedMessage,
				isModerator: this.roleService.isModerator(user),
				isAdmin: this.roleService.isAdministrator(user),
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
				hasUnreadChatMessages: unreadChatFlagsPromise!.then(r => r.hasUnreadChatMessages),
				hasUnreadDirectMessages: unreadChatFlagsPromise!.then(r => r.hasUnreadDirectMessages),
				hasUnreadAnnouncement: unreadAnnouncements!.length > 0,
				unreadAnnouncements,
				hasUnreadAntenna: this.getHasUnreadAntenna(user.id),
				hasUnreadChannel: false,
				hasUnreadNotification: notificationsInfo?.hasUnread,
				hasPendingReceivedFollowRequest: pendingReqCountPromise!.then(count => count > 0),
				pendingReceivedFollowRequestsCount: pendingReqCountPromise!,
				unreadNotificationsCount: notificationsInfo?.unreadCount,
				unreadNonDirectNotificationsCount: notificationsInfo?.unreadNonDirectCount,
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
					? this.userSecurityKeysRepository.find({ where: { userId: user.id }, select: { id: true, name: true, lastUsed: true } })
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
		} as Promiseable<Packed<S>>);
	}

	public async packMany<S extends 'MeDetailed' | 'UserDetailedNotMe' | 'UserDetailed' | 'UserLite' = 'UserLite'>(
		users: (MiUser['id'] | MiUser)[],
		me?: { id: MiUser['id'] } | null,
		options?: { schema?: S; includeSecrets?: boolean; skipCardExtras?: boolean; _missingEmojiKeys?: ReadonlySet<string> },
	): Promise<Packed<S>[]> {
		if (users.length === 0) return [];
		const schema = (options?.schema ?? 'UserLite') as S;
		const isDetailed = schema !== 'UserLite';
		const skipCardExtras = options?.skipCardExtras ?? false;
		const loadedById = new Map<MiUser['id'], MiUser>();
		const missingIds = new Set<MiUser['id']>();
		const orderedIds: MiUser['id'][] = [];
		const seenIds = new Set<MiUser['id']>();
		for (const u of users) {
			const uid = typeof u === 'string' ? u : u.id;
			if (!seenIds.has(uid)) {
				seenIds.add(uid);
				orderedIds.push(uid);
			}
			if (typeof u === 'string') {
				if (!loadedById.has(u)) missingIds.add(u);
			} else {
				loadedById.set(u.id, u);
				missingIds.delete(u.id);
			}
		}
		const [fetchedMissing, iAmModerator] = await Promise.all([
			missingIds.size > 0 ? this.usersRepository.findBy({ id: In([...missingIds]) }) : Promise.resolve([]),
			me ? this.roleService.isModerator(me as MiUser) : Promise.resolve(false),
		]);
		for (const u of fetchedMissing) loadedById.set(u.id, u);
		const resolvedUsers: MiUser[] = [];
		for (const uid of orderedIds) {
			const resolved = loadedById.get(uid);
			if (resolved != null) resolvedUsers.push(resolved);
		}

		const userIds = resolvedUsers.map(u => u.id);
		const roleUserIds: MiUser['id'][] = [];
		const remoteHosts = new Set<string>();
		const remoteEmojis: { name: string; host: string }[] = [];
		const shouldPrefetchEmojis = options?._missingEmojiKeys == null
			&& typeof this.customEmojiService?.parseEmojiStr === 'function'
			&& typeof this.customEmojiService?.prefetchEmojis === 'function';

		for (const u of resolvedUsers) {
			if (isDetailed || this.meta.showRoleBadgesOfRemoteUsers || u.host == null) roleUserIds.push(u.id);
			if (u.host != null) remoteHosts.add(u.host);
			if (shouldPrefetchEmojis) {
				for (const e of u.emojis.slice(0, MAX_USER_EMOJIS)) {
					const parsed = this.customEmojiService.parseEmojiStr(e, u.host);
					if (parsed.name != null && parsed.host != null) remoteEmojis.push({ name: parsed.name, host: parsed.host });
				}
			}
		}

		const meId = me ? me.id : null;
		const [, , prefetchedMissingEmojiKeys, profilesMap, userMemos, userRelations, pinNotes] = await Promise.all([
			typeof this.roleService?.prefetchUserAssigns === 'function' && roleUserIds.length > 0 ? this.roleService.prefetchUserAssigns(roleUserIds) : undefined,
			typeof this.federatedInstanceService?.prefetchHosts === 'function' && remoteHosts.size > 0 ? this.federatedInstanceService.prefetchHosts([...remoteHosts]) : undefined,
			remoteEmojis.length > 0 ? this.customEmojiService.prefetchEmojis(remoteEmojis) : undefined,
			isDetailed ? this.userProfilesRepository.findBy({ userId: In(userIds) }).then(ps => new Map(ps.map(p => [p.userId, p]))) : new Map<string, MiUserProfile>(),
			isDetailed && meId && userIds.length > 0 ? this.userMemosRepository.findBy({ userId: meId, targetUserId: In(userIds) }).then(ms => new Map(ms.map(m => [m.targetUserId, m.memo]))) : new Map<string, string | null>(),
			isDetailed && meId && userIds.length > 0 ? this.getRelations(meId, userIds) : new Map<string, UserRelation>(),
			isDetailed && !skipCardExtras && userIds.length > 0 ? this.userNotePiningsRepository.createQueryBuilder('pin').where('pin.userId IN (:...userIds)', { userIds }).innerJoinAndSelect('pin.note', 'note').getMany().then(rows => {
				const map = new Map<string, MiUserNotePining[]>();
				for (const r of rows) {
					const arr = map.get(r.userId);
					if (arr) arr.push(r);
					else map.set(r.userId, [r]);
				}
				for (const arr of map.values()) arr.sort((a, b) => b.id.localeCompare(a.id));
				return map;
			}) : new Map<string, MiUserNotePining[]>(),
		]);

		const missingEmojiKeys = options?._missingEmojiKeys ?? prefetchedMissingEmojiKeys;
		return Promise.all(resolvedUsers.map(u => this.pack(u, me, {
			...options,
			schema,
			userProfile: profilesMap?.get(u.id),
			userRelations,
			userMemos,
			pinNotes,
			iAmModerator,
			_missingEmojiKeys: missingEmojiKeys,
		})));
	}
}
