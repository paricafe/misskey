/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiRole } from '@/models/Role.js';
import type { MiRoleAssignment } from '@/models/RoleAssignment.js';
import { RoleService } from './RoleService.js';

describe('RoleService cache invalidation under concurrent revocation', () => {
	test('revoking an admin role while a DB fetch is in flight prevents stale permissions from populating cache', async () => {
		const redisForSub = {
			on: vi.fn(),
			off: vi.fn(),
			subscribe: vi.fn(),
		};
		const roles = [{ id: 'admin-role', isAdministrator: true, isModerator: false, target: 'manual', condFormula: {} }] as unknown as MiRole[];
		let resolveRoles!: (value: MiRole[]) => void;
		let resolveAssignments!: (value: MiRoleAssignment[]) => void;

		const rolesRepository = {
			findBy: vi.fn()
				.mockImplementationOnce(() => new Promise<MiRole[]>(resolve => { resolveRoles = resolve; }))
				.mockResolvedValue([{ id: 'admin-role', isAdministrator: false, isModerator: false, target: 'manual', condFormula: {} }]),
		};
		const roleAssignmentsRepository = {
			findBy: vi.fn()
				.mockImplementationOnce(() => new Promise<MiRoleAssignment[]>(resolve => { resolveAssignments = resolve; }))
				.mockResolvedValue([]),
		};

		const service = new RoleService(
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			redisForSub as never,
			{} as never,
			rolesRepository as never,
			roleAssignmentsRepository as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
		);
		const internalHandler = (service as unknown as { onInternalEvent: (event: any) => Promise<void> }).onInternalEvent;

		try {
			const user = { id: 'u1', host: null } as never;
			const firstCheck = service.isAdministrator(user);
			await vi.waitFor(() => {
				expect(rolesRepository.findBy).toHaveBeenCalledTimes(1);
			});

			await internalHandler({ type: 'roleUpdated', body: { id: 'admin-role' } });
			resolveRoles(roles);

			await vi.waitFor(() => {
				expect(roleAssignmentsRepository.findBy).toHaveBeenCalledTimes(1);
			});

			await internalHandler({ type: 'userRoleUnassigned', body: { id: 'assign-1', userId: 'u1' } });
			resolveAssignments([{ id: 'assign-1', userId: 'u1', roleId: 'admin-role', expiresAt: null }] as unknown as MiRoleAssignment[]);

			await firstCheck;

			await expect(service.isAdministrator(user)).resolves.toBe(false);
			expect(rolesRepository.findBy).toHaveBeenCalledTimes(2);
			expect(roleAssignmentsRepository.findBy).toHaveBeenCalledTimes(2);
		} finally {
			service.dispose();
		}
	});
});
