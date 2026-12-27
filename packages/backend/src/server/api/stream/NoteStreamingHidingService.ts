/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { deepClone } from '@/misc/clone.js';
import { isRenotePacked, isQuotePacked } from '@/misc/is-renote.js';
import type { Packed } from '@/misc/json-schema.js';
import type { MiUser } from '@/models/User.js';
import type { MiMeta } from '@/models/_.js';

@Injectable()
export class NoteStreamingHidingService {
	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		private noteEntityService: NoteEntityService,
	) {}

	private collectRenoteChain(note: Packed<'Note'>): Packed<'Note'>[] {
		const renoteChain: Packed<'Note'>[] = [];

		for (let current: Packed<'Note'> | null | undefined = note; current != null; current = current.renote) {
			renoteChain.push(current);
		}

		return renoteChain;
	}

	@bindThis
	public async filter(note: Packed<'Note'>, meId: MiUser['id'] | null): Promise<Packed<'Note'> | null> {
		if (meId == null) {
			if (this.meta.ugcVisibilityForVisitor === 'none') return null;
			if (this.meta.ugcVisibilityForVisitor === 'local' && note.user.host != null) return null;
		}

		const renoteChain = this.collectRenoteChain(note);
		const shouldHide = await Promise.all(renoteChain.map(n => this.noteEntityService.shouldHideNote(n, meId)));
		const shouldHideReply = await Promise.all(renoteChain.map(n => n.reply ? this.noteEntityService.shouldHideNote(n.reply, meId) : false));
		const shouldHideThreadRoot = await Promise.all(renoteChain.map(n => n.threadRoot ? this.noteEntityService.shouldHideNote(n.threadRoot, meId) : false));

		if (!shouldHide.some(h => h) && !shouldHideReply.some(h => h) && !shouldHideThreadRoot.some(h => h)) {
			return note;
		}

		if (shouldHide.some(h => h) && renoteChain.some(n => isRenotePacked(n) && !isQuotePacked(n))) {
			return null;
		}

		const clonedNote = deepClone(note);
		let currentCloned = clonedNote;

		for (let i = 0; i < renoteChain.length; i++) {
			if (shouldHide[i]) {
				this.noteEntityService.hideNote(currentCloned);
			}
			if (shouldHideReply[i] && currentCloned.reply) {
				this.noteEntityService.hideNote(currentCloned.reply);
			}
			if (shouldHideThreadRoot[i] && currentCloned.threadRoot) {
				this.noteEntityService.hideNote(currentCloned.threadRoot);
			}
			currentCloned = currentCloned.renote!;
		}

		return clonedNote;
	}
}
