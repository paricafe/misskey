/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { getEmojiNameFromReaction } from '@@/js/emoji-name.js';
import { isMissingApiEndpointError } from '@@/js/network.js';
import { notePage } from '@@/js/note.js';
import { acct } from '@@/js/user.js';
import { pakkiApi } from '../../core/api-client.js';
import {
	ingestPakkiNotes,
	isPakkiNoteDeleted,
	subscribePakkiNoteDeleted,
} from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { formatPakkiDateTime } from '../../core/locale-format.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiAcct } from '../../mfm/PakkiAcct.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiCwButton } from '../../note/PakkiCwButton.js';
import { renderPakkiCwBody } from '../../note/PakkiNoteDisclosure.js';
import { PakkiMediaList } from '../../note/PakkiMediaList.js';
import { PakkiNoteActionDrawer } from '../../note/PakkiNoteActionDrawer.js';
import { PakkiNoteFooter } from '../../note/PakkiNoteFooter.js';
import { PakkiNoteMutedView, PakkiNoteRenoteHeader } from '../../note/PakkiNoteParts.js';
import { PakkiNoteSimple } from '../../note/PakkiNoteSimple.js';
import { PakkiNoteSub } from '../../note/PakkiNoteSub.js';
import { PakkiNoteTimestamp } from '../../note/PakkiNoteTimestamp.js';
import { PakkiPoll } from '../../note/PakkiPoll.js';
import { PakkiReactionIcon } from '../../note/PakkiReactionIcon.js';
import { PakkiReactionsViewer } from '../../note/PakkiReactionsViewer.js';
import { PakkiUrlPreview } from '../../note/PakkiUrlPreview.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import {
	PAKKI_CONVERSATION_STEP_LIMIT,
	PAKKI_DEFAULT_REACTION,
	fetchPakkiThreadConversation,
	formatPakkiNumber,
	getPakkiAppearNote,
	isPakkiConversationParentExhausted,
	markPakkiConversationParentExhausted,
	prependPakkiThreadConversationAncestors,
	usePakkiUpwardScrollAnchor,
} from '../../note/pakki-note-actions.js';
import { usePakkiNoteController } from '../../note/usePakkiNoteController.js';
import { cx, Fragment, h } from '../../shell/h.js';
import { PakkiAvatar, getPakkiUserPagePath } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiSyncErrorBanner } from '../../ui/PakkiSyncErrorBanner.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiUserCardMini } from '../shared/PakkiUserCard.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import styles from './pakki-note-page.module.scss';
import type { PakkiPaginatorHandle } from '../shared/use-pakki-paginator.js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiNoteDetailedTab = 'replies' | 'renotes' | 'reactions' | 'clips';
export type PakkiNoteDetailContextState = 'loading' | 'ready' | 'forbidden' | 'fallback' | 'error';

export type PakkiNoteDetailContextSeed = {
	appearNoteId: string;
	children: Misskey.entities.Note[];
	childrenPreviews: Record<string, Misskey.entities.Note[]>;
	hasChildrenNoteIds: ReadonlySet<string>;
};

export type PakkiNoteDetailedProps = {
	note: Misskey.entities.Note;
	initialTab?: string;
	clips?: readonly Misskey.entities.Clip[];
	clipsLoading?: boolean;
	conversation?: readonly Misskey.entities.Note[];
	contextState?: PakkiNoteDetailContextState;
	detailSeed?: PakkiNoteDetailContextSeed | null;
	skipAutoConversation?: boolean;
	mock?: boolean;
	pluginsReady?: boolean;
	className?: string;
	retryingContext?: boolean;
	onTabChange?: (tab: PakkiNoteDetailedTab) => void;
	onRetryContext?: () => void;
};

const CHILDREN_REFRESH_THROTTLE_MS = 1000;
const CHILDREN_PREVIEW_BATCH_CHUNK = 60;
const CHILDREN_PREVIEW_LIMIT = 5;
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const VALID_DETAIL_TABS: readonly PakkiNoteDetailedTab[] = ['replies', 'renotes', 'reactions', 'clips'];

export function resolvePakkiNoteDetailedTab(raw?: string): PakkiNoteDetailedTab {
	if (raw && (VALID_DETAIL_TABS as readonly string[]).includes(raw)) {
		return raw as PakkiNoteDetailedTab;
	}
	return 'replies';
}

export function appendDirectReplyIfMissing(
	orderedAncestors: readonly Misskey.entities.Note[],
	appearNote: Misskey.entities.Note,
): Misskey.entities.Note[] {
	const seen = new Set<string>([appearNote.id]);
	const result: Misskey.entities.Note[] = [];
	for (const item of orderedAncestors) {
		if (!item?.id || seen.has(item.id)) continue;
		seen.add(item.id);
		result.push(item);
	}
	if (appearNote.reply?.id && !seen.has(appearNote.reply.id)) {
		result.push(appearNote.reply);
	}
	return result;
}

export function orderPakkiConversationChronological(
	conversation: readonly Misskey.entities.Note[],
	appearNote: Misskey.entities.Note,
): Misskey.entities.Note[] {
	return appendDirectReplyIfMissing([...conversation].reverse(), appearNote);
}

function renderVisibilityIcon(vis: Misskey.entities.Note['visibility'], showPublic = false): ReactNode {
	if (vis === 'public') return showPublic ? h('i', { className: 'ti ti-world' }) : null;
	if (vis === 'home') return h('i', { className: 'ti ti-home' });
	if (vis === 'followers') return h('i', { className: 'ti ti-lock' });
	return h('i', { className: 'ti ti-mail' });
}

function renderPaginatedTabContent<T extends { id: string; createdAt?: string }>(
	paginator: PakkiPaginatorHandle<T>,
	emptyText: string | undefined,
	renderItems: (items: readonly T[]) => ReactNode,
): ReactNode {
	if (paginator.fetching) return h(PakkiLoading);
	if (paginator.error) {
		return h(PakkiResult, { type: 'error' },
			h(PakkiButton, { primary: true, rounded: true, inline: true, onClick: () => { void paginator.init(); } }, pakkiI18n.ts.retry),
		);
	}
	if (paginator.items.length === 0) return h(PakkiResult, { type: 'empty', text: emptyText });
	return h(Fragment, null,
		paginator.syncError != null && h(PakkiSyncErrorBanner, {
			kind: paginator.syncError,
			retrying: paginator.moreFetching,
			onRetry: () => { void paginator.reload({ keepItems: true }); },
			style: { marginBottom: '10px' },
		}),
		renderItems(paginator.items),
		paginator.canFetchOlder && h('div', { className: styles.moreWrap },
			paginator.fetchOlderError != null && h(PakkiSyncErrorBanner, {
				kind: paginator.fetchOlderError,
				showRetry: false,
				style: { marginBottom: '8px' },
			}),
			h(PakkiButton, { primary: true, rounded: true, wait: paginator.moreFetching, onClick: () => { void paginator.fetchOlder(); } }, pakkiI18n.ts.loadMore),
		),
	);
}

export function PakkiNoteClipPreview({ clip, onNavigate }: {
	clip: Misskey.entities.Clip;
	onNavigate?: (path: string) => void;
}) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const noteCtx = usePakkiNoteContext();

	const clipPath = `/clips/${clip.id}`;
	const clipLimit = snapshot?.user?.noteEachClipsLimit;
	const remaining: string | number = clipLimit != null && clip.notesCount != null
		? clipLimit - clip.notesCount
		: pakkiI18n.ts.unknown;

	const goTo = useCallback((path: string) => {
		if (onNavigate) onNavigate(path);
		else if (noteCtx?.onNavigate) noteCtx.onNavigate(path);
		else bridge?.actions.navigate(path);
	}, [bridge, noteCtx, onNavigate]);

	const handleClick = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		goTo(clipPath);
	}, [clipPath, goTo]);

	return h('a', { href: clipPath, className: styles.clipLink, 'data-pakki-clip-preview': clip.id, onClick: handleClick },
		h('div', { className: cx('_panel', '_gaps_s', styles.clipRoot) },
			h('b', null, clip.name),
			h('div', { className: styles.clipDescription },
				clip.description && h('div', null, h(PakkiMfm, { text: clip.description, plain: true, nowrap: true })),
				clip.lastClippedAt && h('div', null, `${pakkiI18n.ts.updatedAt}: `, h(PakkiTime, { time: clip.lastClippedAt, mode: 'detail' })),
				clip.notesCount != null && h('div', null,
					`${pakkiI18n.ts.notesCount}: ${formatPakkiNumber(clip.notesCount)} / ${clipLimit ?? ''} (${pakkiI18n.tsx.remainingN({ n: remaining })})`,
				),
			),
			h('div', { className: styles.clipDivider }),
			h('div', { className: styles.clipUserRow },
				h(PakkiAvatar, {
					user: clip.user,
					className: styles.clipUserAvatar,
					indicator: true,
					link: false,
					preview: true,
					onPreviewEnter: noteCtx?.onUserPreviewEnter,
					onPreviewLeave: noteCtx?.onUserPreviewLeave,
				}),
				h(PakkiUserName, { user: clip.user, nowrap: false }),
			),
		),
	);
}

export function PakkiNoteDetailed({
	pluginsReady,
	...props
}: PakkiNoteDetailedProps) {
	const noteCtx = usePakkiNoteContext();
	const ready = pluginsReady ?? noteCtx?.pluginsReady ?? true;
	if (!ready) {
		return h(PakkiLoading);
	}
	return h(PakkiNoteDetailedBody, props);
}

function PakkiNoteDetailedBody({
	note,
	initialTab,
	clips: propClips,
	clipsLoading: propClipsLoading = false,
	conversation: propConversation,
	contextState,
	detailSeed,
	skipAutoConversation = false,
	mock = false,
	className,
	retryingContext = false,
	onTabChange,
	onRetryContext,
}: Omit<PakkiNoteDetailedProps, 'pluginsReady'>) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const noteCtx = usePakkiNoteContext();
	const initialAppear = useMemo(() => getPakkiAppearNote(note), [note]);

	const [tab, setTab] = useState<PakkiNoteDetailedTab>(() => resolvePakkiNoteDetailedTab(initialTab));
	const [reactionTabType, setReactionTabType] = useState<string | null>(null);
	const [externallyDeleted, setExternallyDeleted] = useState(() => (
		isPakkiNoteDeleted(note.id) || isPakkiNoteDeleted(initialAppear.id)
	));

	useEffect(() => {
		setTab(resolvePakkiNoteDetailedTab(initialTab));
	}, [initialTab]);

	useEffect(() => {
		setReactionTabType(null);
		setExternallyDeleted(isPakkiNoteDeleted(note.id) || isPakkiNoteDeleted(initialAppear.id));
	}, [initialAppear.id, note.id]);

	const tabRef = useRef<PakkiNoteDetailedTab>(tab);
	tabRef.current = tab;

	const refreshStateRef = useRef({
		timer: null as number | null,
		dirty: false,
		running: false,
		invalidatedWhileRunning: false,
		disposed: false,
	});
	const scheduleChildrenRefreshRef = useRef<() => void>(() => {});
	const removeReplyItemRef = useRef<(childId: string) => void>(() => {});
	const removedWhileLoadingRef = useRef<Set<string>>(new Set());
	const hasActiveSeedRef = useRef(false);
	const [removedVersion, setRemovedVersion] = useState(0);

	const handleChildrenChanged = useCallback((event: { action: 'added' | 'removed'; childId: string }) => {
		if (event.action === 'removed') {
			if (!hasActiveSeedRef.current) {
				removedWhileLoadingRef.current.add(event.childId);
				setRemovedVersion((v) => v + 1);
			}
			removeReplyItemRef.current(event.childId);
		}
		const state = refreshStateRef.current;
		state.dirty = true;
		if (state.running) state.invalidatedWhileRunning = true;
		scheduleChildrenRefreshRef.current();
	}, []);

	const ctrl = usePakkiNoteController({
		note,
		pinned: false,
		mock,
		withHardMute: false,
		embeddedInThread: false,
		forceNoteCapture: true,
		onChildrenChanged: handleChildrenChanged,
	});

	const isMissingRenoteTarget = ctrl.isRenote && ctrl.rawNote.renote == null;
	const isDeleted = ctrl.isDeleted || externallyDeleted;

	const activeSeed = useMemo(() => (
		!mock && detailSeed && detailSeed.appearNoteId === ctrl.appearNote.id
			? detailSeed
			: null
	), [ctrl.appearNote.id, detailSeed, mock]);
	hasActiveSeedRef.current = activeSeed != null;

	const prevAppearIdRef = useRef(ctrl.appearNote.id);
	if (prevAppearIdRef.current !== ctrl.appearNote.id) {
		prevAppearIdRef.current = ctrl.appearNote.id;
		removedWhileLoadingRef.current.clear();
	}

	const seededItems = useMemo(() => (
		activeSeed ? activeSeed.children.filter((c) => !removedWhileLoadingRef.current.has(c.id) && !isPakkiNoteDeleted(c.id)) : null
	), [activeSeed, removedVersion]);

	const viewerScopeId = snapshot?.user?.id ?? noteCtx?.currentUser?.id ?? 'anon';
	const previewScopeKey = `${viewerScopeId}:${ctrl.appearNote.id}`;
	const [previewState, setPreviewState] = useState<{
		scopeKey: string;
		cachedPreviews: Record<string, Misskey.entities.Note[]>;
		batchPreviewParentIds: ReadonlySet<string>;
		cachedHasChildrenIds: ReadonlySet<string>;
		failedBatchParentIds: ReadonlySet<string>;
		batchUnsupported: boolean;
	}>(() => ({
		scopeKey: previewScopeKey,
		cachedPreviews: {},
		batchPreviewParentIds: new Set(),
		cachedHasChildrenIds: new Set(),
		failedBatchParentIds: new Set(),
		batchUnsupported: false,
	}));
	const cachedPreviewsRef = useRef<Record<string, Misskey.entities.Note[]>>({});
	const inFlightPreviewIdsRef = useRef<Set<string>>(new Set());
	const failedBatchParentIdsRef = useRef<Set<string>>(new Set());
	const previewBatchUnsupportedRef = useRef(false);
	const previewScopeGenRef = useRef(0);
	const prevPreviewScopeKeyRef = useRef(previewScopeKey);

	if (prevPreviewScopeKeyRef.current !== previewScopeKey) {
		prevPreviewScopeKeyRef.current = previewScopeKey;
		previewScopeGenRef.current += 1;
		cachedPreviewsRef.current = {};
		inFlightPreviewIdsRef.current.clear();
		failedBatchParentIdsRef.current.clear();
		previewBatchUnsupportedRef.current = false;
	}

	const isCurrentPreviewScope = previewState.scopeKey === previewScopeKey;
	const cachedPreviews = isCurrentPreviewScope ? previewState.cachedPreviews : {};
	const batchPreviewParentIds = isCurrentPreviewScope ? previewState.batchPreviewParentIds : EMPTY_STRING_SET;
	const cachedHasChildrenIds = isCurrentPreviewScope ? previewState.cachedHasChildrenIds : EMPTY_STRING_SET;
	const failedBatchParentIds = isCurrentPreviewScope ? previewState.failedBatchParentIds : EMPTY_STRING_SET;
	const previewBatchUnsupported = isCurrentPreviewScope ? previewState.batchUnsupported : false;

	useEffect(() => {
		setPreviewState((prev) => (prev.scopeKey === previewScopeKey ? prev : {
			scopeKey: previewScopeKey,
			cachedPreviews: {},
			batchPreviewParentIds: new Set(),
			cachedHasChildrenIds: new Set(),
			failedBatchParentIds: new Set(),
			batchUnsupported: false,
		}));
	}, [previewScopeKey]);

	const recordSingleReplyPreview = useCallback((parentId: string, replies: Misskey.entities.Note[]) => {
		failedBatchParentIdsRef.current.delete(parentId);
		cachedPreviewsRef.current = {
			...cachedPreviewsRef.current,
			[parentId]: replies,
		};
		setPreviewState((prev) => {
			const base = prev.scopeKey === previewScopeKey ? prev : {
				scopeKey: previewScopeKey,
				cachedPreviews: {},
				batchPreviewParentIds: new Set<string>(),
				cachedHasChildrenIds: new Set<string>(),
				failedBatchParentIds: new Set<string>(),
				batchUnsupported: false,
			};
			if (base.cachedPreviews[parentId] === replies) return base;
			return {
				...base,
				cachedPreviews: { ...base.cachedPreviews, [parentId]: replies },
			};
		});
	}, [previewScopeKey]);

	const requestReplyPreviewsBatch = useCallback((candidateNotes: readonly Misskey.entities.Note[]) => {
		if (mock || noteCtx?.fetchNoteChildren != null || previewBatchUnsupportedRef.current || candidateNotes.length === 0) {
			return;
		}
		const missingIds: string[] = [];
		const seen = new Set<string>();
		for (const item of candidateNotes) {
			const id = item.id;
			if (!id || seen.has(id)) continue;
			seen.add(id);
			if (activeSeed != null && Object.hasOwn(activeSeed.childrenPreviews, id)) continue;
			if (Object.hasOwn(cachedPreviewsRef.current, id)) continue;
			if (inFlightPreviewIdsRef.current.has(id)) continue;
			if (failedBatchParentIdsRef.current.has(id)) continue;
			missingIds.push(id);
		}
		if (missingIds.length === 0) return;

		const gen = previewScopeGenRef.current;
		const reqScopeKey = previewScopeKey;
		for (const id of missingIds) {
			inFlightPreviewIdsRef.current.add(id);
		}

		for (let offset = 0; offset < missingIds.length; offset += CHILDREN_PREVIEW_BATCH_CHUNK) {
			const chunk = missingIds.slice(offset, offset + CHILDREN_PREVIEW_BATCH_CHUNK);
			void pakkiApi<{
				childrenPreviews: Record<string, Misskey.entities.Note[]>;
				hasChildrenNoteIds: string[];
			}>('notes/children-previews', {
				noteIds: chunk,
				limitPerNote: CHILDREN_PREVIEW_LIMIT,
			}).then((res) => {
				if (gen !== previewScopeGenRef.current) return;
				for (const id of chunk) {
					inFlightPreviewIdsRef.current.delete(id);
				}
				if (
					!res
					|| typeof res !== 'object'
					|| Array.isArray(res)
					|| !res.childrenPreviews
					|| typeof res.childrenPreviews !== 'object'
					|| Array.isArray(res.childrenPreviews)
				) {
					previewBatchUnsupportedRef.current = true;
					setPreviewState((prev) => ({
						...(prev.scopeKey === reqScopeKey ? prev : {
							scopeKey: reqScopeKey,
							cachedPreviews: {},
							batchPreviewParentIds: new Set<string>(),
							cachedHasChildrenIds: new Set<string>(),
							failedBatchParentIds: new Set<string>(),
							batchUnsupported: true,
						}),
						batchUnsupported: true,
					}));
					return;
				}
				const flatPreviewNotes = Object.values(res.childrenPreviews).flat();
				if (flatPreviewNotes.length > 0) {
					ingestPakkiNotes(flatPreviewNotes);
				}
				const mergedPatch: Record<string, Misskey.entities.Note[]> = {};
				for (const id of chunk) {
					failedBatchParentIdsRef.current.delete(id);
					const previewList = res.childrenPreviews[id];
					mergedPatch[id] = Array.isArray(previewList) ? previewList : [];
				}
				cachedPreviewsRef.current = {
					...cachedPreviewsRef.current,
					...mergedPatch,
				};
				setPreviewState((prev) => {
					const base = prev.scopeKey === reqScopeKey ? prev : {
						scopeKey: reqScopeKey,
						cachedPreviews: {},
						batchPreviewParentIds: new Set<string>(),
						cachedHasChildrenIds: new Set<string>(),
						failedBatchParentIds: new Set<string>(),
						batchUnsupported: false,
					};
					const nextParents = new Set(base.batchPreviewParentIds);
					for (const id of chunk) nextParents.add(id);
					let nextHasChildren = base.cachedHasChildrenIds;
					if (Array.isArray(res.hasChildrenNoteIds) && res.hasChildrenNoteIds.length > 0) {
						const mergedChildren = new Set(base.cachedHasChildrenIds);
						for (const id of res.hasChildrenNoteIds) mergedChildren.add(id);
						nextHasChildren = mergedChildren;
					}
					let nextFailed = base.failedBatchParentIds;
					if (nextFailed.size > 0) {
						const cleaned = new Set(nextFailed);
						for (const id of chunk) cleaned.delete(id);
						nextFailed = cleaned;
					}
					return {
						...base,
						cachedPreviews: { ...base.cachedPreviews, ...mergedPatch },
						batchPreviewParentIds: nextParents,
						cachedHasChildrenIds: nextHasChildren,
						failedBatchParentIds: nextFailed,
					};
				});
			}).catch((err) => {
				if (gen !== previewScopeGenRef.current) return;
				for (const id of chunk) {
					inFlightPreviewIdsRef.current.delete(id);
				}
				const unsupported = isMissingApiEndpointError(err);
				if (unsupported) {
					previewBatchUnsupportedRef.current = true;
				} else {
					for (const id of chunk) {
						failedBatchParentIdsRef.current.add(id);
					}
				}
				setPreviewState((prev) => {
					const base = prev.scopeKey === reqScopeKey ? prev : {
						scopeKey: reqScopeKey,
						cachedPreviews: {},
						batchPreviewParentIds: new Set<string>(),
						cachedHasChildrenIds: new Set<string>(),
						failedBatchParentIds: new Set<string>(),
						batchUnsupported: unsupported,
					};
					if (unsupported) {
						return { ...base, batchUnsupported: true };
					}
					const nextFailed = new Set(base.failedBatchParentIds);
					for (const id of chunk) nextFailed.add(id);
					return { ...base, failedBatchParentIds: nextFailed };
				});
			});
		}
	}, [activeSeed, mock, noteCtx?.fetchNoteChildren, previewScopeKey]);

	const repliesPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/children',
		params: () => ({ noteId: ctrl.appearNote.id }),
		initialLimit: 30,
		subsequentLimit: 30,
		canFetchDetection: 'limit',
		reloadKey: ctrl.appearNote.id,
		holdAutoInit: !mock && contextState === 'loading',
		onItemsFetched: (fetched) => {
			requestReplyPreviewsBatch(fetched);
		},
		initialSeed: activeSeed && seededItems
			? {
				key: `${ctrl.appearNote.id}:detail`,
				items: seededItems,
				canFetchOlder: activeSeed.children.length >= 30,
				rawOldestCursor: activeSeed.children.at(-1)?.id ?? null,
			}
			: null,
		enabled: !mock && !isMissingRenoteTarget && !isDeleted && contextState !== 'forbidden' && contextState !== 'error',
	});

	useEffect(() => {
		if (!mock && contextState !== 'loading' && contextState !== 'forbidden' && contextState !== 'error' && repliesPaginator.items.length > 0) {
			requestReplyPreviewsBatch(repliesPaginator.items);
		}
	}, [contextState, mock, repliesPaginator.items, requestReplyPreviewsBatch]);
	const renotesPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/renotes',
		params: () => ({ noteId: ctrl.appearNote.id }),
		initialLimit: 10,
		subsequentLimit: 30,
		canFetchDetection: 'limit',
		reloadKey: ctrl.appearNote.id,
		enabled: !mock && tab === 'renotes' && !isMissingRenoteTarget && !isDeleted,
	});
	useEffect(() => {
		if (reactionTabType && !ctrl.reactions[reactionTabType]) setReactionTabType(null);
	}, [ctrl.reactions, reactionTabType]);

	const reactionsPaginator = usePakkiPaginator<Misskey.entities.NoteReaction>({
		endpoint: 'notes/reactions',
		params: () => ({ noteId: ctrl.appearNote.id, ...(reactionTabType != null ? { type: reactionTabType } : {}) }),
		initialLimit: 10,
		subsequentLimit: 30,
		canFetchDetection: 'limit',
		reloadKey: `${ctrl.appearNote.id}:${reactionTabType ?? ''}`,
		enabled: !mock && tab === 'reactions' && !isMissingRenoteTarget && !isDeleted,
	});

	const repliesPaginatorRef = useRef(repliesPaginator);
	repliesPaginatorRef.current = repliesPaginator;

	useEffect(() => {
		removeReplyItemRef.current = (childId: string) => {
			repliesPaginatorRef.current.removeItem(childId);
			failedBatchParentIdsRef.current.delete(childId);
			if (Object.hasOwn(cachedPreviewsRef.current, childId)) {
				const next = { ...cachedPreviewsRef.current };
				delete next[childId];
				cachedPreviewsRef.current = next;
				setPreviewState((prev) => {
					const nextParents = prev.batchPreviewParentIds.has(childId)
						? (() => {
							const copy = new Set(prev.batchPreviewParentIds);
							copy.delete(childId);
							return copy;
						})()
						: prev.batchPreviewParentIds;
					return {
						...prev,
						cachedPreviews: next,
						batchPreviewParentIds: nextParents,
					};
				});
			}
		};
	}, []);

	useEffect(() => {
		const targetIds = new Set([ctrl.rawNote.id, ctrl.appearNote.id]);
		const onDeleted = (deletedId: string) => {
			if (targetIds.has(deletedId)) {
				setExternallyDeleted(true);
				return;
			}
			repliesPaginatorRef.current.removeItem(deletedId);
			failedBatchParentIdsRef.current.delete(deletedId);
			setLocalConversation((prev) => (prev.some((n) => n.id === deletedId) ? prev.filter((n) => n.id !== deletedId) : prev));
			setExtraEarlierAncestors((prev) => (prev.some((n) => n.id === deletedId) ? prev.filter((n) => n.id !== deletedId) : prev));
			let changed = false;
			const next: Record<string, Misskey.entities.Note[]> = {};
			for (const [k, list] of Object.entries(cachedPreviewsRef.current)) {
				if (k === deletedId) {
					changed = true;
					continue;
				}
				const filtered = list.filter((n) => n.id !== deletedId);
				if (filtered.length !== list.length) changed = true;
				next[k] = filtered;
			}
			if (changed) {
				cachedPreviewsRef.current = next;
				setPreviewState((prev) => {
					const nextParents = prev.batchPreviewParentIds.has(deletedId)
						? (() => {
							const copy = new Set(prev.batchPreviewParentIds);
							copy.delete(deletedId);
							return copy;
						})()
						: prev.batchPreviewParentIds;
					return {
						...prev,
						cachedPreviews: next,
						batchPreviewParentIds: nextParents,
					};
				});
			}
		};
		const unsubStore = subscribePakkiNoteDeleted(onDeleted);
		const unsubGlobal = bridge?.actions.subscribeGlobalEvent?.('noteDeleted', onDeleted);
		return () => {
			unsubStore();
			unsubGlobal?.();
		};
	}, [bridge, ctrl.appearNote.id, ctrl.rawNote.id]);

	const { hydrateServerState } = ctrl.pakkiRenote;
	useEffect(() => {
		if (!mock && ctrl.isPakkiUi && ctrl.noteCtx?.currentUser != null && contextState !== 'loading' && contextState !== 'forbidden' && contextState !== 'error') {
			void hydrateServerState();
		}
	}, [contextState, ctrl.appearNote.id, ctrl.isPakkiUi, ctrl.noteCtx?.currentUser, hydrateServerState, mock]);

	const scheduleChildrenRefresh = useCallback(() => {
		const state = refreshStateRef.current;
		if (state.disposed || !state.dirty || state.running || state.timer != null || tabRef.current !== 'replies' || mock || isDeleted || isMissingRenoteTarget || contextState === 'loading' || contextState === 'forbidden' || contextState === 'error') {
			return;
		}
		state.timer = window.setTimeout(() => {
			state.timer = null;
			if (state.disposed || !state.dirty || state.running || tabRef.current !== 'replies') return;
			state.dirty = false;
			state.running = true;
			state.invalidatedWhileRunning = false;
			const paginator = repliesPaginatorRef.current;
			const task = paginator.items.length > 0 && !paginator.error ? paginator.fetchNewer() : paginator.reload();
			let threw = false;
			void task.catch(() => {
				threw = true;
			}).finally(() => {
				state.running = false;
				const failed = threw || Boolean(paginator.error || paginator.getSyncError?.() != null);
				if (!failed && (state.dirty || state.invalidatedWhileRunning)) {
					state.dirty = true;
					scheduleChildrenRefreshRef.current();
				} else if (failed) {
					state.dirty = false;
					state.invalidatedWhileRunning = false;
				}
			});
		}, CHILDREN_REFRESH_THROTTLE_MS);
	}, [contextState, isDeleted, isMissingRenoteTarget, mock]);

	scheduleChildrenRefreshRef.current = scheduleChildrenRefresh;

	useEffect(() => {
		if (tab === 'replies' && contextState !== 'loading' && contextState !== 'forbidden' && contextState !== 'error') {
			scheduleChildrenRefresh();
		}
	}, [contextState, scheduleChildrenRefresh, tab]);

	useEffect(() => {
		const state = refreshStateRef.current;
		state.disposed = false;
		return () => {
			state.disposed = true;
			if (state.timer != null) {
				window.clearTimeout(state.timer);
				state.timer = null;
			}
		};
	}, []);

	const detailRootRef = useRef<HTMLDivElement | null>(null);
	const [localConversation, setLocalConversation] = useState<Misskey.entities.Note[]>([]);
	const [extraEarlierAncestors, setExtraEarlierAncestors] = useState<Misskey.entities.Note[]>([]);
	const [visibleAncestorCount, setVisibleAncestorCount] = useState(PAKKI_CONVERSATION_STEP_LIMIT);
	const [loadingEarlier, setLoadingEarlier] = useState(false);
	const [earlierLoadError, setEarlierLoadError] = useState(false);
	const [exhaustedEpoch, setExhaustedEpoch] = useState(0);
	const [conversationLoaded, setConversationLoaded] = useState(() => propConversation !== undefined);
	const earlierReqRef = useRef(0);

	useEffect(() => {
		earlierReqRef.current += 1;
		setExtraEarlierAncestors([]);
		setVisibleAncestorCount(PAKKI_CONVERSATION_STEP_LIMIT);
		setLoadingEarlier(false);
		setEarlierLoadError(false);
	}, [ctrl.appearNote.id]);

	const loadLocalConversation = useCallback(() => {
		if (mock || ctrl.appearNote.replyId == null) {
			setConversationLoaded(true);
			return;
		}
		setConversationLoaded(true);
		void fetchPakkiThreadConversation(ctrl.appearNote.id, noteCtx?.fetchThreadConversation).then((res) => {
			setLocalConversation(appendDirectReplyIfMissing(res, ctrl.appearNote));
		}).catch(() => {});
	}, [ctrl.appearNote, mock, noteCtx]);

	useEffect(() => {
		if (propConversation !== undefined) {
			setLocalConversation([...propConversation]);
			setConversationLoaded(true);
			return;
		}
		setLocalConversation([]);
		if (skipAutoConversation) {
			setConversationLoaded(false);
			return;
		}
		if (!mock && ctrl.appearNote.replyId != null) loadLocalConversation();
		else setConversationLoaded(true);
	}, [ctrl.appearNote.id, ctrl.appearNote.replyId, loadLocalConversation, mock, propConversation, skipAutoConversation]);

	const fullAncestors = useMemo(() => {
		const baseAncestors = propConversation !== undefined
			? appendDirectReplyIfMissing(propConversation, ctrl.appearNote)
			: (localConversation.length > 0 ? localConversation : (ctrl.appearNote.reply ? [ctrl.appearNote.reply] : []));
		if (extraEarlierAncestors.length === 0) return baseAncestors;
		const seen = new Set<string>([ctrl.appearNote.id]);
		const merged: Misskey.entities.Note[] = [];
		for (const item of extraEarlierAncestors) {
			if (!item?.id || seen.has(item.id)) continue;
			seen.add(item.id);
			merged.push(item);
		}
		for (const item of baseAncestors) {
			if (!item?.id || seen.has(item.id)) continue;
			seen.add(item.id);
			merged.push(item);
		}
		return merged;
	}, [ctrl.appearNote, extraEarlierAncestors, localConversation, propConversation]);

	const ancestors = useMemo(() => fullAncestors.slice(-visibleAncestorCount), [fullAncestors, visibleAncestorCount]);
	const bufferedEarlierCount = Math.max(0, fullAncestors.length - ancestors.length);
	const isWaitingForPageConversation = propConversation === undefined && Boolean(skipAutoConversation) && contextState === 'loading';
	const needsInitialSkippedFetch = propConversation === undefined && Boolean(skipAutoConversation) && !isWaitingForPageConversation && !conversationLoaded && Boolean(ctrl.appearNote.reply?.replyId);
	const oldestBuffered = fullAncestors[0] ?? null;
	const canFetchRemoteEarlier = useMemo(() => (
		!mock
		&& !isWaitingForPageConversation
		&& (needsInitialSkippedFetch || (oldestBuffered != null && oldestBuffered.replyId != null && !isPakkiConversationParentExhausted(oldestBuffered.id)))
	), [exhaustedEpoch, isWaitingForPageConversation, mock, needsInitialSkippedFetch, oldestBuffered]);
	const showLoadEarlierButton = bufferedEarlierCount > 0 || canFetchRemoteEarlier || loadingEarlier || earlierLoadError;

	const captureBeforeUpwardInsert = usePakkiUpwardScrollAnchor(
		() => ctrl.rootElRef.current ?? detailRootRef.current,
		`${ancestors.length}:${ancestors[0]?.id ?? ''}`,
	);

	const handleLoadEarlier = useCallback(async () => {
		if (mock || loadingEarlier) return;
		if (needsInitialSkippedFetch) {
			const token = ++earlierReqRef.current;
			setLoadingEarlier(true);
			setEarlierLoadError(false);
			try {
				const res = await fetchPakkiThreadConversation(ctrl.appearNote.id, noteCtx?.fetchThreadConversation);
				if (token !== earlierReqRef.current) return;
				const ordered = appendDirectReplyIfMissing(res, ctrl.appearNote);
				if (ordered.length <= fullAncestors.length && ctrl.appearNote.reply?.id) {
					markPakkiConversationParentExhausted(ctrl.appearNote.reply.id);
					setExhaustedEpoch((n) => n + 1);
				} else {
					captureBeforeUpwardInsert();
					setLocalConversation(ordered);
					setVisibleAncestorCount(PAKKI_CONVERSATION_STEP_LIMIT);
				}
				setConversationLoaded(true);
			} catch {
				if (token === earlierReqRef.current) setEarlierLoadError(true);
			} finally {
				if (token === earlierReqRef.current) setLoadingEarlier(false);
			}
			return;
		}
		const nextTarget = ancestors.length + PAKKI_CONVERSATION_STEP_LIMIT;
		if (fullAncestors.length >= nextTarget || !oldestBuffered || oldestBuffered.replyId == null || isPakkiConversationParentExhausted(oldestBuffered.id)) {
			setEarlierLoadError(false);
			captureBeforeUpwardInsert();
			setVisibleAncestorCount(Math.min(fullAncestors.length, nextTarget));
			return;
		}
		const token = ++earlierReqRef.current;
		setLoadingEarlier(true);
		setEarlierLoadError(false);
		try {
			const older = await fetchPakkiThreadConversation(oldestBuffered.id, noteCtx?.fetchThreadConversation);
			if (token !== earlierReqRef.current) return;
			const existingIds = new Set(fullAncestors.map((n) => n.id));
			existingIds.add(ctrl.appearNote.id);
			const fresh = older.filter((n) => !existingIds.has(n.id));
			if (fresh.length === 0) {
				markPakkiConversationParentExhausted(oldestBuffered.id);
				if (bufferedEarlierCount > 0) {
					captureBeforeUpwardInsert();
					setVisibleAncestorCount(fullAncestors.length);
				}
				setExhaustedEpoch((n) => n + 1);
			} else {
				prependPakkiThreadConversationAncestors(ctrl.appearNote.id, older);
				captureBeforeUpwardInsert();
				setExtraEarlierAncestors((prev) => [...fresh, ...prev]);
				setVisibleAncestorCount(nextTarget);
			}
		} catch {
			if (token === earlierReqRef.current) setEarlierLoadError(true);
		} finally {
			if (token === earlierReqRef.current) setLoadingEarlier(false);
		}
	}, [
		ancestors.length,
		bufferedEarlierCount,
		captureBeforeUpwardInsert,
		ctrl.appearNote,
		fullAncestors,
		loadingEarlier,
		mock,
		needsInitialSkippedFetch,
		noteCtx,
		oldestBuffered,
	]);

	const [loadedClips, setLoadedClips] = useState<Misskey.entities.Clip[]>(() => (propClips ? [...propClips] : []));
	const [clipsLoading, setClipsLoading] = useState(false);
	const [clipsError, setClipsError] = useState(false);

	useEffect(() => {
		if (propClips !== undefined) {
			setLoadedClips([...propClips]);
			setClipsLoading(false);
			setClipsError(false);
		}
	}, [propClips]);

	const fetchClipsForTab = useCallback(() => {
		if (mock || propClips !== undefined || isMissingRenoteTarget || isDeleted) return;
		setClipsLoading(true);
		setClipsError(false);
		void pakkiApi<Misskey.entities.Clip[]>('notes/clips', { noteId: ctrl.appearNote.id })
			.then((res) => setLoadedClips(Array.isArray(res) ? res : []))
			.catch(() => setClipsError(true))
			.finally(() => setClipsLoading(false));
	}, [ctrl.appearNote.id, isDeleted, isMissingRenoteTarget, mock, propClips]);

	useEffect(() => {
		if (
			tab === 'clips'
			&& propClips === undefined
			&& !propClipsLoading
			&& !mock
			&& !isMissingRenoteTarget
			&& !isDeleted
			&& contextState !== 'loading'
			&& contextState !== 'error'
			&& contextState !== 'forbidden'
		) {
			fetchClipsForTab();
		}
	}, [contextState, fetchClipsForTab, isDeleted, isMissingRenoteTarget, mock, propClips, propClipsLoading, tab]);

	const selectTab = useCallback((nextTab: PakkiNoteDetailedTab) => {
		setTab(nextTab);
		onTabChange?.(nextTab);
	}, [onTabChange]);

	const floatingRenoteTimeRef = useMemo(() => ({ current: null as HTMLButtonElement | null }), []);

	if (isDeleted) {
		return h('div', {
			className: cx(styles.deleted, className),
			'data-pakki-note-deleted': 'true',
		}, pakkiI18n.ts.deletedNote);
	}

	if (ctrl.muted !== false) {
		return h(PakkiNoteMutedView, {
			appearNote: ctrl.appearNote,
			muted: ctrl.muted,
			noteCtx: ctrl.noteCtx,
			className,
			onUnmute: () => ctrl.setMuted(false),
			onNavigatePath: ctrl.navigatePath,
		});
	}

	const hasParentThread = Boolean(ctrl.appearNote.replyId) && !ctrl.isRenote;

	const renderThreadStack = (floating: boolean) => h('div', {
		ref: floating ? undefined : ctrl.rootElRef,
		'data-pakki-reaction-origin': floating ? undefined : 'true',
		tabIndex: floating ? undefined : 0,
		className: styles.threadStack,
		'data-pakki-thread-stack': 'true',
		'data-pakki-drawer-live-root': floating ? 'true' : undefined,
		onKeyDown: floating ? undefined : ctrl.handleKeyDown,
	},
	!floating && showLoadEarlierButton && h('div', {
		className: styles.loadConversationWrap,
		'data-pakki-load-conversation': 'true',
	},
		h(PakkiButton, {
			primary: true,
			rounded: true,
			wait: loadingEarlier,
			dataTestId: 'pakki-load-conversation',
			onClick: () => { void handleLoadEarlier(); },
		}, earlierLoadError
			? pakkiI18n.ts._pakki.retryThreadLoad
			: (needsInitialSkippedFetch && ancestors.length <= 1
				? pakkiI18n.ts._pakki.expandThread
				: pakkiI18n.ts._pakki.loadMoreThread)),
	),
	ancestors.map((ancestor, idx) => {
		const isDirectParent = idx === ancestors.length - 1;
		return h(PakkiNoteSub, {
			key: ancestor.id,
			note: ancestor,
			className: isDirectParent ? styles.replyTo : styles.replyToMore,
			threadContinue: ctrl.isPakkiUi && (!isDirectParent || !ctrl.isRenote),
			hideReplyIcon: idx > 0,
			mock,
			dataPakkiThreadParent: isDirectParent ? 'true' : undefined,
		});
	}),
	ctrl.appearNote.replyId && ancestors.length === 0 && h(PakkiNoteSub, {
		note: null,
		className: styles.replyTo,
		mock,
	}),
	ctrl.isRenote && h(PakkiNoteRenoteHeader, {
		rawNote: ctrl.rawNote,
		isPakkiUi: ctrl.isPakkiUi,
		mock,
		noteCtx: ctrl.noteCtx,
		renoteTimeRef: floating ? floatingRenoteTimeRef : ctrl.renoteTimeRef,
		onNavigatePath: ctrl.navigatePath,
		onShowRenoteMenu: ctrl.handleShowRenoteMenu,
	}),
	isMissingRenoteTarget
		? h('div', { className: styles.deleted, 'data-pakki-note-deleted': 'true' }, pakkiI18n.ts.deletedNote)
		: h(PakkiNoteDetailArticle, { ctrl, mock, hasParentThread, isFloatingDrawerCard: floating }),
	);

	return h('div', {
		ref: detailRootRef,
		className: cx(styles.root, className),
		'data-pakki-note-detailed': ctrl.appearNote.id,
	},
	renderThreadStack(false),
	!isMissingRenoteTarget && h(PakkiNoteDetailTabs, {
		ctrl,
		tab,
		selectTab,
		mock,
		contextState,
		activeSeed,
		cachedPreviews,
		batchPreviewParentIds,
		cachedHasChildrenIds,
		failedBatchParentIds,
		previewBatchUnsupported,
		onRepliesLoaded: recordSingleReplyPreview,
		repliesPaginator,
		renotesPaginator,
		reactionsPaginator,
		reactionTabType,
		setReactionTabType,
		loadedClips,
		clipsLoading: clipsLoading || propClipsLoading,
		clipsError,
		fetchClipsForTab,
		retryingContext,
		onRetryContext,
	}),
	ctrl.drawerOpen && ctrl.drawerOriginEl && ctrl.drawerItems && h(PakkiNoteActionDrawer, {
		originEl: ctrl.drawerOriginEl,
		items: ctrl.drawerItems,
		anchorX: ctrl.drawerAnchorX,
		renderFloatingCard: () => renderThreadStack(true),
		onClose: ctrl.closeNoteDrawer,
		onNavigate: ctrl.navigatePath,
	}),
	);
}

type PakkiNoteControllerResult = ReturnType<typeof usePakkiNoteController>;

function PakkiNoteDetailArticle({ ctrl, mock, hasParentThread, isFloatingDrawerCard = false }: {
	ctrl: PakkiNoteControllerResult;
	mock: boolean;
	hasParentThread: boolean;
	isFloatingDrawerCard?: boolean;
}) {
	const floatingFooterRefs = useMemo(() => ({
		renote: { current: null as HTMLButtonElement | null },
		react: { current: null as HTMLButtonElement | null },
		picker: { current: null as HTMLButtonElement | null },
		like: { current: null as HTMLButtonElement | null },
		clip: { current: null as HTMLButtonElement | null },
		menu: { current: null as HTMLButtonElement | null },
	}), []);
	const userPath = getPakkiUserPagePath(ctrl.appearNote.user);
	const noteUrl = notePage(ctrl.appearNote);
	const visibility = ctrl.appearNote.visibility;
	return h('article', {
		ref: isFloatingDrawerCard ? undefined : ctrl.articleElRef,
		'data-pakki-note-article': isFloatingDrawerCard ? undefined : ctrl.appearNote.id,
		'data-scroll-anchor': isFloatingDrawerCard ? undefined : ctrl.appearNote.id,
		className: cx(styles.note, ctrl.isPakkiUi && hasParentThread && styles.noteWithParentThread),
		onContextMenu: isFloatingDrawerCard ? undefined : ctrl.handleContextMenu,
	},
	h('header', { className: styles.noteHeader },
		h(PakkiAvatar, {
			className: styles.noteHeaderAvatar, user: ctrl.appearNote.user, indicator: true, link: !mock, preview: !mock,
			onNavigate: (p) => ctrl.navigatePath(p), onPreviewEnter: ctrl.noteCtx?.onUserPreviewEnter, onPreviewLeave: ctrl.noteCtx?.onUserPreviewLeave,
		}),
		h('div', { className: styles.noteHeaderBody, 'data-pakki-note-byline': '' },
			h('div', { className: styles.noteHeaderAuthor },
				mock
					? h('span', { className: styles.noteHeaderName }, h(PakkiUserName, { user: ctrl.appearNote.user }))
					: h('a', {
						className: styles.noteHeaderName, href: userPath,
						'data-pakki-profile-part': 'name',
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => ctrl.navigatePath(userPath, ev),
						onMouseEnter: ctrl.noteCtx?.onUserPreviewEnter
							? (ev: ReactMouseEvent<HTMLAnchorElement>) => ctrl.noteCtx?.onUserPreviewEnter?.(ctrl.appearNote.user.id, ev.currentTarget)
							: undefined,
						onMouseLeave: ctrl.noteCtx?.onUserPreviewLeave ? () => ctrl.noteCtx?.onUserPreviewLeave?.() : undefined,
					}, h(PakkiUserName, { user: ctrl.appearNote.user })),
				ctrl.appearNote.user.isBot && h('span', { className: styles.isBot }, 'bot'),
			),
			h('div', { className: styles.noteHeaderInfo },
				h(PakkiNoteTimestamp, {
					key: ctrl.appearNote.id,
					href: noteUrl,
					time: ctrl.appearNote.createdAt,
					mock,
					showOnHover: ctrl.noteCtx?.showDetailTimeWhenHover,
					onNavigate: (ev) => ctrl.navigatePath(noteUrl, ev),
				}),
				visibility !== 'public' && h('span', { style: { marginLeft: '0.5em' }, title: pakkiI18n.ts._visibility[visibility] }, renderVisibilityIcon(visibility)),
				ctrl.appearNote.localOnly && h('span', { style: { marginLeft: '0.5em' }, title: pakkiI18n.ts._visibility.disableFederation }, h('i', { className: 'ti ti-rocket-off' })),
			),
			h('div', { className: styles.noteHeaderUsernameAndBadgeRoles },
				h('div', { className: styles.noteHeaderUsername }, h(PakkiAcct, { user: ctrl.appearNote.user, interactiveHost: !mock })),
				ctrl.appearNote.user.badgeRoles && ctrl.appearNote.user.badgeRoles.length > 0 && h('div', { className: styles.noteHeaderBadgeRoles },
					ctrl.appearNote.user.badgeRoles.map((role, index) => h('img', {
						key: `${role.name}-${index}`, className: styles.noteHeaderBadgeRole,
						src: role.iconUrl ?? undefined, alt: role.name, title: role.name,
					})),
				),
			),
		),
	),
	h('div', { className: styles.noteContent, 'data-pakki-note-body': '' },
		ctrl.appearNote.cw != null && h('p', { className: styles.cw },
			ctrl.appearNote.cw !== '' && h(PakkiMfm, {
				text: ctrl.appearNote.cw, author: ctrl.appearNote.user, nyaize: 'respect',
				emojiUrls: ctrl.appearNote.emojis, enableEmojiMenu: true, getEmojiReactionAction: ctrl.getEmojiReactionAction, className: '_textAutoSpacing',
			}),
			h(PakkiCwButton, {
				modelValue: ctrl.showContent, onUpdateModelValue: ctrl.setShowContent,
				text: ctrl.appearNote.text, renote: ctrl.appearNote.renote, files: ctrl.appearNote.files, poll: ctrl.appearNote.poll,
			}),
		),
		renderPakkiCwBody(ctrl.appearNote.cw, ctrl.showContent, () => h('div', null,
			ctrl.appearNote.isHidden && h('span', { style: { opacity: 0.5 } }, `(${pakkiI18n.ts.private})`),
			ctrl.appearNote.replyId && !(ctrl.isPakkiUi && !ctrl.isRenote) && h('a', {
				className: styles.noteReplyTarget, href: `/notes/${ctrl.appearNote.replyId}`,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => ctrl.navigatePath(`/notes/${ctrl.appearNote.replyId}`, ev),
			}, h('i', { className: 'ti ti-arrow-back-up' })),
			ctrl.appearNote.text && h(PakkiMfm, {
				parsedNodes: ctrl.parsedMfm, text: ctrl.appearNote.text, author: ctrl.appearNote.user, nyaize: 'respect',
				emojiUrls: ctrl.appearNote.emojis, enableEmojiMenu: true, getEmojiReactionAction: ctrl.getEmojiReactionAction, className: '_selectable _textAutoSpacing',
			}),
			ctrl.appearNote.renote != null && h('a', { className: styles.rn }, 'RN:'),
			ctrl.enableTranslateButton && ctrl.canTranslate && ctrl.appearNote.text && h('div', { style: { paddingTop: '5px', color: 'var(--MI_THEME-accent)' } },
				!(ctrl.translating || ctrl.translation)
					? h('button', {
						type: 'button', className: '_button',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => { ev.stopPropagation(); void ctrl.handleTranslate(); },
					}, h('i', { className: 'ti ti-language-hiragana' }), pakkiI18n.ts.translate)
					: h('button', {
						type: 'button', className: '_button',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => { ev.stopPropagation(); ctrl.setTranslation(null); },
					}, pakkiI18n.ts.close),
			),
			(ctrl.translating || ctrl.translation) && h('div', { className: styles.translation },
				ctrl.translating
					? h(PakkiLoading, { mini: true })
					: ctrl.translation && h('div', null,
						h('b', null, `${pakkiI18n.tsx.translatedFrom({ x: ctrl.translation.sourceLang })}: `),
						h(PakkiMfm, { text: ctrl.translation.text, author: ctrl.appearNote.user, nyaize: 'respect', emojiUrls: ctrl.appearNote.emojis, className: '_selectable _textAutoSpacing' }),
					),
			),
			ctrl.appearNote.files && ctrl.appearNote.files.length > 0 && h('div', { style: { marginTop: '8px' } },
				h(PakkiMediaList, { mediaList: ctrl.appearNote.files, user: ctrl.appearNote.user, openGalleryRef: isFloatingDrawerCard ? undefined : ctrl.openGalleryRef }),
			),
			ctrl.appearNote.poll && h('div', { className: styles.poll },
				h(PakkiPoll, {
					noteId: ctrl.appearNote.id, multiple: ctrl.appearNote.poll.multiple, expiresAt: ctrl.appearNote.poll.expiresAt,
					choices: ctrl.appearNote.poll.choices, author: ctrl.appearNote.user, emojiUrls: ctrl.appearNote.emojis,
					mock,
					onVote: mock && !ctrl.noteCtx?.onVotePoll ? (() => {}) : undefined,
				}),
			),
			ctrl.isEnabledUrlPreview && ctrl.urls.length > 0 && h('div', null,
				ctrl.urls.map((url) => h('div', { key: url, style: { marginTop: '6px' } }, h(PakkiUrlPreview, { url, compact: true, detail: true }))),
			),
			ctrl.appearNote.renoteId && !ctrl.appearNote.isHidden && h('div', { className: styles.quote },
				h(PakkiNoteSimple, { note: ctrl.appearNote.renote ?? null, mock, className: styles.quoteNote }),
			),
		)),
		ctrl.appearNote.channel && h('a', {
			className: styles.channel,
			style: { ['--pakki-channel-color' as string]: ctrl.appearNote.channel.color },
			href: `/channels/${ctrl.appearNote.channel.id}`,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => ctrl.navigatePath(`/channels/${ctrl.appearNote.channel!.id}`, ev),
		}, h('i', { className: 'ti ti-device-tv', 'aria-hidden': true }), ' ', ctrl.appearNote.channel.name),
	),
	h('footer', { className: styles.noteFooter },
		h('div', { className: styles.noteFooterInfo },
			ctrl.appearNote.updatedAt && (
				mock
					? h('span', {
						style: { marginRight: '0.5em' },
						title: `${pakkiI18n.ts.edited} (${formatPakkiDateTime(ctrl.appearNote.updatedAt)})`,
					}, h('i', { className: 'ti ti-pencil' }))
					: h('button', {
						type: 'button',
						className: '_button',
						style: { marginRight: '0.5em', color: 'inherit' },
						title: `${pakkiI18n.ts.edited} (${formatPakkiDateTime(ctrl.appearNote.updatedAt)})`,
						'aria-label': `${pakkiI18n.ts.edited} (${formatPakkiDateTime(ctrl.appearNote.updatedAt)})`,
						'data-testid': 'pakki-note-detail-edited-indicator',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							ev.stopPropagation();
							void import('../../overlays/PakkiNoteEditHistoryDialog.js').then((m) => m.pakkiOpenNoteEditHistoryDialog(ctrl.appearNote));
						},
					}, h('i', { className: 'ti ti-pencil' }))
			),
			renderVisibilityIcon(visibility, true),
			h('span', { style: { marginLeft: '0.3em' } }, pakkiI18n.ts._visibility[visibility]),
		),
		ctrl.appearNote.reactionAcceptance !== 'likeOnly' && !ctrl.disableReactionsViewer && h(PakkiReactionsViewer, {
			className: styles.reactionsViewer, noteId: ctrl.appearNote.id, reactions: ctrl.reactions,
			reactionEmojis: ctrl.reactionEmojis, myReaction: ctrl.myReaction, mock, onReactionToggled: ctrl.handleViewerReactionToggled,
		}),
		h(PakkiNoteFooter, {
			appearNote: ctrl.appearNote, isPakkiUi: ctrl.isPakkiUi, mock, disableReactionsViewer: ctrl.disableReactionsViewer,
			canRenote: ctrl.canRenote, canPakkiRenote: ctrl.canPakkiRenote, isRenoted: ctrl.pakkiRenote.isRenoted, renoteBusy: ctrl.pakkiRenote.busy,
			myReaction: ctrl.myReaction, reactionEmojis: ctrl.reactionEmojis, repliesCount: ctrl.repliesCount, renoteCount: ctrl.renoteCount, reactionCount: ctrl.reactionCount,
			showReactionsCount: Boolean(ctrl.noteCtx?.showReactionsCount),
			enableFallbackReactButton: Boolean(ctrl.noteCtx?.enableFallbackReactButton),
			showClipButtonInNoteFooter: Boolean(ctrl.noteCtx?.showClipButtonInNoteFooter),
			renoteButtonRef: isFloatingDrawerCard ? floatingFooterRefs.renote : ctrl.renoteButtonRef,
			reactButtonRef: isFloatingDrawerCard ? floatingFooterRefs.react : ctrl.reactButtonRef,
			reactionPickerButtonRef: isFloatingDrawerCard ? floatingFooterRefs.picker : ctrl.reactionPickerButtonRef,
			likeButtonRef: isFloatingDrawerCard ? floatingFooterRefs.like : ctrl.likeButtonRef,
			clipButtonRef: isFloatingDrawerCard ? floatingFooterRefs.clip : ctrl.clipButtonRef,
			menuButtonRef: isFloatingDrawerCard ? floatingFooterRefs.menu : ctrl.menuButtonRef,
			onReply: isFloatingDrawerCard ? () => { ctrl.closeNoteDrawer(); ctrl.handleReply(); } : ctrl.handleReply,
			onTogglePakkiRenote: () => { void ctrl.pakkiRenote.toggle(); },
			onOpenFallbackRenoteMenu: ctrl.handleShowMenu,
			onQuote: isFloatingDrawerCard ? () => { ctrl.closeNoteDrawer(); ctrl.handleQuote(); } : ctrl.handleQuote,
			onLike: () => { void ctrl.submitReaction(ctrl.noteCtx?.defaultLike ?? PAKKI_DEFAULT_REACTION); },
			onToggleReact: ctrl.handleToggleReact, onOpenReactionPicker: ctrl.handleOpenReactionPickerFromFooter,
			reactBtnHandlers: ctrl.reactBtnHandlers, onClip: ctrl.handleClip, onShowMenu: ctrl.handleShowMenu,
		}),
	),
	);
}

function PakkiNoteDetailTabs({
	ctrl, tab, selectTab, mock, contextState, activeSeed, cachedPreviews, batchPreviewParentIds, cachedHasChildrenIds, failedBatchParentIds, previewBatchUnsupported, onRepliesLoaded,
	repliesPaginator, renotesPaginator, reactionsPaginator,
	reactionTabType, setReactionTabType, loadedClips, clipsLoading, clipsError, fetchClipsForTab, retryingContext, onRetryContext,
}: {
	ctrl: PakkiNoteControllerResult;
	tab: PakkiNoteDetailedTab;
	selectTab: (tab: PakkiNoteDetailedTab) => void;
	mock: boolean;
	contextState?: PakkiNoteDetailContextState;
	activeSeed: PakkiNoteDetailContextSeed | null;
	cachedPreviews: Record<string, Misskey.entities.Note[]>;
	batchPreviewParentIds: ReadonlySet<string>;
	cachedHasChildrenIds: ReadonlySet<string>;
	failedBatchParentIds: ReadonlySet<string>;
	previewBatchUnsupported: boolean;
	onRepliesLoaded: (noteId: string, replies: Misskey.entities.Note[]) => void;
	repliesPaginator: PakkiPaginatorHandle<Misskey.entities.Note>;
	renotesPaginator: PakkiPaginatorHandle<Misskey.entities.Note>;
	reactionsPaginator: PakkiPaginatorHandle<Misskey.entities.NoteReaction>;
	reactionTabType: string | null;
	setReactionTabType: (type: string | null) => void;
	loadedClips: readonly Misskey.entities.Clip[];
	clipsLoading: boolean;
	clipsError: boolean;
	fetchClipsForTab: () => void;
	retryingContext?: boolean;
	onRetryContext?: () => void;
}) {
	const reactionEntries = Object.entries(ctrl.reactions).filter(([, count]) => count > 0);
	const tabSpecs: ReadonlyArray<{ key: PakkiNoteDetailedTab; icon: string; label: string }> = [
		{ key: 'replies', icon: 'ti ti-arrow-back-up', label: pakkiI18n.ts.replies },
		{ key: 'renotes', icon: 'ti ti-repeat', label: pakkiI18n.ts.renotes },
		{ key: 'reactions', icon: 'ti ti-icons', label: pakkiI18n.ts.reactions },
		{ key: 'clips', icon: 'ti ti-paperclip', label: pakkiI18n.ts.clips },
	];
	return h(Fragment, null,
		h('div', { className: styles.tabs, role: 'tablist', 'data-pakki-note-tabs': 'true' },
			tabSpecs.map((spec) => h('button', {
				key: spec.key, type: 'button', role: 'tab', 'aria-selected': tab === spec.key, 'data-pakki-note-tab': spec.key,
				className: cx('_button', styles.tab, tab === spec.key && styles.tabActive), onClick: () => selectTab(spec.key),
			}, h('i', { className: spec.icon }), ' ', spec.label)),
		),
		h('div', null,
			tab === 'replies' && h('div', { 'data-pakki-note-tab-panel': 'replies' },
				contextState === 'error' && activeSeed == null && repliesPaginator.items.length === 0
					? h(PakkiResult, { type: 'error' },
						h(PakkiButton, {
							primary: true,
							rounded: true,
							inline: true,
							wait: retryingContext,
							onClick: () => {
								if (onRetryContext) onRetryContext();
								else void repliesPaginator.init();
							},
						}, pakkiI18n.ts.retry),
					)
					: renderPaginatedTabContent(repliesPaginator, pakkiI18n.ts.noNotes, (items) => items.map((replyNote) => {
						const hasSeededPreview = activeSeed != null && Object.hasOwn(activeSeed.childrenPreviews, replyNote.id);
						const hasCachedPreview = Object.hasOwn(cachedPreviews, replyNote.id);
						const hasBatchPreview = batchPreviewParentIds.has(replyNote.id);
						const resolvedInitialReplies = mock
							? []
							: hasSeededPreview
								? activeSeed.childrenPreviews[replyNote.id]
								: hasCachedPreview
									? cachedPreviews[replyNote.id]
									: undefined;
						const resolvedHasChildrenIds = hasSeededPreview
							? activeSeed.hasChildrenNoteIds
							: hasBatchPreview
								? cachedHasChildrenIds
								: undefined;
						const shouldHoldForBatch = !mock
							&& !hasSeededPreview
							&& !hasCachedPreview
							&& ctrl.noteCtx?.fetchNoteChildren == null
							&& !previewBatchUnsupported
							&& !failedBatchParentIds.has(replyNote.id);
						return h(PakkiNoteSub, {
							key: replyNote.id,
							note: replyNote,
							className: styles.reply,
							detail: !mock,
							initialReplies: resolvedInitialReplies,
							hasChildrenNoteIds: resolvedHasChildrenIds,
							holdAutoReplies: !mock && ((contextState === 'loading' && !hasSeededPreview && !hasCachedPreview) || shouldHoldForBatch),
							onRepliesLoaded: mock ? undefined : onRepliesLoaded,
							mock,
						});
					})),
			),
			tab === 'renotes' && h('div', { className: styles.tabRenotes, 'data-pakki-note-tab-panel': 'renotes' },
				renderPaginatedTabContent(renotesPaginator, undefined, (items) => h('div', { className: styles.userGrid },
					items.map((item) => h(PakkiUserCardMini, { key: item.id, user: item.user, link: !mock, onNavigate: (p) => ctrl.navigatePath(p) })),
				)),
			),
			tab === 'reactions' && h('div', { className: styles.tabReactions, 'data-pakki-note-tab-panel': 'reactions' },
				h(Fragment, null,
					h('div', { className: styles.reactionTabs },
						h('button', {
							type: 'button',
							className: cx('_button', styles.reactionTab, reactionTabType == null && styles.reactionTabActive),
							'data-pakki-reaction-filter': 'all',
							onClick: () => setReactionTabType(null),
						}, pakkiI18n.ts.all),
						reactionEntries.map(([reaction, count]) => h('button', {
							key: reaction, type: 'button', 'data-pakki-reaction-filter': reaction,
							className: cx('_button', styles.reactionTab, reactionTabType === reaction && styles.reactionTabActive),
							onClick: () => setReactionTabType(reaction),
						},
						h(PakkiReactionIcon, { reaction, emojiUrl: ctrl.reactionEmojis[getEmojiNameFromReaction(reaction)] ?? ctrl.reactionEmojis[reaction] }),
						h('span', null, String(count)),
						)),
					),
					renderPaginatedTabContent(reactionsPaginator, undefined, (items) => h('div', { className: styles.userGrid },
						items.map((item) => h(PakkiUserCardMini, {
							key: item.id, user: item.user, link: !mock, onNavigate: (p) => ctrl.navigatePath(p),
							sub: h('span', { className: styles.reactionSub },
								h(PakkiReactionIcon, { reaction: item.type, emojiUrl: ctrl.reactionEmojis[getEmojiNameFromReaction(item.type)] ?? ctrl.reactionEmojis[item.type] }),
								h('span', { className: '_monospace' }, `@${acct(item.user)}`),
							),
						})),
					)),
				),
			),
			tab === 'clips' && h('div', { className: styles.tabClips, 'data-pakki-note-tab-panel': 'clips' },
				clipsLoading
					? h(PakkiLoading)
					: (clipsError || (contextState === 'error' && loadedClips.length === 0))
						? h(PakkiResult, { type: 'error' }, h(PakkiButton, {
							primary: true,
							rounded: true,
							inline: true,
							wait: contextState === 'error' ? retryingContext : false,
							onClick: () => {
								if (contextState === 'error' && onRetryContext) onRetryContext();
								else fetchClipsForTab();
							},
						}, pakkiI18n.ts.retry))
						: loadedClips.length === 0
							? h(PakkiResult, { type: 'empty' })
							: h('div', { className: '_gaps' }, loadedClips.map((clip) => h(PakkiNoteClipPreview, {
								key: clip.id, clip, onNavigate: (p) => ctrl.navigatePath(p),
							}))),
			),
		),
	);
}
