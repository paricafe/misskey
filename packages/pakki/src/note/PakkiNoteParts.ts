/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { notePage } from '@@/js/note.js';
import { userPage } from '@@/js/user.js';
import { pakkiI18n, renderPakkiTsxWithSlots } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar, getPakkiUserPagePath } from '../ui/PakkiAvatar.js';
import { PakkiNoteTimestamp } from './PakkiNoteTimestamp.js';
import { PakkiUserName } from './PakkiUserName.js';
import { getPakkiNoteSummary } from './pakki-note-actions.js';
import styles from './pakki-note.module.scss';
import type { PakkiNoteContextValue } from './note-context.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';

const NOTE_USER_MARKER = '__PAKKI_NOTE_USER__';

function formatMutedWords(muted: ReadonlyArray<string | readonly string[]>): string {
	return muted
		.map((words) => (Array.isArray(words) ? words.join() : String(words)))
		.slice(0, 3)
		.join(' ');
}

export function PakkiNoteMutedView({
	appearNote,
	muted,
	noteCtx,
	className,
	onUnmute,
	onNavigatePath,
}: {
	appearNote: Misskey.entities.Note;
	muted: ReadonlyArray<string | readonly string[]> | 'sensitiveMute';
	noteCtx: PakkiNoteContextValue | null;
	className?: string;
	onUnmute: () => void;
	onNavigatePath: (path: string, ev?: ReactMouseEvent<HTMLElement>) => void;
}) {
	const userUrl = userPage(appearNote.user);
	const userLink = h('a', {
		href: userUrl,
		'data-pakki-profile-part': 'name',
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => onNavigatePath(userUrl, ev),
		onMouseEnter: noteCtx?.onUserPreviewEnter
			? (ev: ReactMouseEvent<HTMLAnchorElement>) => noteCtx.onUserPreviewEnter?.(appearNote.userId, ev.currentTarget)
			: undefined,
		onMouseLeave: noteCtx?.onUserPreviewLeave ? () => noteCtx.onUserPreviewLeave?.() : undefined,
	}, h(PakkiUserName, { user: appearNote.user }));

	return h('div', {
		className: cx(styles.muted, className),
		onClick: onUnmute,
	},
	h('small', null,
		muted === 'sensitiveMute'
			? renderPakkiTsxWithSlots(pakkiI18n.tsx.userSaysSomethingSensitive({ name: NOTE_USER_MARKER }), { [NOTE_USER_MARKER]: userLink })
			: noteCtx?.showSoftWordMutedWord !== true
				? renderPakkiTsxWithSlots(pakkiI18n.tsx.userSaysSomething({ name: NOTE_USER_MARKER }), { [NOTE_USER_MARKER]: userLink })
				: renderPakkiTsxWithSlots(
					pakkiI18n.tsx.userSaysSomethingAbout({ name: NOTE_USER_MARKER, word: formatMutedWords(muted) }),
					{ [NOTE_USER_MARKER]: userLink },
				),
	),
	);
}

export function PakkiNoteCollapsedRow({
	targetNote,
	kind,
	mock,
	noteCtx,
	onNavigatePath,
	onExpand,
}: {
	targetNote: Misskey.entities.Note;
	kind: 'inReplyTo' | 'renoteTarget';
	mock: boolean;
	noteCtx: PakkiNoteContextValue | null;
	onNavigatePath: (path: string, ev?: ReactMouseEvent<HTMLElement>) => void;
	onExpand: () => void;
}) {
	const wrapClass = kind === 'inReplyTo' ? styles.collapsedInReplyTo : styles.collapsedRenoteTarget;
	const avatarClass = kind === 'inReplyTo' ? styles.collapsedInReplyToAvatar : styles.collapsedRenoteTargetAvatar;
	const textClass = kind === 'inReplyTo' ? styles.collapsedInReplyToText : styles.collapsedRenoteTargetText;

	return h('div', { className: wrapClass, 'data-pakki-profile-source': '' },
		h(PakkiAvatar, {
			className: avatarClass,
			user: targetNote.user,
			link: !mock,
			preview: !mock,
			onNavigate: (p) => onNavigatePath(p),
			onPreviewEnter: noteCtx?.onUserPreviewEnter,
			onPreviewLeave: noteCtx?.onUserPreviewLeave,
		}),
		h(PakkiMfm, {
			text: getPakkiNoteSummary(targetNote),
			plain: true,
			nowrap: true,
			author: targetNote.user,
			nyaize: 'respect',
			className: cx(textClass, '_textAutoSpacing'),
			onClick: (ev: ReactMouseEvent<HTMLElement>) => {
				ev.stopPropagation();
				onExpand();
			},
		}),
	);
}

export function PakkiNoteRenoteHeader({
	rawNote,
	isPakkiUi,
	mock,
	noteCtx,
	renoteTimeRef,
	onNavigatePath,
	onShowRenoteMenu,
	expanded,
	onToggle,
}: {
	rawNote: Misskey.entities.Note;
	isPakkiUi: boolean;
	mock: boolean;
	noteCtx: PakkiNoteContextValue | null;
	renoteTimeRef: RefObject<HTMLButtonElement | null>;
	onNavigatePath: (path: string, ev?: ReactMouseEvent<HTMLElement>) => void;
	onShowRenoteMenu: () => void;
	expanded?: boolean;
	onToggle?: () => void;
}) {
	const renoteUserUrl = getPakkiUserPagePath(rawNote.user);
	const renoteUrl = notePage(rawNote);
	const noteVisibilityLabel = rawNote.visibility === 'home'
		? pakkiI18n.ts._visibility.home
		: rawNote.visibility === 'followers'
			? pakkiI18n.ts._visibility.followers
			: rawNote.visibility === 'specified'
				? pakkiI18n.ts._visibility.specified
				: undefined;

	return h('div', { className: styles.renote, 'data-pakki-profile-source': '', 'data-pakki-profile-note': rawNote.id },
		rawNote.channel && h('div', { className: styles.colorBar, style: { background: rawNote.channel.color } }),
		h(PakkiAvatar, {
			className: styles.renoteAvatar,
			user: rawNote.user,
			link: !mock,
			preview: !mock,
			onNavigate: (p) => onNavigatePath(p),
			onPreviewEnter: noteCtx?.onUserPreviewEnter,
			onPreviewLeave: noteCtx?.onUserPreviewLeave,
		}),
		h('i', { className: cx('ti ti-repeat', styles.renoteIcon), style: { marginRight: '4px' } }),
		h('span', { className: styles.renoteText },
			renderPakkiTsxWithSlots(
				pakkiI18n.tsx.renotedBy({ user: NOTE_USER_MARKER }),
				{
					[NOTE_USER_MARKER]: h('a', {
						className: styles.renoteUserName,
						'data-pakki-profile-part': 'name',
						href: renoteUserUrl,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => onNavigatePath(renoteUserUrl, ev),
						onMouseEnter: noteCtx?.onUserPreviewEnter
							? (ev: ReactMouseEvent<HTMLAnchorElement>) => noteCtx.onUserPreviewEnter?.(rawNote.userId, ev.currentTarget)
							: undefined,
						onMouseLeave: noteCtx?.onUserPreviewLeave ? () => noteCtx.onUserPreviewLeave?.() : undefined,
					}, h(PakkiUserName, { user: rawNote.user })),
				},
			),
		),
		h('div', { className: styles.renoteInfo },
			expanded != null && h('button', {
				type: 'button',
				'data-pakki-renote-toggle': '',
				'aria-label': expanded ? pakkiI18n.ts.showLess : pakkiI18n.ts.showMore,
				'aria-expanded': expanded,
				className: cx('_button', styles.renoteMenu, styles.foldToggle),
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					ev.stopPropagation();
					onToggle?.();
				},
			}, h('i', { className: 'ti ti-chevron-down', 'aria-hidden': true })),
			h('button', {
				ref: renoteTimeRef,
				type: 'button',
				className: cx('_button', styles.renoteMenu),
				'aria-label': pakkiI18n.ts.more,
				'aria-haspopup': 'menu',
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					ev.stopPropagation();
					onShowRenoteMenu();
				},
			}, h('i', { className: 'ti ti-dots' })),
			h(PakkiNoteTimestamp, {
				key: rawNote.id,
				href: renoteUrl,
				time: rawNote.createdAt,
				colored: false,
				mock,
				showOnHover: noteCtx?.showDetailTimeWhenHover,
				onNavigate: (ev) => onNavigatePath(renoteUrl, ev),
			}),
			rawNote.visibility !== 'public' && h('span', {
				style: { marginLeft: '0.5em' },
				title: noteVisibilityLabel,
			},
			rawNote.visibility === 'home'
				? h('i', { className: 'ti ti-home' })
				: rawNote.visibility === 'followers'
					? h('i', { className: 'ti ti-lock' })
					: rawNote.visibility === 'specified'
						? h('i', { className: 'ti ti-mail' })
						: null,
			),
			rawNote.localOnly && h('span', {
				style: { marginLeft: '0.5em' },
				title: pakkiI18n.ts._visibility.disableFederation,
			}, h('i', { className: 'ti ti-rocket-off' })),
			rawNote.channel && h('span', {
				style: { marginLeft: '0.5em', color: rawNote.channel.color },
				title: rawNote.channel.name,
			}, h('i', { className: 'ti ti-device-tv' })),
		),
	);
}
