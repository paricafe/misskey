/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { navigateTo } from '@/core/router.js';
import { cx } from '@/shell/h.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';
import { UserInfoCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

export const SearchView = memo(({ initialQuery = '' }: { initialQuery?: string }) => {
	const [query, setQuery] = useState(initialQuery);
	const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
	const [tab, setTab] = useState<'notes' | 'users'>('notes');
	const [userOrigin, setUserOrigin] = useState<'combined' | 'local' | 'remote'>('combined');
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [usersSearched, setUsersSearched] = useState(false);

	useEffect(() => {
		setQuery(initialQuery);
		setSubmittedQuery(initialQuery);
	}, [initialQuery]);

	useEffect(() => {
		if (tab !== 'users' || !submittedQuery.trim()) return;
		void pakkiApi<Misskey.entities.UserDetailed[]>('users/search', {
			query: submittedQuery.trim(),
			origin: userOrigin,
			limit: 30,
		}).then((res) => {
			setUsers(res);
			setUsersSearched(true);
		}).catch(() => {
			setUsers([]);
			setUsersSearched(true);
		});
	}, [submittedQuery, tab, userOrigin]);

	const tabs: PakkiPageHeaderTab[] = [
		{ key: 'notes', title: i18n.ts.notes, icon: 'ti ti-pencil' },
		{ key: 'users', title: i18n.ts.users, icon: 'ti ti-users' },
	];

	return (
		<PageWithHeader
			title={i18n.ts.search}
			subtitle={submittedQuery || undefined}
			icon="ti ti-search"
			tabs={tabs}
			activeTab={tab}
			onChangeTab={(k) => setTab(k as typeof tab)}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				<div className="_gaps">
					<form
						style={{ display: 'flex', gap: '8px' }}
						onSubmit={(ev) => {
							ev.preventDefault();
							const next = query.trim();
							setSubmittedQuery(next);
							navigateTo(next ? `/search?q=${encodeURIComponent(next)}` : '/search', { mode: 'replace' });
						}}
					>
						<input
							className={headerStyles.pakkiInput}
							type="search"
							value={query}
							placeholder={i18n.ts.search}
							onChange={(ev) => setQuery(ev.target.value)}
						/>
						<button type="submit" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary, headerStyles.pakkiBtnRounded)}>
							{i18n.ts.search}
						</button>
					</form>

					{tab === 'notes' && submittedQuery.trim() !== '' && (
						<PaginatedNoteFeed
							endpoint="notes/search"
							params={{ query: submittedQuery.trim() }}
							limit={10}
							offsetMode
							emptyText={i18n.ts.nothing}
						/>
					)}

					{tab === 'users' && (
						<div className="_gaps_s">
							<div style={{ display: 'flex', gap: '8px' }}>
								{(['combined', 'local', 'remote'] as const).map((orig) => (
									<button
										key={orig}
										type="button"
										className={cx('_button', headerStyles.pakkiBtn, userOrigin === orig && headerStyles.pakkiBtnPrimary)}
										onClick={() => setUserOrigin(orig)}
									>
										{orig === 'combined' ? i18n.ts.all : orig === 'local' ? i18n.ts.local : i18n.ts.remote}
									</button>
								))}
							</div>
							{usersSearched && users.length === 0 ? (
								<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
							) : (
								<div className={cardStyles.userGrid}>
									{users.map((u) => <UserInfoCard key={u.id} user={u} />)}
								</div>
							)}
						</div>
					)}
				</div>
			</div>
		</PageWithHeader>
	);
});
