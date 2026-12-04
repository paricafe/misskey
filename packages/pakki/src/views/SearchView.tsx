/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { openUserPicker } from '@/core/overlay.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { resolveViewportMode } from '@/core/theme.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { Button, Icon, Input, Spinner } from '@/ui/index.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';
import { UserInfoCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

type SearchTab = 'notes' | 'users';
type NoteScope = 'all' | 'local' | 'host' | 'user';
const SEARCH_TABS: readonly SearchTab[] = ['notes', 'users'];

export const SearchView = memo(({ initialQuery = '' }: { initialQuery?: string }) => {
	const { account: me, instance: inst } = useSession();
	const enableHorizontalSwipe = usePref('enableHorizontalSwipe');
	const [query, setQuery] = useState(initialQuery);
	const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
	const [tab, setTab] = useState<SearchTab>('notes');
	const [noteScope, setNoteScope] = useState<NoteScope>('all');
	const [hostFilter, setHostFilter] = useState('');
	const [debouncedHostFilter, setDebouncedHostFilter] = useState('');
	const [filterUser, setFilterUser] = useState<Misskey.entities.UserLite | null>(null);
	const [userOrigin, setUserOrigin] = useState<'combined' | 'local' | 'remote'>('combined');
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [loadingUsers, setLoadingUsers] = useState(false);
	const [usersSearched, setUsersSearched] = useState(false);
	const [isMobileViewport, setIsMobileViewport] = useState(() => (
		typeof window !== 'undefined' ? resolveViewportMode() === 'mobile' : false
	));

	useEffect(() => {
		const onResize = () => setIsMobileViewport(resolveViewportMode() === 'mobile');
		window.addEventListener('resize', onResize, { passive: true });
		return () => window.removeEventListener('resize', onResize);
	}, []);

	const metaWithFlags = inst as Misskey.entities.MetaDetailed & {
		notesSearchAvailable?: boolean;
		usersSearchAvailable?: boolean;
	};
	const notesSearchAvailable = metaWithFlags.notesSearchAvailable !== undefined
		? Boolean(metaWithFlags.notesSearchAvailable)
		: me?.policies != null
			? Boolean(me.policies.canSearchNotes)
			: inst.policies != null
				? Boolean(inst.policies.canSearchNotes)
				: true;
	const usersSearchAvailable = metaWithFlags.usersSearchAvailable !== undefined
		? Boolean(metaWithFlags.usersSearchAvailable)
		: me?.policies != null
			? Boolean(me.policies.canSearchUsers)
			: inst.policies != null
				? Boolean(inst.policies.canSearchUsers)
				: true;

	const headerTabs = useMemo<PakkiPageHeaderTab[]>(() => [
		{ key: 'notes', title: i18n.ts.notes, icon: 'ti ti-pencil' },
		{ key: 'users', title: i18n.ts.users, icon: 'ti ti-users' },
	], []);

	useEffect(() => {
		setQuery(initialQuery);
		setSubmittedQuery(initialQuery);
	}, [initialQuery]);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			setDebouncedHostFilter(hostFilter.trim());
		}, 350);
		return () => window.clearTimeout(timer);
	}, [hostFilter]);

	const fetchUsers = useCallback(async (opts?: { silent?: boolean }) => {
		if (!submittedQuery.trim()) {
			setUsers([]);
			setUsersSearched(false);
			return;
		}
		if (!opts?.silent) {
			setLoadingUsers(true);
		}
		try {
			const res = await pakkiApi<Misskey.entities.UserDetailed[]>('users/search', {
				query: submittedQuery.trim(),
				origin: userOrigin,
				limit: 30,
			});
			setUsers(res);
		} catch {
			if (!opts?.silent) {
				setUsers([]);
			}
		} finally {
			setUsersSearched(true);
			setLoadingUsers(false);
		}
	}, [submittedQuery, userOrigin]);

	useEffect(() => {
		if (tab === 'users' && usersSearchAvailable) {
			void fetchUsers();
		}
	}, [fetchUsers, tab, usersSearchAvailable]);

	const noteSearchParams = useMemo(() => {
		const params: Record<string, unknown> = { query: submittedQuery.trim() };
		if (noteScope === 'local') {
			params.host = '.';
		} else if (noteScope === 'host' && debouncedHostFilter) {
			params.host = debouncedHostFilter;
		} else if (noteScope === 'user' && filterUser) {
			params.userId = filterUser.id;
		}
		return params;
	}, [debouncedHostFilter, filterUser, noteScope, submittedQuery]);

	const pickUserFilter = async () => {
		const picked = await openUserPicker();
		if (picked) {
			setFilterUser(picked);
			setNoteScope('user');
		}
	};

	const activeSearchAvailable = tab === 'notes' ? notesSearchAvailable : usersSearchAvailable;

	return (
		<PageWithHeader
			title={i18n.ts.search}
			subtitle={submittedQuery || undefined}
			icon="ti ti-search"
			tabs={headerTabs}
			activeTab={tab}
			onChangeTab={(next) => setTab(next as SearchTab)}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				<div className="_gaps">
					{activeSearchAvailable && (
						<form
							style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
							onSubmit={(ev) => {
								ev.preventDefault();
								const next = query.trim();
								setSubmittedQuery(next);
								navigateTo(next ? `/search?q=${encodeURIComponent(next)}` : '/search', { mode: 'replace' });
							}}
						>
							<div style={{ flex: 1 }}>
								<Input
									value={query}
									type="search"
									clearable
									placeholder={i18n.ts.search}
									onChange={(next) => {
										setQuery(next);
										if (!next.trim()) {
											setSubmittedQuery('');
											setUsers([]);
											setUsersSearched(false);
										}
									}}
								/>
							</div>
							<Button type="submit" variant="primary" icon="search">
								{i18n.ts.search}
							</Button>
						</form>
					)}

					<SwipeableView
						tabs={SEARCH_TABS}
						activeTab={tab}
						enabled={enableHorizontalSwipe}
						overswipeStart={isMobileViewport}
						onChangeTab={setTab}
					>
						{tab === 'notes' && (
							!notesSearchAvailable ? (
								<div
									role="status"
									className="_panel"
									style={{
										display: 'flex',
										alignItems: 'center',
										gap: '10px',
										padding: '12px 14px',
										background: 'var(--MI_THEME-infoWarnBg)',
										color: 'var(--MI_THEME-infoWarnFg)',
									}}
								>
									<Icon name="alert-triangle" size={17} />
									<span>{i18n.ts.notesSearchNotAvailable}</span>
								</div>
							) : (
								<div className="_gaps_s">
									<div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
										{(['all', 'local', 'host', 'user'] as const).map((scope) => (
											<Button
												key={scope}
												size="sm"
												variant={noteScope === scope ? 'primary' : 'default'}
												onClick={() => {
													if (scope === 'user' && !filterUser) {
														void pickUserFilter();
														return;
													}
													setNoteScope(scope);
												}}
											>
												{scope === 'all'
													? i18n.ts.all
													: scope === 'local'
														? i18n.ts.local
														: scope === 'host'
															? i18n.ts.host
															: filterUser
																? `@${filterUser.username}`
																: i18n.ts.user}
											</Button>
										))}
										{noteScope === 'user' && (
											<Button size="sm" variant="ghost" icon="user-search" onClick={() => void pickUserFilter()}>
												{i18n.ts.search}
											</Button>
										)}
									</div>

									{noteScope === 'host' && (
										<Input
											value={hostFilter}
											clearable
											onChange={setHostFilter}
											placeholder="example.com"
										/>
									)}

									{submittedQuery.trim() !== '' ? (
										<PaginatedNoteFeed
											endpoint="notes/search"
											params={noteSearchParams}
											limit={10}
											offsetMode
											emptyText={i18n.ts.nothing}
										/>
									) : (
										<div className={headerStyles.moreCenter} style={{ opacity: 0.7, gap: '8px' }}>
											<Icon name="search" size={18} />
											<span>{getPakkiCopy('searchEmptyHint')}</span>
										</div>
									)}
								</div>
							)
						)}

						{tab === 'users' && (
							!usersSearchAvailable ? (
								<div
									role="status"
									className="_panel"
									style={{
										display: 'flex',
										alignItems: 'center',
										gap: '10px',
										padding: '12px 14px',
										background: 'var(--MI_THEME-infoWarnBg)',
										color: 'var(--MI_THEME-infoWarnFg)',
									}}
								>
									<Icon name="alert-triangle" size={17} />
									<span>{i18n.ts.usersSearchNotAvailable}</span>
								</div>
							) : (
								<PullToRefresh onRefresh={() => fetchUsers({ silent: true })}>
									<div className="_gaps_s">
										<div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
											{(['combined', 'local', 'remote'] as const).map((orig) => (
												<Button
													key={orig}
													size="sm"
													variant={userOrigin === orig ? 'primary' : 'default'}
													onClick={() => setUserOrigin(orig)}
												>
													{orig === 'combined' ? i18n.ts.all : orig === 'local' ? i18n.ts.local : i18n.ts.remote}
												</Button>
											))}
										</div>
										{!submittedQuery.trim() ? (
											<div className={headerStyles.moreCenter} style={{ opacity: 0.7, gap: '8px' }}>
												<Icon name="search" size={18} />
												<span>{getPakkiCopy('searchEmptyHint')}</span>
											</div>
										) : loadingUsers ? (
											<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
										) : usersSearched && users.length === 0 ? (
											<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
										) : (
											<div className={cardStyles.userGrid}>
												{users.map((u) => <UserInfoCard key={u.id} user={u} />)}
											</div>
										)}
									</div>
								</PullToRefresh>
							)
						)}
					</SwipeableView>
				</div>
			</div>
		</PageWithHeader>
	);
});
