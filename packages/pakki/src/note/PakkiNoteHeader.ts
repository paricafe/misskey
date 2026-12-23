/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { notePage } from '@@/js/note.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { formatPakkiDateTime } from '../core/locale-format.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiAcct } from '../mfm/PakkiAcct.js';
import { cx, h } from '../shell/h.js';
import { getPakkiUserPagePath } from '../ui/PakkiAvatar.js';
import { PakkiNoteTimestamp } from './PakkiNoteTimestamp.js';
import { PakkiUserName } from './PakkiUserName.js';
import { usePakkiNoteContext } from './note-context.js';
import styles from './pakki-note-header.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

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
						'data-pakki-profile-part': 'name',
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
				note.updatedAt && (
					mock
						? h('span', {
							style: { marginRight: '0.5em' },
							title: `${pakkiI18n.ts.edited} (${formatPakkiDateTime(note.updatedAt)})`,
						}, h('i', { className: 'ti ti-pencil' }))
						: h('button', {
							type: 'button',
							className: styles.editedButton,
							title: `${pakkiI18n.ts.edited} (${formatPakkiDateTime(note.updatedAt)})`,
							'aria-label': `${pakkiI18n.ts.edited} (${formatPakkiDateTime(note.updatedAt)})`,
							'data-testid': 'pakki-note-edited-indicator',
							onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
								ev.stopPropagation();
								void import('../overlays/PakkiNoteEditHistoryDialog.js').then((m) => m.pakkiOpenNoteEditHistoryDialog(note));
							},
						}, h('i', { className: 'ti ti-pencil' }))
				),
				h(PakkiNoteTimestamp, {
					key: note.id,
					time: note.createdAt,
					href: noteUrl,
					mock,
					showOnHover: noteCtx?.showDetailTimeWhenHover,
					onNavigate: (ev) => navigateInternal(ev, noteUrl),
				}),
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
