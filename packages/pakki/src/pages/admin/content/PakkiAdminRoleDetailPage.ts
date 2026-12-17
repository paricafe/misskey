/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { formatPakkiDateTime } from '../../../core/locale-format.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { selectUser } from '../../../drive/drive-launchers.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiPopupMenu,
	pakkiSelectDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiUserCardMini } from '../../shared/PakkiUserCard.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { genAdminLocalId } from '../shared/admin-format.js';
import { PakkiRoleEditor } from './PakkiRoleEditor.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiRoleEditableData, PakkiRolePolicyEntry } from './PakkiRoleEditor.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiAdminRoleDetailPageProps = {
	id: string;
	onNavigate?: (path: string) => void;
};

type RoleUserItem = Misskey.entities.AdminRolesUsersResponse[number];

function resolvePeriodExpiryMs(period: string | undefined): number | null {
	const now = Date.now();
	switch (period) {
		case 'oneHour':
			return now + 1000 * 60 * 60;
		case 'oneDay':
			return now + 1000 * 60 * 60 * 24;
		case 'oneWeek':
			return now + 1000 * 60 * 60 * 24 * 7;
		case 'oneMonth':
			return now + 1000 * 60 * 60 * 24 * 30;
		default:
			return null;
	}
}

export function PakkiAdminRoleDetailPage({
	id,
	onNavigate,
}: PakkiAdminRoleDetailPageProps) {
	const bridge = useOptionalPakkiBridge();
	const [role, setRole] = useState<Misskey.entities.Role | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [expandedIds, setExpandedIds] = useState<string[]>([]);

	const metadata = useMemo(() => ({
		title: role?.name ? `${pakkiI18n.ts.role}: ${role.name}` : pakkiI18n.ts.role,
		icon: 'ti ti-badge',
	}), [role]);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const navigate = useCallback((path: string) => {
		if (onNavigate) {
			onNavigate(path);
		} else {
			bridge?.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	const loadRole = useCallback(async () => {
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.Role>('admin/roles/show', { roleId: id });
			setRole(res);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, [id]);

	useEffect(() => {
		void loadRole();
	}, [loadRole]);

	const usersPaginator = usePakkiPaginator<RoleUserItem>({
		endpoint: 'admin/roles/users',
		initialLimit: 20,
		subsequentLimit: 20,
		enabled: Boolean(role && role.target === 'manual'),
		reloadKey: id,
		params: () => ({ roleId: id }),
	});

	const handleDelete = useCallback(async () => {
		if (!role) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.deleteAreYouSure({ x: role.name }),
		});
		if (canceled) return;
		try {
			await pakkiApiWithDialog('admin/roles/delete', { roleId: role.id });
			bridge?.actions.invalidateCache?.('roles');
			navigate('/admin/roles');
		} catch {
		}
	}, [bridge, navigate, role]);

	const handleAssign = useCallback(async () => {
		if (!role) return;
		const user = bridge?.actions.pickUserWithOptions
			? await bridge.actions.pickUserWithOptions({ includeSelf: true })
			: bridge?.actions.pickUser
				? await bridge.actions.pickUser()
				: await selectUser({ includeSelf: true });
		if (!user) return;

		const { canceled, result: period } = await pakkiSelectDialog({
			title: `${pakkiI18n.ts.period}: ${role.name}`,
			items: [
				{ value: 'indefinitely', label: pakkiI18n.ts.indefinitely },
				{ value: 'oneHour', label: pakkiI18n.ts.oneHour },
				{ value: 'oneDay', label: pakkiI18n.ts.oneDay },
				{ value: 'oneWeek', label: pakkiI18n.ts.oneWeek },
				{ value: 'oneMonth', label: pakkiI18n.ts.oneMonth },
			],
			default: 'indefinitely',
		});
		if (canceled) return;

		try {
			await pakkiApiWithDialog('admin/roles/assign', {
				roleId: role.id,
				userId: user.id,
				expiresAt: resolvePeriodExpiryMs(period),
			});
			await usersPaginator.reload();
		} catch {
		}
	}, [bridge, role, usersPaginator]);

	const handleUnassign = useCallback((userId: string, ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!role) return;
		void pakkiPopupMenu([{
			text: pakkiI18n.ts.unassign,
			icon: 'ti ti-x',
			danger: true,
			action: async () => {
				await pakkiApiWithDialog('admin/roles/unassign', { roleId: role.id, userId });
				await usersPaginator.reload();
			},
		}], ev.currentTarget);
	}, [role, usersPaginator]);

	const toggleExpanded = (itemId: string) => {
		setExpandedIds((prev) => (
			prev.includes(itemId) ? prev.filter((x) => x !== itemId) : [...prev, itemId]
		));
	};

	const renderBody = () => {
		if (loading) return h(PakkiLoading);
		if (error || !role) {
			return h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void loadRole();
					},
				}, pakkiI18n.ts.retry),
			);
		}

		const editableRole = role as unknown as PakkiRoleEditableData;

		return h('div', { className: '_gaps' },
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					dataTestId: 'role-edit-btn',
					onClick: () => navigate(`/admin/roles/${role.id}/edit`),
				}, h('i', { className: 'ti ti-pencil', 'aria-hidden': true }), ' ', pakkiI18n.ts.edit),
				h(PakkiButton, {
					danger: true,
					rounded: true,
					dataTestId: 'role-delete-btn',
					onClick: () => {
						void handleDelete();
					},
				}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
			),
			h(PakkiFolder, {
				icon: h('i', { className: 'ti ti-info-circle', 'aria-hidden': true }),
				label: pakkiI18n.ts.info,
			},
			h(PakkiRoleEditor, {
				value: editableRole,
				readonly: true,
			}),
			),
			role.target === 'manual'
				? h(PakkiFolder, {
					defaultOpen: true,
					icon: h('i', { className: 'ti ti-users', 'aria-hidden': true }),
					label: pakkiI18n.ts.users,
					suffix: String(role.usersCount),
				},
				h('div', { className: '_gaps' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						dataTestId: 'role-assign-btn',
						onClick: () => {
							void handleAssign();
						},
					}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.assign),
					usersPaginator.fetching
						? h(PakkiLoading)
						: usersPaginator.error
							? h(PakkiResult, { type: 'error' },
								h(PakkiButton, {
									primary: true,
									rounded: true,
									inline: true,
									onClick: () => {
										void usersPaginator.init();
									},
								}, pakkiI18n.ts.retry),
							)
							: usersPaginator.items.length === 0
								? h(PakkiResult, { type: 'empty', emptyIcon: 'people', text: pakkiI18n.ts.noUsers })
								: h('div', { className: '_gaps_s' },
									usersPaginator.items.map((item) => {
										const isExpanded = expandedIds.includes(item.id);
										const adminUserPath = `/admin/user/${item.user.id}`;
										return h('div', {
											key: item.user.id,
											className: styles.roleUserItem,
											'data-pakki-role-user': item.user.id,
										},
										h('div', { className: styles.roleUserMain },
											h('a', {
												href: adminUserPath,
												className: styles.roleUserLink,
												onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
													if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
													ev.preventDefault();
													navigate(adminUserPath);
												},
											}, h(PakkiUserCardMini, { user: item.user })),
											h('button', {
												type: 'button',
												className: cx('_button', styles.roleUserActionBtn),
												'aria-expanded': isExpanded,
												'aria-label': pakkiI18n.ts.details,
												onClick: () => toggleExpanded(item.id),
											}, h('i', {
												className: cx('ti ti-chevron-down', styles.roleUserChevron, isExpanded && styles.roleUserChevronOpen),
												'aria-hidden': true,
											})),
											h('button', {
												type: 'button',
												className: cx('_button', styles.roleUserActionBtn),
												'aria-label': pakkiI18n.ts.unassign,
												'data-testid': `role-unassign-${item.user.id}`,
												onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => handleUnassign(item.user.id, ev),
											}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
										),
										isExpanded && h('div', { className: styles.roleUserSub },
											h('div', null, 'Assigned: ', h(PakkiTime, { time: item.createdAt, mode: 'detail' })),
											item.expiresAt
												? h('div', null, `${pakkiI18n.ts.period}: ${formatPakkiDateTime(item.expiresAt)}`)
												: h('div', null, `${pakkiI18n.ts.period}: ${pakkiI18n.ts.indefinitely}`),
										),
										);
									}),
									usersPaginator.canFetchOlder && h(PakkiButton, {
										rounded: true,
										wait: usersPaginator.moreFetching,
										onClick: () => {
											void usersPaginator.fetchOlder();
										},
									}, pakkiI18n.ts.loadMore),
								),
				),
				)
				: h(PakkiInfo, null, pakkiI18n.ts._role.isConditionalRole),
		);
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-admin-role-detail': id,
	}, renderBody()),
	);
}

export type PakkiAdminRoleEditPageProps = {
	id?: string;
	onNavigate?: (path: string) => void;
};

function createNewRoleDraft(): PakkiRoleEditableData {
	return {
		name: pakkiI18n.ts._pakki.adminRole,
		description: '',
		isAdministrator: false,
		isModerator: false,
		color: null,
		iconUrl: null,
		target: 'manual',
		condFormula: { id: genAdminLocalId(), type: 'isRemote' },
		isPublic: false,
		isExplorable: false,
		asBadge: false,
		canEditMembersByModerator: false,
		displayOrder: 0,
		preserveAssignmentOnMoveAccount: false,
		policies: {} as Record<string, PakkiRolePolicyEntry>,
	};
}

export function PakkiAdminRoleEditPage({
	id,
	onNavigate,
}: PakkiAdminRoleEditPageProps) {
	const bridge = useOptionalPakkiBridge();
	const [role, setRole] = useState<Misskey.entities.Role | null>(null);
	const [data, setData] = useState<PakkiRoleEditableData | null>(() => (id ? null : createNewRoleDraft()));
	const [loading, setLoading] = useState(Boolean(id));
	const [error, setError] = useState(false);
	const [saving, setSaving] = useState(false);

	const metadata = useMemo(() => ({
		title: role?.name ? `${pakkiI18n.ts._role.edit}: ${role.name}` : (id ? pakkiI18n.ts._role.edit : pakkiI18n.ts._role.new),
		icon: 'ti ti-badge',
	}), [id, role]);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const navigate = useCallback((path: string) => {
		if (onNavigate) {
			onNavigate(path);
		} else {
			bridge?.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	const loadRole = useCallback(async () => {
		if (!id) {
			setRole(null);
			setData(createNewRoleDraft());
			setLoading(false);
			setError(false);
			return;
		}
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.Role>('admin/roles/show', { roleId: id });
			setRole(res);
			setData(res as unknown as PakkiRoleEditableData);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, [id]);

	useEffect(() => {
		void loadRole();
	}, [loadRole]);

	const handleSave = useCallback(async () => {
		if (!data || saving) return;
		setSaving(true);
		try {
			if (role) {
				await pakkiApiWithDialog('admin/roles/update', {
					roleId: role.id,
					...data,
				});
				bridge?.actions.invalidateCache?.('roles');
				navigate(`/admin/roles/${role.id}`);
			} else {
				const created = await pakkiApiWithDialog<Misskey.entities.Role>('admin/roles/create', {
					...data,
				});
				bridge?.actions.invalidateCache?.('roles');
				navigate(`/admin/roles/${created.id}`);
			}
		} catch {
		} finally {
			setSaving(false);
		}
	}, [bridge, data, navigate, role, saving]);

	const footerEl = !loading && !error && data != null
		? h('div', { className: styles.roleEditFooter },
			h('div', {
				className: '_spacer',
				style: { ['--MI_SPACER-w' as string]: '600px', ['--MI_SPACER-min' as string]: '16px', ['--MI_SPACER-max' as string]: '16px' },
			},
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: saving,
				dataTestId: 'role-save-btn',
				onClick: () => {
					void handleSave();
				},
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
			),
		)
		: undefined;

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
		footer: footerEl,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '600px', ['--MI_SPACER-min' as string]: '16px', ['--MI_SPACER-max' as string]: '32px' },
		'data-pakki-admin-role-edit': id ?? 'new',
	},
	loading
		? h(PakkiLoading)
		: error || !data
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void loadRole();
					},
				}, pakkiI18n.ts.retry),
			)
			: h(PakkiRoleEditor, {
				value: data,
				onChange: setData,
			}),
	),
	);
}
