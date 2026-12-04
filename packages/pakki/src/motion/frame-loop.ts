/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type FrameTask = {
	measure?: () => void;
	step?: (dtSec: number, nowMs: number) => boolean | void;
	write?: () => void;
};

type RegisteredTask = FrameTask & { id: number };

const MAX_DT_SEC = 0.05;

class GlobalFrameLoop {
	private nextId = 1;
	private tasks = new Map<number, RegisteredTask>();
	private rafId: number | null = null;
	private lastNow = 0;

	public add(task: FrameTask): () => void {
		const id = this.nextId++;
		this.tasks.set(id, { ...task, id });
		this.ensureScheduled();
		return () => {
			this.tasks.delete(id);
			if (this.tasks.size === 0 && this.rafId != null && typeof window !== 'undefined') {
				window.cancelAnimationFrame(this.rafId);
				this.rafId = null;
			}
		};
	}

	public activeCount(): number {
		return this.tasks.size;
	}

	private ensureScheduled(): void {
		if (this.rafId != null || typeof window === 'undefined' || this.tasks.size === 0) return;
		this.lastNow = window.performance.now();
		this.rafId = window.requestAnimationFrame(this.tick);
	}

	private tick = (now: number): void => {
		this.rafId = null;
		const dtSec = Math.max(0, Math.min(MAX_DT_SEC, (now - this.lastNow) / 1000));
		this.lastNow = now;

		const snapshot = Array.from(this.tasks.values());
		const finishedIds: number[] = [];

		for (const t of snapshot) {
			if (!this.tasks.has(t.id)) continue;
			t.measure?.();
		}
		for (const t of snapshot) {
			if (!this.tasks.has(t.id)) continue;
			const keep = t.step?.(dtSec, now);
			if (keep === false) {
				finishedIds.push(t.id);
			}
		}
		for (const t of snapshot) {
			if (!this.tasks.has(t.id)) continue;
			t.write?.();
		}
		for (const id of finishedIds) {
			this.tasks.delete(id);
		}

		if (this.tasks.size > 0 && typeof window !== 'undefined') {
			this.rafId = window.requestAnimationFrame(this.tick);
		}
	};
}

export const pakkiFrameLoop = new GlobalFrameLoop();
