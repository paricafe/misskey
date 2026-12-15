/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { aggregateUserYearRecap, type RecapNoteRow } from './recap-aggregator.js';
import { extractRecapKeywords } from './recap-keywords.js';

function makeNote(overrides: Partial<RecapNoteRow> & { id: string; createdAt: Date }): RecapNoteRow {
	return {
		text: 'hello pari cafe',
		cw: null,
		visibility: 'public',
		replyId: null,
		replyUserId: null,
		replyUserHost: null,
		renoteId: null,
		renoteUserId: null,
		renoteUserHost: null,
		mentions: [],
		tags: [],
		emojis: [],
		attachedFileTypes: [],
		reactions: {},
		renoteCount: 0,
		repliesCount: 0,
		clippedCount: 0,
		hasPoll: false,
		...overrides,
	};
}

describe('extractRecapKeywords', () => {
	test('extracts mixed collocation phrases and concise words while filtering stopwords', () => {
		const notes = [
			{ text: '今天继续 wish coding，感觉 google ai 和 codex 都很顺手' },
			{ text: '其实我每天都在 wish coding，晚上打开 google ai 写点东西' },
			{ text: '又用 wish coding 搞定了一个小工具，喇叭也换新的了' },
			{ text: '新买的喇叭音质真不错，还是推荐大家听听' },
			{ text: '推荐这个喇叭，codex 写脚本太快了' },
			{ text: 'test in the box with my codex' },
		];

		const kws = extractRecapKeywords(notes, 8);
		const words = kws.map((k) => k.word.toLowerCase());

		expect(words).toContain('wish coding');
		expect(words).toContain('google ai');
		expect(words).toContain('喇叭');
		expect(words).toContain('codex');
		expect(words).not.toContain('今天');
		expect(words).not.toContain('感觉');
		expect(words).not.toContain('test in');
		expect(kws.some((k) => k.kind === 'phrase')).toBe(true);
		expect(kws.some((k) => k.kind === 'word')).toBe(true);
	});
});

describe('aggregateUserYearRecap', () => {
	test('counts followers notes, strictly excludes specified DMs, and restricts highlights to public/home', () => {
		const result = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-me',
			userCreatedAt: new Date('2024-10-02T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: [
				makeNote({
					id: 'n-pub',
					createdAt: new Date('2026-03-06T11:00:00Z'),
					visibility: 'public',
					text: '公开高光笔记',
					reactions: { '❤': 10 },
					renoteCount: 3,
					repliesCount: 2,
					replyUserId: 'u-friend',
					replyUserHost: 'remote.example',
				}),
				makeNote({
					id: 'n-followers',
					createdAt: new Date('2026-03-07T11:00:00Z'),
					visibility: 'followers',
					text: '仅粉丝可见的吐槽，反应超高但不能进高光',
					reactions: { '❤': 999 },
					renoteCount: 50,
				}),
				makeNote({
					id: 'n-dm',
					createdAt: new Date('2026-03-08T11:00:00Z'),
					visibility: 'specified',
					text: '私信内容必须彻底排除',
					reactions: { '❤': 500 },
					replyUserId: 'u-secret',
					mentions: ['u-secret'],
				}),
				makeNote({
					id: 'n-tz-boundary',
					createdAt: new Date('2025-12-31T17:00:00Z'), // 2026-01-01 01:00 in UTC+8
					visibility: 'home',
					text: '跨年零点后的首页笔记',
					reactions: { '🎉': 5 },
				}),
				makeNote({
					id: 'n-prev-year',
					createdAt: new Date('2025-12-31T15:00:00Z'), // 2025-12-31 23:00 in UTC+8
					visibility: 'public',
					text: '去年的笔记不计入',
				}),
				makeNote({
					id: 'n-extra1',
					createdAt: new Date('2026-03-08T12:00:00Z'),
					visibility: 'public',
					text: '连续第三天冒泡',
				}),
				makeNote({
					id: 'n-extra2',
					createdAt: new Date('2026-03-09T12:00:00Z'),
					visibility: 'public',
					text: '连续第四天冒泡',
				}),
			],
			reactionsSent: [],
			loggedInDates: ['2026/3/6', '2026/3/7'],
			achievements: [{ name: 'iLoveMisskey', unlockedAt: Date.parse('2026-11-01T00:00:00Z') }],
			followersDelta: 12,
			followingDelta: 3,
			instanceLocalNotes: 1000,
		});

		expect(result.isLowActivity).toBe(false);
		// 5 notes in 2026 UTC+8 (n-pub, n-followers, n-tz-boundary, n-extra1, n-extra2); n-dm & n-prev-year excluded
		expect(result.overview.totalNotes).toBe(5);
		expect(result.overview.federatedHostsCount).toBe(1);
		expect(result.rhythm.longestStreakDays).toBe(4);
		expect(result.highlights.topNoteIds).toContain('n-pub');
		expect(result.highlights.topNoteIds).toContain('n-tz-boundary');
		expect(result.highlights.topNoteIds).not.toContain('n-followers');
		expect(result.highlights.topNoteIds).not.toContain('n-dm');
		expect(result.social.topPartners.map((p) => p.userId)).not.toContain('u-secret');
		expect(result.social.topPartners[0]?.userId).toBe('u-friend');
		expect(result.achievements.inYear).toHaveLength(1);
	});

	test('keeps unified payload structure and backfills low-activity users from loggedInDates and reactionsSent', () => {
		const result = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-quiet',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: [],
			reactionsSent: [
				{ id: 'r1', createdAt: new Date('2026-05-01T14:00:00Z'), reaction: '❤️', targetUserId: 'u-alpha' },
				{ id: 'r2', createdAt: new Date('2026-05-02T14:30:00Z'), reaction: '❤️', targetUserId: 'u-alpha' },
			],
			loggedInDates: ['2026/5/1', '2026/5/2', '2026/5/3'],
			achievements: [],
			followersDelta: 1,
			followingDelta: 2,
			instanceLocalNotes: 5000,
		});

		expect(result.isLowActivity).toBe(true);
		expect(result.persona.code).toBe('quietObserver');
		expect(result.overview.loggedInDays).toBe(3);
		expect(result.rhythm.source).toBe('activity');
		expect(result.rhythm.longestStreakDays).toBe(3);
		expect(result.rhythm.peakHour).toBe(22); // 14:00 UTC + 8h
		expect(result.social.source).toBe('reactions');
		expect(result.social.topPartners[0]).toEqual({ userId: 'u-alpha', score: 2 });
	});

	test('combines note and reaction partner scores and preserves up to 32 candidates for 5-axis radar', () => {
		const reactionsSent = Array.from({ length: 20 }, (_, i) => ({
			id: `r-${i}`,
			createdAt: new Date('2026-06-10T10:00:00Z'),
			reaction: '❤️',
			targetUserId: `u-p${i + 1}`,
		}));
		const result = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-me',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: [
				makeNote({
					id: 'n-1',
					createdAt: new Date('2026-06-01T10:00:00Z'),
					replyUserId: 'u-p1',
				}),
			],
			reactionsSent,
			loggedInDates: ['2026/6/1'],
			achievements: [],
			followersDelta: 0,
			followingDelta: 0,
			instanceLocalNotes: 100,
		});

		expect(result.schemaVersion).toBe(3);
		expect(result.social.topPartners.length).toBe(20);
		expect(result.social.topPartners[0]).toEqual({ userId: 'u-p1', score: 4 });
	});

	test('assigns expanded chronotypes and personas accurately', () => {
		const mediaNotes = Array.from({ length: 12 }, (_, i) => makeNote({
			id: `m-${i}`,
			createdAt: new Date(`2026-04-${String(i + 1).padStart(2, '0')}T18:30:00Z`), // 02:30 in UTC+8
			attachedFileTypes: ['image/png'],
		}));
		const visualResult = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-vis',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: mediaNotes,
			reactionsSent: [],
			loggedInDates: [],
			achievements: [],
			followersDelta: 0,
			followingDelta: 0,
			instanceLocalNotes: 100,
		});
		expect(visualResult.rhythm.chronotypeCode).toBe('midnightDrifter');
		expect(visualResult.persona.code).toBe('visualCurator');

		const cheerResult = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-cheer',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: [],
			reactionsSent: Array.from({ length: 35 }, (_, i) => ({
				id: `c-${i}`,
				createdAt: new Date('2026-05-01T22:30:00Z'), // 06:30 in UTC+8
				reaction: '❤️',
				targetUserId: `u-t${i % 5}`,
			})),
			loggedInDates: [],
			achievements: [],
			followersDelta: 0,
			followingDelta: 0,
			instanceLocalNotes: 100,
		});
		expect(cheerResult.rhythm.chronotypeCode).toBe('dawnBrew');
		expect(cheerResult.persona.code).toBe('silentCheerleader');
	});
});
