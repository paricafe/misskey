/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Module } from '@nestjs/common';
import { CoreModule } from '@/core/CoreModule.js';
import { GlobalModule } from '@/GlobalModule.js';
import { QueueLoggerService } from './QueueLoggerService.js';
import { QueueProcessorService } from './QueueProcessorService.js';
import { CheckModeratorsActivityProcessorService } from './processors/CheckModeratorsActivityProcessorService.js';
import { CleanRemoteNotesProcessorService } from './processors/CleanRemoteNotesProcessorService.js';
import { DeleteAccountProcessorService } from './processors/DeleteAccountProcessorService.js';
import { DeliverProcessorService } from './processors/DeliverProcessorService.js';
import { ExportAccountDataProcessorService } from './processors/ExportAccountDataProcessorService.js';
import { ImportNotesProcessorService } from './processors/ImportNotesProcessorService.js';
import { InboxProcessorService } from './processors/InboxProcessorService.js';
import { PostScheduledNoteProcessorService } from './processors/PostScheduledNoteProcessorService.js';
import { RelationshipProcessorService } from './processors/RelationshipProcessorService.js';
import { EXPORT_PROCESSORS } from './processors/export-processors.js';
import { IMPORT_PROCESSORS } from './processors/import-processors.js';
import { MAINTENANCE_PROCESSORS } from './processors/maintenance-processors.js';
import { WEBHOOK_PROCESSORS } from './processors/webhook-processors.js';

@Module({
	imports: [
		GlobalModule,
		CoreModule,
	],
	providers: [
		QueueLoggerService,
		...WEBHOOK_PROCESSORS,
		...MAINTENANCE_PROCESSORS,
		...EXPORT_PROCESSORS,
		...IMPORT_PROCESSORS,
		ExportAccountDataProcessorService,
		ImportNotesProcessorService,
		DeleteAccountProcessorService,
		RelationshipProcessorService,
		PostScheduledNoteProcessorService,
		DeliverProcessorService,
		InboxProcessorService,
		CheckModeratorsActivityProcessorService,
		CleanRemoteNotesProcessorService,
		QueueProcessorService,
	],
	exports: [
		QueueProcessorService,
	],
})
export class QueueProcessorModule {}
