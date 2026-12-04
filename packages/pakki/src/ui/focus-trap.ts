/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, type RefObject } from 'react';
import { getTopDismissableLayerZIndex } from '@/motion/layers.js';

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), audio[controls], video[controls], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

let lastInputModality: 'keyboard' | 'pointer' = 'pointer';
let modalityBound = false;

function ensureModalityTracking(): void {
	if (modalityBound || typeof window === 'undefined') return;
	modalityBound = true;
	window.addEventListener('keydown', (ev) => {
		if (ev.key === 'Tab' || ev.key === 'Enter' || ev.key === ' ' || ev.key.startsWith('Arrow') || ev.key === 'Escape') {
			lastInputModality = 'keyboard';
		}
	}, true);
	const markPointer = () => {
		lastInputModality = 'pointer';
	};
	window.addEventListener('pointerdown', markPointer, true);
	window.addEventListener('touchstart', markPointer, { capture: true, passive: true });
}

export function getLastInputModality(): 'keyboard' | 'pointer' {
	ensureModalityTracking();
	return lastInputModality;
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
	return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
		if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
		if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
		const cs = window.getComputedStyle(el);
		return cs.display !== 'none' && cs.visibility !== 'hidden';
	});
}

export function useDialogFocusTrap(opts: {
	active: boolean;
	containerRef: RefObject<HTMLElement | null>;
	zIndex?: number;
	initialFocusRef?: RefObject<HTMLElement | null>;
	autoFocus?: boolean;
}): void {
	const { active, containerRef, zIndex, initialFocusRef, autoFocus = true } = opts;
	const prevFocusRef = useRef<HTMLElement | null>(null);
	const wasActiveRef = useRef(false);

	ensureModalityTracking();

	if (active && !wasActiveRef.current && typeof window !== 'undefined') {
		const currentActive = window.document.activeElement;
		if (currentActive instanceof HTMLElement && !containerRef.current?.contains(currentActive)) {
			prevFocusRef.current = currentActive;
		}
	}
	wasActiveRef.current = active;

	useEffect(() => {
		if (!active) return;

		if (!prevFocusRef.current) {
			const activeEl = window.document.activeElement;
			if (activeEl instanceof HTMLElement && !containerRef.current?.contains(activeEl)) {
				prevFocusRef.current = activeEl;
			}
		}

		const openedViaKeyboard = lastInputModality === 'keyboard';

		const focusInside = () => {
			const container = containerRef.current;
			if (!container || !autoFocus) return;
			const cur = window.document.activeElement;
			if (cur instanceof HTMLElement && container.contains(cur)) return;
			const preferred = initialFocusRef?.current;
			if (preferred && container.contains(preferred)) {
				preferred.focus();
				return;
			}
			if (openedViaKeyboard) {
				const focusables = getFocusableElements(container);
				(focusables[0] ?? container).focus();
			} else {
				container.focus({ preventScroll: true });
			}
		};

		const focusRaf = window.requestAnimationFrame(focusInside);

		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key !== 'Tab') return;
			if (zIndex != null && zIndex !== getTopDismissableLayerZIndex()) return;
			const container = containerRef.current;
			if (!container) return;
			const focusables = getFocusableElements(container);
			if (focusables.length === 0) {
				ev.preventDefault();
				container.focus();
				return;
			}
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			const cur = window.document.activeElement as HTMLElement | null;
			if (!cur || !container.contains(cur) || cur === container) {
				ev.preventDefault();
				(ev.shiftKey ? last : first).focus();
				return;
			}
			if (ev.shiftKey && cur === first) {
				ev.preventDefault();
				last.focus();
			} else if (!ev.shiftKey && cur === last) {
				ev.preventDefault();
				first.focus();
			}
		};

		window.addEventListener('keydown', onKeyDown, true);
		return () => {
			window.cancelAnimationFrame(focusRaf);
			window.removeEventListener('keydown', onKeyDown, true);
			const prev = prevFocusRef.current;
			prevFocusRef.current = null;
			if (lastInputModality === 'keyboard' && prev && prev.isConnected) {
				prev.focus();
			} else if (window.document.activeElement instanceof HTMLElement && containerRef.current?.contains(window.document.activeElement)) {
				window.document.activeElement.blur();
			}
		};
	}, [active, autoFocus, containerRef, initialFocusRef, zIndex]);
}
