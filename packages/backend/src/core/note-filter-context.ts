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
	opts?: { includeFollowings?: boolean },
): Promise<NoteFilterContext> {
	const [
		mutedUserIds,
		blockedByUserIds,
		renoteMutedUserIds,
		profile,
		followings,
	] = await Promise.all([
		cacheService.userMutingsCache.fetch(meId),
		cacheService.userBlockedCache.fetch(meId),
		cacheService.renoteMutingsCache.fetch(meId),
		cacheService.userProfileCache.fetch(meId),
		opts?.includeFollowings ? cacheService.userFollowingsCache.fetch(meId) : Promise.resolve(undefined),
	]);

	return {
		mutedUserIds,
		blockedByUserIds,
		renoteMutedUserIds,
		mutedInstances: profile.mutedInstances,
		...(followings !== undefined ? { followingUserIds: Object.keys(followings) } : {}),
	};
}
