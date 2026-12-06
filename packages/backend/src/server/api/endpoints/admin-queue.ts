/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL } from 'node:url';
import { QUEUE_TYPES } from '@/core/QueueService.js';
import { p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';

export const adminQueueEndpoints = {
	'admin/queue/clear': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:queue',
	}, p.obj({
		queue: p.en(QUEUE_TYPES),
		state: p.en(['*', 'completed', 'wait', 'active', 'paused', 'prioritized', 'delayed', 'failed']),
	}, ['queue', 'state']), async (ps, me, ctx) => {
		ctx.queueService.queueClear(ps.queue, ps.state);

		ctx.moderationLogService.log(me, 'clearQueue');
	}),
	'admin/queue/deliver-delayed': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:queue',
		res: s.arr({
			type: 'array',
			optional: false,
			nullable: false,
			prefixItems: [{ type: 'string' }, { type: 'number' }],
			unevaluatedItems: false,
		}, { example: [['example.com', 12]] }),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const jobs = await ctx.deliverQueue.getJobs(['delayed']);

		const counts = new Map<string, number>();

		for (const job of jobs) {
			const host = new URL(job.data.to).host;
			counts.set(host, (counts.get(host) ?? 0) + 1);
		}

		const res = [...counts.entries()].sort((a, b) => b[1] - a[1]);

		return res;
	}),
	'admin/queue/inbox-delayed': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:queue',
		res: s.arr({
			type: 'array',
			optional: false,
			nullable: false,
			prefixItems: [{ type: 'string' }, { type: 'number' }],
			unevaluatedItems: false,
		}, { example: [['example.com', 12]] }),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const jobs = await ctx.inboxQueue.getJobs(['delayed']);

		const counts = new Map<string, number>();

		for (const job of jobs) {
			const host = new URL(job.data.signature.keyId).host;
			counts.set(host, (counts.get(host) ?? 0) + 1);
		}

		const res = [...counts.entries()].sort((a, b) => b[1] - a[1]);

		return res;
	}),
	'admin/queue/jobs': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:queue',
		res: s.arr({ optional: false, nullable: false, ref: 'QueueJob' }),
	}, p.obj({
		queue: p.en(QUEUE_TYPES),
		state: p.arr(p.en(['active', 'wait', 'delayed', 'completed', 'failed'])),
		search: p.str(),
	}, ['queue', 'state']), async (ps, _me, ctx) => {
		return ctx.queueService.queueGetJobs(ps.queue, ps.state, ps.search);
	}),
	'admin/queue/pause': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:queue',
	}, p.obj({ queue: p.en(QUEUE_TYPES) }, ['queue']), async (ps, me, ctx) => {
		await ctx.queueService.queuePause(ps.queue);

		ctx.moderationLogService.log(me, 'pauseQueue');
	}),
	'admin/queue/promote-jobs': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:queue',
	}, p.obj({ queue: p.en(QUEUE_TYPES) }, ['queue']), async (ps, me, ctx) => {
		ctx.queueService.queuePromoteJobs(ps.queue);

		ctx.moderationLogService.log(me, 'promoteQueue');
	}),
	'admin/queue/queue-stats': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:queue',
		res: s.obj({
			name: s.en(QUEUE_TYPES),
			qualifiedName: s.str(),
			counts: s.rec({ type: 'number' }),
			isPaused: s.bool(),
			metrics: s.obj({
				completed: { optional: false, nullable: false, ref: 'QueueMetrics' },
				failed: { optional: false, nullable: false, ref: 'QueueMetrics' },
			}),
			db: s.obj({
				version: s.str(),
				mode: s.en(['cluster', 'standalone', 'sentinel']),
				runId: s.str(),
				processId: s.str(),
				port: s.num(),
				os: s.str(),
				uptime: s.num(),
				memory: s.obj({ total: s.num(), used: s.num(), fragmentationRatio: s.num(), peak: s.num() }),
				clients: s.obj({ blocked: s.num(), connected: s.num() }),
			}),
		}),
	}, p.obj({ queue: p.en(QUEUE_TYPES) }, ['queue']), async (ps, _me, ctx) => {
		return ctx.queueService.queueGetQueue(ps.queue);
	}),
	'admin/queue/queues': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:queue',
		res: s.arr(s.obj({
			name: s.en(QUEUE_TYPES),
			counts: s.rec({ type: 'number' }),
			isPaused: s.bool(),
			metrics: s.obj({
				completed: { optional: false, nullable: false, ref: 'QueueMetrics' },
				failed: { optional: false, nullable: false, ref: 'QueueMetrics' },
			}),
		})),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		return ctx.queueService.queueGetQueues();
	}),
	'admin/queue/remove-job': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:queue',
	}, p.obj({ queue: p.en(QUEUE_TYPES), jobId: p.str() }, ['queue', 'jobId']), async (ps, _me, ctx) => {
		ctx.queueService.queueRemoveJob(ps.queue, ps.jobId);
	}),
	'admin/queue/resume': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:queue',
	}, p.obj({ queue: p.en(QUEUE_TYPES) }, ['queue']), async (ps, me, ctx) => {
		await ctx.queueService.queueResume(ps.queue);

		ctx.moderationLogService.log(me, 'resumeQueue');
	}),
	'admin/queue/retry-job': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:queue',
	}, p.obj({ queue: p.en(QUEUE_TYPES), jobId: p.str() }, ['queue', 'jobId']), async (ps, _me, ctx) => {
		ctx.queueService.queueRetryJob(ps.queue, ps.jobId);
	}),
	'admin/queue/show-job-logs': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:queue',
		res: s.arr(s.str()),
	}, p.obj({ queue: p.en(QUEUE_TYPES), jobId: p.str() }, ['queue', 'jobId']), async (ps, _me, ctx) => {
		return ctx.queueService.queueGetJobLogs(ps.queue, ps.jobId);
	}),
	'admin/queue/show-job': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:queue',
		res: { optional: false, nullable: false, ref: 'QueueJob' },
	}, p.obj({ queue: p.en(QUEUE_TYPES), jobId: p.str() }, ['queue', 'jobId']), async (ps, _me, ctx) => {
		return ctx.queueService.queueGetJob(ps.queue, ps.jobId);
	}),
	'admin/queue/stats': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:queue',
		res: s.obj({
			deliver: { optional: false, nullable: false, ref: 'QueueCount' },
			inbox: { optional: false, nullable: false, ref: 'QueueCount' },
			db: { optional: false, nullable: false, ref: 'QueueCount' },
			objectStorage: { optional: false, nullable: false, ref: 'QueueCount' },
		}),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const deliverJobCounts = await ctx.deliverQueue.getJobCounts();
		const inboxJobCounts = await ctx.inboxQueue.getJobCounts();
		const dbJobCounts = await ctx.dbQueue.getJobCounts();
		const objectStorageJobCounts = await ctx.objectStorageQueue.getJobCounts();

		return {
			deliver: deliverJobCounts,
			inbox: inboxJobCounts,
			db: dbJobCounts,
			objectStorage: objectStorageJobCounts,
		};
	}),
};
