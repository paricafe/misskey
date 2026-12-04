/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { Spinner, Tabs } from '@/ui/index.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';
import { UserInfoCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

type TagTab = 'all' | 'local' | 'files';
const TAG_TABS: readonly TagTab[] = ['all', 'local', 'files'];

export const TagView = memo(({ tag, isUserTag = false }: { tag: string; isUserTag?: boolean }) => {
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[] | null>(null);
	const [tab, setTab] = useState<TagTab>('all');

	const loadUsers = useCallback(async (opts?: { silent?: boolean }) => {
		if (!isUserTag) return;
		if (!opts?.silent) {
			setUsers(null);
		}
		try {
			const res = await pakkiApi<Misskey.entities.UserDetailed[]>('hashtags/users', {
				tag,
				origin: 'combined',
				sort: '+follower',
				limit: 30,
			});
			setUsers(Array.isArray(res) ? res : []);
		} catch {
			if (!opts?.silent) {
				setUsers([]);
			}
		}
	}, [isUserTag, tag]);

	useEffect(() => {
		if (!isUserTag) return;
		void loadUsers();
	}, [isUserTag, loadUsers]);

	const feedParams = tab === 'local'
		? { tag, localHostOnly: true }
		: tab === 'files'
			? { tag, withFiles: true }
			: { tag };

	return (
		<PageWithHeader title={`#${tag}`} icon="ti ti-hash">
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{!isUserTag ? (
					<div className="_gaps">
						<Tabs
							value={tab}
							onChange={setTab}
							items={[
								{ key: 'all', label: i18n.ts.all, icon: 'hash' },
								{ key: 'local', label: i18n.ts.local, icon: 'home' },
								{ key: 'files', label: i18n.ts.withFiles, icon: 'photo' },
							]}
						/>
						<SwipeableView tabs={TAG_TABS} activeTab={tab} onChangeTab={setTab}>
							<PaginatedNoteFeed endpoint="notes/search-by-tag" params={feedParams} limit={10} emptyText={i18n.ts.noNotes} />
						</SwipeableView>
					</div>
				) : (
					<PullToRefresh onRefresh={() => loadUsers({ silent: true })}>
						{users == null ? (
							<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
						) : users.length === 0 ? (
							<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
						) : (
							<div className={cardStyles.userGrid}>
								{users.map((u) => <UserInfoCard key={u.id} user={u} />)}
							</div>
						)}
					</PullToRefresh>
				)}
			</div>
		</PageWithHeader>
	);
});
