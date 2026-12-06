/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { RoleService } from './RoleService.js';

function createRoleHarness(roles: any[] = [], assigns: any[] = []) {
	const redisStore = new Map<string, string>();
	const redisMain: any = new EventEmitter();
	redisMain.get = vi.fn(async (k: string) => redisStore.get(k) ?? null);
	redisMain.mget = vi.fn(async (...keys: string[]) => keys.map(k => redisStore.get(k) ?? null));
	redisMain.set = vi.fn(async (k: string, v: string) => { redisStore.set(k, v); return 'OK'; });
	redisMain.del = vi.fn(async (...keys: string[]) => keys.reduce((n, k) => n + (redisStore.delete(k) ? 1 : 0), 0));
	redisMain.incr = vi.fn(async (k: string) => {
		const next = (Number.parseInt(redisStore.get(k) ?? '0', 10) || 0) + 1;
		redisStore.set(k, String(next));
		return next;
	});
	redisMain.eval = vi.fn(async (_script: string, numKeys: number, ...args: string[]) => {
		const keys = args.slice(0, numKeys);
		const vals = args.slice(numKeys);
		if (_script.includes('INCR')) {
			const cur = Number.parseInt(redisStore.get(keys[0]) ?? '0', 10) || 0;
			redisStore.set(keys[0], String(cur + 1));
			redisStore.delete(keys[1]);
			return 1;
		}
		if (_script.includes('GET')) {
			const cur = redisStore.get(keys[0]) ?? '0';
			if (cur !== vals[0]) return 0;
			redisStore.set(keys[1], vals[1]);
			return 1;
		}
		return 1;
	});

	const redisSub: any = new EventEmitter();
	redisSub.subscribe = vi.fn(async () => 1);

	const rolesRepository: any = {
		find: vi.fn(async () => roles),
		findBy: vi.fn(async () => roles),
		findOneBy: vi.fn(async ({ id }: any) => roles.find(r => r.id === id) ?? null),
	};
	const roleAssignmentsRepository: any = {
		findBy: vi.fn(async () => assigns),
		delete: vi.fn(async () => ({ affected: 1 })),
	};
	const cacheService: any = {
		findUserById: vi.fn(async (id: string) => ({
			id,
			host: null,
			isModerator: false,
			isAdmin: false,
			isBot: false,
			isCat: false,
			followersCount: 0,
			followingCount: 0,
			notesCount: 0,
			createdAt: new Date('2025-01-01T00:00:00Z'),
			updatedAt: new Date('2025-01-01T00:00:00Z'),
		})),
	};

	const service = new RoleService(
		{ get: vi.fn(() => ({})) } as any,
		{ host: 'local.example', url: 'https://local.example' } as any,
		{} as any,
		redisMain,
		redisSub,
		{} as any,
		rolesRepository,
		roleAssignmentsRepository,
		cacheService,
		{
			notify: vi.fn(),
			isLocalUser: (u: any) => u.host == null,
			isRemoteUser: (u: any) => u.host != null,
		} as any,
		{ publishInternalEvent: vi.fn() } as any,
		{ gen: () => 'id1' } as any,
		{ log: vi.fn() } as any,
		{} as any,
	);

	return { service, rolesRepository, roleAssignmentsRepository, cacheService };
}

describe('RoleService batching and badge fast paths', () => {
	const cleanups: RoleService[] = [];
	afterEach(() => {
		while (cleanups.length > 0) cleanups.pop()?.dispose();
	});

	test('prefetchUserAssigns coalesces multiple users into one findBy query and warms rolesCache', async () => {
		const role = {
			id: 'role1',
			name: 'Verified',
			target: 'manual',
			isPublic: true,
			isExplorable: true,
			asBadge: true,
			canEditMembersByModerator: false,
			policies: {},
			condFormula: {},
			displayOrder: 0,
			iconUrl: null,
			description: '',
		};
		const assigns = [
			{ id: 'a1', userId: 'u1', roleId: 'role1', expiresAt: null },
			{ id: 'a2', userId: 'u2', roleId: 'role1', expiresAt: null },
		];
		const { service, rolesRepository, roleAssignmentsRepository } = createRoleHarness([role], assigns);
		cleanups.push(service);

		await service.prefetchUserAssigns(['u1', 'u2', 'u3', 'u1']);

		expect(roleAssignmentsRepository.findBy).toHaveBeenCalledTimes(1);
		expect(rolesRepository.find.mock.calls.length + rolesRepository.findBy.mock.calls.length).toBeGreaterThanOrEqual(1);

		const rolesCallsBefore = rolesRepository.find.mock.calls.length + rolesRepository.findBy.mock.calls.length;
		const assignCallsBefore = roleAssignmentsRepository.findBy.mock.calls.length;
		const u1Roles = await service.getUserRoles('u1');
		expect(u1Roles.map(r => r.id)).toEqual(['role1']);
		expect(roleAssignmentsRepository.findBy).toHaveBeenCalledTimes(assignCallsBefore);
		expect(rolesRepository.find.mock.calls.length + rolesRepository.findBy.mock.calls.length).toBe(rolesCallsBefore);
	});

	test('prefetchUserAssigns discards stale results on concurrent userRoleUnassigned event', async () => {
		let resolveQuery!: (rows: any[]) => void;
		const { service, roleAssignmentsRepository } = createRoleHarness(
			[{
				id: 'role1',
				name: 'Member',
				target: 'manual',
				isPublic: true,
				asBadge: true,
				policies: {},
				condFormula: {},
				displayOrder: 0,
			}],
			[],
		);
		cleanups.push(service);

		roleAssignmentsRepository.findBy.mockImplementationOnce(() => new Promise(resolve => {
			resolveQuery = resolve;
		}));

		const internalHandler = (service as unknown as { onInternalEvent: (event: any) => Promise<void> }).onInternalEvent;
		const prefetchPromise = service.prefetchUserAssigns(['u1', 'u2']);

		await vi.waitFor(() => {
			expect(roleAssignmentsRepository.findBy).toHaveBeenCalledTimes(1);
		});

		await internalHandler({
			type: 'userRoleUnassigned',
			body: { id: 'a1', userId: 'u1', roleId: 'role1' },
		});

		resolveQuery([
			{ id: 'a1', userId: 'u1', roleId: 'role1', expiresAt: null },
			{ id: 'a2', userId: 'u2', roleId: 'role1', expiresAt: null },
		]);
		await prefetchPromise;

		roleAssignmentsRepository.findBy.mockResolvedValueOnce([]);
		const u1Roles = await service.getUserRoles('u1');
		expect(u1Roles).toEqual([]);
		expect(roleAssignmentsRepository.findBy).toHaveBeenCalledTimes(2);
	});

	test('getUserBadgeRoles avoids cacheService.findUserById when prefetchedUser is passed', async () => {
		const condRole = {
			id: 'cond1',
			name: 'Veteran',
			target: 'conditional',
			isPublic: true,
			isExplorable: false,
			asBadge: true,
			policies: {},
			condFormula: { id: 'f1', type: 'isLocal' },
			displayOrder: 1,
			iconUrl: 'https://local.example/badge.png',
			description: '',
		};
		const { service, cacheService } = createRoleHarness([condRole], []);
		cleanups.push(service);

		const prefetchedUser: any = {
			id: 'u1',
			host: null,
			isModerator: false,
			isAdmin: false,
			isBot: false,
			isCat: false,
			followersCount: 0,
			followingCount: 0,
			notesCount: 0,
			createdAt: new Date('2025-01-01T00:00:00Z'),
			updatedAt: new Date('2025-01-01T00:00:00Z'),
		};

		const badgesWithPrefetch = await service.getUserBadgeRoles('u1', prefetchedUser);
		expect(badgesWithPrefetch.map(b => b.name)).toEqual(['Veteran']);
		expect(cacheService.findUserById).not.toHaveBeenCalled();

		const badgesWithoutPrefetch = await service.getUserBadgeRoles('u1');
		expect(badgesWithoutPrefetch.map(b => b.name)).toEqual(['Veteran']);
		expect(cacheService.findUserById).toHaveBeenCalledTimes(1);
		expect(cacheService.findUserById).toHaveBeenCalledWith('u1');
	});

	test('isModerator and getUserPolicies(id, prefetchedUser) skip cacheService.findUserById when conditional roles are non-moderator', async () => {
		const condRole = {
			id: 'cond1',
			name: 'Veteran',
			target: 'conditional',
			isPublic: true,
			isExplorable: false,
			isModerator: false,
			isAdministrator: false,
			asBadge: true,
			policies: {},
			condFormula: { id: 'f1', type: 'isLocal' },
			displayOrder: 1,
			iconUrl: null,
			description: '',
		};
		const { service, cacheService } = createRoleHarness([condRole], []);
		cleanups.push(service);

		const prefetchedUser: any = {
			id: 'u1',
			host: null,
			isModerator: false,
			isAdmin: false,
			isBot: false,
			isCat: false,
			followersCount: 0,
			followingCount: 0,
			notesCount: 0,
			createdAt: new Date('2025-01-01T00:00:00Z'),
			updatedAt: new Date('2025-01-01T00:00:00Z'),
		};

		await expect(service.isModerator({ id: 'u1' })).resolves.toBe(false);
		const policies = await service.getUserPolicies('u1', prefetchedUser);
		expect(policies.gtlAvailable).toBe(true);
		expect(cacheService.findUserById).not.toHaveBeenCalled();
	});
});
