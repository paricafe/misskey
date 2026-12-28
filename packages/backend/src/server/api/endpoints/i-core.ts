/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { findOne } from 'domutils';
import * as mfm from 'mfm-js';
import ms from 'ms';
import RE2 from 're2';
import { canTokenReadDirectMessages } from '@/misc/is-direct-message-note.js';
import { RolePolicies } from '@/core/RoleService.js';
import * as Acct from '@/misc/acct.js';
import { extractCustomEmojisFromMfm, extractCustomEmojisFromProfileFields } from '@/misc/extract-custom-emojis-from-mfm.js';
import { MAX_USER_EMOJIS } from '@/const.js';
import { extractHashtags } from '@/misc/extract-hashtags.js';
import { langmap } from '@/misc/langmap.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { parseUntrustedHtmlStream } from '@/misc/parse-untrusted-html.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { notificationRecieveConfig } from '@/models/json-schema/user.js';
import type { MiGroupedNotification, MiNotification } from '@/models/Notification.js';
import { birthdaySchema, descriptionSchema, fieldNameSchema, fieldValueSchema, followedMessageSchema, locationSchema, MiRemoteUser, nameSchema, type MiLocalUser, type MiUser } from '@/models/User.js';
import { ACHIEVEMENT_TYPES } from '@/models/UserProfile.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { catchIds, pageBounds } from '@/server/api/endpoint-helpers.js';
import { FilterUnionByProperty, groupedNotificationTypes, notificationTypes, obsoleteNotificationTypes } from '@/types.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';
import type { MiUserProfile } from '@/models/UserProfile.js';

const muteWords = { type: 'array', items: { oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'string' }] } } as const;
const FOLLOW_APPROVAL_MAX_SECONDS = 30 * 24 * 60 * 60;

async function fetchNotificationsPage<T extends typeof groupedNotificationTypes[number] | typeof notificationTypes[number]>(
	ctx: BackendContext,
	ps: { sinceId?: string | null; untilId?: string | null; sinceDate?: number | null; untilDate?: number | null; limit: number; markAsRead: boolean; includeTypes?: string[]; excludeTypes?: string[]; excludeDirectMessages?: boolean },
	me: MiLocalUser,
) {
	if (ps.includeTypes?.length === 0 || notificationTypes.every(type => ps.excludeTypes?.includes(type))) return null;
	const { sinceId, untilId } = pageBounds(ps, ctx);
	const filterKnown = (list?: string[]) => list?.filter(t => !obsoleteNotificationTypes.includes(t as any)) as T[] | undefined;
	const includeTypes = filterKnown(ps.includeTypes);
	const excludeTypes = filterKnown(ps.excludeTypes);

	if (!ps.excludeDirectMessages) {
		const notifications = await ctx.notificationService.getNotifications(me.id, {
			sinceId: sinceId ?? undefined, untilId: untilId ?? undefined, limit: ps.limit,
			includeTypes, excludeTypes,
		});
		if (ps.markAsRead && notifications.length > 0) ctx.notificationService.readAllNotification(me.id);
		return notifications;
	}

	const ascending = Boolean(sinceId && !untilId);
	let cursorSince = sinceId ?? undefined;
	let cursorUntil = untilId ?? undefined;
	const fallbackBatchSize = Math.max(ps.limit, 64);
	const collected: MiNotification[] = [];
	const maxScans = 10;

	for (let scan = 0; scan < maxScans && collected.length < ps.limit; scan++) {
		const currentLimit = scan === 0 ? ps.limit : fallbackBatchSize;
		const batch = await ctx.notificationService.getNotifications(me.id, {
			sinceId: cursorSince, untilId: cursorUntil, limit: currentLimit,
			includeTypes, excludeTypes,
		});
		if (batch.length === 0) break;

		for (const n of batch) {
			if ((n as { isDirectMessage?: boolean }).isDirectMessage === true) continue;
			collected.push(n);
			if (collected.length >= ps.limit) break;
		}
		if (batch.length < currentLimit) break;
		const lastId = batch[batch.length - 1].id;
		if (ascending) cursorSince = lastId;
		else cursorUntil = lastId;
	}

	if (ps.markAsRead && collected.length > 0) ctx.notificationService.readAllNotification(me.id);
	return collected;
}

export const iCoreEndpoints = {
	'i': defineEndpoint({
		tags: ['account'], requireCredential: true, kind: 'read:account', res: s.ref('MeDetailed'),
		errors: { userIsDeleted: { message: 'User is deleted.', code: 'USER_IS_DELETED', id: 'e5b3b9f0-2b8f-4b9f-9c1f-8c5c1b2e1b1a', kind: 'permission' } },
	}, p.obj({}, []), async (_ps, user, ctx, ext) => {
		const now = new Date();
		const today = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()}`;
		const userProfile = await ctx.userProfilesRepository.findOne({ where: { userId: user.id }, relations: { user: true } });
		if (userProfile == null) throw new ApiError(ext.errors.userIsDeleted);
		if (!userProfile.loggedInDates.includes(today)) {
			const loggedInDates = [...userProfile.loggedInDates, today];
			ctx.userProfilesRepository.update({ userId: user.id }, { loggedInDates });
			userProfile.loggedInDates = loggedInDates;
		}
		return await ctx.userEntityService.pack(userProfile.user!, userProfile.user!, { schema: 'MeDetailed', includeSecrets: ext.token == null, userProfile });
	}),
	'i/claim-achievement': defineEndpoint({ requireCredential: true, prohibitMoved: true, kind: 'write:account' }, p.obj({ name: p.en(ACHIEVEMENT_TYPES) }, ['name']), async (ps, me, ctx) => {
		await ctx.achievementService.create(me.id, ps.name);
	}),
	'i/favorites': defineEndpoint({ tags: ['account', 'notes', 'favorites'], requireCredential: true, kind: 'read:favorites', res: s.arr(s.ref('NoteFavorite')) }, p.paged({}, []), async (ps, me, ctx) => {
		const favorites = await ctx.queryService.makePaginationQuery(ctx.noteFavoritesRepository.createQueryBuilder('favorite'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('favorite.userId = :meId', { meId: me.id }).leftJoinAndSelect('favorite.note', 'note').limit(ps.limit).getMany();
		return await ctx.noteFavoriteEntityService.packMany(favorites, me);
	}),
	'i/move': defineEndpoint({
		tags: ['users'], secure: true, requireCredential: true, prohibitMoved: true, limit: { duration: ms('1day'), max: 5 },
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
		let moveTo = await ctx.remoteUserResolveService.resolveUser(username, host).catch(e => {
			ctx.apiLoggerService.logger.warn(`failed to resolve remote user: ${e}`);
			throw new ApiError(ext.errors.noSuchUser);
		});
		const destination = await ctx.getterService.getUser(moveTo.id) as MiLocalUser | MiRemoteUser;
		const newUri = ctx.userEntityService.getUserUri(destination);
		await ctx.apPersonService.updatePerson(newUri);
		moveTo = await ctx.apPersonService.resolvePerson(newUri);
		const fromUrl = ctx.userEntityService.genLocalUserUri(me.id);
		if (!moveTo.alsoKnownAs?.some(ka => ka.includes(fromUrl)) || moveTo.movedToUri) throw new ApiError(ext.errors.destinationAccountForbids);
		return await ctx.accountMoveService.moveFromLocal(me, moveTo);
	}),
	'i/notifications-grouped': defineEndpoint({
		tags: ['account', 'notifications'], requireCredential: true, limit: { duration: 30000, max: 30 },
		kind: 'read:notifications', res: s.arr(s.ref('Notification')),
	}, p.paged({
		markAsRead: p.bool({ default: true }),
		includeTypes: p.arr(p.en([...notificationTypes, ...obsoleteNotificationTypes])),
		excludeTypes: p.arr(p.en([...notificationTypes, ...obsoleteNotificationTypes])),
		excludeDirectMessages: p.bool({ default: false }),
	}, []), async (ps, me, ctx, ext) => {
		const shouldExcludeDirectMessages = ps.excludeDirectMessages || !canTokenReadDirectMessages(ext.token);
		const { sinceId, untilId } = pageBounds(ps, ctx);
		const isAscending = Boolean(sinceId && !untilId);
		let rawNotifications = await fetchNotificationsPage<typeof groupedNotificationTypes[number]>(ctx, { ...ps, excludeDirectMessages: shouldExcludeDirectMessages }, me);
		if (!rawNotifications) return [];
		if (rawNotifications.length === 0) {
			if (ps.markAsRead) ctx.notificationService.readAllNotification(me.id);
			return [];
		}
		const buildGrouped = (source: readonly MiNotification[]): MiGroupedNotification[] => {
			const ordered = isAscending ? [...source].reverse() : source;
			const acc = [ordered[0]] as MiGroupedNotification[];
			for (let i = 1; i < ordered.length; i++) {
				const n = ordered[i], prev = ordered[i - 1];
				let last = acc.at(-1)!;
				if (prev.type === 'reaction' && n.type === 'reaction' && prev.noteId === n.noteId) {
					if (last.type !== 'reaction:grouped') {
						acc[acc.length - 1] = { type: 'reaction:grouped', id: '', newestId: prev.id, createdAt: prev.createdAt, noteId: prev.noteId!, reactions: [{ userId: prev.notifierId!, reaction: prev.reaction! }] };
						last = acc.at(-1)!;
					}
					(last as FilterUnionByProperty<MiGroupedNotification, 'type', 'reaction:grouped'>).reactions.push({ userId: n.notifierId!, reaction: n.reaction! });
					last.id = n.id;
					continue;
				}
				if (prev.type === 'renote' && n.type === 'renote' && prev.targetNoteId === n.targetNoteId) {
					if (last.type !== 'renote:grouped') {
						acc[acc.length - 1] = { type: 'renote:grouped', id: '', newestId: prev.id, createdAt: prev.createdAt, noteId: prev.noteId!, renoteNoteIds: [prev.noteId!], userIds: [prev.notifierId!] };
						last = acc.at(-1)!;
					}
					const renoteGroup = last as FilterUnionByProperty<MiGroupedNotification, 'type', 'renote:grouped'>;
					renoteGroup.userIds.push(n.notifierId!);
					renoteGroup.renoteNoteIds!.push(n.noteId!);
					last.id = n.id;
					continue;
				}
				acc.push(n);
			}
			if (isAscending) acc.reverse();
			return acc;
		};
		const countPackedRaw = (items: readonly unknown[]): number => {
			let count = 0;
			for (const item of items) {
				if (item && typeof item === 'object' && 'type' in item) {
					const rec = item as { type?: unknown; reactions?: unknown; users?: unknown };
					if (rec.type === 'reaction:grouped') {
						count += Math.max(2, Array.isArray(rec.reactions) ? rec.reactions.length : 2);
						continue;
					}
					if (rec.type === 'renote:grouped') {
						count += Math.max(2, Array.isArray(rec.users) ? rec.users.length : 2);
						continue;
					}
				}
				count += 1;
			}
			return count;
		};
		let lastBatchFull = rawNotifications.length >= ps.limit;
		let boundaryId = rawNotifications[rawNotifications.length - 1]!.id;
		let packed = (await ctx.notificationEntityService.packGroupedMany(
			buildGrouped(rawNotifications),
			me.id,
			{ excludeDirectMessages: shouldExcludeDirectMessages },
		)).slice(0, ps.limit);
		for (let extraScan = 0; extraScan < 3 && lastBatchFull && packed.length < ps.limit && countPackedRaw(packed) < ps.limit; extraScan++) {
			const deficit = Math.max(1, ps.limit - countPackedRaw(packed));
			const extraLimit = shouldExcludeDirectMessages ? Math.max(deficit, 32) : deficit;
			const extra = await fetchNotificationsPage<typeof groupedNotificationTypes[number]>(
				ctx,
				isAscending
					? { ...ps, sinceId: boundaryId, sinceDate: undefined, limit: extraLimit, markAsRead: false, excludeDirectMessages: shouldExcludeDirectMessages }
					: { ...ps, untilId: boundaryId, untilDate: undefined, limit: extraLimit, markAsRead: false, excludeDirectMessages: shouldExcludeDirectMessages },
				me,
			);
			if (!extra || extra.length === 0) break;
			lastBatchFull = extra.length >= extraLimit;
			boundaryId = extra[extra.length - 1]!.id;
			rawNotifications = [...rawNotifications, ...extra];
			packed = (await ctx.notificationEntityService.packGroupedMany(
				buildGrouped(rawNotifications),
				me.id,
				{ excludeDirectMessages: shouldExcludeDirectMessages },
			)).slice(0, ps.limit);
		}
		if (ps.markAsRead && packed.length === 0) ctx.notificationService.readAllNotification(me.id);
		return packed;
	}),
	'i/notifications': defineEndpoint({
		tags: ['account', 'notifications'], requireCredential: true, limit: { duration: 30000, max: 30 },
		kind: 'read:notifications', res: s.arr(s.ref('Notification')),
	}, p.paged({
		markAsRead: p.bool({ default: true }),
		includeTypes: p.arr(p.en([...notificationTypes, ...obsoleteNotificationTypes])),
		excludeTypes: p.arr(p.en([...notificationTypes, ...obsoleteNotificationTypes])),
		excludeDirectMessages: p.bool({ default: false }),
	}, []), async (ps, me, ctx, ext) => {
		const shouldExcludeDirectMessages = ps.excludeDirectMessages || !canTokenReadDirectMessages(ext.token);
		const { sinceId, untilId } = pageBounds(ps, ctx);
		const isAscending = Boolean(sinceId && !untilId);
		const notifications = await fetchNotificationsPage<typeof notificationTypes[number]>(ctx, { ...ps, excludeDirectMessages: shouldExcludeDirectMessages }, me);
		if (!notifications) return [];
		let packed = await ctx.notificationEntityService.packMany(notifications, me.id, { excludeDirectMessages: shouldExcludeDirectMessages });
		if (shouldExcludeDirectMessages) {
			let lastBatchFull = notifications.length >= ps.limit;
			let boundaryId = notifications.at(-1)?.id;
			for (let extraScan = 0; extraScan < 3 && lastBatchFull && packed.length < ps.limit && boundaryId != null; extraScan++) {
				const extraLimit = Math.max(ps.limit - packed.length, 32);
				const extra = await fetchNotificationsPage<typeof notificationTypes[number]>(
					ctx,
					isAscending
						? { ...ps, sinceId: boundaryId, sinceDate: undefined, limit: extraLimit, markAsRead: false, excludeDirectMessages: true }
						: { ...ps, untilId: boundaryId, untilDate: undefined, limit: extraLimit, markAsRead: false, excludeDirectMessages: true },
					me,
				);
				if (!extra || extra.length === 0) break;
				lastBatchFull = extra.length >= extraLimit;
				boundaryId = extra.at(-1)!.id;
				const extraPacked = await ctx.notificationEntityService.packMany(extra, me.id, { excludeDirectMessages: true });
				packed = [...packed, ...extraPacked].slice(0, ps.limit);
			}
		}
		if (ps.markAsRead && notifications.length === 0) ctx.notificationService.readAllNotification(me.id);
		return packed;
	}),
	'i/pin': defineEndpoint({
		tags: ['account', 'notes'], requireCredential: true, prohibitMoved: true, kind: 'write:account',
		errors: {
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '56734f8b-3928-431e-bf80-6ff87df40cb3'),
			pinLimitExceeded: err('PIN_LIMIT_EXCEEDED', 'You can not pin notes any more.', '72dab508-c64d-498f-8740-a8eec1ba385a'),
			alreadyPinned: err('ALREADY_PINNED', 'That note has already been pinned.', '8b18c2b7-68fe-4edb-9892-c0cbaeb6c913'),
		},
		res: s.ref('MeDetailed'),
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		await catchIds(ctx.notePiningService.addPinned(me, ps.noteId), {
			'70c4e51f-5bea-449c-a030-53bee3cce202': ext.errors.noSuchNote,
			'15a018eb-58e5-4da1-93be-330fcc5e4e1a': ext.errors.pinLimitExceeded,
			'23f0cf4e-59a3-4276-a91d-61a5891c1514': ext.errors.alreadyPinned,
		});
		return await ctx.userEntityService.pack(me.id, me, { schema: 'MeDetailed' });
	}),
	'i/read-announcement': defineEndpoint({ tags: ['account'], requireCredential: true, kind: 'write:account', errors: {} }, p.obj({ announcementId: p.id() }, ['announcementId']), async (ps, me, ctx) => {
		await ctx.announcementService.read(me, ps.announcementId);
	}),
	'i/unpin': defineEndpoint({
		tags: ['account', 'notes'], requireCredential: true, kind: 'write:account',
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', '454170ce-9d63-4a43-9da1-ea10afe81e21') },
		res: s.ref('MeDetailed'),
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		await catchIds(ctx.notePiningService.removePinned(me, ps.noteId), { 'b302d4cf-c050-400a-bbb3-be208681f40c': ext.errors.noSuchNote });
		return await ctx.userEntityService.pack(me.id, me, { schema: 'MeDetailed' });
	}),
	'i/update': defineEndpointWith({
		tags: ['account'], requireCredential: true, kind: 'write:account', limit: { duration: ms('1hour'), max: 20 },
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
			nameContainsProhibitedWords: { message: 'Your new name contains prohibited words.', code: 'YOUR_NAME_CONTAINS_PROHIBITED_WORDS', id: '0b3f9f6a-2f4d-4b1f-9fb4-49d3a2fd7191', httpStatusCode: 422 },
		},
		res: s.ref('MeDetailed'),
	}, p.obj({
		name: { ...nameSchema, nullable: true },
		description: { ...descriptionSchema, nullable: true },
		followedMessage: { ...followedMessageSchema, nullable: true },
		location: { ...locationSchema, nullable: true },
		birthday: { ...birthdaySchema, nullable: true },
		lang: p.enN([null, ...Object.keys(langmap)]),
		avatarId: p.idN(),
		avatarDecorations: p.arr(p.obj({ id: p.id(), angle: p.numN({ maximum: 0.5, minimum: -0.5 }), flipH: p.boolN(), offsetX: p.numN({ maximum: 0.25, minimum: -0.25 }), offsetY: p.numN({ maximum: 0.25, minimum: -0.25 }) }, ['id']), { maxItems: 16 }),
		bannerId: p.idN(),
		fields: p.arr(p.obj({ name: fieldNameSchema, value: fieldValueSchema }, ['name', 'value']), { minItems: 0, maxItems: 16 }),
		isLocked: p.bool(), isExplorable: p.bool(), hideOnlineStatus: p.bool(), publicReactions: p.bool(), carefulBot: p.bool(), autoAcceptFollowed: p.bool(),
		followApprovalLocalSeconds: p.intN({ minimum: 0, maximum: FOLLOW_APPROVAL_MAX_SECONDS }),
		followApprovalRemoteSeconds: p.intN({ minimum: 0, maximum: FOLLOW_APPROVAL_MAX_SECONDS }),
		noCrawle: p.bool(), preventAiLearning: p.bool(), requireSigninToViewContents: p.bool(),
		makeNotesFollowersOnlyBefore: p.intN(), makeNotesHiddenBefore: p.intN(),
		isBot: p.bool(), isCat: p.bool(), injectFeaturedNote: p.bool(), receiveAnnouncementEmail: p.bool(), alwaysMarkNsfw: p.bool(), autoSensitive: p.bool(),
		followingVisibility: p.en(['public', 'followers', 'private']),
		followersVisibility: p.en(['public', 'followers', 'private']),
		chatScope: p.en(['everyone', 'followers', 'following', 'mutual', 'none']),
		pinnedPageId: p.idN(), mutedWords: muteWords, hardMutedWords: muteWords, mutedInstances: p.arr(p.str()),
		notificationRecieveConfig: {
			type: 'object', nullable: false,
			properties: {
				note: notificationRecieveConfig, follow: notificationRecieveConfig, mention: notificationRecieveConfig, reply: notificationRecieveConfig,
				renote: notificationRecieveConfig, quote: notificationRecieveConfig, reaction: notificationRecieveConfig, pollEnded: notificationRecieveConfig,
				scheduledNotePosted: notificationRecieveConfig, scheduledNotePostFailed: notificationRecieveConfig,
				receiveFollowRequest: notificationRecieveConfig, followRequestAccepted: notificationRecieveConfig, roleAssigned: notificationRecieveConfig,
				chatRoomInvitationReceived: notificationRecieveConfig, achievementEarned: notificationRecieveConfig, app: notificationRecieveConfig, test: notificationRecieveConfig,
			},
		},
		emailNotificationTypes: p.arr(p.str()),
		alsoKnownAs: p.arr(p.str(), { maxItems: 10, uniqueItems: true }),
	}), (ctx, errors) => {
		async function verifyLink(url: string, user: MiLocalUser) {
			if (!URL.canParse(url)) return;
			try {
				const res = await ctx.httpRequestService.send(url, {
					method: 'GET',
					headers: {
						Accept: 'text/html, */*',
					},
					timeout: 5000,
				});
				const myLink = `${ctx.config.url}/@${user.username}`;
				const doc = await parseUntrustedHtmlStream(res.body ?? []);
				const verified = findOne(el =>
					el.attribs.href === myLink &&
					(el.name === 'a' || (el.name === 'link' && el.attribs.rel?.split(/\s+/).includes('me') === true)),
				doc) != null;
				if (verified) {
					await ctx.userProfilesRepository.createQueryBuilder('profile').update().where('userId = :userId', { userId: user.id })
						.set({ verifiedLinks: () => 'array_append("verifiedLinks", :url)' }).setParameter('url', url).execute();
				}
			} catch {}
		}

		return {
			exec: async (ps, _user, ext) => {
				const user = await ctx.usersRepository.findOneByOrFail({ id: _user.id }) as MiLocalUser;
				const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: user.id });
				const updates: Partial<MiUser> = {}, profileUpdates: Partial<MiUserProfile> = {};
				let policies: RolePolicies | null = null;
				const getPolicies = async () => (policies ??= await ctx.roleService.getUserPolicies(user.id));

				if (ps.name !== undefined) updates.name = ps.name === null ? null : (ps.name.trim() === '' ? null : ps.name.trim());
				for (const k of ['description', 'followedMessage', 'lang', 'location', 'birthday', 'followingVisibility', 'followersVisibility', 'mutedInstances', 'notificationRecieveConfig', 'followApprovalLocalSeconds', 'followApprovalRemoteSeconds', 'emailNotificationTypes'] as const) {
					if (ps[k] !== undefined) profileUpdates[k] = ps[k] as never;
				}
				for (const k of ['publicReactions', 'carefulBot', 'autoAcceptFollowed', 'noCrawle', 'preventAiLearning', 'injectFeaturedNote', 'receiveAnnouncementEmail', 'autoSensitive'] as const) {
					if (typeof ps[k] === 'boolean') profileUpdates[k] = ps[k];
				}
				for (const k of ['isLocked', 'isExplorable', 'hideOnlineStatus', 'isBot', 'requireSigninToViewContents', 'isCat'] as const) {
					if (typeof ps[k] === 'boolean') updates[k] = ps[k];
				}
				if (ps.chatScope !== undefined) updates.chatScope = ps.chatScope;
				if (typeof ps.makeNotesFollowersOnlyBefore === 'number' || ps.makeNotesFollowersOnlyBefore === null) updates.makeNotesFollowersOnlyBefore = ps.makeNotesFollowersOnlyBefore;
				if (typeof ps.makeNotesHiddenBefore === 'number' || ps.makeNotesHiddenBefore === null) updates.makeNotesHiddenBefore = ps.makeNotesHiddenBefore;

				const validateMuteWords = (words: (string[] | string)[], limit: number) => {
					const len = words.reduce((a, w) => a + (typeof w === 'string' ? w.length : Array.isArray(w) ? w.reduce((b, s) => b + s.length, 0) : 0), 0);
					if (len > limit) throw new ApiError(errors.tooManyMutedWords);
					for (const w of words) {
						if (typeof w !== 'string') continue;
						const m = w.match(/^\/(.+)\/(.*)$/);
						if (!m) throw new ApiError(errors.invalidRegexp);
						try { new RE2(m[1], m[2]); } catch { throw new ApiError(errors.invalidRegexp); }
					}
				};

				if (ps.mutedWords !== undefined) {
					validateMuteWords(ps.mutedWords, (await getPolicies()).wordMuteLimit);
					profileUpdates.mutedWords = ps.mutedWords;
					profileUpdates.enableWordMute = ps.mutedWords.length > 0;
				}
				if (ps.hardMutedWords !== undefined) {
					validateMuteWords(ps.hardMutedWords, (await getPolicies()).wordMuteLimit);
					profileUpdates.hardMutedWords = ps.hardMutedWords;
				}
				if (typeof ps.alwaysMarkNsfw === 'boolean') {
					if ((await getPolicies()).alwaysMarkNsfw) throw new ApiError(errors.restrictedByRole);
					profileUpdates.alwaysMarkNsfw = ps.alwaysMarkNsfw;
				}

				const applyBioMedia = async (kind: 'avatar' | 'banner', fileId: string | null | undefined, notFound: typeof errors.noSuchAvatar | typeof errors.noSuchBanner, notImg: typeof errors.avatarNotAnImage | typeof errors.bannerNotAnImage, sensitive: typeof errors.avatarIsSensitive | typeof errors.bannerIsSensitive) => {
					if (fileId === null) {
						updates[`${kind}Id`] = null; updates[`${kind}Url`] = null; updates[`${kind}Blurhash`] = null;
					} else if (fileId) {
						if (!(await getPolicies()).canUpdateBioMedia) throw new ApiError(errors.restrictedByRole);
						const file = await ctx.driveFilesRepository.findOneBy({ id: fileId });
						if (file == null || file.userId !== user.id) throw new ApiError(notFound);
						if (!file.type.startsWith('image/')) throw new ApiError(notImg);
						if (file.isSensitive) throw new ApiError(sensitive);
						updates[`${kind}Id`] = file.id;
						updates[`${kind}Url`] = ctx.driveFileEntityService.getPublicUrl(file, kind === 'avatar' ? 'avatar' : undefined);
						updates[`${kind}Blurhash`] = file.blurhash;
					}
				};
				await applyBioMedia('avatar', ps.avatarId, errors.noSuchAvatar, errors.avatarNotAnImage, errors.avatarIsSensitive);
				await applyBioMedia('banner', ps.bannerId, errors.noSuchBanner, errors.bannerNotAnImage, errors.bannerIsSensitive);

				if (ps.avatarDecorations) {
					const pol = await getPolicies();
					if (ps.avatarDecorations.length > pol.avatarDecorationLimit) throw new ApiError(errors.restrictedByRole);
					const [decorations, myRoles, allRoles] = await Promise.all([ctx.avatarDecorationService.getAll(true), ctx.roleService.getUserRoles(user.id), ctx.roleService.getRoles()]);
					const allowedIds = decorations.filter(d => d.roleIdsThatCanBeUsedThisDecoration.filter(rId => allRoles.some(r => r.id === rId)).length === 0 || myRoles.some(r => d.roleIdsThatCanBeUsedThisDecoration.includes(r.id))).map(d => d.id);
					updates.avatarDecorations = ps.avatarDecorations.filter(d => allowedIds.includes(d.id)).map(d => ({ id: d.id, angle: d.angle ?? 0, flipH: d.flipH ?? false, offsetX: d.offsetX ?? 0, offsetY: d.offsetY ?? 0 }));
				}

				if (ps.pinnedPageId) {
					const page = await ctx.pagesRepository.findOneBy({ id: ps.pinnedPageId });
					if (page == null || page.userId !== user.id) throw new ApiError(errors.noSuchPage);
					profileUpdates.pinnedPageId = page.id;
				} else if (ps.pinnedPageId === null) profileUpdates.pinnedPageId = null;

				if (ps.fields) profileUpdates.fields = ps.fields.filter(x => typeof x.name === 'string' && x.name.trim() !== '' && typeof x.value === 'string' && x.value.trim() !== '').map(x => ({ name: x.name.trim(), value: x.value.trim() }));

				if (ps.alsoKnownAs) {
					if (_user.movedToUri) throw new ApiError({ message: 'You have moved your account.', code: 'YOUR_ACCOUNT_MOVED', id: '56f20ec9-fd06-4fa5-841b-edd6d7d4fa31', httpStatusCode: 403 });
					const aliases = new Set<string>();
					for (const line of ps.alsoKnownAs) {
						if (!line) throw new ApiError(errors.noSuchUser);
						const { username, host } = Acct.parse(line);
						const knownAs = await ctx.remoteUserResolveService.resolveUser(username, host).catch(e => {
							ctx.apiLoggerService.logger.warn(`failed to resolve dstination user: ${e}`);
							throw new ApiError(errors.noSuchUser);
						});
						if (knownAs.id === _user.id) throw new ApiError(errors.forbiddenToSetYourself);
						const toUrl = ctx.userEntityService.getUserUri(knownAs);
						if (!toUrl) throw new ApiError(errors.uriNull);
						aliases.add(toUrl);
					}
					updates.alsoKnownAs = aliases.size > 0 ? Array.from(aliases) : null;
				}

				let emojis: string[] = [], tags: string[] = [];
				const newName = updates.name === undefined ? user.name : updates.name;
				const newDesc = profileUpdates.description === undefined ? profile.description : profileUpdates.description;
				const newFields = profileUpdates.fields === undefined ? profile.fields : profileUpdates.fields;
				const newFollowedMsg = profileUpdates.followedMessage === undefined ? profile.followedMessage : profileUpdates.followedMessage;

				if (newName != null) {
					if (!await ctx.roleService.isModerator(user) && ctx.utilityService.isKeyWordIncluded(newName, ctx.serverSettings.prohibitedWordsForNameOfUser)) {
						throw new ApiError(errors.nameContainsProhibitedWords);
					}
					emojis = emojis.concat(extractCustomEmojisFromMfm(mfm.parseSimple(newName)));
				}
				if (newDesc != null) {
					const tokens = mfm.parse(newDesc);
					emojis = emojis.concat(extractCustomEmojisFromMfm(tokens));
					tags = extractHashtags(tokens).map(normalizeTag).splice(0, 32);
				}
				emojis = emojis.concat(extractCustomEmojisFromProfileFields(newFields));
				if (newFollowedMsg != null) emojis = emojis.concat(extractCustomEmojisFromMfm(mfm.parse(newFollowedMsg)));

				updates.emojis = [...new Set(emojis)].slice(0, MAX_USER_EMOJIS);
				updates.tags = tags;
				ctx.hashtagService.updateUsertags(user, tags);
				if (Object.keys(updates).length > 0) {
					await ctx.usersRepository.update(user.id, updates);
					ctx.globalEventService.publishInternalEvent('localUserUpdated', { id: user.id });
				}
				await ctx.userProfilesRepository.update(user.id, { ...profileUpdates, verifiedLinks: [] });
				const iObj = await ctx.userEntityService.pack(user.id, user, { schema: 'MeDetailed', includeSecrets: ext.token == null });
				const updatedProfile = await ctx.userProfilesRepository.findOneByOrFail({ userId: user.id });
				await ctx.cacheService.userProfileCache.delete(user.id).catch(() => {});
				ctx.globalEventService.publishInternalEvent('updateUserProfile', updatedProfile);
				ctx.globalEventService.publishMainStream(user.id, 'meUpdated', iObj);
				if (user.isLocked && ps.isLocked === false) await ctx.userFollowingService.acceptAllFollowRequests(user);
				ctx.accountUpdateService.publishToFollowers(user.id);
				for (const f of updatedProfile.fields.filter(x => x.value.startsWith('https://'))) verifyLink(f.value, user);
				return iObj;
			},
		};
	}),
	'i/pwa-handoff/create': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		secure: true,
		limit: { duration: ms('1min'), max: 5 },
		res: s.obj({
			ticket: s.str(),
			expiresIn: s.int(),
		}),
		errors: {
			missingToken: err('MISSING_SESSION_TOKEN', 'Account session token is unavailable.', '0a24c7e4-6e8d-4c8d-9d2e-942c64b7f82a'),
		},
	}, p.obj({
		ui: p.en(['default', 'pakki']),
		colorScheme: p.en(['light', 'dark']),
	}), async (ps, me, ctx, ext) => {
		if (!me.token) throw new ApiError(ext.errors.missingToken);
		return await ctx.pwaHandoffService.createTicket(me.id, me.token, {
			ui: ps.ui ?? null,
			colorScheme: ps.colorScheme ?? null,
		});
	}),
	'i/pwa-handoff/consume': defineEndpoint({
		tags: ['account'],
		requireCredential: false,
		limit: { duration: ms('1min'), max: 5 },
		res: s.obj({
			token: s.str(),
			ui: s.enN(['default', 'pakki']),
			colorScheme: s.enN(['light', 'dark']),
		}),
		errors: {
			invalidTicket: err('INVALID_TICKET', 'The PWA handoff ticket is invalid or expired.', 'f49c6e2c-8a59-4e92-a39d-9f4c4d8b7d11'),
		},
	}, p.obj({
		ticket: p.str({ minLength: 32, maxLength: 64 }),
	}, ['ticket']), async (ps, _me, ctx, ext) => {
		const consumed = await ctx.pwaHandoffService.consumeTicket(ps.ticket);
		if (consumed == null) throw new ApiError(ext.errors.invalidTicket);
		return consumed;
	}),
};
