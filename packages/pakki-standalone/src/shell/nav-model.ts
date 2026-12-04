/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { canAccessDirectMessages } from '@/core/direct-message.js';
import { i18n } from '@/core/i18n.js';
import { getPref } from '@/core/preferences.js';
import { getAccount, getInstance, type AccountWithToken } from '@/core/session.js';
import type {
	BasicTimelineType,
	PakkiNavGroup,
	PakkiNavItem,
	PakkiTimelineSrc,
	PakkiTimelineTab,
} from '@/core/types.js';

export const BASIC_TIMELINE_TYPES = ['home', 'local', 'social', 'global'] as const;

export function isBasicTimeline(timeline: string): timeline is BasicTimelineType {
	return BASIC_TIMELINE_TYPES.includes(timeline as BasicTimelineType);
}

export function basicTimelineIconClass(timeline: BasicTimelineType): string {
	switch (timeline) {
		case 'home': return 'ti ti-home';
		case 'local': return 'ti ti-planet';
		case 'social': return 'ti ti-universe';
		case 'global': return 'ti ti-whirl';
	}
}

export function isAvailableBasicTimeline(timeline: BasicTimelineType | undefined | null): boolean {
	const me = getAccount();
	const inst = getInstance();
	switch (timeline) {
		case 'home':
			return me != null;
		case 'local':
			return me != null ? Boolean(me.policies?.ltlAvailable) : Boolean(inst.policies?.ltlAvailable);
		case 'social':
			return me != null && Boolean(me.policies?.ltlAvailable);
		case 'global':
			return me != null ? Boolean(me.policies?.gtlAvailable) : Boolean(inst.policies?.gtlAvailable);
		default:
			return false;
	}
}

export function availableBasicTimelines(): BasicTimelineType[] {
	return BASIC_TIMELINE_TYPES.filter(isAvailableBasicTimeline);
}

export function hasWithReplies(timeline: BasicTimelineType | undefined | null): boolean {
	return timeline === 'local' || timeline === 'social';
}

export const DEFAULT_PAKKI_PRIMARY_NAV_IDS = [
	'timeline',
	'explore',
	'announcements',
	'notifications',
	'chat',
	'followRequests',
	'profile',
	'settings',
] as const;

export function reorderPrimaryNav(
	currentIds: readonly string[],
	sourceId: string,
	targetId: string,
	position: 'before' | 'after',
): string[] {
	if (sourceId === targetId) return [...currentIds];
	if (!currentIds.includes(sourceId) || !currentIds.includes(targetId)) return [...currentIds];
	const withoutSource = currentIds.filter((id) => id !== sourceId);
	const targetIndex = withoutSource.indexOf(targetId);
	if (targetIndex === -1) return [...currentIds];
	const insertAt = position === 'after' ? targetIndex + 1 : targetIndex;
	const next = [...withoutSource];
	next.splice(insertAt, 0, sourceId);
	return next;
}

export function addItemToPrimaryNav(
	currentIds: readonly string[],
	itemId: string,
	targetId: string | null = null,
	position: 'before' | 'after' = 'after',
): string[] {
	if (currentIds.includes(itemId)) {
		return targetId ? reorderPrimaryNav(currentIds, itemId, targetId, position) : [...currentIds];
	}
	if (targetId && currentIds.includes(targetId)) {
		const targetIndex = currentIds.indexOf(targetId);
		const insertAt = position === 'after' ? targetIndex + 1 : targetIndex;
		const next = [...currentIds];
		next.splice(insertAt, 0, itemId);
		return next;
	}
	return [...currentIds, itemId];
}

export function removeItemFromPrimaryNav(
	currentIds: readonly string[],
	itemId: string,
): string[] {
	if (itemId === 'timeline') return [...currentIds];
	return currentIds.filter((id) => id !== itemId);
}

const NAV_GROUP_ORDER: readonly PakkiNavGroup[] = ['feeds', 'personal', 'more'];

export function groupSecondaryNavItems(items: readonly PakkiNavItem[]): PakkiNavItem[][] {
	return NAV_GROUP_ORDER
		.map((group) => items.filter((item) => (item.group ?? 'more') === group))
		.filter((bucket) => bucket.length > 0);
}

function getBasicTimelineLabel(tl: BasicTimelineType): string {
	switch (tl) {
		case 'home': return i18n.ts._timelines.home;
		case 'local': return i18n.ts._timelines.local;
		case 'social': return i18n.ts._timelines.social;
		case 'global': return i18n.ts._timelines.global;
	}
}

export function getMobileDockNavIds(currentUser: AccountWithToken | null = getAccount()): Set<string> {
	if (!currentUser) {
		return new Set(['timeline', 'explore', 'announcements', 'search']);
	}
	const chatAvailable = canAccessDirectMessages(currentUser, getInstance().federation);
	return new Set(['timeline', 'explore', 'notifications', chatAvailable ? 'chat' : 'search']);
}

function resolveOrderedNavList(
	defaults: readonly PakkiNavItem[],
	customIds: readonly string[] | null | undefined,
): PakkiNavItem[] {
	if (!Array.isArray(customIds)) {
		return [...defaults];
	}
	const byId = new Map(defaults.map((item) => [item.id, item]));
	const ordered: PakkiNavItem[] = [];
	const seen = new Set<string>();
	for (const id of customIds) {
		if (seen.has(id)) continue;
		const item = byId.get(id);
		if (item) {
			seen.add(id);
			ordered.push(item);
		}
	}
	for (const item of defaults) {
		if (!seen.has(item.id)) {
			ordered.push(item);
		}
	}
	return ordered;
}

export function buildNavItems(
	currentUser: AccountWithToken | null = getAccount(),
	customPrimaryIds: readonly string[] | null | undefined = getPref('pakkiNavPrimaryIds'),
	customMobileDrawerIds: readonly string[] | null | undefined = getPref('pakkiMobileDrawerIds'),
): {
	primary: PakkiNavItem[];
	secondary: PakkiNavItem[];
	mobileDrawer: PakkiNavItem[];
	hasSecondaryUnread: boolean;
} {
	if (!currentUser) {
		const primary: PakkiNavItem[] = [
			{ id: 'timeline', label: i18n.ts.timeline, icon: 'ti ti-home', to: '/', exact: true },
			{ id: 'explore', label: i18n.ts.explore, icon: 'ti ti-hash', to: '/explore' },
			{ id: 'search', label: i18n.ts.search, icon: 'ti ti-search', to: '/search' },
			{ id: 'announcements', label: i18n.ts.announcements, icon: 'ti ti-speakerphone', to: '/announcements' },
		];
		const secondary: PakkiNavItem[] = [
			{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about', group: 'more' },
		];
		const dockIds = getMobileDockNavIds(null);
		return {
			primary,
			secondary,
			mobileDrawer: [...primary, ...secondary].filter((item) => !dockIds.has(item.id)),
			hasSecondaryUnread: false,
		};
	}

	const chatAvailable = canAccessDirectMessages(currentUser, getInstance().federation);
	const isMod = Boolean(currentUser.isAdmin || currentUser.isModerator);
	const hasFollowReq = Boolean(currentUser.hasPendingReceivedFollowRequest);
	const hasAnnouncement = Boolean(currentUser.hasUnreadAnnouncement);

	const catalog: PakkiNavItem[] = [
		{ id: 'timeline', label: i18n.ts.timeline, icon: 'ti ti-home', to: '/', exact: true },
		{ id: 'explore', label: i18n.ts.explore, icon: 'ti ti-hash', to: '/explore' },
		{
			id: 'notifications',
			label: i18n.ts.notifications,
			icon: 'ti ti-bell',
			to: '/my/notifications',
			indicated: Boolean(currentUser.hasUnreadNotification || (currentUser.unreadNotificationsCount ?? 0) > 0),
		},
		...(chatAvailable ? [{
			id: 'chat',
			label: i18n.ts.directMessage_short,
			icon: 'ti ti-messages',
			to: '/chat',
			indicated: Boolean(currentUser.hasUnreadChatMessages),
		}] : []),
		{ id: 'profile', label: i18n.ts.profile, icon: 'ti ti-user', to: `/@${currentUser.username}` },
		{ id: 'lists', label: i18n.ts.lists, icon: 'ti ti-list', to: '/my/lists', group: 'feeds' },
		{ id: 'antennas', label: i18n.ts.antennas, icon: 'ti ti-antenna', to: '/my/antennas', group: 'feeds' },
		{ id: 'clips', label: i18n.ts.clip, icon: 'ti ti-paperclip', to: '/my/clips', group: 'feeds' },
		{ id: 'favorites', label: i18n.ts.favorites, icon: 'ti ti-star', to: '/my/favorites', group: 'feeds' },
		{ id: 'drive', label: i18n.ts.drive, icon: 'ti ti-cloud', to: '/my/drive', group: 'personal' },
		{ id: 'settings', label: i18n.ts.settings, icon: 'ti ti-settings', to: '/settings', group: 'personal' },
		...(isMod ? [{ id: 'admin', label: i18n.ts.controlPanel, icon: 'ti ti-dashboard', to: '/admin', group: 'personal' as const }] : []),
		{
			id: 'followRequests',
			label: i18n.ts.followRequests,
			icon: 'ti ti-user-plus',
			to: '/my/follow-requests',
			indicated: hasFollowReq,
			group: 'personal',
		},
		{ id: 'search', label: i18n.ts.search, icon: 'ti ti-search', to: '/search', group: 'more' },
		{
			id: 'announcements',
			label: i18n.ts.announcements,
			icon: 'ti ti-speakerphone',
			to: '/announcements',
			indicated: hasAnnouncement,
			group: 'more',
		},
		{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about', group: 'more' },
		{ id: 'clearCache', label: i18n.ts.clearCache, icon: 'ti ti-trash', actionId: 'clearCache', group: 'more' },
	];

	const byId = new Map(catalog.map((item) => [item.id, item]));
	const sourceIds = Array.isArray(customPrimaryIds) ? customPrimaryIds : DEFAULT_PAKKI_PRIMARY_NAV_IDS;
	const primaryIds: string[] = [];
	const seen = new Set<string>();
	for (const id of sourceIds) {
		if (!seen.has(id) && byId.has(id)) {
			seen.add(id);
			primaryIds.push(id);
		}
	}
	if (!seen.has('timeline') && byId.has('timeline')) {
		primaryIds.unshift('timeline');
		seen.add('timeline');
	}

	const primary = primaryIds.map((id) => byId.get(id)!);
	const secondary = catalog.filter((item) => !seen.has(item.id));
	const dockIds = getMobileDockNavIds(currentUser);
	const defaultMobileDrawer = [...primary, ...secondary].filter((item) => !dockIds.has(item.id));
	const mobileDrawer = resolveOrderedNavList(defaultMobileDrawer, customMobileDrawerIds);
	const hasSecondaryUnread = secondary.some((item) => Boolean(item.indicated));

	return {
		primary,
		secondary,
		mobileDrawer,
		hasSecondaryUnread,
	};
}

export function buildTimelineTabs(currentUser: AccountWithToken | null = getAccount()): PakkiTimelineTab[] {
	const inst = getInstance();
	const basicTabs: PakkiTimelineTab[] = (['home', 'local', 'global'] as const)
		.filter((tl) => {
			if (tl === 'home') return currentUser != null;
			if (tl === 'local') return currentUser ? Boolean(currentUser.policies?.ltlAvailable) : Boolean(inst.policies?.ltlAvailable);
			return currentUser ? Boolean(currentUser.policies?.gtlAvailable) : Boolean(inst.policies?.gtlAvailable);
		})
		.map((tl) => ({
			key: tl,
			label: getBasicTimelineLabel(tl),
			icon: basicTimelineIconClass(tl),
		}));

	if (!currentUser) {
		return basicTabs;
	}

	const pinnedListTabs: PakkiTimelineTab[] = getPref('pinnedUserLists').map((list) => ({
		key: `list:${list.id}` as PakkiTimelineSrc,
		label: list.name,
		icon: 'ti ti-list',
	}));

	const pinnedAntennaTabs: PakkiTimelineTab[] = getPref('pinnedAntennas').map((antenna) => ({
		key: `antenna:${antenna.id}` as PakkiTimelineSrc,
		label: antenna.name,
		icon: 'ti ti-antenna',
	}));

	return [...basicTabs, ...pinnedListTabs, ...pinnedAntennaTabs];
}
