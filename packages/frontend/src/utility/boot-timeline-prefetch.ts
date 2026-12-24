/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import {
	buildBootTimelinePrefetchKey,
	createBootTimelinePrefetchController,
} from '@@/js/boot-timeline-prefetch.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { holdFrontendBootGate } from '@/utility/route-warmup.js';
import { $i } from '@/i.js';
import { hasCachedInstanceMeta } from '@/instance.js';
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

const classicBootTimelinePrefetch = createBootTimelinePrefetchController<Misskey.entities.Note>();

export function resolveClassicInitialTimelineTarget(
	pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
): ClassicBootTimelineTarget | null {
	const isTimelineEntry = pathname === '/timeline' || (pathname === '/' && $i != null);
	if (!isTimelineEntry) return null;
	if ($i == null && !hasCachedInstanceMeta()) return null;

	let src: string = $i ? store.s.tl.src : (isAvailableBasicTimeline('local') ? 'local' : 'global');
	if (isBasicTimeline(src) && !isAvailableBasicTimeline(src)) {
		const fallback = availableBasicTimelines()[0];
		if (!fallback) return null;
		src = fallback;
	}
	const isEligibleList = Boolean($i) && src.startsWith('list:') && src.length > 'list:'.length;
	if (!isBasicTimeline(src) && !isEligibleList) return null;

	const rawFilter = store.s.tl.filter;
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
): void {
	const target = resolveClassicInitialTimelineTarget(pathname);
	if (!target) return;
	const accountId = $i?.id ?? null;
	const key = buildBootTimelinePrefetchKey('classic', accountId, target.endpoint, target.data);
	classicBootTimelinePrefetch.start({
		key,
		accountId,
		holdBootGate: () => holdFrontendBootGate('boot:timeline-prefetch'),
		run: (signal) => misskeyApi(
			target.endpoint,
			target.data as Misskey.Endpoints[typeof target.endpoint]['req'],
			undefined,
			signal,
		) as Promise<Misskey.entities.Note[]>,
	});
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
