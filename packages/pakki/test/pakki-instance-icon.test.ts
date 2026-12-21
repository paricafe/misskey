/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isChristmasHatSeason } from '@@/js/seasonal-logo.js';
import { PakkiInstanceIcon } from '../src/ui/PakkiInstanceIcon.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('isChristmasHatSeason', () => {
	it('returns true only between Dec 20 and Dec 27 inclusive', () => {
		expect(isChristmasHatSeason(new Date(2026, 11, 19, 23, 59, 59))).toBe(false);
		expect(isChristmasHatSeason(new Date(2026, 11, 20, 0, 0, 0))).toBe(true);
		expect(isChristmasHatSeason(new Date(2026, 11, 25, 12, 0, 0))).toBe(true);
		expect(isChristmasHatSeason(new Date(2026, 11, 27, 23, 59, 59))).toBe(true);
		expect(isChristmasHatSeason(new Date(2026, 11, 28, 0, 0, 0))).toBe(false);
		expect(isChristmasHatSeason(new Date(2026, 10, 25, 12, 0, 0))).toBe(false);
		expect(isChristmasHatSeason(new Date(2027, 0, 1, 0, 0, 0))).toBe(false);
	});
});

describe('PakkiInstanceIcon', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.useFakeTimers();
		container = window.document.createElement('div');
		window.document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		window.document.body.innerHTML = '';
		vi.useRealTimers();
	});

	it('renders Santa hat during Christmas window and hides it outside', () => {
		vi.setSystemTime(new Date(2026, 11, 21, 12, 0, 0));
		act(() => {
			root.render(createElement(PakkiInstanceIcon, { src: 'https://example.test/logo.png' }));
		});
		const img = container.querySelector('img');
		expect(img?.getAttribute('src')).toBe('https://example.test/logo.png');
		expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();

		vi.setSystemTime(new Date(2026, 11, 28, 12, 0, 0));
		act(() => {
			root.render(createElement(PakkiInstanceIcon, { src: '' }));
		});
		expect(container.querySelector('img')?.getAttribute('src')).toBe('/favicon.ico');
		expect(container.querySelector('svg')).toBeNull();
	});

	it('respects seasonalHat=false and uses unique gradient IDs per instance', () => {
		vi.setSystemTime(new Date(2026, 11, 25, 12, 0, 0));
		act(() => {
			root.render(createElement('div', null,
				createElement(PakkiInstanceIcon, { src: '/a.png' }),
				createElement(PakkiInstanceIcon, { src: '/b.png' }),
				createElement(PakkiInstanceIcon, { src: '/c.png', seasonalHat: false }),
			));
		});
		const svgs = container.querySelectorAll('svg');
		expect(svgs.length).toBe(2);
		const gradIds = Array.from(container.querySelectorAll('linearGradient')).map((el) => el.id);
		expect(new Set(gradIds).size).toBe(gradIds.length);
	});
});
