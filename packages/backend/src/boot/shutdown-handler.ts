/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { readyRef } from './ready.js';

type ShutdownSignalProcess = { on(event: 'SIGTERM' | 'SIGINT', listener: () => Promise<void>): unknown };
export type ShutdownTask = () => Promise<void>;
export type ShutdownHandlerOptions = {
	process?: ShutdownSignalProcess; shutdownTasks: readonly ShutdownTask[]; finalizeTasks?: readonly ShutdownTask[];
	timeoutMs?: number; onTimeout?: () => void; exit?: (code: number) => void; onRegistered?: (message: string) => void;
};

let shuttingDown = false;
export const isShutdownInProgress = (): boolean => shuttingDown;

export function installShutdownSignalHandlers(options: ShutdownHandlerOptions): void {
	const proc = options.process ?? process;
	const exit = options.exit ?? ((code: number) => process.exit(code));

	const handleSignal = async () => {
		if (shuttingDown) return;
		shuttingDown = true;
		readyRef.value = false;

		let failed = false;
		const runTasks = async (tasks: readonly ShutdownTask[], timeoutMs: number) => {
			let timedOut = false;
			let timer: NodeJS.Timeout | undefined;
			try {
				await Promise.race([
					(async () => {
						for (const task of tasks) {
							if (timedOut) return;
							try { await task(); } catch (e) { failed = true; try { console.error('Shutdown task failed:', e); } catch {} }
						}
					})(),
					new Promise<void>(resolve => {
						timer = setTimeout(() => {
							timedOut = failed = true;
							try { console.error(`Shutdown tasks timed out after ${timeoutMs}ms.`); } catch {}
							try { options.onTimeout?.(); } catch {}
							resolve();
						}, timeoutMs);
					}),
				]);
			} finally { if (timer != null) clearTimeout(timer); }
		};

		const finalizers = options.finalizeTasks ?? [];
		await runTasks(options.shutdownTasks, (options.timeoutMs ?? 10_000) - (finalizers.length > 0 ? 2_000 : 0));
		if (finalizers.length > 0) await runTasks(finalizers, 2_000);
		exit(failed ? 1 : 0);
	};

	proc.on('SIGTERM', handleSignal);
	proc.on('SIGINT', handleSignal);
	options.onRegistered?.('Registered coordinated SIGTERM/SIGINT graceful shutdown handler.');
}
