/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { extractRecapKeywords, type RecapKeyword, type RecapSiteCorpus } from './recap-keywords.js';

export type RecapNoteRow = {
	id: string;
	createdAt: Date;
	text: string | null;
	cw: string | null;
	visibility: 'public' | 'home' | 'followers' | 'specified';
	replyId: string | null;
	replyUserId: string | null;
	replyUserHost: string | null;
	renoteId: string | null;
	renoteUserId: string | null;
	renoteUserHost: string | null;
	mentions: string[] | null;
	tags: string[] | null;
	emojis: string[] | null;
	attachedFileTypes: string[] | null;
	reactions: Record<string, number> | null;
	renoteCount: number;
	repliesCount: number;
	clippedCount: number;
	hasPoll: boolean;
};

export type RecapReactionSentRow = {
	id: string;
	createdAt: Date;
	reaction: string;
	targetUserId: string | null;
};

export type RecapAchievementRow = {
	name: string;
	unlockedAt: number;
};

export type RecapChronotypeCode =
	| 'midnightDrifter'
	| 'nightOwl'
	| 'dawnBrew'
	| 'earlyBird'
	| 'afternoonSip'
	| 'twilightRoast'
	| 'allDayAura'
	| 'eveningGlow'
	| 'dayWalker';

export type RecapPersonaCode =
	| 'quietObserver'
	| 'silentCheerleader'
	| 'visualCurator'
	| 'longformWriter'
	| 'renoteCurator'
	| 'federationVoyager'
	| 'streakKeeper'
	| 'nightCreator'
	| 'dawnRoaster'
	| 'popularBarista'
	| 'socialSpark'
	| 'reactionAlchemist'
	| 'originalRoaster'
	| 'steadySipper';

export type RecapStoredPayload = {
	schemaVersion: number;
	year: number;
	tzOffsetMinutes: number;
	isLowActivity: boolean;
	companionDays: number;
	overview: {
		totalNotes: number;
		normalNotes: number;
		replyNotes: number;
		renoteNotes: number;
		notesWithFiles: number;
		totalChars: number;
		longestNoteChars: number;
		activeDays: number;
		loggedInDays: number;
		monthlyNotes: number[];
		monthlyActivity: number[];
		mediaBreakdown: {
			image: number;
			video: number;
			audio: number;
			other: number;
		};
		clippedTotal: number;
		pollsCount: number;
		federatedHostsCount: number;
		instanceLocalNotes: number;
		instanceSharePercent: number;
	};
	rhythm: {
		hourlyActivity: number[];
		peakHour: number;
		secondaryPeakHour: number;
		longestStreakDays: number;
		busiestDay: { dateKey: string; count: number } | null;
		source: 'notes' | 'activity';
		chronotypeCode: RecapChronotypeCode;
	};
	reactions: {
		receivedTotal: number;
		sentTotal: number;
		topReceived: { reaction: string; count: number }[];
		topSent: { reaction: string; count: number }[];
		topTextEmojis: { name: string; count: number }[];
	};
	highlights: {
		topNoteIds: string[];
	};
	social: {
		topPartners: { userId: string; score: number }[];
		followersDelta: number;
		followingDelta: number;
		source: 'notes' | 'reactions';
	};
	keywords: RecapKeyword[];
	achievements: {
		inYear: RecapAchievementRow[];
		totalCount: number;
	};
	persona: {
		code: RecapPersonaCode;
	};
};

export type AggregateRecapInput = {
	year: number;
	tzOffsetMinutes: number;
	userId: string;
	userCreatedAt: Date;
	now: Date;
	notes: RecapNoteRow[];
	reactionsSent: RecapReactionSentRow[];
	loggedInDates: string[];
	achievements: RecapAchievementRow[];
	followersDelta: number;
	followingDelta: number;
	instanceLocalNotes: number;
	siteCorpus?: RecapSiteCorpus | null;
	prevYearCorpus?: RecapSiteCorpus | null;
};

function toLocalParts(date: Date, tzOffsetMinutes: number): { year: number; month: number; day: number; hour: number; dateKey: string } {
	const shifted = new Date(date.getTime() + tzOffsetMinutes * 60_000);
	const y = shifted.getUTCFullYear();
	const m = shifted.getUTCMonth();
	const d = shifted.getUTCDate();
	const h = shifted.getUTCHours();
	const dateKey = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
	return { year: y, month: m, day: d, hour: h, dateKey };
}

function parseLoggedInDateKey(raw: string): { year: number; month: number; dateKey: string } | null {
	const parts = raw.split(/[-/]/);
	if (parts.length !== 3) return null;
	const y = Number(parts[0]);
	const m = Number(parts[1]);
	const d = Number(parts[2]);
	if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
	if (m < 1 || m > 12 || d < 1 || d > 31) return null;
	return { year: y, month: m - 1, dateKey: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

function computeLongestStreak(dateKeys: Set<string>): number {
	if (dateKeys.size === 0) return 0;
	const sorted = [...dateKeys].sort();
	let best = 1;
	let cur = 1;
	for (let i = 1; i < sorted.length; i++) {
		const prev = Date.parse(`${sorted[i - 1]}T00:00:00Z`);
		const next = Date.parse(`${sorted[i]}T00:00:00Z`);
		if (next - prev === 86_400_000) {
			cur++;
			if (cur > best) best = cur;
		} else if (next > prev) {
			cur = 1;
		}
	}
	return best;
}

function pickChronotype(hourly: number[]): RecapChronotypeCode {
	const sumRange = (hrs: number[]) => hrs.reduce((acc, h) => acc + (hourly[h] ?? 0), 0);
	const total = hourly.reduce((acc, v) => acc + (v ?? 0), 0);
	if (total === 0) return 'eveningGlow';

	const midnight = sumRange([0, 1, 2, 3, 4]);
	const lateNight = sumRange([22, 23, 0, 1, 2, 3]);
	const dawn = sumRange([5, 6, 7, 8]);
	const morning = sumRange([6, 7, 8, 9, 10, 11]);
	const afternoon = sumRange([12, 13, 14, 15, 16]);
	const twilight = sumRange([17, 18, 19, 20]);
	const activeHoursCount = hourly.filter((v) => v > 0).length;
	const maxHourShare = Math.max(...hourly, 0) / total;

	if (midnight / total >= 0.28) return 'midnightDrifter';
	if (lateNight / total >= 0.34) return 'nightOwl';
	if (dawn / total >= 0.24) return 'dawnBrew';
	if (morning / total >= 0.38) return 'earlyBird';
	if (activeHoursCount >= 18 && maxHourShare < 0.14) return 'allDayAura';
	if (afternoon / total >= 0.36) return 'afternoonSip';
	if (twilight / total >= 0.32) return 'twilightRoast';
	return 'eveningGlow';
}

export function getYearChartQueryWindow(year: number, now: Date): { cursor: Date; amount: number; exactDays: number } {
	const yearStart = Date.UTC(year, 0, 1);
	const yearEndCap = Date.UTC(year, 11, 31);
	const nowDayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	const endDayUtc = Math.max(yearStart, Math.min(nowDayUtc, yearEndCap));
	const exactDays = Math.floor((endDayUtc - yearStart) / 86_400_000) + 1;
	// Request exactDays + 1 so Chart.getChartRaw's gt (computed from nextDay - (amount - 1)) covers Jan 1,
	// while cursor at endDay 00:00 UTC keeps lt at endDay 23:59:59.999 UTC (never leaking into year + 1).
	return { cursor: new Date(endDayUtc), amount: exactDays + 1, exactDays };
}

export function aggregateUserYearRecap(input: AggregateRecapInput): RecapStoredPayload {
	const { year, tzOffsetMinutes, userId, userCreatedAt, now } = input;

	// Hard privacy boundary: always exclude 'specified' (DM) notes regardless of caller query
	const safeNotes = input.notes.filter((n) => {
		if (n.visibility === 'specified') return false;
		const local = toLocalParts(n.createdAt, tzOffsetMinutes);
		return local.year === year;
	});

	const safeReactionsSent = input.reactionsSent.filter((r) => toLocalParts(r.createdAt, tzOffsetMinutes).year === year);

	const monthlyNotes = Array.from({ length: 12 }, () => 0);
	const monthlyActivity = Array.from({ length: 12 }, () => 0);
	const hourlyNotes = Array.from({ length: 24 }, () => 0);
	const hourlyActivity = Array.from({ length: 24 }, () => 0);

	const noteDayCounts = new Map<string, number>();
	const activityDayCounts = new Map<string, number>();
	const loggedInDayKeys = new Set<string>();

	for (const rawDate of input.loggedInDates) {
		const parsed = parseLoggedInDateKey(rawDate);
		if (!parsed || parsed.year !== year) continue;
		loggedInDayKeys.add(parsed.dateKey);
		monthlyActivity[parsed.month] = (monthlyActivity[parsed.month] ?? 0) + 1;
	}

	let normalNotes = 0;
	let replyNotes = 0;
	let renoteNotes = 0;
	let notesWithFiles = 0;
	let totalChars = 0;
	let longestNoteChars = 0;
	let clippedTotal = 0;
	let pollsCount = 0;
	const mediaBreakdown = { image: 0, video: 0, audio: 0, other: 0 };
	const federatedHosts = new Set<string>();

	const receivedReactionCounts = new Map<string, number>();
	const textEmojiCounts = new Map<string, number>();
	const partnerScoreFromNotes = new Map<string, number>();
	const highlightCandidates: { id: string; score: number; createdAt: number }[] = [];

	let receivedTotal = 0;

	for (const n of safeNotes) {
		const local = toLocalParts(n.createdAt, tzOffsetMinutes);
		monthlyNotes[local.month] = (monthlyNotes[local.month] ?? 0) + 1;
		monthlyActivity[local.month] = (monthlyActivity[local.month] ?? 0) + 1;
		hourlyNotes[local.hour] = (hourlyNotes[local.hour] ?? 0) + 1;
		hourlyActivity[local.hour] = (hourlyActivity[local.hour] ?? 0) + 1;

		noteDayCounts.set(local.dateKey, (noteDayCounts.get(local.dateKey) ?? 0) + 1);
		activityDayCounts.set(local.dateKey, (activityDayCounts.get(local.dateKey) ?? 0) + 1);

		const isPureRenote = n.renoteId != null && !n.text && (n.attachedFileTypes?.length ?? 0) === 0;
		if (n.replyId != null) replyNotes++;
		else if (isPureRenote) renoteNotes++;
		else normalNotes++;

		if (n.text) {
			const len = n.text.trim().length;
			totalChars += len;
			if (len > longestNoteChars) longestNoteChars = len;

			const emojiMatches = n.text.matchAll(/:([a-zA-Z0-9_+-]+):/g);
			for (const m of emojiMatches) {
				const name = m[1];
				if (name) textEmojiCounts.set(name, (textEmojiCounts.get(name) ?? 0) + 1);
			}
		}

		if (n.attachedFileTypes && n.attachedFileTypes.length > 0) {
			notesWithFiles++;
			for (const mime of n.attachedFileTypes) {
				if (mime.startsWith('image/')) mediaBreakdown.image++;
				else if (mime.startsWith('video/')) mediaBreakdown.video++;
				else if (mime.startsWith('audio/')) mediaBreakdown.audio++;
				else mediaBreakdown.other++;
			}
		}

		if (n.clippedCount > 0) clippedTotal += n.clippedCount;
		if (n.hasPoll) pollsCount++;

		if (n.replyUserHost) federatedHosts.add(n.replyUserHost.toLowerCase());
		if (n.renoteUserHost) federatedHosts.add(n.renoteUserHost.toLowerCase());

		if (n.replyUserId && n.replyUserId !== userId) {
			partnerScoreFromNotes.set(n.replyUserId, (partnerScoreFromNotes.get(n.replyUserId) ?? 0) + 3);
		}
		if (n.renoteUserId && n.renoteUserId !== userId) {
			partnerScoreFromNotes.set(n.renoteUserId, (partnerScoreFromNotes.get(n.renoteUserId) ?? 0) + 1);
		}
		if (n.mentions) {
			for (const uid of n.mentions) {
				if (uid && uid !== userId) {
					partnerScoreFromNotes.set(uid, (partnerScoreFromNotes.get(uid) ?? 0) + 2);
				}
			}
		}

		let noteReactTotal = 0;
		if (n.reactions) {
			for (const [key, count] of Object.entries(n.reactions)) {
				if (count > 0) {
					noteReactTotal += count;
					receivedTotal += count;
					receivedReactionCounts.set(key, (receivedReactionCounts.get(key) ?? 0) + count);
				}
			}
		}

		// Highlights strictly allow public/home non-pure-renote text notes
		if ((n.visibility === 'public' || n.visibility === 'home') && n.text && n.text.trim().length > 0 && !isPureRenote) {
			const score = noteReactTotal + n.renoteCount * 2 + n.repliesCount * 1.5;
			highlightCandidates.push({ id: n.id, score, createdAt: n.createdAt.getTime() });
		}
	}

	const sentReactionCounts = new Map<string, number>();
	const partnerScoreFromReactions = new Map<string, number>();
	for (const r of safeReactionsSent) {
		const local = toLocalParts(r.createdAt, tzOffsetMinutes);
		monthlyActivity[local.month] = (monthlyActivity[local.month] ?? 0) + 1;
		hourlyActivity[local.hour] = (hourlyActivity[local.hour] ?? 0) + 1;
		activityDayCounts.set(local.dateKey, (activityDayCounts.get(local.dateKey) ?? 0) + 1);

		sentReactionCounts.set(r.reaction, (sentReactionCounts.get(r.reaction) ?? 0) + 1);
		if (r.targetUserId && r.targetUserId !== userId) {
			partnerScoreFromReactions.set(r.targetUserId, (partnerScoreFromReactions.get(r.targetUserId) ?? 0) + 1);
		}
	}

	const totalNotes = safeNotes.length;
	const isLowActivity = totalNotes < 5;

	// Choose rhythm source: notes for regular users, combined activity for low-activity users
	const rhythmHourly = isLowActivity ? hourlyActivity : hourlyNotes;
	const rhythmSource: 'notes' | 'activity' = isLowActivity ? 'activity' : 'notes';

	let peakHour = 19;
	let secondaryPeakHour = 11;
	const sortedHours = rhythmHourly
		.map((v, h) => ({ h, v }))
		.sort((a, b) => b.v - a.v || a.h - b.h);
	if (sortedHours[0] && sortedHours[0].v > 0) peakHour = sortedHours[0].h;
	const secondPick = sortedHours.find((x) => Math.abs(x.h - peakHour) >= 3 && x.v > 0);
	if (secondPick) secondaryPeakHour = secondPick.h;

	const streakKeySet = isLowActivity
		? new Set<string>([...loggedInDayKeys, ...activityDayCounts.keys()])
		: new Set<string>(noteDayCounts.keys());
	const longestStreakDays = computeLongestStreak(streakKeySet);

	const busiestMap = isLowActivity ? activityDayCounts : noteDayCounts;
	let busiestDay: { dateKey: string; count: number } | null = null;
	for (const [dateKey, count] of busiestMap.entries()) {
		if (!busiestDay || count > busiestDay.count) {
			busiestDay = { dateKey, count };
		}
	}

	// Partners: combine notes interactions + reactions sent so 5-ring radar has rich coverage;
	// keep source = 'reactions' for quiet users with no note interactions
	const useReactionPartners = partnerScoreFromNotes.size === 0 && partnerScoreFromReactions.size > 0;
	const combinedPartnerScores = new Map<string, number>();
	if (useReactionPartners) {
		for (const [uid, score] of partnerScoreFromReactions.entries()) {
			combinedPartnerScores.set(uid, score);
		}
	} else {
		for (const [uid, score] of partnerScoreFromNotes.entries()) {
			combinedPartnerScores.set(uid, score);
		}
		for (const [uid, score] of partnerScoreFromReactions.entries()) {
			combinedPartnerScores.set(uid, (combinedPartnerScores.get(uid) ?? 0) + score);
		}
	}
	combinedPartnerScores.delete(userId);
	const topPartners = [...combinedPartnerScores.entries()]
		.filter(([uid]) => uid !== userId)
		.sort((a, b) => b[1] - a[1])
		.slice(0, 32) // Keep extra buffer so real-time block/mute filtering still fills all 5 orbit rings (16 users)
		.map(([uid, score]) => ({ userId: uid, score }));

	highlightCandidates.sort((a, b) => b.score - a.score || b.createdAt - a.createdAt);
	const topNoteIds = highlightCandidates.slice(0, 8).map((c) => c.id); // Keep buffer in case a note is deleted

	const topReceived = [...receivedReactionCounts.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, 5)
		.map(([reaction, count]) => ({ reaction, count }));

	const topSent = [...sentReactionCounts.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, 5)
		.map(([reaction, count]) => ({ reaction, count }));

	const topTextEmojis = [...textEmojiCounts.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, 5)
		.map(([name, count]) => ({ name, count }));

	// Limit keywords to public/home notes so default-enabled poster sharing never leaks followers-only vocabulary
	const publicHomeNotes = safeNotes.filter((n) => n.visibility === 'public' || n.visibility === 'home');
	const keywords = extractRecapKeywords(
		publicHomeNotes.map((n) => ({ text: n.text, tags: n.tags })),
		8,
		input.siteCorpus,
		input.prevYearCorpus,
	);

	const inYearAchievements = input.achievements
		.filter((a) => toLocalParts(new Date(a.unlockedAt), tzOffsetMinutes).year === year)
		.sort((a, b) => b.unlockedAt - a.unlockedAt);

	const chronotypeCode = pickChronotype(rhythmHourly);
	const companionDays = Math.max(1, Math.floor((now.getTime() - userCreatedAt.getTime()) / 86_400_000));

	const avgWrittenChars = totalChars / Math.max(1, normalNotes + replyNotes);
	const totalHourly = rhythmHourly.reduce((acc, v) => acc + (v ?? 0), 0);
	const sumHrs = (hrs: number[]) => hrs.reduce((acc, h) => acc + (rhythmHourly[h] ?? 0), 0);
	const lateNightShare = totalHourly > 0 ? sumHrs([22, 23, 0, 1, 2, 3]) / totalHourly : 0;
	const morningShare = totalHourly > 0 ? sumHrs([5, 6, 7, 8, 9, 10, 11]) / totalHourly : 0;

	let personaCode: RecapPersonaCode = 'steadySipper';
	if (isLowActivity) {
		personaCode = safeReactionsSent.length >= 30 ? 'silentCheerleader' : 'quietObserver';
	} else {
		const normalRatio = normalNotes / totalNotes;
		const replyRatio = replyNotes / totalNotes;
		const renoteRatio = renoteNotes / totalNotes;
		const fileRatio = notesWithFiles / totalNotes;
		const avgReceived = receivedTotal / totalNotes;
		const sentPerNote = safeReactionsSent.length / totalNotes;
		const activeDaysCount = noteDayCounts.size;

		// Score each qualifying trait by how strongly it stands out, so no single early rule monopolizes active users.
		const candidates: { code: RecapPersonaCode; score: number }[] = [];

		if (notesWithFiles >= 12 && fileRatio >= 0.42) {
			candidates.push({ code: 'visualCurator', score: Math.min(2.2, (fileRatio / 0.42) * 1.05) });
		}
		if ((normalNotes + replyNotes) >= 5 && avgWrittenChars >= 160 && longestNoteChars >= 500) {
			candidates.push({ code: 'longformWriter', score: Math.min(2.2, (avgWrittenChars / 160) * 1.05) });
		}
		if (renoteNotes >= 20 && renoteRatio >= 0.48) {
			candidates.push({ code: 'renoteCurator', score: Math.min(2.2, (renoteRatio / 0.48) * 1.05) });
		}
		if (federatedHosts.size >= 35 && (federatedHosts.size / Math.max(10, totalNotes)) >= 0.08) {
			candidates.push({ code: 'federationVoyager', score: Math.min(1.95, (federatedHosts.size / 35) * 0.95) });
		}
		if (longestStreakDays >= 60 || activeDaysCount >= 240) {
			candidates.push({ code: 'streakKeeper', score: Math.min(1.75, Math.max(longestStreakDays / 60, activeDaysCount / 240) * 0.9) });
		}
		if ((chronotypeCode === 'midnightDrifter' || chronotypeCode === 'nightOwl') && normalRatio >= 0.35 && lateNightShare >= 0.34) {
			candidates.push({ code: 'nightCreator', score: Math.min(2.1, (lateNightShare / 0.34) * 1.05) });
		}
		if ((chronotypeCode === 'dawnBrew' || chronotypeCode === 'earlyBird') && normalRatio >= 0.35 && morningShare >= 0.34) {
			candidates.push({ code: 'dawnRoaster', score: Math.min(2.1, (morningShare / 0.34) * 1.05) });
		}
		if (receivedTotal >= 120 && avgReceived >= 5) {
			candidates.push({ code: 'popularBarista', score: Math.min(2.1, (avgReceived / 5) * 1.0) });
		}
		if (replyNotes >= 15 && replyRatio >= 0.38) {
			candidates.push({ code: 'socialSpark', score: Math.min(2.1, (replyRatio / 0.38) * 1.05) });
		}
		if (safeReactionsSent.length >= 150 && sentPerNote >= 3) {
			candidates.push({ code: 'reactionAlchemist', score: Math.min(2.0, (sentPerNote / 3) * 1.0) });
		}
		if (normalNotes >= 25 && normalRatio >= 0.65) {
			candidates.push({ code: 'originalRoaster', score: Math.min(1.65, (normalRatio / 0.65) * 0.92) });
		}

		candidates.sort((a, b) => b.score - a.score);
		if (candidates[0]) {
			personaCode = candidates[0].code;
		}
	}

	const instanceSharePercent = input.instanceLocalNotes > 0
		? Math.round((totalNotes / input.instanceLocalNotes) * 10_000) / 100
		: 0;

	return {
		schemaVersion: 8,
		year,
		tzOffsetMinutes,
		isLowActivity,
		companionDays,
		overview: {
			totalNotes,
			normalNotes,
			replyNotes,
			renoteNotes,
			notesWithFiles,
			totalChars,
			longestNoteChars,
			activeDays: noteDayCounts.size,
			loggedInDays: loggedInDayKeys.size,
			monthlyNotes,
			monthlyActivity,
			mediaBreakdown,
			clippedTotal,
			pollsCount,
			federatedHostsCount: federatedHosts.size,
			instanceLocalNotes: input.instanceLocalNotes,
			instanceSharePercent,
		},
		rhythm: {
			hourlyActivity: rhythmHourly,
			peakHour,
			secondaryPeakHour,
			longestStreakDays,
			busiestDay,
			source: rhythmSource,
			chronotypeCode,
		},
		reactions: {
			receivedTotal,
			sentTotal: safeReactionsSent.length,
			topReceived,
			topSent,
			topTextEmojis,
		},
		highlights: {
			topNoteIds,
		},
		social: {
			topPartners,
			followersDelta: input.followersDelta,
			followingDelta: input.followingDelta,
			source: useReactionPartners ? 'reactions' : 'notes',
		},
		keywords,
		achievements: {
			inYear: inYearAchievements.slice(0, 6),
			totalCount: input.achievements.length,
		},
		persona: {
			code: personaCode,
		},
	};
}
