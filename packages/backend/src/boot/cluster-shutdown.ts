/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import cluster from 'node:cluster';

export async function shutdownClusterWorkers(): Promise<void> {
	const workers = Object.values(cluster.workers ?? {}).filter(w => w != null);
	const results = await Promise.allSettled(workers.map(w => new Promise<void>((resolve, reject) => {
		if (w.isDead()) return resolve();
		const onExit = (code: number, signal: string) =>
			(code === 0 && !signal ? resolve() : reject(new Error(`Worker ${w.id} failed to shut down cleanly (${signal || code})`)));
		w.once('exit', onExit);
		try { w.process.kill('SIGTERM'); } catch (error) { w.off('exit', onExit); reject(error); }
	})));
	const errors = results.flatMap(r => (r.status === 'rejected' ? [r.reason] : []));
	if (errors.length > 0) throw new AggregateError(errors, 'Cluster workers failed to shut down cleanly');
}

export function forceStopClusterWorkers(): void {
	for (const worker of Object.values(cluster.workers ?? {})) {
		if (worker && !worker.isDead()) {
			try { worker.process.kill('SIGKILL'); } catch {}
		}
	}
}
