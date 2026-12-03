/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { readJson, writeJson } from '../../core/storage.js';
import type { PakkiCopyKey } from '../../core/copy.js';
import type { PakkiNativeRouteId } from '../../core/route-registry.js';

export type PakkiNavItemSpec = {
	id: PakkiNativeRouteId;
	path: string;
	icon: string;
	labelKey: PakkiCopyKey;
	requiresAuth: boolean;
	inMobileDock: boolean;
};

export const PRIMARY_NAV_ITEMS: readonly PakkiNavItemSpec[] = [
	{ id: 'timeline', path: '/', icon: 'ti-home', labelKey: 'navTimeline', requiresAuth: false, inMobileDock: true },
	{ id: 'explore', path: '/explore', icon: 'ti-hash', labelKey: 'navExplore', requiresAuth: false, inMobileDock: true },
	{ id: 'search', path: '/search', icon: 'ti-search', labelKey: 'navSearch', requiresAuth: false, inMobileDock: false },
	{ id: 'notifications', path: '/notifications', icon: 'ti-bell', labelKey: 'navNotifications', requiresAuth: true, inMobileDock: true },
	{ id: 'chat', path: '/chat', icon: 'ti-message', labelKey: 'navChat', requiresAuth: true, inMobileDock: false },
	{ id: 'pages-list', path: '/pages', icon: 'ti-file-text', labelKey: 'navPages', requiresAuth: false, inMobileDock: true },
	{ id: 'settings', path: '/settings', icon: 'ti-settings', labelKey: 'navSettings', requiresAuth: false, inMobileDock: true },
];

export const SECONDARY_NAV_ITEMS: readonly PakkiNavItemSpec[] = [
	{ id: 'lists', path: '/my/lists', icon: 'ti-list', labelKey: 'navLists', requiresAuth: true, inMobileDock: false },
	{ id: 'antennas', path: '/my/antennas', icon: 'ti-antenna', labelKey: 'navAntennas', requiresAuth: true, inMobileDock: false },
	{ id: 'clips', path: '/my/clips', icon: 'ti-paperclip', labelKey: 'navClips', requiresAuth: true, inMobileDock: false },
	{ id: 'favorites', path: '/my/favorites', icon: 'ti-bookmark', labelKey: 'navFavorites', requiresAuth: true, inMobileDock: false },
	{ id: 'drive', path: '/my/drive', icon: 'ti-cloud', labelKey: 'navDrive', requiresAuth: true, inMobileDock: false },
	{ id: 'announcements', path: '/announcements', icon: 'ti-speakerphone', labelKey: 'navAnnouncements', requiresAuth: false, inMobileDock: false },
];

const NAV_BY_ID = new Map<PakkiNativeRouteId, PakkiNavItemSpec>(
	[...PRIMARY_NAV_ITEMS, ...SECONDARY_NAV_ITEMS].map((item) => [item.id, item]),
);

function reconcileOrderedIds(
	stored: readonly string[] | null,
	defaults: readonly PakkiNavItemSpec[],
): PakkiNavItemSpec[] {
	if (!Array.isArray(stored) || stored.length === 0) return [...defaults];
	const allowed = new Set(defaults.map((d) => d.id));
	const seen = new Set<PakkiNativeRouteId>();
	const out: PakkiNavItemSpec[] = [];
	for (const rawId of stored) {
		if (typeof rawId !== 'string') continue;
		const typed = rawId as PakkiNativeRouteId;
		if (!allowed.has(typed) || seen.has(typed)) continue;
		const spec = NAV_BY_ID.get(typed);
		if (spec) {
			seen.add(typed);
			out.push(spec);
		}
	}
	for (const def of defaults) {
		if (!seen.has(def.id)) {
			out.push(def);
		}
	}
	return out;
}

export function loadOrderedPrimaryNav(): PakkiNavItemSpec[] {
	return reconcileOrderedIds(readJson<string[]>('pakkiNavPrimaryIds'), PRIMARY_NAV_ITEMS);
}

export function saveOrderedPrimaryNav(ids: readonly PakkiNativeRouteId[]): void {
	writeJson('pakkiNavPrimaryIds', ids);
}

export function loadOrderedSecondaryNav(): PakkiNavItemSpec[] {
	return reconcileOrderedIds(readJson<string[]>('pakkiMobileDrawerIds'), SECONDARY_NAV_ITEMS);
}

export function saveOrderedSecondaryNav(ids: readonly PakkiNativeRouteId[]): void {
	writeJson('pakkiMobileDrawerIds', ids);
}

export function getNavSpecById(id: PakkiNativeRouteId): PakkiNavItemSpec | null {
	return NAV_BY_ID.get(id) ?? null;
}
