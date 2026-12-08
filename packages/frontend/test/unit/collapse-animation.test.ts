/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import { useCollapseAnimation } from '@/composables/use-collapse-animation.js';

const { animationPref } = vi.hoisted(() => ({
	animationPref: { value: true },
}));

vi.mock('@/preferences.js', () => ({
	prefer: {
		r: {
			animation: animationPref,
		},
	},
}));

describe('useCollapseAnimation', () => {
	let container: HTMLElement;

	beforeEach(() => {
		vi.useFakeTimers();
		animationPref.value = true;
		document.documentElement.dataset.miAnimate = 'true';
		container = document.createElement('div');
		document.body.append(container);
	});

	afterEach(() => {
		container.remove();
		vi.restoreAllMocks();
		vi.useRealTimers();
		delete document.documentElement.dataset.miAnimate;
	});

	function mountProbe(initialCollapsed = true, enabled = true) {
		const elRef = ref<HTMLElement | null>(null);
		const collapsed = ref(initialCollapsed);
		const isEnabled = ref(enabled);
		let currentHeight = initialCollapsed ? 160 : 520;
		let isAnimating!: ReturnType<typeof useCollapseAnimation>['isAnimating'];

		const app = createApp({
			setup() {
				const res = useCollapseAnimation(elRef, collapsed, isEnabled);
				isAnimating = res.isAnimating;
				return () => h('div', {
					ref: elRef,
					'data-collapsed': String(collapsed.value),
				});
			},
		});
		app.mount(container);

		const el = elRef.value!;
		vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
			if (el.style.height === 'auto') {
				currentHeight = 520;
			} else if (el.style.height === '') {
				currentHeight = el.dataset.collapsed === 'true' ? 160 : 520;
			} else {
				currentHeight = parseFloat(el.style.height) || currentHeight;
			}
			return {
				x: 0,
				y: 0,
				top: 0,
				left: 0,
				right: 300,
				bottom: currentHeight,
				width: 300,
				height: currentHeight,
				toJSON: () => ({}),
			} as DOMRect;
		});

		return { app, el, collapsed, isEnabled, isAnimating };
	}

	test('animates height on expand and cleans up inline styles on transitionend', async () => {
		const { app, el, collapsed, isAnimating } = mountProbe(true);
		try {
			expect(isAnimating.value).toBe(false);
			collapsed.value = false;
			await nextTick();
			await nextTick();

			expect(isAnimating.value).toBe(true);
			expect(el.style.overflow).toBe('clip');
			expect(el.style.transition).toContain('height ');
			expect(el.style.height).toBe('520px');

			const ev = new Event('transitionend') as TransitionEvent;
			Object.defineProperty(ev, 'propertyName', { value: 'height' });
			el.dispatchEvent(ev);

			expect(isAnimating.value).toBe(false);
			expect(el.style.height).toBe('');
			expect(el.style.maxHeight).toBe('');
			expect(el.style.overflow).toBe('');
			expect(el.style.transition).toBe('');
		} finally {
			app.unmount();
		}
	});

	test('animates height on collapse and handles mid-flight interruption cleanly', async () => {
		const { app, el, collapsed, isAnimating } = mountProbe(true);
		try {
			collapsed.value = false;
			await nextTick();
			await nextTick();
			expect(isAnimating.value).toBe(true);
			expect(el.style.height).toBe('520px');

			// Interrupt mid-expansion while element is currently at an intermediate height.
			vi.spyOn(el, 'getBoundingClientRect').mockImplementationOnce(() => ({
				x: 0, y: 0, top: 0, left: 0, right: 300, bottom: 280, width: 300, height: 280, toJSON: () => ({}),
			} as DOMRect));
			collapsed.value = true;
			await nextTick();
			await nextTick();

			expect(isAnimating.value).toBe(true);
			expect(el.style.height).toBe('160px');

			// Fallback timer completes cleanup even without transitionend.
			await vi.advanceTimersByTimeAsync(450);
			expect(isAnimating.value).toBe(false);
			expect(el.style.height).toBe('');
			expect(el.style.overflow).toBe('');
		} finally {
			app.unmount();
		}
	});

	test('skips animation when animation preference or dataset is disabled', async () => {
		animationPref.value = false;
		const { app, el, collapsed, isAnimating } = mountProbe(true);
		try {
			collapsed.value = false;
			await nextTick();
			await nextTick();
			expect(isAnimating.value).toBe(false);
			expect(el.style.transition).toBe('');
			expect(el.style.height).toBe('');

			animationPref.value = true;
			document.documentElement.dataset.miAnimate = 'false';
			collapsed.value = true;
			await nextTick();
			await nextTick();
			expect(isAnimating.value).toBe(false);
			expect(el.style.transition).toBe('');
		} finally {
			app.unmount();
		}
	});

	test('clears active inline styles and listeners on unmount', async () => {
		const { app, el, collapsed, isAnimating } = mountProbe(true);
		collapsed.value = false;
		await nextTick();
		await nextTick();
		expect(isAnimating.value).toBe(true);
		expect(el.style.overflow).toBe('clip');

		app.unmount();
		expect(isAnimating.value).toBe(false);
		expect(el.style.height).toBe('');
		expect(el.style.overflow).toBe('');
		expect(el.style.transition).toBe('');
	});
});
