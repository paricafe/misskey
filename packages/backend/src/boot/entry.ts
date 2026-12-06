/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import cluster from 'node:cluster';
import { EventEmitter } from 'node:events';
import { writeHeapSnapshot } from 'node:v8';
import Xev from 'xev';
import Logger from '@/logger.js';
import { envOption } from '../env.js';
import { installProcessErrorHandlers } from './process-error-handler.js';
import { isShutdownInProgress } from './shutdown-handler.js';
import { readyRef } from './ready.js';
import 'reflect-metadata';

process.title = `Misskey (${cluster.isPrimary ? 'master' : 'worker'})`;
Error.stackTraceLimit = Infinity;
EventEmitter.defaultMaxListeners = 128;

const logger = new Logger('core', 'cyan');
const clusterLogger = logger.createSubLogger('cluster', 'orange');
const ev = new Xev();

installProcessErrorHandlers({ logger, quiet: envOption.quiet });
cluster.on('fork', w => clusterLogger.debug(`Process forked: [${w.id}]`));
cluster.on('online', w => clusterLogger.debug(`Process is now online: [${w.id}]`));
process.on('exit', code => { if (!isShutdownInProgress()) logger.info(`The process is going to exit with code ${code}`); });

if (!envOption.disableClustering && cluster.isWorker) {
	await (await import('./worker.js')).workerMain();
} else if (envOption.disableClustering || cluster.isPrimary) {
	await (await import('./master.js')).masterMain();
	ev.mount();
} else {
	throw new Error('Unknown process type');
}

process.on('message', msg => {
	if (msg === 'gc') {
		if (global.gc != null) {
			logger.info('Manual GC triggered');
			for (let i = 0; i < 3; i++) global.gc();
			process.send?.('gc ok');
		} else {
			logger.warn('Manual GC requested but gc is not available. Start the process with --expose-gc to enable this feature.');
			process.send?.('gc unavailable');
		}
	} else if (msg === 'memory usage') {
		process.send?.({ type: 'memory usage', value: process.memoryUsage() });
	} else if (msg != null && typeof msg === 'object' && 'type' in msg && msg.type === 'heap snapshot' && 'path' in msg && typeof msg.path === 'string') {
		if (process.send != null) {
			try { process.send({ type: 'heap snapshot', path: writeHeapSnapshot(msg.path) }); } catch (err) { process.send({ type: 'heap snapshot error', message: err instanceof Error ? err.message : String(err) }); }
		}
	}
});

readyRef.value = !isShutdownInProgress();
process.send?.('ok');
