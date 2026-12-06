/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In } from 'typeorm';
import { ModuleRef } from '@nestjs/core';
import type {
	MiMeta,
	RoleAssignmentsRepository,
	RolesRepository,
	UsersRepository,
} from '@/models/_.js';
import { MiRole, MiRoleAssignment } from '@/models/_.js';
import { MemoryKVCache, MemorySingleCache } from '@/misc/cache.js';
import type { MiUser } from '@/models/User.js';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import type { RoleCondFormulaValue } from '@/models/Role.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { IdService } from '@/core/IdService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import type { Packed } from '@/misc/json-schema.js';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { NotificationService } from '@/core/NotificationService.js';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

export type RolePolicies = {
	gtlAvailable: boolean;
	ltlAvailable: boolean;
	canPublicNote: boolean;
	canEditNote: boolean;
	mentionLimit: number;
	canInvite: boolean;
	inviteLimit: number;
	inviteLimitCycle: number;
	inviteExpirationTime: number;
	canManageCustomEmojis: boolean;
	canManageAvatarDecorations: boolean;
	canSearchNotes: boolean;
	canSearchUsers: boolean;
	canUseTranslator: boolean;
	canHideAds: boolean;
	canCreateChannel: boolean;
	driveCapacityMb: number;
	maxFileSizeMb: number;
	alwaysMarkNsfw: boolean;
	canUpdateBioMedia: boolean;
	pinLimit: number;
	antennaLimit: number;
	wordMuteLimit: number;
	webhookLimit: number;
	clipLimit: number;
	noteEachClipsLimit: number;
	userListLimit: number;
	userEachUserListsLimit: number;
	rateLimitFactor: number;
	canImportNotes: boolean;
	avatarDecorationLimit: number;
	canImportAntennas: boolean;
	canImportBlocking: boolean;
	canImportFollowing: boolean;
	canImportMuting: boolean;
	canImportUserLists: boolean;
	chatAvailability: 'available' | 'readonly' | 'unavailable';
	uploadableFileTypes: string[];
	noteDraftLimit: number;
	scheduledNoteLimit: number;
	watermarkAvailable: boolean;
};

export const DEFAULT_POLICIES: RolePolicies = {
	gtlAvailable: true,
	ltlAvailable: true,
	canPublicNote: true,
	canEditNote: true,
	mentionLimit: 20,
	canInvite: false,
	inviteLimit: 0,
	inviteLimitCycle: 60 * 24 * 7,
	inviteExpirationTime: 0,
	canManageCustomEmojis: false,
	canManageAvatarDecorations: false,
	canSearchNotes: false,
	canSearchUsers: true,
	canUseTranslator: true,
	canHideAds: false,
	canCreateChannel: true,
	driveCapacityMb: 100,
	maxFileSizeMb: 30,
	alwaysMarkNsfw: false,
	canUpdateBioMedia: true,
	pinLimit: 5,
	antennaLimit: 5,
	wordMuteLimit: 200,
	webhookLimit: 3,
	clipLimit: 10,
	noteEachClipsLimit: 200,
	userListLimit: 10,
	userEachUserListsLimit: 50,
	rateLimitFactor: 1,
	canImportNotes: true,
	avatarDecorationLimit: 1,
	canImportAntennas: false,
	canImportBlocking: false,
	canImportFollowing: false,
	canImportMuting: false,
	canImportUserLists: false,
	chatAvailability: 'available',
	uploadableFileTypes: [
		'text/*',
		'application/json',
		'image/*',
		'video/*',
		'audio/*',
	],
	noteDraftLimit: 10,
	scheduledNoteLimit: 1,
	watermarkAvailable: true,
};

@Injectable()
export class RoleService implements OnApplicationShutdown, OnModuleInit {
	private rolesCache: MemorySingleCache<MiRole[]>;
	private roleAssignmentByUserIdCache: MemoryKVCache<MiRoleAssignment[]>;
	private notificationService: NotificationService;
	private unsubscribeInternal?: () => void;
	private assignInvalidationGen = 0;
	private rolesIndex?: {
		roles: MiRole[];
		byId: Map<MiRole['id'], MiRole>;
		hasConditional: boolean;
		condRoles: MiRole[];
		badgeCondRoles: MiRole[];
		modCondRoles: MiRole[];
		adminCondRoles: MiRole[];
	};

	public static AlreadyAssignedError = class extends Error {};
	public static NotAssignedError = class extends Error {};

	constructor(
		private moduleRef: ModuleRef,

		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.redisForTimelines)
		private redisForTimelines: Redis.Redis,

		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,

		@Inject(DI.roleAssignmentsRepository)
		private roleAssignmentsRepository: RoleAssignmentsRepository,

		private cacheService: CacheService,
		private userEntityService: UserEntityService,
		private globalEventService: GlobalEventService,
		private idService: IdService,
		private moderationLogService: ModerationLogService,
		private fanoutTimelineService: FanoutTimelineService,
	) {
		this.rolesCache = new MemorySingleCache<MiRole[]>(1000 * 60 * 60);
		this.roleAssignmentByUserIdCache = new MemoryKVCache<MiRoleAssignment[]>(1000 * 60 * 5, 20_000);

		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	async onModuleInit() {
		this.notificationService = this.moduleRef.get(NotificationService.name);
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		const { type, body } = event;
		switch (type) {
			case 'roleCreated':
			case 'roleUpdated':
			case 'roleDeleted': {
				this.rolesIndex = undefined;
				this.rolesCache.delete();
				break;
			}
			case 'userRoleAssigned':
			case 'userRoleUnassigned': {
				this.assignInvalidationGen++;
				this.roleAssignmentByUserIdCache.delete(body.userId);
				break;
			}
			default:
				break;
		}
	}

	private getRolesIndex(roles: MiRole[]) {
		if (this.rolesIndex?.roles === roles) {
			return this.rolesIndex;
		}
		const byId = new Map<MiRole['id'], MiRole>();
		const condRoles: MiRole[] = [];
		const badgeCondRoles: MiRole[] = [];
		const modCondRoles: MiRole[] = [];
		const adminCondRoles: MiRole[] = [];
		for (const role of roles) {
			byId.set(role.id, role);
			if (role.target === 'conditional') {
				condRoles.push(role);
				if (role.asBadge) {
					badgeCondRoles.push(role);
				}
				if (role.isModerator || role.isAdministrator) {
					modCondRoles.push(role);
				}
				if (role.isAdministrator) {
					adminCondRoles.push(role);
				}
			}
		}
		this.rolesIndex = {
			roles,
			byId,
			hasConditional: condRoles.length > 0,
			condRoles,
			badgeCondRoles,
			modCondRoles,
			adminCondRoles,
		};
		return this.rolesIndex;
	}

	@bindThis
	private evalCond(user: MiUser, roles: MiRole[], value: RoleCondFormulaValue): boolean {
		try {
			switch (value.type) {
				case 'and': {
					return value.values.every(v => this.evalCond(user, roles, v));
				}
				case 'or': {
					return value.values.some(v => this.evalCond(user, roles, v));
				}
				case 'not': {
					return !this.evalCond(user, roles, value.value);
				}
				case 'roleAssignedTo': {
					return roles.some(r => r.id === value.roleId);
				}
				case 'isLocal': {
					return this.userEntityService.isLocalUser(user);
				}
				case 'isRemote': {
					return this.userEntityService.isRemoteUser(user);
				}
				case 'isSuspended': {
					return user.isSuspended;
				}
				case 'isLocked': {
					return user.isLocked;
				}
				case 'isBot': {
					return user.isBot;
				}
				case 'isCat': {
					return user.isCat;
				}
				case 'isExplorable': {
					return user.isExplorable;
				}
				case 'createdLessThan': {
					return this.idService.parse(user.id).date.getTime() > (Date.now() - (value.sec * 1000));
				}
				case 'createdMoreThan': {
					return this.idService.parse(user.id).date.getTime() < (Date.now() - (value.sec * 1000));
				}
				case 'followersLessThanOrEq': {
					return user.followersCount <= value.value;
				}
				case 'followersMoreThanOrEq': {
					return user.followersCount >= value.value;
				}
				case 'followingLessThanOrEq': {
					return user.followingCount <= value.value;
				}
				case 'followingMoreThanOrEq': {
					return user.followingCount >= value.value;
				}
				case 'notesLessThanOrEq': {
					return user.notesCount <= value.value;
				}
				case 'notesMoreThanOrEq': {
					return user.notesCount >= value.value;
				}
				default:
					return false;
			}
		} catch (_) {
			return false;
		}
	}

	@bindThis
	public async getRoles() {
		const roles = await this.rolesCache.fetch(() => this.rolesRepository.findBy({}));
		return roles;
	}

	@bindThis
	public async prefetchUserAssigns(userIds: readonly MiUser['id'][]): Promise<void> {
		const missingIds: MiUser['id'][] = [];
		const seen = new Set<MiUser['id']>();
		for (const userId of userIds) {
			if (seen.has(userId)) continue;
			seen.add(userId);
			if (this.roleAssignmentByUserIdCache.get(userId) === undefined) {
				missingIds.push(userId);
			}
		}
		if (missingIds.length === 0) return;

		const genBefore = this.assignInvalidationGen;
		const [rows] = await Promise.all([
			this.roleAssignmentsRepository.findBy({ userId: In(missingIds) }),
			this.rolesCache.get() === undefined
				? this.rolesCache.fetch(() => this.rolesRepository.findBy({}))
				: undefined,
		]);
		if (this.assignInvalidationGen !== genBefore) return;

		const grouped = new Map<MiUser['id'], MiRoleAssignment[]>();
		for (const row of rows) {
			let list = grouped.get(row.userId);
			if (list == null) {
				list = [row];
				grouped.set(row.userId, list);
			} else {
				list.push(row);
			}
		}
		for (const userId of missingIds) {
			if (this.roleAssignmentByUserIdCache.get(userId) === undefined) {
				this.roleAssignmentByUserIdCache.set(userId, grouped.get(userId) ?? []);
			}
		}
	}

	@bindThis
	public async getUserAssigns(userId: MiUser['id']) {
		const now = Date.now();
		let assigns = await this.roleAssignmentByUserIdCache.fetch(userId, () => this.roleAssignmentsRepository.findBy({ userId }));
		if (assigns.length === 0) return assigns;
		assigns = assigns.filter(a => a.expiresAt == null || (a.expiresAt.getTime() > now));
		return assigns;
	}

	private resolveAssignedRoles(roles: MiRole[], assigns: MiRoleAssignment[]): MiRole[] {
		if (assigns.length === 0) return [];
		const index = this.getRolesIndex(roles);
		const assignedRoles: MiRole[] = [];
		const seenRoleIds = new Set<MiRole['id']>();
		for (const assign of assigns) {
			if (seenRoleIds.has(assign.roleId)) continue;
			seenRoleIds.add(assign.roleId);
			const role = index.byId.get(assign.roleId);
			if (role != null) assignedRoles.push(role);
		}
		return assignedRoles;
	}

	@bindThis
	public async getUserRoles(userId: MiUser['id'], prefetchedUser?: MiUser) {
		const [roles, assigns] = await Promise.all([
			this.rolesCache.fetch(() => this.rolesRepository.findBy({})),
			this.getUserAssigns(userId),
		]);
		const index = this.getRolesIndex(roles);
		const assignedRoles = this.resolveAssignedRoles(roles, assigns);
		if (!index.hasConditional) return assignedRoles;

		const user = prefetchedUser ?? await this.cacheService.findUserById(userId);
		const matchedCondRoles = index.condRoles.filter(r => this.evalCond(user, assignedRoles, r.condFormula));
		return [...assignedRoles, ...matchedCondRoles];
	}

	@bindThis
	public async getUserBadgeRoles(userId: MiUser['id'], prefetchedUser?: MiUser) {
		const [roles, assigns] = await Promise.all([
			this.rolesCache.fetch(() => this.rolesRepository.findBy({})),
			this.getUserAssigns(userId),
		]);
		const index = this.getRolesIndex(roles);
		const assignedRoles = this.resolveAssignedRoles(roles, assigns);
		const assignedBadgeRoles = assignedRoles.length === 0 ? [] : assignedRoles.filter(r => r.asBadge);
		if (index.badgeCondRoles.length > 0) {
			const user = prefetchedUser ?? await this.cacheService.findUserById(userId);
			const matchedBadgeCondRoles = index.badgeCondRoles.filter(r => this.evalCond(user, assignedRoles, r.condFormula));
			return [...assignedBadgeRoles, ...matchedBadgeCondRoles];
		}
		return assignedBadgeRoles;
	}

	private getBasePolicyValue<K extends keyof RolePolicies>(name: K): RolePolicies[K] {
		const metaPolicies = this.meta.policies as Partial<RolePolicies> | undefined;
		return (metaPolicies && name in metaPolicies ? metaPolicies[name] : DEFAULT_POLICIES[name]) as RolePolicies[K];
	}

	private calcPolicyFromRoles<K extends keyof RolePolicies>(
		roles: MiRole[],
		name: K,
		baseValue: RolePolicies[K],
		aggregate: (values: RolePolicies[K][]) => RolePolicies[K],
	): RolePolicies[K] {
		if (roles.length === 0) return aggregate([baseValue]);

		const policies = roles.map(role => role.policies[name] ?? { priority: 0, useDefault: true });

		const p2 = policies.filter(policy => policy.priority === 2);
		if (p2.length > 0) return aggregate(p2.map(policy => policy.useDefault ? baseValue : policy.value));

		const p1 = policies.filter(policy => policy.priority === 1);
		if (p1.length > 0) return aggregate(p1.map(policy => policy.useDefault ? baseValue : policy.value));

		return aggregate(policies.map(policy => policy.useDefault ? baseValue : policy.value));
	}

	@bindThis
	public getUserPolicyFromRoles<K extends keyof RolePolicies>(roles: MiRole[], name: K): RolePolicies[K] {
		const baseValue = this.getBasePolicyValue(name);
		if (name === 'chatAvailability') {
			return this.calcPolicyFromRoles(roles, name, baseValue, (vs => {
				if (vs.some(v => v === 'available')) return 'available';
				if (vs.some(v => v === 'readonly')) return 'readonly';
				return 'unavailable';
			}) as (values: RolePolicies[K][]) => RolePolicies[K]);
		}
		if (name === 'uploadableFileTypes') {
			return this.calcPolicyFromRoles(roles, name, baseValue, (vs => {
				const set = new Set<string>();
				for (const v of vs as string[][]) {
					for (const type of v) {
						if (type.trim() === '') continue;
						set.add(type.trim());
					}
				}
				return [...set];
			}) as (values: RolePolicies[K][]) => RolePolicies[K]);
		}
		if (name === 'maxFileSizeMb') {
			const serverMaxFileSizeMb = Math.floor(this.config.maxFileSize / (1024 * 1024));
			return this.calcPolicyFromRoles(roles, name, baseValue, (vs => Math.min(serverMaxFileSizeMb, Math.max(...(vs as number[])))) as (values: RolePolicies[K][]) => RolePolicies[K]);
		}
		if (typeof DEFAULT_POLICIES[name] === 'boolean') {
			return this.calcPolicyFromRoles(roles, name, baseValue, (vs => (vs as boolean[]).some(v => v === true)) as (values: RolePolicies[K][]) => RolePolicies[K]);
		}
		return this.calcPolicyFromRoles(roles, name, baseValue, (vs => Math.max(...(vs as number[]))) as (values: RolePolicies[K][]) => RolePolicies[K]);
	}

	@bindThis
	public async getUserPolicy<K extends keyof RolePolicies>(userId: MiUser['id'] | null, name: K, prefetchedUser?: MiUser): Promise<RolePolicies[K]> {
		if (userId == null) return this.getBasePolicyValue(name);
		const roles = await this.getUserRoles(userId, prefetchedUser);
		return this.getUserPolicyFromRoles(roles, name);
	}

	@bindThis
	public async getUserPolicies(userId: MiUser['id'] | null, prefetchedUser?: MiUser): Promise<RolePolicies> {
		const basePolicies = { ...DEFAULT_POLICIES, ...this.meta.policies };

		if (userId == null) return basePolicies;

		const roles = await this.getUserRoles(userId, prefetchedUser);

		const calc = <T extends keyof RolePolicies>(name: T, aggregate: (values: RolePolicies[T][]) => RolePolicies[T]) =>
			this.calcPolicyFromRoles(roles, name, basePolicies[name], aggregate);

		function aggregateChatAvailability(vs: RolePolicies['chatAvailability'][]) {
			if (vs.some(v => v === 'available')) return 'available';
			if (vs.some(v => v === 'readonly')) return 'readonly';
			return 'unavailable';
		}

		const serverMaxFileSizeMb = Math.floor(this.config.maxFileSize / (1024 * 1024));

		return {
			gtlAvailable: calc('gtlAvailable', vs => vs.some(v => v === true)),
			ltlAvailable: calc('ltlAvailable', vs => vs.some(v => v === true)),
			canPublicNote: calc('canPublicNote', vs => vs.some(v => v === true)),
			canEditNote: calc('canEditNote', vs => vs.some(v => v === true)),
			mentionLimit: calc('mentionLimit', vs => Math.max(...vs)),
			canInvite: calc('canInvite', vs => vs.some(v => v === true)),
			inviteLimit: calc('inviteLimit', vs => Math.max(...vs)),
			inviteLimitCycle: calc('inviteLimitCycle', vs => Math.max(...vs)),
			inviteExpirationTime: calc('inviteExpirationTime', vs => Math.max(...vs)),
			canManageCustomEmojis: calc('canManageCustomEmojis', vs => vs.some(v => v === true)),
			canManageAvatarDecorations: calc('canManageAvatarDecorations', vs => vs.some(v => v === true)),
			canSearchNotes: calc('canSearchNotes', vs => vs.some(v => v === true)),
			canSearchUsers: calc('canSearchUsers', vs => vs.some(v => v === true)),
			canUseTranslator: calc('canUseTranslator', vs => vs.some(v => v === true)),
			canHideAds: calc('canHideAds', vs => vs.some(v => v === true)),
			canCreateChannel: calc('canCreateChannel', vs => vs.some(v => v === true)),
			driveCapacityMb: calc('driveCapacityMb', vs => Math.max(...vs)),
			maxFileSizeMb: calc('maxFileSizeMb', vs => Math.min(serverMaxFileSizeMb, Math.max(...vs))),
			alwaysMarkNsfw: calc('alwaysMarkNsfw', vs => vs.some(v => v === true)),
			canUpdateBioMedia: calc('canUpdateBioMedia', vs => vs.some(v => v === true)),
			pinLimit: calc('pinLimit', vs => Math.max(...vs)),
			antennaLimit: calc('antennaLimit', vs => Math.max(...vs)),
			wordMuteLimit: calc('wordMuteLimit', vs => Math.max(...vs)),
			webhookLimit: calc('webhookLimit', vs => Math.max(...vs)),
			clipLimit: calc('clipLimit', vs => Math.max(...vs)),
			noteEachClipsLimit: calc('noteEachClipsLimit', vs => Math.max(...vs)),
			userListLimit: calc('userListLimit', vs => Math.max(...vs)),
			userEachUserListsLimit: calc('userEachUserListsLimit', vs => Math.max(...vs)),
			rateLimitFactor: calc('rateLimitFactor', vs => Math.max(...vs)),
			canImportNotes: calc('canImportNotes', vs => vs.some(v => v === true)),
			avatarDecorationLimit: calc('avatarDecorationLimit', vs => Math.max(...vs)),
			canImportAntennas: calc('canImportAntennas', vs => vs.some(v => v === true)),
			canImportBlocking: calc('canImportBlocking', vs => vs.some(v => v === true)),
			canImportFollowing: calc('canImportFollowing', vs => vs.some(v => v === true)),
			canImportMuting: calc('canImportMuting', vs => vs.some(v => v === true)),
			canImportUserLists: calc('canImportUserLists', vs => vs.some(v => v === true)),
			chatAvailability: calc('chatAvailability', aggregateChatAvailability),
			uploadableFileTypes: calc('uploadableFileTypes', vs => {
				const set = new Set<string>();
				for (const v of vs) {
					for (const type of v) {
						if (type.trim() === '') continue;
						set.add(type.trim());
					}
				}
				return [...set];
			}),
			noteDraftLimit: calc('noteDraftLimit', vs => Math.max(...vs)),
			scheduledNoteLimit: calc('scheduledNoteLimit', vs => Math.max(...vs)),
			watermarkAvailable: calc('watermarkAvailable', vs => vs.some(v => v === true)),
		};
	}

	@bindThis
	public async isModerator(user: { id: MiUser['id'] } | null): Promise<boolean> {
		if (user == null) return false;
		if (this.meta.rootUserId === user.id) return true;
		const [roles, assigns] = await Promise.all([
			this.rolesCache.fetch(() => this.rolesRepository.findBy({})),
			this.getUserAssigns(user.id),
		]);
		const index = this.getRolesIndex(roles);
		const assignedRoles = this.resolveAssignedRoles(roles, assigns);
		if (assignedRoles.some(r => r.isModerator || r.isAdministrator)) return true;
		if (index.modCondRoles.length === 0) return false;
		const fullUser = await this.cacheService.findUserById(user.id);
		return index.modCondRoles.some(r => this.evalCond(fullUser, assignedRoles, r.condFormula));
	}

	@bindThis
	public async isAdministrator(user: { id: MiUser['id'] } | null): Promise<boolean> {
		if (user == null) return false;
		if (this.meta.rootUserId === user.id) return true;
		const [roles, assigns] = await Promise.all([
			this.rolesCache.fetch(() => this.rolesRepository.findBy({})),
			this.getUserAssigns(user.id),
		]);
		const index = this.getRolesIndex(roles);
		const assignedRoles = this.resolveAssignedRoles(roles, assigns);
		if (assignedRoles.some(r => r.isAdministrator)) return true;
		if (index.adminCondRoles.length === 0) return false;
		const fullUser = await this.cacheService.findUserById(user.id);
		return index.adminCondRoles.some(r => this.evalCond(fullUser, assignedRoles, r.condFormula));
	}

	@bindThis
	public async isExplorable(role: { id: MiRole['id'] } | null): Promise<boolean> {
		if (role == null) return false;
		const check = await this.rolesRepository.findOneBy({ id: role.id });
		if (check == null) return false;
		return check.isExplorable;
	}

	@bindThis
	public async getModeratorIds(opts?: {
		includeAdmins?: boolean,
		includeRoot?: boolean,
		excludeExpire?: boolean,
	}): Promise<MiUser['id'][]> {
		const includeAdmins = opts?.includeAdmins ?? true;
		const includeRoot = opts?.includeRoot ?? false;
		const excludeExpire = opts?.excludeExpire ?? false;

		const roles = await this.rolesCache.fetch(() => this.rolesRepository.findBy({}));
		const moderatorRoles = includeAdmins
			? roles.filter(r => r.isModerator || r.isAdministrator)
			: roles.filter(r => r.isModerator);

		const assigns = moderatorRoles.length > 0
			? await this.roleAssignmentsRepository.findBy({ roleId: In(moderatorRoles.map(r => r.id)) })
			: [];

		const now = Date.now();
		const resultSet = new Set(
			assigns
				.filter(it =>
					(excludeExpire)
						? (it.expiresAt == null || it.expiresAt.getTime() > now)
						: true,
				)
				.map(a => a.userId),
		);

		if (includeRoot && this.meta.rootUserId) {
			resultSet.add(this.meta.rootUserId);
		}

		return [...resultSet].sort((x, y) => x.localeCompare(y));
	}

	@bindThis
	public async getModerators(opts?: {
		includeAdmins?: boolean,
		includeRoot?: boolean,
		excludeExpire?: boolean,
	}): Promise<MiUser[]> {
		const ids = await this.getModeratorIds(opts);
		return ids.length > 0
			? await this.usersRepository.findBy({
				id: In(ids),
			})
			: [];
	}

	@bindThis
	public async getAdministratorIds(): Promise<MiUser['id'][]> {
		const roles = await this.rolesCache.fetch(() => this.rolesRepository.findBy({}));
		const administratorRoles = roles.filter(r => r.isAdministrator);
		const assigns = administratorRoles.length > 0 ? await this.roleAssignmentsRepository.findBy({
			roleId: In(administratorRoles.map(r => r.id)),
		}) : [];
		return [...new Set(assigns.map(a => a.userId))].sort((x, y) => x.localeCompare(y));
	}

	@bindThis
	public async getAdministrators(): Promise<MiUser[]> {
		const ids = await this.getAdministratorIds();
		const users = ids.length > 0 ? await this.usersRepository.findBy({
			id: In(ids),
		}) : [];
		return users;
	}

	@bindThis
	public async assign(userId: MiUser['id'], roleId: MiRole['id'], expiresAt: Date | null = null, moderator?: MiUser): Promise<void> {
		const now = Date.now();

		const role = await this.rolesRepository.findOneByOrFail({ id: roleId });

		const created = await this.roleAssignmentsRepository.manager.transaction(async em => {
			const assignmentRepo = em.getRepository(MiRoleAssignment);
			const roleRepo = em.getRepository(MiRole);
			const current = await assignmentRepo.findOneBy({
				roleId: roleId,
				userId: userId,
			});

			if (current) {
				if (current.expiresAt && (current.expiresAt.getTime() < now)) {
					await assignmentRepo.delete({
						roleId: roleId,
						userId: userId,
					});
				} else {
					throw new RoleService.AlreadyAssignedError();
				}
			}

			const assignment = assignmentRepo.create({
				id: this.idService.gen(now),
				expiresAt: expiresAt,
				roleId: roleId,
				userId: userId,
			});
			await assignmentRepo.insert(assignment);

			await roleRepo.update(roleId, {
				lastUsedAt: new Date(),
			});

			return assignment;
		});

		this.globalEventService.publishInternalEvent('userRoleAssigned', created);

		const user = await this.usersRepository.findOneByOrFail({ id: userId });

		if (role.isPublic && user.host === null) {
			this.notificationService.createNotification(userId, 'roleAssigned', {
				roleId: roleId,
			});
		}

		if (moderator) {
			this.moderationLogService.log(moderator, 'assignRole', {
				roleId: roleId,
				roleName: role.name,
				userId: userId,
				userUsername: user.username,
				userHost: user.host,
				expiresAt: expiresAt ? expiresAt.toISOString() : null,
			});
		}
	}

	@bindThis
	public async unassign(userId: MiUser['id'], roleId: MiRole['id'], moderator?: MiUser): Promise<void> {
		const now = new Date();

		const existing = await this.roleAssignmentsRepository.manager.transaction(async em => {
			const assignmentRepo = em.getRepository(MiRoleAssignment);
			const roleRepo = em.getRepository(MiRole);
			const current = await assignmentRepo.findOneBy({ roleId, userId });
			if (current == null) {
				throw new RoleService.NotAssignedError();
			} else if (current.expiresAt && (current.expiresAt.getTime() < now.getTime())) {
				await assignmentRepo.delete({
					roleId: roleId,
					userId: userId,
				});
				throw new RoleService.NotAssignedError();
			}

			await assignmentRepo.delete(current.id);

			await roleRepo.update(roleId, {
				lastUsedAt: now,
			});

			return current;
		});

		this.globalEventService.publishInternalEvent('userRoleUnassigned', existing);

		if (moderator) {
			const [user, role] = await Promise.all([
				this.usersRepository.findOneByOrFail({ id: userId }),
				this.rolesRepository.findOneByOrFail({ id: roleId }),
			]);
			this.moderationLogService.log(moderator, 'unassignRole', {
				roleId: roleId,
				roleName: role.name,
				userId: userId,
				userUsername: user.username,
				userHost: user.host,
			});
		}
	}

	@bindThis
	public async addNoteToRoleTimeline(note: Packed<'Note'>): Promise<void> {
		const roles = await this.getUserRoles(note.userId);
		if (roles.length === 0) return;

		const redisPipeline = this.redisForTimelines.pipeline();

		for (const role of roles) {
			this.fanoutTimelineService.push(`roleTimeline:${role.id}`, note.id, 1000, redisPipeline);
			this.globalEventService.publishRoleTimelineStream(role.id, 'note', note);
		}

		redisPipeline.exec();
	}

	@bindThis
	public async create(values: Partial<MiRole>, moderator?: MiUser): Promise<MiRole> {
		const date = new Date();
		const created = await this.rolesRepository.insertOne({
			id: this.idService.gen(date.getTime()),
			updatedAt: date,
			lastUsedAt: date,
			name: values.name,
			description: values.description,
			color: values.color,
			iconUrl: values.iconUrl,
			target: values.target,
			condFormula: values.condFormula,
			isPublic: values.isPublic,
			isAdministrator: values.isAdministrator,
			isModerator: values.isModerator,
			isExplorable: values.isExplorable,
			asBadge: values.asBadge,
			preserveAssignmentOnMoveAccount: values.preserveAssignmentOnMoveAccount,
			canEditMembersByModerator: values.canEditMembersByModerator,
			displayOrder: values.displayOrder,
			policies: values.policies,
		});

		this.globalEventService.publishInternalEvent('roleCreated', created);

		if (moderator) {
			this.moderationLogService.log(moderator, 'createRole', {
				roleId: created.id,
				role: created,
			});
		}

		return created;
	}

	@bindThis
	public async update(role: MiRole, params: Partial<MiRole>, moderator?: MiUser): Promise<void> {
		const date = new Date();
		await this.rolesRepository.update(role.id, {
			updatedAt: date,
			...params,
		});

		const updated = await this.rolesRepository.findOneByOrFail({ id: role.id });
		this.globalEventService.publishInternalEvent('roleUpdated', updated);

		if (moderator) {
			this.moderationLogService.log(moderator, 'updateRole', {
				roleId: role.id,
				before: role,
				after: updated,
			});
		}
	}

	@bindThis
	public async delete(role: MiRole, moderator?: MiUser): Promise<void> {
		await this.rolesRepository.delete({ id: role.id });
		this.globalEventService.publishInternalEvent('roleDeleted', role);

		if (moderator) {
			this.moderationLogService.log(moderator, 'deleteRole', {
				roleId: role.id,
				role: role,
			});
		}
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
		this.roleAssignmentByUserIdCache.dispose();
	}

	@bindThis
	public onApplicationShutdown(signal?: string | undefined): void {
		this.dispose();
	}
}
