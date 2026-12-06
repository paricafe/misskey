/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../core/api-client.js';
import {
	spawnPakkiTapRipple,
	triggerPakkiItemActivation,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { usePakkiLowresTime } from '../mfm/mfm-context.js';
import { pakkiConfirm } from '../overlays/PakkiOverlayHost.js';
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
	emojiUrls?: Record<string, string>;
	author?: Misskey.entities.UserLite;
	onVote?: (choiceId: number) => Promise<void> | void;
};

export function PakkiPoll({
	noteId,
	multiple,
	expiresAt,
	choices,
	readOnly = false,
	emojiUrls,
	author,
	onVote,
}: PakkiPollProps) {
	const noteCtx = usePakkiNoteContext();
	const now = usePakkiLowresTime();
	const animated = usePakkiAnimated();
	const [localChoices, setLocalChoices] = useState(choices);
	const choiceRefs = useRef<Map<number, HTMLLIElement>>(new Map());
	const lastVotedChoiceRef = useRef<number | null>(null);

	useEffect(() => {
		setLocalChoices(choices);
	}, [choices]);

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

	useEffect(() => {
		if (readOnly || isVoted || closed) {
			setShowResult(true);
		}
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

	const handleVote = useCallback(async (id: number) => {
		if (readOnly || closed || isVoted) return;
		const choice = localChoices[id];
		if (!choice) return;

		if (noteCtx?.currentUser === null && noteCtx.onRequireLogin) {
			const ok = await noteCtx.onRequireLogin(noteId);
			if (!ok) return;
		}

		const { canceled } = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.tsx.voteConfirm({ choice: choice.text }),
		});
		if (canceled) return;

		if (onVote) {
			await onVote(id);
		} else if (noteCtx?.onVotePoll) {
			await noteCtx.onVotePoll(noteId, id);
		} else {
			await pakkiApi('notes/polls/vote', {
				noteId,
				choice: id,
			});
		}

		setLocalChoices((prev) => prev.map((item, idx) => (
			idx === id
				? { ...item, isVoted: true, votes: item.votes + 1 }
				: item
		)));
		lastVotedChoiceRef.current = id;
		setShowResult((prev) => (prev ? prev : !multiple));
	}, [closed, isVoted, localChoices, multiple, noteCtx, noteId, onVote, readOnly]);

	useLayoutEffect(() => {
		const votedId = lastVotedChoiceRef.current;
		if (votedId == null) return;
		lastVotedChoiceRef.current = null;
		if (!animated) return;
		const votedEl = choiceRefs.current.get(votedId) ?? null;
		triggerPakkiItemActivation({ currentEl: votedEl, animated });
		for (const [idx, el] of choiceRefs.current.entries()) {
			if (idx !== votedId) {
				triggerPakkiItemActivation({ currentEl: null, previousEl: el, animated });
			}
		}
	}, [animated, localChoices]);

	return h('div', { className: cx((closed || isVoted) && styles.done) },
		h('ul', { className: styles.choices },
			localChoices.map((choice, i) => {
				const ratio = showResult && total > 0 ? Math.max(0, Math.min(1, choice.votes / total)) : 0;
				const bgStyle = animated && showResult
					? { transform: `scaleX(${ratio.toFixed(4)})`, transitionDelay: `${Math.min(i, 8) * 35}ms` }
					: { transform: `scaleX(${ratio.toFixed(4)})` };
				return h('li', {
					key: i,
					ref: (el: HTMLLIElement | null) => {
						if (el) choiceRefs.current.set(i, el);
						else choiceRefs.current.delete(i);
					},
					className: styles.choice,
					onClick: (ev: ReactMouseEvent<HTMLLIElement>) => {
						ev.stopPropagation();
						if (!readOnly && !closed && !isVoted) {
							spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						}
						void handleVote(i);
					},
				},
				h('div', { className: styles.bg, style: bgStyle }),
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
