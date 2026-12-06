/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In } from 'typeorm';
import { ModuleRef } from '@nestjs/core';
import type { MiMeta, RoleAssignmentsRepository, RolesRepository, UsersRepository } from '@/models/_.js';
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
	gtlAvailable: true, ltlAvailable: true, canPublicNote: true, canEditNote: true, mentionLimit: 20,
	canInvite: false, inviteLimit: 0, inviteLimitCycle: 60 * 24 * 7, inviteExpirationTime: 0,
	canManageCustomEmojis: false, canManageAvatarDecorations: false, canSearchNotes: false, canSearchUsers: true,
	canUseTranslator: true, canHideAds: false, canCreateChannel: true, driveCapacityMb: 100, maxFileSizeMb: 30,
	alwaysMarkNsfw: false, canUpdateBioMedia: true, pinLimit: 5, antennaLimit: 5, wordMuteLimit: 200,
	webhookLimit: 3, clipLimit: 10, noteEachClipsLimit: 200, userListLimit: 10, userEachUserListsLimit: 50,
	rateLimitFactor: 1, canImportNotes: true, avatarDecorationLimit: 1, canImportAntennas: false,
	canImportBlocking: false, canImportFollowing: false, canImportMuting: false, canImportUserLists: false,
	chatAvailability: 'available',
	uploadableFileTypes: ['text/*', 'application/json', 'image/*', 'video/*', 'audio/*'],
	noteDraftLimit: 10, scheduledNoteLimit: 1, watermarkAvailable: true,
};

function setPolicy<K extends keyof RolePolicies>(target: RolePolicies, key: K, value: RolePolicies[K]) {
	target[key] = value;
}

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
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.redisForTimelines) private redisForTimelines: Redis.Redis,
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.rolesRepository) private rolesRepository: RolesRepository,
		@Inject(DI.roleAssignmentsRepository) private roleAssignmentsRepository: RoleAssignmentsRepository,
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
		switch (event.type) {
			case 'roleCreated':
			case 'roleUpdated':
			case 'roleDeleted':
				this.rolesIndex = undefined;
				this.rolesCache.delete();
				break;
			case 'userRoleAssigned':
			case 'userRoleUnassigned':
				this.assignInvalidationGen++;
				this.roleAssignmentByUserIdCache.delete(event.body.userId);
				break;
		}
	}

	private getRolesIndex(roles: MiRole[]) {
		if (this.rolesIndex?.roles === roles) return this.rolesIndex;
		const byId = new Map<MiRole['id'], MiRole>();
		const condRoles: MiRole[] = [];
		const badgeCondRoles: MiRole[] = [];
		const modCondRoles: MiRole[] = [];
		const adminCondRoles: MiRole[] = [];
		for (const role of roles) {
			byId.set(role.id, role);
			if (role.target === 'conditional') {
				condRoles.push(role);
				if (role.asBadge) badgeCondRoles.push(role);
				if (role.isModerator || role.isAdministrator) modCondRoles.push(role);
				if (role.isAdministrator) adminCondRoles.push(role);
			}
		}
		this.rolesIndex = { roles, byId, hasConditional: condRoles.length > 0, condRoles, badgeCondRoles, modCondRoles, adminCondRoles };
		return this.rolesIndex;
	}

	@bindThis
	private evalCond(user: MiUser, roles: MiRole[], value: RoleCondFormulaValue): boolean {
		try {
			switch (value.type) {
				case 'and': return value.values.every(v => this.evalCond(user, roles, v));
				case 'or': return value.values.some(v => this.evalCond(user, roles, v));
				case 'not': return !this.evalCond(user, roles, value.value);
				case 'roleAssignedTo': return roles.some(r => r.id === value.roleId);
				case 'isLocal': return this.userEntityService.isLocalUser(user);
				case 'isRemote': return this.userEntityService.isRemoteUser(user);
				case 'isSuspended': return user.isSuspended;
				case 'isLocked': return user.isLocked;
				case 'isBot': return user.isBot;
				case 'isCat': return user.isCat;
				case 'isExplorable': return user.isExplorable;
				case 'createdLessThan': return this.idService.parse(user.id).date.getTime() > (Date.now() - (value.sec * 1000));
				case 'createdMoreThan': return this.idService.parse(user.id).date.getTime() < (Date.now() - (value.sec * 1000));
				case 'followersLessThanOrEq': return user.followersCount <= value.value;
				case 'followersMoreThanOrEq': return user.followersCount >= value.value;
				case 'followingLessThanOrEq': return user.followingCount <= value.value;
				case 'followingMoreThanOrEq': return user.followingCount >= value.value;
				case 'notesLessThanOrEq': return user.notesCount <= value.value;
				case 'notesMoreThanOrEq': return user.notesCount >= value.value;
				default: return false;
			}
		} catch { return false; }
	}

	@bindThis public async getRoles() { return await this.rolesCache.fetch(() => this.rolesRepository.findBy({})); }

	@bindThis
	public async prefetchUserAssigns(userIds: readonly MiUser['id'][]): Promise<void> {
		const missingIds = [...new Set(userIds)].filter(id => this.roleAssignmentByUserIdCache.get(id) === undefined);
		if (missingIds.length === 0) return;

		const genBefore = this.assignInvalidationGen;
		const [rows] = await Promise.all([
			this.roleAssignmentsRepository.findBy({ userId: In(missingIds) }),
			this.rolesCache.get() === undefined ? this.getRoles() : undefined,
		]);
		if (this.assignInvalidationGen !== genBefore) return;

		const grouped = new Map<MiUser['id'], MiRoleAssignment[]>();
		for (const row of rows) {
			const list = grouped.get(row.userId);
			if (list) list.push(row);
			else grouped.set(row.userId, [row]);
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
		const assigns = await this.roleAssignmentByUserIdCache.fetch(userId, () => this.roleAssignmentsRepository.findBy({ userId }));
		return assigns.length === 0 ? assigns : assigns.filter(a => a.expiresAt == null || a.expiresAt.getTime() > now);
	}

	private resolveAssignedRoles(roles: MiRole[], assigns: MiRoleAssignment[]): MiRole[] {
		if (assigns.length === 0) return [];
		const index = this.getRolesIndex(roles);
		const assigned: MiRole[] = [];
		const seen = new Set<MiRole['id']>();
		for (const a of assigns) {
			if (seen.has(a.roleId)) continue;
			seen.add(a.roleId);
			const role = index.byId.get(a.roleId);
			if (role != null) assigned.push(role);
		}
		return assigned;
	}

	@bindThis
	public async getUserRoles(userId: MiUser['id'], prefetchedUser?: MiUser) {
		const [roles, assigns] = await Promise.all([this.getRoles(), this.getUserAssigns(userId)]);
		const index = this.getRolesIndex(roles);
		const assigned = this.resolveAssignedRoles(roles, assigns);
		if (!index.hasConditional) return assigned;
		const user = prefetchedUser ?? await this.cacheService.findUserById(userId);
		return [...assigned, ...index.condRoles.filter(r => this.evalCond(user, assigned, r.condFormula))];
	}

	@bindThis
	public async getUserBadgeRoles(userId: MiUser['id'], prefetchedUser?: MiUser) {
		const [roles, assigns] = await Promise.all([this.getRoles(), this.getUserAssigns(userId)]);
		const index = this.getRolesIndex(roles);
		const assigned = this.resolveAssignedRoles(roles, assigns);
		const badges = assigned.length === 0 ? [] : assigned.filter(r => r.asBadge);
		if (index.badgeCondRoles.length === 0) return badges;
		const user = prefetchedUser ?? await this.cacheService.findUserById(userId);
		return [...badges, ...index.badgeCondRoles.filter(r => this.evalCond(user, assigned, r.condFormula))];
	}

	private getBasePolicyValue<K extends keyof RolePolicies>(name: K): RolePolicies[K] {
		const metaPolicies = this.meta.policies as Partial<RolePolicies> | undefined;
		return (metaPolicies && name in metaPolicies ? metaPolicies[name] : DEFAULT_POLICIES[name]) as RolePolicies[K];
	}

	private calcPolicyFromRoles<K extends keyof RolePolicies>(
		roles: MiRole[], name: K, baseValue: RolePolicies[K], aggregate: (values: RolePolicies[K][]) => RolePolicies[K],
	): RolePolicies[K] {
		if (roles.length === 0) return aggregate([baseValue]);
		const policies = roles.map(role => role.policies[name] ?? { priority: 0, useDefault: true });
		for (const prio of [2, 1] as const) {
			const matched = policies.filter(p => p.priority === prio);
			if (matched.length > 0) return aggregate(matched.map(p => p.useDefault ? baseValue : p.value));
		}
		return aggregate(policies.map(p => p.useDefault ? baseValue : p.value));
	}

	@bindThis
	public getUserPolicyFromRoles<K extends keyof RolePolicies>(roles: MiRole[], name: K): RolePolicies[K] {
		const baseValue = this.getBasePolicyValue(name);
		if (name === 'chatAvailability') {
			return this.calcPolicyFromRoles(roles, name, baseValue, (vs =>
				vs.some(v => v === 'available') ? 'available' : vs.some(v => v === 'readonly') ? 'readonly' : 'unavailable'
			) as (values: RolePolicies[K][]) => RolePolicies[K]);
		}
		if (name === 'uploadableFileTypes') {
			return this.calcPolicyFromRoles(roles, name, baseValue, (vs => {
				const set = new Set<string>();
				for (const arr of vs as string[][]) {
					for (const t of arr) if (t.trim() !== '') set.add(t.trim());
				}
				return [...set];
			}) as (values: RolePolicies[K][]) => RolePolicies[K]);
		}
		if (name === 'maxFileSizeMb') {
			const serverMax = Math.floor(this.config.maxFileSize / (1024 * 1024));
			return this.calcPolicyFromRoles(roles, name, baseValue, (vs => Math.min(serverMax, Math.max(...(vs as number[])))) as (values: RolePolicies[K][]) => RolePolicies[K]);
		}
		if (typeof DEFAULT_POLICIES[name] === 'boolean') {
			return this.calcPolicyFromRoles(roles, name, baseValue, (vs => (vs as boolean[]).some(v => v === true)) as (values: RolePolicies[K][]) => RolePolicies[K]);
		}
		return this.calcPolicyFromRoles(roles, name, baseValue, (vs => Math.max(...(vs as number[]))) as (values: RolePolicies[K][]) => RolePolicies[K]);
	}

	@bindThis
	public async getUserPolicy<K extends keyof RolePolicies>(userId: MiUser['id'] | null, name: K, prefetchedUser?: MiUser): Promise<RolePolicies[K]> {
		if (userId == null) return this.getBasePolicyValue(name);
		return this.getUserPolicyFromRoles(await this.getUserRoles(userId, prefetchedUser), name);
	}

	@bindThis
	public async getUserPolicies(userId: MiUser['id'] | null, prefetchedUser?: MiUser): Promise<RolePolicies> {
		const out: RolePolicies = { ...DEFAULT_POLICIES, ...this.meta.policies };
		if (userId == null) return out;
		const roles = await this.getUserRoles(userId, prefetchedUser);
		for (const key of Object.keys(DEFAULT_POLICIES) as Array<keyof RolePolicies>) {
			setPolicy(out, key, this.getUserPolicyFromRoles(roles, key));
		}
		return out;
	}

	private async hasRolePrivilege(
		user: { id: MiUser['id'] } | null,
		directCheck: (r: MiRole) => boolean,
		pickCond: (idx: NonNullable<RoleService['rolesIndex']>) => MiRole[],
	): Promise<boolean> {
		if (user == null) return false;
		if (this.meta.rootUserId === user.id) return true;
		const [roles, assigns] = await Promise.all([this.getRoles(), this.getUserAssigns(user.id)]);
		const index = this.getRolesIndex(roles);
		const assigned = this.resolveAssignedRoles(roles, assigns);
		if (assigned.some(directCheck)) return true;
		const cond = pickCond(index);
		if (cond.length === 0) return false;
		const fullUser = await this.cacheService.findUserById(user.id);
		return cond.some(r => this.evalCond(fullUser, assigned, r.condFormula));
	}

	@bindThis public isModerator(user: { id: MiUser['id'] } | null) { return this.hasRolePrivilege(user, r => r.isModerator || r.isAdministrator, idx => idx.modCondRoles); }
	@bindThis public isAdministrator(user: { id: MiUser['id'] } | null) { return this.hasRolePrivilege(user, r => r.isAdministrator, idx => idx.adminCondRoles); }
	@bindThis public async isExplorable(role: { id: MiRole['id'] } | null): Promise<boolean> { return role != null && Boolean((await this.rolesRepository.findOneBy({ id: role.id }))?.isExplorable); }

	@bindThis
	public async getModeratorIds(opts?: { includeAdmins?: boolean; includeRoot?: boolean; excludeExpire?: boolean }): Promise<MiUser['id'][]> {
		const includeAdmins = opts?.includeAdmins ?? true;
		const roles = (await this.getRoles()).filter(r => includeAdmins ? (r.isModerator || r.isAdministrator) : r.isModerator);
		const assigns = roles.length > 0 ? await this.roleAssignmentsRepository.findBy({ roleId: In(roles.map(r => r.id)) }) : [];
		const now = Date.now();
		const ids = new Set(assigns.filter(a => !opts?.excludeExpire || a.expiresAt == null || a.expiresAt.getTime() > now).map(a => a.userId));
		if (opts?.includeRoot && this.meta.rootUserId) ids.add(this.meta.rootUserId);
		return [...ids].sort((x, y) => x.localeCompare(y));
	}

	@bindThis public async getModerators(opts?: { includeAdmins?: boolean; includeRoot?: boolean; excludeExpire?: boolean }): Promise<MiUser[]> {
		const ids = await this.getModeratorIds(opts);
		return ids.length > 0 ? await this.usersRepository.findBy({ id: In(ids) }) : [];
	}

	@bindThis
	public async getAdministratorIds(): Promise<MiUser['id'][]> {
		const roles = (await this.getRoles()).filter(r => r.isAdministrator);
		const assigns = roles.length > 0 ? await this.roleAssignmentsRepository.findBy({ roleId: In(roles.map(r => r.id)) }) : [];
		return [...new Set(assigns.map(a => a.userId))].sort((x, y) => x.localeCompare(y));
	}

	@bindThis public async getAdministrators(): Promise<MiUser[]> {
		const ids = await this.getAdministratorIds();
		return ids.length > 0 ? await this.usersRepository.findBy({ id: In(ids) }) : [];
	}

	@bindThis
	public async assign(userId: MiUser['id'], roleId: MiRole['id'], expiresAt: Date | null = null, moderator?: MiUser): Promise<void> {
		const now = Date.now();
		const role = await this.rolesRepository.findOneByOrFail({ id: roleId });
		const created = await this.roleAssignmentsRepository.manager.transaction(async em => {
			const assignmentRepo = em.getRepository(MiRoleAssignment);
			const current = await assignmentRepo.findOneBy({ roleId, userId });
			if (current) {
				if (current.expiresAt && current.expiresAt.getTime() < now) await assignmentRepo.delete({ roleId, userId });
				else throw new RoleService.AlreadyAssignedError();
			}
			const assignment = assignmentRepo.create({ id: this.idService.gen(now), expiresAt, roleId, userId });
			await assignmentRepo.insert(assignment);
			await em.getRepository(MiRole).update(roleId, { lastUsedAt: new Date() });
			return assignment;
		});

		this.globalEventService.publishInternalEvent('userRoleAssigned', created);
		const user = await this.usersRepository.findOneByOrFail({ id: userId });
		if (role.isPublic && user.host === null) this.notificationService.createNotification(userId, 'roleAssigned', { roleId });
		if (moderator) {
			this.moderationLogService.log(moderator, 'assignRole', {
				roleId, roleName: role.name, userId, userUsername: user.username, userHost: user.host,
				expiresAt: expiresAt ? expiresAt.toISOString() : null,
			});
		}
	}

	@bindThis
	public async unassign(userId: MiUser['id'], roleId: MiRole['id'], moderator?: MiUser): Promise<void> {
		const now = new Date();
		const existing = await this.roleAssignmentsRepository.manager.transaction(async em => {
			const assignmentRepo = em.getRepository(MiRoleAssignment);
			const current = await assignmentRepo.findOneBy({ roleId, userId });
			if (current == null) throw new RoleService.NotAssignedError();
			if (current.expiresAt && current.expiresAt.getTime() < now.getTime()) {
				await assignmentRepo.delete({ roleId, userId });
				throw new RoleService.NotAssignedError();
			}
			await assignmentRepo.delete(current.id);
			await em.getRepository(MiRole).update(roleId, { lastUsedAt: now });
			return current;
		});

		this.globalEventService.publishInternalEvent('userRoleUnassigned', existing);
		if (moderator) {
			const [user, role] = await Promise.all([this.usersRepository.findOneByOrFail({ id: userId }), this.rolesRepository.findOneByOrFail({ id: roleId })]);
			this.moderationLogService.log(moderator, 'unassignRole', { roleId, roleName: role.name, userId, userUsername: user.username, userHost: user.host });
		}
	}

	@bindThis
	public async addNoteToRoleTimeline(note: Packed<'Note'>): Promise<void> {
		const roles = await this.getUserRoles(note.userId);
		if (roles.length === 0) return;
		const p = this.redisForTimelines.pipeline();
		for (const role of roles) {
			this.fanoutTimelineService.push(`roleTimeline:${role.id}`, note.id, 1000, p);
			this.globalEventService.publishRoleTimelineStream(role.id, 'note', note);
		}
		p.exec();
	}

	@bindThis
	public async create(values: Partial<MiRole>, moderator?: MiUser): Promise<MiRole> {
		const date = new Date();
		const created = await this.rolesRepository.insertOne({
			id: this.idService.gen(date.getTime()), updatedAt: date, lastUsedAt: date,
			name: values.name, description: values.description, color: values.color, iconUrl: values.iconUrl,
			target: values.target, condFormula: values.condFormula, isPublic: values.isPublic,
			isAdministrator: values.isAdministrator, isModerator: values.isModerator, isExplorable: values.isExplorable,
			asBadge: values.asBadge, preserveAssignmentOnMoveAccount: values.preserveAssignmentOnMoveAccount,
			canEditMembersByModerator: values.canEditMembersByModerator, displayOrder: values.displayOrder, policies: values.policies,
		});
		this.globalEventService.publishInternalEvent('roleCreated', created);
		if (moderator) this.moderationLogService.log(moderator, 'createRole', { roleId: created.id, role: created });
		return created;
	}

	@bindThis
	public async update(role: MiRole, params: Partial<MiRole>, moderator?: MiUser): Promise<void> {
		await this.rolesRepository.update(role.id, { updatedAt: new Date(), ...params });
		const updated = await this.rolesRepository.findOneByOrFail({ id: role.id });
		this.globalEventService.publishInternalEvent('roleUpdated', updated);
		if (moderator) this.moderationLogService.log(moderator, 'updateRole', { roleId: role.id, before: role, after: updated });
	}

	@bindThis
	public async delete(role: MiRole, moderator?: MiUser): Promise<void> {
		await this.rolesRepository.delete({ id: role.id });
		this.globalEventService.publishInternalEvent('roleDeleted', role);
		if (moderator) this.moderationLogService.log(moderator, 'deleteRole', { roleId: role.id, role });
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
		this.roleAssignmentByUserIdCache.dispose();
	}

	@bindThis public onApplicationShutdown(_signal?: string): void { this.dispose(); }
}
