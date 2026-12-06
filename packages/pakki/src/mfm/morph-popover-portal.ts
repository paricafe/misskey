/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PAKKI_LAYER_BANDS } from '../core/pakki-layers.js';
import { clamp, lerp } from '../core/pakki-motion.js';
import type { PakkiAnchorRect } from '../core/pakki-motion.js';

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

export type PopoverSafeArea = {
	top: number;
	bottom: number;
	left: number;
	right: number;
	isInsideModal: boolean;
	fabRect: { left: number; top: number; right: number; bottom: number } | null;
};

export type MorphPortalHostResolution = {
	host: HTMLElement | null;
	containingBlock: HTMLElement | null;
	zIndex: number;
	inPakkiShell: boolean;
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

const MODAL_OR_OVERLAY_SELECTOR = '._modalBg, ._popup, [role="dialog"], [data-pakki-layer-z], [data-pakki-note-action-drawer-root]';
const CONTAIN_LAYOUT_PAINT_RE = /\b(layout|paint|strict|content)\b/;
const WILL_CHANGE_CB_RE = /\b(transform|perspective|filter)\b/;

function resolveAncestorOverlayZIndex(startEl: HTMLElement | null): number | null {
	if (typeof window === 'undefined') return null;
	let cur: HTMLElement | null = startEl;
	let maxZ: number | null = null;
	while (cur && cur !== window.document.body && cur !== window.document.documentElement) {
		if (cur.matches?.(MODAL_OR_OVERLAY_SELECTOR)) {
			const attrZ = Number.parseInt(cur.dataset?.pakkiLayerZ ?? '', 10);
			const styleZ = Number.parseInt(window.getComputedStyle?.(cur)?.zIndex ?? '', 10);
			const candidate = Number.isFinite(attrZ) ? attrZ : (Number.isFinite(styleZ) ? styleZ : null);
			if (candidate != null && (maxZ == null || candidate > maxZ)) {
				maxZ = candidate;
			}
		}
		cur = cur.parentElement;
	}
	return maxZ;
}

function isVisibleElement(el: Element): el is HTMLElement {
	if (!el.isConnected) return false;
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

export function resolveFixedContainingBlock(host: HTMLElement | null): HTMLElement | null {
	if (!host || typeof window === 'undefined') return null;
	let el: HTMLElement | null = host;
	while (el && el !== window.document.body && el !== window.document.documentElement) {
		const cs = window.getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
		const hasTransform = Boolean(cs.transform && cs.transform !== 'none');
		const hasPerspective = Boolean(cs.perspective && cs.perspective !== 'none');
		const hasFilter = Boolean(cs.filter && cs.filter !== 'none');
		const hasBackdrop = Boolean(
			(cs.backdropFilter && cs.backdropFilter !== 'none')
			|| (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none'),
		);
		const hasContain = CONTAIN_LAYOUT_PAINT_RE.test(cs.contain ?? '');
		const hasWillChange = WILL_CHANGE_CB_RE.test(cs.willChange ?? '');
		if (hasTransform || hasPerspective || hasFilter || hasBackdrop || hasContain || hasWillChange) {
			return el;
		}
		el = el.parentElement;
	}
	return null;
}

export function readFixedContainingBlockOrigin(cbEl: HTMLElement | null): { x: number; y: number } {
	if (!cbEl) return { x: 0, y: 0 };
	const rect = cbEl.getBoundingClientRect();
	return {
		x: rect.left + (cbEl.clientLeft || 0),
		y: rect.top + (cbEl.clientTop || 0),
	};
}

export function resolveMorphPortalHost(
	anchorEl: HTMLElement | null,
	fallbackZ: () => number,
): MorphPortalHostResolution {
	if (typeof window === 'undefined' || !window.document?.body) {
		return {
			host: null,
			containingBlock: null,
			zIndex: PAKKI_LAYER_BANDS.modalMiddle,
			inPakkiShell: false,
		};
	}

	const stage = anchorEl?.closest?.('[data-pakki-stage="true"]') as HTMLElement | null;
	const modalAncestor = anchorEl?.closest?.(MODAL_OR_OVERLAY_SELECTOR) as HTMLElement | null;
	const isInModal = Boolean(modalAncestor);
	const isPakki = window.document.body.dataset.ui === 'pakki' || Boolean(stage);

	if (isInModal || !isPakki) {
		const overlayZ = isInModal ? resolveAncestorOverlayZIndex(anchorEl) : null;
		const fallback = fallbackZ();
		return {
			host: window.document.body,
			containingBlock: null,
			zIndex: overlayZ != null ? Math.max(fallback, overlayZ + 10) : fallback,
			inPakkiShell: false,
		};
	}

	const pageScrollable = anchorEl?.closest?.('[data-pakki-react-route] ._pageScrollable') as HTMLElement | null;
	if (pageScrollable) {
		return {
			host: pageScrollable,
			containingBlock: resolveFixedContainingBlock(pageScrollable),
			zIndex: PAKKI_LAYER_BANDS.content,
			inPakkiShell: true,
		};
	}

	if (stage) {
		return {
			host: stage,
			containingBlock: stage,
			zIndex: PAKKI_LAYER_BANDS.inPagePopover,
			inPakkiShell: true,
		};
	}

	return {
		host: window.document.body,
		containingBlock: null,
		zIndex: fallbackZ(),
		inPakkiShell: false,
	};
}

export function measurePopoverSafeArea(anchorEl: HTMLElement | null, padding = 8): PopoverSafeArea {
	const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
	const vh = typeof window !== 'undefined' ? window.innerHeight : 860;
	const isInsideModal = Boolean(anchorEl?.closest?.(MODAL_OR_OVERLAY_SELECTOR));
	const stage = anchorEl?.closest?.('[data-pakki-stage="true"]');
	const isPakki = typeof window !== 'undefined' && (window.document.body?.dataset.ui === 'pakki' || Boolean(stage));

	if (typeof window === 'undefined' || isInsideModal || !isPakki) {
		return {
			top: padding,
			bottom: vh - padding,
			left: padding,
			right: vw - padding,
			isInsideModal,
			fabRect: null,
		};
	}

	let safeTop = padding;
	let safeBottom = vh - padding;

	const topSelectors = '[data-pakki-topbar="true"], [data-pakki-sticky-header="true"], [data-pakki-react-route] ._pageScrollable > div > [data-sticky-container-header]';
	for (const el of window.document.querySelectorAll(topSelectors)) {
		if (!isVisibleElement(el)) continue;
		const r = el.getBoundingClientRect();
		if (r.top < vh * 0.45 && r.bottom > safeTop && r.bottom < vh * 0.6) {
			safeTop = Math.max(safeTop, Math.ceil(r.bottom) + 8);
		}
	}

	const bottomSelectors = '[data-pakki-mobile-dock="true"], [data-pakki-sticky-footer="true"], [data-pakki-react-route] ._pageScrollable > div > [data-sticky-container-footer]';
	for (const el of window.document.querySelectorAll(bottomSelectors)) {
		if (!isVisibleElement(el)) continue;
		const r = el.getBoundingClientRect();
		if (r.top > vh * 0.45 && r.top < safeBottom) {
			safeBottom = Math.min(safeBottom, Math.floor(r.top) - 10);
		}
	}

	let fabRect: PopoverSafeArea['fabRect'] = null;
	for (const el of window.document.querySelectorAll('[data-pakki-mobile-fab="true"]')) {
		if (!isVisibleElement(el)) continue;
		const r = el.getBoundingClientRect();
		fabRect = {
			left: r.left,
			top: r.top,
			right: r.right,
			bottom: r.bottom,
		};
		break;
	}

	if (safeBottom - safeTop < 96) {
		return {
			top: padding,
			bottom: vh - padding,
			left: padding,
			right: vw - padding,
			isInsideModal: false,
			fabRect: null,
		};
	}

	return {
		top: safeTop,
		bottom: safeBottom,
		left: padding,
		right: vw - padding,
		isInsideModal: false,
		fabRect,
	};
}

export function computeEffectiveBottom(safe: PopoverSafeArea, left: number, width: number): number {
	const fab = safe.fabRect;
	if (!fab) return safe.bottom;
	const overlapsX = left < fab.right + 8 && left + width > fab.left - 8;
	if (!overlapsX) return safe.bottom;
	const fabBound = Math.floor(fab.top) - 10;
	return fabBound - safe.top >= 96 ? Math.min(safe.bottom, fabBound) : safe.bottom;
}

export function computeMorphTargetBox(opts: {
	startRect: PakkiAnchorRect;
	innerEl: HTMLElement | null;
	safe: PopoverSafeArea;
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

export function computeLiveTargetBox(opts: {
	anchor: PakkiAnchorRect;
	offset: { x: number; y: number };
	base: MorphRectBox;
	safe: PopoverSafeArea;
	viewportWidth: number;
	padding: number;
}): MorphRectBox {
	const { anchor, offset, base, safe, viewportWidth, padding } = opts;
	const left = clamp(anchor.left + offset.x, padding, Math.max(padding, viewportWidth - base.width - padding));
	const effBottom = computeEffectiveBottom(safe, left, base.width);
	const top = clamp(anchor.top + offset.y, safe.top, Math.max(safe.top, effBottom - base.height));
	return { left, top, width: base.width, height: base.height };
}

export function computeResizedMorphBox(opts: {
	curAnchor: MorphRectBox;
	innerEl: HTMLElement;
	curBase: MorphRectBox;
	safe: PopoverSafeArea;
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

export function resetPopoverDom(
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
		popEl.style.opacity = '0';
		popEl.style.pointerEvents = 'none';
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

export function applyPopoverDomBox(opts: {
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
	if (popEl.style.left !== '0px') popEl.style.left = '0px';
	if (popEl.style.top !== '0px') popEl.style.top = '0px';
	const widthPx = `${targetBox.width.toFixed(2)}px`;
	const heightPx = `${targetBox.height.toFixed(2)}px`;
	const targetRadiusStr = `${targetRadiusPx.toFixed(2)}px`;
	if (popEl.style.width !== widthPx) popEl.style.width = widthPx;
	if (popEl.style.height !== heightPx) popEl.style.height = heightPx;
	popEl.style.transform = `translate3d(${geom.translateX.toFixed(2)}px, ${geom.translateY.toFixed(2)}px, 0px)`;
	if (popEl.style.borderRadius !== targetRadiusStr) popEl.style.borderRadius = targetRadiusStr;
	if (popEl.style.pointerEvents !== pointerEvents) popEl.style.pointerEvents = pointerEvents;

	const clipCss = clearClip
		? ''
		: `inset(${geom.inT.toFixed(2)}px ${geom.inR.toFixed(2)}px ${geom.inB.toFixed(2)}px ${geom.inL.toFixed(2)}px round ${curRadiusPx.toFixed(2)}px)`;
	if (surfaceEl && surfaceEl.style.clipPath !== clipCss) {
		surfaceEl.style.clipPath = clipCss;
	}
	if (clipEl && clipEl.style.clipPath !== clipCss) {
		clipEl.style.clipPath = clipCss;
	}
	if (borderEl) {
		const borderWidthPx = `${curBox.width.toFixed(2)}px`;
		const borderHeightPx = `${curBox.height.toFixed(2)}px`;
		const borderRadiusStr = `${curRadiusPx.toFixed(2)}px`;
		if (borderEl.style.width !== borderWidthPx) borderEl.style.width = borderWidthPx;
		if (borderEl.style.height !== borderHeightPx) borderEl.style.height = borderHeightPx;
		borderEl.style.transform = `translate3d(${geom.inL.toFixed(2)}px, ${geom.inT.toFixed(2)}px, 0px)`;
		if (borderEl.style.borderRadius !== borderRadiusStr) borderEl.style.borderRadius = borderRadiusStr;
	}

	return geom.contentBox;
}

export function computeEffectiveTriggerOpacity(
	anchorEl: HTMLElement | null,
	portalHost: HTMLElement | null,
): number {
	if (!anchorEl || typeof window === 'undefined') return 1;
	let opacity = 1;
	let el: HTMLElement | null = anchorEl;
	while (el && el !== portalHost && el !== window.document.documentElement) {
		const raw = window.getComputedStyle(el).opacity;
		const parsed = raw === '' ? 1 : Number.parseFloat(raw);
		if (Number.isFinite(parsed)) {
			opacity *= parsed;
		}
		el = el.parentElement;
	}
	return Math.max(0, Math.min(1, opacity));
}

export function toRelativeSlot(childRect: MorphRectBox, parentRect: MorphRectBox): RelativeSlotRect {
	return {
		x: childRect.left - parentRect.left,
		y: childRect.top - parentRect.top,
		width: Math.max(1, childRect.width),
		height: Math.max(1, childRect.height),
	};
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
