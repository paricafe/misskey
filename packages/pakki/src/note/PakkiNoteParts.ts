/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';
import type * as Misskey from 'misskey-js';
import { userPage } from '@@/js/user.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { PakkiTime } from '../mfm/PakkiMfmLeafNodes.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiAvatar, getPakkiUserPagePath } from '../ui/PakkiAvatar.js';
import { PakkiUserName } from './PakkiUserName.js';
import type { PakkiNoteContextValue } from './note-context.js';
import { getPakkiNoteSummary } from './pakki-note-actions.js';
import styles from './pakki-note.module.scss';

function renderTemplatedUserLine(template: string, token: string, userNode: ReturnType<typeof h>) {
	const parts = template.split(token);
	if (parts.length === 1) return template;
	return h(Fragment, null, parts[0], userNode, parts.slice(1).join(token));
}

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
			? renderTemplatedUserLine(pakkiI18n.ts.userSaysSomethingSensitive, '{name}', userLink)
			: noteCtx?.showSoftWordMutedWord !== true
				? renderTemplatedUserLine(pakkiI18n.ts.userSaysSomething, '{name}', userLink)
				: renderTemplatedUserLine(
					pakkiI18n.ts.userSaysSomethingAbout.replace('{word}', formatMutedWords(muted)),
					'{name}',
					userLink,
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

	return h('div', { className: wrapClass },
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
}: {
	rawNote: Misskey.entities.Note;
	isPakkiUi: boolean;
	mock: boolean;
	noteCtx: PakkiNoteContextValue | null;
	renoteTimeRef: RefObject<HTMLButtonElement | null>;
	onNavigatePath: (path: string, ev?: ReactMouseEvent<HTMLElement>) => void;
	onShowRenoteMenu: () => void;
}) {
	const renoteUserUrl = getPakkiUserPagePath(rawNote.user);
	const noteVisibilityLabel = rawNote.visibility === 'home'
		? pakkiI18n.ts._visibility.home
		: rawNote.visibility === 'followers'
			? pakkiI18n.ts._visibility.followers
			: rawNote.visibility === 'specified'
				? pakkiI18n.ts._visibility.specified
				: undefined;

	return h('div', { className: styles.renote },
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
		h('i', { className: 'ti ti-repeat', style: { marginRight: '4px' } }),
		h('span', { className: styles.renoteText },
			renderTemplatedUserLine(
				pakkiI18n.ts.renotedBy,
				'{user}',
				h('a', {
					className: styles.renoteUserName,
					href: renoteUserUrl,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => onNavigatePath(renoteUserUrl, ev),
					onMouseEnter: noteCtx?.onUserPreviewEnter
						? (ev: ReactMouseEvent<HTMLAnchorElement>) => noteCtx.onUserPreviewEnter?.(rawNote.userId, ev.currentTarget)
						: undefined,
					onMouseLeave: noteCtx?.onUserPreviewLeave ? () => noteCtx.onUserPreviewLeave?.() : undefined,
				}, h(PakkiUserName, { user: rawNote.user })),
			),
		),
		h('div', { className: styles.renoteInfo },
			h('button', {
				ref: renoteTimeRef,
				type: 'button',
				className: cx('_button', styles.renoteTime),
				onMouseDown: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					ev.preventDefault();
					onShowRenoteMenu();
				},
			},
			h('i', { className: cx('ti ti-dots', styles.renoteMenu) }),
			h(PakkiTime, { time: rawNote.createdAt }),
			),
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
			rawNote.channel && !isPakkiUi && h('span', {
				style: { marginLeft: '0.5em' },
				title: rawNote.channel.name,
			}, h('i', { className: 'ti ti-device-tv' })),
		),
	);
}
