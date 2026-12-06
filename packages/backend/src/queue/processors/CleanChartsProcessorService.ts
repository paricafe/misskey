/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import type Logger from '@/logger.js';
import { ChartManagementService } from '@/core/chart/ChartManagementService.js';
import { bindThis } from '@/decorators.js';
import { QueueLoggerService } from '../QueueLoggerService.js';

@Injectable()
export class CleanChartsProcessorService {
	private logger: Logger;

	constructor(
		private chartManagementService: ChartManagementService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('clean-charts');
	}

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Clean charts...');
		for (const chart of this.chartManagementService.charts) {
			await chart.clean();
		}
		this.logger.succ('All charts successfully cleaned.');
	}
}
