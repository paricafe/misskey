/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef } from 'react';
import { shouldAnimatePakki } from '../core/pakki-motion.js';

export function useTabIndicator(width: number, ready: boolean) {
	const element = useRef<HTMLDivElement | null>(null);
	const previous = useRef(0);
	const resizing = useRef<Animation | null>(null);

	useLayoutEffect(() => {
		const el = element.current;
		const from = previous.current;
		previous.current = width;
		if (from === width) return;
		const currentScale = el && resizing.current?.playState === 'running'
			? Number.parseFloat(window.getComputedStyle(el).scale) || 1
			: 1;
		resizing.current?.cancel();
		if (!el?.animate || !ready || !shouldAnimatePakki() || !width || !from) return;
		resizing.current = el.animate([
			{ scale: `${from * currentScale / width} 1` },
			{ scale: '1 1' },
		], { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
	}, [ready, width]);

	return element;
}
