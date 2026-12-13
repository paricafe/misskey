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

export function isPakkiHoldControl(target: EventTarget | null): target is HTMLInputElement {
	return target instanceof HTMLInputElement && target.hasAttribute('data-pakki-hold-control');
}

// iOS routes touchend to the original touch target. Enable the switch only
// after the hold succeeds, so taps and cancelled scrolls never toggle it.
function armHoldSwitch({ target, pointerId }: PointerEvent): (() => void) | null {
	if (!isPakkiHoldControl(target) || !target.isConnected) return null;
	const controller = new AbortController();
	const options = { capture: true, signal: controller.signal };
	let timer = 0;
	const disarm = () => {
		target.removeAttribute('switch');
		target.checked = false;
	};
	const stop = () => {
		controller.abort();
		window.clearTimeout(timer);
		disarm();
	};
	const release = (ev: Event) => {
		if (ev instanceof PointerEvent ? ev.pointerId !== pointerId : ev.target !== target) return;
		// Keep the menu's residual click blocker from cancelling the switch.
		ev.stopImmediatePropagation();
		if (!timer) timer = window.setTimeout(stop, 400);
	};
	const isolateClick = (ev: MouseEvent) => {
		if (!timer) return;
		if (ev.type !== 'click' || ev.target !== target) {
			if (ev.detail === 0) return;
			ev.preventDefault();
		}
		ev.stopImmediatePropagation();
	};
	target.setAttribute('switch', '');
	window.addEventListener('pointerup', release, options);
	window.addEventListener('pointercancel', ev => {
		if (ev.pointerId === pointerId) stop();
	}, options);
	window.addEventListener('pointerdown', stop, options);
	window.addEventListener('blur', stop, { signal: controller.signal });
	// WebKit handles touchcancel through the same switch path as touchend.
	window.addEventListener('touchcancel', stop, options);
	window.addEventListener('touchend', release, options);
	window.addEventListener('mousedown', isolateClick, options);
	window.addEventListener('click', isolateClick, options);
	target.addEventListener('change', disarm, { signal: controller.signal });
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
