/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { IsNull, type EntityManager } from 'typeorm';
import { MiUser } from '@/models/User.js';
import { MiFollowing } from '@/models/social-models.js';

export async function acquireUserPairLock(em: EntityManager, userIdA: string, userIdB: string): Promise<void> {
	const [first, second] = userIdA < userIdB ? [userIdA, userIdB] : [userIdB, userIdA];
	await em.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`user-pair:${first}:${second}`]);
}

export async function incrementFollowCountersTx(em: EntityManager, followerId: string, followeeId: string): Promise<boolean> {
	const userRepo = em.getRepository(MiUser);
	const [followeeUser, followerUser] = await Promise.all([
		userRepo.findOneByOrFail({ id: followeeId }),
		userRepo.findOneByOrFail({ id: followerId }),
	]);
	if (followeeUser.movedToUri || followerUser.movedToUri) {
		return false;
	}
	await Promise.all([
		userRepo.increment({ id: followerId }, 'followingCount', 1),
		userRepo.increment({ id: followeeId }, 'followersCount', 1),
	]);
	return true;
}

export async function decrementFollowCountersTx(
	em: EntityManager,
	follower: Pick<MiUser, 'id' | 'movedToUri'>,
	followee: Pick<MiUser, 'id' | 'movedToUri'>,
): Promise<boolean> {
	if (!follower.movedToUri && !followee.movedToUri) {
		// 事务内仅在删除 following 成功后使用 GREATEST 原子扣减，防止并发重复扣减或负数计数
		await em.query('UPDATE "user" SET "followingCount" = GREATEST("followingCount" - 1, 0) WHERE id = $1', [follower.id]);
		await em.query('UPDATE "user" SET "followersCount" = GREATEST("followersCount" - 1, 0) WHERE id = $1', [followee.id]);
		return true;
	}

	const followingRepo = em.getRepository(MiFollowing);
	const userRepo = em.getRepository(MiUser);
	for (const user of [follower, followee]) {
		if (user.movedToUri) continue;
		const [followingCount, followersCount] = await Promise.all([
			followingRepo.count({ relations: { followee: true }, where: { followerId: user.id, followee: { movedToUri: IsNull() } } }),
			followingRepo.count({ relations: { follower: true }, where: { followeeId: user.id, follower: { movedToUri: IsNull() } } }),
		]);
		await userRepo.update({ id: user.id }, { followingCount, followersCount });
	}
	return false;
}
