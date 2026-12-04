/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { clamp, easeOutCubic, lerp, shouldAnimatePakki } from '@/core/motion.js';
import { formatPakkiCopy, getPakkiCopy } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { getShellScrollElement, subscribeRoute } from '@/core/router.js';
import { motionEnabled, runLoopTween } from '@/motion/spring.js';
import { getStaticImageUrl } from '@/note/media-proxy.js';
import { NoteSub } from '@/note/NoteSub.js';
import { LoadingSpinner } from '@/note/Primitives.js';
import {
	MAX_MORPH_AVATARS,
	buildMorphFrame,
	measureDotsPlanFromDom,
	type MeasuredDotsPlan,
} from '@/note/thread-fold-morph.js';
import styles from '@/note/thread-fold.module.scss';
import { cx } from '@/shell/h.js';
import { fetchThreadConversation, getCachedThreadConversation } from '@/timeline/thread-conversation-cache.js';

const EXPAND_DURATION_MS = 440;
const COLLAPSE_DURATION_MS = 340;
const MORPH_SLOTS = [0, 1, 2] as const;

export const ThreadFold = memo(({
	fetchNoteId,
	upperBoundId,
	lowerBoundId,
	inlineNotes,
	excludeIds,
	mock = false,
	onLineProgress,
}: {
	fetchNoteId?: string | null;
	upperBoundId?: string | null;
	lowerBoundId: string;
	inlineNotes?: readonly Misskey.entities.Note[];
	excludeIds?: readonly string[];
	mock?: boolean;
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
	expandedRef.current = expanded;
	animatingRef.current = animating;

	const displayNotes = useMemo<Misskey.entities.Note[]>(() => {
		const exclude = new Set(excludeIds ?? []);
		exclude.add(lowerBoundId);

		if (hasInlineNotes) {
			return (inlineNotes ?? []).filter((n) => !exclude.has(n.id));
		}

		const raw = loadedConversation;
		if (!raw || raw.length === 0) return [];

		let startIdx = 0;
		if (upperBoundId) {
			const upperIdx = raw.findIndex((n) => n.id === upperBoundId);
			if (upperIdx >= 0) {
				startIdx = upperIdx + 1;
				exclude.add(upperBoundId);
			}
		}

		let endIdx = raw.length;
		const lowerIdx = raw.findIndex((n) => n.id === lowerBoundId);
		if (lowerIdx >= 0) {
			endIdx = lowerIdx;
		}

		return raw.slice(startIdx, endIdx).filter((n) => !exclude.has(n.id));
	}, [excludeIds, hasInlineNotes, inlineNotes, loadedConversation, lowerBoundId, upperBoundId]);

	const toggleLabel = useMemo(() => {
		if (hasInlineNotes) {
			const count = displayNotes.length || (inlineNotes?.length ?? 0);
			return expanded
				? formatPakkiCopy('collapseCollapsedNotes', count)
				: formatPakkiCopy('expandCollapsedNotes', count);
		}
		return expanded ? getPakkiCopy('collapseThread') : getPakkiCopy('expandThread');
	}, [displayNotes.length, expanded, hasInlineNotes, inlineNotes]);

	const toggleVirtualAnimatingMark = useCallback((active: boolean) => {
		const vItem = stageWrapEl.current?.closest<HTMLElement>('[data-virtual-item]');
		if (!vItem) return;
		if (active) {
			vItem.dataset.pakkiAnimating = 'true';
		} else {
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

	const settleImmediate = useCallback((nextExpanded: boolean) => {
		runTokenRef.current++;
		pendingOpenStartRef.current = false;
		cancelMotion();
		animatingRef.current = false;
		expandedRef.current = nextExpanded;
		progressRef.current = nextExpanded ? 1 : 0;
		hideAllMorphSlots();
		setAnimating(false);
		setExpanded(nextExpanded);
		setNotesMounted(nextExpanded);
		if (spineEl.current) {
			spineEl.current.style.transform = `scaleY(${nextExpanded ? 1 : 0})`;
		}
		currentHeightRef.current = nextExpanded && middleInnerEl.current ? middleInnerEl.current.scrollHeight : 0;
		if (middleWrapEl.current) {
			middleWrapEl.current.style.height = '';
		}
		for (const row of rowWrapRefs.current) {
			if (row) {
				row.style.opacity = '';
				row.style.transform = '';
			}
		}
		toggleVirtualAnimatingMark(false);
		onLineProgress?.({ connected: nextExpanded, scale: nextExpanded ? 1 : 0 });
	}, [cancelMotion, hideAllMorphSlots, onLineProgress, toggleVirtualAnimatingMark]);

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
		const frames = buildMorphFrame(plan, curP, curH);
		if (morphLayerEl.current) morphLayerEl.current.style.display = 'block';
		for (const i of MORPH_SLOTS) {
			const av = morphAvRefs.current[i];
			const ln = morphLnRefs.current[i];
			if (av) av.style.display = 'none';
			if (ln) ln.style.display = 'none';
		}
		for (const item of frames) {
			if (item.kind === 'avatar') {
				const av = morphAvRefs.current[item.index];
				const dot = morphDotRefs.current[item.index];
				const img = morphImgRefs.current[item.index];
				if (!av) continue;
				av.style.display = 'block';
				av.style.width = `${item.targetSize}px`;
				av.style.height = `${item.targetSize}px`;
				av.style.left = `${item.centerX - item.targetSize / 2}px`;
				av.style.borderRadius = item.borderRadius;
				av.style.transform = `translate3d(0, ${(item.currentCenterY - item.targetSize / 2).toFixed(2)}px, 0) scale(${item.scale.toFixed(4)})`;
				if (dot) dot.style.opacity = item.dotOpacity.toFixed(3);
				if (img) {
					if (item.avatarUrl) {
						if (img.getAttribute('src') !== item.avatarUrl) {
							img.src = item.avatarUrl;
						}
						img.style.display = 'block';
						img.style.opacity = item.imgOpacity.toFixed(3);
						img.style.borderRadius = item.borderRadius;
					} else {
						img.style.display = 'none';
					}
				}
			} else {
				const ln = morphLnRefs.current[item.index];
				if (!ln) continue;
				ln.style.display = 'block';
				ln.style.left = `${item.centerX - 1.75}px`;
				ln.style.width = `${item.width.toFixed(2)}px`;
				ln.style.height = `${item.height.toFixed(2)}px`;
				ln.style.transform = `translate3d(${((3.5 - item.width) / 2).toFixed(2)}px, ${item.top.toFixed(2)}px, 0)`;
				ln.style.opacity = item.opacity.toFixed(3);
			}
		}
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
		const fromH = animatingRef.current
			? currentHeightRef.current
			: (expanding ? 0 : (wrapEl.getBoundingClientRect().height || plan.totalHeight));
		const toH = expanding ? plan.totalHeight : 0;

		const stageTopAtStart = stageWrapEl.current?.getBoundingClientRect().top ?? 999;
		const scroller = !expanding && stageTopAtStart < 16 ? getShellScrollElement() : null;

		animatingRef.current = true;
		expandedRef.current = expanding;
		setAnimating(true);
		setExpanded(expanding);
		setNotesMounted(true);
		wrapEl.style.height = `${fromH.toFixed(1)}px`;
		if (expanding) {
			onLineProgress?.({ connected: true, scale: 1 });
		}

		let prevH = fromH;
		stopTweenRef.current = runLoopTween({
			durationMs: expanding ? EXPAND_DURATION_MS : COLLAPSE_DURATION_MS,
			from: 0,
			to: 1,
			easing: easeOutCubic,
			onWrite: (easedT) => {
				if (token !== runTokenRef.current || !stageWrapEl.current?.isConnected) {
					cancelMotion();
					return;
				}
				const curP = lerp(fromP, toP, easedT);
				const curH = lerp(fromH, toH, easedT);
				const dH = prevH - curH;
				prevH = curH;
				currentHeightRef.current = curH;
				progressRef.current = curP;

				if (middleWrapEl.current) {
					middleWrapEl.current.style.height = `${curH.toFixed(1)}px`;
				}
				if (spineEl.current) {
					spineEl.current.style.transform = `scaleY(${clamp((curP - 0.14) / 0.56, 0, 1).toFixed(4)})`;
				}
				for (let idx = 0; idx < rowWrapRefs.current.length; idx++) {
					const row = rowWrapRefs.current[idx];
					if (!row) continue;
					const p = clamp((curP - idx * 0.05) / 0.85, 0, 1);
					row.style.opacity = p.toFixed(3);
					row.style.transform = `translate3d(0, ${((1 - p) * -6).toFixed(2)}px, 0)`;
				}
				writeMorphSlots(plan, curP, curH);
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
	}, [cancelMotion, measureExpansionPlan, onLineProgress, settleImmediate, toggleVirtualAnimatingMark, writeMorphSlots]);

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
		if (!hasInlineNotes) {
			const targetId = fetchNoteId;
			if (!targetId) return;
			if (loadedConversation == null && !mock) {
				setLoading(true);
				try {
					const res = await fetchThreadConversation(targetId);
					if (foldIdentityKey !== startIdentity) return;
					setLoadedConversation(res);
				} catch {
					setLoading(false);
					return;
				}
				setLoading(false);
			}
		}

		if (displayNotes.length === 0 && !hasInlineNotes && loadedConversation == null) {
			return;
		}
		pendingOpenStartRef.current = true;
		setNotesMounted(true);
	}, [displayNotes.length, fetchNoteId, foldIdentityKey, hasInlineNotes, loadedConversation, loading, measureExpansionPlan, mock, notesMounted, runTransition]);

	const showIdleDots = !expanded && !animating;
	const showSpine = expanded || animating;

	return (
		<div ref={stageWrapEl} className={styles.stageWrap} data-pakki-thread-fold-stage="true">
			<div ref={foldRowEl} className={styles.foldRow} data-pakki-thread-fold="true">
				{showIdleDots && (
					<div ref={dotsEl} className={styles.threadDots} data-pakki-thread-dots="true" aria-hidden="true">
						<span />
						<span />
						<span />
					</div>
				)}
				{showSpine && (
					<div
						ref={spineEl}
						className={styles.threadFoldSpine}
						style={{ transform: `scaleY(${expanded && !animating ? 1 : 0})` }}
						data-pakki-thread-fold-spine="true"
						aria-hidden="true"
					/>
				)}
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
						onClick={(ev) => {
							ev.stopPropagation();
							void toggle();
						}}
					>
						<span>{toggleLabel}</span>
					</button>
				)}
			</div>

			<div ref={morphLayerEl} className={styles.morphLayer} data-pakki-thread-morph="true" style={{ display: 'none' }} aria-hidden="true">
				{MORPH_SLOTS.map((slotIdx) => (
					<div
						key={`slot-av-${slotIdx}`}
						ref={(el) => { morphAvRefs.current[slotIdx] = el; }}
						data-pakki-thread-morph-avatar="true"
						className={styles.morphAvatarItem}
						style={{ display: 'none' }}
					>
						<span ref={(el) => { morphDotRefs.current[slotIdx] = el; }} className={styles.morphDotCore} />
						<img ref={(el) => { morphImgRefs.current[slotIdx] = el; }} alt="" className={styles.morphAvatarImg} style={{ display: 'none' }} />
					</div>
				))}
				{MORPH_SLOTS.map((slotIdx) => (
					<div
						key={`slot-ln-${slotIdx}`}
						ref={(el) => { morphLnRefs.current[slotIdx] = el; }}
						data-pakki-thread-morph-line="true"
						className={styles.morphLineItem}
						style={{ display: 'none' }}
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
							<div key={mid.id} ref={(el) => { rowWrapRefs.current[idx] = el; }}>
								<NoteSub
									note={mid}
									embedded
									nested
									threadContinue
									hideReplyIcon
									hideAvatar={animating && idx < MAX_MORPH_AVATARS}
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
