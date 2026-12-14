/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	PAKKI_SPRINGS,
	PAKKI_SWIPE_LOCK_PX,
	acquirePakkiSelectionSuppression,
	clamp,
	clearPakkiWindowSelection,
	easeOutCubic,
	lerp,
	remapProgress,
} from '../core/pakki-motion.js';
import type { PakkiAnchorRect, PakkiSpringConfig } from '../core/pakki-motion.js';

export { acquirePakkiSelectionSuppression, clearPakkiWindowSelection };

export const PAKKI_NOTE_MENU_PRESS_HINT_MS = 110;
export const PAKKI_NOTE_MENU_LONG_PRESS_MS = 380;
export const PAKKI_NOTE_MENU_CANCEL_MOVE_PX = PAKKI_SWIPE_LOCK_PX;
const NOTE_MENU_EDGE_PX = 24;

const DRAWER_OVERLAY_ANCESTOR_SELECTOR = '._modalBg, ._popup, [role="dialog"], [data-pakki-layer-z], [data-pakki-note-action-drawer-root]';
const FLOATING_CARD_CSS_VARS = [
	'--pakki-thread-px',
	'--pakki-thread-edge-px',
	'--pakki-thread-avatar-col',
	'--pakki-thread-avatar-gap',
	'--MI-stickyTop',
	'--MI-stickyBottom',
] as const;

export function resolvePakkiDrawerZIndex(
	originEl: HTMLElement | null | undefined,
	claimLow: () => number,
): number {
	const baseZ = claimLow();
	if (!originEl || typeof window === 'undefined') return baseZ;
	let cur: HTMLElement | null = originEl;
	let maxParentZ = 0;
	while (cur && cur !== window.document.body && cur !== window.document.documentElement) {
		if (cur.matches?.(DRAWER_OVERLAY_ANCESTOR_SELECTOR)) {
			const attrZ = Number.parseInt(cur.dataset?.pakkiLayerZ ?? '', 10);
			const styleZ = Number.parseInt(window.getComputedStyle?.(cur)?.zIndex ?? '', 10);
			const candidate = Number.isFinite(attrZ) ? attrZ : (Number.isFinite(styleZ) ? styleZ : 0);
			if (candidate > maxParentZ) {
				maxParentZ = candidate;
			}
		}
		cur = cur.parentElement;
	}
	return maxParentZ > 0 ? Math.max(baseZ, maxParentZ + 50) : baseZ;
}

export const PAKKI_NOTE_DRAWER_SPRINGS = {
	cardLift: { stiffness: 576, damping: 48, precision: 0.002 },
	drawerOpen: { stiffness: 420, damping: 35, precision: 0.002 },
	drawerClose: { stiffness: 1024, damping: 64, precision: 0.002 },
	drawerPull: PAKKI_SPRINGS.bottomInertia,
} as const satisfies Record<string, PakkiSpringConfig>;

export type PakkiNoteCardCollar = {
	top: number;
	right: number;
	bottom: number;
	left: number;
};

export type PakkiNoteDrawerLayoutInput = {
	originRect: PakkiAnchorRect;
	viewportWidth: number;
	viewportHeight: number;
	viewportTop?: number;
	fillPanel?: boolean;
	measuredDrawerHeight?: number;
	pendingAsyncCount?: number;
	anchorX?: number;
	cardCollar?: PakkiNoteCardCollar;
};

export type PakkiNoteDrawerLayout = {
	originLeft: number;
	originTop: number;
	originWidth: number;
	originHeight: number;
	cardLeft: number;
	cardTargetTop: number;
	cardDeltaX: number;
	cardDeltaY: number;
	cardWidth: number;
	stageWidth: number;
	cardInset: number;
	liftedHeight: number;
	cardDisplayHeight: number;
	cardClipped: boolean;
	collarLeft: number;
	collarTop: number;
	collarRight: number;
	collarBottom: number;
	drawerLeft: number;
	drawerRelLeft: number;
	drawerTop: number;
	drawerWidth: number;
	drawerOriginX: number;
	maxDrawerHeight: number;
	effectiveDrawerHeight: number;
	drawerGap: number;
};

export type PakkiStickySnapshotNode = {
	cloneEl: HTMLElement;
	origOffsetTop: number;
};

export type PakkiStickyCompensation = {
	el: HTMLElement;
	deltaY: number;
};

export type PakkiPreparedCardSnapshot = {
	clone: HTMLElement;
	stickyNodes: PakkiStickySnapshotNode[];
	originWidth: number;
};

export type PakkiNoteDrawerFrameInput = {
	layout: PakkiNoteDrawerLayout;
	cardProgress: number;
	drawerProgress: number;
	originRadius: number;
	liftedRadius: number;
	panelHeight: number;
};

export type PakkiNoteDrawerFrame = {
	stageX: number;
	stageY: number;
	clipTop: number;
	clipRight: number;
	clipBottom: number;
	clipLeft: number;
	clipRadius: number;
	curVisualCardBottomRel: number;
	cardFadeOpacity: number;
	backdropOpacity: number;
	shadowOpacity: number;
	drawerSlideY: number;
	drawerReveal: number;
	drawerSpread: number;
	drawerClipLeft: number;
	drawerClipRight: number;
	drawerStretchPx: number;
	drawerStretchScaleY: number;
	drawerOpacity: number;
	stickyOffsetFactor: number;
};

const INTERACTIVE_SELECTOR = [
	'a[href]',
	'button',
	'summary',
	'input',
	'textarea',
	'select',
	'option',
	'label',
	'video',
	'audio',
	'img',
	'canvas',
	'svg',
	'[role="button"]',
	'[role="link"]',
	'[role="menuitem"]',
	'[role="switch"]',
	'[role="checkbox"]',
	'[role="radio"]',
	'[contenteditable=""]',
	'[contenteditable="true"]',
	'[contenteditable="plaintext-only"]',
	'[data-pakki-interactive="true"]',
	'[data-no-note-menu="true"]',
].join(', ');

function resolveTargetElement(target: EventTarget | null): Element | null {
	if (!target || typeof target !== 'object') return null;
	const maybeNode = target as { nodeType?: number; parentElement?: Element | null };
	if (maybeNode.nodeType === 3) {
		return maybeNode.parentElement ?? null;
	}
	if (maybeNode.nodeType === 1) {
		return target as Element;
	}
	return null;
}

export function isPakkiNoteInteractiveTarget(target: EventTarget | null): boolean {
	const el = resolveTargetElement(target);
	if (!el) return false;
	return el.closest(INTERACTIVE_SELECTOR) != null;
}

export function isPointOnSelectableText(
	target: EventTarget | null,
	clientX: number,
	clientY: number,
	pad = 3,
): boolean {
	const el = resolveTargetElement(target);
	if (!el || typeof el.getBoundingClientRect !== 'function') return false;
	if (!window.document?.createTreeWalker || !window.document?.createRange) return false;

	// Long presses allow some space around text. A preview click must land on a word.
	const spans = pad === 0 ? /\S+/g : /\S[^\n]*?\S|\S/g;
	const excluded = pad === 0 ? '[aria-hidden="true"], [inert], button, [role="button"], svg' : '[aria-hidden="true"]';
	const walker = window.document.createTreeWalker(el, window.NodeFilter.SHOW_TEXT);
	const range = window.document.createRange();
	let current = walker.nextNode();
	while (current) {
		const raw = current.textContent ?? '';
		const parentEl = (current as Text).parentElement;
		if (parentEl && !parentEl.closest(excluded)) {
			let selectable = true;
			try {
				const computed = window.getComputedStyle?.(parentEl) as (CSSStyleDeclaration & { webkitUserSelect?: string }) | undefined;
				const userSelect = (computed?.userSelect || computed?.webkitUserSelect || '').toLowerCase();
				if (userSelect === 'none') {
					selectable = false;
				}
			} catch {
				// Ignore environments without computed styles
			}
			if (selectable) {
				for (const match of raw.matchAll(spans)) {
					const startOffset = match.index ?? 0;
					const endOffset = startOffset + match[0].length;
					try {
						range.setStart(current, startOffset);
						range.setEnd(current, endOffset);
						const rects = range.getClientRects();
						for (let i = 0; i < rects.length; i += 1) {
							const rect = rects[i];
							if (!rect || rect.width <= 0 || rect.height <= 0) continue;
							if (
								clientX >= rect.left - pad
								&& clientX <= rect.right + pad
								&& clientY >= rect.top - pad
								&& clientY <= rect.bottom + pad
							) {
								return true;
							}
						}
					} catch {
						// Ignore transient detached text nodes
					}
				}
			}
		}
		current = walker.nextNode();
	}

	return false;
}

export function measurePakkiNoteCardCollar(originEl: HTMLElement): PakkiNoteCardCollar {
	try {
		const computed = window.getComputedStyle(originEl);
		const padTop = Number.parseFloat(computed.paddingTop) || 0;
		const padRight = Number.parseFloat(computed.paddingRight) || 0;
		const padBottom = Number.parseFloat(computed.paddingBottom) || 0;
		const padLeft = Number.parseFloat(computed.paddingLeft) || 0;
		if (originEl.tagName === 'ARTICLE' || padLeft < 14 || padTop < 14) {
			return {
				top: Math.max(0, Math.round(14 - padTop)),
				right: Math.max(0, Math.round(16 - padRight)),
				bottom: Math.max(0, Math.round(14 - padBottom)),
				left: Math.max(0, Math.round(16 - padLeft)),
			};
		}
	} catch {
		// Ignore environments without computed styles
	}
	return { top: 0, right: 0, bottom: 0, left: 0 };
}

export function measurePakkiNoteCardRadii(originEl: HTMLElement): { originRadius: number; liftedRadius: number } {
	const style = window.getComputedStyle(originEl);
	const originRadius = Number.parseFloat(style.borderTopLeftRadius) || 0;
	const liftedRadius = originRadius >= 12 ? originRadius : Number.parseFloat(style.getPropertyValue('--pakki-radius-lg')) || 20;
	return { originRadius, liftedRadius };
}

export function measurePakkiOriginRadiusPx(originEl: HTMLElement): number {
	return measurePakkiNoteCardRadii(originEl).originRadius;
}

export function canTriggerPakkiNoteLongPress(
	target: EventTarget | null,
	clientX: number,
	clientY: number,
	origin?: HTMLElement,
): boolean {
	const el = resolveTargetElement(target);
	if (!el || window.getSelection?.()?.toString().trim()) return false;
	if (origin && origin.contains(el) && !el.closest('._selectable, [data-no-note-menu="true"], input, textarea, select, label, audio, video, [contenteditable]')) {
		const rect = origin.getBoundingClientRect();
		const edge = Math.min(clientX - rect.left, rect.right - clientX, clientY - rect.top, rect.bottom - clientY);
		if (rect.width > 0 && rect.height > 0 && edge >= 0 && edge <= NOTE_MENU_EDGE_PX) return true;
	}
	return !isPakkiNoteInteractiveTarget(el) && !isPointOnSelectableText(el, clientX, clientY);
}

export function canTriggerPakkiNoteContextMenu(target: EventTarget | null): boolean {
	const selectionText = window.getSelection?.()?.toString() ?? '';
	if (selectionText.length > 0) return false;
	if (isPakkiNoteInteractiveTarget(target)) return false;
	return resolveTargetElement(target) != null;
}

export function makePakkiNotePreviewReadOnly(host: HTMLElement): () => void {
	const controls = 'button, input, textarea, select, summary, iframe, video, audio, [contenteditable]';
	const selector = `a[href], [tabindex], ${controls}`;
	const disable = (element: Element) => {
		// An inert link would omit its label from a text selection spanning the mention.
		if (element.matches('a[href]')) element.removeAttribute('href');
		if (element.hasAttribute('tabindex')) element.removeAttribute('tabindex');
		if (element.matches(controls)) element.setAttribute('inert', '');
	};
	host.querySelectorAll(selector).forEach(disable);
	const observer = new window.MutationObserver(records => {
		for (const record of records) {
			if (record.type === 'attributes' && record.target instanceof Element) disable(record.target);
			for (const node of record.addedNodes) {
				if (!(node instanceof Element)) continue;
				if (node.matches(selector)) disable(node);
				node.querySelectorAll(selector).forEach(disable);
			}
		}
	});
	observer.observe(host, { childList: true, subtree: true, attributeFilter: ['href', 'tabindex'] });
	return () => observer.disconnect();
}

export function computePakkiNoteDrawerLayout({
	originRect,
	viewportWidth,
	viewportHeight,
	viewportTop = 0,
	fillPanel = false,
	measuredDrawerHeight,
	pendingAsyncCount,
	anchorX,
	cardCollar,
}: PakkiNoteDrawerLayoutInput): PakkiNoteDrawerLayout {
	const safeViewportW = Math.max(320, viewportWidth);
	const safeViewportH = Math.max(fillPanel ? 200 : 360, viewportHeight);
	const safePadX = safeViewportW <= 480 ? 10 : 16;
	const safePadTop = safeViewportW <= 480 ? 12 : 16;
	const safePadBottom = safeViewportW <= 480 ? 14 : 18;
	const drawerGap = 0;
	const collar = cardCollar ?? { top: 0, right: 0, bottom: 0, left: 0 };

	const maxDrawerHeight = Math.max(140, Math.min(340, Math.round(safeViewportH * 0.44)));
	const hasPendingAsync = pendingAsyncCount != null && pendingAsyncCount > 0;
	const effectiveDrawerHeight = fillPanel ? maxDrawerHeight : hasPendingAsync
		? Math.min(maxDrawerHeight, Math.max(measuredDrawerHeight ?? 0, 220 + pendingAsyncCount * 44))
		: (measuredDrawerHeight != null && measuredDrawerHeight > 0
			? Math.min(measuredDrawerHeight, maxDrawerHeight)
			: Math.min(260, maxDrawerHeight));

	const originLeft = originRect.left;
	const originTop = originRect.top;
	const originWidth = Math.max(40, originRect.width);
	const originHeight = Math.max(40, originRect.height);

	const maxCardWidth = Math.max(220, safeViewportW - safePadX * 2);
	const cardWidth = Math.min(originWidth + collar.left + collar.right, maxCardWidth);
	const stageWidth = Math.max(cardWidth, originWidth);
	const cardInset = (stageWidth - cardWidth) / 2;
	const cardLeft = clamp(
		originLeft - collar.left,
		safePadX,
		Math.max(safePadX, safeViewportW - cardWidth - safePadX),
	);
	const collarLeft = clamp(originLeft - cardLeft, 0, Math.max(0, cardWidth - originWidth));
	const collarTop = collar.top;
	const collarRight = Math.max(0, cardWidth - originWidth - collarLeft);
	const collarBottom = collar.bottom;

	const liftedHeight = originHeight + collar.top + collar.bottom;
	const maxCardHeight = Math.max(fillPanel ? 24 : 110, safeViewportH - safePadTop - safePadBottom - effectiveDrawerHeight);
	const cardDisplayHeight = Math.min(liftedHeight, maxCardHeight);
	const cardClipped = liftedHeight > maxCardHeight + 1;

	const maxCardTop = Math.max(
		safePadTop,
		safeViewportH - safePadBottom - effectiveDrawerHeight - cardDisplayHeight,
	);
	const cardTargetTop = viewportTop + clamp(originTop - collarTop - viewportTop, safePadTop, maxCardTop);
	const cardDeltaX = cardLeft - cardInset - (originLeft - collarLeft);
	const cardDeltaY = cardTargetTop - (originTop - collarTop);

	const edgeInset = cardWidth >= 280 ? 14 : 0;
	let drawerWidth: number;
	let drawerLeft: number;
	if (safeViewportW <= 520) {
		drawerWidth = Math.max(200, Math.min(cardWidth - edgeInset * 2, safeViewportW - safePadX * 2));
		drawerLeft = clamp(
			cardLeft + (cardWidth - drawerWidth) / 2,
			safePadX,
			Math.max(safePadX, safeViewportW - drawerWidth - safePadX),
		);
	} else {
		drawerWidth = Math.min(
			Math.max(260, Math.round(cardWidth * 0.56)),
			340,
			Math.max(220, cardWidth - edgeInset * 2),
		);
		const minLeft = Math.max(safePadX, cardLeft + edgeInset);
		const maxLeft = Math.min(safeViewportW - drawerWidth - safePadX, cardLeft + cardWidth - drawerWidth - edgeInset);
		const targetCenterX = anchorX != null && Number.isFinite(anchorX)
			? anchorX
			: (cardLeft + cardWidth / 2);
		const rawLeft = targetCenterX - drawerWidth / 2;
		drawerLeft = minLeft <= maxLeft
			? clamp(rawLeft, minLeft, maxLeft)
			: clamp(rawLeft, safePadX, Math.max(safePadX, safeViewportW - drawerWidth - safePadX));
	}
	const drawerRelLeft = drawerLeft - cardLeft + cardInset;
	const drawerOriginX = anchorX != null && Number.isFinite(anchorX)
		? clamp(anchorX - drawerLeft, 28, drawerWidth - 28)
		: drawerWidth / 2;
	const drawerTop = cardTargetTop + cardDisplayHeight;

	return {
		originLeft,
		originTop,
		originWidth,
		originHeight,
		cardLeft,
		cardTargetTop,
		cardDeltaX,
		cardDeltaY,
		cardWidth,
		stageWidth,
		cardInset,
		liftedHeight,
		cardDisplayHeight,
		cardClipped,
		collarLeft,
		collarTop,
		collarRight,
		collarBottom,
		drawerLeft,
		drawerRelLeft,
		drawerTop,
		drawerWidth,
		drawerOriginX,
		maxDrawerHeight,
		effectiveDrawerHeight,
		drawerGap,
	};
}

export function computePakkiNoteDrawerFrame({
	layout,
	cardProgress,
	drawerProgress,
	originRadius,
	liftedRadius,
	panelHeight,
}: PakkiNoteDrawerFrameInput): PakkiNoteDrawerFrame {
	const u = clamp(cardProgress, 0, 1);
	const stageX = layout.originLeft - layout.collarLeft + layout.cardDeltaX * u;
	const stageY = layout.originTop - layout.collarTop + layout.cardDeltaY * u;
	const finalBottomClip = Math.max(0, layout.liftedHeight - layout.cardDisplayHeight);
	const clipTop = lerp(layout.collarTop, 0, u);
	const clipRight = lerp(layout.collarRight, layout.cardInset, u);
	const clipBottom = lerp(layout.collarBottom, finalBottomClip, u);
	const clipLeft = lerp(layout.collarLeft, layout.cardInset, u);
	const clipRadius = lerp(originRadius, liftedRadius, u);
	const curVisualCardBottomRel = layout.liftedHeight - clipBottom;

	const effectiveH = Math.max(48, panelHeight > 0 ? panelHeight : layout.effectiveDrawerHeight);
	const drawerReveal = remapProgress(drawerProgress, 0.04, 1);
	const drawerSpread = lerp(0.28, 1, easeOutCubic(drawerReveal / 0.58));
	const drawerClipLeft = (1 - drawerSpread) * layout.drawerOriginX;
	const drawerClipRight = (1 - drawerSpread) * (layout.drawerWidth - layout.drawerOriginX);
	const drawerSlideY = (drawerReveal - 1) * 7;
	const overshoot = Math.max(0, drawerProgress - 1);
	const drawerStretchPx = Math.min(3, overshoot * effectiveH * 0.55);
	const drawerStretchScaleY = 1 + drawerStretchPx / Math.max(1, effectiveH);
	const drawerOpacity = easeOutCubic(drawerReveal / 0.54);

	return {
		stageX,
		stageY,
		clipTop,
		clipRight,
		clipBottom,
		clipLeft,
		clipRadius,
		curVisualCardBottomRel,
		cardFadeOpacity: layout.cardClipped ? u : 0,
		backdropOpacity: u,
		shadowOpacity: u,
		drawerSlideY,
		drawerReveal,
		drawerSpread,
		drawerClipLeft,
		drawerClipRight,
		drawerStretchPx,
		drawerStretchScaleY,
		drawerOpacity,
		stickyOffsetFactor: 1 - u,
	};
}

export function preparePakkiNoteCardSnapshot(originEl: HTMLElement): PakkiPreparedCardSnapshot {
	const clone = originEl.cloneNode(true) as HTMLElement;
	const originRect = originEl.getBoundingClientRect();
	const stickyNodes: PakkiStickySnapshotNode[] = [];

	clone.removeAttribute('id');
	clone.removeAttribute('tabindex');
	clone.removeAttribute('data-pakki-press-holding');
	clone.setAttribute('aria-hidden', 'true');
	clone.setAttribute('data-pakki-drawer-snapshot-root', 'true');
	if ('inert' in clone) {
		clone.inert = true;
	}

	clone.style.margin = '0';
	clone.style.pointerEvents = 'none';
	clone.style.contentVisibility = 'visible';
	clone.style.containIntrinsicSize = 'auto';
	clone.style.opacity = '1';
	clone.style.visibility = 'visible';
	clone.style.transform = 'none';
	clone.style.transition = 'none';
	clone.style.userSelect = 'none';
	clone.style.webkitUserSelect = 'none';

	const origNodes: Element[] = [originEl, ...Array.from(originEl.querySelectorAll('*'))];
	const cloneNodes: Element[] = [clone, ...Array.from(clone.querySelectorAll('*'))];
	const pairCount = Math.min(origNodes.length, cloneNodes.length);
	for (let i = 0; i < pairCount; i += 1) {
		const origNode = origNodes[i];
		const cloneNode = cloneNodes[i];
		if (!(origNode instanceof HTMLElement) || !(cloneNode instanceof HTMLElement)) continue;
		try {
			const cs = window.getComputedStyle?.(origNode);
			if (cs?.position === 'sticky') {
				const rect = origNode.getBoundingClientRect();
				stickyNodes.push({
					cloneEl: cloneNode,
					origOffsetTop: rect.top - originRect.top,
				});
				cloneNode.style.setProperty('position', 'relative', 'important');
				cloneNode.style.setProperty('top', 'auto', 'important');
				cloneNode.style.setProperty('bottom', 'auto', 'important');
			}
		} catch {
			// Ignore environments without computed styles
		}
	}

	let originWidth = Math.max(0, originRect.width);
	try {
		const computed = window.getComputedStyle(originEl);
		clone.style.boxSizing = originRect.width > 0 ? 'border-box' : (computed.boxSizing || 'border-box');
		if (originRect.width > 0) {
			clone.style.width = `${originRect.width}px`;
		} else {
			originWidth = Number.parseFloat(computed.width) || 0;
		}
		if (computed.paddingTop) clone.style.paddingTop = computed.paddingTop;
		if (computed.paddingRight) clone.style.paddingRight = computed.paddingRight;
		if (computed.paddingBottom) clone.style.paddingBottom = computed.paddingBottom;
		if (computed.paddingLeft) clone.style.paddingLeft = computed.paddingLeft;
		if (computed.fontSize) clone.style.fontSize = computed.fontSize;
		if (computed.fontFamily) clone.style.fontFamily = computed.fontFamily;
		if (computed.color) clone.style.color = computed.color;
		if (computed.backgroundColor && computed.backgroundColor !== 'rgba(0, 0, 0, 0)' && computed.backgroundColor !== 'transparent') {
			clone.style.backgroundColor = computed.backgroundColor;
		}
		for (const varName of ['--pakki-thread-px', '--pakki-thread-edge-px', '--pakki-thread-avatar-col', '--pakki-thread-avatar-gap', '--MI-stickyTop', '--MI-stickyBottom']) {
			const val = computed.getPropertyValue(varName).trim();
			if (val) {
				clone.style.setProperty(varName, val);
			}
		}
	} catch {
		// Ignore environments without computed styles
	}

	const idNodes = clone.querySelectorAll('[id], [tabindex], [data-pakki-press-holding], ._selectable');
	for (let i = 0; i < idNodes.length; i += 1) {
		const node = idNodes[i];
		node.removeAttribute('id');
		node.removeAttribute('tabindex');
		node.removeAttribute('data-pakki-press-holding');
		node.classList?.remove('_selectable');
	}

	const clonedImgs = clone.querySelectorAll('img');
	for (let i = 0; i < clonedImgs.length; i += 1) {
		const img = clonedImgs[i] as HTMLImageElement;
		img.decoding = 'sync';
		img.removeAttribute('loading');
	}

	const origCanvases = originEl.querySelectorAll('canvas');
	const cloneCanvases = clone.querySelectorAll('canvas');
	const canvasCount = Math.min(origCanvases.length, cloneCanvases.length);
	for (let i = 0; i < canvasCount; i += 1) {
		try {
			const ctx = cloneCanvases[i].getContext('2d');
			ctx?.drawImage(origCanvases[i], 0, 0);
		} catch {
			// Tainted canvas or 2D context unavailable
		}
	}

	const mediaEls = clone.querySelectorAll('video, audio');
	for (let i = 0; i < mediaEls.length; i += 1) {
		const media = mediaEls[i] as HTMLMediaElement;
		media.removeAttribute('autoplay');
		media.muted = true;
		try {
			media.pause();
		} catch {
			// Ignore mock media
		}
	}

	return {
		clone,
		stickyNodes,
		originWidth,
	};
}

export function calibratePakkiSnapshotStickyOffsets(
	cloneRoot: HTMLElement,
	stickyNodes: readonly PakkiStickySnapshotNode[],
): PakkiStickyCompensation[] {
	if (stickyNodes.length === 0) return [];
	const compensations: PakkiStickyCompensation[] = [];
	const rootRect = cloneRoot.getBoundingClientRect();
	for (const entry of stickyNodes) {
		const cloneRect = entry.cloneEl.getBoundingClientRect();
		if (cloneRect.width <= 0 && cloneRect.height <= 0) continue;
		const deltaY = entry.origOffsetTop - (cloneRect.top - rootRect.top);
		if (Math.abs(deltaY) > 0.5) {
			compensations.push({ el: entry.cloneEl, deltaY });
		}
	}
	return compensations;
}

export function calibratePakkiLiveFloatingCardStickyOffsets(
	originEl: HTMLElement,
	liveHostEl: HTMLElement,
): PakkiStickyCompensation[] {
	const liveRoot = (
		liveHostEl.querySelector<HTMLElement>('[data-pakki-drawer-live-root="true"]')
		?? (liveHostEl.firstElementChild as HTMLElement | null)
	);
	if (!liveRoot) return [];
	const originRect = originEl.getBoundingClientRect();
	try {
		const computed = window.getComputedStyle?.(originEl);
		if (computed) {
			for (const varName of FLOATING_CARD_CSS_VARS) {
				const val = computed.getPropertyValue(varName).trim();
				if (val) {
					liveHostEl.style.setProperty(varName, val);
				}
			}
		}
	} catch {
		// Ignore environments without computed styles
	}

	const origNodes: Element[] = [originEl, ...Array.from(originEl.querySelectorAll('*'))];
	const liveNodes: Element[] = [liveRoot, ...Array.from(liveRoot.querySelectorAll('*'))];
	const pairCount = Math.min(origNodes.length, liveNodes.length);
	const stickyNodes: PakkiStickySnapshotNode[] = [];
	for (let i = 0; i < pairCount; i += 1) {
		const origNode = origNodes[i];
		const liveNode = liveNodes[i];
		if (!(origNode instanceof HTMLElement) || !(liveNode instanceof HTMLElement)) continue;
		try {
			const cs = window.getComputedStyle?.(origNode);
			if (cs?.position === 'sticky') {
				const rect = origNode.getBoundingClientRect();
				stickyNodes.push({
					cloneEl: liveNode,
					origOffsetTop: rect.top - originRect.top,
				});
				liveNode.style.setProperty('position', 'relative', 'important');
				liveNode.style.setProperty('top', 'auto', 'important');
				liveNode.style.setProperty('bottom', 'auto', 'important');
			}
		} catch {
			// Ignore environments without computed styles
		}
	}
	return calibratePakkiSnapshotStickyOffsets(liveRoot, stickyNodes);
}

export function applyPakkiStickyCompensations(
	compensations: readonly PakkiStickyCompensation[],
	factor: number,
): void {
	for (const item of compensations) {
		if (factor <= 0.001) {
			item.el.style.transform = '';
		} else {
			item.el.style.transform = `translate3d(0, ${(item.deltaY * factor).toFixed(2)}px, 0)`;
		}
	}
}

export type PakkiNoteDrawerDomRefs = {
	backdropEl: HTMLElement | null;
	stageEl: HTMLElement | null;
	cardShadowEl: HTMLElement | null;
	cardClipEl: HTMLElement | null;
	cardFadeEl: HTMLElement | null;
	drawerAnchorEl: HTMLElement | null;
	drawerSlideEl: HTMLElement | null;
	drawerSurfaceEl: HTMLElement | null;
	drawerPanelEl: HTMLElement | null;
	drawerHandleEl: HTMLElement | null;
	stickyCompensations?: readonly PakkiStickyCompensation[];
};

export function applyPakkiNoteDrawerFrameDom(
	refs: PakkiNoteDrawerDomRefs,
	frame: PakkiNoteDrawerFrame,
	drawerRelLeft: number,
): void {
	if (refs.backdropEl) {
		refs.backdropEl.style.opacity = frame.backdropOpacity.toFixed(3);
	}
	if (refs.stageEl) {
		refs.stageEl.style.transform = `translate3d(${frame.stageX.toFixed(2)}px, ${frame.stageY.toFixed(2)}px, 0)`;
	}
	if (refs.cardShadowEl) {
		refs.cardShadowEl.style.opacity = frame.shadowOpacity.toFixed(3);
	}
	if (refs.cardClipEl) {
		refs.cardClipEl.style.clipPath = `inset(${frame.clipTop.toFixed(2)}px ${frame.clipRight.toFixed(2)}px ${frame.clipBottom.toFixed(2)}px ${frame.clipLeft.toFixed(2)}px round calc(${frame.clipRadius.toFixed(2)}px * var(--pakki-clip-radius-ratio, 1)))`;
	}
	if (refs.cardFadeEl) {
		refs.cardFadeEl.style.opacity = frame.cardFadeOpacity.toFixed(3);
	}
	if (refs.drawerAnchorEl) {
		refs.drawerAnchorEl.style.transform = `translate3d(${drawerRelLeft.toFixed(2)}px, ${(frame.curVisualCardBottomRel - 1).toFixed(2)}px, 0)`;
	}
	if (refs.drawerSlideEl) {
		refs.drawerSlideEl.style.transform = `translate3d(0, ${frame.drawerSlideY.toFixed(2)}px, 0)`;
	}
	const opacity = frame.drawerOpacity.toFixed(3);
	if (refs.drawerSurfaceEl) {
		refs.drawerSurfaceEl.style.opacity = opacity;
		refs.drawerSurfaceEl.style.transform = `scale(${frame.drawerSpread.toFixed(4)}, ${(frame.drawerReveal * frame.drawerStretchScaleY).toFixed(4)})`;
	}
	if (refs.drawerPanelEl) {
		const style = refs.drawerPanelEl.style;
		style.opacity = opacity;
		const radius = 'calc(var(--pakki-radius-lg, 20px) * var(--pakki-clip-radius-ratio, 1))';
		style.clipPath = frame.drawerReveal === 1
			? 'none'
			: `inset(0 ${frame.drawerClipRight.toFixed(2)}px ${((1 - frame.drawerReveal) * 100).toFixed(3)}% ${frame.drawerClipLeft.toFixed(2)}px round 0 0 ${radius} ${radius})`;
	}
	if (refs.drawerHandleEl) {
		const handleOffset = frame.drawerStretchPx * 0.85;
		refs.drawerHandleEl.style.transform = handleOffset > 0.05
			? `translate3d(0, ${handleOffset.toFixed(2)}px, 0)`
			: '';
	}
	if (refs.stickyCompensations && refs.stickyCompensations.length > 0) {
		applyPakkiStickyCompensations(refs.stickyCompensations, frame.stickyOffsetFactor);
	}
}

export function clonePakkiNoteCardSnapshot(originEl: HTMLElement): HTMLElement {
	return preparePakkiNoteCardSnapshot(originEl).clone;
}

const SWALLOW_EVENTS = [
	'pointerdown',
	'pointerup',
	'mousedown',
	'mouseup',
	'touchstart',
	'touchend',
	'selectstart',
	'click',
	'contextmenu',
] as const;

export type PakkiClickSwallowerOptions = {
	durationMs?: number;
	releasePointerId?: number;
	ignoreSelector?: string;
	events?: readonly string[];
};

export function installPakkiClickSwallower(
	durationOrOptions: number | PakkiClickSwallowerOptions = 340,
): () => void {
	const optsInput = typeof durationOrOptions === 'number'
		? { durationMs: durationOrOptions }
		: durationOrOptions;
	const durationMs = optsInput.durationMs ?? 340;
	const ignoreSelector = optsInput.ignoreSelector;
	const eventNames = optsInput.events ?? SWALLOW_EVENTS;

	const onSwallow = (ev: Event) => {
		if (ignoreSelector) {
			const targetEl = resolveTargetElement(ev.target);
			if (targetEl && targetEl.closest(ignoreSelector) != null) {
				return;
			}
		}
		ev.preventDefault();
		// A press claimed after touchstart must still let the original gesture settle.
		if (ev.type === 'touchend' && optsInput.releasePointerId != null) return;
		ev.stopPropagation();
		ev.stopImmediatePropagation?.();
	};

	const controller = new AbortController();
	const opts = { capture: true, passive: false, signal: controller.signal };
	let timerId: number | undefined;
	const cleanup = () => {
		controller.abort();
		window.clearTimeout(timerId);
	};
	const startTimer = () => {
		if (timerId == null) timerId = window.setTimeout(cleanup, Math.max(0, durationMs));
	};
	const pointerId = optsInput.releasePointerId;
	if (pointerId == null) {
		startTimer();
	} else {
		// A long hold can outlast the entire click guard. Time it from release.
		window.addEventListener('pointerup', ev => {
			if (ev.pointerId === pointerId) startTimer();
		}, opts);
		window.addEventListener('pointercancel', ev => {
			if (ev.pointerId === pointerId) cleanup();
		}, opts);
		window.addEventListener('pointerdown', cleanup, opts);
		window.addEventListener('blur', cleanup, { signal: controller.signal });
	}
	for (const type of eventNames) window.addEventListener(type, onSwallow, opts);

	return cleanup;
}
