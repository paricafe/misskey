/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import Xev from 'xev';
import * as Bull from 'bullmq';
import { QueueService } from '@/core/QueueService.js';
import { bindThis } from '@/decorators.js';
import { RuntimeDiagnosticsService } from '@/core/telemetry/RuntimeDiagnosticsService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { QUEUE, baseQueueOptions } from '@/queue/const.js';
import type { OnApplicationShutdown } from '@nestjs/common';

const ev = new Xev();

const interval = 10000;

@Injectable()
export class QueueStatsService implements OnApplicationShutdown {
	private intervalId: NodeJS.Timeout;

	constructor(
		@Inject(DI.config) private config: Config,
		private queueService: QueueService,
		@Optional() private runtimeDiagnostics?: RuntimeDiagnosticsService,
	) {}

	@bindThis
	public start(): void {
		const log = [] as any[];
		ev.on('requestQueueStatsLog', x => { ev.emit(`queueStatsLog:${x.id}`, log.slice(0, x.length ?? 50)); });

		let activeDeliverJobs = 0;
		let activeInboxJobs = 0;
		new Bull.QueueEvents(QUEUE.DELIVER, baseQueueOptions(this.config, QUEUE.DELIVER)).on('active', () => { activeDeliverJobs++; });
		new Bull.QueueEvents(QUEUE.INBOX, baseQueueOptions(this.config, QUEUE.INBOX)).on('active', () => { activeInboxJobs++; });

		const waitingSince = { inbox: 0, deliver: 0 };
		const tick = async () => {
			const [deliver, inbox] = await Promise.all([
				this.queueService.deliverQueue.getJobCounts(),
				this.queueService.inboxQueue.getJobCounts(),
			]);
			const stats = {
				deliver: { activeSincePrevTick: activeDeliverJobs, active: deliver.active, waiting: deliver.waiting, delayed: deliver.delayed },
				inbox: { activeSincePrevTick: activeInboxJobs, active: inbox.active, waiting: inbox.waiting, delayed: inbox.delayed },
			};
			if (this.runtimeDiagnostics) {
				for (const name of ['deliver', 'inbox'] as const) {
					const { waiting, active, delayed, activeSincePrevTick } = stats[name];
					this.runtimeDiagnostics.recordGauge(`queue.${name}.waiting`, waiting);
					this.runtimeDiagnostics.recordGauge(`queue.${name}.active`, active);
					this.runtimeDiagnostics.recordGauge(`queue.${name}.delayed`, delayed);
					if (!waiting) {
						waitingSince[name] = 0;
						continue;
					}
					const now = Date.now();
					waitingSince[name] ||= now;
					if (now - waitingSince[name] >= 60_000) this.runtimeDiagnostics.count(`queue.${name}.backlog_60s_ticks`);
					if (activeSincePrevTick === 0) this.runtimeDiagnostics.count(`queue.${name}.waiting_without_start_ticks`);
				}
			}
			ev.emit('queueStats', stats);
			log.unshift(stats);
			if (log.length > 200) log.pop();
			activeDeliverJobs = 0;
			activeInboxJobs = 0;
		};
		tick();
		this.intervalId = setInterval(tick, interval);
	}

	@bindThis
	public dispose(): void {
		clearInterval(this.intervalId);
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
