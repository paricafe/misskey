/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type * as Misskey from 'misskey-js';
import { clamp, lerp, shouldAnimatePakki } from '@/core/motion.js';
import { formatPakkiCopy, getPakkiCopy } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { getShellScrollElement, subscribeRoute } from '@/core/router.js';
import { motionEnabled, runLoopTween } from '@/motion/spring.js';
import { getStaticImageUrl } from '@/note/media-proxy.js';
import { NoteSub } from '@/note/NoteSub.js';
import { Icon } from '@/ui/Icon.js';
import { LoadingSpinner } from '@/note/Primitives.js';
import {
	MAX_MORPH_AVATARS,
	THREAD_COLLAPSE_MS,
	THREAD_EXPAND_MS,
	applyMorphFrameToDom,
	evaluateThreadFoldRowOffset,
	evaluateThreadFoldTimeline,
	measureDotsPlanFromDom,
	type MeasuredDotsPlan,
} from '@/note/thread-fold-morph.js';
import styles from '@/note/thread-fold.module.scss';
import { cx } from '@/shell/h.js';
import { fetchThreadConversation, getCachedThreadConversation } from '@/timeline/thread-conversation-cache.js';

const LINEAR_EASING = (t: number): number => t;
const MORPH_SLOTS = [0, 1, 2] as const;

function filterConversationNotes(opts: {
	raw: readonly Misskey.entities.Note[] | null;
	hasInlineNotes: boolean;
	inlineNotes?: readonly Misskey.entities.Note[];
	excludeIds?: readonly string[];
	upperBoundId?: string | null;
	lowerBoundId: string;
}): Misskey.entities.Note[] {
	const exclude = new Set(opts.excludeIds ?? []);
	exclude.add(opts.lowerBoundId);

	if (opts.hasInlineNotes) {
		return (opts.inlineNotes ?? []).filter((n) => !exclude.has(n.id));
	}

	const raw = opts.raw;
	if (!raw || raw.length === 0) return [];

	let startIdx = 0;
	if (opts.upperBoundId) {
		const upperIdx = raw.findIndex((n) => n.id === opts.upperBoundId);
		if (upperIdx >= 0) {
			startIdx = upperIdx + 1;
			exclude.add(opts.upperBoundId);
		}
	}

	let endIdx = raw.length;
	const lowerIdx = raw.findIndex((n) => n.id === opts.lowerBoundId);
	if (lowerIdx >= 0) {
		endIdx = lowerIdx;
	}

	return raw.slice(startIdx, endIdx).filter((n) => !exclude.has(n.id));
}

export const ThreadFold = memo(({
	fetchNoteId,
	upperBoundId,
	lowerBoundId,
	inlineNotes,
	excludeIds,
	mock = false,
	lineTargetRef,
	onLineProgress,
}: {
	fetchNoteId?: string | null;
	upperBoundId?: string | null;
	lowerBoundId: string;
	inlineNotes?: readonly Misskey.entities.Note[];
	excludeIds?: readonly string[];
	mock?: boolean;
	lineTargetRef?: RefObject<HTMLDivElement | null>;
	onLineProgress?: (payload: { connected: boolean; scale: number }) => void;
}) => {
	const disableAnimImg = usePref('disableShowingAnimatedImages');
	const dataSaverAvatar = usePref('dataSaver').avatar;

	const stageWrapEl = useRef<HTMLDivElement | null>(null);
	const foldRowEl = useRef<HTMLDivElement | null>(null);
	const spineEl = useRef<HTMLDivElement | null>(null);
	const dotsEl = useRef<HTMLDivElement | null>(null);
	const middleWrapEl = useRef<HTMLDivElement | null>(null);
	const middleInnerEl = useRef<HTMLDivElement | null>(null);
	const morphLayerEl = useRef<HTMLDivElement | null>(null);
	const morphAvRefs = useRef<(HTMLDivElement | null)[]>([]);
	const morphDotRefs = useRef<(HTMLSpanElement | null)[]>([]);
	const morphImgRefs = useRef<(HTMLImageElement | null)[]>([]);
	const morphLnRefs = useRef<(HTMLDivElement | null)[]>([]);
	const rowWrapRefs = useRef<(HTMLDivElement | null)[]>([]);

	const hasInlineNotes = (inlineNotes?.length ?? 0) > 0;
	const foldIdentityKey = useMemo(() => [
		fetchNoteId ?? '',
		upperBoundId ?? '',
		lowerBoundId,
		(inlineNotes ?? []).map((n) => n.id).join(','),
	].join('|'), [fetchNoteId, inlineNotes, lowerBoundId, upperBoundId]);

	const [loadedConversation, setLoadedConversation] = useState<Misskey.entities.Note[] | null>(
		() => (fetchNoteId ? getCachedThreadConversation(fetchNoteId) : null),
	);
	const [expanded, setExpanded] = useState(false);
	const [loading, setLoading] = useState(false);
	const [animating, setAnimating] = useState(false);
	const [notesMounted, setNotesMounted] = useState(false);

	const stopTweenRef = useRef<(() => void) | null>(null);
	const runTokenRef = useRef(0);
	const currentHeightRef = useRef(0);
	const progressRef = useRef(0);
	const lastPlanRef = useRef<MeasuredDotsPlan | null>(null);
	const pendingOpenStartRef = useRef(false);
	const expandedRef = useRef(expanded);
	const animatingRef = useRef(animating);
	const foldIdentityRef = useRef(foldIdentityKey);
	expandedRef.current = expanded;
	animatingRef.current = animating;
	foldIdentityRef.current = foldIdentityKey;

	const displayNotes = useMemo<Misskey.entities.Note[]>(() => filterConversationNotes({
		raw: loadedConversation,
		hasInlineNotes,
		inlineNotes,
		excludeIds,
		upperBoundId,
		lowerBoundId,
	}), [excludeIds, hasInlineNotes, inlineNotes, loadedConversation, lowerBoundId, upperBoundId]);

	const replyCount = hasInlineNotes
		? (displayNotes.length || (inlineNotes?.length ?? 0))
		: displayNotes.length;

	const toggleLabel = useMemo(() => {
		if (hasInlineNotes) {
			return expanded
				? formatPakkiCopy('collapseCollapsedNotes', replyCount)
				: formatPakkiCopy('expandCollapsedNotes', replyCount);
		}
		return expanded ? getPakkiCopy('collapseThread') : getPakkiCopy('expandThread');
	}, [expanded, hasInlineNotes, replyCount]);

	const toggleVirtualAnimatingMark = useCallback((active: boolean) => {
		const vItem = stageWrapEl.current?.closest<HTMLElement>('[data-virtual-item]');
		if (!vItem) return;
		if (active) {
			vItem.dataset.pakkiAnimating = 'true';
		} else if (vItem.dataset.pakkiAnimating === 'true') {
			delete vItem.dataset.pakkiAnimating;
			vItem.dispatchEvent(new CustomEvent('pakki:virtual-remeasure', { bubbles: true }));
		}
	}, []);

	const hideAllMorphSlots = useCallback(() => {
		if (morphLayerEl.current) morphLayerEl.current.style.display = 'none';
		for (const i of MORPH_SLOTS) {
			const av = morphAvRefs.current[i];
			const ln = morphLnRefs.current[i];
			if (av) av.style.display = 'none';
			if (ln) ln.style.display = 'none';
		}
	}, []);

	const cancelMotion = useCallback(() => {
		stopTweenRef.current?.();
		stopTweenRef.current = null;
	}, []);

	const writeRootLineScale = useCallback((scale: number, notifyState = false) => {
		const clamped = clamp(scale, 0, 1);
		const target = lineTargetRef?.current;
		if (target) {
			target.style.transform = clamped >= 0.999 ? 'scaleY(1)' : `scaleY(${clamped.toFixed(4)})`;
			target.style.opacity = clamped <= 0.005 ? '0' : '1';
		}
		if (notifyState || !target) {
			onLineProgress?.({ connected: clamped > 0.005, scale: clamped });
		}
	}, [lineTargetRef, onLineProgress]);

	const settleImmediate = useCallback((nextExpanded: boolean) => {
		runTokenRef.current++;
		pendingOpenStartRef.current = false;
		cancelMotion();
		animatingRef.current = false;
		expandedRef.current = nextExpanded;
		progressRef.current = nextExpanded ? 1 : 0;
		if (stageWrapEl.current) {
			delete stageWrapEl.current.dataset.pakkiMorphActive;
		}
		hideAllMorphSlots();
		if (spineEl.current) {
			spineEl.current.style.transform = nextExpanded ? 'scaleY(1)' : 'scaleY(0)';
			spineEl.current.style.opacity = nextExpanded ? '1' : '0';
		}
		currentHeightRef.current = nextExpanded && middleInnerEl.current ? middleInnerEl.current.scrollHeight : 0;
		if (middleWrapEl.current) {
			middleWrapEl.current.style.height = nextExpanded ? 'auto' : '0px';
			middleWrapEl.current.style.opacity = nextExpanded ? '1' : '0';
		}
		for (const row of rowWrapRefs.current) {
			if (row) {
				row.style.opacity = '';
				row.style.transform = '';
			}
		}
		setAnimating(false);
		setExpanded(nextExpanded);
		setNotesMounted(nextExpanded);
		toggleVirtualAnimatingMark(false);
		writeRootLineScale(nextExpanded ? 1 : 0, true);
	}, [cancelMotion, hideAllMorphSlots, toggleVirtualAnimatingMark, writeRootLineScale]);

	useEffect(() => {
		setLoading(false);
		setLoadedConversation(fetchNoteId ? getCachedThreadConversation(fetchNoteId) : null);
		settleImmediate(false);
	}, [foldIdentityKey]);

	useEffect(() => {
		const unsub = subscribeRoute(() => {
			if (animatingRef.current) {
				settleImmediate(expandedRef.current);
			}
		});
		return () => {
			unsub();
			cancelMotion();
		};
	}, [cancelMotion, settleImmediate]);

	const resolveMorphAvatarUrl = useCallback((note: Misskey.entities.Note): string | null => {
		const raw = note.user.avatarUrl ?? null;
		if (!raw) return null;
		return (disableAnimImg || dataSaverAvatar) ? getStaticImageUrl(raw) : raw;
	}, [dataSaverAvatar, disableAnimImg]);

	const measureExpansionPlan = useCallback((): MeasuredDotsPlan | null => (
		measureDotsPlanFromDom({
			stageEl: stageWrapEl.current,
			innerEl: middleInnerEl.current,
			foldRowEl: foldRowEl.current,
			spineEl: spineEl.current,
			dotsEl: dotsEl.current,
			displayNotes,
			resolveMorphAvatarUrl,
		})
	), [displayNotes, resolveMorphAvatarUrl]);

	const writeMorphSlots = useCallback((plan: MeasuredDotsPlan, curP: number, curH: number) => {
		applyMorphFrameToDom({
			plan,
			curP,
			curH,
			morphLayerEl: morphLayerEl.current,
			morphAvEls: morphAvRefs.current,
			morphDotEls: morphDotRefs.current,
			morphImgEls: morphImgRefs.current,
			morphLnEls: morphLnRefs.current,
		});
	}, []);

	const runTransition = useCallback((expanding: boolean, planOverride?: MeasuredDotsPlan | null) => {
		const wrapEl = middleWrapEl.current;
		const innerEl = middleInnerEl.current;
		if (!wrapEl || !innerEl || !shouldAnimatePakki() || !motionEnabled()) {
			settleImmediate(expanding);
			return;
		}
		const plan = planOverride ?? lastPlanRef.current ?? measureExpansionPlan();
		if (!plan || plan.totalHeight <= 0) {
			settleImmediate(expanding);
			return;
		}
		lastPlanRef.current = plan;

		const token = ++runTokenRef.current;
		cancelMotion();
		toggleVirtualAnimatingMark(true);

		const fromP = animatingRef.current ? progressRef.current : (expanding ? 0 : 1);
		const toP = expanding ? 1 : 0;
		const baseDuration = expanding ? THREAD_EXPAND_MS : THREAD_COLLAPSE_MS;
		const durationMs = Math.max(120, Math.round(baseDuration * Math.abs(toP - fromP)));

		const stageTopAtStart = stageWrapEl.current?.getBoundingClientRect().top ?? 999;
		const scroller = !expanding && stageTopAtStart < 16 ? getShellScrollElement() : null;

		const applyFrame = (timelineT: number): number => {
			const state = evaluateThreadFoldTimeline(timelineT, plan);
			if (middleWrapEl.current) {
				middleWrapEl.current.style.height = `${state.curH.toFixed(1)}px`;
				middleWrapEl.current.style.opacity = state.breakT > 0 ? '1' : '0';
			}
			writeRootLineScale(state.rootLineScale);
			if (spineEl.current) {
				spineEl.current.style.transform = `scaleY(${state.foldSpineScale.toFixed(4)})`;
				spineEl.current.style.opacity = state.foldSpineOpacity.toFixed(3);
			}
			for (let idx = 0; idx < rowWrapRefs.current.length; idx++) {
				const row = rowWrapRefs.current[idx];
				if (!row) continue;
				const rowState = evaluateThreadFoldRowOffset(state.breakT, idx);
				row.style.opacity = rowState.opacity.toFixed(3);
				row.style.transform = `translate3d(0, ${rowState.translateY.toFixed(2)}px, 0)`;
			}
			applyMorphFrameToDom({
				plan,
				curP: state.breakT,
				curH: state.curH,
				morphLayerEl: morphLayerEl.current,
				morphAvEls: morphAvRefs.current,
				morphDotEls: morphDotRefs.current,
				morphImgEls: morphImgRefs.current,
				morphLnEls: morphLnRefs.current,
				precomputedItems: state.items,
			});
			return state.curH;
		};

		animatingRef.current = true;
		expandedRef.current = expanding;
		let prevH = applyFrame(fromP);
		currentHeightRef.current = prevH;
		if (stageWrapEl.current) {
			stageWrapEl.current.dataset.pakkiMorphActive = 'true';
		}
		setAnimating(true);
		setExpanded(expanding);
		setNotesMounted(true);

		stopTweenRef.current = runLoopTween({
			durationMs,
			from: 0,
			to: 1,
			easing: LINEAR_EASING,
			onWrite: (linearT) => {
				if (token !== runTokenRef.current || !stageWrapEl.current?.isConnected) {
					cancelMotion();
					return;
				}
				const curP = lerp(fromP, toP, linearT);
				const curH = applyFrame(curP);
				const dH = prevH - curH;
				prevH = curH;
				currentHeightRef.current = curH;
				progressRef.current = curP;

				if (scroller && dH > 0) {
					scroller.scrollTop = Math.max(0, scroller.scrollTop - dH);
				}
			},
			onComplete: () => {
				if (token === runTokenRef.current) {
					settleImmediate(expanding);
				}
			},
		});
	}, [cancelMotion, measureExpansionPlan, settleImmediate, toggleVirtualAnimatingMark, writeMorphSlots, writeRootLineScale]);

	useLayoutEffect(() => {
		if (!notesMounted || !pendingOpenStartRef.current) return;
		pendingOpenStartRef.current = false;
		if (!shouldAnimatePakki()) {
			settleImmediate(true);
			return;
		}
		const plan = measureExpansionPlan();
		runTransition(true, plan);
	}, [measureExpansionPlan, notesMounted, runTransition, settleImmediate]);

	const toggle = useCallback(async () => {
		if (loading) return;
		if (expandedRef.current) {
			if (!animatingRef.current) {
				lastPlanRef.current = measureExpansionPlan() ?? lastPlanRef.current;
			}
			runTransition(false);
			return;
		}
		if (animatingRef.current && notesMounted) {
			runTransition(true);
			return;
		}

		const startIdentity = foldIdentityKey;
		let nextConversation = loadedConversation;
		if (!hasInlineNotes) {
			const targetId = fetchNoteId;
			if (!targetId) return;
			if (nextConversation == null && !mock) {
				setLoading(true);
				try {
					const res = await fetchThreadConversation(targetId);
					if (foldIdentityRef.current !== startIdentity) return;
					nextConversation = res;
					setLoadedConversation(res);
				} catch {
					if (foldIdentityRef.current === startIdentity) {
						setLoading(false);
					}
					return;
				}
				setLoading(false);
			}
		}

		const nextFiltered = filterConversationNotes({
			raw: nextConversation,
			hasInlineNotes,
			inlineNotes,
			excludeIds,
			upperBoundId,
			lowerBoundId,
		});
		if (nextFiltered.length === 0) {
			return;
		}
		pendingOpenStartRef.current = true;
		setNotesMounted(true);
	}, [excludeIds, fetchNoteId, foldIdentityKey, hasInlineNotes, inlineNotes, loadedConversation, loading, lowerBoundId, measureExpansionPlan, mock, notesMounted, runTransition, upperBoundId]);

	const showIdleDots = !expanded && !animating;

	return (
		<div ref={stageWrapEl} className={styles.stageWrap} data-pakki-thread-fold-stage="true">
			<div ref={foldRowEl} className={styles.foldRow} data-pakki-thread-fold="true">
				<div
					ref={dotsEl}
					className={cx(styles.threadDots, !showIdleDots && styles.threadDotsHidden)}
					data-pakki-thread-dots="true"
					aria-hidden="true"
				>
					<span />
					<span />
					<span />
				</div>
				<div
					ref={spineEl}
					className={cx(styles.threadFoldSpine, expanded && !animating && styles.threadFoldSpineSettled)}
					data-pakki-thread-fold-spine="true"
					aria-hidden="true"
				/>
				{loading ? (
					<div className={styles.threadLoadingWrap} data-pakki-thread-loading="true">
						<LoadingSpinner inline />
					</div>
				) : (
					<button
						type="button"
						className={styles.threadExpandBtn}
						data-pakki-thread-toggle="true"
						aria-expanded={expanded ? 'true' : 'false'}
						aria-label={toggleLabel}
						title={toggleLabel}
						onClick={(ev) => {
							ev.stopPropagation();
							void toggle();
						}}
					>
						<Icon name={expanded ? 'chevrons-up' : 'chevrons-down'} size={17} className={styles.threadExpandIcon} />
						{replyCount > 0 && <span className={styles.threadExpandCount}>{replyCount}</span>}
					</button>
				)}
			</div>

			<div ref={morphLayerEl} className={styles.morphLayer} data-pakki-thread-morph="true" aria-hidden="true">
				{MORPH_SLOTS.map((slotIdx) => (
					<div
						key={`slot-av-${slotIdx}`}
						ref={(el) => { morphAvRefs.current[slotIdx] = el; }}
						data-pakki-thread-morph-avatar="true"
						className={styles.morphAvatarItem}
					>
						<span ref={(el) => { morphDotRefs.current[slotIdx] = el; }} className={styles.morphDotCore} />
						<img ref={(el) => { morphImgRefs.current[slotIdx] = el; }} alt="" className={styles.morphAvatarImg} />
					</div>
				))}
				{MORPH_SLOTS.map((slotIdx) => (
					<div
						key={`slot-ln-${slotIdx}`}
						ref={(el) => { morphLnRefs.current[slotIdx] = el; }}
						data-pakki-thread-morph-line="true"
						className={styles.morphLineItem}
					/>
				))}
			</div>

			<div
				ref={middleWrapEl}
				data-pakki-thread-middle="true"
				data-expanded={expanded ? 'true' : 'false'}
				inert={!expanded && !animating ? true : undefined}
				className={cx(
					styles.threadMiddleWrap,
					notesMounted && animating && styles.threadMiddleAnimating,
					notesMounted && expanded && !animating && styles.threadMiddleExpanded,
				)}
			>
				{notesMounted && (
					<div ref={middleInnerEl} className={styles.threadMiddleInner}>
						{displayNotes.map((mid, idx) => (
							<div
								key={mid.id}
								ref={(el) => { rowWrapRefs.current[idx] = el; }}
								data-pakki-morph-mask={idx < MAX_MORPH_AVATARS ? 'true' : undefined}
							>
								<NoteSub
									note={mid}
									embedded
									nested
									threadContinue
									hideReplyIcon
									data-pakki-thread-middle-note="true"
								/>
							</div>
						))}
					</div>
				)}
			</div>
		</div>
	);
});
