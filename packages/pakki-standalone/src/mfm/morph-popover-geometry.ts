/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'react';
import { clamp, lerp, type PakkiAnchorRect } from '@/core/motion.js';
import type { SafeContentBounds } from '@/motion/layers.js';

export type MorphRectBox = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export type RelativeSlotRect = {
	x: number;
	y: number;
	width: number;
	height: number;
};

export const INITIAL_MORPH_BOX_STYLE: CSSProperties = {
	left: '0px',
	top: '0px',
	width: '0px',
	height: '0px',
	transform: 'translate3d(0px, 0px, 0px)',
	opacity: '0',
};

export const MEASURING_MORPH_BOX_STYLE: CSSProperties = {
	left: '0px',
	top: '0px',
	width: 'max-content',
	height: 'auto',
	transform: 'translate3d(0px, 0px, 0px)',
	opacity: '0',
	pointerEvents: 'none',
};

export function isUsableRect(rect: PakkiAnchorRect | null): rect is PakkiAnchorRect {
	return rect != null && rect.width > 0 && rect.height > 0;
}

export function toRelativeSlot(childRect: MorphRectBox, parentRect: MorphRectBox): RelativeSlotRect {
	return {
		x: childRect.left - parentRect.left,
		y: childRect.top - parentRect.top,
		width: Math.max(1, childRect.width),
		height: Math.max(1, childRect.height),
	};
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
	return `inset(${topInset.toFixed(1)}px 0 ${bottomInset.toFixed(1)}px 0 round ${radiusPx.toFixed(1)}px)`;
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

export function computeLiveTargetBox(
	anchor: PakkiAnchorRect,
	offset: { x: number; y: number },
	base: MorphRectBox,
	safe: SafeContentBounds,
	viewportWidth: number,
	padding: number,
): MorphRectBox {
	const left = clamp(anchor.left + offset.x, padding, viewportWidth - base.width - padding);
	const top = clamp(anchor.top + offset.y, safe.top, Math.max(safe.top, safe.bottom - base.height));
	return { left, top, width: base.width, height: base.height };
}

export function computeSharedSlotTransform(opts: {
	startSlot: RelativeSlotRect;
	endSlot: RelativeSlotRect;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	targetBox: MorphRectBox;
	progress: number;
}): { tx: number; ty: number; scale: number; sx: number; sy: number } {
	const { startSlot, endSlot, anchorBox, curBox, targetBox, progress } = opts;
	const startCx = anchorBox.left + startSlot.x + startSlot.width / 2;
	const startCy = anchorBox.top + startSlot.y + startSlot.height / 2;
	const endCx = targetBox.left + endSlot.x + endSlot.width / 2;
	const endCy = targetBox.top + endSlot.y + endSlot.height / 2;

	const cx = lerp(startCx, endCx, progress);
	const cy = lerp(startCy, endCy, progress);
	const natCx = curBox.left + endSlot.x + endSlot.width / 2;
	const natCy = curBox.top + endSlot.y + endSlot.height / 2;

	const sx = lerp(startSlot.width / Math.max(1, endSlot.width), 1, progress);
	const sy = lerp(startSlot.height / Math.max(1, endSlot.height), 1, progress);
	const startMin = Math.min(startSlot.width, startSlot.height);
	const endMin = Math.max(1, Math.min(endSlot.width, endSlot.height));
	const scale = lerp(startMin / endMin, 1, progress);
	return { tx: cx - natCx, ty: cy - natCy, scale, sx, sy };
}

export function computeSharedLeftAlignedTransform(opts: {
	startSlot: RelativeSlotRect;
	endSlot: RelativeSlotRect;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	targetBox: MorphRectBox;
	progress: number;
}): { tx: number; ty: number; scale: number } {
	const { startSlot, endSlot, anchorBox, curBox, targetBox, progress } = opts;
	const startLeft = anchorBox.left + startSlot.x;
	const startCy = anchorBox.top + startSlot.y + startSlot.height / 2;
	const endLeft = targetBox.left + endSlot.x;
	const endCy = targetBox.top + endSlot.y + endSlot.height / 2;

	const curLeft = lerp(startLeft, endLeft, progress);
	const curCy = lerp(startCy, endCy, progress);
	const natLeft = curBox.left + endSlot.x;
	const natCy = curBox.top + endSlot.y + endSlot.height / 2;
	const scale = lerp(startSlot.height / Math.max(1, endSlot.height), 1, progress);
	return { tx: curLeft - natLeft, ty: curCy - natCy, scale };
}

export function computeClockwiseAvatarFanTransform(opts: {
	index: number;
	pivotStartSlot: RelativeSlotRect;
	pivotEndSlot: RelativeSlotRect;
	startSlot: RelativeSlotRect;
	endSlot: RelativeSlotRect;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	targetBox: MorphRectBox;
	progress: number;
	isOverflow?: boolean;
}): { tx: number; ty: number; scale: number; rotateDeg: number } {
	const {
		index,
		pivotStartSlot,
		pivotEndSlot,
		startSlot,
		endSlot,
		anchorBox,
		curBox,
		targetBox,
		progress,
		isOverflow = false,
	} = opts;
	const p = clamp(progress, 0, 1);
	const baseStartScale = isOverflow
		? 0.55
		: startSlot.width / Math.max(1, endSlot.width);
	const scale = lerp(baseStartScale, 1, p);

	const natCx = curBox.left + endSlot.x + endSlot.width / 2;
	const natCy = curBox.top + endSlot.y + endSlot.height / 2;

	const pStartCx = anchorBox.left + pivotStartSlot.x + pivotStartSlot.width / 2;
	const pStartCy = anchorBox.top + pivotStartSlot.y + pivotStartSlot.height / 2;
	const pEndCx = targetBox.left + pivotEndSlot.x + pivotEndSlot.width / 2;
	const pEndCy = targetBox.top + pivotEndSlot.y + pivotEndSlot.height / 2;
	const pivotCx = lerp(pStartCx, pEndCx, p);
	const pivotCy = lerp(pStartCy, pEndCy, p);

	if (index === 0) {
		return { tx: pivotCx - natCx, ty: pivotCy - natCy, scale, rotateDeg: 0 };
	}

	const sCx = anchorBox.left + startSlot.x + startSlot.width / 2;
	const sCy = anchorBox.top + startSlot.y + startSlot.height / 2;
	const eCx = targetBox.left + endSlot.x + endSlot.width / 2;
	const eCy = targetBox.top + endSlot.y + endSlot.height / 2;

	const sdx = sCx - pStartCx;
	const sdy = sCy - pStartCy;
	const edx = eCx - pEndCx;
	const edy = eCy - pEndCy;

	const rStart = Math.hypot(sdx, sdy);
	const rEnd = Math.hypot(edx, edy);
	const thetaStart = Math.atan2(sdy, sdx);
	const thetaEnd = Math.atan2(edy, edx);
	let deltaTheta = thetaEnd - thetaStart;
	if (deltaTheta < 0) deltaTheta += Math.PI * 2;
	if (deltaTheta > Math.PI * 1.25) deltaTheta -= Math.PI * 2;

	const theta = thetaStart + deltaTheta * p;
	const r = lerp(rStart, rEnd, p);
	const rawCx = pivotCx + r * Math.cos(theta);
	const rawCy = pivotCy + r * Math.sin(theta);

	const marginRight = lerp(startSlot.width * 0.45, endSlot.width * 0.55, p);
	const maxCx = Math.max(pivotCx, curBox.left + curBox.width - marginRight + 2);
	const cx = p > 0.02 && p < 0.98 ? Math.min(rawCx, maxCx) : rawCx;
	const cy = rawCy;
	const rotateDeg = Math.sin(p * Math.PI) * 26;

	return { tx: cx - natCx, ty: cy - natCy, scale, rotateDeg };
}

export function resetMorphPopoverDom(popEl: HTMLDivElement | null, innerEl: HTMLDivElement | null): void {
	if (popEl) {
		popEl.style.width = '';
		popEl.style.height = '';
		popEl.style.transform = '';
		popEl.style.borderRadius = '';
		popEl.style.clipPath = '';
		popEl.style.opacity = '0';
	}
	if (innerEl) {
		innerEl.style.width = '';
	}
}

export function applyMorphPopoverDomBox(opts: {
	popEl: HTMLDivElement | null;
	curBox: MorphRectBox;
	radiusPx: number;
	pointerEvents: 'auto' | 'none';
	safe: SafeContentBounds;
}): void {
	const { popEl, curBox, radiusPx, pointerEvents, safe } = opts;
	if (!popEl) return;
	popEl.style.left = '0px';
	popEl.style.top = '0px';
	popEl.style.width = `${curBox.width.toFixed(2)}px`;
	popEl.style.height = `${curBox.height.toFixed(2)}px`;
	popEl.style.transform = `translate3d(${curBox.left.toFixed(2)}px, ${curBox.top.toFixed(2)}px, 0px)`;
	popEl.style.borderRadius = `${radiusPx.toFixed(2)}px`;
	popEl.style.pointerEvents = pointerEvents;
	popEl.style.clipPath = computeStickyClipPath(curBox.top, curBox.height, 1, safe, radiusPx);
}

export function moveFocusToPopoverIfTriggerFocused(
	anchorEl: HTMLElement | null,
	popEl: HTMLDivElement | null,
): void {
	if (!anchorEl || !popEl || window.document.activeElement !== anchorEl) return;
	const target = popEl.querySelector<HTMLElement>('a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])') ?? popEl;
	target.focus({ preventScroll: true });
}

export function computeResizedMorphBox(opts: {
	innerEl: HTMLElement;
	curBase: MorphRectBox;
	safe: SafeContentBounds;
	viewportWidth: number;
	padding: number;
	maxWidth: number;
	maxHeight: number;
}): MorphRectBox {
	const { innerEl, curBase, safe, viewportWidth, padding, maxWidth, maxHeight } = opts;
	const maxW = Math.max(180, Math.min(maxWidth, viewportWidth - padding * 2));
	const maxH = Math.max(44, Math.min(maxHeight, Math.max(96, safe.bottom - safe.top)));
	innerEl.style.width = 'max-content';
	const naturalW = Math.ceil(Math.max(innerEl.offsetWidth, innerEl.scrollWidth)) + 4;
	const naturalH = Math.ceil(innerEl.scrollHeight) + 2;
	const width = Math.min(maxW, Math.max(curBase.width, naturalW));
	const height = Math.min(maxH, Math.max(curBase.height, naturalH));
	innerEl.style.width = `${width}px`;
	const left = clamp(curBase.left, padding, viewportWidth - width - padding);
	const top = clamp(curBase.top, safe.top, Math.max(safe.top, safe.bottom - height));
	return { left, top, width, height };
}
