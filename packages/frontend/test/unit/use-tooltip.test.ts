/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, h, nextTick, ref, type Ref } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import { useTooltip } from '@/composables/use-tooltip.js';

describe('useTooltip', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	async function mountButton(delay = 300) {
		const shownRefs: Ref<boolean>[] = [];
		const onShow = vi.fn((showing: Ref<boolean>) => {
			shownRefs.push(showing);
		});

		const Comp = defineComponent({
			setup() {
				const el = ref<HTMLElement | null>(null);
				useTooltip(el, onShow, delay);
				return () => h('button', { ref: el, 'data-testid': 'btn' }, [
					h('span', { 'data-testid': 'inner' }, 'Click'),
				]);
			},
		});

		const result = render(Comp);
		await nextTick();
		return {
			...result,
			btn: result.getByTestId('btn'),
			inner: result.getByTestId('inner'),
			onShow,
			shownRefs,
		};
	}

	test('clicking before delay cancels pending tooltip and allows later re-hover', async () => {
		const { btn, inner, onShow, shownRefs } = await mountButton(300);

		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(100);
		btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		vi.advanceTimersByTime(500);

		expect(onShow).not.toHaveBeenCalled();

		inner.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(500);
		expect(onShow).not.toHaveBeenCalled();

		btn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(300);

		expect(onShow).toHaveBeenCalledTimes(1);
		expect(shownRefs[0].value).toBe(true);

		btn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
		expect(shownRefs[0].value).toBe(false);
	});

	test('clicking while tooltip is open closes it immediately and restores hover after mouseout', async () => {
		const { btn, onShow, shownRefs } = await mountButton(300);

		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(300);
		expect(onShow).toHaveBeenCalledTimes(1);
		expect(shownRefs[0].value).toBe(true);

		btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(shownRefs[0].value).toBe(false);

		btn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(300);

		expect(onShow).toHaveBeenCalledTimes(2);
		expect(shownRefs[1].value).toBe(true);
	});

	test('clicking outside an active hovered element closes its tooltip and clears hover state', async () => {
		const { btn, onShow, shownRefs } = await mountButton(300);

		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(300);
		expect(onShow).toHaveBeenCalledTimes(1);
		expect(shownRefs[0].value).toBe(true);

		document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(shownRefs[0].value).toBe(false);

		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(300);
		expect(onShow).toHaveBeenCalledTimes(2);
	});

	test('clicking a button that detaches itself synchronously still cancels pending tooltip and allows hover after re-attach', async () => {
		const { btn, container, onShow, shownRefs } = await mountButton(300);

		btn.addEventListener('click', () => {
			btn.remove();
		});

		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(100);
		btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		vi.advanceTimersByTime(500);

		expect(onShow).not.toHaveBeenCalled();

		container.appendChild(btn);
		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(300);

		expect(onShow).toHaveBeenCalledTimes(1);
		expect(shownRefs[0].value).toBe(true);
	});

	test('clicking a button that calls stopPropagation still cancels pending tooltip', async () => {
		const { btn, onShow } = await mountButton(300);

		btn.addEventListener('click', (ev) => {
			ev.stopPropagation();
		});

		btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		vi.advanceTimersByTime(100);
		btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		vi.advanceTimersByTime(500);

		expect(onShow).not.toHaveBeenCalled();
	});
});
