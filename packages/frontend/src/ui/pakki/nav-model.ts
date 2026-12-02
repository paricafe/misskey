/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { BasicTimelineType } from '@/timelines.js';
import type { PakkiNavItem, PakkiTimelineSrc, PakkiTimelineTab } from './types.js';
import { availableBasicTimelines, basicTimelineIconClass } from '@/timelines.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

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

export function buildNavItems(): {
	primary: PakkiNavItem[];
	secondary: PakkiNavItem[];
	hasSecondaryUnread: boolean;
} {
	if (!$i) {
		return {
			primary: [
				{ id: 'timeline', label: i18n.ts.timeline, icon: 'ti ti-home', to: '/', exact: true },
				{ id: 'explore', label: i18n.ts.explore, icon: 'ti ti-hash', to: '/explore' },
				{ id: 'search', label: i18n.ts.search, icon: 'ti ti-search', to: '/search' },
				{ id: 'announcements', label: i18n.ts.announcements, icon: 'ti ti-speakerphone', to: '/announcements' },
				{ id: 'channels', label: i18n.ts.channel, icon: 'ti ti-device-tv', to: '/channels' },
				{ id: 'gallery', label: i18n.ts.gallery, icon: 'ti ti-icons', to: '/gallery' },
				{ id: 'pages', label: i18n.ts.pages, icon: 'ti ti-news', to: '/pages' },
			],
			secondary: [
				{ id: 'play', label: 'Play', icon: 'ti ti-player-play', to: '/play' },
				{ id: 'games', label: 'Misskey Games', icon: 'ti ti-device-gamepad', to: '/games' },
				{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about' },
				{ id: 'tools', label: i18n.ts.tools, icon: 'ti ti-tool', actionId: 'tools' },
			],
			hasSecondaryUnread: false,
		};
	}

	const chatAvailable = $i.policies.chatAvailability !== 'unavailable';
	const isMod = Boolean($i.isAdmin || $i.isModerator);
	const notifBadge = formatBadgeCount($i.unreadNotificationsCount);

	const primary: PakkiNavItem[] = [
		{ id: 'timeline', label: i18n.ts.timeline, icon: 'ti ti-home', to: '/', exact: true },
		{ id: 'explore', label: i18n.ts.explore, icon: 'ti ti-hash', to: '/explore' },
		{
			id: 'notifications',
			label: i18n.ts.notifications,
			icon: 'ti ti-bell',
			to: '/my/notifications',
			indicated: Boolean($i.hasUnreadNotification),
			badge: notifBadge || undefined,
		},
		...(chatAvailable ? [{
			id: 'chat',
			label: i18n.ts.directMessage_short,
			icon: 'ti ti-messages',
			to: '/chat',
			indicated: Boolean($i.hasUnreadChatMessages),
		}] : []),
		{ id: 'clips', label: i18n.ts.clip, icon: 'ti ti-paperclip', to: '/my/clips' },
		{ id: 'lists', label: i18n.ts.lists, icon: 'ti ti-list', to: '/my/lists' },
		{ id: 'antennas', label: i18n.ts.antennas, icon: 'ti ti-antenna', to: '/my/antennas' },
		{ id: 'channels', label: i18n.ts.channel, icon: 'ti ti-device-tv', to: '/channels' },
		{ id: 'drive', label: i18n.ts.drive, icon: 'ti ti-cloud', to: '/my/drive' },
		{ id: 'profile', label: i18n.ts.profile, icon: 'ti ti-user', to: `/@${$i.username}` },
		...(isMod ? [{ id: 'admin', label: i18n.ts.controlPanel, icon: 'ti ti-dashboard', to: '/admin' }] : []),
		{ id: 'settings', label: i18n.ts.settings, icon: 'ti ti-settings', to: '/settings' },
	];

	const hasFollowReq = Boolean($i.hasPendingReceivedFollowRequest);
	const hasAnnouncement = Boolean($i.hasUnreadAnnouncement);

	const secondary: PakkiNavItem[] = [
		{ id: 'search', label: i18n.ts.search, icon: 'ti ti-search', to: '/search' },
		{ id: 'lookup', label: i18n.ts.lookup, icon: 'ti ti-world-search', actionId: 'lookup' },
		{
			id: 'announcements',
			label: i18n.ts.announcements,
			icon: 'ti ti-speakerphone',
			to: '/announcements',
			indicated: hasAnnouncement,
		},
		{
			id: 'followRequests',
			label: i18n.ts.followRequests,
			icon: 'ti ti-user-plus',
			to: '/my/follow-requests',
			indicated: hasFollowReq,
		},
		{ id: 'favorites', label: i18n.ts.favorites, icon: 'ti ti-star', to: '/my/favorites' },
		{ id: 'pages', label: i18n.ts.pages, icon: 'ti ti-news', to: '/pages' },
		{ id: 'gallery', label: i18n.ts.gallery, icon: 'ti ti-icons', to: '/gallery' },
		{ id: 'play', label: 'Play', icon: 'ti ti-player-play', to: '/play' },
		{ id: 'games', label: 'Misskey Games', icon: 'ti ti-device-gamepad', to: '/games' },
		{ id: 'achievements', label: i18n.ts.achievements, icon: 'ti ti-medal', to: '/my/achievements' },
		{ id: 'qr', label: i18n.ts.qr, icon: 'ti ti-qrcode', to: '/qr' },
		{ id: 'about', label: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', to: '/about' },
		{ id: 'tools', label: i18n.ts.tools, icon: 'ti ti-tool', actionId: 'tools' },
		{ id: 'launchPad', label: i18n.ts.more, icon: 'ti ti-grid-dots', actionId: 'launchPad' },
		{ id: 'clearCache', label: i18n.ts.clearCache, icon: 'ti ti-trash', actionId: 'clearCache' },
	];

	return {
		primary,
		secondary,
		hasSecondaryUnread: hasFollowReq || hasAnnouncement,
	};
}

export function buildTimelineTabs(): PakkiTimelineTab[] {
	const pinnedTabs: PakkiTimelineTab[] = $i
		? prefer.r.pinnedUserLists.value.map((list) => ({
			key: `list:${list.id}` as PakkiTimelineSrc,
			label: list.name,
			icon: 'ti ti-star',
		}))
		: [];

	const basicTabs: PakkiTimelineTab[] = availableBasicTimelines().map((tl) => ({
		key: tl,
		label: getBasicTimelineLabel(tl),
		icon: basicTimelineIconClass(tl),
	}));

	return [...pinnedTabs, ...basicTabs];
}
