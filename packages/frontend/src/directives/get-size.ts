/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Directive } from 'vue';

type SizeCallback = (w: number, h: number) => void;

type SizeMounting = {
	fn: SizeCallback;
	waitingIntersection: boolean;
};

const mountings = new WeakMap<Element, SizeMounting>();
let sharedResizeObserver: ResizeObserver | null = null;
let sharedIntersectionObserver: IntersectionObserver | null = null;

function getIntersectionObserver(): IntersectionObserver {
	if (sharedIntersectionObserver == null) {
		sharedIntersectionObserver = new IntersectionObserver((entries) => {
			for (let i = 0; i < entries.length; i++) {
				const entry = entries[i];
				if (entry.isIntersecting) {
					calc(entry.target);
				}
			}
		});
	}
	return sharedIntersectionObserver;
}

function getResizeObserver(): ResizeObserver {
	if (sharedResizeObserver == null) {
		sharedResizeObserver = new ResizeObserver((entries) => {
			for (let i = 0; i < entries.length; i++) {
				calc(entries[i].target);
			}
		});
	}
	return sharedResizeObserver;
}

function calc(src: Element) {
	const info = mountings.get(src);
	if (!info) return;

	const height = src.clientHeight;
	const width = src.clientWidth;

	if (!height) {
		if (!info.waitingIntersection) {
			info.waitingIntersection = true;
			getIntersectionObserver().observe(src);
		}
		return;
	}

	if (info.waitingIntersection) {
		info.waitingIntersection = false;
		sharedIntersectionObserver?.unobserve(src);
	}

	info.fn(width, height);
}

export const getSizeDirective = {
	mounted(src, binding) {
		mountings.set(src, { fn: binding.value, waitingIntersection: false });
		getResizeObserver().observe(src);
		calc(src);
	},

	unmounted(src, binding) {
		binding.value(0, 0);
		const info = mountings.get(src);
		if (!info) return;
		sharedResizeObserver?.unobserve(src);
		if (info.waitingIntersection) {
			sharedIntersectionObserver?.unobserve(src);
		}
		mountings.delete(src);
	},
} as Directive<Element, SizeCallback>;
