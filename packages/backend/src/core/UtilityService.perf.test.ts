/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { UtilityService } from './UtilityService.js';

function createUtility() {
	return new UtilityService(
		{ host: 'local.example', url: 'https://local.example' } as any,
		{} as any,
	);
}

describe('UtilityService compileHostMatcher & toPuny performance helpers', () => {
	test('compileHostMatcher matches isBlockedHost semantics across exact, subdomain, case, null, and edge rules', () => {
		const utility = createUtility();
		const ruleSets: (string[] | undefined)[] = [
			undefined,
			[],
			['evil.example', 'Spam.ORG', 'a.b.c'],
			['', '.', '.dotleading.example', 'dottrailing.example.', 'sub.example'],
		];
		const testHosts: (string | null)[] = [
			null,
			'',
			'evil.example',
			'EVIL.EXAMPLE',
			'sub.evil.example',
			'deep.sub.Evil.Example',
			'notevil.example',
			'evil.example.org',
			'spam.org',
			'mail.spam.org',
			'a.b.c',
			'x.a.b.c',
			'b.c',
			'sub.example',
			'sub.sub.example',
			'other.example',
			'.',
			'dotleading.example',
			'sub.dotleading.example',
		];

		for (const rules of ruleSets) {
			const matcher = utility.compileHostMatcher(rules);
			for (const host of testHosts) {
				expect(matcher(host)).toBe(utility.isBlockedHost(rules ?? [], host));
			}
		}
	});

	test('toPuny and toPunyNullable memoize accurately across ASCII, IDN, empty/null inputs, and cache growth', () => {
		const utility = createUtility();

		expect(utility.toPuny('Example.COM')).toBe('example.com');
		expect(utility.toPuny('münchen.example')).toBe('xn--mnchen-3ya.example');
		expect(utility.toPunyNullable(null)).toBeNull();
		expect(utility.toPunyNullable(undefined)).toBeNull();
		expect(utility.toPunyNullable('')).toBe('');
		expect(utility.toPunyNullable('MÜNCHEN.EXAMPLE')).toBe('xn--mnchen-3ya.example');

		for (let i = 0; i < 4200; i++) {
			expect(utility.toPuny(`Host-${i}.Example`)).toBe(`host-${i}.example`);
		}
		expect(utility.toPuny('münchen.example')).toBe('xn--mnchen-3ya.example');
		expect(utility.toPuny('Host-0.Example')).toBe('host-0.example');
	});
});
