/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useRef, useState } from 'react';
import { usePakkiCopy, usePakkiRouter } from '../../core/context.js';
import { useHeightCollapse } from '../motion/useHeightCollapse.js';
import { NoteCard } from '../note/NoteCard.js';
import styles from './thread.module.scss';
import { ThreadFold } from './ThreadFold.js';
import type { PakkiThreadDisplayNode } from '../../core/thread-budget.js';

export function ThreadBranch(props: {
	branches: readonly PakkiThreadDisplayNode[];
	rootNoteId: string;
	fullThreadNoteCount: number;
	truncatedDescendantCount: number;
	collapsedSiblings?: readonly PakkiThreadDisplayNode[];
	skipNoteIds?: ReadonlySet<string>;
}) {
	const { store: router } = usePakkiRouter();
	const { t, format } = usePakkiCopy();
	const [showExtraSiblings, setShowExtraSiblings] = useState(false);
	const extraWrapRef = useRef<HTMLDivElement | null>(null);
	const extraCollapse = useHeightCollapse({
		containerEl: extraWrapRef,
		collapsedHeight: () => 0,
		expandDurationMs: 340,
		collapseDurationMs: 280,
	});

	const hasCollapsedSiblings = Boolean(props.collapsedSiblings && props.collapsedSiblings.length > 0);
	const hasExtraSectionBelowBranches = (hasCollapsedSiblings && showExtraSiblings) || hasCollapsedSiblings || props.truncatedDescendantCount > 0;

	return (
		<div className={styles.branchList}>
			{props.branches.map((branch, idx) => {
				const isLastMainBranch = idx === props.branches.length - 1;
				const hasFooterAfterThis = !isLastMainBranch || hasExtraSectionBelowBranches;
				const hasSubChildren = branch.children.length > 0 || branch.collapsedSiblings.length > 0 || branch.truncatedDescendantCount > 0;

				return (
					<div
						key={branch.note.id}
						className={styles.branchRow}
						data-pakki-thread-branch="true"
						data-branch-last={!hasFooterAfterThis ? 'true' : 'false'}
					>
						<div className={styles.branchTrack} aria-hidden="true">
							{hasFooterAfterThis ? (
								<div className={styles.branchSpineContinues} data-pakki-thread-spine="true" />
							) : null}
							<div className={styles.branchElbow} data-pakki-thread-elbow="true" />
						</div>

						<div className={styles.branchContent}>
							<ThreadFold
								inlineNotes={branch.inlineCollapsedAbove}
								hasCollapsedGapAbove={branch.hasCollapsedGapAbove}
								gapFetchNoteId={branch.gapFetchNoteId}
								gapUpperBoundId={branch.gapUpperBoundId}
								skipNoteIds={props.skipNoteIds}
								compact
							/>

							<div className={styles.branchChildStemWrap}>
								{hasSubChildren ? (
									<div className={styles.branchInnerStem} data-pakki-thread-spine="true" aria-hidden="true" />
								) : null}
								<NoteCard note={branch.note} compact embedded hideReplyHeader />
							</div>

							{hasSubChildren ? (
								<div className={styles.nestedBranchIndent}>
									<ThreadBranch
										branches={branch.children}
										collapsedSiblings={branch.collapsedSiblings}
										rootNoteId={props.rootNoteId}
										fullThreadNoteCount={props.fullThreadNoteCount}
										truncatedDescendantCount={branch.truncatedDescendantCount}
										skipNoteIds={props.skipNoteIds}
									/>
								</div>
							) : null}
						</div>
					</div>
				);
			})}

			{hasCollapsedSiblings ? (
				<div
					ref={extraWrapRef}
					style={showExtraSiblings ? undefined : { height: '0px', overflow: 'hidden' }}
				>
					{showExtraSiblings ? (
						<ThreadBranch
							branches={props.collapsedSiblings!}
							rootNoteId={props.rootNoteId}
							fullThreadNoteCount={props.fullThreadNoteCount}
							truncatedDescendantCount={0}
							skipNoteIds={props.skipNoteIds}
						/>
					) : null}
				</div>
			) : null}

			{hasCollapsedSiblings ? (
				<div className={styles.threadActionRow}>
					<div className={styles.branchTrack} aria-hidden="true">
						{props.truncatedDescendantCount > 0 ? <div className={styles.branchSpineContinues} /> : null}
						<div className={styles.branchElbow} />
					</div>
					<button
						type="button"
						className={styles.threadActionBtn}
						data-pakki-show-more-branches="true"
						onClick={() => {
							extraCollapse.toggle({
								currentlyExpanded: showExtraSiblings,
								onStateChange: setShowExtraSiblings,
							});
						}}
					>
						<i className={`ti ${showExtraSiblings ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true" />
						<span>
							{showExtraSiblings
								? format('hideMoreBranches', { count: props.collapsedSiblings!.length })
								: format('showMoreBranches', { count: props.collapsedSiblings!.length })}
						</span>
					</button>
				</div>
			) : null}

			{props.truncatedDescendantCount > 0 ? (
				<div className={styles.threadActionRow}>
					<div className={styles.branchTrack} aria-hidden="true">
						<div className={styles.branchElbow} />
					</div>
					<button
						type="button"
						className={styles.threadActionBtn}
						data-pakki-view-full-thread="true"
						onClick={() => router.navigate(`/notes/${props.rootNoteId}`, 'push')}
					>
						<i className="ti ti-arrow-up-right" aria-hidden="true" />
						<span>{format('viewFullThread', { count: props.fullThreadNoteCount })}</span>
						<span aria-hidden="true">· {t('openDetail')}</span>
					</button>
				</div>
			) : null}
		</div>
	);
}
