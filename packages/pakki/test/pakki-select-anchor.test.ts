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
		createElement('nav'),
		createElement('main', null,
			createElement(PakkiSelect<string>, {
				items: ['a', 'b', 'c'].map(value => ({ label: value, value })),
				value: 'b',
				onChange: change,
			}),
		),
	)));
	const trigger = el.querySelector<HTMLElement>('[role="combobox"]')!;
	act(() => { trigger.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); });
	const list = window.document.querySelector<HTMLElement>('[role="listbox"]')!;
	return { trigger, list, backdrop: list.parentElement! };
}

describe('PakkiSelect positioning', () => {
	beforeEach(() => {
		setPakkiMotionEnabledGetter(() => false);
		origin = new DOMRect(70, 120, 244, 44);
		listHeight = 148;
		Object.assign(viewport, { offsetLeft: 0, offsetTop: 0, width: 390, height: 844 });
		vi.stubGlobal('visualViewport', viewport);
		vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
		vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(844);
		vi.spyOn(window.HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => Math.round(origin.width));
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

	it('keeps the desktop edge aligned after resizing, scrolling and zooming without moving focus or the list scroll', () => {
		const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
		viewport.width = 1280;
		origin = new DOMRect(230, 115, 260, 40);
		vi.spyOn(window.HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(148);
		const { list, trigger } = open();
		expect(list.style.left).toBe('230px');
		expect(list.style.top).toBe('159px');
		list.scrollTop = 20;
		width.mockReturnValue(1650);
		viewport.width = 1650;
		origin = new DOMRect(413.5, 115, 260, 40);
		window.dispatchEvent(new window.Event('resize'));
		expect(Math.abs(parseFloat(list.style.left) - origin.left)).toBeLessThanOrEqual(1);
		expect(list.style.width).toBe('260px');
		origin = new DOMRect(413.5, 750, 132, 40);
		trigger.parentElement!.dispatchEvent(new window.Event('scroll'));
		expect(list.style.top).toBe('598px');
		expect(list.style.width).toBe('200px');
		Object.assign(viewport, { offsetLeft: 200, width: 400 });
		viewport.dispatchEvent(new window.Event('resize'));
		expect(list.style.left).toBe('388px');
		expect(list.scrollTop).toBe(20);
		expect(window.document.activeElement).toBe(list.querySelector('[aria-selected="true"]'));
		act(() => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })); });
		expect(window.document.activeElement).toBe(trigger);
		origin = new DOMRect(220, 110, 252, 40);
		window.dispatchEvent(new window.Event('resize'));
		viewport.dispatchEvent(new window.Event('scroll'));
		expect(list.style.left).toBe('388px');
	});

	it('tracks a mobile column translation without resizing the list on fractional rect changes', () => {
		origin = new DOMRect(14, 120, 255.484375, 36);
		const { list } = open();
		const left = parseFloat(list.style.left);
		const width = list.style.width;
		origin = new DOMRect(19, 120, 255.48436, 36);
		viewport.dispatchEvent(new window.Event('scroll'));
		expect(list.style.width).toBe(width);
		expect(parseFloat(list.style.left) - left).toBeCloseTo(5);
	});

	it('follows a desktop rail layout animation only until it ends or the menu closes', () => {
		vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
		viewport.width = 1280;
		const resize = new Map<Element, () => void>();
		vi.stubGlobal('ResizeObserver', class {
			constructor(private update: () => void) {}
			observe(target: Element) { resize.set(target, this.update); }
			disconnect() {
				for (const [target, update] of resize) if (update === this.update) resize.delete(target);
			}
		});
		const { list, trigger } = open();
		const column = trigger.closest('main')!;
		const rail = column.previousElementSibling!;
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => frames.push(cb));
		const cancel = vi.spyOn(window, 'cancelAnimationFrame');
		const animations = vi.fn(() => [{ playState: 'running' }]);
		Object.defineProperty(column, 'getAnimations', { value: animations });
		origin = new DOMRect(190, 120, 244, 44);
		resize.get(rail)?.();
		expect(list.style.left).toBe('190px');
		origin = new DOMRect(217, 120, 244, 44);
		frames.shift()!(16);
		expect(list.style.left).toBe('217px');
		animations.mockReturnValueOnce([]);
		origin = new DOMRect(230, 120, 244, 44);
		frames.shift()!(32);
		expect(list.style.left).toBe('230px');
		expect(frames).toHaveLength(0);
		resize.get(column)?.();
		act(() => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })); });
		expect(cancel).toHaveBeenCalled();
		expect(resize.has(column)).toBe(false);
		expect(resize.has(rail)).toBe(false);
		expect(resize.has(trigger)).toBe(false);
		expect(resize.has(list)).toBe(false);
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

	it.each([[568, 6], [820, 4]])('fits on the roomier side of the field in a short %ipx window', (width, gap) => {
		vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width);
		Object.assign(viewport, { width, height: 320, offsetTop: 24 });
		listHeight = 800;
		origin = new DOMRect(70, viewport.offsetTop + 130, 244, 36);
		const { list } = open();
		expect(parseFloat(list.style.top)).toBe(origin.bottom + gap);
		expect(parseFloat(list.style.top) + parseFloat(list.style.maxHeight)).toBe(viewport.offsetTop + viewport.height - 12);

		origin = new DOMRect(70, viewport.offsetTop + 154, 244, 36);
		viewport.dispatchEvent(new window.Event('scroll'));
		expect(parseFloat(list.style.top)).toBe(viewport.offsetTop + 12);
		expect(parseFloat(list.style.top) + parseFloat(list.style.maxHeight)).toBe(origin.top - gap);
	});

	it('fits whole rows on short screens and keeps the available space for wrapped labels', () => {
		origin = new DOMRect(70, 142, 244, 36);
		viewport.height = 320;
		vi.spyOn(window.HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(8);
		vi.spyOn(window.HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44);
		const { list } = open();
		expect(list.style.maxHeight).toBe('104px');

		listHeight += 20;
		viewport.dispatchEvent(new window.Event('resize'));
		expect(list.style.maxHeight).toBe('124px');
	});

	it('reveals the focused option after rotation without selecting it or undoing subsequent manual scroll', () => {
		const height = vi.spyOn(window.HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(148);
		vi.spyOn(window.HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44);
		vi.spyOn(window.HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
			return this.textContent === 'c' ? 96 : 52;
		});
		const { list } = open();
		act(() => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown' })); });
		const last = list.querySelectorAll('button')[2];
		expect(window.document.activeElement).toBe(last);
		expect(list.scrollTop).toBe(0);

		origin = new DOMRect(70, 142, 244, 36);
		Object.assign(viewport, { width: 568, height: 320 });
		height.mockReturnValue(124);
		viewport.dispatchEvent(new window.Event('resize'));
		expect(list.scrollTop + list.clientHeight).toBeGreaterThanOrEqual(last.offsetTop + last.offsetHeight);
		expect(list.scrollTop).toBeLessThanOrEqual(last.offsetTop);
		expect(window.document.activeElement).toBe(last);
		expect(list.querySelector('[aria-selected="true"]')?.textContent).toBe('b');
		expect(change).not.toHaveBeenCalled();

		list.scrollTop = 0;
		viewport.dispatchEvent(new window.Event('scroll'));
		expect(list.scrollTop).toBe(0);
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
