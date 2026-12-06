/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getEmojiNameFromReaction, isLocalCustomEmojiReaction } from '@@/js/emoji-name.js';
import { getEmojiName, getUnicodeEmojiOrNull } from '@@/js/emojilist.js';
import { pakkiApi } from '../core/api-client.js';
import {
	animatePakkiNumberFlip,
	runPakkiWaapi,
	spawnPakkiParticleBurst,
	triggerPakkiItemActivation,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import { pakkiI18n } from '../core/runtime.js';
import { usePakkiMfmContext } from '../mfm/mfm-context.js';
import { pakkiConfirm, pakkiPopupMenu } from '../overlays/PakkiOverlayHost.js';
import { PakkiTooltip } from '../overlays/PakkiTip.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiReactionIcon } from './PakkiReactionIcon.js';
import { PakkiUserName } from './PakkiUserName.js';
import { usePakkiNoteContext } from './note-context.js';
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
	const countElRef = useRef<HTMLSpanElement | null>(null);
	const prevCountRef = useRef(count);
	const hoverTimerRef = useRef<number | null>(null);
	const animated = usePakkiAnimated();

	const [tooltipShowing, setTooltipShowing] = useState(false);
	const [tooltipRendered, setTooltipRendered] = useState(false);
	const [detailUsers, setDetailUsers] = useState<Misskey.entities.UserLite[] | null>(null);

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

	const triggerAnime = useCallback(() => {
		if (typeof window === 'undefined' || window.document.hidden || !buttonElRef.current) return;
		noteCtx?.onPlayReactionEffect?.(reaction, buttonElRef.current);
	}, [noteCtx, reaction]);

	useEffect(() => {
		if (!isInitial) triggerAnime();
	}, [isInitial, triggerAnime]);

	useLayoutEffect(() => {
		if (isInitial || !animated || !buttonElRef.current) return;
		runPakkiWaapi(buttonElRef.current, [
			{ opacity: 0.2, transform: 'scale(0.74)' },
			{ opacity: 1, transform: 'scale(1.08)', offset: 0.64 },
			{ opacity: 1, transform: 'scale(1)' },
		], {
			duration: 260,
			easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
		});
	}, [animated, isInitial]);

	useLayoutEffect(() => {
		const prev = prevCountRef.current;
		prevCountRef.current = count;
		if (prev < count) {
			triggerAnime();
		}
		if (prev !== count) {
			animatePakkiNumberFlip(countElRef.current, count > prev ? 1 : -1, animated);
		}
	}, [animated, count, triggerAnime]);

	useEffect(() => () => {
		if (hoverTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(hoverTimerRef.current);
		}
	}, []);

	const handleToggle = useCallback(async (ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		if (!canToggle) return;
		const oldReaction = myReaction;

		if (oldReaction) {
			const isSameReaction = oldReaction.replace(/@\./g, '') === reaction.replace(/@\./g, '');
			if (noteCtx?.confirmWhenChangingReaction ?? true) {
				const { canceled } = await pakkiConfirm({
					type: 'warning',
					text: isSameReaction ? pakkiI18n.ts.cancelReactionConfirm : pakkiI18n.ts.changeReactionConfirm,
				});
				if (canceled) return;
			}
			if (!isSameReaction) {
				noteCtx?.onReactFeedback?.(true);
			}
			if (mock || onReactionToggled) {
				onReactionToggled?.(reaction, isSameReaction ? count - 1 : count + 1);
				if (mock) return;
			}
			if (noteCtx?.onToggleReaction) {
				await noteCtx.onToggleReaction(noteId, reaction, oldReaction);
				return;
			}
			await pakkiApi('notes/reactions/delete', { noteId });
			if (!isSameReaction) {
				await pakkiApi('notes/reactions/create', { noteId, reaction });
			}
			return;
		}

		if (noteCtx?.confirmWhenReacting) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.tsx.reactAreYouSure({ emoji: reaction.replace('@.', '') }),
			});
			if (canceled) return;
		}
		noteCtx?.onReactFeedback?.(true);
		if (mock || onReactionToggled) {
			onReactionToggled?.(reaction, count + 1);
			if (mock) return;
		}
		if (noteCtx?.onToggleReaction) {
			await noteCtx.onToggleReaction(noteId, reaction, null);
			return;
		}
		await pakkiApi('notes/reactions/create', { noteId, reaction });
	}, [canToggle, count, mock, myReaction, noteCtx, noteId, onReactionToggled, reaction]);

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

	const openTooltip = useCallback(() => {
		if (mock && !noteCtx?.fetchNoteReactions) return;
		if (hoverTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(hoverTimerRef.current);
		}
		const run = async () => {
			try {
				const loaded = noteCtx?.fetchNoteReactions
					? await noteCtx.fetchNoteReactions(noteId, reaction, 10)
					: await pakkiApi<Misskey.entities.NoteReaction[]>('notes/reactions', { noteId, type: reaction, limit: 10 });
				setDetailUsers(loaded.map((item) => item.user));
				setTooltipRendered(true);
				setTooltipShowing(true);
			} catch {
				setDetailUsers([]);
			}
		};
		if (typeof window !== 'undefined') {
			hoverTimerRef.current = window.setTimeout(() => {
				hoverTimerRef.current = null;
				void run();
			}, 100);
		}
	}, [mock, noteCtx, noteId, reaction]);

	const closeTooltip = useCallback(() => {
		if (hoverTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(hoverTimerRef.current);
			hoverTimerRef.current = null;
		}
		setTooltipShowing(false);
	}, []);

	const isReacted = myReaction ? myReaction.replace(/@\./g, '') === reaction.replace(/@\./g, '') : false;
	const prevReactedRef = useRef(isReacted);
	const size = noteCtx?.reactionDisplaySize ?? 'medium';

	useLayoutEffect(() => {
		const prev = prevReactedRef.current;
		prevReactedRef.current = isReacted;
		if (!animated || prev === isReacted) return;
		if (!prev && isReacted) {
			triggerPakkiItemActivation({ currentEl: buttonElRef.current, animated });
			spawnPakkiParticleBurst(buttonElRef.current, {
				color: reaction === '❤️' || reaction === '❤' ? 'var(--MI_THEME-love)' : 'currentColor',
				count: 5,
				radiusPx: 16,
				animated,
			});
		} else if (prev && !isReacted) {
			triggerPakkiItemActivation({ currentEl: null, previousEl: buttonElRef.current, animated });
		}
	}, [animated, isReacted, reaction]);

	return h(Fragment, null,
		h('button', {
			ref: buttonElRef,
			type: 'button',
			'data-pakki-reaction': reaction,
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
			onMouseEnter: openTooltip,
			onMouseLeave: closeTooltip,
		},
		h(PakkiReactionIcon, {
			className: cx(styles.icon, noteCtx?.limitWidthOfReaction && styles.limitWidth),
			style: { pointerEvents: 'none' },
			reaction,
			emojiUrl,
		}),
		h('span', { ref: countElRef, className: styles.count }, String(count)),
		),
		tooltipRendered && detailUsers && buttonElRef.current && h(PakkiTooltip, {
			showing: tooltipShowing,
			anchorElement: buttonElRef.current,
			maxWidth: 340,
			onClosed: () => setTooltipRendered(false),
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
					detailUsers.map((u) => h('div', { key: u.id, className: styles.detailsUser },
						h(PakkiAvatar, { className: styles.detailsAvatar, user: u }),
						h(PakkiUserName, { user: u, nowrap: true }),
					)),
					count > 10 && h('div', { className: styles.detailsMore }, `+${count - 10}`),
				),
			),
		}),
	);
}
