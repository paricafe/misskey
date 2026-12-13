/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { connectPakkiChannel, pakkiApi } from '../../core/api-client.js';
import { getPakkiNote, ingestPakkiNotes, visiblePakkiNote } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { shouldAnimatePakki } from '../../core/pakki-motion.js';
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
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { PakkiTabDeck } from '../../ui/PakkiTabDeck.js';
import { getPakkiScrollContainer, scrollPakkiToTop } from '../../ui/shared-gesture-state.js';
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
	reloadKey: string;
	page: PakkiPaginatorSnapshot<Misskey.entities.Note>;
	list: PakkiVirtualListSnapshot | null;
	expandedThreads: Set<string>;
};

export type PakkiTimelinePageProps = {
	routeContext?: PakkiReactRouteRenderContext;
	returnRef?: RefObject<TimelineReturn | null>;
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
	return {
		enabled: true,
		key: idValue ? `${kind}:${idValue}` : kind,
		kind,
		endpoint: spec.endpoint,
		channel: spec.channel,
		apiParams: params,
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
	note: Pick<Misskey.entities.Note, 'visibility' | 'userId' | 'visibleUserIds'>,
	feedKind: PakkiTimelineResolvedFeedKind | null,
	myUserId: string,
	signedIn = myUserId !== '',
): boolean {
	if (!feedKind || !HIDE_DM_KINDS.has(feedKind)) return false;
	if (note.visibility !== 'specified') return false;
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
	if (note.channelId != null) return false;
	if (feed.kind === 'home' || feed.kind === 'social') return true;
	if (feed.kind === 'local') return note.visibility === 'public' && note.user?.host == null;
	if (feed.kind === 'global') return note.visibility === 'public';
	return false;
}

const MISSING_SOURCE_ERROR_IDS = new Set([
	'850926e0-fd3b-49b6-b69a-b28a5dbd82fe',
	'8fb1fbd5-e476-4c37-9fb0-43d55b63a2ff',
]);

function isMissingSourceError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const c = err as { code?: unknown; id?: unknown; statusCode?: unknown; message?: unknown };
	if (c.code === 'NO_SUCH_ANTENNA' || c.code === 'NO_SUCH_LIST' || c.statusCode === 404) return true;
	if (typeof c.id === 'string' && MISSING_SOURCE_ERROR_IDS.has(c.id)) return true;
	if (typeof c.message === 'string') {
		const lower = c.message.toLowerCase();
		return lower.includes('no such antenna') || lower.includes('no such list');
	}
	return false;
}

function isTimelineAtTop(scroller: HTMLElement | null): boolean {
	// Releasing as soon as the feed becomes visible can trigger native scroll anchoring mid-scroll.
	return (scroller?.scrollTop ?? window.scrollY) <= 0;
}

function resolvePollingIntervalMs(level: number | undefined): number {
	if (level === 1) return Math.round(MIN_POLLING_INTERVAL_MS * 1.5 * 1.5);
	if (level === 2) return Math.round(MIN_POLLING_INTERVAL_MS * 1.5);
	return MIN_POLLING_INTERVAL_MS;
}

export function PakkiTimelinePage(props: PakkiTimelinePageProps): ReactNode {
	const { className, style } = props ?? {};
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const signedIn = Boolean(snapshot?.user);
	const currentUserId = snapshot?.user?.id ?? '';
	const ltlAvailable = snapshot?.ltlAvailable ?? true;
	const gtlAvailable = snapshot?.gtlAvailable ?? true;
	const isPakkiUi = snapshot ? snapshot.uiMode === 'pakki' : true;
	const isManagedTimeline = Boolean(snapshot?.isTimelineRoute);

	const [guestSrc, setGuestSrc] = useState<PakkiTimelineSrc>(() => (
		getFallbackPakkiTimelineFeedKey({ signedIn: false, ltlAvailable, gtlAvailable }) ?? 'local'
	));
	const [localFilter, setLocalFilter] = useState<PakkiTimelineFilter>(DEFAULT_FILTER);
	const [failedSourceKeys, setFailedSourceKeys] = useState<ReadonlySet<string>>(() => new Set());
	const [optionsAnchorEl, setOptionsAnchorEl] = useState<HTMLElement | null>(null);
	const rawFilter = snapshot?.timelineFilter ?? localFilter;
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
	const requestedRawSrc = explicitInput.rawSrc ?? (signedIn ? (snapshot?.timelineSrc ?? 'home') : guestSrc);
	const prevRequestedSrcRef = useRef(requestedRawSrc);
	useEffect(() => {
		if (prevRequestedSrcRef.current !== requestedRawSrc) {
			prevRequestedSrcRef.current = requestedRawSrc;
			setFailedSourceKeys((prev) => (prev.size > 0 ? new Set() : prev));
		}
	}, [requestedRawSrc]);

	const feed = useMemo(() => resolvePakkiTimelineFeed({
		rawSrc: requestedRawSrc, signedIn, ltlAvailable, gtlAvailable, rawFilter, localSocialPreferred, failedSourceKeys,
		explicitIds: { listId: explicitInput.listId, antennaId: explicitInput.antennaId, channelId: explicitInput.channelId },
	}), [explicitInput.antennaId, explicitInput.channelId, explicitInput.listId, failedSourceKeys, gtlAvailable, localSocialPreferred, ltlAvailable, rawFilter, requestedRawSrc, signedIn]);

	useEffect(() => {
		if (!signedIn || explicitInput.hasOverride || !feed.fallbackApplied || !feed.kind) return;
		if (isBasicTimeline(feed.kind) && snapshot?.timelineSrc !== feed.kind) bridge?.actions.setTimelineSrc?.(feed.kind);
	}, [bridge, explicitInput.hasOverride, feed.fallbackApplied, feed.kind, signedIn, snapshot?.timelineSrc]);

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
		if (snapshot?.timelineTabs?.length) {
			return snapshot.timelineTabs.map((t) => ({ key: t.key, title: t.label, icon: t.icon, iconOnly: true }));
		}
		return ([['home', signedIn], ['local', ltlAvailable], ['global', gtlAvailable]] as const)
			.filter(([, show]) => show)
			.map(([key]) => ({ key, title: pakkiI18n.ts._timelines[key], icon: FEED_SPECS[key].icon, iconOnly: true }));
	}, [gtlAvailable, ltlAvailable, signedIn, snapshot?.timelineTabs]);

	const headerActions = useMemo<PakkiPageHeaderAction[]>(() => {
		const opts: PakkiPageHeaderAction = {
			icon: 'ti ti-dots',
			text: pakkiI18n.ts.options,
			handler: (ev: ReactMouseEvent<HTMLButtonElement>) => setOptionsAnchorEl(ev.currentTarget),
		};
		return snapshot?.viewport === 'mobile'
			? [opts]
			: [{ icon: 'ti ti-refresh', text: pakkiI18n.ts.reload, handler: () => { void reloadActive.current?.(); } }, opts];
	}, [snapshot?.viewport]);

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

	const activeTabKey = useMemo<PakkiTimelineSrc | undefined>(() => (
		isBasicTimeline(feed.key) || feed.key.startsWith('list:') || feed.key.startsWith('antenna:')
			? (feed.key as PakkiTimelineSrc)
			: undefined
	), [feed.key]);

	const swipeProps = {
		tabs: headerTabs,
		tab: activeTabKey,
		enableHorizontalSwipe: snapshot?.enableHorizontalSwipe ?? true,
		allowOverswipeStart: true,
		liveOverswipeStart: isPakkiUi,
		onOverswipeStart: handleOverswipeStart,
		onOverswipeMove: handleOverswipeMove,
		onOverswipeEnd: handleOverswipeEnd,
	};

	const panels = h(PakkiTabDeck<PakkiTimelineSrc>, {
		kind: 'timeline',
		...swipeProps,
		key: JSON.stringify([currentUserId, rawFilter]),
		selected: feed.key,
		tabs: explicitInput.hasOverride ? [] : headerTabs,
		animation: snapshot?.animation ?? true,
		onTabChange: handleSelectTimelineSrc,
		renderPane: (key, state) => {
			const paneFeed = key === feed.key ? feed : resolvePakkiTimelineFeed({
				rawSrc: key, signedIn, ltlAvailable, gtlAvailable, rawFilter, localSocialPreferred,
			});
			if (paneFeed.key !== key) return null;
			return h(TimelinePane, {
				...state, feed: paneFeed,
				returnRef: props.returnRef,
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
	returnRef?: RefObject<TimelineReturn | null>;
	setFailedSourceKeys: Dispatch<SetStateAction<ReadonlySet<string>>>;
	handleSelectTimelineSrc: (key: PakkiTimelineSrc) => void;
	reloadActive: RefObject<(() => Promise<void>) | null>;
};

function TimelinePane({
	active, visible, onReady, feed, returnRef, setFailedSourceKeys, handleSelectTimelineSrc, reloadActive,
}: TimelinePaneProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const parentNoteCtx = usePakkiNoteContext();
	const signedIn = Boolean(snapshot?.user);
	const currentUserId = snapshot?.user?.id ?? '';
	const ltlAvailable = snapshot?.ltlAvailable ?? true;
	const isManagedTimeline = Boolean(snapshot?.isTimelineRoute);
	const realtimeMode = snapshot?.realtimeMode ?? true;
	const apiParamsKey = useMemo(() => JSON.stringify(feed.apiParams), [feed.apiParams]);
	const channelParamsKey = useMemo(() => JSON.stringify(feed.channelParams), [feed.channelParams]);
	const reloadKey = `${feed.key}|${apiParamsKey}|${feed.filter.withSensitive ? 1 : 0}|${currentUserId}`;

	const liveRef = useRef({ feed, currentUserId, bridge, signedIn, active });
	liveRef.current = { feed, currentUserId, bridge, signedIn, active };

	const paginatorFetcher = useCallback(async (endpoint: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<Misskey.entities.Note[]> => {
		try {
			return await pakkiApi<Misskey.entities.Note[]>(endpoint, params, signal);
		} catch (err) {
			if (liveRef.current.active && !signal?.aborted && (endpoint === 'antennas/notes' || endpoint === 'notes/user-list-timeline') && isMissingSourceError(err)) {
				const missingKey = endpoint === 'antennas/notes' ? `antenna:${String(params.antennaId ?? '')}` : `list:${String(params.listId ?? '')}`;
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

	const saved = active && returnRef?.current?.reloadKey === reloadKey && returnRef.current.history === historyKey()
		? returnRef.current : null;
	const listSnapshot = useRef(saved?.list ?? null);
	const expandedThreads = useMemo(() => saved?.expandedThreads ?? new Set<string>(), [reloadKey]);
	const returning = useRef(Boolean(saved));
	const restoreNotes = (notes: Misskey.entities.Note[]) => notes
		.map(item => getPakkiNote(item.id) ?? item);
	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: feed.endpoint,
		params: feed.apiParams,
		enabled: feed.enabled,
		resume: saved ? {
			...saved.page,
			items: restoreNotes(saved.page.items),
			aheadQueueItems: restoreNotes(saved.page.aheadQueueItems),
		} : undefined,
		reloadKey,
		fetcher: paginatorFetcher,
		onItemsFetched: filterFetchedItems,
	});
	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	useLayoutEffect(() => {
		if (!active) return;
		reloadActive.current = paginator.reload;
		return () => { reloadActive.current = null; };
	}, [active, paginator.reload, reloadActive]);

	useLayoutEffect(() => {
		if (!active || !returnRef) return;
		const history = historyKey();
		returnRef.current = null;
		return () => {
			const { items, aheadQueueItems, canFetchOlder, canFetchNewer, fetching, error } = paginatorRef.current;
			if (fetching || error || !items.length || history === historyKey()) return;
			returnRef.current = {
				history, reloadKey, list: listSnapshot.current, expandedThreads,
				page: { items, aheadQueueItems, canFetchOlder, canFetchNewer },
			};
		};
	}, [active, expandedThreads, reloadKey, returnRef]);

	useEffect(() => {
		if (paginator.fetching) return;
		onReady(feed.key, true);
		return () => onReady(feed.key, false);
	}, [feed.key, onReady, paginator.fetching]);

	const timelineContainerRef = useRef<HTMLDivElement | null>(null);
	const scrollContainerRef = useRef<HTMLElement | null>(null);
	const isPausedRef = useRef<boolean>(typeof window !== 'undefined' && window.document?.visibilityState === 'hidden');
	const [postedId, setPostedId] = useState<string>();

	const resolveActiveScrollContainer = useCallback((): HTMLElement | null => {
		const el = timelineContainerRef.current;
		if (!el) return scrollContainerRef.current;
		const found = getPakkiScrollContainer(el);
		scrollContainerRef.current = found;
		return found;
	}, []);

	useEffect(() => {
		if (!active) return;
		isPausedRef.current = window.document.visibilityState === 'hidden';
		const scrollTarget = resolveActiveScrollContainer() ?? (typeof window !== 'undefined' ? window : null);
		const maybeRelease = () => {
			if (!isPausedRef.current && paginatorRef.current.aheadQueueCount > 0 && isTimelineAtTop(resolveActiveScrollContainer())) {
				paginatorRef.current.releaseQueue();
			}
		};
		const onVisibilityChange = () => {
			const hidden = window.document.visibilityState === 'hidden';
			isPausedRef.current = hidden;
			if (!hidden) maybeRelease();
		};
		if (!isPausedRef.current && !returning.current) maybeRelease();
		scrollTarget?.addEventListener('scroll', maybeRelease, { passive: true });
		if (typeof window !== 'undefined' && window.document) {
			window.document.addEventListener('visibilitychange', onVisibilityChange);
		}
		return () => {
			scrollTarget?.removeEventListener('scroll', maybeRelease);
			if (typeof window !== 'undefined' && window.document) {
				window.document.removeEventListener('visibilitychange', onVisibilityChange);
			}
		};
	}, [active, resolveActiveScrollContainer]);

	const catchUp = useCallback((keepPosition = false) => {
		const cur = paginatorRef.current;
		if (cur.error) {
			void cur.reload();
		} else if (!cur.fetching) {
			void cur.fetchNewer({
				catchUp: true,
				toQueue: () => keepPosition || !liveRef.current.active || !isTimelineAtTop(resolveActiveScrollContainer()) || isPausedRef.current,
				trim: true,
			});
		}
	}, [resolveActiveScrollContainer]);

	useEffect(() => {
		if (!active || !feed.enabled) return;
		catchUp(returning.current);
		returning.current = false;
	}, [active, catchUp, feed.enabled]);

	useEffect(() => {
		if (!active || !feed.enabled) return undefined;
		if (!realtimeMode) {
			const timerId = window.setInterval(() => {
				void paginatorRef.current.fetchNewer({
					toQueue: () => !liveRef.current.active || !isTimelineAtTop(resolveActiveScrollContainer()) || isPausedRef.current,
					trim: true,
				});
			}, resolvePollingIntervalMs(snapshot?.pollingInterval));
			return () => window.clearInterval(timerId);
		}

		const connection = connectPakkiChannel(feed.channel, JSON.parse(channelParamsKey) as Record<string, unknown>);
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
			if (isTimelineAtTop(resolveActiveScrollContainer()) && !isPausedRef.current && !cur.aheadQueueCount) {
				cur.prepend(note);
			} else {
				cur.enqueue(note);
			}
			activeBridge?.actions.playSfx?.(myId && note.userId === myId ? 'noteMy' : 'note');
		};

		connection.on('note', onStreamNote);
		return () => {
			connection.off('note', onStreamNote);
			connection.dispose();
		};
	}, [active, channelParamsKey, feed.channel, feed.enabled, realtimeMode, resolveActiveScrollContainer, snapshot?.pollingInterval]);

	const subscribeGlobalEvent = bridge?.actions.subscribeGlobalEvent;
	useEffect(() => {
		if (!subscribeGlobalEvent) return undefined;
		const unsubs = [
			subscribeGlobalEvent('notePosted', (payload) => {
				const note = visiblePakkiNote(payload);
				if (!note) return;
				const { feed: activeFeed, currentUserId: myId, signedIn: isSignedIn } = liveRef.current;
				if (!matchesPakkiNotePostedForFeed(note, activeFeed, myId, isSignedIn)) return;
				const cur = paginatorRef.current;
				if (cur.aheadQueueItems.some((x) => x.id === note.id)) return;
				const alreadyVisible = cur.items.some((x) => x.id === note.id);
				const showNow = liveRef.current.active && !isPausedRef.current && !cur.aheadQueueCount && isTimelineAtTop(resolveActiveScrollContainer());
				if (showNow && note.userId === myId && (!alreadyVisible || cur.items[0]?.id === note.id)) {
					setPostedId(note.id);
				}
				if (alreadyVisible) return;
				ingestPakkiNotes([note]);
				if (showNow) cur.prepend(note);
				else cur.enqueue(note);
			}),
			subscribeGlobalEvent('noteUpdated', (payload) => {
				const note = visiblePakkiNote(payload);
				if (!note) return;
				ingestPakkiNotes([note]);
				paginatorRef.current.updateItem(note.id, () => note);
			}),
			subscribeGlobalEvent('reloadTimeline', (reason) => {
				if (!liveRef.current.active) return;
				if (reason === 'reconnect') {
					if (liveRef.current.feed.enabled) catchUp();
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
		];
		return () => {
			for (const unsub of unsubs) unsub();
		};
	}, [catchUp, resolveActiveScrollContainer, setFailedSourceKeys, subscribeGlobalEvent]);

	const handleReleaseQueue = useCallback(() => {
		const root = timelineContainerRef.current;
		if (!root) return;
		scrollPakkiToTop(root, { behavior: snapshot?.animation && shouldAnimatePakki() ? 'smooth' : 'instant' });
		if (isTimelineAtTop(resolveActiveScrollContainer())) paginatorRef.current.releaseQueue();
	}, [resolveActiveScrollContainer, snapshot?.animation]);

	const timelineNoteCtx = useMemo<PakkiNoteContextValue>(() => ({
		...parentNoteCtx,
		inTimeline: true,
		expandedThreads,
		timelineWithSensitive: feed.filter.withSensitive,
		inChannelId: feed.kind === 'channel' ? (feed.channelId ?? null) : null,
	}), [expandedThreads, feed.channelId, feed.filter.withSensitive, feed.kind, parentNoteCtx]);

	const showHomeEmptyActions = Boolean(signedIn && feed.kind === 'home' && !paginator.fetching && !paginator.error && paginator.items.length === 0);

	return h('div', {
		ref: timelineContainerRef,
		className: cx('_spacer', styles.spacer, !isManagedTimeline && styles.spacerWithHeader),
		'data-pakki-timeline-spacer': 'true',
	},
	!feed.enabled
		? h(PakkiResult, { type: 'empty', emptyIcon: 'notes', text: pakkiI18n.ts.noNotes })
		: h('div', { className: styles.feedContainer },
			visible && !paginator.fetching && !paginator.error && paginator.aheadQueueCount > 0 && h('div', {
				className: cx(styles.newWrap, isManagedTimeline && styles.newWrapManaged),
				'data-pakki-timeline-queue': 'true',
			},
			h('button', { type: 'button', className: cx('_button', styles.newButton), onClick: handleReleaseQueue },
				h('i', { className: 'ti ti-circle-arrow-up', 'aria-hidden': true }),
				h('span', null, `${pakkiI18n.ts.newNote} (${paginator.aheadQueueCount})`),
			)),
			h(PakkiNoteProvider, { value: timelineNoteCtx },
				h(PakkiNotesTimeline, {
					key: `${feed.key}|${feed.filter.withSensitive ? 1 : 0}`,
					paginator,
					listSnapshot: returnRef ? listSnapshot : undefined,
					live: active,
					postedId,
					withControl: false,
					suspended: !visible,
					forceDisableInfiniteScroll: !active,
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
