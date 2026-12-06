/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { Brackets } from 'typeorm';
import { QueryService } from './QueryService.js';

function createFakeRepo(table: string) {
	const createQueryBuilder = vi.fn((alias: string) => {
		const wheres: string[] = [];
		let selectCol = '';
		const qb: any = {
			select: (c: string) => { selectCol = c; return qb; },
			where: (c: string) => { wheres.push(c); return qb; },
			andWhere: (c: string) => { wheres.push(c); return qb; },
			getQuery: () => `SELECT ${selectCol} FROM ${table} ${alias} WHERE ${wheres.join(' AND ')}`,
			getParameters: () => ({}),
		};
		return qb;
	});

	return {
		metadata: { targetName: table },
		createQueryBuilder,
	};
}

function renderCondition(cond: any): string {
	if (typeof cond === 'string') return cond;
	if (cond instanceof Brackets && typeof cond.whereFactory === 'function') {
		const parts: string[] = [];
		const sub: any = {
			where: (c: any) => { parts.push(renderCondition(c)); return sub; },
			andWhere: (c: any) => { parts.push(`AND ${renderCondition(c)}`); return sub; },
			orWhere: (c: any) => { parts.push(`OR ${renderCondition(c)}`); return sub; },
		};
		cond.whereFactory(sub);
		return `(${parts.join(' ')})`;
	}
	return String(cond);
}

function createHarness(blockedHosts: string[] = []) {
	const repos = {
		userProfile: createFakeRepo('user_profile'),
		following: createFakeRepo('following'),
		channelFollowing: createFakeRepo('channel_following'),
		blocking: createFakeRepo('blocking'),
		noteThreadMuting: createFakeRepo('note_thread_muting'),
		muting: createFakeRepo('muting'),
		renoteMuting: createFakeRepo('renote_muting'),
	};

	const qs = new QueryService(
		repos.userProfile as any,
		repos.following as any,
		repos.channelFollowing as any,
		repos.blocking as any,
		repos.noteThreadMuting as any,
		repos.muting as any,
		repos.renoteMuting as any,
		{ ugcVisibilityForVisitor: 'all', blockedHosts } as any,
		{ gen: (t: number) => String(t) } as any,
	);

	const clauses: string[] = [];
	const params: Record<string, unknown> = {};
	const q: any = {
		alias: 'note',
		andWhere: (cond: any, inlineParams?: Record<string, unknown>) => {
			clauses.push(renderCondition(cond));
			if (inlineParams) Object.assign(params, inlineParams);
			return q;
		},
		setParameters: (nextParams: Record<string, unknown>) => {
			Object.assign(params, nextParams);
			return q;
		},
	};

	return { qs, q, clauses, params, repos };
}

describe('QueryService NoteFilterContext optimization', () => {
	test('emits zero subqueries, jsonb casts, or blocked-host clauses when NoteFilterContext and blockedHosts are empty', () => {
		const { qs, q, clauses, repos } = createHarness([]);
		const ctx = {
			mutedUserIds: new Set<string>(),
			blockedByUserIds: new Set<string>(),
			renoteMutedUserIds: new Set<string>(),
			mutedInstances: [] as string[],
			followingUserIds: [] as string[],
		};

		qs.generateVisibilityQuery(q, { id: 'me' } as any, { followingUserIds: ctx.followingUserIds });
		qs.generateBaseNoteFilteringQuery(q, { id: 'me' } as any, { filterContext: ctx });
		qs.generateMutedUserRenotesQueryForNotes(q, { id: 'me' } as any, { renoteMutedUserIds: ctx.renoteMutedUserIds });
		qs.generateBlockedHostQueryForNote(q);

		const sql = clauses.join(' AND ');
		expect((sql.match(/SELECT /g) ?? []).length).toBe(0);
		expect((sql.match(/::jsonb \?/g) ?? []).length).toBe(0);
		expect(repos.blocking.createQueryBuilder).not.toHaveBeenCalled();
		expect(repos.muting.createQueryBuilder).not.toHaveBeenCalled();
		expect(repos.renoteMuting.createQueryBuilder).not.toHaveBeenCalled();
		expect(repos.following.createQueryBuilder).not.toHaveBeenCalled();
		expect(repos.userProfile.createQueryBuilder).not.toHaveBeenCalled();
		expect(sql).not.toContain('userHost');
	});

	test('inlines array predicates up to INLINE_FILTER_LIMIT=500 with zero SQL subqueries', () => {
		const { qs, q, clauses, params, repos } = createHarness(['bad.example']);
		const ctx = {
			mutedUserIds: new Set(Array.from({ length: 500 }, (_, i) => `m${i}`)),
			blockedByUserIds: new Set(Array.from({ length: 500 }, (_, i) => `b${i}`)),
			renoteMutedUserIds: new Set(Array.from({ length: 500 }, (_, i) => `r${i}`)),
			mutedInstances: ['mute1.example', 'mute2.example'],
			followingUserIds: Array.from({ length: 500 }, (_, i) => `f${i}`),
		};

		qs.generateVisibilityQuery(q, { id: 'me' } as any, { followingUserIds: ctx.followingUserIds });
		qs.generateBaseNoteFilteringQuery(q, { id: 'me' } as any, { filterContext: ctx });
		qs.generateMutedUserRenotesQueryForNotes(q, { id: 'me' } as any, { renoteMutedUserIds: ctx.renoteMutedUserIds });
		qs.generateBlockedHostQueryForNote(q);

		const sql = clauses.join(' AND ');
		expect((sql.match(/SELECT /g) ?? []).length).toBe(0);
		expect(sql).toMatch(/!= ALL\(:[a-zA-Z0-9_]+::varchar\[\]\)/);
		expect(sql).toMatch(/= ANY\(:[a-zA-Z0-9_]+::varchar\[\]\)/);
		expect(repos.blocking.createQueryBuilder).not.toHaveBeenCalled();
		expect(repos.muting.createQueryBuilder).not.toHaveBeenCalled();
		expect(repos.renoteMuting.createQueryBuilder).not.toHaveBeenCalled();
		expect(repos.following.createQueryBuilder).not.toHaveBeenCalled();
		expect(Object.values(params).some(v => Array.isArray(v) && v.length === 500)).toBe(true);
	});

	test('falls back to SQL subqueries when sets exceed 500 items', () => {
		const { qs, q, clauses, repos } = createHarness([]);
		const ctx = {
			mutedUserIds: new Set(Array.from({ length: 501 }, (_, i) => `m${i}`)),
			blockedByUserIds: new Set(Array.from({ length: 501 }, (_, i) => `b${i}`)),
			renoteMutedUserIds: new Set(Array.from({ length: 501 }, (_, i) => `r${i}`)),
			mutedInstances: Array.from({ length: 501 }, (_, i) => `inst${i}.example`),
			followingUserIds: Array.from({ length: 501 }, (_, i) => `f${i}`),
		};

		qs.generateVisibilityQuery(q, { id: 'me' } as any, { followingUserIds: ctx.followingUserIds });
		qs.generateBaseNoteFilteringQuery(q, { id: 'me' } as any, { filterContext: ctx });
		qs.generateMutedUserRenotesQueryForNotes(q, { id: 'me' } as any, { renoteMutedUserIds: ctx.renoteMutedUserIds });

		const sql = clauses.join(' AND ');
		expect((sql.match(/SELECT /g) ?? []).length).toBeGreaterThan(0);
		expect(repos.blocking.createQueryBuilder).toHaveBeenCalled();
		expect(repos.muting.createQueryBuilder).toHaveBeenCalled();
		expect(repos.renoteMuting.createQueryBuilder).toHaveBeenCalled();
		expect(repos.following.createQueryBuilder).toHaveBeenCalled();
		expect(repos.userProfile.createQueryBuilder).toHaveBeenCalled();
	});
});
