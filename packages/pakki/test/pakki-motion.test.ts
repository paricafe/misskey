/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const motionPrefState = vi.hoisted(() => ({
	animation: true,
	reducedMotion: false,
}));

vi.mock('@/core/pakki-locks.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/core/pakki-locks.js')>();
	return {
		...actual,
		isSystemPrefersReducedMotion: () => motionPrefState.reducedMotion,
	};
});

vi.mock('@/core/preferences.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/core/preferences.js')>();
	return {
		...actual,
		getPref: (key: string) => {
			if (key === 'animation') return motionPrefState.animation;
			return actual.getPref(key as never);
		},
	};
});

import {
	PAKKI_SPRINGS,
	StatefulSpringController,
	createScrollAnchorTracker,
	remapProgress,
	runPakkiSpring,
	runPakkiTween,
	shouldAnimatePakki,
} from '@/core/motion.js';

function createRafDriver() {
	let nowMs = 0;
	let nextId = 1;
	const callbacks = new Map<number, FrameRequestCallback>();

	const nowSpy = vi.spyOn(window.performance, 'now').mockImplementation(() => nowMs);
	const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
		const id = nextId++;
		callbacks.set(id, cb);
		return id;
	});
	const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
		callbacks.delete(id);
	});

	const stepMs = (deltaMs: number) => {
		nowMs += deltaMs;
		const due = Array.from(callbacks.entries());
		callbacks.clear();
		for (const [, cb] of due) {
			cb(nowMs);
		}
	};

	const restore = () => {
		nowSpy.mockRestore();
		rafSpy.mockRestore();
		cancelSpy.mockRestore();
	};

	return { stepMs, getNow: () => nowMs, restore };
}

beforeEach(() => {
	motionPrefState.animation = true;
	motionPrefState.reducedMotion = false;
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('pakki-motion', () => {
	test('runPakkiSpring yields matched trajectories at 60Hz and 120Hz and converges cleanly', () => {
		const simulateAtStep = (frameMs: number) => {
			const raf = createRafDriver();
			const samples = new Map<number, number>();
			let completedAt: number | null = null;
			try {
				const handle = runPakkiSpring({
					from: 0,
					to: 1,
					config: PAKKI_SPRINGS.morphClose,
					onUpdate: (value) => {
						samples.set(Math.round(raf.getNow()), value);
					},
					onComplete: () => {
						completedAt = raf.getNow();
					},
				});

				for (let step = 1; step <= 120 && handle.isRunning(); step++) {
					raf.stepMs(frameMs);
				}

				const valAt150 = [...samples.entries()].find(([t]) => t >= 150)?.[1] ?? -1;
				const valAtEnd = [...samples.values()].at(-1) ?? -1;
				return { handleRunning: handle.isRunning(), completedAt, valAt150, valAtEnd };
			} finally {
				raf.restore();
			}
		};

		const run60 = simulateAtStep(1000 / 60);
		const run120 = simulateAtStep(1000 / 120);

		expect(run60.handleRunning).toBe(false);
		expect(run120.handleRunning).toBe(false);
		expect(run60.valAtEnd).toBe(1);
		expect(run120.valAtEnd).toBe(1);
		expect(run60.valAt150).toBeGreaterThan(0.4);
		expect(run60.valAt150).toBeLessThan(0.75);
		expect(Math.abs(run60.valAt150 - run120.valAt150)).toBeLessThan(0.05);
		expect(run60.completedAt).not.toBeNull();
		expect(run120.completedAt).not.toBeNull();
		expect(Math.abs((run60.completedAt ?? 0) - (run120.completedAt ?? 0))).toBeLessThan(20);
	});

	test('StatefulSpringController preserves live velocity across mid-flight target reversals', () => {
		const raf = createRafDriver();
		try {
			const ctrl = new StatefulSpringController(0);
			ctrl.animateTo({ to: 1, config: PAKKI_SPRINGS.morphOpen, onUpdate: () => {} });
			raf.stepMs(16);
			raf.stepMs(16);
			const midValue = ctrl.value;
			const midVelocity = ctrl.velocity;
			expect(midValue).toBeGreaterThan(0);
			expect(midVelocity).toBeGreaterThan(0);

			ctrl.animateTo({ to: 0, config: PAKKI_SPRINGS.morphClose, onUpdate: () => {} });
			raf.stepMs(16);
			expect(ctrl.velocity).toBeLessThan(midVelocity);

			for (let i = 0; i < 120 && ctrl.isRunning(); i++) raf.stepMs(16);
			expect(ctrl.value).toBe(0);
			expect(ctrl.velocity).toBe(0);
		} finally {
			raf.restore();
		}
	});

	test('runPakkiTween handles immediate mode and cancellation cleanly', () => {
		const updates: number[] = [];
		let completed = false;
		const immediateHandle = runPakkiTween({
			durationMs: 300,
			from: 10,
			to: 50,
			immediate: true,
			onUpdate: (v) => updates.push(v),
			onComplete: () => { completed = true; },
		});
		expect(immediateHandle.isRunning()).toBe(false);
		expect(completed).toBe(true);
		expect(updates).toEqual([50]);

		const raf = createRafDriver();
		try {
			const animValues: number[] = [];
			let cancelCompleted = false;
			const handle = runPakkiTween({
				durationMs: 240,
				from: 0,
				to: 100,
				onUpdate: (v) => animValues.push(v),
				onComplete: () => { cancelCompleted = true; },
			});
			expect(handle.isRunning()).toBe(true);
			raf.stepMs(60);
			expect(animValues.length).toBe(1);
			handle.cancel();
			expect(handle.isRunning()).toBe(false);
			raf.stepMs(300);
			expect(animValues.length).toBe(1);
			expect(cancelCompleted).toBe(false);
		} finally {
			raf.restore();
		}
	});

	test('remapProgress preserves delayed fade window for close opacity', () => {
		expect(remapProgress(0.3, 0.62, 1)).toBe(0);
		expect(remapProgress(0.62, 0.62, 1)).toBe(0);
		expect(remapProgress(0.81, 0.62, 1)).toBeCloseTo(0.5, 2);
		expect(remapProgress(1.2, 0.62, 1)).toBe(1);
		motionPrefState.animation = false;
		expect(shouldAnimatePakki()).toBe(false);
		motionPrefState.animation = true;
		motionPrefState.reducedMotion = true;
		expect(shouldAnimatePakki()).toBe(false);
	});

	test('createScrollAnchorTracker preserves off-screen rects and extrapolates after DOM detachment', () => {
		const scroller = window.document.createElement('div');
		Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true });
		Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true });
		scroller.scrollTop = 100;

		const anchor = window.document.createElement('button');
		scroller.appendChild(anchor);
		window.document.body.appendChild(scroller);

		let currentRect = { left: 120, top: 80, width: 64, height: 24 };
		anchor.getBoundingClientRect = () => ({
			...currentRect,
			right: currentRect.left + currentRect.width,
			bottom: currentRect.top + currentRect.height,
			x: currentRect.left,
			y: currentRect.top,
			toJSON: () => currentRect,
		});

		try {
			const tracker = createScrollAnchorTracker(anchor);
			expect(tracker.sampleRect()).toEqual({ left: 120, top: 80, width: 64, height: 24 });

			scroller.scrollTop = 260;
			currentRect = { left: 120, top: -80, width: 64, height: 24 };
			expect(tracker.getMaxScrollDelta()).toBe(160);
			expect(tracker.sampleRect()).toEqual({ left: 120, top: -80, width: 64, height: 24 });

			anchor.remove();
			scroller.scrollTop = 380;
			expect(tracker.sampleRect()).toEqual({ left: 120, top: -200, width: 64, height: 24 });
		} finally {
			scroller.remove();
		}
	});
});
