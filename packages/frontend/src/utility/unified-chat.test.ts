/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';

const storage = new Map<string, string>();

vi.mock('@/local-storage.js', () => ({
	miLocalStorage: {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => { storage.set(key, value); },
		getItemAsJson: (key: string) => {
			const raw = storage.get(key);
			return raw == null ? null : JSON.parse(raw);
		},
		setItemAsJson: (key: string, value: unknown) => { storage.set(key, JSON.stringify(value)); },
	},
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(),
}));

import { isFederatedDmRead, markAllFederatedDmRead, markFederatedDmRead } from './unified-chat.js';

describe('unified-chat federated DM read watermark', () => {
	beforeEach(() => {
		storage.clear();
	});

	test('marks earlier federated DMs read globally without masking newer ones', () => {
		expect(isFederatedDmRead('alice', 'bob', 1000)).toBe(false);

		markAllFederatedDmRead('alice', 2000);
		expect(isFederatedDmRead('alice', 'bob', 1000)).toBe(true);
		expect(isFederatedDmRead('alice', 'group:bob,carol', 2000)).toBe(true);
		expect(isFederatedDmRead('alice', 'bob', 2500)).toBe(false);
		expect(isFederatedDmRead('other', 'bob', 1000)).toBe(false);

		markFederatedDmRead('alice', 'bob', 3000);
		expect(isFederatedDmRead('alice', 'bob', 2500)).toBe(true);
		expect(isFederatedDmRead('alice', 'carol', 2500)).toBe(false);
	});
});
