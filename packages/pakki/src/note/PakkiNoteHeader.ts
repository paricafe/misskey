/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { notePage } from '@@/js/note.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiAcct } from '../mfm/PakkiAcct.js';
import { PakkiTime } from '../mfm/PakkiMfmLeafNodes.js';
import { cx, h } from '../shell/h.js';
import { getPakkiUserPagePath } from '../ui/PakkiAvatar.js';
import { PakkiUserName } from './PakkiUserName.js';
import { usePakkiNoteContext } from './note-context.js';
import styles from './pakki-note-header.module.scss';

export type PakkiNoteHeaderProps = {
	note: Misskey.entities.Note;
	mini?: boolean;
	mock?: boolean;
	className?: string;
};

export function PakkiNoteHeader({
	note,
	mock = false,
	className,
}: PakkiNoteHeaderProps) {
	const bridge = useOptionalPakkiBridge();
	const noteCtx = usePakkiNoteContext();
	const [isDetail, setIsDetail] = useState(false);

	const userPath = getPakkiUserPagePath(note.user);
	const noteUrl = notePage(note);
	const visibility = note.visibility;

	const navigateInternal = (ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		ev.stopPropagation();
		if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
			if (noteCtx?.onNavigate) {
				noteCtx.onNavigate(path);
			} else if (bridge) {
				bridge.actions.navigate(path);
			}
		}
	};

	const visibilityLabel = visibility === 'home'
		? pakkiI18n.ts._visibility.home
		: visibility === 'followers'
			? pakkiI18n.ts._visibility.followers
			: visibility === 'specified'
				? pakkiI18n.ts._visibility.specified
				: undefined;

	return h('header', { className: cx(styles.root, className) },
		h('div', { className: styles.section },
			h('div', { className: styles.nameRow },
				mock
					? h('div', { className: styles.name }, h(PakkiUserName, { user: note.user }))
					: h('a', {
						className: styles.name,
						href: userPath,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateInternal(ev, userPath),
						onMouseEnter: noteCtx?.onUserPreviewEnter
							? (ev: ReactMouseEvent<HTMLAnchorElement>) => noteCtx.onUserPreviewEnter?.(note.user.id, ev.currentTarget)
							: undefined,
						onMouseLeave: noteCtx?.onUserPreviewLeave
							? () => noteCtx.onUserPreviewLeave?.()
							: undefined,
					}, h(PakkiUserName, { user: note.user })),
				note.user.isBot && h('div', { className: styles.isBot }, 'bot'),
				note.user.badgeRoles && note.user.badgeRoles.length > 0 && h('div', { className: styles.badgeRoles },
					note.user.badgeRoles.map((role, index) => h('img', {
						key: `${role.name}-${index}`,
						className: styles.badgeRole,
						src: role.iconUrl ?? undefined,
						alt: role.name,
						title: role.name,
					})),
				),
			),
			h('div', {
				className: cx(
					styles.username,
					Boolean(note.user.host && note.user.instance?.themeColor) && styles.usernameFullAlpha,
				),
			}, h(PakkiAcct, { user: note.user, interactiveHost: true })),
		),
		h('div', { className: styles.section },
			h('div', { className: styles.info },
				note.updatedAt && h('span', {
					style: { marginRight: '0.5em' },
					title: pakkiI18n.ts.edited,
				}, h('i', { className: 'ti ti-pencil' })),
				mock
					? h('div', null, h(PakkiTime, { time: note.createdAt, colored: true }))
					: h('a', {
						href: noteUrl,
						style: { textDecoration: 'none', userSelect: 'none' },
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateInternal(ev, noteUrl),
						onMouseEnter: () => setIsDetail(true),
						onMouseLeave: () => setIsDetail(false),
					}, h(PakkiTime, {
						time: note.createdAt,
						mode: noteCtx?.showDetailTimeWhenHover && isDetail ? 'detail' : undefined,
						colored: true,
					})),
				visibility !== 'public' && h('span', {
					style: { marginLeft: '0.5em' },
					title: visibilityLabel,
				},
				visibility === 'home'
					? h('i', { className: 'ti ti-home' })
					: visibility === 'followers'
						? h('i', { className: 'ti ti-lock' })
						: visibility === 'specified'
							? h('i', { className: 'ti ti-mail' })
							: null,
				),
				note.localOnly && h('span', {
					style: { marginLeft: '0.5em' },
					title: pakkiI18n.ts._visibility.disableFederation,
				}, h('i', { className: 'ti ti-rocket-off' })),
			),
		),
	);
}
