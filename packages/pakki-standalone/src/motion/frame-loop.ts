/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type FrameTask = {
	measure?: () => void;
	step?: (dtSec: number, nowMs: number) => boolean | void;
	write?: () => void;
};

type RegisteredTask = FrameTask & { id: number; justAdded: boolean };

const MAX_DT_SEC = 1 / 30;
const FIRST_FRAME_DT_SEC = 1 / 120;

class GlobalFrameLoop {
	private nextId = 1;
	private tasks = new Map<number, RegisteredTask>();
	private rafId: number | null = null;
	private lastNow: number | null = null;
	private ticking = false;

	public add(task: FrameTask): () => void {
		const id = this.nextId++;
		this.tasks.set(id, { ...task, id, justAdded: true });
		this.ensureScheduled();
		return () => {
			this.tasks.delete(id);
			if (this.tasks.size === 0 && this.rafId != null && typeof window !== 'undefined') {
				window.cancelAnimationFrame(this.rafId);
				this.rafId = null;
				this.lastNow = null;
			}
		};
	}

	public activeCount(): number {
		return this.tasks.size;
	}

	private ensureScheduled(): void {
		if (this.ticking || this.rafId != null || typeof window === 'undefined' || this.tasks.size === 0) return;
		this.lastNow = null;
		this.rafId = window.requestAnimationFrame(this.tick);
	}

	private tick = (now: number): void => {
		this.rafId = null;
		this.ticking = true;
		try {
			const loopDtSec = this.lastNow == null
				? FIRST_FRAME_DT_SEC
				: Math.max(0, Math.min(MAX_DT_SEC, (now - this.lastNow) / 1000));
			this.lastNow = now;

			const snapshot = Array.from(this.tasks.values());
			const finishedIds: number[] = [];

			for (const t of snapshot) {
				if (!this.tasks.has(t.id)) continue;
				t.measure?.();
			}
			for (const t of snapshot) {
				if (!this.tasks.has(t.id)) continue;
				const dtSec = t.justAdded ? Math.min(loopDtSec, FIRST_FRAME_DT_SEC) : loopDtSec;
				t.justAdded = false;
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
		} finally {
			this.ticking = false;
		}

		if (this.tasks.size > 0 && this.rafId == null && typeof window !== 'undefined') {
			this.rafId = window.requestAnimationFrame(this.tick);
		} else if (this.tasks.size === 0) {
			this.lastNow = null;
		}
	};
}

export const pakkiFrameLoop = new GlobalFrameLoop();
