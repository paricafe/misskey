/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { notePage } from '@@/js/note.js';
import { easeOutQuart, lerp, shouldAnimatePakki } from '@/core/motion.js';
import { formatPakkiCopy } from '@/core/pakki-copy.js';
import { navigateTo, subscribeRoute } from '@/core/router.js';
import { runLoopTween } from '@/motion/spring.js';
import { NoteCard } from '@/note/NoteCard.js';
import { NoteSub } from '@/note/NoteSub.js';
import styles from '@/note/thread-branch.module.scss';
import { ThreadFold } from '@/note/ThreadFold.js';
import { cx } from '@/shell/h.js';
import type { PakkiThreadDisplayNode } from '@/timeline/pakki-thread-budget.js';
import { Icon } from '@/ui/Icon.js';

const SIBLINGS_EXPAND_MS = 340;
const SIBLINGS_COLLAPSE_MS = 280;

function hasNodeFoldAbove(target: PakkiThreadDisplayNode): boolean {
	return target.inlineCollapsedAbove.length > 0 || (target.hasCollapsedGapAbove && Boolean(target.gapFetchNoteId));
}

export const ThreadBranch = memo(({
	node,
	isRoot = false,
	mock = false,
	sensitiveAllowed = true,
	leadingLineTargetRef,
	onLeadingGapLine,
}: {
	node: PakkiThreadDisplayNode;
	isRoot?: boolean;
	mock?: boolean;
	sensitiveAllowed?: boolean;
	leadingLineTargetRef?: RefObject<HTMLDivElement | null>;
	onLeadingGapLine?: (payload: { connected: boolean; scale: number }) => void;
}) => {
	const [leadingChildLine, setLeadingChildLine] = useState({ connected: false, scale: 0 });
	const leadingLineElRef = useRef<HTMLDivElement | null>(null);
	const [siblingsExpanded, setSiblingsExpanded] = useState(false);
	const [siblingsMounted, setSiblingsMounted] = useState(false);
	const [siblingsAnimating, setSiblingsAnimating] = useState(false);

	const collapsedWrapEl = useRef<HTMLDivElement | null>(null);
	const collapsedInnerEl = useRef<HTMLDivElement | null>(null);
	const stopSiblingsTweenRef = useRef<(() => void) | null>(null);
	const siblingsTokenRef = useRef(0);
	const currentSiblingsHeightRef = useRef(0);
	const lastMeasuredHeightRef = useRef(0);
	const pendingOpenStartRef = useRef(false);
	const expandedRef = useRef(siblingsExpanded);
	const animatingRef = useRef(siblingsAnimating);
	expandedRef.current = siblingsExpanded;
	animatingRef.current = siblingsAnimating;

	const hasSelfFoldAbove = hasNodeFoldAbove(node);
	const excludeForSelfFold = useMemo(() => {
		const ids = [node.note.id];
		if (node.gapUpperBoundId) ids.push(node.gapUpperBoundId);
		return ids;
	}, [node.gapUpperBoundId, node.note.id]);

	const showParallelBlock = node.children.length > 1 || node.collapsedSiblings.length > 0;
	const singleChild = !showParallelBlock && node.children.length === 1 ? node.children[0] : null;
	const collapsedSiblingsKey = useMemo(
		() => node.collapsedSiblings.map((s) => s.note.id).join(','),
		[node.collapsedSiblings],
	);

	const siblingsToggleLabel = formatPakkiCopy(
		siblingsExpanded ? 'collapseMoreBranches' : 'expandMoreBranches',
		node.collapsedSiblings.length,
	);
	const fullDiscussionLabel = formatPakkiCopy('viewFullDiscussion', node.fullThreadNoteCount);

	const singleChildHasFold = Boolean(singleChild && hasNodeFoldAbove(singleChild));
	const showLineBelow = showParallelBlock
		? true
		: singleChild
			? (singleChildHasFold ? leadingChildLine.connected : true)
			: false;
	const lineScaleBelow = singleChildHasFold ? leadingChildLine.scale : 1;

	const cancelSiblingsMotion = useCallback(() => {
		stopSiblingsTweenRef.current?.();
		stopSiblingsTweenRef.current = null;
	}, []);

	const settleSiblingsImmediate = useCallback((nextExpanded: boolean) => {
		siblingsTokenRef.current++;
		pendingOpenStartRef.current = false;
		cancelSiblingsMotion();
		animatingRef.current = false;
		expandedRef.current = nextExpanded;
		setSiblingsAnimating(false);
		setSiblingsExpanded(nextExpanded);
		setSiblingsMounted(nextExpanded);
		currentSiblingsHeightRef.current = nextExpanded && collapsedInnerEl.current
			? collapsedInnerEl.current.scrollHeight
			: 0;
		if (collapsedWrapEl.current) {
			collapsedWrapEl.current.style.height = nextExpanded ? '' : '0px';
			collapsedWrapEl.current.style.opacity = nextExpanded ? '' : '0';
			const vItem = collapsedWrapEl.current.closest<HTMLElement>('[data-virtual-item]');
			if (vItem && vItem.dataset.pakkiAnimating === 'true') {
				delete vItem.dataset.pakkiAnimating;
				vItem.dispatchEvent(new CustomEvent('pakki:virtual-remeasure', { bubbles: true }));
			}
		}
	}, [cancelSiblingsMotion]);

	const runSiblingsTransition = useCallback((expanding: boolean) => {
		const wrapEl = collapsedWrapEl.current;
		const innerEl = collapsedInnerEl.current;
		if (!wrapEl || !innerEl || !shouldAnimatePakki()) {
			settleSiblingsImmediate(expanding);
			return;
		}
		const measured = Math.max(lastMeasuredHeightRef.current, innerEl.scrollHeight);
		if (measured <= 0) {
			settleSiblingsImmediate(expanding);
			return;
		}
		lastMeasuredHeightRef.current = measured;

		const token = ++siblingsTokenRef.current;
		cancelSiblingsMotion();
		const vItem = wrapEl.closest<HTMLElement>('[data-virtual-item]');
		if (vItem) vItem.dataset.pakkiAnimating = 'true';

		const fromH = animatingRef.current
			? currentSiblingsHeightRef.current
			: (expanding ? 0 : (wrapEl.getBoundingClientRect().height || measured));
		const toH = expanding ? measured : 0;
		const parsedOp = Number.parseFloat(wrapEl.style.opacity || (expanding ? '0' : '1'));
		const startOp = Number.isFinite(parsedOp) ? parsedOp : (expanding ? 0 : 1);
		const targetOp = expanding ? 1 : 0;

		animatingRef.current = true;
		expandedRef.current = expanding;
		setSiblingsAnimating(true);
		setSiblingsExpanded(expanding);
		setSiblingsMounted(true);
		wrapEl.style.height = `${fromH.toFixed(1)}px`;
		wrapEl.style.opacity = startOp.toFixed(3);

		stopSiblingsTweenRef.current = runLoopTween({
			durationMs: expanding ? SIBLINGS_EXPAND_MS : SIBLINGS_COLLAPSE_MS,
			from: 0,
			to: 1,
			easing: easeOutQuart,
			onWrite: (eased) => {
				if (token !== siblingsTokenRef.current || !collapsedWrapEl.current?.isConnected) {
					cancelSiblingsMotion();
					return;
				}
				const nextH = lerp(fromH, toH, eased);
				currentSiblingsHeightRef.current = nextH;
				collapsedWrapEl.current.style.height = `${nextH.toFixed(1)}px`;
				collapsedWrapEl.current.style.opacity = lerp(startOp, targetOp, eased).toFixed(3);
			},
			onComplete: () => {
				if (token === siblingsTokenRef.current) {
					settleSiblingsImmediate(expanding);
				}
			},
		});
	}, [cancelSiblingsMotion, settleSiblingsImmediate]);

	useEffect(() => {
		settleSiblingsImmediate(false);
		lastMeasuredHeightRef.current = 0;
	}, [collapsedSiblingsKey]);

	useEffect(() => {
		const unsub = subscribeRoute(() => {
			if (animatingRef.current) {
				settleSiblingsImmediate(expandedRef.current);
			}
		});
		return () => {
			unsub();
			cancelSiblingsMotion();
		};
	}, [cancelSiblingsMotion, settleSiblingsImmediate]);

	useLayoutEffect(() => {
		if (!siblingsMounted || !pendingOpenStartRef.current) return;
		pendingOpenStartRef.current = false;
		if (!shouldAnimatePakki()) {
			settleSiblingsImmediate(true);
			return;
		}
		if (collapsedInnerEl.current) {
			lastMeasuredHeightRef.current = Math.max(0, collapsedInnerEl.current.scrollHeight);
		}
		runSiblingsTransition(true);
	}, [runSiblingsTransition, settleSiblingsImmediate, siblingsMounted]);

	const toggleCollapsedSiblings = useCallback(() => {
		if (node.collapsedSiblings.length === 0) return;
		if (expandedRef.current) {
			if (!animatingRef.current && collapsedInnerEl.current) {
				lastMeasuredHeightRef.current = Math.max(0, collapsedInnerEl.current.scrollHeight);
			}
			runSiblingsTransition(false);
			return;
		}
		if (animatingRef.current && siblingsMounted) {
			runSiblingsTransition(true);
			return;
		}
		pendingOpenStartRef.current = true;
		setSiblingsMounted(true);
	}, [node.collapsedSiblings.length, runSiblingsTransition, siblingsMounted]);

	return (
		<div className={styles.branchRoot} data-pakki-thread-node={node.note.id}>
			{hasSelfFoldAbove && (
				<ThreadFold
					fetchNoteId={node.gapFetchNoteId}
					upperBoundId={node.gapUpperBoundId}
					lowerBoundId={node.note.id}
					inlineNotes={node.inlineCollapsedAbove}
					excludeIds={excludeForSelfFold}
					mock={mock}
					lineTargetRef={leadingLineTargetRef}
					onLineProgress={onLeadingGapLine}
				/>
			)}

			{node.isPageReply ? (
				<NoteCard
					note={node.note}
					embeddedInThread
					threadContinue={showLineBelow}
					threadLineScale={lineScaleBelow}
					hasFoldBelow={singleChildHasFold}
					threadLineRef={singleChildHasFold ? leadingLineElRef : undefined}
					withHardMute
					sensitiveAllowed={sensitiveAllowed}
					mock={mock}
				/>
			) : (
				<NoteSub
					note={node.note}
					className={cx(styles.subNode, (!isRoot || hasSelfFoldAbove) && styles.subNodeNested)}
					threadContinue={showLineBelow}
					threadLineScale={lineScaleBelow}
					hasFoldBelow={singleChildHasFold}
					threadLineRef={singleChildHasFold ? leadingLineElRef : undefined}
					hideReplyIcon
					embedded
					mock={mock}
					data-pakki-thread-root={isRoot ? 'true' : undefined}
				/>
			)}

			{singleChild ? (
				<ThreadBranch
					node={singleChild}
					isRoot={false}
					mock={mock}
					sensitiveAllowed={sensitiveAllowed}
					leadingLineTargetRef={singleChildHasFold ? leadingLineElRef : undefined}
					onLeadingGapLine={setLeadingChildLine}
				/>
			) : showParallelBlock ? (
				<div className={styles.parallelBranches} data-pakki-thread-branches="true">
					{node.children.map((child) => (
						<div
							key={child.note.id}
							className={styles.parallelBranchItem}
							data-pakki-thread-branch-item="true"
							data-pakki-has-fold={hasNodeFoldAbove(child) ? 'true' : undefined}
						>
							<ThreadBranch node={child} isRoot={false} mock={mock} sensitiveAllowed={sensitiveAllowed} />
						</div>
					))}
					{node.collapsedSiblings.length > 0 && (
						<>
							<div className={styles.parallelBranchToggle} data-pakki-thread-siblings-toggle-row="true">
								<button
									type="button"
									className={cx(styles.branchActionBtn, styles.branchCountBtn, siblingsExpanded && styles.branchCountBtnExpanded)}
									data-pakki-thread-siblings-toggle="true"
									aria-expanded={siblingsExpanded ? 'true' : 'false'}
									aria-label={siblingsToggleLabel}
									title={siblingsToggleLabel}
									onClick={(ev) => {
										ev.stopPropagation();
										toggleCollapsedSiblings();
									}}
								>
									<Icon name="git-branch" size={17} className={styles.branchActionIcon} />
									<span className={styles.branchActionCount}>{node.collapsedSiblings.length}</span>
								</button>
							</div>
							{siblingsMounted && (
								<div
									ref={collapsedWrapEl}
									className={cx(styles.parallelCollapsedWrap, siblingsAnimating && styles.parallelCollapsedAnimating)}
									data-pakki-thread-collapsed-siblings="true"
									data-expanded={siblingsExpanded ? 'true' : 'false'}
									inert={!siblingsExpanded && !siblingsAnimating ? true : undefined}
								>
									<div ref={collapsedInnerEl} className={styles.parallelCollapsedInner}>
										{node.collapsedSiblings.map((sibling) => (
											<div
												key={sibling.note.id}
												className={styles.parallelBranchItem}
												data-pakki-thread-branch-item="true"
												data-pakki-thread-collapsed-sibling-item="true"
												data-pakki-has-fold={hasNodeFoldAbove(sibling) ? 'true' : undefined}
											>
												<ThreadBranch node={sibling} isRoot={false} mock={mock} sensitiveAllowed={sensitiveAllowed} />
											</div>
										))}
									</div>
								</div>
							)}
						</>
					)}
				</div>
			) : node.truncatedDescendantCount > 0 ? (
				<div className={styles.fullDiscussionRow} data-pakki-thread-depth-cap="true">
					<div className={styles.fullDiscussionDots} aria-hidden="true">
						<span />
						<span />
						<span />
					</div>
					<a
						href={notePage(node.note)}
						className={styles.branchActionBtn}
						data-pakki-thread-full-discussion="true"
						onClick={(ev) => {
							ev.stopPropagation();
							if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
							ev.preventDefault();
							navigateTo(notePage(node.note));
						}}
					>
						<span>{fullDiscussionLabel}</span>
						<Icon name="chevron-right" size={14} />
					</a>
				</div>
			) : null}
		</div>
	);
});
