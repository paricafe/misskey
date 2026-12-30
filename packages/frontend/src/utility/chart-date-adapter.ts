/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { _adapters } from 'chart.js';
import type { DateAdapter, TimeUnit } from 'chart.js';

export const CHART_DATE_FORMATS: Record<TimeUnit | 'datetime', string> = {
	datetime: 'MMM d, yyyy, h:mm:ss aaaa',
	millisecond: 'h:mm:ss.SSS aaaa',
	second: 'h:mm:ss aaaa',
	minute: 'h:mm aaaa',
	hour: 'ha',
	day: 'MMM d',
	week: 'PP',
	month: 'MMM yyyy',
	quarter: 'qqq - yyyy',
	year: 'yyyy',
};

const INTL_FORMAT_OPTIONS: Record<string, Intl.DateTimeFormatOptions> = {
	[CHART_DATE_FORMATS.datetime]: {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		second: '2-digit',
		hour12: true,
	},
	[CHART_DATE_FORMATS.millisecond]: {
		hour: 'numeric',
		minute: '2-digit',
		second: '2-digit',
		fractionalSecondDigits: 3,
		hour12: true,
	},
	[CHART_DATE_FORMATS.second]: {
		hour: 'numeric',
		minute: '2-digit',
		second: '2-digit',
		hour12: true,
	},
	[CHART_DATE_FORMATS.minute]: {
		hour: 'numeric',
		minute: '2-digit',
		hour12: true,
	},
	[CHART_DATE_FORMATS.hour]: {
		hour: 'numeric',
		hour12: true,
	},
	[CHART_DATE_FORMATS.day]: {
		month: 'short',
		day: 'numeric',
	},
	[CHART_DATE_FORMATS.week]: {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
	},
	[CHART_DATE_FORMATS.month]: {
		month: 'short',
		year: 'numeric',
	},
};

const intlFormatterCache = new Map<string, Intl.DateTimeFormat>();

const ISO_DATE_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;
const ISO_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/i;
const YM_RE = /^(\d{4})\/(\d{1,2})$/;
const MD_RE = /^(\d{1,2})\/(\d{1,2})$/;
const YMD_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;

function getIntlFormatter(locale: string, fmt: string): Intl.DateTimeFormat {
	const key = `${locale}\0${fmt}`;
	let formatter = intlFormatterCache.get(key);
	if (formatter) return formatter;

	const options = INTL_FORMAT_OPTIONS[fmt] ?? INTL_FORMAT_OPTIONS[CHART_DATE_FORMATS.datetime];
	try {
		formatter = new Intl.DateTimeFormat(locale, options);
	} catch {
		formatter = new Intl.DateTimeFormat('en-US', options);
	}
	intlFormatterCache.set(key, formatter);
	return formatter;
}

function makeValidatedLocalDate(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, ms = 0): number | null {
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	if (hour === 24) {
		if (minute !== 0 || second !== 0 || ms !== 0) return null;
	} else if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
		return null;
	}
	const utcCheck = new Date(Date.UTC(year, month - 1, day));
	if (utcCheck.getUTCFullYear() !== year || utcCheck.getUTCMonth() !== month - 1 || utcCheck.getUTCDate() !== day) {
		return null;
	}
	const dt = new Date(year, month - 1, day, hour, minute, second, ms);
	const ts = dt.getTime();
	return Number.isNaN(ts) ? null : ts;
}

function parseIsoString(value: string): number | null {
	const dateMatch = ISO_DATE_RE.exec(value);
	if (dateMatch) {
		return makeValidatedLocalDate(Number(dateMatch[1]), Number(dateMatch[2]), dateMatch[3] ? Number(dateMatch[3]) : 1);
	}

	const dtMatch = ISO_DATETIME_RE.exec(value);
	if (!dtMatch) return null;

	const year = Number(dtMatch[1]);
	const month = Number(dtMatch[2]);
	const day = Number(dtMatch[3]);
	const hour = Number(dtMatch[4]);
	const minute = Number(dtMatch[5]);
	const second = dtMatch[6] ? Number(dtMatch[6]) : 0;
	const ms = dtMatch[7] ? Number(dtMatch[7].slice(0, 3).padEnd(3, '0')) : 0;
	const tz = dtMatch[8];

	if (!tz) {
		return makeValidatedLocalDate(year, month, day, hour, minute, second, ms);
	}

	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	if (hour === 24) {
		if (minute !== 0 || second !== 0 || ms !== 0) return null;
	} else if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
		return null;
	}
	const check = new Date(Date.UTC(year, month - 1, day));
	if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
		return null;
	}

	let offsetMinutes = 0;
	if (tz !== 'Z' && tz !== 'z') {
		const sign = tz[0] === '-' ? -1 : 1;
		const rest = tz.slice(1).replace(':', '');
		const offH = Number(rest.slice(0, 2));
		const offM = rest.length === 4 ? Number(rest.slice(2, 4)) : 0;
		if (offH > 23 || offM >= 60) return null;
		offsetMinutes = sign * (offH * 60 + offM);
	}

	const ts = Date.UTC(year, month - 1, day, hour, minute, second, ms) - offsetMinutes * 60_000;
	return Number.isNaN(ts) ? null : ts;
}

function parseWithFormat(value: string, fmt: string): number | null {
	if (fmt === 'y/M' || fmt === 'yyyy/M' || fmt === 'yyyy/MM') {
		const m = YM_RE.exec(value);
		return m ? makeValidatedLocalDate(Number(m[1]), Number(m[2]), 1) : null;
	}
	if (fmt === 'M/d') {
		const m = MD_RE.exec(value);
		return m ? makeValidatedLocalDate(new Date().getFullYear(), Number(m[1]), Number(m[2])) : null;
	}
	if (fmt === 'yyyy/MM/dd') {
		const m = YMD_RE.exec(value);
		return m ? makeValidatedLocalDate(Number(m[1]), Number(m[2]), Number(m[3])) : null;
	}
	return parseIsoString(value);
}

function compareLocalAsc(a: Date, b: Date): number {
	const d = a.getFullYear() - b.getFullYear()
		|| a.getMonth() - b.getMonth()
		|| a.getDate() - b.getDate()
		|| a.getHours() - b.getHours()
		|| a.getMinutes() - b.getMinutes()
		|| a.getSeconds() - b.getSeconds()
		|| a.getMilliseconds() - b.getMilliseconds();
	return d < 0 ? -1 : d > 0 ? 1 : d;
}

function addMonthsClamped(d: Date, months: number): number {
	const day = d.getDate();
	const targetMonthIndex = d.getFullYear() * 12 + d.getMonth() + months;
	const targetYear = Math.floor(targetMonthIndex / 12);
	const targetMonth = targetMonthIndex - targetYear * 12;
	const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
	const result = new Date(d.getTime());
	result.setFullYear(targetYear, targetMonth, Math.min(day, daysInMonth));
	return result.getTime();
}

function diffDays(max: number, min: number): number {
	const later = new Date(max);
	const earlier = new Date(min);
	const sign = compareLocalAsc(later, earlier);
	if (sign === 0) return 0;
	const laterUtc = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate());
	const earlierUtc = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
	const difference = Math.abs(Math.round((laterUtc - earlierUtc) / 86_400_000));
	later.setDate(later.getDate() - sign * difference);
	const notFull = compareLocalAsc(later, earlier) === -sign ? 1 : 0;
	const result = sign * (difference - notFull);
	return result === 0 ? 0 : result;
}

function isLastDayOfMonth(date: Date): boolean {
	const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
	return next.getDate() === 1;
}

function diffMonths(max: number, min: number): number {
	const laterOrig = new Date(max);
	const workingLater = new Date(max);
	const earlier = new Date(min);
	const sign = laterOrig.getTime() < earlier.getTime() ? -1 : laterOrig.getTime() > earlier.getTime() ? 1 : 0;
	if (sign === 0) return 0;
	const difference = Math.abs((workingLater.getFullYear() - earlier.getFullYear()) * 12 + (workingLater.getMonth() - earlier.getMonth()));
	if (difference < 1) return 0;
	if (workingLater.getMonth() === 1 && workingLater.getDate() > 27) {
		workingLater.setDate(30);
	}
	workingLater.setMonth(workingLater.getMonth() - sign * difference);
	let notFull = (workingLater.getTime() < earlier.getTime() ? -1 : workingLater.getTime() > earlier.getTime() ? 1 : 0) === -sign;
	if (isLastDayOfMonth(laterOrig) && difference === 1 && sign === 1) {
		notFull = false;
	}
	const result = sign * (difference - (notFull ? 1 : 0));
	return result === 0 ? 0 : result;
}

function startOfWeekLocal(time: number, weekStartsOn: number): number {
	const d = new Date(time);
	const day = d.getDay();
	const diff = (day < weekStartsOn ? 7 : 0) + day - weekStartsOn;
	d.setDate(d.getDate() - diff);
	d.setHours(0, 0, 0, 0);
	return d.getTime();
}

export const chartDateAdapter: Partial<Omit<DateAdapter, 'options'>> & { _id: string } = {
	_id: 'misskey-native-intl',

	formats() {
		return CHART_DATE_FORMATS;
	},

	parse(value, fmt) {
		if (value == null) return null;
		if (typeof value === 'number') {
			const ts = new Date(value).getTime();
			return Number.isNaN(ts) ? null : ts;
		}
		if (value instanceof Date) {
			const ts = value.getTime();
			return Number.isNaN(ts) ? null : ts;
		}
		if (typeof value !== 'string') return null;
		return typeof fmt === 'string' ? parseWithFormat(value, fmt) : parseIsoString(value);
	},

	format(time, fmt) {
		const d = new Date(time);
		if (fmt === 'M/d') return `${d.getMonth() + 1}/${d.getDate()}`;
		if (fmt === 'y/M' || fmt === 'yyyy/M') return `${d.getFullYear()}/${d.getMonth() + 1}`;
		if (fmt === 'yyyy') return String(d.getFullYear()).padStart(4, '0');
		if (fmt === 'qqq - yyyy') return `Q${Math.floor(d.getMonth() / 3) + 1} - ${String(d.getFullYear()).padStart(4, '0')}`;
		const locale = typeof this.options.locale === 'string' ? this.options.locale : 'en-US';
		return getIntlFormatter(locale, fmt).format(time);
	},

	add(time, amount, unit) {
		switch (unit) {
			case 'millisecond': return time + amount;
			case 'second': return time + amount * 1_000;
			case 'minute': return time + amount * 60_000;
			case 'hour': return time + amount * 3_600_000;
			case 'day': {
				const d = new Date(time);
				d.setDate(d.getDate() + amount);
				return d.getTime();
			}
			case 'week': {
				const d = new Date(time);
				d.setDate(d.getDate() + amount * 7);
				return d.getTime();
			}
			case 'month': return addMonthsClamped(new Date(time), amount);
			case 'quarter': return addMonthsClamped(new Date(time), amount * 3);
			case 'year': return addMonthsClamped(new Date(time), amount * 12);
			default: return time;
		}
	},

	diff(max, min, unit) {
		switch (unit) {
			case 'millisecond': return max - min;
			case 'second': return Math.trunc((max - min) / 1_000) || 0;
			case 'minute': return Math.trunc((max - min) / 60_000) || 0;
			case 'hour': return Math.trunc((max - min) / 3_600_000) || 0;
			case 'day': return diffDays(max, min);
			case 'week': return Math.trunc(diffDays(max, min) / 7) || 0;
			case 'month': return diffMonths(max, min);
			case 'quarter': return Math.trunc(diffMonths(max, min) / 3) || 0;
			case 'year': return Math.trunc(diffMonths(max, min) / 12) || 0;
			default: return 0;
		}
	},

	startOf(time, unit, weekday) {
		const d = new Date(time);
		switch (unit) {
			case 'second':
				d.setMilliseconds(0);
				return d.getTime();
			case 'minute':
				d.setSeconds(0, 0);
				return d.getTime();
			case 'hour':
				d.setMinutes(0, 0, 0);
				return d.getTime();
			case 'day':
				d.setHours(0, 0, 0, 0);
				return d.getTime();
			case 'week':
				return startOfWeekLocal(time, 0);
			case 'isoWeek': {
				const raw = typeof weekday === 'boolean' ? (weekday ? 1 : 0) : (Number(weekday) || 0);
				const ws = ((raw % 7) + 7) % 7;
				return startOfWeekLocal(time, ws);
			}
			case 'month':
				d.setDate(1);
				d.setHours(0, 0, 0, 0);
				return d.getTime();
			case 'quarter':
				d.setMonth(Math.floor(d.getMonth() / 3) * 3, 1);
				d.setHours(0, 0, 0, 0);
				return d.getTime();
			case 'year':
				d.setMonth(0, 1);
				d.setHours(0, 0, 0, 0);
				return d.getTime();
			default:
				return time;
		}
	},

	endOf(time, unit) {
		const d = new Date(time);
		switch (unit) {
			case 'second':
				d.setMilliseconds(999);
				return d.getTime();
			case 'minute':
				d.setSeconds(59, 999);
				return d.getTime();
			case 'hour':
				d.setMinutes(59, 59, 999);
				return d.getTime();
			case 'day':
				d.setHours(23, 59, 59, 999);
				return d.getTime();
			case 'week': {
				const day = d.getDay();
				d.setDate(d.getDate() + (6 - day));
				d.setHours(23, 59, 59, 999);
				return d.getTime();
			}
			case 'month':
				d.setMonth(d.getMonth() + 1, 0);
				d.setHours(23, 59, 59, 999);
				return d.getTime();
			case 'quarter':
				d.setMonth(Math.floor(d.getMonth() / 3) * 3 + 3, 0);
				d.setHours(23, 59, 59, 999);
				return d.getTime();
			case 'year':
				d.setMonth(11, 31);
				d.setHours(23, 59, 59, 999);
				return d.getTime();
			default:
				return time;
		}
	},
};

_adapters._date.override(chartDateAdapter);
