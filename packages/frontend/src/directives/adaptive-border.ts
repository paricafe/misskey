/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Directive } from 'vue';
import { getBgColor } from '@/utility/get-bg-color.js';
import { themeManager } from '@/theme.js';
import { scheduleDomRead, scheduleDomWrite } from '@/utility/dom-batch.js';

const handlerMap = new WeakMap<HTMLElement, () => void>();

export const adaptiveBorderDirective = {
	mounted(src) {
		function calc() {
			scheduleDomRead(() => {
				if (!src.isConnected) return;
				const parentBg = getBgColor(src.parentElement) ?? 'transparent';
				const myBg = window.getComputedStyle(src).backgroundColor;
				const nextBorderColor = parentBg === myBg ? 'var(--MI_THEME-divider)' : myBg;
				scheduleDomWrite(() => {
					if (!src.isConnected) return;
					src.style.borderColor = nextBorderColor;
				});
			});
		}

		handlerMap.set(src, calc);

		calc();

		themeManager.on('themeChanged', calc);
	},

	unmounted(src) {
		const handler = handlerMap.get(src);
		if (handler) {
			themeManager.off('themeChanged', handler);
			handlerMap.delete(src);
		}
	},
} as Directive<HTMLElement>;
