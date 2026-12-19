/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import { PWA_HANDOFF_TTL_SECONDS, PwaHandoffService, isValidPwaHandoffTicket } from './PwaHandoffService.js';

function createService(userRecord: Record<string, unknown> | null = {
	id: 'u1',
	host: null,
	isSuspended: false,
	isDeleted: false,
	token: 'secret-session-token',
}) {
	let currentRecord = userRecord;
	const store = new Map<string, string>();
	const redisClient = {
		set: vi.fn(async (key: string, value: string, _mode: string, _ttl: number) => {
			store.set(key, value);
			return 'OK';
		}),
		getdel: vi.fn(async (key: string) => {
			const val = store.get(key) ?? null;
			store.delete(key);
			return val;
		}),
	};
	const usersRepository = {
		findOneBy: vi.fn(async () => currentRecord),
	};
	const service = new PwaHandoffService(redisClient as never, usersRepository as never);
	const setUserRecord = (next: Record<string, unknown> | null) => {
		currentRecord = next;
	};
	return { service, redisClient, usersRepository, store, setUserRecord };
}

describe('PwaHandoffService', () => {
	test('creates a 5-minute high-entropy ticket bound to token digest and consumes it atomically once', async () => {
		const { service, redisClient } = createService();
		const created = await service.createTicket('u1', 'secret-session-token', { ui: 'pakki', colorScheme: 'dark' });
		const expectedHash = crypto.createHash('sha256').update('secret-session-token').digest('hex');

		expect(created.expiresIn).toBe(PWA_HANDOFF_TTL_SECONDS);
		expect(isValidPwaHandoffTicket(created.ticket)).toBe(true);
		expect(redisClient.set).toHaveBeenCalledWith(
			`pwaHandoff:${created.ticket}`,
			JSON.stringify({ userId: 'u1', tokenHash: expectedHash, ui: 'pakki', colorScheme: 'dark' }),
			'EX',
			300,
		);

		expect(await service.consumeTicket(created.ticket)).toEqual({
			token: 'secret-session-token',
			ui: 'pakki',
			colorScheme: 'dark',
		});

		// Second consumption must fail because ticket was atomically deleted.
		expect(await service.consumeTicket(created.ticket)).toBeNull();
	});

	test('rejects an unexpired ticket after the account session token has been regenerated', async () => {
		const { service, setUserRecord } = createService();
		const { ticket } = await service.createTicket('u1', 'secret-session-token', { ui: 'pakki' });

		setUserRecord({
			id: 'u1',
			host: null,
			isSuspended: false,
			isDeleted: false,
			token: 'newly-regenerated-token',
		});

		expect(await service.consumeTicket(ticket)).toBeNull();
	});

	test('rejects malformed tickets without hitting Redis', async () => {
		const { service, redisClient } = createService();
		expect(await service.consumeTicket('short')).toBeNull();
		expect(await service.consumeTicket('../bad/ticket/value/12345678901234567890')).toBeNull();
		expect(redisClient.getdel).not.toHaveBeenCalled();
	});

	test.each([
		['suspended', { id: 'u1', host: null, isSuspended: true, isDeleted: false, token: 'secret-session-token' }],
		['deleted', { id: 'u1', host: null, isSuspended: false, isDeleted: true, token: 'secret-session-token' }],
		['remote', { id: 'u1', host: 'remote.example', isSuspended: false, isDeleted: false, token: 'secret-session-token' }],
		['missing token', { id: 'u1', host: null, isSuspended: false, isDeleted: false, token: null }],
		['missing user', null],
	])('refuses consumption for %s account', async (_label, userRecord) => {
		const { service } = createService(userRecord);
		const { ticket } = await service.createTicket('u1', 'secret-session-token');
		expect(await service.consumeTicket(ticket)).toBeNull();
	});
});
