/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { PakkiAcct } from '../../../mfm/PakkiAcct.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiPopupMenu,
	pakkiToast,
} from '../../../overlays/PakkiOverlayHost.js';
import { Fragment, cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { PakkiAdminUserSummaryCard } from './PakkiAdminUserSummaryCard.js';
import { AdminPaginatedContent, useAdminNavigate } from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

type AbuseReportItem = Misskey.entities.AdminAbuseUserReportsResponse[number];
type AbuseStateFilter = 'all' | 'unresolved' | 'resolved';
type OriginFilter = 'combined' | 'local' | 'remote';

function getReportIcon(report: AbuseReportItem, resolved: boolean, resolvedAs: 'accept' | 'reject' | null) {
	if (resolved && resolvedAs === 'accept') {
		return h('i', { className: 'ti ti-check', style: { color: 'var(--MI_THEME-success)' }, 'aria-hidden': true });
	}
	if (resolved && resolvedAs === 'reject') {
		return h('i', { className: 'ti ti-x', style: { color: 'var(--MI_THEME-error)' }, 'aria-hidden': true });
	}
	if (resolved) {
		return h('i', { className: 'ti ti-slash', 'aria-hidden': true });
	}
	return h('i', { className: 'ti ti-exclamation-circle', style: { color: 'var(--MI_THEME-warn)' }, 'aria-hidden': true });
}

function PakkiAbuseReportCard({
	report,
	onResolved,
	onNavigate,
}: {
	report: AbuseReportItem;
	onResolved: (reportId: string, resolvedAs: 'accept' | 'reject' | null) => void;
	onNavigate: (path: string) => void;
}) {
	const [resolved, setResolved] = useState(report.resolved);
	const [resolvedAs, setResolvedAs] = useState<'accept' | 'reject' | null>(report.resolvedAs);
	const [forwarded, setForwarded] = useState(report.forwarded);
	const [moderationNote, setModerationNote] = useState(report.moderationNote ?? '');

	const handleResolve = useCallback(async (nextResolvedAs: 'accept' | 'reject' | null) => {
		await pakkiApiWithDialog('admin/resolve-abuse-user-report', {
			reportId: report.id,
			resolvedAs: nextResolvedAs,
		});
		setResolved(true);
		setResolvedAs(nextResolvedAs);
		onResolved(report.id, nextResolvedAs);
	}, [onResolved, report.id]);

	const handleForward = useCallback(async () => {
		await pakkiApiWithDialog('admin/forward-abuse-user-report', {
			reportId: report.id,
		});
		setForwarded(true);
	}, [report.id]);

	const handleSaveNote = useCallback(async (nextNote: string) => {
		setModerationNote(nextNote);
		await pakkiApiWithDialog('admin/update-abuse-user-report', {
			reportId: report.id,
			moderationNote: nextNote,
		});
	}, [report.id]);

	const handleShowMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		void pakkiPopupMenu([
			{
				icon: 'ti ti-hash',
				text: pakkiI18n.ts._pakki.adminCopyId,
				action: () => {
					copyPakkiClipboardText(report.id);
					pakkiToast(pakkiI18n.ts.copiedToClipboard);
				},
			},
			{
				icon: 'ti ti-json',
				text: pakkiI18n.ts._pakki.adminCopyJson,
				action: () => {
					copyPakkiClipboardText(JSON.stringify(report, null, '\t'));
					pakkiToast(pakkiI18n.ts.copiedToClipboard);
				},
			},
		], ev.currentTarget);
	}, [report]);

	const footer = h('div', { className: '_buttons' },
		!resolved && [
			h(PakkiButton, {
				key: 'accept',
				onClick: () => {
					void handleResolve('accept');
				},
			}, h('i', { className: 'ti ti-check', style: { color: 'var(--MI_THEME-success)' }, 'aria-hidden': true }), ` ${pakkiI18n.ts._abuseUserReport.resolve} (${pakkiI18n.ts._abuseUserReport.accept})`),
			h(PakkiButton, {
				key: 'reject',
				onClick: () => {
					void handleResolve('reject');
				},
			}, h('i', { className: 'ti ti-x', style: { color: 'var(--MI_THEME-error)' }, 'aria-hidden': true }), ` ${pakkiI18n.ts._abuseUserReport.resolve} (${pakkiI18n.ts._abuseUserReport.reject})`),
			h(PakkiButton, {
				key: 'other',
				onClick: () => {
					void handleResolve(null);
				},
			}, h('i', { className: 'ti ti-slash', 'aria-hidden': true }), ` ${pakkiI18n.ts._abuseUserReport.resolve} (${pakkiI18n.ts.other})`),
		],
		report.targetUser.host != null && [
			h(PakkiButton, {
				key: 'forward',
				disabled: forwarded,
				primary: true,
				onClick: () => {
					void handleForward();
				},
			}, h('i', { className: 'ti ti-corner-up-right', 'aria-hidden': true }), ` ${pakkiI18n.ts._abuseUserReport.forward}`),
			h('button', {
				key: 'forward-help',
				type: 'button',
				className: cx('_button', '_help', styles.helpBtn),
				title: pakkiI18n.ts._abuseUserReport.forwardDescription,
				'aria-label': pakkiI18n.ts._abuseUserReport.forwardDescription,
				onClick: () => {
					void pakkiAlert({
						type: 'info',
						text: pakkiI18n.ts._abuseUserReport.forwardDescription,
					});
				},
			}, h('i', { className: 'ti ti-help-circle', 'aria-hidden': true })),
		],
		h('button', {
			type: 'button',
			className: cx('_button', styles.helpBtn),
			style: { marginLeft: 'auto' },
			'aria-label': pakkiI18n.ts.menu,
			onClick: handleShowMenu,
		}, h('i', { className: 'ti ti-dots', 'aria-hidden': true })),
	);

	return h(PakkiFolder, {
		icon: getReportIcon(report, resolved, resolvedAs),
		label: h(Fragment, null, h(PakkiAcct, { user: report.targetUser }), ' (by ', h(PakkiAcct, { user: report.reporter }), ')'),
		caption: report.comment,
		suffix: h(PakkiTime, { time: report.createdAt }),
		footer,
	},
	h('div', { className: '_gaps_s', 'data-pakki-abuse-report': report.id },
		h(PakkiFolder, {
			withSpacer: false,
			defaultOpen: false,
			icon: h(PakkiAvatar, { user: report.targetUser, style: { width: '18px', height: '18px' } }),
			label: h(Fragment, null, pakkiI18n.ts.target, ': ', h(PakkiAcct, { user: report.targetUser })),
			suffix: `#${report.targetUserId.toUpperCase()}`,
		},
		h(PakkiAdminUserSummaryCard, {
			userId: report.targetUserId,
			initialUser: report.targetUser,
			onNavigate,
		}),
		),
		h(PakkiFolder, {
			defaultOpen: true,
			icon: h('i', { className: 'ti ti-message-2', 'aria-hidden': true }),
			label: pakkiI18n.ts.details,
		},
		h('div', { className: '_gaps_s' },
			h(PakkiMfm, {
				text: report.comment,
				linkNavigationBehavior: 'window',
			}),
		),
		),
		h(PakkiFolder, {
			withSpacer: false,
			defaultOpen: false,
			icon: h(PakkiAvatar, { user: report.reporter, style: { width: '18px', height: '18px' } }),
			label: h(Fragment, null, pakkiI18n.ts.reporter, ': ', h(PakkiAcct, { user: report.reporter })),
			suffix: `#${report.reporterId.toUpperCase()}`,
		},
		h(PakkiAdminUserSummaryCard, {
			userId: report.reporterId,
			initialUser: report.reporter,
			onNavigate,
		}),
		),
		h(PakkiFolder, {
			defaultOpen: false,
			icon: h('i', { className: 'ti ti-message-2', 'aria-hidden': true }),
			label: pakkiI18n.ts.moderationNote,
			suffix: moderationNote.length > 0 ? '...' : pakkiI18n.ts.none,
		},
		h(PakkiTextarea, {
			value: moderationNote,
			manualSave: true,
			caption: pakkiI18n.ts.moderationNoteDescription,
			onChange: (next) => {
				void handleSaveNote(next);
			},
		}),
		),
		report.assignee && h('div', null,
			pakkiI18n.ts.moderator,
			': ',
			h(PakkiAcct, { user: report.assignee }),
		),
	),
	);
}

export type PakkiAdminAbusesPageProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiAdminAbusesPage({ onNavigate }: PakkiAdminAbusesPageProps) {
	const navigate = useAdminNavigate(onNavigate);

	const [state, setState] = useState<AbuseStateFilter>('unresolved');
	const [reporterOrigin, setReporterOrigin] = useState<OriginFilter>('combined');
	const [targetUserOrigin, setTargetUserOrigin] = useState<OriginFilter>('combined');

	const paginator = usePakkiPaginator<AbuseReportItem>({
		endpoint: 'admin/abuse-user-reports',
		initialLimit: 10,
		subsequentLimit: 10,
		reloadKey: `${state}:${reporterOrigin}:${targetUserOrigin}`,
		params: () => ({
			state,
			reporterOrigin,
			targetUserOrigin,
		}),
	});

	const handleResolved = useCallback((reportId: string, nextResolvedAs: 'accept' | 'reject' | null) => {
		if (state === 'unresolved') {
			paginator.removeItem(reportId);
		} else {
			paginator.updateItem(reportId, (prev) => ({
				...prev,
				resolved: true,
				resolvedAs: nextResolvedAs,
			}));
		}
	}, [paginator, state]);

	const stateItems = useMemo<readonly PakkiSelectItem<AbuseStateFilter>[]>(() => [
		{ label: pakkiI18n.ts.all, value: 'all' },
		{ label: pakkiI18n.ts.unresolved, value: 'unresolved' },
		{ label: pakkiI18n.ts.resolved, value: 'resolved' },
	], []);

	const originItems = useMemo<readonly PakkiSelectItem<OriginFilter>[]>(() => [
		{ label: pakkiI18n.ts.all, value: 'combined' },
		{ label: pakkiI18n.ts.local, value: 'local' },
		{ label: pakkiI18n.ts.remote, value: 'remote' },
	], []);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.abuseReports,
		icon: 'ti ti-exclamation-circle',
	}), []);
	usePakkiPageMetadata(metadata);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-abuses-page': 'true',
	},
	h('div', { className: cx('_gaps', styles.pageRoot) },
		h('div', { className: styles.toolbarRow },
			h(PakkiButton, {
				type: 'routerLink',
				to: '/admin/abuse-report-notification-recipient',
				primary: true,
				onNavigate: navigate,
			}, pakkiI18n.ts.notificationSetting),
		),
		h(PakkiInfo, null, pakkiI18n.ts._abuseUserReport.resolveTutorial),
		h('div', { className: styles.filterBar },
			h(PakkiSelect<AbuseStateFilter>, {
				className: styles.filterField,
				label: pakkiI18n.ts.state,
				items: stateItems,
				value: state,
				onChange: setState,
			}),
			h(PakkiSelect<OriginFilter>, {
				className: styles.filterField,
				label: pakkiI18n.ts.reporteeOrigin,
				items: originItems,
				value: targetUserOrigin,
				onChange: setTargetUserOrigin,
			}),
			h(PakkiSelect<OriginFilter>, {
				className: styles.filterField,
				label: pakkiI18n.ts.reporterOrigin,
				items: originItems,
				value: reporterOrigin,
				onChange: setReporterOrigin,
			}),
		),
		h(AdminPaginatedContent<AbuseReportItem>, {
			paginator,
			emptyText: pakkiI18n.ts.nothing,
			renderItems: (items) => h('div', { className: '_gaps' },
				items.map((report) => h(PakkiAbuseReportCard, {
					key: report.id,
					report,
					onResolved: handleResolved,
					onNavigate: navigate,
				})),
			),
		}),
	),
	),
	);
}
