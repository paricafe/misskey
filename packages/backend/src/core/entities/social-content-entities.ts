/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { In } from 'typeorm';
import { MAX_CHANNEL_PINNED_NOTES } from '@/const.js';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import type { ReactionService } from '@/core/ReactionService.js';
import { DebounceLoader } from '@/misc/loader.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import type { Packed } from '@/misc/json-schema.js';
import type {
	AntennasRepository,
	ChannelFavoritesRepository,
	ChannelFollowingsRepository,
	ChannelMutingRepository,
	ChannelsRepository,
	ClipFavoritesRepository,
	ClipNotesRepository,
	ClipsRepository,
	DriveFilesRepository,
	MiDriveFile,
	MiNote,
	MiNoteDraft,
	NoteDraftsRepository,
	NoteFavoritesRepository,
	NoteReactionsRepository,
	NotesRepository,
} from '@/models/_.js';
import type { MiAntenna, MiChannel } from '@/models/social-models.js';
import type { MiClip, MiHashtag, MiNoteFavorite, MiNoteReaction } from '@/models/content-models.js';
import type { MiUser } from '@/models/User.js';
import { DriveFileEntityService } from './DriveFileEntityService.js';
import { NoteEntityService } from './NoteEntityService.js';
import { UserEntityService } from './UserEntityService.js';
import { indexBy, isoIdDate, loadEntity, nullIfEntityNotFound, packUsersToMap, resolveEntitiesById } from './entity-helpers.js';

@Injectable()
export class AntennaEntityService {
	constructor(
		@Inject(DI.antennasRepository)
		private antennasRepository: AntennasRepository,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(src: MiAntenna['id'] | MiAntenna): Promise<Packed<'Antenna'>> {
		const antenna = await loadEntity(this.antennasRepository, src);
		return {
			id: antenna.id,
			createdAt: isoIdDate(this.idService, antenna.id),
			name: antenna.name,
			keywords: antenna.keywords,
			excludeKeywords: antenna.excludeKeywords,
			src: antenna.src,
			userListId: antenna.userListId,
			users: antenna.users,
			caseSensitive: antenna.caseSensitive,
			localOnly: antenna.localOnly,
			excludeBots: antenna.excludeBots,
			withReplies: antenna.withReplies,
			withFile: antenna.withFile,
			excludeNotesInSensitiveChannel: antenna.excludeNotesInSensitiveChannel,
			isActive: antenna.isActive,
			hasUnreadNote: false,
			notify: false,
		};
	}
}

function getPinnedNoteIds(channel: MiChannel): string[] {
	// 上限の導入前に保存されたチャンネルでは、ピン留めされたノートの件数が上限を超えている場合がある。
	return [...new Set(channel.pinnedNoteIds.slice(0, MAX_CHANNEL_PINNED_NOTES))];
}

@Injectable()
export class ChannelEntityService {
	constructor(
		@Inject(DI.channelsRepository)
		private channelsRepository: ChannelsRepository,
		@Inject(DI.channelFollowingsRepository)
		private channelFollowingsRepository: ChannelFollowingsRepository,
		@Inject(DI.channelFavoritesRepository)
		private channelFavoritesRepository: ChannelFavoritesRepository,
		@Inject(DI.channelMutingRepository)
		private channelMutingRepository: ChannelMutingRepository,
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,
		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,
		private noteEntityService: NoteEntityService,
		private driveFileEntityService: DriveFileEntityService,
		private idService: IdService,
		@Optional() @Inject(DI.config) private config?: Config,
	) {}

	@bindThis
	public async pack(
		src: MiChannel['id'] | MiChannel,
		me?: { id: MiUser['id'] } | null,
		detailed?: boolean,
		opts?: {
			bannerFiles?: Map<MiDriveFile['id'], MiDriveFile>;
			followings?: Set<MiChannel['id']>;
			favorites?: Set<MiChannel['id']>;
			muting?: Set<MiChannel['id']>;
			pinnedNotes?: Map<MiNote['id'], MiNote>;
		},
	): Promise<Packed<'Channel'>> {
		const channel = await loadEntity(this.channelsRepository, src);
		const bannerFile = channel.bannerId
			? opts?.bannerFiles?.get(channel.bannerId) ?? await this.driveFilesRepository.findOneBy({ id: channel.bannerId })
			: null;
		const avatarFile = channel.avatarId
			? opts?.bannerFiles?.get(channel.avatarId) ?? await this.driveFilesRepository.findOneBy({ id: channel.avatarId })
			: null;

		let isFollowing = false;
		let isFavorited = false;
		let isMuting = false;
		if (me) {
			isFollowing = opts?.followings?.has(channel.id) ?? await this.channelFollowingsRepository.exists({ where: { followerId: me.id, followeeId: channel.id } });
			isFavorited = opts?.favorites?.has(channel.id) ?? await this.channelFavoritesRepository.exists({ where: { userId: me.id, channelId: channel.id } });
			isMuting = opts?.muting?.has(channel.id) ?? await this.channelMutingRepository.exists({ where: { userId: me.id, channelId: channel.id } });
		}

		const pinnedNoteIds = getPinnedNoteIds(channel);
		let pinnedNotes: Packed<'Note'>[] | undefined;
		if (detailed) {
			const notesById = opts?.pinnedNotes ?? new Map(
				(pinnedNoteIds.length > 0 ? await this.notesRepository.findBy({ id: In(pinnedNoteIds) }) : [])
					.map(note => [note.id, note]),
			);
			const orderedNotes = pinnedNoteIds.map(id => notesById.get(id)).filter((note): note is MiNote => note != null);
			const visibleFlags = await Promise.all(orderedNotes.map(n => this.noteEntityService.isVisibleForMe(n, me?.id ?? null)));
			const visibleNotes = orderedNotes.filter((_, i) => visibleFlags[i]);
			pinnedNotes = await this.noteEntityService.packMany(visibleNotes, me);
		}

		return {
			id: channel.id,
			createdAt: isoIdDate(this.idService, channel.id),
			lastNotedAt: channel.lastNotedAt ? channel.lastNotedAt.toISOString() : null,
			name: channel.name,
			description: channel.description,
			userId: channel.userId,
			bannerUrl: bannerFile ? this.driveFileEntityService.getPublicUrl(bannerFile) : null,
			bannerId: channel.bannerId,
			avatarUrl: avatarFile ? this.driveFileEntityService.getPublicUrl(avatarFile, 'avatar') : null,
			avatarId: channel.avatarId ?? null,
			pinnedNoteIds,
			color: channel.color,
			isArchived: channel.isArchived,
			usersCount: channel.usersCount,
			notesCount: channel.notesCount,
			isSensitive: channel.isSensitive,
			allowRenoteToExternal: channel.allowRenoteToExternal,
			broadcastToPublicTimeline: channel.broadcastToPublicTimeline ?? false,
			federationEnabled: channel.federationEnabled ?? false,
			handle: channel.handle ?? null,
			postPolicy: channel.postPolicy ?? 'followers',
			federatedAddress: (channel.federationEnabled && channel.handle && this.config?.host)
				? `@${channel.handle}@${this.config.host}`
				: null,
			...(me ? { isFollowing, isFavorited, isMuting, hasUnreadNote: false } : {}),
			...(pinnedNotes !== undefined ? { pinnedNotes } : {}),
		};
	}

	@bindThis
	public async packMany(
		src: MiChannel['id'][] | MiChannel[],
		me?: { id: MiUser['id'] } | null,
		detailed?: boolean,
	): Promise<Packed<'Channel'>[]> {
		const channels = (await resolveEntitiesById(this.channelsRepository, src)).sort((a, b) => a.id.localeCompare(b.id));
		if (channels.length === 0) return [];
		const channelIds = channels.map(it => it.id);
		const fileIds = [...new Set(channels.flatMap(it => [it.bannerId, it.avatarId]).filter((id): id is string => id != null))];
		const pinnedIds = detailed ? [...new Set(channels.flatMap(getPinnedNoteIds))] : [];

		const [bannerFiles, followings, favorites, muting, pinnedNotes] = await Promise.all([
			fileIds.length > 0 ? this.driveFilesRepository.findBy({ id: In(fileIds) }).then(xs => indexBy(xs, x => x.id)) : new Map<string, MiDriveFile>(),
			me ? this.channelFollowingsRepository.findBy({ followerId: me.id, followeeId: In(channelIds) }).then(xs => new Set(xs.map(x => x.followeeId))) : new Set<string>(),
			me ? this.channelFavoritesRepository.findBy({ userId: me.id, channelId: In(channelIds) }).then(xs => new Set(xs.map(x => x.channelId))) : new Set<string>(),
			me ? this.channelMutingRepository.findBy({ userId: me.id, channelId: In(channelIds) }).then(xs => new Set(xs.map(x => x.channelId))) : new Set<string>(),
			pinnedIds.length > 0 ? this.notesRepository.find({ where: { id: In(pinnedIds) } }).then(xs => indexBy(xs, x => x.id)) : undefined,
		]);

		return Promise.all(channels.map(it => this.pack(it, me, detailed, { bannerFiles, followings, favorites, muting, pinnedNotes })));
	}
}

@Injectable()
export class ClipEntityService {
	constructor(
		@Inject(DI.clipsRepository)
		private clipsRepository: ClipsRepository,
		@Inject(DI.clipNotesRepository)
		private clipNotesRepository: ClipNotesRepository,
		@Inject(DI.clipFavoritesRepository)
		private clipFavoritesRepository: ClipFavoritesRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiClip['id'] | MiClip,
		me?: { id: MiUser['id'] } | null,
		hint?: { packedUser?: Packed<'UserLite'>; favoritedCount?: number; isFavorited?: boolean; notesCount?: number },
	): Promise<Packed<'Clip'>> {
		const meId = me ? me.id : null;
		const clip = await loadEntity(this.clipsRepository, src);
		return awaitAll({
			id: clip.id,
			createdAt: isoIdDate(this.idService, clip.id),
			lastClippedAt: clip.lastClippedAt ? clip.lastClippedAt.toISOString() : null,
			userId: clip.userId,
			user: hint?.packedUser ?? this.userEntityService.pack(clip.user ?? clip.userId),
			name: clip.name,
			description: clip.description,
			isPublic: clip.isPublic,
			favoritedCount: hint?.favoritedCount !== undefined ? hint.favoritedCount : await this.clipFavoritesRepository.countBy({ clipId: clip.id }),
			isFavorited: meId ? (hint?.isFavorited !== undefined ? hint.isFavorited : await this.clipFavoritesRepository.exists({ where: { clipId: clip.id, userId: meId } })) : undefined,
			notesCount: meId === clip.userId ? (hint?.notesCount !== undefined ? hint.notesCount : await this.clipNotesRepository.countBy({ clipId: clip.id })) : undefined,
		});
	}

	@bindThis
	public async packMany(clips: MiClip[], me?: { id: MiUser['id'] } | null) {
		if (clips.length === 0) return [];
		const meId = me ? me.id : null;
		const clipIds = clips.map(c => c.id);
		const ownedClipIds = meId ? clips.filter(c => c.userId === meId).map(c => c.id) : [];
		const [userMap, favCountRows, myFavRows, noteCountRows] = await Promise.all([
			packUsersToMap(this.userEntityService, clips.map(c => c.user ?? c.userId), me),
			this.clipFavoritesRepository.createQueryBuilder('fav')
				.select('fav.clipId', 'clipId')
				.addSelect('COUNT(*)', 'count')
				.where('fav.clipId IN (:...clipIds)', { clipIds })
				.groupBy('fav.clipId')
				.getRawMany<{ clipId: string; count: string }>(),
			meId
				? this.clipFavoritesRepository.find({ where: { clipId: In(clipIds), userId: meId }, select: { clipId: true } })
				: Promise.resolve([]),
			ownedClipIds.length > 0
				? this.clipNotesRepository.createQueryBuilder('cn')
					.select('cn.clipId', 'clipId')
					.addSelect('COUNT(*)', 'count')
					.where('cn.clipId IN (:...ownedClipIds)', { ownedClipIds })
					.groupBy('cn.clipId')
					.getRawMany<{ clipId: string; count: string }>()
				: Promise.resolve([]),
		]);
		const favCounts = new Map(favCountRows.map(row => [row.clipId, Number(row.count)]));
		const myFavSet = new Set(myFavRows.map(row => row.clipId));
		const noteCounts = new Map(noteCountRows.map(row => [row.clipId, Number(row.count)]));
		return Promise.all(clips.map(clip => this.pack(clip, me, {
			packedUser: userMap.get(clip.userId),
			favoritedCount: favCounts.get(clip.id) ?? 0,
			isFavorited: meId ? myFavSet.has(clip.id) : undefined,
			notesCount: meId === clip.userId ? (noteCounts.get(clip.id) ?? 0) : undefined,
		})));
	}
}

@Injectable()
export class HashtagEntityService {
	@bindThis
	public async pack(src: MiHashtag): Promise<Packed<'Hashtag'>> {
		return {
			tag: src.name,
			mentionedUsersCount: src.mentionedUsersCount,
			mentionedLocalUsersCount: src.mentionedLocalUsersCount,
			mentionedRemoteUsersCount: src.mentionedRemoteUsersCount,
			attachedUsersCount: src.attachedUsersCount,
			attachedLocalUsersCount: src.attachedLocalUsersCount,
			attachedRemoteUsersCount: src.attachedRemoteUsersCount,
		};
	}

	@bindThis
	public packMany(hashtags: MiHashtag[]) {
		return Promise.all(hashtags.map(x => this.pack(x)));
	}
}

@Injectable()
export class NoteFavoriteEntityService {
	constructor(
		@Inject(DI.noteFavoritesRepository)
		private noteFavoritesRepository: NoteFavoritesRepository,
		private noteEntityService: NoteEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(src: MiNoteFavorite['id'] | MiNoteFavorite, me?: { id: MiUser['id'] } | null) {
		const favorite = await loadEntity(this.noteFavoritesRepository, src);
		return {
			id: favorite.id,
			createdAt: isoIdDate(this.idService, favorite.id),
			noteId: favorite.noteId,
			note: await this.noteEntityService.pack(favorite.note ?? favorite.noteId, me),
		};
	}

	@bindThis
	public packMany(favorites: (MiNoteFavorite['id'] | MiNoteFavorite)[], me: { id: MiUser['id'] }) {
		return Promise.all(favorites.map(x => this.pack(x, me)));
	}
}

@Injectable()
export class NoteReactionEntityService implements OnModuleInit {
	private userEntityService: UserEntityService;
	private noteEntityService: NoteEntityService;
	private reactionService: ReactionService;
	private idService: IdService;

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.noteReactionsRepository)
		private noteReactionsRepository: NoteReactionsRepository,
	) {}

	onModuleInit() {
		this.userEntityService = this.moduleRef.get('UserEntityService');
		this.noteEntityService = this.moduleRef.get('NoteEntityService');
		this.reactionService = this.moduleRef.get('ReactionService');
		this.idService = this.moduleRef.get('IdService');
	}

	@bindThis
	public async pack(
		src: MiNoteReaction['id'] | MiNoteReaction,
		me?: { id: MiUser['id'] } | null,
		_options?: object,
		hints?: { packedUser?: Packed<'UserLite'> },
	): Promise<Packed<'NoteReaction'>> {
		const reaction = await loadEntity(this.noteReactionsRepository, src);
		return {
			id: reaction.id,
			createdAt: isoIdDate(this.idService, reaction.id),
			user: hints?.packedUser ?? await this.userEntityService.pack(reaction.user ?? reaction.userId, me),
			type: this.reactionService.convertLegacyReaction(reaction.reaction),
		};
	}

	@bindThis
	public async packMany(reactions: MiNoteReaction[], me?: { id: MiUser['id'] } | null, options?: object): Promise<Packed<'NoteReaction'>[]> {
		const userMap = await packUsersToMap(this.userEntityService, reactions.map(r => r.user ?? r.userId), me);
		return Promise.all(reactions.map(r => this.pack(r, me, options, { packedUser: userMap.get(r.userId) })));
	}

	@bindThis
	public async packWithNote(
		src: MiNoteReaction['id'] | MiNoteReaction,
		me?: { id: MiUser['id'] } | null,
		_options?: object,
		hints?: { packedUser?: Packed<'UserLite'> },
	): Promise<Packed<'NoteReactionWithNote'>> {
		const reaction = await loadEntity(this.noteReactionsRepository, src);
		return {
			...(await this.pack(reaction, me, _options, hints)),
			note: await this.noteEntityService.pack(reaction.note ?? reaction.noteId, me),
		};
	}

	@bindThis
	public async packManyWithNote(reactions: MiNoteReaction[], me?: { id: MiUser['id'] } | null, options?: object): Promise<Packed<'NoteReactionWithNote'>[]> {
		const userMap = await packUsersToMap(this.userEntityService, reactions.map(r => r.user ?? r.userId), me);
		return Promise.all(reactions.map(r => this.packWithNote(r, me, options, { packedUser: userMap.get(r.userId) })));
	}
}

@Injectable()
export class NoteDraftEntityService implements OnModuleInit {
	private userEntityService: UserEntityService;
	private driveFileEntityService: DriveFileEntityService;
	private idService: IdService;
	private noteEntityService: NoteEntityService;
	private noteDraftLoader = new DebounceLoader(this.findNoteDraftOrFail);

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.noteDraftsRepository)
		private noteDraftsRepository: NoteDraftsRepository,
		@Inject(DI.channelsRepository)
		private channelsRepository: ChannelsRepository,
	) {}

	onModuleInit() {
		this.userEntityService = this.moduleRef.get('UserEntityService');
		this.driveFileEntityService = this.moduleRef.get('DriveFileEntityService');
		this.idService = this.moduleRef.get('IdService');
		this.noteEntityService = this.moduleRef.get('NoteEntityService');
	}

	@bindThis
	public async packAttachedFiles(
		fileIds: MiNote['fileIds'],
		packedFiles: Map<MiNote['fileIds'][number], Packed<'DriveFile'> | null>,
	): Promise<Packed<'DriveFile'>[]> {
		const missingIds = fileIds.filter(id => !packedFiles.has(id));
		if (missingIds.length) {
			for (const [k, v] of await this.driveFileEntityService.packManyByIdsMap(missingIds)) {
				packedFiles.set(k, v);
			}
		}
		return fileIds.map(id => packedFiles.get(id)).filter((x): x is Packed<'DriveFile'> => x != null);
	}

	@bindThis
	public async pack(
		src: MiNoteDraft['id'] | MiNoteDraft,
		me?: { id: MiUser['id'] } | null,
		options?: {
			detail?: boolean;
			skipHide?: boolean;
			withReactionAndUserPairCache?: boolean;
			_hint_?: {
				packedFiles: Map<MiNote['fileIds'][number], Packed<'DriveFile'> | null>;
				packedUsers: Map<MiUser['id'], Packed<'UserLite'>>;
			};
		},
	): Promise<Packed<'NoteDraft'>> {
		const opts = Object.assign({ detail: true }, options);
		const noteDraft = typeof src === 'object' ? src : await this.noteDraftLoader.load(src);
		const channel = noteDraft.channelId
			? noteDraft.channel ?? await this.channelsRepository.findOneBy({ id: noteDraft.channelId })
			: null;
		const packedFiles = options?._hint_?.packedFiles;
		const packedUsers = options?._hint_?.packedUsers;

		return awaitAll({
			id: noteDraft.id,
			createdAt: isoIdDate(this.idService, noteDraft.id),
			scheduledAt: noteDraft.scheduledAt?.getTime() ?? null,
			isActuallyScheduled: noteDraft.isActuallyScheduled,
			userId: noteDraft.userId,
			user: packedUsers?.get(noteDraft.userId) ?? this.userEntityService.pack(noteDraft.user ?? noteDraft.userId, me),
			text: noteDraft.text,
			cw: noteDraft.cw,
			visibility: noteDraft.visibility,
			localOnly: noteDraft.localOnly,
			reactionAcceptance: noteDraft.reactionAcceptance,
			visibleUserIds: noteDraft.visibleUserIds,
			hashtag: noteDraft.hashtag,
			fileIds: noteDraft.fileIds,
			files: packedFiles != null ? this.packAttachedFiles(noteDraft.fileIds, packedFiles) : this.driveFileEntityService.packManyByIds(noteDraft.fileIds),
			replyId: noteDraft.replyId,
			renoteId: noteDraft.renoteId,
			channelId: noteDraft.channelId,
			channel: channel ? {
				id: channel.id,
				name: channel.name,
				color: channel.color,
				isSensitive: channel.isSensitive,
				allowRenoteToExternal: channel.allowRenoteToExternal,
				federationEnabled: channel.federationEnabled ?? false,
				broadcastToPublicTimeline: channel.broadcastToPublicTimeline ?? false,
				userId: channel.userId,
			} : undefined,
			poll: noteDraft.hasPoll ? {
				choices: noteDraft.pollChoices,
				multiple: noteDraft.pollMultiple,
				expiresAt: noteDraft.pollExpiresAt?.toISOString(),
				expiredAfter: noteDraft.pollExpiredAfter,
			} : null,
			...(opts.detail ? {
				reply: noteDraft.replyId ? nullIfEntityNotFound(this.noteEntityService.pack(noteDraft.replyId, me, { detail: false, skipHide: opts.skipHide })) : undefined,
				renote: noteDraft.renoteId ? nullIfEntityNotFound(this.noteEntityService.pack(noteDraft.renoteId, me, { detail: true, skipHide: opts.skipHide })) : undefined,
			} : {}),
		});
	}

	@bindThis
	public async packMany(noteDrafts: MiNoteDraft[], me?: { id: MiUser['id'] } | null, options?: { detail?: boolean }) {
		if (noteDrafts.length === 0) return [];
		const fileIds = noteDrafts.flatMap(n => [n.fileIds, n.renote?.fileIds, n.reply?.fileIds]).flat().filter((x): x is string => x != null);
		const [packedFiles, packedUsers] = await Promise.all([
			fileIds.length > 0 ? this.driveFileEntityService.packManyByIdsMap(fileIds) : Promise.resolve(new Map<string, Packed<'DriveFile'> | null>()),
			packUsersToMap(this.userEntityService, noteDrafts.map(n => n.user ?? n.userId), me),
		]);
		return Promise.all(noteDrafts.map(n => this.pack(n, me, { ...options, _hint_: { packedFiles, packedUsers } })));
	}

	@bindThis
	private findNoteDraftOrFail(id: string): Promise<MiNoteDraft> {
		return this.noteDraftsRepository.findOneOrFail({ where: { id }, relations: { user: true } });
	}
}

export const SOCIAL_CONTENT_ENTITY_SERVICES = [
	AntennaEntityService,
	ChannelEntityService,
	ClipEntityService,
	HashtagEntityService,
	NoteFavoriteEntityService,
	NoteReactionEntityService,
	NoteDraftEntityService,
] as const;
