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

// A first touch activates the Vibration API on release. Listen before the
// context menu swallows the pointerup, independently of its click timeout.
export function triggerPakkiHold(event: PointerEvent, trigger?: (kind: PakkiHaptic) => void): (() => void) | null {
	if (event.pointerType !== 'touch' || !trigger || window.document.hidden || typeof navigator.vibrate !== 'function') return null;
	if (navigator.userActivation?.hasBeenActive !== false) {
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
