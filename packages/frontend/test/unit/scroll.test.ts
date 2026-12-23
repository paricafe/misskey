/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, assert, describe, expect, test, vi } from 'vitest';
import { isTailVisible, onScrollBottom, onScrollTop, scrollToBottom } from '@@/js/scroll.js';

const mounted: HTMLElement[] = [];

afterEach(() => {
	while (mounted.length > 0) {
		mounted.pop()?.remove();
	}
	vi.restoreAllMocks();
});

function createScrollHost(opts: {
	containerHeight: number;
	childOffsetTop: number;
	childScrollHeight: number;
	initialScrollTop?: number;
}) {
	const container = window.document.createElement('div');
	container.style.overflowY = 'auto';
	Object.defineProperty(container, 'clientHeight', { configurable: true, value: opts.containerHeight });
	Object.defineProperty(container, 'clientTop', { configurable: true, value: 0 });
	container.scrollTop = opts.initialScrollTop ?? 0;

	const child = window.document.createElement('div');
	Object.defineProperty(child, 'scrollHeight', { configurable: true, value: opts.childScrollHeight });
	container.appendChild(child);
	window.document.body.appendChild(container);
	mounted.push(container);

	vi.spyOn(container, 'getBoundingClientRect').mockImplementation(() => ({
		x: 0,
		y: 0,
		top: 0,
		bottom: opts.containerHeight,
		left: 0,
		right: 400,
		width: 400,
		height: opts.containerHeight,
		toJSON: () => ({}),
	} as DOMRect));

	vi.spyOn(child, 'getBoundingClientRect').mockImplementation(() => {
		const top = opts.childOffsetTop - container.scrollTop;
		return {
			x: 0,
			y: top,
			top,
			bottom: top + opts.childScrollHeight,
			left: 0,
			right: 400,
			width: 400,
			height: opts.childScrollHeight,
			toJSON: () => ({}),
		} as DOMRect;
	});

	return { container, child };
}

describe('Scroll', () => {
	describe('onScrollTop', () => {
		test('does not fire for disconnected elements', () => {
			const div = window.document.createElement('div');
			assert.strictEqual(div.scrollTop, 0);

			let called = false;
			onScrollTop(div, () => {
				called = true;
			});

			assert.ok(!called);
		});

		test('respects custom tolerance on initial connected check and subsequent scroll transitions', () => {
			const { container, child } = createScrollHost({
				containerHeight: 500,
				childOffsetTop: 0,
				childScrollHeight: 1500,
				initialScrollTop: 18,
			});

			const states: boolean[] = [];
			const dispose = onScrollTop(child, (visible) => states.push(visible), 24);
			expect(states).toEqual([true]);

			container.scrollTop = 40;
			container.dispatchEvent(new window.Event('scroll'));
			expect(states).toEqual([true, false]);

			container.scrollTop = 20;
			container.dispatchEvent(new window.Event('scroll'));
			expect(states).toEqual([true, false, true]);
			dispose?.();
		});
	});

	describe('onScrollBottom and offset-aware tail detection', () => {
		test('does not fire for disconnected elements', () => {
			const div = window.document.createElement('div');
			let called = false;
			onScrollBottom(div, () => {
				called = true;
			});
			assert.ok(!called);
		});

		test('accounts for child offsetTop inside scroll container and honors custom tolerance on scroll', () => {
			const { container, child } = createScrollHost({
				containerHeight: 600,
				childOffsetTop: 300,
				childScrollHeight: 500,
				initialScrollTop: 0,
			});

			expect(isTailVisible(child, 1, container)).toBe(false);

			let bottomHits = 0;
			const dispose = onScrollBottom(child, () => {
				bottomHits += 1;
			}, 25);
			expect(bottomHits).toBe(0);

			container.scrollTop = 170;
			container.dispatchEvent(new window.Event('scroll'));
			expect(bottomHits).toBe(0);

			container.scrollTop = 176;
			container.dispatchEvent(new window.Event('scroll'));
			expect(bottomHits).toBe(1);
			dispose?.();
		});

		test('scrollToBottom includes child offset within container', () => {
			const { container, child } = createScrollHost({
				containerHeight: 600,
				childOffsetTop: 300,
				childScrollHeight: 500,
				initialScrollTop: 0,
			});
			const scrollSpy = vi.spyOn(container, 'scroll').mockImplementation(() => {});

			scrollToBottom(child, { behavior: 'instant' }, container);
			expect(scrollSpy).toHaveBeenCalledWith({ top: 200, behavior: 'instant' });
		});
	});
});
