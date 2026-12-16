/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { NotesRepository, UsersRepository } from '@/models/_.js';
import type { MiNote } from '@/models/Note.js';
import { ChannelFederationService } from '@/core/ChannelFederationService.js';
import { RelayService } from '@/core/RelayService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import { bindThis } from '@/decorators.js';

@Injectable()
export class PollService {
	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		private userEntityService: UserEntityService,
		private relayService: RelayService,
		private apRendererService: ApRendererService,
		private apDeliverManagerService: ApDeliverManagerService,
		@Optional() private channelFederationService?: ChannelFederationService,
	) {}

	@bindThis
	public async deliverQuestionUpdate(noteId: MiNote['id']) {
		const note = await this.notesRepository.findOneBy({ id: noteId });
		if (note == null) throw new Error('note not found');
		if (note.localOnly) return;

		const user = await this.usersRepository.findOneBy({ id: note.userId });
		if (user == null) throw new Error('note not found');
		if (this.userEntityService.isLocalUser(user)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUpdateNote(await this.apRendererService.renderNote(note, false), note));
			const dm = this.apDeliverManagerService.createDeliverManager(user, content);
			if (['public', 'home', 'followers'].includes(note.visibility) && (note.channelId == null || note.visibility === 'public')) {
				dm.addFollowersRecipe();
			}
			if (note.channelId != null && (note.visibility === 'public' || note.visibility === 'home') && this.channelFederationService) {
				dm.addInboxes(await this.channelFederationService.collectFederatedChannelInboxes(note.channelId));
			}
			if (note.visibility === 'public') {
				this.relayService.deliverToRelays(user, content);
			}
			await dm.execute();
		}
	}
}
