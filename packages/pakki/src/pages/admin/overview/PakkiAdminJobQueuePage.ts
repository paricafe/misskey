/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { formatPakkiBytes } from '../../../note/note-context.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiTabs } from '../../../ui/PakkiTabs.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { formatPakkiKmg } from '../shared/admin-format.js';
import { PakkiTimelineList } from '../shared/PakkiTimelineList.js';
import { PakkiAdminJobQueueJob } from './PakkiAdminJobQueueJob.js';
import { PakkiQueueMetricsChart } from './overview-shared.js';
import styles from './pakki-admin-overview.module.scss';
import type { PakkiAdminQueueJob } from './PakkiAdminJobQueueJob.js';
import type { PakkiTimelineEvent } from '../shared/PakkiTimelineList.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';

export type QueueType = typeof Misskey.queueTypes[number];
export type JobQueueTabKey = QueueType | '-';
type JobStateTabKey = Misskey.entities.AdminQueueJobsRequest['state'][number] | 'all' | 'latest';

export type PakkiAdminJobQueuePageProps = {
	initialTab?: JobQueueTabKey;
};

const POLL_INTERVAL_MS = 10_000;

function getJobStateTabs(): readonly PakkiTab<JobStateTabKey>[] {
	return [
		{ key: 'all', title: pakkiI18n.ts.all, icon: 'ti ti-code-asterisk' },
		{ key: 'latest', title: pakkiI18n.ts._pakki.adminLatest, icon: 'ti ti-logs' },
		{ key: 'completed', title: pakkiI18n.ts.done, icon: 'ti ti-check' },
		{ key: 'failed', title: pakkiI18n.ts._pakki.adminFailed, icon: 'ti ti-circle-x' },
		{ key: 'active', title: pakkiI18n.ts.active, icon: 'ti ti-player-play' },
		{ key: 'delayed', title: pakkiI18n.ts.delayed, icon: 'ti ti-clock' },
		{ key: 'wait', title: pakkiI18n.ts._pakki.adminWaiting, icon: 'ti ti-hourglass-high' },
	];
}

export function PakkiAdminJobQueuePage({
	initialTab = '-',
}: PakkiAdminJobQueuePageProps) {
	const [tab, setTab] = useState<JobQueueTabKey>(initialTab);
	const [jobState, setJobState] = useState<JobStateTabKey>('all');
	const [jobs, setJobs] = useState<PakkiAdminQueueJob[]>([]);
	const [jobsFetching, setJobsFetching] = useState(true);
	const [queueInfos, setQueueInfos] = useState<Misskey.entities.AdminQueueQueuesResponse>([]);
	const [queueInfo, setQueueInfo] = useState<Misskey.entities.AdminQueueQueueStatsResponse | null>(null);
	const [searchDraft, setSearchDraft] = useState('');
	const [committedSearch, setCommittedSearch] = useState('');
	const jobsRequestSeqRef = useRef(0);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.jobQueue,
		icon: 'ti ti-clock-play',
		needWideArea: true,
	}), []);

	usePakkiPageMetadata(metadata);

	const headerTabs = useMemo<readonly PakkiTab<JobQueueTabKey>[]>(() => [
		{
			key: '-',
			title: pakkiI18n.ts.jobQueue,
			icon: 'ti ti-list-check',
		},
		...Misskey.queueTypes.map((q) => ({
			key: q,
			title: q,
		})),
	], []);

	const fetchQueues = useCallback(async () => {
		if (tab !== '-') return;
		try {
			const res = await pakkiApi<Misskey.entities.AdminQueueQueuesResponse>('admin/queue/queues');
			setQueueInfos(Array.isArray(res) ? res : []);
		} catch {
		}
	}, [tab]);

	const fetchCurrentQueue = useCallback(async () => {
		if (tab === '-') return;
		try {
			const res = await pakkiApi<Misskey.entities.AdminQueueQueueStatsResponse>('admin/queue/queue-stats', { queue: tab });
			if (res) setQueueInfo(res);
		} catch {
		}
	}, [tab]);

	const fetchJobs = useCallback(async (searchOverride?: string) => {
		if (tab === '-') return;
		const reqSeq = ++jobsRequestSeqRef.current;
		setJobsFetching(true);
		const state = jobState;
		const queryText = searchOverride !== undefined ? searchOverride : committedSearch;
		try {
			const res = await pakkiApi<PakkiAdminQueueJob[]>('admin/queue/jobs', {
				queue: tab,
				state: state === 'all'
					? ['completed', 'failed', 'active', 'delayed', 'wait']
					: state === 'latest'
						? ['completed', 'failed']
						: [state],
				search: queryText.trim() === '' ? undefined : queryText,
			});
			if (reqSeq !== jobsRequestSeqRef.current) return;
			const list = Array.isArray(res) ? [...res] : [];
			if (state === 'all' || state === 'delayed') {
				list.sort((a, b) => ((a.processedOn ?? a.timestamp) > (b.processedOn ?? b.timestamp) ? -1 : 1));
			} else if (state === 'latest') {
				list.sort((a, b) => ((a.processedOn ?? 0) > (b.processedOn ?? 0) ? -1 : 1));
			}
			setJobs(list);
		} catch {
			if (reqSeq !== jobsRequestSeqRef.current) return;
			setJobs([]);
		} finally {
			if (reqSeq === jobsRequestSeqRef.current) {
				setJobsFetching(false);
			}
		}
	}, [committedSearch, jobState, tab]);

	useEffect(() => {
		setQueueInfo(null);
		if (tab === '-') {
			void fetchQueues();
		} else {
			void fetchCurrentQueue();
		}
	}, [fetchCurrentQueue, fetchQueues, tab]);

	useEffect(() => {
		if (tab === '-') return;
		void fetchJobs();
	}, [fetchJobs, tab]);

	useEffect(() => {
		const timer = window.setInterval(() => {
			if (tab === '-') {
				void fetchQueues();
			} else {
				void fetchCurrentQueue();
			}
		}, POLL_INTERVAL_MS);

		return () => window.clearInterval(timer);
	}, [fetchCurrentQueue, fetchQueues, tab]);

	const handleTabChange = useCallback((next: string) => {
		setTab(next as JobQueueTabKey);
	}, []);

	const handleJobStateChange = useCallback((next: string) => {
		setJobState(next as JobStateTabKey);
	}, []);

	const clearQueue = useCallback(async () => {
		if (tab === '-') return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/queue/clear', { queue: tab, state: '*' });
		await Promise.allSettled([fetchCurrentQueue(), fetchJobs()]);
	}, [fetchCurrentQueue, fetchJobs, tab]);

	const promoteAllJobs = useCallback(async () => {
		if (tab === '-') return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/queue/promote-jobs', { queue: tab });
		await Promise.allSettled([fetchCurrentQueue(), fetchJobs()]);
	}, [fetchCurrentQueue, fetchJobs, tab]);

	const pauseQueue = useCallback(async () => {
		if (tab === '-') return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/queue/pause', { queue: tab });
		await Promise.allSettled([fetchCurrentQueue(), fetchJobs()]);
	}, [fetchCurrentQueue, fetchJobs, tab]);

	const resumeQueue = useCallback(async () => {
		if (tab === '-') return;
		await pakkiApiWithDialog('admin/queue/resume', { queue: tab });
		await Promise.allSettled([fetchCurrentQueue(), fetchJobs()]);
	}, [fetchCurrentQueue, fetchJobs, tab]);

	const removeJobs = useCallback(async () => {
		if (tab === '-' || jobState === 'latest') return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/queue/clear', {
			queue: tab,
			state: jobState === 'all' ? '*' : jobState,
		});
		await Promise.allSettled([fetchCurrentQueue(), fetchJobs()]);
	}, [fetchCurrentQueue, fetchJobs, jobState, tab]);

	const refreshJob = useCallback(async (jobId: string) => {
		if (tab === '-') return;
		const newJob = await pakkiApi<PakkiAdminQueueJob>('admin/queue/show-job', {
			queue: tab,
			jobId,
		});
		setJobs((prev) => prev.map((item) => (item.id === jobId ? newJob : item)));
	}, [tab]);

	const jobTimelineEvents = useMemo<PakkiTimelineEvent[]>(() => {
		if (tab === '-') return [];
		return jobs.map((job) => ({
			id: job.id,
			timestamp: job.finishedOn ?? job.processedOn ?? job.timestamp,
			content: h(PakkiAdminJobQueueJob, {
				job,
				queueType: tab,
				onNeedRefresh: () => {
					void refreshJob(job.id);
				},
			}),
		}));
	}, [jobs, refreshJob, tab]);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: [],
		onTabChange: handleTabChange,
	},
	h('div', { className: '_spacer', 'data-pakki-admin-job-queue': tab },
		tab === '-'
			? h('div', { className: '_gaps' },
				h('div', { className: styles.queuesGrid },
					queueInfos.map((q) => h('button', {
						key: q.name,
						type: 'button',
						className: styles.queueCard,
						'data-pakki-queue-card': q.name,
						onClick: () => setTab(q.name),
					},
					h('div', { className: styles.queueCardHeader },
						h('i', { className: 'ti ti-http-que', 'aria-hidden': true }),
						h('span', null, q.name),
						!q.isPaused && h('i', {
							className: cx('ti ti-player-play', styles.queueCardActiveIcon),
							'aria-hidden': true,
						}),
					),
					h('div', { className: styles.queueCountsGrid },
						h(PakkiKeyValue, {
							keyLabel: pakkiI18n.ts.active,
							value: h('span', { className: styles.tabularValue }, formatPakkiKmg(q.counts?.active ?? 0, 2)),
						}),
						h(PakkiKeyValue, {
							keyLabel: pakkiI18n.ts.delayed,
							value: h('span', { className: styles.tabularValue }, formatPakkiKmg(q.counts?.delayed ?? 0, 2)),
						}),
						h(PakkiKeyValue, {
							keyLabel: pakkiI18n.ts._pakki.adminWaiting,
							value: h('span', { className: styles.tabularValue }, formatPakkiKmg(q.counts?.waiting ?? 0, 2)),
						}),
					),
					h(PakkiQueueMetricsChart, {
						completed: q.metrics?.completed?.data ?? [],
						failed: q.metrics?.failed?.data ?? [],
					}),
					)),
				),
			)
			: queueInfo != null
				? h('div', { className: '_gaps' },
					h(PakkiFolder, {
						defaultOpen: true,
						icon: h('i', { className: 'ti ti-http-que', 'aria-hidden': true }),
						label: `${pakkiI18n.ts.overview}: ${tab}`,
						suffix: `#${queueInfo.db.processId}:${queueInfo.db.port} / ${queueInfo.db.runId}`,
						caption: queueInfo.qualifiedName,
						footer: h('div', { className: '_buttons' },
							h(PakkiButton, {
								rounded: true,
								onClick: () => {
									void promoteAllJobs();
								},
							}, h('i', { className: 'ti ti-player-track-next', 'aria-hidden': true }), ' Promote all jobs'),
							queueInfo.isPaused
								? h(PakkiButton, {
									rounded: true,
									onClick: () => {
										void resumeQueue();
									},
								}, h('i', { className: 'ti ti-player-play', 'aria-hidden': true }), ' Resume queue')
								: h(PakkiButton, {
									rounded: true,
									danger: true,
									onClick: () => {
										void pauseQueue();
									},
								}, h('i', { className: 'ti ti-player-pause', 'aria-hidden': true }), ' Pause queue'),
							h(PakkiButton, {
								rounded: true,
								danger: true,
								onClick: () => {
									void clearQueue();
								},
							}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' Empty queue'),
						),
					},
					h('div', { className: '_gaps' },
						h(PakkiQueueMetricsChart, {
							completed: queueInfo.metrics?.completed?.data ?? [],
							failed: queueInfo.metrics?.failed?.data ?? [],
							height: 150,
						}),
						h('div', { className: styles.jobInfoGrid },
							h(PakkiKeyValue, {
								keyLabel: pakkiI18n.ts.active,
								value: h('span', { className: styles.tabularValue }, formatPakkiKmg(queueInfo.counts?.active ?? 0, 2)),
							}),
							h(PakkiKeyValue, {
								keyLabel: pakkiI18n.ts.delayed,
								value: h('span', { className: styles.tabularValue }, formatPakkiKmg(queueInfo.counts?.delayed ?? 0, 2)),
							}),
							h(PakkiKeyValue, {
								keyLabel: pakkiI18n.ts._pakki.adminWaiting,
								value: h('span', { className: styles.tabularValue }, formatPakkiKmg(queueInfo.counts?.waiting ?? 0, 2)),
							}),
						),
						h('div', { className: styles.sectionDivider, role: 'separator' }),
						h('div', { className: styles.jobInfoGrid },
							h(PakkiKeyValue, { keyLabel: pakkiI18n.ts._pakki.adminClientsConnected, value: queueInfo.db?.clients?.connected ?? 0 }),
							h(PakkiKeyValue, { keyLabel: pakkiI18n.ts._pakki.adminClientsBlocked, value: queueInfo.db?.clients?.blocked ?? 0 }),
							h(PakkiKeyValue, { keyLabel: pakkiI18n.ts._pakki.adminMemoryPeak, value: formatPakkiBytes(queueInfo.db?.memory?.peak ?? 0, 1) }),
							h(PakkiKeyValue, { keyLabel: pakkiI18n.ts._pakki.adminMemoryTotal, value: formatPakkiBytes(queueInfo.db?.memory?.total ?? 0, 1) }),
							h(PakkiKeyValue, { keyLabel: pakkiI18n.ts._pakki.adminMemoryUsed, value: formatPakkiBytes(queueInfo.db?.memory?.used ?? 0, 1) }),
							h(PakkiKeyValue, { keyLabel: pakkiI18n.ts._pakki.adminUptime, value: queueInfo.db?.uptime ?? '-' }),
						),
					),
					),
					h(PakkiFolder, {
						defaultOpen: true,
						withSpacer: false,
						icon: h('i', { className: 'ti ti-list-check', 'aria-hidden': true }),
						label: `${pakkiI18n.ts._pakki.adminJobs}: ${tab}`,
						suffix: `<A:${formatPakkiKmg(queueInfo.counts?.active ?? 0, 2)}> <D:${formatPakkiKmg(queueInfo.counts?.delayed ?? 0, 2)}> <W:${formatPakkiKmg(queueInfo.counts?.waiting ?? 0, 2)}>`,
						header: h(PakkiTabs<JobStateTabKey>, {
							tabs: getJobStateTabs(),
							tab: jobState,
							onTabChange: handleJobStateChange,
						}),
						footer: h('div', { className: '_buttons' },
							h(PakkiButton, {
								rounded: true,
								onClick: () => {
									void fetchJobs();
								},
							}, h('i', { className: 'ti ti-reload', 'aria-hidden': true }), ' Refresh view'),
							h(PakkiButton, {
								rounded: true,
								danger: true,
								style: { marginLeft: 'auto' },
								onClick: () => {
									void removeJobs();
								},
							}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' Remove jobs'),
						),
					},
					h('div', { className: '_spacer' },
						h('div', { className: styles.jobSearchWrap },
							h(PakkiInput, {
								type: 'search',
								value: searchDraft,
								debounce: 1000,
								placeholder: pakkiI18n.ts.search,
								ariaLabel: pakkiI18n.ts.search,
								prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
								onInputEvent: (ev) => setSearchDraft(ev.target.value),
								onChange: (next) => {
									const str = String(next);
									setSearchDraft(str);
									setCommittedSearch(str);
								},
								onEnter: () => {
									setCommittedSearch(searchDraft);
								},
							}),
						),
						jobsFetching
							? h(PakkiLoading)
							: h(PakkiTimelineList, {
								events: jobTimelineEvents,
								groupBy: 'h',
								className: cx('_monospace', styles.queueJobsTimeline),
							}),
					),
					),
				)
				: h(PakkiLoading),
	),
	);
}
