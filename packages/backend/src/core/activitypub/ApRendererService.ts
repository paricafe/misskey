/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createPublicKey, randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { In } from 'typeorm';
import * as mfm from 'mfm-js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { MiPartialLocalUser, MiLocalUser, MiPartialRemoteUser, MiRemoteUser, MiUser } from '@/models/User.js';
import type { IMentionedRemoteUsers, MiNote } from '@/models/Note.js';
import type { MiBlocking, MiChannel, MiFollowRequest } from '@/models/social-models.js';
import type { MiRelay } from '@/models/system-models.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiNoteReaction, MiPoll, MiPollVote } from '@/models/content-models.js';
import type { MiEmoji } from '@/models/moderation-models.js';
import { UserKeypairService } from '@/core/UserKeypairService.js';
import { MfmService } from '@/core/MfmService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import type { MiUserKeypair } from '@/models/user-models.js';
import type { UsersRepository, UserProfilesRepository, NotesRepository, DriveFilesRepository, PollsRepository, ChannelsRepository, MiMeta } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { IdService } from '@/core/IdService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { escapeHtml } from '@/misc/escape-html.js';
import { JsonLdService } from './JsonLdService.js';
import { ApMfmService } from './ApMfmService.js';
import { CONTEXT } from './misc/contexts.js';
import type { IAccept, IActivity, IAdd, IAnnounce, IApDocument, IApEmoji, IApHashtag, IApImage, IApMention, IBlock, ICreate, IDelete, IFlag, IFollow, IKey, ILike, IMove, IObject, IPost, IQuestion, IReject, IRemove, ITombstone, IUndo, IUpdate } from './type.js';

const AS_PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';

@Injectable()
export class ApRendererService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		private customEmojiService: CustomEmojiService,
		private userEntityService: UserEntityService,
		private driveFileEntityService: DriveFileEntityService,
		private jsonLdService: JsonLdService,
		private userKeypairService: UserKeypairService,
		private apMfmService: ApMfmService,
		private mfmService: MfmService,
		private idService: IdService,
		private utilityService: UtilityService,
		@Optional() @Inject(DI.channelsRepository) private channelsRepository?: ChannelsRepository,
	) {
	}

	private buildAudience(visibility: MiNote['visibility'], attributedTo: string, mentions: string[] = [], allowSpecified = true): { to: string[]; cc: string[] } {
		const followers = `${attributedTo}/followers`;
		if (visibility === 'public') return { to: [AS_PUBLIC], cc: [followers, ...mentions] };
		if (visibility === 'home') return { to: [followers], cc: [AS_PUBLIC, ...mentions] };
		if (visibility === 'followers') return { to: [followers], cc: mentions };
		if (!allowSpecified) throw new Error('renderAnnounce: cannot render non-public note');
		return { to: mentions, cc: [] };
	}

	private simpleImage(url: string): IApImage {
		return { type: 'Image', url, sensitive: false, name: null };
	}

	private withAudience<T extends IActivity>(activity: T, object: IObject): T {
		if (object.to) activity.to = object.to;
		if (object.cc) activity.cc = object.cc;
		return activity;
	}

	@bindThis
	public renderAccept(object: string | IObject, user: { id: MiUser['id']; host: null }): IAccept {
		return { type: 'Accept', actor: this.userEntityService.genLocalUserUri(user.id), object };
	}

	@bindThis
	public renderAdd(user: MiLocalUser, target: string | IObject | undefined, object: string | IObject): IAdd {
		return { type: 'Add', actor: this.userEntityService.genLocalUserUri(user.id), target, object };
	}

	@bindThis
	public renderAnnounce(object: string | IObject, note: MiNote): IAnnounce {
		const actor = this.userEntityService.genLocalUserUri(note.userId);
		const { to, cc } = this.buildAudience(note.visibility, actor, [], false);
		return {
			id: `${this.config.url}/notes/${note.id}/activity`,
			actor,
			type: 'Announce',
			published: this.idService.parse(note.id).date.toISOString(),
			to,
			cc,
			object,
		};
	}

	@bindThis
	public renderBlock(block: MiBlocking): IBlock {
		if (block.blockee?.uri == null) throw new Error('renderBlock: missing blockee uri');
		return {
			type: 'Block',
			id: `${this.config.url}/blocks/${block.id}`,
			actor: this.userEntityService.genLocalUserUri(block.blockerId),
			object: block.blockee.uri,
		};
	}

	@bindThis
	public renderCreate(object: IObject, note: MiNote): ICreate {
		return this.withAudience({
			id: `${this.config.url}/notes/${note.id}/activity`,
			actor: this.userEntityService.genLocalUserUri(note.userId),
			type: 'Create',
			published: this.idService.parse(note.id).date.toISOString(),
			object,
		}, object);
	}

	@bindThis
	public renderDelete(object: IObject | string, user: { id: MiUser['id']; host: null }): IDelete {
		return {
			type: 'Delete',
			actor: this.userEntityService.genLocalUserUri(user.id),
			object,
			published: new Date().toISOString(),
		};
	}

	@bindThis
	public renderDocument(file: MiDriveFile): IApDocument {
		return {
			type: 'Document',
			mediaType: file.webpublicType ?? file.type,
			url: this.driveFileEntityService.getPublicUrl(file),
			name: file.comment,
			width: file.properties?.width,
			height: file.properties?.height,
			sensitive: file.isSensitive,
		};
	}

	@bindThis
	public renderEmoji(emoji: MiEmoji): IApEmoji {
		return {
			id: `${this.config.url}/emojis/${emoji.name}`,
			type: 'Emoji',
			name: `:${emoji.name}:`,
			updated: (emoji.updatedAt ?? new Date()).toISOString(),
			icon: { type: 'Image', mediaType: emoji.type ?? 'image/png', url: emoji.publicUrl || emoji.originalUrl },
			_misskey_license: { freeText: emoji.license },
		};
	}

	@bindThis
	public renderFlag(user: MiLocalUser, object: IObject | string, content: string): IFlag {
		return { type: 'Flag', actor: this.userEntityService.genLocalUserUri(user.id), content, object };
	}

	@bindThis
	public renderFollowRelay(relay: MiRelay, relayActor: MiLocalUser): IFollow {
		return {
			id: `${this.config.url}/activities/follow-relay/${relay.id}`,
			type: 'Follow',
			actor: this.userEntityService.genLocalUserUri(relayActor.id),
			object: AS_PUBLIC,
		};
	}

	@bindThis
	public async renderFollowUser(id: MiUser['id']): Promise<string> {
		const user = await this.usersRepository.findOneByOrFail({ id }) as MiPartialLocalUser | MiPartialRemoteUser;
		return this.userEntityService.getUserUri(user);
	}

	@bindThis
	public renderFollow(follower: MiPartialLocalUser | MiPartialRemoteUser, followee: MiPartialLocalUser | MiPartialRemoteUser, requestId?: string): IFollow {
		return {
			id: requestId ?? `${this.config.url}/follows/${follower.id}/${followee.id}`,
			type: 'Follow',
			actor: this.userEntityService.getUserUri(follower),
			object: this.userEntityService.getUserUri(followee),
		};
	}

	@bindThis
	public getLocalFollowRequestActivityId(request: Pick<MiFollowRequest, 'id' | 'requestId'>): string {
		return request.requestId ?? `${this.config.url}/follows/${request.id}`;
	}

	@bindThis
	public renderHashtag(tag: string): IApHashtag {
		return { type: 'Hashtag', href: `${this.config.url}/tags/${encodeURIComponent(tag)}`, name: `#${tag}` };
	}

	@bindThis
	public renderImage(file: MiDriveFile): IApImage {
		return { type: 'Image', url: this.driveFileEntityService.getPublicUrl(file), sensitive: file.isSensitive, name: file.comment };
	}

	@bindThis
	public renderIdenticon(user: MiLocalUser): IApImage {
		return this.simpleImage(this.userEntityService.getIdenticonUrl(user));
	}

	@bindThis
	public renderSystemAvatar(user: MiLocalUser): IApImage {
		return this.meta.iconUrl == null ? this.renderIdenticon(user) : this.simpleImage(this.meta.iconUrl);
	}

	@bindThis
	public renderSystemBanner(): IApImage | null {
		return this.meta.bannerUrl == null ? null : this.simpleImage(this.meta.bannerUrl);
	}

	@bindThis
	public renderKey(user: MiLocalUser, key: MiUserKeypair, postfix?: string): IKey {
		return {
			id: `${this.config.url}/users/${user.id}${postfix ?? '/publickey'}`,
			type: 'Key',
			owner: this.userEntityService.genLocalUserUri(user.id),
			publicKeyPem: createPublicKey(key.publicKey).export({ type: 'spki', format: 'pem' }),
		};
	}

	@bindThis
	public async renderLike(noteReaction: MiNoteReaction, note: { uri: string | null }): Promise<ILike> {
		const reaction = noteReaction.reaction;
		const object: ILike = {
			type: 'Like',
			id: `${this.config.url}/likes/${noteReaction.id}`,
			actor: `${this.config.url}/users/${noteReaction.userId}`,
			object: note.uri || `${this.config.url}/notes/${noteReaction.noteId}`,
			content: reaction,
			_misskey_reaction: reaction,
		};
		if (reaction.startsWith(':')) {
			const emoji = (await this.customEmojiService.localEmojisCache.fetch()).get(reaction.replaceAll(':', ''));
			if (emoji && !emoji.localOnly) object.tag = [this.renderEmoji(emoji)];
		}
		return object;
	}

	@bindThis
	public renderMention(mention: MiPartialLocalUser | MiPartialRemoteUser): IApMention {
		return {
			type: 'Mention',
			href: this.userEntityService.getUserUri(mention),
			name: this.userEntityService.isRemoteUser(mention) ? `@${mention.username}@${mention.host}` : `@${(mention as MiLocalUser).username}`,
		};
	}

	@bindThis
	public renderMove(src: MiPartialLocalUser | MiPartialRemoteUser, dst: MiPartialLocalUser | MiPartialRemoteUser): IMove {
		const actor = this.userEntityService.getUserUri(src);
		return { id: `${this.config.url}/moves/${src.id}/${dst.id}`, actor, type: 'Move', object: actor, target: this.userEntityService.getUserUri(dst) };
	}

	@bindThis
	public async renderNote(note: MiNote, dive = true): Promise<IPost> {
		let inReplyTo: any;
		if (note.replyId) {
			const parent = await this.notesRepository.findOneBy({ id: note.replyId });
			if (parent != null && await this.usersRepository.exists({ where: { id: parent.userId } })) {
				inReplyTo = parent.uri ?? (dive ? await this.renderNote(parent, false) : `${this.config.url}/notes/${parent.id}`);
			}
		} else {
			inReplyTo = null;
		}

		let quote: string | undefined;
		if (note.renoteId) {
			const renote = await this.notesRepository.findOneBy({ id: note.renoteId });
			if (renote) quote = renote.uri || `${this.config.url}/notes/${renote.id}`;
		}

		const attributedTo = this.userEntityService.genLocalUserUri(note.userId);
		const mentions = (JSON.parse(note.mentionedRemoteUsers) as IMentionedRemoteUsers).map(x => x.uri);
		const { to, cc } = this.buildAudience(note.visibility, attributedTo, mentions);

		const [mentionedUsers, files, poll, emojis, federatedChannel] = await Promise.all([
			note.mentions.length > 0 ? this.usersRepository.findBy({ id: In(note.mentions) }) : [],
			note.fileIds.length > 0
				? this.driveFilesRepository.findBy({ id: In(note.fileIds) }).then(items => note.fileIds.map(id => items.find(i => i.id === id)).filter(x => x != null))
				: [] as MiDriveFile[],
			note.hasPoll ? this.pollsRepository.findOneBy({ noteId: note.id }) : null,
			this.getEmojis(note.emojis),
			note.channelId && this.channelsRepository
				? this.channelsRepository.findOne({ where: { id: note.channelId }, select: { id: true, federationEnabled: true, handle: true, isArchived: true, allowRenoteToExternal: true } })
				: null,
		]);

		const channelAudience = (note.visibility === 'public' || note.visibility === 'home')
			&& federatedChannel?.federationEnabled
			&& !federatedChannel.isArchived
			&& (federatedChannel.allowRenoteToExternal ?? true)
			? this.genChannelUri(federatedChannel.id)
			: undefined;
		if (channelAudience) {
			if (note.visibility === 'home') {
				const followersUri = `${attributedTo}/followers`;
				for (const list of [to, cc]) {
					const idx = list.indexOf(followersUri);
					if (idx !== -1) list.splice(idx, 1);
				}
				if (!to.includes(channelAudience)) to.push(channelAudience);
			} else if (!to.includes(channelAudience) && !cc.includes(channelAudience)) {
				cc.push(channelAudience);
			}
		}

		const text = note.text ?? '';
		const quoteHtml = quote != null ? `<span class="quote-inline">RE: <a href="${escapeHtml(quote)}">${escapeHtml(quote)}</a></span>` : null;
		const alreadyMentionsChannel = federatedChannel?.handle
			? new RegExp(`(?<![a-zA-Z0-9_])@${federatedChannel.handle}(?:@${this.config.host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})?(?![a-zA-Z0-9_])`, 'i').test(text)
			: false;
		const channelFooterHtml = channelAudience && federatedChannel?.handle && !alreadyMentionsChannel
			? `<span class="channel-inline">📺 <span class="h-card"><a href="${escapeHtml(channelAudience)}" class="u-url mention">@<span>${escapeHtml(federatedChannel.handle)}@${escapeHtml(this.config.host)}</span></a></span></span>`
			: null;
		const channelFooterMfm = channelAudience && federatedChannel?.handle && !alreadyMentionsChannel
			? `📺 @${federatedChannel.handle}@${this.config.host}`
			: null;
		const extraHtmlParts = [quoteHtml, channelFooterHtml].filter((x): x is string => x != null);
		const extraHtml = extraHtmlParts.length > 0
			? `${text.length > 0 ? '<br><br>' : ''}${extraHtmlParts.join('<br><br>')}`
			: null;
		const outboundText = channelFooterMfm
			? (text.length > 0 ? `${text}\n\n${channelFooterMfm}` : channelFooterMfm)
			: text;
		const summary = note.cw === '' ? String.fromCharCode(0x200B) : note.cw;
		const { content, noMisskeyContent } = this.apMfmService.getNoteHtml(note, extraHtml);

		const tag: IObject[] = [
			...note.tags.map(tag => this.renderHashtag(tag)),
			...mentionedUsers.map(u => this.renderMention(u as MiLocalUser | MiRemoteUser)),
			...emojis.filter(e => !e.localOnly).map(e => this.renderEmoji(e)),
		];
		if (channelAudience && federatedChannel?.handle && !tag.some(t => t.type === 'Mention' && t.href === channelAudience)) {
			tag.push({
				type: 'Mention',
				href: channelAudience,
				name: `@${federatedChannel.handle}@${this.config.host}`,
			});
		}

		const asPoll = poll ? {
			type: 'Question',
			[poll.expiresAt && poll.expiresAt < new Date() ? 'closed' : 'endTime']: poll.expiresAt,
			[poll.multiple ? 'anyOf' : 'oneOf']: poll.choices.map((name, i) => ({
				type: 'Note',
				name,
				replies: { type: 'Collection', totalItems: poll.votes[i] },
			})),
		} as const : {};

		return {
			id: `${this.config.url}/notes/${note.id}`,
			type: 'Note',
			updated: note.updatedAt?.toISOString(),
			attributedTo,
			summary: summary ?? undefined,
			content: content ?? undefined,
			...(noMisskeyContent ? {} : {
				_misskey_content: outboundText,
				source: { content: outboundText, mediaType: 'text/x.misskeymarkdown' },
			}),
			_misskey_quote: quote,
			quoteUrl: quote,
			published: this.idService.parse(note.id).date.toISOString(),
			to,
			cc,
			...(channelAudience ? { audience: channelAudience } : {}),
			inReplyTo,
			attachment: files.map(x => this.renderDocument(x)),
			sensitive: note.cw != null || files.some(file => file.isSensitive),
			tag,
			...asPoll,
		};
	}

	@bindThis
	public async renderPerson(user: MiLocalUser) {
		const id = this.userEntityService.genLocalUserUri(user.id);
		const isSystem = user.username.includes('.');
		const [avatar, banner, profile, emojis, keypair] = await Promise.all([
			user.avatarId ? this.driveFilesRepository.findOneBy({ id: user.avatarId }) : undefined,
			user.bannerId ? this.driveFilesRepository.findOneBy({ id: user.bannerId }) : undefined,
			this.userProfilesRepository.findOneByOrFail({ userId: user.id }),
			this.getEmojis(user.emojis),
			this.userKeypairService.getUserKeypair(user.id),
		]);

		const urlSafeRegex = /^(?:http[s]?:\/\/.)?(?:www\.)?[-a-zA-Z0-9@%._\+~#=]{2,256}\.[a-z]{2,6}\b(?:[-a-zA-Z0-9@:%_\+.~#?&\/\/=]*)/;
		const tryRewriteUrl = (maybeUrl: string) => {
			try {
				const match = maybeUrl.match(urlSafeRegex);
				if (!match) return maybeUrl;
				const urlPartParsed = new URL(match[0]);
				return `<a href="${urlPartParsed.href}" rel="me nofollow noopener" target="_blank">${match[0]}</a>${maybeUrl.slice(match[0].length)}`;
			} catch {
				return maybeUrl;
			}
		};

		const attachment = profile.fields.map(field => ({
			type: 'PropertyValue',
			name: field.name,
			value: (field.value.startsWith('http://') || field.value.startsWith('https://')) ? tryRewriteUrl(field.value) : field.value,
		}));

		const person: any = {
			type: isSystem ? 'Application' : user.isBot ? 'Service' : 'Person',
			id,
			inbox: `${id}/inbox`,
			outbox: `${id}/outbox`,
			followers: `${id}/followers`,
			following: `${id}/following`,
			featured: `${id}/collections/featured`,
			sharedInbox: `${this.config.url}/inbox`,
			endpoints: { sharedInbox: `${this.config.url}/inbox` },
			url: `${this.config.url}/@${user.username}`,
			preferredUsername: user.username,
			name: user.name,
			summary: profile.description ? this.mfmService.toHtml(mfm.parse(profile.description)) : null,
			_misskey_summary: profile.description,
			_misskey_followedMessage: profile.followedMessage,
			_misskey_requireSigninToViewContents: user.requireSigninToViewContents,
			_misskey_makeNotesFollowersOnlyBefore: user.makeNotesFollowersOnlyBefore,
			_misskey_makeNotesHiddenBefore: user.makeNotesHiddenBefore,
			icon: avatar ? this.renderImage(avatar) : isSystem ? this.renderSystemAvatar(user) : this.renderIdenticon(user),
			image: banner ? this.renderImage(banner) : isSystem ? this.renderSystemBanner() : null,
			tag: [...emojis.filter(e => !e.localOnly).map(e => this.renderEmoji(e)), ...user.tags.map(t => this.renderHashtag(t))],
			manuallyApprovesFollowers: user.isLocked,
			discoverable: user.isExplorable,
			publicKey: this.renderKey(user, keypair, '#main-key'),
			isCat: user.isCat,
			attachment: attachment.length ? attachment : undefined,
		};

		if (user.movedToUri) person.movedTo = user.movedToUri;
		if (user.alsoKnownAs) person.alsoKnownAs = user.alsoKnownAs;
		if (profile.birthday) person['vcard:bday'] = profile.birthday;
		if (profile.location) person['vcard:Address'] = profile.location;
		return person;
	}

	@bindThis
	public renderQuestion(user: { id: MiUser['id'] }, note: MiNote, poll: MiPoll): IQuestion {
		return {
			type: 'Question',
			id: `${this.config.url}/questions/${note.id}`,
			actor: this.userEntityService.genLocalUserUri(user.id),
			content: note.text ?? '',
			[poll.multiple ? 'anyOf' : 'oneOf']: poll.choices.map((name, i) => ({
				name,
				_misskey_votes: poll.votes[i],
				replies: { type: 'Collection', totalItems: poll.votes[i] },
			})),
		};
	}

	@bindThis
	public renderReject(object: string | IObject, user: { id: MiUser['id'] }): IReject {
		return { type: 'Reject', actor: this.userEntityService.genLocalUserUri(user.id), object };
	}

	@bindThis
	public renderRemove(user: { id: MiUser['id'] }, target: string | IObject | undefined, object: string | IObject): IRemove {
		return { type: 'Remove', actor: this.userEntityService.genLocalUserUri(user.id), target, object };
	}

	@bindThis
	public renderTombstone(id: string): ITombstone {
		return { id, type: 'Tombstone' };
	}

	@bindThis
	public renderUndo(object: string | IObject, user: { id: MiUser['id'] }): IUndo {
		const id = typeof object !== 'string' && typeof object.id === 'string' && this.utilityService.isUriLocal(object.id) ? `${object.id}/undo` : undefined;
		return {
			type: 'Undo',
			...(id ? { id } : {}),
			actor: this.userEntityService.genLocalUserUri(user.id),
			object,
			published: new Date().toISOString(),
		};
	}

	@bindThis
	public renderUpdate(object: string | IObject, user: { id: MiUser['id'] }): IUpdate {
		return {
			id: `${this.config.url}/users/${user.id}#updates/${Date.now()}`,
			actor: this.userEntityService.genLocalUserUri(user.id),
			type: 'Update',
			to: [AS_PUBLIC],
			object,
			published: new Date().toISOString(),
		};
	}

	@bindThis
	public renderUpdateNote(object: IPost, note: { id: MiNote['id']; userId: MiNote['userId'] }): IUpdate {
		return this.withAudience({
			id: `${this.config.url}/notes/${note.id}#updates/${Date.now()}`,
			actor: this.userEntityService.genLocalUserUri(note.userId),
			type: 'Update',
			published: new Date().toISOString(),
			object,
		}, object);
	}

	@bindThis
	public renderVote(user: { id: MiUser['id'] }, vote: MiPollVote, note: MiNote, poll: MiPoll, pollOwner: MiRemoteUser): ICreate {
		const actor = this.userEntityService.genLocalUserUri(user.id);
		return {
			id: `${this.config.url}/users/${user.id}#votes/${vote.id}/activity`,
			actor,
			type: 'Create',
			to: [pollOwner.uri],
			published: new Date().toISOString(),
			object: {
				id: `${this.config.url}/users/${user.id}#votes/${vote.id}`,
				type: 'Note',
				attributedTo: actor,
				to: [pollOwner.uri],
				inReplyTo: note.uri,
				name: poll.choices[vote.choice],
			},
		};
	}

	@bindThis
	public addContext<T extends IObject>(x: T): T & { '@context': any; id: string } {
		if (typeof x === 'object' && x.id == null) x.id = `${this.config.url}/${randomUUID()}`;
		return Object.assign({ '@context': CONTEXT }, x as T & { id: string });
	}

	@bindThis
	public async attachLdSignature(activity: any, user: { id: MiUser['id']; host: null }): Promise<IActivity> {
		const keypair = await this.userKeypairService.getUserKeypair(user.id);
		const jsonLd = this.jsonLdService.use();
		jsonLd.debug = false;
		return await jsonLd.signRsaSignature2017(activity, keypair.privateKey, `${this.config.url}/users/${user.id}#main-key`);
	}

	@bindThis
	public genChannelUri(channelId: MiChannel['id']): string {
		return `${this.config.url}/channels/${channelId}`;
	}

	@bindThis
	public renderChannelKey(channel: Pick<MiChannel, 'id' | 'publicKeyPem'>, postfix = '/publickey'): IKey {
		if (!channel.publicKeyPem) throw new Error(`renderChannelKey: channel ${channel.id} missing publicKeyPem`);
		const owner = this.genChannelUri(channel.id);
		return {
			id: `${owner}${postfix}`,
			type: 'Key',
			owner,
			publicKeyPem: createPublicKey(channel.publicKeyPem).export({ type: 'spki', format: 'pem' }),
		};
	}

	@bindThis
	public async renderGroup(channel: MiChannel) {
		const id = this.genChannelUri(channel.id);
		const [avatar, banner] = await Promise.all([
			channel.avatarId ? this.driveFilesRepository.findOneBy({ id: channel.avatarId }) : null,
			channel.bannerId ? this.driveFilesRepository.findOneBy({ id: channel.bannerId }) : null,
		]);
		const icon = avatar
			? this.renderImage(avatar)
			: banner
				? this.renderImage(banner)
				: this.meta.iconUrl
					? this.simpleImage(this.meta.iconUrl)
					: null;
		const image = banner ? this.renderImage(banner) : null;

		return {
			type: 'Group',
			id,
			inbox: `${id}/inbox`,
			outbox: `${id}/outbox`,
			followers: `${id}/followers`,
			sharedInbox: `${this.config.url}/inbox`,
			endpoints: { sharedInbox: `${this.config.url}/inbox` },
			url: id,
			preferredUsername: channel.handle,
			name: channel.name,
			summary: (channel.description ? this.mfmService.toHtml(mfm.parse(channel.description)) : undefined) ?? undefined,
			_misskey_summary: channel.description ?? undefined,
			...(icon ? { icon } : {}),
			...(image ? { image } : {}),
			...(channel.userId ? { attributedTo: [this.userEntityService.genLocalUserUri(channel.userId)] } : {}),
			manuallyApprovesFollowers: false,
			discoverable: !channel.isArchived,
			publicKey: this.renderChannelKey(channel, '#main-key'),
			postingRestrictedToMods: channel.postPolicy === 'local_only',
		};
	}

	@bindThis
	public renderChannelAccept(object: string | IObject, channel: Pick<MiChannel, 'id'>): IAccept {
		return { type: 'Accept', actor: this.genChannelUri(channel.id), object };
	}

	@bindThis
	public renderChannelReject(object: string | IObject, channel: Pick<MiChannel, 'id'>): IReject {
		return { type: 'Reject', actor: this.genChannelUri(channel.id), object };
	}

	@bindThis
	public renderChannelAnnounce(
		channel: Pick<MiChannel, 'id'>,
		note: Pick<MiNote, 'id' | 'uri' | 'userId'>,
		authorUri?: string,
		publishedAt?: Date,
	): IAnnounce {
		const actor = this.genChannelUri(channel.id);
		const objectUri = note.uri || `${this.config.url}/notes/${note.id}`;
		const to = [`${actor}/followers`];
		const cc = [AS_PUBLIC];
		if (authorUri && !cc.includes(authorUri)) cc.push(authorUri);
		const noteDate = this.idService.parse(note.id).date;
		const effectivePublished = publishedAt && publishedAt.getTime() > noteDate.getTime()
			? publishedAt
			: noteDate;
		return {
			id: `${actor}/announces/${note.id}`,
			type: 'Announce',
			actor,
			published: effectivePublished.toISOString(),
			to,
			cc,
			object: objectUri,
		};
	}

	@bindThis
	public renderChannelUndo(object: string | IObject, channel: Pick<MiChannel, 'id'>): IUndo {
		const id = typeof object !== 'string' && typeof object.id === 'string' && this.utilityService.isUriLocal(object.id)
			? `${object.id}/undo`
			: undefined;
		return {
			type: 'Undo',
			...(id ? { id } : {}),
			actor: this.genChannelUri(channel.id),
			object,
			published: new Date().toISOString(),
		};
	}

	@bindThis
	public renderChannelUpdate(object: IObject, channel: Pick<MiChannel, 'id'>): IUpdate {
		const actor = this.genChannelUri(channel.id);
		return {
			id: `${actor}#updates/${Date.now()}`,
			type: 'Update',
			actor,
			to: [AS_PUBLIC],
			cc: [`${actor}/followers`],
			object,
			published: new Date().toISOString(),
		};
	}

	@bindThis
	public renderOrderedCollectionPage(id: string, totalItems: any, orderedItems: any, partOf: string, prev?: string, next?: string) {
		return { id, partOf, type: 'OrderedCollectionPage', totalItems, orderedItems, ...(prev ? { prev } : {}), ...(next ? { next } : {}) };
	}

	@bindThis
	public renderOrderedCollection(id: string, totalItems: number, first?: string, last?: string, orderedItems?: IObject[]) {
		return { id, type: 'OrderedCollection', totalItems, ...(first ? { first } : {}), ...(last ? { last } : {}), ...(orderedItems ? { orderedItems } : {}) };
	}

	@bindThis
	private async getEmojis(names: string[]): Promise<MiEmoji[]> {
		if (names.length === 0) return [];
		const allEmojis = await this.customEmojiService.localEmojisCache.fetch();
		return names.map(name => allEmojis.get(name)).filter(x => x != null);
	}
}
