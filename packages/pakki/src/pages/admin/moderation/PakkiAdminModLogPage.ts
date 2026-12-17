/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import * as Misskey from 'misskey-js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../../core/settings-context.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { Fragment, cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiPullToRefresh } from '../../../ui/PakkiPullToRefresh.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiPaginationControl } from '../../shared/PakkiPaginationControl.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { stringifyJson5WithFallback } from '../../tools/tools-helpers.js';
import { PakkiTimelineList } from '../shared/PakkiTimelineList.js';
import { handleSpaLinkClick, useAdminNavigate } from './moderation-helpers.js';
import { getModLogDescriptor } from './modlog-registry.js';
import styles from './pakki-admin-moderation.module.scss';
import type { ModLogColor, ModLogDescriptor, ModerationLogType } from './modlog-registry.js';
import type { PakkiTimelineEvent } from '../shared/PakkiTimelineList.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { MouseEvent as ReactMouseEvent } from 'react';

function getColorClass(color: ModLogColor): string | undefined {
	switch (color) {
		case 'green':
			return styles.modlogGreen;
		case 'yellow':
			return styles.modlogYellow;
		case 'red':
			return styles.modlogRed;
		default:
			return undefined;
	}
}

function PakkiModLogItem({
	log,
	onNavigate,
}: {
	log: Misskey.entities.ModerationLog;
	onNavigate: (path: string) => void;
}) {
	const settings = useOptionalPakkiSettingsBridge();
	const desc = getModLogDescriptor(log.type) as ModLogDescriptor<ModerationLogType> | undefined;
	const typeLabel = pakkiI18n.ts._moderationLogTypes[log.type] ?? log.type;
	const moderatorPath = `/admin/user/${log.userId}`;
	const colorClass = desc ? getColorClass(desc.color) : undefined;
	const suffix = desc?.renderSuffix?.(log as never);
	const details = desc?.renderDetails?.(log as never, { settings, navigate: onNavigate });

	return h(PakkiFolder, {
		icon: desc?.icon ? h('i', { className: desc.icon, 'aria-hidden': true }) : undefined,
		label: h(Fragment, null,
			h('b', { className: colorClass }, typeLabel),
			suffix,
		),
		suffix: h(PakkiTime, { time: log.createdAt }),
	},
	h('div', { 'data-pakki-modlog-item': log.id },
		h('div', { className: styles.modlogMetaRow },
			h('div', { className: styles.modlogMetaCell },
				`${pakkiI18n.ts.moderator}: `,
				h('a', {
					href: moderatorPath,
					className: '_link',
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleSpaLinkClick(ev, moderatorPath, onNavigate),
				}, `@${log.user?.username ?? log.userId}`),
			),
			h('div', { className: styles.modlogMetaCell },
				`${pakkiI18n.ts.dateAndTime}: `,
				h(PakkiTime, { time: log.createdAt, mode: 'detail' }),
			),
		),
		details,
		h('details', { className: styles.modlogRawDetails },
			h('summary', null, 'raw'),
			h('pre', { className: styles.modlogRawPre }, stringifyJson5WithFallback(settings, log, '\t')),
		),
	),
	);
}

export type PakkiAdminModLogPageProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiAdminModLogPage({ onNavigate }: PakkiAdminModLogPageProps) {
	const navigate = useAdminNavigate(onNavigate);
	const snapshot = useOptionalPakkiSnapshot();
	const pullToRefreshEnabled = snapshot?.enablePullToRefresh ?? true;

	const [type, setType] = useState<ModerationLogType | null>(null);
	const [moderatorId, setModeratorId] = useState('');

	const paginator = usePakkiPaginator<Misskey.entities.ModerationLog>({
		endpoint: 'admin/show-moderation-logs',
		initialLimit: 20,
		subsequentLimit: 20,
		canFetchDetection: 'limit',
		reloadKey: `${type ?? ''}:${moderatorId}`,
		params: () => ({
			type,
			userId: moderatorId === '' ? null : moderatorId,
		}),
	});

	const timelineEvents = useMemo<PakkiTimelineEvent[]>(() => (
		paginator.items.map((log) => ({
			id: log.id,
			timestamp: new Date(log.createdAt).getTime(),
			left: h(PakkiAvatar, {
				user: log.user,
				style: { width: '26px', height: '26px' },
			}),
			content: h('div', { style: { margin: '4px 0' } },
				h(PakkiModLogItem, { log, onNavigate: navigate }),
			),
		}))
	), [navigate, paginator.items]);

	const typeItems = useMemo<readonly PakkiSelectItem<ModerationLogType | null>[]>(() => [
		{ label: pakkiI18n.ts.all, value: null },
		...Misskey.moderationLogTypes.map((t) => ({
			label: pakkiI18n.ts._moderationLogTypes[t] ?? t,
			value: t,
		})),
	], []);

	const canFetchMore = paginator.order === 'oldest' ? paginator.canFetchNewer : paginator.canFetchOlder;

	const handleFetchMore = useCallback(() => {
		if (paginator.order === 'oldest') {
			void paginator.fetchNewer();
		} else {
			void paginator.fetchOlder();
		}
	}, [paginator]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.moderationLogs,
		icon: 'ti ti-list-search',
	}), []);
	usePakkiPageMetadata(metadata);

	const bodyContent = paginator.fetching
		? h(PakkiLoading)
		: paginator.error
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void paginator.init();
					},
				}, pakkiI18n.ts.retry),
			)
			: paginator.items.length === 0
				? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing })
				: h(PakkiTimelineList, {
					events: timelineEvents,
					groupBy: 'd',
				});

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-modlog-page': 'true',
	},
	h('div', { className: cx('_gaps', styles.pageRoot) },
		h(PakkiPaginationControl, {
			paginator,
			canFilter: true,
		},
		h('div', { className: styles.filterBar },
			h(PakkiSelect<ModerationLogType | null>, {
				className: styles.filterField,
				label: pakkiI18n.ts.type,
				items: typeItems,
				value: type,
				onChange: setType,
			}),
			h(PakkiInput, {
				className: styles.filterField,
				label: `${pakkiI18n.ts.moderator}(ID)`,
				value: moderatorId,
				onChange: (v) => setModeratorId(String(v ?? '')),
			}),
		),
		),
		pullToRefreshEnabled
			? h(PakkiPullToRefresh, { refresher: () => paginator.reload() }, bodyContent)
			: h('div', null, bodyContent),
		!paginator.fetching && !paginator.error && canFetchMore && h('div', { className: styles.loadMoreWrap },
			paginator.moreFetching
				? h(PakkiLoading)
				: h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: handleFetchMore,
				}, pakkiI18n.ts.loadMore),
		),
	),
	),
	);
}
