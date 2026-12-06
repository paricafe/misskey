/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Directive } from 'vue';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import { prefer } from '@/preferences.js';
import { popup } from '@/os.js';

const rippleTargets = new WeakSet<HTMLElement>();
let delegatedInitialized = false;

function ensureDelegation() {
	if (delegatedInitialized || typeof window === 'undefined') return;
	delegatedInitialized = true;
	window.document.addEventListener('click', (ev) => {
		if (!prefer.s.animation) return;
		let cur = ev.target instanceof Element ? ev.target : null;
		while (cur) {
			const el = cur as HTMLElement;
			if (rippleTargets.has(el)) {
				const rect = el.getBoundingClientRect();
				const x = rect.left + (el.offsetWidth / 2);
				const y = rect.top + (el.offsetHeight / 2);
				const { dispose } = popup(MkRippleEffect, { x, y }, {
					end: () => dispose(),
				});
				return;
			}
			cur = cur.parentElement;
		}
	}, { passive: true });
}

export const rippleDirective = {
	mounted(el, binding) {
		if (binding.value === false) return;
		if (!prefer.s.animation) return;
		ensureDelegation();
		rippleTargets.add(el);
	},

	updated(el, binding) {
		if (binding.value === false || !prefer.s.animation) {
			rippleTargets.delete(el);
		} else {
			ensureDelegation();
			rippleTargets.add(el);
		}
	},

	beforeUnmount(el) {
		rippleTargets.delete(el);
	},
} as Directive<HTMLElement, boolean | null | undefined>;
