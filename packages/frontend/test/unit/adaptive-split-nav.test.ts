/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type { SuperMenuDef } from '@/components/MkSuperMenu.vue';
import {
	measureSuperMenuFullNavWidth,
	resolveSplitNavLayout,
} from '@/composables/use-adaptive-split-nav.js';

describe('use-adaptive-split-nav', () => {
	test('resolveSplitNavLayout picks narrow, wide-full, and wide-icons with hysteresis', () => {
		expect(resolveSplitNavLayout({
			containerWidth: 590,
			fullNavWidth: 180,
			prevMode: 'wide-full',
		})).toEqual({
			mode: 'narrow',
			navWidthPx: null,
		});

		expect(resolveSplitNavLayout({
			containerWidth: 740,
			fullNavWidth: 170,
			prevMode: 'wide-full',
			gapWidth: 20,
		})).toEqual({
			mode: 'wide-full',
			navWidthPx: 170,
		});

		expect(resolveSplitNavLayout({
			containerWidth: 620,
			fullNavWidth: 200,
			prevMode: 'wide-full',
			gapWidth: 20,
			minMainWidth: 450,
			iconNavWidth: 56,
		})).toEqual({
			mode: 'wide-icons',
			navWidthPx: 56,
		});

		// Hysteresis keeps wide-icons at boundary and restores wide-full after +hysteresisPx
		expect(resolveSplitNavLayout({
			containerWidth: 675,
			fullNavWidth: 200,
			prevMode: 'wide-icons',
			gapWidth: 20,
			minMainWidth: 450,
			hysteresisPx: 12,
			iconNavWidth: 56,
		})).toEqual({
			mode: 'wide-icons',
			navWidthPx: 56,
		});

		expect(resolveSplitNavLayout({
			containerWidth: 682,
			fullNavWidth: 200,
			prevMode: 'wide-icons',
			gapWidth: 20,
			minMainWidth: 450,
			hysteresisPx: 12,
			iconNavWidth: 56,
		})).toEqual({
			mode: 'wide-full',
			navWidthPx: 200,
		});
	});

	test('measureSuperMenuFullNavWidth scales to fit longer labels without clipping', () => {
		const shortMenu: SuperMenuDef[] = [
			{ items: [{ to: '/a', text: '常规' }] },
		];
		const longMenu: SuperMenuDef[] = [
			{ items: [{ to: '/b', text: '自定义表情符号管理器 Beta' }] },
		];

		const shortW = measureSuperMenuFullNavWidth(shortMenu, null, 0);
		const longW = measureSuperMenuFullNavWidth(longMenu, null, 24);
		expect(shortW).toBeGreaterThanOrEqual(120);
		expect(longW).toBeGreaterThan(shortW);
	});
});
