/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { clamp, easeOutCubic, lerp, runPakkiTween, shouldAnimatePakki, type PakkiMotionHandle } from '@/core/motion.js';
import { formatPakkiCopy, getPakkiCopy } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { subscribeRoute } from '@/core/router.js';
import { getStaticImageUrl } from '@/note/media-proxy.js';
import { NoteSub } from '@/note/NoteSub.js';
import { LoadingSpinner } from '@/note/Primitives.js';
import {
	buildMorphFrame,
	measureDotsPlanFromDom,
	type MeasuredDotsPlan,
	type MorphItem,
} from '@/note/thread-fold-morph.js';
import styles from '@/note/thread-fold.module.scss';
import { cx } from '@/shell/h.js';
import { fetchThreadConversation, getCachedThreadConversation } from '@/timeline/thread-conversation-cache.js';

const EXPAND_DURATION_MS = 480;
const COLLAPSE_DURATION_MS = 380;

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
	const [animProgress, setAnimProgress] = useState(0);
	const [spineScale, setSpineScale] = useState(0);
	const [morphItems, setMorphItems] = useState<MorphItem[]>([]);
	const [maskedAvatarIndices, setMaskedAvatarIndices] = useState<Set<number>>(() => new Set());

	const motionRef = useRef<PakkiMotionHandle | null>(null);
	const runTokenRef = useRef(0);
	const currentHeightRef = useRef(0);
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

	const cancelMotion = useCallback(() => {
		if (motionRef.current) {
			motionRef.current.cancel();
			motionRef.current = null;
		}
	}, []);

	const settleImmediate = useCallback((nextExpanded: boolean) => {
		runTokenRef.current++;
		pendingOpenStartRef.current = false;
		cancelMotion();
		animatingRef.current = false;
		expandedRef.current = nextExpanded;
		setAnimating(false);
		setMorphItems([]);
		setMaskedAvatarIndices(new Set());
		setExpanded(nextExpanded);
		setNotesMounted(nextExpanded);
		setAnimProgress(nextExpanded ? 1 : 0);
		setSpineScale(nextExpanded ? 1 : 0);
		currentHeightRef.current = nextExpanded && middleInnerEl.current ? middleInnerEl.current.scrollHeight : 0;
		if (middleWrapEl.current) {
			middleWrapEl.current.style.height = '';
		}
		onLineProgress?.({ connected: nextExpanded, scale: nextExpanded ? 1 : 0 });
	}, [cancelMotion, onLineProgress]);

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

	const runTransition = useCallback((expanding: boolean, planOverride?: MeasuredDotsPlan | null) => {
		const wrapEl = middleWrapEl.current;
		const innerEl = middleInnerEl.current;
		if (!wrapEl || !innerEl || !shouldAnimatePakki()) {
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

		const fromP = animatingRef.current ? animProgress : (expanding ? 0 : 1);
		const toP = expanding ? 1 : 0;
		const fromH = animatingRef.current
			? currentHeightRef.current
			: (expanding ? 0 : wrapEl.getBoundingClientRect().height || plan.totalHeight);
		const toH = expanding ? plan.totalHeight : 0;

		animatingRef.current = true;
		expandedRef.current = expanding;
		setAnimating(true);
		setExpanded(expanding);
		setNotesMounted(true);
		setMaskedAvatarIndices(new Set(plan.targets.map((_, idx) => idx)));
		wrapEl.style.height = `${fromH.toFixed(1)}px`;

		motionRef.current = runPakkiTween({
			durationMs: expanding ? EXPAND_DURATION_MS : COLLAPSE_DURATION_MS,
			from: 0,
			to: 1,
			easing: easeOutCubic,
			onUpdate: (easedT) => {
				if (token !== runTokenRef.current || !stageWrapEl.current?.isConnected) {
					cancelMotion();
					return;
				}
				const curP = lerp(fromP, toP, easedT);
				const curH = lerp(fromH, toH, easedT);
				currentHeightRef.current = curH;
				setAnimProgress(curP);
				if (middleWrapEl.current) {
					middleWrapEl.current.style.height = `${curH.toFixed(1)}px`;
				}
				setSpineScale(clamp((curP - 0.14) / 0.56, 0, 1));
				onLineProgress?.({
					connected: curP > 0.001,
					scale: clamp(curP / 0.45, 0, 1),
				});
				setMorphItems(buildMorphFrame(plan, curP, curH));
			},
			onComplete: () => {
				if (token === runTokenRef.current) {
					settleImmediate(expanding);
				}
			},
		});
	}, [animProgress, cancelMotion, measureExpansionPlan, onLineProgress, settleImmediate]);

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
						style={{ transform: `scaleY(${spineScale.toFixed(4)})` }}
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

			{morphItems.length > 0 && (
				<div className={styles.morphLayer} data-pakki-thread-morph="true" aria-hidden="true">
					{morphItems.map((item) => (
						item.kind === 'avatar' ? (
							<div
								key={`av-${item.index}`}
								data-pakki-thread-morph-avatar="true"
								className={styles.morphAvatarItem}
								style={{
									width: `${item.targetSize}px`,
									height: `${item.targetSize}px`,
									left: `${item.centerX - item.targetSize / 2}px`,
									transform: `translate3d(0, ${(item.currentCenterY - item.targetSize / 2).toFixed(2)}px, 0) scale(${item.scale.toFixed(4)})`,
									borderRadius: item.borderRadius,
								}}
							>
								<span className={styles.morphDotCore} style={{ opacity: item.dotOpacity.toFixed(3) }} />
								{item.avatarUrl && (
									<img
										src={item.avatarUrl}
										alt=""
										className={styles.morphAvatarImg}
										style={{ opacity: item.imgOpacity.toFixed(3), borderRadius: item.borderRadius }}
									/>
								)}
							</div>
						) : (
							<div
								key={`ln-${item.index}`}
								data-pakki-thread-morph-line="true"
								className={styles.morphLineItem}
								style={{
									left: `${item.centerX - 1.75}px`,
									width: `${item.width.toFixed(2)}px`,
									height: `${item.height.toFixed(2)}px`,
									transform: `translate3d(${((3.5 - item.width) / 2).toFixed(2)}px, ${item.top.toFixed(2)}px, 0)`,
									opacity: item.opacity.toFixed(3),
								}}
							/>
						)
					))}
				</div>
			)}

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
						{displayNotes.map((mid, idx) => {
							const p = animating ? clamp((animProgress - idx * 0.05) / 0.85, 0, 1) : 1;
							const rowStyle = animating
								? { opacity: p.toFixed(3), transform: `translate3d(0, ${((1 - p) * -6).toFixed(2)}px, 0)` }
								: undefined;
							return (
								<div key={mid.id} style={rowStyle}>
									<NoteSub
										note={mid}
										embedded
										nested
										threadContinue
										hideReplyIcon
										hideAvatar={maskedAvatarIndices.has(idx)}
										data-pakki-thread-middle-note="true"
									/>
								</div>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
});
