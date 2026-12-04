/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { resolveViewportMode } from '@/core/theme.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { cx } from '@/shell/h.js';
import { Icon, Spinner } from '@/ui/index.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, PillTabs, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';
import { RolePreviewCard, UserInfoCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

type ExploreTab = 'featured' | 'users' | 'roles' | 'tags';
type TrendTag = { tag: string; chart: number[]; usersCount: number };
const EXPLORE_TABS: readonly ExploreTab[] = ['featured', 'users', 'roles', 'tags'];

export const ExploreView = memo(({ initialTab = 'featured' }: { initialTab?: string }) => {
	const safeInitial: ExploreTab = EXPLORE_TABS.includes(initialTab as ExploreTab) ? (initialTab as ExploreTab) : 'featured';
	const [tab, setTab] = useState<ExploreTab>(safeInitial);
	const [subTab, setSubTab] = useState<'notes' | 'polls'>('notes');
	const [pinnedUsers, setPinnedUsers] = useState<Misskey.entities.UserDetailed[] | null>(null);
	const [exploreUsers, setExploreUsers] = useState<Misskey.entities.UserDetailed[] | null>(null);
	const [roles, setRoles] = useState<Misskey.entities.Role[] | null>(null);
	const [tags, setTags] = useState<TrendTag[] | null>(null);
	const [isMobileViewport, setIsMobileViewport] = useState(() => (
		typeof window !== 'undefined' ? resolveViewportMode() === 'mobile' : false
	));
	const enableHorizontalSwipe = usePref('enableHorizontalSwipe');

	const headerTabs = useMemo<PakkiPageHeaderTab[]>(() => [
		{ key: 'featured', title: i18n.ts.featured, icon: 'ti ti-bolt' },
		{ key: 'users', title: i18n.ts.users, icon: 'ti ti-users' },
		{ key: 'roles', title: i18n.ts.roles, icon: 'ti ti-badges' },
		{ key: 'tags', title: i18n.ts.hashtags, icon: 'ti ti-hash' },
	], []);

	useEffect(() => {
		setTab(safeInitial);
	}, [safeInitial]);

	useEffect(() => {
		const onResize = () => setIsMobileViewport(resolveViewportMode() === 'mobile');
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	const loadUsers = useCallback(async (opts?: { silent?: boolean }) => {
		try {
			const [pinned, users] = await Promise.all([
				pakkiApi<Misskey.entities.UserDetailed[]>('pinned-users', {}).catch(() => null),
				pakkiApi<Misskey.entities.UserDetailed[]>('users', { limit: 12, sort: '+updatedAt', state: 'alive', origin: 'local' }).catch(() => null),
			]);
			if (pinned !== null || !opts?.silent) setPinnedUsers(pinned ?? []);
			if (users !== null || !opts?.silent) setExploreUsers(users ?? []);
		} catch {
			if (!opts?.silent) {
				setPinnedUsers([]);
				setExploreUsers([]);
			}
		}
	}, []);

	const loadRoles = useCallback(async (opts?: { silent?: boolean }) => {
		try {
			const res = await pakkiApi<Misskey.entities.Role[]>('roles/list', {});
			setRoles(res.filter((r) => r.target === 'manual'));
		} catch {
			if (!opts?.silent) {
				setRoles([]);
			}
		}
	}, []);

	const loadTags = useCallback(async (opts?: { silent?: boolean }) => {
		try {
			const res = await pakkiApi<TrendTag[]>('hashtags/trend', {});
			setTags(Array.isArray(res) ? res : []);
		} catch {
			if (!opts?.silent) {
				setTags([]);
			}
		}
	}, []);

	useEffect(() => {
		if (tab === 'users') void loadUsers();
		else if (tab === 'roles') void loadRoles();
		else if (tab === 'tags') void loadTags();
	}, [loadRoles, loadTags, loadUsers, tab]);

	return (
		<PageWithHeader
			title={i18n.ts.explore}
			icon="ti ti-hash"
			tabs={headerTabs}
			activeTab={tab}
			onChangeTab={(next) => setTab(next as ExploreTab)}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': tab === 'users' ? '1200px' : '800px' } as CSSProperties}>
				<div className="_gaps">
					<SwipeableView
						tabs={EXPLORE_TABS}
						activeTab={tab}
						enabled={enableHorizontalSwipe}
						onChangeTab={setTab}
						overswipeStart={isMobileViewport}
					>
						{tab === 'featured' && (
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
						)}

						{tab === 'users' && (
							<PullToRefresh onRefresh={() => loadUsers({ silent: true })}>
								{pinnedUsers == null || exploreUsers == null ? (
									<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
								) : pinnedUsers.length === 0 && exploreUsers.length === 0 ? (
									<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.noUsers}</div>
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
										{exploreUsers.length > 0 && (
											<div>
												<div className={headerStyles.foldHeader}>
													<span className={headerStyles.foldTitle}>{i18n.ts.popularUsers}</span>
													<span className={headerStyles.foldDivider} />
												</div>
												<div className={cardStyles.userGrid}>
													{exploreUsers.map((u) => <UserInfoCard key={u.id} user={u} />)}
												</div>
											</div>
										)}
									</div>
								)}
							</PullToRefresh>
						)}

						{tab === 'roles' && (
							<PullToRefresh onRefresh={() => loadRoles({ silent: true })}>
								{roles == null ? (
									<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
								) : roles.length === 0 ? (
									<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
								) : (
									<div className="_gaps">
										{roles.map((r) => <RolePreviewCard key={r.id} role={r} />)}
									</div>
								)}
							</PullToRefresh>
						)}

						{tab === 'tags' && (
							<PullToRefresh onRefresh={() => loadTags({ silent: true })}>
								{tags == null ? (
									<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
								) : tags.length === 0 ? (
									<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
								) : (
									<div className="_gaps_s">
										{tags.map((item) => (
											<a
												key={item.tag}
												href={`/tags/${encodeURIComponent(item.tag)}`}
												className={cx('_panel')}
												style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px' }}
												onClick={(ev) => {
													if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
														ev.preventDefault();
														navigateTo(`/tags/${encodeURIComponent(item.tag)}`);
													}
												}}
											>
												<span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}>
													<Icon name="hash" />
													<span>{item.tag}</span>
												</span>
												<span style={{ opacity: 0.7, fontSize: '0.9em' }}>{item.usersCount}</span>
											</a>
										))}
									</div>
								)}
							</PullToRefresh>
						)}
					</SwipeableView>
				</div>
			</div>
		</PageWithHeader>
	);
});
