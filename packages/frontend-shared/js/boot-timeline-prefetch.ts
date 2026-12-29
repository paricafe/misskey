/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const MAX_BOOT_TIMELINE_PREFETCH_AGE_MS = 15_000;

export type BootTimelinePrefetchSlot<TItem> = {
	key: string;
	accountId: string | null;
	startedAt: number;
	failed: boolean;
	controller: AbortController;
	releaseOnce: () => void;
	settled: Promise<{ ok: true; items: TItem[] } | { ok: false; error: unknown }>;
};

export function buildBootTimelinePrefetchKey(
	ui: 'classic' | 'pakki',
	accountId: string | null,
	endpoint: string,
	params: Record<string, unknown>,
): string {
	const entries = Object.keys(params)
		.filter((key) => params[key] !== undefined)
		.sort()
		.map((key) => [key, params[key]] as const);
	return `${ui}:${accountId ?? ''}:${endpoint}:${JSON.stringify(entries)}`;
}

export function createBootTimelinePrefetchController<TItem>() {
	let slot: BootTimelinePrefetchSlot<TItem> | null = null;

	const clear = (): void => {
		if (!slot) return;
		const active = slot;
		slot = null;
		active.controller.abort();
		active.releaseOnce();
	};

	const start = (opts: {
		key: string;
		accountId: string | null;
		now?: number;
		holdBootGate?: () => () => void;
		run: (signal: AbortSignal) => Promise<TItem[]>;
	}): void => {
		clear();
		const controller = new AbortController();
		let released = false;
		const rawRelease = opts.holdBootGate?.() ?? null;
		const releaseOnce = (): void => {
			if (released) return;
			released = true;
			rawRelease?.();
		};
		let runPromise: Promise<TItem[]>;
		try {
			runPromise = Promise.resolve(opts.run(controller.signal));
		} catch (error) {
			runPromise = Promise.reject(error);
		}
		const nextSlot: BootTimelinePrefetchSlot<TItem> = {
			key: opts.key,
			accountId: opts.accountId,
			startedAt: opts.now ?? Date.now(),
			failed: false,
			controller,
			releaseOnce,
			settled: null as unknown as BootTimelinePrefetchSlot<TItem>['settled'],
		};
		const settled = runPromise
			.then(
				(items) => ({ ok: true as const, items }),
				(error: unknown) => {
					nextSlot.failed = true;
					return { ok: false as const, error };
				},
			)
			.finally(() => {
				releaseOnce();
			});
		nextSlot.settled = settled;
		slot = nextSlot;
	};

	const consume = (opts: {
		key: string;
		accountId: string | null;
		signal?: AbortSignal;
		now?: number;
	}): Promise<TItem[]> | null => {
		if (!slot) return null;
		const active = slot;
		slot = null;
		const now = opts.now ?? Date.now();
		if (
			active.accountId !== opts.accountId
			|| active.key !== opts.key
			|| now - active.startedAt > MAX_BOOT_TIMELINE_PREFETCH_AGE_MS
		) {
			active.controller.abort();
			active.releaseOnce();
			return null;
		}
		if (opts.signal?.aborted) {
			active.controller.abort();
			active.releaseOnce();
			return Promise.reject(opts.signal.reason ?? new DOMException('Aborted', 'AbortError'));
		}
		return new Promise<TItem[]>((resolve, reject) => {
			let settled = false;
			const onAbort = () => {
				if (settled) return;
				settled = true;
				active.controller.abort();
				active.releaseOnce();
				reject(opts.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
			};
			opts.signal?.addEventListener('abort', onAbort, { once: true });
			void active.settled
				.then((res) => {
					if (settled) return;
					settled = true;
					if (res.ok) resolve(res.items);
					else reject(res.error);
				})
				.finally(() => {
					opts.signal?.removeEventListener('abort', onAbort);
				});
		});
	};

	const hasActiveKey = (accountId: string | null, key: string, now = Date.now()): boolean => (
		slot !== null
		&& !slot.failed
		&& slot.accountId === accountId
		&& slot.key === key
		&& now - slot.startedAt <= MAX_BOOT_TIMELINE_PREFETCH_AGE_MS
	);

	return {
		start,
		consume,
		hasActiveKey,
		clear,
	};
}
