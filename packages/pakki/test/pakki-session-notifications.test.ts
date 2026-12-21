/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test } from 'vitest';
import { getAccount, patchAccount, setAccount } from '@/runtime/session.js';
import type { AccountWithToken } from '@/runtime/session.js';

function makeAccount(overrides: Partial<AccountWithToken> = {}): AccountWithToken {
	return {
		id: 'alice',
		username: 'alice',
		host: null,
		token: 'tok',
		hasUnreadNotification: false,
		unreadNotificationsCount: 0,
		hasUnreadChatMessages: false,
		hasUnreadDirectMessages: false,
		...overrides,
	} as AccountWithToken;
}

describe('Pakki session non-direct notification unread normalization', () => {
	beforeEach(() => {
		setAccount(null);
	});

	test('uses unreadNonDirectNotificationsCount on setAccount and meUpdated patches so DM notifications do not light the bell', () => {
		setAccount(makeAccount({
			hasUnreadNotification: true,
			unreadNotificationsCount: 2,
			unreadNonDirectNotificationsCount: 0,
		}));

		expect(getAccount()?.hasUnreadNotification).toBe(false);
		expect(getAccount()?.unreadNotificationsCount).toBe(0);

		// Live non-DM unreadNotification increments count cleanly
		patchAccount({ hasUnreadNotification: true, unreadNotificationsCount: 1 });
		expect(getAccount()?.hasUnreadNotification).toBe(true);
		expect(getAccount()?.unreadNotificationsCount).toBe(1);
		expect(getAccount()?.unreadNonDirectNotificationsCount).toBe(1);

		// Server meUpdated with DM-only unread resets bell back to non-direct count
		patchAccount({
			hasUnreadNotification: true,
			unreadNotificationsCount: 3,
			unreadNonDirectNotificationsCount: 0,
		});
		expect(getAccount()?.hasUnreadNotification).toBe(false);
		expect(getAccount()?.unreadNotificationsCount).toBe(0);
	});
});
