/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { notePage } from '@@/js/note.js';
import { userPage } from '@@/js/user.js';
import { i18n } from '@/core/i18n.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import styles from '@/note/note-header.module.scss';
import { AcctText, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';

export const NoteHeader = memo(({
	note,
	mock = false,
}: {
	note: Misskey.entities.Note;
	mock?: boolean;
}) => {
	const showDetailHover = usePref('showDetailTimeWhenHover');
	const [isDetail, setIsDetail] = useState(false);

	const userHref = userPage(note.user);
	const noteHref = notePage(note);

	return (
		<header className={styles.root}>
			<div className={styles.sectionLeft}>
				<div className={styles.nameRow}>
					{mock ? (
						<div className={styles.name}>
							<UserNameText user={note.user} />
						</div>
					) : (
						<a
							href={userHref}
							className={styles.name}
							onClick={(ev) => {
								ev.stopPropagation();
								if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
								ev.preventDefault();
								navigateTo(userHref);
							}}
						>
							<UserNameText user={note.user} />
						</a>
					)}
					{note.user.isBot && <div className={styles.isBot}>bot</div>}
					{note.user.badgeRoles && note.user.badgeRoles.length > 0 && (
						<div className={styles.badgeRoles}>
							{note.user.badgeRoles.map((role, idx) => (
								<img
									key={`${role.name}-${idx}`}
									title={role.name}
									className={styles.badgeRole}
									src={role.iconUrl!}
									alt={role.name}
								/>
							))}
						</div>
					)}
				</div>
				<div className={cx(styles.username, Boolean(note.user.host && note.user.instance?.themeColor) && styles.usernameFullAlpha)}>
					<AcctText user={note.user} interactiveHost />
				</div>
			</div>

			<div className={styles.sectionRight}>
				<div className={styles.info}>
					{note.updatedAt && (
						<span style={{ marginRight: '0.5em' }} title={i18n.ts.edited}>
							<i className="ti ti-pencil" />
						</span>
					)}
					{mock ? (
						<div>
							<TimeText time={note.createdAt} colored />
						</div>
					) : (
						<a
							href={noteHref}
							className={styles.timeLink}
							onMouseEnter={() => setIsDetail(true)}
							onMouseLeave={() => setIsDetail(false)}
							onClick={(ev) => {
								ev.stopPropagation();
								if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
								ev.preventDefault();
								navigateTo(noteHref);
							}}
						>
							<TimeText
								time={note.createdAt}
								mode={showDetailHover && isDetail ? 'detail' : undefined}
								colored
							/>
						</a>
					)}
					{note.visibility !== 'public' && (
						<span className={styles.metaIcon} title={i18n.ts._visibility[note.visibility]}>
							{note.visibility === 'home' && <i className="ti ti-home" />}
							{note.visibility === 'followers' && <i className="ti ti-lock" />}
							{note.visibility === 'specified' && <i className="ti ti-mail" />}
						</span>
					)}
					{note.localOnly && (
						<span className={styles.metaIcon} title={i18n.ts._visibility.disableFederation}>
							<i className="ti ti-rocket-off" />
						</span>
					)}
				</div>
			</div>
		</header>
	);
});
