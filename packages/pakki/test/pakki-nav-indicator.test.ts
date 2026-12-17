/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PakkiMobileNav } from '../src/shell/PakkiMobileNav.js';
import { PakkiNavRail } from '../src/shell/PakkiNavRail.js';
import type { Root } from 'react-dom/client';
import type { PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import type { PakkiNavDragController } from '../src/shell/use-pakki-nav-drag.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const navigate = vi.fn();
const actions = { navigate } as unknown as PakkiBridgeActions;
const primary = [
	{ id: 'home', label: 'Home', icon: 'ti ti-home', to: '/' },
	{ id: 'explore', label: 'Explore', icon: 'ti ti-hash', to: '/explore' },
	{ id: 'search', label: 'Search', icon: 'ti ti-search', to: '/search' },
];

beforeEach(() => {
	container = window.document.createElement('div');
	window.document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => { root.unmount(); });
	container.remove();
	navigate.mockClear();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

function renderRail(fullPath: string, navPrimary = primary, isSettling = false) {
	const navDrag = {
		isSettling,
		motion: { primary: { shifts: {}, trailingShift: { offsetY: 0, delayMs: 0 } } },
	} as PakkiNavDragController;
	act(() => {
		root.render(createElement(PakkiNavRail, {
			snapshot: { fullPath, viewport: 'desktop', animation: true, user: null, navPrimary } as PakkiSnapshot,
			actions, navDrag, overlay: { kind: 'none' }, onSetOverlay: vi.fn(), onScrollToTop: vi.fn(),
		}));
	});
	return container.querySelector<HTMLElement>('[data-pakki-nav-indicator]')!;
}

function renderDock(fullPath: string, animation = true, inert = false) {
	act(() => {
		root.render(createElement(PakkiMobileNav, {
			snapshot: { fullPath, animation, viewport: 'mobile', user: null } as PakkiSnapshot,
			actions, inert, onScrollToTop: vi.fn(),
		}));
	});
	return container.querySelector<HTMLElement>('[data-pakki-dock-indicator]')!;
}

it('keeps one rail indicator through rapid peer changes and snaps to the reordered item', () => {
	const indicator = renderRail('/');
	const first = indicator.style.transform;
	expect(renderRail('/search?q=one')).toBe(indicator);
	expect(indicator.style.transform).not.toBe(first);
	expect(indicator.style.transitionProperty).toBe('');
	expect(renderRail('/explore').style.transitionProperty).toBe('');
	const reordered = [primary[1], primary[0], primary[2]];
	expect(renderRail('/explore', reordered, true).hidden).toBe(true);
	expect(renderRail('/explore', reordered).hidden).toBe(false);
	expect(indicator.style.transform).toBe(first);
	expect(indicator.style.transitionProperty).toBe('opacity');
	expect(container.querySelector('[aria-current="page"]')?.getAttribute('data-pakki-nav-id')).toBe('explore');
});

it('fades in place on detail pages and restores the selected slot without sliding from home', () => {
	const indicator = renderDock('/search');
	expect(renderDock('/notes/1')).toBe(indicator);
	expect(indicator.style.opacity).toBe('0');
	expect(indicator.style.transform).toBe('translate3d(200%, 0, 0)');
	renderDock('/explore');
	expect(indicator.style.opacity).toBe('1');
	expect(indicator.style.transform).toBe('translate3d(100%, 0, 0)');
	expect(indicator.style.transitionProperty).toBe('opacity');
	expect(renderDock('/search', false).style.transitionProperty).toBe('none');
});

it.each(['pointercancel', 'blur', 'resize', 'inert', 'route'])('restores the committed dock position after %s interrupts a drag', (reason) => {
	vi.useFakeTimers();
	const indicator = renderDock('/explore');
	const dock = indicator.parentElement!;
	vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 408, 56));
	const pointer = (type: string, clientX: number) => {
		dock.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'touch', clientX }));
	};
	act(() => {
		pointer('pointerdown', 154);
		pointer('pointermove', 299);
		vi.advanceTimersToNextFrame();
	});
	expect(indicator.style.transform).toBe('translate3d(281.25%, 0, 0)');
	expect(indicator.style.transitionProperty).toBe('opacity');
	if (reason === 'inert') renderDock('/explore', true, true);
	if (reason === 'route') renderDock('/search');
	if (reason === 'blur' || reason === 'resize') act(() => { window.dispatchEvent(new window.Event(reason)); });
	if (reason === 'pointercancel') act(() => { pointer('pointercancel', 299); });
	expect(indicator.dataset.pakkiDockDragging).toBe('false');
	expect(indicator.style.transform).toBe(reason === 'route' ? 'translate3d(200%, 0, 0)' : 'translate3d(100%, 0, 0)');
	expect(navigate).not.toHaveBeenCalled();
});

it('glides quickly to a remote drag start instead of teleporting, then locks 1:1 onto finger movement', () => {
	vi.useFakeTimers();
	const indicator = renderDock('/');
	const dock = indicator.parentElement!;
	vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 408, 56));
	const pointer = (type: string, clientX: number) => {
		dock.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'touch', clientX }));
	};
	const readPct = () => Number.parseFloat(indicator.style.transform.replace('translate3d(', ''));

	// Active slot is 0 (4..84); start dragging remotely on slot 3 (284 -> 294, target = 312.50%).
	act(() => {
		pointer('pointerdown', 284);
		pointer('pointermove', 294);
		vi.advanceTimersByTime(16);
	});
	const firstFramePct = readPct();
	expect(firstFramePct).toBeGreaterThan(20);
	expect(firstFramePct).toBeLessThan(200);

	// Even with the finger held still, the self-driven rAF catch-up smoothly reaches the finger within ~175ms.
	act(() => {
		vi.advanceTimersByTime(80);
	});
	const midFramePct = readPct();
	expect(midFramePct).toBeGreaterThan(firstFramePct);
	expect(midFramePct).toBeLessThan(312.5);

	act(() => {
		vi.advanceTimersByTime(120);
	});
	expect(indicator.style.transform).toBe('translate3d(312.50%, 0, 0)');

	// Once caught up, further movement tracks 1:1 on the very next frame with zero lag.
	act(() => {
		pointer('pointermove', 334);
		vi.advanceTimersByTime(16);
	});
	expect(indicator.style.transform).toBe('translate3d(362.50%, 0, 0)');

	act(() => {
		pointer('pointerup', 334);
	});
	expect(navigate).toHaveBeenCalledWith('/about', { mode: 'peer' });

	// Reduced motion (animation = false) skips catch-up and tracks immediately.
	navigate.mockClear();
	renderDock('/', false);
	act(() => {
		pointer('pointerdown', 284);
		pointer('pointermove', 294);
		vi.advanceTimersByTime(16);
	});
	expect(indicator.style.transform).toBe('translate3d(312.50%, 0, 0)');
	act(() => {
		pointer('pointercancel', 294);
	});
});
