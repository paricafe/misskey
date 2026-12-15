/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';

const recapHighlightSchema = s.obj({
	id: s.id(),
	createdAt: s.date(),
	text: s.str(),
	cw: s.strN(),
	url: s.str(),
	reactionsCount: s.int(),
	renoteCount: s.int(),
	repliesCount: s.int(),
});

const recapPartnerSchema = s.obj({
	id: s.id(),
	name: s.str(),
	username: s.str(),
	host: s.strN(),
	handle: s.str(),
	avatarUrl: s.strN(),
	score: s.int(),
});

const recapPayloadSchema = s.obj({
	year: s.int(),
	isLowActivity: s.bool(),
	companionDays: s.int(),
	user: s.obj({
		id: s.id(),
		name: s.str(),
		username: s.str(),
		handle: s.str(),
		avatarUrl: s.strN(),
		followersCount: s.int(),
		followingCount: s.int(),
		notesCount: s.int(),
	}),
	instance: s.obj({
		name: s.str(),
		host: s.str(),
		iconUrl: s.strN(),
		localNotes: s.int(),
		sharePercent: s.num(),
	}),
	overview: s.obj({
		totalNotes: s.int(),
		normalNotes: s.int(),
		replyNotes: s.int(),
		renoteNotes: s.int(),
		notesWithFiles: s.int(),
		totalChars: s.int(),
		longestNoteChars: s.int(),
		activeDays: s.int(),
		loggedInDays: s.int(),
		monthlyNotes: s.arr(s.int()),
		monthlyActivity: s.arr(s.int()),
		mediaBreakdown: s.obj({
			image: s.int(),
			video: s.int(),
			audio: s.int(),
			other: s.int(),
		}),
		clippedTotal: s.int(),
		pollsCount: s.int(),
		federatedHostsCount: s.int(),
		instanceLocalNotes: s.int(),
		instanceSharePercent: s.num(),
	}),
	rhythm: s.obj({
		hourlyActivity: s.arr(s.int()),
		peakHour: s.int(),
		secondaryPeakHour: s.int(),
		longestStreakDays: s.int(),
		busiestDay: {
			type: 'object' as const,
			nullable: true,
			optional: false,
			properties: {
				dateKey: s.str(),
				count: s.int(),
			},
			required: ['dateKey', 'count'] as const,
		},
		source: s.en(['notes', 'activity'] as const),
		chronotypeCode: s.en([
			'midnightDrifter',
			'nightOwl',
			'dawnBrew',
			'earlyBird',
			'afternoonSip',
			'twilightRoast',
			'allDayAura',
			'eveningGlow',
			'dayWalker',
		] as const),
	}),
	reactions: s.obj({
		receivedTotal: s.int(),
		sentTotal: s.int(),
		topReceived: s.arr(s.obj({ reaction: s.str(), count: s.int() })),
		topSent: s.arr(s.obj({ reaction: s.str(), count: s.int() })),
		topTextEmojis: s.arr(s.obj({ name: s.str(), count: s.int() })),
	}),
	emojiUrls: {
		type: 'object' as const,
		optional: false,
		nullable: false,
		additionalProperties: { type: 'string' as const },
	},
	highlights: s.arr(recapHighlightSchema),
	social: s.obj({
		topPartners: s.arr(recapPartnerSchema),
		followersDelta: s.int(),
		followingDelta: s.int(),
		source: s.en(['notes', 'reactions'] as const),
	}),
	keywords: s.arr(s.obj({
		word: s.str(),
		df: s.int(),
		kind: s.en(['phrase', 'word'] as const),
	})),
	achievements: s.obj({
		inYear: s.arr(s.obj({ name: s.str(), unlockedAt: s.num() })),
		totalCount: s.int(),
	}),
	persona: s.obj({
		code: s.en([
			'quietObserver',
			'silentCheerleader',
			'visualCurator',
			'longformWriter',
			'renoteCurator',
			'federationVoyager',
			'streakKeeper',
			'nightCreator',
			'dawnRoaster',
			'popularBarista',
			'socialSpark',
			'reactionAlchemist',
			'originalRoaster',
			'steadySipper',
		] as const),
	}),
});

export const iRecapEndpoints = {
	'i/recap/available': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'read:account',
		res: s.obj({
			enabled: s.bool(),
			defaultYear: s.intN(),
			years: s.arr(s.int()),
			readyYears: s.arr(s.int()),
		}),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		return await ctx.recapService.getAvailability(me);
	}),

	'i/recap/show': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'read:account',
		limit: { duration: ms('1minute'), max: 20 },
		res: s.obj({
			status: s.en(['pending', 'ready', 'failed'] as const),
			year: s.int(),
			generatedAt: s.strN(),
			cutoffAt: s.strN(),
			canRefresh: s.bool(),
			recap: {
				...recapPayloadSchema,
				optional: false,
				nullable: true,
			},
		}),
	}, p.obj({
		year: p.int({ minimum: 2015, maximum: 2100 }),
		tzOffsetMinutes: p.int({ minimum: -720, maximum: 840, default: 0 }),
		refresh: p.bool({ default: false }),
	}, []), async (ps, me, ctx) => {
		return await ctx.recapService.getRecap(me, {
			year: ps.year,
			tzOffsetMinutes: ps.tzOffsetMinutes,
			refresh: ps.refresh,
		});
	}),
};
