/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES } from '@@/js/achievements.js';
import type { AchievementType } from '@@/js/achievements.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { $i } from '@/i.js';

export { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES };
export type { AchievementBadgeDef, AchievementBadgeFrame, AchievementType } from '@@/js/achievements.js';

export const claimedAchievements: AchievementType[] = ($i && $i.achievements) ? $i.achievements.map(x => x.name) : [];

const claimingQueue = new Set<string>();

export async function claimAchievement(type: AchievementType) {
	if ($i == null) return;
	if ($i.movedTo) return;
	if (claimedAchievements.includes(type)) return;
	claimingQueue.add(type);
	claimedAchievements.push(type);
	await new Promise(resolve => window.setTimeout(resolve, (claimingQueue.size - 1) * 500));
	window.setTimeout(() => {
		claimingQueue.delete(type);
	}, 500);
	misskeyApi('i/claim-achievement', { name: type }, undefined, undefined, { silent: true }).catch((err: unknown) => {
		const status = (err as { httpStatus?: number; status?: number } | null)?.httpStatus
			?? (err as { status?: number } | null)?.status;
		const isTransient = err instanceof TypeError
			|| status === 0
			|| status === 429
			|| (typeof status === 'number' && status >= 500)
			|| (err != null && typeof err === 'object' && 'isNetworkError' in err);
		if (isTransient) {
			const idx = claimedAchievements.indexOf(type);
			if (idx !== -1) claimedAchievements.splice(idx, 1);
		}
	});
}

if (_DEV_) {
	(window as any).unlockAllAchievements = () => {
		for (const t of ACHIEVEMENT_TYPES) {
			claimAchievement(t);
		}
	};
}
