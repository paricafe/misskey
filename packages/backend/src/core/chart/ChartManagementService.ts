/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { bindThis } from '@/decorators.js';
import type Chart from './core.js';
import {
	ActiveUsersChart,
	ApRequestChart,
	DriveChart,
	FederationChart,
	InstanceChart,
	NotesChart,
	PerUserDriveChart,
	PerUserFollowingChart,
	PerUserNotesChart,
	PerUserPvChart,
	PerUserReactionsChart,
	UsersChart,
} from './charts.js';
import { ChartLoggerService } from './ChartLoggerService.js';

@Injectable()
export class ChartManagementService implements OnApplicationShutdown {
	public readonly charts;
	private saveIntervalId: NodeJS.Timeout;

	constructor(
		federationChart: FederationChart,
		notesChart: NotesChart,
		usersChart: UsersChart,
		activeUsersChart: ActiveUsersChart,
		instanceChart: InstanceChart,
		perUserNotesChart: PerUserNotesChart,
		perUserPvChart: PerUserPvChart,
		driveChart: DriveChart,
		perUserReactionsChart: PerUserReactionsChart,
		perUserFollowingChart: PerUserFollowingChart,
		perUserDriveChart: PerUserDriveChart,
		apRequestChart: ApRequestChart,
		private chartLoggerService: ChartLoggerService,
	) {
		this.charts = [
			federationChart, notesChart, usersChart, activeUsersChart,
			instanceChart, perUserNotesChart, perUserPvChart, driveChart,
			perUserReactionsChart, perUserFollowingChart, perUserDriveChart, apRequestChart,
		];
	}

	@bindThis
	private async saveAll(): Promise<void> {
		for (const chart of this.charts) {
			try {
				await chart.save();
			} catch (err) {
				this.chartLoggerService.logger.error('Failed to save chart:', { err });
			}
		}
	}

	@bindThis
	public async start() {
		this.saveIntervalId = setInterval(() => {
			void this.saveAll();
		}, 1000 * 60 * 20);
	}

	@bindThis
	public async dispose(): Promise<void> {
		clearInterval(this.saveIntervalId);
		if (process.env.NODE_ENV !== 'test') await this.saveAll();
	}

	@bindThis
	async onApplicationShutdown(_signal: string): Promise<void> {
		await this.dispose();
	}
}
