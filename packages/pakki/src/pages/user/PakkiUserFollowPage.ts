/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import {
	PakkiUserCard,
	isPakkiUserFollowersVisibleForMe,
	isPakkiUserFollowingVisibleForMe,
} from '../shared/PakkiUserCard.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { usePakkiUserLoader } from './PakkiUserPage.js';
import {
	PakkiLoadMoreSentinel,
	resolvePakkiUserViewer,
} from './PakkiUserTabs.js';
import styles from './pakki-user.module.scss';
import type { PakkiPageMetadata } from '../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiUserFollowMode = 'following' | 'followers';

export type PakkiUserFollowPageProps = {
	acct: string;
	mode: PakkiUserFollowMode;
	className?: string;
	style?: CSSProperties;
};

const FORBIDDEN_ERROR_IDS = new Set([
	'f6cdb0df-c19f-ec5c-7dbb-0ba84a1f92ba',
	'3c6a84db-d619-26af-ca14-06232a21df8a',
]);

function isForbiddenFollowListError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const candidate = err as {
		id?: unknown;
		code?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		info?: { id?: unknown; code?: unknown };
	};
	const id = typeof candidate.id === 'string'
		? candidate.id
		: typeof candidate.info?.id === 'string'
			? candidate.info.id
			: null;
	const code = typeof candidate.code === 'string'
		? candidate.code
		: typeof candidate.info?.code === 'string'
			? candidate.info.code
			: null;
	if (code === 'FORBIDDEN') return true;
	if (id && FORBIDDEN_ERROR_IDS.has(id)) return true;
	if (candidate.status === 403 || candidate.statusCode === 403 || candidate.httpStatusCode === 403) return true;
	return false;
}

export function PakkiUserFollowPage(props: PakkiUserFollowPageProps) {
	return h(PakkiUserFollowPageInner, {
		key: `${props.acct}:${props.mode}`,
		...props,
	});
}

function PakkiUserFollowPageInner({
	acct,
	mode,
	className,
	style,
}: PakkiUserFollowPageProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const noteCtx = usePakkiNoteContext();

	const {
		user,
		loading,
		errorKind,
		retry,
	} = usePakkiUserLoader(acct);

	const viewer = resolvePakkiUserViewer(snapshot, noteCtx);
	const isVisible = user != null && (
		mode === 'following'
			? isPakkiUserFollowingVisibleForMe(user, viewer)
			: isPakkiUserFollowersVisibleForMe(user, viewer)
	);

	const [forbidden, setForbidden] = useState(false);

	useEffect(() => {
		setForbidden(false);
	}, [isVisible, mode, user?.id]);

	const paginator = usePakkiPaginator<Misskey.entities.Following>({
		endpoint: mode === 'following' ? 'users/following' : 'users/followers',
		initialLimit: 20,
		subsequentLimit: 20,
		enabled: user != null && isVisible,
		reloadKey: `${user?.id ?? ''}:${mode}`,
		params: () => ({
			userId: user?.id ?? '',
		}),
		fetcher: async (endpoint, params, signal) => {
			try {
				const res = await pakkiApi<Misskey.entities.Following[]>(endpoint, params, signal);
				setForbidden(false);
				return res;
			} catch (err) {
				if (isForbiddenFollowListError(err)) {
					setForbidden(true);
				}
				throw err;
			}
		},
	});

	const handleUpdateFollowUser = useCallback((itemId: string, updatedUser: Misskey.entities.UserDetailed) => {
		paginator.updateItem(itemId, (prev) => (
			mode === 'following'
				? { ...prev, followee: updatedUser as Misskey.entities.UserDetailedNotMe }
				: { ...prev, follower: updatedUser as Misskey.entities.UserDetailedNotMe }
		));
	}, [mode, paginator]);

	const subtitle = mode === 'following' ? pakkiI18n.ts.following : pakkiI18n.ts.followers;

	const pageTitle = useMemo(() => {
		if (user) {
			return user.name ? `${user.name} (@${user.username})` : `@${user.username}`;
		}
		if (errorKind === 'notFound') return pakkiI18n.ts.notFound;
		return pakkiI18n.ts.user;
	}, [errorKind, user]);

	usePakkiPageMetadata({
		title: pageTitle,
		subtitle: user ? subtitle : undefined,
		icon: 'ti ti-user',
	}, [pageTitle, subtitle, user]);

	const headerMetadata = useMemo<PakkiPageMetadata>(() => (
		user
			? {
				title: pageTitle,
				subtitle,
				userName: h(PakkiUserName, { user }),
				avatar: user,
			}
			: {
				title: pageTitle,
				icon: 'ti ti-user',
			}
	), [pageTitle, subtitle, user]);

	const renderList = () => {
		if (!isVisible || forbidden) {
			return h('div', { 'data-pakki-follow-private': 'true' },
				h(PakkiResult, {
					type: 'empty',
					text: pakkiI18n.ts.private,
				}),
			);
		}

		if (paginator.fetching) {
			return h(PakkiLoading);
		}

		if (paginator.error) {
			return h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => { void paginator.init(); },
				}, pakkiI18n.ts.retry),
			);
		}

		const cards = paginator.items
			.map((item) => {
				const cardUser = mode === 'following' ? item.followee : item.follower;
				return cardUser ? { itemId: item.id, cardUser } : null;
			})
			.filter((entry): entry is { itemId: string; cardUser: Misskey.entities.UserDetailedNotMe } => entry != null);

		if (cards.length === 0) {
			return h(PakkiResult, {
				type: 'empty',
				emptyIcon: 'people',
				text: pakkiI18n.ts.noUsers,
			});
		}

		return h('div', { 'data-pakki-follow-list': mode },
			h('div', { className: styles.followGrid },
				cards.map(({ itemId, cardUser }) => h(PakkiUserCard, {
					key: itemId,
					user: cardUser,
					onUpdateUser: (updated) => handleUpdateFollowUser(itemId, updated),
				})),
			),
			h(PakkiLoadMoreSentinel, {
				canFetchMore: paginator.canFetchOlder,
				fetching: paginator.fetching,
				moreFetching: paginator.moreFetching,
				onLoadMore: () => { void paginator.fetchOlder(); },
			}),
		);
	};

	const renderContent = () => {
		if (user) {
			return renderList();
		}
		if (errorKind === 'notFound') {
			return h(PakkiResult, { type: 'notFound' });
		}
		if (errorKind === 'error') {
			return h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: retry,
				}, pakkiI18n.ts.retry),
			);
		}
		if (loading) {
			return h(PakkiLoading);
		}
		return h(PakkiLoading);
	};

	return h(PakkiPageWithHeader, {
		metadata: headerMetadata,
		actions: [],
		tabs: [],
		className,
		style,
	},
	h('div', {
		className: cx('_spacer', styles.followSpacer),
		'data-pakki-user-follow-page': mode,
	}, renderContent()),
	);
}
