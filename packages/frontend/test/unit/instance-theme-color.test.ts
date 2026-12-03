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

	test('uses thin contrast edge without text shadow for bright and dark instance colors', () => {
		expect(getInstanceDomainStyle(null)).toBeNull();

		const bright = getInstanceDomainStyle('#f5f7a0')!;
		expect(bright.color).toBe('#f5f7a0');
		expect(bright.WebkitTextStroke).toBe('0.4px rgba(0, 0, 0, 0.55)');
		expect(bright.textShadow).toBeUndefined();

		const dark = getInstanceDomainStyle('#123456')!;
		expect(dark.color).toBe('#123456');
		expect(dark.WebkitTextStroke).toBe('0.4px rgba(255, 255, 255, 0.55)');
		expect(dark.textShadow).toBeUndefined();
		expect(getRelativeLuminance([18, 52, 86])).toBeLessThan(0.55);
	});
});
