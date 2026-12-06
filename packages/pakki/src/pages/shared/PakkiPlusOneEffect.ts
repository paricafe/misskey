/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import { getPakkiLayerZIndex } from '../../core/pakki-layers.js';
import { mountPakkiOverlay } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import styles from './pakki-as-ui.module.scss';

export type PakkiPlusOneEffectProps = {
	x: number;
	y: number;
	value?: number | string;
	onEnd?: () => void;
};

export function PakkiPlusOneEffect({
	x,
	y,
	value = 1,
	onEnd,
}: PakkiPlusOneEffectProps) {
	const textRef = useRef<HTMLSpanElement | null>(null);
	const onEndRef = useRef(onEnd);
	onEndRef.current = onEnd;
	const [angle] = useState(() => `${45 - (Math.random() * 90)}deg`);
	const [zIndex] = useState(() => getPakkiLayerZIndex('modalMiddle'));

	useEffect(() => {
		const el = textRef.current;
		if (!el) {
			onEndRef.current?.();
			return;
		}
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			onEndRef.current?.();
		};
		const timer = window.setTimeout(finish, 1100);
		if (typeof el.animate === 'function') {
			const a1 = el.animate({
				transform: ['translateY(0px)', `translateY(-50px) rotateZ(${angle})`],
			}, {
				duration: 1000,
				easing: 'cubic-bezier(0,.5,0,1)',
				fill: 'forwards',
			});
			const a2 = el.animate({
				opacity: [1, 0],
			}, {
				duration: 1000,
				easing: 'cubic-bezier(.5,0,1,.5)',
				fill: 'forwards',
			});
			if (a1?.finished && a2?.finished) {
				Promise.all([a1.finished, a2.finished]).then(finish, finish);
			}
		}
		return () => {
			settled = true;
			window.clearTimeout(timer);
		};
	}, [angle]);

	return h('div', {
		className: styles.plusOneRoot,
		style: { zIndex, top: `${y - 64}px`, left: `${x - 64}px` },
	}, h('span', {
		ref: textRef,
		className: styles.plusOneText,
	}, `+${value}`));
}

export function pakkiPlayPlusOneEffect(
	x: number,
	y: number,
	value: number | string = 1,
): { dispose: () => void } {
	let disposed = false;
	const handle = mountPakkiOverlay((dispose) => h(PakkiPlusOneEffect, {
		x,
		y,
		value,
		onEnd: () => {
			if (disposed) return;
			disposed = true;
			dispose();
		},
	}));
	return {
		dispose: () => {
			if (disposed) return;
			disposed = true;
			handle.dispose();
		},
	};
}
