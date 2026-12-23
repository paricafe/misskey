/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { throttle } from 'throttle-debounce';
import { getScrollContainer } from '@@/js/scroll.js';
import type { Directive } from 'vue';
import type { Awaitable } from '@/types/misc.js';

const APPEAR_ROOT_MARGIN = '260px 0px';

type AppearCallback = () => Awaitable<void>;

type AppearEntry = {
	rawFn: AppearCallback;
	fn: throttle<() => void>;
	observer: IntersectionObserver;
};

const callbacks = new WeakMap<Element, AppearEntry>();
const rootObservers = new WeakMap<Element, IntersectionObserver>();
let viewportObserver: IntersectionObserver | null = null;

function createAppearObserver(root: Element | null): IntersectionObserver {
	return new IntersectionObserver((entries) => {
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i];
			if (!entry.isIntersecting) continue;
			const item = callbacks.get(entry.target);
			if (item) item.fn();
		}
	}, { root, rootMargin: APPEAR_ROOT_MARGIN });
}

function getObserverForElement(src: HTMLElement): IntersectionObserver {
	const scrollRoot = getScrollContainer(src.parentElement);
	if (scrollRoot == null) {
		viewportObserver ??= createAppearObserver(null);
		return viewportObserver;
	}
	let observer = rootObservers.get(scrollRoot);
	if (observer == null) {
		observer = createAppearObserver(scrollRoot);
		rootObservers.set(scrollRoot, observer);
	}
	return observer;
}

function detachAppearEntry(src: HTMLElement): void {
	const existing = callbacks.get(src);
	if (!existing) return;
	existing.fn.cancel({ upcomingOnly: true });
	callbacks.delete(src);
	existing.observer.unobserve(src);
}

function syncAppearEntry(src: HTMLElement, rawFn: AppearCallback | null | undefined): void {
	if (rawFn == null) {
		detachAppearEntry(src);
		return;
	}
	const observer = getObserverForElement(src);
	const existing = callbacks.get(src);
	if (existing && existing.observer === observer) {
		existing.rawFn = rawFn;
		return;
	}
	if (existing) {
		detachAppearEntry(src);
	}
	const entry: AppearEntry = {
		rawFn,
		observer,
		fn: throttle(500, () => {
			void entry.rawFn();
		}),
	};
	callbacks.set(src, entry);
	observer.observe(src);
}

export const appearDirective = {
	mounted(src, binding) {
		syncAppearEntry(src, binding.value);
	},

	updated(src, binding) {
		syncAppearEntry(src, binding.value);
	},

	beforeUnmount(src) {
		detachAppearEntry(src);
	},
} as Directive<HTMLElement, AppearCallback | null | undefined>;
