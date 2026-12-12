/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { usePakkiAccountDetails } from '../../core/settings-context.js';
import { selectUser } from '../../drive/drive-launchers.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiPopupMenu,
} from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import {
	PakkiResult,
	PakkiUserCardMini,
	usePakkiPageMetadata,
	usePakkiPaginator,
} from '../shared/index.js';
import { PakkiMyLoadMoreSentinel } from './my-helpers.js';
import styles from './pakki-my.module.scss';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

export type PakkiMyListPageProps = {
	listId: string;
	className?: string;
	style?: CSSProperties;
};

type MembershipItem = Misskey.entities.UsersListsGetMembershipsResponse[number];

export function PakkiMyListPage({
	listId,
	className,
	style,
}: PakkiMyListPageProps) {
	const bridge = useOptionalPakkiBridge();
	const accountDetails = usePakkiAccountDetails();

	const [list, setList] = useState<Misskey.entities.UserList | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [name, setName] = useState('');
	const [isPublic, setIsPublic] = useState(false);

	const fetchList = useCallback(async () => {
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.UserList>('users/lists/show', { listId });
			setList(res);
			setName(res.name);
			setIsPublic(res.isPublic);
		} catch {
			setList(null);
			setError(true);
		} finally {
			setLoading(false);
		}
	}, [listId]);

	useEffect(() => {
		void fetchList();
	}, [fetchList]);

	const membershipsPaginator = usePakkiPaginator<MembershipItem>({
		endpoint: 'users/lists/get-memberships',
		initialLimit: 30,
		subsequentLimit: 30,
		reloadKey: listId,
		params: () => ({ listId }),
	});

	const metadata = useMemo(() => ({
		title: list ? list.name : pakkiI18n.ts.lists,
		icon: 'ti ti-list',
	}), [list]);
	usePakkiPageMetadata(metadata, [list?.id, list?.name]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => (
		list
			? [
				{
					icon: 'ti ti-timeline',
					text: pakkiI18n.ts.timeline,
					handler: () => {
						bridge?.actions.navigate(`/timeline/list/${list.id}`);
					},
				},
				...(list.isPublic
					? [{
						icon: 'ti ti-world',
						text: pakkiI18n.ts.public,
						handler: () => {
							bridge?.actions.navigate(`/list/${list.id}`);
						},
					}]
					: []),
			]
			: []
	), [bridge, list]);

	const handleUpdateSettings = useCallback(async () => {
		if (!list) return;
		await pakkiApiWithDialog('users/lists/update', {
			listId: list.id,
			name,
			isPublic,
		});
		bridge?.actions.invalidateCache?.('userLists');
		setList((prev) => (prev ? { ...prev, name, isPublic } : prev));
	}, [bridge, isPublic, list, name]);

	const handleDeleteList = useCallback(async () => {
		if (!list) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: list.name }),
		});
		if (canceled) return;
		await pakkiApiWithDialog('users/lists/delete', {
			listId: list.id,
		});
		bridge?.actions.invalidateCache?.('userLists');
		bridge?.actions.navigate('/my/lists');
	}, [bridge, list]);

	const handleAddUser = useCallback(async () => {
		if (!list) return;
		const picked = bridge?.actions.pickUserWithOptions
			? await bridge.actions.pickUserWithOptions({ includeSelf: true })
			: await selectUser({ includeSelf: true });
		if (!picked) return;
		const targetListId = list.id;
		await pakkiApiWithDialog('users/lists/push', {
			listId: targetListId,
			userId: picked.id,
		});
		setList((prev) => {
			if (!prev || prev.id !== targetListId) return prev;
			const currentIds = prev.userIds ?? [];
			if (currentIds.includes(picked.id)) return prev;
			return { ...prev, userIds: [...currentIds, picked.id] };
		});
		bridge?.actions.invalidateCache?.('userLists');
		await membershipsPaginator.reload();
	}, [bridge, list, membershipsPaginator]);

	const handleMembershipMenu = useCallback((item: MembershipItem, ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!list) return;
		const currentListId = list.id;
		void pakkiPopupMenu([{
			type: 'switch',
			text: pakkiI18n.ts.showRepliesToOthersInTimeline,
			icon: 'ti ti-messages',
			checked: item.withReplies,
			onChange: (withReplies) => {
				void pakkiApi('users/lists/update-membership', {
					listId: currentListId,
					userId: item.userId,
					withReplies,
				}).then(() => {
					membershipsPaginator.updateItem(item.id, (old) => ({
						...old,
						withReplies,
					}));
				});
			},
		}], ev.currentTarget);
	}, [list, membershipsPaginator]);

	const handleRemoveUser = useCallback((item: MembershipItem, ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!list) return;
		const currentListId = list.id;
		void pakkiPopupMenu([{
			type: 'button',
			text: pakkiI18n.ts.remove,
			icon: 'ti ti-x',
			danger: true,
			action: () => {
				void pakkiApi('users/lists/pull', {
					listId: currentListId,
					userId: item.userId,
				}).then(() => {
					setList((prev) => (
						prev && prev.id === currentListId
							? { ...prev, userIds: (prev.userIds ?? []).filter((id) => id !== item.userId) }
							: prev
					));
					membershipsPaginator.removeItem(item.id);
					bridge?.actions.invalidateCache?.('userLists');
				});
			},
		}], ev.currentTarget);
	}, [bridge, list, membershipsPaginator]);

	const memberCount = list?.userIds?.length ?? membershipsPaginator.items.length;
	const memberLimit = accountDetails?.policies?.userEachUserListsLimit;
	const membersCaption = pakkiI18n.tsx.nUsers({
		n: memberLimit != null ? `${memberCount}/${memberLimit}` : `${memberCount}`,
	});

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-my-page': 'list-manage',
	},
	loading
		? h(PakkiLoading)
		: error || !list
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void fetchList();
					},
				}, pakkiI18n.ts.retry),
			)
			: h('div', { className: styles.sectionStack },
				h(PakkiFolder, {
					label: pakkiI18n.ts.settings,
					defaultOpen: false,
				},
				h('div', { className: styles.sectionStack },
					h(PakkiInput, {
						value: name,
						onChange: (next) => setName(String(next)),
						label: pakkiI18n.ts.name,
						ariaLabel: pakkiI18n.ts.name,
						maxlength: 100,
					}),
					h(PakkiSwitch, {
						checked: isPublic,
						onChange: setIsPublic,
						label: pakkiI18n.ts.public,
						ariaLabel: pakkiI18n.ts.public,
					}),
					h('div', { className: styles.actionsRow },
						h(PakkiButton, {
							primary: true,
							rounded: true,
							onClick: () => {
								void handleUpdateSettings();
							},
						}, pakkiI18n.ts.save),
						h(PakkiButton, {
							danger: true,
							rounded: true,
							onClick: () => {
								void handleDeleteList();
							},
						}, pakkiI18n.ts.delete),
					),
				),
				),
				h(PakkiFolder, {
					label: pakkiI18n.ts.members,
					caption: h('span', { className: styles.tabularText }, membersCaption),
					defaultOpen: true,
				},
				h('div', { className: styles.sectionStack },
					h('div', { className: styles.centeredActionRow },
						h(PakkiButton, {
							primary: true,
							rounded: true,
							onClick: () => {
								void handleAddUser();
							},
						}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.addUser),
					),
					membershipsPaginator.fetching
						? h(PakkiLoading)
						: membershipsPaginator.error
							? h(PakkiResult, { type: 'error' },
								h(PakkiButton, {
									primary: true,
									rounded: true,
									inline: true,
									onClick: () => {
										void membershipsPaginator.init();
									},
								}, pakkiI18n.ts.retry),
							)
							: membershipsPaginator.items.length === 0
								? h(PakkiResult, { type: 'empty', emptyIcon: 'people', text: pakkiI18n.ts.noUsers })
								: h('div', { className: styles.tightStack },
									membershipsPaginator.items.map((item) => h('div', {
										key: item.id,
										className: styles.memberRow,
										'data-pakki-list-member': item.userId,
									},
									h(PakkiUserCardMini, {
										user: item.user,
										link: true,
										className: styles.memberUserCard,
									}),
									h('div', { className: styles.memberActionButtons },
										h('button', {
											type: 'button',
											className: cx('_button', styles.iconActionBtn),
											title: pakkiI18n.ts.options,
											'aria-label': pakkiI18n.ts.options,
											onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => handleMembershipMenu(item, ev),
										}, h('i', { className: 'ti ti-dots', 'aria-hidden': true })),
										h('button', {
											type: 'button',
											className: cx('_button', styles.iconActionBtn, styles.iconActionBtnDanger),
											title: pakkiI18n.ts.remove,
											'aria-label': pakkiI18n.ts.remove,
											onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => handleRemoveUser(item, ev),
										}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
									),
									)),
									h(PakkiMyLoadMoreSentinel, {
										canFetchMore: membershipsPaginator.canFetchOlder,
										fetching: membershipsPaginator.fetching,
										moreFetching: membershipsPaginator.moreFetching,
										onLoadMore: () => {
											void membershipsPaginator.fetchOlder();
										},
									}),
								),
				),
				),
			),
	),
	);
}
