/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef } from 'react';
import { decodeBlurhashPixels, renderBlurhashToCanvas } from '@@/js/blurhash-pixels.js';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-blurhash.module.scss';

const MAX_BLURHASH_SHORT_SIDE = 32;

export { decodeBlurhashPixels };

export type PakkiBlurhashProps = {
	blurhash: string | null;
	onlyAvgColor?: boolean;
	width?: number;
	height?: number;
	show?: boolean;
	className?: string;
};

export function PakkiBlurhashCanvas({
	blurhash,
	onlyAvgColor = false,
	width = 64,
	height = 64,
	show = true,
	className,
	renderBlurhash,
}: PakkiBlurhashProps & {
	renderBlurhash?: (hash: string, canvas: HTMLCanvasElement) => Promise<void> | void;
}) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);

	const { canvasWidth, canvasHeight } = useMemo(() => {
		const ratio = width / height;
		if (!Number.isFinite(ratio) || ratio <= 0) {
			return { canvasWidth: MAX_BLURHASH_SHORT_SIDE, canvasHeight: MAX_BLURHASH_SHORT_SIDE };
		}
		if (ratio > 1) {
			return {
				canvasWidth: Math.min(128, Math.max(1, Math.round(MAX_BLURHASH_SHORT_SIDE * ratio))),
				canvasHeight: MAX_BLURHASH_SHORT_SIDE,
			};
		}
		return {
			canvasWidth: MAX_BLURHASH_SHORT_SIDE,
			canvasHeight: Math.min(128, Math.max(1, Math.round(MAX_BLURHASH_SHORT_SIDE / ratio))),
		};
	}, [height, width]);

	const avgColor = useMemo(
		() => (blurhash != null && extractAvgColorFromBlurhash(blurhash)) || '#888',
		[blurhash],
	);

	useEffect(() => {
		if (!show || onlyAvgColor) return;
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		ctx.beginPath();
		ctx.fillStyle = avgColor;
		ctx.fillRect(0, 0, canvasWidth, canvasHeight);

		if (blurhash == null) return;

		if (renderBlurhash) {
			void Promise.resolve().then(() => renderBlurhash(blurhash, canvas)).catch(error => {
				console.warn('[pakki] Blurhash renderer failed, keeping the average color', error);
			});
			return;
		}

		renderBlurhashToCanvas(blurhash, canvas);
	}, [avgColor, blurhash, canvasHeight, canvasWidth, onlyAvgColor, renderBlurhash, show]);

	if (!show) {
		return null;
	}

	if (onlyAvgColor) {
		return h('div', {
			className: cx(styles.canvas, className),
			'aria-hidden': true,
			style: { backgroundColor: avgColor },
		});
	}

	return h('canvas', {
		ref: canvasRef,
		className: cx(styles.canvas, className),
		width: canvasWidth,
		height: canvasHeight,
		draggable: false,
		tabIndex: -1,
		style: {
			backgroundColor: avgColor,
			WebkitUserDrag: 'none',
		},
	});
}
