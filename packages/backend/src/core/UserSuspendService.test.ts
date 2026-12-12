/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { MiModerationLog } from '@/models/moderation-models.js';
import { MiFollowRequest } from '@/models/social-models.js';
import { MiUser } from '@/models/User.js';
import { ModerationLogService } from './ModerationLogService.js';
import { UserSuspendService } from './UserSuspendService.js';

const user = { id: 'target', username: 'alice', host: null } as MiUser;
const moderator = { id: 'moderator' } as MiUser;

function setup() {
	const insert = vi.fn().mockResolvedValue({});
	const em = {
		update: vi.fn().mockResolvedValue({ affected: 1 }),
		delete: vi.fn().mockResolvedValue({ affected: 2 }),
		getRepository: vi.fn(() => ({ insert })),
		existsBy: vi.fn().mockResolvedValue(true),
	};
	const committed = vi.fn();
	const transaction = vi.fn(async (callback: (manager: typeof em) => Promise<boolean>) => {
		const result = await callback(em);
		committed();
		return result;
	});
	const invalidate = vi.fn();
	const publish = vi.fn().mockResolvedValue(1);
	const deliverMany = vi.fn().mockResolvedValue(undefined);
	const createUnfollowJob = vi.fn().mockResolvedValue([]);
	const renderUndo = vi.fn().mockReturnValue({ type: 'Undo' });
	const service = new UserSuspendService(
		{ manager: { transaction } } as never,
		{ find: vi.fn().mockResolvedValue([
			{ followerId: 'target', followeeId: 'a', followeeSharedInbox: 'https://example.org/inbox' },
			{ followerId: 'target', followeeId: 'b', followeeSharedInbox: 'https://example.org/inbox' },
		]) } as never,
		{ isLocalUser: () => true, genLocalUserUri: () => 'https://example.com/alice' } as never,
		{ deliverMany, createUnfollowJob } as never,
		{ publishInternalEvent: publish } as never,
		{ renderDelete: () => ({ type: 'Delete' }), renderUndo, addContext: (activity: unknown) => activity } as never,
		new ModerationLogService({ insert: vi.fn() } as never, { gen: () => 'log-id' } as never),
		{ invalidateUserLocalCaches: invalidate } as never,
	);
	return { service, em, insert, committed, invalidate, publish, deliverMany, createUnfollowJob, renderUndo };
}

describe('UserSuspendService', () => {
	test('commits the audit and bidirectional request cleanup before independent notifications', async () => {
		const { service, em, insert, committed, invalidate, publish, deliverMany, createUnfollowJob } = setup();
		publish.mockRejectedValueOnce(new Error('Redis unavailable'));
		await service.suspend(user, moderator);

		expect(em.update).toHaveBeenCalledWith(MiUser, { id: user.id, isSuspended: false }, { isSuspended: true });
		expect(em.delete).toHaveBeenCalledWith(MiFollowRequest, [{ followeeId: user.id }, { followerId: user.id }]);
		expect(em.getRepository).toHaveBeenCalledWith(MiModerationLog);
		expect(insert).toHaveBeenCalledWith({ id: 'log-id', userId: moderator.id, type: 'suspend', info: { userId: user.id, userUsername: 'alice', userHost: null } });
		expect(insert).toHaveBeenCalledBefore(committed);
		expect(committed).toHaveBeenCalledBefore(invalidate);
		expect(invalidate).toHaveBeenCalledWith(user.id);
		expect(invalidate).toHaveBeenCalledBefore(publish);
		expect(em.existsBy).toHaveBeenCalledWith(MiUser, { id: user.id, isSuspended: true });
		expect(publish).toHaveBeenCalledTimes(2);
		expect(publish).toHaveBeenCalledWith('userChangeSuspendedState', { id: user.id, isSuspended: true });
		expect(deliverMany).toHaveBeenCalledTimes(1);
		expect(deliverMany).toHaveBeenCalledWith(user, { type: 'Delete' }, new Map([['https://example.org/inbox', true]]));
		expect(createUnfollowJob).toHaveBeenCalledExactlyOnceWith([
			{ from: { id: user.id }, to: { id: 'a' }, silent: true },
			{ from: { id: user.id }, to: { id: 'b' }, silent: true },
		]);
	});

	test.each(['cleanup', 'audit'])('aborts a failed %s without publishing a state change', async step => {
		const { service, em, insert, committed, invalidate, publish, deliverMany, createUnfollowJob } = setup();
		(step === 'cleanup' ? em.delete : insert).mockRejectedValueOnce(new Error(step));
		await expect(service.suspend(user, moderator)).rejects.toThrow(step);
		expect(committed).not.toHaveBeenCalled();
		expect(invalidate).not.toHaveBeenCalled();
		expect(publish).not.toHaveBeenCalled();
		expect(deliverMany).not.toHaveBeenCalled();
		expect(createUnfollowJob).not.toHaveBeenCalled();
	});

	test('does not repeat work for an already suspended account', async () => {
		const { service, em, insert, publish, deliverMany, createUnfollowJob } = setup();
		em.update.mockResolvedValueOnce({ affected: 0 });
		await service.suspend(user, moderator);
		expect(em.delete).not.toHaveBeenCalled();
		expect(insert).not.toHaveBeenCalled();
		expect(publish).not.toHaveBeenCalled();
		expect(deliverMany).not.toHaveBeenCalled();
		expect(createUnfollowJob).not.toHaveBeenCalled();
	});

	test('does not retry an obsolete unsuspension or remove relationships on unsuspend', async () => {
		const { service, em, insert, publish, deliverMany, createUnfollowJob, renderUndo } = setup();
		publish.mockRejectedValueOnce(new Error('Redis unavailable'));
		em.existsBy.mockResolvedValueOnce(false);
		await service.unsuspend(user, moderator);

		expect(em.update).toHaveBeenCalledWith(MiUser, { id: user.id, isSuspended: true }, { isSuspended: false });
		expect(insert).toHaveBeenCalledWith(expect.objectContaining({ type: 'unsuspend' }));
		expect(em.delete).not.toHaveBeenCalled();
		expect(createUnfollowJob).not.toHaveBeenCalled();
		expect(em.existsBy).toHaveBeenCalledWith(MiUser, { id: user.id, isSuspended: false });
		expect(publish).toHaveBeenCalledTimes(1);
		expect(renderUndo).toHaveBeenCalledTimes(1);
		expect(deliverMany).toHaveBeenCalledWith(user, { type: 'Undo' }, expect.any(Map));
	});

	test('waits for enqueueing and does not replay jobs if another queue fails', async () => {
		const { service, deliverMany, createUnfollowJob, publish } = setup();
		let release!: () => void;
		const enqueued = new Promise<void>(resolve => { release = resolve; });
		const completed = vi.fn();
		createUnfollowJob.mockReturnValueOnce(enqueued);
		deliverMany.mockRejectedValueOnce(new Error('queue unavailable'));
		const result = service.suspend(user, moderator).then(completed);
		await vi.waitFor(() => expect(createUnfollowJob).toHaveBeenCalledTimes(1));
		expect(completed).not.toHaveBeenCalled();
		release();
		await result;
		expect(deliverMany).toHaveBeenCalledTimes(1);
		expect(publish).toHaveBeenCalledTimes(1);
	});
});
