/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as Misskey from 'misskey-js';
import { connectPakkiChannel, pakkiApi } from '../../core/api-client.js';
import type { PakkiChannelConnection } from '../../core/api-client.js';
import {
	getPakkiChannelMuted, getPakkiEntityStoreGeneration, getPakkiHydratedRawServerNote, getPakkiNote,
	getPakkiTimelineCacheVersion, ingestPakkiNotes, isPakkiChannelMuted, setPakkiChannelMuted,
	subscribeNoteEvents, subscribePakkiNoteDeleted, subscribePakkiNoteDetailRefreshed,
	subscribePakkiTimelineCacheInvalidation, visiblePageItems, visiblePakkiNote,
} from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiShownRoute, usePakkiSnapshotField, usePakkiSnapshotSelector } from '../../core/host-context.js';
import {
	buildBootTimelinePrefetchKey,
	createBootTimelinePrefetchController,
} from '@@/js/boot-timeline-prefetch.js';
import { cancelPakkiWarmup, enqueuePakkiWarmup, holdPakkiBootGate, isPakkiBootManaged, markPakkiBootSettled } from '../../core/pakki-warmup.js';
import { collectPakkiMfmAstEntriesForNotes, seedPakkiMfmParseCache } from '../../mfm/mfm-context.js';
import { host as localHost } from '@@/js/config.js';
import { classifyApiSyncError } from '@@/js/network.js';
import {
	canUseTimelineSnapshotStorage,
	captureTimelineSnapshotScope,
	deleteTimelineSnapshotKey,
	isEligibleTimelineSnapshotFeed,
	isRecoverableTimelineOfflineFallbackError,
	isTimelineDisabledErrorCode,
	isTimelineSnapshotScopeCurrent,
	purgeAccountTimelineSnapshots,
	readTimelineSnapshot,
	scheduleTimelineSnapshotSave,
} from '@@/js/timeline-snapshot-cache.js';
import type { TimelineSnapshotScope } from '@@/js/timeline-snapshot-cache.js';
import { subscribeStreamStatus } from '../../runtime/api.js';
import { isSigningOut } from '../../runtime/idb.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNoteProvider, usePakkiNoteContext } from '../../note/note-context.js';
import { PakkiPopupMenu } from '../../overlays/PakkiPopupMenu.js';
import { cx, Fragment, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { historyKey } from '../../ui/pakki-profile-origin.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { decodePathSegment, usePakkiPageMetadata } from '../shared/route-url.js';
import {
	FIRST_FETCH_LIMIT,
	MAX_ITEMS,
	PAKKI_MAX_TOTAL_HISTORY_ITEMS,
	trimPakkiSnapshotWindow,
	usePakkiPaginator,
} from '../shared/use-pakki-paginator.js';
import { PakkiTabDeck } from '../../ui/PakkiTabDeck.js';
import { PakkiTimelineQueue, usePakkiTimelineRecovery } from '../shared/PakkiTimelineQueue.js';
import { PakkiTimelineEventPane } from '../events/PakkiTimelineEventPane.js';
import { TIMELINE_EVENT_TAB_KEY } from '@@/js/events/event-tab.js';
import styles from './pakki-timeline.module.scss';
import type { PakkiTabPaneState } from '../../ui/PakkiTabDeck.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type { PakkiMenuItemInput } from '../../overlays/pakki-menu-types.js';
import type { PakkiNoteContextValue } from '../../note/note-context.js';
import type { BasicTimelineType, PakkiTimelineFilter, PakkiTimelineSrc } from '../../core/types.js';
import type { PakkiReactRouteRenderContext } from '../../core/route-registry.js';
import type { PakkiVirtualListSnapshot } from '../../ui/PakkiVirtualList.js';
import type { PakkiPaginatorSnapshot } from '../shared/use-pakki-paginator.js';
import type { CSSProperties, Dispatch, MouseEvent as ReactMouseEvent, ReactNode, RefObject, SetStateAction } from 'react';

export type PakkiTimelineResolvedFeedKind = BasicTimelineType | 'list' | 'antenna' | 'channel';
export type PakkiTimelinePageSrcInput = PakkiTimelineSrc | 'hybrid' | 'channel' | `channel:${string}`;

export type TimelineReturn = {
	history: string;
	cacheVersion?: number;
	page: PakkiPaginatorSnapshot<Misskey.entities.Note>;
	list: PakkiVirtualListSnapshot | null;
	expandedThreads: Set<string>;
	confirmedScope?: TimelineSnapshotScope | null;
};

export type PakkiTimelinePageProps = {
	routeContext?: PakkiReactRouteRenderContext;
	savedFeeds?: Map<string, TimelineReturn>;
	src?: PakkiTimelinePageSrcInput;
	listId?: string;
	antennaId?: string;
	channelId?: string;
	className?: string;
	style?: CSSProperties;
};

export type PakkiTimelineFeedResolution = {
	enabled: boolean;
	key: string;
	kind: PakkiTimelineResolvedFeedKind | null;
	endpoint: string;
	channel: string;
	apiParams: Record<string, unknown>;
	channelParams: Record<string, unknown>;
	listId?: string;
	antennaId?: string;
	channelId?: string;
	icon: string;
	filter: PakkiTimelineFilter;
	fallbackApplied: boolean;
};

type FeedSpec = {
	endpoint: string;
	channel: string;
	icon: string;
	idField?: 'listId' | 'antennaId' | 'channelId';
	includeFilter?: boolean;
	includeReplies?: boolean;
};

const FEED_SPECS: Record<PakkiTimelineResolvedFeedKind, FeedSpec> = {
	home: { endpoint: 'notes/timeline', channel: 'homeTimeline', icon: 'ti ti-home', includeFilter: true },
	local: { endpoint: 'notes/local-timeline', channel: 'localTimeline', icon: 'ti ti-planet', includeFilter: true, includeReplies: true },
	social: { endpoint: 'notes/hybrid-timeline', channel: 'hybridTimeline', icon: 'ti ti-universe', includeFilter: true, includeReplies: true },
	global: { endpoint: 'notes/global-timeline', channel: 'globalTimeline', icon: 'ti ti-whirl', includeFilter: true },
	list: { endpoint: 'notes/user-list-timeline', channel: 'userList', icon: 'ti ti-list', idField: 'listId', includeFilter: true },
	antenna: { endpoint: 'antennas/notes', channel: 'antenna', icon: 'ti ti-antenna', idField: 'antennaId' },
	channel: { endpoint: 'channels/timeline', channel: 'channel', icon: 'ti ti-device-tv', idField: 'channelId' },
};

const BASIC_TIMELINES: readonly BasicTimelineType[] = ['home', 'local', 'social', 'global'];
const HIDE_DM_KINDS = new Set<PakkiTimelineResolvedFeedKind>(['home', 'local', 'social', 'global', 'list', 'antenna']);
const MIN_POLLING_INTERVAL_MS = 10_000;

const DEFAULT_FILTER: PakkiTimelineFilter = {
	withRenotes: true,
	withReplies: true,
	withSensitive: true,
	onlyFiles: false,
};

const pakkiBootTimelinePrefetch = createBootTimelinePrefetchController<Misskey.entities.Note>();

export function clearPakkiBootTimelinePrefetch(): void {
	pakkiBootTimelinePrefetch.clear();
}

export type PakkiBootTimelineTarget = {
	endpoint: string;
	requestParams: Record<string, unknown>;
	key: string;
};

export function resolvePakkiBootTimelineTarget(opts: {
	fullPath: string;
	accountId: string | null;
	signedIn: boolean;
	ltlAvailable: boolean;
	gtlAvailable: boolean;
	timelineSrc: string;
	rawFilter: PakkiTimelineFilter;
}): PakkiBootTimelineTarget | null {
	const hashIdx = opts.fullPath.indexOf('#');
	const withoutHash = hashIdx >= 0 ? opts.fullPath.slice(0, hashIdx) : opts.fullPath;
	const qIdx = withoutHash.indexOf('?');
	const rawPathname = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
	const search = qIdx >= 0 ? withoutHash.slice(qIdx) : '';
	const pathname = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') : (rawPathname || '/');
	const isTimelineRoute = (opts.signedIn && pathname === '/')
		|| pathname === '/timeline'
		|| /^\/timeline\/(?:list|antenna|channel)\/[^/]+$/.test(pathname);
	if (!isTimelineRoute) return null;

	const query = new URLSearchParams(search);
	const localSocialPreferred = opts.rawFilter.withReplies
		? 'withReplies'
		: opts.rawFilter.onlyFiles
			? 'onlyFiles'
			: false;
	const explicitInput = parseExplicitFeedInput({
		routeContext: {
			pathname,
			search,
			hash: '',
			fullPath: opts.fullPath,
			params: {},
			query,
		} as PakkiReactRouteRenderContext,
	});
	const guestSrc = getFallbackPakkiTimelineFeedKey({
		signedIn: false,
		ltlAvailable: opts.ltlAvailable,
		gtlAvailable: opts.gtlAvailable,
	}) ?? 'local';
	const requestedRawSrc = explicitInput.rawSrc ?? (opts.signedIn ? opts.timelineSrc : guestSrc);
	const feed = resolvePakkiTimelineFeed({
		rawSrc: requestedRawSrc,
		signedIn: opts.signedIn,
		ltlAvailable: opts.ltlAvailable,
		gtlAvailable: opts.gtlAvailable,
		rawFilter: opts.rawFilter,
		localSocialPreferred,
		explicitIds: {
			listId: explicitInput.listId,
			antennaId: explicitInput.antennaId,
			channelId: explicitInput.channelId,
		},
	});
	if (!feed.enabled || !feed.endpoint) return null;

	const requestParams: Record<string, unknown> = {
		...feed.apiParams,
		limit: FIRST_FETCH_LIMIT,
	};
	const key = buildBootTimelinePrefetchKey('pakki', opts.accountId, feed.endpoint, requestParams);
	return { endpoint: feed.endpoint, requestParams, key };
}

export function startPakkiBootTimelinePrefetch(opts: {
	fullPath: string;
	accountId: string | null;
	signedIn: boolean;
	ltlAvailable: boolean;
	gtlAvailable: boolean;
	timelineSrc: string;
	rawFilter: PakkiTimelineFilter;
	claimPrefetch?: (key: string, signal: AbortSignal) => Promise<Misskey.entities.Note[] | null>;
}): boolean {
	const target = resolvePakkiBootTimelineTarget(opts);
	if (!target) return false;
	pakkiBootTimelinePrefetch.start({
		key: target.key,
		accountId: opts.accountId,
		holdBootGate: () => holdPakkiBootGate('boot:timeline-prefetch'),
		run: async (signal) => {
			if (opts.claimPrefetch) {
				const claimed = await opts.claimPrefetch(target.key, signal);
				if (claimed !== null) return claimed;
			}
			return await pakkiApi<Misskey.entities.Note[]>(target.endpoint, target.requestParams, signal);
		},
	});
	return true;
}

function isBasicTimeline(value: string): value is BasicTimelineType {
	return (BASIC_TIMELINES as readonly string[]).includes(value);
}

function hasWithReplies(kind: PakkiTimelineResolvedFeedKind | null): boolean {
	return kind === 'local' || kind === 'social';
}

export function getFallbackPakkiTimelineFeedKey(opts: {
	signedIn: boolean;
	ltlAvailable: boolean;
	gtlAvailable: boolean;
}): BasicTimelineType | null {
	if (opts.signedIn) return 'home';
	if (opts.ltlAvailable) return 'local';
	if (opts.gtlAvailable) return 'global';
	return null;
}

function normalizeFilterForFeed(
	kind: PakkiTimelineResolvedFeedKind | null,
	rawFilter: PakkiTimelineFilter,
	signedIn: boolean,
	localSocialPreferred: 'withReplies' | 'onlyFiles' | false,
): PakkiTimelineFilter {
	const baseReplies = signedIn ? rawFilter.withReplies : false;
	if (hasWithReplies(kind) && baseReplies && rawFilter.onlyFiles) {
		return {
			...rawFilter,
			withReplies: localSocialPreferred !== 'onlyFiles',
			onlyFiles: localSocialPreferred === 'onlyFiles',
		};
	}
	return { ...rawFilter, withReplies: baseReplies };
}

function parseExplicitFeedInput(props: PakkiTimelinePageProps): {
	rawSrc: string | null;
	hasOverride: boolean;
	listId?: string;
	antennaId?: string;
	channelId?: string;
} {
	const ID_KINDS = ['list', 'antenna', 'channel'] as const;
	for (const kind of ID_KINDS) {
		const id = props[`${kind}Id`];
		if (id) return { rawSrc: `${kind}:${id}`, hasOverride: true, [`${kind}Id`]: id };
	}
	if (props.src) return { rawSrc: props.src === 'hybrid' ? 'social' : props.src, hasOverride: true };

	const ctx = props.routeContext;
	if (!ctx) return { rawSrc: null, hasOverride: false };

	for (const kind of ID_KINDS) {
		const prefix = `/timeline/${kind}/`;
		const pathId = ctx.pathname.startsWith(prefix)
			? decodePathSegment(ctx.pathname.slice(prefix.length).split('/')[0] ?? '')
			: '';
		const id = pathId || ctx.query.get(`${kind}Id`) || ctx.query.get(kind);
		if (id) return { rawSrc: `${kind}:${id}`, hasOverride: true, [`${kind}Id`]: id };
	}
	const qSrc = ctx.query.get('src') ?? ctx.query.get('tl');
	return qSrc
		? { rawSrc: qSrc === 'hybrid' ? 'social' : qSrc, hasOverride: true }
		: { rawSrc: null, hasOverride: false };
}

function buildFeedDescriptor(
	kind: PakkiTimelineResolvedFeedKind,
	filter: PakkiTimelineFilter,
	ids: { listId?: string; antennaId?: string; channelId?: string },
	fallbackApplied: boolean,
): PakkiTimelineFeedResolution {
	const spec = FEED_SPECS[kind];
	const idValue = spec.idField ? ids[spec.idField]! : undefined;
	const params: Record<string, unknown> = {
		...(spec.idField ? { [spec.idField]: idValue } : {}),
		...(spec.includeFilter ? {
			withRenotes: filter.withRenotes,
			...(spec.includeReplies ? { withReplies: filter.withReplies } : {}),
			...(filter.onlyFiles ? { withFiles: true } : {}),
		} : {}),
	};
	const apiParams: Record<string, unknown> = (kind === 'home' || kind === 'social' || kind === 'list' || kind === 'antenna')
		? { ...params, excludeDirectMessages: true }
		: params;
	return {
		enabled: true,
		key: idValue ? `${kind}:${idValue}` : kind,
		kind,
		endpoint: spec.endpoint,
		channel: spec.channel,
		apiParams,
		channelParams: { ...params },
		...(spec.idField ? { [spec.idField]: idValue } : {}),
		icon: spec.icon,
		filter,
		fallbackApplied,
	};
}

export function resolvePakkiTimelineFeed(opts: {
	rawSrc: string;
	signedIn: boolean;
	ltlAvailable: boolean;
	gtlAvailable: boolean;
	rawFilter: PakkiTimelineFilter;
	localSocialPreferred?: 'withReplies' | 'onlyFiles' | false;
	failedSourceKeys?: ReadonlySet<string>;
	explicitIds?: { listId?: string; antennaId?: string; channelId?: string };
}): PakkiTimelineFeedResolution {
	const {
		rawSrc,
		signedIn,
		ltlAvailable,
		gtlAvailable,
		rawFilter,
		localSocialPreferred = false,
		failedSourceKeys,
		explicitIds,
	} = opts;
	const normalizedSrc = rawSrc === 'hybrid' ? 'social' : rawSrc;

	const resolveFallback = (): PakkiTimelineFeedResolution => {
		const fallbackKind = getFallbackPakkiTimelineFeedKey({ signedIn, ltlAvailable, gtlAvailable });
		const filter = normalizeFilterForFeed(fallbackKind, rawFilter, signedIn, localSocialPreferred);
		return fallbackKind
			? buildFeedDescriptor(fallbackKind, filter, {}, normalizedSrc !== fallbackKind)
			: { enabled: false, key: 'unavailable', kind: null, endpoint: '', channel: '', apiParams: {}, channelParams: {}, icon: 'ti ti-home', filter, fallbackApplied: true };
	};

	let kind: PakkiTimelineResolvedFeedKind | null = null;
	const ids: { listId?: string; antennaId?: string; channelId?: string } = {};

	if (normalizedSrc === 'home' && signedIn) kind = 'home';
	else if (normalizedSrc === 'local' && ltlAvailable) kind = 'local';
	else if (normalizedSrc === 'social' && signedIn && ltlAvailable) kind = 'social';
	else if (normalizedSrc === 'global' && gtlAvailable) kind = 'global';
	else {
		for (const targetKind of ['list', 'antenna', 'channel'] as const) {
			if (normalizedSrc !== targetKind && !normalizedSrc.startsWith(`${targetKind}:`)) continue;
			const idField = `${targetKind}Id` as const;
			const id = normalizedSrc.startsWith(`${targetKind}:`)
				? normalizedSrc.slice(targetKind.length + 1).trim()
				: (explicitIds?.[idField]?.trim() ?? '');
			if ((targetKind === 'channel' || signedIn) && id && !failedSourceKeys?.has(`${targetKind}:${id}`)) {
				kind = targetKind;
				ids[idField] = id;
			}
			break;
		}
	}

	return kind
		? buildFeedDescriptor(kind, normalizeFilterForFeed(kind, rawFilter, signedIn, localSocialPreferred), ids, false)
		: resolveFallback();
}

export function isPakkiTimelineHiddenDirectMessage(
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'> & { channelId?: string | null },
	feedKind: PakkiTimelineResolvedFeedKind | null,
	myUserId: string,
	signedIn = myUserId !== '',
): boolean {
	if (!feedKind || !HIDE_DM_KINDS.has(feedKind)) return false;
	if (note.channelId != null || note.visibility !== 'specified') return false;
	if (!signedIn) return true;
	const participants = new Set<string>([note.userId, ...(note.visibleUserIds ?? [])]);
	if (!myUserId) {
		return participants.size >= 2 || (note.visibleUserIds?.length ?? 0) > 0;
	}
	if (participants.size < 2 || !participants.has(myUserId)) return false;
	for (const id of participants) {
		if (id !== myUserId) return true;
	}
	return false;
}

function noteHasAttachedFiles(note: Misskey.entities.Note): boolean {
	return (note.files?.length ?? 0) > 0 || (note.fileIds?.length ?? 0) > 0;
}

export function passesPakkiTimelineStreamFilter(
	note: Misskey.entities.Note,
	feedKind: PakkiTimelineResolvedFeedKind | null,
	myUserId: string,
	filter: PakkiTimelineFilter,
): boolean {
	if (!feedKind) return false;
	if (feedKind === 'antenna' || feedKind === 'channel') return true;
	if (filter.onlyFiles && !noteHasAttachedFiles(note)) return false;
	if (!filter.withRenotes && Misskey.note.isPureRenote(note)) return false;

	if (hasWithReplies(feedKind) && !filter.withReplies && (note.replyId != null || note.reply != null)) {
		if (note.reply) {
			const isMyNote = myUserId !== '' && note.userId === myUserId;
			const isReplyToMe = myUserId !== '' && note.reply.userId === myUserId;
			const isSelfReply = note.reply.userId === note.userId;
			if (!isMyNote && !isReplyToMe && !isSelfReply) {
				return false;
			}
		} else if (!myUserId || note.userId !== myUserId) {
			return false;
		}
	}

	return true;
}

export function matchesPakkiNotePostedForFeed(
	note: Misskey.entities.Note,
	feed: PakkiTimelineFeedResolution,
	myUserId: string,
	signedIn = myUserId !== '',
): boolean {
	if (!feed.enabled || !feed.kind) return false;
	if (isPakkiTimelineHiddenDirectMessage(note, feed.kind, myUserId, signedIn)) return false;
	if (!passesPakkiTimelineStreamFilter(note, feed.kind, myUserId, feed.filter)) return false;
	if (feed.kind === 'channel') return note.channelId != null && note.channelId === feed.channelId;
	if (note.channelId != null && (note.visibility !== 'public' || isPakkiChannelMuted(note.channelId))) return false;
	if (feed.kind === 'home' || feed.kind === 'social') return true;
	if (feed.kind === 'local') return note.visibility === 'public' && note.user?.host == null;
	if (feed.kind === 'global') return note.visibility === 'public';
	return false;
}

const MISSING_SOURCE_ERROR_IDS = new Set([
	'850926e0-fd3b-49b6-b69a-b28a5dbd82fe',
	'8fb1fbd5-e476-4c37-9fb0-43d55b63a2ff',
	'6f6c314b-7486-4897-8966-c04a66a02923',
]);

function isMissingSourceError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const c = err as { code?: unknown; id?: unknown; statusCode?: unknown; message?: unknown };
	if (c.code === 'NO_SUCH_ANTENNA' || c.code === 'NO_SUCH_LIST' || c.code === 'NO_SUCH_CHANNEL' || c.statusCode === 404) return true;
	if (typeof c.id === 'string' && MISSING_SOURCE_ERROR_IDS.has(c.id)) return true;
	if (typeof c.message === 'string') {
		const lower = c.message.toLowerCase();
		return lower.includes('no such antenna') || lower.includes('no such list') || lower.includes('no such channel');
	}
	return false;
}

function resolvePollingIntervalMs(level: number | undefined): number {
	if (level === 1) return Math.round(MIN_POLLING_INTERVAL_MS * 1.5 * 1.5);
	if (level === 2) return Math.round(MIN_POLLING_INTERVAL_MS * 1.5);
	return MIN_POLLING_INTERVAL_MS;
}

export function PakkiTimelinePage(props: PakkiTimelinePageProps): ReactNode {
	const { className, style } = props ?? {};
	const bridge = useOptionalPakkiBridge();
	const shownRoute = useOptionalPakkiShownRoute();
	const cacheVersion = useSyncExternalStore(
		subscribePakkiTimelineCacheInvalidation, getPakkiTimelineCacheVersion, getPakkiTimelineCacheVersion,
	);

	const signedIn = usePakkiSnapshotSelector((s) => Boolean(s?.user));
	const currentUserId = usePakkiSnapshotSelector((s) => s?.user?.id ?? '');
	const ltlAvailable = usePakkiSnapshotField('ltlAvailable') ?? true;
	const gtlAvailable = usePakkiSnapshotField('gtlAvailable') ?? true;
	const uiMode = usePakkiSnapshotField('uiMode');
	const isPakkiUi = uiMode ? uiMode === 'pakki' : true;
	const isManagedTimeline = usePakkiSnapshotSelector((s) => Boolean(shownRoute ? shownRoute.isTimelineRoute : s?.isTimelineRoute));
	const snapshotTimelineFilter = usePakkiSnapshotField('timelineFilter');
	const snapshotTimelineSrc = usePakkiSnapshotField('timelineSrc');
	const activeEventTab = usePakkiSnapshotField('activeEventTab');
	const snapshotTimelineTabs = usePakkiSnapshotField('timelineTabs');
	const viewport = usePakkiSnapshotField('viewport');
	const enableHorizontalSwipe = usePakkiSnapshotField('enableHorizontalSwipe') ?? true;
	const animation = usePakkiSnapshotField('animation') ?? true;

	const [guestSrc, setGuestSrc] = useState<PakkiTimelineSrc>(() => (
		getFallbackPakkiTimelineFeedKey({ signedIn: false, ltlAvailable, gtlAvailable }) ?? 'local'
	));
	const [localFilter, setLocalFilter] = useState<PakkiTimelineFilter>(DEFAULT_FILTER);
	const [failedSourceKeys, setFailedSourceKeys] = useState<ReadonlySet<string>>(() => new Set());
	const [optionsAnchorEl, setOptionsAnchorEl] = useState<HTMLElement | null>(null);
	const rawFilter = snapshotTimelineFilter ?? localFilter;
	const prevRawFilterRef = useRef(rawFilter);
	const [localSocialPreferred, setLocalSocialPreferred] = useState<'withReplies' | 'onlyFiles' | false>(() => (
		rawFilter.withReplies ? 'withReplies' : rawFilter.onlyFiles ? 'onlyFiles' : false
	));

	useEffect(() => {
		const prev = prevRawFilterRef.current;
		prevRawFilterRef.current = rawFilter;
		const { onlyFiles, withReplies } = rawFilter;
		if (onlyFiles && !prev.onlyFiles) setLocalSocialPreferred('onlyFiles');
		else if (withReplies && !prev.withReplies) setLocalSocialPreferred('withReplies');
		else if (withReplies !== onlyFiles) setLocalSocialPreferred(withReplies ? 'withReplies' : 'onlyFiles');
		else if (!withReplies && !onlyFiles) setLocalSocialPreferred(false);
	}, [rawFilter.onlyFiles, rawFilter.withReplies]);

	const explicitInput = parseExplicitFeedInput(props ?? {});
	const requestedRawSrc = explicitInput.rawSrc ?? (signedIn ? (snapshotTimelineSrc ?? 'home') : guestSrc);
	const prevRequestedSrcRef = useRef(requestedRawSrc);
	useEffect(() => {
		if (prevRequestedSrcRef.current !== requestedRawSrc) {
			prevRequestedSrcRef.current = requestedRawSrc;
			setFailedSourceKeys((prev) => (prev.size > 0 ? new Set() : prev));
		}
	}, [requestedRawSrc]);

	const isEventTabActive = !explicitInput.hasOverride && requestedRawSrc === TIMELINE_EVENT_TAB_KEY && Boolean(activeEventTab?.enabled);

	const feed = useMemo(() => resolvePakkiTimelineFeed({
		rawSrc: isEventTabActive ? 'home' : requestedRawSrc, signedIn, ltlAvailable, gtlAvailable, rawFilter, localSocialPreferred, failedSourceKeys,
		explicitIds: { listId: explicitInput.listId, antennaId: explicitInput.antennaId, channelId: explicitInput.channelId },
	}), [explicitInput.antennaId, explicitInput.channelId, explicitInput.listId, failedSourceKeys, gtlAvailable, isEventTabActive, localSocialPreferred, ltlAvailable, rawFilter, requestedRawSrc, signedIn]);

	useEffect(() => {
		if (!signedIn || explicitInput.hasOverride || isEventTabActive || !feed.fallbackApplied || !feed.kind) return;
		if (isBasicTimeline(feed.kind) && snapshotTimelineSrc !== feed.kind) bridge?.actions.setTimelineSrc?.(feed.kind);
	}, [bridge, explicitInput.hasOverride, feed.fallbackApplied, feed.kind, isEventTabActive, signedIn, snapshotTimelineSrc]);

	const pageTitle = pakkiI18n.ts.timeline;
	usePakkiPageMetadata({ title: pageTitle, icon: feed.icon }, [pageTitle, feed.icon]);

	const reloadActive = useRef<(() => Promise<void>) | null>(null);

	const handleSelectTimelineSrc = useCallback((nextKey: PakkiTimelineSrc) => {
		setFailedSourceKeys((prev) => {
			if (!prev.has(nextKey)) return prev;
			const next = new Set(prev);
			next.delete(nextKey);
			return next;
		});
		if (!signedIn && (nextKey === 'local' || nextKey === 'global')) setGuestSrc(nextKey);
		bridge?.actions.setTimelineSrc?.(nextKey);
	}, [bridge, signedIn]);

	const handleToggleFilter = useCallback((key: keyof PakkiTimelineFilter) => {
		if (key === 'withReplies' && !signedIn) return;
		if (bridge?.actions.toggleTimelineFilter) {
			bridge.actions.toggleTimelineFilter(key);
			return;
		}
		setLocalFilter((prev) => {
			const nextVal = !prev[key];
			const next: PakkiTimelineFilter = { ...prev, [key]: nextVal };
			if (nextVal && hasWithReplies(feed.kind)) {
				if (key === 'withReplies') next.onlyFiles = false;
				if (key === 'onlyFiles') next.withReplies = false;
			}
			return next;
		});
	}, [bridge, feed.kind, signedIn]);

	const dispatchDrawer = useCallback((name: string, detail?: Record<string, unknown>) => {
		if (!isPakkiUi) return;
		window.dispatchEvent(detail ? new window.CustomEvent(name, { detail }) : new window.CustomEvent(name));
	}, [isPakkiUi]);
	const handleOverswipeStart = useCallback(() => dispatchDrawer('pakki:open-drawer'), [dispatchDrawer]);
	const handleOverswipeMove = useCallback((p: { deltaX: number }) => dispatchDrawer('pakki:drawer-drag', { phase: 'move', deltaX: p.deltaX }), [dispatchDrawer]);
	const handleOverswipeEnd = useCallback((p: { deltaX: number; velocityX: number; canceled: boolean }) => dispatchDrawer('pakki:drawer-drag', { phase: 'end', ...p }), [dispatchDrawer]);

	const headerTabs = useMemo<PakkiTab<PakkiTimelineSrc>[]>(() => {
		if (snapshotTimelineTabs?.length) {
			return snapshotTimelineTabs.map((t) => ({
				key: t.key,
				title: t.label,
				icon: t.icon,
				svgPath: t.svgPath,
				iconOnly: true,
				hideLabel: t.hideLabel,
			}));
		}
		return ([['home', signedIn], ['local', ltlAvailable], ['global', gtlAvailable]] as const)
			.filter(([, show]) => show)
			.map(([key]) => ({ key, title: pakkiI18n.ts._timelines[key], icon: FEED_SPECS[key].icon, iconOnly: true }));
	}, [gtlAvailable, ltlAvailable, signedIn, snapshotTimelineTabs]);

	const headerActions = useMemo<PakkiPageHeaderAction[]>(() => {
		const opts: PakkiPageHeaderAction = {
			icon: 'ti ti-dots',
			text: pakkiI18n.ts.options,
			handler: (ev: ReactMouseEvent<HTMLButtonElement>) => setOptionsAnchorEl(ev.currentTarget),
		};
		return viewport === 'mobile'
			? [opts]
			: [{
				icon: 'ti ti-refresh',
				text: pakkiI18n.ts.reload,
				handler: () => {
					if (!isEventTabActive) {
						void reloadActive.current?.();
					}
				},
			}, opts];
	}, [isEventTabActive, viewport]);

	const optionsMenuItems = useMemo<PakkiMenuItemInput[]>(() => [
		{ type: 'switch', icon: 'ti ti-repeat', text: pakkiI18n.ts.showRenotes, checked: feed.filter.withRenotes, onChange: () => handleToggleFilter('withRenotes') },
		...(signedIn && hasWithReplies(feed.kind) ? [{
			type: 'switch' as const,
			icon: 'ti ti-messages',
			text: pakkiI18n.ts.showRepliesToOthersInTimeline,
			checked: feed.filter.withReplies,
			disabled: feed.filter.onlyFiles,
			onChange: () => handleToggleFilter('withReplies'),
		}] : []),
		{ type: 'switch', icon: 'ti ti-eye-exclamation', text: pakkiI18n.ts.withSensitive, checked: feed.filter.withSensitive, onChange: () => handleToggleFilter('withSensitive') },
		{
			type: 'switch',
			icon: 'ti ti-photo',
			text: pakkiI18n.ts.fileAttachedOnly,
			checked: feed.filter.onlyFiles,
			disabled: signedIn && hasWithReplies(feed.kind) ? feed.filter.withReplies : false,
			onChange: () => handleToggleFilter('onlyFiles'),
		},
	], [feed.filter, feed.kind, handleToggleFilter, signedIn]);

	const activeTabKey = useMemo<PakkiTimelineSrc | undefined>(() => {
		if (isEventTabActive) return TIMELINE_EVENT_TAB_KEY;
		return isBasicTimeline(feed.key) || feed.key.startsWith('list:') || feed.key.startsWith('antenna:') || feed.key.startsWith('channel:')
			? (feed.key as PakkiTimelineSrc)
			: undefined;
	}, [feed.key, isEventTabActive]);

	const swipeProps = {
		tabs: headerTabs,
		tab: activeTabKey,
		enableHorizontalSwipe,
		allowOverswipeStart: true,
		liveOverswipeStart: isPakkiUi,
		onOverswipeStart: handleOverswipeStart,
		onOverswipeMove: handleOverswipeMove,
		onOverswipeEnd: handleOverswipeEnd,
	};

	const selectedDeckKey = isEventTabActive ? TIMELINE_EVENT_TAB_KEY : feed.key;
	const coldStartUserRef = useRef(currentUserId);
	const initialColdStartKeyRef = useRef<string | null>(selectedDeckKey === TIMELINE_EVENT_TAB_KEY ? null : selectedDeckKey);
	const hasSwitchedFromInitialTabRef = useRef(false);
	if (coldStartUserRef.current !== currentUserId) {
		coldStartUserRef.current = currentUserId;
		initialColdStartKeyRef.current = selectedDeckKey === TIMELINE_EVENT_TAB_KEY ? null : selectedDeckKey;
		hasSwitchedFromInitialTabRef.current = false;
	} else if (initialColdStartKeyRef.current !== null && selectedDeckKey !== initialColdStartKeyRef.current) {
		hasSwitchedFromInitialTabRef.current = true;
	}

	const panels = h(PakkiTabDeck<PakkiTimelineSrc>, {
		kind: 'timeline',
		...swipeProps,
		key: JSON.stringify([currentUserId, rawFilter]),
		selected: selectedDeckKey,
		tabs: explicitInput.hasOverride ? [] : headerTabs,
		animation,
		onTabChange: handleSelectTimelineSrc,
		renderPane: (key, state) => {
			if (key === TIMELINE_EVENT_TAB_KEY) {
				if (!activeEventTab?.enabled) return null;
				return h(PakkiTimelineEventPane, {
					eventTab: activeEventTab,
					active: state.active,
					onReady: () => state.onReady(TIMELINE_EVENT_TAB_KEY, true),
				});
			}
			const paneFeed = key === feed.key ? feed : resolvePakkiTimelineFeed({
				rawSrc: key, signedIn, ltlAvailable, gtlAvailable, rawFilter, localSocialPreferred,
			});
			if (paneFeed.key !== key) return null;
			return h(TimelinePane, {
				...state, feed: paneFeed,
				cacheVersion,
				skipColdStartSnapshot: !hasSwitchedFromInitialTabRef.current && key === initialColdStartKeyRef.current,
				savedFeeds: props.savedFeeds,
				setFailedSourceKeys, handleSelectTimelineSrc, reloadActive,
			});
		},
	});

	const content = isManagedTimeline
		? h('div', { className: '_pageScrollable' },
			panels,
		)
		: h(Fragment, null,
			h(PakkiPageWithHeader, {
				...swipeProps,
				metadata: { title: pageTitle, icon: feed.icon },
				onTabChange: (next) => handleSelectTimelineSrc(next as PakkiTimelineSrc),
				actions: headerActions,
				tabDeck: 'timeline',
				displayMyAvatar: true,
				canOmitTitle: true,
			}, panels),
			optionsAnchorEl && h(PakkiPopupMenu, {
				anchorElement: optionsAnchorEl,
				items: optionsMenuItems,
				onClosed: () => setOptionsAnchorEl(null),
			}),
		);

	return h('div', {
		className: cx('_pageContainer', styles.pageContainer, className),
		style,
		'data-pakki-timeline-page': 'true',
		'data-pakki-timeline-src': feed.key,
	}, content);
}

type TimelinePaneProps = PakkiTabPaneState & {
	feed: PakkiTimelineFeedResolution;
	cacheVersion: number;
	skipColdStartSnapshot: boolean;
	savedFeeds?: Map<string, TimelineReturn>;
	setFailedSourceKeys: Dispatch<SetStateAction<ReadonlySet<string>>>;
	handleSelectTimelineSrc: (key: PakkiTimelineSrc) => void;
	reloadActive: RefObject<(() => Promise<void>) | null>;
};

const MAX_SAVED_TIMELINE_FEEDS = 12;
const channelMuteLookups = new Map<string, { generation: number; promise: Promise<boolean | null> }>();

function resolveChannelMutedStatus(channelId: string): Promise<boolean | null> {
	const cached = getPakkiChannelMuted(channelId);
	if (cached !== undefined) return Promise.resolve(cached);
	const generation = getPakkiEntityStoreGeneration();
	const inflight = channelMuteLookups.get(channelId);
	if (inflight && inflight.generation === generation) return inflight.promise;
	const pending = pakkiApi<Misskey.entities.Channel>('channels/show', { channelId })
		.then((ch) => {
			if (generation !== getPakkiEntityStoreGeneration()) return null;
			const latest = getPakkiChannelMuted(channelId);
			if (latest !== undefined) return latest;
			const muted = Boolean(ch?.isMuting);
			setPakkiChannelMuted(channelId, muted);
			return muted;
		})
		.catch(() => null)
		.finally(() => {
			if (channelMuteLookups.get(channelId)?.promise === pending) {
				channelMuteLookups.delete(channelId);
			}
		});
	channelMuteLookups.set(channelId, { generation, promise: pending });
	return pending;
}

function TimelinePane({
	active, visible, onReady, feed, cacheVersion, skipColdStartSnapshot, savedFeeds, setFailedSourceKeys, handleSelectTimelineSrc, reloadActive,
}: TimelinePaneProps) {
	const bridge = useOptionalPakkiBridge();
	const shownRoute = useOptionalPakkiShownRoute();
	const parentNoteCtx = usePakkiNoteContext();
	const signedIn = usePakkiSnapshotSelector((s) => Boolean(s?.user));
	const currentUserId = usePakkiSnapshotSelector((s) => s?.user?.id ?? '');
	const ltlAvailable = usePakkiSnapshotField('ltlAvailable') ?? true;
	const isManagedTimeline = usePakkiSnapshotSelector((s) => Boolean(shownRoute ? shownRoute.isTimelineRoute : s?.isTimelineRoute));
	const realtimeMode = usePakkiSnapshotField('realtimeMode') ?? true;
	const snapshotAnimation = Boolean(usePakkiSnapshotField('animation'));
	const pollingInterval = usePakkiSnapshotField('pollingInterval');
	const apiParamsKey = useMemo(() => JSON.stringify(feed.apiParams), [feed.apiParams]);
	const channelParamsKey = useMemo(() => JSON.stringify(feed.channelParams), [feed.channelParams]);
	const reloadKey = `${feed.key}|${apiParamsKey}|${feed.filter.withSensitive ? 1 : 0}|${currentUserId}`;

	const liveRef = useRef({ feed, currentUserId, bridge, signedIn, active, visible, reloadKey, skipColdStartSnapshot, realtimeMode });
	liveRef.current = { feed, currentUserId, bridge, signedIn, active, visible, reloadKey, skipColdStartSnapshot, realtimeMode };
	const bootPrefetchBridgeRef = useRef<{
		reloadKey: string;
		kind: 'since' | 'empty';
		sinceId: string | null;
	} | null>(null);
	const channelConnRef = useRef<PakkiChannelConnection | null>(null);
	const maybeBridgeBootPrefetchRef = useRef<() => void>(() => {});
	const mountedRef = useRef(true);
	useEffect(() => {
		mountedRef.current = true;
		return () => { mountedRef.current = false; };
	}, []);
	const [syncedCacheVersion, setSyncedCacheVersion] = useState(cacheVersion);
	const syncedCacheVersionRef = useRef(syncedCacheVersion);
	syncedCacheVersionRef.current = syncedCacheVersion;
	const pendingInitVersionRef = useRef(cacheVersion);
	const requestedCacheVersionRef = useRef(cacheVersion);
	const prevReloadKeyRef = useRef(reloadKey);
	const prevActiveRef = useRef(active);

	const paginatorFetcher = useCallback(async (
		endpoint: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
		options?: { priority?: 'low' | 'high' | 'auto'; silent?: boolean },
	): Promise<Misskey.entities.Note[]> => {
		try {
			if (options?.priority !== 'low') {
				const accountId = liveRef.current.currentUserId || null;
				const prefetchKey = buildBootTimelinePrefetchKey('pakki', accountId, endpoint, params);
				const prefetched = pakkiBootTimelinePrefetch.consume({ key: prefetchKey, accountId, signal });
				if (prefetched) {
					const prefetchedItems = await prefetched;
					if (!signal?.aborted) {
						bootPrefetchBridgeRef.current = {
							reloadKey: liveRef.current.reloadKey,
							kind: prefetchedItems.length > 0 ? 'since' : 'empty',
							sinceId: prefetchedItems.length > 0
								? prefetchedItems.reduce((max, item) => (item.id > max ? item.id : max), prefetchedItems[0]!.id)
								: null,
						};
					}
					return prefetchedItems;
				}
			}
			return options !== undefined
				? await pakkiApi<Misskey.entities.Note[]>(endpoint, params, signal, undefined, options)
				: await pakkiApi<Misskey.entities.Note[]>(endpoint, params, signal);
		} catch (err) {
			if (liveRef.current.active && !signal?.aborted && (endpoint === 'antennas/notes' || endpoint === 'notes/user-list-timeline' || endpoint === 'channels/timeline') && isMissingSourceError(err)) {
				const missingKey = endpoint === 'antennas/notes'
					? `antenna:${String(params.antennaId ?? '')}`
					: endpoint === 'channels/timeline'
						? `channel:${String(params.channelId ?? '')}`
						: `list:${String(params.listId ?? '')}`;
				setFailedSourceKeys((prev) => (prev.has(missingKey) ? prev : new Set([...prev, missingKey])));
				return [];
			}
			throw err;
		}
	}, [setFailedSourceKeys]);

	const filterFetchedItems = useCallback((items: Misskey.entities.Note[]): Misskey.entities.Note[] => {
		const { feed: activeFeed, currentUserId: myId, signedIn: isSignedIn } = liveRef.current;
		const visible = items.filter((note) => !isPakkiTimelineHiddenDirectMessage(note, activeFeed.kind, myId, isSignedIn));
		if (visible.length > 0) ingestPakkiNotes(visible);
		return visible;
	}, []);

	const [initial, setInitial] = useState(() => {
		const saved = savedFeeds?.get(reloadKey) ?? null;
		if (!saved || (saved.cacheVersion != null && saved.cacheVersion !== cacheVersion)) return null;
		const restoreNote = (item: Misskey.entities.Note, depth = 0): Misskey.entities.Note => {
			const base = visiblePakkiNote(getPakkiNote(item.id) ?? item) ?? item;
			if (depth >= 2) return base;
			const nextReply = base.reply ? restoreNote(base.reply, depth + 1) : base.reply;
			const nextRenote = base.renote ? restoreNote(base.renote, depth + 1) : base.renote;
			const nextThreadRoot = base.threadRoot ? restoreNote(base.threadRoot, depth + 1) : base.threadRoot;
			if (nextReply === base.reply && nextRenote === base.renote && nextThreadRoot === base.threadRoot) {
				return base;
			}
			return {
				...base,
				...(nextReply !== base.reply ? { reply: nextReply } : {}),
				...(nextRenote !== base.renote ? { renote: nextRenote } : {}),
				...(nextThreadRoot !== base.threadRoot ? { threadRoot: nextThreadRoot } : {}),
			};
		};
		const restore = (items: Misskey.entities.Note[]) => items.map(item => restoreNote(item));
		if (saved.history !== historyKey()) {
			return { preview: visiblePageItems(restore(saved.page.items.slice(0, FIRST_FETCH_LIMIT))) };
		}
		const confirmedScope = saved.confirmedScope && isTimelineSnapshotScopeCurrent(saved.confirmedScope, isSigningOut)
			? saved.confirmedScope
			: null;
		if (!active) {
			const hasTrimmedHead = saved.page.headCursorId != null
				&& saved.page.items[0]?.id != null
				&& saved.page.items[0].id < saved.page.headCursorId;
			if (saved.page.retrySinceId != null || hasTrimmedHead) {
				const restoredItems = restore(saved.page.items);
				const trimmed = restoredItems.length > MAX_ITEMS;
				const nextItems = trimmed ? restoredItems.slice(0, MAX_ITEMS) : restoredItems;
				return {
					list: null,
					expandedThreads: saved.expandedThreads,
					confirmedScope,
					resume: {
						items: nextItems,
						aheadQueueItems: restore(saved.page.aheadQueueItems),
						canFetchOlder: saved.page.canFetchOlder || trimmed,
						canFetchNewer: saved.page.canFetchNewer,
						rawOldestCursor: trimmed ? (nextItems.at(-1)?.id ?? saved.page.rawOldestCursor ?? null) : saved.page.rawOldestCursor,
						headCursorId: saved.page.headCursorId,
						retrySinceId: saved.page.retrySinceId ?? null,
					},
				};
			}
			const seen = new Set<string>();
			const merged: Misskey.entities.Note[] = [];
			for (const note of restore([...saved.page.aheadQueueItems, ...saved.page.items])) {
				if (seen.has(note.id)) continue;
				seen.add(note.id);
				merged.push(note);
			}
			const trimmed = merged.length > MAX_ITEMS;
			const nextItems = trimmed ? merged.slice(0, MAX_ITEMS) : merged;
			return {
				list: null,
				expandedThreads: saved.expandedThreads,
				confirmedScope,
				resume: {
					items: nextItems,
					aheadQueueItems: [],
					canFetchOlder: saved.page.canFetchOlder || trimmed,
					canFetchNewer: saved.page.canFetchNewer,
					rawOldestCursor: trimmed ? (nextItems.at(-1)?.id ?? saved.page.rawOldestCursor ?? null) : saved.page.rawOldestCursor,
					headCursorId: saved.page.headCursorId,
					retrySinceId: null,
				},
			};
		}
		return {
			list: saved.list,
			expandedThreads: saved.expandedThreads,
			confirmedScope,
			resume: {
				...saved.page,
				items: restore(saved.page.items),
				aheadQueueItems: restore(saved.page.aheadQueueItems),
			},
		};
	});
	const listSnapshot = useRef(initial?.list ?? null);
	const expandedThreads = useMemo(() => initial?.expandedThreads ?? new Set<string>(), [reloadKey]);
	const returning = useRef(Boolean(active && initial?.resume));
	const shouldDeferInitially = isPakkiBootManaged() && feed.enabled && !active && !visible && !initial?.resume;
	const [paneLifecycle, setPaneLifecycle] = useState<{
		reloadKey: string;
		status: 'deferred' | 'loading' | 'settled' | 'resumed';
	}>(() => ({
		reloadKey,
		status: initial?.resume ? 'resumed' : (shouldDeferInitially ? 'deferred' : 'loading'),
	}));
	const currentLifecycle = paneLifecycle.reloadKey === reloadKey
		? paneLifecycle.status
		: (initial?.resume ? 'resumed' : (shouldDeferInitially ? 'deferred' : 'loading'));
	const paneStatusRef = useRef(currentLifecycle);
	paneStatusRef.current = currentLifecycle;
	const hadResumeForKeyRef = useRef(Boolean(initial?.resume));
	const confirmedScopeRef = useRef<TimelineSnapshotScope | null>(initial?.confirmedScope ?? null);
	const pendingScopeRef = useRef<TimelineSnapshotScope | null>(null);
	const bgPrewarmInFlightRef = useRef(false);
	const handlePaginatorInit = useCallback((
		phase: 'start' | 'success' | 'error' | 'aborted',
		meta?: { background?: boolean; httpStatus?: number | null; errorCode?: string | null },
	) => {
		const fallbackToken = ++coldStartFallbackTokenRef.current;
		const key = liveRef.current.reloadKey;
		if (phase === 'start') {
			pendingInitVersionRef.current = getPakkiTimelineCacheVersion();
			pendingScopeRef.current = captureTimelineSnapshotScope(localHost, liveRef.current.currentUserId || null);
			needsOfflineSnapshotRevalidateRef.current = null;
			paneStatusRef.current = 'loading';
			if (mountedRef.current) {
				setPaneLifecycle({ reloadKey: key, status: 'loading' });
			}
			return;
		}
		if (!mountedRef.current) return;
		if (phase === 'aborted') {
			pendingScopeRef.current = null;
			needsOfflineSnapshotRevalidateRef.current = null;
			if (!liveRef.current.active && !liveRef.current.visible) {
				paneStatusRef.current = 'deferred';
				setPaneLifecycle({ reloadKey: key, status: 'deferred' });
			} else {
				void paginatorRef.current.init();
			}
			return;
		}
		if (phase === 'success') {
			const nextVersion = pendingInitVersionRef.current;
			syncedCacheVersionRef.current = Math.max(syncedCacheVersionRef.current, nextVersion);
			setSyncedCacheVersion((prev) => Math.max(prev, nextVersion));
			confirmedScopeRef.current = pendingScopeRef.current && isTimelineSnapshotScopeCurrent(pendingScopeRef.current, isSigningOut)
				? pendingScopeRef.current
				: null;
			pendingScopeRef.current = null;
			needsOfflineSnapshotRevalidateRef.current = null;
			paneStatusRef.current = 'settled';
			setPaneLifecycle({ reloadKey: key, status: 'settled' });
			if (liveRef.current.active && !meta?.background && (paginatorRef.current.getItems?.() ?? paginatorRef.current.items).length === 0) {
				markPakkiBootSettled();
			}
			maybeBridgeBootPrefetchRef.current();
			return;
		}
		const errScope = pendingScopeRef.current ?? captureTimelineSnapshotScope(localHost, liveRef.current.currentUserId || null);
		pendingScopeRef.current = null;
		paneStatusRef.current = 'settled';
		setPaneLifecycle({ reloadKey: key, status: 'settled' });
		const activeFeedForErr = liveRef.current.feed;
		const errFilterSig = `${activeFeedForErr.filter.withRenotes ? 1 : 0}|${activeFeedForErr.filter.withReplies ? 1 : 0}|${activeFeedForErr.filter.onlyFiles ? 1 : 0}`;
		if (isTimelineDisabledErrorCode(meta?.errorCode)) {
			needsOfflineSnapshotRevalidateRef.current = null;
			confirmedScopeRef.current = null;
			void deleteTimelineSnapshotKey({
				scope: errScope,
				feedKey: activeFeedForErr.key,
				filterSig: errFilterSig,
				isSigningOut,
			});
			if (!meta?.background && liveRef.current.active) {
				markPakkiBootSettled();
			}
			return;
		}
		if (meta?.httpStatus === 401 || meta?.httpStatus === 403) {
			needsOfflineSnapshotRevalidateRef.current = null;
			confirmedScopeRef.current = null;
			void purgeAccountTimelineSnapshots(localHost, errScope.accountId);
			if (!meta?.background && liveRef.current.active) {
				markPakkiBootSettled();
			}
			return;
		}
		if (!meta?.background && liveRef.current.active) {
			if (
				liveRef.current.skipColdStartSnapshot
				&& isRecoverableTimelineOfflineFallbackError(meta?.httpStatus, meta?.errorCode)
				&& canUseTimelineSnapshotStorage()
				&& isEligibleTimelineSnapshotFeed(liveRef.current.feed.key, liveRef.current.signedIn)
			) {
				const expectedReloadKey = liveRef.current.reloadKey;
				const activeFeed = liveRef.current.feed;
				void readTimelineSnapshot({
					scope: errScope,
					feedKey: activeFeed.key,
					filterSig: errFilterSig,
					isSigningOut,
				}).then((snapshot) => {
					if (
						mountedRef.current
						&& liveRef.current.active
						&& liveRef.current.reloadKey === expectedReloadKey
						&& coldStartFallbackTokenRef.current === fallbackToken
						&& snapshot
						&& isTimelineSnapshotScopeCurrent(errScope, isSigningOut)
					) {
						seedPakkiMfmParseCache(snapshot.mfmAsts);
						ingestPakkiNotes(snapshot.notes);
						const restored = snapshot.notes.map((item) => getPakkiNote(item.id) ?? item);
						confirmedScopeRef.current = null;
						needsOfflineSnapshotRevalidateRef.current = expectedReloadKey;
						paginatorRef.current.hydrateFromSnapshot?.(restored, {
							canFetchOlder: snapshot.canFetchOlder,
							rawOldestCursor: snapshot.rawOldestCursor,
							syncError: classifyApiSyncError(meta?.httpStatus, meta?.errorCode),
						});
						paginatorRef.current.markSnapshotCatchUpPending?.();
					}
				}).finally(() => {
					markPakkiBootSettled();
				});
			} else {
				markPakkiBootSettled();
			}
		}
	}, []);
	const canAttemptSnapshot = !skipColdStartSnapshot
		&& active
		&& feed.enabled
		&& !hadResumeForKeyRef.current
		&& currentLifecycle !== 'settled'
		&& currentLifecycle !== 'resumed'
		&& !bgPrewarmInFlightRef.current
		&& canUseTimelineSnapshotStorage()
		&& isEligibleTimelineSnapshotFeed(feed.key, signedIn);
	const filterSig = `${feed.filter.withRenotes ? 1 : 0}|${feed.filter.withReplies ? 1 : 0}|${feed.filter.onlyFiles ? 1 : 0}`;
	const snapshotHydratedRef = useRef(false);
	const snapshotStartedRef = useRef<string | null>(null);
	const snapshotRunTokenRef = useRef(0);
	const coldStartFallbackTokenRef = useRef(0);
	const needsOfflineSnapshotRevalidateRef = useRef<string | null>(null);
	const offlineRevalidateInFlightRef = useRef<{ key: string; promise: Promise<void> } | null>(null);
	const releaseSnapshotHoldRef = useRef<(() => void) | null>(null);
	const snapshotCheckingRef = useRef(canAttemptSnapshot);
	if (prevReloadKeyRef.current !== reloadKey) {
		prevReloadKeyRef.current = reloadKey;
		prevActiveRef.current = active;
		bootPrefetchBridgeRef.current = null;
		coldStartFallbackTokenRef.current += 1;
		needsOfflineSnapshotRevalidateRef.current = null;
		offlineRevalidateInFlightRef.current = null;
		requestedCacheVersionRef.current = cacheVersion;
		hadResumeForKeyRef.current = Boolean(initial?.resume);
		confirmedScopeRef.current = null;
		pendingScopeRef.current = null;
		snapshotStartedRef.current = null;
		snapshotHydratedRef.current = false;
		snapshotCheckingRef.current = !skipColdStartSnapshot
			&& active
			&& feed.enabled
			&& !initial?.resume
			&& currentLifecycle !== 'settled'
			&& currentLifecycle !== 'resumed'
			&& !bgPrewarmInFlightRef.current
			&& canUseTimelineSnapshotStorage()
			&& isEligibleTimelineSnapshotFeed(feed.key, signedIn);
	} else if (!prevActiveRef.current && active) {
		prevActiveRef.current = true;
		if (canAttemptSnapshot) {
			snapshotCheckingRef.current = true;
		}
	} else if (prevActiveRef.current !== active) {
		prevActiveRef.current = active;
	}
	const handlePaginatorAuthError = useCallback(() => {
		const scope = confirmedScopeRef.current
			?? pendingScopeRef.current
			?? captureTimelineSnapshotScope(localHost, liveRef.current.currentUserId || null);
		needsOfflineSnapshotRevalidateRef.current = null;
		confirmedScopeRef.current = null;
		void purgeAccountTimelineSnapshots(localHost, scope.accountId);
	}, []);
	const handlePaginatorFeedDenied = useCallback(() => {
		const scope = confirmedScopeRef.current
			?? pendingScopeRef.current
			?? captureTimelineSnapshotScope(localHost, liveRef.current.currentUserId || null);
		const activeFeed = liveRef.current.feed;
		const filterSigNow = `${activeFeed.filter.withRenotes ? 1 : 0}|${activeFeed.filter.withReplies ? 1 : 0}|${activeFeed.filter.onlyFiles ? 1 : 0}`;
		needsOfflineSnapshotRevalidateRef.current = null;
		confirmedScopeRef.current = null;
		void deleteTimelineSnapshotKey({
			scope,
			feedKey: activeFeed.key,
			filterSig: filterSigNow,
			isSigningOut,
		});
	}, []);
	const canForegroundLoad = active || visible || Boolean(initial?.resume);
	const paginatorEnabled = feed.enabled && !snapshotCheckingRef.current && (canForegroundLoad || currentLifecycle !== 'deferred');
	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: feed.endpoint,
		params: feed.apiParams,
		enabled: paginatorEnabled,
		resume: initial?.resume,
		historyCache: false,
		reloadKey,
		fetcher: paginatorFetcher,
		allowSpeculativePrefetch: true,
		onItemsFetched: filterFetchedItems,
		onInit: handlePaginatorInit,
		onAuthError: handlePaginatorAuthError,
		onFeedDenied: handlePaginatorFeedDenied,
	});
	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;
	const preview = (paginator.fetching || currentLifecycle === 'deferred') ? initial?.preview : null;

	const persistSnapshotNow = useCallback((
		itemsOverride?: readonly Misskey.entities.Note[],
		canFetchOlderOverride?: boolean,
		rawOldestOverride?: string | null,
	) => {
		if (!canUseTimelineSnapshotStorage()) return;
		const { feed: activeFeed, signedIn: isSignedIn } = liveRef.current;
		if (!isEligibleTimelineSnapshotFeed(activeFeed.key, isSignedIn)) return;
		if (paginatorRef.current.error) return;
		const scope = confirmedScopeRef.current;
		if (!scope || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return;
		const filterSigNow = `${activeFeed.filter.withRenotes ? 1 : 0}|${activeFeed.filter.withReplies ? 1 : 0}|${activeFeed.filter.onlyFiles ? 1 : 0}`;
		const curItems = itemsOverride ?? paginatorRef.current.items;
		if (curItems.length === 0 && (itemsOverride !== undefined || !paginatorRef.current.hasStagedGapPage?.())) {
			void deleteTimelineSnapshotKey({
				scope,
				feedKey: activeFeed.key,
				filterSig: filterSigNow,
				isSigningOut,
			});
			return;
		}
		if (itemsOverride === undefined && (paginatorRef.current.hasStagedGapPage?.() || paginatorRef.current.aheadQueueCount > 0 || paginatorRef.current.getHasTrimmedHead?.())) return;
		const rawNotes = curItems
			.map((note) => getPakkiHydratedRawServerNote(note))
			.filter((note): note is Misskey.entities.Note => note != null);
		if (rawNotes.length === 0) {
			void deleteTimelineSnapshotKey({
				scope,
				feedKey: activeFeed.key,
				filterSig: filterSigNow,
				isSigningOut,
			});
			return;
		}
		const mfmAsts = collectPakkiMfmAstEntriesForNotes(rawNotes);
		scheduleTimelineSnapshotSave({
			scope,
			feedKey: activeFeed.key,
			filterSig: filterSigNow,
			notes: rawNotes,
			canFetchOlder: canFetchOlderOverride ?? paginatorRef.current.canFetchOlder,
			rawOldestCursor: rawOldestOverride ?? paginatorRef.current.rawOldestCursor ?? rawNotes.at(-1)?.id ?? null,
			mfmAsts,
			useRecordedBaselines: false,
			isSigningOut,
		});
	}, []);

	const persistSnapshotAfterEntityMutation = useCallback((options?: { invalidateIfUnconfirmed?: boolean }) => {
		if (!canUseTimelineSnapshotStorage()) return;
		const { feed: activeFeed, signedIn: isSignedIn, currentUserId: myId } = liveRef.current;
		if (!isEligibleTimelineSnapshotFeed(activeFeed.key, isSignedIn)) return;
		const filterSigNow = `${activeFeed.filter.withRenotes ? 1 : 0}|${activeFeed.filter.withReplies ? 1 : 0}|${activeFeed.filter.onlyFiles ? 1 : 0}`;
		const scope = confirmedScopeRef.current;
		if (!scope || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) {
			if (options?.invalidateIfUnconfirmed) {
				const fallbackScope = captureTimelineSnapshotScope(localHost, myId || null);
				if (isTimelineSnapshotScopeCurrent(fallbackScope, isSigningOut)) {
					void deleteTimelineSnapshotKey({
						scope: fallbackScope,
						feedKey: activeFeed.key,
						filterSig: filterSigNow,
						isSigningOut,
					});
				}
			}
			return;
		}
		if (paginatorRef.current.error) return;
		if (
			paginatorRef.current.hasStagedGapPage?.()
			|| paginatorRef.current.aheadQueueCount > 0
			|| paginatorRef.current.getHasTrimmedHead?.()
		) {
			void deleteTimelineSnapshotKey({
				scope,
				feedKey: activeFeed.key,
				filterSig: filterSigNow,
				isSigningOut,
			});
			return;
		}
		persistSnapshotNow(paginatorRef.current.getItems?.() ?? paginatorRef.current.items);
	}, [persistSnapshotNow]);

	const bgPrewarmId = `pakki:tl-prewarm:${reloadKey}`;

	useEffect(() => {
		if (!isPakkiBootManaged() || !feed.enabled || active || visible || initial?.resume || feed.kind === 'global') {
			if (!bgPrewarmInFlightRef.current) {
				cancelPakkiWarmup(bgPrewarmId);
			}
			return;
		}
		if (currentLifecycle !== 'deferred') return;
		enqueuePakkiWarmup({
			id: bgPrewarmId,
			group: 'timeline:bg-tabs',
			lane: 'idle',
			priority: 2,
			mode: 'repeatable',
			resource: 'network',
			allowOnSaveData: false,
			interTaskDelayMs: 300,
			run: async (signal) => {
				if (
					!mountedRef.current
					|| signal.aborted
					|| liveRef.current.reloadKey !== reloadKey
					|| liveRef.current.active
					|| liveRef.current.visible
					|| paneStatusRef.current !== 'deferred'
				) {
					return;
				}
				bgPrewarmInFlightRef.current = true;
				try {
					await paginatorRef.current.init({ background: true, externalSignal: signal });
				} finally {
					bgPrewarmInFlightRef.current = false;
				}
			},
		});
		return () => {
			if (!liveRef.current.active && !liveRef.current.visible && paneStatusRef.current === 'deferred' && !bgPrewarmInFlightRef.current) {
				cancelPakkiWarmup(bgPrewarmId);
			}
		};
	}, [active, bgPrewarmId, currentLifecycle, feed.enabled, feed.kind, initial?.resume, reloadKey, visible]);

	useEffect(() => () => {
		cancelPakkiWarmup(bgPrewarmId);
	}, [bgPrewarmId]);

	useEffect(() => {
		if (initial && !paginator.fetching && currentLifecycle !== 'deferred' && currentLifecycle !== 'loading') {
			setInitial(null);
		}
	}, [currentLifecycle, initial, paginator.fetching]);

	useLayoutEffect(() => {
		if (!active) return;
		reloadActive.current = paginator.reload;
		return () => { reloadActive.current = null; };
	}, [active, paginator.reload, reloadActive]);

	useLayoutEffect(() => {
		if (!savedFeeds) return;
		const history = historyKey();
		savedFeeds.delete(reloadKey);
		return () => {
			const cur = paginatorRef.current;
			const items = [...(cur.getItems?.() ?? cur.items)];
			const aheadQueueItems = [...(cur.getAheadQueueItems?.() ?? cur.aheadQueueItems)];
			const { canFetchOlder, canFetchNewer, order, initialDate, searchQuery, error } = cur;
			const fetching = cur.getFetching ? cur.getFetching() : cur.fetching;
			if (
				syncedCacheVersionRef.current !== getPakkiTimelineCacheVersion()
				|| fetching
				|| error
				|| !items.length
				|| cur.hasStagedGapPage?.()
				|| needsOfflineSnapshotRevalidateRef.current === reloadKey
			) return;
			const hasGap = Boolean(cur.getHasCatchUpGap?.());
			const rawRetrySinceId = hasGap ? (cur.getRetrySinceId?.() ?? null) : null;
			const currentHeadCursorId = cur.getHeadCursorId?.() ?? cur.headCursorId ?? null;
			let visibleNewestId: string | null = null;
			if (hasGap) {
				for (const item of items) {
					if (visibleNewestId == null || item.id > visibleNewestId) visibleNewestId = item.id;
				}
			}
			const effectiveReadCeiling = currentHeadCursorId != null && (visibleNewestId == null || currentHeadCursorId > visibleNewestId)
				? currentHeadCursorId
				: visibleNewestId;
			const retrySinceId = hasGap
				? (rawRetrySinceId != null && effectiveReadCeiling != null
					? (rawRetrySinceId < effectiveReadCeiling ? rawRetrySinceId : effectiveReadCeiling)
					: (rawRetrySinceId ?? effectiveReadCeiling))
				: null;
			const anchorId = listSnapshot.current?.layout.anchor(listSnapshot.current.viewport.top)?.id ?? null;
			const page = trimPakkiSnapshotWindow(
				{
					items,
					aheadQueueItems: hasGap ? [] : aheadQueueItems,
					canFetchOlder,
					canFetchNewer,
					order,
					initialDate,
					searchQuery,
					rawOldestCursor: cur.getRawOldestCursor?.() ?? cur.rawOldestCursor ?? null,
					headCursorId: currentHeadCursorId,
					retrySinceId,
				},
				{ anchorId },
			);
			const currentConfirmedScope = confirmedScopeRef.current;
			savedFeeds.set(reloadKey, {
				history,
				cacheVersion: syncedCacheVersionRef.current,
				list: listSnapshot.current,
				expandedThreads,
				page,
				confirmedScope: currentConfirmedScope && isTimelineSnapshotScopeCurrent(currentConfirmedScope, isSigningOut)
					? currentConfirmedScope
					: null,
			});
			const countSavedFeedsItems = () => {
				let total = 0;
				for (const feedEntry of savedFeeds.values()) {
					total += feedEntry.page.items.length + feedEntry.page.aheadQueueItems.length;
				}
				return total;
			};
			while (
				savedFeeds.size > MAX_SAVED_TIMELINE_FEEDS
				|| (savedFeeds.size > 1 && countSavedFeedsItems() > PAKKI_MAX_TOTAL_HISTORY_ITEMS)
			) {
				const oldest = savedFeeds.keys().next().value;
				if (oldest === undefined) break;
				savedFeeds.delete(oldest);
			}
		};
	}, [expandedThreads, reloadKey, savedFeeds]);

	const isCacheStale = syncedCacheVersion < cacheVersion;

	useEffect(() => {
		if (!active || !feed.enabled || snapshotCheckingRef.current || paginator.fetching || paginator.error) return;
		if (!canUseTimelineSnapshotStorage() || !isEligibleTimelineSnapshotFeed(feed.key, signedIn)) return;
		persistSnapshotNow();
	}, [active, feed.enabled, feed.key, paginator.canFetchOlder, paginator.error, paginator.fetching, paginator.items, persistSnapshotNow, signedIn]);

	useEffect(() => {
		if (paginator.fetching) return;
		if (feed.enabled && currentLifecycle !== 'settled' && currentLifecycle !== 'resumed') return;
		onReady(feed.key, true);
		return () => onReady(feed.key, false);
	}, [currentLifecycle, feed.enabled, feed.key, onReady, paginator.fetching]);

	const timelineContainerRef = useRef<HTMLDivElement | null>(null);
	const [postedId, setPostedId] = useState<string>();
	const recoveryCallbacksRef = useRef<{ atTop: () => boolean; paused: () => boolean }>({ atTop: () => true, paused: () => false });
	const revalidateOfflineSnapshot = useCallback((keepPosition = false, silent = false): Promise<void> | undefined => {
		const cur = paginatorRef.current;
		const key = liveRef.current.reloadKey;
		if (needsOfflineSnapshotRevalidateRef.current !== key || !cur.catchUpFromSnapshot) {
			return undefined;
		}
		if (offlineRevalidateInFlightRef.current?.key === key) {
			return offlineRevalidateInFlightRef.current.promise;
		}
		const scope = captureTimelineSnapshotScope(localHost, liveRef.current.currentUserId || null);
		const activeFeed = liveRef.current.feed;
		const filterSigNow = `${activeFeed.filter.withRenotes ? 1 : 0}|${activeFeed.filter.withReplies ? 1 : 0}|${activeFeed.filter.onlyFiles ? 1 : 0}`;
		const run = cur.catchUpFromSnapshot({
			silent,
			atTopAtCommit: () => !keepPosition && liveRef.current.active && recoveryCallbacksRef.current.atTop() && (typeof window === 'undefined' || !window.document.hidden),
			onAuthError: () => {
				if (needsOfflineSnapshotRevalidateRef.current === key) {
					needsOfflineSnapshotRevalidateRef.current = null;
				}
				confirmedScopeRef.current = null;
				void purgeAccountTimelineSnapshots(localHost, scope.accountId);
			},
			onFeedDenied: () => {
				if (needsOfflineSnapshotRevalidateRef.current === key) {
					needsOfflineSnapshotRevalidateRef.current = null;
				}
				confirmedScopeRef.current = null;
				void deleteTimelineSnapshotKey({
					scope,
					feedKey: activeFeed.key,
					filterSig: filterSigNow,
					isSigningOut,
				});
			},
			onReconciled: (items, canFetchOlder, rawOldestCursor) => {
				if (needsOfflineSnapshotRevalidateRef.current === key) {
					needsOfflineSnapshotRevalidateRef.current = null;
				}
				if (!mountedRef.current || liveRef.current.reloadKey !== key || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return;
				confirmedScopeRef.current = scope;
				persistSnapshotNow(items, canFetchOlder, rawOldestCursor);
			},
		}).then((ok) => {
			if (!ok && mountedRef.current && liveRef.current.reloadKey === key && needsOfflineSnapshotRevalidateRef.current === key) {
				paginatorRef.current.markSnapshotCatchUpPending?.();
			}
		}).finally(() => {
			if (offlineRevalidateInFlightRef.current?.promise === run) {
				offlineRevalidateInFlightRef.current = null;
			}
		});
		offlineRevalidateInFlightRef.current = { key, promise: run };
		return run;
	}, [persistSnapshotNow]);
	const { paused, atTop, recover, syncing, show } = usePakkiTimelineRecovery(
		timelineContainerRef, paginatorRef, active && feed.enabled, realtimeMode, reloadKey, snapshotAnimation,
		(opts) => revalidateOfflineSnapshot(opts?.keepPosition ?? true),
	);
	recoveryCallbacksRef.current = { atTop, paused };

	const maybeBridgeBootPrefetch = useCallback(() => {
		const pending = bootPrefetchBridgeRef.current;
		if (!pending || pending.reloadKey !== liveRef.current.reloadKey) return;
		if (!liveRef.current.realtimeMode) {
			bootPrefetchBridgeRef.current = null;
			return;
		}
		const curFetching = paginatorRef.current.getFetching ? paginatorRef.current.getFetching() : paginatorRef.current.fetching;
		if (!liveRef.current.active || !liveRef.current.feed.enabled || curFetching) return;
		const conn = channelConnRef.current;
		if (!conn || (conn.isReady && !conn.isReady())) return;
		bootPrefetchBridgeRef.current = null;
		if (pending.kind === 'since' && pending.sinceId != null) {
			paginatorRef.current.seedRetrySinceId?.(pending.sinceId);
			void paginatorRef.current.fetchNewer({
				catchUp: true,
				toQueue: () => Boolean(paginatorRef.current.getHasTrimmedHead?.()) || !liveRef.current.active || !atTop() || paused(),
				trim: true,
			});
			return;
		}
		if (pending.kind === 'empty') {
			void paginatorRef.current.reload({ keepItems: true });
		}
	}, [atTop, paused]);
	maybeBridgeBootPrefetchRef.current = maybeBridgeBootPrefetch;

	useEffect(() => {
		if (!paginator.fetching) {
			maybeBridgeBootPrefetch();
		}
	}, [active, feed.enabled, maybeBridgeBootPrefetch, paginator.fetching, realtimeMode, reloadKey]);

	const catchUp = useCallback((keepPosition = false) => {
		const cur = paginatorRef.current;
		if (cur.error) {
			void cur.reload();
		} else if (!cur.fetching) {
			const revalidating = revalidateOfflineSnapshot(keepPosition);
			if (revalidating) {
				void revalidating;
				return;
			}
			void cur.fetchNewer({
				catchUp: true,
				toQueue: () => keepPosition || Boolean(paginatorRef.current.getHasTrimmedHead?.()) || !liveRef.current.active || !atTop() || paused(),
				trim: true,
			});
		}
	}, [atTop, paused, revalidateOfflineSnapshot]);

	useEffect(() => {
		const token = ++snapshotRunTokenRef.current;
		return () => {
			if (snapshotRunTokenRef.current === token) {
				snapshotRunTokenRef.current += 1;
			}
			coldStartFallbackTokenRef.current += 1;
			releaseSnapshotHoldRef.current?.();
			releaseSnapshotHoldRef.current = null;
		};
	}, [reloadKey]);

	useEffect(() => {
		if (
			skipColdStartSnapshot
			|| !active
			|| !feed.enabled
			|| snapshotStartedRef.current === reloadKey
			|| hadResumeForKeyRef.current
			|| paneStatusRef.current === 'settled'
			|| paneStatusRef.current === 'resumed'
			|| !canUseTimelineSnapshotStorage()
			|| !isEligibleTimelineSnapshotFeed(feed.key, signedIn)
		) {
			return;
		}
		snapshotStartedRef.current = reloadKey;
		const runToken = snapshotRunTokenRef.current;
		const isCancelled = () => !mountedRef.current || snapshotRunTokenRef.current !== runToken || liveRef.current.reloadKey !== reloadKey;
		const scope = captureTimelineSnapshotScope(localHost, currentUserId || null);
		const releaseHold = holdPakkiBootGate(`timeline:snapshot-catchup:${feed.key}`);
		releaseSnapshotHoldRef.current = releaseHold;
		void (async () => {
			try {
				const snapshot = await readTimelineSnapshot({
					scope,
					feedKey: feed.key,
					filterSig,
					isSigningOut,
				});
				if (
					isCancelled()
					|| hadResumeForKeyRef.current
					|| paneStatusRef.current === 'settled'
					|| paneStatusRef.current === 'resumed'
				) {
					return;
				}
				if (snapshot && isTimelineSnapshotScopeCurrent(scope, isSigningOut)) {
					if (liveRef.current.active) {
						snapshotHydratedRef.current = true;
					}
					seedPakkiMfmParseCache(snapshot.mfmAsts);
					ingestPakkiNotes(snapshot.notes);
					const restored = snapshot.notes.map((item) => getPakkiNote(item.id) ?? item);
					paginatorRef.current.hydrateFromSnapshot?.(restored, {
						canFetchOlder: snapshot.canFetchOlder,
						rawOldestCursor: snapshot.rawOldestCursor,
					});
					if (bgPrewarmInFlightRef.current) {
						bgPrewarmInFlightRef.current = false;
						cancelPakkiWarmup(bgPrewarmId);
					}
					snapshotCheckingRef.current = false;
					confirmedScopeRef.current = null;
					needsOfflineSnapshotRevalidateRef.current = reloadKey;
					const curVer = getPakkiTimelineCacheVersion();
					syncedCacheVersionRef.current = Math.max(syncedCacheVersionRef.current, curVer);
					setSyncedCacheVersion((prev) => Math.max(prev, curVer));
					paneStatusRef.current = 'settled';
					setPaneLifecycle({ reloadKey, status: 'settled' });
					await revalidateOfflineSnapshot(false);
					return;
				}
				snapshotCheckingRef.current = false;
				if (!paginatorRef.current.fetching) {
					await paginatorRef.current.init({ skipNextAutoInit: true, preserveLiveItems: true });
					if (!isCancelled() && isTimelineSnapshotScopeCurrent(scope, isSigningOut)) {
						persistSnapshotNow();
					}
				}
			} finally {
				snapshotCheckingRef.current = false;
				if (releaseSnapshotHoldRef.current === releaseHold) {
					releaseSnapshotHoldRef.current = null;
				}
				releaseHold();
			}
		})();
	}, [active, currentUserId, feed.enabled, feed.key, filterSig, persistSnapshotNow, reloadKey, signedIn]);

	useEffect(() => {
		if (!active || !feed.enabled) {
			snapshotHydratedRef.current = false;
			return;
		}
		if (snapshotCheckingRef.current || snapshotHydratedRef.current) {
			snapshotHydratedRef.current = false;
			returning.current = false;
			return;
		}
		if (syncedCacheVersionRef.current < getPakkiTimelineCacheVersion()) {
			returning.current = false;
			return;
		}
		if (paginatorRef.current.getSyncError?.() != null) {
			returning.current = false;
			return;
		}
		catchUp(returning.current);
		returning.current = false;
	}, [active, catchUp, feed.enabled]);

	useEffect(() => {
		if (!active || !feed.enabled) return;
		if (syncedCacheVersionRef.current >= cacheVersion) return;
		if (requestedCacheVersionRef.current >= cacheVersion && paginatorRef.current.fetching) return;
		requestedCacheVersionRef.current = cacheVersion;
		confirmedScopeRef.current = null;
		setInitial(null);
		void paginatorRef.current.reload();
	}, [active, cacheVersion, feed.enabled, reloadKey]);

	useEffect(() => {
		if (!active || !feed.enabled || typeof window === 'undefined') return undefined;
		const onOnline = () => {
			if (paginatorRef.current.getSyncError?.() != null) {
				void recover();
			}
		};
		window.addEventListener('online', onOnline);
		return () => window.removeEventListener('online', onOnline);
	}, [active, feed.enabled, recover]);

	useEffect(() => {
		if (!active || !feed.enabled) return undefined;
		if (!realtimeMode) {
			bootPrefetchBridgeRef.current = null;
			const timerId = window.setInterval(() => {
				const silent = paginatorRef.current.getSyncError?.() != null;
				const revalidating = revalidateOfflineSnapshot(false, silent);
				if (revalidating) {
					void revalidating;
					return;
				}
				void paginatorRef.current.fetchNewer({
					catchUp: true,
					silent,
					toQueue: () => Boolean(paginatorRef.current.getHasTrimmedHead?.()) || !liveRef.current.active || !atTop() || paused(),
					trim: true,
				});
			}, resolvePollingIntervalMs(pollingInterval));
			return () => window.clearInterval(timerId);
		}

		const connection = connectPakkiChannel(feed.channel, JSON.parse(channelParamsKey) as Record<string, unknown>);
		channelConnRef.current = connection;
		const onStreamNote = (payload: unknown) => {
			if (!payload || typeof payload !== 'object') return;
			const note = visiblePakkiNote(payload as Misskey.entities.Note);
			if (!note || typeof note.id !== 'string') return;
			const { feed: activeFeed, currentUserId: myId, bridge: activeBridge, signedIn: isSignedIn } = liveRef.current;
			if (isPakkiTimelineHiddenDirectMessage(note, activeFeed.kind, myId, isSignedIn)) return;
			if (!passesPakkiTimelineStreamFilter(note, activeFeed.kind, myId, activeFeed.filter)) return;

			const cur = paginatorRef.current;
			if (cur.items.some((x) => x.id === note.id) || cur.aheadQueueItems.some((x) => x.id === note.id)) return;
			ingestPakkiNotes([note]);
			const hasGap = Boolean(cur.getHasCatchUpGap?.())
				|| Boolean(cur.getHasTrimmedHead?.())
				|| needsOfflineSnapshotRevalidateRef.current === liveRef.current.reloadKey;
			if (atTop() && !paused() && !cur.aheadQueueCount && !hasGap) {
				cur.prepend(note);
			} else {
				cur.enqueue(note);
			}
			activeBridge?.actions.playSfx?.(myId && note.userId === myId ? 'noteMy' : 'note');
		};

		connection.on('note', onStreamNote);
		const unsubStreamStatus = subscribeStreamStatus(() => {
			maybeBridgeBootPrefetchRef.current();
		});
		maybeBridgeBootPrefetchRef.current();
		return () => {
			if (channelConnRef.current === connection) {
				channelConnRef.current = null;
			}
			unsubStreamStatus();
			connection.off('note', onStreamNote);
			connection.dispose();
		};
	}, [active, channelParamsKey, feed.channel, feed.enabled, realtimeMode, atTop, paused, pollingInterval, revalidateOfflineSnapshot]);

	const subscribeGlobalEvent = bridge?.actions.subscribeGlobalEvent;
	useEffect(() => {
		let disposed = false;
		const paneContainsNote = (noteId: string): boolean => {
			const cur = paginatorRef.current;
			const items = cur.getItems?.() ?? cur.items;
			const queue = cur.getAheadQueueItems?.() ?? cur.aheadQueueItems;
			const matches = (node: Misskey.entities.Note | null | undefined, depth = 0): boolean => {
				if (!node) return false;
				if (node.id === noteId || node.renoteId === noteId) return true;
				if (depth >= 2) return false;
				return matches(node.renote, depth + 1)
					|| matches(node.reply, depth + 1)
					|| matches(node.threadRoot, depth + 1);
			};
			return items.some((item) => matches(item, 0)) || queue.some((item) => matches(item, 0));
		};
		const unsubs: Array<() => void> = [
			subscribeNoteEvents((event) => {
				if (event.type === 'updated') {
					const hadNote = paneContainsNote(event.id);
					const isPublicOnly = liveRef.current.feed.kind === 'local' || liveRef.current.feed.kind === 'global';
					const hasFiles = (event.body.files?.length ?? 0) > 0 || (event.body.fileIds?.length ?? 0) > 0;
					let removedByConstraint = false;
					if (isPublicOnly && event.body.visibility != null && event.body.visibility !== 'public') {
						paginatorRef.current.removeItem(event.id);
						removedByConstraint = true;
					} else {
						if (liveRef.current.feed.filter.onlyFiles && !hasFiles) {
							if (paginatorRef.current.removeTopLevelOrPureRenote) {
								paginatorRef.current.removeTopLevelOrPureRenote(event.id);
							} else {
								paginatorRef.current.removeItem(event.id);
							}
							removedByConstraint = true;
						}
						const updatedEntity = getPakkiNote(event.id);
						if (updatedEntity) {
							paginatorRef.current.updateItem(event.id, () => updatedEntity);
						}
					}
					if (hadNote) persistSnapshotAfterEntityMutation({ invalidateIfUnconfirmed: removedByConstraint });
				} else if (event.type === 'pollVoted' || event.type === 'reacted' || event.type === 'unreacted') {
					if (paneContainsNote(event.id)) {
						persistSnapshotAfterEntityMutation();
					}
				}
			}),
			subscribePakkiNoteDeleted((deletedId) => {
				const hadNote = paneContainsNote(deletedId);
				paginatorRef.current.removeItem(deletedId);
				if (hadNote || (paginatorRef.current.getItems?.() ?? paginatorRef.current.items).length === 0) {
					persistSnapshotAfterEntityMutation({ invalidateIfUnconfirmed: true });
				}
			}),
			subscribePakkiNoteDetailRefreshed((refreshedId) => {
				const updatedEntity = getPakkiNote(refreshedId);
				if (updatedEntity && paneContainsNote(refreshedId)) {
					paginatorRef.current.updateItem(refreshedId, () => updatedEntity);
					persistSnapshotAfterEntityMutation();
				}
			}),
		];
		if (subscribeGlobalEvent) {
			const insertPostedNote = (note: Misskey.entities.Note) => {
				if (disposed) return;
				const { feed: activeFeed, currentUserId: myId, signedIn: isSignedIn } = liveRef.current;
				if (!matchesPakkiNotePostedForFeed(note, activeFeed, myId, isSignedIn)) return;
				const cur = paginatorRef.current;
				if (cur.aheadQueueItems.some((x) => x.id === note.id)) return;
				const alreadyVisible = cur.items.some((x) => x.id === note.id);
				const hasGap = Boolean(cur.getHasCatchUpGap?.())
					|| Boolean(cur.getHasTrimmedHead?.())
					|| needsOfflineSnapshotRevalidateRef.current === liveRef.current.reloadKey;
				const showNow = liveRef.current.active && !paused() && !cur.aheadQueueCount && !hasGap && atTop();
				if (showNow && note.userId === myId && (!alreadyVisible || cur.items[0]?.id === note.id)) {
					setPostedId(note.id);
				}
				if (alreadyVisible) return;
				ingestPakkiNotes([note]);
				if (showNow) cur.prepend(note);
				else cur.enqueue(note);
			};
			unsubs.push(
				subscribeGlobalEvent('notePosted', (payload) => {
					const note = visiblePakkiNote(payload);
					if (!note) return;
					const { feed: activeFeed } = liveRef.current;
					if (
						activeFeed.kind !== 'channel'
						&& note.channelId != null
						&& note.visibility === 'public'
						&& getPakkiChannelMuted(note.channelId) === undefined
					) {
						void resolveChannelMutedStatus(note.channelId).then((muted) => {
							if (muted === false) insertPostedNote(note);
						});
						return;
					}
					insertPostedNote(note);
				}),
				subscribeGlobalEvent('noteUpdated', (payload) => {
					const note = visiblePakkiNote(payload);
					if (!note) return;
					ingestPakkiNotes([note]);
					const hadNote = paneContainsNote(note.id);
					const isPublicOnly = liveRef.current.feed.kind === 'local' || liveRef.current.feed.kind === 'global';
					let removedByConstraint = false;
					if (isPublicOnly && note.visibility != null && note.visibility !== 'public') {
						paginatorRef.current.removeItem(note.id);
						removedByConstraint = true;
					} else if (liveRef.current.feed.filter.onlyFiles && !noteHasAttachedFiles(note)) {
						if (paginatorRef.current.removeTopLevelOrPureRenote) {
							paginatorRef.current.removeTopLevelOrPureRenote(note.id);
						} else {
							paginatorRef.current.removeItem(note.id);
						}
						removedByConstraint = true;
						paginatorRef.current.updateItem(note.id, () => note);
					} else {
						paginatorRef.current.updateItem(note.id, () => note);
					}
					if (hadNote) persistSnapshotAfterEntityMutation({ invalidateIfUnconfirmed: removedByConstraint });
				}),
				subscribeGlobalEvent('reloadTimeline', (reason) => {
					if (!liveRef.current.active) return;
					if (reason === 'reconnect') {
						if (liveRef.current.feed.enabled) recover();
						return;
					}
					setFailedSourceKeys((prev) => (prev.size > 0 ? new Set() : prev));
					void paginatorRef.current.reload();
				}),
				subscribeGlobalEvent('noteRemovedFromAntenna', (payload) => {
					const { feed: activeFeed } = liveRef.current;
					if (payload && activeFeed.kind === 'antenna' && activeFeed.antennaId === payload.antennaId) {
						paginatorRef.current.removeItem(payload.noteId);
					}
				}),
			);
		}
		return () => {
			disposed = true;
			for (const unsub of unsubs) unsub();
		};
	}, [recover, atTop, paused, persistSnapshotAfterEntityMutation, setFailedSourceKeys, subscribeGlobalEvent]);

	const timelineNoteCtx = useMemo<PakkiNoteContextValue>(() => ({
		...parentNoteCtx,
		inTimeline: true,
		expandedThreads,
		timelineWithSensitive: feed.filter.withSensitive,
		inChannelId: feed.kind === 'channel' ? (feed.channelId ?? null) : null,
	}), [expandedThreads, feed.channelId, feed.filter.withSensitive, feed.kind, parentNoteCtx]);

	const showingPreview = !isCacheStale && Boolean(preview?.length);
	const displayedPaginator = isCacheStale && !paginator.error
		? { ...paginator, items: [], aheadQueueItems: [], aheadQueueCount: 0, fetching: true }
		: showingPreview && preview
			? { ...paginator, items: preview, fetching: false }
			: paginator;

	const showHomeEmptyActions = Boolean(signedIn && feed.kind === 'home' && !displayedPaginator.fetching && !displayedPaginator.error && displayedPaginator.items.length === 0);

	return h('div', {
		ref: timelineContainerRef,
		className: cx('_spacer', styles.spacer, !isManagedTimeline && styles.spacerWithHeader),
		'data-pakki-timeline-spacer': 'true',
	},
	!feed.enabled
		? h(PakkiResult, { type: 'empty', emptyIcon: 'notes', text: pakkiI18n.ts.noNotes })
		: h('div', { className: styles.feedContainer },
			visible && !displayedPaginator.fetching && !displayedPaginator.error && (!displayedPaginator.syncError || displayedPaginator.aheadQueueCount > 0) && h(PakkiTimelineQueue, {
				count: displayedPaginator.aheadQueueCount,
				hasGap: Boolean(displayedPaginator.hasCatchUpGap) && !displayedPaginator.syncError,
				syncing: syncing && !displayedPaginator.syncError,
				show,
				managed: isManagedTimeline,
			}),
			h(PakkiNoteProvider, { value: timelineNoteCtx },
				h(PakkiNotesTimeline, {
					key: `${feed.key}|${feed.filter.withSensitive ? 1 : 0}`,
					paginator: displayedPaginator,
					listSnapshot: savedFeeds ? listSnapshot : undefined,
					live: active,
					postedId,
					withControl: false,
					suspended: !visible,
					disableMotion: showingPreview,
					forceDisableInfiniteScroll: !active,
					retryingSync: syncing || Boolean(displayedPaginator.moreFetching),
					onRetrySync: () => recover({ keepPosition: !atTop() }),
					emptyText: signedIn && feed.kind === 'home' ? pakkiI18n.ts._signup.homeTimelineEmptyHint : pakkiI18n.ts.noNotes,
				}),
			),
			visible && showHomeEmptyActions && h('div', { className: cx('_buttonsCenter', styles.emptyHomeActions) },
				ltlAvailable && h(PakkiButton, {
					rounded: true,
					primary: true,
					gradate: true,
					onClick: () => handleSelectTimelineSrc('local'),
				}, pakkiI18n.ts._signup.viewLocalTimeline),
				h(PakkiButton, { type: 'routerLink', rounded: true, to: '/explore' }, pakkiI18n.ts.explore),
			),
		),
	);
}
