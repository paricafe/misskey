/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { haptic as iosHaptic, supportsHaptics } from 'ios-haptics';

const pulses = { hold: 14, step: 6, confirm: 10 };
export type PakkiHaptic = keyof typeof pulses;
let lastPulse = -Infinity;

export function isPakkiTouchClick(event: MouseEvent): boolean {
	if ('pointerType' in event) return event.pointerType === 'touch';
	// Older touch browsers dispatch a MouseEvent for taps. Exclude keyboard and mixed-pointer devices.
	return event.detail > 0 && !!window.matchMedia?.('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches;
}

export function playPakkiHaptic(kind: PakkiHaptic, enabled: boolean): void {
	if (!enabled || typeof window === 'undefined' || window.document.hidden) return;
	const now = performance.now();
	if (now - lastPulse < 90) return;
	lastPulse = now;
	try {
		if (typeof window.navigator.vibrate === 'function') {
			window.navigator.vibrate(pulses[kind]);
		} else if (supportsHaptics) {
			iosHaptic();
		}
	} catch (error) {
		console.warn('[Pakki] Haptic feedback unavailable', error);
	}
}
