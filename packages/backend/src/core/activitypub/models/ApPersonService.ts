/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import * as Bull from 'bullmq';
import promiseLimit from 'promise-limit';
import { DataSource } from 'typeorm';
import { ModuleRef } from '@nestjs/core';
import { DI } from '@/di-symbols.js';
import type { FollowingsRepository, InstancesRepository, MiMeta, UserProfilesRepository, UserPublickeysRepository, UsersRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import type { MiLocalUser, MiRemoteUser } from '@/models/User.js';
import { MiUser, fieldNameSchema, fieldValueSchema } from '@/models/User.js';
import { truncate } from '@/misc/truncate.js';
import { sliceCodePoints, sliceCodeUnits } from '@/misc/slice-code-points.js';
import { MAX_USER_EMOJIS } from '@/const.js';
import type { CacheService } from '@/core/CacheService.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import type Logger from '@/logger.js';
import type { MiNote } from '@/models/Note.js';
import type { IdService } from '@/core/IdService.js';
import type { MfmService } from '@/core/MfmService.js';
import { toArray, toSingle } from '@/misc/prelude/array.js';
import type { GlobalEventService } from '@/core/GlobalEventService.js';
import type { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import type { FetchInstanceMetadataService } from '@/core/FetchInstanceMetadataService.js';
import { MiUserProfile } from '@/models/UserProfile.js';
import { MiUserPublickey, MiUserNotePining } from '@/models/user-models.js';
import type { InstanceChart, UsersChart } from '@/core/chart/charts.js';
import type { HashtagService } from '@/core/HashtagService.js';
import { StatusError } from '@/misc/status-error.js';
import type { UtilityService } from '@/core/UtilityService.js';
import type { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { RoleService } from '@/core/RoleService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import type { AccountMoveService } from '@/core/AccountMoveService.js';
import { checkHttps } from '@/misc/check-https.js';
import { getApId, getApType, getOneApHrefNullable, isActor, isCollection, isCollectionOrOrderedCollection, isEmoji, isPropertyValue } from '../type.js';
import { extractApHashtags } from './tag.js';
import type { ApNoteService } from './ApNoteService.js';
import type { ApMfmService } from '../ApMfmService.js';
import type { ApResolverService, Resolver } from '../ApResolverService.js';
import type { ApLoggerService } from '../ApLoggerService.js';
import type { ApImageService } from './ApImageService.js';
import type { IActor, ICollection, IObject, IOrderedCollection } from '../type.js';

const nameLength = 128;
const tagLength = 128;
const locationLength = 128;
const followedMessageLength = 256;
const summaryLength = 2048;
const MAX_REMOTE_PROFILE_FIELDS = 16;
const MAX_REMOTE_PROFILE_FIELD_VALUE_HTML_LENGTH = 8192;
const MAX_FEATURED_NOTES = 5;
const MAX_FEATURED_ITEMS_TO_RESOLVE = 10;

export function sanitizeCodePointBound(value: unknown, maxCodePoints: number): string | null {
	if (typeof value !== 'string') return null;
	const truncated = truncate(value, maxCodePoints);
	return truncated != null ? sliceCodePoints(truncated, maxCodePoints) : null;
}

export function sanitizeRemoteTags(rawTag: IObject | IObject[] | null | undefined): string[] {
	return extractApHashtags(rawTag)
		.splice(0, 32)
		.map((t) => sliceCodePoints(normalizeTag(t), tagLength))
		.filter((t) => t.length > 0);
}

type Field = Record<'name' | 'value', string>;

function isRoutineRemotePersonFetchError(err: unknown): boolean {
	if (err instanceof StatusError) {
		return !err.isRetryable || err.statusCode === 429;
	}
	return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

@Injectable()
export class ApPersonService implements OnModuleInit {
	private utilityService: UtilityService;
	private userEntityService: UserEntityService;
	private driveFileEntityService: DriveFileEntityService;
	private idService: IdService;
	private globalEventService: GlobalEventService;
	private federatedInstanceService: FederatedInstanceService;
	private fetchInstanceMetadataService: FetchInstanceMetadataService;
	private cacheService: CacheService;
	private apResolverService: ApResolverService;
	private apNoteService: ApNoteService;
	private apImageService: ApImageService;
	private apMfmService: ApMfmService;
	private mfmService: MfmService;
	private hashtagService: HashtagService;
	private usersChart: UsersChart;
	private instanceChart: InstanceChart;
	private apLoggerService: ApLoggerService;
	private accountMoveService: AccountMoveService;
	private logger: Logger;

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.userPublickeysRepository) private userPublickeysRepository: UserPublickeysRepository,
		@Inject(DI.instancesRepository) private instancesRepository: InstancesRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		private roleService: RoleService,
	) {
	}

	onModuleInit(): void {
		for (const [prop, token] of [
			['utilityService', 'UtilityService'],
			['userEntityService', 'UserEntityService'],
			['driveFileEntityService', 'DriveFileEntityService'],
			['idService', 'IdService'],
			['globalEventService', 'GlobalEventService'],
			['federatedInstanceService', 'FederatedInstanceService'],
			['fetchInstanceMetadataService', 'FetchInstanceMetadataService'],
			['cacheService', 'CacheService'],
			['apResolverService', 'ApResolverService'],
			['apNoteService', 'ApNoteService'],
			['apImageService', 'ApImageService'],
			['apMfmService', 'ApMfmService'],
			['mfmService', 'MfmService'],
			['hashtagService', 'HashtagService'],
			['usersChart', 'UsersChart'],
			['instanceChart', 'InstanceChart'],
			['apLoggerService', 'ApLoggerService'],
			['accountMoveService', 'AccountMoveService'],
		] as const) {
			(this as unknown as Record<string, unknown>)[prop] = this.moduleRef.get(token);
		}
		this.logger = this.apLoggerService.logger;
	}

	private parseDescription(person: IActor): string | null {
		if (person._misskey_summary) return truncate(person._misskey_summary, summaryLength);
		if (person.summary) return this.apMfmService.htmlToMfm(truncate(person.summary, summaryLength), { tag: person.tag });
		return null;
	}

	private resolveCollectionVisibilities(person: IActor, resolver: Resolver, retryableFallback: 'private'): Promise<['public' | 'private', 'public' | 'private']>;
	private resolveCollectionVisibilities(person: IActor, resolver: Resolver, retryableFallback: undefined): Promise<['public' | 'private' | undefined, 'public' | 'private' | undefined]>;
	private resolveCollectionVisibilities(
		person: IActor,
		resolver: Resolver,
		retryableFallback: 'private' | undefined,
	): Promise<[('public' | 'private' | undefined), ('public' | 'private' | undefined)]> {
		return Promise.all([person.following, person.followers].map(col =>
			this.isPublicCollection(col, resolver)
				.then((isPublic): 'public' | 'private' => isPublic ? 'public' : 'private')
				.catch(err => {
					if (!(err instanceof StatusError) || err.isRetryable) {
						if (isRoutineRemotePersonFetchError(err)) {
							(this.logger.warn ?? this.logger.error).call(this.logger, `Failed to fetch following/followers collection for ${person.id}: ${err}`);
						} else {
							this.logger.error('error occurred while fetching following/followers collection', { stack: err });
						}
						return retryableFallback;
					}
					return 'private';
				}),
		)) as Promise<[('public' | 'private' | undefined), ('public' | 'private' | undefined)]>;
	}

	@bindThis
	private validateActor(x: IObject, uri: string): IActor {
		const expectHost = this.utilityService.punyHost(uri);
		if (!isActor(x)) throw new Error(`invalid Actor type '${x.type}'`);
		if (!(typeof x.id === 'string' && x.id.length > 0)) throw new Error('invalid Actor: wrong id');
		if (!(typeof x.inbox === 'string' && x.inbox.length > 0)) throw new Error('invalid Actor: wrong inbox');
		if (this.utilityService.punyHost(x.inbox) !== expectHost) throw new Error('invalid Actor: inbox has different host');

		const sharedInboxObject = x.sharedInbox ?? x.endpoints?.sharedInbox;
		if (sharedInboxObject != null) {
			const sharedInbox = getApId(sharedInboxObject);
			if (!(typeof sharedInbox === 'string' && sharedInbox.length > 0 && new URL(sharedInbox).host === expectHost)) {
				this.logger.warn(`invalid Actor: skipping wrong shared inbox, expected host: ${expectHost}, actual URL: ${sharedInbox}`);
				x.sharedInbox = undefined;
				if (x.endpoints?.sharedInbox) x.endpoints.sharedInbox = undefined;
			}
		}

		for (const collection of ['outbox', 'followers', 'following'] as const) {
			const xCollection = x[collection];
			if (xCollection != null) {
				const collectionUri = getApId(xCollection);
				if (typeof collectionUri === 'string' && collectionUri.length > 0) {
					if (this.utilityService.punyHost(collectionUri) !== expectHost) throw new Error(`invalid Actor: ${collection} has different host`);
				} else if (collectionUri != null) {
					throw new Error(`invalid Actor: wrong ${collection}`);
				}
			}
		}

		if (x.featured != null) {
			const featuredUri = typeof x.featured === 'string' ? x.featured : x.featured.id;
			if (!(typeof featuredUri === 'string' && featuredUri.length > 0 && this.isSameHost(featuredUri, expectHost))) {
				this.logger.warn(`invalid Actor: ignoring featured with different host, expected host: ${expectHost}, actual URL: ${featuredUri}`);
				x.featured = undefined;
			}
		}

		if (!(typeof x.preferredUsername === 'string' && x.preferredUsername.length > 0 && x.preferredUsername.length <= 128 && /^\w([\w-.]*\w)?$/.test(x.preferredUsername))) {
			throw new Error('invalid Actor: wrong username');
		}
		if (x.name) {
			if (typeof x.name !== 'string') throw new Error('invalid Actor: wrong name');
			x.name = truncate(x.name, nameLength);
		} else if (x.name === '') {
			x.name = undefined;
		}
		if (x.summary) {
			if (typeof x.summary !== 'string') throw new Error('invalid Actor: wrong summary');
			x.summary = truncate(x.summary, summaryLength);
		}
		if (this.utilityService.punyHost(x.id) !== expectHost) throw new Error('invalid Actor: id has different host');
		if (x.publicKey) {
			if (typeof x.publicKey.id !== 'string') throw new Error('invalid Actor: publicKey.id is not a string');
			if (this.utilityService.punyHost(x.publicKey.id) !== expectHost) throw new Error('invalid Actor: publicKey.id has different host');
		}
		return x;
	}

	@bindThis
	private isSameHost(url: string, expectHost: string): boolean {
		try {
			return this.utilityService.punyHost(url) === expectHost;
		} catch {
			return false;
		}
	}

	@bindThis
	public async fetchPerson(uri: string): Promise<MiLocalUser | MiRemoteUser | null> {
		const cached = this.cacheService.uriPersonCache.get(uri) as MiLocalUser | MiRemoteUser | null | undefined;
		if (cached) return cached;

		const exist = uri.startsWith(`${this.config.url}/`)
			? await this.usersRepository.findOneBy({ id: uri.split('/').pop() }) as MiLocalUser | null
			: await this.usersRepository.findOneBy({ uri }) as MiLocalUser | MiRemoteUser | null;
		if (exist) this.cacheService.uriPersonCache.set(uri, exist);
		return exist ?? null;
	}

	private async resolveAvatarAndBanner(user: MiRemoteUser, icon: any, image: any): Promise<Partial<Pick<MiRemoteUser, 'avatarId' | 'bannerId' | 'avatarUrl' | 'bannerUrl' | 'avatarBlurhash' | 'bannerBlurhash'>>> {
		if (user == null) throw new Error('failed to create user: user is null');

		const [avatar, banner] = await Promise.all([icon, image].map(img => {
			if (Array.isArray(img)) img = img.find(item => item?.url) ?? null;
			if (img == null || (typeof img === 'object' && img.url == null)) return { id: null, url: null, blurhash: null };
			return this.apImageService.resolveImage(user, img).catch(() => null);
		}));

		if ((avatar?.id != null || banner?.id != null) && !(await this.roleService.getUserPolicies(user.id)).canUpdateBioMedia) {
			return {};
		}

		return {
			...(avatar ? { avatarId: avatar.id, avatarUrl: avatar.url ? this.driveFileEntityService.getPublicUrl(avatar, 'avatar') : null, avatarBlurhash: avatar.blurhash } : {}),
			...(banner ? { bannerId: banner.id, bannerUrl: banner.url ? this.driveFileEntityService.getPublicUrl(banner) : null, bannerBlurhash: banner.blurhash } : {}),
		};
	}

	@bindThis
	public async createPerson(uri: string, resolver?: Resolver): Promise<MiRemoteUser> {
		if (typeof uri !== 'string') throw new Error('uri is not string');
		const host = this.utilityService.punyHost(uri);
		if (host === this.utilityService.toPuny(this.config.host)) {
			throw new StatusError('cannot resolve local user', 400, 'cannot resolve local user');
		}

		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const object = await resolver.resolve(uri);
		if (object.id == null) throw new Error('invalid object.id: ' + object.id);

		const person = this.validateActor(object, uri);
		if (person.id == null) throw new Error('Refusing to create person without id');
		const url = getOneApHrefNullable(person.url);
		if (url && !checkHttps(url)) throw new Error('unexpected schema of person url: ' + url);

		this.logger.info(`Creating the Person: ${person.id}`);
		const fields = this.analyzeAttachments(person.attachment ?? []);
		const tags = sanitizeRemoteTags(person.tag);
		const isBot = getApType(object) === 'Service' || getApType(object) === 'Application';
		const [[followingVisibility, followersVisibility], emojis] = await Promise.all([
			this.resolveCollectionVisibilities(person, resolver, 'private'),
			this.apNoteService.extractEmojis(this.limitEmojiTags(person.tag), host)
				.then(_emojis => _emojis.map(emoji => emoji.name))
				.catch(err => {
					if (isRoutineRemotePersonFetchError(err)) {
						this.logger.warn(`Failed to fetch user emojis for ${person.id}: ${err}`);
					} else {
						this.logger.error('error occurred while fetching user emojis', { stack: err });
					}
					return [];
				}),
		]);

		let user: MiRemoteUser | null = null;
		try {
			await this.db.transaction(async em => {
				user = await em.save(new MiUser({
					id: this.idService.gen(),
					avatarId: null,
					bannerId: null,
					lastFetchedAt: new Date(),
					name: sanitizeCodePointBound(person.name, nameLength),
					isLocked: person.manuallyApprovesFollowers,
					movedToUri: person.movedTo,
					movedAt: person.movedTo ? new Date() : null,
					alsoKnownAs: toArray(person.alsoKnownAs),
					isExplorable: person.discoverable === true,
					username: person.preferredUsername,
					approved: true,
					usernameLower: person.preferredUsername?.toLowerCase(),
					host,
					inbox: person.inbox,
					sharedInbox: person.sharedInbox ?? person.endpoints?.sharedInbox ?? null,
					followersUri: person.followers ? getApId(person.followers) : undefined,
					featured: person.featured ? getApId(person.featured) : undefined,
					uri: person.id,
					tags,
					isBot,
					isCat: (person as any).isCat === true,
					requireSigninToViewContents: person._misskey_requireSigninToViewContents === true,
					makeNotesFollowersOnlyBefore: person._misskey_makeNotesFollowersOnlyBefore ?? null,
					makeNotesHiddenBefore: person._misskey_makeNotesHiddenBefore ?? null,
					emojis,
				})) as MiRemoteUser;

				await em.save(new MiUserProfile({
					userId: user.id,
					description: this.parseDescription(person),
					followedMessage: sanitizeCodePointBound(person._misskey_followedMessage, followedMessageLength),
					url,
					fields,
					followingVisibility,
					followersVisibility,
					birthday: person['vcard:bday']?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
					location: sanitizeCodePointBound(person['vcard:Address'], locationLength),
					userHost: host,
				}));

				if (person.publicKey) {
					await em.save(new MiUserPublickey({
						userId: user.id,
						keyId: person.publicKey.id,
						keyPem: person.publicKey.publicKeyPem,
					}));
				}
			});
		} catch (e) {
			if (!isDuplicateKeyValueError(e)) {
				this.logger.error(e instanceof Error ? e : new Error(e as string));
				throw e;
			}
			const u = await this.usersRepository.findOneBy({ uri: person.id });
			if (u == null) {
				throw new Bull.UnrecoverableError(`skip: already registered (${person.id})`);
			}
			user = u as MiRemoteUser;
		}

		if (user == null) throw new Error('failed to create user: user is null');
		this.cacheService.uriPersonCache.set(user.uri, user);

		if (this.meta.enableStatsForFederatedInstances) {
			void this.federatedInstanceService.fetchOrRegister(host).then(i => {
				void this.instancesRepository.increment({ id: i.id }, 'usersCount', 1);
				if (this.meta.enableChartsForFederatedInstances) this.instanceChart.newUser(i.host);
				void this.fetchInstanceMetadataService.fetchInstanceMetadata(i);
			});
		}

		void this.usersChart.update(user, true);
		void this.hashtagService.updateUsertags(user, tags);

		try {
			const updates = await this.resolveAvatarAndBanner(user, person.icon, person.image);
			if (Object.keys(updates).length > 0) {
				await this.usersRepository.update(user.id, updates);
				user = { ...user, ...updates };
			}
			this.cacheService.uriPersonCache.set(user.uri, user);
		} catch (err) {
			if (isRoutineRemotePersonFetchError(err)) {
				this.logger.warn(`Failed to fetch user avatar/banner for ${user.uri}: ${err}`);
			} else {
				this.logger.error('error occurred while fetching user avatar/banner', { stack: err });
			}
		}

		await this.updateFeatured(user.id, resolver).catch(err => {
			if (isRoutineRemotePersonFetchError(err)) {
				this.logger.warn(`Failed to fetch featured collection for ${user!.uri}: ${err}`);
			} else {
				this.logger.error(err);
			}
		});
		return user;
	}

	@bindThis
	public async updatePerson(uri: string, resolver?: Resolver | null, hint?: IObject, movePreventUris: string[] = []): Promise<string | void> {
		if (typeof uri !== 'string') throw new Error('uri is not string');
		if (this.utilityService.isUriLocal(uri)) return;

		const exist = await this.fetchPerson(uri) as MiRemoteUser | null;
		if (exist === null) return;

		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const object = hint ?? await resolver.resolve(uri);
		const person = this.validateActor(object, uri);
		if (person.id == null) throw new Error('Refusing to update person without id');

		const url = getOneApHrefNullable(person.url);
		if (url != null) {
			if (!checkHttps(url)) throw new Error('unexpected schema of person url: ' + url);
			if (this.utilityService.punyHost(url) !== this.utilityService.punyHost(person.id)) {
				throw new Error(`person url <> uri host mismatch: ${url} <> ${person.id}`);
			}
		}

		this.logger.info(`Updating the Person: ${person.id}`);
		const [emojis, [followingVisibility, followersVisibility], mediaUpdates] = await Promise.all([
			this.apNoteService.extractEmojis(this.limitEmojiTags(person.tag), exist.host).catch(e => {
				this.logger.info(`extractEmojis: ${e}`);
				return [];
			}),
			this.resolveCollectionVisibilities(person, resolver, undefined),
			this.resolveAvatarAndBanner(exist, person.icon, person.image).catch(() => ({})),
		]);

		const fields = this.analyzeAttachments(person.attachment ?? []);
		const tags = sanitizeRemoteTags(person.tag);
		const sharedInbox = person.sharedInbox ?? person.endpoints?.sharedInbox ?? null;

		const updates = {
			lastFetchedAt: new Date(),
			inbox: person.inbox,
			sharedInbox,
			followersUri: person.followers ? getApId(person.followers) : undefined,
			featured: person.featured ? getApId(person.featured) : undefined,
			emojis: emojis.map(e => e.name),
			name: sanitizeCodePointBound(person.name, nameLength),
			tags,
			approved: true,
			isBot: getApType(object) === 'Service' || getApType(object) === 'Application',
			isCat: (person as any).isCat === true,
			requireSigninToViewContents: person._misskey_requireSigninToViewContents === true,
			makeNotesFollowersOnlyBefore: person._misskey_makeNotesFollowersOnlyBefore ?? null,
			makeNotesHiddenBefore: person._misskey_makeNotesHiddenBefore ?? null,
			isLocked: person.manuallyApprovesFollowers,
			movedToUri: person.movedTo ?? null,
			alsoKnownAs: person.alsoKnownAs ? toArray(person.alsoKnownAs) : null,
			isExplorable: person.discoverable === true,
			...mediaUpdates,
		} as Partial<MiRemoteUser> & Pick<MiRemoteUser, 'isBot' | 'isCat' | 'isLocked' | 'movedToUri' | 'alsoKnownAs' | 'isExplorable'>;

		const moving = (exist.movedToUri === null && Boolean(updates.movedToUri))
			|| (exist.movedToUri !== null && updates.movedToUri !== null && exist.movedToUri !== updates.movedToUri);
		if (moving) updates.movedAt = new Date();

		if (!(await this.usersRepository.update({ id: exist.id, isDeleted: false }, updates)).affected) return 'skip';

		if (person.publicKey) {
			await this.userPublickeysRepository.update({ userId: exist.id }, { keyId: person.publicKey.id, keyPem: person.publicKey.publicKeyPem });
		}

		await this.userProfilesRepository.update({ userId: exist.id }, {
			url,
			fields,
			description: this.parseDescription(person),
			followedMessage: sanitizeCodePointBound(person._misskey_followedMessage, followedMessageLength),
			followingVisibility,
			followersVisibility,
			birthday: person['vcard:bday']?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
			location: sanitizeCodePointBound(person['vcard:Address'], locationLength),
		});

		this.globalEventService.publishInternalEvent('remoteUserUpdated', { id: exist.id });
		void this.hashtagService.updateUsertags(exist, tags);
		await this.followingsRepository.update({ followerId: exist.id }, { followerSharedInbox: sharedInbox });
		await this.updateFeatured(exist.id, resolver).catch(err => {
			if (isRoutineRemotePersonFetchError(err)) {
				this.logger.warn(`Failed to fetch featured collection for ${uri}: ${err}`);
			} else {
				this.logger.error(err);
			}
		});

		const updated = { ...exist, ...updates };
		this.cacheService.uriPersonCache.set(uri, updated);

		if (updated.movedAt && (exist.movedAt == null || exist.movedAt.getTime() + 1000 * 60 * 60 * 24 * 14 < updated.movedAt.getTime())) {
			this.logger.info(`Start to process Move of @${updated.username}@${updated.host} (${uri})`);
			return this.processRemoteMove(updated, movePreventUris)
				.then(result => {
					this.logger.info(`Processing Move Finished [${result}] @${updated.username}@${updated.host} (${uri})`);
					return result;
				})
				.catch(e => {
					this.logger.info(`Processing Move Failed @${updated.username}@${updated.host} (${uri})`, { stack: e });
				});
		}

		return 'skip';
	}

	@bindThis
	public async resolvePerson(uri: string, resolver?: Resolver): Promise<MiLocalUser | MiRemoteUser> {
		const exist = await this.fetchPerson(uri);
		if (exist) return exist;
		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		return await this.createPerson(uri, resolver);
	}

	@bindThis
	public analyzeAttachments(attachments: IObject | IObject[] | undefined): Field[] {
		const fields: Field[] = [];

		if (Array.isArray(attachments)) {
			for (const attachment of attachments) {
				if (fields.length === MAX_REMOTE_PROFILE_FIELDS) break;
				if (!isPropertyValue(attachment)) continue;
				fields.push({
					name: sliceCodePoints(attachment.name, fieldNameSchema.maxLength),
					value: sliceCodePoints(this.mfmService.fromHtml(sliceCodeUnits(attachment.value, MAX_REMOTE_PROFILE_FIELD_VALUE_HTML_LENGTH)), fieldValueSchema.maxLength),
				});
			}
		}

		return fields;
	}

	@bindThis
	private limitEmojiTags(tags: IObject | IObject[] | undefined): IObject[] {
		const names = new Set<string>();
		const result: IObject[] = [];
		for (const tag of toArray(tags)) {
			if (result.length >= MAX_USER_EMOJIS) break;
			// extractEmojis と同じ検査を通るものだけを対象にする
			if (getApType(tag) !== 'Emoji' || tag.icon == null || !isEmoji(tag) || typeof tag.name !== 'string') continue;
			const url = toSingle(tag.icon)?.url;
			if (typeof url !== 'string' || !checkHttps(url)) continue;
			const name = tag.name.replaceAll(':', '');
			if (names.has(name)) continue;
			names.add(name);
			result.push(tag);
		}
		return result;
	}

	@bindThis
	public async updateFeatured(userId: MiUser['id'], resolver?: Resolver): Promise<void> {
		const user = await this.usersRepository.findOneByOrFail({ id: userId, isDeleted: false });
		if (!this.userEntityService.isRemoteUser(user) || !user.featured) return;

		this.logger.info(`Updating the featured: ${user.uri}`);
		const actorHost = this.utilityService.punyHost(user.uri);
		if (!this.isSameHost(user.featured, actorHost)) {
			this.logger.warn(`Skipping the featured with different host: ${user.featured} (actor: ${user.uri})`);
			return;
		}

		const _resolver = resolver ?? await this.apResolverService.createResolver();
		const collection = await _resolver.resolveCollection(user.featured);
		if (!isCollectionOrOrderedCollection(collection)) throw new Error('Object is not Collection or OrderedCollection');

		const unresolvedItems = toArray(isCollection(collection) ? collection.items : collection.orderedItems)
			.slice(0, MAX_FEATURED_ITEMS_TO_RESOLVE);
		const items: IObject[] = [];
		for (const unresolvedItem of unresolvedItems) {
			if (items.length >= MAX_FEATURED_NOTES) break;

			const itemUri = typeof unresolvedItem === 'string' ? unresolvedItem : unresolvedItem.id;
			if (typeof itemUri !== 'string' || !this.isSameHost(itemUri, actorHost)) {
				this.logger.warn(`Skipping the featured item with different host: ${itemUri} (actor: ${user.uri})`);
				continue;
			}

			const item = await _resolver.resolve(unresolvedItem);
			if (getApType(item) !== 'Note') continue;
			items.push(item);
		}

		const limit = promiseLimit<MiNote | null>(2);
		const featuredNotes = await Promise.all(
			items.map(item => limit(() => this.apNoteService.resolveNote(item, {
				resolver: _resolver,
				sentFrom: new URL(user.uri),
			}))),
		);

		await this.db.transaction(async em => {
			await em.findOneOrFail(MiUser, { where: { id: user.id, isDeleted: false }, lock: { mode: 'pessimistic_write' } });
			await em.delete(MiUserNotePining, { userId: user.id });

			const now = Date.now();
			let td = 0;
			const pinnedNoteIds = new Set<MiNote['id']>();
			for (const note of featuredNotes.filter(x => x != null)) {
				if (pinnedNoteIds.has(note.id)) continue;
				pinnedNoteIds.add(note.id);
				td -= 1000;
				await em.insert(MiUserNotePining, { id: this.idService.gen(now + td), userId: user.id, noteId: note.id });
			}
		});
	}

	@bindThis
	private async processRemoteMove(src: MiRemoteUser, movePreventUris: string[] = []): Promise<string> {
		if (!src.movedToUri) return 'skip: no movedToUri';
		if (src.uri === src.movedToUri) return 'skip: movedTo itself (src)';
		if (movePreventUris.length > 10) return 'skip: too many moves';

		let dst = await this.fetchPerson(src.movedToUri);
		if (dst && this.userEntityService.isLocalUser(dst)) {
			dst = await this.usersRepository.findOneByOrFail({ id: dst.id }) as MiLocalUser;
		} else if (dst) {
			if (movePreventUris.includes(src.movedToUri)) return 'skip: circular move';
			await this.updatePerson(src.movedToUri, undefined, undefined, [...movePreventUris, src.uri]);
			dst = await this.fetchPerson(src.movedToUri) ?? dst;
		} else {
			if (this.utilityService.isUriLocal(src.movedToUri)) return 'failed: movedTo is local but not found';
			dst = await this.resolvePerson(src.movedToUri);
		}

		const dstUri = this.userEntityService.getUserUri(dst);
		if (dst.movedToUri === dstUri) return 'skip: movedTo itself (dst)';
		if (src.movedToUri !== dstUri) return 'skip: missmatch uri';
		if (dst.movedToUri === src.uri) return 'skip: dst.movedToUri === src.uri';
		if (!dst.alsoKnownAs || dst.alsoKnownAs.length === 0) return 'skip: dst.alsoKnownAs is empty';
		if (!dst.alsoKnownAs.includes(src.uri)) return 'skip: alsoKnownAs does not include from.uri';

		await this.accountMoveService.postMoveProcess(src, dst);
		return 'ok';
	}

	@bindThis
	private async isPublicCollection(collection: string | ICollection | IOrderedCollection | undefined, resolver: Resolver): Promise<boolean> {
		if (!collection) return false;
		const resolved = await resolver.resolveCollection(collection);
		return Boolean(resolved.first || (resolved as ICollection).items || (resolved as IOrderedCollection).orderedItems);
	}
}
