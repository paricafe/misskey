/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiStorage } from '../../core/storage.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSwiper } from '../../ui/PakkiSwiper.js';
import { PakkiTabs } from '../../ui/PakkiTabs.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiUserList } from '../shared/PakkiUserCard.js';
import {
	parsePakkiRouteContext,
	stripQueryAndHash,
	usePakkiPageMetadata,
} from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import styles from './pakki-discovery.module.scss';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

export type PakkiExploreTab = 'featured' | 'users' | 'roles';

export type PakkiExplorePageProps = {
	initialTab?: string;
	tab?: PakkiExploreTab;
	tag?: string;
	onTabChange?: (tab: PakkiExploreTab) => void;
};

type PakkiRoleUserItem = {
	id: string;
	createdAt?: string;
	user: Misskey.entities.UserDetailed;
};

const FOLDER_STORAGE_PREFIX = 'ui:folder:';

function normalizeExploreTab(raw?: string | null): PakkiExploreTab {
	if (raw === 'users' || raw === 'roles' || raw === 'featured') {
		return raw;
	}
	return 'featured';
}

function readExploreQueryTab(fullPath?: string): PakkiExploreTab | null {
	if (!fullPath || stripQueryAndHash(fullPath) !== '/explore') return null;
	const raw = parsePakkiRouteContext(fullPath).query.get('tab');
	if (raw === 'featured' || raw === 'users' || raw === 'roles') {
		return raw;
	}
	return null;
}

function readPersistedFolderOpen(persistKey: string, defaultValue = true): boolean {
	const raw = pakkiStorage.getItem(`${FOLDER_STORAGE_PREFIX}${persistKey}`);
	if (raw == null) return defaultValue;
	return raw === 't';
}

function writePersistedFolderOpen(persistKey: string, opened: boolean): void {
	pakkiStorage.setItem(`${FOLDER_STORAGE_PREFIX}${persistKey}`, opened ? 't' : 'f');
}

type FeaturedTab = 'notes' | 'polls';
type UserOrigin = 'local' | 'remote';

function ExploreFeaturedPanel({ subTab, setSubTab }: { subTab: FeaturedTab; setSubTab: (tab: FeaturedTab) => void }) {
	const enableHorizontalSwipe = usePakkiSnapshotField('enableHorizontalSwipe');

	const notesPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/featured',
		initialLimit: 10,
		enabled: subTab === 'notes',
		peerSwrCacheKey: 'explore',
		params: {},
	});

	const pollsPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/polls/recommendation',
		initialLimit: 10,
		offsetMode: true,
		enabled: subTab === 'polls',
		peerSwrCacheKey: 'explore',
		params: {
			excludeChannels: true,
		},
	});

	const subTabs = useMemo<readonly PakkiTab<FeaturedTab>[]>(() => [
		{ key: 'notes', title: pakkiI18n.ts.notes },
		{ key: 'polls', title: pakkiI18n.ts.poll },
	], []);

	return h('div', {
		className: cx('_spacer', styles.explorePanel),
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-explore-panel': 'featured',
		'data-pakki-tab-stack': '',
	},
	h(PakkiTabs<FeaturedTab>, {
		tabs: subTabs,
		tab: subTab,
		centered: true,
		className: styles.exploreTabsMargin,
		onTabChange: setSubTab,
	}),
	h(PakkiSwiper<FeaturedTab>, {
		tabs: subTabs,
		tab: subTab,
		onTabChange: setSubTab,
		handoffAtEdges: true,
		enableHorizontalSwipe: enableHorizontalSwipe ?? true,
		className: styles.exploreSwiper,
	}, h(PakkiNotesTimeline, { paginator: subTab === 'notes' ? notesPaginator : pollsPaginator })),
	);
}

function ExploreUsersLocal({ tag }: { tag?: string }) {
	const pinnedUsersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'pinned-users',
		noPaging: true,
		enabled: tag == null,
		params: {},
	});

	const popularUsersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'users',
		initialLimit: 10,
		noPaging: true,
		enabled: tag == null,
		params: {
			state: 'alive',
			origin: 'local',
			sort: '+follower',
		},
	});

	const recentlyUpdatedUsersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'users',
		initialLimit: 10,
		noPaging: true,
		enabled: tag == null,
		params: {
			origin: 'local',
			sort: '+updatedAt',
		},
	});

	const recentlyRegisteredUsersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'users',
		initialLimit: 10,
		noPaging: true,
		enabled: tag == null,
		params: {
			origin: 'local',
			state: 'alive',
			sort: '+createdAt',
		},
	});

	if (tag != null) {
		return null;
	}

	const sections = [
		{
			key: 'explore-pinned-users',
			icon: 'ti ti-bookmark ti-fw',
			label: pakkiI18n.ts.pinnedUsers,
			paginator: pinnedUsersPaginator,
		},
		{
			key: 'explore-popular-users',
			icon: 'ti ti-chart-line ti-fw',
			label: pakkiI18n.ts.popularUsers,
			paginator: popularUsersPaginator,
		},
		{
			key: 'explore-recently-updated-users',
			icon: 'ti ti-message ti-fw',
			label: pakkiI18n.ts.recentlyUpdatedUsers,
			paginator: recentlyUpdatedUsersPaginator,
		},
		{
			key: 'explore-recently-registered-users',
			icon: 'ti ti-plus ti-fw',
			label: pakkiI18n.ts.recentlyRegisteredUsers,
			paginator: recentlyRegisteredUsersPaginator,
		},
	] as const;

	return h('div', { 'data-pakki-explore-users-origin': 'local' },
		sections.map((section) => h(PakkiFolder, {
			key: section.key,
			className: styles.exploreSection,
			defaultOpen: readPersistedFolderOpen(section.key, true),
			icon: h('i', { className: section.icon }),
			label: section.label,
			onOpened: () => writePersistedFolderOpen(section.key, true),
			onClosed: () => writePersistedFolderOpen(section.key, false),
		}, h(PakkiUserList<Misskey.entities.UserDetailed>, { paginator: section.paginator }))),
	);
}

function ExploreUsersRemote({ tag }: { tag?: string }) {
	const bridge = useOptionalPakkiBridge();
	const [tagsLocal, setTagsLocal] = useState<Misskey.entities.Hashtag[]>([]);
	const [tagsRemote, setTagsRemote] = useState<Misskey.entities.Hashtag[]>([]);

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<Misskey.entities.Hashtag[]>('hashtags/list', {
			sort: '+attachedLocalUsers',
			attachedToLocalUserOnly: true,
			limit: 30,
		}).then((res) => {
			if (!cancelled && Array.isArray(res)) setTagsLocal(res);
		}).catch(() => {});

		void pakkiApi<Misskey.entities.Hashtag[]>('hashtags/list', {
			sort: '+attachedRemoteUsers',
			attachedToRemoteUserOnly: true,
			limit: 30,
		}).then((res) => {
			if (!cancelled && Array.isArray(res)) setTagsRemote(res);
		}).catch(() => {});

		return () => {
			cancelled = true;
		};
	}, []);

	const tagUsersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'hashtags/users',
		initialLimit: 30,
		offsetMode: true,
		enabled: tag != null,
		reloadKey: tag ?? '',
		params: () => ({
			tag: tag ?? '',
			origin: 'combined',
			sort: '+follower',
		}),
	});

	const popularUsersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'users',
		initialLimit: 10,
		noPaging: true,
		enabled: tag == null,
		params: {
			state: 'alive',
			origin: 'remote',
			sort: '+follower',
		},
	});

	const recentlyUpdatedUsersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'users',
		initialLimit: 10,
		noPaging: true,
		enabled: tag == null,
		params: {
			origin: 'remote',
			sort: '+updatedAt',
		},
	});

	const recentlyDiscoveredUsersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'users',
		initialLimit: 10,
		noPaging: true,
		enabled: tag == null,
		params: {
			origin: 'remote',
			sort: '+createdAt',
		},
	});

	const navigateTag = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, targetTag: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge?.actions.navigate(`/user-tags/${encodeURIComponent(targetTag)}`);
	}, [bridge]);

	return h('div', { 'data-pakki-explore-users-origin': 'remote' },
		h(PakkiFolder, {
			className: styles.exploreSection,
			defaultOpen: false,
			icon: h('i', { className: 'ti ti-hash ti-fw' }),
			label: pakkiI18n.ts.popularTags,
		},
		h('div', { className: styles.explorePopularTags },
			tagsLocal.map((item) => h('a', {
				key: `local:${item.tag}`,
				href: `/user-tags/${encodeURIComponent(item.tag)}`,
				className: cx(styles.explorePopularTag, styles.explorePopularTagLocal),
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTag(ev, item.tag),
			}, item.tag)),
			tagsRemote.map((item) => h('a', {
				key: `remote:${item.tag}`,
				href: `/user-tags/${encodeURIComponent(item.tag)}`,
				className: styles.explorePopularTag,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTag(ev, item.tag),
			}, item.tag)),
		),
		),
		tag != null && h(PakkiFolder, {
			key: `tag:${tag}`,
			className: styles.exploreSection,
			defaultOpen: true,
			icon: h('i', { className: 'ti ti-hash ti-fw' }),
			label: tag,
		}, h(PakkiUserList<Misskey.entities.UserDetailed>, { paginator: tagUsersPaginator })),
		tag == null && [
			h(PakkiFolder, {
				key: 'remote-popular',
				className: styles.exploreSection,
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-chart-line ti-fw' }),
				label: pakkiI18n.ts.popularUsers,
			}, h(PakkiUserList<Misskey.entities.UserDetailed>, { paginator: popularUsersPaginator })),
			h(PakkiFolder, {
				key: 'remote-updated',
				className: styles.exploreSection,
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-message ti-fw' }),
				label: pakkiI18n.ts.recentlyUpdatedUsers,
			}, h(PakkiUserList<Misskey.entities.UserDetailed>, { paginator: recentlyUpdatedUsersPaginator })),
			h(PakkiFolder, {
				key: 'remote-discovered',
				className: styles.exploreSection,
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-rocket ti-fw' }),
				label: pakkiI18n.ts.recentlyDiscoveredUsers,
			}, h(PakkiUserList<Misskey.entities.UserDetailed>, { paginator: recentlyDiscoveredUsersPaginator })),
		],
	);
}

function ExploreUsersPanel({ tag, origin, setOrigin }: { tag?: string; origin: UserOrigin; setOrigin: (tab: UserOrigin) => void }) {
	const federation = usePakkiSnapshotField('federation');
	const enableHorizontalSwipe = usePakkiSnapshotField('enableHorizontalSwipe');
	const federationEnabled = federation !== 'none';

	const originTabs = useMemo<readonly PakkiTab<UserOrigin>[]>(() => [
		{ key: 'local', title: pakkiI18n.ts.local },
		{ key: 'remote', title: pakkiI18n.ts.remote },
	], []);

	return h('div', {
		className: cx('_spacer', styles.explorePanel),
		style: { ['--MI_SPACER-w' as string]: '1200px' },
		'data-pakki-explore-panel': 'users',
		'data-pakki-tab-stack': federationEnabled ? '' : undefined,
	},
	federationEnabled && h(PakkiTabs<UserOrigin>, {
		tabs: originTabs,
		tab: origin,
		centered: true,
		className: styles.exploreTabsMargin,
		onTabChange: setOrigin,
	}),
	h(PakkiSwiper<UserOrigin>, {
		tabs: originTabs,
		tab: origin,
		onTabChange: setOrigin,
		handoffAtEdges: true,
		enableHorizontalSwipe: federationEnabled && (enableHorizontalSwipe ?? true),
		className: styles.exploreSwiper,
	}, origin === 'local' ? h(ExploreUsersLocal, { tag }) : h(ExploreUsersRemote, { tag })),
	);
}

function renderRoleBadgeIcon(role: Misskey.entities.Role) {
	if (role.iconUrl) {
		return h('img', {
			className: styles.roleCardBadge,
			src: role.iconUrl,
			alt: role.name,
		});
	}
	if (role.isAdministrator) {
		return h('i', { className: 'ti ti-crown', style: { color: 'var(--MI_THEME-accent)' } });
	}
	if (role.isModerator) {
		return h('i', { className: 'ti ti-shield', style: { color: 'var(--MI_THEME-accent)' } });
	}
	return h('i', { className: 'ti ti-user', style: { opacity: 0.7 } });
}

function ExploreRolesPanel() {
	const bridge = useOptionalPakkiBridge();
	const [roles, setRoles] = useState<Misskey.entities.Role[] | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
	const [reloadSeq, setReloadSeq] = useState(0);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(false);

		void pakkiApi<Misskey.entities.Role[]>('roles/list')
			.then((res) => {
				if (cancelled) return;
				const filtered = Array.isArray(res)
					? res.filter((x) => x.target === 'manual').sort((a, b) => b.displayOrder - a.displayOrder)
					: [];
				setRoles(filtered);
				setSelectedRoleId((prev) => (prev && filtered.some((r) => r.id === prev) ? prev : null));
			})
			.catch(() => {
				if (cancelled) return;
				setError(true);
				setRoles(null);
			})
			.finally(() => {
				if (!cancelled) {
					setLoading(false);
				}
			});

		return () => {
			cancelled = true;
		};
	}, [reloadSeq]);

	const selectedRole = useMemo(
		() => roles?.find((role) => role.id === selectedRoleId) ?? null,
		[roles, selectedRoleId],
	);

	const roleUsersPaginator = usePakkiPaginator<PakkiRoleUserItem>({
		endpoint: 'roles/users',
		initialLimit: 30,
		enabled: selectedRole != null,
		reloadKey: selectedRole?.id ?? 'none',
		params: () => ({
			roleId: selectedRole?.id ?? '',
		}),
	});

	const handleOpenRolePage = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, roleId: string) => {
		ev.stopPropagation();
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge?.actions.navigate(`/roles/${roleId}`);
	}, [bridge]);

	return h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-explore-panel': 'roles',
	},
	loading
		? h(PakkiLoading)
		: error
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => setReloadSeq((n) => n + 1),
				}, pakkiI18n.ts.retry),
			)
			: roles != null && roles.length > 0
				? h('div', null,
					h('div', { className: styles.rolesList },
						roles.map((role) => {
							const isSelected = selectedRoleId === role.id;
							const bodyStyle: CSSProperties = {
								['--pakki-role-color' as string]: role.color ?? 'var(--MI_THEME-accent)',
							};
							return h('div', { key: role.id, className: styles.roleCard },
								h('button', {
									type: 'button',
									'aria-pressed': isSelected,
									'data-pakki-role-card': role.id,
									className: cx('_button', styles.roleCardBody, isSelected && styles.roleCardSelected),
									style: bodyStyle,
									onClick: () => setSelectedRoleId((prev) => (prev === role.id ? null : role.id)),
								},
								h('div', { className: styles.roleCardTitle },
									h('span', { className: styles.roleCardIcon }, renderRoleBadgeIcon(role)),
									h('span', { className: styles.roleCardName }, role.name),
									role.target === 'manual' && h('span', { className: styles.roleCardUsersCount }, pakkiI18n.tsx.nUsers({ n: role.usersCount })),
									h('a', {
										href: `/roles/${role.id}`,
										className: styles.roleCardOpenLink,
										'aria-label': role.name,
										onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleOpenRolePage(ev, role.id),
									}, h('i', { className: 'ti ti-arrow-up-right' })),
								),
								role.description && h('div', { className: styles.roleCardDescription }, role.description),
								),
							);
						}),
					),
					selectedRole && h('div', {
						className: styles.roleUsersPanel,
						'data-pakki-role-users': selectedRole.id,
					},
					h('div', { className: styles.roleUsersHeader },
						h('span', { className: styles.roleUsersTitle }, selectedRole.name),
						h(PakkiButton, {
							type: 'routerLink',
							to: `/roles/${selectedRole.id}`,
							small: true,
							rounded: true,
							transparent: true,
						}, h('i', { className: 'ti ti-users' }), ' ', pakkiI18n.ts.users),
					),
					h(PakkiUserList<PakkiRoleUserItem>, {
						paginator: roleUsersPaginator,
						mini: true,
						extractor: (item) => item.user,
					}),
					),
				)
				: h(PakkiResult, {
					type: 'empty',
					text: pakkiI18n.ts.noRole,
				}),
	);
}

export function PakkiExplorePage({
	initialTab = 'featured',
	tab: controlledTab,
	tag,
	onTabChange,
}: PakkiExplorePageProps) {
	const bridge = useOptionalPakkiBridge();
	const fullPath = usePakkiSnapshotField('fullPath');
	const enableHorizontalSwipe = usePakkiSnapshotField('enableHorizontalSwipe');
	const federation = usePakkiSnapshotField('federation');

	const urlTab = readExploreQueryTab(fullPath);
	const [subTab, setSubTab] = useState<FeaturedTab>('notes');
	const [origin, setOrigin] = useState<UserOrigin>('local');
	const [internalTab, setInternalTab] = useState<PakkiExploreTab>(() => (
		controlledTab ?? urlTab ?? normalizeExploreTab(initialTab)
	));

	const lastSelfNavigatedPathRef = useRef<string | null>(null);

	useEffect(() => {
		if (!fullPath) return;
		if (fullPath === lastSelfNavigatedPathRef.current) {
			lastSelfNavigatedPathRef.current = null;
			return;
		}
		const incomingTab = readExploreQueryTab(fullPath);
		if (incomingTab != null && incomingTab !== internalTab) {
			setInternalTab(incomingTab);
		}
	}, [fullPath, internalTab]);

	const activeTab = controlledTab ?? internalTab;

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.explore,
		icon: 'ti ti-hash',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerTabs = useMemo<readonly PakkiTab<PakkiExploreTab>[]>(() => [
		{ key: 'featured', icon: 'ti ti-bolt', title: pakkiI18n.ts.featured },
		{ key: 'users', icon: 'ti ti-users', title: pakkiI18n.ts.users },
		{ key: 'roles', icon: 'ti ti-badges', title: pakkiI18n.ts.roles },
	], []);

	const handleTabChange = useCallback((nextRaw: string) => {
		const nextTab = normalizeExploreTab(nextRaw);
		if (controlledTab === undefined) {
			setInternalTab(nextTab);
		}
		onTabChange?.(nextTab);

		if (fullPath && stripQueryAndHash(fullPath) === '/explore') {
			const ctx = parsePakkiRouteContext(fullPath);
			const nextQuery = new URLSearchParams(ctx.query);
			nextQuery.set('tab', nextTab);
			const nextPath = `/explore?${nextQuery.toString()}`;
			if (nextPath !== fullPath) {
				lastSelfNavigatedPathRef.current = nextPath;
				bridge?.actions.navigate(nextPath, { mode: 'replace' });
			}
		}
	}, [bridge, controlledTab, fullPath, onTabChange]);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab: activeTab,
		actions: [],
		swipable: true,
		enableHorizontalSwipe: enableHorizontalSwipe ?? true,
		onTabChange: handleTabChange,
	},
	activeTab === 'featured'
		? h(ExploreFeaturedPanel, { subTab, setSubTab })
		: activeTab === 'users'
			? h(ExploreUsersPanel, { tag, origin: federation === 'none' ? 'local' : origin, setOrigin })
			: h(ExploreRolesPanel),
	);
}
