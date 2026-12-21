/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isEventTabVisibleForUser, resolveEventTabSvgPath, TIMELINE_EVENT_TAB_KEY } from '@@/js/events/event-tab.js';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';
import type { PakkiNavItem, PakkiTimelineSrc, PakkiTimelineTab } from '@/runtime/types.js';
import type { AccountWithToken } from '@/runtime/session.js';
import { canAccessPakkiDirectMessages } from '@/pages/chat/pakki-chat-route.js';
import { i18n } from '@/runtime/i18n.js';
import { getPref } from '@/runtime/preferences.js';
import { getAccount, getInstance } from '@/runtime/session.js';

export type BasicTimelineType = 'home' | 'local' | 'social' | 'global';

export function isBasicTimeline(x: string): x is BasicTimelineType {
	return x === 'home' || x === 'local' || x === 'social' || x === 'global';
}

export function basicTimelineIconClass(tl: BasicTimelineType): string {
	switch (tl) {
		case 'home':
			return 'ti ti-home';
		case 'local':
			return 'ti ti-planet';
		case 'social':
			return 'ti ti-universe';
		case 'global':
			return 'ti ti-world';
	}
}

export function hasWithReplies(tl: BasicTimelineType): boolean {
	return tl === 'home' || tl === 'local' || tl === 'social' || tl === 'global';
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

export const PAKKI_NAV_MORE_FOLDER_ID = 'more' as const;

export const DEFAULT_PAKKI_MORE_NAV_IDS = [
	'clips',
	'favorites',
	'channels',
	'games',
	'about',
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

export function reorderDrawerNavIds(
	catalogIds: readonly string[],
	customDrawerIds: readonly string[] | null | undefined,
	sourceId: string,
	targetId: string,
	position: 'before' | 'after',
): string[] {
	const catalogSet = new Set(catalogIds);
	const resolvedIds: string[] = [];
	const seen = new Set<string>();
	if (Array.isArray(customDrawerIds)) {
		for (const id of customDrawerIds) {
			if (!seen.has(id) && catalogSet.has(id)) {
				seen.add(id);
				resolvedIds.push(id);
			}
		}
	}
	for (const id of catalogIds) {
		if (!seen.has(id)) {
			seen.add(id);
			resolvedIds.push(id);
		}
	}
	return reorderPrimaryNav(resolvedIds, sourceId, targetId, position);
}

function getBasicTimelineLabel(tl: BasicTimelineType): string {
	switch (tl) {
		case 'home':
			return i18n.ts._timelines.home;
		case 'local':
			return i18n.ts._timelines.local;
		case 'social':
			return i18n.ts._timelines.social;
		case 'global':
			return i18n.ts._timelines.global;
	}
}

function checkUserChatAvailable(currentUser: AccountWithToken | null): boolean {
	if (!currentUser) return false;
	const chatAvailability = currentUser.policies?.chatAvailability ?? 'unavailable';
	return canAccessPakkiDirectMessages(
		{
			chatAvailable: chatAvailability !== 'unavailable',
			chatAvailability,
		},
		getInstance().federation,
	);
}

export function getMobileDockNavIds(currentUser: AccountWithToken | null = getAccount()): Set<string> {
	if (!currentUser) {
		return new Set(['timeline', 'explore', 'search', 'announcements', 'about']);
	}
	return new Set(['timeline', 'explore', 'search', 'notifications', checkUserChatAvailable(currentUser) ? 'chat' : 'profile']);
}

function resolveOrderedNavList<T extends PakkiNavItem | PakkiTimelineTab>(
	defaults: readonly T[],
	customIds: readonly string[] | null | undefined,
): T[] {
	if (!Array.isArray(customIds) || customIds.length === 0) {
		return [...defaults];
	}
	const byId = new Map(defaults.map((item) => ['key' in item ? item.key : item.id, item]));
	const ordered: T[] = [];
	for (const id of customIds) {
		const item = byId.get(id);
		if (item) {
			ordered.push(item);
			byId.delete(id);
		}
	}
	return [...ordered, ...byId.values()];
}

function insertMoreFolderBeforeClearCache(items: readonly PakkiNavItem[], moreFolder: PakkiNavItem): PakkiNavItem[] {
	const clearIdx = items.findIndex((item) => item.id === 'clearCache');
	if (clearIdx < 0) return [...items, moreFolder];
	const next = [...items];
	next.splice(clearIdx, 0, moreFolder);
	return next;
}

export function flattenPakkiNavItems(items: readonly PakkiNavItem[]): PakkiNavItem[] {
	const out: PakkiNavItem[] = [];
	for (const item of items) {
		out.push(item);
		if (item.children?.length) {
			out.push(...item.children);
		}
	}
	return out;
}

export function buildNavItems(
	currentUser: AccountWithToken | null = getAccount(),
	customPrimaryIds: readonly string[] | null | undefined = getPref('pakkiNavPrimaryIds'),
	customDrawerIds: readonly string[] | null | undefined = getPref('pakkiMobileDrawerIds'),
	customMoreIds: readonly string[] | null | undefined = getPref('pakkiNavMoreIds'),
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
		const visitorMoreItems: PakkiNavItem[] = [
			{ id: 'channels', label: i18n.ts.channel, icon: 'ti ti-device-tv', to: '/channels', group: 'more' },
			{ id: 'games', label: i18n.ts._pakki.games, icon: 'ti ti-device-gamepad-2', to: '/games', group: 'more' },
			{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about', group: 'more' },
		];
		const dockIds = getMobileDockNavIds(null);
		const secondary: PakkiNavItem[] = [{
			id: PAKKI_NAV_MORE_FOLDER_ID,
			label: i18n.ts.more,
			icon: 'ti ti-dots',
			group: 'more',
			children: visitorMoreItems,
		}];
		const mobileMoreItems = visitorMoreItems.filter((item) => !dockIds.has(item.id));
		const mobileDrawer: PakkiNavItem[] = [
			...primary.filter((item) => !dockIds.has(item.id)),
			{
				id: PAKKI_NAV_MORE_FOLDER_ID,
				label: i18n.ts.more,
				icon: 'ti ti-dots',
				group: 'more',
				children: mobileMoreItems,
			},
		];
		return {
			primary,
			secondary,
			mobileDrawer,
			hasSecondaryUnread: false,
		};
	}

	const chatAvailable = checkUserChatAvailable(currentUser);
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
			indicated: Boolean(currentUser.hasUnreadChatMessages || currentUser.hasUnreadDirectMessages),
		}] : []),
		{ id: 'profile', label: i18n.ts.profile, icon: 'ti ti-user', to: `/@${currentUser.username}` },
		{ id: 'lists', label: i18n.ts.lists, icon: 'ti ti-list', to: '/my/lists', group: 'feeds' },
		{ id: 'antennas', label: i18n.ts.antennas, icon: 'ti ti-antenna', to: '/my/antennas', group: 'feeds' },
		{ id: 'clips', label: i18n.ts.clip, icon: 'ti ti-paperclip', to: '/my/clips', group: 'more' },
		{ id: 'favorites', label: i18n.ts.favorites, icon: 'ti ti-star', to: '/my/favorites', group: 'more' },
		{ id: 'channels', label: i18n.ts.channel, icon: 'ti ti-device-tv', to: '/channels', group: 'more' },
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
		{ id: 'search', label: i18n.ts.search, icon: 'ti ti-search', to: '/search', group: 'personal' },
		{
			id: 'announcements',
			label: i18n.ts.announcements,
			icon: 'ti ti-speakerphone',
			to: '/announcements',
			indicated: hasAnnouncement,
			group: 'personal',
		},
		{ id: 'games', label: i18n.ts._pakki.games, icon: 'ti ti-device-gamepad-2', to: '/games', group: 'more' },
		{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about', group: 'more' },
		{ id: 'clearCache', label: i18n.ts.clearCache, icon: 'ti ti-trash', actionId: 'clearCache', group: 'personal' },
	];

	const byId = new Map(catalog.map((item) => [item.id, item]));
	const sourceIds = Array.isArray(customPrimaryIds) ? customPrimaryIds : DEFAULT_PAKKI_PRIMARY_NAV_IDS;
	const primaryIds: string[] = [];
	const seen = new Set<string>();
	for (const id of sourceIds) {
		if (id !== PAKKI_NAV_MORE_FOLDER_ID && !seen.has(id) && byId.has(id)) {
			seen.add(id);
			primaryIds.push(id);
		}
	}
	if (!seen.has('timeline') && byId.has('timeline')) {
		primaryIds.unshift('timeline');
		seen.add('timeline');
	}

	const rawMoreIds = Array.isArray(customMoreIds) ? customMoreIds : DEFAULT_PAKKI_MORE_NAV_IDS;
	const orderedMoreIds: string[] = [];
	const seenMore = new Set<string>();
	for (const id of rawMoreIds) {
		if (id !== PAKKI_NAV_MORE_FOLDER_ID && id !== 'timeline' && !seenMore.has(id) && byId.has(id)) {
			seenMore.add(id);
			orderedMoreIds.push(id);
		}
	}

	const primary = primaryIds.map((id) => byId.get(id)!);
	const secondaryMoreChildren = orderedMoreIds
		.filter((id) => !seen.has(id))
		.map((id) => byId.get(id)!);
	const secondaryMoreSet = new Set(secondaryMoreChildren.map((item) => item.id));
	const secondaryMoreFolder: PakkiNavItem = {
		id: PAKKI_NAV_MORE_FOLDER_ID,
		label: i18n.ts.more,
		icon: 'ti ti-dots',
		indicated: secondaryMoreChildren.some((item) => Boolean(item.indicated)),
		group: 'more',
		children: secondaryMoreChildren,
	};
	const baseSecondary = catalog.filter((item) => !seen.has(item.id) && !secondaryMoreSet.has(item.id));
	const defaultSecondary = insertMoreFolderBeforeClearCache(baseSecondary, secondaryMoreFolder);
	const secondary = resolveOrderedNavList(defaultSecondary, customDrawerIds);

	const dockIds = getMobileDockNavIds(currentUser);
	const mobileMoreChildren = orderedMoreIds
		.filter((id) => !dockIds.has(id))
		.map((id) => byId.get(id)!);
	const mobileMoreSet = new Set(mobileMoreChildren.map((item) => item.id));
	const mobileMoreFolder: PakkiNavItem = {
		id: PAKKI_NAV_MORE_FOLDER_ID,
		label: i18n.ts.more,
		icon: 'ti ti-dots',
		indicated: mobileMoreChildren.some((item) => Boolean(item.indicated)),
		group: 'more',
		children: mobileMoreChildren,
	};
	const allNonPrimary = catalog.filter((item) => !seen.has(item.id));
	const baseMobileDrawer = [...primary, ...allNonPrimary].filter((item) => !dockIds.has(item.id) && !mobileMoreSet.has(item.id));
	const defaultMobileDrawer = insertMoreFolderBeforeClearCache(baseMobileDrawer, mobileMoreFolder);
	const mobileDrawer = resolveOrderedNavList(defaultMobileDrawer, customDrawerIds);
	const hasSecondaryUnread = secondary.some((item) => Boolean(item.indicated));

	return {
		primary,
		secondary,
		mobileDrawer,
		hasSecondaryUnread,
	};
}

export function buildTimelineTabs(
	currentUser: AccountWithToken | null = getAccount(),
	customKeys?: readonly PakkiTimelineSrc[],
	eventTabOverride?: ActiveEventTabConfig | null,
): PakkiTimelineTab[] {
	const inst = getInstance();
	const rawEventTab = eventTabOverride !== undefined ? eventTabOverride : (inst.activeEventTab ?? null);
	const visibleEventTab = isEventTabVisibleForUser(rawEventTab, {
		signedIn: currentUser != null,
		isLocalUser: currentUser != null,
	}) ? rawEventTab : null;

	const eventPrefix: PakkiTimelineTab[] = visibleEventTab ? [{
		key: TIMELINE_EVENT_TAB_KEY,
		label: i18n.ts._eventTab.defaultTabLabel,
		icon: '',
		svgPath: resolveEventTabSvgPath(visibleEventTab.icon),
		hideLabel: false,
		nonSortable: true,
	}] : [];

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

	const filteredCustomKeys = Array.isArray(customKeys)
		? customKeys.filter((k) => k !== TIMELINE_EVENT_TAB_KEY)
		: undefined;

	if (!currentUser) {
		return [...eventPrefix, ...resolveOrderedNavList(basicTabs, filteredCustomKeys)];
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

	const pinnedChannelTabs: PakkiTimelineTab[] = getPref('pinnedChannels').map((channel) => ({
		key: `channel:${channel.id}` as PakkiTimelineSrc,
		label: channel.name,
		icon: 'ti ti-device-tv',
	}));

	const orderedTabs = resolveOrderedNavList([...basicTabs, ...pinnedListTabs, ...pinnedAntennaTabs, ...pinnedChannelTabs], filteredCustomKeys);
	return [...eventPrefix, ...orderedTabs];
}
