/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Directive } from 'vue';
import { themeManager } from '@/theme.js';
import { getBgColor } from '@/utility/get-bg-color.js';
import { scheduleDomRead, scheduleDomWrite } from '@/utility/dom-batch.js';

export const panelDirective = {
	mounted(src) {
		scheduleDomRead(() => {
			if (!src.isConnected) return;
			const myBg = themeManager.currentCompiledTheme?.panel;
			if (!myBg) return;
			const parentBg = getBgColor(src.parentElement) ?? 'transparent';
			const nextBg = parentBg === myBg ? 'var(--MI_THEME-bg)' : 'var(--MI_THEME-panel)';
			scheduleDomWrite(() => {
				if (!src.isConnected) return;
				src.style.backgroundColor = nextBg;
			});
		});
	},
} as Directive<HTMLElement>;
