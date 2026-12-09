/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnApplicationShutdown, type OnModuleDestroy } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { ClipsRepository, MiNote, MiClip, ClipNotesRepository, NotesRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { RoleService } from '@/core/RoleService.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import type { MiLocalUser } from '@/models/User.js';

@Injectable()
export class ClipService implements OnModuleDestroy, OnApplicationShutdown {
	public static NoSuchNoteError = class extends Error {};
	public static NoSuchClipError = class extends Error {};
	public static AlreadyAddedError = class extends Error {};
	public static TooManyClipNotesError = class extends Error {};
	public static TooManyClipsError = class extends Error {};

	private static readonly UPDATED_THROTTLE_MS = 3000;
	private readonly pendingUpdated = new Map<MiClip['id'], { timer: NodeJS.Timeout; trailing: boolean }>();

	constructor(
		@Inject(DI.clipsRepository) private clipsRepository: ClipsRepository,
		@Inject(DI.clipNotesRepository) private clipNotesRepository: ClipNotesRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		private roleService: RoleService,
		private idService: IdService,
		private globalEventService: GlobalEventService,
	) {}

	private async findOwnedClip(me: MiLocalUser, clipId: MiClip['id']): Promise<MiClip> {
		const clip = await this.clipsRepository.findOneBy({ id: clipId, userId: me.id });
		if (clip == null) throw new ClipService.NoSuchClipError();
		return clip;
	}

	@bindThis
	private publishUpdated(clipId: MiClip['id']): void {
		const pending = this.pendingUpdated.get(clipId);
		if (pending == null) {
			this.globalEventService.publishClipStream(clipId, 'updated');
			this.pendingUpdated.set(clipId, {
				trailing: false,
				timer: setTimeout(() => this.flushUpdated(clipId), ClipService.UPDATED_THROTTLE_MS),
			});
		} else {
			pending.trailing = true;
			clearTimeout(pending.timer);
			pending.timer = setTimeout(() => this.flushUpdated(clipId), ClipService.UPDATED_THROTTLE_MS);
		}
	}

	@bindThis
	private flushUpdated(clipId: MiClip['id']): void {
		const pending = this.pendingUpdated.get(clipId);
		this.pendingUpdated.delete(clipId);
		if (pending?.trailing) this.globalEventService.publishClipStream(clipId, 'updated');
	}

	@bindThis
	public async create(me: MiLocalUser, name: string, isPublic: boolean, description: string | null): Promise<MiClip> {
		const currentCount = await this.clipsRepository.countBy({ userId: me.id });
		if (currentCount >= (await this.roleService.getUserPolicies(me.id)).clipLimit) {
			throw new ClipService.TooManyClipsError();
		}
		return this.clipsRepository.insertOne({ id: this.idService.gen(), userId: me.id, name, isPublic, description });
	}

	@bindThis
	public async update(me: MiLocalUser, clipId: MiClip['id'], name: string | undefined, isPublic: boolean | undefined, description: string | null | undefined): Promise<void> {
		const clip = await this.findOwnedClip(me, clipId);
		await this.clipsRepository.update(clip.id, { name, description, isPublic });
		this.publishUpdated(clip.id);
	}

	@bindThis
	public async delete(me: MiLocalUser, clipId: MiClip['id']): Promise<void> {
		const clip = await this.findOwnedClip(me, clipId);
		const pending = this.pendingUpdated.get(clip.id);
		if (pending != null) {
			clearTimeout(pending.timer);
			this.pendingUpdated.delete(clip.id);
		}
		this.globalEventService.publishClipStream(clip.id, 'deleted');
		await this.clipsRepository.delete(clip.id);
	}

	@bindThis
	public async addNote(me: MiLocalUser, clipId: MiClip['id'], noteId: MiNote['id']): Promise<void> {
		const clip = await this.findOwnedClip(me, clipId);
		const currentCount = await this.clipNotesRepository.countBy({ clipId: clip.id });
		if (currentCount >= (await this.roleService.getUserPolicies(me.id)).noteEachClipsLimit) {
			throw new ClipService.TooManyClipNotesError();
		}
		try {
			await this.clipNotesRepository.insert({ id: this.idService.gen(), noteId, clipId: clip.id });
		} catch (e: unknown) {
			if (e instanceof QueryFailedError) {
				if (isDuplicateKeyValueError(e)) throw new ClipService.AlreadyAddedError();
				if (e.driverError.detail.includes('is not present in table "note".')) throw new ClipService.NoSuchNoteError();
			}
			throw e;
		}
		this.clipsRepository.update(clip.id, { lastClippedAt: new Date() });
		this.notesRepository.increment({ id: noteId }, 'clippedCount', 1);
		this.publishUpdated(clip.id);
	}

	@bindThis
	public async removeNote(me: MiLocalUser, clipId: MiClip['id'], noteId: MiNote['id']): Promise<void> {
		const clip = await this.findOwnedClip(me, clipId);
		const result = await this.clipNotesRepository.delete({ noteId, clipId: clip.id });
		if (result.affected === 0) throw new ClipService.NoSuchNoteError();
		this.notesRepository.decrement({ id: noteId }, 'clippedCount', 1);
		this.publishUpdated(clip.id);
	}

	@bindThis
	public dispose(): void {
		for (const { timer } of this.pendingUpdated.values()) {
			clearTimeout(timer);
		}
		this.pendingUpdated.clear();
	}

	@bindThis
	public onModuleDestroy(): void {
		this.dispose();
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
