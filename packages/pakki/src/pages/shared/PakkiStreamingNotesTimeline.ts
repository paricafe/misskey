/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef } from 'react';
import { connectPakkiChannel } from '../../core/api-client.js';
import { ingestPakkiNotes, subscribeNoteEvents, visiblePakkiNote } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { useResolvedPakkiAntenna } from '../../runtime/antenna-highlight.js';
import { PakkiNoteProvider, usePakkiNoteContext } from '../../note/note-context.js';
import { h } from '../../shell/h.js';
import { PakkiTimelineQueue, usePakkiTimelineRecovery } from './PakkiTimelineQueue.js';
import { PakkiNotesTimeline } from './PakkiNotesTimeline.js';
import { usePakkiPaginator } from './use-pakki-paginator.js';
import { isDirectMessageNote } from '../chat/pakki-chat-route.js';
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
			return { endpoint: 'notes/timeline', channel: 'homeTimeline', params: { ...extra, excludeDirectMessages: true }, channelParams: {}, enabled: true };
		case 'local':
			return { endpoint: 'notes/local-timeline', channel: 'localTimeline', params: { ...extra }, channelParams: {}, enabled: true };
		case 'social':
			return { endpoint: 'notes/hybrid-timeline', channel: 'hybridTimeline', params: { ...extra, excludeDirectMessages: true }, channelParams: {}, enabled: true };
		case 'global':
			return { endpoint: 'notes/global-timeline', channel: 'globalTimeline', params: { ...extra }, channelParams: {}, enabled: true };
		case 'list': {
			const listId = props.listId?.trim() ?? '';
			return {
				endpoint: 'notes/user-list-timeline',
				channel: 'userList',
				params: { listId, ...extra, excludeDirectMessages: true },
				channelParams: { listId },
				enabled: listId.length > 0,
			};
		}
		case 'antenna': {
			const antennaId = props.antennaId?.trim() ?? '';
			return {
				endpoint: 'antennas/notes',
				channel: 'antenna',
				params: { antennaId, ...extra, excludeDirectMessages: true },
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
	});

	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	const realtimeEnabled = descriptor.enabled && (snapshot?.realtimeMode ?? true);
	const { atTop, paused, recover, syncing, show } = usePakkiTimelineRecovery(
		rootElRef, paginatorRef, descriptor.enabled, realtimeEnabled, channelKey + paramsKey, !!snapshot?.animation,
	);
	const didResumeRecoverRef = useRef(false);

	useEffect(() => {
		if (!paginator.resumedFromHistory) {
			didResumeRecoverRef.current = false;
			return;
		}
		if (didResumeRecoverRef.current) return;
		didResumeRecoverRef.current = true;
		recover();
	}, [paginator.resumedFromHistory, recover]);

	useEffect(() => {
		if (!realtimeEnabled) return;
		const connection = connectPakkiChannel(descriptor.channel, descriptorRef.current.channelParams);
		const onNote = (rawNote: unknown) => {
			if (!rawNote || typeof rawNote !== 'object') return;
			const note = visiblePakkiNote(rawNote as Misskey.entities.Note);
			if (!note || isDirectMessageNote(note)) return;
			ingestPakkiNotes([note]);
			if (atTop() && !paused() && paginatorRef.current.aheadQueueCount === 0) {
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
	}, [atTop, paused, channelKey, descriptor.channel, realtimeEnabled]);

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

	useEffect(() => subscribeNoteEvents((event) => {
		if (event.type !== 'updated') return;
		const onlyFiles = Boolean(stableFilterRef.current?.withFiles || stableFilterRef.current?.onlyFiles);
		const isPublicOnly = src === 'local' || src === 'global';
		const hasFiles = (event.body.files?.length ?? 0) > 0 || (event.body.fileIds?.length ?? 0) > 0;
		if ((onlyFiles && !hasFiles) || (isPublicOnly && event.body.visibility != null && event.body.visibility !== 'public')) {
			paginatorRef.current.removeItem(event.id);
		}
	}), [src]);

	useEffect(() => {
		if (!bridge?.actions.subscribeGlobalEvent) return;
		const unsubs = [
			bridge.actions.subscribeGlobalEvent('noteUpdated', (payload) => {
				const updated = visiblePakkiNote(payload);
				if (!updated) return;
				ingestPakkiNotes([updated]);
				const onlyFiles = Boolean(stableFilterRef.current?.withFiles || stableFilterRef.current?.onlyFiles);
				const isPublicOnly = src === 'local' || src === 'global';
				const hasFiles = (updated.files?.length ?? 0) > 0 || (updated.fileIds?.length ?? 0) > 0;
				if ((onlyFiles && !hasFiles) || (isPublicOnly && updated.visibility != null && updated.visibility !== 'public')) {
					paginatorRef.current.removeItem(updated.id);
				} else {
					paginatorRef.current.updateItem(updated.id, () => updated);
				}
			}),
			bridge.actions.subscribeGlobalEvent('noteRemovedFromAntenna', ({ antennaId, noteId }) => {
				if (src !== 'antenna' || props.antennaId !== antennaId) return;
				paginatorRef.current.removeItem(noteId);
			}),
			bridge.actions.subscribeGlobalEvent('reloadTimeline', (reason) => {
				if (reason === 'reconnect') recover();
				else void paginatorRef.current.reload();
			}),
		];
		return () => {
			for (const off of unsubs) off();
		};
	}, [recover, bridge, props.antennaId, src]);

	const currentAntenna = useResolvedPakkiAntenna(
		src === 'antenna' ? (props.antennaId?.trim() || null) : null,
	);

	const channelNoteContext = useMemo<PakkiNoteContextValue | null>(() => {
		if (!parentNoteCtx) return null;
		if (src === 'channel' && channelId) {
			return {
				...parentNoteCtx,
				inChannelId: channelId,
			};
		}
		if (src === 'antenna' && currentAntenna != null) {
			return {
				...parentNoteCtx,
				currentAntenna,
			};
		}
		return parentNoteCtx;
	}, [channelId, currentAntenna, parentNoteCtx, src]);

	const timelineNode = h('div', {
		ref: rootElRef,
		className: className,
		'data-pakki-streaming-timeline': src,
	},
	!paginator.fetching && !paginator.error && h(PakkiTimelineQueue, { count: paginator.aheadQueueCount, syncing, show }),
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
