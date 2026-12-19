/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { createFoldTransitionHandlers } from '@/utility/fold-transition.js';

function createAnimatedElement(fullHeight: number, midHeight: number) {
	const el = document.createElement('div');
	const reflowSnapshots: Array<{ height: string; transition: string; priority: string }> = [];

	Object.defineProperty(el, 'offsetHeight', {
		configurable: true,
		get() {
			reflowSnapshots.push({
				height: el.style.height,
				transition: el.style.getPropertyValue('transition'),
				priority: el.style.getPropertyPriority('transition'),
			});
			return el.getBoundingClientRect().height;
		},
	});

	el.getBoundingClientRect = () => {
		const h = el.style.height === 'auto' || el.style.height === '' ? fullHeight : midHeight;
		return new DOMRect(0, 0, 200, h);
	};

	return { el, reflowSnapshots };
}

describe('createFoldTransitionHandlers', () => {
	test('continues from current animated height to full height when enter reverses a mid-leave collapse', () => {
		const handlers = createFoldTransitionHandlers();
		const { el, reflowSnapshots } = createAnimatedElement(300, 140);

		// Start collapse from open state -> inline height becomes 0px while visual height is midHeight (140px).
		handlers.leave(el);
		expect(el.style.height).toBe('0px');

		// User reverses mid-collapse: leaveCancelled + enter must measure fullHeight (300px) and animate 140px -> 300px.
		reflowSnapshots.length = 0;
		handlers.leaveCancelled(el);
		handlers.enter(el);

		expect(reflowSnapshots).toEqual([{ height: '140px', transition: 'none', priority: 'important' }]);
		expect(el.style.height).toBe('300px');
		expect(el.style.getPropertyValue('transition')).toBe('');

		handlers.afterEnter(el);
		expect(el.style.height).toBe('');
	});

	test('expands from 0px to clamped maxHeight on normal enter and collapses from mid-height on reversed leave', () => {
		const handlers = createFoldTransitionHandlers({ getMaxHeight: () => 220 });
		const { el, reflowSnapshots } = createAnimatedElement(300, 110);

		handlers.enter(el);
		expect(reflowSnapshots).toEqual([{ height: '0px', transition: 'none', priority: 'important' }]);
		expect(el.style.height).toBe('220px');

		reflowSnapshots.length = 0;
		handlers.enterCancelled(el);
		handlers.leave(el);
		expect(reflowSnapshots).toEqual([{ height: '110px', transition: 'none', priority: 'important' }]);
		expect(el.style.height).toBe('0px');

		handlers.afterLeave(el);
		expect(el.style.height).toBe('');
	});

	test('no-ops when shouldSkip returns true', () => {
		const handlers = createFoldTransitionHandlers({ shouldSkip: () => true });
		const { el, reflowSnapshots } = createAnimatedElement(300, 150);

		handlers.enter(el);
		handlers.leave(el);
		handlers.afterEnter(el);
		handlers.afterLeave(el);
		expect(reflowSnapshots).toEqual([]);
		expect(el.style.height).toBe('');
	});
});
