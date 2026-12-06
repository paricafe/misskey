/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { getEmojiNameFromReaction, isLocalCustomEmojiReaction } from '@@/js/emoji-name.js';
import { isSupportedEmoji } from '@@/js/emojilist.js';
import { runPakkiWaapi, usePakkiAnimated } from '../core/pakki-choreography.js';
import { usePakkiMfmContext } from '../mfm/mfm-context.js';
import { cx, h } from '../shell/h.js';
import { PakkiReactionPill } from './PakkiReactionPill.js';
import { usePakkiNoteContext } from './note-context.js';
import styles from './pakki-reactions-viewer.module.scss';
import type * as Misskey from 'misskey-js';
import type { ReactNode } from 'react';

export type PakkiReactionsViewerProps = {
	noteId: Misskey.entities.Note['id'];
	reactions: Misskey.entities.Note['reactions'];
	reactionEmojis: Misskey.entities.Note['reactionEmojis'];
	myReaction: Misskey.entities.Note['myReaction'];
	maxNumber?: number;
	disableReactionsViewer?: boolean;
	mock?: boolean;
	className?: string;
	more?: ReactNode;
	onReactionToggled?: (emoji: string, delta: number) => void;
};

export function PakkiReactionsViewer({
	noteId,
	reactions,
	reactionEmojis,
	myReaction,
	maxNumber = Number.POSITIVE_INFINITY,
	disableReactionsViewer = false,
	mock = false,
	className,
	more,
	onReactionToggled,
}: PakkiReactionsViewerProps) {
	const noteCtx = usePakkiNoteContext();
	const mfmCtx = usePakkiMfmContext();
	const animated = usePakkiAnimated();
	const viewerRootRef = useRef<HTMLDivElement | null>(null);
	const prevPillRectsRef = useRef<Map<string, { left: number; top: number }>>(new Map());

	const initialReactionsRef = useRef<Set<string> | null>(null);
	if (initialReactionsRef.current == null) {
		initialReactionsRef.current = new Set(Object.keys(reactions));
	}
	const prevOrderRef = useRef<Array<[string, number]>>([]);

	const canReact = useCallback((reaction: string): boolean => {
		const me = noteCtx?.currentUser ?? mfmCtx?.currentUser;
		if (!me) return false;
		if (noteCtx?.canReactEmoji) return noteCtx.canReactEmoji(reaction);
		if (isLocalCustomEmojiReaction(reaction)) {
			const name = getEmojiNameFromReaction(reaction);
			if (noteCtx?.isLocalEmojiAvailable) return noteCtx.isLocalEmojiAvailable(name);
			if (mfmCtx?.hasLocalEmoji) return mfmCtx.hasLocalEmoji(name);
			return Boolean(reactionEmojis[name] ?? reactionEmojis[reaction]);
		}
		return isSupportedEmoji(reaction);
	}, [mfmCtx, noteCtx, reactionEmojis]);

	const { orderedReactions, hasMoreReactions } = useMemo(() => {
		const hasMore = Object.keys(reactions).length > maxNumber;
		const next: Array<[string, number]> = [];
		const baseOrder = prevOrderRef.current.length === 0 && myReaction != null && !(myReaction in reactions)
			? [[myReaction, reactions[myReaction] ?? 0] as [string, number]]
			: prevOrderRef.current;

		for (const [emoji] of baseOrder) {
			if (emoji in reactions && reactions[emoji] !== 0) {
				next.push([emoji, reactions[emoji]!]);
			}
		}

		const sorted = Object.entries(reactions).filter(([, c]) => c !== 0);
		if (noteCtx?.showAvailableReactionsFirstInNote) {
			const availCache = new Map<string, boolean>();
			for (const [emoji] of sorted) {
				availCache.set(emoji, canReact(emoji));
			}
			sorted.sort(([emojiA, countA], [emojiB, countB]) => {
				const aOk = availCache.get(emojiA) ?? false;
				const bOk = availCache.get(emojiB) ?? false;
				if (aOk !== bOk) return aOk ? -1 : 1;
				return countB - countA;
			});
		} else {
			sorted.sort(([, countA], [, countB]) => countB - countA);
		}

		const shown = new Set(next.map(([x]) => x));
		next.push(...sorted.filter(([y], i) => i < maxNumber && !shown.has(y)));
		next.splice(maxNumber);

		if (myReaction && !next.some(([x]) => x === myReaction) && myReaction in reactions && (reactions[myReaction] ?? 0) > 0) {
			next.push([myReaction, reactions[myReaction]!]);
		}

		prevOrderRef.current = next;
		return {
			orderedReactions: next,
			hasMoreReactions: hasMore,
		};
	}, [canReact, maxNumber, myReaction, noteCtx?.showAvailableReactionsFirstInNote, reactions]);

	const orderSignature = orderedReactions.map(([emoji]) => emoji).join('\0');

	useLayoutEffect(() => {
		const root = viewerRootRef.current;
		if (!root) return;
		const nextRects = new Map<string, { left: number; top: number }>();
		const pills = Array.from(root.querySelectorAll<HTMLElement>('[data-pakki-reaction]'));
		for (const pill of pills) {
			const key = pill.getAttribute('data-pakki-reaction');
			if (!key) continue;
			const rect = pill.getBoundingClientRect();
			if (rect.width <= 0 && rect.height <= 0) continue;
			nextRects.set(key, { left: rect.left, top: rect.top });
			const prev = prevPillRectsRef.current.get(key);
			if (animated && prev) {
				const dx = prev.left - rect.left;
				const dy = prev.top - rect.top;
				if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
					runPakkiWaapi(pill, [
						{ transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` },
						{ transform: 'translate3d(0, 0, 0)' },
					], {
						duration: 220,
						easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
					});
				}
			}
		}
		prevPillRectsRef.current = nextRects;
	}, [animated, orderSignature]);

	if (disableReactionsViewer || noteCtx?.disableReactionsViewer) {
		return null;
	}

	return h('div', { ref: viewerRootRef, className: cx(styles.viewerRoot, className) },
		orderedReactions.map(([reaction, count]) => h(PakkiReactionPill, {
			key: reaction,
			noteId,
			reaction,
			reactionEmojis,
			myReaction,
			count,
			isInitial: initialReactionsRef.current?.has(reaction) ?? true,
			mock,
			onReactionToggled: onReactionToggled
				? (emoji, newCount) => {
					const existing = orderedReactions.find(([e]) => e === emoji);
					if (existing) {
						onReactionToggled(emoji, newCount - existing[1]);
					}
				}
				: undefined,
		})),
		hasMoreReactions ? more : null,
	);
}
