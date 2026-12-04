/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { LoadingSpinner } from '@/note/Primitives.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';
import { UserInfoCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

export const TagView = memo(({ tag, isUserTag = false }: { tag: string; isUserTag?: boolean }) => {
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[] | null>(null);

	useEffect(() => {
		if (!isUserTag) return;
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserDetailed[]>('users/search-by-username-and-host', { username: tag, limit: 30 })
			.then((res) => { if (!cancelled) setUsers(res); })
			.catch(() => { if (!cancelled) setUsers([]); });
		return () => { cancelled = true; };
	}, [isUserTag, tag]);

	return (
		<PageWithHeader title={`#${tag}`} icon="ti ti-hash">
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{!isUserTag ? (
					<PaginatedNoteFeed endpoint="notes/search-by-tag" params={{ tag }} limit={10} emptyText={i18n.ts.noNotes} />
				) : users == null ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : users.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
				) : (
					<div className={cardStyles.userGrid}>
						{users.map((u) => <UserInfoCard key={u.id} user={u} />)}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});
