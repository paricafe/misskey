/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Bull from 'bullmq';
import type { ObjectLiteral, Repository } from 'typeorm';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import type { SystemWebhooksRepository, WebhooksRepository } from '@/models/_.js';
import { discardResponseBody, HttpRequestService } from '@/core/HttpRequestService.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { StatusError } from '@/misc/status-error.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type { SystemWebhookDeliverJobData, UserWebhookDeliverJobData } from '../types.js';

type WebhookJob = UserWebhookDeliverJobData | SystemWebhookDeliverJobData;

async function deliverWebhook(
	httpRequestService: HttpRequestService,
	config: Config,
	logger: Logger,
	repo: Repository<ObjectLiteral>,
	jobData: WebhookJob,
	extraBody: Record<string, unknown>,
	logCatchError: boolean,
): Promise<string> {
	const updateStatus = (latestStatus: number) =>
		repo.update({ id: jobData.webhookId }, { latestSentAt: new Date(), latestStatus });

	try {
		logger.debug(`delivering ${jobData.webhookId}`);
		const res = await httpRequestService.send(jobData.to, {
			method: 'POST',
			headers: {
				'User-Agent': 'Misskey-Hooks',
				'X-Misskey-Host': config.host,
				'X-Misskey-Hook-Id': jobData.webhookId,
				'X-Misskey-Hook-Secret': jobData.secret,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify({
				server: config.url,
				hookId: jobData.webhookId,
				...extraBody,
				eventId: jobData.eventId,
				createdAt: jobData.createdAt,
				type: jobData.type,
				body: jobData.content,
			}),
		});
		discardResponseBody(res);
		void updateStatus(res.status);
		return 'Success';
	} catch (res) {
		if (logCatchError) logger.error(res as Error);
		void updateStatus(res instanceof StatusError ? res.statusCode : 1);
		if (res instanceof StatusError) {
			if (!res.isRetryable) throw new Bull.UnrecoverableError(`${res.statusCode} ${res.statusMessage}`);
			throw new Error(`${res.statusCode} ${res.statusMessage}`);
		}
		throw res;
	}
}

@Injectable()
export class UserWebhookDeliverProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.webhooksRepository) private webhooksRepository: WebhooksRepository,
		private httpRequestService: HttpRequestService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('webhook');
	}

	@bindThis
	public process(job: Bull.Job<UserWebhookDeliverJobData>): Promise<string> {
		return deliverWebhook(
			this.httpRequestService, this.config, this.logger, this.webhooksRepository,
			job.data, { userId: job.data.userId }, false,
		);
	}
}

@Injectable()
export class SystemWebhookDeliverProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.systemWebhooksRepository) private systemWebhooksRepository: SystemWebhooksRepository,
		private httpRequestService: HttpRequestService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('webhook');
	}

	@bindThis
	public process(job: Bull.Job<SystemWebhookDeliverJobData>): Promise<string> {
		return deliverWebhook(
			this.httpRequestService, this.config, this.logger, this.systemWebhooksRepository,
			job.data, {}, true,
		);
	}
}

export const WEBHOOK_PROCESSORS = [UserWebhookDeliverProcessorService, SystemWebhookDeliverProcessorService] as const;
