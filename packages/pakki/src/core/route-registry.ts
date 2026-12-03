/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type PakkiRouteOwnership = 'pakki' | 'sub-boot' | 'universal-fallback';

export type PakkiNativeRouteId =
	| 'timeline'
	| 'explore'
	| 'search'
	| 'tags'
	| 'user-tags'
	| 'notifications'
	| 'chat'
	| 'pages-list'
	| 'page-view'
	| 'page-editor'
	| 'note'
	| 'user'
	| 'announcements'
	| 'follow-requests'
	| 'drive'
	| 'lists'
	| 'antennas'
	| 'clips'
	| 'favorites'
	| 'instance-info'
	| 'settings'
	| 'about';

export type ResolvedPakkiRoute =
	| {
		kind: 'pakki';
		id: PakkiNativeRouteId;
		pathname: string;
		peerRoot: boolean;
		requiresAuth: boolean;
		params: Record<string, string>;
	}
	| {
		kind: 'sub-boot' | 'universal-fallback';
		pathname: string;
		peerRoot: false;
		requiresAuth: false;
		params: Record<string, string>;
	};

const SUB_BOOT_PREFIXES = [
	'/share',
	'/auth',
	'/miauth',
	'/oauth',
	'/signup',
	'/signup-complete',
	'/verify-email',
	'/install-extensions',
];

function normalizePathname(rawPathname: string): string {
	const collapsed = rawPathname.replace(/\/+/g, '/');
	if (collapsed.length > 1 && collapsed.endsWith('/')) {
		return collapsed.slice(0, -1);
	}
	return collapsed || '/';
}

export function parsePakkiUrl(fullPath: string): URL {
	const trimmed = fullPath.trim();
	const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
	return new URL(withSlash, 'http://pakki.local');
}

function matchesPrefix(pathname: string, prefix: string): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function safeDecode(segment: string): string {
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

export function resolvePakkiRoute(fullPath: string): ResolvedPakkiRoute {
	const url = parsePakkiUrl(fullPath);
	const pathname = normalizePathname(url.pathname);

	if (SUB_BOOT_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix))) {
		return {
			kind: 'sub-boot',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: {},
		};
	}

	if (pathname === '/' || pathname === '/timeline') {
		return {
			kind: 'pakki',
			id: 'timeline',
			pathname,
			peerRoot: true,
			requiresAuth: true,
			params: {},
		};
	}

	const listTimelineMatch = /^\/timeline\/list\/([^/]+)$/.exec(pathname);
	if (listTimelineMatch) {
		return {
			kind: 'pakki',
			id: 'lists',
			pathname,
			peerRoot: false,
			requiresAuth: true,
			params: { listId: safeDecode(listTimelineMatch[1]), mode: 'timeline' },
		};
	}

	const antennaTimelineMatch = /^\/timeline\/antenna\/([^/]+)$/.exec(pathname);
	if (antennaTimelineMatch) {
		return {
			kind: 'pakki',
			id: 'antennas',
			pathname,
			peerRoot: false,
			requiresAuth: true,
			params: { antennaId: safeDecode(antennaTimelineMatch[1]), mode: 'timeline' },
		};
	}

	if (matchesPrefix(pathname, '/explore')) {
		const tabMatch = /^\/explore\/([^/]+)$/.exec(pathname);
		return {
			kind: 'pakki',
			id: 'explore',
			pathname,
			peerRoot: pathname === '/explore',
			requiresAuth: false,
			params: tabMatch ? { tab: safeDecode(tabMatch[1]) } : {},
		};
	}

	if (matchesPrefix(pathname, '/search')) {
		return {
			kind: 'pakki',
			id: 'search',
			pathname,
			peerRoot: pathname === '/search',
			requiresAuth: false,
			params: {},
		};
	}

	const tagMatch = /^\/tags\/(.+)$/.exec(pathname);
	if (tagMatch) {
		return {
			kind: 'pakki',
			id: 'tags',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: { tag: safeDecode(tagMatch[1]) },
		};
	}

	const userTagMatch = /^\/user-tags\/(.+)$/.exec(pathname);
	if (userTagMatch) {
		return {
			kind: 'pakki',
			id: 'user-tags',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: { tag: safeDecode(userTagMatch[1]) },
		};
	}

	if (pathname === '/notifications' || pathname === '/my/notifications') {
		return {
			kind: 'pakki',
			id: 'notifications',
			pathname,
			peerRoot: true,
			requiresAuth: true,
			params: {},
		};
	}

	if (matchesPrefix(pathname, '/chat')) {
		const chatUserMatch = /^\/chat\/user\/([^/]+)$/.exec(pathname);
		if (chatUserMatch) {
			return { kind: 'pakki', id: 'chat', pathname, peerRoot: false, requiresAuth: true, params: { kind: 'user', userId: safeDecode(chatUserMatch[1]) } };
		}
		const chatRoomMatch = /^\/chat\/room\/([^/]+)$/.exec(pathname);
		if (chatRoomMatch) {
			return { kind: 'pakki', id: 'chat', pathname, peerRoot: false, requiresAuth: true, params: { kind: 'room', roomId: safeDecode(chatRoomMatch[1]) } };
		}
		const chatDirectMatch = /^\/chat\/direct\/([^/]+)$/.exec(pathname);
		if (chatDirectMatch) {
			return { kind: 'pakki', id: 'chat', pathname, peerRoot: false, requiresAuth: true, params: { kind: 'direct', participants: safeDecode(chatDirectMatch[1]) } };
		}
		const chatMsgMatch = /^\/chat\/messages\/([^/]+)$/.exec(pathname);
		if (chatMsgMatch) {
			return { kind: 'pakki', id: 'chat', pathname, peerRoot: false, requiresAuth: true, params: { kind: 'message', messageId: safeDecode(chatMsgMatch[1]) } };
		}
		return {
			kind: 'pakki',
			id: 'chat',
			pathname,
			peerRoot: pathname === '/chat',
			requiresAuth: true,
			params: { kind: 'home' },
		};
	}

	if (pathname === '/pages' || pathname === '/my/pages') {
		return {
			kind: 'pakki',
			id: 'pages-list',
			pathname,
			peerRoot: true,
			requiresAuth: pathname === '/my/pages',
			params: pathname === '/my/pages' ? { tab: 'my' } : {},
		};
	}

	const editPageMatch = /^\/pages\/edit\/([^/]+)$/.exec(pathname) ?? /^\/page-editor\/([^/]+)$/.exec(pathname);
	if (pathname === '/pages/new' || matchesPrefix(pathname, '/pages/edit') || matchesPrefix(pathname, '/page-editor')) {
		return {
			kind: 'pakki',
			id: 'page-editor',
			pathname,
			peerRoot: false,
			requiresAuth: true,
			params: editPageMatch ? { pageId: safeDecode(editPageMatch[1]) } : {},
		};
	}

	const userPageMatch = /^\/@([^/]+)\/pages\/(.+)$/.exec(pathname);
	if (userPageMatch) {
		return {
			kind: 'pakki',
			id: 'page-view',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: {
				username: safeDecode(userPageMatch[1]),
				pageName: safeDecode(userPageMatch[2]),
			},
		};
	}

	const noteMatch = /^\/notes\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
	if (noteMatch) {
		return {
			kind: 'pakki',
			id: 'note',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: {
				noteId: safeDecode(noteMatch[1]),
				...(noteMatch[2] ? { tab: safeDecode(noteMatch[2]) } : {}),
			},
		};
	}

	const userMatch = /^\/@([^/]+)(?:\/(.+))?$/.exec(pathname);
	if (userMatch) {
		return {
			kind: 'pakki',
			id: 'user',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: {
				acct: safeDecode(userMatch[1]),
				...(userMatch[2] ? { tab: safeDecode(userMatch[2]) } : {}),
			},
		};
	}

	if (matchesPrefix(pathname, '/announcements')) {
		const idMatch = /^\/announcements\/([^/]+)$/.exec(pathname);
		return {
			kind: 'pakki',
			id: 'announcements',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: idMatch ? { announcementId: safeDecode(idMatch[1]) } : {},
		};
	}

	if (pathname === '/follow-requests' || pathname === '/my/follow-requests') {
		return {
			kind: 'pakki',
			id: 'follow-requests',
			pathname,
			peerRoot: false,
			requiresAuth: true,
			params: {},
		};
	}

	if (matchesPrefix(pathname, '/drive') || matchesPrefix(pathname, '/my/drive')) {
		const folderMatch = /^\/(?:my\/)?drive\/folder\/([^/]+)$/.exec(pathname);
		const fileMatch = /^\/(?:my\/)?drive\/file\/([^/]+)$/.exec(pathname);
		return {
			kind: 'pakki',
			id: 'drive',
			pathname,
			peerRoot: false,
			requiresAuth: true,
			params: folderMatch
				? { folderId: safeDecode(folderMatch[1]) }
				: fileMatch
					? { fileId: safeDecode(fileMatch[1]) }
					: {},
		};
	}

	if (matchesPrefix(pathname, '/my/lists') || /^\/list\/[^/]+$/.test(pathname)) {
		const listMatch = /^\/(?:my\/lists|list)\/([^/]+)$/.exec(pathname);
		return {
			kind: 'pakki',
			id: 'lists',
			pathname,
			peerRoot: false,
			requiresAuth: true,
			params: listMatch ? { listId: safeDecode(listMatch[1]) } : {},
		};
	}

	if (matchesPrefix(pathname, '/my/antennas')) {
		const antennaMatch = /^\/my\/antennas\/([^/]+)$/.exec(pathname);
		return {
			kind: 'pakki',
			id: 'antennas',
			pathname,
			peerRoot: false,
			requiresAuth: true,
			params: antennaMatch ? { antennaId: safeDecode(antennaMatch[1]) } : {},
		};
	}

	if (matchesPrefix(pathname, '/my/clips') || /^\/clips\/[^/]+$/.test(pathname)) {
		const clipMatch = /^\/clips\/([^/]+)$/.exec(pathname);
		return {
			kind: 'pakki',
			id: 'clips',
			pathname,
			peerRoot: false,
			requiresAuth: pathname === '/my/clips',
			params: clipMatch ? { clipId: safeDecode(clipMatch[1]) } : {},
		};
	}

	if (pathname === '/my/favorites') {
		return {
			kind: 'pakki',
			id: 'favorites',
			pathname,
			peerRoot: false,
			requiresAuth: true,
			params: {},
		};
	}

	const instanceMatch = /^\/instance-info\/([^/]+)$/.exec(pathname);
	if (instanceMatch) {
		return {
			kind: 'pakki',
			id: 'instance-info',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: {
				host: safeDecode(instanceMatch[1]),
			},
		};
	}

	if (
		matchesPrefix(pathname, '/settings')
		|| pathname === '/profile'
		|| pathname === '/privacy'
		|| pathname === '/accounts'
		|| pathname === '/mute-block'
		|| pathname === '/security'
		|| pathname === '/preferences'
	) {
		const sectionMatch = /^\/settings\/(.+)$/.exec(pathname);
		const section = sectionMatch ? safeDecode(sectionMatch[1]) : pathname.slice(1);
		return {
			kind: 'pakki',
			id: 'settings',
			pathname,
			peerRoot: pathname === '/settings',
			requiresAuth: true,
			params: section && section !== 'settings' ? { section } : {},
		};
	}

	if (matchesPrefix(pathname, '/about') || pathname === '/about-misskey' || pathname === '/contact') {
		return {
			kind: 'pakki',
			id: 'about',
			pathname,
			peerRoot: false,
			requiresAuth: false,
			params: {},
		};
	}

	return {
		kind: 'universal-fallback',
		pathname,
		peerRoot: false,
		requiresAuth: false,
		params: {},
	};
}

export function buildUniversalFallbackUrl(fullPath: string): string {
	const url = parsePakkiUrl(fullPath);
	url.searchParams.delete('pakki');
	url.searchParams.set('ui', 'default');
	return `${url.pathname}${url.search}${url.hash}`;
}
