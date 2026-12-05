/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiAnchorRect, PakkiSpringConfig } from '../core/pakki-motion.js';
import { acquirePakkiSelectionSuppression, clamp, clearPakkiWindowSelection } from '../core/pakki-motion.js';

export { acquirePakkiSelectionSuppression, clearPakkiWindowSelection };

export const PAKKI_NOTE_MENU_PRESS_HINT_MS = 110;
export const PAKKI_NOTE_MENU_LONG_PRESS_MS = 380;
export const PAKKI_NOTE_MENU_CANCEL_MOVE_PX = 8;

export const PAKKI_NOTE_DRAWER_SPRINGS = {
	cardLift: { stiffness: 420, damping: 32, mass: 0.92, precision: 0.001 },
	drawerPull: { stiffness: 360, damping: 28, mass: 0.95, precision: 0.001 },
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
	measuredDrawerHeight?: number;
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
	cardDisplayHeight: number;
	cardClipped: boolean;
	collarLeft: number;
	collarTop: number;
	drawerLeft: number;
	drawerTop: number;
	drawerWidth: number;
	maxDrawerHeight: number;
	effectiveDrawerHeight: number;
	drawerGap: number;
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

	const walker = window.document.createTreeWalker(el, window.NodeFilter.SHOW_TEXT);
	let current = walker.nextNode();
	while (current) {
		const raw = current.textContent ?? '';
		const parentEl = (current as Text).parentElement;
		if (parentEl && !parentEl.closest('[aria-hidden="true"]')) {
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
				const lineMatches = raw.matchAll(/\S[^\n]*?\S|\S/g);
				for (const match of lineMatches) {
					const startOffset = match.index ?? 0;
					const endOffset = startOffset + match[0].length;
					const range = window.document.createRange();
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

export function measurePakkiOriginRadiusPx(originEl: HTMLElement): number {
	try {
		const radius = Number.parseFloat(window.getComputedStyle(originEl).borderTopLeftRadius);
		if (Number.isFinite(radius) && radius >= 0) {
			return radius;
		}
	} catch {
		// Ignore environments without computed styles
	}
	return 18;
}

export function canTriggerPakkiNoteLongPress(
	target: EventTarget | null,
	clientX: number,
	clientY: number,
): boolean {
	const selectionText = window.getSelection?.()?.toString().trim() ?? '';
	if (selectionText.length > 0) return false;
	if (isPakkiNoteInteractiveTarget(target)) return false;
	if (isPointOnSelectableText(target, clientX, clientY)) return false;
	return resolveTargetElement(target) != null;
}

export function canTriggerPakkiNoteContextMenu(target: EventTarget | null): boolean {
	const selectionText = window.getSelection?.()?.toString() ?? '';
	if (selectionText.length > 0) return false;
	if (isPakkiNoteInteractiveTarget(target)) return false;
	return resolveTargetElement(target) != null;
}

export function computePakkiNoteDrawerLayout({
	originRect,
	viewportWidth,
	viewportHeight,
	measuredDrawerHeight,
	anchorX,
	cardCollar,
}: PakkiNoteDrawerLayoutInput): PakkiNoteDrawerLayout {
	const safeViewportW = Math.max(320, viewportWidth);
	const safeViewportH = Math.max(360, viewportHeight);
	const safePadX = safeViewportW <= 480 ? 10 : 16;
	const safePadTop = safeViewportW <= 480 ? 12 : 16;
	const safePadBottom = safeViewportW <= 480 ? 14 : 18;
	const drawerGap = 0;
	const collar = cardCollar ?? { top: 0, right: 0, bottom: 0, left: 0 };

	const maxDrawerHeight = Math.max(140, Math.min(340, Math.round(safeViewportH * 0.44)));
	const effectiveDrawerHeight = measuredDrawerHeight != null && measuredDrawerHeight > 0
		? Math.min(measuredDrawerHeight, maxDrawerHeight)
		: Math.min(260, maxDrawerHeight);

	const originLeft = originRect.left;
	const originTop = originRect.top;
	const originWidth = Math.max(40, originRect.width);
	const originHeight = Math.max(40, originRect.height);

	const maxCardWidth = Math.max(220, safeViewportW - safePadX * 2);
	const cardWidth = Math.min(originWidth + collar.left + collar.right, maxCardWidth);
	const cardLeft = clamp(
		originLeft - collar.left,
		safePadX,
		Math.max(safePadX, safeViewportW - cardWidth - safePadX),
	);
	const collarLeft = Math.min(collar.left, Math.max(0, cardWidth - originWidth));
	const collarTop = collar.top;

	const liftedHeight = originHeight + collar.top + collar.bottom;
	const maxCardHeight = Math.max(110, safeViewportH - safePadTop - safePadBottom - effectiveDrawerHeight);
	const cardDisplayHeight = Math.min(liftedHeight, maxCardHeight);
	const cardClipped = liftedHeight > maxCardHeight + 1;

	const liftOffset = Math.min(18, Math.max(8, Math.round(safeViewportH * 0.018)));
	const maxCardTop = Math.max(
		safePadTop,
		safeViewportH - safePadBottom - effectiveDrawerHeight - cardDisplayHeight,
	);
	const cardTargetTop = clamp(originTop - collar.top - liftOffset, safePadTop, maxCardTop);
	const cardDeltaX = cardLeft - originLeft;
	const cardDeltaY = cardTargetTop - originTop;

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
		cardDisplayHeight,
		cardClipped,
		collarLeft,
		collarTop,
		drawerLeft,
		drawerTop,
		drawerWidth,
		maxDrawerHeight,
		effectiveDrawerHeight,
		drawerGap,
	};
}

export function clonePakkiNoteCardSnapshot(originEl: HTMLElement): HTMLElement {
	const clone = originEl.cloneNode(true) as HTMLElement;
	clone.removeAttribute('id');
	clone.removeAttribute('tabindex');
	clone.removeAttribute('data-pakki-press-holding');
	clone.setAttribute('aria-hidden', 'true');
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

	try {
		const originRect = originEl.getBoundingClientRect();
		const computed = window.getComputedStyle(originEl);
		clone.style.boxSizing = originRect.width > 0 ? 'border-box' : (computed.boxSizing || 'border-box');
		if (originRect.width > 0) {
			clone.style.width = `${originRect.width}px`;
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
		for (const varName of ['--pakki-thread-px', '--pakki-thread-edge-px', '--pakki-thread-avatar-col', '--pakki-thread-avatar-gap']) {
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

	return clone;
}

export function triggerPakkiLightHaptic(durationMs = 10): void {
	try {
		const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
		if (typeof window.navigator?.vibrate === 'function' && (coarse || 'ontouchstart' in window)) {
			window.navigator.vibrate(durationMs);
			return;
		}
		if (!coarse || !window.document?.head || !window.document?.createElement) return;
		const label = window.document.createElement('label');
		label.ariaHidden = 'true';
		label.style.position = 'fixed';
		label.style.opacity = '0';
		label.style.pointerEvents = 'none';
		label.style.width = '0';
		label.style.height = '0';
		const input = window.document.createElement('input');
		input.type = 'checkbox';
		input.setAttribute('switch', '');
		label.appendChild(input);
		window.document.head.appendChild(label);
		label.click();
		window.document.head.removeChild(label);
	} catch {
		// Ignore haptic failures on restricted runtimes
	}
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

	let cleaned = false;
	const onSwallow = (ev: Event) => {
		if (ignoreSelector) {
			const targetEl = resolveTargetElement(ev.target);
			if (targetEl && targetEl.closest(ignoreSelector) != null) {
				return;
			}
		}
		ev.preventDefault();
		ev.stopPropagation();
		ev.stopImmediatePropagation?.();
	};

	const opts: AddEventListenerOptions = { capture: true, passive: false };
	for (const type of eventNames) {
		window.addEventListener(type, onSwallow, opts);
	}

	const timerId = window.setTimeout(() => {
		cleanup();
	}, Math.max(0, durationMs));

	const cleanup = () => {
		if (cleaned) return;
		cleaned = true;
		window.clearTimeout(timerId);
		for (const type of eventNames) {
			window.removeEventListener(type, onSwallow, true);
		}
	};

	return cleanup;
}
