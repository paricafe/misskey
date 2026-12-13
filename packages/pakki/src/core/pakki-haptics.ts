/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { haptic as iosHaptic, supportsHaptics } from 'ios-haptics';

const pulses = { hold: 14, step: 6, confirm: 10 };
export type PakkiHaptic = keyof typeof pulses;
let lastPulse = -Infinity;

export function isPakkiTouchClick(event: MouseEvent): boolean {
	if ('pointerType' in event && event.pointerType) return event.pointerType === 'touch';
	// Older touch browsers dispatch a MouseEvent for taps. Exclude keyboard and mixed-pointer devices.
	return event.detail > 0 && !!window.matchMedia?.('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches;
}

export function supportsPakkiSwitchHaptics(): boolean {
	return typeof window !== 'undefined'
		&& typeof window.navigator.vibrate !== 'function'
		&& 'switch' in window.HTMLInputElement.prototype
		&& window.matchMedia('(pointer: coarse)').matches;
}

// A lifted note becomes inert. Capture only an already-confirmed hold outside
// that subtree and let the browser activate the switch with the release click.
function armHoldSwitch({ pointerId }: PointerEvent): (() => void) | null {
	const input = window.document.createElement('input');
	if (!input.setPointerCapture) return null;
	input.type = 'checkbox';
	input.setAttribute('switch', '');
	input.tabIndex = -1;
	input.setAttribute('aria-hidden', 'true');
	input.style.cssText = 'position:fixed;z-index:2147483647;opacity:0;pointer-events:none;width:32px;height:32px;margin:0;transform:translate(-50%,-50%)';
	window.document.body.append(input);
	try {
		input.setPointerCapture(pointerId);
	} catch (error) {
		input.remove();
		if (!(error instanceof DOMException && error.name === 'NotFoundError')) console.warn('[Pakki] Cannot capture hold', error);
		return null;
	}

	const controller = new AbortController();
	const options = { capture: true, signal: controller.signal };
	let released = false;
	let frame = 0;
	let timeout = 0;
	const stop = () => {
		controller.abort();
		window.cancelAnimationFrame(frame);
		window.clearTimeout(timeout);
		input.remove();
	};
	const end = (ev: PointerEvent) => {
		if (ev.pointerId !== pointerId) return;
		if (ev.type === 'pointercancel') return stop();
		released = true;
		// Touch browsers can hit-test the compatibility click again after capture ends.
		input.style.left = ev.clientX + 'px';
		input.style.top = ev.clientY + 'px';
		input.style.pointerEvents = 'auto';
		frame = window.requestAnimationFrame(() => { input.style.pointerEvents = 'none'; });
		timeout = window.setTimeout(stop, 400);
		ev.stopImmediatePropagation();
	};
	const isolateRelease = (ev: Event) => {
		if (!released && ev.type !== 'touchend') return;
		// Keep the note's residual click blocker from cancelling native activation.
		if (ev.type === 'click' && ev.target !== input) {
			if (ev instanceof MouseEvent && ev.detail === 0) return;
			ev.preventDefault();
		}
		ev.stopImmediatePropagation();
	};
	window.addEventListener('pointerup', end, options);
	window.addEventListener('pointercancel', end, options);
	window.addEventListener('pointerdown', stop, options);
	window.addEventListener('blur', stop, { signal: controller.signal });
	window.addEventListener('touchend', isolateRelease, options);
	window.addEventListener('mouseup', isolateRelease, options);
	window.addEventListener('click', isolateRelease, options);
	input.addEventListener('mousedown', ev => ev.preventDefault());
	input.addEventListener('change', stop, { once: true });
	return stop;
}

// A first touch activates the Vibration API on release. Listen before the
// context menu swallows the pointerup, independently of its click timeout.
export function triggerPakkiHold(event: PointerEvent, trigger?: (kind: PakkiHaptic) => void, enabled = true): (() => void) | null {
	if (event.pointerType !== 'touch' || !trigger || !enabled || window.document.hidden) return null;
	if (supportsPakkiSwitchHaptics()) return armHoldSwitch(event);
	if (typeof navigator.vibrate !== 'function' || navigator.userActivation?.hasBeenActive !== false) {
		trigger('hold');
		return null;
	}
	const { pointerId } = event;
	const controller = new AbortController();
	const stop = () => controller.abort();
	const options = { capture: true, signal: controller.signal };
	const end = (ev: PointerEvent) => {
		if (ev.pointerId !== pointerId) return;
		stop();
		if (ev.type === 'pointerup') trigger('hold');
	};
	window.addEventListener('pointerup', end, options);
	window.addEventListener('pointercancel', end, options);
	window.addEventListener('pointerdown', stop, options);
	window.addEventListener('blur', stop, { signal: controller.signal });
	return stop;
}

export function playPakkiHaptic(kind: PakkiHaptic, enabled: boolean): void {
	if (!enabled || typeof window === 'undefined' || window.document.hidden) return;
	const now = performance.now();
	if (now - lastPulse < 90) return;
	try {
		if (typeof window.navigator.vibrate === 'function') {
			if (!window.navigator.vibrate(pulses[kind])) return;
		} else if (supportsHaptics) {
			iosHaptic();
		} else {
			return;
		}
		lastPulse = now;
	} catch (error) {
		console.warn('[Pakki] Haptic feedback unavailable', error);
	}
}
