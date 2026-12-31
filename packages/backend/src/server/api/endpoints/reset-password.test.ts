/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/server/api/error.js';
import { endpointRegistry } from '@/server/api/endpoint-list.js';

function createEndpoint(stored: { id: string; userId: string; token: string; createdAtMs: number } | null) {
	const store = new Map<string, { id: string; userId: string; token: string; createdAtMs: number }>();
	if (stored) store.set(stored.token, stored);

	const passwordResetRequestsRepository = {
		findOneBy: vi.fn(async ({ token }: { token: string }) => store.get(token) ?? null),
		delete: vi.fn(async (id: string) => {
			for (const [k, v] of store.entries()) {
				if (v.id === id) store.delete(k);
			}
			return { affected: 1 };
		}),
	};
	const userProfilesRepository = {
		update: vi.fn().mockResolvedValue({ affected: 1 }),
	};
	const idService = {
		parse: vi.fn((id: string) => {
			const match = [...store.values()].find(v => v.id === id);
			return { date: new Date(match?.createdAtMs ?? 0) };
		}),
	};

	const endpoint = endpointRegistry['reset-password'].create({
		passwordResetRequestsRepository,
		userProfilesRepository,
		idService,
	} as never);

	return { endpoint, passwordResetRequestsRepository, userProfilesRepository, idService };
}

describe('reset-password endpoint', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('rejects nonexistent or already-consumed token with INVALID_TOKEN ApiError', async () => {
		const { endpoint, userProfilesRepository, passwordResetRequestsRepository } = createEndpoint(null);

		await expect(endpoint.exec({ token: 'missing-token', password: 'new-password' }, null, null)).rejects.toMatchObject({
			constructor: ApiError,
			code: 'INVALID_TOKEN',
			id: '64b6f368-7a7e-4e92-9218-3c816f170174',
			kind: 'client',
		});
		expect(userProfilesRepository.update).not.toHaveBeenCalled();
		expect(passwordResetRequestsRepository.delete).not.toHaveBeenCalled();
	});

	test('deletes expired token (>30m) and rejects with EXPIRED_TOKEN ApiError', async () => {
		const now = 1_700_000_000_000;
		vi.spyOn(Date, 'now').mockReturnValue(now);
		const { endpoint, userProfilesRepository, passwordResetRequestsRepository } = createEndpoint({
			id: 'req-expired',
			userId: 'user-1',
			token: 'expired-token',
			createdAtMs: now - 1_800_001,
		});

		await expect(endpoint.exec({ token: 'expired-token', password: 'new-password' }, null, null)).rejects.toMatchObject({
			constructor: ApiError,
			code: 'EXPIRED_TOKEN',
			id: '8c54607b-4f9e-49b0-a824-d48c01494a1f',
			kind: 'client',
		});
		expect(passwordResetRequestsRepository.delete).toHaveBeenCalledWith('req-expired');
		expect(userProfilesRepository.update).not.toHaveBeenCalled();
	});

	test('resets password at exact 30m boundary, deletes token, and rejects reuse', async () => {
		const now = 1_700_000_000_000;
		vi.spyOn(Date, 'now').mockReturnValue(now);
		const { endpoint, userProfilesRepository, passwordResetRequestsRepository } = createEndpoint({
			id: 'req-valid',
			userId: 'user-1',
			token: 'valid-token',
			createdAtMs: now - 1_800_000,
		});

		await expect(endpoint.exec({ token: 'valid-token', password: 'new-secure-password' }, null, null)).resolves.toBeUndefined();
		expect(userProfilesRepository.update).toHaveBeenCalledTimes(1);
		const [targetUserId, payload] = userProfilesRepository.update.mock.calls[0];
		expect(targetUserId).toBe('user-1');
		expect(await bcrypt.compare('new-secure-password', payload.password)).toBe(true);
		expect(passwordResetRequestsRepository.delete).toHaveBeenCalledWith('req-valid');

		await expect(endpoint.exec({ token: 'valid-token', password: 'another-password' }, null, null)).rejects.toMatchObject({
			constructor: ApiError,
			code: 'INVALID_TOKEN',
			id: '64b6f368-7a7e-4e92-9218-3c816f170174',
			kind: 'client',
		});
	});
});
