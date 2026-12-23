/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Brackets, IsNull, MoreThan, Not } from 'typeorm';
import { FetchAllowSoftFailMask } from '@/core/activitypub/misc/check-against-url.js';
import { getApId, isActor, isPost } from '@/core/activitypub/type.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import { safeForSql } from '@/misc/safe-for-sql.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { pageBounds } from '@/server/api/endpoint-helpers.js';
import type { Packed } from '@/misc/json-schema.js';
import type { MiNote } from '@/models/Note.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';

const INSTANCE_SORTS: Record<string, [string, 'ASC' | 'DESC', ('NULLS FIRST' | 'NULLS LAST')?]> = {
	'+pubSub': ['instance.followersCount', 'DESC'],
	'-pubSub': ['instance.followersCount', 'ASC'],
	'+notes': ['instance.notesCount', 'DESC'], '-notes': ['instance.notesCount', 'ASC'],
	'+users': ['instance.usersCount', 'DESC'], '-users': ['instance.usersCount', 'ASC'],
	'+following': ['instance.followingCount', 'DESC'], '-following': ['instance.followingCount', 'ASC'],
	'+followers': ['instance.followersCount', 'DESC'], '-followers': ['instance.followersCount', 'ASC'],
	'+firstRetrievedAt': ['instance.firstRetrievedAt', 'DESC'], '-firstRetrievedAt': ['instance.firstRetrievedAt', 'ASC'],
	'+latestRequestReceivedAt': ['instance.latestRequestReceivedAt', 'DESC', 'NULLS LAST'],
	'-latestRequestReceivedAt': ['instance.latestRequestReceivedAt', 'ASC', 'NULLS FIRST'],
};

const HASHTAG_SORTS: Record<string, string> = {
	mentionedUsers: 'tag.mentionedUsersCount', mentionedLocalUsers: 'tag.mentionedLocalUsersCount',
	mentionedRemoteUsers: 'tag.mentionedRemoteUsersCount', attachedUsers: 'tag.attachedUsersCount',
	attachedLocalUsers: 'tag.attachedLocalUsersCount', attachedRemoteUsers: 'tag.attachedRemoteUsersCount',
};

const USER_SORTS = {
	'+follower': ['user.followersCount', 'DESC'], '-follower': ['user.followersCount', 'ASC'],
	'+createdAt': ['user.id', 'DESC'], '-createdAt': ['user.id', 'ASC'],
	'+updatedAt': ['user.updatedAt', 'DESC'], '-updatedAt': ['user.updatedAt', 'ASC'],
} as const;

export const federationEndpoints = {
	'ap/get': defineEndpoint({
		tags: ['federation'], requireAdmin: true, requireCredential: true, kind: 'read:federation',
		limit: { duration: ms('1hour'), max: 30 }, errors: {}, res: { type: 'object', optional: false, nullable: false },
	}, p.obj({ uri: p.str() }, ['uri']), async (ps, _me, ctx) => (await ctx.apResolverService.createResolver()).resolve(ps.uri)),
	'ap/show': defineEndpointWith({
		tags: ['federation'], requireCredential: true, kind: 'read:account', limit: { duration: ms('1minute'), max: 30 },
		errors: {
			federationNotAllowed: err('FEDERATION_NOT_ALLOWED', 'Federation for this host is not allowed.', '974b799e-1a29-4889-b706-18d4dd93e266'),
			uriInvalid: err('URI_INVALID', 'URI is invalid.', '1a5eab56-e47b-48c2-8d5e-217b897d70db'),
			requestFailed: err('REQUEST_FAILED', 'Request failed.', '81b539cf-4f57-4b29-bc98-032c33c0792e'),
			responseInvalid: err('RESPONSE_INVALID', 'Response from remote server is invalid.', '70193c39-54f3-4813-82f0-70a680f7495b'),
			noSuchObject: err('NO_SUCH_OBJECT', 'No such object.', 'dc94d745-1262-4e63-a17d-fecaa57efc82'),
		},
		res: { optional: false, nullable: false, oneOf: [s.bareObj({ type: s.en(['User']), object: s.ref('UserDetailedNotMe') }), s.bareObj({ type: s.en(['Note']), object: s.ref('Note') })] },
	}, p.obj({ uri: p.str() }, ['uri']), (ctx, errors) => {
		type ApShowResult = { type: 'User'; object: Packed<'UserDetailedNotMe'> } | { type: 'Note'; object: Packed<'Note'> } | null;
		const resolveErrMap: Record<string, typeof errors[keyof typeof errors]> = {
			'b94fd5b1-0e3b-4678-9df2-dad4cd515ab2': errors.uriInvalid, '02b40cd0-fa92-4b0c-acc9-fb2ada952ab8': errors.uriInvalid,
			'0dc86cf6-7cd6-4e56-b1e6-5903d62d7ea5': errors.requestFailed, 'd592da9f-822f-4d91-83d7-4ceefabcf3d2': errors.requestFailed,
			'09d79f9e-64f1-4316-9cfa-e75c4d091574': errors.federationNotAllowed,
			'72180409-793c-4973-868e-5a118eb5519b': errors.responseInvalid, '7a5d2fc0-94bc-4db6-b8b8-1bf24a2e23d0': errors.responseInvalid,
			'a9d946e5-d276-47f8-95fb-f04230289bb0': errors.noSuchObject, '06ae3170-1796-4d93-a697-2611ea6d83b6': errors.noSuchObject,
		};

		async function mergePack(me: MiLocalUser | null | undefined, user: MiUser | null | undefined, note: MiNote | null | undefined): Promise<ApShowResult> {
			if (user != null) return { type: 'User', object: await ctx.userEntityService.pack(user, me, { schema: 'UserDetailedNotMe' }) };
			if (note != null) { try { return { type: 'Note', object: await ctx.noteEntityService.pack(note, me, { detail: true }) }; } catch { return null; } }
			return null;
		}

		async function fetchAny(uri: string, me: MiLocalUser | null | undefined): Promise<ApShowResult> {
			if (!ctx.utilityService.isFederationAllowedUri(uri)) throw new ApiError(errors.federationNotAllowed);
			let local = await mergePack(me, ...await Promise.all([ctx.apDbResolverService.getUserFromApId(uri), ctx.apDbResolverService.getNoteFromApId(uri)]));
			if (local != null) return local;
			if (ctx.utilityService.isSelfHost(ctx.utilityService.extractDbHost(uri))) return null;
			const resolver = await ctx.apResolverService.createResolver();
			const object = await resolver.resolve(uri, FetchAllowSoftFailMask.CrossOrigin | FetchAllowSoftFailMask.NonCanonicalId).catch(e => {
				if (e instanceof IdentifiableError && e.id in resolveErrMap) throw new ApiError(resolveErrMap[e.id]);
				throw new ApiError(errors.requestFailed);
			});
			if (object.id == null) throw new ApiError(errors.responseInvalid);
			if (uri !== object.id) {
				local = await mergePack(me, ...await Promise.all([ctx.apDbResolverService.getUserFromApId(object.id), ctx.apDbResolverService.getNoteFromApId(object.id)]));
				if (local != null) return local;
			}
			return await mergePack(me, isActor(object) ? await ctx.apPersonService.createPerson(getApId(object)) : null, isPost(object) ? await ctx.apNoteService.createNote(getApId(object), undefined, undefined, true) : null);
		}

		return {
			exec: async (ps, me) => {
				const object = await fetchAny(ps.uri, me);
				if (!object) throw new ApiError(errors.noSuchObject);
				return object;
			},
		};
	}),
	'federation/followers': defineEndpoint({ tags: ['federation'], requireCredential: false, res: s.arr(s.ref('Following')) }, p.paged({ host: p.str() }, ['host']), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.followingsRepository.createQueryBuilder('following'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate).andWhere('following.followeeHost = :host', { host: ps.host });
		if (!await ctx.roleService.isModerator(me)) ctx.queryService.generateFollowingRelationVisibilityQuery(query, 'followers', me);
		return await ctx.followingEntityService.packMany(await query.limit(ps.limit).getMany(), me, { populateFollowee: true });
	}),
	'federation/following': defineEndpoint({ tags: ['federation'], requireCredential: false, res: s.arr(s.ref('Following')) }, p.paged({ host: p.str() }, ['host']), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.followingsRepository.createQueryBuilder('following'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate).andWhere('following.followerHost = :host', { host: ps.host });
		if (!await ctx.roleService.isModerator(me)) ctx.queryService.generateFollowingRelationVisibilityQuery(query, 'following', me);
		return await ctx.followingEntityService.packMany(await query.limit(ps.limit).getMany(), me, { populateFollowee: true });
	}),
	'federation/instances': defineEndpoint({
		tags: ['federation'], requireCredential: false, allowGet: true, cacheSec: 3600, res: s.arr(s.ref('FederationInstance')),
	}, p.obj({
		host: p.strN({ description: 'Omit or use `null` to not filter by host.' }),
		blocked: p.boolN(), notResponding: p.boolN(), suspended: p.boolN(), silenced: p.boolN(), federating: p.boolN(), subscribing: p.boolN(), publishing: p.boolN(),
		limit: p.int({ minimum: 1, maximum: 100, default: 30 }), offset: p.int({ default: 0 }),
		sort: p.enN(['+pubSub', '-pubSub', '+notes', '-notes', '+users', '-users', '+following', '-following', '+followers', '-followers', '+firstRetrievedAt', '-firstRetrievedAt', '+latestRequestReceivedAt', '-latestRequestReceivedAt', null]),
	}, []), async (ps, me, ctx) => {
		const query = ctx.instancesRepository.createQueryBuilder('instance');
		const [col, dir, nulls] = (ps.sort && INSTANCE_SORTS[ps.sort]) || ['instance.id', 'DESC'];
		query.orderBy(col, dir, nulls);
		if (typeof ps.blocked === 'boolean') {
			const { blockedHosts } = await ctx.metaService.fetch(true);
			query.andWhere(blockedHosts.length === 0 ? (ps.blocked ? '1=0' : '1=1') : `instance.host ${ps.blocked ? 'IN' : 'NOT IN'} (:...blocks)`, { blocks: blockedHosts });
		}
		if (typeof ps.notResponding === 'boolean') query.andWhere(`instance.isNotResponding = ${ps.notResponding ? 'TRUE' : 'FALSE'}`);
		if (typeof ps.suspended === 'boolean') query.andWhere(ps.suspended ? 'instance.suspensionState != \'none\'' : 'instance.suspensionState = \'none\'');
		if (typeof ps.silenced === 'boolean') {
			const { silencedHosts } = await ctx.metaService.fetch(true);
			if (ps.silenced) {
				if (silencedHosts.length === 0) return [];
				query.andWhere('instance.host IN (:...silences)', { silences: silencedHosts });
			} else if (silencedHosts.length > 0) query.andWhere('instance.host NOT IN (:...silences)', { silences: silencedHosts });
		}
		if (typeof ps.federating === 'boolean') query.andWhere(ps.federating ? '((instance.followingCount > 0) OR (instance.followersCount > 0))' : '((instance.followingCount = 0) AND (instance.followersCount = 0))');
		if (typeof ps.subscribing === 'boolean') query.andWhere(`instance.followersCount ${ps.subscribing ? '> 0' : '= 0'}`);
		if (typeof ps.publishing === 'boolean') query.andWhere(`instance.followingCount ${ps.publishing ? '> 0' : '= 0'}`);
		if (ps.host) query.andWhere('instance.host like :host', { host: '%' + sqlLikeEscape(ps.host.toLowerCase()) + '%' });
		return await ctx.instanceEntityService.packMany(await query.limit(ps.limit).offset(ps.offset).getMany(), me);
	}),
	'federation/show-instance': defineEndpoint({ tags: ['federation'], requireCredential: false, res: s.refN('FederationInstance') }, p.obj({ host: p.str() }, ['host']), async (ps, me, ctx) => {
		const instance = await ctx.instancesRepository.findOneBy({ host: ctx.utilityService.toPuny(ps.host) });
		return instance ? await ctx.instanceEntityService.pack(instance, me) : null;
	}),
	'federation/stats': defineEndpoint({
		tags: ['federation'], requireCredential: false, allowGet: true, cacheSec: 3600,
		res: s.obj({ topSubInstances: s.arr(s.ref('FederationInstance')), otherFollowersCount: { type: 'number' }, topPubInstances: s.arr(s.ref('FederationInstance')), otherFollowingCount: { type: 'number' } }),
	}, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }) }, []), async (ps, me, ctx) => {
		const [topSubInstances, topPubInstances, allSubCount, allPubCount] = await Promise.all([
			ctx.instancesRepository.find({ where: { followersCount: MoreThan(0) }, order: { followersCount: 'DESC' }, take: ps.limit }),
			ctx.instancesRepository.find({ where: { followingCount: MoreThan(0) }, order: { followingCount: 'DESC' }, take: ps.limit }),
			ctx.followingsRepository.count({ where: { followeeHost: Not(IsNull()) } }),
			ctx.followingsRepository.count({ where: { followerHost: Not(IsNull()) } }),
		]);
		return await awaitAll({
			topSubInstances: ctx.instanceEntityService.packMany(topSubInstances, me),
			otherFollowersCount: Math.max(0, allSubCount - topSubInstances.reduce((a, b) => a + b.followersCount, 0)),
			topPubInstances: ctx.instanceEntityService.packMany(topPubInstances, me),
			otherFollowingCount: Math.max(0, allPubCount - topPubInstances.reduce((a, b) => a + b.followingCount, 0)),
		});
	}),
	'federation/update-remote-user': defineEndpoint({ tags: ['federation'], requireCredential: true, kind: 'read:account', limit: { duration: ms('1hour'), max: 30 } }, p.obj({ userId: p.id() }, ['userId']), async (ps, _me, ctx) => {
		const user = await ctx.getterService.getRemoteUser(ps.userId);
		await ctx.apPersonService.updatePerson(user.uri!);
	}),
	'federation/users': defineEndpoint({ tags: ['federation'], requireCredential: false, res: s.arr(s.ref('UserDetailedNotMe')) }, p.paged({ host: p.str() }, ['host']), async (ps, me, ctx) => {
		const users = await ctx.queryService.makePaginationQuery(ctx.usersRepository.createQueryBuilder('user'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate).andWhere('user.host = :host', { host: ps.host }).limit(ps.limit).getMany();
		return await ctx.userEntityService.packMany(users, me, { schema: 'UserDetailedNotMe' });
	}),
	'hashtags/list': defineEndpoint({ tags: ['hashtags'], requireCredential: false, res: s.arr(s.ref('Hashtag')) }, p.obj({
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		attachedToUserOnly: p.bool({ default: false }), attachedToLocalUserOnly: p.bool({ default: false }), attachedToRemoteUserOnly: p.bool({ default: false }),
		sort: p.en(['+mentionedUsers', '-mentionedUsers', '+mentionedLocalUsers', '-mentionedLocalUsers', '+mentionedRemoteUsers', '-mentionedRemoteUsers', '+attachedUsers', '-attachedUsers', '+attachedLocalUsers', '-attachedLocalUsers', '+attachedRemoteUsers', '-attachedRemoteUsers']),
	}, ['sort']), async (ps, _me, ctx) => {
		const query = ctx.hashtagsRepository.createQueryBuilder('tag');
		if (ps.attachedToUserOnly) query.andWhere('tag.attachedUsersCount != 0');
		if (ps.attachedToLocalUserOnly) query.andWhere('tag.attachedLocalUsersCount != 0');
		if (ps.attachedToRemoteUserOnly) query.andWhere('tag.attachedRemoteUsersCount != 0');
		query.orderBy(HASHTAG_SORTS[ps.sort.slice(1)], ps.sort[0] === '+' ? 'DESC' : 'ASC');
		query.select(['tag.name', 'tag.mentionedUsersCount', 'tag.mentionedLocalUsersCount', 'tag.mentionedRemoteUsersCount', 'tag.attachedUsersCount', 'tag.attachedLocalUsersCount', 'tag.attachedRemoteUsersCount']);
		return ctx.hashtagEntityService.packMany(await query.limit(ps.limit).getMany());
	}),
	'hashtags/search': defineEndpoint({ tags: ['hashtags'], requireCredential: false, res: s.arr(s.str()) }, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }), query: p.str(), offset: p.int({ default: 0 }) }, ['query']), async (ps, _me, ctx) => {
		const rows = await ctx.hashtagsRepository.createQueryBuilder('tag')
			.select('tag.name', 'name')
			.where('tag.name like :q', { q: sqlLikeEscape(ps.query.toLowerCase()) + '%' })
			.orderBy('tag.mentionedLocalUsersCount', 'DESC')
			.limit(ps.limit)
			.offset(ps.offset)
			.getRawMany<{ name: string }>();
		return rows.map(t => t.name);
	}),
	'hashtags/show': defineEndpoint({
		tags: ['hashtags'], requireCredential: false, res: s.ref('Hashtag'),
		errors: { noSuchHashtag: err('NO_SUCH_HASHTAG', 'No such hashtag.', '110ee688-193e-4a3a-9ecf-c167b2e6981e') },
	}, p.obj({ tag: p.str({ maxLength: 128 }) }, ['tag']), async (ps, _me, ctx, ext) => {
		const hashtag = await ctx.hashtagsRepository.findOneBy({ name: normalizeTag(ps.tag) });
		if (hashtag == null) throw new ApiError(ext.errors.noSuchHashtag);
		return await ctx.hashtagEntityService.pack(hashtag);
	}),
	'hashtags/trend': defineEndpoint({
		tags: ['hashtags'], requireCredential: false, allowGet: true, cacheSec: 60,
		res: s.arr(s.obj({ tag: s.str(), chart: s.arr(s.num()), usersCount: s.num() })),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const ranking = await ctx.featuredService.getHashtagsRanking(10);
		const charts = ranking.length === 0 ? {} : await ctx.hashtagService.getCharts(ranking, 20);
		return ranking.map(tag => ({ tag, chart: charts[tag], usersCount: Math.max(...charts[tag]) }));
	}),
	'hashtags/users': defineEndpoint({ requireCredential: false, tags: ['hashtags', 'users'], res: s.arr(s.ref('UserDetailed')) }, p.obj({
		tag: p.str({ maxLength: 128 }), limit: p.int({ minimum: 1, maximum: 100, default: 10 }), offset: p.int({ default: 0 }),
		sort: p.en(['+follower', '-follower', '+createdAt', '-createdAt', '+updatedAt', '-updatedAt']),
		state: p.en(['all', 'alive'], { default: 'all' }), origin: p.en(['combined', 'local', 'remote'], { default: 'local' }),
	}, ['tag', 'sort']), async (ps, me, ctx) => {
		if (!safeForSql(normalizeTag(ps.tag))) throw new Error('Injection');
		const query = ctx.usersRepository.createQueryBuilder('user').where(':tag <@ user.tags', { tag: [normalizeTag(ps.tag)] }).andWhere('user.isSuspended = FALSE');
		if (ps.state === 'alive') query.andWhere('user.updatedAt > :date', { date: new Date(Date.now() - 1000 * 60 * 60 * 24 * 5) });
		if (ps.origin === 'local') query.andWhere('user.host IS NULL');
		else if (ps.origin === 'remote') query.andWhere('user.host IS NOT NULL');
		const [sortCol, sortDir] = USER_SORTS[ps.sort];
		query.orderBy(sortCol, sortDir);
		return await ctx.userEntityService.packMany(await query.limit(ps.limit).offset(ps.offset).getMany(), me, { schema: 'UserDetailed' });
	}),
	'roles/list': defineEndpoint({ tags: ['role'], requireCredential: true, kind: 'read:account', res: s.arr(s.ref('Role')) }, p.obj({}, []), async (_ps, me, ctx) => ctx.roleEntityService.packMany(await ctx.rolesRepository.findBy({ isPublic: true, isExplorable: true }), me)),
	'roles/notes': defineEndpoint({
		tags: ['role', 'notes'], requireCredential: true, kind: 'read:account',
		errors: { noSuchRole: err('NO_SUCH_ROLE', 'No such role.', 'eb70323a-df61-4dd4-ad90-89c83c7cf26e') }, res: s.arr(s.ref('Note')),
	}, p.paged({ roleId: p.id() }, ['roleId']), async (ps, me, ctx, ext) => {
		const { untilId, sinceId } = pageBounds(ps, ctx);
		const role = await ctx.rolesRepository.findOneBy({ id: ps.roleId, isPublic: true });
		if (role == null) throw new ApiError(ext.errors.noSuchRole);
		if (!role.isExplorable) return [];
		const noteIds = (await ctx.fanoutTimelineService.get(`roleTimeline:${role.id}`, untilId, sinceId)).slice(0, ps.limit);
		if (noteIds.length === 0) return [];
		const query = ctx.notesRepository.createQueryBuilder('note').where('note.id IN (:...noteIds)', { noteIds }).andWhere('(note.visibility = \'public\')')
			.innerJoinAndSelect('note.user', 'user').leftJoinAndSelect('note.reply', 'reply').leftJoinAndSelect('note.renote', 'renote').leftJoinAndSelect('reply.user', 'replyUser').leftJoinAndSelect('renote.user', 'renoteUser');
		const mutingChannelIds = (await ctx.channelMutingService.list({ requestUserId: me.id }, { idOnly: true })).map(x => x.id);
		if (mutingChannelIds.length > 0) {
			query.andWhere(new Brackets(qb => { qb.orWhere('note.channelId IS NULL').orWhere('note.channelId NOT IN (:...mutingChannelIds)', { mutingChannelIds }); }));
			query.andWhere(new Brackets(qb => { qb.orWhere('note.renoteChannelId IS NULL').orWhere('note.renoteChannelId NOT IN (:...mutingChannelIds)', { mutingChannelIds }); }));
		}
		ctx.queryService.generateVisibilityQuery(query, me);
		ctx.queryService.generateBaseNoteFilteringQuery(query, me);
		const notes = await query.getMany();
		notes.sort((a, b) => a.id > b.id ? -1 : 1);
		return await ctx.noteEntityService.packMany(notes, me);
	}),
	'roles/show': defineEndpoint({
		tags: ['role', 'users'], requireCredential: false,
		errors: { noSuchRole: err('NO_SUCH_ROLE', 'No such role.', 'de5502bf-009a-4639-86c1-fec349e46dcb') }, res: s.ref('Role'),
	}, p.obj({ roleId: p.id() }, ['roleId']), async (ps, me, ctx, ext) => {
		const role = await ctx.rolesRepository.findOneBy({ id: ps.roleId, isPublic: true });
		if (role == null) throw new ApiError(ext.errors.noSuchRole);
		return await ctx.roleEntityService.pack(role, me);
	}),
	'roles/users': defineEndpoint({
		tags: ['role', 'users'], requireCredential: false,
		errors: { noSuchRole: err('NO_SUCH_ROLE', 'No such role.', '30aaaee3-4792-48dc-ab0d-cf501a575ac5') },
		res: s.bareArr({ type: 'object', nullable: false, properties: { id: { type: 'string', format: 'misskey:id' }, user: { type: 'object', ref: 'UserDetailed' } }, required: ['id', 'user'] }),
	}, p.paged({ roleId: p.id() }, ['roleId']), async (ps, me, ctx, ext) => {
		const role = await ctx.rolesRepository.findOneBy({ id: ps.roleId, isPublic: true, isExplorable: true });
		if (role == null) throw new ApiError(ext.errors.noSuchRole);
		const assigns = await ctx.queryService.makePaginationQuery(ctx.roleAssignmentsRepository.createQueryBuilder('assign'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('assign.roleId = :roleId', { roleId: role.id })
			.andWhere(new Brackets(qb => { qb.where('assign.expiresAt IS NULL').orWhere('assign.expiresAt > :now', { now: new Date() }); }))
			.innerJoinAndSelect('assign.user', 'user').limit(ps.limit).getMany();
		const userMap = new Map((await ctx.userEntityService.packMany(assigns.map(a => a.user ?? a.userId), me, { schema: 'UserDetailed' })).map(u => [u.id, u]));
		return await Promise.all(assigns.map(async a => ({ id: a.id, user: userMap.get(a.userId) ?? await ctx.userEntityService.pack(a.user!, me, { schema: 'UserDetailed' }) })));
	}),
};
