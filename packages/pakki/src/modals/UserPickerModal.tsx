/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { acct } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { resolveUserPicker, useOverlaySnapshot } from '@/core/overlay.js';
import styles from '@/modals/modals.module.scss';
import polish from '@/modals/overlay-polish.module.scss';
import { Button, Icon, Input, Modal, Spinner } from '@/ui/index.js';

function parseUserSearchQuery(raw: string): { username?: string; host?: string } | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const withoutLeadingAt = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;
	const atIndex = withoutLeadingAt.indexOf('@');
	if (atIndex === -1) {
		const username = withoutLeadingAt.trim();
		return username ? { username } : null;
	}
	const username = withoutLeadingAt.slice(0, atIndex).trim();
	const host = withoutLeadingAt.slice(atIndex + 1).trim();
	if (!username && !host) return null;
	const parsed: { username?: string; host?: string } = {};
	if (username) parsed.username = username;
	if (host) parsed.host = host;
	return parsed;
}

export const UserPickerModal = memo(() => {
	const { modals } = useOverlaySnapshot();
	const picker = modals.userPicker;
	const [query, setQuery] = useState('');
	const [users, setUsers] = useState<Misskey.entities.UserLite[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		if (!picker) {
			setUsers([]);
			setLoading(false);
			return;
		}
		setQuery('');
		setUsers([]);
		setLoading(true);
	}, [picker]);

	useEffect(() => {
		if (!picker) return;
		let alive = true;
		const timer = window.setTimeout(() => {
			setLoading(true);
			const parsed = parseUserSearchQuery(query);
			const req = parsed
				? pakkiApi('users/search-by-username-and-host', { ...parsed, limit: 20 })
				: pakkiApi('users', { limit: 20, origin: 'local' });
			void req
				.then((list) => {
					if (alive) setUsers(Array.isArray(list) ? (list as Misskey.entities.UserLite[]) : []);
				})
				.catch(() => {
					if (alive) setUsers([]);
				})
				.finally(() => {
					if (alive) setLoading(false);
				});
		}, 160);
		return () => {
			alive = false;
			window.clearTimeout(timer);
		};
	}, [picker, query]);

	return (
		<Modal
			open={Boolean(picker)}
			tier="modal"
			width={460}
			title={i18n.ts.selectUser}
			icon="users"
			onClose={() => resolveUserPicker(null)}
			footer={<Button onClick={() => resolveUserPicker(null)}>{i18n.ts.cancel}</Button>}
		>
			{picker && (
				<div className={polish.pickerBodyStack}>
					<Input
						autoFocus
						value={query}
						onChange={setQuery}
						placeholder={i18n.ts.search}
						icon="search"
						clearable
					/>
					{loading ? (
						<div className={polish.centerSpinner}>
							<Spinner size="md" inline />
							<span>{i18n.ts.loading}</span>
						</div>
					) : users.length === 0 ? (
						<div className={polish.centerSpinner}>
							<Icon name="user-off" size={20} />
							<span>{i18n.ts.noUsers}</span>
						</div>
					) : (
						<div className={styles.listGrid}>
							{users.map((user) => (
								<button
									key={user.id}
									type="button"
									className={styles.listRow}
									onClick={() => resolveUserPicker(user)}
								>
									<img
										src={user.avatarUrl ?? ''}
										alt=""
										style={{ width: '34px', height: '34px', borderRadius: '999px', objectFit: 'cover' }}
									/>
									<div style={{ minWidth: 0, flex: '1 1 auto' }}>
										<div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
											{user.name ?? user.username}
										</div>
										<div style={{ fontSize: '0.8rem', opacity: 0.7 }}>@{acct(user)}</div>
									</div>
								</button>
							))}
						</div>
					)}
				</div>
			)}
		</Modal>
	);
});
