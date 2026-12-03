/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { BasicTimelineType } from '@/timelines.js';
import type { PakkiNavGroup, PakkiNavItem, PakkiTimelineSrc, PakkiTimelineTab } from './types.js';
import { basicTimelineIconClass } from '@/timelines.js';
import { instance } from '@/instance.js';
import { canAccessDirectMessages } from '@/utility/direct-message.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

export const DEFAULT_PAKKI_PRIMARY_NAV_IDS = ['timeline', 'explore', 'notifications', 'chat', 'profile'] as const;

export const PAKKI_NAV_DND_MIME = 'application/x-pakki-nav-item';

export type PakkiNavDragPayload = {
	source: 'primary' | 'secondary';
	id: string;
};

export function hasPakkiNavDragPayload(dataTransfer: DataTransfer | null | undefined): boolean {
	if (!dataTransfer) return false;
	const types = Array.from(dataTransfer.types ?? []);
	return types.includes(PAKKI_NAV_DND_MIME) || types.includes('text/plain');
}

export function encodePakkiNavDragPayload(
	dataTransfer: DataTransfer | null | undefined,
	payload: PakkiNavDragPayload,
): void {
	if (!dataTransfer) return;
	const serialized = JSON.stringify(payload);
	dataTransfer.effectAllowed = 'move';
	dataTransfer.setData(PAKKI_NAV_DND_MIME, serialized);
	dataTransfer.setData('text/plain', serialized);
}

export function decodePakkiNavDragPayload(
	dataTransfer: DataTransfer | null | undefined,
): PakkiNavDragPayload | null {
	if (!dataTransfer) return null;
	const raw = dataTransfer.getData(PAKKI_NAV_DND_MIME) || dataTransfer.getData('text/plain');
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<PakkiNavDragPayload>;
		if ((parsed.source === 'primary' || parsed.source === 'secondary') && typeof parsed.id === 'string' && parsed.id.length > 0) {
			return { source: parsed.source, id: parsed.id };
		}
	} catch {
	}
	return null;
}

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

export function buildNavItems(
	currentUser: typeof $i = $i,
	customPrimaryIds: readonly string[] | null | undefined = prefer.r.pakkiNavPrimaryIds?.value,
): {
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

	const chatAvailable = canAccessDirectMessages(currentUser, instance.federation);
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
	const hasSecondaryUnread = secondary.some((item) => Boolean(item.indicated));

	return {
		primary,
		secondary,
		hasSecondaryUnread,
	};
}

export function buildTimelineTabs(currentUser: typeof $i = $i): PakkiTimelineTab[] {
	const basicTabs: PakkiTimelineTab[] = (['home', 'local', 'global'] as const)
		.filter((tl) => {
			if (tl === 'home') return currentUser != null;
			if (tl === 'local') return currentUser ? Boolean(currentUser.policies?.ltlAvailable) : Boolean(instance.policies?.ltlAvailable);
			return currentUser ? Boolean(currentUser.policies?.gtlAvailable) : Boolean(instance.policies?.gtlAvailable);
		})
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
