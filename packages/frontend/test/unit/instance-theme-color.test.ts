/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	getInstanceDomainStyle,
	getInstanceNameStyle,
	getRelativeLuminance,
	parseCssColorRgb,
	resolveInstanceContrastColor,
} from '@/utility/instance-theme-color.js';

describe('instance-theme-color', () => {
	test('parses hex and rgb instance colors safely', () => {
		expect(parseCssColorRgb('#fff')).toEqual([255, 255, 255]);
		expect(parseCssColorRgb('#86b300')).toEqual([134, 179, 0]);
		expect(parseCssColorRgb('rgb(17, 34, 51)')).toEqual([17, 34, 51]);
		expect(parseCssColorRgb('')).toBeNull();
		expect(parseCssColorRgb('not-a-color')).toBeNull();
	});

	test('returns plain theme color styles without contrast stroke on instance domains', () => {
		expect(getInstanceDomainStyle(null)).toBeNull();

		const bright = getInstanceDomainStyle('#f5f7a0')!;
		expect(bright.color).toBe('#f5f7a0');
		expect(bright.opacity).toBe(1);
		expect(bright.WebkitTextStroke).toBeUndefined();
		expect(bright.paintOrder).toBeUndefined();
		expect(bright.textShadow).toBeUndefined();

		const dark = getInstanceDomainStyle('#123456')!;
		expect(dark.color).toBe('#123456');
		expect(dark.opacity).toBe(1);
		expect(dark.WebkitTextStroke).toBeUndefined();
		expect(dark.paintOrder).toBeUndefined();
		expect(dark.textShadow).toBeUndefined();
		expect(getRelativeLuminance([18, 52, 86])).toBeLessThan(0.55);
	});

	test('adjusts instance name contrast against light and dark glass surfaces', () => {
		const contrastAgainst = (cssColor: string, bgLum: number): number => {
			const rgb = parseCssColorRgb(cssColor)!;
			const fgLum = getRelativeLuminance(rgb);
			return (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
		};

		expect(resolveInstanceContrastColor(null, false)).toBeNull();
		expect(resolveInstanceContrastColor('invalid', true)).toBeNull();

		const lightName = resolveInstanceContrastColor('#f5f7a0', false)!;
		expect(contrastAgainst(lightName, 0.89)).toBeGreaterThanOrEqual(4.5);

		const preservedLight = resolveInstanceContrastColor('#0f3d2e', false);
		expect(preservedLight).toBe('#0f3d2e');

		const darkName = resolveInstanceContrastColor('#111827', true)!;
		expect(contrastAgainst(darkName, 0.015)).toBeGreaterThanOrEqual(4.5);

		const style = getInstanceNameStyle('#86b300', false)!;
		expect(contrastAgainst(String(style.color), 0.89)).toBeGreaterThanOrEqual(4.5);
	});
});
