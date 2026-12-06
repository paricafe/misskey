/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import cluster from 'node:cluster';
import chalk from 'chalk';
import chalkTemplate from 'chalk-template';
import Logger from '@/logger.js';
import { loadConfig, type Config } from '@/config.js';
import { configureLogging, shutdownLogging } from '@/logging/logging-runtime.js';
import type { LogFormat } from '@/logging/types.js';
import { showMachineInfo } from '@/misc/show-machine-info.js';
import { envOption } from '@/env.js';
import { initTelemetry, shutdownTelemetry } from '@/core/telemetry/telemetry-registry.js';
import { initExtraThreadPool, jobQueue, server, serverAndQueue } from './common.js';
import { installShutdownSignalHandlers, isShutdownInProgress } from './shutdown-handler.js';
import { shutdownApplications } from './application-lifecycle.js';
import { forceStopClusterWorkers, shutdownClusterWorkers } from './cluster-shutdown.js';
import { superviseWorker } from './worker-supervisor.js';
import { prepareUnixSocket } from './unix-socket.js';

const logger = new Logger('core', 'cyan');
const bootLogger = logger.createSubLogger('boot', 'magenta');
const themeColor = chalk.hex('#f7c3de');

function greet(props: { version: string; format: LogFormat }) {
	if (!envOption.quiet && props.format !== 'json') {
		const v = `v${props.version}`;
		for (const line of [
			themeColor('  _____ _         _           '), themeColor(' |     |_|___ ___| |_ ___ _ _ '),
			themeColor(' | | | | |_ -|_ -| \'_| -_| | |'), themeColor(' |_|_|_|_|___|___|_,_|___|_  |'),
			' ' + chalk.gray(v) + themeColor('                        |___|\n'.substring(v.length)),
			' Misskey is an open-source decentralized microblogging platform.',
			chalk.rgb(255, 136, 0)(' If you like Misskey, please consider donating to support dev. https://misskey-hub.net/docs/donate/'),
			'', chalkTemplate`--- ${os.hostname()} {gray (PID: ${process.pid.toString()})} ---`,
		]) console.log(line);
	}
	bootLogger.info('Welcome to Misskey!');
	bootLogger.info(`Misskey v${props.version}`, null, true);
	if (!envOption.quiet && props.format === 'json') {
		bootLogger.info('Misskey is an open-source decentralized microblogging platform.');
		bootLogger.info('If you like Misskey, please consider donating to support dev. https://misskey-hub.net/docs/donate/');
	}
}

export async function masterMain() {
	let config!: Config;
	try {
		config = loadConfigBoot();
		logger.info(`Start main process... pid: ${process.pid}`);
		bootLogger.createSubLogger('config').succ('Loaded');
		greet({ version: config.version, format: config.logging?.format ?? 'pretty' });
		const env = process.env.NODE_ENV;
		const envLog = bootLogger.createSubLogger('env');
		envLog.info(env === undefined ? 'NODE_ENV is not set' : `NODE_ENV: ${env}`);
		if (env !== 'production') {
			envLog.warn('The environment is not in production mode.');
			envLog.warn('DO NOT USE FOR PRODUCTION PURPOSE!', null, true);
		}
		await showMachineInfo(bootLogger);
		bootLogger.createSubLogger('nodejs').info(`Version ${process.version} detected.`);
		if (config.pidFile) fs.writeFileSync(config.pidFile, process.pid.toString());
	} catch (e) { bootLogger.error('Fatal error occurred during initialization: ' + e, null, true); process.exit(1); }

	bootLogger.succ('Misskey initialized');
	initExtraThreadPool(config);
	try { await initTelemetry(config); } catch (e) { bootLogger.error(e instanceof Error ? e : new Error(String(e)), null, true); process.exit(1); }

	installShutdownSignalHandlers({
		shutdownTasks: [async () => {
			const results = await Promise.allSettled([shutdownApplications(), shutdownClusterWorkers()]);
			const errors = results.flatMap(r => (r.status === 'rejected' ? [r.reason] : []));
			if (errors.length > 0) throw new AggregateError(errors, 'Application shutdown failed');
		}],
		finalizeTasks: [shutdownTelemetry, shutdownLogging],
		onTimeout: forceStopClusterWorkers,
		onRegistered: message => bootLogger.info(message),
	});

	bootLogger.info(`mode: [disableClustering: ${envOption.disableClustering}, onlyServer: ${envOption.onlyServer}, onlyQueue: ${envOption.onlyQueue}]`);
	if (!envOption.disableClustering) {
		if (envOption.onlyServer) { if (config.socket) await prepareUnixSocket(config.socket); } else if (envOption.onlyQueue) await jobQueue();
		else await server();
		if (!isShutdownInProgress()) {
			const workers = Math.min(config.clusterLimit ?? 1, os.cpus().length);
			bootLogger.info(`Starting ${workers} worker${workers === 1 ? '' : 's'}...`);
			await Promise.all([...Array(workers)].map(() => superviseWorker({
				fork: () => cluster.fork(),
				isStopping: isShutdownInProgress,
				onRestart: (workerId, delayMs) => bootLogger.error(`Worker ${workerId} exited; restarting in ${delayMs}ms.`),
				onFatal: error => { bootLogger.error(error); void Promise.allSettled([shutdownApplications(), shutdownClusterWorkers()]).finally(() => process.exit(1)); },
			})));
			bootLogger.succ('All workers started');
		}
	} else {
		if (envOption.onlyServer) await server();
		else if (envOption.onlyQueue) await jobQueue();
		else await serverAndQueue();
	}

	bootLogger.succ(envOption.onlyQueue ? 'Queue started' : config.socket ? `Now listening on socket ${config.socket} on ${config.url}` : `Now listening on port ${config.port} on ${config.url}`, null, true);
}

function loadConfigBoot(): Config {
	const configLogger = bootLogger.createSubLogger('config');
	try {
		const config = loadConfig();
		configureLogging(config.logging);
		return config;
	} catch (exception) {
		if (typeof exception === 'string') { configLogger.error(exception); process.exit(1); } else if ((exception as any).code === 'ENOENT') { configLogger.error('Configuration file not found', null, true); process.exit(1); }
		throw exception;
	}
}
