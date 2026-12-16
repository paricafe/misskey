/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { MAX_CHANNEL_PINNED_NOTES } from '@/const.js';
import { Brackets, In } from 'typeorm';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { MiLocalUser } from '@/models/User.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import {
	CHANNEL_HANDLE_INVALID_ERROR_ID,
	CHANNEL_HANDLE_TAKEN_ERROR_ID,
} from '@/core/ChannelFederationService.js';
import type { MiChannel } from '@/models/social-models.js';

export const channelsEndpoints = {
	'channels/create': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		requiredRolePolicy: 'canCreateChannel',
		limit: {
			duration: ms('1hour'),
			max: 10,
		},
		res: s.ref('Channel'),
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'cd1e9f3e-5a12-4ab4-96f6-5d0a2cc32050'),
			federationDisabled: err('CHANNEL_FEDERATION_DISABLED', 'Channel federation is disabled on this server.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b101'),
			invalidHandle: err('INVALID_CHANNEL_HANDLE', 'Channel handle must be 2-32 alphanumeric or underscore characters.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b102'),
			handleTaken: err('CHANNEL_HANDLE_TAKEN', 'This channel handle is already taken.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b103'),
			requiresExternalRenote: err('REQUIRES_ALLOW_RENOTE_TO_EXTERNAL', 'Allow renote to external must be enabled to federate a channel.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b104'),
		},
	}, p.obj({
		name: p.str({ minLength: 1, maxLength: 128 }),
		description: p.strN({ maxLength: 2048 }),
		bannerId: p.idN(),
		avatarId: p.idN(),
		color: p.str({ minLength: 1, maxLength: 16 }),
		isSensitive: p.boolN(),
		allowRenoteToExternal: p.boolN(),
		broadcastToPublicTimeline: p.boolN(),
		federationEnabled: p.boolN(),
		handle: p.strN({ maxLength: 64 }),
		postPolicy: p.en(['open', 'followers', 'local_only']),
	}, ['name']), async (ps, me, ctx, ext) => {
		let banner = null;
		if (ps.bannerId != null) {
			banner = await ctx.driveFilesRepository.findOneBy({
				id: ps.bannerId,
				userId: me.id,
			});

			if (banner == null) {
				throw new ApiError(ext.errors.noSuchFile);
			}
		}

		let avatar = null;
		if (ps.avatarId != null) {
			avatar = await ctx.driveFilesRepository.findOneBy({
				id: ps.avatarId,
				userId: me.id,
			});

			if (avatar == null) {
				throw new ApiError(ext.errors.noSuchFile);
			}
		}

		const allowRenoteToExternal = ps.allowRenoteToExternal ?? true;
		const federationEnabled = ps.federationEnabled ?? false;
		let handle: string | null = null;
		let handleLower: string | null = null;
		let keypair: { publicKeyPem: string; privateKeyPem: string } | null = null;

		if (federationEnabled) {
			if (!ctx.channelFederationService.isGloballyEnabled()) {
				throw new ApiError(ext.errors.federationDisabled);
			}
			if (!allowRenoteToExternal) {
				throw new ApiError(ext.errors.requiresExternalRenote);
			}
			if (!ps.handle || ps.handle.trim() === '') {
				throw new ApiError(ext.errors.invalidHandle);
			}
		}
		if (ps.handle && ps.handle.trim() !== '') {
			try {
				const normalized = ctx.channelFederationService.normalizeAndValidateHandle(ps.handle);
				await ctx.channelFederationService.assertHandleAvailable(normalized.handleLower);
				handle = normalized.handle;
				handleLower = normalized.handleLower;
			} catch (e) {
				if (e instanceof IdentifiableError) {
					if (e.id === CHANNEL_HANDLE_INVALID_ERROR_ID) throw new ApiError(ext.errors.invalidHandle);
					if (e.id === CHANNEL_HANDLE_TAKEN_ERROR_ID) throw new ApiError(ext.errors.handleTaken);
				}
				throw e;
			}
		}
		if (federationEnabled) {
			keypair = ctx.channelFederationService.generateKeypair();
		}

		const channel = await ctx.channelsRepository.insertOne({
			id: ctx.idService.gen(),
			userId: me.id,
			name: ps.name,
			description: ps.description ?? null,
			bannerId: banner ? banner.id : null,
			avatarId: avatar ? avatar.id : null,
			isSensitive: ps.isSensitive ?? false,
			...(ps.color !== undefined ? { color: ps.color } : {}),
			allowRenoteToExternal,
			broadcastToPublicTimeline: ps.broadcastToPublicTimeline ?? false,
			federationEnabled,
			handle,
			handleLower,
			postPolicy: ps.postPolicy ?? 'followers',
			...(keypair ?? {}),
		} as MiChannel);

		await ctx.channelFollowingService.follow(me, channel).catch(() => {});

		return await ctx.channelEntityService.pack(channel, me);
	}),
	'channels/favorite': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', '4938f5f3-6167-4c04-9149-6607b7542861'),
		},
	}, p.obj({ channelId: p.id() }, ['channelId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({
			id: ps.channelId,
		});

		if (channel == null) {
			throw new ApiError(ext.errors.noSuchChannel);
		}

		await ctx.channelFavoritesRepository.insert({
			id: ctx.idService.gen(),
			userId: me.id,
			channelId: channel.id,
		});
	}),
	'channels/featured': defineEndpoint({ tags: ['channels'], requireCredential: false, res: s.arr(s.ref('Channel')) }, p.obj({}, []), async (_ps, me, ctx) => {
		const query = ctx.channelsRepository.createQueryBuilder('channel')
			.where('channel.lastNotedAt IS NOT NULL')
			.andWhere('channel.isArchived = FALSE')
			.orderBy('channel.lastNotedAt', 'DESC');

		const channels = await query.limit(10).getMany();

		return await Promise.all(channels.map(x => ctx.channelEntityService.pack(x, me)));
	}),
	'channels/follow': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', 'c0031718-d573-4e85-928e-10039f1fbb68'),
			alreadyFollowing: err('ALREADY_FOLLOWING', 'You are already following that channel.', '7db31665-651e-40c1-8e6e-28e9ad829a2d'),
			blocked: err('BLOCKED_BY_CHANNEL', 'You are blocked from following this channel.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b105'),
		},
	}, p.obj({ channelId: p.id() }, ['channelId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({
			id: ps.channelId,
		});

		if (channel == null) {
			throw new ApiError(ext.errors.noSuchChannel);
		}

		if (await ctx.channelFederationService.isBlocked(channel.id, me)) {
			throw new ApiError(ext.errors.blocked);
		}

		try {
			await ctx.channelFollowingService.follow(me, channel);
		} catch (e) {
			if (e instanceof IdentifiableError) {
				if (e.id === '6e335e39-0203-4418-a936-b3f2dc987845') throw new ApiError(ext.errors.alreadyFollowing);
			}
			throw e;
		}
	}),
	'channels/followed': defineEndpoint({
		tags: ['channels', 'account'],
		requireCredential: true,
		kind: 'read:channels',
		res: s.arr(s.ref('Channel')),
	}, p.paged({}, [], 5), async (ps, me, ctx) => {
		const query = ctx.queryService
			.makePaginationQuery(
				ctx.channelFollowingsRepository.createQueryBuilder(),
				ps.sinceId,
				ps.untilId,
				ps.sinceDate,
				ps.untilDate,
				'followeeId',
			)
			.andWhere({ followerId: me.id });

		const followings = await query
			.limit(ps.limit)
			.getMany();

		return await Promise.all(followings.map(x => ctx.channelEntityService.pack(x.followeeId, me)));
	}),
	'channels/mute/create': defineEndpoint({
		tags: ['channels', 'mute'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such Channel.', '7174361e-d58f-31d6-2e7c-6fb830786a3f'),
			alreadyMuting: err('ALREADY_MUTING_CHANNEL', 'You are already muting that user.', '5a251978-769a-da44-3e89-3931e43bb592'),
			expiresAtIsPast: err('EXPIRES_AT_IS_PAST', 'Cannot set past date to "expiresAt".', '42b32236-df2c-a45f-fdbf-def67268f749'),
		},
	}, p.obj({
		channelId: p.id(),
		expiresAt: p.intN({
			description: 'A Unix Epoch timestamp that must lie in the future. `null` means an indefinite mute.',
		}),
	}, ['channelId']), async (ps, me, ctx, ext) => {
		const targetChannel = await ctx.channelsRepository.findOneBy({ id: ps.channelId });
		if (!targetChannel) {
			throw new ApiError(ext.errors.noSuchChannel);
		}

		const exist = await ctx.channelMutingService.isMuted({
			requestUserId: me.id,
			targetChannelId: targetChannel.id,
		});
		if (exist) {
			throw new ApiError(ext.errors.alreadyMuting);
		}

		if (ps.expiresAt && ps.expiresAt <= Date.now()) {
			throw new ApiError(ext.errors.expiresAtIsPast);
		}

		await ctx.channelMutingService.mute({
			requestUserId: me.id,
			targetChannelId: targetChannel.id,
			expiresAt: ps.expiresAt ? new Date(ps.expiresAt) : null,
		});
	}),
	'channels/mute/delete': defineEndpoint({
		tags: ['channels', 'mute'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such Channel.', 'e7998769-6e94-d9c2-6b8f-94a527314aba'),
			notMuting: err('NOT_MUTING_CHANNEL', 'You are not muting that channel.', '14d55962-6ea8-d990-1333-d6bef78dc2ab'),
		},
	}, p.obj({ channelId: p.id() }, ['channelId']), async (ps, me, ctx, ext) => {
		const targetChannel = await ctx.channelsRepository.findOneBy({ id: ps.channelId });
		if (!targetChannel) {
			throw new ApiError(ext.errors.noSuchChannel);
		}

		const exist = await ctx.channelMutingService.isMuted({
			requestUserId: me.id,
			targetChannelId: targetChannel.id,
		});
		if (!exist) {
			throw new ApiError(ext.errors.notMuting);
		}

		await ctx.channelMutingService.unmute({
			requestUserId: me.id,
			targetChannelId: targetChannel.id,
		});
	}),
	'channels/mute/list': defineEndpoint({
		tags: ['channels', 'mute'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'read:channels',
		res: s.arr(s.ref('Channel')),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const mutings = await ctx.channelMutingService.list({
			requestUserId: me.id,
		});
		return await ctx.channelEntityService.packMany(mutings, me);
	}),
	'channels/my-favorites': defineEndpoint({
		tags: ['channels', 'account'],
		requireCredential: true,
		kind: 'read:channels',
		res: s.arr(s.ref('Channel')),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const query = ctx.channelFavoritesRepository.createQueryBuilder('favorite')
			.andWhere('favorite.userId = :meId', { meId: me.id })
			.leftJoinAndSelect('favorite.channel', 'channel');

		const favorites = await query
			.getMany();

		return await Promise.all(favorites.map(x => ctx.channelEntityService.pack(x.channel!, me)));
	}),
	'channels/owned': defineEndpoint({
		tags: ['channels', 'account'],
		requireCredential: true,
		kind: 'read:channels',
		res: s.arr(s.ref('Channel')),
	}, p.paged({}, [], 5), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.channelsRepository.createQueryBuilder('channel'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('channel.isArchived = FALSE')
			.andWhere({ userId: me.id });

		const channels = await query
			.limit(ps.limit)
			.getMany();

		return await Promise.all(channels.map(x => ctx.channelEntityService.pack(x, me)));
	}),
	'channels/search': defineEndpoint({ tags: ['channels'], requireCredential: false, res: s.arr(s.ref('Channel')) }, p.paged({
		query: p.str(),
		type: p.en(['nameAndDescription', 'nameOnly'], { default: 'nameAndDescription' }),
	}, ['query'], 5), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.channelsRepository.createQueryBuilder('channel'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('channel.isArchived = FALSE');

		if (ps.query !== '') {
			if (ps.type === 'nameAndDescription') {
				query.andWhere(new Brackets(qb => {
					qb
						.where('channel.name ILIKE :q', { q: `%${ sqlLikeEscape(ps.query) }%` })
						.orWhere('channel.description ILIKE :q', { q: `%${ sqlLikeEscape(ps.query) }%` })
						.orWhere('channel.handle ILIKE :q', { q: `%${ sqlLikeEscape(ps.query) }%` });
				}));
			} else {
				query.andWhere(new Brackets(qb => {
					qb
						.where('channel.name ILIKE :q', { q: `%${ sqlLikeEscape(ps.query) }%` })
						.orWhere('channel.handle ILIKE :q', { q: `%${ sqlLikeEscape(ps.query) }%` });
				}));
			}
		}

		const channels = await query
			.limit(ps.limit)
			.getMany();

		return await Promise.all(channels.map(x => ctx.channelEntityService.pack(x, me)));
	}),
	'channels/show': defineEndpoint({
		tags: ['channels'],
		requireCredential: false,
		res: s.ref('Channel'),
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', '6f6c314b-7486-4897-8966-c04a66a02923'),
		},
	}, p.obj({ channelId: p.id(), handle: p.str({ minLength: 1, maxLength: 64 }) }, []), async (ps, me, ctx, ext) => {
		const handleLower = ps.handle ? ps.handle.trim().replace(/^@/, '').toLowerCase() : null;
		const channel = ps.channelId
			? await ctx.channelsRepository.findOneBy({ id: ps.channelId })
			: handleLower
				? await ctx.channelsRepository.findOneBy({ handleLower, federationEnabled: true })
				: null;

		if (channel == null) {
			throw new ApiError(ext.errors.noSuchChannel);
		}

		return await ctx.channelEntityService.pack(channel, me, true);
	}),
	'channels/timeline': defineEndpointWith({
		tags: ['notes', 'channels'],
		requireCredential: false,
		res: s.arr(s.ref('Note')),
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', '4d0eeeba-a02c-4c3c-9966-ef60d38d2e7f'),
		},
	}, p.paged({
		channelId: p.id(),
		allowPartial: p.bool({ default: false }),
	}, ['channelId']), (ctx, errors) => {
		async function getFromDb(ps: {
			untilId: string | null,
			sinceId: string | null,
			limit: number,
			channelId: string
		}, me: MiLocalUser | null) {
			const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId)
				.andWhere('note.channelId = :channelId', { channelId: ps.channelId })
				.innerJoinAndSelect('note.user', 'user')
				.leftJoinAndSelect('note.reply', 'reply')
				.leftJoinAndSelect('note.renote', 'renote')
				.leftJoinAndSelect('reply.user', 'replyUser')
				.leftJoinAndSelect('renote.user', 'renoteUser')
				.leftJoinAndSelect('note.channel', 'channel');

			ctx.queryService.generateVisibilityQuery(query, me);
			ctx.queryService.generateBaseNoteFilteringQuery(query, me);
			if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(query);

			if (me) {
				const mutingChannelIds = await ctx.channelMutingService
					.list({ requestUserId: me.id }, { idOnly: true })
					.then(x => x.map(x => x.id).filter(x => x !== ps.channelId));
				if (mutingChannelIds.length > 0) {
					query.andWhere('note.channelId NOT IN (:...mutingChannelIds)', { mutingChannelIds });
					query.andWhere(new Brackets(qb => {
						qb.orWhere('note.renoteChannelId IS NULL');
						qb.orWhere('note.renoteChannelId NOT IN (:...mutingChannelIds)', { mutingChannelIds });
					}));
				}
			}

			return await query.limit(ps.limit).getMany();
		}

		return {
			exec: async (ps, me) => {
				const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
				const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

				const channel = await ctx.channelsRepository.findOneBy({
					id: ps.channelId,
				});

				if (channel == null) {
					throw new ApiError(errors.noSuchChannel);
				}

				if (me) ctx.activeUsersChart.read(me);

				if (!ctx.serverSettings.enableFanoutTimeline) {
					return await ctx.noteEntityService.packMany(await getFromDb({ untilId, sinceId, limit: ps.limit, channelId: channel.id }, me), me);
				}

				const followingMap = me
					? await ctx.cacheService.userFollowingsCache.fetch(me.id)
					: null;

				return await ctx.fanoutTimelineEndpointService.timeline({
					untilId,
					sinceId,
					limit: ps.limit,
					allowPartial: ps.allowPartial,
					me,
					useDbFallback: true,
					redisTimelines: [`channelTimeline:${channel.id}`],
					excludePureRenotes: false,
					ignoreAuthorChannelFromMute: true,
					noteFilter: (note) => {
						if (note.channelId !== channel.id) return false;
						if (note.visibility === 'public' || note.visibility === 'home') return true;
						if (me == null) return false;
						if (note.userId === me.id) return true;
						if (note.visibility === 'followers') {
							return (followingMap != null && Object.hasOwn(followingMap, note.userId))
								|| note.replyUserId === me.id
								|| note.mentions.includes(me.id);
						}
						if (note.visibility === 'specified') return note.visibleUserIds.includes(me.id);
						return false;
					},
					dbFallback: async (untilId, sinceId, limit) => {
						return await getFromDb({ untilId, sinceId, limit, channelId: channel.id }, me);
					},
				});
			},
		};
	}),
	'channels/unfavorite': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', '353c68dd-131a-476c-aa99-88a345e83668'),
		},
	}, p.obj({ channelId: p.id() }, ['channelId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({
			id: ps.channelId,
		});

		if (channel == null) {
			throw new ApiError(ext.errors.noSuchChannel);
		}

		await ctx.channelFavoritesRepository.delete({
			userId: me.id,
			channelId: channel.id,
		});
	}),
	'channels/unfollow': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', '19959ee9-0153-4c51-bbd9-a98c49dc59d6'),
		},
	}, p.obj({ channelId: p.id() }, ['channelId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({
			id: ps.channelId,
		});

		if (channel == null) {
			throw new ApiError(ext.errors.noSuchChannel);
		}

		await ctx.channelFollowingService.unfollow(me, channel);
	}),
	'channels/update': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		kind: 'write:channels',
		res: s.ref('Channel'),
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', 'f9c5467f-d492-4c3c-9a8d-a70dacc86512'),
			accessDenied: err('ACCESS_DENIED', 'You do not have edit privilege of the channel.', '1fb7cb09-d46a-4fdf-b8df-057788cce513'),
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'e86c14a4-0da2-4032-8df3-e737a04c7f3b'),
			federationDisabled: err('CHANNEL_FEDERATION_DISABLED', 'Channel federation is disabled on this server.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b201'),
			invalidHandle: err('INVALID_CHANNEL_HANDLE', 'Channel handle must be 2-32 alphanumeric or underscore characters.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b202'),
			handleTaken: err('CHANNEL_HANDLE_TAKEN', 'This channel handle is already taken.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b203'),
			requiresExternalRenote: err('REQUIRES_ALLOW_RENOTE_TO_EXTERNAL', 'Allow renote to external must be enabled to federate a channel.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b204'),
			archivedChannel: err('ARCHIVED_CHANNEL', 'Cannot enable federation on an archived channel.', 'c6c8e0b2-0f45-4c8d-b56d-401c78c8b205'),
		},
	}, p.obj({
		channelId: p.id(),
		name: p.str({ minLength: 1, maxLength: 128 }),
		description: p.strN({ maxLength: 2048 }),
		bannerId: p.idN(),
		avatarId: p.idN(),
		isArchived: p.boolN(),
		pinnedNoteIds: p.arr(p.id(), { maxItems: MAX_CHANNEL_PINNED_NOTES, uniqueItems: true }),
		color: p.str({ minLength: 1, maxLength: 16 }),
		isSensitive: p.boolN(),
		allowRenoteToExternal: p.boolN(),
		broadcastToPublicTimeline: p.boolN(),
		federationEnabled: p.boolN(),
		handle: p.strN({ maxLength: 64 }),
		postPolicy: p.en(['open', 'followers', 'local_only']),
	}, ['channelId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({
			id: ps.channelId,
		});

		if (channel == null) {
			throw new ApiError(ext.errors.noSuchChannel);
		}

		const iAmModerator = await ctx.roleService.isModerator(me);
		if (channel.userId !== me.id && !iAmModerator) {
			throw new ApiError(ext.errors.accessDenied);
		}

		let banner = undefined;
		if (ps.bannerId != null && ps.bannerId !== channel.bannerId) {
			banner = await ctx.driveFilesRepository.findOneBy({
				id: ps.bannerId,
				userId: me.id,
			});

			if (banner == null) {
				throw new ApiError(ext.errors.noSuchFile);
			}
		} else if (ps.bannerId === null) {
			banner = null;
		}

		let avatar = undefined;
		if (ps.avatarId != null && ps.avatarId !== channel.avatarId) {
			avatar = await ctx.driveFilesRepository.findOneBy({
				id: ps.avatarId,
				userId: me.id,
			});

			if (avatar == null) {
				throw new ApiError(ext.errors.noSuchFile);
			}
		} else if (ps.avatarId === null) {
			avatar = null;
		}

		const nextIsArchived = typeof ps.isArchived === 'boolean' ? ps.isArchived : channel.isArchived === true;
		const nextAllowRenoteToExternal = typeof ps.allowRenoteToExternal === 'boolean' ? ps.allowRenoteToExternal : channel.allowRenoteToExternal !== false;
		const currentFederationEnabled = channel.federationEnabled === true;
		let nextFederationEnabled = typeof ps.federationEnabled === 'boolean' ? ps.federationEnabled : currentFederationEnabled;
		if (nextIsArchived || !nextAllowRenoteToExternal) {
			if (ps.federationEnabled === true) {
				throw new ApiError(nextIsArchived ? ext.errors.archivedChannel : ext.errors.requiresExternalRenote);
			}
			nextFederationEnabled = false;
		}

		let handlePatch: { handle?: string | null; handleLower?: string | null } = {};
		let effectiveHandle = channel.handle;
		if (ps.handle !== undefined) {
			if (ps.handle === null || ps.handle.trim() === '') {
				effectiveHandle = null;
				handlePatch = { handle: null, handleLower: null };
			} else {
				try {
					const normalized = ctx.channelFederationService.normalizeAndValidateHandle(ps.handle);
					await ctx.channelFederationService.assertHandleAvailable(normalized.handleLower, channel.id);
					effectiveHandle = normalized.handle;
					handlePatch = { handle: normalized.handle, handleLower: normalized.handleLower };
				} catch (e) {
					if (e instanceof IdentifiableError) {
						if (e.id === CHANNEL_HANDLE_INVALID_ERROR_ID) throw new ApiError(ext.errors.invalidHandle);
						if (e.id === CHANNEL_HANDLE_TAKEN_ERROR_ID) throw new ApiError(ext.errors.handleTaken);
					}
					throw e;
				}
			}
		}

		if (nextFederationEnabled) {
			if (!ctx.channelFederationService.isGloballyEnabled()) {
				throw new ApiError(ext.errors.federationDisabled);
			}
			if (!effectiveHandle) {
				throw new ApiError(ext.errors.invalidHandle);
			}
		}

		const keypairPatch = nextFederationEnabled && (!channel.publicKeyPem || !channel.privateKeyPem)
			? ctx.channelFederationService.generateKeypair()
			: {};

		await ctx.channelsRepository.update(channel.id, {
			...(ps.name !== undefined ? { name: ps.name } : {}),
			...(ps.description !== undefined ? { description: ps.description } : {}),
			...(ps.pinnedNoteIds !== undefined ? { pinnedNoteIds: ps.pinnedNoteIds } : {}),
			...(ps.color !== undefined ? { color: ps.color } : {}),
			...(typeof ps.isArchived === 'boolean' ? { isArchived: ps.isArchived } : {}),
			...(banner !== undefined ? { bannerId: banner ? banner.id : null } : {}),
			...(avatar !== undefined ? { avatarId: avatar ? avatar.id : null } : {}),
			...(typeof ps.isSensitive === 'boolean' ? { isSensitive: ps.isSensitive } : {}),
			...(typeof ps.allowRenoteToExternal === 'boolean' ? { allowRenoteToExternal: ps.allowRenoteToExternal } : {}),
			...(typeof ps.broadcastToPublicTimeline === 'boolean' ? { broadcastToPublicTimeline: ps.broadcastToPublicTimeline } : {}),
			...(nextFederationEnabled !== currentFederationEnabled ? { federationEnabled: nextFederationEnabled } : {}),
			...(ps.postPolicy !== undefined ? { postPolicy: ps.postPolicy } : {}),
			...handlePatch,
			...keypairPatch,
		});

		const updated = await ctx.channelsRepository.findOneByOrFail({ id: channel.id });
		if (channel.federationEnabled && channel.handleLower && updated != null && updated.handleLower !== channel.handleLower) {
			await ctx.channelFederationService?.reserveUsedHandle(channel.handleLower);
		}
		const metadataChanged = ps.name !== undefined || ps.description !== undefined || banner !== undefined || avatar !== undefined || ps.postPolicy !== undefined || ps.handle !== undefined;
		if (updated?.federationEnabled && metadataChanged) {
			void ctx.channelFederationService?.broadcastChannelUpdate(updated).catch(() => {});
		}

		return await ctx.channelEntityService.pack(updated, me);
	}),
	'channels/blocks/list': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		kind: 'read:channels',
		res: s.arr(s.obj({
			id: s.id(),
			channelId: s.id(),
			userId: s.idN(),
			host: s.strN(),
			user: s.refN('UserLite'),
		})),
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f001'),
			accessDenied: err('ACCESS_DENIED', 'You do not have moderation privilege of the channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f002'),
		},
	}, p.obj({ channelId: p.id() }, ['channelId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({ id: ps.channelId });
		if (channel == null) throw new ApiError(ext.errors.noSuchChannel);
		const iAmModerator = await ctx.roleService.isModerator(me);
		if (channel.userId !== me.id && !iAmModerator) throw new ApiError(ext.errors.accessDenied);

		const blocks = await ctx.channelFederationService.listBlocks(channel.id);
		const userIds = blocks.map(b => b.userId).filter((id): id is string => id != null);
		const users = userIds.length > 0 ? await ctx.usersRepository.findBy({ id: In(userIds) }) : [];
		const packedUsers = new Map(await Promise.all(users.map(async u => [u.id, await ctx.userEntityService.pack(u, me)] as const)));

		return blocks.map(b => ({
			id: b.id,
			channelId: b.channelId,
			userId: b.userId,
			host: b.host,
			user: b.userId ? packedUsers.get(b.userId) ?? null : null,
		}));
	}),
	'channels/blocks/create': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		res: s.obj({
			id: s.id(),
			channelId: s.id(),
			userId: s.idN(),
			host: s.strN(),
			user: s.refN('UserLite'),
		}),
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f011'),
			accessDenied: err('ACCESS_DENIED', 'You do not have moderation privilege of the channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f012'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f013'),
			invalidParam: err('INVALID_PARAM', 'Provide either userId or host (cannot block channel owner).', 'd98047be-2b12-4de8-a6b1-71b4d8c0f014'),
		},
	}, p.obj({
		channelId: p.id(),
		userId: p.idN(),
		host: p.strN({ minLength: 1, maxLength: 128 }),
	}, ['channelId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({ id: ps.channelId });
		if (channel == null) throw new ApiError(ext.errors.noSuchChannel);
		const iAmModerator = await ctx.roleService.isModerator(me);
		if (channel.userId !== me.id && !iAmModerator) throw new ApiError(ext.errors.accessDenied);

		let targetUser = null;
		if (ps.userId) {
			targetUser = await ctx.usersRepository.findOneBy({ id: ps.userId });
			if (targetUser == null) throw new ApiError(ext.errors.noSuchUser);
		}

		try {
			const created = await ctx.channelFederationService.addBlock(channel, {
				userId: ps.userId ?? null,
				host: ps.host ?? null,
			});
			return {
				id: created.id,
				channelId: created.channelId,
				userId: created.userId,
				host: created.host,
				user: targetUser ? await ctx.userEntityService.pack(targetUser, me) : null,
			};
		} catch (e) {
			if (e instanceof IdentifiableError) throw new ApiError(ext.errors.invalidParam);
			throw e;
		}
	}),
	'channels/blocks/delete': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f021'),
			accessDenied: err('ACCESS_DENIED', 'You do not have moderation privilege of the channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f022'),
		},
	}, p.obj({
		channelId: p.id(),
		blockId: p.id(),
	}, ['channelId', 'blockId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({ id: ps.channelId });
		if (channel == null) throw new ApiError(ext.errors.noSuchChannel);
		const iAmModerator = await ctx.roleService.isModerator(me);
		if (channel.userId !== me.id && !iAmModerator) throw new ApiError(ext.errors.accessDenied);

		await ctx.channelFederationService.removeBlock(channel.id, ps.blockId);
	}),
	'channels/remove-note': defineEndpoint({
		tags: ['channels'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:channels',
		errors: {
			noSuchChannel: err('NO_SUCH_CHANNEL', 'No such channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f031'),
			accessDenied: err('ACCESS_DENIED', 'You do not have moderation privilege of the channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f032'),
			noSuchNote: err('NO_SUCH_NOTE', 'No such note in this channel.', 'd98047be-2b12-4de8-a6b1-71b4d8c0f033'),
		},
	}, p.obj({
		channelId: p.id(),
		noteId: p.id(),
	}, ['channelId', 'noteId']), async (ps, me, ctx, ext) => {
		const channel = await ctx.channelsRepository.findOneBy({ id: ps.channelId });
		if (channel == null) throw new ApiError(ext.errors.noSuchChannel);
		const iAmModerator = await ctx.roleService.isModerator(me);
		if (channel.userId !== me.id && !iAmModerator) throw new ApiError(ext.errors.accessDenied);

		const note = await ctx.notesRepository.findOneBy({ id: ps.noteId, channelId: channel.id });
		if (note == null) throw new ApiError(ext.errors.noSuchNote);

		await ctx.channelFederationService.removeNoteFromChannel(channel, note);
	}),
};
