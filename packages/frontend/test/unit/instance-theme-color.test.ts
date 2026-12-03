/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { getInstanceDomainStyle, getRelativeLuminance, parseCssColorRgb } from '@/utility/instance-theme-color.js';

describe('instance-theme-color', () => {
	test('parses hex and rgb instance colors safely', () => {
		expect(parseCssColorRgb('#fff')).toEqual([255, 255, 255]);
		expect(parseCssColorRgb('#86b300')).toEqual([134, 179, 0]);
		expect(parseCssColorRgb('rgb(17, 34, 51)')).toEqual([17, 34, 51]);
		expect(parseCssColorRgb('')).toBeNull();
		expect(parseCssColorRgb('not-a-color')).toBeNull();
	});

	test('picks dark edge stroke/shadow for bright colors and light edge for dark colors', () => {
		expect(getInstanceDomainStyle(null)).toBeNull();

		const bright = getInstanceDomainStyle('#f5f7a0')!;
		expect(bright.color).toBe('#f5f7a0');
		expect(String(bright.WebkitTextStroke)).toContain('0, 0, 0');
		expect(String(bright.textShadow)).toContain('0, 0, 0');

		const dark = getInstanceDomainStyle('#123456')!;
		expect(dark.color).toBe('#123456');
		expect(String(dark.WebkitTextStroke)).toContain('255, 255, 255');
		expect(String(dark.textShadow)).toContain('255, 255, 255');
		expect(getRelativeLuminance([18, 52, 86])).toBeLessThan(0.55);
	});
});
