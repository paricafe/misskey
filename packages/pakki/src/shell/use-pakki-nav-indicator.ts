/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef } from 'react';

type NavIndicatorOptions = {
	transform: string | null;
	animated: boolean;
	layoutKey: string;
	dragging?: boolean;
};

export function usePakkiNavIndicator({ transform, animated, layoutKey, dragging = false }: NavIndicatorOptions) {
	const ref = useRef<HTMLDivElement | null>(null);
	const previousLayout = useRef(layoutKey);

	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;

		// Only slide between visible peers. Detail pages fade out in place.
		const slide = !dragging && el.style.opacity === '1' && previousLayout.current === layoutKey;
		previousLayout.current = layoutKey;
		el.style.transitionProperty = !animated ? 'none' : slide ? '' : 'opacity';
		el.style.opacity = dragging || transform != null ? '1' : '0';
		if (!dragging && transform != null) el.style.transform = transform;
	}, [animated, dragging, layoutKey, transform]);

	return ref;
}
