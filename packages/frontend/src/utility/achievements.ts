/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES } from '@@/js/achievements.js';
import type { AchievementBadgeDef, AchievementBadgeFrame, AchievementType } from '@@/js/achievements.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { $i } from '@/i.js';

export { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES };
export type { AchievementBadgeDef, AchievementBadgeFrame, AchievementType };

export const claimedAchievements: typeof ACHIEVEMENT_TYPES[number][] = ($i && $i.achievements) ? $i.achievements.map(x => x.name) : [];

const claimingQueue = new Set<string>();

export async function claimAchievement(type: typeof ACHIEVEMENT_TYPES[number]) {
	if ($i == null) return;
	if ($i.movedTo) return;
	if (claimedAchievements.includes(type)) return;
	claimingQueue.add(type);
	claimedAchievements.push(type);
	await new Promise(resolve => window.setTimeout(resolve, (claimingQueue.size - 1) * 500));
	window.setTimeout(() => {
		claimingQueue.delete(type);
	}, 500);
	await misskeyApi('i/claim-achievement', { name: type });
	window.setTimeout(() => {
		if (!$i) return;
		$i.achievements.push({
			name: type,
			unlockedAt: Date.now(),
		});
	}, 500);
}
