/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { connectPakkiChannel } from '../../core/api-client.js';
import { ingestPakkiNotes } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNoteProvider, usePakkiNoteContext } from '../../note/note-context.js';
import type { PakkiNoteContextValue } from '../../note/note-context.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { getPakkiScrollContainer, scrollPakkiToTop } from '../../ui/shared-gesture-state.js';
import { PakkiNotesTimeline } from './PakkiNotesTimeline.js';
import { usePakkiPaginator } from './use-pakki-paginator.js';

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
	const descriptor = useMemo(() => resolveStreamDescriptor(props), [
		props.src,
		props.listId,
		props.antennaId,
		props.channelId,
		props.roleId,
		props.paginationFilter,
	]);

	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: descriptor.endpoint,
		initialLimit: limit,
		subsequentLimit: limit,
		params: descriptor.params,
		enabled: descriptor.enabled,
		onItemsFetched: (notes) => {
			ingestPakkiNotes(notes);
		},
	});

	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	const queuedNotesRef = useRef<Misskey.entities.Note[]>([]);
	const [queuedCount, setQueuedCount] = useState(0);

	useEffect(() => {
		queuedNotesRef.current = [];
		setQueuedCount(0);
	}, [descriptor.endpoint, descriptor.channel, descriptor.params]);

	const flushQueuedNotes = useCallback(() => {
		const queued = queuedNotesRef.current;
		if (queued.length === 0) return;
		queuedNotesRef.current = [];
		setQueuedCount(0);
		for (let i = queued.length - 1; i >= 0; i--) {
			const note = queued[i];
			if (note) paginatorRef.current.prepend(note);
		}
	}, []);

	const handleShowAhead = useCallback(() => {
		if (rootElRef.current) {
			scrollPakkiToTop(rootElRef.current, { behavior: snapshot?.animation ? 'smooth' : 'instant' });
		}
		flushQueuedNotes();
	}, [flushQueuedNotes, snapshot?.animation]);

	const realtimeEnabled = descriptor.enabled && (snapshot?.realtimeMode ?? true);
	const descriptorKey = `${descriptor.channel}:${JSON.stringify(descriptor.channelParams)}`;

	useEffect(() => {
		if (!realtimeEnabled) return;
		const connection = connectPakkiChannel(descriptor.channel, descriptor.channelParams);
		const onNote = (rawNote: unknown) => {
			if (!rawNote || typeof rawNote !== 'object') return;
			const note = rawNote as Misskey.entities.Note;
			ingestPakkiNotes([note]);
			if (getCurrentScrollTop(rootElRef.current) <= 8 && queuedNotesRef.current.length === 0) {
				paginatorRef.current.prepend(note);
			} else {
				const alreadyQueued = queuedNotesRef.current.some((item) => item.id === note.id);
				if (!alreadyQueued) {
					queuedNotesRef.current = [note, ...queuedNotesRef.current];
					setQueuedCount(queuedNotesRef.current.length);
				}
			}
		};
		connection.on('note', onNote);
		return () => {
			connection.off('note', onNote);
			connection.dispose();
		};
	}, [descriptor.channel, descriptorKey, realtimeEnabled]);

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
			bridge.actions.subscribeGlobalEvent('noteDeleted', (noteId) => {
				paginatorRef.current.removeItem(noteId);
				const filtered = queuedNotesRef.current.filter((item) => item.id !== noteId);
				if (filtered.length !== queuedNotesRef.current.length) {
					queuedNotesRef.current = filtered;
					setQueuedCount(filtered.length);
				}
			}),
			bridge.actions.subscribeGlobalEvent('noteUpdated', (updated) => {
				ingestPakkiNotes([updated]);
				paginatorRef.current.updateItem(updated.id, () => updated);
			}),
			bridge.actions.subscribeGlobalEvent('noteRemovedFromAntenna', ({ antennaId, noteId }) => {
				if (src !== 'antenna' || props.antennaId !== antennaId) return;
				paginatorRef.current.removeItem(noteId);
				const filtered = queuedNotesRef.current.filter((item) => item.id !== noteId);
				if (filtered.length !== queuedNotesRef.current.length) {
					queuedNotesRef.current = filtered;
					setQueuedCount(filtered.length);
				}
			}),
			bridge.actions.subscribeGlobalEvent('reloadTimeline', () => {
				queuedNotesRef.current = [];
				setQueuedCount(0);
				void paginatorRef.current.reload();
			}),
		];
		return () => {
			for (const off of unsubs) off();
		};
	}, [bridge, props.antennaId, src]);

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
	queuedCount > 0 && h('div', { style: { display: 'flex', justifyContent: 'center', marginBottom: '8px' } },
		h(PakkiButton, {
			primary: true,
			rounded: true,
			small: true,
			onClick: handleShowAhead,
		},
		h('i', { className: 'ti ti-arrow-up', 'aria-hidden': true }),
		`${pakkiI18n.ts.newNote} (${queuedCount})`,
		),
	),
	h(PakkiNotesTimeline, {
		paginator,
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
