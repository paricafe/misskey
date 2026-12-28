/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { NestFactory } from '@nestjs/core';
import { init } from 'slacc';
import { NestLogger } from '@/NestLogger.js';
import { envOption } from '@/env.js';
import type { Config } from '@/config.js';
import { manageApplication } from './application-lifecycle.js';
import type { DynamicModule, Type } from '@nestjs/common';

let slaccInitialized = false;

export function initExtraThreadPool(config: Config) {
	if (slaccInitialized) return;
	init(Math.max(config.threadPoolSize ?? 1, 1));
	slaccInitialized = true;
}

async function startApplication(mode: 'server' | 'queue' | 'combined') {
	const managed = await manageApplication(async () => {
		let module: Type<unknown> | DynamicModule;
		if (mode === 'server') module = (await import('../MainModule.js')).MainModule;
		else if (mode === 'queue') module = (await import('../queue/QueueProcessorModule.js')).QueueProcessorModule;
		else {
			const [{ MainModule }, { QueueProcessorModule }] = await Promise.all([
				import('../MainModule.js'), import('../queue/QueueProcessorModule.js'),
			]);
			module = { module: MainModule, imports: [QueueProcessorModule] };
		}

		const app = await NestFactory.createApplicationContext(module, { logger: new NestLogger() });
		const serverService = mode !== 'queue' ? app.get((await import('../server/ServerService.js')).ServerService) : undefined;
		const queueService = mode !== 'server' ? app.get((await import('../queue/QueueProcessorService.js')).QueueProcessorService) : undefined;
		if (process.env.NODE_ENV !== 'test') {
			app.get((await import('../core/telemetry/RuntimeDiagnosticsService.js')).RuntimeDiagnosticsService).start();
			app.get((await import('../core/telemetry/ServerErrorTelemetryService.js')).ServerErrorTelemetryService).start();
		}
		await serverService?.launch();
		queueService?.start();

		if (!envOption.noDaemons && (queueService != null || process.env.NODE_ENV !== 'test')) {
			app.get((await import('../core/chart/ChartManagementService.js')).ChartManagementService).start();
			app.get((await import('../core/telemetry/ClientTelemetryService.js')).ClientTelemetryService).start();
			if (serverService != null && process.env.NODE_ENV !== 'test') {
				app.get((await import('../daemons/QueueStatsService.js')).QueueStatsService).start();
				app.get((await import('../daemons/ServerStatsService.js')).ServerStatsService).start();
			}
		}

		return {
			app,
			drain: async () => {
				const results = await Promise.allSettled([serverService?.dispose(), queueService?.stop()]);
				const errors = results.flatMap(r => (r.status === 'rejected' ? [r.reason] : []));
				if (errors.length > 0) throw new AggregateError(errors, 'Application drain failed');
			},
			close: () => app.close(),
		};
	});
	return managed.app;
}

export const server = () => startApplication('server');
export const jobQueue = () => startApplication('queue');
export const serverAndQueue = () => startApplication('combined');
