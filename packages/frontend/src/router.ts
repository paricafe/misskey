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
import { DI } from '@/di.js';

export type Router = Nirax<typeof ROUTE_DEF>;

export function createRouter(fullPath: string): Router {
	return new Nirax(ROUTE_DEF, fullPath, !!$i, page(() => import('@/pages/not-found.vue')));
}

const HISTORY_DEPTH_KEY = '__mkDepth';

function readHistoryDepth(state: unknown = window.history.state): number {
	if (state != null && typeof state === 'object' && HISTORY_DEPTH_KEY in state) {
		const raw = (state as Record<string, unknown>)[HISTORY_DEPTH_KEY];
		if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
			return Math.floor(raw);
		}
	}
	return 0;
}

function buildDepthState(depth: number): Record<string, unknown> {
	const current = (window.history.state != null && typeof window.history.state === 'object' && !Array.isArray(window.history.state))
		? { ...(window.history.state as Record<string, unknown>) }
		: {};
	current[HISTORY_DEPTH_KEY] = Math.max(0, Math.floor(depth));
	return current;
}

let handlingPopstate = false;
let pendingUnwind: { target: string; timer: number | null } | null = null;

function applyUnwoundTarget(target: string): void {
	window.history.replaceState({ [HISTORY_DEPTH_KEY]: 0 }, '', target);
	handlingPopstate = true;
	try {
		mainRouter.replaceByPath(target);
	} finally {
		handlingPopstate = false;
	}
}

export function getInAppHistoryDepth(): number {
	return readHistoryDepth();
}

export function navigatePeerRoot(fullPath: string): void {
	if (fullPath === mainRouter.getCurrentFullPath()) return;
	const depth = getInAppHistoryDepth();
	if (depth > 0) {
		if (pendingUnwind?.timer != null) {
			window.clearTimeout(pendingUnwind.timer);
		}
		const target = fullPath;
		const timer = window.setTimeout(() => {
			if (pendingUnwind?.target !== target) return;
			pendingUnwind = null;
			applyUnwoundTarget(target);
		}, 200);
		pendingUnwind = { target, timer };
		window.history.go(-depth);
		return;
	}
	mainRouter.replaceByPath(fullPath);
}

export function goBackInApp(fallbackPath = '/'): void {
	if (getInAppHistoryDepth() > 0) {
		window.history.back();
		return;
	}
	mainRouter.replaceByPath(fallbackPath);
}

export const mainRouter = createRouter(window.location.pathname + window.location.search + window.location.hash);

window.addEventListener('popstate', () => {
	if (pendingUnwind != null) {
		const target = pendingUnwind.target;
		if (pendingUnwind.timer != null) {
			window.clearTimeout(pendingUnwind.timer);
		}
		pendingUnwind = null;
		applyUnwoundTarget(target);
		return;
	}
	const targetFullPath = window.location.pathname + window.location.search + window.location.hash;
	if (targetFullPath === mainRouter.getCurrentFullPath()) return;
	handlingPopstate = true;
	try {
		mainRouter.replaceByPath(targetFullPath);
	} finally {
		handlingPopstate = false;
	}
});

mainRouter.addListener('push', ctx => {
	if (pendingUnwind != null) {
		if (pendingUnwind.timer != null) {
			window.clearTimeout(pendingUnwind.timer);
		}
		pendingUnwind = null;
	}
	const nextDepth = readHistoryDepth() + 1;
	window.history.pushState({ [HISTORY_DEPTH_KEY]: nextDepth }, '', ctx.fullPath);
});

mainRouter.addListener('replace', ctx => {
	if (handlingPopstate) return;
	window.history.replaceState(buildDepthState(readHistoryDepth()), '', ctx.fullPath);
});

mainRouter.addListener('forceReplace', ctx => {
	window.location.replace(ctx.fullPath);
});

mainRouter.addListener('forcePush', ctx => {
	window.location.href = ctx.fullPath;
});

mainRouter.addListener('change', ctx => {
	if (_DEV_) console.log('mainRouter: change', ctx.fullPath);
	analytics.page({
		path: ctx.fullPath,
		title: ctx.fullPath,
	});
});

mainRouter.init();

export function useRouter(): Router {
	return inject(DI.router, null) ?? mainRouter;
}
