/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../../core/settings-context.js';
import { PakkiCode, PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { pakkiApiWithDialog, pakkiConfirm, pakkiToast } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiCodeEditor, PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiTabs } from '../../../ui/PakkiTabs.js';
import { stringifyJson5WithFallback } from '../../tools/tools-helpers.js';
import { formatPakkiDurationCompact } from '../shared/admin-format.js';
import { PakkiTimelineList } from '../shared/PakkiTimelineList.js';
import styles from './pakki-admin-overview.module.scss';
import type { PakkiTimelineEvent } from '../shared/PakkiTimelineList.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';

export type PakkiAdminQueueJob = Omit<Misskey.entities.QueueJob, 'data' | 'opts' | 'progress' | 'returnValue' | 'failedReason'> & {
	data?: unknown;
	opts?: {
		repeat?: unknown;
		attempts?: number;
		[key: string]: unknown;
	};
	progress?: number | Record<string, unknown> | null;
	returnValue?: unknown;
	failedReason?: string | null;
};

type JobDetailTab = 'info' | 'timeline' | 'data' | 'dataEdit' | 'result' | 'error' | 'logs';

type JobTimelineEntry = {
	id: string;
	timestamp: number;
	kind: 'created' | 'processed' | 'finished' | 'attempt';
	attempt?: number;
};

export type PakkiAdminJobQueueJobProps = {
	job: PakkiAdminQueueJob;
	queueType: typeof Misskey.queueTypes[number];
	onNeedRefresh: () => void;
};

function formatDeltaText(deltaMs: number): string {
	if (deltaMs === 0) return '0';
	return formatPakkiDurationCompact(deltaMs);
}

export function PakkiAdminJobQueueJob({
	job,
	queueType,
	onNeedRefresh,
}: PakkiAdminJobQueueJobProps) {
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const [tab, setTab] = useState<JobDetailTab>('info');
	const [editData, setEditData] = useState(() => stringifyJson5WithFallback(settingsBridge, job.data, '\t'));
	const [logs, setLogs] = useState<string[]>([]);
	const canEdit = true;

	useEffect(() => {
		setEditData(stringifyJson5WithFallback(settingsBridge, job.data, '\t'));
	}, [job.data, job.id, settingsBridge]);

	const tabs = useMemo<readonly PakkiTab<JobDetailTab>[]>(() => [
		{ key: 'info', title: pakkiI18n.ts.info, icon: 'ti ti-info-circle' },
		{ key: 'timeline', title: pakkiI18n.ts.timeline, icon: 'ti ti-timeline-event' },
		{ key: 'data', title: pakkiI18n.ts._pakki.adminData, icon: 'ti ti-package' },
		...(canEdit ? [{ key: 'dataEdit' as const, title: `${pakkiI18n.ts.edit}`, icon: 'ti ti-package' }] : []),
		...(job.returnValue != null ? [{ key: 'result' as const, title: pakkiI18n.ts._pakki.adminResult, icon: 'ti ti-check' }] : []),
		...(Array.isArray(job.stacktrace) && job.stacktrace.length > 0
			? [{ key: 'error' as const, title: pakkiI18n.ts.error, icon: 'ti ti-alert-triangle' }]
			: []),
		{ key: 'logs', title: pakkiI18n.ts.logs, icon: 'ti ti-logs' },
	], [canEdit, job.returnValue, job.stacktrace]);

	const timelineEvents = useMemo<PakkiTimelineEvent[]>(() => {
		const raw: JobTimelineEntry[] = [{
			id: 'created',
			timestamp: job.timestamp,
			kind: 'created',
		}];

		if (job.attempts > 1) {
			for (let i = 1; i < job.attempts; i += 1) {
				raw.push({
					id: `attempt-${i}`,
					timestamp: job.timestamp + i,
					kind: 'attempt',
					attempt: i,
				});
			}
		}
		if (job.processedOn != null) {
			raw.push({
				id: 'processed',
				timestamp: job.processedOn,
				kind: 'processed',
			});
		}
		if (job.finishedOn != null) {
			raw.push({
				id: 'finished',
				timestamp: job.finishedOn,
				kind: 'finished',
			});
		}

		const sorted = [...raw].sort((a, b) => b.timestamp - a.timestamp);
		return sorted.map((entry, idx) => {
			const next = sorted[idx + 1];
			const delta = next ? entry.timestamp - next.timestamp : 0;

			let leftNode;
			if (entry.kind === 'finished') {
				leftNode = h('div', null,
					h('b', null, pakkiI18n.ts.done),
					' ',
					job.isFailed
						? h('i', { className: 'ti ti-circle-x', style: { color: 'var(--MI_THEME-error)' }, 'aria-hidden': true })
						: h('i', { className: 'ti ti-check', style: { color: 'var(--MI_THEME-success)' }, 'aria-hidden': true }),
				);
			} else if (entry.kind === 'processed') {
				leftNode = h('div', null,
					h('b', null, pakkiI18n.ts._pakki.adminProcessed),
					' ',
					h('i', { className: 'ti ti-player-play', 'aria-hidden': true }),
				);
			} else if (entry.kind === 'attempt') {
				leftNode = h('div', null,
					h('b', null, `${pakkiI18n.ts._pakki.adminAttempt} #${entry.attempt}`),
					' ',
					h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-warn)' }, 'aria-hidden': true }),
				);
			} else {
				leftNode = h('div', null,
					h('b', null, pakkiI18n.ts._pakki.adminCreated),
					' ',
					h('i', { className: 'ti ti-plus', 'aria-hidden': true }),
				);
			}

			const contentNode = entry.kind === 'attempt'
				? h('div', { className: styles.jobTimelineItem }, h('div', null, 'at ?'))
				: h('div', { className: styles.jobTimelineItem },
					h('div', null, 'at ', h(PakkiTime, { time: entry.timestamp, mode: 'detail' })),
					h('div', { className: styles.jobTimelineMeta }, `${entry.timestamp} (+${formatDeltaText(delta)})`),
				);

			return {
				id: entry.id,
				timestamp: entry.timestamp,
				left: leftNode,
				content: contentNode,
			};
		});
	}, [job.attempts, job.finishedOn, job.isFailed, job.processedOn, job.timestamp]);

	const copyRaw = useCallback(() => {
		copyPakkiClipboardText(JSON.stringify(job, null, '\t'));
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [job]);

	const promoteJob = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/queue/retry-job', { queue: queueType, jobId: job.id });
	}, [job.id, queueType]);

	const removeJob = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/queue/remove-job', { queue: queueType, jobId: job.id });
	}, [job.id, queueType]);

	const loadLogs = useCallback(async () => {
		const res = await pakkiApiWithDialog<string[]>('admin/queue/show-job-logs', {
			queue: queueType,
			jobId: job.id,
		});
		setLogs(Array.isArray(res) ? res : []);
	}, [job.id, queueType]);

	const handleTabChange = useCallback((next: string) => {
		setTab(next as JobDetailTab);
	}, []);

	const progressPct = typeof job.progress === 'number' && job.progress > 0 ? Math.floor(job.progress) : null;
	const maxAttempts = typeof job.opts?.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : null;

	const statusIcon = job.isFailed && job.finishedOn != null
		? h('span', { className: styles.jobSuffixItem, style: { color: 'var(--MI_THEME-error)' } },
			h('i', { className: 'ti ti-circle-x', 'aria-hidden': true }),
		)
		: job.isFailed
			? h('span', { className: styles.jobSuffixItem, style: { color: 'var(--MI_THEME-warn)' } },
				h('i', { className: 'ti ti-alert-triangle', 'aria-hidden': true }),
			)
			: job.finishedOn != null
				? h('span', { className: styles.jobSuffixItem, style: { color: 'var(--MI_THEME-success)' } },
					h('i', { className: 'ti ti-check', 'aria-hidden': true }),
				)
				: job.delay != null && job.delay !== 0
					? h('span', { className: styles.jobSuffixItem },
						h('i', { className: 'ti ti-clock', 'aria-hidden': true }),
					)
					: job.processedOn != null
						? h('span', { className: styles.jobSuffixItem, style: { color: 'var(--MI_THEME-success)' } },
							h('i', { className: 'ti ti-player-play', 'aria-hidden': true }),
						)
						: null;

	return h('div', { className: styles.jobItemWrap, 'data-pakki-queue-job': job.id },
		h(PakkiFolder, {
			label: h('span', null,
				job.opts?.repeat != null
					? h('span', { className: styles.jobLabelRepeat }, '<repeat>')
					: h('span', { className: styles.jobLabelId }, `#${job.id}`),
				h('span', null, job.name),
			),
			suffix: h('span', null,
				h(PakkiTime, { time: job.finishedOn ?? job.processedOn ?? job.timestamp, mode: 'relative' }),
				progressPct != null && h('span', { className: styles.jobSuffixItem }, `${progressPct}%`),
				maxAttempts != null && job.attempts > 1 && h('span', { className: styles.jobSuffixAttempts }, `${job.attempts}/${maxAttempts}`),
				statusIcon,
			),
			header: h(PakkiTabs<JobDetailTab>, {
				tabs,
				tab,
				onTabChange: handleTabChange,
			}),
			footer: h('div', { className: '_buttons' },
				h(PakkiButton, { rounded: true, onClick: copyRaw },
					h('i', { className: 'ti ti-copy', 'aria-hidden': true }),
					' Copy raw',
				),
				h(PakkiButton, { rounded: true, onClick: onNeedRefresh },
					h('i', { className: 'ti ti-reload', 'aria-hidden': true }),
					' Refresh view',
				),
				h(PakkiButton, {
					rounded: true,
					onClick: () => {
						void promoteJob();
					},
				},
				h('i', { className: 'ti ti-player-track-next', 'aria-hidden': true }),
				' Promote',
				),
				h(PakkiButton, {
					danger: true,
					rounded: true,
					style: { marginLeft: 'auto' },
					onClick: () => {
						void removeJob();
					},
				},
				h('i', { className: 'ti ti-trash', 'aria-hidden': true }),
				' Remove',
				),
			),
		},
		tab === 'info' && h('div', { className: '_gaps_s' },
			h('div', { className: styles.jobInfoGrid },
				h(PakkiKeyValue, { keyLabel: 'ID', value: job.id }),
				h(PakkiKeyValue, { keyLabel: pakkiI18n.ts.createdAt, value: h(PakkiTime, { time: job.timestamp, mode: 'detail' }) }),
				job.processedOn != null && h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._pakki.adminProcessedAt,
					value: h(PakkiTime, { time: job.processedOn, mode: 'detail' }),
				}),
				job.finishedOn != null && h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._pakki.adminFinishedAt,
					value: h(PakkiTime, { time: job.finishedOn, mode: 'detail' }),
				}),
				job.processedOn != null && job.finishedOn != null && h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._pakki.adminSpent,
					value: h('span', { className: styles.tabularValue }, `${job.finishedOn - job.processedOn}ms`),
				}),
				job.failedReason != null && job.failedReason !== '' && h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._pakki.adminFailedReason,
					value: h('span', null,
						h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-error)' }, 'aria-hidden': true }),
						' ',
						job.failedReason,
					),
				}),
				maxAttempts != null && h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._pakki.adminAttempts,
					value: h('span', { className: styles.tabularValue }, `${job.attempts} of ${maxAttempts}`),
				}),
				progressPct != null && h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._pakki.adminProgress,
					value: h('span', { className: styles.tabularValue }, `${progressPct}%`),
				}),
			),
			h(PakkiFolder, { withSpacer: false, label: pakkiI18n.ts.options },
				h(PakkiCode, {
					code: stringifyJson5WithFallback(settingsBridge, job.opts ?? {}, '\t'),
					lang: 'js',
				}),
			),
		),
		tab === 'timeline' && h(PakkiTimelineList, {
			events: timelineEvents,
			groupBy: 'h',
			className: styles.jobTimeline,
		}),
		tab === 'data' && h(PakkiCode, {
			code: stringifyJson5WithFallback(settingsBridge, job.data, '\t'),
			lang: 'js',
		}),
		tab === 'dataEdit' && h('div', { className: '_gaps_s' },
			h(PakkiCodeEditor, {
				value: editData,
				onChange: setEditData,
				lang: 'json5',
			}),
			h(PakkiButton, null,
				h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }),
				' Update',
			),
		),
		tab === 'result' && h(PakkiCode, {
			code: stringifyJson5WithFallback(settingsBridge, job.returnValue, '\t'),
			lang: 'json5',
		}),
		tab === 'error' && h('div', { className: '_gaps_s' },
			job.stacktrace.map((log, idx) => h(PakkiCode, {
				key: `${idx}:${log.slice(0, 24)}`,
				code: log,
				lang: 'stacktrace',
			})),
		),
		tab === 'logs' && h('div', null,
			h(PakkiButton, {
				primary: true,
				rounded: true,
				onClick: () => {
					void loadLogs();
				},
			}, h('i', { className: 'ti ti-refresh', 'aria-hidden': true }), ' Load logs'),
			logs.length > 0 && h('div', { className: styles.jobLogsList },
				logs.map((log, idx) => h('div', { key: `${idx}:${log.slice(0, 24)}` }, log)),
			),
		),
		),
	);
}
