/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { host as localHost } from '@@/js/config.js';
import { pakkiApi } from '../../core/api-client.js';
import { findPakkiUserByAcct, getPakkiTimelineCacheVersion, ingestPakkiNotes, ingestPakkiUsers } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { usePakkiProfileArrival } from '../../ui/pakki-profile-motion.js';
import { historyKey } from '../../ui/pakki-profile-origin.js';
import { PakkiTabDeck } from '../../ui/PakkiTabDeck.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { acct as formatAcct, decodePathSegment, stripQueryAndHash, usePakkiPageMetadata } from '../shared/route-url.js';
import { PakkiProfileHeading, PakkiUserHomeTab } from './PakkiUserHomeTab.js';
import {
	PakkiUserPaneContext,
	PakkiUserTabs,
	isPakkiUserDeleted,
	isPakkiUserReactionsVisibleForMe,
	resolvePakkiUserViewer,
} from './PakkiUserTabs.js';
import styles from './pakki-user.module.scss';
import type { PakkiPaginatorSnapshot } from '../shared/use-pakki-paginator.js';
import type { PakkiUserNotesSubTab, PakkiUserPageViewer, PakkiUserSavedNoteFeed, PakkiUserSavedSession, PakkiUserTabKey } from './PakkiUserTabs.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiPageMetadata } from '../../ui/PakkiPageHeader.js';
import type { CSSProperties } from 'react';

export const REMOVED_USER_TABS = new Set(['files', 'activity']);
export const PAKKI_EXCLUDED_USER_TABS = new Set(['achievements', 'pages', 'flashs', 'gallery']);

const SUPPORTED_USER_TABS = new Set<PakkiUserTabKey>([
	'overview',
	'notes',
	'reactions',
	'clips',
	'lists',
	'raw',
]);

export type PakkiUserLoadErrorKind = 'notFound' | 'error' | null;

const NO_SUCH_USER_ERROR_IDS = new Set([
	'4362f8dc-731f-4ad8-a694-be5a88922a24',
]);

export function parsePakkiUserAcct(rawAcct: string): { username: string; host: string | null } {
	const decoded = decodePathSegment(rawAcct).trim();
	const parsed = Misskey.acct.parse(decoded);
	return {
		username: parsed.username,
		host: parsed.host ?? null,
	};
}

export function resolvePakkiUserTab(rawPage?: string | null): PakkiUserTabKey {
	if (!rawPage || rawPage === 'home' || rawPage === 'overview') {
		return 'overview';
	}
	if (REMOVED_USER_TABS.has(rawPage) || PAKKI_EXCLUDED_USER_TABS.has(rawPage)) {
		return 'overview';
	}
	if (SUPPORTED_USER_TABS.has(rawPage as PakkiUserTabKey)) {
		return rawPage as PakkiUserTabKey;
	}
	return 'overview';
}

export function isMissingUserError(err: unknown): boolean {
	if (err instanceof Error && /\b404\b/.test(err.message)) {
		return true;
	}
	if (!err || typeof err !== 'object') return false;
	const candidate = err as {
		id?: unknown;
		code?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		info?: { id?: unknown; code?: unknown };
	};
	const id = typeof candidate.id === 'string'
		? candidate.id
		: typeof candidate.info?.id === 'string'
			? candidate.info.id
			: null;
	const code = typeof candidate.code === 'string'
		? candidate.code
		: typeof candidate.info?.code === 'string'
			? candidate.info.code
			: null;

	if (code === 'NO_SUCH_USER') return true;
	if (id && NO_SUCH_USER_ERROR_IDS.has(id)) return true;
	if (candidate.status === 404 || candidate.statusCode === 404 || candidate.httpStatusCode === 404) return true;
	return false;
}

export function usePakkiUserLoader(acct: string, restoredUser?: Misskey.entities.UserDetailed | null) {
	const bridge = useOptionalPakkiBridge();
	const parsedAcct = useMemo(() => parsePakkiUserAcct(acct), [acct]);
	const getServerContextUser = bridge?.actions.getServerContextUser;
	const preserveInitialRef = useRef(restoredUser != null);

	const [initialContextUser] = useState<Misskey.entities.UserDetailed | null>(() => {
		if (!parsedAcct.username) return null;
		if (
			restoredUser
			&& restoredUser.username.toLowerCase() === parsedAcct.username.toLowerCase()
			&& (restoredUser.host ?? null) === parsedAcct.host
		) {
			return restoredUser;
		}
		const ctxUser = getServerContextUser?.(parsedAcct.username, parsedAcct.host) ?? null;
		if (
			ctxUser
			&& ctxUser.username.toLowerCase() === parsedAcct.username.toLowerCase()
			&& (ctxUser.host ?? null) === parsedAcct.host
		) {
			return ctxUser;
		}
		return null;
	});

	const [user, setUserState] = useState<Misskey.entities.UserDetailed | null>(initialContextUser);
	const [loading, setLoading] = useState<boolean>(() => Boolean(parsedAcct.username) && initialContextUser == null);
	const [errorKind, setErrorKind] = useState<PakkiUserLoadErrorKind>(() => (parsedAcct.username ? null : 'notFound'));

	const userRef = useRef(user);
	userRef.current = user;
	const mountedRef = useRef(true);
	const requestGenRef = useRef(0);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			requestGenRef.current += 1;
		};
	}, []);

	useEffect(() => {
		if (initialContextUser) {
			ingestPakkiUsers([initialContextUser]);
			if (initialContextUser.pinnedNotes?.length) {
				ingestPakkiNotes(initialContextUser.pinnedNotes);
			}
		}
	}, [initialContextUser]);

	const fetchUser = useCallback(async (opts?: { preserveExisting?: boolean }): Promise<void> => {
		const gen = ++requestGenRef.current;
		if (!parsedAcct.username) {
			setUserState(null);
			setLoading(false);
			setErrorKind('notFound');
			return;
		}

		let hydrated = opts?.preserveExisting ? userRef.current : null;
		if (!hydrated) {
			const ctxUser = getServerContextUser?.(parsedAcct.username, parsedAcct.host) ?? null;
			if (
				ctxUser
				&& ctxUser.username.toLowerCase() === parsedAcct.username.toLowerCase()
				&& (ctxUser.host ?? null) === parsedAcct.host
			) {
				hydrated = ctxUser;
			}
		}

		if (hydrated) {
			ingestPakkiUsers([hydrated]);
			if (hydrated.pinnedNotes?.length) {
				ingestPakkiNotes(hydrated.pinnedNotes);
			}
			setUserState(hydrated);
			setLoading(false);
		} else {
			setUserState(null);
			setLoading(true);
		}
		setErrorKind(null);

		try {
			const res = await pakkiApi<Misskey.entities.UserDetailed>('users/show', {
				username: parsedAcct.username,
				host: parsedAcct.host,
			});
			if (!mountedRef.current || gen !== requestGenRef.current) return;
			ingestPakkiUsers([res]);
			if (res.pinnedNotes?.length) {
				ingestPakkiNotes(res.pinnedNotes);
			}
			setUserState(res);
			setLoading(false);
			setErrorKind(null);
		} catch (err) {
			if (!mountedRef.current || gen !== requestGenRef.current) return;
			const isLocal = parsedAcct.host == null || parsedAcct.host.toLowerCase() === localHost.toLowerCase();
			if (hydrated == null && isMissingUserError(err) && isLocal && parsedAcct.username.toLowerCase().startsWith('ch_')) {
				const channel = await pakkiApi<Misskey.entities.Channel>('channels/show', {
					handle: parsedAcct.username,
				}).catch(() => null);
				if (!mountedRef.current || gen !== requestGenRef.current) return;
				if (channel != null && bridge?.actions.navigate) {
					bridge.actions.navigate(`/channels/${channel.id}`, { mode: 'replace' });
					return;
				}
			}
			setLoading(false);
			if (hydrated != null) {
				return;
			}
			setErrorKind(isMissingUserError(err) ? 'notFound' : 'error');
		}
	}, [bridge, getServerContextUser, parsedAcct.host, parsedAcct.username]);

	useEffect(() => {
		const preserve = preserveInitialRef.current;
		preserveInitialRef.current = false;
		void fetchUser(preserve ? { preserveExisting: true } : undefined);
	}, [fetchUser]);

	const setUser = useCallback((next: Misskey.entities.UserDetailed | null) => {
		if (next) {
			ingestPakkiUsers([next]);
			if (next.pinnedNotes?.length) {
				ingestPakkiNotes(next.pinnedNotes);
			}
		}
		setUserState(next);
	}, []);

	const patchUser = useCallback((patch: Partial<Misskey.entities.UserDetailed>) => {
		setUserState((prev) => {
			if (!prev) return prev;
			const next = { ...prev, ...patch } as Misskey.entities.UserDetailed;
			ingestPakkiUsers([next]);
			return next;
		});
	}, []);

	const retry = useCallback(() => {
		void fetchUser();
	}, [fetchUser]);

	const refresh = useCallback(async () => {
		await fetchUser({ preserveExisting: true });
	}, [fetchUser]);

	return {
		parsedAcct,
		user,
		setUser,
		patchUser,
		loading,
		errorKind,
		retry,
		refresh,
	};
}

export function buildPakkiUserHeaderTabs({
	user,
	viewer,
	activeTab,
	devMode,
}: {
	user: Misskey.entities.UserDetailed | null;
	viewer: PakkiUserPageViewer | null;
	activeTab: PakkiUserTabKey;
	devMode?: boolean;
}): readonly PakkiTab<PakkiUserTabKey>[] {
	const tabs: PakkiTab<PakkiUserTabKey>[] = [
		{
			key: 'overview',
			title: pakkiI18n.ts.overview,
			icon: 'ti ti-home',
		},
		{
			key: 'notes',
			title: pakkiI18n.ts.notes,
			icon: 'ti ti-pencil',
		},
	];

	if (user && isPakkiUserReactionsVisibleForMe(user, viewer)) {
		tabs.push({
			key: 'reactions',
			title: pakkiI18n.ts.reaction,
			icon: 'ti ti-mood-happy',
		});
	}

	tabs.push({
		key: 'clips',
		title: pakkiI18n.ts.clips,
		icon: 'ti ti-paperclip',
	});

	tabs.push({
		key: 'lists',
		title: pakkiI18n.ts.lists,
		icon: 'ti ti-list',
	});

	if (devMode || activeTab === 'raw') {
		tabs.push({
			key: 'raw',
			title: pakkiI18n.ts._pakki.rawData,
			icon: 'ti ti-code',
		});
	}

	return tabs;
}

export type PakkiUserProfileReturn = {
	acctKey: string;
	cacheVersion: number;
	user: Misskey.entities.UserDetailed;
	activeTab: PakkiUserTabKey;
	subTabs: Partial<Record<PakkiUserTabKey, PakkiUserNotesSubTab>>;
	notes: Map<string, PakkiUserSavedNoteFeed>;
};

const MAX_SAVED_USER_PROFILES = 10;

export type PakkiUserPageProps = {
	acct: string;
	page?: string;
	savedProfiles?: Map<string, PakkiUserProfileReturn>;
	disableNotes?: boolean;
	className?: string;
	style?: CSSProperties;
};

export function PakkiUserPage(props: PakkiUserPageProps) {
	return h(PakkiUserPageInner, {
		key: props.acct,
		...props,
	});
}

function PakkiUserPageInner({
	acct,
	page,
	savedProfiles,
	disableNotes = false,
	className,
	style,
}: PakkiUserPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const noteCtx = usePakkiNoteContext();

	const acctKey = useMemo(() => {
		const p = parsePakkiUserAcct(acct);
		return `${p.username.toLowerCase()}@${(p.host ?? '').toLowerCase()}`;
	}, [acct]);

	const [savedReturn] = useState<PakkiUserProfileReturn | null>(() => {
		if (!savedProfiles) return null;
		const entry = savedProfiles.get(historyKey());
		if (!entry || entry.acctKey !== acctKey || entry.cacheVersion !== getPakkiTimelineCacheVersion()) {
			return null;
		}
		return entry;
	});

	const {
		parsedAcct,
		user,
		setUser,
		patchUser,
		loading,
		errorKind,
		retry,
		refresh,
	} = usePakkiUserLoader(acct, savedReturn?.user);

	const initialNotes = useMemo(() => new Map<PakkiUserNotesSubTab, PakkiPaginatorSnapshot<Misskey.entities.Note>>(), [user?.id]);
	const savedSession = useMemo<PakkiUserSavedSession | undefined>(() => (
		savedProfiles
			? { subTabs: { ...savedReturn?.subTabs }, notes: new Map(savedReturn?.notes) }
			: undefined
	), [savedProfiles, savedReturn]);
	const [activeTab, setActiveTab] = useState<PakkiUserTabKey>(() => (
		page != null ? resolvePakkiUserTab(page) : (savedReturn?.activeTab ?? resolvePakkiUserTab(page))
	));
	const latestUserRef = useRef(user);
	latestUserRef.current = user;
	const latestTabRef = useRef(activeTab);
	latestTabRef.current = activeTab;
	const mountedCacheVersionRef = useRef(getPakkiTimelineCacheVersion());

	useLayoutEffect(() => {
		if (!savedProfiles || !savedSession) return;
		const hKey = historyKey();
		const mountedCacheVersion = mountedCacheVersionRef.current;
		savedProfiles.delete(hKey);
		return () => {
			const currentUser = latestUserRef.current;
			if (!currentUser || mountedCacheVersion !== getPakkiTimelineCacheVersion()) return;
			savedProfiles.set(hKey, {
				acctKey,
				cacheVersion: mountedCacheVersion,
				user: currentUser,
				activeTab: latestTabRef.current,
				subTabs: savedSession.subTabs,
				notes: savedSession.notes,
			});
			while (savedProfiles.size > MAX_SAVED_USER_PROFILES) {
				const oldest = savedProfiles.keys().next().value;
				if (oldest === undefined) break;
				savedProfiles.delete(oldest);
			}
		};
	}, [acctKey, savedProfiles, savedSession]);
	const lastSelfNavigatedPathRef = useRef<string | null>(null);
	const prevSnapshotPathRef = useRef<string | undefined>(snapshot?.fullPath);

	useEffect(() => {
		setActiveTab(resolvePakkiUserTab(page));
	}, [page]);

	const viewer = resolvePakkiUserViewer(snapshot, noteCtx);
	const canonicalAcct = user
		? formatAcct(user)
		: (parsedAcct.host ? `${parsedAcct.username}@${parsedAcct.host}` : parsedAcct.username);

	useEffect(() => {
		if (!page || !canonicalAcct) return;
		const resolved = resolvePakkiUserTab(page);
		const isRedirectableFallback = (
			(REMOVED_USER_TABS.has(page) || PAKKI_EXCLUDED_USER_TABS.has(page) || (resolved === 'overview' && page !== 'home' && page !== 'overview'))
		);
		if (!isRedirectableFallback || !snapshot?.fullPath) return;
		const currentPathname = stripQueryAndHash(snapshot.fullPath);
		const overviewPath = `/@${canonicalAcct}`;
		if (currentPathname.startsWith('/@') && currentPathname !== overviewPath) {
			lastSelfNavigatedPathRef.current = overviewPath;
			bridge?.actions.navigate(overviewPath, { mode: 'replace' });
		}
	}, [bridge, canonicalAcct, page, snapshot?.fullPath]);

	useEffect(() => {
		const nextFullPath = snapshot?.fullPath;
		if (!nextFullPath || nextFullPath === prevSnapshotPathRef.current) return;
		prevSnapshotPathRef.current = nextFullPath;
		if (nextFullPath === lastSelfNavigatedPathRef.current) {
			lastSelfNavigatedPathRef.current = null;
			return;
		}
		const cleanPath = stripQueryAndHash(nextFullPath);
		if (!cleanPath.startsWith('/@')) return;
		const segments = cleanPath.slice(2).split('/').filter(Boolean);
		const urlSegment = segments[1];
		if (urlSegment !== 'following' && urlSegment !== 'followers') {
			setActiveTab(resolvePakkiUserTab(urlSegment));
		}
	}, [snapshot?.fullPath]);

	const { pageRef, arrival, hasOrigin } = usePakkiProfileArrival(canonicalAcct, activeTab === 'overview' && !errorKind && snapshot?.animation !== false, user?.id);

	const preview = useMemo(() => {
		if (!loading) return null;
		if (arrival) return arrival.user ?? { ...parsedAcct, name: arrival.name, avatarUrl: arrival.avatarUrl };
		return findPakkiUserByAcct(canonicalAcct) ?? null;
	}, [arrival, canonicalAcct, loading, parsedAcct]);

	const headerTabs = useMemo(() => (
		user || preview
			? buildPakkiUserHeaderTabs({
				user,
				viewer,
				activeTab,
				devMode: snapshot?.devMode,
			})
			: []
	), [activeTab, preview, snapshot?.devMode, user, viewer]);

	const handleTabChange = useCallback((nextRaw: string) => {
		const nextTab = resolvePakkiUserTab(nextRaw);
		setActiveTab(nextTab);
		if (snapshot?.fullPath && canonicalAcct) {
			const cleanPath = stripQueryAndHash(snapshot.fullPath);
			if (cleanPath.startsWith('/@')) {
				const nextPath = nextTab === 'overview' ? `/@${canonicalAcct}` : `/@${canonicalAcct}/${nextTab}`;
				if (nextPath !== cleanPath) {
					lastSelfNavigatedPathRef.current = nextPath;
					bridge?.actions.navigate(nextPath, { mode: 'replace' });
				}
			}
		}
	}, [bridge, canonicalAcct, snapshot?.fullPath]);

	const handleHomeNavigate = useCallback((path: string) => {
		if (canonicalAcct && path === `/@${canonicalAcct}/notes`) {
			setActiveTab('notes');
		}
		bridge?.actions.navigate(path);
	}, [bridge, canonicalAcct]);

	const pageTitle = useMemo(() => {
		if (user) {
			return user.name ? `${user.name} (@${user.username})` : `@${user.username}`;
		}
		if (errorKind === 'notFound') return pakkiI18n.ts.notFound;
		return pakkiI18n.ts.user;
	}, [errorKind, user]);

	const pageSubtitle = useMemo(() => (
		user ? `@${formatAcct(user)}` : undefined
	), [user]);

	usePakkiPageMetadata({
		title: pageTitle,
		subtitle: pageSubtitle,
		icon: 'ti ti-user',
	}, [pageSubtitle, pageTitle]);

	const headerMetadata = useMemo<PakkiPageMetadata>(() => (
		user
			? {
				title: pageTitle,
				subtitle: pageSubtitle,
				userName: h(PakkiUserName, { user }),
				avatar: user,
			}
			: preview
				? {
					avatar: preview,
					title: preview.name || preview.username,
					subtitle: `@${canonicalAcct}`,
				}
				: { title: pageTitle, icon: 'ti ti-user' }
	), [canonicalAcct, pageSubtitle, pageTitle, preview, user]);

	const renderTab = (user: Misskey.entities.UserDetailed, tab: PakkiUserTabKey) => {
		if (tab === 'overview') {
			return h(PakkiUserHomeTab, {
				user,
				disableNotes,
				onRefresh: refresh,
				onUpdateUser: setUser,
				onUserMutated: patchUser,
				onNavigate: handleHomeNavigate,
			});
		}

		const isDeleted = isPakkiUserDeleted(user);
		const showTabNotices = isDeleted || user.isSuspended;

		return h('div', { className: styles.profileMain },
			showTabNotices && h('div', { className: cx('_spacer', styles.pageSpacer, styles.noticeStack) },
				isDeleted && h(PakkiInfo, { warn: true },
					h('span', { 'data-pakki-user-deleted-notice': 'true' }, pakkiI18n.ts.accountDeleted),
				),
				user.isSuspended && h(PakkiInfo, { warn: true },
					h('span', { 'data-pakki-user-suspended-notice': 'true' }, pakkiI18n.ts.userSuspended),
				),
			),
			h(PakkiUserTabs, {
				user,
				tab,
			}),
		);
	};

	const renderBody = () => {
		if (user) {
			return h(PakkiTabDeck<PakkiUserTabKey>, {
				key: user.id,
				kind: 'user',
				selected: activeTab,
				tabs: headerTabs,
				tab: activeTab,
				onTabChange: handleTabChange,
				animation: snapshot?.animation ?? true,
				enableHorizontalSwipe: snapshot?.enableHorizontalSwipe ?? true,
				renderPane: (key, state) => {
					const tab = resolvePakkiUserTab(key);
					return h(PakkiUserPaneContext.Provider, { value: { ...state, tab, initialNotes, savedSession } }, renderTab(user, tab));
				},
			});
		}

		if (errorKind === 'notFound') {
			return h('div', { className: cx('_spacer', styles.pageSpacer) },
				h(PakkiResult, { type: 'notFound' }),
			);
		}

		if (errorKind === 'error') {
			return h('div', { className: cx('_spacer', styles.pageSpacer) },
				h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: retry,
					}, pakkiI18n.ts.retry),
				),
			);
		}

		if (preview) {
			return h('div', { className: cx('_spacer', styles.pageSpacer), 'aria-busy': true },
				h('div', { className: styles.profileRoot },
					h('div', { className: styles.profileMain },
						h('div', { className: styles.profileCard, 'data-pakki-user-profile-card': 'preview' },
							h(PakkiProfileHeading, { user: preview }),
						),
						h(PakkiLoading),
					),
				),
			);
		}

		return h(PakkiLoading);
	};

	return h(PakkiPageWithHeader, {
		metadata: headerMetadata,
		tabs: headerTabs,
		tab: activeTab,
		actions: [],
		tabDeck: 'user',
		hideTitleOnDesktop: true,
		className,
		style,
		onTabChange: handleTabChange,
	},
	h('div', {
		ref: pageRef,
		className: hasOrigin ? (preview ? styles.arrivalPending : styles.arrivalReady) : undefined,
		'data-pakki-user-page': canonicalAcct,
	}, renderBody()),
	);
}
