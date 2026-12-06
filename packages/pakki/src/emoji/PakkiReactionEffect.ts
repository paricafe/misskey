/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import { PakkiReactionIcon } from '../note/PakkiReactionIcon.js';
import { claimPakkiZIndex } from '../overlays/overlay-stack.js';
import { h } from '../shell/h.js';
import styles from './pakki-effects.module.scss';

export type PakkiReactionEffectProps = {
	reaction: string;
	x: number;
	y: number;
	emojiUrl?: string;
	onEnd?: () => void;
};

export function PakkiReactionEffect({
	reaction,
	x,
	y,
	emojiUrl,
	onEnd,
}: PakkiReactionEffectProps) {
	const textElRef = useRef<HTMLSpanElement | null>(null);
	const [zIndex] = useState(() => claimPakkiZIndex('middle'));
	const [angle] = useState(() => `${90 - (Math.random() * 180)}deg`);
	const onEndRef = useRef(onEnd);
	onEndRef.current = onEnd;

	useEffect(() => {
		const el = textElRef.current;
		if (el == null) {
			onEndRef.current?.();
			return undefined;
		}

		let disposed = false;
		let fallbackTimer: number | null = null;
		const finish = () => {
			if (disposed) return;
			disposed = true;
			if (fallbackTimer != null) {
				window.clearTimeout(fallbackTimer);
				fallbackTimer = null;
			}
			onEndRef.current?.();
		};

		let animTransform: Animation | undefined;
		let animOpacity: Animation | undefined;

		if (typeof el.animate === 'function') {
			try {
				animTransform = el.animate({
					transform: ['translateY(-30px)', `translateY(-50px) rotateZ(${angle})`],
				}, {
					duration: 1000,
					easing: 'cubic-bezier(0,.5,0,1)',
					fill: 'forwards',
				});
				animOpacity = el.animate({
					opacity: [1, 0],
				}, {
					duration: 1000,
					easing: 'cubic-bezier(.5,0,1,.5)',
					fill: 'forwards',
				});
			} catch {
				animTransform = undefined;
				animOpacity = undefined;
			}
		}

		if (animTransform?.finished && animOpacity?.finished) {
			void Promise.all([animTransform.finished, animOpacity.finished]).then(finish, finish);
			fallbackTimer = window.setTimeout(finish, 1100);
		} else {
			fallbackTimer = window.setTimeout(finish, 1000);
		}

		return () => {
			disposed = true;
			if (fallbackTimer != null) {
				window.clearTimeout(fallbackTimer);
				fallbackTimer = null;
			}
			try {
				animTransform?.cancel?.();
				animOpacity?.cancel?.();
			} catch {
				// Ignore animation cancellation errors in minimal DOM environments
			}
		};
	}, [angle]);

	return h('div', {
		className: styles.reactionEffectRoot,
		style: {
			zIndex,
			top: `${y - 64}px`,
			left: `${x - 64}px`,
		},
	},
	h('span', {
		ref: textElRef,
		className: styles.reactionEffectText,
	},
	h(PakkiReactionIcon, {
		className: 'icon',
		reaction,
		emojiUrl,
	}),
	),
	);
}
