/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'react';
import { clamp, type PakkiAnchorRect } from '@/core/motion.js';
import type { SafeContentBounds } from '@/motion/layers.js';

export type MorphRectBox = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export const INITIAL_MORPH_BOX_STYLE: CSSProperties = {
	left: '0px',
	top: '0px',
	width: '0px',
	height: '0px',
	transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
	opacity: '0',
};

export const MEASURING_MORPH_BOX_STYLE: CSSProperties = {
	left: '0px',
	top: '0px',
	width: 'max-content',
	height: 'auto',
	transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
	opacity: '0',
};

export function isUsableRect(rect: PakkiAnchorRect | null): rect is PakkiAnchorRect {
	return rect != null && rect.width > 0 && rect.height > 0;
}

export function computeStickyClipPath(
	top: number,
	height: number,
	scaleY: number,
	safe: SafeContentBounds,
	radiusPx: number,
): string {
	if (safe.isInsideModal) return '';
	const renderedH = height * scaleY;
	if (renderedH <= 0.5) return '';
	const bottom = top + renderedH;
	const topOverlap = Math.max(0, safe.top - top);
	const bottomOverlap = Math.max(0, bottom - safe.bottom);
	if (topOverlap <= 0.5 && bottomOverlap <= 0.5) return '';
	const invSy = 1 / Math.max(0.05, scaleY);
	const topInset = Math.min(height, topOverlap * invSy);
	const bottomInset = Math.min(height, bottomOverlap * invSy);
	return `inset(${topInset.toFixed(1)}px 0 ${bottomInset.toFixed(1)}px 0 round ${radiusPx}px)`;
}

export function computeMorphTargetBox(opts: {
	startRect: PakkiAnchorRect;
	innerEl: HTMLElement | null;
	safe: SafeContentBounds;
	viewportWidth: number;
	padding: number;
	minWidth: number;
	maxWidth: number;
	maxHeight: number;
}): MorphRectBox {
	const { startRect, innerEl, safe, viewportWidth, padding, minWidth, maxWidth, maxHeight } = opts;
	const maxW = Math.max(180, Math.min(maxWidth, viewportWidth - padding * 2));
	const availH = Math.max(96, safe.bottom - safe.top);
	const maxH = Math.max(44, Math.min(maxHeight, availH));
	const naturalW = innerEl ? Math.ceil(Math.max(innerEl.offsetWidth, innerEl.scrollWidth)) + 4 : minWidth;
	const naturalH = innerEl ? Math.ceil(innerEl.scrollHeight) + 2 : startRect.height;
	const width = Math.min(maxW, Math.max(startRect.width, naturalW, Math.min(minWidth, maxW)));
	const height = Math.min(maxH, Math.max(startRect.height, naturalH));
	const left = clamp(startRect.left, padding, viewportWidth - width - padding);
	const rawTop = startRect.top + height <= safe.bottom ? startRect.top : startRect.top + startRect.height - height;
	const top = clamp(rawTop, safe.top, Math.max(safe.top, safe.bottom - height));
	return { left, top, width, height };
}
