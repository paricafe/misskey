/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { usePakkiAccountDetails } from '../../core/settings-context.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiLoadMoreSentinel } from '../shared/PakkiLoadMoreSentinel.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiUserCardMini } from '../shared/PakkiUserCard.js';
import { acct, usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import styles from './pakki-my.module.scss';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiFollowRequestsTab = 'received' | 'sent';

export type PakkiFollowRequestsPageProps = {
	initialTab?: PakkiFollowRequestsTab | 'list';
	className?: string;
	style?: CSSProperties;
};

type FollowRequestItem = Misskey.entities.FollowingRequestsListResponse[number];

function normalizeFollowRequestsTab(raw: PakkiFollowRequestsPageProps['initialTab']): PakkiFollowRequestsTab | undefined {
	if (raw === 'list' || raw === 'received') return 'received';
	if (raw === 'sent') return 'sent';
	return undefined;
}

export function PakkiFollowRequestsPage({
	initialTab,
	className,
	style,
}: PakkiFollowRequestsPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const accountDetails = usePakkiAccountDetails();
	const normalizedInitial = normalizeFollowRequestsTab(initialTab);
	const userSelectedRef = useRef(false);

	const [tab, setTab] = useState<PakkiFollowRequestsTab>(
		() => normalizedInitial ?? (accountDetails?.isLocked ? 'received' : 'sent'),
	);

	useEffect(() => {
		if (normalizedInitial || userSelectedRef.current) return;
		if (accountDetails?.isLocked != null) {
			setTab(accountDetails.isLocked ? 'received' : 'sent');
		}
	}, [accountDetails?.isLocked, normalizedInitial]);

	const handleTabChange = useCallback((next: string) => {
		userSelectedRef.current = true;
		setTab(next === 'sent' ? 'sent' : 'received');
	}, []);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.followRequests,
		icon: 'ti ti-user-plus',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerTabs = useMemo<readonly PakkiTab<PakkiFollowRequestsTab>[]>(() => [
		{ key: 'received', title: pakkiI18n.ts._followRequest.recieved, icon: 'ti ti-download' },
		{ key: 'sent', title: pakkiI18n.ts._followRequest.sent, icon: 'ti ti-upload' },
	], []);

	const endpoint = tab === 'received' ? 'following/requests/list' : 'following/requests/sent';

	const paginator = usePakkiPaginator<FollowRequestItem>({
		endpoint,
		initialLimit: 10,
		reloadKey: tab,
		params: {},
	});

	const handleAccept = useCallback(async (user: Misskey.entities.UserLite) => {
		await pakkiApiWithDialog('following/requests/accept', { userId: user.id });
		void bridge?.actions.refreshCurrentAccount?.();
		await paginator.reload();
	}, [bridge, paginator]);

	const handleReject = useCallback(async (user: Misskey.entities.UserLite) => {
		const { canceled } = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.tsx.rejectFollowRequestConfirm({ name: user.name || user.username }),
		});
		if (canceled) return;
		await pakkiApiWithDialog('following/requests/reject', { userId: user.id });
		void bridge?.actions.refreshCurrentAccount?.();
		await paginator.reload();
	}, [bridge, paginator]);

	const handleCancel = useCallback(async (user: Misskey.entities.UserLite) => {
		const { canceled } = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.tsx.cancelFollowRequestConfirm({ name: user.name || user.username }),
			okText: pakkiI18n.ts.yes,
			cancelText: pakkiI18n.ts.no,
		});
		if (canceled) return;
		await pakkiApiWithDialog('following/requests/cancel', { userId: user.id });
		await paginator.reload();
	}, [paginator]);

	const renderBody = () => {
		if (paginator.fetching) {
			return h(PakkiLoading);
		}
		if (paginator.error) {
			return h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void paginator.init();
					},
				}, pakkiI18n.ts.retry),
			);
		}
		if (paginator.items.length === 0) {
			return h(PakkiResult, {
				type: 'empty',
				emptyIcon: 'people',
				text: pakkiI18n.ts.noFollowRequests,
			});
		}

		return h('div', { className: styles.sectionStack },
			paginator.items.map((req) => {
				const user = tab === 'received' ? req.follower : req.followee;
				return h('div', {
					key: req.id,
					className: styles.requestCard,
					'data-pakki-follow-request': req.id,
				},
				h('div', { className: styles.requestUserWrap },
					h(PakkiUserCardMini, {
						user,
						link: true,
						className: styles.requestUserCard,
						sub: h('span', { className: '_monospace' }, `@${acct(user)}`),
					}),
				),
				h('div', { className: styles.requestCommands },
					tab === 'received'
						? [
							h(PakkiButton, {
								key: 'accept',
								primary: true,
								rounded: true,
								onClick: () => {
									void handleAccept(user);
								},
							}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.accept),
							h(PakkiButton, {
								key: 'reject',
								danger: true,
								rounded: true,
								onClick: () => {
									void handleReject(user);
								},
							}, h('i', { className: 'ti ti-x', 'aria-hidden': true }), ' ', pakkiI18n.ts.reject),
						]
						: h(PakkiButton, {
							danger: true,
							rounded: true,
							onClick: () => {
								void handleCancel(user);
							},
						}, h('i', { className: 'ti ti-x', 'aria-hidden': true }), ' ', pakkiI18n.ts.cancel),
				),
				);
			}),
			h(PakkiLoadMoreSentinel, { paginator, className: styles.loadMoreWrap }),
		);
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		onTabChange: handleTabChange,
		swipable: true,
		enableHorizontalSwipe: snapshot?.enableHorizontalSwipe ?? true,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-my-page': 'follow-requests',
		'data-pakki-follow-requests-tab': tab,
	}, renderBody()),
	);
}
