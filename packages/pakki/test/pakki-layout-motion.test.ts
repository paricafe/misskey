/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement as h, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { usePakkiLayoutMotion } from '../src/ui/use-pakki-layout-motion.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const mount = window.document.createElement('div');
const cancel = vi.fn();
const animate = vi.fn((_frames: Keyframe[]) => ({ cancel }));

function Stage({ mode, inset, enabled, split }: { mode: string; inset: number; enabled: boolean; split: boolean }) {
	const stage = useRef<HTMLDivElement>(null);
	usePakkiLayoutMotion(stage, mode, enabled);
	return h('div', { ref: stage, 'data-pakki-split-layout': split || undefined }, h('main', {
		'data-pakki-split-content': split || undefined,
		ref: (el: HTMLElement | null) => {
			if (!el) return;
			Object.defineProperty(el, 'offsetLeft', { configurable: true, value: inset });
			Object.assign(el, { animate });
		},
	}));
}

function setup(width: number, split = false) {
	let resize: () => void;
	vi.stubGlobal('ResizeObserver', class {
		constructor(cb: () => void) { resize = cb; }
		observe() {}
		disconnect() {}
	});
	vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
	window.document.body.append(mount);
	root = createRoot(mount);
	return {
		render(mode: string, inset: number, enabled = true) {
			act(() => root.render(h(Stage, { mode, inset, enabled, split })));
		},
		resize(next: number) {
			width = next;
			resize();
		},
	};
}

afterEach(() => {
	act(() => root.unmount());
	mount.remove();
	setPakkiMotionEnabledGetter(null);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

describe('Pakki responsive layout motion', () => {
	it('starts at the previous reading edge, continues a reversal in place and stops on input', () => {
		const stage = setup(720);
		stage.render('mobile', 0);
		expect(animate).not.toHaveBeenCalled();
		stage.render('compact', 86);
		expect(animate.mock.calls[0][0][0].translate).toBe('-86px 0');
		mount.querySelector('main')!.style.translate = '-26px 0';
		stage.render('mobile', 0);
		expect(animate.mock.calls[1][0][0].translate).toBe('60px 0');
		expect(cancel).toHaveBeenCalledTimes(1);
		mount.querySelector('main')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		expect(cancel).toHaveBeenCalledTimes(2);
	});

	it('only animates a large change within a mode and leaves natural window drags alone', () => {
		const stage = setup(390);
		stage.render('mobile', 0);
		stage.resize(400);
		stage.resize(410);
		expect(animate).not.toHaveBeenCalled();
		stage.resize(844);
		expect(animate).toHaveBeenCalledTimes(1);
		mount.querySelector('main')!.dispatchEvent(new Event('wheel', { bubbles: true }));
		expect(cancel).toHaveBeenCalledTimes(1);
	});

	it('moves the settings pane with its rail and honors disabled and reduced motion', () => {
		const stage = setup(750, true);
		stage.render('icons', 76);
		stage.render('full', 187);
		expect(animate.mock.calls[0][0][0].translate).toBe('-111px 0');
		stage.render('narrow', 0, false);
		stage.render('icons', 76);
		setPakkiMotionEnabledGetter(() => false);
		stage.render('full', 187);
		expect(animate).toHaveBeenCalledTimes(1);
	});
});
