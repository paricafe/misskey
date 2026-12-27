/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import type { MiGalleryPost, MiNote, MiUser } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';

const GLOBAL_NOTES_RANKING_WINDOW = 1000 * 60 * 60 * 24 * 3;
export const GALLERY_POSTS_RANKING_WINDOW = 1000 * 60 * 60 * 24 * 3;
const PER_USER_NOTES_RANKING_WINDOW = 1000 * 60 * 60 * 24 * 7;
const HASHTAG_RANKING_WINDOW = 1000 * 60 * 60 * 48;

const featuredEpoc = new Date('2023-01-01T00:00:00Z').getTime();

@Injectable()
export class FeaturedService {
	constructor(@Inject(DI.redis) private redisClient: Redis.Redis) {}

	@bindThis
	private getCurrentWindow(windowRange: number): number {
		return Math.floor((Date.now() - featuredEpoc) / windowRange);
	}

	@bindThis
	private async updateRankingOf(name: string, windowRange: number, element: string, score = 1): Promise<void> {
		const key = `${name}:${this.getCurrentWindow(windowRange)}`;
		const tx = this.redisClient.multi();
		tx.zincrby(key, score, element);
		tx.expire(key, (windowRange * 3) / 1000, 'NX');
		await tx.exec();
	}

	@bindThis
	private async getRankingOf(name: string, windowRange: number, threshold: number): Promise<string[]> {
		const currentWindow = this.getCurrentWindow(windowRange);
		const pipe = this.redisClient.pipeline();
		pipe.zrange(`${name}:${currentWindow}`, 0, threshold, 'REV', 'WITHSCORES');
		pipe.zrange(`${name}:${currentWindow - 1}`, 0, threshold, 'REV', 'WITHSCORES');
		const [cur, prev] = await pipe.exec().then(res => res ? res.map(r => (r[1] ?? []) as string[]) : [[], []]);

		const ranking = new Map<string, number>();
		for (let i = 0; i < cur.length; i += 2) ranking.set(cur[i], parseInt(cur[i + 1], 10));
		for (let i = 0; i < prev.length; i += 2) {
			const id = prev[i];
			const score = parseInt(prev[i + 1], 10);
			const exist = ranking.get(id);
			ranking.set(id, exist != null ? (exist + score) / 2 : score);
		}
		return Array.from(ranking.keys());
	}

	@bindThis
	private async removeFromRanking(name: string, windowRange: number, element: string): Promise<void> {
		const currentWindow = this.getCurrentWindow(windowRange);
		const pipe = this.redisClient.pipeline();
		pipe.zrem(`${name}:${currentWindow}`, element);
		pipe.zrem(`${name}:${currentWindow - 1}`, element);
		await pipe.exec();
	}

	@bindThis
	public updateGlobalNotesRanking(noteId: MiNote['id'], score = 1): Promise<void> {
		return this.updateRankingOf('featuredGlobalNotesRanking', GLOBAL_NOTES_RANKING_WINDOW, noteId, score);
	}

	@bindThis
	public updateGalleryPostsRanking(galleryPostId: MiGalleryPost['id'], score = 1): Promise<void> {
		return this.updateRankingOf('featuredGalleryPostsRanking', GALLERY_POSTS_RANKING_WINDOW, galleryPostId, score);
	}

	@bindThis
	public updateInChannelNotesRanking(channelId: MiNote['channelId'], noteId: MiNote['id'], score = 1): Promise<void> {
		return this.updateRankingOf(`featuredInChannelNotesRanking:${channelId}`, GLOBAL_NOTES_RANKING_WINDOW, noteId, score);
	}

	@bindThis
	public updatePerUserNotesRanking(userId: MiUser['id'], noteId: MiNote['id'], score = 1): Promise<void> {
		return this.updateRankingOf(`featuredPerUserNotesRanking:${userId}`, PER_USER_NOTES_RANKING_WINDOW, noteId, score);
	}

	@bindThis
	public updateHashtagsRanking(hashtag: string, score = 1): Promise<void> {
		return this.updateRankingOf('featuredHashtagsRanking', HASHTAG_RANKING_WINDOW, hashtag, score);
	}

	@bindThis
	public getGlobalNotesRanking(threshold: number): Promise<MiNote['id'][]> {
		return this.getRankingOf('featuredGlobalNotesRanking', GLOBAL_NOTES_RANKING_WINDOW, threshold);
	}

	@bindThis
	public getGalleryPostsRanking(threshold: number): Promise<MiGalleryPost['id'][]> {
		return this.getRankingOf('featuredGalleryPostsRanking', GALLERY_POSTS_RANKING_WINDOW, threshold);
	}

	@bindThis
	public getInChannelNotesRanking(channelId: MiNote['channelId'], threshold: number): Promise<MiNote['id'][]> {
		return this.getRankingOf(`featuredInChannelNotesRanking:${channelId}`, GLOBAL_NOTES_RANKING_WINDOW, threshold);
	}

	@bindThis
	public getPerUserNotesRanking(userId: MiUser['id'], threshold: number): Promise<MiNote['id'][]> {
		return this.getRankingOf(`featuredPerUserNotesRanking:${userId}`, PER_USER_NOTES_RANKING_WINDOW, threshold);
	}

	@bindThis
	public getHashtagsRanking(threshold: number): Promise<string[]> {
		return this.getRankingOf('featuredHashtagsRanking', HASHTAG_RANKING_WINDOW, threshold);
	}

	@bindThis
	public removeGlobalNoteFromRanking(noteId: MiNote['id']): Promise<void> {
		return this.removeFromRanking('featuredGlobalNotesRanking', GLOBAL_NOTES_RANKING_WINDOW, noteId);
	}

	@bindThis
	public removePerUserNoteFromRanking(userId: MiUser['id'], noteId: MiNote['id']): Promise<void> {
		return this.removeFromRanking(`featuredPerUserNotesRanking:${userId}`, PER_USER_NOTES_RANKING_WINDOW, noteId);
	}

	@bindThis
	public removeInChannelNoteFromRanking(channelId: MiNote['channelId'], noteId: MiNote['id']): Promise<void> {
		return this.removeFromRanking(`featuredInChannelNotesRanking:${channelId}`, GLOBAL_NOTES_RANKING_WINDOW, noteId);
	}

	@bindThis
	public removeHashtagsFromRanking(hashtag: string): Promise<void> {
		return this.removeFromRanking('featuredHashtagsRanking', HASHTAG_RANKING_WINDOW, hashtag);
	}
}
