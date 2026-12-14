/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback } from 'react';
import { acct } from '@@/js/user.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { formatPakkiDateTime } from '../../../core/locale-format.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { PakkiAcct } from '../../../mfm/PakkiAcct.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { PakkiDriveFileThumbnail } from '../../../note/PakkiDriveFileThumbnail.js';
import { formatPakkiBytes } from '../../../note/note-context.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiLineChartSeries } from '../../shared/PakkiCharts.js';
import type { PakkiPaginatorHandle } from '../../shared/use-pakki-paginator.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export function useAdminPermissions(): { isAdmin: boolean; isModerator: boolean } {
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();
	const isAdmin = Boolean(account?.isAdmin || snapshot?.user?.isAdmin);
	const isModerator = isAdmin || Boolean(account?.isModerator || snapshot?.user?.isModerator);
	return { isAdmin, isModerator };
}

export function useAdminNavigate(onNavigateProp?: (path: string) => void): (path: string) => void {
	const bridge = useOptionalPakkiBridge();
	return useCallback((path: string) => {
		if (onNavigateProp) {
			onNavigateProp(path);
		} else {
			bridge?.actions.navigate(path);
		}
	}, [bridge, onNavigateProp]);
}

export function handleSpaLinkClick(
	ev: ReactMouseEvent<HTMLAnchorElement>,
	to: string,
	navigate: (path: string) => void,
): void {
	if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
	ev.preventDefault();
	navigate(to);
}

export function formatModUserAcct(username: string, host?: string | null): string {
	return host ? `@${username}@${host}` : `@${username}`;
}

export type AdminPaginatedContentProps<T extends { id: string; createdAt?: string }> = {
	paginator: PakkiPaginatorHandle<T>;
	emptyText?: string;
	hideLoadMore?: boolean;
	renderItems: (items: readonly T[]) => ReactNode;
};

export function AdminPaginatedContent<T extends { id: string; createdAt?: string }>({
	paginator,
	emptyText,
	hideLoadMore = false,
	renderItems,
}: AdminPaginatedContentProps<T>) {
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
		return h(PakkiResult, { type: 'empty', text: emptyText });
	}

	const canLoadMore = !hideLoadMore && (
		paginator.order === 'oldest' ? paginator.canFetchNewer : paginator.canFetchOlder
	);

	const loadMore = () => {
		if (paginator.order === 'oldest') {
			void paginator.fetchNewer();
		} else {
			void paginator.fetchOlder();
		}
	};

	return h('div', { className: '_gaps' },
		renderItems(paginator.items),
		canLoadMore && h('div', { className: styles.loadMoreWrap },
			paginator.moreFetching
				? h(PakkiLoading)
				: h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: loadMore,
				}, pakkiI18n.ts.loadMore),
		),
	);
}

export type PakkiAdminFileListProps = {
	paginator: PakkiPaginatorHandle<Misskey.entities.DriveFile>;
	viewMode: 'grid' | 'list';
	onNavigate?: (path: string) => void;
};

export function PakkiAdminFileList({
	paginator,
	viewMode,
	onNavigate,
}: PakkiAdminFileListProps) {
	const navigate = useAdminNavigate(onNavigate);

	return h(AdminPaginatedContent<Misskey.entities.DriveFile>, {
		paginator,
		emptyText: pakkiI18n.ts.nothing,
		renderItems: (items) => h('div', {
			className: viewMode === 'grid' ? styles.fileGrid : styles.fileList,
			'data-pakki-admin-file-list': viewMode,
		},
		items.map((file) => {
			const targetPath = `/admin/file/${file.id}`;
			const ownerText = file.user ? `@${acct(file.user)}` : 'system';
			const tooltip = `${file.type}\n${formatPakkiBytes(file.size)}\n${formatPakkiDateTime(file.createdAt)}\n${pakkiI18n.ts._pakki.adminOwner}: ${ownerText}`;

			return h('a', {
				key: file.id,
				href: targetPath,
				title: tooltip,
				className: cx('_button', viewMode === 'grid' ? styles.fileGridItem : styles.fileListItem),
				'data-pakki-admin-file-item': file.id,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleSpaLinkClick(ev, targetPath, navigate),
			},
			file.isSensitive && h('div', { className: styles.sensitiveLabel }, pakkiI18n.ts.sensitive),
			h(PakkiDriveFileThumbnail, {
				className: viewMode === 'grid' ? styles.fileGridThumb : styles.fileListThumb,
				file,
				fit: 'contain',
				highlightWhenSensitive: true,
			}),
			viewMode === 'list' && h('div', { className: styles.fileListBody },
				h('div', { className: styles.fileListName }, file.name),
				h('div', null, file.user ? h(PakkiAcct, { user: file.user }) : pakkiI18n.ts.system),
				h('div', { className: styles.fileListMeta },
					h('span', null, file.type),
					h('span', null, formatPakkiBytes(file.size)),
				),
				h('div', { className: styles.fileListMeta },
					h('span', null, `${pakkiI18n.ts.registeredDate}: `, h(PakkiTime, { time: file.createdAt, mode: 'detail' })),
				),
			),
			);
		}),
		),
	});
}

function getDateAgo(now: Date, ago: number, span: 'hour' | 'day'): Date {
	const y = now.getFullYear();
	const m = now.getMonth();
	const d = now.getDate();
	const hr = now.getHours();
	return span === 'day' ? new Date(y, m, d - ago) : new Date(y, m, d, hr - ago);
}

function formatChartLabel(dt: Date, span: 'hour' | 'day'): string {
	const md = `${dt.getMonth() + 1}/${dt.getDate()}`;
	if (span === 'day') return md;
	return `${md} ${String(dt.getHours()).padStart(2, '0')}:00`;
}

function toSeriesPoints(values: readonly number[], span: 'hour' | 'day', now: Date) {
	const out: Array<{ label: string; value: number }> = [];
	for (let ago = values.length - 1; ago >= 0; ago -= 1) {
		out.push({
			label: formatChartLabel(getDateAgo(now, ago, span), span),
			value: values[ago] ?? 0,
		});
	}
	return out;
}

export function buildPerUserNotesSeries(
	raw: Misskey.entities.ChartsUserNotesResponse,
	span: 'hour' | 'day',
	now = new Date(),
): PakkiLineChartSeries[] {
	return [
		{
			key: 'withFile',
			label: pakkiI18n.ts.withFiles,
			color: '#e300db',
			area: true,
			points: toSeriesPoints(raw.diffs.withFile, span, now),
		},
		{
			key: 'renote',
			label: pakkiI18n.ts.renotes,
			color: '#00E396',
			area: true,
			points: toSeriesPoints(raw.diffs.renote, span, now),
		},
		{
			key: 'reply',
			label: pakkiI18n.ts._notification._types.reply,
			color: '#FEB019',
			area: true,
			points: toSeriesPoints(raw.diffs.reply, span, now),
		},
		{
			key: 'normal',
			label: pakkiI18n.ts.normal,
			color: '#008FFB',
			area: true,
			points: toSeriesPoints(raw.diffs.normal, span, now),
		},
	];
}
