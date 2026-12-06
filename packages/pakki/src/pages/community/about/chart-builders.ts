/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { PakkiHeatmapCell, PakkiLineChartSeries } from '../../shared/PakkiCharts.js';

export type PakkiAboutChartSrc =
	| 'federation'
	| 'ap-request'
	| 'users'
	| 'users-total'
	| 'active-users'
	| 'notes'
	| 'local-notes'
	| 'remote-notes'
	| 'notes-total'
	| 'drive'
	| 'drive-files';

export type PakkiInstanceChartSrc =
	| 'instance-requests'
	| 'instance-users'
	| 'instance-users-total'
	| 'instance-notes'
	| 'instance-notes-total'
	| 'instance-ff'
	| 'instance-ff-total'
	| 'instance-drive-usage'
	| 'instance-drive-usage-total'
	| 'instance-drive-files'
	| 'instance-drive-files-total';

export type PakkiHeatmapSrc =
	| 'active-users'
	| 'notes'
	| 'ap-requests-inbox-received'
	| 'ap-requests-deliver-succeeded'
	| 'ap-requests-deliver-failed';

const CHART_COLORS = {
	blue: '#008FFB',
	green: '#00E396',
	yellow: '#FEB019',
	red: '#FF4560',
	purple: '#e300db',
	orange: '#fe6919',
	lime: '#bde800',
	cyan: '#00e0e0',
	gray: '#888888',
} as const;

function sumArrays(...arrays: readonly (readonly number[])[]): number[] {
	const first = arrays[0];
	if (!first) return [];
	return first.map((_, idx) => arrays.reduce((acc, arr) => acc + (arr[idx] ?? 0), 0));
}

function negateArray(arr: readonly number[]): number[] {
	return arr.map((x) => -x);
}

function getDateAgo(now: Date, ago: number, span: 'hour' | 'day'): Date {
	const y = now.getFullYear();
	const m = now.getMonth();
	const d = now.getDate();
	const h = now.getHours();
	return span === 'day' ? new Date(y, m, d - ago) : new Date(y, m, d, h - ago);
}

function formatChartLabel(dt: Date, span: 'hour' | 'day'): string {
	const md = `${dt.getMonth() + 1}/${dt.getDate()}`;
	if (span === 'day') return md;
	return `${md} ${String(dt.getHours()).padStart(2, '0')}:00`;
}

function formatYYYYMMDD(dt: Date): string {
	const y = dt.getFullYear().toString().padStart(4, '0');
	const m = (dt.getMonth() + 1).toString().padStart(2, '0');
	const d = dt.getDate().toString().padStart(2, '0');
	return `${y}/${m}/${d}`;
}

function toSeriesPoints(values: readonly number[], span: 'hour' | 'day', now: Date) {
	const out: Array<{ label: string; value: number }> = [];
	for (let ago = values.length - 1; ago >= 0; ago--) {
		out.push({
			label: formatChartLabel(getDateAgo(now, ago, span), span),
			value: values[ago] ?? 0,
		});
	}
	return out;
}

function makeSeries(
	key: string,
	label: string,
	values: readonly number[],
	span: 'hour' | 'day',
	now: Date,
	opts: { color?: string; area?: boolean; dashed?: boolean } = {},
): PakkiLineChartSeries {
	return {
		key,
		label,
		color: opts.color,
		area: opts.area ?? true,
		dashed: opts.dashed,
		points: toSeriesPoints(values, span, now),
	};
}

export function buildFederationSeries(
	raw: Misskey.entities.ChartsFederationResponse,
	span: 'hour' | 'day',
	now = new Date(),
): PakkiLineChartSeries[] {
	return [
		makeSeries('received', 'Received', raw.inboxInstances, span, now, { color: CHART_COLORS.blue }),
		makeSeries('delivered', 'Delivered', raw.deliveredInstances, span, now, { color: CHART_COLORS.green }),
		makeSeries('stalled', 'Stalled', raw.stalled, span, now, { color: CHART_COLORS.red }),
		makeSeries('pubActive', 'Pub Active', raw.pubActive, span, now, { color: CHART_COLORS.purple, area: false }),
		makeSeries('subActive', 'Sub Active', raw.subActive, span, now, { color: CHART_COLORS.orange, area: false }),
		makeSeries('pubsub', 'Pub & Sub', raw.pubsub, span, now, { color: CHART_COLORS.cyan, area: false, dashed: true }),
		makeSeries('pub', 'Pub', raw.pub, span, now, { color: CHART_COLORS.purple, area: false, dashed: true }),
		makeSeries('sub', 'Sub', raw.sub, span, now, { color: CHART_COLORS.orange, area: false, dashed: true }),
	];
}

export function buildApRequestSeries(
	raw: Misskey.entities.ChartsApRequestResponse,
	span: 'hour' | 'day',
	now = new Date(),
): PakkiLineChartSeries[] {
	return [
		makeSeries('in', 'In', raw.inboxReceived, span, now, { color: CHART_COLORS.blue }),
		makeSeries('outSucc', 'Out (succ)', raw.deliverSucceeded, span, now, { color: CHART_COLORS.green }),
		makeSeries('outFail', 'Out (fail)', raw.deliverFailed, span, now, { color: CHART_COLORS.yellow }),
	];
}

export function buildUsersSeries(
	raw: Misskey.entities.ChartsUsersResponse,
	total: boolean,
	span: 'hour' | 'day',
	now = new Date(),
): PakkiLineChartSeries[] {
	const combined = total
		? sumArrays(raw.local.total, raw.remote.total)
		: sumArrays(raw.local.inc, negateArray(raw.local.dec), raw.remote.inc, negateArray(raw.remote.dec));
	const local = total ? raw.local.total : sumArrays(raw.local.inc, negateArray(raw.local.dec));
	const remote = total ? raw.remote.total : sumArrays(raw.remote.inc, negateArray(raw.remote.dec));
	return [
		makeSeries('combined', 'Combined', combined, span, now, { area: false, color: CHART_COLORS.gray }),
		makeSeries('local', 'Local', local, span, now, { color: CHART_COLORS.blue }),
		makeSeries('remote', 'Remote', remote, span, now, { color: CHART_COLORS.green }),
	];
}

export function buildActiveUsersSeries(
	raw: Misskey.entities.ChartsActiveUsersResponse,
	span: 'hour' | 'day',
	now = new Date(),
): PakkiLineChartSeries[] {
	return [
		makeSeries('readWrite', 'Read & Write', raw.readWrite, span, now, { color: CHART_COLORS.orange }),
		makeSeries('write', 'Write', raw.write, span, now, { color: CHART_COLORS.lime }),
		makeSeries('read', 'Read', raw.read, span, now, { color: CHART_COLORS.blue }),
		makeSeries('withinWeek', '< Week', raw.registeredWithinWeek, span, now, { color: CHART_COLORS.green }),
		makeSeries('withinMonth', '< Month', raw.registeredWithinMonth, span, now, { color: CHART_COLORS.yellow }),
		makeSeries('withinYear', '< Year', raw.registeredWithinYear, span, now, { color: CHART_COLORS.red }),
		makeSeries('outsideWeek', '> Week', raw.registeredOutsideWeek, span, now, { color: CHART_COLORS.yellow }),
		makeSeries('outsideMonth', '> Month', raw.registeredOutsideMonth, span, now, { color: CHART_COLORS.red }),
		makeSeries('outsideYear', '> Year', raw.registeredOutsideYear, span, now, { color: CHART_COLORS.purple }),
	];
}

export function buildNotesSeries(
	raw: Misskey.entities.ChartsNotesResponse,
	mode: 'combined' | 'local' | 'remote' | 'total',
	span: 'hour' | 'day',
	now = new Date(),
): PakkiLineChartSeries[] {
	if (mode === 'total') {
		return [
			makeSeries('combined', 'Combined', sumArrays(raw.local.total, raw.remote.total), span, now, { area: false, color: CHART_COLORS.gray }),
			makeSeries('local', 'Local', raw.local.total, span, now, { color: CHART_COLORS.blue }),
			makeSeries('remote', 'Remote', raw.remote.total, span, now, { color: CHART_COLORS.green }),
		];
	}
	const all = mode === 'combined'
		? sumArrays(raw.local.inc, negateArray(raw.local.dec), raw.remote.inc, negateArray(raw.remote.dec))
		: sumArrays(raw[mode].inc, negateArray(raw[mode].dec));
	const renote = mode === 'combined'
		? sumArrays(raw.local.diffs.renote, raw.remote.diffs.renote)
		: raw[mode].diffs.renote;
	const reply = mode === 'combined'
		? sumArrays(raw.local.diffs.reply, raw.remote.diffs.reply)
		: raw[mode].diffs.reply;
	const normal = mode === 'combined'
		? sumArrays(raw.local.diffs.normal, raw.remote.diffs.normal)
		: raw[mode].diffs.normal;
	const withFile = mode === 'combined'
		? sumArrays(raw.local.diffs.withFile, raw.remote.diffs.withFile)
		: raw[mode].diffs.withFile;
	return [
		makeSeries('all', 'All', all, span, now, { area: false, color: CHART_COLORS.gray }),
		makeSeries('renotes', 'Renotes', renote, span, now, { color: CHART_COLORS.green }),
		makeSeries('replies', 'Replies', reply, span, now, { color: CHART_COLORS.yellow }),
		makeSeries('normal', 'Normal', normal, span, now, { color: CHART_COLORS.blue }),
		makeSeries('withFile', 'With file', withFile, span, now, { color: CHART_COLORS.purple }),
	];
}

export function buildDriveSeries(
	raw: Misskey.entities.ChartsDriveResponse,
	kind: 'drive' | 'drive-files',
	span: 'hour' | 'day',
	now = new Date(),
): PakkiLineChartSeries[] {
	if (kind === 'drive') {
		const net = sumArrays(raw.local.incSize, negateArray(raw.local.decSize), raw.remote.incSize, negateArray(raw.remote.decSize));
		return [
			makeSeries('all', 'All', net, span, now, { area: false, dashed: true, color: CHART_COLORS.gray }),
			makeSeries('localInc', 'Local +', raw.local.incSize, span, now, { color: CHART_COLORS.blue }),
			makeSeries('localDec', 'Local -', raw.local.decSize, span, now, { color: CHART_COLORS.yellow }),
			makeSeries('remoteInc', 'Remote +', raw.remote.incSize, span, now, { color: CHART_COLORS.green }),
			makeSeries('remoteDec', 'Remote -', raw.remote.decSize, span, now, { color: CHART_COLORS.red }),
		];
	}
	const net = sumArrays(raw.local.incCount, negateArray(raw.local.decCount), raw.remote.incCount, negateArray(raw.remote.decCount));
	return [
		makeSeries('all', 'All', net, span, now, { area: false, dashed: true, color: CHART_COLORS.gray }),
		makeSeries('localInc', 'Local +', raw.local.incCount, span, now, { color: CHART_COLORS.blue }),
		makeSeries('localDec', 'Local -', raw.local.decCount, span, now, { color: CHART_COLORS.yellow }),
		makeSeries('remoteInc', 'Remote +', raw.remote.incCount, span, now, { color: CHART_COLORS.green }),
		makeSeries('remoteDec', 'Remote -', raw.remote.decCount, span, now, { color: CHART_COLORS.red }),
	];
}

export function buildInstanceChartSeries(
	raw: Misskey.entities.ChartsInstanceResponse,
	src: PakkiInstanceChartSrc,
	span: 'hour' | 'day',
	now = new Date(),
): { series: PakkiLineChartSeries[]; isBytes: boolean } {
	switch (src) {
		case 'instance-requests':
			return {
				isBytes: false,
				series: [
					makeSeries('in', 'In', raw.requests.received, span, now, { color: CHART_COLORS.blue }),
					makeSeries('outSucc', 'Out (succ)', raw.requests.succeeded, span, now, { color: CHART_COLORS.green }),
					makeSeries('outFail', 'Out (fail)', raw.requests.failed, span, now, { color: CHART_COLORS.yellow }),
				],
			};
		case 'instance-users':
			return {
				isBytes: false,
				series: [
					makeSeries('users', 'Users', sumArrays(raw.users.inc, negateArray(raw.users.dec)), span, now, { color: CHART_COLORS.blue }),
				],
			};
		case 'instance-users-total':
			return {
				isBytes: false,
				series: [
					makeSeries('users', 'Users', raw.users.total, span, now, { color: CHART_COLORS.blue }),
				],
			};
		case 'instance-notes':
			return {
				isBytes: false,
				series: [
					makeSeries('notes', 'Notes', sumArrays(raw.notes.inc, negateArray(raw.notes.dec)), span, now, { color: CHART_COLORS.blue }),
				],
			};
		case 'instance-notes-total':
			return {
				isBytes: false,
				series: [
					makeSeries('notes', 'Notes', raw.notes.total, span, now, { color: CHART_COLORS.blue }),
				],
			};
		case 'instance-ff':
			return {
				isBytes: false,
				series: [
					makeSeries('following', 'Following', sumArrays(raw.following.inc, negateArray(raw.following.dec)), span, now, { color: CHART_COLORS.blue }),
					makeSeries('followers', 'Followers', sumArrays(raw.followers.inc, negateArray(raw.followers.dec)), span, now, { color: CHART_COLORS.green }),
				],
			};
		case 'instance-ff-total':
			return {
				isBytes: false,
				series: [
					makeSeries('following', 'Following', raw.following.total, span, now, { color: CHART_COLORS.blue }),
					makeSeries('followers', 'Followers', raw.followers.total, span, now, { color: CHART_COLORS.green }),
				],
			};
		case 'instance-drive-usage':
			return {
				isBytes: true,
				series: [
					makeSeries('driveUsage', 'Drive usage', sumArrays(raw.drive.incUsage, negateArray(raw.drive.decUsage)), span, now, { color: CHART_COLORS.blue }),
				],
			};
		case 'instance-drive-usage-total':
			return {
				isBytes: true,
				series: [
					makeSeries('driveUsage', 'Drive usage', raw.drive.incUsage, span, now, { color: CHART_COLORS.blue }),
				],
			};
		case 'instance-drive-files':
			return {
				isBytes: false,
				series: [
					makeSeries('driveFiles', 'Drive files', sumArrays(raw.drive.incFiles, negateArray(raw.drive.decFiles)), span, now, { color: CHART_COLORS.blue }),
				],
			};
		case 'instance-drive-files-total':
			return {
				isBytes: false,
				series: [
					makeSeries('driveFiles', 'Drive files', raw.drive.totalFiles, span, now, { color: CHART_COLORS.blue }),
				],
			};
	}
}

export function buildActivityHeatmap(
	values: readonly number[],
	now = new Date(),
): { cols: string[]; rows: string[]; cells: PakkiHeatmapCell[] } {
	const rows = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	if (values.length === 0) {
		return { cols: [], rows, cells: [] };
	}

	const entries: Array<{ col: number; row: number; dateLabel: string; value: number }> = [];
	const newest = getDateAgo(now, 0, 'day');
	const newestWeekEnd = newest.getDay();
	const totalDays = values.length;

	const firstDt = getDateAgo(now, totalDays - 1, 'day');
	const firstDayOffset = firstDt.getDay();

	let peak = 1;
	for (const v of values) {
		if (v > peak) peak = v;
	}

	const colLabels = new Map<number, string>();
	for (let ago = totalDays - 1; ago >= 0; ago--) {
		const dt = getDateAgo(now, ago, 'day');
		const chronoIdx = totalDays - 1 - ago;
		const col = Math.floor((chronoIdx + firstDayOffset) / 7);
		const row = dt.getDay();
		const iso = formatYYYYMMDD(dt);
		if (!colLabels.has(col)) {
			colLabels.set(col, `${dt.getMonth() + 1}/${dt.getDate()}`);
		}
		entries.push({
			col,
			row,
			dateLabel: iso,
			value: values[ago] ?? 0,
		});
	}

	void newestWeekEnd;
	const maxCol = entries.reduce((acc, item) => Math.max(acc, item.col), 0);
	const cols = Array.from({ length: maxCol + 1 }, (_, idx) => colLabels.get(idx) ?? '');
	const cells: PakkiHeatmapCell[] = entries.map((item) => ({
		col: item.col,
		row: item.row,
		value: item.value,
		max: peak,
		label: item.dateLabel,
	}));

	return { cols, rows, cells };
}

export function buildRetentionChartData(
	raw: Misskey.entities.RetentionResponse,
): {
	heatmap: { cols: string[]; rows: string[]; cells: PakkiHeatmapCell[] };
	lineSeries: PakkiLineChartSeries[];
} {
	const sliced = raw.slice(0, 11);
	const rows = sliced.map((record) => formatYYYYMMDD(new Date(record.createdAt)));
	const maxAfter = sliced.reduce((acc, record) => Math.max(acc, Object.keys(record.data).length), 0);
	const cols = Array.from({ length: maxAfter + 1 }, (_, idx) => String(idx));
	const cells: PakkiHeatmapCell[] = [];

	for (let rowIdx = 0; rowIdx < sliced.length; rowIdx++) {
		const record = sliced[rowIdx]!;
		const cohortDate = rows[rowIdx]!;
		const totalUsers = record.users;
		cells.push({
			col: 0,
			row: rowIdx,
			value: totalUsers,
			max: Math.max(1, totalUsers),
			label: `${cohortDate} (+0d)`,
			formattedValue: totalUsers > 0 ? `${totalUsers} (100%)` : '0 (-%)',
		});

		const sortedEntries = Object.entries(record.data).sort(
			([a], [b]) => new Date(a).getTime() - new Date(b).getTime(),
		);
		sortedEntries.forEach(([, count], offsetIdx) => {
			const pct = totalUsers > 0 ? Math.round((count / totalUsers) * 100) : 0;
			cells.push({
				col: offsetIdx + 1,
				row: rowIdx,
				value: count,
				max: Math.max(1, totalUsers),
				label: `${cohortDate} (+${offsetIdx + 1}d)`,
				formattedValue: totalUsers > 0 ? `${count} (${pct}%)` : `${count} (-%)`,
			});
		});
	}

	const lineSeries: PakkiLineChartSeries[] = raw.map((record, idx) => {
		const label = formatYYYYMMDD(new Date(record.createdAt));
		const sortedEntries = Object.entries(record.data).sort(
			([a], [b]) => new Date(a).getTime() - new Date(b).getTime(),
		);
		const points = [
			{ label: '0', value: 100 },
			...sortedEntries.map(([, count], stepIdx) => ({
				label: String(stepIdx + 1),
				value: record.users > 0 ? Math.round((count / record.users) * 100) : 0,
			})),
		];
		return {
			key: `${record.createdAt}:${idx}`,
			label,
			area: false,
			points,
		};
	});

	return {
		heatmap: { cols, rows, cells },
		lineSeries,
	};
}
