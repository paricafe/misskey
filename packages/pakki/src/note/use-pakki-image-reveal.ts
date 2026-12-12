/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { isSystemPrefersReducedMotion } from '../core/pakki-locks.js';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-blurhash.module.scss';

export function PakkiImageRetry({ onRetry }: { onRetry: () => void }) {
	return h('button', {
		type: 'button',
		className: cx('_button', styles.retry),
		title: pakkiI18n.ts._imageEffector.failedToLoadImage,
		onClick: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			onRetry();
		},
	}, h('i', { className: 'ti ti-reload', 'aria-hidden': true }), ' ', pakkiI18n.ts.retry);
}

export function usePakkiImageReveal(hidden: boolean, ready: boolean, animated: boolean) {
	const coverRef = useRef<HTMLDivElement>(null);
	const [holding, setHolding] = useState(hidden);

	useLayoutEffect(() => {
		if (hidden) {
			setHolding(true);
			return;
		}
		if (!holding || !ready) return;
		const cover = coverRef.current;
		if (!animated || isSystemPrefersReducedMotion() || !cover?.animate) {
			setHolding(false);
			return;
		}
		const motion = cover.animate({ opacity: [1, 0] }, {
			duration: 280,
			easing: 'cubic-bezier(.25, .1, .25, 1)',
			fill: 'forwards',
		});
		motion.onfinish = () => setHolding(false);
		return () => {
			motion.onfinish = null;
			motion.cancel();
		};
	}, [animated, hidden, holding, ready]);

	return { coverRef, holding };
}
