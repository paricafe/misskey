/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { getEmojiNameFromReaction, isLocalCustomEmojiReaction } from '@@/js/emoji-name.js';
import { getEmojiName, getUnicodeEmojiOrNull } from '@@/js/emojilist.js';
import { patchPakkiNote } from '../core/entity-store.js';
import {
	acquirePakkiReactionLock,
	enqueuePakkiNoteReaction,
	isPakkiReactionLockActive,
	releasePakkiReactionLock,
	updateNoteReaction,
} from '../core/note-reactions.js';
import { isPakkiTouchClick } from '../core/pakki-haptics.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { usePakkiMfmContext } from '../mfm/mfm-context.js';
import { pakkiAlert, pakkiConfirm, pakkiPopupMenu } from '../overlays/PakkiOverlayHost.js';
import { PakkiTooltip } from '../overlays/PakkiTooltip.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiReactionIcon } from './PakkiReactionIcon.js';
import { PakkiUserName } from './PakkiUserName.js';
import { usePakkiNoteContext } from './note-context.js';
import { sameReactionKey } from './pakki-note-actions.js';
import { useReactionUsers } from './use-reaction-users.js';
import styles from './pakki-reactions-viewer.module.scss';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

function formatReactionDetailsName(reaction: string): string {
	const trimmed = reaction.replace('@.', '');
	if (trimmed.startsWith(':')) {
		return trimmed;
	}
	return getEmojiName(reaction);
}

export type PakkiReactionPillProps = {
	noteId: string;
	reaction: string;
	reactionEmojis: Misskey.entities.Note['reactionEmojis'];
	myReaction: Misskey.entities.Note['myReaction'];
	count: number;
	isInitial: boolean;
	mock?: boolean;
	onReactionToggled?: (emoji: string, newCount: number) => void;
};

export function PakkiReactionPill({
	noteId,
	reaction,
	reactionEmojis,
	myReaction,
	count,
	isInitial,
	mock = false,
	onReactionToggled,
}: PakkiReactionPillProps) {
	const noteCtx = usePakkiNoteContext();
	const mfmCtx = usePakkiMfmContext();
	const buttonElRef = useRef<HTMLButtonElement | null>(null);
	const isReacted = sameReactionKey(myReaction, reaction);
	const myReactionRef = useRef<string | null>(myReaction ?? null);
	myReactionRef.current = myReaction ?? null;
	const prevCountRef = useRef(isInitial ? count : 0);
	const wasReacted = useRef(isInitial && isReacted);

	const details = useReactionUsers(noteId, reaction, !mock || Boolean(noteCtx?.fetchNoteReactions));

	const emojiName = useMemo(() => getEmojiNameFromReaction(reaction), [reaction]);
	const isLocalCustomEmoji = useMemo(() => isLocalCustomEmojiReaction(reaction), [reaction]);
	const emojiUrl = reactionEmojis[emojiName] ?? reactionEmojis[reaction];

	const canToggle = useMemo(() => {
		const me = noteCtx?.currentUser ?? mfmCtx?.currentUser;
		if (me == null) return false;
		if (noteCtx?.canReactEmoji) {
			return noteCtx.canReactEmoji(reaction);
		}
		if (isLocalCustomEmoji) {
			if (noteCtx?.isLocalEmojiAvailable) return noteCtx.isLocalEmojiAvailable(emojiName);
			if (mfmCtx?.hasLocalEmoji) return mfmCtx.hasLocalEmoji(emojiName);
			return Boolean(emojiUrl);
		}
		return getUnicodeEmojiOrNull(reaction) != null;
	}, [emojiName, emojiUrl, isLocalCustomEmoji, mfmCtx, noteCtx, reaction]);

	useEffect(() => {
		const ownPick = isReacted && !wasReacted.current;
		if (count > prevCountRef.current && !ownPick && buttonElRef.current && !window.document.hidden && shouldAnimatePakki()) {
			noteCtx?.onPlayReactionEffect?.(reaction, buttonElRef.current);
		}
		prevCountRef.current = count;
		wasReacted.current = isReacted;
	}, [count, isReacted, noteCtx, reaction]);

	const handleToggle = useCallback(async (ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		if (!canToggle) return;
		const oldReaction = myReactionRef.current;
		const isSameReaction = sameReactionKey(oldReaction, reaction);
		const touch = !mock && isPakkiTouchClick(ev.nativeEvent);

		if (mock) {
			onReactionToggled?.(reaction, isSameReaction ? count - 1 : count + 1);
			return;
		}

		if (noteCtx?.onToggleReaction) {
			const lockToken = acquirePakkiReactionLock(noteId);
			if (lockToken == null) return;
			try {
				if (oldReaction) {
					if (touch && !isSameReaction) {
						noteCtx.onReactFeedback?.(true);
					}
					await noteCtx.onToggleReaction(noteId, reaction, oldReaction);
					if (!isPakkiReactionLockActive(noteId, lockToken)) return;
					onReactionToggled?.(reaction, isSameReaction ? count - 1 : count + 1);
					return;
				}
				if (noteCtx.confirmWhenReacting) {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						text: pakkiI18n.tsx.reactAreYouSure({ emoji: reaction.replace('@.', '') }),
					});
					if (canceled || !isPakkiReactionLockActive(noteId, lockToken)) return;
				}
				if (touch) noteCtx.onReactFeedback?.(true);
				await noteCtx.onToggleReaction(noteId, reaction, null);
				if (!isPakkiReactionLockActive(noteId, lockToken)) return;
				onReactionToggled?.(reaction, count + 1);
			} catch (err) {
				if (!isPakkiReactionLockActive(noteId, lockToken)) return;
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
			} finally {
				releasePakkiReactionLock(noteId, lockToken);
			}
			return;
		}

		if (!oldReaction && noteCtx?.confirmWhenReacting) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.tsx.reactAreYouSure({ emoji: reaction.replace('@.', '') }),
			});
			if (canceled || myReactionRef.current !== oldReaction) return;
		}

		if (touch && !isSameReaction) {
			noteCtx?.onReactFeedback?.(true);
		}

		const nextReaction = isSameReaction ? null : reaction;
		const emojiMeta = !isSameReaction && isLocalCustomEmoji && emojiUrl
			? { name: emojiName, url: emojiUrl }
			: undefined;

		onReactionToggled?.(reaction, isSameReaction ? Math.max(0, count - 1) : count + 1);
		patchPakkiNote(noteId, (current) => updateNoteReaction(current, {
			reaction,
			own: true,
			remove: isSameReaction,
			emoji: emojiMeta,
		}));
		enqueuePakkiNoteReaction({
			noteId,
			previousReaction: oldReaction,
			nextReaction,
			emoji: emojiMeta,
			accountId: (noteCtx?.currentUser ?? mfmCtx?.currentUser)?.id,
		});
	}, [canToggle, count, emojiName, emojiUrl, isLocalCustomEmoji, mfmCtx, mock, noteCtx, noteId, onReactionToggled, reaction]);

	const handleContextMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		const target = ev.currentTarget;
		const items: PakkiMenuItemInput[] = [];
		const muteKey = isLocalCustomEmoji ? emojiName : reaction.replace('@.', '');
		const muteTitle = isLocalCustomEmoji ? `:${emojiName}:` : reaction;
		const isMuted = Boolean(mfmCtx?.isEmojiMuted?.(muteKey) ?? mfmCtx?.isEmojiMuted?.(reaction));

		if (isLocalCustomEmoji && mfmCtx?.onOpenEmojiInfo) {
			items.push({
				text: pakkiI18n.ts.info,
				icon: 'ti ti-info-circle',
				action: () => mfmCtx.onOpenEmojiInfo?.(emojiName),
			});
		}

		if (isMuted) {
			items.push({
				text: pakkiI18n.ts.emojiUnmute,
				icon: 'ti ti-mood-smile',
				action: async () => {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						title: pakkiI18n.tsx.unmuteX({ x: muteTitle }),
					});
					if (!canceled) {
						await mfmCtx?.onUnmuteEmoji?.(reaction, muteTitle);
					}
				},
			});
		} else {
			items.push({
				text: pakkiI18n.ts.emojiMute,
				icon: 'ti ti-mood-off',
				action: async () => {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						title: pakkiI18n.tsx.muteX({ x: muteTitle }),
					});
					if (!canceled) {
						await mfmCtx?.onMuteEmoji?.(reaction, muteTitle);
					}
				},
			});
		}

		if (canToggle && mfmCtx?.onAddToEmojiPalette) {
			items.push({
				text: pakkiI18n.ts.addToEmojiPalette,
				icon: 'ti ti-palette',
				action: () => mfmCtx.onAddToEmojiPalette?.(isLocalCustomEmoji ? `:${emojiName}:` : reaction),
			});
		}

		void pakkiPopupMenu(items, target);
	}, [canToggle, emojiName, isLocalCustomEmoji, mfmCtx, reaction]);

	const size = noteCtx?.reactionDisplaySize ?? 'medium';

	return h(Fragment, null,
		h('button', {
			ref: buttonElRef,
			type: 'button',
			className: cx(
				'_button',
				styles.pillRoot,
				isReacted && styles.reacted,
				canToggle && styles.canToggle,
				size === 'small' && styles.small,
				size === 'large' && styles.large,
			),
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => { void handleToggle(ev); },
			onContextMenu: handleContextMenu,
			...details.handlers,
		},
		h(PakkiReactionIcon, {
			className: cx(styles.icon, noteCtx?.limitWidthOfReaction && styles.limitWidth),
			style: { pointerEvents: 'none' },
			reaction,
			emojiUrl,
		}),
		h('span', { className: styles.count }, String(count)),
		),
		details.users && buttonElRef.current && h(PakkiTooltip, {
			showing: details.showing,
			anchorElement: buttonElRef.current,
			maxWidth: 340,
			onClosed: details.onClosed,
			content: h('div', { className: styles.detailsRoot },
				h('div', { className: styles.detailsReaction },
					h(PakkiReactionIcon, {
						reaction,
						emojiUrl,
						noStyle: true,
						className: styles.detailsReactionIcon,
					}),
					h('div', { className: styles.detailsReactionName }, formatReactionDetailsName(reaction)),
				),
				h('div', { className: styles.detailsUsers },
					details.users.map((u) => h('div', { key: u.id, className: styles.detailsUser },
						h(PakkiAvatar, { className: styles.detailsAvatar, user: u }),
						h(PakkiUserName, { user: u, nowrap: true }),
					)),
					count > 10 && h('div', { className: styles.detailsMore }, `+${count - 10}`),
				),
			),
		}),
	);
}
