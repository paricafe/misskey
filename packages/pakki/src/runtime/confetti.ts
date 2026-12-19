/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { claimPakkiZIndex } from '@/overlays/overlay-stack.js';
import { getPref } from '@/runtime/preferences.js';

let confettiInProgress = false;

function randomInRange(min: number, max: number): number {
	return Math.random() * (max - min) + min;
}

export function triggerConfetti(options: { duration?: number } = {}): void {
	if (typeof window === 'undefined' || confettiInProgress) return;
	if (!getPref('animation')) return;
	if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
		return;
	}

	const duration = options.duration ?? 4000;
	confettiInProgress = true;

	void import('canvas-confetti').then(({ default: confetti }) => {
		const animationEnd = Date.now() + duration;
		const defaults = {
			startVelocity: 30,
			spread: 360,
			ticks: 60,
			zIndex: claimPakkiZIndex('high'),
		};

		const interval = window.setInterval(() => {
			const timeLeft = animationEnd - Date.now();
			if (timeLeft <= 0) {
				window.clearInterval(interval);
				confettiInProgress = false;
				return;
			}

			const particleCount = 50 * (timeLeft / duration);
			void confetti({
				...defaults,
				particleCount,
				origin: { x: randomInRange(0.1, 0.3), y: Math.random() - 0.2 },
			});
			void confetti({
				...defaults,
				particleCount,
				origin: { x: randomInRange(0.7, 0.9), y: Math.random() - 0.2 },
			});
		}, 250);
	}).catch((err: unknown) => {
		confettiInProgress = false;
		console.warn('[pakki] Failed to load confetti module:', err);
	});
}
