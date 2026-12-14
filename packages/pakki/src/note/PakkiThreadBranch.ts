/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { notePage } from '@@/js/note.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { easeOutCubic, remapProgress } from '../core/pakki-motion.js';
import { cx, Fragment, h } from '../shell/h.js';
import { capturePakkiThreadDiscussion } from '../ui/pakki-note-motion.js';
import { PakkiNote } from './PakkiNote.js';
import { PakkiNoteSub } from './PakkiNoteSub.js';
import { PakkiThreadFold } from './PakkiThreadFold.js';
import { usePakkiNoteContext } from './note-context.js';
import { applyPakkiThreadLineDomStyle } from './pakki-note-actions.js';
import { evaluatePakkiThreadRevealHeight } from './pakki-thread-morph.js';
import { usePakkiThreadReveal } from './use-pakki-thread-reveal.js';
import actionStyles from './pakki-thread-action.module.scss';
import styles from './pakki-thread-branch.module.scss';
import type { PakkiThreadDisplayNode } from '../timeline/pakki-thread-budget.js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

const ThreadNote = memo(PakkiNote);
const ChildBranch = memo(PakkiThreadBranch);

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

	const branchRootRef = useRef<HTMLDivElement | null>(null);
	const parentSubLineRef = useRef<HTMLDivElement | null>(null);

	const [leadingChildLine, setLeadingChildLine] = useState<{ connected: boolean; scale: number }>({
		connected: false,
		scale: 0,
	});

	const hasSelfFoldAbove = hasNodeFoldAbove(node);
	const excludeForSelfFold = useMemo(() => {
		const ids = [node.note.id];
		if (node.gapUpperBoundId) ids.push(node.gapUpperBoundId);
		return ids;
	}, [node.gapUpperBoundId, node.note.id]);

	const showParallelBlock = node.children.length > 1 || node.collapsedSiblings.length > 0;
	const singleChild = !showParallelBlock && node.children.length === 1 ? node.children[0] : null;
	const singleChildHasFold = Boolean(singleChild && hasNodeFoldAbove(singleChild));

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
			if (payload.scale > 0.001 && payload.scale < 0.999) return;
		}
		setLeadingChildLine(prev => prev.scale === payload.scale && prev.connected === payload.connected ? prev : payload);
	}, [resolveOwnThreadLineEl]);

	const noteUrl = notePage(node.note);

	const navigatePath = (path: string, ev: ReactMouseEvent<HTMLAnchorElement>) => {
		ev.stopPropagation();
		if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			if (!mock) capturePakkiThreadDiscussion(ev.currentTarget, node.note, ev.detail === 0);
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
		onLineProgress: onLeadingGapLine,
	}),
	node.isPageReply
		? h(ThreadNote, {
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
		? h(ChildBranch, {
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
			h(ChildBranch, {
				node: child,
				isRoot: false,
				mock,
			}),
			)),
			node.collapsedSiblings.length > 0 && h(PakkiThreadSiblings, { siblings: node.collapsedSiblings, mock }),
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
					className: actionStyles.action,
					'data-pakki-thread-full-discussion': 'true',
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigatePath(noteUrl, ev),
				},
				h('span', null, (() => {
					const replyCount = Math.max(0, Math.floor(node.truncatedDescendantCount));
					return replyCount === 1
						? pakkiI18n.ts._pakki.viewBranchRepliesOne
						: pakkiI18n.tsx._pakki.viewBranchReplies({ n: replyCount });
				})()),
				h('i', { className: 'ti ti-chevron-right', 'aria-hidden': true }),
				),
				)
				: null,
	);
}

function PakkiThreadSiblings({ siblings, mock }: { siblings: PakkiThreadDisplayNode[]; mock: boolean }) {
	const identity = siblings.map(sibling => sibling.note.id).join(',');
	const getNotes = () => siblings.slice(0, 4).map(child => child.note);
	const { expanded, animating, mounted, toggle, rowRef, wrapRef, innerRef, pressProps } = usePakkiThreadReveal(identity, getNotes, inner => {
		const rail = rowRef.current;
		const rows = Array.from(inner.children, row => ({
			content: row.firstElementChild as HTMLElement,
			avatar: row.querySelector<HTMLElement>('[data-pakki-thread-avatar]'),
		}));
		return {
			frame(progress) {
				rail?.style.setProperty('--line-progress', String(0.5 + 0.5 * easeOutCubic(progress * 6)));
				for (const [idx, { content, avatar }] of rows.entries()) {
					const delay = Math.min(idx, 5) * 0.08;
					const begin = easeOutCubic(remapProgress(progress, delay, delay + 0.52));
					const text = easeOutCubic(remapProgress(progress, delay + 0.08, delay + 0.60));
					content.style.opacity = begin.toFixed(3);
					content.style.translate = `0 ${((text - 1) * 9).toFixed(2)}px`;
					if (avatar) {
						avatar.style.scale = String(0.6 + 0.4 * begin);
						avatar.style.translate = `${((begin - 1) * 12).toFixed(2)}px 0`;
					}
				}
				return evaluatePakkiThreadRevealHeight(progress);
			},
			clear() {
				rail?.style.removeProperty('--line-progress');
				for (const { content, avatar } of rows) {
					content.style.opacity = '';
					content.style.translate = '';
					if (avatar) {
						avatar.style.scale = '';
						avatar.style.translate = '';
					}
				}
			},
		};
	});
	const siblingCount = Math.max(0, Math.floor(siblings.length));
	const label = expanded
		? (siblingCount === 1 ? pakkiI18n.ts._pakki.collapseMoreBranchesOne : pakkiI18n.tsx._pakki.collapseMoreBranches({ n: siblingCount }))
		: (siblingCount === 1 ? pakkiI18n.ts._pakki.expandMoreBranchesOne : pakkiI18n.tsx._pakki.expandMoreBranches({ n: siblingCount }));

	return h(Fragment, null,
		h('div', {
			ref: rowRef,
			className: styles.parallelBranchToggle,
			'data-expanded': expanded,
			'data-pakki-thread-siblings-toggle-row': 'true',
		},
		h('button', {
			type: 'button',
			...pressProps,
			className: actionStyles.action,
			'data-pakki-thread-siblings-toggle': 'true',
			'aria-expanded': expanded,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				toggle();
			},
		},
		h('i', { className: 'ti ti-git-branch', 'aria-hidden': true }),
		h('span', null, label),
		)),
		mounted && h('div', {
			ref: wrapRef,
			className: cx(styles.parallelCollapsedWrap, animating && styles.parallelCollapsedAnimating),
			'data-pakki-thread-collapsed-siblings': 'true',
			'data-expanded': expanded,
			inert: animating || undefined,
		},
		h('div', { ref: innerRef, className: styles.parallelCollapsedInner },
			siblings.map(sibling => h('div', {
				key: sibling.note.id,
				className: styles.parallelBranchItem,
				'data-pakki-thread-branch-item': 'true',
				'data-pakki-thread-collapsed-sibling-item': 'true',
				'data-pakki-has-fold': hasNodeFoldAbove(sibling) ? 'true' : undefined,
			},
			h(ChildBranch, { node: sibling, isRoot: false, mock }),
			)),
		)),
	);
}
