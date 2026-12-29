/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { inject } from 'vue';
import { page } from '@/router.definition.js';
import { $i } from '@/i.js';
import { Nirax } from '@/lib/nirax.js';
import { ROUTE_DEF } from '@/router.definition.js';
import { analytics } from '@/analytics.js';
import { recordNavSwitch } from '@@/js/telemetry/index.js';
import { DI } from '@/di.js';
import { registerUiSwitchHistoryRewind } from '@/ui/ui-modes.js';
import { cancelFrontendWarmupGroup, collectResolvedRouteLoaders } from '@/utility/route-warmup.js';
import {
	allocateClassicHistoryEntryId,
	getClassicSessionHistoryEntryId,
	getClassicSessionNavIdx,
	notifyBeforeClassicHistoryStep,
	onBeforeClassicHistoryStep,
	registerClassicMainHistoryRouter,
	syncClassicSessionHistoryEntry,
} from '@/utility/history-scroll-store.js';

export type Router = Nirax<typeof ROUTE_DEF>;

export function createRouter(fullPath: string): Router {
	return new Nirax(ROUTE_DEF, fullPath, !!$i, page(() => import('@/pages/not-found.vue')));
}

export const mainRouter = createRouter(window.location.pathname + window.location.search + window.location.hash);
registerClassicMainHistoryRouter(mainRouter);

let unwindingForUiSwitch = false;

export const getSessionNavIdx = getClassicSessionNavIdx;
export const onBeforeHistoryStep = onBeforeClassicHistoryStep;

{
	const existing = window.history.state as Record<string, unknown> | null;
	const hasStalePakki = Boolean(
		existing && ('pakkiOverlay' in existing || 'pakkiKey' in existing || 'pakkiNavIdx' in existing || 'pakkiCompose' in existing),
	);
	if (hasStalePakki || typeof existing?.misskeyNavIdx !== 'number') {
		const entryId = syncClassicSessionHistoryEntry(0, 0);
		const nextState: Record<string, unknown> = { misskeyNavIdx: 0, misskeyEntryId: entryId };
		if (existing && typeof existing.misskey === 'string') {
			nextState.misskey = existing.misskey;
		}
		try {
			window.history.replaceState(nextState, '', window.location.pathname + window.location.search + window.location.hash);
		} catch {
		}
	} else {
		const existingEntryId = typeof existing.misskeyEntryId === 'number' && Number.isFinite(existing.misskeyEntryId)
			? existing.misskeyEntryId
			: undefined;
		const resolvedEntryId = syncClassicSessionHistoryEntry(existing.misskeyNavIdx, existingEntryId);
		if (existingEntryId === undefined) {
			try {
				window.history.replaceState(
					{ ...existing, misskeyEntryId: resolvedEntryId },
					'',
					window.location.pathname + window.location.search + window.location.hash,
				);
			} catch {
			}
		}
	}
}

const pendingUiSwitchRewinds: Array<{ onReady: () => void; isCancelled?: () => boolean }> = [];

registerUiSwitchHistoryRewind((onReady, isCancelled) => {
	if (isCancelled?.()) return;
	if (unwindingForUiSwitch) {
		pendingUiSwitchRewinds.push({ onReady, isCancelled });
		return;
	}
	const maxBack = Math.max(0, window.history.length - 1);
	const currentNavIdx = getClassicSessionNavIdx();
	const steps = Math.min(Math.max(0, currentNavIdx), maxBack);
	if (steps <= 0) {
		try {
			window.history.replaceState(null, '', '/');
		} catch {
		}
		onReady();
		return;
	}
	unwindingForUiSwitch = true;
	pendingUiSwitchRewinds.push({ onReady, isCancelled });
	const targetIdx = Math.max(0, currentNavIdx - steps);
	let finished = false;
	let timer = 0;
	const finalize = () => {
		if (finished) return;
		finished = true;
		window.clearTimeout(timer);
		window.removeEventListener('popstate', onPopstate);
		unwindingForUiSwitch = false;
		const active = pendingUiSwitchRewinds.splice(0).filter((item) => !item.isCancelled?.());
		if (active.length === 0) {
			const st = window.history.state as { misskeyNavIdx?: unknown; misskeyEntryId?: unknown } | null;
			const navIdx = typeof st?.misskeyNavIdx === 'number' && Number.isFinite(st.misskeyNavIdx) ? st.misskeyNavIdx : 0;
			const entryId = typeof st?.misskeyEntryId === 'number' && Number.isFinite(st.misskeyEntryId)
				? st.misskeyEntryId
				: undefined;
			syncClassicSessionHistoryEntry(navIdx, entryId);
			mainRouter.replaceByPath(window.location.pathname + window.location.search + window.location.hash);
			return;
		}
		syncClassicSessionHistoryEntry(0, 0);
		try {
			window.history.replaceState(null, '', '/');
		} catch {
		}
		for (const item of active) {
			item.onReady();
		}
	};
	const onPopstate = (event: PopStateEvent) => {
		const st = event.state as { misskeyNavIdx?: unknown } | null;
		const idx = typeof st?.misskeyNavIdx === 'number' && Number.isFinite(st.misskeyNavIdx)
			? Math.max(0, st.misskeyNavIdx)
			: 0;
		if (idx > targetIdx) return;
		finalize();
	};
	window.addEventListener('popstate', onPopstate);
	timer = window.setTimeout(finalize, 800);
	try {
		window.history.go(-steps);
	} catch {
		finalize();
	}
});

window.addEventListener('popstate', (event) => {
	if (unwindingForUiSwitch) return;
	notifyBeforeClassicHistoryStep();
	const st = event.state as { misskeyNavIdx?: unknown; misskeyEntryId?: unknown } | null;
	const navIdx = typeof st?.misskeyNavIdx === 'number' && Number.isFinite(st.misskeyNavIdx) ? st.misskeyNavIdx : 0;
	const entryId = typeof st?.misskeyEntryId === 'number' && Number.isFinite(st.misskeyEntryId)
		? st.misskeyEntryId
		: undefined;
	syncClassicSessionHistoryEntry(navIdx, entryId);
	mainRouter.replaceByPath(window.location.pathname + window.location.search + window.location.hash);
});

mainRouter.addListener('push', ctx => {
	notifyBeforeClassicHistoryStep();
	const nextIdx = getClassicSessionNavIdx() + 1;
	const nextEntryId = allocateClassicHistoryEntryId(nextIdx);
	window.history.pushState({ misskeyNavIdx: nextIdx, misskeyEntryId: nextEntryId }, '', ctx.fullPath);
});

mainRouter.addListener('replace', ctx => {
	notifyBeforeClassicHistoryStep();
	window.history.replaceState({
		misskeyNavIdx: getClassicSessionNavIdx(),
		misskeyEntryId: getClassicSessionHistoryEntryId(),
	}, '', ctx.fullPath);
});

mainRouter.addListener('forceReplace', ctx => {
	window.location.replace(ctx.fullPath);
});

mainRouter.addListener('forcePush', ctx => {
	window.location.href = ctx.fullPath;
});

let pendingNavSwitchCancel: (() => void) | null = null;

mainRouter.addListener('change', ctx => {
	if (_DEV_) console.log('mainRouter: change', ctx.fullPath);
	cancelFrontendWarmupGroup('page:');
	pendingNavSwitchCancel?.();
	if (
		typeof window !== 'undefined'
		&& typeof window.requestAnimationFrame === 'function'
		&& window.document?.visibilityState === 'visible'
	) {
		const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
		const startedAt = now();
		const path = ctx.fullPath;
		const unloaded = collectResolvedRouteLoaders(ctx.resolved).filter((item) => item.isLoaded?.() === false);
		let cancelled = false;
		let rafId = 0;
		const cancelNavTiming = () => {
			if (cancelled) return;
			cancelled = true;
			if (rafId !== 0) {
				window.cancelAnimationFrame(rafId);
				rafId = 0;
			}
			window.document?.removeEventListener('visibilitychange', onVisibilityChange);
			if (pendingNavSwitchCancel === cancelNavTiming) {
				pendingNavSwitchCancel = null;
			}
		};
		const onVisibilityChange = () => {
			if (window.document?.visibilityState !== 'visible') {
				cancelNavTiming();
			}
		};
		const scheduleRecord = (chunkMs: number) => {
			if (cancelled || window.document?.visibilityState !== 'visible') return;
			rafId = window.requestAnimationFrame(() => {
				rafId = 0;
				window.document?.removeEventListener('visibilitychange', onVisibilityChange);
				if (pendingNavSwitchCancel === cancelNavTiming) {
					pendingNavSwitchCancel = null;
				}
				if (cancelled || window.document?.visibilityState !== 'visible') return;
				const dur = Math.max(0, now() - startedAt);
				recordNavSwitch(path, dur, chunkMs);
			});
		};
		window.document?.addEventListener('visibilitychange', onVisibilityChange);
		pendingNavSwitchCancel = cancelNavTiming;
		if (unloaded.length === 0) {
			scheduleRecord(0);
		} else {
			const chunkStartedAt = now();
			void Promise.all(unloaded.map((item) => item.loader())).then(() => {
				scheduleRecord(Math.max(0, now() - chunkStartedAt));
			}, () => {
				cancelNavTiming();
			});
		}
	}
	analytics.page({
		path: ctx.fullPath,
		title: ctx.fullPath,
	});
});

mainRouter.init();

export function useRouter(): Router {
	return inject(DI.router, null) ?? mainRouter;
}
