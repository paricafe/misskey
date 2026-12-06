/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Module } from '@nestjs/common';
import { CoreModule } from '@/core/CoreModule.js';
import { BackendContextProvider } from './endpoint-context.js';
import { GetterService } from './GetterService.js';
import { ApiLoggerService } from './ApiLoggerService.js';

@Module({
	imports: [CoreModule],
	providers: [GetterService, ApiLoggerService, BackendContextProvider],
	exports: [BackendContextProvider],
})
export class EndpointsModule {}
