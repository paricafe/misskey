/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'react';
import { clamp, lerp, type PakkiAnchorRect } from '@/core/motion.js';
import { computeEffectiveBottom, type SafeContentBounds } from '@/motion/layers.js';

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

export type MorphFrameGeometry = {
	popLeft: number;
	popTop: number;
	translateX: number;
	translateY: number;
	inT: number;
	inR: number;
	inB: number;
	inL: number;
	contentBox: MorphRectBox;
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

export function computeMorphTargetBox(opts: {
	startRect: PakkiAnchorRect;
	innerEl: HTMLElement | null;
	safe: SafeContentBounds;
	viewportWidth: number;
	padding: number;
	minWidth: number;
	maxWidth: number;
	maxHeight: number;
}): { box: MorphRectBox; maxHeight: number } {
	const { startRect, innerEl, safe, viewportWidth, padding, minWidth, maxWidth, maxHeight } = opts;
	const effMaxW = Math.max(180, Math.min(maxWidth, viewportWidth - padding * 2));
	const naturalW = innerEl ? Math.ceil(Math.max(innerEl.offsetWidth, innerEl.scrollWidth)) + 4 : minWidth;
	const width = Math.min(effMaxW, Math.max(startRect.width, naturalW, Math.min(minWidth, effMaxW)));
	const left = clamp(startRect.left, padding, Math.max(padding, viewportWidth - width - padding));
	const effBottom = computeEffectiveBottom(safe, left, width);
	const effMaxH = Math.max(44, Math.min(maxHeight, Math.max(96, effBottom - safe.top)));
	const naturalH = innerEl ? Math.ceil(innerEl.scrollHeight) + 2 : startRect.height;
	const height = Math.min(effMaxH, Math.max(startRect.height, naturalH));
	const rawTop = startRect.top + height <= effBottom ? startRect.top : startRect.top + startRect.height - height;
	const top = clamp(rawTop, safe.top, Math.max(safe.top, effBottom - height));
	return { box: { left, top, width, height }, maxHeight: effMaxH };
}

export function computeLiveTargetBox(
	anchor: PakkiAnchorRect,
	offset: { x: number; y: number },
	base: MorphRectBox,
	safe: SafeContentBounds,
	viewportWidth: number,
	padding: number,
): MorphRectBox {
	const left = clamp(anchor.left + offset.x, padding, Math.max(padding, viewportWidth - base.width - padding));
	const effBottom = computeEffectiveBottom(safe, left, base.width);
	const top = clamp(anchor.top + offset.y, safe.top, Math.max(safe.top, effBottom - base.height));
	return { left, top, width: base.width, height: base.height };
}

export function computeSharedSlotTransform(opts: {
	startSlot: RelativeSlotRect;
	endSlot: RelativeSlotRect;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	contentBox?: MorphRectBox;
	targetBox: MorphRectBox;
	progress: number;
}): { tx: number; ty: number; scale: number; sx: number; sy: number } {
	const { startSlot, endSlot, anchorBox, curBox, contentBox, targetBox, progress } = opts;
	const origin = contentBox ?? curBox;
	const startCx = anchorBox.left + startSlot.x + startSlot.width / 2;
	const startCy = anchorBox.top + startSlot.y + startSlot.height / 2;
	const endCx = targetBox.left + endSlot.x + endSlot.width / 2;
	const endCy = targetBox.top + endSlot.y + endSlot.height / 2;

	const cx = lerp(startCx, endCx, progress);
	const cy = lerp(startCy, endCy, progress);
	const natCx = origin.left + endSlot.x + endSlot.width / 2;
	const natCy = origin.top + endSlot.y + endSlot.height / 2;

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
	contentBox?: MorphRectBox;
	targetBox: MorphRectBox;
	progress: number;
}): { tx: number; ty: number; scale: number } {
	const { startSlot, endSlot, anchorBox, curBox, contentBox, targetBox, progress } = opts;
	const origin = contentBox ?? curBox;
	const startLeft = anchorBox.left + startSlot.x;
	const startCy = anchorBox.top + startSlot.y + startSlot.height / 2;
	const endLeft = targetBox.left + endSlot.x;
	const endCy = targetBox.top + endSlot.y + endSlot.height / 2;

	const curLeft = lerp(startLeft, endLeft, progress);
	const curCy = lerp(startCy, endCy, progress);
	const natLeft = origin.left + endSlot.x;
	const natCy = origin.top + endSlot.y + endSlot.height / 2;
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
	contentBox?: MorphRectBox;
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
		contentBox,
		targetBox,
		progress,
		isOverflow = false,
	} = opts;
	const origin = contentBox ?? curBox;
	const p = clamp(progress, 0, 1);
	const baseStartScale = isOverflow
		? 0.55
		: startSlot.width / Math.max(1, endSlot.width);
	const scale = lerp(baseStartScale, 1, p);

	const natCx = origin.left + endSlot.x + endSlot.width / 2;
	const natCy = origin.top + endSlot.y + endSlot.height / 2;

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
	const cx = Math.min(rawCx, maxCx);
	const cy = rawCy;
	const rotateDeg = Math.sin(p * Math.PI) * 14;

	return { tx: cx - natCx, ty: cy - natCy, scale, rotateDeg };
}

export function computeMorphFrameGeometry(
	curBox: MorphRectBox,
	targetBox: MorphRectBox,
	cbOrigin: { x: number; y: number },
): MorphFrameGeometry {
	let popLeft = targetBox.left;
	if (curBox.left < popLeft) {
		popLeft = curBox.left;
	} else if (curBox.left + curBox.width > popLeft + targetBox.width) {
		popLeft = curBox.left + curBox.width - targetBox.width;
	}

	let popTop = targetBox.top;
	if (curBox.top < popTop) {
		popTop = curBox.top;
	} else if (curBox.top + curBox.height > popTop + targetBox.height) {
		popTop = curBox.top + curBox.height - targetBox.height;
	}

	const inL = Math.max(0, curBox.left - popLeft);
	const inT = Math.max(0, curBox.top - popTop);
	const inR = Math.max(0, (popLeft + targetBox.width) - (curBox.left + curBox.width));
	const inB = Math.max(0, (popTop + targetBox.height) - (curBox.top + curBox.height));

	return {
		popLeft,
		popTop,
		translateX: popLeft - cbOrigin.x,
		translateY: popTop - cbOrigin.y,
		inT,
		inR,
		inB,
		inL,
		contentBox: {
			left: popLeft,
			top: popTop,
			width: targetBox.width,
			height: targetBox.height,
		},
	};
}

export function resetMorphPopoverDom(
	popEl: HTMLDivElement | null,
	innerEl: HTMLDivElement | null,
	surfaceEl?: HTMLDivElement | null,
	clipEl?: HTMLDivElement | null,
	borderEl?: HTMLDivElement | null,
): void {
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
		innerEl.style.maxHeight = '';
	}
	if (surfaceEl) {
		surfaceEl.style.clipPath = '';
	}
	if (clipEl) {
		clipEl.style.clipPath = '';
	}
	if (borderEl) {
		borderEl.style.width = '';
		borderEl.style.height = '';
		borderEl.style.transform = '';
		borderEl.style.borderRadius = '';
	}
}

export function applyMorphPopoverDomBox(opts: {
	popEl: HTMLDivElement | null;
	surfaceEl?: HTMLDivElement | null;
	clipEl?: HTMLDivElement | null;
	borderEl?: HTMLDivElement | null;
	curBox: MorphRectBox;
	targetBox: MorphRectBox;
	curRadiusPx: number;
	targetRadiusPx: number;
	pointerEvents: 'auto' | 'none';
	cbOrigin: { x: number; y: number };
	clearClip?: boolean;
}): MorphRectBox {
	const {
		popEl,
		surfaceEl,
		clipEl,
		borderEl,
		curBox,
		targetBox,
		curRadiusPx,
		targetRadiusPx,
		pointerEvents,
		cbOrigin,
		clearClip = false,
	} = opts;
	const geom = computeMorphFrameGeometry(curBox, targetBox, cbOrigin);
	if (!popEl) return geom.contentBox;

	popEl.style.left = '0px';
	popEl.style.top = '0px';
	popEl.style.width = `${targetBox.width.toFixed(2)}px`;
	popEl.style.height = `${targetBox.height.toFixed(2)}px`;
	popEl.style.transform = `translate3d(${geom.translateX.toFixed(2)}px, ${geom.translateY.toFixed(2)}px, 0px)`;
	popEl.style.borderRadius = `${targetRadiusPx.toFixed(2)}px`;
	popEl.style.pointerEvents = pointerEvents;

	const clipCss = clearClip
		? ''
		: `inset(${geom.inT.toFixed(2)}px ${geom.inR.toFixed(2)}px ${geom.inB.toFixed(2)}px ${geom.inL.toFixed(2)}px round ${curRadiusPx.toFixed(2)}px)`;
	if (surfaceEl) {
		surfaceEl.style.clipPath = clipCss;
	}
	if (clipEl) {
		clipEl.style.clipPath = clipCss;
	}
	if (borderEl) {
		borderEl.style.width = `${curBox.width.toFixed(2)}px`;
		borderEl.style.height = `${curBox.height.toFixed(2)}px`;
		borderEl.style.transform = `translate3d(${geom.inL.toFixed(2)}px, ${geom.inT.toFixed(2)}px, 0px)`;
		borderEl.style.borderRadius = `${curRadiusPx.toFixed(2)}px`;
	}

	return geom.contentBox;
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
	curAnchor: MorphRectBox;
	innerEl: HTMLElement;
	curBase: MorphRectBox;
	safe: SafeContentBounds;
	viewportWidth: number;
	padding: number;
	maxWidth: number;
	maxHeight: number;
}): { box: MorphRectBox; maxHeight: number } {
	const { curAnchor, innerEl, curBase, safe, viewportWidth, padding, maxWidth, maxHeight } = opts;
	const effMaxW = Math.max(180, Math.min(maxWidth, viewportWidth - padding * 2));
	innerEl.style.width = 'max-content';
	innerEl.style.maxHeight = '';
	const naturalW = Math.ceil(Math.max(innerEl.offsetWidth, innerEl.scrollWidth)) + 4;
	const naturalH = Math.ceil(innerEl.scrollHeight) + 2;
	const width = Math.min(effMaxW, Math.max(curBase.width, naturalW));
	const left = clamp(curBase.left, padding, Math.max(padding, viewportWidth - width - padding));
	const effBottom = computeEffectiveBottom(safe, left, width);
	const effMaxH = Math.max(44, Math.min(maxHeight, Math.max(96, effBottom - safe.top)));
	const height = Math.min(effMaxH, Math.max(curBase.height, naturalH));
	innerEl.style.width = `${width}px`;
	innerEl.style.maxHeight = `${effMaxH}px`;
	const rawTop = curAnchor.top + height <= effBottom ? curAnchor.top : curAnchor.top + curAnchor.height - height;
	const top = clamp(rawTop, safe.top, Math.max(safe.top, effBottom - height));
	return { box: { left, top, width, height }, maxHeight: effMaxH };
}
