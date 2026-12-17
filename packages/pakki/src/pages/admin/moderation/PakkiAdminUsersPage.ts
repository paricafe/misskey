/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatPakkiDateTime } from '../../../core/locale-format.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiStorage } from '../../../core/storage.js';
import { selectUser } from '../../../drive/drive-launchers.js';
import { pakkiApiWithDialog, pakkiInputText } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiUserCardMini } from '../../shared/PakkiUserCard.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { pakkiLookupUser } from '../shared/PakkiAdminLookup.js';
import {
	AdminPaginatedContent,
	handleSpaLinkClick,
	useAdminNavigate,
} from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

type UsersSort = '-createdAt' | '+createdAt' | '-updatedAt' | '+updatedAt';
type UsersState = 'all' | 'available' | 'approved' | 'admin' | 'moderator' | 'suspended';
type UsersOrigin = 'combined' | 'local' | 'remote';

type StoredUsersQuery = {
	sort?: UsersSort;
	state?: UsersState;
	origin?: UsersOrigin;
	username?: string;
	hostname?: string;
};

const USERS_QUERY_STORAGE_KEY = 'admin-users-query';

function loadStoredUsersQuery(): StoredUsersQuery {
	const raw = pakkiStorage.getJson<StoredUsersQuery>(USERS_QUERY_STORAGE_KEY);
	return raw && typeof raw === 'object' ? raw : {};
}

export type PakkiAdminUsersPageProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiAdminUsersPage({ onNavigate }: PakkiAdminUsersPageProps) {
	const navigate = useAdminNavigate(onNavigate);
	const initial = useMemo(() => loadStoredUsersQuery(), []);

	const [sort, setSort] = useState<UsersSort>(initial.sort ?? '+createdAt');
	const [state, setState] = useState<UsersState>(initial.state ?? 'all');
	const [origin, setOrigin] = useState<UsersOrigin>(initial.origin ?? 'local');
	const [searchUsername, setSearchUsername] = useState<string>(initial.username ?? '');
	const [searchHost, setSearchHost] = useState<string>(initial.hostname ?? '');

	useEffect(() => {
		pakkiStorage.setJson(USERS_QUERY_STORAGE_KEY, {
			sort,
			state,
			origin,
			username: searchUsername,
			hostname: searchHost,
		});
	}, [origin, searchHost, searchUsername, sort, state]);

	const reloadKey = useMemo(
		() => JSON.stringify({ sort, state, origin, username: searchUsername, hostname: searchHost }),
		[origin, searchHost, searchUsername, sort, state],
	);

	const paginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'admin/show-users',
		initialLimit: 10,
		subsequentLimit: 10,
		offsetMode: true,
		reloadKey,
		params: () => ({
			sort,
			state,
			origin,
			username: searchUsername,
			hostname: searchHost,
		}),
	});

	const handleSearchUser = useCallback(async () => {
		const picked = await selectUser({ includeSelf: true });
		if (picked) {
			navigate(`/admin/user/${picked.id}`);
		}
	}, [navigate]);

	const handleAddUser = useCallback(async () => {
		const { canceled: canceled1, result: username } = await pakkiInputText({
			title: pakkiI18n.ts.username,
		});
		if (canceled1 || username == null) return;

		const { canceled: canceled2, result: password } = await pakkiInputText({
			title: pakkiI18n.ts.password,
			type: 'password',
		});
		if (canceled2 || password == null) return;

		await pakkiApiWithDialog('admin/accounts/create', {
			username,
			password,
		});
		await paginator.reload();
	}, [paginator]);

	const handleReset = useCallback(() => {
		setSort('+createdAt');
		setState('all');
		setOrigin('local');
		setSearchUsername('');
		setSearchHost('');
	}, []);

	const sortItems = useMemo<readonly PakkiSelectItem<UsersSort>[]>(() => [
		{ label: `${pakkiI18n.ts.registeredDate} (${pakkiI18n.ts.ascendingOrder})`, value: '-createdAt' },
		{ label: `${pakkiI18n.ts.registeredDate} (${pakkiI18n.ts.descendingOrder})`, value: '+createdAt' },
		{ label: `${pakkiI18n.ts.lastUsed} (${pakkiI18n.ts.ascendingOrder})`, value: '-updatedAt' },
		{ label: `${pakkiI18n.ts.lastUsed} (${pakkiI18n.ts.descendingOrder})`, value: '+updatedAt' },
	], []);

	const stateItems = useMemo<readonly PakkiSelectItem<UsersState>[]>(() => [
		{ label: pakkiI18n.ts.all, value: 'all' },
		{ label: pakkiI18n.ts.normal, value: 'available' },
		{ label: pakkiI18n.ts.notApproved, value: 'approved' },
		{ label: pakkiI18n.ts.administrator, value: 'admin' },
		{ label: pakkiI18n.ts.moderator, value: 'moderator' },
		{ label: pakkiI18n.ts.suspend, value: 'suspended' },
	], []);

	const originItems = useMemo<readonly PakkiSelectItem<UsersOrigin>[]>(() => [
		{ label: pakkiI18n.ts.all, value: 'combined' },
		{ label: pakkiI18n.ts.local, value: 'local' },
		{ label: pakkiI18n.ts.remote, value: 'remote' },
	], []);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.users,
		icon: 'ti ti-users',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [
		{
			icon: 'ti ti-search',
			text: pakkiI18n.ts.search,
			handler: () => {
				void handleSearchUser();
			},
		},
		{
			icon: 'ti ti-plus',
			text: pakkiI18n.ts.addUser,
			handler: () => {
				void handleAddUser();
			},
		},
		{
			icon: 'ti ti-user-search',
			text: pakkiI18n.ts.lookup,
			handler: () => {
				void pakkiLookupUser(navigate);
			},
		},
	], [handleAddUser, handleSearchUser, navigate]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-users-page': 'true',
	},
	h('div', { className: cx('_gaps', styles.pageRoot) },
		h('div', { className: styles.toolbarRow },
			h(PakkiButton, { onClick: handleReset }, pakkiI18n.ts.reset),
		),
		h('div', { className: styles.filterBar },
			h(PakkiSelect<UsersSort>, {
				className: styles.filterField,
				label: pakkiI18n.ts.sort,
				items: sortItems,
				value: sort,
				onChange: setSort,
			}),
			h(PakkiSelect<UsersState>, {
				className: styles.filterField,
				label: pakkiI18n.ts.state,
				items: stateItems,
				value: state,
				onChange: setState,
			}),
			h(PakkiSelect<UsersOrigin>, {
				className: styles.filterField,
				label: pakkiI18n.ts.instance,
				items: originItems,
				value: origin,
				onChange: setOrigin,
			}),
		),
		h('div', { className: styles.filterBar },
			h(PakkiInput, {
				className: styles.filterField,
				type: 'text',
				spellcheck: false,
				label: pakkiI18n.ts.username,
				prefix: '@',
				value: searchUsername,
				onChange: (v) => setSearchUsername(String(v ?? '')),
			}),
			h(PakkiInput, {
				className: styles.filterField,
				type: 'text',
				spellcheck: false,
				label: pakkiI18n.ts.host,
				prefix: '@',
				disabled: origin === 'local',
				value: searchHost,
				onChange: (v) => setSearchHost(String(v ?? '')),
			}),
		),
		h(AdminPaginatedContent<Misskey.entities.UserDetailed>, {
			paginator,
			emptyText: pakkiI18n.ts.noUsers,
			renderItems: (items) => h('div', { className: styles.usersGrid },
				items.map((user) => {
					const targetPath = `/admin/user/${user.id}`;
					const tooltip = `${pakkiI18n.ts._pakki.adminLastPosted}: ${user.updatedAt ? formatPakkiDateTime(user.updatedAt) : pakkiI18n.ts.unknown}`;
					return h('a', {
						key: user.id,
						href: targetPath,
						title: tooltip,
						className: styles.userCardLink,
						'data-pakki-admin-user-link': user.id,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleSpaLinkClick(ev, targetPath, navigate),
					}, h(PakkiUserCardMini, { user }));
				}),
			),
		}),
	),
	),
	);
}
