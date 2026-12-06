/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES } from '@@/js/achievements.js';
import type * as Misskey from 'misskey-js';
import type { AchievementBadgeDef, AchievementBadgeFrame, AchievementType } from '@@/js/achievements.js';
import { pakkiApi } from '@/runtime/api.js';
import { getAccount, patchAccount } from '@/runtime/session.js';

export { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES };
export type { AchievementBadgeDef, AchievementBadgeFrame, AchievementType };

const claimedSet = new Set<string>(
	getAccount()?.achievements?.map((x) => x.name) ?? [],
);

const claimingQueue = new Set<string>();

type PakkiAchievementName = NonNullable<Misskey.entities.MeDetailed['achievements']>[number]['name'];

export async function claimAchievement(type: string): Promise<void> {
	const account = getAccount();
	if (!account || account.movedTo) return;
	const existing = account.achievements?.some((a) => a.name === type);
	if (existing || claimedSet.has(type)) return;

	claimingQueue.add(type);
	claimedSet.add(type);
	try {
		await new Promise((resolve) => window.setTimeout(resolve, (claimingQueue.size - 1) * 500));
		window.setTimeout(() => {
			claimingQueue.delete(type);
		}, 500);
		await pakkiApi('i/claim-achievement', { name: type });
		const latest = getAccount();
		if (latest && (ACHIEVEMENT_TYPES as readonly string[]).includes(type)) {
			patchAccount({
				achievements: [
					...(latest.achievements ?? []),
					{ name: type as PakkiAchievementName, unlockedAt: Date.now() },
				],
			});
		}
	} catch {
	}
}

export function runBootAchievements(): void {
	const account = getAccount();
	if (!account || account.movedTo) return;

	const now = new Date();
	const month = now.getMonth() + 1;
	const day = now.getDate();

	if (account.birthday) {
		const [, bm, bd] = account.birthday.split('-').map((n) => Number.parseInt(n, 10));
		if (bm === month && bd === day) {
			void claimAchievement('loggedInOnBirthday');
		}
	}
	if (month === 1 && day === 1) {
		void claimAchievement('loggedInOnNewYearsDay');
	}

	const loginMilestones = [3, 7, 15, 30, 60, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
	for (const days of loginMilestones) {
		if (account.loggedInDays >= days) void claimAchievement(`login${days}`);
	}

	if (account.notesCount > 0) void claimAchievement('notes1');
	const noteMilestones = [10, 100, 500, 1000, 5000, 10000, 20000, 30000, 40000, 50000, 60000, 70000, 80000, 90000, 100000];
	for (const n of noteMilestones) {
		if (account.notesCount >= n) void claimAchievement(`notes${n}`);
	}

	const followerMilestones = [1, 10, 50, 100, 300, 500, 1000];
	for (const f of followerMilestones) {
		if (account.followersCount >= f) void claimAchievement(`followers${f}`);
	}

	const created = new Date(account.createdAt);
	for (const years of [1, 2, 3]) {
		const milestone = new Date(created);
		milestone.setFullYear(milestone.getFullYear() + years);
		if (now >= milestone) {
			void claimAchievement(`passedSinceAccountCreated${years}`);
		}
	}

	if ((account.achievements?.length ?? 0) >= 30) {
		void claimAchievement('collectAchievements30');
	}
}
