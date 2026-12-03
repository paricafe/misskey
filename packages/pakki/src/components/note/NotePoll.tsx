/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import styles from './note-widgets.module.scss';
import type { entities } from 'misskey-js';

type PollData = NonNullable<entities.Note['poll']>;

export function NotePoll(props: {
	noteId: string;
	poll: PollData;
	onPollUpdated?: (poll: PollData) => void;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t, format } = usePakkiCopy();
	const [submitting, setSubmitting] = useState(false);

	const totalVotes = props.poll.choices.reduce((sum, c) => sum + c.votes, 0);
	const isExpired = props.poll.expiresAt != null && Date.parse(props.poll.expiresAt) <= Date.now();
	const hasVotedAny = props.poll.choices.some((c) => c.isVoted);
	const canShowResults = isExpired || hasVotedAny;

	const vote = async (choiceIndex: number) => {
		if (submitting || isExpired) return;
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		const target = props.poll.choices[choiceIndex];
		if (!target || target.isVoted || (!props.poll.multiple && hasVotedAny)) return;

		const prev = props.poll;
		const optimistic: PollData = {
			...prev,
			choices: prev.choices.map((c, idx) => (idx === choiceIndex ? { ...c, isVoted: true, votes: c.votes + 1 } : c)),
		};
		props.onPollUpdated?.(optimistic);
		setSubmitting(true);
		try {
			await session.getClient().request('notes/polls/vote', {
				noteId: props.noteId,
				choice: choiceIndex,
			});
		} catch (err) {
			props.onPollUpdated?.(prev);
			overlay.toast(err instanceof Error ? err.message : 'Vote failed', 'error');
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<div className={styles.pollCard} onClick={(ev) => ev.stopPropagation()}>
			{props.poll.choices.map((choice, idx) => {
				const pct = totalVotes > 0 ? Math.round((choice.votes / totalVotes) * 100) : 0;
				const disabled = isExpired || choice.isVoted || (!props.poll.multiple && hasVotedAny) || submitting;
				return (
					<button
						key={`${idx}-${choice.text}`}
						type="button"
						disabled={disabled}
						className={`${styles.pollOptionBtn} ${choice.isVoted ? styles.pollOptionVoted : ''}`}
						onClick={() => void vote(idx)}
					>
						{canShowResults ? (
							<span className={styles.pollFill} style={{ width: `${pct}%` }} aria-hidden="true" />
						) : null}
						<span className={styles.pollOptionText}>
							{choice.isVoted ? <i className="ti ti-check" aria-hidden="true" /> : null}
							<span>{choice.text}</span>
						</span>
						{canShowResults ? (
							<span className={styles.pollPercent}>{pct}%</span>
						) : null}
					</button>
				);
			})}
			<div className={styles.pollMeta}>
				<span>{format('pollTotalVotes', { count: totalVotes })}</span>
				{props.poll.multiple ? <span>{t('pollMultipleHint')}</span> : null}
				{isExpired ? <span>{t('pollEnded')}</span> : null}
			</div>
		</div>
	);
}
