/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const INTERVALS = { day: 86400000, hour: 3600000, ms: 1 };

export function dateUTC(t: number[]): Date {
	if (t.length < 2 || t.length > 7) throw new Error('wrong number of arguments');
	const d = Date.UTC(t[0], t[1], t[2] ?? 1, t[3] ?? 0, t[4] ?? 0, t[5] ?? 0, t[6] ?? 0);
	if (!d) throw new Error('wrong number of arguments');
	return new Date(d);
}

export const isTimeSame = (a: Date, b: Date): boolean => a.getTime() === b.getTime();
export const isTimeBefore = (a: Date, b: Date): boolean => a.getTime() < b.getTime();
export const isTimeAfter = (a: Date, b: Date): boolean => a.getTime() > b.getTime();
export const addTime = (x: Date, value: number, span: keyof typeof INTERVALS = 'ms'): Date => new Date(x.getTime() + value * INTERVALS[span]);
export const subtractTime = (x: Date, value: number, span: keyof typeof INTERVALS = 'ms'): Date => addTime(x, -value, span);
