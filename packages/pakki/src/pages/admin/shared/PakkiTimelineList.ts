/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment } from 'react';
import { cx, h } from '../../../shell/h.js';
import { formatPakkiDurationCompact } from './admin-format.js';
import styles from './pakki-admin-shared.module.scss';
import type { ReactNode } from 'react';

export type PakkiTimelineEvent = {
	id: string;
	timestamp: number;
	left?: ReactNode;
	content: ReactNode;
};

export type PakkiTimelineListProps = {
	events: readonly PakkiTimelineEvent[];
	groupBy?: 'h' | 'd' | 'none';
	showTimeDeltas?: boolean;
	className?: string;
};

function getGroupKey(timestamp: number, groupBy: 'h' | 'd' | 'none'): string {
	if (groupBy === 'none') return '';
	const dt = new Date(timestamp);
	if (Number.isNaN(dt.getTime())) return '';
	const ymd = `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')}`;
	if (groupBy === 'd') return ymd;
	return `${ymd} ${String(dt.getHours()).padStart(2, '0')}:00`;
}

export function PakkiTimelineList({
	events,
	groupBy = 'd',
	showTimeDeltas = false,
	className,
}: PakkiTimelineListProps) {
	let prevGroup = '';

	return h('div', { className: cx(styles.tlList, className), 'data-pakki-timeline-list': 'true' },
		events.map((ev, idx) => {
			const groupLabel = getGroupKey(ev.timestamp, groupBy);
			const showHeader = groupBy !== 'none' && groupLabel !== '' && groupLabel !== prevGroup;
			prevGroup = groupLabel;
			const nextEv = events[idx + 1];
			const delta = showTimeDeltas && nextEv ? nextEv.timestamp - ev.timestamp : null;

			return h(Fragment, { key: ev.id },
				showHeader && h('div', { className: styles.tlSeparator },
					h('i', { className: 'ti ti-clock', 'aria-hidden': true }),
					h('span', null, groupLabel),
				),
				h('div', { className: styles.tlRow },
					h('div', { className: styles.tlLeft }, ev.left),
					h('div', { className: styles.tlAxis },
						h('span', { className: styles.tlDot }),
						nextEv && h('span', { className: styles.tlLine }),
					),
					h('div', { className: styles.tlRight },
						ev.content,
						delta != null && delta >= 0 && h('div', {
							className: styles.numberDiffNeutral,
							style: { fontSize: '0.78rem', marginTop: '2px' },
						}, `+${formatPakkiDurationCompact(delta)}`),
					),
				),
			);
		}),
	);
}
