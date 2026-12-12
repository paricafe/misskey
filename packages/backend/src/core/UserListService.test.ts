/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { UserListService } from './UserListService.js';
import type { MiUser } from '@/models/User.js';
import type { MiUserList } from '@/models/social-models.js';

test('a failed membership event does not skip the proxy follow after insert', async () => {
	const insert = vi.fn();
	const createFollowJob = vi.fn();
	const publishInternalEvent = vi.fn().mockRejectedValueOnce(new Error('redis unavailable')).mockResolvedValue(1);
	const service: UserListService = Object.assign(Object.create(UserListService.prototype), {
		roleService: { getUserPolicies: async () => ({ userEachUserListsLimit: 10 }) },
		userListMembershipsRepository: { countBy: async () => 0, insert },
		userEntityService: { pack: async () => ({}), isRemoteUser: () => true },
		idService: { gen: () => 'membership' },
		globalEventService: { publishInternalEvent, publishUserListStream: vi.fn() },
		queueService: { createFollowJob },
		systemAccountService: { fetch: async () => ({ id: 'proxy' }) },
	});
	await service.addMember({ id: 'target' } as MiUser, { id: 'list', userId: 'owner' } as MiUserList, { id: 'owner' } as MiUser);
	expect(insert).toHaveBeenCalledTimes(1);
	expect(publishInternalEvent).toHaveBeenCalledTimes(2);
	expect(createFollowJob).toHaveBeenCalledTimes(1);
});
