/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { LoadingSpinner } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, PillTabs, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';
import { RolePreviewCard, UserInfoCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

export const ExploreView = memo(({ initialTab = 'featured' }: { initialTab?: string }) => {
	const [tab, setTab] = useState(initialTab);
	const [subTab, setSubTab] = useState<'notes' | 'polls'>('notes');
	const [pinnedUsers, setPinnedUsers] = useState<Misskey.entities.UserDetailed[] | null>(null);
	const [exploreUsers, setExploreUsers] = useState<Misskey.entities.UserDetailed[] | null>(null);
	const [roles, setRoles] = useState<Misskey.entities.Role[] | null>(null);

	useEffect(() => {
		if (tab === 'users') {
			let cancelled = false;
			void Promise.all([
				pakkiApi<Misskey.entities.UserDetailed[]>('pinned-users', {}).catch(() => []),
				pakkiApi<Misskey.entities.UserDetailed[]>('users', { limit: 12, sort: '+updatedAt', state: 'alive', origin: 'local' }).catch(() => []),
			]).then(([pinned, users]) => {
				if (!cancelled) {
					setPinnedUsers(pinned);
					setExploreUsers(users);
				}
			});
			return () => { cancelled = true; };
		}
		if (tab === 'roles') {
			let cancelled = false;
			void pakkiApi<Misskey.entities.Role[]>('roles/list', {})
				.then((res) => {
					if (!cancelled) setRoles(res.filter((r) => r.target === 'manual'));
				})
				.catch(() => { if (!cancelled) setRoles([]); });
			return () => { cancelled = true; };
		}
		return undefined;
	}, [tab]);

	const tabs: PakkiPageHeaderTab[] = [
		{ key: 'featured', title: i18n.ts.featured, icon: 'ti ti-bolt' },
		{ key: 'users', title: i18n.ts.users, icon: 'ti ti-users' },
		{ key: 'roles', title: i18n.ts.roles, icon: 'ti ti-badges' },
	];

	return (
		<PageWithHeader
			title={i18n.ts.explore}
			icon="ti ti-hash"
			tabs={tabs}
			activeTab={tab}
			onChangeTab={setTab}
		>
			{tab === 'featured' && (
				<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
					<div className="_gaps">
						<PillTabs
							items={[
								{ key: 'notes', title: i18n.ts.notes },
								{ key: 'polls', title: i18n.ts.poll },
							]}
							activeKey={subTab}
							onChange={(k) => setSubTab(k as 'notes' | 'polls')}
						/>
						{subTab === 'notes' ? (
							<PaginatedNoteFeed endpoint="notes/featured" withControl limit={10} />
						) : (
							<PaginatedNoteFeed endpoint="notes/polls/recommendation" params={{ excludeChannels: true }} offsetMode withControl limit={10} />
						)}
					</div>
				</div>
			)}

			{tab === 'users' && (
				<div className="_spacer" style={{ '--MI_SPACER-w': '1200px' } as CSSProperties}>
					{pinnedUsers == null || exploreUsers == null ? (
						<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
					) : (
						<div className="_gaps">
							{pinnedUsers.length > 0 && (
								<div>
									<div className={headerStyles.foldHeader}>
										<span className={headerStyles.foldTitle}>{i18n.ts.pinnedUsers}</span>
										<span className={headerStyles.foldDivider} />
									</div>
									<div className={cardStyles.userGrid}>
										{pinnedUsers.map((u) => <UserInfoCard key={u.id} user={u} />)}
									</div>
								</div>
							)}
							<div>
								<div className={headerStyles.foldHeader}>
									<span className={headerStyles.foldTitle}>{i18n.ts.popularUsers}</span>
									<span className={headerStyles.foldDivider} />
								</div>
								<div className={cardStyles.userGrid}>
									{exploreUsers.map((u) => <UserInfoCard key={u.id} user={u} />)}
								</div>
							</div>
						</div>
					)}
				</div>
			)}

			{tab === 'roles' && (
				<div className="_spacer" style={{ '--MI_SPACER-w': '700px' } as CSSProperties}>
					{roles == null ? (
						<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
					) : roles.length === 0 ? (
						<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
					) : (
						<div className="_gaps">
							{roles.map((r) => <RolePreviewCard key={r.id} role={r} />)}
						</div>
					)}
				</div>
			)}
		</PageWithHeader>
	);
});
