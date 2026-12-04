/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as Misskey from 'misskey-js';
import { acct } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { resolveUserPicker, useOverlaySnapshot } from '@/core/overlay.js';
import styles from '@/modals/modals.module.scss';
import { cx } from '@/shell/h.js';

export const UserPickerModal = memo(() => {
	const { modals } = useOverlaySnapshot();
	const picker = modals.userPicker;
	const [query, setQuery] = useState('');
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		if (!picker) return;
		setQuery('');
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') resolveUserPicker(null);
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [picker]);

	useEffect(() => {
		if (!picker) return;
		let cancelled = false;
		const timer = window.setTimeout(async () => {
			setLoading(true);
			try {
				const res = await pakkiApi<Misskey.entities.UserDetailed[]>('users/search', {
					query: query.trim() || ' ',
					limit: 20,
				});
				if (!cancelled) setUsers(Array.isArray(res) ? res : []);
			} catch {
				if (!cancelled) setUsers([]);
			} finally {
				if (!cancelled) setLoading(false);
			}
		}, 160);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [picker, query]);

	if (!picker) return null;

	return createPortal(
		<div className={styles.backdrop} onClick={() => resolveUserPicker(null)}>
			<div
				className={styles.dialogBox}
				role="dialog"
				aria-modal="true"
				aria-label={i18n.ts.selectUser}
				onClick={(ev) => ev.stopPropagation()}
			>
				<h3 className={styles.dialogTitle}>{i18n.ts.selectUser}</h3>
				<input
					type="search"
					value={query}
					className={styles.dialogInput}
					placeholder={i18n.ts.search}
					autoFocus
					onChange={(ev) => setQuery(ev.target.value)}
				/>
				<div className={styles.listGrid}>
					{loading ? (
						<div className={styles.dialogBody}>{i18n.ts.loading}</div>
					) : users.length === 0 ? (
						<div className={styles.dialogBody}>{i18n.ts.noUsers}</div>
					) : (
						users.map((user) => (
							<button
								key={user.id}
								type="button"
								className={styles.listRow}
								onClick={() => resolveUserPicker(user)}
							>
								<img
									src={user.avatarUrl}
									alt=""
									style={{ width: '32px', height: '32px', borderRadius: 'var(--pakki-radius-avatar, 26%)', objectFit: 'cover', flexShrink: 0 }}
								/>
								<span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
									<strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
										{user.name || user.username}
									</strong>
									<small style={{ color: 'var(--pakki-fg-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
										@{acct(user)}
									</small>
								</span>
							</button>
						))
					)}
				</div>
				<div className={styles.dialogActions}>
					<button type="button" className={styles.btn} onClick={() => resolveUserPicker(null)}>
						{i18n.ts.cancel}
					</button>
				</div>
			</div>
		</div>,
		window.document.body,
	);
});
