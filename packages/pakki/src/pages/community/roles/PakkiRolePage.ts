/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { h } from '../../../shell/h.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiStreamingNotesTimeline } from '../../shared/PakkiStreamingNotesTimeline.js';
import { PakkiUserList } from '../../shared/PakkiUserCard.js';
import { decodePathSegment, parsePakkiRouteContext, stripQueryAndHash, usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';

export type PakkiRoleTab = 'users' | 'timeline';

export type PakkiRolePageProps = {
	roleId: string;
	initialTab?: string;
};

type PakkiRoleUserItem = {
	id: string;
	createdAt?: string;
	user: Misskey.entities.UserDetailed;
};

function normalizeRoleTab(raw?: string | null): PakkiRoleTab {
	return raw === 'timeline' ? 'timeline' : 'users';
}

export function PakkiRolePage({
	roleId,
	initialTab,
}: PakkiRolePageProps) {
	const decodedId = useMemo(() => decodePathSegment(roleId), [roleId]);
	const snapshot = useOptionalPakkiSnapshot();

	const urlTab = useMemo(() => {
		if (!snapshot?.fullPath || stripQueryAndHash(snapshot.fullPath) !== `/roles/${roleId}`) {
			return undefined;
		}
		const ctx = parsePakkiRouteContext(snapshot.fullPath);
		return ctx.query.get('tab') ?? (ctx.hash || undefined);
	}, [roleId, snapshot?.fullPath]);

	const requestedTab = initialTab ?? urlTab;
	const [tab, setTab] = useState<PakkiRoleTab>(() => normalizeRoleTab(requestedTab));
	const [role, setRole] = useState<Misskey.entities.Role | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [visible, setVisible] = useState(false);

	useEffect(() => {
		if (requestedTab == null) return;
		setTab(normalizeRoleTab(requestedTab));
	}, [requestedTab]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setRole(null);
		setVisible(false);

		void pakkiApi<Misskey.entities.Role>('roles/show', { roleId: decodedId })
			.then((res) => {
				if (cancelled) return;
				setRole(res);
				setError(null);
				setVisible(Boolean(res.isExplorable && res.isPublic));
				setLoading(false);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				const code = (err && typeof err === 'object' && 'code' in err)
					? (err as { code?: unknown }).code
					: undefined;
				setError(code === 'NO_SUCH_ROLE' ? pakkiI18n.ts.noRole : pakkiI18n.ts.somethingHappened);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [decodedId]);

	const metadata = useMemo(() => ({
		title: role ? role.name : (error ?? pakkiI18n.ts.role),
		icon: 'ti ti-badge',
	}), [error, role]);
	usePakkiPageMetadata(metadata, [error, role?.id, role?.name]);

	const usersPaginator = usePakkiPaginator<PakkiRoleUserItem>({
		endpoint: 'roles/users',
		initialLimit: 30,
		subsequentLimit: 30,
		enabled: !loading && !error && visible && tab === 'users',
		reloadKey: decodedId,
		params: () => ({ roleId: decodedId }),
	});

	const headerTabs = useMemo<readonly PakkiTab<PakkiRoleTab>[]>(() => [
		{ key: 'users', icon: 'ti ti-users', title: pakkiI18n.ts.users },
		{ key: 'timeline', icon: 'ti ti-pencil', title: pakkiI18n.ts.timeline },
	], []);

	const spacerWidth = !error && tab === 'timeline' ? '700px' : '1200px';

	const renderBody = () => {
		if (loading) {
			return h(PakkiLoading);
		}
		if (error != null) {
			return h(PakkiResult, { type: 'error', text: error });
		}
		if (tab === 'users') {
			return h('div', { className: '_gaps_s' },
				role?.description && h('div', null, role.description),
				visible
					? h(PakkiUserList<PakkiRoleUserItem>, {
						paginator: usersPaginator,
						extractor: (item) => item.user,
					})
					: h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing }),
			);
		}
		return visible
			? h(PakkiStreamingNotesTimeline, {
				key: decodedId,
				src: 'role',
				roleId: decodedId,
			})
			: h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing });
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		onTabChange: (next) => setTab(next as PakkiRoleTab),
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: spacerWidth },
		'data-pakki-role-page': decodedId,
	}, renderBody()),
	);
}
