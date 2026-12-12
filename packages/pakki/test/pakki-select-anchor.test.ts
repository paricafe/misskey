/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { PakkiSelect } from '../src/ui/PakkiSelect.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let origin: DOMRect;
let listHeight: number;
const viewport = Object.assign(new window.EventTarget(), { offsetLeft: 0, offsetTop: 0, width: 390, height: 844 });
const change = vi.fn();
const outerClick = vi.fn();

function open() {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	root = createRoot(el);
	act(() => root.render(createElement('div', { onClick: outerClick },
		createElement(PakkiSelect<string>, {
			items: ['a', 'b', 'c'].map(value => ({ label: value, value })),
			value: 'b',
			onChange: change,
		}),
	)));
	const trigger = el.querySelector<HTMLElement>('[role="combobox"]')!;
	act(() => { trigger.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); });
	const list = window.document.querySelector<HTMLElement>('[role="listbox"]')!;
	return { trigger, list, backdrop: list.parentElement! };
}

describe('mobile PakkiSelect', () => {
	beforeEach(() => {
		setPakkiMotionEnabledGetter(() => false);
		origin = new DOMRect(70, 120, 244, 44);
		listHeight = 148;
		Object.assign(viewport, { offsetLeft: 0, offsetTop: 0, width: 390, height: 844 });
		vi.stubGlobal('visualViewport', viewport);
		vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
		vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(844);
		vi.spyOn(window.HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => listHeight);
		vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this.getAttribute('role') === 'combobox') return origin;
			return new DOMRect(parseFloat(this.style.left), parseFloat(this.style.top), parseFloat(this.style.width), listHeight);
		});
	});

	afterEach(() => {
		act(() => root?.unmount());
		window.document.body.replaceChildren();
		setPakkiMotionEnabledGetter(null);
		vi.clearAllMocks();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('tracks the field, flips up when needed, and constrains long lists to the visible viewport', () => {
		const { list, trigger } = open();
		expect(trigger.getAttribute('aria-controls')).toBe(list.id);
		expect(list.style.left).toBe('70px');
		expect(list.style.top).toBe('170px');
		expect(list.style.width).toBe('244px');
		origin = new DOMRect(70, 750, 244, 44);
		window.dispatchEvent(new window.Event('scroll'));
		expect(list.style.top).toBe('596px');

		origin = new DOMRect(175, 160, 40, 44);
		listHeight = 1120;
		Object.assign(viewport, { offsetLeft: 10, offsetTop: 52, width: 220, height: 196 });
		viewport.dispatchEvent(new window.Event('resize'));
		expect(list.style.left).toBe('22px');
		expect(list.style.width).toBe('196px');
		expect(parseFloat(list.style.top)).toBeGreaterThanOrEqual(64);
		expect(parseFloat(list.style.top) + parseFloat(list.style.maxHeight)).toBeLessThanOrEqual(236);
	});

	it('reveals the active option within the list, preserves manual scrolling and returns focus on Escape', () => {
		listHeight = 1120;
		vi.spyOn(window.HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(792);
		vi.spyOn(window.HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44);
		vi.spyOn(window.HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(320);
		const { list, trigger } = open();
		expect(window.document.activeElement).toBe(list.querySelector('[aria-selected="true"]'));
		expect(list.scrollTop).toBeGreaterThanOrEqual(792 + 44 - 320);
		expect(list.scrollTop).toBeLessThanOrEqual(792);
		list.scrollTop = 10;
		list.dispatchEvent(new window.Event('scroll'));
		expect(list.scrollTop).toBe(10);
		act(() => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })); });
		expect(list.isConnected).toBe(false);
		expect(window.document.activeElement).toBe(trigger);
	});

	it('consumes the entire outside click with reduced motion', () => {
		const { list, trigger, backdrop } = open();
		act(() => { backdrop.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); });
		expect(list.isConnected).toBe(true);
		act(() => backdrop.click());
		expect(list.isConnected).toBe(false);
		expect(window.document.activeElement).toBe(trigger);
		expect(change).not.toHaveBeenCalled();
		expect(outerClick).not.toHaveBeenCalled();
	});

	it('reveals from the field and keeps the backdrop until the return animation finishes', async () => {
		setPakkiMotionEnabledGetter(() => true);
		const motions: Animation[] = [];
		const animate = vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(() => {
			const animation = { cancel: vi.fn(), onfinish: null } as unknown as Animation;
			motions.push(animation);
			return animation;
		});
		const { list, trigger, backdrop } = open();
		await act(async () => { await Promise.resolve(); });
		expect(animate.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([expect.objectContaining({ transform: 'translate3d(0px, -50px, 0)' })]));
		motions[0]!.onfinish?.({} as AnimationPlaybackEvent);
		const button = list.querySelector('button')!;
		await act(async () => { button.click(); });
		expect(change).toHaveBeenCalledWith('a');
		expect(backdrop.isConnected).toBe(true);
		expect(list.inert).toBe(true);
		act(() => button.click());
		expect(change).toHaveBeenCalledTimes(1);
		expect(outerClick).not.toHaveBeenCalled();
		act(() => { motions[1]!.onfinish?.({} as AnimationPlaybackEvent); });
		expect(backdrop.isConnected).toBe(false);
		expect(window.document.activeElement).toBe(trigger);
	});
});
