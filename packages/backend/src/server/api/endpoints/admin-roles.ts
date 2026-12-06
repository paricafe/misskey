/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets } from 'typeorm';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const adminRolesEndpoints = {
	'admin/roles/assign': defineEndpoint({
		tags: ['admin', 'role'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:roles',
		errors: {
			noSuchRole: err('NO_SUCH_ROLE', 'No such role.', '6503c040-6af4-4ed9-bf07-f2dd16678eab'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '558ea170-f653-4700-94d0-5a818371d0df'),
			accessDenied: err('ACCESS_DENIED', 'Only administrators can edit members of the role.', '25b5bc31-dc79-4ebd-9bd2-c84978fd052c'),
		},
	}, p.obj({ roleId: p.id(), userId: p.id(), expiresAt: p.intN() }, ['roleId', 'userId']), async (ps, me, ctx, ext) => {
		const role = await ctx.rolesRepository.findOneBy({ id: ps.roleId });
		if (role == null) {
			throw new ApiError(ext.errors.noSuchRole);
		}

		if (!role.canEditMembersByModerator && !(await ctx.roleService.isAdministrator(me))) {
			throw new ApiError(ext.errors.accessDenied);
		}

		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });
		if (user == null) {
			throw new ApiError(ext.errors.noSuchUser);
		}

		if (ps.expiresAt && ps.expiresAt <= Date.now()) {
			return;
		}

		await ctx.roleService.assign(user.id, role.id, ps.expiresAt ? new Date(ps.expiresAt) : null, me);
	}),
	'admin/roles/create': defineEndpoint({
		tags: ['admin', 'role'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:roles',
		res: s.ref('Role'),
	}, p.obj({
		name: p.str(),
		description: p.str(),
		color: p.strN(),
		iconUrl: p.strN(),
		target: p.en(['manual', 'conditional']),
		condFormula: { type: 'object' },
		isPublic: p.bool(),
		isModerator: p.bool(),
		isAdministrator: p.bool(),
		isExplorable: p.bool({ default: false }),
		asBadge: p.bool(),
		preserveAssignmentOnMoveAccount: p.bool(),
		canEditMembersByModerator: p.bool(),
		displayOrder: p.num(),
		policies: { type: 'object' },
	}, [
		'name',
		'description',
		'color',
		'iconUrl',
		'target',
		'condFormula',
		'isPublic',
		'isModerator',
		'isAdministrator',
		'asBadge',
		'canEditMembersByModerator',
		'displayOrder',
		'policies',
	]), async (ps, me, ctx) => {
		const created = await ctx.roleService.create(ps, me);

		return await ctx.roleEntityService.pack(created, me);
	}),
	'admin/roles/delete': defineEndpoint({
		tags: ['admin', 'role'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:roles',
		errors: { noSuchRole: err('NO_SUCH_ROLE', 'No such role.', 'de0d6ecd-8e0a-4253-88ff-74bc89ae3d45') },
	}, p.obj({ roleId: p.id() }, ['roleId']), async (ps, me, ctx, ext) => {
		const role = await ctx.rolesRepository.findOneBy({ id: ps.roleId });
		if (role == null) {
			throw new ApiError(ext.errors.noSuchRole);
		}
		await ctx.roleService.delete(role, me);
	}),
	'admin/roles/list': defineEndpoint({
		tags: ['admin', 'role'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:roles',
		res: s.arr(s.ref('Role')),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const roles = await ctx.rolesRepository.find({
			order: { lastUsedAt: 'DESC' },
		});
		return await ctx.roleEntityService.packMany(roles, me);
	}),
	'admin/roles/show': defineEndpoint({
		tags: ['admin', 'role'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:roles',
		errors: { noSuchRole: err('NO_SUCH_ROLE', 'No such role.', '07dc7d34-c0d8-49b7-96c6-db3ce64ee0b3') },
		res: s.ref('Role'),
	}, p.obj({ roleId: p.id() }, ['roleId']), async (ps, me, ctx, ext) => {
		const role = await ctx.rolesRepository.findOneBy({ id: ps.roleId });
		if (role == null) {
			throw new ApiError(ext.errors.noSuchRole);
		}
		return await ctx.roleEntityService.pack(role, me);
	}),
	'admin/roles/unassign': defineEndpoint({
		tags: ['admin', 'role'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:roles',
		errors: {
			noSuchRole: err('NO_SUCH_ROLE', 'No such role.', '6e519036-a70d-4c76-b679-bc8fb18194e2'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '2b730f78-1179-461b-88ad-d24c9af1a5ce'),
			notAssigned: err('NOT_ASSIGNED', 'Not assigned.', 'b9060ac7-5c94-4da4-9f55-2047c953df44'),
			accessDenied: err('ACCESS_DENIED', 'Only administrators can edit members of the role.', '24636eee-e8c1-493e-94b2-e16ad401e262'),
		},
	}, p.obj({ roleId: p.id(), userId: p.id() }, ['roleId', 'userId']), async (ps, me, ctx, ext) => {
		const role = await ctx.rolesRepository.findOneBy({ id: ps.roleId });
		if (role == null) {
			throw new ApiError(ext.errors.noSuchRole);
		}

		if (!role.canEditMembersByModerator && !(await ctx.roleService.isAdministrator(me))) {
			throw new ApiError(ext.errors.accessDenied);
		}

		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });
		if (user == null) {
			throw new ApiError(ext.errors.noSuchUser);
		}

		await ctx.roleService.unassign(user.id, role.id, me);
	}),
	'admin/roles/update-default-policies': defineEndpoint({
		tags: ['admin', 'role'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:roles',
	}, p.obj({ policies: { type: 'object' } }, ['policies']), async (ps, me, ctx) => {
		const before = await ctx.metaService.fetch(true);

		await ctx.metaService.update({
			policies: ps.policies,
		});

		const after = await ctx.metaService.fetch(true);

		ctx.globalEventService.publishInternalEvent('policiesUpdated', after.policies);
		ctx.moderationLogService.log(me, 'updateServerSettings', {
			before: before.policies,
			after: after.policies,
		});
	}),
	'admin/roles/update': defineEndpoint({
		tags: ['admin', 'role'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:roles',
		errors: { noSuchRole: err('NO_SUCH_ROLE', 'No such role.', 'cd23ef55-09ad-428a-ac61-95a45e124b32') },
	}, p.obj({
		roleId: p.id(),
		name: p.str(),
		description: p.str(),
		color: p.strN(),
		iconUrl: p.strN(),
		target: p.en(['manual', 'conditional']),
		condFormula: { type: 'object' },
		isPublic: p.bool(),
		isModerator: p.bool(),
		isAdministrator: p.bool(),
		isExplorable: p.bool(),
		asBadge: p.bool(),
		preserveAssignmentOnMoveAccount: p.bool(),
		canEditMembersByModerator: p.bool(),
		displayOrder: p.num(),
		policies: { type: 'object' },
	}, ['roleId']), async (ps, me, ctx, ext) => {
		const role = await ctx.rolesRepository.findOneBy({ id: ps.roleId });
		if (role == null) {
			throw new ApiError(ext.errors.noSuchRole);
		}

		await ctx.roleService.update(role, {
			name: ps.name,
			description: ps.description,
			color: ps.color,
			iconUrl: ps.iconUrl,
			target: ps.target,
			condFormula: ps.condFormula,
			isPublic: ps.isPublic,
			isModerator: ps.isModerator,
			isAdministrator: ps.isAdministrator,
			isExplorable: ps.isExplorable,
			asBadge: ps.asBadge,
			preserveAssignmentOnMoveAccount: ps.preserveAssignmentOnMoveAccount,
			canEditMembersByModerator: ps.canEditMembersByModerator,
			displayOrder: ps.displayOrder,
			policies: ps.policies,
		}, me);
	}),
	'admin/roles/users': defineEndpoint({
		tags: ['admin', 'role', 'users'],
		requireCredential: false,
		requireModerator: true,
		kind: 'read:admin:roles',
		errors: { noSuchRole: err('NO_SUCH_ROLE', 'No such role.', '224eff5e-2488-4b18-b3e7-f50d94421648') },
		res: s.bareArr({
			type: 'object',
			properties: {
				id: { type: 'string', format: 'misskey:id' },
				createdAt: { type: 'string', format: 'date-time' },
				user: { ref: 'UserDetailed' },
				expiresAt: { type: 'string', format: 'date-time', nullable: true },
			},
			required: ['id', 'createdAt', 'user'],
		}),
	}, p.paged({ roleId: p.id() }, ['roleId']), async (ps, me, ctx, ext) => {
		const role = await ctx.rolesRepository.findOneBy({
			id: ps.roleId,
		});

		if (role == null) {
			throw new ApiError(ext.errors.noSuchRole);
		}

		const query = ctx.queryService.makePaginationQuery(ctx.roleAssignmentsRepository.createQueryBuilder('assign'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('assign.roleId = :roleId', { roleId: role.id })
			.andWhere(new Brackets(qb => {
				qb
					.where('assign.expiresAt IS NULL')
					.orWhere('assign.expiresAt > :now', { now: new Date() });
			}))
			.innerJoinAndSelect('assign.user', 'user');

		const assigns = await query
			.limit(ps.limit)
			.getMany();

		const _users = assigns.map(({ user, userId }) => user ?? userId);
		const _userMap = await ctx.userEntityService.packMany(_users, me, { schema: 'UserDetailed' })
			.then(users => new Map(users.map(u => [u.id, u])));
		return await Promise.all(assigns.map(async assign => ({
			id: assign.id,
			createdAt: ctx.idService.parse(assign.id).date.toISOString(),
			user: _userMap.get(assign.userId) ?? await ctx.userEntityService.pack(assign.user!, me, { schema: 'UserDetailed' }),
			expiresAt: assign.expiresAt?.toISOString() ?? null,
		})));
	}),
};
