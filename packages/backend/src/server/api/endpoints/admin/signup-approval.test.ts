/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiLocalUser } from '@/models/User.js';
import ApproveUserEndpoint, { meta as approveMeta } from './approve-user.js';
import DeclineUserEndpoint, { meta as declineMeta } from './decline-user.js';

const moderator = { id: 'moderator-id' } as MiLocalUser;

function createApproveEndpoint(user: Record<string, unknown> | null, email: string | null = null) {
	const sendEmail = vi.fn();
	const endpoint = new ApproveUserEndpoint(
		{ findOneBy: vi.fn().mockResolvedValue(user), update: vi.fn().mockResolvedValue({ affected: 1 }) } as never,
		{ findOneBy: vi.fn().mockResolvedValue(email ? { email } : null) } as never,
		{ log: vi.fn() } as never,
		{ sendEmail } as never,
		{ url: 'https://example.com' } as never,
	);
	return { endpoint, sendEmail };
}

function createDeclineEndpoint(user: Record<string, unknown> | null, email: string | null = null) {
	const sendEmail = vi.fn();
	const endpoint = new DeclineUserEndpoint(
		{ findOneBy: vi.fn().mockResolvedValue(user), update: vi.fn().mockResolvedValue({ affected: 1 }) } as never,
		{ findOneBy: vi.fn().mockResolvedValue(email ? { email } : null) } as never,
		{ delete: vi.fn() } as never,
		{ log: vi.fn() } as never,
		{ sendEmail } as never,
		{ deleteAccount: vi.fn() } as never,
	);
	return { endpoint, sendEmail };
}

describe('signup approval endpoints', () => {
	test('approve-user returns a stable API error for an unknown user', async () => {
		const { endpoint } = createApproveEndpoint(null);

		await expect(endpoint.exec({ userId: 'unknownuserid123' }, moderator, null)).rejects.toMatchObject({
			code: approveMeta.errors.noSuchUser.code,
			id: approveMeta.errors.noSuchUser.id,
		});
	});

	test('approve-user sends approval email with login url and without settings footer', async () => {
		const { endpoint, sendEmail } = createApproveEndpoint(
			{ id: 'user-id', username: 'alice', approved: false, isDeleted: false, host: null, isSuspended: false },
			'alice@example.com',
		);

		await endpoint.exec({ userId: 'userid1234567890' }, moderator, null);
		expect(sendEmail).toHaveBeenCalledWith(
			'alice@example.com',
			'Account Approved',
			expect.stringContaining('https://example.com'),
			expect.stringContaining('https://example.com'),
			{ showEmailSettingFooter: false },
		);
	});

	test('decline-user sends decline email without settings footer', async () => {
		const { endpoint, sendEmail } = createDeclineEndpoint(
			{ id: 'user-id', username: 'alice', approved: false, isDeleted: false, host: null, isSuspended: false },
			'alice@example.com',
		);

		await endpoint.exec({ userId: 'userid1234567890' }, moderator, null);
		expect(sendEmail).toHaveBeenCalledWith(
			'alice@example.com',
			'Account registration declined',
			expect.any(String),
			expect.any(String),
			{ showEmailSettingFooter: false },
		);
	});

	test.each([
		['missing or deleted user', null, declineMeta.errors.noSuchUser],
		['approved user', { id: 'user-id', approved: true, isDeleted: false, host: null }, declineMeta.errors.alreadyApproved],
		['remote user', { id: 'user-id', approved: false, isDeleted: false, host: 'remote.example' }, declineMeta.errors.notLocal],
	])('decline-user returns a stable API error for a %s', async (_label, user, error) => {
		const { endpoint } = createDeclineEndpoint(user);

		await expect(endpoint.exec({ userId: 'userid1234567890' }, moderator, null)).rejects.toMatchObject({
			code: error.code,
			id: error.id,
		});
	});
});
