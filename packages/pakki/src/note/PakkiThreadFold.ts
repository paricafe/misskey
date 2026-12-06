/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatPakkiCopy, getPakkiCopy } from '../core/pakki-copy.js';
import { lerp } from '../core/pakki-motion.js';
import { runPakkiTween } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiNoteSub } from './PakkiNoteSub.js';
import { usePakkiNoteContext, usePakkiShouldAnimate } from './note-context.js';
import { fetchPakkiThreadConversation, getPakkiThreadConversation } from './pakki-note-actions.js';
import {
	PAKKI_THREAD_COLLAPSE_MS,
	PAKKI_THREAD_EXPAND_MS,
	PAKKI_THREAD_MORPH_MAX_AVATARS,
	PAKKI_THREAD_MORPH_SLOTS,
	evaluatePakkiThreadFoldRowOffset,
	evaluatePakkiThreadFoldTimeline,
	measurePakkiFoldPlan,
	resolvePakkiMorphAvatarUrl,
	writePakkiMorphSlotsToDom,
} from './pakki-thread-morph.js';
import styles from './pakki-thread-fold.module.scss';
import type { PakkiMeasuredDotsPlan } from './pakki-thread-morph.js';
import type { PakkiMotionHandle } from '../core/pakki-motion.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

const LINEAR_EASING = (t: number): number => t;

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
	const useAnimation = usePakkiShouldAnimate();

	const stageWrapRef = useRef<HTMLDivElement | null>(null);
	const foldRowRef = useRef<HTMLDivElement | null>(null);
	const spineRef = useRef<HTMLDivElement | null>(null);
	const dotsRef = useRef<HTMLDivElement | null>(null);
	const morphLayerRef = useRef<HTMLDivElement | null>(null);
	const middleWrapRef = useRef<HTMLDivElement | null>(null);
	const middleInnerRef = useRef<HTMLDivElement | null>(null);

	const morphAvRefs = useRef<Array<HTMLDivElement | null>>([null, null, null]);
	const morphDotRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null]);
	const morphImgRefs = useRef<Array<HTMLImageElement | null>>([null, null, null]);
	const morphLnRefs = useRef<Array<HTMLDivElement | null>>([null, null, null]);
	const rowWrapRefs = useRef<Array<HTMLDivElement | null>>([]);

	const activeMotionRef = useRef<PakkiMotionHandle | null>(null);
	const runTokenRef = useRef(0);
	const currentProgressRef = useRef(0);
	const lastPlanRef = useRef<PakkiMeasuredDotsPlan | null>(null);
	const pendingMountExpandRef = useRef(false);
	const onLineProgressRef = useRef(onLineProgress);
	onLineProgressRef.current = onLineProgress;

	const hasInlineNotes = (inlineNotes?.length ?? 0) > 0;
	const inlineKey = (inlineNotes ?? []).map((n) => n.id).join(',');
	const foldIdentityKey = `${fetchNoteId ?? ''}|${upperBoundId ?? ''}|${lowerBoundId}|${inlineKey}`;

	const [loadedConversation, setLoadedConversation] = useState<Misskey.entities.Note[] | null>(() => (
		fetchNoteId ? getPakkiThreadConversation(fetchNoteId) : null
	));
	const [expanded, setExpanded] = useState(false);
	const [loading, setLoading] = useState(false);
	const [animating, setAnimating] = useState(false);
	const [notesMounted, setNotesMounted] = useState(false);

	const animatingRef = useRef(animating);
	animatingRef.current = animating;
	const expandedRef = useRef(expanded);
	expandedRef.current = expanded;
	const notesMountedRef = useRef(notesMounted);
	notesMountedRef.current = notesMounted;

	const displayNotes = useMemo<Misskey.entities.Note[]>(() => sliceFoldDisplayNotes({
		hasInlineNotes,
		inlineNotes,
		loadedConversation,
		upperBoundId,
		lowerBoundId,
		excludeIds,
	}), [excludeIds, hasInlineNotes, inlineNotes, loadedConversation, lowerBoundId, upperBoundId]);

	const morphAvatarUrls = useMemo<Array<string | null>>(() => (
		PAKKI_THREAD_MORPH_SLOTS.map((idx) => {
			const note = displayNotes[idx];
			return note ? resolvePakkiMorphAvatarUrl(note, noteCtx) : null;
		})
	), [displayNotes, noteCtx]);

	const cancelMotion = useCallback(() => {
		if (activeMotionRef.current) {
			activeMotionRef.current.cancel();
			activeMotionRef.current = null;
		}
	}, []);

	const hideAllMorphSlots = useCallback(() => {
		if (morphLayerRef.current) {
			morphLayerRef.current.style.display = 'none';
		}
		for (const i of PAKKI_THREAD_MORPH_SLOTS) {
			const av = morphAvRefs.current[i];
			const ln = morphLnRefs.current[i];
			if (av) av.style.display = 'none';
			if (ln) ln.style.display = 'none';
		}
	}, []);

	const clearRowInlineStyles = useCallback(() => {
		for (let i = 0; i < rowWrapRefs.current.length; i++) {
			const row = rowWrapRefs.current[i];
			if (!row) continue;
			row.style.opacity = '';
			row.style.transform = '';
		}
	}, []);

	const clearInlineHeight = useCallback(() => {
		if (middleWrapRef.current) {
			middleWrapRef.current.style.height = '';
			middleWrapRef.current.style.opacity = '';
		}
	}, []);

	const settleImmediate = useCallback((nextExpanded: boolean) => {
		runTokenRef.current += 1;
		cancelMotion();
		pendingMountExpandRef.current = false;
		if (stageWrapRef.current) {
			delete stageWrapRef.current.dataset.pakkiMorphActive;
		}
		hideAllMorphSlots();
		clearRowInlineStyles();
		if (spineRef.current) {
			spineRef.current.style.transform = nextExpanded ? 'scaleY(1)' : '';
			spineRef.current.style.opacity = nextExpanded ? '1' : '';
		}
		setAnimating(false);
		animatingRef.current = false;
		setExpanded(nextExpanded);
		expandedRef.current = nextExpanded;
		setNotesMounted(nextExpanded);
		notesMountedRef.current = nextExpanded;
		currentProgressRef.current = nextExpanded ? 1 : 0;
		if (middleWrapRef.current) {
			middleWrapRef.current.style.opacity = '';
		}
		if (!nextExpanded) {
			rowWrapRefs.current.length = 0;
		}
		clearInlineHeight();
		onLineProgressRef.current?.({
			connected: nextExpanded,
			scale: nextExpanded ? 1 : 0,
		});
	}, [cancelMotion, clearInlineHeight, clearRowInlineStyles, hideAllMorphSlots]);

	const measurePlan = useCallback((): PakkiMeasuredDotsPlan | null => measurePakkiFoldPlan({
		stageEl: stageWrapRef.current,
		foldRowEl: foldRowRef.current,
		spineEl: spineRef.current,
		dotsEl: dotsRef.current,
		innerEl: middleInnerRef.current,
		displayNotes,
		noteCtx,
	}), [displayNotes, noteCtx]);

	const runTransition = useCallback((expanding: boolean) => {
		const wrapEl = middleWrapRef.current;
		const innerEl = middleInnerRef.current;
		if (!wrapEl || !innerEl || !useAnimation) {
			settleImmediate(expanding);
			return;
		}

		const plan = lastPlanRef.current ?? measurePlan();
		if (!plan || plan.totalHeight <= 0) {
			settleImmediate(expanding);
			return;
		}
		lastPlanRef.current = plan;

		const token = ++runTokenRef.current;
		cancelMotion();

		const isCurrentlyAnimating = animatingRef.current;
		const fromP = isCurrentlyAnimating ? currentProgressRef.current : (expanding ? 0 : 1);
		const toP = expanding ? 1 : 0;
		const baseDuration = expanding ? PAKKI_THREAD_EXPAND_MS : PAKKI_THREAD_COLLAPSE_MS;
		const duration = Math.max(120, Math.round(baseDuration * Math.abs(toP - fromP)));
		const rowCount = displayNotes.length;

		const applyFrame = (timelineT: number) => {
			const state = evaluatePakkiThreadFoldTimeline(timelineT, plan);
			if (middleWrapRef.current) {
				middleWrapRef.current.style.height = `${state.curH.toFixed(1)}px`;
				middleWrapRef.current.style.opacity = state.breakT > 0 ? '1' : '0';
			}

			if (spineRef.current) {
				spineRef.current.style.transform = `scaleY(${state.foldSpineScale.toFixed(4)})`;
				spineRef.current.style.opacity = state.foldSpineOpacity.toFixed(3);
			}
			onLineProgressRef.current?.({
				connected: state.rootLineScale > 0.001,
				scale: state.rootLineScale,
			});

			for (let idx = 0; idx < rowCount; idx++) {
				const row = rowWrapRefs.current[idx];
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
		};

		currentProgressRef.current = fromP;
		applyFrame(fromP);
		if (stageWrapRef.current) {
			stageWrapRef.current.dataset.pakkiMorphActive = 'true';
		}
		animatingRef.current = true;
		expandedRef.current = expanding;
		notesMountedRef.current = true;
		setAnimating(true);
		setExpanded(expanding);
		setNotesMounted(true);

		activeMotionRef.current = runPakkiTween({
			durationMs: duration,
			from: 0,
			to: 1,
			easing: LINEAR_EASING,
			onUpdate: (linearT) => {
				if (token !== runTokenRef.current || !stageWrapRef.current?.isConnected) {
					cancelMotion();
					return;
				}
				const curP = lerp(fromP, toP, linearT);
				currentProgressRef.current = curP;
				applyFrame(curP);
			},
			onComplete: () => {
				if (token === runTokenRef.current) {
					settleImmediate(expanding);
				}
			},
		});
	}, [cancelMotion, displayNotes.length, measurePlan, settleImmediate, useAnimation]);

	const toggle = useCallback(async () => {
		if (loading) return;

		if (expandedRef.current) {
			if (!animatingRef.current) {
				lastPlanRef.current = measurePlan() ?? lastPlanRef.current;
			}
			runTransition(false);
			return;
		}

		if (animatingRef.current && notesMountedRef.current) {
			lastPlanRef.current = lastPlanRef.current ?? measurePlan();
			runTransition(true);
			return;
		}

		const startIdentity = foldIdentityKey;
		let nextNotes = displayNotes;
		if (!hasInlineNotes) {
			const targetId = fetchNoteId;
			if (!targetId) return;
			if (loadedConversation == null && !mock) {
				setLoading(true);
				try {
					const res = await fetchPakkiThreadConversation(targetId, noteCtx?.fetchThreadConversation);
					if (foldIdentityKeyRef.current !== startIdentity) return;
					setLoadedConversation(res);
					setLoading(false);
					nextNotes = sliceFoldDisplayNotes({
						hasInlineNotes: false,
						loadedConversation: res,
						upperBoundId,
						lowerBoundId,
						excludeIds,
					});
				} catch {
					setLoading(false);
					return;
				}
			}
		}

		if (nextNotes.length === 0) {
			settleImmediate(true);
			return;
		}

		if (!useAnimation) {
			settleImmediate(true);
			return;
		}

		pendingMountExpandRef.current = true;
		notesMountedRef.current = true;
		setNotesMounted(true);
	}, [displayNotes, fetchNoteId, foldIdentityKey, hasInlineNotes, loadedConversation, loading, measurePlan, mock, noteCtx?.fetchThreadConversation, runTransition, settleImmediate, useAnimation]);

	const foldIdentityKeyRef = useRef(foldIdentityKey);
	foldIdentityKeyRef.current = foldIdentityKey;

	useLayoutEffect(() => {
		if (!notesMounted || !pendingMountExpandRef.current) return;
		pendingMountExpandRef.current = false;
		if (!useAnimation) {
			settleImmediate(true);
			return;
		}
		lastPlanRef.current = measurePlan();
		runTransition(true);
	}, [measurePlan, notesMounted, runTransition, settleImmediate, useAnimation]);

	const lastIdentityRef = useRef(foldIdentityKey);
	useEffect(() => {
		if (lastIdentityRef.current !== foldIdentityKey) {
			lastIdentityRef.current = foldIdentityKey;
			setLoading(false);
			setLoadedConversation(fetchNoteId ? getPakkiThreadConversation(fetchNoteId) : null);
			lastPlanRef.current = null;
			settleImmediate(false);
		}
	}, [fetchNoteId, foldIdentityKey, settleImmediate]);

	useEffect(() => {
		const unsub = noteCtx?.subscribeRouteChange?.(() => {
			if (animatingRef.current) {
				settleImmediate(expandedRef.current);
			}
		});
		return () => {
			unsub?.();
			cancelMotion();
		};
	}, [cancelMotion, noteCtx, settleImmediate]);

	const replyCount = hasInlineNotes ? (displayNotes.length || (inlineNotes?.length ?? 0)) : displayNotes.length;
	const toggleLabel = useMemo(() => {
		if (hasInlineNotes) {
			return expanded
				? formatPakkiCopy('collapseCollapsedNotes', replyCount)
				: formatPakkiCopy('expandCollapsedNotes', replyCount);
		}
		return expanded ? getPakkiCopy('collapseThread') : getPakkiCopy('expandThread');
	}, [expanded, hasInlineNotes, replyCount]);

	const showIdleDots = !expanded && !animating;

	return h('div', {
		ref: stageWrapRef,
		className: styles.stageWrap,
		'data-pakki-thread-fold-stage': 'true',
	},
	h('div', {
		ref: foldRowRef,
		className: styles.foldRow,
		'data-pakki-thread-fold': 'true',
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
	loading
		? h('div', { className: styles.threadLoadingWrap, 'data-pakki-thread-loading': 'true' },
			h(PakkiLoading, { inline: true }),
		)
		: h('button', {
			type: 'button',
			className: styles.threadExpandBtn,
			'data-pakki-thread-toggle': 'true',
			'aria-expanded': expanded,
			'aria-label': toggleLabel,
			title: toggleLabel,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				void toggle();
			},
		},
		h('i', {
			className: cx('ti', expanded ? 'ti-chevrons-up' : 'ti-chevrons-down', styles.threadExpandIcon),
			'aria-hidden': true,
		}),
		replyCount > 0 && h('span', { className: styles.threadExpandCount }, String(replyCount)),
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
		ref: middleWrapRef,
		'data-pakki-thread-middle': 'true',
		'data-expanded': expanded ? 'true' : 'false',
		inert: !expanded && !animating ? true : undefined,
		className: cx(
			styles.threadMiddleWrap,
			notesMounted && animating && styles.threadMiddleAnimating,
			notesMounted && expanded && !animating && styles.threadMiddleExpanded,
		),
	},
	notesMounted && h('div', {
		ref: middleInnerRef,
		className: styles.threadMiddleInner,
	},
	displayNotes.map((mid, idx) => h('div', {
		key: mid.id,
		ref: (el: HTMLDivElement | null) => { rowWrapRefs.current[idx] = el; },
		'data-pakki-morph-mask': idx < PAKKI_THREAD_MORPH_MAX_AVATARS ? 'true' : undefined,
	},
	h(PakkiNoteSub, {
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
