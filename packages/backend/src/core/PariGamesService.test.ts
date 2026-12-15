/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { getIsoWeekWindow, validatePariDashSubmission } from './PariGamesService.js';

describe('getIsoWeekWindow (UTC+8 Monday 00:00 natural week)', () => {
	test('switches week exactly at Monday 00:00 Asia/Shanghai', () => {
		// Sunday 2026-12-20 23:59:59+08:00 === 2026-12-20T15:59:59Z
		const sunEnd = getIsoWeekWindow(new Date('2026-12-20T15:59:59Z'));
		// Monday 2026-12-21 00:00:00+08:00 === 2026-12-20T16:00:00Z
		const monStart = getIsoWeekWindow(new Date('2026-12-20T16:00:00Z'));

		expect(sunEnd.weekKey).toBe('2026-W51');
		expect(sunEnd.weekResetAt).toBe('2026-12-20T16:00:00.000Z');
		expect(monStart.weekKey).toBe('2026-W52');
		expect(monStart.weekResetAt).toBe('2026-12-27T16:00:00.000Z');
	});

	test('handles ISO year transition around Jan 1 accurately', () => {
		// 2026-12-31 is Thursday -> ISO week 2026-W53; 2027-01-01 (Friday) stays in 2026-W53
		const thu = getIsoWeekWindow(new Date('2026-12-31T04:00:00Z'));
		const fri = getIsoWeekWindow(new Date('2027-01-01T04:00:00Z'));
		const nextMon = getIsoWeekWindow(new Date('2027-01-04T04:00:00Z'));

		expect(thu.weekKey).toBe('2026-W53');
		expect(fri.weekKey).toBe('2026-W53');
		expect(nextMon.weekKey).toBe('2027-W01');
	});
});

describe('validatePariDashSubmission', () => {
	test('accepts realistic runs including near-miss and nitro ram bonuses', () => {
		expect(validatePariDashSubmission({
			score: 1850,
			nearMisses: 12,
			durationMs: 36_000,
			elapsedMs: 37_200,
		})).toEqual({ ok: true });

		expect(validatePariDashSubmission({
			score: 3600,
			nearMisses: 18,
			durationMs: 42_000,
			elapsedMs: 43_000,
		})).toEqual({ ok: true });
	});

	test('rejects impossible speed, forged near misses, and elapsed mismatch', () => {
		expect(validatePariDashSubmission({
			score: 99_999,
			nearMisses: 0,
			durationMs: 5_000,
			elapsedMs: 5_500,
		}).ok).toBe(false);

		expect(validatePariDashSubmission({
			score: 1200,
			nearMisses: 200,
			durationMs: 10_000,
			elapsedMs: 10_500,
		}).ok).toBe(false);

		expect(validatePariDashSubmission({
			score: 500,
			nearMisses: 1,
			durationMs: 60_000,
			elapsedMs: 10_000,
		}).ok).toBe(false);
	});
});
