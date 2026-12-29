/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Bull from 'bullmq';
import { EntityNotFoundError } from 'typeorm';
import { describe, expect, test, vi } from 'vitest';
import { DeliverProcessorService } from './DeliverProcessorService.js';

function createService() {
	const existsBy = vi.fn().mockResolvedValue(false);
	const signedPost = vi.fn().mockResolvedValue(undefined);
	const deliverFail = vi.fn();
	const deliverd = vi.fn();
	const fetchOrRegister = vi.fn();
	const update = vi.fn();
	const service = Object.create(DeliverProcessorService.prototype) as DeliverProcessorService;
	Object.assign(service, {
		instancesRepository: { existsBy },
		utilityService: { isFederationAllowedUri: () => true, toPuny: (host: string) => host, isDeliverSuspendedSoftware: () => false },
		meta: { enableStatsForFederatedInstances: false },
		federatedInstanceService: { fetch: vi.fn().mockResolvedValue(null), fetchOrRegister, update },
		apRequestService: { signedPost },
		apRequestChart: { deliverSucc: vi.fn(), deliverFail },
		federationChart: { deliverd },
	});
	const job = { data: { to: 'https://remote.example/inbox', user: { id: 'user' }, content: '{}' } };
	return { service, existsBy, signedPost, deliverFail, deliverd, fetchOrRegister, update, job };
}

describe('delivery suspension state', () => {
	test('observes suspension immediately after an earlier successful delivery', async () => {
		const { service, existsBy, signedPost, job } = createService();
		await expect(service.process(job as never)).resolves.toBe('Success');
		existsBy.mockResolvedValue(true);
		await expect(service.process(job as never)).resolves.toBe('skip (suspended)');
		expect(signedPost).toHaveBeenCalledOnce();
		expect(existsBy).toHaveBeenCalledTimes(2);
		expect(existsBy).toHaveBeenLastCalledWith(expect.objectContaining({ host: 'remote.example' }));
	});

	test('delivers immediately after a suspended instance is resumed', async () => {
		const { service, existsBy, signedPost, job } = createService();
		existsBy.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
		await expect(service.process(job as never)).resolves.toBe('skip (suspended)');
		await expect(service.process(job as never)).resolves.toBe('Success');
		expect(signedPost).toHaveBeenCalledOnce();
	});

	test('retries rather than delivering or discarding a job when the current state cannot be read', async () => {
		const { service, existsBy, signedPost, job } = createService();
		const error = new Error('database unavailable');
		existsBy.mockRejectedValue(error);
		await expect(service.process(job as never)).rejects.toBe(error);
		expect(signedPost).not.toHaveBeenCalled();
	});

	test.each([
		['EntityNotFoundError for missing MiUserKeypair', new EntityNotFoundError('MiUserKeypair', { userId: 'user' })],
		['name-matched EntityNotFoundError', Object.assign(new Error('Could not find any entity of type MiChannel'), { name: 'EntityNotFoundError' })],
		['missing channel privateKeyPem', new Error('Channel ch1 has no privateKeyPem')],
	])('aborts retries immediately without penalizing remote host on %s', async (_label, err) => {
		const { service, signedPost, deliverFail, deliverd, fetchOrRegister, update, job } = createService();
		signedPost.mockRejectedValueOnce(err);
		await expect(service.process(job as never)).rejects.toSatisfy((thrown: unknown) =>
			thrown instanceof Bull.UnrecoverableError && thrown.message === 'skip: missing actor keypair for user',
		);
		expect(deliverFail).not.toHaveBeenCalled();
		expect(deliverd).not.toHaveBeenCalled();
		expect(fetchOrRegister).not.toHaveBeenCalled();
		expect(update).not.toHaveBeenCalled();
	});
});
