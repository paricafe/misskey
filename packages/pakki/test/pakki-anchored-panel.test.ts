/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { PakkiModal } from '../src/overlays/PakkiModal.js';
import { panelFrames } from '../src/ui/use-anchored-panel.js';
import { revealPakkiTheme } from '../src/ui/pakki-theme-motion.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let button: HTMLButtonElement;

beforeEach(() => {
	vi.useFakeTimers();
	setPakkiMotionEnabledGetter(() => true);
	const container = window.document.createElement('div');
	button = window.document.createElement('button');
	window.document.body.append(button, container);
	root = createRoot(container);
	vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(64, 100, 300, 260));
	vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(326, 52, 38, 38));
});

afterEach(() => {
	act(() => root.unmount());
	window.document.body.innerHTML = '';
	setPakkiMotionEnabledGetter(null);
	vi.restoreAllMocks();
	vi.useRealTimers();
});

it('clips at the initiating button and reverses without distorting content', () => {
	const panel = new DOMRect(50, 80, 200, 300);
	const anchor = new DOMRect(210, 20, 40, 30);
	const enter = panelFrames(anchor, panel, true);
	const leave = panelFrames(anchor, panel, false);
	expect(enter[0]).toEqual(leave.at(-1));
	expect(enter[0].transform).toBe('translate3d(0px, -60px, 0)');
	expect(enter[0].clipPath).toBe('inset(0% 0% 90% 80% round 15px)');
	expect(enter.at(-1)).toEqual(leave[0]);

	const mobileEnter = panelFrames(anchor, panel, true, true);
	const mobileLeave = panelFrames(anchor, panel, false, true);
	expect(mobileEnter[0]).toEqual(mobileLeave.at(-1));
	expect(mobileEnter.at(-1)).toEqual(mobileLeave[0]);
	for (const frame of [...mobileEnter, ...mobileLeave]) {
		expect(frame.clipPath).toBeUndefined();
	}
	expect(mobileEnter[0].opacity).toBe(0);
	expect(mobileEnter.at(-1)?.transform).toBe('translate3d(0, 0, 0) scale(1)');
});

it.each(['popup', 'drawer'] as const)('keeps an interrupted %s mounted until its reverse actually finishes', async type => {
	const motion = { playState: 'running', reverse: vi.fn(), cancel: vi.fn(), onfinish: null as (() => void) | null };
	const animate = vi.spyOn(window.HTMLElement.prototype, 'animate').mockReturnValue(motion as unknown as Animation);
	const closed = vi.fn();
	const render = async (shown: boolean, drawer: boolean) => {
		await act(async () => {
			root.render(createElement(PakkiModal, {
				manualShowing: shown, anchorElement: button, onClosed: closed, preferType: drawer ? 'drawer' : 'popup',
			}, createElement('div', { className: '_popup' }, 'menu')));
		});
	};
	await render(true, type === 'drawer');
	expect(animate).toHaveBeenCalledOnce();
	expect(animate.mock.contexts[0]).toBe(window.document.querySelector('._popup'));
	await render(true, type !== 'drawer');
	expect(motion.reverse).not.toHaveBeenCalled();
	await render(false, type !== 'drawer');
	expect(motion.reverse).toHaveBeenCalledOnce();
	act(() => { vi.advanceTimersByTime(250); });
	expect(closed).not.toHaveBeenCalled();
	expect(window.document.querySelector('[data-pakki-modal-type]')).not.toBeNull();
	act(() => { motion.onfinish?.(); });
	act(() => { vi.advanceTimersByTime(1); });
	expect(closed).toHaveBeenCalledOnce();
	expect(window.document.querySelector('[data-pakki-modal-type]')).toBeNull();
});

it('skips panel and theme motion when motion is disabled', async () => {
	setPakkiMotionEnabledGetter(() => false);
	const animate = vi.spyOn(window.HTMLElement.prototype, 'animate');
	await act(async () => {
		root.render(createElement(PakkiModal, { anchorElement: button }, createElement('div', null, 'menu')));
	});
	expect(animate).not.toHaveBeenCalled();
	const apply = vi.fn();
	await revealPakkiTheme(button, apply);
	expect(apply).toHaveBeenCalledOnce();
	expect(window.document.documentElement.classList.contains('_themeChanging_')).toBe(false);
});
