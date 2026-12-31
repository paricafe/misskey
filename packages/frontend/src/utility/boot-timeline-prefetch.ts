/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import {
	buildBootTimelinePrefetchKey,
	createBootTimelinePrefetchController,
} from '@@/js/boot-timeline-prefetch.js';
import { isSafeMode } from '@@/js/config.js';
import { resolvePariClientHeader } from '@@/js/client-telemetry.js';
import { recordSwBootPrefetchOutcome } from '@@/js/telemetry/index.js';
import { resolveInitialTimelineRequestBudget } from '@@/js/network.js';
import {
	SW_BOOT_DESCRIPTOR_IDB_KEY,
	claimSwBootTimelinePrefetchDetailed,
} from '@@/js/sw-boot-descriptor.js';
import type { SwBootPrefetchDescriptor } from '@@/js/sw-boot-descriptor.js';
import { ingestClassicUsersFromPayload } from '@/cache.js';
import { del, set } from '@/utility/idb-proxy.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { holdFrontendBootGate } from '@/utility/route-warmup.js';
import { $i } from '@/i.js';
import { hasCachedInstanceMeta } from '@/instance.js';
import { miLocalStorage } from '@/local-storage.js';
import { isSigningOut } from '@/signout-state.js';
import { store } from '@/store.js';
import {
	availableBasicTimelines,
	hasWithReplies,
	isAvailableBasicTimeline,
	isBasicTimeline,
} from '@/timelines.js';

export const CLASSIC_BOOT_TIMELINE_LIMIT = 15;

export type ClassicBootTimelineTarget = {
	src: string;
	endpoint:
		| 'notes/timeline'
		| 'notes/local-timeline'
		| 'notes/hybrid-timeline'
		| 'notes/global-timeline'
		| 'notes/user-list-timeline';
	data: Record<string, unknown>;
};

const classicBootTimelinePrefetch = createBootTimelinePrefetchController<Misskey.entities.Note>({
	onSwPrefetchConsumed: recordSwBootPrefetchOutcome,
});

let classicStoreHydrated = false;

export function syncClassicBootTimelineMirror(): void {
	if (typeof window === 'undefined' || $i == null) return;
	miLocalStorage.trySetItemAsJson(`miux:classic:tl:${$i.id}`, {
		src: store.s.tl.src,
		filter: store.s.tl.filter,
	});
}

void Promise.resolve(store.ready).then(() => {
	classicStoreHydrated = true;
	syncClassicBootTimelineMirror();
}).catch(() => {});

function readClassicTimelineBootState(): { src: string; filter: typeof store.s.tl.filter } {
	if (typeof window !== 'undefined' && $i != null && !classicStoreHydrated) {
		try {
			const mirrored = miLocalStorage.getItemAsJson(`miux:classic:tl:${$i.id}`);
			if (
				mirrored != null
				&& typeof mirrored === 'object'
				&& typeof mirrored.src === 'string'
				&& mirrored.filter != null
				&& typeof mirrored.filter === 'object'
			) {
				const raw = mirrored.filter as Record<string, unknown>;
				return {
					src: mirrored.src,
					filter: {
						withRenotes: typeof raw.withRenotes === 'boolean' ? raw.withRenotes : store.s.tl.filter.withRenotes,
						withReplies: typeof raw.withReplies === 'boolean' ? raw.withReplies : store.s.tl.filter.withReplies,
						withSensitive: typeof raw.withSensitive === 'boolean' ? raw.withSensitive : store.s.tl.filter.withSensitive,
						onlyFiles: typeof raw.onlyFiles === 'boolean' ? raw.onlyFiles : store.s.tl.filter.onlyFiles,
					},
				};
			}
		} catch {
		}
	}
	return {
		src: store.s.tl.src,
		filter: store.s.tl.filter,
	};
}

export function resolveClassicInitialTimelineTarget(
	pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
): ClassicBootTimelineTarget | null {
	const isTimelineEntry = pathname === '/timeline' || (pathname === '/' && $i != null);
	if (!isTimelineEntry) return null;
	if ($i == null && !hasCachedInstanceMeta()) return null;

	const bootState = readClassicTimelineBootState();
	let src: string = $i ? bootState.src : (isAvailableBasicTimeline('local') ? 'local' : 'global');
	if (isBasicTimeline(src) && !isAvailableBasicTimeline(src)) {
		const fallback = availableBasicTimelines()[0];
		if (!fallback) return null;
		src = fallback;
	}
	const isEligibleList = Boolean($i) && src.startsWith('list:') && src.length > 'list:'.length;
	if (!isBasicTimeline(src) && !isEligibleList) return null;

	const rawFilter = bootState.filter;
	const withRenotes = rawFilter.withRenotes;
	const baseOnlyFiles = rawFilter.onlyFiles;
	const baseWithReplies = $i ? rawFilter.withReplies : false;
	const localSocialSwitch = baseWithReplies ? 'withReplies' : baseOnlyFiles ? 'onlyFiles' : false;
	const isLocalOrSocial = src === 'local' || src === 'social';
	const withReplies = isLocalOrSocial
		? (localSocialSwitch === 'onlyFiles' ? false : baseWithReplies)
		: (isBasicTimeline(src) && hasWithReplies(src) ? baseWithReplies : false);
	const onlyFiles = isLocalOrSocial
		? (localSocialSwitch === 'withReplies' ? false : baseOnlyFiles)
		: baseOnlyFiles;

	const baseData = {
		withRenotes,
		...(onlyFiles ? { withFiles: true } : {}),
		limit: CLASSIC_BOOT_TIMELINE_LIMIT,
		allowPartial: true,
	};

	if (src === 'home') {
		return {
			src,
			endpoint: 'notes/timeline',
			data: { ...baseData, excludeDirectMessages: true },
		};
	}
	if (src === 'local') {
		return {
			src,
			endpoint: 'notes/local-timeline',
			data: { ...baseData, withReplies },
		};
	}
	if (src === 'social') {
		return {
			src,
			endpoint: 'notes/hybrid-timeline',
			data: { ...baseData, withReplies, excludeDirectMessages: true },
		};
	}
	if (src === 'global') {
		return {
			src,
			endpoint: 'notes/global-timeline',
			data: baseData,
		};
	}
	return {
		src,
		endpoint: 'notes/user-list-timeline',
		data: {
			...baseData,
			listId: src.slice('list:'.length),
			excludeDirectMessages: true,
		},
	};
}

export function startClassicBootTimelinePrefetch(
	pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
): boolean {
	const target = resolveClassicInitialTimelineTarget(pathname);
	if (!target) return false;
	const accountId = $i?.id ?? null;
	const key = buildBootTimelinePrefetchKey('classic', accountId, target.endpoint, target.data);
	if (classicBootTimelinePrefetch.hasActiveKey(accountId, key)) {
		return true;
	}
	classicBootTimelinePrefetch.start({
		key,
		accountId,
		holdBootGate: () => holdFrontendBootGate('boot:timeline-prefetch'),
		run: async (signal, reportSwOutcome) => {
			const claimed = await claimSwBootTimelinePrefetchDetailed<Misskey.entities.Note>({
				key,
				signal,
				onIngest: ingestClassicUsersFromPayload,
			});
			if (claimed.status === 'hit') {
				reportSwOutcome('hit');
				return claimed.items;
			}
			const swAttemptFailed = claimed.status === 'attempt-failed';
			reportSwOutcome(swAttemptFailed ? 'fail' : 'miss');
			const budget = resolveInitialTimelineRequestBudget({
				swAttemptFailed,
			});
			return await (misskeyApi(
				target.endpoint,
				target.data as Misskey.Endpoints[typeof target.endpoint]['req'],
				undefined,
				signal,
				budget,
			) as Promise<Misskey.entities.Note[]>);
		},
	});
	return true;
}

export function consumeClassicBootTimelinePrefetch(
	endpoint: string,
	data: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<Misskey.entities.Note[]> | null {
	const accountId = $i?.id ?? null;
	const key = buildBootTimelinePrefetchKey('classic', accountId, endpoint, data);
	return classicBootTimelinePrefetch.consume({ key, accountId, signal });
}

export function clearClassicBootTimelinePrefetch(): void {
	classicBootTimelinePrefetch.clear();
}

let classicSwDescriptorCleared = false;

export async function syncClassicSwBootDescriptor(uiStyle: string | null): Promise<void> {
	if (typeof window === 'undefined' || isSigningOut() || classicSwDescriptorCleared || miLocalStorage.getItem('ui') === 'pakki') return;
	const accountId = $i?.id ?? null;
	const token = $i?.token ?? null;
	const target = (uiStyle === 'deck' || isSafeMode) ? null : resolveClassicInitialTimelineTarget('/timeline');
	const descriptor: SwBootPrefetchDescriptor = {
		v: 1,
		host: window.location.host,
		ui: 'classic',
		accountId,
		token,
		clientHeader: token ? resolvePariClientHeader('classic') : null,
		timeline: target
			? {
				endpoint: target.endpoint,
				body: target.data,
				key: buildBootTimelinePrefetchKey('classic', accountId, target.endpoint, target.data),
				supportsRootPath: Boolean($i),
			}
			: null,
		updatedAt: Date.now(),
	};
	await set(SW_BOOT_DESCRIPTOR_IDB_KEY, descriptor).catch(() => {});
}

export async function clearClassicSwBootDescriptor(): Promise<void> {
	classicSwDescriptorCleared = true;
	try {
		navigator.serviceWorker?.controller?.postMessage({
			msg: 'clearBootPrefetch',
			deleteDescriptor: true,
		});
	} catch {
	}
	await del(SW_BOOT_DESCRIPTOR_IDB_KEY).catch(() => {});
}
