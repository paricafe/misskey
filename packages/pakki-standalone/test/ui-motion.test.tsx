/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { pakkiIcons } from 'virtual:pakki-icons';
import { pakkiFrameLoop } from '@/motion/frame-loop.js';
import { claimZIndex, registerDismissableLayer } from '@/motion/layers.js';
import { Icon, Select, Slider, Spinner, Switch } from '@/ui/index.js';

function mountUi(node: React.ReactElement) {
	const host = window.document.createElement('div');
	window.document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(node);
	});
	return {
		host,
		rerender: (next: React.ReactElement) => {
			act(() => {
				root.render(next);
			});
		},
		unmount: () => {
			act(() => {
				root.unmount();
			});
			host.remove();
		},
	};
}

afterEach(() => {
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('Phase 1 SVG icons, motion layers, and UI primitives', () => {
	test('pakkiIcons virtual compiler includes core outline and filled SVG AST nodes', () => {
		expect(pakkiIcons.home?.[0]?.length).toBeGreaterThan(0);
		expect(pakkiIcons.heart?.[0]?.length).toBeGreaterThan(0);
		expect(pakkiIcons.heart?.[1]?.length).toBeGreaterThan(0);
		expect(pakkiIcons.bell?.[0]?.length).toBeGreaterThan(0);
	});

	test('Icon renders SVG nodes with optical stroke width and Spinner renders rotating concentric arc', () => {
		const m = mountUi(
			<div>
				<Icon name="ti ti-heart" size={16} />
				<Icon name="heart" filled size={24} />
				<Spinner size="md" />
			</div>,
		);
		const icons = m.host.querySelectorAll('svg[data-pakki-icon="heart"]');
		expect(icons).toHaveLength(2);
		expect(icons[0].getAttribute('data-pakki-icon-filled')).toBe('false');
		expect(icons[0].getAttribute('stroke-width')).toBe('2.1');
		expect(icons[1].getAttribute('data-pakki-icon-filled')).toBe('true');

		const spinner = m.host.querySelector('[data-pakki-spinner="true"]');
		const arc = m.host.querySelector('[data-pakki-spinner-arc="true"]');
		expect(spinner).not.toBeNull();
		expect(arc).not.toBeNull();
		m.unmount();
	});

	test('claimZIndex elevates nested popovers above parent modal and Escape dismisses top layer only', () => {
		const modalZ = claimZIndex('modal');
		const hostModal = window.document.createElement('div');
		hostModal.setAttribute('data-pakki-layer-z', String(modalZ));
		const nestedBtn = window.document.createElement('button');
		hostModal.appendChild(nestedBtn);
		window.document.body.appendChild(hostModal);

		const nestedPopoverZ = claimZIndex('popover', nestedBtn);
		expect(nestedPopoverZ).toBeGreaterThan(modalZ);

		const closed: string[] = [];
		const unregModal = registerDismissableLayer(modalZ, () => closed.push('modal'));
		const unregPop = registerDismissableLayer(nestedPopoverZ, () => closed.push('popover'));

		window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(closed).toEqual(['popover']);

		unregPop();
		window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(closed).toEqual(['popover', 'modal']);
		unregModal();
	});

	test('pakkiFrameLoop executes measure -> step -> write phases in strict order', () => {
		const phases: string[] = [];
		const cbs: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			cbs.push(cb);
			return cbs.length;
		});

		pakkiFrameLoop.add({
			measure: () => phases.push('m1'),
			step: () => {
				phases.push('s1');
				return false;
			},
			write: () => phases.push('w1'),
		});
		pakkiFrameLoop.add({
			measure: () => phases.push('m2'),
			step: () => {
				phases.push('s2');
				return false;
			},
			write: () => phases.push('w2'),
		});

		expect(cbs).toHaveLength(1);
		cbs[0](16);
		expect(phases).toEqual(['m1', 'm2', 's1', 's2', 'w1', 'w2']);
	});

	test('Switch, Select, and Slider handle accessible state transitions', () => {
		let switched = false;
		let selected = 'a';
		let slid = 0;

		const m = mountUi(
			<div>
				<Switch label="Enable" checked={switched} onChange={(v) => { switched = v; }} />
				<Select
					label="Mode"
					value={selected}
					options={[
						{ value: 'a', label: 'Alpha' },
						{ value: 'b', label: 'Beta' },
					]}
					onChange={(v) => { selected = v; }}
				/>
				<Slider value={slid} min={-10} max={10} step={2} onChange={(v) => { slid = v; }} />
			</div>,
		);

		const sw = m.host.querySelector<HTMLButtonElement>('[role="switch"]')!;
		expect(sw.getAttribute('aria-checked')).toBe('false');
		act(() => { sw.click(); });
		expect(switched).toBe(true);

		const combo = m.host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
		act(() => { combo.click(); });
		const opts = window.document.body.querySelectorAll<HTMLButtonElement>('[role="option"]');
		expect(opts).toHaveLength(2);
		act(() => { opts[1].click(); });
		expect(selected).toBe('b');

		const slider = m.host.querySelector<HTMLElement>('[role="slider"]')!;
		act(() => {
			slider.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		});
		expect(slid).toBe(2);
		m.unmount();
	});
});
