/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiMeta } from '@/models/_.js';
import UsernameAvailableEndpoint from './available.js';

function createEndpoint(prohibitedWords: string[]) {
	const meta = {
		preservedUsernames: ['admin'],
		prohibitedWordsForNameOfUser: prohibitedWords,
	} as unknown as MiMeta;

	return new UsernameAvailableEndpoint(
		meta,
		{ countBy: vi.fn().mockResolvedValue(0) } as never,
		{ countBy: vi.fn().mockResolvedValue(0) } as never,
		{
			isKeyWordIncluded: vi.fn((target: string, words: string[]) =>
				words.some(w => target.includes(w.toLowerCase())),
			),
		} as never,
	);
}

describe('username/available endpoint', () => {
	test('returns false when username contains a prohibited word', async () => {
		const endpoint = createEndpoint(['badword']);

		const res = await endpoint.exec({ username: 'hello_badword_1' }, null, null);
		expect(res).toEqual({ available: false });
	});

	test('returns true when username is not taken, preserved, or prohibited', async () => {
		const endpoint = createEndpoint(['badword']);

		const res = await endpoint.exec({ username: 'alice' }, null, null);
		expect(res).toEqual({ available: true });
	});
});
