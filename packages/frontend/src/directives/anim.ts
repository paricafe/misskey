/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Directive } from 'vue';
import { prefer } from '@/preferences.js';

export const animDirective = {
	mounted(src) {
		if (prefer.s.animation === false) return;
		if (typeof src.animate !== 'function') return;
		src.animate([
			{
				offset: 0,
				opacity: 0,
				transform: 'scale(0.9)',
			},
			{
				offset: 1,
				opacity: 1,
				transform: 'scale(1)',
			},
		], {
			duration: 360,
			easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		});
	},
} as Directive<HTMLElement>;
