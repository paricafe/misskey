/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { usePakkiAccountDetails } from '../../core/settings-context.js';
import { pakkiApiWithDialog, pakkiConfirm, pakkiInputText } from '../../overlays/PakkiOverlayHost.js';
import { PakkiTip } from '../../overlays/PakkiTip.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult, usePakkiPageMetadata } from '../shared/index.js';
import { PakkiListMemberAvatars, navigateOnLinkClick, usePakkiTipDismissal } from './my-helpers.js';
import styles from './pakki-my.module.scss';

export type PakkiMyListsPageProps = {
	className?: string;
	style?: CSSProperties;
};

export function PakkiMyListsPage({
	className,
	style,
}: PakkiMyListsPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const accountDetails = usePakkiAccountDetails();
	const { dismissed, handleClose, handleHideAll } = usePakkiTipDismissal('userLists');

	const [items, setItems] = useState<Misskey.entities.UserList[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);

	const fetchLists = useCallback(async () => {
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.UserList[]>('users/lists/list', {});
			setItems(Array.isArray(res) ? res : []);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void fetchLists();
	}, [fetchLists]);

	const handleCreate = useCallback(async () => {
		const { canceled, result: name } = await pakkiInputText({
			title: pakkiI18n.ts.enterListName,
		});
		if (canceled || name == null || name.trim() === '') return;
		await pakkiApiWithDialog('users/lists/create', { name });
		bridge?.actions.invalidateCache?.('userLists');
		await fetchLists();
	}, [bridge, fetchLists]);

	const handleDelete = useCallback(async (list: Misskey.entities.UserList) => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: list.name }),
		});
		if (canceled) return;
		await pakkiApiWithDialog('users/lists/delete', { listId: list.id });
		bridge?.actions.invalidateCache?.('userLists');
		setItems((prev) => prev.filter((item) => item.id !== list.id));
	}, [bridge]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.manageLists,
		icon: 'ti ti-list',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		icon: 'ti ti-refresh',
		text: pakkiI18n.ts.reload,
		handler: () => {
			bridge?.actions.invalidateCache?.('userLists');
			void fetchLists();
		},
	}], [bridge, fetchLists]);

	const memberLimit = accountDetails?.policies?.userEachUserListsLimit;
	const pinnedListIds = snapshot?.pinnedListIds ?? [];

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-my-page': 'lists',
	},
	h('div', { className: styles.sectionStack },
		h(PakkiTip, {
			k: 'userLists',
			dismissed,
			onClose: handleClose,
			onHideAll: handleHideAll,
		}, pakkiI18n.ts._userLists.tip),
		h('div', { className: styles.centeredActionRow },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				onClick: () => {
					void handleCreate();
				},
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.createList),
		),
		loading
			? h(PakkiLoading)
			: error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void fetchLists();
						},
					}, pakkiI18n.ts.retry),
				)
				: items.length === 0
					? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.noLists })
					: h('div', { className: styles.assetList },
						items.map((list) => {
							const managePath = `/my/lists/${list.id}`;
							const timelinePath = `/timeline/list/${list.id}`;
							const publicPath = `/list/${list.id}`;
							const memberIds = list.userIds ?? [];
							const countLabel = memberLimit != null
								? `${memberIds.length}/${memberLimit}`
								: `${memberIds.length}`;
							const isPinned = pinnedListIds.includes(list.id);

							return h('div', {
								key: list.id,
								className: styles.assetCard,
								'data-pakki-my-list-card': list.id,
							},
							h('a', {
								href: managePath,
								className: styles.assetCardMainLink,
								onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateOnLinkClick(ev, managePath, bridge),
							},
							h('div', { className: styles.assetCardTitleRow },
								h('span', { className: styles.assetCardTitle }, list.name),
							),
							h('div', { className: styles.assetCardMeta },
								h('span', null, pakkiI18n.tsx.nUsers({ n: countLabel })),
								list.isPublic && h('span', null,
									h('i', { className: 'ti ti-world', 'aria-hidden': true }),
									' ',
									pakkiI18n.ts.public,
								),
							),
							memberIds.length > 0 && h(PakkiListMemberAvatars, {
								userIds: memberIds,
								limit: 10,
							}),
							),
							h('div', { className: styles.assetCardActions },
								h('a', {
									href: timelinePath,
									className: styles.iconActionBtn,
									title: pakkiI18n.ts.timeline,
									'aria-label': pakkiI18n.ts.timeline,
									onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateOnLinkClick(ev, timelinePath, bridge),
								}, h('i', { className: 'ti ti-timeline', 'aria-hidden': true })),
								list.isPublic && h('a', {
									href: publicPath,
									className: styles.iconActionBtn,
									title: pakkiI18n.ts.public,
									'aria-label': pakkiI18n.ts.public,
									onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateOnLinkClick(ev, publicPath, bridge),
								}, h('i', { className: 'ti ti-world', 'aria-hidden': true })),
								bridge?.actions.togglePinnedList && h('button', {
									type: 'button',
									className: cx('_button', styles.iconActionBtn, isPinned && styles.iconActionBtnActive),
									title: pakkiI18n.ts.timeline,
									'aria-label': pakkiI18n.ts.timeline,
									'aria-pressed': isPinned,
									onClick: () => {
										void bridge.actions.togglePinnedList(list.id);
									},
								}, h('i', { className: isPinned ? 'ti ti-pinned' : 'ti ti-pin', 'aria-hidden': true })),
								h('button', {
									type: 'button',
									className: cx('_button', styles.iconActionBtn, styles.iconActionBtnDanger),
									title: pakkiI18n.ts.delete,
									'aria-label': pakkiI18n.ts.delete,
									onClick: () => {
										void handleDelete(list);
									},
								}, h('i', { className: 'ti ti-trash', 'aria-hidden': true })),
							),
							);
						}),
					),
	),
	),
	);
}
