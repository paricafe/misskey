/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { isReply } from '@/misc/is-reply.js';
import type { MiNote } from '@/models/Note.js';

export type FanoutTimelineName = (
	| `homeTimeline:${string}`
	| `homeTimelineWithFiles:${string}`
	| `localTimeline`
	| `localTimelineWithFiles`
	| `localTimelineWithReplies`
	| `localTimelineWithReplyTo:${string}`

	| `antennaTimeline:${string}`

	| `userTimeline:${string}`
	| `userTimelineWithFiles:${string}`
	| `userTimelineWithReplies:${string}`
	| `userTimelineWithChannel:${string}`

	| `userListTimeline:${string}`
	| `userListTimelineWithFiles:${string}`

	| `channelTimeline:${string}`

	| `roleTimeline:${string}`
);

@Injectable()
export class FanoutTimelineService {
	constructor(
		@Inject(DI.redisForTimelines)
		private redisForTimelines: Redis.Redis,

		private idService: IdService,
	) {
	}

	@bindThis
	public push(tl: FanoutTimelineName, id: string, maxlen: number, pipeline: Redis.ChainableCommander) {
		if (this.idService.parse(id).date.getTime() > Date.now() - 1000 * 60 * 3) {
			pipeline.lpush('list:' + tl, id);
			if (Math.random() < 0.1) {
				pipeline.ltrim('list:' + tl, 0, maxlen - 1);
			}
		} else {
			this.redisForTimelines.lindex('list:' + tl, -1).then(lastId => {
				if (lastId == null || (this.idService.parse(id).date.getTime() > this.idService.parse(lastId).date.getTime())) {
					this.redisForTimelines.lpush('list:' + tl, id);
				} else {
					Promise.resolve();
				}
			});
		}
	}

	@bindThis
	public get(name: FanoutTimelineName, untilId?: string | null, sinceId?: string | null) {
		const descCompare = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0);
		const ascCompare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

		if (untilId && sinceId) {
			return this.redisForTimelines.lrange('list:' + name, 0, -1)
				.then(ids => ids.filter(id => id < untilId && id > sinceId).sort(descCompare));
		} else if (untilId) {
			return this.redisForTimelines.lrange('list:' + name, 0, -1)
				.then(ids => ids.filter(id => id < untilId).sort(descCompare));
		} else if (sinceId) {
			return this.redisForTimelines.lrange('list:' + name, 0, -1)
				.then(ids => ids.filter(id => id > sinceId).sort(ascCompare));
		} else {
			return this.redisForTimelines.lrange('list:' + name, 0, -1)
				.then(ids => ids.sort(descCompare));
		}
	}

	@bindThis
	public getMulti(name: FanoutTimelineName[], untilId?: string | null, sinceId?: string | null): Promise<string[][]> {
		const descCompare = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0);
		const ascCompare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

		const pipeline = this.redisForTimelines.pipeline();
		for (const n of name) {
			pipeline.lrange('list:' + n, 0, -1);
		}
		return pipeline.exec().then(res => {
			if (res == null) return [];
			const tls = res.map(r => r[1] as string[]);
			return tls.map(ids =>
				(untilId && sinceId)
					? ids.filter(id => id < untilId && id > sinceId).sort(descCompare)
					: untilId
						? ids.filter(id => id < untilId).sort(descCompare)
						: sinceId
							? ids.filter(id => id > sinceId).sort(ascCompare)
							: ids.sort(descCompare),
			);
		});
	}

	@bindThis
	public purge(name: FanoutTimelineName) {
		return this.redisForTimelines.del('list:' + name);
	}

	@bindThis
	public async upsert(tl: FanoutTimelineName, id: string, maxlen: number): Promise<void> {
		const key = 'list:' + tl;
		await this.redisForTimelines.lrem(key, 0, id);
		const idTime = this.idService.parse(id).date.getTime();
		if (idTime > Date.now() - 1000 * 60 * 3) {
			const pipeline = this.redisForTimelines.pipeline();
			pipeline.lpush(key, id);
			if (Math.random() < 0.1) pipeline.ltrim(key, 0, maxlen - 1);
			await pipeline.exec();
			return;
		}
		const lastId = await this.redisForTimelines.lindex(key, -1);
		if (lastId == null || idTime > this.idService.parse(lastId).date.getTime()) {
			await this.redisForTimelines.lpush(key, id);
			await this.redisForTimelines.ltrim(key, 0, maxlen - 1);
		}
	}

	@bindThis
	public remove(name: FanoutTimelineName, id: string) {
		return this.redisForTimelines.lrem('list:' + name, 0, id);
	}
}

export function resolveNoteFanoutTargets(params: {
	note: Pick<MiNote, 'userId' | 'userHost' | 'channelId' | 'visibility' | 'visibleUserIds' | 'replyUserId' | 'replyUserHost'>;
	authorId: string;
	channelFollowerIds?: readonly string[];
	followings?: readonly { followerId: string; withReplies: boolean }[];
	memberships?: readonly { userListId: string; userListUserId: string; withReplies: boolean }[];
}): {
	homeUserIds: string[];
	userListIds: string[];
	includeLocalTimeline: boolean;
} {
	const { note, authorId, channelFollowerIds = [], followings = [], memberships = [] } = params;
	if (note.channelId != null) {
		const targetHomeIds = new Set<string>(channelFollowerIds);
		const broadcastPublic = note.visibility === 'public';
		if (broadcastPublic) {
			if (note.userHost == null) targetHomeIds.add(authorId);
			for (const f of followings) {
				if (isReply(note, f.followerId) && !f.withReplies) continue;
				targetHomeIds.add(f.followerId);
			}
		}
		return {
			homeUserIds: [...targetHomeIds],
			userListIds: [],
			includeLocalTimeline: broadcastPublic && note.userHost == null,
		};
	}

	const filteredMemberships = note.visibility === 'followers'
		? (() => {
			const followerIds = new Set(followings.map(f => f.followerId));
			return memberships.filter(x => x.userListUserId === authorId || followerIds.has(x.userListUserId));
		})()
		: memberships;

	const homeIds = new Set<string>();
	for (const f of followings) {
		if (note.visibility === 'specified' && !note.visibleUserIds.includes(f.followerId)) continue;
		if (isReply(note, f.followerId) && !f.withReplies) continue;
		homeIds.add(f.followerId);
	}
	if (note.userHost == null && (note.visibility !== 'specified' || !note.visibleUserIds.includes(authorId))) {
		homeIds.add(authorId);
	}

	const userListIds: string[] = [];
	for (const m of filteredMemberships) {
		if (note.visibility === 'specified' && note.userId !== m.userListUserId && !note.visibleUserIds.includes(m.userListUserId)) continue;
		if (isReply(note, m.userListUserId) && !m.withReplies) continue;
		userListIds.push(m.userListId);
	}

	return {
		homeUserIds: [...homeIds],
		userListIds,
		includeLocalTimeline: note.visibility === 'public' && note.userHost == null,
	};
}
