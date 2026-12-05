/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiAnchorRect, PakkiSpringConfig } from '../core/pakki-motion.js';
import { clamp } from '../core/pakki-motion.js';

export const PAKKI_NOTE_MENU_PRESS_HINT_MS = 110;
export const PAKKI_NOTE_MENU_LONG_PRESS_MS = 380;
export const PAKKI_NOTE_MENU_CANCEL_MOVE_PX = 8;

export const PAKKI_NOTE_DRAWER_SPRINGS = {
	cardLift: { stiffness: 420, damping: 32, mass: 0.92, precision: 0.001 },
	drawerPull: { stiffness: 360, damping: 28, mass: 0.95, precision: 0.001 },
} as const satisfies Record<string, PakkiSpringConfig>;

export type PakkiNoteDrawerLayoutInput = {
	originRect: PakkiAnchorRect;
	viewportWidth: number;
	viewportHeight: number;
	measuredDrawerHeight?: number;
};

export type PakkiNoteDrawerLayout = {
	cardLeft: number;
	originTop: number;
	cardTargetTop: number;
	cardDeltaY: number;
	cardWidth: number;
	originHeight: number;
	cardDisplayHeight: number;
	cardClipped: boolean;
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
	pad = 4,
): boolean {
	const el = resolveTargetElement(target);
	if (!el || typeof el.getBoundingClientRect !== 'function') return false;
	if (!window.document?.createTreeWalker || !window.document?.createRange) return false;

	const walker = window.document.createTreeWalker(el, window.NodeFilter.SHOW_TEXT);
	let current = walker.nextNode();
	while (current) {
		const raw = current.textContent ?? '';
		const firstNonWs = raw.search(/\S/);
		if (firstNonWs !== -1) {
			const parentEl = (current as Text).parentElement;
			if (parentEl && !parentEl.closest('[aria-hidden="true"]')) {
				const lastNonWs = raw.search(/\S\s*$/);
				const endOffset = lastNonWs === -1 ? raw.length : lastNonWs + 1;
				const range = window.document.createRange();
				try {
					range.setStart(current, firstNonWs);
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
		current = walker.nextNode();
	}

	return false;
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
}: PakkiNoteDrawerLayoutInput): PakkiNoteDrawerLayout {
	const safeViewportW = Math.max(320, viewportWidth);
	const safeViewportH = Math.max(360, viewportHeight);
	const safePadX = safeViewportW <= 480 ? 10 : 16;
	const safePadTop = safeViewportW <= 480 ? 12 : 16;
	const safePadBottom = safeViewportW <= 480 ? 14 : 18;
	const drawerGap = 8;

	const maxDrawerHeight = Math.max(140, Math.min(340, Math.round(safeViewportH * 0.44)));
	const effectiveDrawerHeight = measuredDrawerHeight != null && measuredDrawerHeight > 0
		? Math.min(measuredDrawerHeight, maxDrawerHeight)
		: Math.min(260, maxDrawerHeight);

	const cardWidth = Math.max(220, Math.min(originRect.width, safeViewportW - safePadX * 2));
	const cardLeft = clamp(originRect.left, safePadX, Math.max(safePadX, safeViewportW - cardWidth - safePadX));

	const maxCardHeight = Math.max(110, safeViewportH - safePadTop - safePadBottom - drawerGap - effectiveDrawerHeight);
	const cardDisplayHeight = Math.min(Math.max(40, originRect.height), maxCardHeight);
	const cardClipped = originRect.height > maxCardHeight + 1;

	const liftOffset = Math.min(18, Math.max(8, Math.round(safeViewportH * 0.018)));
	const maxCardTop = Math.max(
		safePadTop,
		safeViewportH - safePadBottom - effectiveDrawerHeight - drawerGap - cardDisplayHeight,
	);
	const cardTargetTop = clamp(originRect.top - liftOffset, safePadTop, maxCardTop);
	const cardDeltaY = cardTargetTop - originRect.top;

	const drawerWidth = safeViewportW <= 520
		? Math.max(220, cardWidth - 12)
		: Math.min(Math.max(280, cardWidth - 16), 440);
	const drawerLeft = clamp(
		cardLeft + (cardWidth - drawerWidth) / 2,
		safePadX,
		Math.max(safePadX, safeViewportW - drawerWidth - safePadX),
	);
	const drawerTop = cardTargetTop + cardDisplayHeight + drawerGap;

	return {
		cardLeft,
		originTop: originRect.top,
		cardTargetTop,
		cardDeltaY,
		cardWidth,
		originHeight: Math.max(40, originRect.height),
		cardDisplayHeight,
		cardClipped,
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

	try {
		const computed = window.getComputedStyle(originEl);
		if (computed.fontSize) clone.style.fontSize = computed.fontSize;
		if (computed.fontFamily) clone.style.fontFamily = computed.fontFamily;
		if (computed.color) clone.style.color = computed.color;
		if (computed.backgroundColor && computed.backgroundColor !== 'rgba(0, 0, 0, 0)' && computed.backgroundColor !== 'transparent') {
			clone.style.backgroundColor = computed.backgroundColor;
		}
		if (originEl.tagName === 'ARTICLE' && Number.parseFloat(computed.paddingLeft) < 12) {
			clone.style.boxSizing = 'border-box';
			clone.style.width = '100%';
			clone.style.padding = '18px 22px 19px 20px';
		}
	} catch {
		// Ignore environments without computed styles
	}

	const idNodes = clone.querySelectorAll('[id], [tabindex], [data-pakki-press-holding]');
	for (let i = 0; i < idNodes.length; i += 1) {
		const node = idNodes[i];
		node.removeAttribute('id');
		node.removeAttribute('tabindex');
		node.removeAttribute('data-pakki-press-holding');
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
