/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { ingestPakkiUsers } from '../../core/entity-store.js';
import { formatPakkiNumber } from '../../note/pakki-note-actions.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import styles from './pakki-pages-shared.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiListMemberAvatarsProps = {
	userIds: readonly string[];
	limit?: number;
};

export function PakkiListMemberAvatars({ userIds, limit = 10 }: PakkiListMemberAvatarsProps) {
	const targetKey = userIds.slice(0, limit).join(',');
	const [loaded, setLoaded] = useState<{ key: string; users: Misskey.entities.UserLite[] }>();
	const users = loaded?.key === targetKey ? loaded.users : null;

	useEffect(() => {
		if (!targetKey) return;
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserDetailed[]>('users/show', {
			userIds: targetKey.split(','),
		}).then((res) => {
			if (cancelled) return;
			const members = Array.isArray(res) ? res : [];
			ingestPakkiUsers(members);
			setLoaded({ key: targetKey, users: members });
		}, () => {
			if (!cancelled) setLoaded({ key: targetKey, users: [] });
		});
		return () => { cancelled = true; };
	}, [targetKey]);

	if (!targetKey || users?.length === 0) return null;
	const remaining = userIds.length - (users?.length ?? limit);
	return h('div', { className: styles.listAvatarsRow, 'aria-busy': !users },
		users ? users.map(member => h(PakkiAvatar, {
			key: member.id,
			user: member,
			indicator: true,
			className: styles.listMemberAvatar,
		})) : userIds.slice(0, limit).map(id => h('span', {
			key: id,
			'aria-hidden': true,
			className: cx(styles.listMemberAvatar, styles.listMemberPlaceholder),
		})),
		remaining > 0 && h('span', { className: styles.listMemberCount }, `+${formatPakkiNumber(remaining)}`),
	);
}
