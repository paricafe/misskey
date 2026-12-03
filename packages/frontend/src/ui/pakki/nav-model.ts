/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { BasicTimelineType } from '@/timelines.js';
import type { PakkiNavGroup, PakkiNavItem, PakkiTimelineSrc, PakkiTimelineTab } from './types.js';
import { availableBasicTimelines, basicTimelineIconClass } from '@/timelines.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

const NAV_GROUP_ORDER: readonly PakkiNavGroup[] = ['feeds', 'personal', 'more'];

export function groupSecondaryNavItems(items: readonly PakkiNavItem[]): PakkiNavItem[][] {
	return NAV_GROUP_ORDER
		.map((group) => items.filter((item) => (item.group ?? 'more') === group))
		.filter((bucket) => bucket.length > 0);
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

function formatBadgeCount(count: number): string {
	if (count <= 0) return '';
	return count > 99 ? '99+' : String(count);
}

export function buildNavItems(currentUser: typeof $i = $i): {
	primary: PakkiNavItem[];
	secondary: PakkiNavItem[];
	hasSecondaryUnread: boolean;
} {
	if (!currentUser) {
		return {
			primary: [
				{ id: 'timeline', label: i18n.ts.timeline, icon: 'ti ti-home', to: '/', exact: true },
				{ id: 'explore', label: i18n.ts.explore, icon: 'ti ti-hash', to: '/explore' },
				{ id: 'search', label: i18n.ts.search, icon: 'ti ti-search', to: '/search' },
				{ id: 'announcements', label: i18n.ts.announcements, icon: 'ti ti-speakerphone', to: '/announcements' },
			],
			secondary: [
				{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about', group: 'more' },
			],
			hasSecondaryUnread: false,
		};
	}

	const chatAvailable = currentUser.policies.chatAvailability !== 'unavailable';
	const isMod = Boolean(currentUser.isAdmin || currentUser.isModerator);
	const notifBadge = formatBadgeCount(currentUser.unreadNotificationsCount);

	const primary: PakkiNavItem[] = [
		{ id: 'timeline', label: i18n.ts.timeline, icon: 'ti ti-home', to: '/', exact: true },
		{ id: 'explore', label: i18n.ts.explore, icon: 'ti ti-hash', to: '/explore' },
		{
			id: 'notifications',
			label: i18n.ts.notifications,
			icon: 'ti ti-bell',
			to: '/my/notifications',
			indicated: Boolean(currentUser.hasUnreadNotification),
			badge: notifBadge || undefined,
		},
		...(chatAvailable ? [{
			id: 'chat',
			label: i18n.ts.directMessage_short,
			icon: 'ti ti-messages',
			to: '/chat',
			indicated: Boolean(currentUser.hasUnreadChatMessages),
		}] : []),
		{ id: 'profile', label: i18n.ts.profile, icon: 'ti ti-user', to: `/@${currentUser.username}` },
	];

	const hasFollowReq = Boolean(currentUser.hasPendingReceivedFollowRequest);
	const hasAnnouncement = Boolean(currentUser.hasUnreadAnnouncement);

	const secondary: PakkiNavItem[] = [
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

	return {
		primary,
		secondary,
		hasSecondaryUnread: hasFollowReq || hasAnnouncement,
	};
}

export function buildTimelineTabs(currentUser: typeof $i = $i): PakkiTimelineTab[] {
	const basicTabs: PakkiTimelineTab[] = availableBasicTimelines()
		.filter((tl) => tl !== 'social')
		.map((tl) => ({
			key: tl,
			label: getBasicTimelineLabel(tl),
			icon: basicTimelineIconClass(tl),
		}));

	if (!currentUser) {
		return basicTabs;
	}

	const pinnedListTabs: PakkiTimelineTab[] = prefer.r.pinnedUserLists.value.map((list) => ({
		key: `list:${list.id}` as PakkiTimelineSrc,
		label: list.name,
		icon: 'ti ti-list',
	}));

	const pinnedAntennaTabs: PakkiTimelineTab[] = prefer.r.pinnedAntennas.value.map((antenna) => ({
		key: `antenna:${antenna.id}` as PakkiTimelineSrc,
		label: antenna.name,
		icon: 'ti ti-antenna',
	}));

	return [...basicTabs, ...pinnedListTabs, ...pinnedAntennaTabs];
}
