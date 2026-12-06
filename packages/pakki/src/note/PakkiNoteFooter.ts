/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getEmojiNameFromReaction } from '@@/js/emoji-name.js';
import { pakkiApi } from '../core/api-client.js';
import {
	animatePakkiNumberFlip,
	runPakkiWaapi,
	spawnPakkiParticleBurst,
	triggerPakkiItemActivation,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiTooltip } from '../overlays/PakkiTip.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiReactionIcon } from './PakkiReactionIcon.js';
import { PakkiUserName } from './PakkiUserName.js';
import { usePakkiNoteContext } from './note-context.js';
import { formatPakkiNumber, isPakkiHeartReaction } from './pakki-note-actions.js';
import styles from './pakki-note.module.scss';
import footerStyles from './pakki-note-footer.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';

export type PakkiUsersTooltipProps = {
	showing: boolean;
	users: readonly Misskey.entities.UserLite[];
	count: number;
	anchorElement: HTMLElement | null;
	onClosed?: () => void;
};

export function PakkiUsersTooltip({
	showing,
	users,
	count,
	anchorElement,
	onClosed,
}: PakkiUsersTooltipProps) {
	return h(PakkiTooltip, {
		showing,
		anchorElement,
		maxWidth: 250,
		onClosed,
		content: h('div', { className: footerStyles.usersTooltipRoot },
			users.map((u) => h('div', { key: u.id, className: footerStyles.usersTooltipUser },
				h(PakkiAvatar, { className: footerStyles.usersTooltipAvatar, user: u }),
				h(PakkiUserName, { user: u, nowrap: true }),
			)),
			users.length < count && h('div', null, `+${count - users.length}`),
		),
	});
}

export type PakkiReactButtonHandlers = {
	onPointerDown: (ev: ReactPointerEvent<HTMLElement>) => void;
	onPointerMove: (ev: ReactPointerEvent<HTMLElement>) => void;
	onPointerEnd: () => void;
	onContextMenu: (ev: ReactMouseEvent<HTMLElement>) => void;
	onClick: (ev: ReactMouseEvent<HTMLElement>) => void;
};

export type PakkiNoteFooterProps = {
	appearNote: Misskey.entities.Note;
	isPakkiUi: boolean;
	mock: boolean;
	disableReactionsViewer: boolean;
	canRenote: boolean;
	canPakkiRenote: boolean;
	isRenoted: boolean;
	renoteBusy: boolean;
	myReaction: string | null | undefined;
	reactionEmojis: Record<string, string>;
	repliesCount: number;
	renoteCount: number;
	reactionCount: number;
	showReactionsCount: boolean;
	enableFallbackReactButton: boolean;
	showClipButtonInNoteFooter: boolean;
	renoteButtonRef: RefObject<HTMLButtonElement | null>;
	reactButtonRef: RefObject<HTMLButtonElement | null>;
	reactionPickerButtonRef: RefObject<HTMLButtonElement | null>;
	likeButtonRef: RefObject<HTMLButtonElement | null>;
	clipButtonRef: RefObject<HTMLButtonElement | null>;
	menuButtonRef: RefObject<HTMLButtonElement | null>;
	onReply: () => void;
	onTogglePakkiRenote: () => void;
	onOpenFallbackRenoteMenu: () => void;
	onQuote: () => void;
	onLike: () => void;
	onToggleReact: () => void;
	onOpenReactionPicker: (anchorEl?: HTMLElement | null) => void;
	reactBtnHandlers: PakkiReactButtonHandlers;
	onClip: () => void;
	onShowMenu: () => void;
};

export function PakkiNoteFooter({
	appearNote,
	isPakkiUi,
	mock,
	disableReactionsViewer,
	canRenote,
	canPakkiRenote,
	isRenoted,
	renoteBusy,
	myReaction,
	reactionEmojis,
	repliesCount,
	renoteCount,
	reactionCount,
	showReactionsCount,
	enableFallbackReactButton,
	showClipButtonInNoteFooter,
	renoteButtonRef,
	reactButtonRef,
	reactionPickerButtonRef,
	likeButtonRef,
	clipButtonRef,
	menuButtonRef,
	onReply,
	onTogglePakkiRenote,
	onOpenFallbackRenoteMenu,
	onQuote,
	onLike,
	onToggleReact,
	onOpenReactionPicker,
	reactBtnHandlers,
	onClip,
	onShowMenu,
}: PakkiNoteFooterProps) {
	const noteCtx = usePakkiNoteContext();

	const renoteHoverTimerRef = useRef<number | null>(null);
	const [renoteTipRendered, setRenoteTipRendered] = useState(false);
	const [renoteTipShowing, setRenoteTipShowing] = useState(false);
	const [renoteUsers, setRenoteUsers] = useState<Misskey.entities.UserLite[] | null>(null);

	const reactHoverTimerRef = useRef<number | null>(null);
	const [reactTipRendered, setReactTipRendered] = useState(false);
	const [reactTipShowing, setReactTipShowing] = useState(false);
	const [reactUsers, setReactUsers] = useState<Misskey.entities.UserLite[] | null>(null);

	useEffect(() => () => {
		if (typeof window === 'undefined') return;
		if (renoteHoverTimerRef.current != null) window.clearTimeout(renoteHoverTimerRef.current);
		if (reactHoverTimerRef.current != null) window.clearTimeout(reactHoverTimerRef.current);
	}, []);

	const openRenoteTooltip = useCallback(() => {
		if (mock && !noteCtx?.fetchNoteRenotes) return;
		if (renoteCount <= 0) return;
		if (typeof window === 'undefined') return;
		if (renoteHoverTimerRef.current != null) window.clearTimeout(renoteHoverTimerRef.current);
		renoteHoverTimerRef.current = window.setTimeout(() => {
			renoteHoverTimerRef.current = null;
			const loader = noteCtx?.fetchNoteRenotes
				? noteCtx.fetchNoteRenotes(appearNote.id, 11)
				: pakkiApi<Misskey.entities.Note[]>('notes/renotes', { noteId: appearNote.id, limit: 11 });
			void loader
				.then((renotes) => {
					const users = renotes.map((x) => x.user);
					if (users.length < 1 || !renoteButtonRef.current) return;
					setRenoteUsers(users);
					setRenoteTipRendered(true);
					setRenoteTipShowing(true);
				})
				.catch(() => {});
		}, 120);
	}, [appearNote.id, mock, noteCtx, renoteButtonRef, renoteCount]);

	const closeRenoteTooltip = useCallback(() => {
		if (renoteHoverTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(renoteHoverTimerRef.current);
			renoteHoverTimerRef.current = null;
		}
		setRenoteTipShowing(false);
	}, []);

	const openLikeOnlyTooltip = useCallback(() => {
		if (appearNote.reactionAcceptance !== 'likeOnly') return;
		if (mock && !noteCtx?.fetchNoteReactions) return;
		if (reactionCount <= 0 || typeof window === 'undefined') return;
		if (reactHoverTimerRef.current != null) window.clearTimeout(reactHoverTimerRef.current);
		reactHoverTimerRef.current = window.setTimeout(() => {
			reactHoverTimerRef.current = null;
			const loader = noteCtx?.fetchNoteReactions
				? noteCtx.fetchNoteReactions(appearNote.id, '❤️', 10)
				: pakkiApi<Misskey.entities.NoteReaction[]>('notes/reactions', { noteId: appearNote.id, limit: 10 });
			void loader
				.then((reactions) => {
					const users = reactions.map((x) => x.user);
					if (users.length < 1 || !reactButtonRef.current) return;
					setReactUsers(users);
					setReactTipRendered(true);
					setReactTipShowing(true);
				})
				.catch(() => {});
		}, 120);
	}, [appearNote.id, appearNote.reactionAcceptance, mock, noteCtx, reactButtonRef, reactionCount]);

	const closeLikeOnlyTooltip = useCallback(() => {
		if (reactHoverTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(reactHoverTimerRef.current);
			reactHoverTimerRef.current = null;
		}
		setReactTipShowing(false);
	}, []);

	const reactState = myReaction == null ? 'idle' : isPakkiHeartReaction(myReaction) ? 'heart' : 'custom';
	const myReactionEmojiUrl = myReaction != null && !isPakkiHeartReaction(myReaction)
		? (reactionEmojis[getEmojiNameFromReaction(myReaction)] ?? reactionEmojis[myReaction])
		: undefined;
	const showReactionCountText = (
		(appearNote.reactionAcceptance === 'likeOnly' || showReactionsCount || disableReactionsViewer)
		&& reactionCount > 0
	);

	const animated = usePakkiAnimated();
	const renoteIconRef = useRef<HTMLElement | null>(null);
	const reactIconWrapRef = useRef<HTMLSpanElement | null>(null);
	const replyCountRef = useRef<HTMLParagraphElement | null>(null);
	const renoteCountRef = useRef<HTMLParagraphElement | null>(null);
	const reactCountRef = useRef<HTMLParagraphElement | null>(null);
	const prevMyReactionRef = useRef(myReaction);
	const prevIsRenotedRef = useRef(isRenoted);
	const prevRepliesCountRef = useRef(repliesCount);
	const prevRenoteCountRef = useRef(renoteCount);
	const prevReactionCountRef = useRef(reactionCount);

	useLayoutEffect(() => {
		const prev = prevMyReactionRef.current;
		prevMyReactionRef.current = myReaction;
		if (!animated || prev === myReaction) return;
		if (prev == null && myReaction != null) {
			const isHeart = isPakkiHeartReaction(myReaction);
			runPakkiWaapi(reactIconWrapRef.current, [
				{ transform: 'scale(0.58)' },
				{ transform: 'scale(1.28)', offset: 0.55 },
				{ transform: 'scale(1)' },
			], {
				duration: 300,
				easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
			});
			spawnPakkiParticleBurst(reactButtonRef.current, {
				color: isHeart ? 'var(--MI_THEME-love)' : 'currentColor',
				count: 6,
				radiusPx: 20,
				animated,
			});
		} else if (prev != null && myReaction == null) {
			triggerPakkiItemActivation({ currentEl: null, previousEl: reactButtonRef.current, animated });
		}
	}, [animated, myReaction, reactButtonRef]);

	useLayoutEffect(() => {
		const prev = prevIsRenotedRef.current;
		prevIsRenotedRef.current = isRenoted;
		if (!animated || prev === isRenoted) return;
		if (!prev && isRenoted) {
			runPakkiWaapi(renoteIconRef.current, [
				{ transform: 'rotate(0deg) scale(0.84)' },
				{ transform: 'rotate(180deg) scale(1.18)', offset: 0.65 },
				{ transform: 'rotate(180deg) scale(1)' },
			], {
				duration: 360,
				easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
			});
			spawnPakkiParticleBurst(renoteButtonRef.current, {
				color: 'var(--MI_THEME-success)',
				count: 6,
				radiusPx: 18,
				animated,
			});
		} else if (prev && !isRenoted) {
			runPakkiWaapi(renoteIconRef.current, [
				{ transform: 'rotate(0deg) scale(0.88)' },
				{ transform: 'rotate(-180deg) scale(1)' },
			], {
				duration: 240,
				easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			});
		}
	}, [animated, isRenoted, renoteButtonRef]);

	useLayoutEffect(() => {
		const prev = prevRepliesCountRef.current;
		prevRepliesCountRef.current = repliesCount;
		if (prev !== repliesCount) {
			animatePakkiNumberFlip(replyCountRef.current, repliesCount > prev ? 1 : -1, animated);
		}
	}, [animated, repliesCount]);

	useLayoutEffect(() => {
		const prev = prevRenoteCountRef.current;
		prevRenoteCountRef.current = renoteCount;
		if (prev !== renoteCount) {
			animatePakkiNumberFlip(renoteCountRef.current, renoteCount > prev ? 1 : -1, animated);
		}
	}, [animated, renoteCount]);

	useLayoutEffect(() => {
		const prev = prevReactionCountRef.current;
		prevReactionCountRef.current = reactionCount;
		if (prev !== reactionCount) {
			animatePakkiNumberFlip(reactCountRef.current, reactionCount > prev ? 1 : -1, animated);
		}
	}, [animated, reactionCount]);

	return h('footer', { className: styles.footer },
		h('button', {
			type: 'button',
			className: cx('_button', styles.footerButton),
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				triggerPakkiItemActivation({ currentEl: ev.currentTarget, animated });
				onReply();
			},
		},
		h('i', { className: 'ti ti-arrow-back-up' }),
		repliesCount > 0 && h('p', { ref: replyCountRef, className: styles.footerButtonCount }, formatPakkiNumber(repliesCount)),
		),
		isPakkiUi
			? h(Fragment, null,
				canPakkiRenote
					? h('button', {
						ref: renoteButtonRef,
						type: 'button',
						'data-pakki-renote-button': 'true',
						'data-pakki-renote-active': isRenoted ? 'true' : 'false',
						'aria-label': isRenoted ? pakkiI18n.ts.unrenote : pakkiI18n.ts.renote,
						'aria-pressed': isRenoted,
						title: isRenoted ? pakkiI18n.ts.unrenote : pakkiI18n.ts.renote,
						disabled: renoteBusy,
						className: cx('_button', styles.footerButton, isRenoted && styles.pakkiRenoteActive),
						onMouseEnter: openRenoteTooltip,
						onMouseLeave: closeRenoteTooltip,
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							ev.stopPropagation();
							triggerPakkiItemActivation({ currentEl: ev.currentTarget, animated });
							onTogglePakkiRenote();
						},
					},
					h('i', { ref: renoteIconRef, className: 'ti ti-repeat' }),
					renoteCount > 0 && h('p', { ref: renoteCountRef, className: styles.footerButtonCount }, formatPakkiNumber(renoteCount)),
					)
					: h('button', {
						type: 'button',
						className: cx('_button', styles.footerButton),
						disabled: true,
					}, h('i', { className: 'ti ti-ban' })),
				h('button', {
					type: 'button',
					'data-pakki-quote-button': 'true',
					'aria-label': pakkiI18n.ts.quote,
					title: pakkiI18n.ts.quote,
					disabled: !canPakkiRenote,
					className: cx('_button', styles.footerButton),
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						ev.stopPropagation();
						triggerPakkiItemActivation({ currentEl: ev.currentTarget, animated });
						onQuote();
					},
				}, h('i', { className: 'ti ti-quote' })),
			)
			: (
				canRenote
					? h('button', {
						ref: renoteButtonRef,
						type: 'button',
						className: cx('_button', styles.footerButton),
						onMouseEnter: openRenoteTooltip,
						onMouseLeave: closeRenoteTooltip,
						onMouseDown: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							ev.preventDefault();
							onOpenFallbackRenoteMenu();
						},
					},
					h('i', { className: 'ti ti-repeat' }),
					renoteCount > 0 && h('p', { className: styles.footerButtonCount }, formatPakkiNumber(renoteCount)),
					)
					: h('button', {
						type: 'button',
						className: cx('_button', styles.footerButton),
						disabled: true,
					}, h('i', { className: 'ti ti-ban' }))
			),
		isPakkiUi
			? h('button', {
				ref: reactButtonRef,
				type: 'button',
				'data-pakki-react-button': 'true',
				'data-pakki-react-state': reactState,
				className: cx(
					'_button',
					styles.footerButton,
					styles.pakkiReactButton,
					myReaction != null && styles.pakkiReactButtonActive,
				),
				onMouseEnter: openLikeOnlyTooltip,
				onMouseLeave: closeLikeOnlyTooltip,
				onClick: reactBtnHandlers.onClick,
			},
			myReaction == null
				? h('span', { ref: reactIconWrapRef, className: styles.pakkiCustomReactionWrap }, h('i', { className: 'ti ti-heart' }))
				: isPakkiHeartReaction(myReaction)
					? h('span', { ref: reactIconWrapRef, className: styles.pakkiCustomReactionWrap }, h('i', { className: cx('ti ti-heart-filled', styles.pakkiHeartFilled) }))
					: h('span', { ref: reactIconWrapRef, className: styles.pakkiCustomReactionWrap },
						h(PakkiReactionIcon, { reaction: myReaction, emojiUrl: myReactionEmojiUrl }),
					),
			showReactionCountText && h('p', { ref: reactCountRef, className: styles.footerButtonCount }, formatPakkiNumber(reactionCount)),
			)
			: h(Fragment, null,
				enableFallbackReactButton && myReaction == null && appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer && h('button', {
					ref: likeButtonRef,
					type: 'button',
					className: cx('_button', styles.footerButton),
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						ev.stopPropagation();
						onLike();
					},
				}, h('i', { className: 'ti ti-heart' })),
				h('button', {
					ref: reactButtonRef,
					type: 'button',
					className: cx('_button', styles.footerButton),
					onMouseEnter: openLikeOnlyTooltip,
					onMouseLeave: closeLikeOnlyTooltip,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						ev.stopPropagation();
						onToggleReact();
					},
				},
				(appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer) && myReaction != null
					? h('i', { className: 'ti ti-heart-filled', style: { color: 'var(--MI_THEME-love)' } })
					: myReaction != null
						? h('i', { className: 'ti ti-minus', style: { color: 'var(--MI_THEME-accent)' } })
						: (appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer)
							? h('i', { className: 'ti ti-heart' })
							: h('i', { className: 'ti ti-plus' }),
				showReactionCountText && h('p', { className: styles.footerButtonCount }, formatPakkiNumber(reactionCount)),
				),
			),
		showClipButtonInNoteFooter && h('button', {
			ref: clipButtonRef,
			type: 'button',
			className: cx('_button', styles.footerButton),
			onMouseDown: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.preventDefault();
				triggerPakkiItemActivation({ currentEl: ev.currentTarget, animated });
				onClip();
			},
		}, h('i', { className: 'ti ti-paperclip' })),
		isPakkiUi
			? h('button', {
				ref: reactionPickerButtonRef,
				type: 'button',
				'data-pakki-reaction-picker-button': 'true',
				'aria-label': pakkiI18n.ts.doReaction,
				title: pakkiI18n.ts.doReaction,
				disabled: appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer,
				className: cx('_button', styles.footerButton),
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					ev.stopPropagation();
					triggerPakkiItemActivation({ currentEl: ev.currentTarget, animated });
					onOpenReactionPicker(ev.currentTarget);
				},
			}, h('i', { className: 'ti ti-mood-plus' }))
			: h('button', {
				ref: menuButtonRef,
				type: 'button',
				className: cx('_button', styles.footerButton),
				onMouseDown: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					ev.preventDefault();
					onShowMenu();
				},
			}, h('i', { className: 'ti ti-dots' })),
		renoteTipRendered && renoteUsers && renoteButtonRef.current && h(PakkiUsersTooltip, {
			showing: renoteTipShowing,
			users: renoteUsers,
			count: renoteCount,
			anchorElement: renoteButtonRef.current,
			onClosed: () => setRenoteTipRendered(false),
		}),
		reactTipRendered && reactUsers && reactButtonRef.current && h(PakkiUsersTooltip, {
			showing: reactTipShowing,
			users: reactUsers,
			count: reactionCount,
			anchorElement: reactButtonRef.current,
			onClosed: () => setReactTipRendered(false),
		}),
	);
}
