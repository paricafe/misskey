/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { haptic, supportsHaptics } from 'ios-haptics';
import { isSystemPrefersReducedMotion } from '@/core/pakki-locks.js';
import { getPref } from '@/core/preferences.js';
import { pakkiFrameLoop } from '@/motion/frame-loop.js';

export type SpringPresetConfig = {
	stiffness: number;
	damping: number;
	mass?: number;
	precision?: number;
};

export const SPRING_PRESETS = {
	micro: { stiffness: 420, damping: 32, mass: 1, precision: 0.001 },
	pill: { stiffness: 320, damping: 28, mass: 1, precision: 0.001 },
	tabSlide: { stiffness: 260, damping: 28, mass: 1, precision: 0.0015 },
	sheet: { stiffness: 320, damping: 34, mass: 1, precision: 0.002 },
	page: { stiffness: 240, damping: 27, mass: 1, precision: 0.0015 },
	morphOpen: { stiffness: 320, damping: 36, mass: 1, precision: 0.002 },
	morphClose: { stiffness: 360, damping: 38, mass: 1, precision: 0.0025 },
	expand: { stiffness: 235, damping: 27, mass: 1, precision: 0.002 },
	rebound: { stiffness: 280, damping: 26, mass: 1, precision: 0.001 },
} as const satisfies Record<string, SpringPresetConfig>;

const SUBSTEP_SEC = 1 / 240;

export function motionEnabled(): boolean {
	return Boolean(getPref('animation')) && !isSystemPrefersReducedMotion();
}

export function hapticTick(kind: 'tap' | 'confirm' | 'error' = 'tap'): void {
	if (typeof window === 'undefined') return;
	const exp = (getPref('experimental' as never) as { enableHapticFeedback?: boolean } | undefined);
	if (exp?.enableHapticFeedback === false) return;
	if (!supportsHaptics) return;
	try {
		if (kind === 'confirm') haptic.confirm();
		else if (kind === 'error') haptic.error();
		else haptic();
	} catch {
	}
}

export class Spring1D {
	public value: number;
	public velocity: number;
	public target: number;
	private stopLoop: (() => void) | null = null;
	private runGen = 0;

	constructor(initial = 0) {
		this.value = initial;
		this.target = initial;
		this.velocity = 0;
	}

	public setImmediate(value: number): void {
		this.runGen++;
		this.stop();
		this.value = value;
		this.target = value;
		this.velocity = 0;
	}

	public animateTo(opts: {
		to: number;
		velocity?: number;
		config?: SpringPresetConfig;
		immediate?: boolean;
		measure?: () => void;
		onWrite: (value: number, velocity: number) => void;
		onComplete?: () => void;
	}): void {
		this.stop();
		const token = ++this.runGen;
		this.target = opts.to;
		if (opts.velocity != null) {
			this.velocity = opts.velocity;
		}

		const cfg = opts.config ?? SPRING_PRESETS.pill;
		const stiffness = cfg.stiffness;
		const damping = cfg.damping;
		const mass = Math.max(0.01, cfg.mass ?? 1);
		const travelScale = Math.max(1, Math.min(200, Math.abs(this.target - this.value)));
		const precision = Math.max(1e-5, (cfg.precision ?? 0.001) * travelScale);
		const velPrecision = precision * 25;

		if (
			opts.immediate
			|| !motionEnabled()
			|| (Math.abs(this.target - this.value) <= precision && Math.abs(this.velocity) <= velPrecision)
		) {
			this.value = this.target;
			this.velocity = 0;
			opts.measure?.();
			opts.onWrite(this.value, 0);
			if (token === this.runGen) {
				opts.onComplete?.();
			}
			return;
		}

		let settled = false;
		this.stopLoop = pakkiFrameLoop.add({
			measure: opts.measure,
			step: (dtSec) => {
				if (token !== this.runGen) return false;
				let remaining = dtSec;
				while (remaining > 0) {
					const step = Math.min(SUBSTEP_SEC, remaining);
					const force = -stiffness * (this.value - this.target) - damping * this.velocity;
					this.velocity += (force / mass) * step;
					this.value += this.velocity * step;
					remaining -= step;
				}
				if (Math.abs(this.target - this.value) <= precision && Math.abs(this.velocity) <= velPrecision) {
					this.value = this.target;
					this.velocity = 0;
					settled = true;
					return false;
				}
				return true;
			},
			write: () => {
				if (token !== this.runGen) return;
				opts.onWrite(this.value, this.velocity);
				if (settled && token === this.runGen) {
					this.stopLoop = null;
					opts.onComplete?.();
				}
			},
		});
	}

	public stop(): void {
		this.runGen++;
		this.stopLoop?.();
		this.stopLoop = null;
	}

	public isRunning(): boolean {
		return this.stopLoop != null;
	}
}

export function runLoopTween(opts: {
	durationMs: number;
	from?: number;
	to?: number;
	easing?: (t: number) => number;
	immediate?: boolean;
	measure?: () => void;
	onWrite: (value: number, rawT: number) => void;
	onComplete?: () => void;
}): () => void {
	const from = opts.from ?? 0;
	const to = opts.to ?? 1;
	const easing = opts.easing ?? ((t: number) => 1 - Math.pow(1 - t, 3));

	if (opts.immediate || !motionEnabled() || opts.durationMs <= 0) {
		opts.measure?.();
		opts.onWrite(to, 1);
		opts.onComplete?.();
		return () => {};
	}

	let elapsedMs = 0;
	let finished = false;
	let currentVal = from;
	let currentRaw = 0;
	let unsub: (() => void) | null = null;

	unsub = pakkiFrameLoop.add({
		measure: opts.measure,
		step: (dtSec) => {
			elapsedMs += dtSec * 1000;
			currentRaw = Math.max(0, Math.min(1, elapsedMs / opts.durationMs));
			const eased = easing(currentRaw);
			currentVal = from + (to - from) * eased;
			if (currentRaw >= 1) {
				currentVal = to;
				currentRaw = 1;
				finished = true;
				return false;
			}
			return true;
		},
		write: () => {
			opts.onWrite(currentVal, currentRaw);
			if (finished) {
				unsub = null;
				opts.onComplete?.();
			}
		},
	});

	return () => {
		unsub?.();
		unsub = null;
	};
}
