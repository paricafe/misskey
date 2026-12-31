/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { host as localHost } from '@@/js/config.js';
import {
	classifyApiSyncError,
	extractApiErrorStatusAndCode,
	isCallerAbortError,
	isMissingApiEndpointError,
} from '@@/js/network.js';
import type { ApiSyncErrorKind } from '@@/js/network.js';
import { pakkiApi } from '../../core/api-client.js';
import { fetchPakkiUserDetailWithIntent, holdPakkiIdleWarmup, schedulePakkiPostRenderIdle } from '../../core/pakki-warmup.js';
import { findPakkiUserByAcct, getPakkiTimelineCacheVersion, ingestPakkiNotes, ingestPakkiUsers } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { normalizeAsciiHost } from '../../mfm/instance-info.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { getPakkiSavedScrollAnchorId } from '../../runtime/router.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import { cx, Fragment, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiSyncErrorBanner } from '../../ui/PakkiSyncErrorBanner.js';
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
import {
	PAKKI_MAX_TOTAL_HISTORY_ITEMS,
	trimPakkiSnapshotWindow,
} from '../shared/use-pakki-paginator.js';
import type { PakkiPaginatorSnapshot } from '../shared/use-pakki-paginator.js';
import type {
	PakkiUserNotesSubTab,
	PakkiUserPageViewer,
	PakkiUserSavedListsState,
	PakkiUserSavedNoteFeed,
	PakkiUserSavedReactionsFeed,
	PakkiUserSavedSession,
	PakkiUserTabKey,
} from './PakkiUserTabs.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiVirtualListSnapshot } from '../../ui/PakkiVirtualList.js';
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

export function normalizePakkiAcctHost(
	rawHost: string | null | undefined,
	currentLocalHost: string | null | undefined = localHost,
): string | null {
	if (!rawHost) return null;
	const ascii = normalizeAsciiHost(rawHost);
	if (!ascii) return null;
	if (currentLocalHost && ascii === normalizeAsciiHost(currentLocalHost)) return null;
	return ascii;
}

export function normalizePakkiUserAcctKey(
	rawAcct: string,
	currentLocalHost: string | null | undefined = localHost,
): string {
	const p = parsePakkiUserAcct(rawAcct);
	return `${p.username.toLowerCase()}@${normalizePakkiAcctHost(p.host, currentLocalHost) ?? ''}`;
}

function isMatchingPakkiUserAcct(
	candidate: Pick<Misskey.entities.UserLite, 'username' | 'host'>,
	parsedAcct: { username: string; host: string | null },
	currentLocalHost: string | null | undefined = localHost,
): boolean {
	if (candidate.username.toLowerCase() !== parsedAcct.username.toLowerCase()) return false;
	return normalizePakkiAcctHost(candidate.host, currentLocalHost) === normalizePakkiAcctHost(parsedAcct.host, currentLocalHost);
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
	if (isMissingApiEndpointError(err)) return false;
	if (err instanceof Error && /\b404\b/.test(err.message)) {
		return true;
	}
	if (!err || typeof err !== 'object') return false;
	const candidate = err as {
		id?: unknown;
		info?: { id?: unknown };
	};
	const id = typeof candidate.id === 'string'
		? candidate.id
		: typeof candidate.info?.id === 'string'
			? candidate.info.id
			: null;
	const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);

	if (errorCode === 'NO_SUCH_USER') return true;
	if (id && NO_SUCH_USER_ERROR_IDS.has(id)) return true;
	if (httpStatus === 404) return true;
	return false;
}

function isDefinitivePakkiUserAccessError(err: unknown): boolean {
	if (isMissingApiEndpointError(err)) return false;
	if (isMissingUserError(err)) return true;
	const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);
	if (httpStatus === 401 || httpStatus === 403) return true;
	return errorCode === 'ACCESS_DENIED'
		|| errorCode === 'PERMISSION_DENIED'
		|| errorCode === 'AUTHENTICATION_FAILED'
		|| errorCode === 'CREDENTIAL_REQUIRED'
		|| errorCode === 'YOUR_ACCOUNT_SUSPENDED'
		|| errorCode === 'YOUR_ACCOUNT_DELETED';
}

export function usePakkiUserLoader(
	acct: string,
	restoredUser?: Misskey.entities.UserDetailed | null,
	options?: {
		localHost?: string | null;
		includeInitialNotes?: boolean;
		onUserFetched?: (user: Misskey.entities.UserDetailed) => void;
	},
) {
	const bridge = useOptionalPakkiBridge();
	const snapshotLocalHost = usePakkiSnapshotField('localHost');
	const effectiveLocalHost = options?.localHost ?? snapshotLocalHost ?? localHost;
	const includeInitialNotesRef = useRef(options?.includeInitialNotes ?? false);
	includeInitialNotesRef.current = options?.includeInitialNotes ?? false;
	const onUserFetchedRef = useRef(options?.onUserFetched);
	onUserFetchedRef.current = options?.onUserFetched;
	const parsedAcct = useMemo(() => parsePakkiUserAcct(acct), [acct]);
	const normalizedHost = useMemo(
		() => normalizePakkiAcctHost(parsedAcct.host, effectiveLocalHost),
		[effectiveLocalHost, parsedAcct.host],
	);
	const getServerContextUser = bridge?.actions.getServerContextUser;
	const preserveInitialRef = useRef(restoredUser != null);

	const resolveMatchingContextUser = useCallback((): Misskey.entities.UserDetailed | null => {
		if (!getServerContextUser || !parsedAcct.username) return null;
		const direct = getServerContextUser(parsedAcct.username, parsedAcct.host);
		if (direct && isMatchingPakkiUserAcct(direct, parsedAcct, effectiveLocalHost)) {
			return direct;
		}
		if (normalizedHost !== parsedAcct.host) {
			const normalized = getServerContextUser(parsedAcct.username, normalizedHost);
			if (normalized && isMatchingPakkiUserAcct(normalized, parsedAcct, effectiveLocalHost)) {
				return normalized;
			}
		}
		return null;
	}, [effectiveLocalHost, getServerContextUser, normalizedHost, parsedAcct]);

	const [initialContextUser] = useState<Misskey.entities.UserDetailed | null>(() => {
		if (!parsedAcct.username) return null;
		if (restoredUser && isMatchingPakkiUserAcct(restoredUser, parsedAcct, effectiveLocalHost)) {
			return restoredUser;
		}
		return resolveMatchingContextUser();
	});

	const [user, setUserState] = useState<Misskey.entities.UserDetailed | null>(initialContextUser);
	const [seededNotes, setSeededNotes] = useState<{ userId: string; notes: Misskey.entities.Note[] } | null>(null);
	const [loading, setLoading] = useState<boolean>(() => Boolean(parsedAcct.username) && initialContextUser == null);
	const [errorKind, setErrorKind] = useState<PakkiUserLoadErrorKind>(() => (parsedAcct.username ? null : 'notFound'));
	const [syncError, setSyncError] = useState<ApiSyncErrorKind | null>(null);
	const [retryingSync, setRetryingSync] = useState(false);
	const retryingSyncRef = useRef(false);
	retryingSyncRef.current = retryingSync;
	const [cacheBlockedKey, setCacheBlockedKey] = useState<string | null>(null);
	const cacheBlockedKeyRef = useRef<string | null>(null);
	const currentAcctKeyMemo = `${parsedAcct.username.toLowerCase()}@${(normalizedHost ?? '').toLowerCase()}`;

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

	const fetchUser = useCallback(async (opts?: { preserveExisting?: boolean; bypassIntentCache?: boolean }): Promise<void> => {
		if (opts?.bypassIntentCache && retryingSyncRef.current) return;
		const gen = ++requestGenRef.current;
		if (!parsedAcct.username) {
			setUserState(null);
			setLoading(false);
			retryingSyncRef.current = false;
			setRetryingSync(false);
			setSyncError(null);
			setErrorKind('notFound');
			return;
		}
		const currentAcctKey = `${parsedAcct.username.toLowerCase()}@${(normalizedHost ?? '').toLowerCase()}`;
		if (cacheBlockedKeyRef.current !== null && cacheBlockedKeyRef.current !== currentAcctKey) {
			cacheBlockedKeyRef.current = null;
			setCacheBlockedKey(null);
		}
		const isCacheBlocked = cacheBlockedKeyRef.current === currentAcctKey;

		let hydrated = !isCacheBlocked && opts?.preserveExisting ? userRef.current : null;
		if (!hydrated && !isCacheBlocked) {
			hydrated = resolveMatchingContextUser();
		}

		if (hydrated) {
			ingestPakkiUsers([hydrated]);
			if (hydrated.pinnedNotes?.length) {
				ingestPakkiNotes(hydrated.pinnedNotes);
			}
			setUserState(hydrated);
			setLoading(false);
			if (opts?.bypassIntentCache) {
				retryingSyncRef.current = true;
				setRetryingSync(true);
			} else {
				setSyncError(null);
				retryingSyncRef.current = false;
				setRetryingSync(false);
			}
		} else {
			setUserState(null);
			setSyncError(null);
			retryingSyncRef.current = false;
			setRetryingSync(false);
			setLoading(true);
		}
		setErrorKind(null);

		try {
			let res: Misskey.entities.UserDetailed;
			let fetchedNotes: Misskey.entities.Note[] | null = null;
			if (!opts?.preserveExisting && !hydrated && includeInitialNotesRef.current) {
				const detail = await fetchPakkiUserDetailWithIntent({
					username: parsedAcct.username,
					host: normalizedHost,
					notesLimit: 10,
					filesLimit: 0,
				}, {
					bypassIntentCache: opts?.bypassIntentCache,
				});
				res = detail.user;
				fetchedNotes = detail.notes;
			} else {
				res = await pakkiApi<Misskey.entities.UserDetailed>('users/show', {
					username: parsedAcct.username,
					host: normalizedHost,
				});
			}
			if (!mountedRef.current || gen !== requestGenRef.current) return;
			ingestPakkiUsers([res]);
			if (res.pinnedNotes?.length) {
				ingestPakkiNotes(res.pinnedNotes);
			}
			if (fetchedNotes?.length) {
				ingestPakkiNotes(fetchedNotes);
			}
			if (cacheBlockedKeyRef.current === currentAcctKey) {
				cacheBlockedKeyRef.current = null;
				setCacheBlockedKey(null);
			}
			setSeededNotes(fetchedNotes != null ? { userId: res.id, notes: fetchedNotes } : null);
			setUserState(res);
			retryingSyncRef.current = false;
			setRetryingSync(false);
			setSyncError(null);
			setLoading(false);
			setErrorKind(null);
			onUserFetchedRef.current?.(res);
		} catch (err) {
			if (!mountedRef.current || gen !== requestGenRef.current) return;
			retryingSyncRef.current = false;
			setRetryingSync(false);
			if (isCallerAbortError(err)) {
				setLoading(false);
				return;
			}
			const isLocal = normalizedHost == null;
			if (hydrated == null && isMissingUserError(err) && isLocal && parsedAcct.username.toLowerCase().startsWith('ch_')) {
				const channel = await pakkiApi<Misskey.entities.Channel>('channels/show', {
					handle: parsedAcct.username,
				}).catch(() => null);
				if (!mountedRef.current || gen !== requestGenRef.current) return;
				if (channel != null && bridge?.actions.navigate) {
					setSyncError(null);
					bridge.actions.navigate(`/channels/${channel.id}`, { mode: 'replace' });
					return;
				}
			}
			setLoading(false);
			if (isDefinitivePakkiUserAccessError(err)) {
				cacheBlockedKeyRef.current = currentAcctKey;
				setCacheBlockedKey(currentAcctKey);
				setSyncError(null);
				setUserState(null);
				setErrorKind(isMissingUserError(err) ? 'notFound' : 'error');
				return;
			}
			if (hydrated != null) {
				const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);
				setSyncError(classifyApiSyncError(httpStatus, errorCode));
				return;
			}
			setSyncError(null);
			setErrorKind(isMissingUserError(err) ? 'notFound' : 'error');
		}
	}, [bridge, normalizedHost, parsedAcct.username, resolveMatchingContextUser]);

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
		void fetchUser({ preserveExisting: userRef.current != null, bypassIntentCache: true });
	}, [fetchUser]);

	const refresh = useCallback(async () => {
		await fetchUser({ preserveExisting: true });
	}, [fetchUser]);

	return {
		parsedAcct,
		user,
		seededNotes,
		setUser,
		patchUser,
		loading,
		errorKind,
		syncError,
		retryingSync,
		cacheBlocked: Boolean(parsedAcct.username) && cacheBlockedKey === currentAcctKeyMemo,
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
	reactions?: PakkiUserSavedReactionsFeed;
	clips?: PakkiPaginatorSnapshot<Misskey.entities.Clip>;
	clipsList?: PakkiVirtualListSnapshot | null;
	lists?: PakkiUserSavedListsState;
};

const MAX_SAVED_USER_PROFILES = 10;

function readHistoryNavIdx(): number | null {
	if (typeof window === 'undefined') return null;
	const idx = (window.history.state as { pakkiNavIdx?: unknown } | null)?.pakkiNavIdx;
	return typeof idx === 'number' && Number.isFinite(idx) ? idx : null;
}

function countSavedProfileItems(savedProfiles: Map<string, PakkiUserProfileReturn>): number {
	let total = 0;
	for (const entry of savedProfiles.values()) {
		for (const noteFeed of entry.notes.values()) {
			total += noteFeed.page.items.length + noteFeed.page.aheadQueueItems.length;
		}
		if (entry.reactions) {
			total += entry.reactions.page.items.length + entry.reactions.page.aheadQueueItems.length;
		}
		if (entry.clips) {
			total += entry.clips.items.length + entry.clips.aheadQueueItems.length;
		}
	}
	return total;
}

function trimSavedUserProfile(entry: PakkiUserProfileReturn, key: string): PakkiUserProfileReturn {
	const savedScrollAnchorId = getPakkiSavedScrollAnchorId(key);
	const notes = new Map<string, PakkiUserSavedNoteFeed>();
	for (const [noteKey, feed] of entry.notes) {
		const anchorId = feed.list?.layout.anchor(feed.list.viewport.top)?.id ?? savedScrollAnchorId;
		notes.set(noteKey, {
			...feed,
			page: trimPakkiSnapshotWindow(feed.page, { anchorId }),
		});
	}
	const reactionsAnchorId = entry.reactions?.list?.layout.anchor(entry.reactions.list.viewport.top)?.id ?? savedScrollAnchorId;
	const reactions = entry.reactions
		? { ...entry.reactions, page: trimPakkiSnapshotWindow(entry.reactions.page, { anchorId: reactionsAnchorId }) }
		: entry.reactions;
	const clipsAnchorId = entry.clipsList?.layout.anchor(entry.clipsList.viewport.top)?.id ?? savedScrollAnchorId;
	const clips = entry.clips
		? trimPakkiSnapshotWindow(entry.clips, { anchorId: clipsAnchorId })
		: entry.clips;
	return { ...entry, notes, reactions, clips };
}

function storeSavedUserProfile(
	savedProfiles: Map<string, PakkiUserProfileReturn>,
	key: string,
	entry: PakkiUserProfileReturn,
): void {
	savedProfiles.delete(key);
	savedProfiles.set(key, trimSavedUserProfile(entry, key));
	while (
		savedProfiles.size > MAX_SAVED_USER_PROFILES
		|| (savedProfiles.size > 1 && countSavedProfileItems(savedProfiles) > PAKKI_MAX_TOTAL_HISTORY_ITEMS)
	) {
		const oldest = savedProfiles.keys().next().value;
		if (oldest === undefined) break;
		savedProfiles.delete(oldest);
	}
}

export type PakkiUserPageProps = {
	acct: string;
	page?: string;
	savedProfiles?: Map<string, PakkiUserProfileReturn>;
	disableNotes?: boolean;
	className?: string;
	style?: CSSProperties;
};

export function PakkiUserPage(props: PakkiUserPageProps) {
	const snapshotLocalHost = usePakkiSnapshotField('localHost');
	const activeLocalHost = snapshotLocalHost ?? localHost;
	const normalizedKey = normalizePakkiUserAcctKey(props.acct, activeLocalHost);
	return h(PakkiUserPageInner, {
		key: normalizedKey,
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
	const snapshotLocalHost = usePakkiSnapshotField('localHost');
	const snapshotFullPath = usePakkiSnapshotField('fullPath');
	const snapshotUser = usePakkiSnapshotField('user');
	const animation = usePakkiSnapshotField('animation');
	const devMode = usePakkiSnapshotField('devMode');
	const enableHorizontalSwipe = usePakkiSnapshotField('enableHorizontalSwipe');
	const noteCtx = usePakkiNoteContext();
	const activeLocalHost = snapshotLocalHost ?? localHost;

	const acctKey = useMemo(
		() => normalizePakkiUserAcctKey(acct, activeLocalHost),
		[acct, activeLocalHost],
	);

	const [savedReturn] = useState<PakkiUserProfileReturn | null>(() => {
		if (!savedProfiles) return null;
		const entry = savedProfiles.get(historyKey());
		if (!entry || entry.acctKey !== acctKey || entry.cacheVersion !== getPakkiTimelineCacheVersion()) {
			return null;
		}
		return entry;
	});

	const mountedCacheVersionRef = useRef(getPakkiTimelineCacheVersion());
	const warmupHoldReleaseRef = useRef<(() => void) | null>(null);
	const warmupReleaseCancelRef = useRef<(() => void) | null>(null);

	const initialTabCandidate = page != null ? resolvePakkiUserTab(page) : (savedReturn?.activeTab ?? resolvePakkiUserTab(page));
	const shouldFetchInitialNotes = !disableNotes && !savedReturn && (initialTabCandidate === 'overview' || initialTabCandidate === 'notes');

	const {
		parsedAcct,
		user,
		seededNotes,
		setUser: setLoaderUser,
		patchUser: patchLoaderUser,
		loading,
		errorKind,
		syncError,
		retryingSync,
		cacheBlocked,
		retry,
		refresh,
	} = usePakkiUserLoader(acct, savedReturn?.user, {
		localHost: activeLocalHost,
		includeInitialNotes: shouldFetchInitialNotes,
		onUserFetched: () => {
			mountedCacheVersionRef.current = getPakkiTimelineCacheVersion();
		},
	});

	useLayoutEffect(() => {
		if (loading) {
			warmupReleaseCancelRef.current?.();
			warmupReleaseCancelRef.current = null;
			if (warmupHoldReleaseRef.current == null) {
				warmupHoldReleaseRef.current = holdPakkiIdleWarmup();
			}
			return undefined;
		}
		if (warmupHoldReleaseRef.current != null && warmupReleaseCancelRef.current == null) {
			warmupReleaseCancelRef.current = schedulePakkiPostRenderIdle(() => {
				warmupReleaseCancelRef.current = null;
				warmupHoldReleaseRef.current?.();
				warmupHoldReleaseRef.current = null;
			}, 1200);
		}
		return undefined;
	}, [loading]);

	useEffect(() => () => {
		warmupReleaseCancelRef.current?.();
		warmupReleaseCancelRef.current = null;
		warmupHoldReleaseRef.current?.();
		warmupHoldReleaseRef.current = null;
	}, []);

	const latestUserRef = useRef(user);
	latestUserRef.current = user;

	const setUser = useCallback((next: Misskey.entities.UserDetailed | null) => {
		const prev = latestUserRef.current;
		if (!(prev?.isLocked && next && prev.isFollowing !== next.isFollowing)) {
			mountedCacheVersionRef.current = getPakkiTimelineCacheVersion();
		}
		setLoaderUser(next);
	}, [setLoaderUser]);

	const patchUser = useCallback((patch: Partial<Misskey.entities.UserDetailed>) => {
		const prev = latestUserRef.current;
		if (!(prev?.isLocked && patch.isFollowing !== undefined && prev.isFollowing !== patch.isFollowing)) {
			mountedCacheVersionRef.current = getPakkiTimelineCacheVersion();
		}
		patchLoaderUser(patch);
	}, [patchLoaderUser]);

	const initialNotes = useMemo(() => {
		const map = new Map<PakkiUserNotesSubTab, PakkiPaginatorSnapshot<Misskey.entities.Note>>();
		if (seededNotes && user?.id === seededNotes.userId) {
			map.set('all', {
				items: seededNotes.notes,
				aheadQueueItems: [],
				canFetchOlder: seededNotes.notes.length > 0,
				canFetchNewer: false,
				order: 'newest',
				initialDate: null,
				searchQuery: null,
				rawOldestCursor: seededNotes.notes.at(-1)?.id ?? null,
			});
		}
		return map;
	}, [seededNotes, user?.id]);
	const savedSession = useMemo<PakkiUserSavedSession | undefined>(() => (
		savedProfiles
			? {
				subTabs: { ...savedReturn?.subTabs },
				notes: new Map(savedReturn?.notes),
				reactions: savedReturn?.reactions,
				clips: savedReturn?.clips,
				clipsList: savedReturn?.clipsList,
				lists: savedReturn?.lists,
				flushers: new Set(),
			}
			: undefined
	), [savedProfiles, savedReturn]);
	const [activeTab, setActiveTab] = useState<PakkiUserTabKey>(() => (
		page != null ? resolvePakkiUserTab(page) : (savedReturn?.activeTab ?? resolvePakkiUserTab(page))
	));
	const latestTabRef = useRef(activeTab);
	latestTabRef.current = activeTab;
	const activeHistoryKeyRef = useRef<string>(historyKey());
	const activeNavIdxRef = useRef<number | null>(readHistoryNavIdx());
	const prevCommittedTabRef = useRef<PakkiUserTabKey>(activeTab);

	const isMatchingProfileRoutePath = useCallback((fullPath: string | undefined): boolean => {
		if (!fullPath) return false;
		const clean = stripQueryAndHash(fullPath);
		if (!clean.startsWith('/@')) return false;
		const segments = clean.slice(2).split('/').filter(Boolean);
		if (!segments[0] || segments[1] === 'following' || segments[1] === 'followers' || segments[1] === 'pages') {
			return false;
		}
		return normalizePakkiUserAcctKey(segments[0], activeLocalHost) === acctKey;
	}, [acctKey, activeLocalHost]);

	const syncActiveHistoryEntry = useCallback((tabForOutgoingSnapshot: PakkiUserTabKey) => {
		if (!savedProfiles || !savedSession) return;
		const nextHKey = historyKey();
		const nextNavIdx = readHistoryNavIdx();
		const prevHKey = activeHistoryKeyRef.current;
		const prevNavIdx = activeNavIdxRef.current;
		if (nextHKey === prevHKey) {
			activeNavIdxRef.current = nextNavIdx;
			return;
		}
		const pushedSubRoute = prevNavIdx != null && nextNavIdx != null && nextNavIdx > prevNavIdx;
		if (pushedSubRoute) {
			const currentUser = latestUserRef.current;
			if (currentUser && mountedCacheVersionRef.current === getPakkiTimelineCacheVersion()) {
				for (const flush of savedSession.flushers ?? []) flush();
				storeSavedUserProfile(savedProfiles, prevHKey, {
					acctKey,
					cacheVersion: mountedCacheVersionRef.current,
					user: currentUser,
					activeTab: tabForOutgoingSnapshot,
					subTabs: { ...savedSession.subTabs },
					notes: new Map(savedSession.notes),
					reactions: savedSession.reactions,
					clips: savedSession.clips,
					clipsList: savedSession.clipsList,
					lists: savedSession.lists,
				});
			}
		} else {
			savedProfiles.delete(prevHKey);
		}
		activeHistoryKeyRef.current = nextHKey;
		activeNavIdxRef.current = nextNavIdx;
		savedProfiles.delete(nextHKey);
	}, [acctKey, savedProfiles, savedSession]);

	useLayoutEffect(() => {
		if (!savedProfiles || !savedSession) return;
		const initialHKey = historyKey();
		activeHistoryKeyRef.current = initialHKey;
		activeNavIdxRef.current = readHistoryNavIdx();
		savedProfiles.delete(initialHKey);

		const onHistoryKeyChange = () => {
			const liveWindowPath = typeof window !== 'undefined'
				? `${window.location.pathname}${window.location.search}${window.location.hash}`
				: undefined;
			if (isMatchingProfileRoutePath(liveWindowPath)) {
				syncActiveHistoryEntry(latestTabRef.current);
			}
		};
		if (typeof window !== 'undefined') {
			window.addEventListener('pakki:history-key-change', onHistoryKeyChange);
		}
		return () => {
			if (typeof window !== 'undefined') {
				window.removeEventListener('pakki:history-key-change', onHistoryKeyChange);
			}
			const currentUser = latestUserRef.current;
			const currentCacheVersion = getPakkiTimelineCacheVersion();
			if (!currentUser || mountedCacheVersionRef.current !== currentCacheVersion) return;
			for (const flush of savedSession.flushers ?? []) flush();
			storeSavedUserProfile(savedProfiles, activeHistoryKeyRef.current, {
				acctKey,
				cacheVersion: mountedCacheVersionRef.current,
				user: currentUser,
				activeTab: latestTabRef.current,
				subTabs: savedSession.subTabs,
				notes: savedSession.notes,
				reactions: savedSession.reactions,
				clips: savedSession.clips,
				clipsList: savedSession.clipsList,
				lists: savedSession.lists,
			});
		};
	}, [acctKey, isMatchingProfileRoutePath, savedProfiles, savedSession, syncActiveHistoryEntry]);

	useLayoutEffect(() => {
		if (!savedProfiles || !savedSession) return;
		const livePath = snapshotFullPath ?? (
			typeof window !== 'undefined'
				? `${window.location.pathname}${window.location.search}${window.location.hash}`
				: undefined
		);
		if (isMatchingProfileRoutePath(livePath)) {
			syncActiveHistoryEntry(prevCommittedTabRef.current);
		}
		prevCommittedTabRef.current = activeTab;
	}, [activeTab, isMatchingProfileRoutePath, page, savedProfiles, savedSession, snapshotFullPath, syncActiveHistoryEntry]);
	const lastSelfNavigatedPathRef = useRef<string | null>(null);
	const prevSnapshotPathRef = useRef<string | undefined>(snapshotFullPath);

	const prevPagePropRef = useRef(page);
	useEffect(() => {
		if (prevPagePropRef.current === page) return;
		prevPagePropRef.current = page;
		setActiveTab(resolvePakkiUserTab(page));
	}, [page]);

	const viewer = resolvePakkiUserViewer(snapshotUser, noteCtx);
	const normalizedParsedHost = useMemo(
		() => normalizePakkiAcctHost(parsedAcct.host, activeLocalHost),
		[activeLocalHost, parsedAcct.host],
	);
	const canonicalAcct = user
		? formatAcct(user)
		: (normalizedParsedHost ? `${parsedAcct.username}@${normalizedParsedHost}` : parsedAcct.username);

	useEffect(() => {
		if (!page || !canonicalAcct) return;
		const resolved = resolvePakkiUserTab(page);
		const isRedirectableFallback = (
			(REMOVED_USER_TABS.has(page) || PAKKI_EXCLUDED_USER_TABS.has(page) || (resolved === 'overview' && page !== 'home' && page !== 'overview'))
		);
		if (!isRedirectableFallback || !snapshotFullPath) return;
		const currentPathname = stripQueryAndHash(snapshotFullPath);
		const overviewPath = `/@${canonicalAcct}`;
		if (currentPathname.startsWith('/@') && currentPathname !== overviewPath) {
			lastSelfNavigatedPathRef.current = overviewPath;
			bridge?.actions.navigate(overviewPath, { mode: 'replace' });
		}
	}, [bridge, canonicalAcct, page, snapshotFullPath]);

	useEffect(() => {
		const nextFullPath = snapshotFullPath;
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
	}, [snapshotFullPath]);

	const { pageRef, arrival, hasOrigin } = usePakkiProfileArrival(canonicalAcct, activeTab === 'overview' && !errorKind && !cacheBlocked && animation !== false, user?.id);

	const preview = useMemo(() => {
		if (!loading || cacheBlocked) return null;
		if (arrival) return arrival.user ?? findPakkiUserByAcct(canonicalAcct) ?? { ...parsedAcct, name: arrival.name, avatarUrl: arrival.avatarUrl };
		return findPakkiUserByAcct(canonicalAcct) ?? null;
	}, [arrival, cacheBlocked, canonicalAcct, loading, parsedAcct]);

	const showPendingTabs = loading && !cacheBlocked && errorKind == null;
	const headerTabs = useMemo(() => (
		user || preview || showPendingTabs
			? buildPakkiUserHeaderTabs({
				user,
				viewer,
				activeTab,
				devMode,
			})
			: []
	), [activeTab, devMode, preview, showPendingTabs, user, viewer]);

	const handleTabChange = useCallback((nextRaw: string) => {
		const nextTab = resolvePakkiUserTab(nextRaw);
		setActiveTab(nextTab);
		if (snapshotFullPath && canonicalAcct) {
			const cleanPath = stripQueryAndHash(snapshotFullPath);
			if (cleanPath.startsWith('/@')) {
				const nextPath = nextTab === 'overview' ? `/@${canonicalAcct}` : `/@${canonicalAcct}/${nextTab}`;
				if (nextPath !== cleanPath) {
					lastSelfNavigatedPathRef.current = nextPath;
					bridge?.actions.navigate(nextPath, { mode: 'replace' });
				}
			}
		}
	}, [bridge, canonicalAcct, snapshotFullPath]);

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
			return h(Fragment, null,
				syncError != null && h('div', {
					className: cx('_spacer', styles.pageSpacer),
					style: { paddingBottom: 0 },
				},
				h(PakkiSyncErrorBanner, {
					kind: syncError,
					retrying: retryingSync,
					onRetry: retry,
				}),
				),
				h(PakkiTabDeck<PakkiUserTabKey>, {
					key: user.id,
					kind: 'user',
					selected: activeTab,
					tabs: headerTabs,
					tab: activeTab,
					onTabChange: handleTabChange,
					animation: animation ?? true,
					enableHorizontalSwipe: enableHorizontalSwipe ?? true,
					renderPane: (key, state) => {
						const tab = resolvePakkiUserTab(key);
						return h(PakkiUserPaneContext.Provider, { value: { ...state, tab, initialNotes, savedSession } }, renderTab(user, tab));
					},
				}),
			);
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
			const showOverviewSkeleton = activeTab === 'overview';
			const showFeedSkeleton = !disableNotes && (activeTab === 'overview' || activeTab === 'notes');
			return h('div', { className: cx('_spacer', styles.pageSpacer), 'aria-busy': true },
				h('div', { className: styles.profileRoot },
					h('div', { className: styles.profileMain },
						h('div', {
							className: styles.profileCard,
							'data-pakki-user-profile-card': 'preview',
							'data-pakki-user-skeleton': 'true',
						},
						h(PakkiProfileHeading, { user: preview }),
						showOverviewSkeleton && h(Fragment, null,
							h('div', { className: styles.previewBioBlock, 'aria-hidden': true },
								h('span', { className: cx(styles.previewBone, styles.previewLineWide) }),
								h('span', { className: cx(styles.previewBone, styles.previewLineMid) }),
							),
							h('div', { className: cx(styles.fieldsBox, styles.previewFieldsBlock), 'aria-hidden': true },
								h('span', { className: cx(styles.previewBone, styles.previewFieldBar) }),
							),
							h('div', { className: styles.statsRow, 'data-pakki-user-skeleton-stats': 'true', 'aria-hidden': true },
								(['notes', 'following', 'followers'] as const).map((statKey) => h('div', {
									key: statKey,
									className: cx(styles.statLink, styles.previewStatItem),
								},
								h('span', { className: cx(styles.previewBone, styles.previewStatValue) }),
								h('span', { className: styles.statLabel }, pakkiI18n.ts[statKey]),
								)),
							),
						),
						),
						showFeedSkeleton
							? h('div', { className: styles.previewFeedShell },
								h('div', { className: styles.previewSubTabsBar, 'aria-hidden': true },
									h('div', { className: styles.previewSubTabsTrack },
										[0, 1, 2, 3].map((idx) => h('span', {
											key: idx,
											className: cx(styles.previewBone, styles.previewSubTabPill),
										})),
									),
								),
								h(PakkiLoading),
							)
							: h(PakkiLoading),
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
