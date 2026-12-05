/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { notePage } from '@@/js/note.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { formatPakkiCopy } from '../core/pakki-copy.js';
import { easeOutQuart, lerp, runPakkiTween } from '../core/pakki-motion.js';
import type { PakkiMotionHandle } from '../core/pakki-motion.js';
import { cx, Fragment, h } from '../shell/h.js';
import type { PakkiThreadDisplayNode } from '../timeline/pakki-thread-budget.js';
import { PakkiNote } from './PakkiNote.js';
import { PakkiNoteSub } from './PakkiNoteSub.js';
import { PakkiThreadFold } from './PakkiThreadFold.js';
import { usePakkiNoteContext, usePakkiShouldAnimate } from './note-context.js';
import { applyPakkiThreadLineDomStyle } from './pakki-note-actions.js';
import styles from './pakki-thread-branch.module.scss';

const SIBLINGS_EXPAND_MS = 340;
const SIBLINGS_COLLAPSE_MS = 280;

function hasNodeFoldAbove(target: PakkiThreadDisplayNode): boolean {
	return target.inlineCollapsedAbove.length > 0 || (target.hasCollapsedGapAbove && Boolean(target.gapFetchNoteId));
}

export type PakkiThreadBranchProps = {
	node: PakkiThreadDisplayNode;
	isRoot?: boolean;
	mock?: boolean;
	onLeadingGapLine?: (payload: { connected: boolean; scale: number }) => void;
};

export function PakkiThreadBranch({
	node,
	isRoot = false,
	mock = false,
	onLeadingGapLine,
}: PakkiThreadBranchProps): ReactNode {
	const bridge = useOptionalPakkiBridge();
	const noteCtx = usePakkiNoteContext();
	const useAnimation = usePakkiShouldAnimate();

	const branchRootRef = useRef<HTMLDivElement | null>(null);
	const parentSubLineRef = useRef<HTMLDivElement | null>(null);
	const collapsedWrapRef = useRef<HTMLDivElement | null>(null);
	const collapsedInnerRef = useRef<HTMLDivElement | null>(null);

	const [leadingChildLine, setLeadingChildLine] = useState<{ connected: boolean; scale: number }>({
		connected: false,
		scale: 0,
	});
	const [siblingsExpanded, setSiblingsExpanded] = useState(false);
	const [siblingsMounted, setSiblingsMounted] = useState(false);
	const [siblingsAnimating, setSiblingsAnimating] = useState(false);

	const siblingsMotionRef = useRef<PakkiMotionHandle | null>(null);
	const siblingsTokenRef = useRef(0);
	const currentSiblingsHeightRef = useRef(0);
	const lastMeasuredSiblingsHeightRef = useRef(0);
	const pendingMountExpandRef = useRef(false);

	const siblingsExpandedRef = useRef(siblingsExpanded);
	siblingsExpandedRef.current = siblingsExpanded;
	const siblingsMountedRef = useRef(siblingsMounted);
	siblingsMountedRef.current = siblingsMounted;
	const siblingsAnimatingRef = useRef(siblingsAnimating);
	siblingsAnimatingRef.current = siblingsAnimating;

	const hasSelfFoldAbove = hasNodeFoldAbove(node);
	const excludeForSelfFold = useMemo(() => {
		const ids = [node.note.id];
		if (node.gapUpperBoundId) ids.push(node.gapUpperBoundId);
		return ids;
	}, [node.gapUpperBoundId, node.note.id]);

	const showParallelBlock = node.children.length > 1 || node.collapsedSiblings.length > 0;
	const singleChild = !showParallelBlock && node.children.length === 1 ? node.children[0] : null;
	const singleChildHasFold = Boolean(singleChild && hasNodeFoldAbove(singleChild));

	const collapsedSiblingsKey = useMemo(
		() => node.collapsedSiblings.map((s) => s.note.id).join(','),
		[node.collapsedSiblings],
	);

	const showLineBelow = useMemo(() => {
		if (showParallelBlock) return true;
		if (!singleChild) return false;
		if (singleChildHasFold) {
			return leadingChildLine.connected;
		}
		return true;
	}, [leadingChildLine.connected, showParallelBlock, singleChild, singleChildHasFold]);

	const lineScaleBelow = singleChildHasFold ? leadingChildLine.scale : 1;

	const resolveOwnThreadLineEl = useCallback((): HTMLElement | null => {
		if (parentSubLineRef.current) return parentSubLineRef.current;
		return branchRootRef.current?.querySelector<HTMLElement>(':scope > div > article > div > [data-pakki-thread-line="true"]') ?? null;
	}, []);

	const onLeadingChildGapLine = useCallback((payload: { connected: boolean; scale: number }) => {
		const lineEl = resolveOwnThreadLineEl();
		if (lineEl) {
			applyPakkiThreadLineDomStyle(lineEl, payload.scale);
			if (payload.scale <= 0.001 || payload.scale >= 0.999) {
				setLeadingChildLine(payload);
			}
			return;
		}
		setLeadingChildLine(payload);
	}, [resolveOwnThreadLineEl]);

	const onSelfGapLine = useCallback((payload: { connected: boolean; scale: number }) => {
		onLeadingGapLine?.(payload);
	}, [onLeadingGapLine]);

	const cancelSiblingsMotion = useCallback(() => {
		if (siblingsMotionRef.current) {
			siblingsMotionRef.current.cancel();
			siblingsMotionRef.current = null;
		}
	}, []);

	const clearSiblingsInlineStyle = useCallback(() => {
		const el = collapsedWrapRef.current;
		if (!el) return;
		el.style.height = '';
		el.style.opacity = '';
	}, []);

	const settleSiblingsImmediate = useCallback((nextExpanded: boolean) => {
		siblingsTokenRef.current += 1;
		cancelSiblingsMotion();
		pendingMountExpandRef.current = false;
		siblingsAnimatingRef.current = false;
		siblingsExpandedRef.current = nextExpanded;
		siblingsMountedRef.current = nextExpanded;
		setSiblingsAnimating(false);
		setSiblingsExpanded(nextExpanded);
		setSiblingsMounted(nextExpanded);
		currentSiblingsHeightRef.current = nextExpanded && collapsedInnerRef.current
			? collapsedInnerRef.current.scrollHeight
			: 0;
		clearSiblingsInlineStyle();
	}, [cancelSiblingsMotion, clearSiblingsInlineStyle]);

	const runSiblingsTransition = useCallback((expanding: boolean) => {
		const wrapEl = collapsedWrapRef.current;
		const innerEl = collapsedInnerRef.current;
		if (!wrapEl || !innerEl || !useAnimation) {
			settleSiblingsImmediate(expanding);
			return;
		}

		const measuredHeight = Math.max(lastMeasuredSiblingsHeightRef.current, innerEl.scrollHeight);
		if (measuredHeight <= 0) {
			settleSiblingsImmediate(expanding);
			return;
		}
		lastMeasuredSiblingsHeightRef.current = measuredHeight;

		const token = ++siblingsTokenRef.current;
		cancelSiblingsMotion();

		const isCurrentlyAnimating = siblingsAnimatingRef.current;
		const fromH = isCurrentlyAnimating
			? currentSiblingsHeightRef.current
			: (expanding ? 0 : (wrapEl.getBoundingClientRect().height || measuredHeight));
		const toH = expanding ? measuredHeight : 0;
		const fromOpacity = Number.parseFloat(wrapEl.style.opacity || (expanding ? '0' : '1'));
		const startOpacity = Number.isFinite(fromOpacity) ? fromOpacity : (expanding ? 0 : 1);
		const targetOpacity = expanding ? 1 : 0;

		siblingsAnimatingRef.current = true;
		siblingsExpandedRef.current = expanding;
		siblingsMountedRef.current = true;
		setSiblingsAnimating(true);
		setSiblingsExpanded(expanding);
		setSiblingsMounted(true);

		wrapEl.style.height = `${fromH.toFixed(1)}px`;
		wrapEl.style.opacity = startOpacity.toFixed(3);

		siblingsMotionRef.current = runPakkiTween({
			durationMs: expanding ? SIBLINGS_EXPAND_MS : SIBLINGS_COLLAPSE_MS,
			from: 0,
			to: 1,
			easing: easeOutQuart,
			onUpdate: (eased) => {
				if (token !== siblingsTokenRef.current || !collapsedWrapRef.current?.isConnected) {
					cancelSiblingsMotion();
					return;
				}
				const nextH = lerp(fromH, toH, eased);
				const nextOpacity = lerp(startOpacity, targetOpacity, eased);
				currentSiblingsHeightRef.current = nextH;
				collapsedWrapRef.current.style.height = `${nextH.toFixed(1)}px`;
				collapsedWrapRef.current.style.opacity = nextOpacity.toFixed(3);
			},
			onComplete: () => {
				if (token === siblingsTokenRef.current) {
					settleSiblingsImmediate(expanding);
				}
			},
		});
	}, [cancelSiblingsMotion, settleSiblingsImmediate, useAnimation]);

	const toggleCollapsedSiblings = useCallback(() => {
		if (node.collapsedSiblings.length === 0) return;

		if (siblingsExpandedRef.current) {
			if (!siblingsAnimatingRef.current && collapsedInnerRef.current) {
				lastMeasuredSiblingsHeightRef.current = Math.max(0, collapsedInnerRef.current.scrollHeight);
			}
			runSiblingsTransition(false);
			return;
		}

		if (siblingsAnimatingRef.current && siblingsMountedRef.current) {
			runSiblingsTransition(true);
			return;
		}

		if (!useAnimation) {
			settleSiblingsImmediate(true);
			return;
		}

		pendingMountExpandRef.current = true;
		siblingsMountedRef.current = true;
		setSiblingsMounted(true);
	}, [node.collapsedSiblings.length, runSiblingsTransition, settleSiblingsImmediate, useAnimation]);

	useLayoutEffect(() => {
		if (!siblingsMounted || !pendingMountExpandRef.current) return;
		pendingMountExpandRef.current = false;
		if (!useAnimation) {
			settleSiblingsImmediate(true);
			return;
		}
		if (collapsedInnerRef.current) {
			lastMeasuredSiblingsHeightRef.current = Math.max(0, collapsedInnerRef.current.scrollHeight);
		}
		runSiblingsTransition(true);
	}, [runSiblingsTransition, settleSiblingsImmediate, siblingsMounted, useAnimation]);

	const lastSiblingsKeyRef = useRef(collapsedSiblingsKey);
	useEffect(() => {
		if (lastSiblingsKeyRef.current !== collapsedSiblingsKey) {
			lastSiblingsKeyRef.current = collapsedSiblingsKey;
			lastMeasuredSiblingsHeightRef.current = 0;
			settleSiblingsImmediate(false);
		}
	}, [collapsedSiblingsKey, settleSiblingsImmediate]);

	useEffect(() => {
		const unsub = noteCtx?.subscribeRouteChange?.(() => {
			if (siblingsAnimatingRef.current) {
				settleSiblingsImmediate(siblingsExpandedRef.current);
			}
		});
		return () => {
			unsub?.();
			cancelSiblingsMotion();
		};
	}, [cancelSiblingsMotion, noteCtx, settleSiblingsImmediate]);

	const siblingsToggleLabel = formatPakkiCopy(
		siblingsExpanded ? 'collapseMoreBranches' : 'expandMoreBranches',
		node.collapsedSiblings.length,
	);
	const fullDiscussionLabel = formatPakkiCopy('viewFullDiscussion', node.fullThreadNoteCount);
	const noteUrl = notePage(node.note);

	const navigatePath = (path: string, ev: ReactMouseEvent<HTMLAnchorElement>) => {
		ev.stopPropagation();
		if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
			if (noteCtx?.onNavigate) {
				noteCtx.onNavigate(path);
			} else if (bridge) {
				bridge.actions.navigate(path);
			}
		}
	};

	return h('div', {
		ref: branchRootRef,
		className: styles.branchRoot,
		'data-pakki-thread-node': node.note.id,
	},
	hasSelfFoldAbove && h(PakkiThreadFold, {
		fetchNoteId: node.gapFetchNoteId,
		upperBoundId: node.gapUpperBoundId,
		lowerBoundId: node.note.id,
		inlineNotes: node.inlineCollapsedAbove,
		excludeIds: excludeForSelfFold,
		mock,
		onLineProgress: onSelfGapLine,
	}),
	node.isPageReply
		? h(PakkiNote, {
			note: node.note,
			embeddedInThread: true,
			threadContinue: showLineBelow || singleChildHasFold,
			threadLineScale: lineScaleBelow,
			withHardMute: true,
			mock,
		})
		: h(PakkiNoteSub, {
			note: node.note,
			className: cx(styles.subNode, (!isRoot || hasSelfFoldAbove) && styles.subNodeNested),
			threadContinue: showLineBelow,
			threadLineScale: lineScaleBelow,
			hasFoldBelow: singleChildHasFold,
			hideReplyIcon: true,
			mock,
			threadLineRef: parentSubLineRef,
			dataPakkiThreadRoot: isRoot ? 'true' : undefined,
		}),
	singleChild
		? h(PakkiThreadBranch, {
			node: singleChild,
			isRoot: false,
			mock,
			onLeadingGapLine: onLeadingChildGapLine,
		})
		: showParallelBlock
			? h('div', {
				className: styles.parallelBranches,
				'data-pakki-thread-branches': 'true',
			},
			node.children.map((child) => h('div', {
				key: child.note.id,
				className: styles.parallelBranchItem,
				'data-pakki-thread-branch-item': 'true',
				'data-pakki-has-fold': hasNodeFoldAbove(child) ? 'true' : undefined,
			},
			h(PakkiThreadBranch, {
				node: child,
				isRoot: false,
				mock,
			}),
			)),
			node.collapsedSiblings.length > 0 && h(Fragment, null,
				h('div', {
					className: styles.parallelBranchToggle,
					'data-pakki-thread-siblings-toggle-row': 'true',
				},
				h('button', {
					type: 'button',
					className: cx(styles.branchActionBtn, styles.branchCountBtn, siblingsExpanded && styles.branchCountBtnExpanded),
					'data-pakki-thread-siblings-toggle': 'true',
					'aria-expanded': siblingsExpanded,
					'aria-label': siblingsToggleLabel,
					title: siblingsToggleLabel,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						ev.stopPropagation();
						toggleCollapsedSiblings();
					},
				},
				h('i', { className: cx('ti ti-git-branch', styles.branchActionIcon), 'aria-hidden': true }),
				h('span', { className: styles.branchActionCount }, node.collapsedSiblings.length),
				),
				),
				siblingsMounted && h('div', {
					ref: collapsedWrapRef,
					className: cx(styles.parallelCollapsedWrap, siblingsAnimating && styles.parallelCollapsedAnimating),
					'data-pakki-thread-collapsed-siblings': 'true',
					'data-expanded': siblingsExpanded ? 'true' : 'false',
					inert: !siblingsExpanded && !siblingsAnimating ? true : undefined,
				},
				h('div', { ref: collapsedInnerRef, className: styles.parallelCollapsedInner },
					node.collapsedSiblings.map((sibling) => h('div', {
						key: sibling.note.id,
						className: styles.parallelBranchItem,
						'data-pakki-thread-branch-item': 'true',
						'data-pakki-thread-collapsed-sibling-item': 'true',
						'data-pakki-has-fold': hasNodeFoldAbove(sibling) ? 'true' : undefined,
					},
					h(PakkiThreadBranch, {
						node: sibling,
						isRoot: false,
						mock,
					}),
					)),
				),
				),
			),
			)
			: node.truncatedDescendantCount > 0
				? h('div', {
					className: styles.fullDiscussionRow,
					'data-pakki-thread-depth-cap': 'true',
				},
				h('div', { className: styles.fullDiscussionDots, 'aria-hidden': true },
					h('span', null),
					h('span', null),
					h('span', null),
				),
				h('a', {
					href: noteUrl,
					className: styles.branchActionBtn,
					'data-pakki-thread-full-discussion': 'true',
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigatePath(noteUrl, ev),
				},
				h('span', null, fullDiscussionLabel),
				h('i', { className: 'ti ti-chevron-right', 'aria-hidden': true }),
				),
				)
				: null,
	);
}
