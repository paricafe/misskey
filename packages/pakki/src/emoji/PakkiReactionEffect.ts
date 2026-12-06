/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import { cancelPakkiWaapi, runPakkiWaapi } from '../core/pakki-choreography.js';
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

		let animTransform: Animation | null = null;
		let animOpacity: Animation | null = null;

		try {
			animTransform = runPakkiWaapi(el, [
				{ transform: 'translate3d(0, -10px, 0) scale(0.72)' },
				{ transform: 'translate3d(0, -34px, 0) scale(1.16)', offset: 0.35 },
				{ transform: `translate3d(0, -56px, 0) rotateZ(${angle}) scale(0.88)` },
			], {
				duration: 680,
				easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
				fill: 'forwards',
			});
			animOpacity = runPakkiWaapi(el, {
				opacity: [1, 1, 0],
			}, {
				duration: 680,
				easing: 'cubic-bezier(0.35, 0, 1, 0.5)',
				fill: 'forwards',
			});
		} catch {
			animTransform = null;
			animOpacity = null;
		}

		if (animTransform?.finished && animOpacity?.finished) {
			void Promise.all([animTransform.finished, animOpacity.finished]).then(finish, finish);
			fallbackTimer = window.setTimeout(finish, 760);
		} else {
			fallbackTimer = window.setTimeout(finish, 680);
		}

		return () => {
			disposed = true;
			if (fallbackTimer != null) {
				window.clearTimeout(fallbackTimer);
				fallbackTimer = null;
			}
			cancelPakkiWaapi(animTransform);
			cancelPakkiWaapi(animOpacity);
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
