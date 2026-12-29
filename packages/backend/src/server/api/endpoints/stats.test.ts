/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { endpointRegistry } from '@/server/api/endpoint-list.js';

describe('stats', () => {
	test('returns 30-day local activeUsersCount alongside instances count', async () => {
		const usersCount = vi.fn().mockResolvedValue(42);
		const endpoint = endpointRegistry['stats'].create({
			instancesRepository: { count: vi.fn().mockResolvedValue(15) },
			noteReactionsRepository: { count: vi.fn().mockResolvedValue(99) },
			usersRepository: { count: usersCount },
			notesChart: { getChart: vi.fn().mockResolvedValue({ local: { total: [10] }, remote: { total: [20] } }) },
			usersChart: { getChart: vi.fn().mockResolvedValue({ local: { total: [5] }, remote: { total: [7] } }) },
		} as never);

		const res = await endpoint.exec({}, null, null);
		expect(res).toEqual({
			notesCount: 30,
			originalNotesCount: 10,
			usersCount: 12,
			originalUsersCount: 5,
			reactionsCount: 99,
			instances: 15,
			activeUsersCount: 42,
			driveUsageLocal: 0,
			driveUsageRemote: 0,
		});
		expect(usersCount).toHaveBeenCalledTimes(1);
		expect(usersCount.mock.calls[0][0]).toMatchObject({ cache: { id: 'stats_active_users_30d_v1', milliseconds: 3600000 } });
	});

	test('exposes public GET metadata with short cacheSec on stats, charts/active-users, and hashtags/trend', () => {
		expect(endpointRegistry['stats'].meta).toMatchObject({
			allowGet: true,
			cacheSec: 300,
		});
		expect(endpointRegistry['stats'].meta.requireCredential).not.toBe(true);
		expect(endpointRegistry['charts/active-users'].meta).toMatchObject({
			allowGet: true,
			cacheSec: 300,
		});
		expect(endpointRegistry['charts/active-users'].meta.requireCredential).not.toBe(true);
		expect(endpointRegistry['hashtags/trend'].meta).toMatchObject({
			allowGet: true,
			cacheSec: 60,
		});
		expect(endpointRegistry['hashtags/trend'].meta.requireCredential).not.toBe(true);
	});
});
