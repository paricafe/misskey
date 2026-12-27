/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { NoteDraftsRepository } from '@/models/_.js';
import type Logger from '@/logger.js';
import { NotificationService } from '@/core/NotificationService.js';
import { bindThis } from '@/decorators.js';
import { NoteCreateService, ScheduledNoteNotReadyError } from '@/core/NoteCreateService.js';
import { NoteDraftService } from '@/core/NoteDraftService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type * as Bull from 'bullmq';
import type { PostScheduledNoteJobData } from '../types.js';

@Injectable()
export class PostScheduledNoteProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.noteDraftsRepository)
		private noteDraftsRepository: NoteDraftsRepository,

		private noteCreateService: NoteCreateService,
		private notificationService: NotificationService,
		private queueLoggerService: QueueLoggerService,
		private noteDraftService: NoteDraftService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('post-scheduled-note');
	}

	@bindThis
	public async recover(): Promise<void> {
		await this.noteDraftService.recoverSchedules();
	}

	@bindThis
	public async process(job: Bull.Job<PostScheduledNoteJobData>): Promise<void> {
		const draft = await this.noteDraftsRepository.findOne({
			where: { id: job.data.noteDraftId },
			relations: { user: true },
		});
		const revision = job.data.scheduleRevision ?? 0;
		if (draft == null || draft.user == null || draft.scheduledAt == null || !draft.isActuallyScheduled ||
			draft.scheduleRevision !== revision || draft.scheduledAt.getTime() > Date.now()) {
			return;
		}

		if (draft.user.isDeleted) {
			return;
		}

		const hasText = draft.text != null && draft.text.trim().length > 0;
		const hasFiles = (draft.fileIds?.length ?? 0) > 0;
		const hasValidPoll = draft.hasPoll && Array.isArray(draft.pollChoices) && draft.pollChoices.length >= 2;
		const hasInvalidPoll = draft.hasPoll && !hasValidPoll;
		const isEmpty = !hasText && !hasFiles && !hasValidPoll && draft.renoteId == null;
		const cannotPostFromAccount = draft.user.isSuspended || draft.user.movedToUri != null;
		if (cannotPostFromAccount || hasInvalidPoll || isEmpty) {
			const result = await this.noteDraftsRepository.update({
				id: draft.id,
				scheduleRevision: revision,
				isActuallyScheduled: true,
			}, {
				isActuallyScheduled: false,
				...(cannotPostFromAccount ? { scheduledAt: null } : {}),
			});
			if (result.affected) {
				await this.notificationService.createNotification(draft.userId, 'scheduledNotePostFailed', {
					noteDraftId: draft.id,
				});
			}
			return;
		}

		let noteId: string;
		let isDirectMessage = false;
		try {
			const note = await this.noteCreateService.fetchAndCreate(draft.user, {
				scheduledDraft: { id: draft.id, revision },
				createdAt: new Date(),
				fileIds: draft.fileIds,
				poll: draft.hasPoll ? {
					choices: draft.pollChoices,
					multiple: draft.pollMultiple,
					expiresAt: draft.pollExpiredAfter ? new Date(Date.now() + draft.pollExpiredAfter) : draft.pollExpiresAt ? new Date(draft.pollExpiresAt) : null,
				} : null,
				text: draft.text ?? null,
				replyId: draft.replyId,
				renoteId: draft.renoteId,
				cw: draft.cw,
				localOnly: draft.localOnly,
				reactionAcceptance: draft.reactionAcceptance,
				visibility: draft.visibility,
				visibleUserIds: draft.visibleUserIds,
				channelId: draft.channelId,
			});

			noteId = note.id;
			isDirectMessage = isDirectMessageNote(note);
		} catch (error) {
			if (error instanceof ScheduledNoteNotReadyError) return;
			if (!(error instanceof IdentifiableError)) throw error;
			const result = await this.noteDraftsRepository.update({
				id: draft.id,
				scheduleRevision: revision,
				isActuallyScheduled: true,
			}, { isActuallyScheduled: false });
			if (result.affected) {
				await this.notificationService.createNotification(draft.userId, 'scheduledNotePostFailed', {
					noteDraftId: draft.id,
				});
			}
			return;
		}

		if (isDirectMessage) {
			await this.notificationService.createNotification(
				draft.userId,
				'scheduledNotePosted',
				{ noteId },
				undefined,
				{ isDirectMessage: true },
			);
		} else {
			await this.notificationService.createNotification(
				draft.userId,
				'scheduledNotePosted',
				{ noteId },
			);
		}
	}
}
