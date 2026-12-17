/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

let confettiInProgress = false;

export function triggerConfetti(options: { duration?: number } = {}): void {
	if (typeof window === 'undefined' || confettiInProgress) return;
	const duration = options.duration ?? 3000;
	confettiInProgress = true;

	void import('canvas-confetti').then(({ default: confetti }) => {
		const end = Date.now() + duration;
		const frame = () => {
			void confetti({
				particleCount: 2,
				angle: 60,
				spread: 55,
				origin: { x: 0 },
			});
			void confetti({
				particleCount: 2,
				angle: 120,
				spread: 55,
				origin: { x: 1 },
			});
			if (Date.now() < end) {
				window.requestAnimationFrame(frame);
			} else {
				confettiInProgress = false;
			}
		};
		window.requestAnimationFrame(frame);
	}).catch((err: unknown) => {
		confettiInProgress = false;
		console.warn('[pakki] Failed to load confetti module:', err);
	});
}
