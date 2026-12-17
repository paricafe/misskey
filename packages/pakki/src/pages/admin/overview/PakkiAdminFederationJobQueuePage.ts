/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { formatPakkiNumber } from '../../../note/pakki-note-actions.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import {
	PakkiQueueStatsStreamMonitor,
	handleAdminNavigationClick,
} from './overview-shared.js';
import styles from './pakki-admin-overview.module.scss';
import type { ApQueueDomain } from './overview-shared.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiAdminFederationJobQueuePageProps = {
	initialTab?: ApQueueDomain;
};

const FED_QUEUE_HISTORY_LENGTH = 200;

function FederationQueueTabPanel({ domain }: { domain: ApQueueDomain }) {
	const bridge = useOptionalPakkiBridge();
	const [jobs, setJobs] = useState<Array<[string, number]>>([]);

	useEffect(() => {
		let cancelled = false;
		setJobs([]);

		void pakkiApi<Misskey.Endpoints[`admin/queue/${ApQueueDomain}-delayed`]['res']>(`admin/queue/${domain}-delayed`)
			.then((res) => {
				if (!cancelled) {
					setJobs(Array.isArray(res) ? res : []);
				}
			})
			.catch(() => {});

		return () => {
			cancelled = true;
		};
	}, [domain]);

	const totalDelayedJobs = useMemo(
		() => jobs.reduce((acc, item) => acc + item[1], 0),
		[jobs],
	);

	return h('div', { className: '_gaps', 'data-pakki-fed-queue-domain': domain },
		h(PakkiQueueStatsStreamMonitor, {
			domain,
			historyLength: FED_QUEUE_HISTORY_LENGTH,
			cardStatus: true,
		}),
		h(PakkiFolder, {
			defaultOpen: true,
			maxHeight: 250,
			icon: h('i', { className: 'ti ti-alert-triangle', 'aria-hidden': true }),
			label: pakkiI18n.ts._pakki.adminErrored,
			suffix: `(${formatPakkiNumber(totalDelayedJobs)} jobs)`,
		},
		jobs.length > 0
			? h('div', { className: styles.erroredInstancesList },
				jobs.map(([host, count]) => {
					const to = `/instance-info/${encodeURIComponent(host)}`;
					return h('div', { key: host, className: styles.erroredInstanceRow },
						h('a', {
							href: to,
							className: '_link',
							onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
								handleAdminNavigationClick(ev, to, bridge?.actions.navigate, 'peer');
							},
						}, host),
						h('span', { className: styles.erroredInstanceCount }, `(${formatPakkiNumber(count)} jobs)`),
					);
				}),
			)
			: h('span', { className: styles.mutedText }, pakkiI18n.ts.noJobs),
		),
	);
}

export function PakkiAdminFederationJobQueuePage({
	initialTab = 'deliver',
}: PakkiAdminFederationJobQueuePageProps) {
	const [tab, setTab] = useState<ApQueueDomain>(initialTab);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.federationJobs,
		icon: 'ti ti-clock-play',
	}), []);

	usePakkiPageMetadata(metadata);

	const tabs = useMemo<readonly PakkiTab<ApQueueDomain>[]>(() => [
		{ key: 'deliver', title: pakkiI18n.ts._pakki.adminDeliver },
		{ key: 'inbox', title: pakkiI18n.ts._pakki.adminInbox },
	], []);

	const handleTabChange = useCallback((next: string) => {
		if (next === 'deliver' || next === 'inbox') {
			setTab(next);
		}
	}, []);

	const promoteAllQueues = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.retryAllQueuesConfirmTitle,
			text: pakkiI18n.ts.retryAllQueuesConfirmText,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/queue/promote-jobs', { queue: tab });
	}, [tab]);

	const clear = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.clearQueueConfirmTitle,
			text: pakkiI18n.ts.clearQueueConfirmText,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/queue/clear', { queue: tab, state: '*' });
	}, [tab]);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs,
		tab,
		actions: [],
		onTabChange: handleTabChange,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-admin-federation-job-queue': tab,
	},
	h(FederationQueueTabPanel, { key: tab, domain: tab }),
	h('div', { className: '_buttons', style: { marginTop: '16px' } },
		h(PakkiButton, {
			onClick: () => {
				void promoteAllQueues();
			},
		}, h('i', { className: 'ti ti-reload', 'aria-hidden': true }), ' ', pakkiI18n.ts.retryAllQueuesNow),
		h(PakkiButton, {
			danger: true,
			onClick: () => {
				void clear();
			},
		}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.clearQueue),
	),
	),
	);
}
