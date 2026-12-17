/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { h } from '../../../shell/h.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiFoldableSection } from '../shared/PakkiFoldableSection.js';
import { PakkiQueueStatsStreamMonitor } from './overview-shared.js';
import {
	OverviewActiveUsers,
	OverviewHeatmap,
	OverviewRetention,
	OverviewStats,
} from './OverviewStatsWidgets.js';
import {
	OverviewApRequests,
	OverviewFederation,
	OverviewInstances,
	OverviewModerators,
	OverviewUsers,
} from './OverviewNetworkWidgets.js';
import styles from './pakki-admin-overview.module.scss';

export function PakkiAdminOverviewPage() {
	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.dashboard,
		icon: 'ti ti-dashboard',
	}), []);

	usePakkiPageMetadata(metadata);

	return h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '1000px' },
		'data-pakki-admin-overview': 'true',
	},
	h('div', { className: styles.overviewRoot },
		h(PakkiFoldableSection, { title: pakkiI18n.ts.statistics }, h(OverviewStats)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts._charts.activeUsers }, h(OverviewActiveUsers)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts._pakki.adminHeatmap }, h(OverviewHeatmap)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts._pakki.retentionRate }, h(OverviewRetention)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts.moderator }, h(OverviewModerators)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts.federation }, h(OverviewFederation)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts.instances }, h(OverviewInstances)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts._pakki.adminApRequests }, h(OverviewApRequests)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts.recentlyRegisteredUsers }, h(OverviewUsers)),
		h(PakkiFoldableSection, { title: pakkiI18n.ts._pakki.adminDeliverQueue },
			h(PakkiQueueStatsStreamMonitor, { domain: 'deliver', historyLength: 100 }),
		),
		h(PakkiFoldableSection, { title: pakkiI18n.ts._pakki.adminInboxQueue },
			h(PakkiQueueStatsStreamMonitor, { domain: 'inbox', historyLength: 100 }),
		),
	),
	);
}
