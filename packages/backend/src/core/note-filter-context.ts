/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CacheService } from '@/core/CacheService.js';
import type { NoteFilterContext } from '@/core/QueryService.js';
import type { MiUser } from '@/models/User.js';

export async function fetchNoteFilterContext(
	cacheService: CacheService,
	meId: MiUser['id'],
	opts?: { includeFollowings?: boolean; includeRenoteMutings?: boolean },
): Promise<NoteFilterContext> {
	const includeRenoteMutings = opts?.includeRenoteMutings ?? true;
	const [
		mutedUserIds,
		blockedByUserIds,
		renoteMutedUserIds,
		profile,
		followings,
	] = await Promise.all([
		cacheService.userMutingsCache.fetch(meId),
		cacheService.userBlockedCache.fetch(meId),
		includeRenoteMutings ? cacheService.renoteMutingsCache.fetch(meId) : Promise.resolve(undefined),
		cacheService.userProfileCache.fetch(meId),
		opts?.includeFollowings ? cacheService.userFollowingsCache.fetch(meId) : Promise.resolve(undefined),
	]);

	return {
		mutedUserIds,
		blockedByUserIds,
		...(renoteMutedUserIds !== undefined ? { renoteMutedUserIds } : {}),
		mutedInstances: profile.mutedInstances,
		...(followings !== undefined ? { followingUserIds: Object.keys(followings) } : {}),
	};
}
