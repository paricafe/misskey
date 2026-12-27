/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { IncomingMessage } from 'node:http';
import { Inject, Injectable, Optional } from '@nestjs/common';
import httpSignature from '@peertube/http-signature';
import { Brackets, In, IsNull, LessThan, Not } from 'typeorm';
import { vary } from 'vary';
import secureJson from 'secure-json-parse';
import { DI } from '@/di-symbols.js';
import type {
	ChannelFollowingsRepository, ChannelsRepository, FollowingsRepository, NotesRepository, EmojisRepository, NoteReactionsRepository,
	UserProfilesRepository, UserNotePiningsRepository, UsersRepository, FollowRequestsRepository, MiMeta,
} from '@/models/_.js';
import * as url from '@/misc/prelude/url.js';
import type { Config } from '@/config.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { QueueService } from '@/core/QueueService.js';
import type { MiLocalUser, MiRemoteUser, MiUser } from '@/models/User.js';
import type { MiChannelFollowing, MiFollowing } from '@/models/social-models.js';
import { ChannelFederationService } from '@/core/ChannelFederationService.js';
import { UserKeypairService } from '@/core/UserKeypairService.js';
import { countIf } from '@/misc/prelude/array.js';
import type { MiNote } from '@/models/Note.js';
import { QueryService } from '@/core/QueryService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { IActivity } from '@/core/activitypub/type.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import * as Acct from '@/misc/acct.js';
import { FanoutTimelineEndpointService } from '@/core/FanoutTimelineEndpointService.js';
import { negotiateMediaType } from './negotiate-media-type.js';
import type { FastifyInstance, FastifyRequest, FastifyReply, FastifyPluginOptions, FastifyBodyParser } from 'fastify';
import type { FindOptionsWhere } from 'typeorm';

const ACTIVITY_JSON = 'application/activity+json; charset=utf-8';
const LD_JSON = 'application/ld+json; profile="https://www.w3.org/ns/activitystreams"; charset=utf-8';
export const inboxRawBody = Symbol('inboxRawBody');

@Injectable()
export class ActivityPubServerService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.noteReactionsRepository) private noteReactionsRepository: NoteReactionsRepository,
		@Inject(DI.emojisRepository) private emojisRepository: EmojisRepository,
		@Inject(DI.userNotePiningsRepository) private userNotePiningsRepository: UserNotePiningsRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.followRequestsRepository) private followRequestsRepository: FollowRequestsRepository,
		private utilityService: UtilityService,
		private userEntityService: UserEntityService,
		private apRendererService: ApRendererService,
		private queueService: QueueService,
		private userKeypairService: UserKeypairService,
		private queryService: QueryService,
		private fanoutTimelineEndpointService: FanoutTimelineEndpointService,
		@Optional() @Inject(DI.channelsRepository) private channelsRepository?: ChannelsRepository,
		@Optional() @Inject(DI.channelFollowingsRepository) private channelFollowingsRepository?: ChannelFollowingsRepository,
		@Optional() private channelFederationService?: ChannelFederationService,
	) {}

	@bindThis
	private setResponseType(request: FastifyRequest, reply: FastifyReply): void {
		reply.type(negotiateMediaType(request.raw, [ACTIVITY_JSON, LD_JSON]) === LD_JSON ? LD_JSON : ACTIVITY_JSON);
	}

	private replyAp(request: FastifyRequest, reply: FastifyReply, data: any, maxAge?: number) {
		if (maxAge != null) reply.header('Cache-Control', `public, max-age=${maxAge}`);
		this.setResponseType(request, reply);
		return this.apRendererService.addContext(data);
	}

	@bindThis
	private async packActivity(note: MiNote): Promise<any> {
		if (isRenote(note) && !isQuote(note)) {
			const renote = await this.notesRepository.findOneByOrFail({ id: note.renoteId });
			return this.apRendererService.renderAnnounce(renote.uri ? renote.uri : `${this.config.url}/notes/${renote.id}`, note);
		}
		return this.apRendererService.renderCreate(await this.apRendererService.renderNote(note, false), note);
	}

	@bindThis
	private async inbox(request: FastifyRequest, reply: FastifyReply) {
		if (this.meta.federation === 'none') { reply.code(403); return; }

		let signature;
		try {
			signature = httpSignature.parseRequest(request.raw, { headers: ['(request-target)', 'host', 'date'], authorizationHeaderName: 'signature' });
		} catch {
			reply.code(401);
			return;
		}

		if (signature.params.headers.indexOf('host') === -1 || request.headers.host !== this.config.host) {
			reply.code(401);
			return;
		}
		if (signature.params.headers.indexOf('digest') === -1) {
			reply.code(401);
			return;
		}

		const digest = request.headers.digest;
		const match = typeof digest === 'string' ? digest.match(/^([a-zA-Z0-9\-]+)=(.+)$/) : null;
		if (match == null || match[1].toUpperCase() !== 'SHA-256') {
			reply.code(401);
			return;
		}
		const rawBody = request.server.hasRequestDecorator(inboxRawBody)
			? request.getDecorator<Buffer | null>(inboxRawBody)
			: ((request as unknown as { rawBody?: Buffer | string | null }).rawBody ?? null);
		if (rawBody == null) { reply.code(400); return; }

		if (crypto.createHash('sha256').update(rawBody).digest('base64') !== match[2]) {
			reply.code(401);
			return;
		}

		const body = request.body;
		if (typeof body !== 'object' || body == null || !('actor' in body) || body.actor == null) {
			reply.code(400);
			return;
		}

		await this.queueService.inbox(body as IActivity, signature);
		reply.code(202);
	}

	private async followCollection(
		request: FastifyRequest<{ Params: { user: string }; Querystring: { cursor?: string; page?: string } }>,
		reply: FastifyReply,
		kind: 'followers' | 'following',
	) {
		if (this.meta.federation === 'none') { reply.code(403); return; }

		const userId = request.params.user;
		const cursor = request.query.cursor;
		if (cursor != null && typeof cursor !== 'string') { reply.code(400); return; }

		const user = await this.usersRepository.findOneBy({ id: userId, host: IsNull() });
		if (user == null) { reply.code(404); return; }

		const profile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });
		const visibility = profile[`${kind}Visibility`];
		if (visibility === 'private' || visibility === 'followers') {
			reply.code(403);
			reply.header('Cache-Control', 'public, max-age=30');
			return;
		}

		const partOf = `${this.config.url}/users/${userId}/${kind}`;
		const total = user[`${kind}Count`];
		if (request.query.page !== 'true') {
			return this.replyAp(request, reply, this.apRendererService.renderOrderedCollection(partOf, total, `${partOf}?page=true`), 180);
		}

		const limit = 10;
		const where: FindOptionsWhere<MiFollowing> = { [kind === 'followers' ? 'followeeId' : 'followerId']: user.id };
		if (cursor) where.id = LessThan(cursor);

		const rows = await this.followingsRepository.find({ where, take: limit + 1, order: { id: -1 } });
		const inStock = rows.length === limit + 1;
		if (inStock) rows.pop();

		const items = await Promise.all(rows.map(f => this.apRendererService.renderFollowUser(kind === 'followers' ? f.followerId : f.followeeId)));
		return this.replyAp(request, reply, this.apRendererService.renderOrderedCollectionPage(
			`${partOf}?${url.query({ page: 'true', cursor })}`,
			total, items, partOf, undefined,
			inStock ? `${partOf}?${url.query({ page: 'true', cursor: rows.at(-1)!.id })}` : undefined,
		));
	}

	@bindThis
	private async featured(request: FastifyRequest<{ Params: { user: string } }>, reply: FastifyReply) {
		if (this.meta.federation === 'none') { reply.code(403); return; }

		const userId = request.params.user;
		const user = await this.usersRepository.findOneBy({ id: userId, host: IsNull() });
		if (user == null) { reply.code(404); return; }

		const pinings = await this.userNotePiningsRepository.find({ where: { userId: user.id }, order: { id: 'DESC' } });
		const pinnedNotes = (await Promise.all(pinings.map(p => this.notesRepository.findOneByOrFail({ id: p.noteId }))))
			.filter(note => !note.localOnly && ['public', 'home'].includes(note.visibility));
		const renderedNotes = await Promise.all(pinnedNotes.map(note => this.apRendererService.renderNote(note, false)));

		return this.replyAp(
			request, reply,
			this.apRendererService.renderOrderedCollection(`${this.config.url}/users/${userId}/collections/featured`, renderedNotes.length, undefined, undefined, renderedNotes),
			180,
		);
	}

	@bindThis
	private async outbox(
		request: FastifyRequest<{ Params: { user: string }; Querystring: { since_id?: string; until_id?: string; page?: string } }>,
		reply: FastifyReply,
	) {
		if (this.meta.federation === 'none') { reply.code(403); return; }

		const userId = request.params.user;
		const { since_id: sinceId, until_id: untilId, page } = request.query;
		if ((sinceId != null && typeof sinceId !== 'string') || (untilId != null && typeof untilId !== 'string') || countIf(x => x != null, [sinceId, untilId]) > 1) {
			reply.code(400);
			return;
		}

		const user = await this.usersRepository.findOneBy({ id: userId, host: IsNull() });
		if (user == null) { reply.code(404); return; }

		const partOf = `${this.config.url}/users/${userId}/outbox`;
		if (page !== 'true') {
			return this.replyAp(request, reply, this.apRendererService.renderOrderedCollection(
				partOf, user.notesCount, `${partOf}?page=true`, `${partOf}?page=true&since_id=000000000000000000000000`,
			), 180);
		}

		const limit = 20;
		const notes = this.meta.enableFanoutTimeline ? await this.fanoutTimelineEndpointService.getMiNotes({
			sinceId: sinceId ?? null,
			untilId: untilId ?? null,
			limit,
			allowPartial: false,
			me: null,
			redisTimelines: [`userTimeline:${user.id}`, `userTimelineWithReplies:${user.id}`],
			useDbFallback: true,
			ignoreAuthorFromMute: true,
			excludePureRenotes: false,
			noteFilter: note => (note.visibility === 'home' || note.visibility === 'public') && !note.localOnly,
			dbFallback: (until, since, max) => this.getUserNotesFromDb({ untilId: until, sinceId: since, limit: max, userId: user.id }),
		}) : await this.getUserNotesFromDb({ untilId: untilId ?? null, sinceId: sinceId ?? null, limit, userId: user.id });

		if (sinceId) notes.reverse();
		const activities = await Promise.all(notes.map(note => this.packActivity(note)));
		return this.replyAp(request, reply, this.apRendererService.renderOrderedCollectionPage(
			`${partOf}?${url.query({ page: 'true', since_id: sinceId, until_id: untilId })}`,
			user.notesCount, activities, partOf,
			notes.length ? `${partOf}?${url.query({ page: 'true', since_id: notes[0].id })}` : undefined,
			notes.length ? `${partOf}?${url.query({ page: 'true', until_id: notes.at(-1)!.id })}` : undefined,
		));
	}

	@bindThis
	private async getUserNotesFromDb(ps: { untilId: string | null; sinceId: string | null; limit: number; userId: MiUser['id'] }) {
		return await this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId)
			.andWhere('note.userId = :userId', { userId: ps.userId })
			.andWhere('note.channelId IS NULL')
			.andWhere(new Brackets(qb => qb.where("note.visibility = 'public'").orWhere("note.visibility = 'home'")))
			.andWhere('note.localOnly = FALSE')
			.limit(ps.limit)
			.getMany();
	}

	@bindThis
	private async userInfo(request: FastifyRequest, reply: FastifyReply, user: MiUser | null) {
		if (this.meta.federation === 'none') { reply.code(403); return; }
		if (user == null) { reply.code(404); return; }
		if (user.host != null) {
			if (user.uri == null || this.utilityService.isSelfHost(user.host)) { reply.code(500); return; }
			reply.redirect(user.uri, 301);
			return;
		}
		return this.replyAp(request, reply, await this.apRendererService.renderPerson(user as MiLocalUser), 180);
	}

	private async replyFollowPair(request: FastifyRequest, reply: FastifyReply, followerId: string, followeeId: string, activityId?: string) {
		const [follower, followee] = await Promise.all([
			this.usersRepository.findOneBy({ id: followerId, host: IsNull() }),
			this.usersRepository.findOneBy({ id: followeeId, host: Not(IsNull()) }),
		]) as [MiLocalUser | MiRemoteUser | null, MiLocalUser | MiRemoteUser | null];
		if (follower == null || followee == null) { reply.code(404); return; }
		return this.replyAp(request, reply, this.apRendererService.renderFollow(follower, followee, activityId), 180);
	}

	@bindThis
	private async channelFollowers(
		request: FastifyRequest<{ Params: { channel: string }; Querystring: { cursor?: string; page?: string } }>,
		reply: FastifyReply,
	) {
		if (!this.channelFederationService?.isGloballyEnabled() || !this.channelsRepository || !this.channelFollowingsRepository) {
			reply.code(403);
			return;
		}
		const channel = await this.channelsRepository.findOneBy({ id: request.params.channel });
		if (channel == null || !this.channelFederationService.isChannelFederatable(channel)) {
			reply.code(404);
			return;
		}
		const cursor = request.query.cursor;
		if (cursor != null && typeof cursor !== 'string') { reply.code(400); return; }

		const partOf = `${this.config.url}/channels/${channel.id}/followers`;
		const total = await this.channelFollowingsRepository.countBy({ followeeId: channel.id });
		if (request.query.page !== 'true') {
			return this.replyAp(request, reply, this.apRendererService.renderOrderedCollection(partOf, total, `${partOf}?page=true`), 180);
		}

		const limit = 20;
		const where: FindOptionsWhere<MiChannelFollowing> = { followeeId: channel.id };
		if (cursor) where.id = LessThan(cursor);

		const rows = await this.channelFollowingsRepository.find({ where, take: limit + 1, order: { id: -1 } });
		const inStock = rows.length === limit + 1;
		if (inStock) rows.pop();

		const items = await Promise.all(rows.map(f => this.apRendererService.renderFollowUser(f.followerId)));
		return this.replyAp(request, reply, this.apRendererService.renderOrderedCollectionPage(
			`${partOf}?${url.query({ page: 'true', cursor })}`,
			total, items, partOf, undefined,
			inStock ? `${partOf}?${url.query({ page: 'true', cursor: rows.at(-1)!.id })}` : undefined,
		));
	}

	@bindThis
	private async channelOutbox(
		request: FastifyRequest<{ Params: { channel: string }; Querystring: { since_id?: string; until_id?: string; page?: string } }>,
		reply: FastifyReply,
	) {
		if (!this.channelFederationService?.isGloballyEnabled() || !this.channelsRepository) {
			reply.code(403);
			return;
		}
		const channel = await this.channelsRepository.findOneBy({ id: request.params.channel });
		if (channel == null || !this.channelFederationService.isChannelFederatable(channel)) {
			reply.code(404);
			return;
		}
		const { since_id: sinceId, until_id: untilId, page } = request.query;
		if ((sinceId != null && typeof sinceId !== 'string') || (untilId != null && typeof untilId !== 'string') || countIf(x => x != null, [sinceId, untilId]) > 1) {
			reply.code(400);
			return;
		}

		const partOf = `${this.config.url}/channels/${channel.id}/outbox`;
		const nonPureRenoteSql = '(note.renoteId IS NULL OR note.text IS NOT NULL OR note.fileIds != \'{}\' OR note.hasPoll = TRUE)';
		const totalItems = await this.notesRepository.createQueryBuilder('note')
			.where('note.channelId = :channelId', { channelId: channel.id })
			.andWhere(new Brackets(qb => qb.where("note.visibility = 'public'").orWhere("note.visibility = 'home'")))
			.andWhere('note.localOnly = FALSE')
			.andWhere(nonPureRenoteSql)
			.getCount();
		if (page !== 'true') {
			return this.replyAp(request, reply, this.apRendererService.renderOrderedCollection(
				partOf, totalItems, `${partOf}?page=true`, `${partOf}?page=true&since_id=000000000000000000000000`,
			), 180);
		}

		const limit = 20;
		const notes = await this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), sinceId ?? null, untilId ?? null)
			.andWhere('note.channelId = :channelId', { channelId: channel.id })
			.andWhere(new Brackets(qb => qb.where("note.visibility = 'public'").orWhere("note.visibility = 'home'")))
			.andWhere('note.localOnly = FALSE')
			.andWhere(nonPureRenoteSql)
			.limit(limit)
			.getMany();
		if (sinceId) notes.reverse();

		const activities = notes.map(note => this.apRendererService.renderChannelAnnounce(channel, note));
		return this.replyAp(request, reply, this.apRendererService.renderOrderedCollectionPage(
			`${partOf}?${url.query({ page: 'true', since_id: sinceId, until_id: untilId })}`,
			totalItems, activities, partOf,
			notes.length ? `${partOf}?${url.query({ page: 'true', since_id: notes[0].id })}` : undefined,
			notes.length ? `${partOf}?${url.query({ page: 'true', until_id: notes.at(-1)!.id })}` : undefined,
		));
	}

	@bindThis
	public createServer(fastify: FastifyInstance, _options: FastifyPluginOptions, done: (err?: Error) => void) {
		fastify.addConstraintStrategy({
			name: 'apOrHtml',
			storage() {
				const store = {} as any;
				return { get: (k: string) => store[k] ?? null, set: (k: string, v: any) => { store[k] = v; } };
			},
			deriveConstraint(request: IncomingMessage) {
				const accepted = negotiateMediaType(request, ['text/html', ACTIVITY_JSON, LD_JSON]);
				if (accepted == null) return null;
				return accepted === 'text/html' ? 'html' : 'ap';
			},
		});

		fastify.decorateRequest(inboxRawBody, null);
		const activityPubJsonParser: FastifyBodyParser<Buffer> = function (request, rawBody, done) {
			if (rawBody.length === 0) {
				const err = new Error('Body cannot be empty!') as any;
				err.statusCode = 400;
				return done(err);
			}
			try {
				const json = secureJson.parse(rawBody.toString('utf8'), null, { protoAction: 'ignore', constructorAction: 'ignore' });
				request.setDecorator(inboxRawBody, rawBody);
				done(null, json);
			} catch (err: any) {
				err.statusCode = 400;
				return done(err);
			}
		};

		fastify.removeAllContentTypeParsers();
		fastify.addContentTypeParser(['application/activity+json', 'application/ld+json'], { parseAs: 'buffer' }, activityPubJsonParser);

		fastify.addHook('onRequest', (_req, reply, done) => {
			reply.header('Access-Control-Allow-Headers', 'Accept');
			reply.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
			reply.header('Access-Control-Allow-Origin', '*');
			reply.header('Access-Control-Expose-Headers', 'Vary');
			done();
		});

		fastify.post('/inbox', { bodyLimit: 1024 * 64 }, (req, reply) => this.inbox(req, reply));
		fastify.post('/users/:user/inbox', { bodyLimit: 1024 * 64 }, (req, reply) => this.inbox(req, reply));
		fastify.post('/channels/:channel/inbox', { bodyLimit: 1024 * 64 }, (req, reply) => this.inbox(req, reply));

		fastify.get<{ Params: { channel: string }; Querystring: { since_id?: string; until_id?: string; page?: string } }>('/channels/:channel/outbox', (req, reply) => this.channelOutbox(req, reply));
		fastify.get<{ Params: { channel: string }; Querystring: { cursor?: string; page?: string } }>('/channels/:channel/followers', (req, reply) => this.channelFollowers(req, reply));
		fastify.get<{ Params: { channel: string } }>('/channels/:channel/publickey', async (request, reply) => {
			if (!this.channelFederationService?.isGloballyEnabled() || !this.channelsRepository) { reply.code(403); return; }
			const channel = await this.channelsRepository.findOneBy({ id: request.params.channel });
			if (channel == null || !this.channelFederationService.isChannelFederatable(channel)) { reply.code(404); return; }
			const ready = await this.channelFederationService.ensureChannelKeypair(channel);
			return this.replyAp(request, reply, this.apRendererService.renderChannelKey(ready), 180);
		});
		fastify.get<{ Params: { channel: string } }>('/channels/:channel', { constraints: { apOrHtml: 'ap' } }, async (request, reply) => {
			vary(reply.raw, 'Accept');
			if (!this.channelFederationService?.isGloballyEnabled() || !this.channelsRepository) { reply.code(403); return; }
			const channel = await this.channelsRepository.findOneBy({ id: request.params.channel });
			if (channel == null || !channel.handle || !this.channelFederationService.isChannelFederatable(channel)) { reply.code(404); return; }
			const ready = await this.channelFederationService.ensureChannelKeypair(channel);
			return this.replyAp(request, reply, await this.apRendererService.renderGroup(ready), 180);
		});

		fastify.get<{ Params: { note: string } }>('/notes/:note', { constraints: { apOrHtml: 'ap' } }, async (request, reply) => {
			vary(reply.raw, 'Accept');
			if (this.meta.federation === 'none') { reply.code(403); return; }
			const note = await this.notesRepository.findOneBy({ id: request.params.note, visibility: In(['public', 'home']), localOnly: false });
			if (note == null) { reply.code(404); return; }
			if (note.userHost != null) {
				if (note.uri == null || this.utilityService.isSelfHost(note.userHost)) { reply.code(500); return; }
				reply.redirect(note.uri);
				return;
			}
			return this.replyAp(request, reply, await this.apRendererService.renderNote(note, false), 180);
		});

		fastify.get<{ Params: { note: string } }>('/notes/:note/activity', async (request, reply) => {
			vary(reply.raw, 'Accept');
			if (this.meta.federation === 'none') { reply.code(403); return; }
			const note = await this.notesRepository.findOneBy({ id: request.params.note, userHost: IsNull(), visibility: In(['public', 'home']), localOnly: false });
			if (note == null) { reply.code(404); return; }
			return this.replyAp(request, reply, await this.packActivity(note), 180);
		});

		fastify.get<{ Params: { user: string }; Querystring: { since_id?: string; until_id?: string; page?: string } }>('/users/:user/outbox', (req, reply) => this.outbox(req, reply));
		fastify.get<{ Params: { user: string }; Querystring: { cursor?: string; page?: string } }>('/users/:user/followers', (req, reply) => this.followCollection(req, reply, 'followers'));
		fastify.get<{ Params: { user: string }; Querystring: { cursor?: string; page?: string } }>('/users/:user/following', (req, reply) => this.followCollection(req, reply, 'following'));
		fastify.get<{ Params: { user: string } }>('/users/:user/collections/featured', (req, reply) => this.featured(req, reply));

		fastify.get<{ Params: { user: string } }>('/users/:user/publickey', async (request, reply) => {
			if (this.meta.federation === 'none') { reply.code(403); return; }
			const user = await this.usersRepository.findOneBy({ id: request.params.user, host: IsNull() });
			if (user == null) { reply.code(404); return; }
			const keypair = await this.userKeypairService.getUserKeypair(user.id);
			if (!this.userEntityService.isLocalUser(user)) { reply.code(400); return; }
			return this.replyAp(request, reply, this.apRendererService.renderKey(user, keypair), 180);
		});

		fastify.get<{ Params: { user: string } }>('/users/:user', { constraints: { apOrHtml: 'ap' } }, async (request, reply) => {
			vary(reply.raw, 'Accept');
			if (this.meta.federation === 'none') { reply.code(403); return; }
			return await this.userInfo(request, reply, await this.usersRepository.findOneBy({ id: request.params.user, isSuspended: false }));
		});

		fastify.get<{ Params: { acct: string } }>('/@:acct', { constraints: { apOrHtml: 'ap' } }, async (request, reply) => {
			vary(reply.raw, 'Accept');
			if (this.meta.federation === 'none') { reply.code(403); return; }
			const acct = Acct.parse(request.params.acct);
			if (this.utilityService.isSelfHost(acct.host)) acct.host = null;
			const handleLower = acct.username.toLowerCase();
			const user = await this.usersRepository.findOneBy({ usernameLower: handleLower, host: acct.host ?? IsNull(), isSuspended: false });
			if (user != null) {
				return await this.userInfo(request, reply, user);
			}
			if (acct.host == null && this.channelsRepository && this.channelFederationService?.isGloballyEnabled()) {
				const channel = await this.channelsRepository.findOneBy({ handleLower, federationEnabled: true, isArchived: false });
				if (channel != null && channel.handle && this.channelFederationService.isChannelFederatable(channel)) {
					const ready = await this.channelFederationService.ensureChannelKeypair(channel);
					return this.replyAp(request, reply, await this.apRendererService.renderGroup(ready), 180);
				}
			}
			reply.code(404);
			return;
		});

		fastify.get<{ Params: { emoji: string } }>('/emojis/:emoji', async (request, reply) => {
			if (this.meta.federation === 'none') { reply.code(403); return; }
			const emoji = await this.emojisRepository.findOneBy({ host: IsNull(), name: request.params.emoji });
			if (emoji == null || emoji.localOnly) { reply.code(404); return; }
			return this.replyAp(request, reply, this.apRendererService.renderEmoji(emoji), 180);
		});

		fastify.get<{ Params: { like: string } }>('/likes/:like', async (request, reply) => {
			if (this.meta.federation === 'none') { reply.code(403); return; }
			const reaction = await this.noteReactionsRepository.findOneBy({ id: request.params.like });
			const note = reaction ? await this.notesRepository.findOneBy({ id: reaction.noteId }) : null;
			if (reaction == null || note == null) { reply.code(404); return; }
			return this.replyAp(request, reply, await this.apRendererService.renderLike(reaction, note), 180);
		});

		fastify.get<{ Params: { follower: string; followee: string } }>('/follows/:follower/:followee', async (request, reply) => {
			if (this.meta.federation === 'none') { reply.code(403); return; }
			return await this.replyFollowPair(request, reply, request.params.follower, request.params.followee);
		});

		fastify.get<{ Params: { followRequestId: string } }>('/follows/:followRequestId', async (request, reply) => {
			if (this.meta.federation === 'none') { reply.code(403); return; }
			const followRequest = await this.followRequestsRepository.findOneBy({ id: request.params.followRequestId });
			if (followRequest == null) { reply.code(404); return; }
			return await this.replyFollowPair(request, reply, followRequest.followerId, followRequest.followeeId, this.apRendererService.getLocalFollowRequestActivityId(followRequest));
		});

		done();
	}
}
