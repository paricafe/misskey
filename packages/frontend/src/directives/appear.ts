/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { throttle } from 'throttle-debounce';
import type { Directive } from 'vue';
import type { Awaitable } from '@/types/misc.js';

type AppearEntry = {
	fn: () => void;
};

const callbacks = new WeakMap<Element, AppearEntry>();
let sharedObserver: IntersectionObserver | null = null;

function getSharedObserver(): IntersectionObserver {
	if (sharedObserver == null) {
		sharedObserver = new IntersectionObserver((entries) => {
			for (let i = 0; i < entries.length; i++) {
				const entry = entries[i];
				if (!entry.isIntersecting) continue;
				const item = callbacks.get(entry.target);
				if (item) item.fn();
			}
		}, { rootMargin: '800px 0px' });
	}
	return sharedObserver;
}

export const appearDirective = {
	mounted(src, binding) {
		const rawFn = binding.value;
		if (rawFn == null) return;

		const fn = throttle(500, () => {
			void rawFn();
		});
		callbacks.set(src, { fn });
		getSharedObserver().observe(src);
	},

	beforeUnmount(src) {
		if (!callbacks.has(src)) return;
		callbacks.delete(src);
		sharedObserver?.unobserve(src);
	},
} as Directive<HTMLElement, (() => Awaitable<void>) | null | undefined>;
