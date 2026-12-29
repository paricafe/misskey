/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { extractApiErrorStatusAndCode } from '@@/js/network.js';
import { pakkiApi } from '../core/api-client.js';
import {
	getPakkiPollResetEpoch,
	ingestPakkiNotes,
	recordPakkiLocalPollVote,
	resolvePakkiPollChoices,
} from '../core/entity-store.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { usePakkiLowresTime } from '../mfm/mfm-context.js';
import { pakkiConfirm, pakkiToast } from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import { usePakkiNoteContext } from './note-context.js';
import styles from './pakki-poll.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

type PollData = NonNullable<Misskey.entities.Note['poll']>;

export type PakkiPollProps = {
	noteId: string;
	multiple: PollData['multiple'];
	expiresAt: PollData['expiresAt'];
	choices: PollData['choices'];
	readOnly?: boolean;
	mock?: boolean;
	emojiUrls?: Record<string, string>;
	author?: Misskey.entities.UserLite;
	onVote?: (choiceId: number) => Promise<void> | void;
};

const ALREADY_VOTED_ERROR_ID = '0963fc77-efac-419b-9424-b391608dc6d8';

function isAlreadyVotedError(err: unknown): boolean {
	if (err && typeof err === 'object') {
		const rec = err as { id?: unknown; info?: { id?: unknown } };
		if (rec.id === ALREADY_VOTED_ERROR_ID || rec.info?.id === ALREADY_VOTED_ERROR_ID) return true;
	}
	return extractApiErrorStatusAndCode(err).errorCode === 'ALREADY_VOTED';
}

export function PakkiPoll({
	noteId,
	multiple,
	expiresAt,
	choices,
	readOnly = false,
	mock = false,
	emojiUrls,
	author,
	onVote,
}: PakkiPollProps) {
	const noteCtx = usePakkiNoteContext();
	const now = usePakkiLowresTime();
	const resolvedChoices = useMemo(
		() => (noteId && !mock ? resolvePakkiPollChoices(noteId, { multiple, expiresAt, choices }) : choices),
		[choices, expiresAt, mock, multiple, noteId],
	);
	const [localChoices, setLocalChoices] = useState(resolvedChoices);

	useEffect(() => {
		setLocalChoices(resolvedChoices);
	}, [resolvedChoices]);

	const expiresAtTime = useMemo(() => (expiresAt ? new Date(expiresAt).getTime() : null), [expiresAt]);
	const remaining = useMemo(() => {
		if (expiresAtTime == null) return -1;
		return Math.floor(Math.max(expiresAtTime - now, 0) / 1000);
	}, [expiresAtTime, now]);

	const total = useMemo(
		() => localChoices.reduce((acc, item) => acc + item.votes, 0),
		[localChoices],
	);
	const closed = expiresAt != null && remaining <= 0;
	const isVoted = !multiple && localChoices.some((c) => c.isVoted);

	const [showResult, setShowResult] = useState(() => Boolean(readOnly || isVoted || closed));
	const wasLockedRef = useRef(Boolean(isVoted || closed));

	useEffect(() => {
		const isLocked = Boolean(isVoted || closed);
		if (readOnly || isLocked) {
			setShowResult(true);
		} else if (wasLockedRef.current) {
			setShowResult(false);
		}
		wasLockedRef.current = isLocked;
	}, [closed, isVoted, readOnly]);

	const timerLabel = useMemo(() => {
		if (remaining <= 0) return '';
		const vars = {
			s: Math.floor(remaining % 60),
			m: Math.floor(remaining / 60) % 60,
			h: Math.floor(remaining / 3600) % 24,
			d: Math.floor(remaining / 86400),
		};
		if (remaining >= 86400) return pakkiI18n.tsx._poll.remainingDays(vars);
		if (remaining >= 3600) return pakkiI18n.tsx._poll.remainingHours(vars);
		if (remaining >= 60) return pakkiI18n.tsx._poll.remainingMinutes(vars);
		return pakkiI18n.tsx._poll.remainingSeconds(vars);
	}, [remaining]);

	const latestStateRef = useRef({ readOnly, closed, isVoted, localChoices });
	latestStateRef.current = { readOnly, closed, isVoted, localChoices };

	const handleVote = useCallback(async (id: number) => {
		if (readOnly || closed || isVoted) return;
		const choice = localChoices[id];
		if (!choice || choice.isVoted) return;
		const selectedText = choice.text;
		const voteEpoch = noteId && !mock ? getPakkiPollResetEpoch(noteId) : undefined;

		if (noteCtx?.currentUser === null && noteCtx.onRequireLogin) {
			const ok = await noteCtx.onRequireLogin(noteId);
			if (!ok) return;
		}
		if (
			(voteEpoch !== undefined && getPakkiPollResetEpoch(noteId) !== voteEpoch)
			|| latestStateRef.current.readOnly
			|| latestStateRef.current.closed
			|| latestStateRef.current.isVoted
			|| latestStateRef.current.localChoices[id]?.isVoted
			|| latestStateRef.current.localChoices[id]?.text !== selectedText
		) {
			return;
		}

		const { canceled } = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.tsx.voteConfirm({ choice: selectedText }),
		});
		if (canceled) return;
		if (
			(voteEpoch !== undefined && getPakkiPollResetEpoch(noteId) !== voteEpoch)
			|| latestStateRef.current.readOnly
			|| latestStateRef.current.closed
			|| latestStateRef.current.isVoted
			|| latestStateRef.current.localChoices[id]?.isVoted
			|| latestStateRef.current.localChoices[id]?.text !== selectedText
		) {
			return;
		}

		try {
			if (onVote) {
				await onVote(id);
			} else if (noteCtx?.onVotePoll) {
				await noteCtx.onVotePoll(noteId, id);
			} else {
				await pakkiApi('notes/polls/vote', {
					noteId,
					choice: id,
					choiceText: selectedText,
				});
			}
		} catch (err) {
			if (!isAlreadyVotedError(err)) throw err;
			pakkiToast(pakkiI18n.ts._poll.voted);
			setShowResult(true);
			if (noteId && !mock) {
				const fresh = await pakkiApi<Misskey.entities.Note>('notes/show', { noteId }, undefined, undefined, { silent: true }).catch(() => null);
				if (voteEpoch !== undefined && getPakkiPollResetEpoch(noteId) !== voteEpoch) {
					return;
				}
				if (fresh?.poll) {
					ingestPakkiNotes([fresh]);
					setLocalChoices(fresh.poll.choices.map((item) => ({ ...item })));
					return;
				}
			}
			if (!multiple) {
				setLocalChoices((prev) => prev.map((item, idx) => (idx === id ? { ...item, isVoted: true } : item)));
			}
			return;
		}

		if (voteEpoch !== undefined && getPakkiPollResetEpoch(noteId) !== voteEpoch) {
			return;
		}
		if (noteId && !mock) {
			const recorded = recordPakkiLocalPollVote(noteId, id, selectedText, voteEpoch);
			if (!recorded) return;
		}
		setLocalChoices((prev) => prev.map((item, idx) => (
			idx === id
				? (item.isVoted ? item : { ...item, isVoted: true, votes: item.votes + 1 })
				: item
		)));
		setShowResult((prev) => (prev ? prev : !multiple));
	}, [closed, isVoted, localChoices, mock, multiple, noteCtx, noteId, onVote, readOnly]);

	return h('div', { 'data-no-note-prefetch': 'true', className: cx((closed || isVoted) && styles.done) },
		h('ul', { className: styles.choices },
			localChoices.map((choice, i) => {
				const ratio = showResult && total > 0 ? Math.max(0, Math.min(1, choice.votes / total)) : 0;
				return h('li', {
					key: i,
					className: styles.choice,
					onClick: (ev: ReactMouseEvent<HTMLLIElement>) => {
						ev.stopPropagation();
						void handleVote(i);
					},
				},
				h('div', { className: styles.bg, style: { transform: `scaleX(${ratio.toFixed(4)})` } }),
				h('span', { className: styles.fg },
					choice.isVoted && h('i', {
						className: 'ti ti-check',
						style: { marginRight: '4px', color: 'var(--MI_THEME-accent)' },
					}),
					h(PakkiMfm, {
						text: choice.text,
						plain: true,
						author,
						emojiUrls,
					}),
					showResult && h('span', {
						style: { marginLeft: '4px', opacity: 0.7 },
					}, `(${pakkiI18n.tsx._poll.votesCount({ n: choice.votes })})`),
				),
				);
			}),
		),
		!readOnly && h('p', { className: styles.info },
			h('span', null, pakkiI18n.tsx._poll.totalVotes({ n: total })),
			h('span', null, ' · '),
			!closed && !isVoted && h('a', {
				style: { color: 'inherit', cursor: 'pointer' },
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
					ev.stopPropagation();
					setShowResult((prev) => !prev);
				},
			}, showResult ? pakkiI18n.ts._poll.vote : pakkiI18n.ts._poll.showResult),
			isVoted
				? h('span', null, pakkiI18n.ts._poll.voted)
				: closed
					? h('span', null, pakkiI18n.ts._poll.closed)
					: null,
			remaining > 0 && h('span', null, ` · ${timerLabel}`),
		),
	);
}
