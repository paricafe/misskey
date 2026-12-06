/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { acct } from '@@/js/user.js';
import { pakkiApi, pakkiApiGet } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { PakkiUserName } from '../../../note/PakkiUserName.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiInputText,
	pakkiPopupMenu,
	pakkiSelectDialog,
	pakkiSuccess,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiObjectView, PakkiRolePreview } from '../../../ui/PakkiDisplayPrimitives.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormLink, PakkiFormSection, PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { PakkiLineChart } from '../../shared/PakkiCharts.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { decodePathSegment, usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { showPakkiUserAnnouncementEditDialog } from './PakkiUserAnnouncementEditDialog.js';
import {
	AdminPaginatedContent,
	PakkiAdminFileList,
	buildPerUserNotesSeries,
	useAdminNavigate,
	useAdminPermissions,
} from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';
import type { AdminUserAnnouncement } from './PakkiUserAnnouncementEditDialog.js';
import type { PakkiLineChartSeries } from '../../shared/PakkiCharts.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiAdminUserTab = 'overview' | 'roles' | 'announcements' | 'drive' | 'chart' | 'raw';

export type PakkiAdminUserPageProps = {
	userId: string;
	initialTab?: string;
	onNavigate?: (path: string) => void;
};

type UserIpRecord = {
	ip: string;
	createdAt: string;
};

type RolePeriod = 'indefinitely' | 'oneHour' | 'oneDay' | 'oneWeek' | 'oneMonth';

function normalizeUserTab(raw: string | undefined, isSystem: boolean): PakkiAdminUserTab {
	if (raw === 'raw') return 'raw';
	if (!isSystem && (raw === 'roles' || raw === 'announcements' || raw === 'drive' || raw === 'chart')) {
		return raw;
	}
	return 'overview';
}

function getAnnouncementIconNode(icon: string) {
	switch (icon) {
		case 'warning':
			return h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-warn)' }, 'aria-hidden': true });
		case 'error':
			return h('i', { className: 'ti ti-circle-x', style: { color: 'var(--MI_THEME-error)' }, 'aria-hidden': true });
		case 'success':
			return h('i', { className: 'ti ti-check', style: { color: 'var(--MI_THEME-success)' }, 'aria-hidden': true });
		default:
			return h('i', { className: 'ti ti-info-circle', 'aria-hidden': true });
	}
}

export function PakkiAdminUserPage({
	userId: rawUserId,
	initialTab,
	onNavigate,
}: PakkiAdminUserPageProps) {
	const userId = useMemo(() => decodePathSegment(rawUserId), [rawUserId]);
	const navigate = useAdminNavigate(onNavigate);
	const { isAdmin, isModerator } = useAdminPermissions();

	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [user, setUser] = useState<Misskey.entities.UserDetailed | null>(null);
	const [info, setInfo] = useState<Misskey.entities.AdminShowUserResponse | null>(null);
	const [ips, setIps] = useState<UserIpRecord[] | null>(null);
	const [suspended, setSuspended] = useState(false);
	const [moderationNote, setModerationNote] = useState('');
	const [expandedRoleIds, setExpandedRoleIds] = useState<string[]>([]);

	const isSystem = Boolean(user && user.host == null && user.username?.includes('.'));
	const [tab, setTab] = useState<PakkiAdminUserTab>(() => normalizeUserTab(initialTab, false));

	const [announcementsStatus, setAnnouncementsStatus] = useState<'active' | 'archived'>('active');
	const [chartSrc, setChartSrc] = useState<'per-user-notes'>('per-user-notes');
	const [chartHourSeries, setChartHourSeries] = useState<PakkiLineChartSeries[]>([]);
	const [chartDaySeries, setChartDaySeries] = useState<PakkiLineChartSeries[]>([]);
	const [chartLoading, setChartLoading] = useState(false);

	const fetchUser = useCallback(async (showSpinner = false) => {
		if (showSpinner) {
			setLoading(true);
			setError(false);
		}
		try {
			const [userRes, infoRes, ipsRes] = await Promise.all([
				pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId }),
				pakkiApi<Misskey.entities.AdminShowUserResponse>('admin/show-user', { userId }),
				isAdmin
					? pakkiApi<UserIpRecord[]>('admin/get-user-ips', { userId })
					: Promise.resolve(null),
			]);
			setUser(userRes);
			setInfo(infoRes);
			setIps(ipsRes);
			setSuspended(Boolean(infoRes.isSuspended));
			setModerationNote(infoRes.moderationNote ?? '');
			setLoading(false);
			setError(false);
		} catch {
			setError(true);
			setLoading(false);
		}
	}, [isAdmin, userId]);

	useEffect(() => {
		void fetchUser(true);
	}, [fetchUser]);

	useEffect(() => {
		if (isSystem && tab !== 'overview' && tab !== 'raw') {
			setTab('overview');
		}
	}, [isSystem, tab]);

	const filesPaginator = usePakkiPaginator<Misskey.entities.DriveFile>({
		endpoint: 'admin/drive/files',
		initialLimit: 10,
		subsequentLimit: 10,
		enabled: tab === 'drive' && !isSystem && !loading && user != null,
		reloadKey: userId,
		params: () => ({ userId }),
	});

	const announcementsPaginator = usePakkiPaginator<AdminUserAnnouncement>({
		endpoint: 'admin/announcements/list',
		initialLimit: 10,
		subsequentLimit: 10,
		enabled: tab === 'announcements' && !isSystem && !loading && user != null,
		reloadKey: `${userId}:${announcementsStatus}`,
		params: () => ({
			userId,
			status: announcementsStatus,
		}),
	});

	useEffect(() => {
		if (tab !== 'chart' || isSystem || !user) return undefined;
		let cancelled = false;
		setChartLoading(true);
		void Promise.all([
			pakkiApiGet<Misskey.entities.ChartsUserNotesResponse>('charts/user/notes', {
				userId: user.id,
				limit: 90,
				span: 'hour',
			}),
			pakkiApiGet<Misskey.entities.ChartsUserNotesResponse>('charts/user/notes', {
				userId: user.id,
				limit: 90,
				span: 'day',
			}),
		])
			.then(([hourRaw, dayRaw]) => {
				if (cancelled) return;
				setChartHourSeries(buildPerUserNotesSeries(hourRaw, 'hour'));
				setChartDaySeries(buildPerUserNotesSeries(dayRaw, 'day'));
				setChartLoading(false);
			})
			.catch(() => {
				if (!cancelled) {
					setChartHourSeries([]);
					setChartDaySeries([]);
					setChartLoading(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [chartSrc, isSystem, tab, user]);

	const metadata = useMemo(() => ({
		title: user ? acct(user) : pakkiI18n.ts.userInfo,
		icon: 'ti ti-user-exclamation',
	}), [user]);
	usePakkiPageMetadata(metadata, [user?.id, user?.username, user?.host]);

	const headerTabs = useMemo<readonly PakkiTab<PakkiAdminUserTab>[]>(() => (
		isSystem
			? [
				{ key: 'overview', title: pakkiI18n.ts.overview, icon: 'ti ti-info-circle' },
				{ key: 'raw', title: 'Raw', icon: 'ti ti-code' },
			]
			: [
				{ key: 'overview', title: pakkiI18n.ts.overview, icon: 'ti ti-info-circle' },
				{ key: 'roles', title: pakkiI18n.ts.roles, icon: 'ti ti-badges' },
				{ key: 'announcements', title: pakkiI18n.ts.announcements, icon: 'ti ti-speakerphone' },
				{ key: 'drive', title: pakkiI18n.ts.drive, icon: 'ti ti-cloud' },
				{ key: 'chart', title: pakkiI18n.ts.charts, icon: 'ti ti-chart-line' },
				{ key: 'raw', title: 'Raw', icon: 'ti ti-code' },
			]
	), [isSystem]);

	const announcementsStatusItems = useMemo<readonly PakkiSelectItem<'active' | 'archived'>[]>(() => [
		{ label: pakkiI18n.ts.active, value: 'active' },
		{ label: pakkiI18n.ts.archived, value: 'archived' },
	], []);

	const chartSrcItems = useMemo<readonly PakkiSelectItem<'per-user-notes'>[]>(() => [
		{ label: pakkiI18n.ts.notes, value: 'per-user-notes' },
	], []);

	const handleSaveModerationNote = useCallback(async (nextText: string) => {
		if (!user) return;
		setModerationNote(nextText);
		await pakkiApi('admin/update-user-note', { userId: user.id, text: nextText });
		await fetchUser(false);
	}, [fetchUser, user]);

	const handleToggleSuspend = useCallback(async (next: boolean) => {
		if (!user) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: next ? pakkiI18n.ts.suspendConfirm : pakkiI18n.ts.unsuspendConfirm,
		});
		if (canceled) return;
		setSuspended(next);
		await pakkiApi(next ? 'admin/suspend-user' : 'admin/unsuspend-user', { userId: user.id });
		await fetchUser(false);
	}, [fetchUser, user]);

	const handleResetPassword = useCallback(async () => {
		if (!user) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.resetPasswordConfirm,
		});
		if (canceled) return;
		const { password } = await pakkiApiWithDialog<{ password: string }>('admin/reset-password', {
			userId: user.id,
		});
		await pakkiAlert({
			type: 'success',
			text: pakkiI18n.tsx.newPasswordIs({ password }),
		});
	}, [user]);

	const handleUnsetMfa = useCallback(async () => {
		if (!user) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.unsetMfaConfirm,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/unset-mfa', { userId: user.id });
	}, [user]);

	const handleUnsetAvatar = useCallback(async () => {
		if (!user) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.unsetUserAvatarConfirm,
		});
		if (canceled) return;
		try {
			await pakkiApi('admin/unset-user-avatar', { userId: user.id });
			void pakkiSuccess();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : String(err),
			});
		}
		await fetchUser(false);
	}, [fetchUser, user]);

	const handleUnsetBanner = useCallback(async () => {
		if (!user) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.unsetUserBannerConfirm,
		});
		if (canceled) return;
		try {
			await pakkiApi('admin/unset-user-banner', { userId: user.id });
			void pakkiSuccess();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : String(err),
			});
		}
		await fetchUser(false);
	}, [fetchUser, user]);

	const handleDeleteAccount = useCallback(async () => {
		if (!user || !isAdmin) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.deleteAccountConfirm,
		});
		if (canceled) return;

		const typed = await pakkiInputText({
			text: pakkiI18n.tsx.typeToConfirm({ x: user.username }),
		});
		if (typed.canceled) return;

		if (typed.result === user.username) {
			await pakkiApiWithDialog('admin/delete-account', { userId: user.id });
		} else {
			await pakkiAlert({ type: 'error', text: 'input not match' });
		}
	}, [isAdmin, user]);

	const handleAssignRole = useCallback(async () => {
		if (!user) return;
		const allRoles = await pakkiApi<Misskey.entities.Role[]>('admin/roles/list', {});
		const manualRoles = allRoles.filter((r) => r.target === 'manual');
		const { canceled, result: roleId } = await pakkiSelectDialog<string>({
			title: pakkiI18n.ts._role.chooseRoleToAssign,
			items: manualRoles.map((r) => ({ label: r.name, value: r.id })),
		});
		if (canceled || roleId == null) return;

		const roleName = manualRoles.find((r) => r.id === roleId)?.name ?? '';
		const { canceled: canceled2, result: period } = await pakkiSelectDialog<RolePeriod>({
			title: `${pakkiI18n.ts.period}: ${roleName}`,
			items: [
				{ value: 'indefinitely', label: pakkiI18n.ts.indefinitely },
				{ value: 'oneHour', label: pakkiI18n.ts.oneHour },
				{ value: 'oneDay', label: pakkiI18n.ts.oneDay },
				{ value: 'oneWeek', label: pakkiI18n.ts.oneWeek },
				{ value: 'oneMonth', label: pakkiI18n.ts.oneMonth },
			],
			default: 'indefinitely',
		});
		if (canceled2 || period == null) return;

		const expiresAt = period === 'indefinitely'
			? null
			: period === 'oneHour'
				? Date.now() + 1000 * 60 * 60
				: period === 'oneDay'
					? Date.now() + 1000 * 60 * 60 * 24
					: period === 'oneWeek'
						? Date.now() + 1000 * 60 * 60 * 24 * 7
						: Date.now() + 1000 * 60 * 60 * 24 * 30;

		await pakkiApiWithDialog('admin/roles/assign', {
			roleId,
			userId: user.id,
			expiresAt,
		});
		await fetchUser(false);
	}, [fetchUser, user]);

	const handleUnassignRole = useCallback((
		role: Misskey.entities.Role,
		ev: ReactMouseEvent<HTMLButtonElement>,
	) => {
		if (!user) return;
		void pakkiPopupMenu([{
			text: pakkiI18n.ts.unassign,
			icon: 'ti ti-x',
			danger: true,
			action: async () => {
				await pakkiApiWithDialog('admin/roles/unassign', {
					roleId: role.id,
					userId: user.id,
				});
				await fetchUser(false);
			},
		}], ev.currentTarget);
	}, [fetchUser, user]);

	const toggleRoleItem = useCallback((roleId: string) => {
		setExpandedRoleIds((prev) => (
			prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId]
		));
	}, []);

	const handleCreateAnnouncement = useCallback(async () => {
		if (!user) return;
		const res = await showPakkiUserAnnouncementEditDialog({ user });
		if (res) {
			await announcementsPaginator.reload();
		}
	}, [announcementsPaginator, user]);

	const handleEditAnnouncement = useCallback(async (announcement: AdminUserAnnouncement) => {
		if (!user) return;
		const res = await showPakkiUserAnnouncementEditDialog({ user, announcement });
		if (res) {
			await announcementsPaginator.reload();
		}
	}, [announcementsPaginator, user]);

	const renderBody = () => {
		if (loading) return h(PakkiLoading);
		if (error || !user || !info) return h(PakkiResult, { type: 'error' });

		if (tab === 'roles') {
			return h('div', { className: '_gaps' },
				user.host == null && h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: () => {
						void handleAssignRole();
					},
				}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.assign),
				(info.roles ?? []).map((role) => {
					const assign = (info.roleAssigns ?? []).find((a) => a.roleId === role.id);
					const expanded = expandedRoleIds.includes(role.id);
					return h('div', { key: role.id },
						h('div', { className: styles.roleItemMain },
							h(PakkiRolePreview, {
								className: styles.rolePreviewWrap,
								role,
								forModeration: true,
								onNavigate: navigate,
							}),
							h('button', {
								type: 'button',
								className: cx('_button', styles.roleIconBtn),
								'aria-label': pakkiI18n.ts.details,
								'aria-expanded': expanded,
								onClick: () => toggleRoleItem(role.id),
							}, h('i', { className: expanded ? 'ti ti-chevron-up' : 'ti ti-chevron-down', 'aria-hidden': true })),
							role.target === 'manual'
								? h('button', {
									type: 'button',
									className: cx('_button', styles.roleIconBtn),
									'aria-label': pakkiI18n.ts.unassign,
									onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => handleUnassignRole(role, ev),
								}, h('i', { className: 'ti ti-x', 'aria-hidden': true }))
								: h('button', {
									type: 'button',
									disabled: true,
									className: cx('_button', styles.roleIconBtn),
									'aria-label': pakkiI18n.ts.unassign,
								}, h('i', { className: 'ti ti-ban', 'aria-hidden': true })),
						),
						expanded && assign && h('div', { className: styles.roleItemSub },
							h('div', null, 'Assigned: ', h(PakkiTime, { time: assign.createdAt, mode: 'detail' })),
							h('div', null, assign.expiresAt
								? `Period: ${new Date(assign.expiresAt).toLocaleString()}`
								: `Period: ${pakkiI18n.ts.indefinitely}`),
						),
					);
				}),
			);
		}

		if (tab === 'announcements') {
			return h('div', { className: '_gaps' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: () => {
						void handleCreateAnnouncement();
					},
				}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.createNew),
				h(PakkiSelect<'active' | 'archived'>, {
					label: pakkiI18n.ts.filter,
					items: announcementsStatusItems,
					value: announcementsStatus,
					onChange: setAnnouncementsStatus,
				}),
				h(AdminPaginatedContent<AdminUserAnnouncement>, {
					paginator: announcementsPaginator,
					emptyText: pakkiI18n.ts.nothing,
					renderItems: (items) => h('div', { className: '_gaps_s' },
						items.map((announcement) => h('button', {
							key: announcement.id,
							type: 'button',
							className: styles.announcementRow,
							onClick: () => {
								void handleEditAnnouncement(announcement);
							},
						},
						'icon' in announcement && getAnnouncementIconNode(announcement.icon),
						h('span', null, announcement.title),
						announcement.reads > 0 && h('span', { className: styles.announcementReadTag }, pakkiI18n.ts.messageRead),
						)),
					),
				}),
			);
		}

		if (tab === 'drive') {
			return h(PakkiAdminFileList, {
				paginator: filesPaginator,
				viewMode: 'grid',
				onNavigate: navigate,
			});
		}

		if (tab === 'chart') {
			return h('div', { className: '_gaps_m' },
				h(PakkiSelect<'per-user-notes'>, {
					items: chartSrcItems,
					value: chartSrc,
					onChange: setChartSrc,
				}),
				h('div', null,
					h('div', { className: styles.chartSectionLabel }, pakkiI18n.tsx.recentNHours({ n: 90 })),
					h('div', { className: cx('_panel', styles.chartPanel) },
						h(PakkiLineChart, {
							series: chartHourSeries,
							loading: chartLoading,
						}),
					),
				),
				h('div', null,
					h('div', { className: styles.chartSectionLabel }, pakkiI18n.tsx.recentNDays({ n: 90 })),
					h('div', { className: cx('_panel', styles.chartPanel) },
						h(PakkiLineChart, {
							series: chartDaySeries,
							loading: chartLoading,
						}),
					),
				),
			);
		}

		if (tab === 'raw') {
			return h('div', { className: '_gaps_m' },
				isAdmin && h(PakkiObjectView, { value: info }),
				h(PakkiObjectView, { value: user }),
			);
		}

		return h('div', { className: '_gaps_m' },
			h('div', { className: styles.userHero },
				h(PakkiAvatar, {
					className: styles.userHeroAvatar,
					user,
					indicator: true,
					link: true,
					preview: true,
					onNavigate: navigate,
				}),
				h('div', { className: styles.userHeroBody },
					h('span', { className: styles.userHeroName }, h(PakkiUserName, { user })),
					h('span', { className: cx(styles.userHeroSub, '_monospace') }, `@${acct(user)}`),
					h('span', { className: styles.userStateRow },
						!info.approved && h('span', { className: cx(styles.stateBadge, styles.stateWarn) }, pakkiI18n.ts.notApproved),
						info.approved && !user.host && h('span', { className: cx(styles.stateBadge, styles.stateSuccess) }, pakkiI18n.ts.approved),
						suspended && h('span', { className: cx(styles.stateBadge, styles.stateError) }, pakkiI18n.ts._moderationLogTypes.suspend),
						info.isSilenced && h('span', { className: cx(styles.stateBadge, styles.stateWarn) }, pakkiI18n.ts.silence),
						info.isModerator && h('span', { className: cx(styles.stateBadge, styles.stateSuccess) }, pakkiI18n.ts.moderator),
					),
				),
			),
			isSystem && h(PakkiInfo, null, pakkiI18n.ts.isSystemAccount),
			user.host && h(PakkiFormLink, { to: `/instance-info/${user.host}` }, pakkiI18n.ts.instanceInfo),
			h('div', { className: '_gaps_s' },
				h(PakkiKeyValue, {
					keyLabel: 'ID',
					copy: user.id,
					oneline: true,
					value: h('span', { className: '_monospace' }, user.id),
				}),
				!isSystem && [
					h(PakkiKeyValue, {
						key: 'createdAt',
						keyLabel: pakkiI18n.ts.createdAt,
						oneline: true,
						value: h('span', { className: '_monospace' }, h(PakkiTime, { time: user.createdAt, mode: 'detail' })),
					}),
					h(PakkiKeyValue, {
						key: 'lastActive',
						keyLabel: pakkiI18n.ts.lastActiveDate,
						oneline: true,
						value: h('span', { className: '_monospace' },
							info.lastActiveDate
								? h(PakkiTime, { time: info.lastActiveDate, mode: 'detail' })
								: pakkiI18n.ts.unknown,
						),
					}),
					h(PakkiKeyValue, {
						key: 'email',
						keyLabel: pakkiI18n.ts.email,
						oneline: true,
						value: h('span', { className: '_monospace' }, info.email ?? ''),
					}),
				],
			),
			!isSystem && [
				h(PakkiTextarea, {
					key: 'modNote',
					value: moderationNote,
					manualSave: true,
					label: pakkiI18n.ts.moderationNote,
					caption: pakkiI18n.ts.moderationNoteDescription,
					onChange: (next) => {
						void handleSaveModerationNote(next);
					},
				}),
				h(PakkiFormSection, { key: 'actions' },
					h('div', { className: '_gaps' },
						h(PakkiSwitch, {
							checked: suspended,
							label: pakkiI18n.ts.suspend,
							onChange: (next) => {
								void handleToggleSuspend(next);
							},
						}),
						user.host == null && h('div', { className: styles.buttonRow },
							h(PakkiButton, {
								inline: true,
								onClick: () => {
									void handleResetPassword();
								},
							}, h('i', { className: 'ti ti-key', 'aria-hidden': true }), ' ', pakkiI18n.ts.resetPassword),
							h(PakkiButton, {
								inline: true,
								onClick: () => {
									void handleUnsetMfa();
								},
							}, h('i', { className: 'ti ti-shield', 'aria-hidden': true }), ' ', pakkiI18n.ts.unsetMfa),
						),
						h(PakkiFolder, {
							icon: h('i', { className: 'ti ti-license', 'aria-hidden': true }),
							label: pakkiI18n.ts._role.policies,
						},
						h('div', { className: '_gaps_s' },
							Object.entries(info.policies).map(([policyKey, policyVal]) => h('div', { key: policyKey },
								`${policyKey} ... ${Array.isArray(policyVal) ? policyVal.join(', ') : String(policyVal)}`,
							)),
						),
						),
						h(PakkiFolder, {
							icon: h('i', { className: 'ti ti-password', 'aria-hidden': true }),
							label: 'IP',
						},
						!isAdmin
							? h(PakkiInfo, { warn: true }, pakkiI18n.ts.requireAdminForView)
							: h('div', { className: '_gaps_s' },
								h(PakkiInfo, null, 'The date is the IP address was first acknowledged.'),
								ips?.map((record) => h('div', {
									key: `${record.ip}:${record.createdAt}`,
									className: cx('_monospace', styles.ipRow),
								},
								h('span', { className: styles.ipDate }, record.createdAt),
								h('span', null, record.ip),
								)),
							),
						),
						isModerator && h('div', { className: styles.buttonRow },
							h(PakkiButton, {
								inline: true,
								danger: true,
								onClick: () => {
									void handleUnsetAvatar();
								},
							}, h('i', { className: 'ti ti-user-circle', 'aria-hidden': true }), ' ', pakkiI18n.ts.unsetUserAvatar),
							h(PakkiButton, {
								inline: true,
								danger: true,
								onClick: () => {
									void handleUnsetBanner();
								},
							}, h('i', { className: 'ti ti-photo', 'aria-hidden': true }), ' ', pakkiI18n.ts.unsetUserBanner),
						),
						isAdmin && h(PakkiButton, {
							inline: true,
							danger: true,
							onClick: () => {
								void handleDeleteAccount();
							},
						}, pakkiI18n.ts.deleteAccount),
					),
				),
			],
		);
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: [],
		onTabChange: (next) => setTab(next as PakkiAdminUserTab),
	},
	h('div', {
		className: '_spacer',
		style: {
			['--MI_SPACER-w' as string]: '600px',
			['--MI_SPACER-min' as string]: '16px',
			['--MI_SPACER-max' as string]: '32px',
		},
		'data-pakki-admin-user-page': userId,
	}, h('div', { className: styles.pageRoot }, renderBody())),
	);
}
