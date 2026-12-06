/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import type { AntennasRepository, MiUserListMembership, RolesRepository, UserListMembershipsRepository, UserListsRepository } from '@/models/_.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import type { Packed } from '@/misc/json-schema.js';
import type { JsonObject } from '@/misc/json-value.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { RoleService } from '@/core/RoleService.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { isQuotePacked, isRenotePacked } from '@/misc/is-renote.js';
import { isInstanceMuted } from '@/misc/is-instance-muted.js';
import { isUserRelated } from '@/misc/is-user-related.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { NoteStreamingHidingService } from '../NoteStreamingHidingService.js';
import Channel, { type ChannelRequest } from '../channel.js';

const MAX_TAG_GROUPS = 32;
const MAX_TAGS_PER_GROUP = 32;
const MAX_TAG_LENGTH = 128;

const pendingRoleAvailability = new WeakMap<RolesRepository, Map<string, Promise<boolean>>>();

abstract class NoteStreamChannel extends Channel {
	constructor(
		request: ChannelRequest,
		protected noteEntityService: NoteEntityService,
		protected noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request);
	}

	protected isBlockedBySignin(note: Packed<'Note'>): boolean {
		return this.user == null && (
			!!note.user.requireSigninToViewContents ||
			!!note.renote?.user.requireSigninToViewContents ||
			!!note.reply?.user.requireSigninToViewContents
		);
	}

	protected isFollowingStreamAllowed(note: Packed<'Note'>, withReplies: boolean, withRenotes: boolean): boolean {
		const isMe = this.user!.id === note.userId;
		if (!this.isNoteVisibleForMe(note)) return false;

		if (note.reply) {
			const reply = note.reply;
			if ((this.following[note.userId]?.withReplies ?? false) || withReplies) {
				if (reply.visibility === 'followers' && !Object.hasOwn(this.following, reply.userId) && reply.userId !== this.user!.id) return false;
			} else if (reply.userId !== this.user!.id && !isMe && reply.userId !== note.userId) {
				return false;
			}
		}

		if (isRenotePacked(note) && !isQuotePacked(note) && note.renote) {
			if (!withRenotes) return false;
			const reply = note.renote.reply;
			if (reply && reply.visibility === 'followers' && !Object.hasOwn(this.following, reply.userId) && reply.userId !== this.user!.id) return false;
		}

		return !this.isNoteMutedOrBlocked(note);
	}

	protected async deliverNote(note: Packed<'Note'>, opts?: { withPollVotes?: boolean; beforeSend?: () => boolean }): Promise<void> {
		const filtered = await this.noteStreamingHidingService.filter(note, this.user?.id ?? null);
		if (!filtered) return;
		const ready = opts?.withPollVotes ? await this.noteEntityService.withMyPollVotes(filtered, this.user?.id ?? null) : filtered;
		const packed = await this.noteEntityService.withMyRenoteReaction(ready, this.user?.id ?? null);
		if (opts?.beforeSend && !opts.beforeSend()) return;
		this.send('note', packed);
	}
}

@Injectable({ scope: Scope.TRANSIENT })
export class HomeTimelineChannel extends NoteStreamChannel {
	public readonly chName = 'homeTimeline';
	public static shouldShare = false;
	public static requireCredential = true as const;
	public static kind = 'read:account';
	private withRenotes: boolean;
	private withFiles: boolean;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject) {
		this.withRenotes = !!(params.withRenotes ?? true);
		this.withFiles = !!(params.withFiles ?? false);
		this.subscriber.on('notesStream', this.onNote);
	}

	@bindThis
	private async onNote(note: Packed<'Note'>) {
		if (this.withFiles && (note.fileIds == null || note.fileIds.length === 0)) return;
		if (note.channelId) {
			if (!this.followingChannels.has(note.channelId)) return;
		} else if (this.user!.id !== note.userId && !Object.hasOwn(this.following, note.userId)) {
			return;
		}
		if (!this.isFollowingStreamAllowed(note, false, this.withRenotes)) return;
		await this.deliverNote(note);
	}

	@bindThis public dispose() { this.subscriber.off('notesStream', this.onNote); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class HybridTimelineChannel extends NoteStreamChannel {
	public readonly chName = 'hybridTimeline';
	public static shouldShare = false;
	public static requireCredential = true as const;
	public static kind = 'read:account';
	private withRenotes: boolean;
	private withReplies: boolean;
	private withFiles: boolean;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		private roleService: RoleService,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject): Promise<void> {
		const policies = await this.roleService.getUserPolicies(this.user ? this.user.id : null);
		if (!policies.ltlAvailable) return;
		this.withRenotes = !!(params.withRenotes ?? true);
		this.withReplies = !!(params.withReplies ?? false);
		this.withFiles = !!(params.withFiles ?? false);
		this.subscriber.on('notesStream', this.onNote);
	}

	@bindThis
	private async onNote(note: Packed<'Note'>) {
		if (this.withFiles && (note.fileIds == null || note.fileIds.length === 0)) return;
		if (!note.channelId) {
			const isMe = this.user!.id === note.userId;
			if (!(isMe || Object.hasOwn(this.following, note.userId) || (note.user.host == null && note.visibility === 'public'))) return;
		} else if (!this.followingChannels.has(note.channelId)) {
			return;
		}
		if (!this.isFollowingStreamAllowed(note, this.withReplies, this.withRenotes)) return;
		await this.deliverNote(note);
	}

	@bindThis public dispose(): void { this.subscriber.off('notesStream', this.onNote); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class LocalTimelineChannel extends NoteStreamChannel {
	public readonly chName = 'localTimeline';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private withRenotes: boolean;
	private withReplies: boolean;
	private withFiles: boolean;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		private roleService: RoleService,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject) {
		const policies = await this.roleService.getUserPolicies(this.user ? this.user.id : null);
		if (!policies.ltlAvailable) return;
		this.withRenotes = !!(params.withRenotes ?? true);
		this.withReplies = !!(params.withReplies ?? false);
		this.withFiles = !!(params.withFiles ?? false);
		this.subscriber.on('notesStream', this.onNote);
	}

	@bindThis
	private async onNote(note: Packed<'Note'>) {
		if (this.withFiles && (note.fileIds == null || note.fileIds.length === 0)) return;
		if (note.user.host !== null || note.visibility !== 'public' || note.channelId != null) return;
		if (this.isBlockedBySignin(note)) return;
		if (note.reply && !this.withReplies) {
			const reply = note.reply;
			if (reply.userId !== this.user?.id && note.userId !== this.user?.id && reply.userId !== note.userId) return;
		}
		if (isRenotePacked(note) && !isQuotePacked(note) && !this.withRenotes) return;
		if (this.isNoteMutedOrBlocked(note)) return;
		await this.deliverNote(note);
	}

	@bindThis public dispose() { this.subscriber.off('notesStream', this.onNote); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class GlobalTimelineChannel extends NoteStreamChannel {
	public readonly chName = 'globalTimeline';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private withRenotes: boolean;
	private withFiles: boolean;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		private roleService: RoleService,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject) {
		const policies = await this.roleService.getUserPolicies(this.user ? this.user.id : null);
		if (!policies.gtlAvailable) return;
		this.withRenotes = !!(params.withRenotes ?? true);
		this.withFiles = !!(params.withFiles ?? false);
		this.subscriber.on('notesStream', this.onNote);
	}

	@bindThis
	private async onNote(note: Packed<'Note'>) {
		if (this.withFiles && (note.fileIds == null || note.fileIds.length === 0)) return;
		if (note.visibility !== 'public' || note.channelId != null) return;
		if (this.isBlockedBySignin(note)) return;
		if (isRenotePacked(note) && !isQuotePacked(note) && !this.withRenotes) return;
		if (this.isNoteMutedOrBlocked(note)) return;
		await this.deliverNote(note);
	}

	@bindThis public dispose() { this.subscriber.off('notesStream', this.onNote); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class UserListChannel extends NoteStreamChannel {
	public readonly chName = 'userList';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private listId: string;
	private membershipsMap: Record<string, Pick<MiUserListMembership, 'withReplies'> | undefined> = {};
	private listUsersFetchCount = 0;
	private isListDeleted = false;
	private withFiles: boolean;
	private withRenotes: boolean;

	constructor(
		@Inject(DI.userListsRepository) private userListsRepository: UserListsRepository,
		@Inject(DI.userListMembershipsRepository) private userListMembershipsRepository: UserListMembershipsRepository,
		@Inject(REQUEST) request: ChannelRequest,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject): Promise<boolean> {
		if (typeof params.listId !== 'string') return false;
		this.listId = params.listId;
		this.withFiles = !!(params.withFiles ?? false);
		this.withRenotes = !!(params.withRenotes ?? true);

		if (!(await this.userListsRepository.exists({ where: { id: this.listId, userId: this.user!.id } }))) return false;
		this.subscriber.on(`userListStream:${this.listId}`, this.onListEvent);
		this.subscriber.on('notesStream', this.onNote);
		void this.updateListUsers();
		return true;
	}

	@bindThis
	private onListEvent(data: GlobalEvents['userList']['payload']) {
		if (data.type === 'internalListDeleted') {
			this.isListDeleted = true;
			this.listUsersFetchCount++;
			this.membershipsMap = {};
		} else if (data.type === 'internalMembershipUpdated') {
			void this.updateListUsers();
		} else if (data.type === 'userAdded' || data.type === 'userRemoved') {
			this.send(data);
		}
	}

	@bindThis
	private async updateListUsers() {
		const fetchCount = ++this.listUsersFetchCount;
		let memberships: Pick<MiUserListMembership, 'userId' | 'withReplies'>[];
		try {
			memberships = await this.userListMembershipsRepository.find({
				where: { userListId: this.listId },
				select: { userId: true, withReplies: true },
			});
		} catch {
			return;
		}
		if (fetchCount !== this.listUsersFetchCount) return;

		const map: Record<string, Pick<MiUserListMembership, 'withReplies'> | undefined> = {};
		for (const m of memberships) map[m.userId] = { withReplies: m.withReplies };
		this.membershipsMap = map;
	}

	@bindThis
	private async onNote(note: Packed<'Note'>) {
		const isMe = this.user!.id === note.userId;
		if (note.channelId) return;
		if (this.withFiles && (note.fileIds == null || note.fileIds.length === 0)) return;
		if (!Object.hasOwn(this.membershipsMap, note.userId)) return;
		if (!this.isNoteVisibleForMe(note)) return;

		if (note.reply) {
			const reply = note.reply;
			if (reply.userId !== this.user!.id && !isMe && reply.userId !== note.userId) {
				if (!this.membershipsMap[note.userId]?.withReplies) return;
				if (!this.isNoteVisibleForMe(reply)) return;
			}
		}

		if (isRenotePacked(note) && !isQuotePacked(note) && !this.withRenotes) return;
		if (this.isNoteMutedOrBlocked(note)) return;
		await this.deliverNote(note, { beforeSend: () => !this.isListDeleted });
	}

	@bindThis
	public dispose() {
		this.subscriber.off(`userListStream:${this.listId}`, this.onListEvent);
		this.subscriber.off('notesStream', this.onNote);
	}
}

@Injectable({ scope: Scope.TRANSIENT })
export class RoleTimelineChannel extends NoteStreamChannel {
	public readonly chName = 'roleTimeline';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private roleId: string;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		@Inject(DI.rolesRepository) private rolesRepository: RolesRepository,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject) {
		if (typeof params.roleId !== 'string') return false;
		this.roleId = params.roleId;
		if (!await this.isAvailable()) return false;
		this.subscriber.on(`roleTimelineStream:${this.roleId}`, this.onEvent);
		return true;
	}

	@bindThis
	private isAvailable(): Promise<boolean> {
		const repo = this.rolesRepository;
		let byRole = pendingRoleAvailability.get(repo);
		if (byRole == null) pendingRoleAvailability.set(repo, byRole = new Map());

		const roleId = this.roleId;
		const existing = byRole.get(roleId);
		if (existing != null) return existing;

		const check = new Promise<boolean>((resolve, reject) => {
			queueMicrotask(() => {
				if (byRole!.get(roleId) === check) byRole!.delete(roleId);
				try {
					repo.exists({ where: { id: roleId, isPublic: true, isExplorable: true } }).then(resolve, reject);
				} catch (error) {
					reject(error);
				}
			});
		});
		byRole.set(roleId, check);
		return check;
	}

	@bindThis
	private async onEvent(data: GlobalEvents['roleTimeline']['payload']) {
		if (!await this.isAvailable()) return;
		if (data.type !== 'note') {
			this.send(data.type, data.body);
			return;
		}
		const note = data.body;
		if (note.visibility !== 'public' || this.isBlockedBySignin(note) || this.isNoteMutedOrBlocked(note)) return;
		await this.deliverNote(note);
	}

	@bindThis public dispose() { this.subscriber.off(`roleTimelineStream:${this.roleId}`, this.onEvent); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class ChannelChannel extends NoteStreamChannel {
	public readonly chName = 'channel';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private channelId: string;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject) {
		if (typeof params.channelId !== 'string') return;
		this.channelId = params.channelId;
		this.subscriber.on('notesStream', this.onNote);
	}

	@bindThis
	private async onNote(note: Packed<'Note'>) {
		if (note.channelId !== this.channelId) return;
		if (this.isBlockedBySignin(note) || !this.isNoteVisibleForMe(note) || this.isNoteMutedOrBlocked(note)) return;
		await this.deliverNote(note);
	}

	protected override isNoteMutedOrBlocked(note: Packed<'Note'>): boolean {
		if (isInstanceMuted(note, this.userMutedInstances)) return true;
		if (isUserRelated(note, this.userIdsWhoMeMuting) || isUserRelated(note, this.userIdsWhoBlockingMe)) return true;
		if (isRenotePacked(note) && !isQuotePacked(note) && this.userIdsWhoMeMutingRenotes.has(note.user.id)) return true;
		if (note.renote?.channelId && note.renote.channelId !== this.channelId && this.mutingChannels.has(note.renote.channelId)) return true;
		return false;
	}

	@bindThis public dispose() { this.subscriber.off('notesStream', this.onNote); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class HashtagChannel extends NoteStreamChannel {
	public readonly chName = 'hashtag';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private q: string[][];

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject): Promise<boolean> {
		if (!Array.isArray(params.q) || params.q.length < 1 || params.q.length > MAX_TAG_GROUPS) return false;
		if (!params.q.every((x): x is string[] => (
			Array.isArray(x) && x.length >= 1 && x.length <= MAX_TAGS_PER_GROUP &&
			x.every(y => typeof y === 'string' && y.length >= 1 && Array.from(y).length <= MAX_TAG_LENGTH)
		))) return false;
		this.q = params.q.map(tags => tags.map(normalizeTag));
		this.subscriber.on('notesStream', this.onNote);
		return true;
	}

	@bindThis
	private async onNote(note: Packed<'Note'>) {
		const noteTags = note.tags ? note.tags.map((t: string) => t.toLowerCase()) : [];
		if (!this.q.some(tags => tags.every(tag => noteTags.includes(tag)))) return;
		if (!this.isNoteVisibleForMe(note) || this.isBlockedBySignin(note) || this.isNoteMutedOrBlocked(note)) return;
		await this.deliverNote(note);
	}

	@bindThis public dispose() { this.subscriber.off('notesStream', this.onNote); }
}

@Injectable({ scope: Scope.TRANSIENT })
export class AntennaChannel extends NoteStreamChannel {
	public readonly chName = 'antenna';
	public static shouldShare = false;
	public static requireCredential = true as const;
	public static kind = 'read:account';
	private antennaId: string;

	constructor(
		@Inject(REQUEST) request: ChannelRequest,
		@Inject(DI.antennasRepository) private antennasRepository: AntennasRepository,
		noteEntityService: NoteEntityService,
		noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request, noteEntityService, noteStreamingHidingService);
	}

	@bindThis
	public async init(params: JsonObject): Promise<boolean> {
		if (typeof params.antennaId !== 'string' || !this.user) return false;
		this.antennaId = params.antennaId;
		if (!(await this.antennasRepository.exists({ where: { id: this.antennaId, userId: this.user.id } }))) return false;
		this.subscriber.on(`antennaStream:${this.antennaId}`, this.onEvent);
		return true;
	}

	@bindThis
	private async onEvent(data: GlobalEvents['antenna']['payload']) {
		if (data.type !== 'note') {
			this.send(data.type, data.body);
			return;
		}
		const note = data.body;
		if (!this.isNoteVisibleForMe(note) || this.isNoteMutedOrBlocked(note)) return;
		await this.deliverNote(note, { withPollVotes: true });
	}

	@bindThis public dispose() { this.subscriber.off(`antennaStream:${this.antennaId}`, this.onEvent); }
}

export const TIMELINE_CHANNELS = [
	HomeTimelineChannel,
	HybridTimelineChannel,
	LocalTimelineChannel,
	GlobalTimelineChannel,
	UserListChannel,
	RoleTimelineChannel,
	ChannelChannel,
	HashtagChannel,
	AntennaChannel,
] as const;
