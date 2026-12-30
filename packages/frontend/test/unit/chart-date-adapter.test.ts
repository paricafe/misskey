/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { _adapters } from 'chart.js';
import { CHART_DATE_FORMATS } from '@/utility/chart-date-adapter.js';

describe('chart-date-adapter', () => {
	const adapter = new _adapters._date({});

	test('registers all Chart.js date formats and formats them consistently', () => {
		const formats = adapter.formats();
		expect(formats).toEqual(CHART_DATE_FORMATS);

		const ts = new Date(2026, 11, 30, 14, 5, 9, 42).getTime();
		expect(adapter.format(ts, formats.year)).toBe('2026');
		expect(adapter.format(ts, formats.quarter)).toBe('Q4 - 2026');
		expect(adapter.format(ts, formats.month)).toBe('Dec 2026');
		expect(adapter.format(ts, formats.week)).toBe('Dec 30, 2026');
		expect(adapter.format(ts, formats.day)).toBe('Dec 30');
		expect(adapter.format(ts, formats.hour)).toBe('2 PM');
		expect(adapter.format(ts, formats.minute)).toBe('2:05 PM');
		expect(adapter.format(ts, formats.second)).toBe('2:05:09 PM');
		expect(adapter.format(ts, formats.millisecond)).toBe('2:05:09.042 PM');
		expect(adapter.format(ts, formats.datetime)).toBe('Dec 30, 2026, 2:05:09 PM');
		expect(adapter.format(ts, 'M/d')).toBe('12/30');
		expect(adapter.format(ts, 'y/M')).toBe('2026/12');
		expect(adapter.format(new Date(2026, 0, 5).getTime(), 'M/d')).toBe('1/5');
		expect(adapter.format(new Date(2026, 0, 5).getTime(), 'y/M')).toBe('2026/1');
		expect(adapter.format(new Date(2026, 0, 5).getTime(), formats.quarter)).toBe('Q1 - 2026');
		expect(adapter.format(new Date(2026, 3, 1).getTime(), formats.quarter)).toBe('Q2 - 2026');
		expect(adapter.format(new Date(2026, 6, 1).getTime(), formats.quarter)).toBe('Q3 - 2026');
	});

	test('falls back safely when locale option is invalid', () => {
		const badLocaleAdapter = new _adapters._date({ locale: 'invalid_locale_tag!!!' });
		const ts = new Date(2026, 11, 30, 14, 5, 9, 42).getTime();
		expect(badLocaleAdapter.format(ts, CHART_DATE_FORMATS.month)).toBe('Dec 2026');
	});

	test('parses numbers, Dates, strict ISO strings, and explicit y/M or M/d formats', () => {
		expect(adapter.parse(null)).toBeNull();
		expect(adapter.parse(undefined)).toBeNull();
		expect(adapter.parse(Number.NaN)).toBeNull();
		expect(adapter.parse(new Date(Number.NaN))).toBeNull();

		const dt = new Date(2026, 11, 30, 11, 20, 15, 123);
		expect(adapter.parse(dt.getTime())).toBe(dt.getTime());
		expect(adapter.parse(dt)).toBe(dt.getTime());

		expect(adapter.parse('2026-12-30')).toBe(new Date(2026, 11, 30, 0, 0, 0, 0).getTime());
		expect(adapter.parse('2026-02')).toBe(new Date(2026, 1, 1, 0, 0, 0, 0).getTime());
		expect(adapter.parse('2026-12-30 11:20:15')).toBe(new Date(2026, 11, 30, 11, 20, 15, 0).getTime());
		expect(adapter.parse('2026-12-30T11:20:15.123Z')).toBe(Date.UTC(2026, 11, 30, 11, 20, 15, 123));
		expect(adapter.parse('2026-12-30T11:20:15+08:00')).toBe(Date.UTC(2026, 11, 30, 3, 20, 15, 0));
		expect(adapter.parse('2026-12-30T11:20:15-05:00')).toBe(Date.UTC(2026, 11, 30, 16, 20, 15, 0));

		expect(adapter.parse('2026-02-30')).toBeNull();
		expect(adapter.parse('2026-13-01')).toBeNull();
		expect(adapter.parse('2026-12-30T24:00:01Z')).toBeNull();
		expect(adapter.parse('2026-12-30T11:20:15+08:60')).toBeNull();
		expect(adapter.parse('12/30/2026')).toBeNull();
		expect(adapter.parse('2026/12/30 11:20:15')).toBeNull();
		expect(adapter.parse('invalid')).toBeNull();

		expect(adapter.parse('2026/12', 'y/M')).toBe(new Date(2026, 11, 1, 0, 0, 0, 0).getTime());
		expect(adapter.parse('2026/13', 'y/M')).toBeNull();
		const thisYear = new Date().getFullYear();
		expect(adapter.parse('12/30', 'M/d')).toBe(new Date(thisYear, 11, 30, 0, 0, 0, 0).getTime());
		expect(adapter.parse('2026/12/30', 'yyyy/MM/dd')).toBe(new Date(2026, 11, 30, 0, 0, 0, 0).getTime());
	});

	test('adds units with month-end and leap-year clamping', () => {
		expect(adapter.add(new Date(2026, 0, 31).getTime(), 1, 'month')).toBe(new Date(2026, 1, 28).getTime());
		expect(adapter.add(new Date(2024, 0, 31).getTime(), 1, 'month')).toBe(new Date(2024, 1, 29).getTime());
		expect(adapter.add(new Date(2024, 1, 29).getTime(), 1, 'year')).toBe(new Date(2025, 1, 28).getTime());
		expect(adapter.add(new Date(2026, 0, 31).getTime(), 1, 'quarter')).toBe(new Date(2026, 3, 30).getTime());
		expect(adapter.add(new Date(2026, 11, 30).getTime(), 1, 'week')).toBe(new Date(2027, 0, 6).getTime());
		expect(adapter.add(new Date(2026, 11, 30).getTime(), 2, 'day')).toBe(new Date(2027, 0, 1).getTime());
		expect(adapter.add(1_000, 5, 'hour')).toBe(1_000 + 5 * 3_600_000);
		expect(adapter.add(1_000, 3, 'minute')).toBe(1_000 + 3 * 60_000);
		expect(adapter.add(1_000, 7, 'second')).toBe(8_000);
		expect(adapter.add(1_000, 42, 'millisecond')).toBe(1_042);
	});

	test('diffs units matching date-fns full-period semantics', () => {
		expect(adapter.diff(new Date(2026, 1, 28).getTime(), new Date(2026, 0, 31).getTime(), 'month')).toBe(1);
		expect(adapter.diff(new Date(2026, 2, 1).getTime(), new Date(2026, 0, 31).getTime(), 'month')).toBe(1);
		expect(adapter.diff(new Date(2026, 1, 27).getTime(), new Date(2026, 0, 31).getTime(), 'month')).toBe(0);
		expect(adapter.diff(new Date(2026, 0, 31).getTime(), new Date(2026, 2, 1).getTime(), 'month')).toBe(-1);

		expect(adapter.diff(new Date(2026, 0, 1).getTime(), new Date(2025, 11, 31).getTime(), 'year')).toBe(0);
		expect(adapter.diff(new Date(2026, 11, 31).getTime(), new Date(2025, 11, 31).getTime(), 'year')).toBe(1);
		expect(adapter.diff(new Date(2026, 6, 1).getTime(), new Date(2026, 0, 1).getTime(), 'quarter')).toBe(2);

		expect(adapter.diff(new Date(2026, 0, 2, 23, 0).getTime(), new Date(2026, 0, 1, 1, 0).getTime(), 'day')).toBe(1);
		expect(adapter.diff(new Date(2026, 0, 1, 1, 0).getTime(), new Date(2026, 0, 2, 23, 0).getTime(), 'day')).toBe(-1);
		expect(adapter.diff(new Date(2026, 0, 15).getTime(), new Date(2026, 0, 1).getTime(), 'week')).toBe(2);
		expect(Object.is(adapter.diff(100, 500, 'second'), 0)).toBe(true);
		expect(Object.is(adapter.diff(100, 500, 'hour'), 0)).toBe(true);
		expect(Object.is(adapter.diff(100, 500, 'minute'), 0)).toBe(true);
		expect(adapter.diff(500, 100, 'millisecond')).toBe(400);
	});

	test('computes startOf and endOf boundaries for week, isoWeek, quarter, and year', () => {
		const wed = new Date(2026, 11, 30, 15, 30, 45, 123).getTime();
		const sun = new Date(2026, 11, 27, 15, 30, 45, 123).getTime();

		expect(adapter.startOf(wed, 'second')).toBe(new Date(2026, 11, 30, 15, 30, 45, 0).getTime());
		expect(adapter.startOf(wed, 'minute')).toBe(new Date(2026, 11, 30, 15, 30, 0, 0).getTime());
		expect(adapter.startOf(wed, 'hour')).toBe(new Date(2026, 11, 30, 15, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'day')).toBe(new Date(2026, 11, 30, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'week')).toBe(new Date(2026, 11, 27, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'isoWeek', 0)).toBe(new Date(2026, 11, 27, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'isoWeek', 7)).toBe(new Date(2026, 11, 27, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'isoWeek', 1)).toBe(new Date(2026, 11, 28, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'isoWeek', true)).toBe(new Date(2026, 11, 28, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(sun, 'isoWeek', 1)).toBe(new Date(2026, 11, 21, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'isoWeek', 6)).toBe(new Date(2026, 11, 26, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'month')).toBe(new Date(2026, 11, 1, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'quarter')).toBe(new Date(2026, 9, 1, 0, 0, 0, 0).getTime());
		expect(adapter.startOf(wed, 'year')).toBe(new Date(2026, 0, 1, 0, 0, 0, 0).getTime());

		expect(adapter.endOf(wed, 'second')).toBe(new Date(2026, 11, 30, 15, 30, 45, 999).getTime());
		expect(adapter.endOf(wed, 'minute')).toBe(new Date(2026, 11, 30, 15, 30, 59, 999).getTime());
		expect(adapter.endOf(wed, 'hour')).toBe(new Date(2026, 11, 30, 15, 59, 59, 999).getTime());
		expect(adapter.endOf(wed, 'day')).toBe(new Date(2026, 11, 30, 23, 59, 59, 999).getTime());
		expect(adapter.endOf(wed, 'week')).toBe(new Date(2027, 0, 2, 23, 59, 59, 999).getTime());
		expect(adapter.endOf(wed, 'month')).toBe(new Date(2026, 11, 31, 23, 59, 59, 999).getTime());
		expect(adapter.endOf(new Date(2024, 1, 10).getTime(), 'month')).toBe(new Date(2024, 1, 29, 23, 59, 59, 999).getTime());
		expect(adapter.endOf(wed, 'quarter')).toBe(new Date(2026, 11, 31, 23, 59, 59, 999).getTime());
		expect(adapter.endOf(new Date(2026, 0, 10).getTime(), 'quarter')).toBe(new Date(2026, 2, 31, 23, 59, 59, 999).getTime());
		expect(adapter.endOf(wed, 'year')).toBe(new Date(2026, 11, 31, 23, 59, 59, 999).getTime());
	});
});
