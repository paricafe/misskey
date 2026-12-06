/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import ms from 'ms';
import RE2 from 're2';
import { RolePolicies } from '@/core/RoleService.js';
import * as Acct from '@/misc/acct.js';
import { extractCustomEmojisFromMfm } from '@/misc/extract-custom-emojis-from-mfm.js';
import { extractHashtags } from '@/misc/extract-hashtags.js';
import { langmap } from '@/misc/langmap.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { parseUntrustedHtml } from '@/misc/parse-untrusted-html.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { notificationRecieveConfig } from '@/models/json-schema/user.js';
import { MiGroupedNotification } from '@/models/Notification.js';
import { birthdaySchema, descriptionSchema, followedMessageSchema, locationSchema, MiRemoteUser, nameSchema } from '@/models/User.js';
import { ACHIEVEMENT_TYPES } from '@/models/UserProfile.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { FilterUnionByProperty, groupedNotificationTypes, notificationTypes, obsoleteNotificationTypes } from '@/types.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import type { MiUserProfile } from '@/models/UserProfile.js';

const muteWords = { type: 'array', items: { oneOf: [
	{ type: 'array', items: { type: 'string' } },
	{ type: 'string' },
] } } as const;

const FOLLOW_APPROVAL_MAX_SECONDS = 30 * 24 * 60 * 60;

export const iCoreEndpoints = {
	'i': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'read:account',
		res: s.ref('MeDetailed'),
		errors: {
			userIsDeleted: {
				message: 'User is deleted.',
				code: 'USER_IS_DELETED',
				id: 'e5b3b9f0-2b8f-4b9f-9c1f-8c5c1b2e1b1a',
				kind: 'permission',
			},
		},
	}, p.obj({}, []), async (_ps, user, ctx, ext) => {
		const isSecure = ext.token == null;

		const now = new Date();
		const today = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()}`;

		const userProfile = await ctx.userProfilesRepository.findOne({
			where: {
				userId: user.id,
			},
			relations: { user: true },
		});

		if (userProfile == null) {
			throw new ApiError(ext.errors.userIsDeleted);
		}

		if (!userProfile.loggedInDates.includes(today)) {
			ctx.userProfilesRepository.update({ userId: user.id }, {
				loggedInDates: [...userProfile.loggedInDates, today],
			});
			userProfile.loggedInDates = [...userProfile.loggedInDates, today];
		}

		return await ctx.userEntityService.pack(userProfile.user!, userProfile.user!, {
			schema: 'MeDetailed',
			includeSecrets: isSecure,
			userProfile,
		});
	}),
	'i/claim-achievement': defineEndpoint({ requireCredential: true, prohibitMoved: true, kind: 'write:account' }, p.obj({ name: p.en(ACHIEVEMENT_TYPES) }, ['name']), async (ps, me, ctx) => {
		await ctx.achievementService.create(me.id, ps.name);
	}),
	'i/favorites': defineEndpoint({
		tags: ['account', 'notes', 'favorites'],
		requireCredential: true,
		kind: 'read:favorites',
		res: s.arr(s.ref('NoteFavorite')),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.noteFavoritesRepository.createQueryBuilder('favorite'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('favorite.userId = :meId', { meId: me.id })
			.leftJoinAndSelect('favorite.note', 'note');

		const favorites = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.noteFavoriteEntityService.packMany(favorites, me);
	}),
	'i/move': defineEndpoint({
		tags: ['users'],
		secure: true,
		requireCredential: true,
		prohibitMoved: true,
		limit: {
			duration: ms('1day'),
			max: 5,
		},
		errors: {
			destinationAccountForbids: err('DESTINATION_ACCOUNT_FORBIDS', 'Destination account doesn\'t have proper \'Known As\' alias, or has already moved.', 'b5c90186-4ab0-49c8-9bba-a1f766282ba4'),
			rootForbidden: err('NOT_ROOT_FORBIDDEN', 'The root can\'t migrate.', '4362e8dc-731f-4ad8-a694-be2a88922a24'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'fcd2eef9-a9b2-4c4f-8624-038099e90aa5'),
			uriNull: err('URI_NULL', 'User ActivityPup URI is null.', 'bf326f31-d430-4f97-9933-5d61e4d48a23'),
			localUriNull: err('URI_NULL', 'Local User ActivityPup URI is null.', '95ba11b9-90e8-43a5-ba16-7acc1ab32e71'),
			alreadyMoved: err('ALREADY_MOVED', 'Account was already moved to another account.', 'b234a14e-9ebe-4581-8000-074b3c215962'),
		},
		res: { type: 'object' },
	}, p.obj({ moveToAccount: p.str() }, ['moveToAccount']), async (ps, me, ctx, ext) => {
		if (!ps.moveToAccount) throw new ApiError(ext.errors.noSuchUser);
		if (ctx.serverSettings.rootUserId === me.id) throw new ApiError(ext.errors.rootForbidden);
		if (me.movedToUri) throw new ApiError(ext.errors.alreadyMoved);

		const { username, host } = Acct.parse(ps.moveToAccount);
		let moveTo = await ctx.remoteUserResolveService.resolveUser(username, host).catch((e) => {
			ctx.apiLoggerService.logger.warn(`failed to resolve remote user: ${e}`);
			throw new ApiError(ext.errors.noSuchUser);
		});
		const destination = await ctx.getterService.getUser(moveTo.id) as MiLocalUser | MiRemoteUser;
		const newUri = ctx.userEntityService.getUserUri(destination);

		await ctx.apPersonService.updatePerson(newUri);
		moveTo = await ctx.apPersonService.resolvePerson(newUri);

		const fromUrl = ctx.userEntityService.genLocalUserUri(me.id);
		let allowed = false;
		if (moveTo.alsoKnownAs) {
			for (const knownAs of moveTo.alsoKnownAs) {
				if (knownAs.includes(fromUrl)) {
					allowed = true;
					break;
				}
			}
		}

		if (!allowed || moveTo.movedToUri) throw new ApiError(ext.errors.destinationAccountForbids);

		return await ctx.accountMoveService.moveFromLocal(me, moveTo);
	}),
	'i/notifications-grouped': defineEndpoint({
		tags: ['account', 'notifications'],
		requireCredential: true,
		limit: {
			duration: 30000,
			max: 30,
		},
		kind: 'read:notifications',
		res: s.arr(s.ref('Notification')),
	}, p.paged({
		markAsRead: p.bool({ default: true }),
		includeTypes: p.arr(p.en([...notificationTypes, ...obsoleteNotificationTypes])),
		excludeTypes: p.arr(p.en([...notificationTypes, ...obsoleteNotificationTypes])),
	}, []), async (ps, me, ctx) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : undefined);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : undefined);

		if (ps.includeTypes && ps.includeTypes.length === 0) {
			return [];
		}
		if (notificationTypes.every(type => ps.excludeTypes?.includes(type))) {
			return [];
		}

		const includeTypes = ps.includeTypes && ps.includeTypes.filter(type => !(obsoleteNotificationTypes).includes(type as any)) as typeof groupedNotificationTypes[number][];
		const excludeTypes = ps.excludeTypes && ps.excludeTypes.filter(type => !(obsoleteNotificationTypes).includes(type as any)) as typeof groupedNotificationTypes[number][];

		const notifications = await ctx.notificationService.getNotifications(me.id, {
			sinceId: sinceId,
			untilId: untilId,
			limit: ps.limit,
			includeTypes,
			excludeTypes,
		});

		if (notifications.length === 0) {
			return [];
		}

		if (ps.markAsRead) {
			ctx.notificationService.readAllNotification(me.id);
		}

		let groupedNotifications = [notifications[0]] as MiGroupedNotification[];
		for (let i = 1; i < notifications.length; i++) {
			const notification = notifications[i];
			const prev = notifications[i - 1];
			let prevGroupedNotification = groupedNotifications.at(-1)!;

			if (prev.type === 'reaction' && notification.type === 'reaction' && prev.noteId === notification.noteId) {
				if (prevGroupedNotification.type !== 'reaction:grouped') {
					groupedNotifications[groupedNotifications.length - 1] = {
						type: 'reaction:grouped',
						id: '',
						createdAt: prev.createdAt,
						noteId: prev.noteId!,
						reactions: [{
							userId: prev.notifierId!,
							reaction: prev.reaction!,
						}],
					};
					prevGroupedNotification = groupedNotifications.at(-1)!;
				}
				(prevGroupedNotification as FilterUnionByProperty<MiGroupedNotification, 'type', 'reaction:grouped'>).reactions.push({
					userId: notification.notifierId!,
					reaction: notification.reaction!,
				});
				prevGroupedNotification.id = notification.id;
				continue;
			}
			if (prev.type === 'renote' && notification.type === 'renote' && prev.targetNoteId === notification.targetNoteId) {
				if (prevGroupedNotification.type !== 'renote:grouped') {
					groupedNotifications[groupedNotifications.length - 1] = {
						type: 'renote:grouped',
						id: '',
						createdAt: notification.createdAt,
						noteId: prev.noteId!,
						userIds: [prev.notifierId!],
					};
					prevGroupedNotification = groupedNotifications.at(-1)!;
				}
				(prevGroupedNotification as FilterUnionByProperty<MiGroupedNotification, 'type', 'renote:grouped'>).userIds.push(notification.notifierId!);
				prevGroupedNotification.id = notification.id;
				continue;
			}

			groupedNotifications.push(notification);
		}

		groupedNotifications = groupedNotifications.slice(0, ps.limit);

		return await ctx.notificationEntityService.packGroupedMany(groupedNotifications, me.id);
	}),
	'i/notifications': defineEndpoint({
		tags: ['account', 'notifications'],
		requireCredential: true,
		limit: {
			duration: 30000,
			max: 30,
		},
		kind: 'read:notifications',
		res: s.arr(s.ref('Notification')),
	}, p.paged({
		markAsRead: p.bool({ default: true }),
		includeTypes: p.arr(p.en([...notificationTypes, ...obsoleteNotificationTypes])),
		excludeTypes: p.arr(p.en([...notificationTypes, ...obsoleteNotificationTypes])),
	}, []), async (ps, me, ctx) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : undefined);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : undefined);

		if (ps.includeTypes && ps.includeTypes.length === 0) {
			return [];
		}
		if (notificationTypes.every(type => ps.excludeTypes?.includes(type))) {
			return [];
		}

		const includeTypes = ps.includeTypes && ps.includeTypes.filter(type => !(obsoleteNotificationTypes).includes(type as any)) as typeof notificationTypes[number][];
		const excludeTypes = ps.excludeTypes && ps.excludeTypes.filter(type => !(obsoleteNotificationTypes).includes(type as any)) as typeof notificationTypes[number][];

		const notifications = await ctx.notificationService.getNotifications(me.id, {
			sinceId: sinceId,
			untilId: untilId,
			limit: ps.limit,
			includeTypes,
			excludeTypes,
		});

		if (ps.markAsRead) {
			ctx.notificationService.readAllNotification(me.id);
		}

		return await ctx.notificationEntityService.packMany(notifications, me.id);
	}),
	'i/pin': defineEndpoint({
		tags: ['account', 'notes'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '56734f8b-3928-431e-bf80-6ff87df40cb3'),
			pinLimitExceeded: err('PIN_LIMIT_EXCEEDED', 'You can not pin notes any more.', '72dab508-c64d-498f-8740-a8eec1ba385a'),
			alreadyPinned: err('ALREADY_PINNED', 'That note has already been pinned.', '8b18c2b7-68fe-4edb-9892-c0cbaeb6c913'),
		},
		res: s.ref('MeDetailed'),
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		await ctx.notePiningService.addPinned(me, ps.noteId).catch(err => {
			if (err.id === '70c4e51f-5bea-449c-a030-53bee3cce202') throw new ApiError(ext.errors.noSuchNote);
			if (err.id === '15a018eb-58e5-4da1-93be-330fcc5e4e1a') throw new ApiError(ext.errors.pinLimitExceeded);
			if (err.id === '23f0cf4e-59a3-4276-a91d-61a5891c1514') throw new ApiError(ext.errors.alreadyPinned);
			throw err;
		});

		return await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
		});
	}),
	'i/read-announcement': defineEndpoint({ tags: ['account'], requireCredential: true, kind: 'write:account', errors: {} }, p.obj({ announcementId: p.id() }, ['announcementId']), async (ps, me, ctx) => {
		await ctx.announcementService.read(me, ps.announcementId);
	}),
	'i/unpin': defineEndpoint({
		tags: ['account', 'notes'],
		requireCredential: true,
		kind: 'write:account',
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '454170ce-9d63-4a43-9da1-ea10afe81e21') },
		res: s.ref('MeDetailed'),
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		await ctx.notePiningService.removePinned(me, ps.noteId).catch(err => {
			if (err.id === 'b302d4cf-c050-400a-bbb3-be208681f40c') throw new ApiError(ext.errors.noSuchNote);
			throw err;
		});

		return await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
		});
	}),
	'i/update': defineEndpointWith({
		tags: ['account'],
		requireCredential: true,
		kind: 'write:account',
		limit: {
			duration: ms('1hour'),
			max: 20,
		},
		errors: {
			noSuchAvatar: err('NO_SUCH_AVATAR', 'No such avatar file.', '539f3a45-f215-4f81-a9a8-31293640207f'),
			noSuchBanner: err('NO_SUCH_BANNER', 'No such banner file.', '0d8f5629-f210-41c2-9433-735831a58595'),
			avatarNotAnImage: err('AVATAR_NOT_AN_IMAGE', 'The file specified as an avatar is not an image.', 'f419f9f8-2f4d-46b1-9fb4-49d3a2fd7191'),
			bannerNotAnImage: err('BANNER_NOT_AN_IMAGE', 'The file specified as a banner is not an image.', '75aedb19-2afd-4e6d-87fc-67941256fa60'),
			avatarIsSensitive: err('AVATAR_IS_SENSITIVE', 'The file specified as an avatar is marked as sensitive.', '71bb5e53-4742-4609-b465-36081e131208'),
			bannerIsSensitive: err('BANNER_IS_SENSITIVE', 'The file specified as a banner is marked as sensitive.', 'e148b34c-9f33-4300-93e0-7817008fb366'),
			noSuchPage: err('NO_SUCH_PAGE', 'No such page.', '8e01b590-7eb9-431b-a239-860e086c408e'),
			invalidRegexp: err('INVALID_REGEXP', 'Invalid Regular Expression.', '0d786918-10df-41cd-8f33-8dec7d9a89a5'),
			tooManyMutedWords: err('TOO_MANY_MUTED_WORDS', 'Too many muted words.', '010665b1-a211-42d2-bc64-8f6609d79785'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'fcd2eef9-a9b2-4c4f-8624-038099e90aa5'),
			uriNull: err('URI_NULL', 'User ActivityPup URI is null.', 'bf326f31-d430-4f97-9933-5d61e4d48a23'),
			forbiddenToSetYourself: err('FORBIDDEN_TO_SET_YOURSELF', 'You can\'t set yourself as your own alias.', '25c90186-4ab0-49c8-9bba-a1fa6c202ba4'),
			restrictedByRole: err('RESTRICTED_BY_ROLE', 'This feature is restricted by your role.', '8feff0ba-5ab5-585b-31f4-4df816663fad'),
			nameContainsProhibitedWords: {
				message: 'Your new name contains prohibited words.',
				code: 'YOUR_NAME_CONTAINS_PROHIBITED_WORDS',
				id: '0b3f9f6a-2f4d-4b1f-9fb4-49d3a2fd7191',
				httpStatusCode: 422,
			},
		},
		res: s.ref('MeDetailed'),
	}, p.obj({
		name: {
			...nameSchema,
			nullable: true,
		},
		description: {
			...descriptionSchema,
			nullable: true,
		},
		followedMessage: {
			...followedMessageSchema,
			nullable: true,
		},
		location: {
			...locationSchema,
			nullable: true,
		},
		birthday: {
			...birthdaySchema,
			nullable: true,
		},
		lang: p.enN([null, ...Object.keys(langmap)]),
		avatarId: p.idN(),
		avatarDecorations: p.arr(p.obj({
			id: p.id(),
			angle: p.numN({ maximum: 0.5, minimum: -0.5 }),
			flipH: p.boolN(),
			offsetX: p.numN({ maximum: 0.25, minimum: -0.25 }),
			offsetY: p.numN({ maximum: 0.25, minimum: -0.25 }),
		}, ['id']), { maxItems: 16 }),
		bannerId: p.idN(),
		fields: p.arr(p.obj({ name: p.str(), value: p.str() }, ['name', 'value']), { minItems: 0, maxItems: 16 }),
		isLocked: p.bool(),
		isExplorable: p.bool(),
		hideOnlineStatus: p.bool(),
		publicReactions: p.bool(),
		carefulBot: p.bool(),
		autoAcceptFollowed: p.bool(),
		followApprovalLocalSeconds: p.intN({ minimum: 0, maximum: FOLLOW_APPROVAL_MAX_SECONDS }),
		followApprovalRemoteSeconds: p.intN({ minimum: 0, maximum: FOLLOW_APPROVAL_MAX_SECONDS }),
		noCrawle: p.bool(),
		preventAiLearning: p.bool(),
		requireSigninToViewContents: p.bool(),
		makeNotesFollowersOnlyBefore: p.intN(),
		makeNotesHiddenBefore: p.intN(),
		isBot: p.bool(),
		isCat: p.bool(),
		injectFeaturedNote: p.bool(),
		receiveAnnouncementEmail: p.bool(),
		alwaysMarkNsfw: p.bool(),
		autoSensitive: p.bool(),
		followingVisibility: p.en(['public', 'followers', 'private']),
		followersVisibility: p.en(['public', 'followers', 'private']),
		chatScope: p.en(['everyone', 'followers', 'following', 'mutual', 'none']),
		pinnedPageId: p.idN(),
		mutedWords: muteWords,
		hardMutedWords: muteWords,
		mutedInstances: p.arr(p.str()),
		notificationRecieveConfig: {
			type: 'object',
			nullable: false,
			properties: {
				note: notificationRecieveConfig,
				follow: notificationRecieveConfig,
				mention: notificationRecieveConfig,
				reply: notificationRecieveConfig,
				renote: notificationRecieveConfig,
				quote: notificationRecieveConfig,
				reaction: notificationRecieveConfig,
				pollEnded: notificationRecieveConfig,
				scheduledNotePosted: notificationRecieveConfig,
				scheduledNotePostFailed: notificationRecieveConfig,
				receiveFollowRequest: notificationRecieveConfig,
				followRequestAccepted: notificationRecieveConfig,
				roleAssigned: notificationRecieveConfig,
				chatRoomInvitationReceived: notificationRecieveConfig,
				achievementEarned: notificationRecieveConfig,
				app: notificationRecieveConfig,
				test: notificationRecieveConfig,
			},
		},
		emailNotificationTypes: p.arr(p.str()),
		alsoKnownAs: p.arr(p.str(), { maxItems: 10, uniqueItems: true }),
	}), (ctx, errors) => {
		async function verifyLink(url: string, user: MiLocalUser) {
			if (!URL.canParse(url)) return;

			try {
				const html = await ctx.httpRequestService.getHtml(url);

				const doc = parseUntrustedHtml(html);

				const myLink = `${ctx.config.url}/@${user.username}`;

				const aEls = Array.from(doc.getElementsByTagName('a'));
				const linkEls = Array.from(doc.getElementsByTagName('link'));

				const includesMyLink = aEls.some(a => a.attributes.href === myLink);
				const includesRelMeLinks = [...aEls, ...linkEls].some(link => link.attributes.rel?.split(/\s+/).includes('me') && link.attributes.href === myLink);

				if (includesMyLink || includesRelMeLinks) {
					await ctx.userProfilesRepository.createQueryBuilder('profile').update()
						.where('userId = :userId', { userId: user.id })
						.set({
							verifiedLinks: () => 'array_append("verifiedLinks", :url)',
						})
						.setParameter('url', url)
						.execute();
				}
			} catch (_) {
			}
		}

		return {
			exec: async (ps, _user, ext) => {
				const user = await ctx.usersRepository.findOneByOrFail({ id: _user.id }) as MiLocalUser;
				const isSecure = ext.token == null;

				const updates = {} as Partial<MiUser>;
				const profileUpdates = {} as Partial<MiUserProfile>;

				const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: user.id });
				let policies: RolePolicies | null = null;

				if (ps.name !== undefined) {
					if (ps.name === null) {
						updates.name = null;
					} else {
						const trimmedName = ps.name.trim();
						updates.name = trimmedName === '' ? null : trimmedName;
					}
				}
				for (const k of ['description', 'followedMessage', 'lang', 'location', 'birthday', 'followingVisibility', 'followersVisibility', 'mutedInstances', 'notificationRecieveConfig', 'followApprovalLocalSeconds', 'followApprovalRemoteSeconds', 'emailNotificationTypes'] as const) {
					const val = ps[k];
					if (val !== undefined) profileUpdates[k] = val as never;
				}
				for (const k of ['publicReactions', 'carefulBot', 'autoAcceptFollowed', 'noCrawle', 'preventAiLearning', 'injectFeaturedNote', 'receiveAnnouncementEmail', 'autoSensitive'] as const) {
					const val = ps[k];
					if (typeof val === 'boolean') profileUpdates[k] = val;
				}
				for (const k of ['isLocked', 'isExplorable', 'hideOnlineStatus', 'isBot', 'requireSigninToViewContents', 'isCat'] as const) {
					const val = ps[k];
					if (typeof val === 'boolean') updates[k] = val;
				}
				if (ps.chatScope !== undefined) updates.chatScope = ps.chatScope;
				if ((typeof ps.makeNotesFollowersOnlyBefore === 'number') || (ps.makeNotesFollowersOnlyBefore === null)) updates.makeNotesFollowersOnlyBefore = ps.makeNotesFollowersOnlyBefore;
				if ((typeof ps.makeNotesHiddenBefore === 'number') || (ps.makeNotesHiddenBefore === null)) updates.makeNotesHiddenBefore = ps.makeNotesHiddenBefore;

				function validateMuteWords(mutedWords: (string[] | string)[], limit: number) {
					let length = 0;
					for (const item of mutedWords) {
						if (typeof item === 'string') length += item.length;
						else if (Array.isArray(item)) for (const s of item) length += s.length;
					}
					if (length > limit) throw new ApiError(errors.tooManyMutedWords);
					for (const mutedWord of mutedWords) {
						if (typeof mutedWord !== 'string') continue;
						const regexp = mutedWord.match(/^\/(.+)\/(.*)$/);
						if (!regexp) throw new ApiError(errors.invalidRegexp);
						try {
							new RE2(regexp[1], regexp[2]);
						} catch (_) {
							throw new ApiError(errors.invalidRegexp);
						}
					}
				}

				if (ps.mutedWords !== undefined) {
					policies ??= await ctx.roleService.getUserPolicies(user.id);
					validateMuteWords(ps.mutedWords, policies.wordMuteLimit);
					profileUpdates.mutedWords = ps.mutedWords;
					profileUpdates.enableWordMute = ps.mutedWords.length > 0;
				}
				if (ps.hardMutedWords !== undefined) {
					policies ??= await ctx.roleService.getUserPolicies(user.id);
					validateMuteWords(ps.hardMutedWords, policies.wordMuteLimit);
					profileUpdates.hardMutedWords = ps.hardMutedWords;
				}
				if (typeof ps.alwaysMarkNsfw === 'boolean') {
					policies ??= await ctx.roleService.getUserPolicies(user.id);
					if (policies.alwaysMarkNsfw) throw new ApiError(errors.restrictedByRole);
					profileUpdates.alwaysMarkNsfw = ps.alwaysMarkNsfw;
				}

				const applyBioMedia = async (
					kind: 'avatar' | 'banner',
					fileId: string | null | undefined,
					notFoundErr: typeof errors.noSuchAvatar | typeof errors.noSuchBanner,
					notImgErr: typeof errors.avatarNotAnImage | typeof errors.bannerNotAnImage,
					sensitiveErr: typeof errors.avatarIsSensitive | typeof errors.bannerIsSensitive,
				) => {
					if (fileId === null) {
						updates[`${kind}Id`] = null;
						updates[`${kind}Url`] = null;
						updates[`${kind}Blurhash`] = null;
					} else if (fileId) {
						policies ??= await ctx.roleService.getUserPolicies(user.id);
						if (!policies.canUpdateBioMedia) throw new ApiError(errors.restrictedByRole);
						const file = await ctx.driveFilesRepository.findOneBy({ id: fileId });
						if (file == null || file.userId !== user.id) throw new ApiError(notFoundErr);
						if (!file.type.startsWith('image/')) throw new ApiError(notImgErr);
						if (file.isSensitive) throw new ApiError(sensitiveErr);
						updates[`${kind}Id`] = file.id;
						updates[`${kind}Url`] = ctx.driveFileEntityService.getPublicUrl(file, kind === 'avatar' ? 'avatar' : undefined);
						updates[`${kind}Blurhash`] = file.blurhash;
					}
				};
				await applyBioMedia('avatar', ps.avatarId, errors.noSuchAvatar, errors.avatarNotAnImage, errors.avatarIsSensitive);
				await applyBioMedia('banner', ps.bannerId, errors.noSuchBanner, errors.bannerNotAnImage, errors.bannerIsSensitive);

				if (ps.avatarDecorations) {
					policies ??= await ctx.roleService.getUserPolicies(user.id);
					const decorations = await ctx.avatarDecorationService.getAll(true);
					const myRoles = await ctx.roleService.getUserRoles(user.id);
					const allRoles = await ctx.roleService.getRoles();
					const decorationIds = decorations
						.filter(d => d.roleIdsThatCanBeUsedThisDecoration.filter(roleId => allRoles.some(r => r.id === roleId)).length === 0 || myRoles.some(r => d.roleIdsThatCanBeUsedThisDecoration.includes(r.id)))
						.map(d => d.id);

					if (ps.avatarDecorations.length > policies.avatarDecorationLimit) throw new ApiError(errors.restrictedByRole);

					updates.avatarDecorations = ps.avatarDecorations.filter(d => decorationIds.includes(d.id)).map(d => ({
						id: d.id,
						angle: d.angle ?? 0,
						flipH: d.flipH ?? false,
						offsetX: d.offsetX ?? 0,
						offsetY: d.offsetY ?? 0,
					}));
				}

				if (ps.pinnedPageId) {
					const page = await ctx.pagesRepository.findOneBy({ id: ps.pinnedPageId });

					if (page == null || page.userId !== user.id) throw new ApiError(errors.noSuchPage);

					profileUpdates.pinnedPageId = page.id;
				} else if (ps.pinnedPageId === null) {
					profileUpdates.pinnedPageId = null;
				}

				if (ps.fields) {
					profileUpdates.fields = ps.fields
						.filter(x => typeof x.name === 'string' && x.name.trim() !== '' && typeof x.value === 'string' && x.value.trim() !== '')
						.map(x => {
							return { name: x.name.trim(), value: x.value.trim() };
						});
				}

				if (ps.alsoKnownAs) {
					if (_user.movedToUri) {
						throw new ApiError({
							message: 'You have moved your account.',
							code: 'YOUR_ACCOUNT_MOVED',
							id: '56f20ec9-fd06-4fa5-841b-edd6d7d4fa31',
							httpStatusCode: 403,
						});
					}

					const newAlsoKnownAs = new Set<string>();
					for (const line of ps.alsoKnownAs) {
						if (!line) throw new ApiError(errors.noSuchUser);
						const { username, host } = Acct.parse(line);

						const knownAs = await ctx.remoteUserResolveService.resolveUser(username, host).catch((e) => {
							ctx.apiLoggerService.logger.warn(`failed to resolve dstination user: ${e}`);
							throw new ApiError(errors.noSuchUser);
						});
						if (knownAs.id === _user.id) throw new ApiError(errors.forbiddenToSetYourself);

						const toUrl = ctx.userEntityService.getUserUri(knownAs);
						if (!toUrl) throw new ApiError(errors.uriNull);

						newAlsoKnownAs.add(toUrl);
					}

					updates.alsoKnownAs = newAlsoKnownAs.size > 0 ? Array.from(newAlsoKnownAs) : null;
				}

				let emojis = [] as string[];
				let tags = [] as string[];

				const newName = updates.name === undefined ? user.name : updates.name;
				const newDescription = profileUpdates.description === undefined ? profile.description : profileUpdates.description;
				const newFields = profileUpdates.fields === undefined ? profile.fields : profileUpdates.fields;
				const newFollowedMessage = profileUpdates.followedMessage === undefined ? profile.followedMessage : profileUpdates.followedMessage;

				if (newName != null) {
					let hasProhibitedWords = false;
					if (!await ctx.roleService.isModerator(user)) {
						hasProhibitedWords = ctx.utilityService.isKeyWordIncluded(newName, ctx.serverSettings.prohibitedWordsForNameOfUser);
					}
					if (hasProhibitedWords) {
						throw new ApiError(errors.nameContainsProhibitedWords);
					}

					const tokens = mfm.parseSimple(newName);
					emojis = emojis.concat(extractCustomEmojisFromMfm(tokens));
				}

				if (newDescription != null) {
					const tokens = mfm.parse(newDescription);
					emojis = emojis.concat(extractCustomEmojisFromMfm(tokens));
					tags = extractHashtags(tokens).map(tag => normalizeTag(tag)).splice(0, 32);
				}

				for (const field of newFields) {
					const nameTokens = mfm.parseSimple(field.name);
					const valueTokens = mfm.parseSimple(field.value);
					emojis = emojis.concat([
						...extractCustomEmojisFromMfm(nameTokens),
						...extractCustomEmojisFromMfm(valueTokens),
					]);
				}

				if (newFollowedMessage != null) {
					const tokens = mfm.parse(newFollowedMessage);
					emojis = emojis.concat(extractCustomEmojisFromMfm(tokens));
				}

				updates.emojis = emojis;
				updates.tags = tags;

				ctx.hashtagService.updateUsertags(user, tags);

				if (Object.keys(updates).length > 0) {
					await ctx.usersRepository.update(user.id, updates);
					ctx.globalEventService.publishInternalEvent('localUserUpdated', { id: user.id });
				}

				await ctx.userProfilesRepository.update(user.id, {
					...profileUpdates,
					verifiedLinks: [],
				});

				const iObj = await ctx.userEntityService.pack(user.id, user, {
					schema: 'MeDetailed',
					includeSecrets: isSecure,
				});

				const updatedProfile = await ctx.userProfilesRepository.findOneByOrFail({ userId: user.id });

				await ctx.cacheService.userProfileCache.delete(user.id).catch(() => {});
				ctx.globalEventService.publishInternalEvent('updateUserProfile', updatedProfile);

				ctx.globalEventService.publishMainStream(user.id, 'meUpdated', iObj);

				if (user.isLocked && ps.isLocked === false) {
					await ctx.userFollowingService.acceptAllFollowRequests(user);
				}

				ctx.accountUpdateService.publishToFollowers(user.id);

				const urls = updatedProfile.fields.filter(x => x.value.startsWith('https://'));
				for (const url of urls) {
					verifyLink(url.value, user);
				}

				return iObj;
			},
		};
	}),
};
