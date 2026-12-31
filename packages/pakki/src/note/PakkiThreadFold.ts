/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { subscribePakkiNoteDeleted } from '../core/entity-store.js';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { PakkiNoteSub } from './PakkiNoteSub.js';
import { usePakkiNoteContext } from './note-context.js';
import {
	PAKKI_CONVERSATION_STEP_LIMIT,
	fetchPakkiThreadConversation,
	getPakkiThreadConversation,
	isPakkiConversationParentExhausted,
	markPakkiConversationParentExhausted,
	prependPakkiThreadConversationAncestors,
	usePakkiUpwardScrollAnchor,
} from './pakki-note-actions.js';
import {
	PAKKI_THREAD_FOLD_EXPAND_MS,
	PAKKI_THREAD_MORPH_MAX_AVATARS,
	PAKKI_THREAD_MORPH_SLOTS,
	evaluatePakkiThreadFoldRowOffset,
	evaluatePakkiThreadFoldTimeline,
	measurePakkiFoldPlan,
	resolvePakkiMorphAvatarUrl,
	writePakkiMorphSlotsToDom,
} from './pakki-thread-morph.js';
import { usePakkiThreadReveal } from './use-pakki-thread-reveal.js';
import actionStyles from './pakki-thread-action.module.scss';
import styles from './pakki-thread-fold.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

const MiddleNote = memo(PakkiNoteSub);

function sliceFoldDisplayNotes(params: {
	hasInlineNotes: boolean;
	inlineNotes?: readonly Misskey.entities.Note[];
	loadedConversation: Misskey.entities.Note[] | null;
	upperBoundId?: string | null;
	lowerBoundId: string;
	excludeIds?: readonly string[];
}): Misskey.entities.Note[] {
	const exclude = new Set(params.excludeIds ?? []);
	exclude.add(params.lowerBoundId);

	if (params.hasInlineNotes) {
		return (params.inlineNotes ?? []).filter((n) => !exclude.has(n.id));
	}

	const raw = params.loadedConversation;
	if (!raw || raw.length === 0) return [];

	let startIdx = 0;
	if (params.upperBoundId) {
		const upperIdx = raw.findIndex((n) => n.id === params.upperBoundId);
		if (upperIdx >= 0) {
			startIdx = upperIdx + 1;
			exclude.add(params.upperBoundId);
		}
	}

	let endIdx = raw.length;
	const lowerIdx = raw.findIndex((n) => n.id === params.lowerBoundId);
	if (lowerIdx >= 0) {
		endIdx = lowerIdx;
	}

	return raw.slice(startIdx, endIdx).filter((n) => !exclude.has(n.id));
}

export type PakkiThreadFoldProps = {
	fetchNoteId?: string | null;
	upperBoundId?: string | null;
	lowerBoundId: string;
	inlineNotes?: readonly Misskey.entities.Note[];
	excludeIds?: readonly string[];
	mock?: boolean;
	onLineProgress?: (payload: { connected: boolean; scale: number }) => void;
};

export function PakkiThreadFold({
	fetchNoteId,
	upperBoundId,
	lowerBoundId,
	inlineNotes,
	excludeIds,
	mock = false,
	onLineProgress,
}: PakkiThreadFoldProps) {
	const noteCtx = usePakkiNoteContext();

	const stageWrapRef = useRef<HTMLDivElement | null>(null);
	const spineRef = useRef<HTMLDivElement | null>(null);
	const dotsRef = useRef<HTMLDivElement | null>(null);
	const morphLayerRef = useRef<HTMLDivElement | null>(null);

	const morphAvRefs = useRef<Array<HTMLDivElement | null>>([null, null, null]);
	const morphDotRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null]);
	const morphImgRefs = useRef<Array<HTMLImageElement | null>>([null, null, null]);
	const morphLnRefs = useRef<Array<HTMLDivElement | null>>([null, null, null]);
	const rowWrapRefs = useRef<Array<HTMLDivElement | null>>([]);

	const hasInlineNotes = (inlineNotes?.length ?? 0) > 0;
	const inlineKey = (inlineNotes ?? []).map((n) => n.id).join(',');
	const foldIdentityKey = `${fetchNoteId ?? ''}|${upperBoundId ?? ''}|${lowerBoundId}|${inlineKey}`;

	const [loadedConversation, setLoadedConversation] = useState<Misskey.entities.Note[] | null>(() => (
		fetchNoteId ? getPakkiThreadConversation(fetchNoteId) : null
	));

	const [loading, setLoading] = useState(false);
	const [failed, setFailed] = useState(false);
	const [visibleLimit, setVisibleLimit] = useState(PAKKI_CONVERSATION_STEP_LIMIT);
	const [loadingMore, setLoadingMore] = useState(false);
	const [failedMore, setFailedMore] = useState(false);
	const [exhaustedEpoch, setExhaustedEpoch] = useState(0);
	const request = useRef(0);
	const moreRequest = useRef(0);

	useLayoutEffect(() => {
		setLoading(false);
		setFailed(false);
		setVisibleLimit(PAKKI_CONVERSATION_STEP_LIMIT);
		setLoadingMore(false);
		setFailedMore(false);
		setLoadedConversation(fetchNoteId ? getPakkiThreadConversation(fetchNoteId) : null);
		return () => {
			request.current++;
			moreRequest.current++;
		};
	}, [fetchNoteId, foldIdentityKey]);

	useLayoutEffect(() => noteCtx?.subscribeRouteChange?.(() => {
		request.current++;
		moreRequest.current++;
		setLoading(false);
		setLoadingMore(false);
	}), [noteCtx?.subscribeRouteChange]);

	useLayoutEffect(() => {
		if (!fetchNoteId) return undefined;
		return subscribePakkiNoteDeleted((deletedId) => {
			setLoadedConversation((prev) => {
				if (!prev || !prev.some((n) => n.id === deletedId)) return prev;
				return prev.filter((n) => n.id !== deletedId);
			});
		});
	}, [fetchNoteId]);

	const allFoldNotes = useMemo<Misskey.entities.Note[]>(() => sliceFoldDisplayNotes({
		hasInlineNotes,
		inlineNotes,
		loadedConversation,
		upperBoundId,
		lowerBoundId,
		excludeIds,
	}), [excludeIds, hasInlineNotes, inlineNotes, loadedConversation, lowerBoundId, upperBoundId]);

	const displayNotes = useMemo<Misskey.entities.Note[]>(() => (
		allFoldNotes.slice(-visibleLimit)
	), [allFoldNotes, visibleLimit]);

	const bufferedEarlierCount = Math.max(0, allFoldNotes.length - displayNotes.length);
	const oldestFoldNote = allFoldNotes[0] ?? null;
	const canFetchRemoteEarlier = useMemo(() => (
		!mock
		&& !hasInlineNotes
		&& Boolean(fetchNoteId)
		&& oldestFoldNote != null
		&& oldestFoldNote.replyId != null
		&& (upperBoundId == null || oldestFoldNote.replyId !== upperBoundId)
		&& !isPakkiConversationParentExhausted(oldestFoldNote.id)
	), [exhaustedEpoch, fetchNoteId, hasInlineNotes, mock, oldestFoldNote, upperBoundId]);
	const hasMoreAbove = bufferedEarlierCount > 0 || canFetchRemoteEarlier;
	const hasMoreAboveRef = useRef(hasMoreAbove);
	hasMoreAboveRef.current = hasMoreAbove;
	const foldExhaustedEmpty = !hasInlineNotes && loadedConversation != null && allFoldNotes.length === 0 && !canFetchRemoteEarlier;

	const captureBeforeUpwardInsert = usePakkiUpwardScrollAnchor(
		() => stageWrapRef.current,
		`${displayNotes.length}:${displayNotes[0]?.id ?? ''}`,
	);

	const morphAvatarUrls = useMemo<Array<string | null>>(() => (
		PAKKI_THREAD_MORPH_SLOTS.map((idx) => {
			const note = displayNotes[idx];
			return note ? resolvePakkiMorphAvatarUrl(note, noteCtx) : null;
		})
	), [displayNotes, noteCtx]);

	const { expanded, animating, mounted: notesMounted, rowRef, wrapRef, innerRef, pressProps, rememberPosition, toggle } = usePakkiThreadReveal(
		foldIdentityKey,
		() => displayNotes,
		(innerEl) => {
			const plan = measurePakkiFoldPlan({
				stageEl: stageWrapRef.current,
				foldRowEl: rowRef.current,
				spineEl: spineRef.current,
				dotsEl: dotsRef.current,
				innerEl,
				displayNotes,
				noteCtx,
			});
			if (!plan) return null;
			const rows = rowWrapRefs.current.slice(0, displayNotes.length);
			let previousScale = -1;
			return {
				expandMs: PAKKI_THREAD_FOLD_EXPAND_MS,
				frame(timelineT, height) {
					plan.totalHeight = height;
					const state = evaluatePakkiThreadFoldTimeline(timelineT, plan);
					if (spineRef.current) {
						spineRef.current.style.transform = `scaleY(${state.foldSpineScale.toFixed(4)})`;
						spineRef.current.style.opacity = state.foldSpineOpacity.toFixed(3);
					}
					const effectiveRootScale = hasMoreAboveRef.current ? 0 : state.rootLineScale;
					if (effectiveRootScale !== previousScale) {
						previousScale = effectiveRootScale;
						onLineProgress?.({
							connected: effectiveRootScale > 0.001,
							scale: effectiveRootScale,
						});
					}

					for (let idx = 0; idx < rows.length; idx++) {
						const row = rows[idx];
						if (!row) continue;
						const rowState = evaluatePakkiThreadFoldRowOffset(state.breakT, idx);
						row.style.opacity = rowState.opacity.toFixed(3);
						row.style.transform = `translate3d(0, ${rowState.translateY.toFixed(2)}px, 0)`;
					}

					writePakkiMorphSlotsToDom({
						morphLayerEl: morphLayerRef.current,
						morphAvEls: morphAvRefs.current,
						morphDotEls: morphDotRefs.current,
						morphImgEls: morphImgRefs.current,
						morphLnEls: morphLnRefs.current,
						plan,
						curP: state.breakT,
						curH: state.curH,
						precomputedItems: state.items,
					});
					return height ? state.curH / height : 0;
				},
				clear() {
					for (const row of rows) {
						if (!row) continue;
						row.style.opacity = '';
						row.style.transform = '';
					}
					if (morphLayerRef.current) morphLayerRef.current.style.display = '';
					if (spineRef.current) {
						spineRef.current.style.transform = '';
						spineRef.current.style.opacity = '';
					}
				},
			};
		},
		open => {
			const connected = open && !hasMoreAboveRef.current;
			onLineProgress?.({ connected, scale: connected ? 1 : 0 });
		},
	);

	useLayoutEffect(() => {
		if (foldExhaustedEmpty) {
			onLineProgress?.({ connected: false, scale: 0 });
			return;
		}
		if (expanded && !animating) {
			const connected = !hasMoreAbove && displayNotes.length > 0;
			onLineProgress?.({ connected, scale: connected ? 1 : 0 });
		}
	}, [animating, displayNotes.length, expanded, foldExhaustedEmpty, hasMoreAbove, onLineProgress]);

	const handleToggle = async () => {
		if (loading) {
			request.current++;
			setLoading(false);
			return;
		}
		if (!expanded && !hasInlineNotes && fetchNoteId && !loadedConversation && !mock) {
			rememberPosition();
			const token = ++request.current;
			setLoading(true);
			setFailed(false);
			try {
				const notes = await fetchPakkiThreadConversation(fetchNoteId, noteCtx?.fetchThreadConversation);
				if (token !== request.current) return;
				setLoadedConversation(notes);
				const nextFoldNotes = sliceFoldDisplayNotes({
					hasInlineNotes,
					inlineNotes,
					loadedConversation: notes,
					upperBoundId,
					lowerBoundId,
					excludeIds,
				});
				if (nextFoldNotes.length === 0) {
					setExhaustedEpoch((n) => n + 1);
					return;
				}
			} catch {
				if (token === request.current) setFailed(true);
				return;
			} finally {
				if (token === request.current) setLoading(false);
			}
		}
		toggle();
	};

	const handleLoadMoreAbove = async () => {
		if (loadingMore) {
			moreRequest.current++;
			setLoadingMore(false);
			return;
		}
		const nextTarget = displayNotes.length + PAKKI_CONVERSATION_STEP_LIMIT;
		if (allFoldNotes.length >= nextTarget || !canFetchRemoteEarlier || !oldestFoldNote) {
			setFailedMore(false);
			captureBeforeUpwardInsert();
			setVisibleLimit(Math.min(allFoldNotes.length, nextTarget));
			return;
		}
		const token = ++moreRequest.current;
		setLoadingMore(true);
		setFailedMore(false);
		try {
			const older = await fetchPakkiThreadConversation(oldestFoldNote.id, noteCtx?.fetchThreadConversation);
			if (token !== moreRequest.current) return;
			const existingIds = new Set((loadedConversation ?? []).map((n) => n.id));
			if (fetchNoteId) existingIds.add(fetchNoteId);
			const fresh = older.filter((n) => !existingIds.has(n.id));
			if (fresh.length === 0) {
				markPakkiConversationParentExhausted(oldestFoldNote.id);
				if (bufferedEarlierCount > 0) {
					captureBeforeUpwardInsert();
					setVisibleLimit(allFoldNotes.length);
				}
				setExhaustedEpoch((n) => n + 1);
				return;
			}
			const merged = fetchNoteId
				? prependPakkiThreadConversationAncestors(fetchNoteId, older)
				: [...fresh, ...(loadedConversation ?? [])];
			captureBeforeUpwardInsert();
			setLoadedConversation(merged);
			setVisibleLimit(nextTarget);
		} catch {
			if (token === moreRequest.current) setFailedMore(true);
		} finally {
			if (token === moreRequest.current) setLoadingMore(false);
		}
	};

	if (foldExhaustedEmpty) {
		return null;
	}

	const replyCount = Math.max(0, Math.floor(expanded ? displayNotes.length : allFoldNotes.length));
	const toggleLabel = loading ? pakkiI18n.ts._pakki.cancelThreadLoad
		: failed ? pakkiI18n.ts._pakki.retryThreadLoad
		: replyCount > 0 ? (
			expanded
				? (replyCount === 1 ? pakkiI18n.ts._pakki.collapseCollapsedNotesOne : pakkiI18n.tsx._pakki.collapseCollapsedNotes({ n: replyCount }))
				: (replyCount === 1 ? pakkiI18n.ts._pakki.expandCollapsedNotesOne : pakkiI18n.tsx._pakki.expandCollapsedNotes({ n: replyCount }))
		)
		: expanded ? pakkiI18n.ts._pakki.collapseThread : pakkiI18n.ts._pakki.expandThread;

	const loadMoreLabel = loadingMore ? pakkiI18n.ts._pakki.cancelThreadLoad
		: failedMore ? pakkiI18n.ts._pakki.retryThreadLoad
		: pakkiI18n.ts._pakki.loadMoreThread;

	const showIdleDots = !expanded && !animating;

	return h('div', {
		ref: stageWrapRef,
		className: styles.stageWrap,
		'data-pakki-thread-fold-stage': 'true',
		'data-pakki-morph-active': animating || undefined,
	},
	h('div', {
		ref: rowRef,
		className: styles.foldRow,
		'data-pakki-thread-fold': 'true',
		'data-pakki-thread-loading': loading || undefined,
	},
	h('div', {
		ref: dotsRef,
		className: cx(styles.threadDots, !showIdleDots && styles.threadDotsHidden),
		'data-pakki-thread-dots': 'true',
		'aria-hidden': true,
	},
	h('span', null),
	h('span', null),
	h('span', null),
	),
	h('div', {
		ref: spineRef,
		className: cx(styles.threadFoldSpine, expanded && !animating && styles.threadFoldSpineSettled),
		'data-pakki-thread-fold-spine': 'true',
		'aria-hidden': true,
	}),
	h('button', {
		type: 'button',
		...pressProps,
		className: actionStyles.action,
		'data-pakki-thread-toggle': 'true',
		'aria-expanded': expanded,
		'aria-busy': loading,
		onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
			ev.stopPropagation();
			void handleToggle();
		},
	},
	h('i', { className: cx('ti ti-chevrons-down', actionStyles.chevron), 'aria-hidden': true }),
	h('span', null, toggleLabel),
	),
	),
	h('div', {
		ref: morphLayerRef,
		className: styles.morphLayer,
		'data-pakki-thread-morph': 'true',
		'aria-hidden': true,
	},
	PAKKI_THREAD_MORPH_SLOTS.map((slotIdx) => h('div', {
		key: `av-${slotIdx}`,
		ref: (el: HTMLDivElement | null) => { morphAvRefs.current[slotIdx] = el; },
		'data-pakki-thread-morph-avatar': 'true',
		className: styles.morphAvatarItem,
	},
	h('span', {
		ref: (el: HTMLSpanElement | null) => { morphDotRefs.current[slotIdx] = el; },
		className: styles.morphDotCore,
	}),
	notesMounted && morphAvatarUrls[slotIdx] && h('img', {
		ref: (el: HTMLImageElement | null) => { morphImgRefs.current[slotIdx] = el; },
		src: morphAvatarUrls[slotIdx]!,
		alt: '',
		decoding: 'async',
		className: styles.morphAvatarImg,
	}),
	)),
	PAKKI_THREAD_MORPH_SLOTS.map((slotIdx) => h('div', {
		key: `ln-${slotIdx}`,
		ref: (el: HTMLDivElement | null) => { morphLnRefs.current[slotIdx] = el; },
		'data-pakki-thread-morph-line': 'true',
		className: styles.morphLineItem,
	})),
	),
	h('div', {
		ref: wrapRef,
		'data-pakki-thread-middle': 'true',
		'data-expanded': expanded ? 'true' : 'false',
		inert: !expanded || animating || undefined,
		className: cx(
			styles.threadMiddleWrap,
			notesMounted && animating && styles.threadMiddleAnimating,
			notesMounted && expanded && !animating && styles.threadMiddleExpanded,
		),
	},
	notesMounted && h('div', {
		ref: innerRef,
		className: styles.threadMiddleInner,
	},
	(hasMoreAbove || loadingMore || failedMore) && h('div', {
		className: styles.loadMoreRow,
	},
	h('button', {
		type: 'button',
		className: actionStyles.action,
		'data-pakki-thread-load-more': 'true',
		'aria-busy': loadingMore,
		onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
			ev.stopPropagation();
			void handleLoadMoreAbove();
		},
	},
	h('i', { className: cx('ti ti-chevrons-up', actionStyles.chevron), 'aria-hidden': true }),
	h('span', null, loadMoreLabel),
	),
	),
	displayNotes.map((mid, idx) => h('div', {
		key: mid.id,
		ref: (el: HTMLDivElement | null) => { rowWrapRefs.current[idx] = el; },
		'data-pakki-morph-mask': idx < PAKKI_THREAD_MORPH_MAX_AVATARS ? 'true' : undefined,
	},
	h(MiddleNote, {
		note: mid,
		className: cx(styles.replyTo, styles.replyToNested),
		threadContinue: true,
		hideReplyIcon: true,
		mock,
		dataPakkiThreadMiddleNote: 'true',
	}),
	)),
	),
	),
	);
}
