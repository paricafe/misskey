/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useMemo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { updateNoteEntity } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { alertDialog, confirmDialog } from '@/core/overlay.js';
import { getAccount } from '@/core/session.js';
import { Icon } from '@/ui/index.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import styles from '@/note/note-poll.module.scss';
import { useLowresTime } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';

export const NotePoll = memo(({
	noteId,
	poll,
	readOnly = false,
	author,
	emojiUrls,
	className,
}: {
	noteId: string;
	poll: NonNullable<Misskey.entities.Note['poll']>;
	readOnly?: boolean;
	author?: Misskey.entities.UserLite;
	emojiUrls?: Record<string, string>;
	className?: string;
}) => {
	const now = useLowresTime();
	const expiresAtTime = useMemo(
		() => (poll.expiresAt ? new Date(poll.expiresAt).getTime() : null),
		[poll.expiresAt],
	);
	const remaining = expiresAtTime == null ? -1 : Math.floor(Math.max(expiresAtTime - now, 0) / 1000);
	const total = useMemo(() => poll.choices.reduce((acc, c) => acc + c.votes, 0), [poll.choices]);
	const closed = poll.expiresAt != null && remaining <= 0;
	const isVoted = !poll.multiple && poll.choices.some((c) => c.isVoted);
	const [manualShowResult, setManualShowResult] = useState(false);
	const showResult = readOnly || isVoted || closed || manualShowResult;

	const timer = useMemo(() => {
		if (remaining <= 0) return '';
		const bucket = remaining >= 86400 ? 'remainingDays'
			: remaining >= 3600 ? 'remainingHours'
			: remaining >= 60 ? 'remainingMinutes'
			: 'remainingSeconds';
		return i18n.tsx._poll[bucket]({
			s: Math.floor(remaining % 60),
			m: Math.floor(remaining / 60) % 60,
			h: Math.floor(remaining / 3600) % 24,
			d: Math.floor(remaining / 86400),
		});
	}, [remaining]);

	const vote = useCallback(async (choiceIdx: number) => {
		if (readOnly || closed || isVoted) return;
		if (!getAccount()) return;
		const choice = poll.choices[choiceIdx];
		if (!choice || choice.isVoted) return;
		const ok = await confirmDialog(i18n.tsx.voteConfirm({ choice: choice.text }));
		if (!ok) return;
		try {
			await pakkiApi('notes/polls/vote', { noteId, choice: choiceIdx });
			updateNoteEntity(noteId, (cur) => {
				if (!cur.poll) return cur;
				return {
					...cur,
					poll: {
						...cur.poll,
						choices: cur.poll.choices.map((c, idx) => (
							idx === choiceIdx ? { ...c, votes: c.votes + 1, isVoted: true } : c
						)),
					},
				};
			});
			if (!poll.multiple) setManualShowResult(true);
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		}
	}, [closed, isVoted, noteId, poll.choices, poll.multiple, readOnly]);

	return (
		<div className={cx((closed || isVoted) && styles.done, className)}>
			<ul className={styles.choices}>
				{poll.choices.map((choice, idx) => {
					const disabled = readOnly || closed || isVoted || choice.isVoted;
					return (
						<li key={`${idx}-${choice.text}`} style={{ margin: 0, padding: 0 }}>
							<button
								type="button"
								disabled={disabled}
								className={styles.choice}
								style={{ width: '100%', textAlign: 'left', font: 'inherit', color: 'inherit' }}
								onClick={(ev) => {
									ev.stopPropagation();
									void vote(idx);
								}}
							>
								<div
									className={styles.bg}
									style={{ width: `${showResult && total > 0 ? (choice.votes / total) * 100 : 0}%` }}
								/>
								<span className={styles.fg}>
									{choice.isVoted && (
										<Icon name="check" style={{ marginRight: '4px', color: 'var(--MI_THEME-accent)' }} />
									)}
									<MfmRenderer text={choice.text} plain author={author} emojiUrls={emojiUrls} />
									{showResult && (
										<span style={{ marginLeft: '4px', opacity: 0.7 }}>
											({i18n.tsx._poll.votesCount({ n: choice.votes })})
										</span>
									)}
								</span>
							</button>
						</li>
					);
				})}
			</ul>
			{!readOnly && (
				<p className={styles.info}>
					<span>{i18n.tsx._poll.totalVotes({ n: total })}</span>
					<span> · </span>
					{!closed && !isVoted && (
						<a
							style={{ color: 'inherit', cursor: 'pointer' }}
							onClick={(ev) => {
								ev.stopPropagation();
								setManualShowResult((v) => !v);
							}}
						>
							{showResult ? i18n.ts._poll.vote : i18n.ts._poll.showResult}
						</a>
					)}
					{isVoted ? (
						<span>{i18n.ts._poll.voted}</span>
					) : closed ? (
						<span>{i18n.ts._poll.closed}</span>
					) : null}
					{remaining > 0 && <span> · {timer}</span>}
				</p>
			)}
		</div>
	);
});
