/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { connectPakkiChannel } from '../../core/api-client.js';
import { ingestPakkiNotes } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { shouldAnimatePakki } from '../../core/pakki-motion.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNoteProvider, usePakkiNoteContext } from '../../note/note-context.js';
import { cx, h } from '../../shell/h.js';
import { getPakkiScrollContainer, scrollPakkiToTop } from '../../ui/shared-gesture-state.js';
import styles from '../timeline/pakki-timeline.module.scss';
import { isPakkiTimelineItemDeleted, PakkiNotesTimeline } from './PakkiNotesTimeline.js';
import { usePakkiPaginator } from './use-pakki-paginator.js';
import type { PakkiNoteContextValue } from '../../note/note-context.js';
import type * as Misskey from 'misskey-js';

export type PakkiStreamingTimelineSource =
	| 'home'
	| 'local'
	| 'social'
	| 'global'
	| 'list'
	| 'antenna'
	| 'channel'
	| 'role';

export type PakkiStreamingNotesTimelineProps = {
	src: PakkiStreamingTimelineSource;
	listId?: string;
	antennaId?: string;
	channelId?: string;
	roleId?: string;
	limit?: number;
	withControl?: boolean;
	canSearch?: boolean;
	pullToRefresh?: boolean;
	noGap?: boolean;
	groupThreads?: boolean;
	emptyText?: string;
	className?: string;
	withPagination?: boolean;
	paginationFilter?: Record<string, unknown>;
};

type StreamDescriptor = {
	endpoint: string;
	channel: string;
	params: Record<string, unknown>;
	channelParams: Record<string, unknown>;
	enabled: boolean;
};

const MIN_POLLING_INTERVAL_MS = 10_000;

function resolveStreamDescriptor(props: PakkiStreamingNotesTimelineProps): StreamDescriptor {
	const extra = props.paginationFilter ?? {};
	switch (props.src) {
		case 'home':
			return { endpoint: 'notes/timeline', channel: 'homeTimeline', params: { ...extra }, channelParams: {}, enabled: true };
		case 'local':
			return { endpoint: 'notes/local-timeline', channel: 'localTimeline', params: { ...extra }, channelParams: {}, enabled: true };
		case 'social':
			return { endpoint: 'notes/hybrid-timeline', channel: 'hybridTimeline', params: { ...extra }, channelParams: {}, enabled: true };
		case 'global':
			return { endpoint: 'notes/global-timeline', channel: 'globalTimeline', params: { ...extra }, channelParams: {}, enabled: true };
		case 'list': {
			const listId = props.listId?.trim() ?? '';
			return {
				endpoint: 'notes/user-list-timeline',
				channel: 'userList',
				params: { listId, ...extra },
				channelParams: { listId },
				enabled: listId.length > 0,
			};
		}
		case 'antenna': {
			const antennaId = props.antennaId?.trim() ?? '';
			return {
				endpoint: 'antennas/notes',
				channel: 'antenna',
				params: { antennaId, ...extra },
				channelParams: { antennaId },
				enabled: antennaId.length > 0,
			};
		}
		case 'channel': {
			const channelId = props.channelId?.trim() ?? '';
			return {
				endpoint: 'channels/timeline',
				channel: 'channel',
				params: { channelId, ...extra },
				channelParams: { channelId },
				enabled: channelId.length > 0,
			};
		}
		case 'role': {
			const roleId = props.roleId?.trim() ?? '';
			return {
				endpoint: 'roles/notes',
				channel: 'roleTimeline',
				params: { roleId, ...extra },
				channelParams: { roleId },
				enabled: roleId.length > 0,
			};
		}
	}
}

function getCurrentScrollTop(rootEl: HTMLElement | null): number {
	const scroller = getPakkiScrollContainer(rootEl);
	return scroller ? scroller.scrollTop : (typeof window !== 'undefined' ? window.scrollY : 0);
}

export function PakkiStreamingNotesTimeline(props: PakkiStreamingNotesTimelineProps) {
	const {
		src,
		channelId,
		limit = 10,
		withControl = false,
		canSearch = false,
		pullToRefresh = true,
		noGap = false,
		groupThreads,
		emptyText,
		className,
	} = props;

	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const parentNoteCtx = usePakkiNoteContext();

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const filterKey = props.paginationFilter
		? JSON.stringify(Object.entries(props.paginationFilter).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
		: '';
	const lastFilterKeyRef = useRef(filterKey);
	const stableFilterRef = useRef(props.paginationFilter);
	if (filterKey !== lastFilterKeyRef.current) {
		lastFilterKeyRef.current = filterKey;
		stableFilterRef.current = props.paginationFilter;
	}
	const descriptor = useMemo(() => resolveStreamDescriptor({
		src: props.src,
		listId: props.listId,
		antennaId: props.antennaId,
		channelId: props.channelId,
		roleId: props.roleId,
		paginationFilter: stableFilterRef.current,
	}), [
		filterKey,
		props.src,
		props.listId,
		props.antennaId,
		props.channelId,
		props.roleId,
	]);
	const descriptorRef = useRef(descriptor);
	descriptorRef.current = descriptor;
	const paramsKey = useMemo(() => JSON.stringify(descriptor.params), [descriptor.params]);
	const channelKey = useMemo(
		() => `${descriptor.channel}:${JSON.stringify(descriptor.channelParams)}`,
		[descriptor.channel, descriptor.channelParams],
	);

	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: descriptor.endpoint,
		initialLimit: limit,
		subsequentLimit: limit,
		params: descriptor.params,
		reloadKey: `${descriptor.endpoint}:${paramsKey}`,
		enabled: descriptor.enabled,
		onItemsFetched: (notes) => {
			const visible = notes.filter(note => !isPakkiTimelineItemDeleted(note));
			ingestPakkiNotes(visible);
			return visible;
		},
	});

	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	const atTop = useCallback(() => !window.document.hidden && getCurrentScrollTop(rootElRef.current) <= 0, []);
	const releaseAtTop = useCallback(() => {
		if (atTop()) paginatorRef.current.releaseQueue();
	}, [atTop]);
	const hasQueued = paginator.aheadQueueCount > 0;
	useEffect(() => {
		if (!hasQueued) return;
		const scroller = getPakkiScrollContainer(rootElRef.current) ?? window;
		scroller.addEventListener('scroll', releaseAtTop, { passive: true });
		window.document.addEventListener('visibilitychange', releaseAtTop);
		return () => {
			scroller.removeEventListener('scroll', releaseAtTop);
			window.document.removeEventListener('visibilitychange', releaseAtTop);
		};
	}, [hasQueued, releaseAtTop]);

	const handleShowAhead = useCallback(() => {
		const root = rootElRef.current;
		if (!root) return;
		scrollPakkiToTop(root, { behavior: snapshot?.animation && shouldAnimatePakki() ? 'smooth' : 'instant' });
		releaseAtTop();
	}, [releaseAtTop, snapshot?.animation]);

	const realtimeEnabled = descriptor.enabled && (snapshot?.realtimeMode ?? true);

	useEffect(() => {
		if (!realtimeEnabled) return;
		const connection = connectPakkiChannel(descriptor.channel, descriptorRef.current.channelParams);
		const onNote = (rawNote: unknown) => {
			if (!rawNote || typeof rawNote !== 'object') return;
			const note = rawNote as Misskey.entities.Note;
			if (isPakkiTimelineItemDeleted(note)) return;
			ingestPakkiNotes([note]);
			if (atTop() && paginatorRef.current.aheadQueueCount === 0) {
				paginatorRef.current.prepend(note);
			} else {
				paginatorRef.current.enqueue(note);
			}
		};
		connection.on('note', onNote);
		return () => {
			connection.off('note', onNote);
			connection.dispose();
		};
	}, [atTop, channelKey, descriptor.channel, realtimeEnabled]);

	useEffect(() => {
		if (!descriptor.enabled || realtimeEnabled) return;
		const intervalMs = Math.max(MIN_POLLING_INTERVAL_MS, snapshot?.pollingInterval ?? 30_000);
		const id = window.setInterval(() => {
			void paginatorRef.current.fetchNewer();
		}, intervalMs);
		return () => {
			window.clearInterval(id);
		};
	}, [descriptor.enabled, realtimeEnabled, snapshot?.pollingInterval]);

	useEffect(() => {
		if (!bridge?.actions.subscribeGlobalEvent) return;
		const unsubs = [
			bridge.actions.subscribeGlobalEvent('noteUpdated', (updated) => {
				ingestPakkiNotes([updated]);
				paginatorRef.current.updateItem(updated.id, () => updated);
			}),
			bridge.actions.subscribeGlobalEvent('noteRemovedFromAntenna', ({ antennaId, noteId }) => {
				if (src !== 'antenna' || props.antennaId !== antennaId) return;
				paginatorRef.current.removeItem(noteId);
			}),
			bridge.actions.subscribeGlobalEvent('reloadTimeline', (reason) => {
				const cur = paginatorRef.current;
				if (reason === 'reconnect' && !cur.error) {
					if (!descriptorRef.current.enabled) return;
					void cur.fetchNewer({
						catchUp: true,
						toQueue: () => !atTop(),
						trim: true,
					});
				} else {
					void cur.reload();
				}
			}),
		];
		return () => {
			for (const off of unsubs) off();
		};
	}, [atTop, bridge, props.antennaId, src]);

	const channelNoteContext = useMemo<PakkiNoteContextValue | null>(() => {
		if (src !== 'channel' || !channelId || !parentNoteCtx) return parentNoteCtx;
		return {
			...parentNoteCtx,
			inChannelId: channelId,
		};
	}, [channelId, parentNoteCtx, src]);

	const timelineNode = h('div', {
		ref: rootElRef,
		className: className,
		'data-pakki-streaming-timeline': src,
	},
	hasQueued && h('div', { className: styles.newWrap, 'data-pakki-timeline-queue': 'true' },
		h('button', { type: 'button', className: cx('_button', styles.newButton), onClick: handleShowAhead },
			h('i', { className: 'ti ti-circle-arrow-up', 'aria-hidden': true }),
			h('span', null, `${pakkiI18n.ts.newNote} (${paginator.aheadQueueCount})`),
		),
	),
	h(PakkiNotesTimeline, {
		paginator,
		live: true,
		withControl,
		canSearch,
		pullToRefresh,
		noGap,
		groupThreads,
		emptyText,
	}),
	);

	if (channelNoteContext && channelNoteContext !== parentNoteCtx) {
		return h(PakkiNoteProvider, { value: channelNoteContext }, timelineNode);
	}
	return timelineNode;
}
