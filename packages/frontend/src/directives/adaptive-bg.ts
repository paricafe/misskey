/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Directive } from 'vue';
import { getBgColor } from '@/utility/get-bg-color.js';
import { scheduleDomRead, scheduleDomWrite } from '@/utility/dom-batch.js';

export const adaptiveBgDirective = {
	mounted(src) {
		scheduleDomRead(() => {
			if (!src.isConnected) return;
			const parentBg = getBgColor(src.parentElement) ?? 'transparent';
			const myBg = window.getComputedStyle(src).backgroundColor;
			const nextBg = parentBg === myBg ? 'var(--MI_THEME-bg)' : myBg;
			scheduleDomWrite(() => {
				if (!src.isConnected) return;
				src.style.backgroundColor = nextBg;
			});
		});
	},
} as Directive<HTMLElement>;
