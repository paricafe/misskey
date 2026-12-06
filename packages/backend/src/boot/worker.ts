/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import cluster from 'node:cluster';
import Logger from '@/logger.js';
import { envOption } from '@/env.js';
import { loadConfig, type Config } from '@/config.js';
import { configureLogging, shutdownLogging } from '@/logging/logging-runtime.js';
import { initTelemetry, shutdownTelemetry } from '@/core/telemetry/telemetry-registry.js';
import { initExtraThreadPool, jobQueue, server } from './common.js';
import { installShutdownSignalHandlers } from './shutdown-handler.js';
import { shutdownApplications } from './application-lifecycle.js';

const logger = new Logger('core', 'cyan');
const bootLogger = logger.createSubLogger('boot', 'magenta');
const die = (e: unknown) => { bootLogger.error(e instanceof Error ? e : new Error(String(e)), null, true); process.exit(1); };

export async function workerMain() {
	let config: Config;
	try {
		config = loadConfig();
		configureLogging(config.logging);
		logger.info(`Start worker process... pid: ${process.pid}`);
	} catch (e) { die(e); return; }

	initExtraThreadPool(config);
	try { await initTelemetry(config); } catch (e) { die(e); }

	installShutdownSignalHandlers({
		shutdownTasks: [shutdownApplications],
		finalizeTasks: [shutdownTelemetry, shutdownLogging],
		timeoutMs: 7_000,
		onRegistered: message => bootLogger.info(message),
	});

	if (envOption.onlyServer) await server();
	else await jobQueue();

	if (cluster.isWorker) process.send!('ready');
}
