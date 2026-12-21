/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import push from 'web-push';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { Packed } from '@/misc/json-schema.js';
import { getNoteSummary } from '@/misc/get-note-summary.js';
import { isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import type { MiMeta, MiSwSubscription, SwSubscriptionsRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { RedisKVCache } from '@/misc/cache.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';

type PushNotificationsTypes = {
	notification: Packed<'Notification'>;
	unreadAntennaNote: { antenna: { id: string; name: string }; note: Packed<'Note'> };
	readAllNotifications: undefined;
	newChatMessage: Packed<'ChatMessage'>;
};

export function truncateBody<T extends keyof PushNotificationsTypes>(type: T, body: PushNotificationsTypes[T]): PushNotificationsTypes[T] {
	if (typeof body !== 'object') return body;
	return {
		...body,
		...(('note' in body && body.note) ? {
			note: {
				...body.note,
				text: isDirectMessageNote(body.note)
					? ''
					: getNoteSummary(('type' in body && body.type === 'renote' && body.note.renote) ? body.note.renote : body.note),
				cw: undefined,
				reply: undefined,
				renote: undefined,
				threadRoot: undefined,
				user: type === 'notification' ? undefined as any : body.note.user,
			},
		} : {}),
	};
}

@Injectable()
export class PushNotificationService implements OnApplicationShutdown {
	private subscriptionsCache: RedisKVCache<MiSwSubscription[]>;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.swSubscriptionsRepository) private swSubscriptionsRepository: SwSubscriptionsRepository,
		private httpRequestService: HttpRequestService,
	) {
		this.subscriptionsCache = new RedisKVCache<MiSwSubscription[]>(this.redisClient, 'userSwSubscriptions', {
			lifetime: 1000 * 60 * 60,
			memoryCacheLifetime: 1000 * 60 * 3,
			fetcher: (key) => this.swSubscriptionsRepository.findBy({ userId: key }),
			toRedisConverter: (value) => JSON.stringify(value),
			fromRedisConverter: (value) => JSON.parse(value),
		});
	}

	@bindThis
	public isValidEndpoint(endpoint: string): boolean {
		try {
			const url = new URL(endpoint);
			return url.protocol === 'https:' && url.username === '' && url.password === '';
		} catch {
			return false;
		}
	}

	@bindThis
	public async pushNotification<T extends keyof PushNotificationsTypes>(userId: string, type: T, body: PushNotificationsTypes[T]) {
		if (!this.meta.enableServiceWorker || this.meta.swPublicKey == null || this.meta.swPrivateKey == null) return;
		push.setVapidDetails(this.config.url, this.meta.swPublicKey, this.meta.swPrivateKey);

		for (const sub of await this.subscriptionsCache.fetch(userId)) {
			if (type === 'readAllNotifications' && !sub.sendReadMessage) continue;
			if (!this.isValidEndpoint(sub.endpoint)) continue;
			push.sendNotification(
				{ endpoint: sub.endpoint, keys: { auth: sub.auth, p256dh: sub.publickey } },
				JSON.stringify({
					type,
					body: (type === 'notification' || type === 'unreadAntennaNote') ? truncateBody(type, body) : body,
					userId,
					dateTime: Date.now(),
				}),
				{ agent: this.httpRequestService.getAgentForHttps(new URL(sub.endpoint)) },
			).catch((err: any) => {
				if (err.statusCode === 410 || err.statusCode === 404) {
					this.swSubscriptionsRepository.delete({ userId, endpoint: sub.endpoint, auth: sub.auth, publickey: sub.publickey })
						.then(() => this.refreshCache(userId));
				}
			});
		}
	}

	@bindThis
	public refreshCache(userId: string): void {
		this.subscriptionsCache.refresh(userId);
	}

	@bindThis
	public dispose(): void {
		this.subscriptionsCache.dispose();
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
