/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import Xev from 'xev';
import * as osUtils from 'os-utils';
import { bindThis } from '@/decorators.js';
import { MiMeta } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import type { OnApplicationShutdown } from '@nestjs/common';

const ev = new Xev();

const interval = 2000;

const roundCpu = (num: number) => Math.round(num * 1000) / 1000;
const round = (num: number) => Math.round(num * 10) / 10;

@Injectable()
export class ServerStatsService implements OnApplicationShutdown {
	private intervalId: NodeJS.Timeout | null = null;

	constructor(@Inject(DI.meta) private meta: MiMeta) {}

	@bindThis
	public async start(): Promise<void> {
		if (!this.meta.enableServerMachineStats) return;
		const log = [] as any[];
		ev.on('requestServerStatsLog', x => { ev.emit(`serverStatsLog:${x.id}`, log.slice(0, x.length)); });

		const tick = async () => {
			const si = await import('systeminformation');
			const [cpu, memStats, iface, fsStats] = await Promise.all([
				new Promise<number>(res => osUtils.cpuUsage(res)),
				si.mem(),
				si.networkInterfaceDefault().then(i => si.networkStats(i)).then(d => d[0]),
				si.disksIO().catch(() => ({ rIO_sec: 0, wIO_sec: 0 })),
			]);
			const stats = {
				cpu: roundCpu(cpu),
				mem: { used: round(memStats.total - memStats.available), active: round(memStats.active) },
				net: { rx: round(Math.max(0, iface.rx_sec)), tx: round(Math.max(0, iface.tx_sec)) },
				fs: { r: round(Math.max(0, fsStats.rIO_sec ?? 0)), w: round(Math.max(0, fsStats.wIO_sec ?? 0)) },
			};
			ev.emit('serverStats', stats);
			log.unshift(stats);
			if (log.length > 200) log.pop();
		};
		tick();
		this.intervalId = setInterval(tick, interval);
	}

	@bindThis
	public dispose(): void {
		if (this.intervalId) clearInterval(this.intervalId);
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
