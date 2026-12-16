/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { IsNull, type FindOptionsWhere } from 'typeorm';
import { vary } from 'vary';
import fastifyAccepts from '@fastify/accepts';
import { DI } from '@/di-symbols.js';
import type { ChannelsRepository, MiMeta, UsersRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import { escapeAttribute, escapeValue } from '@/misc/prelude/xml.js';
import type { MiUser } from '@/models/User.js';
import type { MiChannel } from '@/models/social-models.js';
import * as Acct from '@/misc/acct.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ChannelFederationService } from '@/core/ChannelFederationService.js';
import { bindThis } from '@/decorators.js';
import { NodeinfoServerService } from './NodeinfoServerService.js';
import { OAuth2ProviderService } from './oauth/OAuth2ProviderService.js';
import type { FastifyInstance, FastifyPluginOptions, FastifyReply } from 'fastify';

const XRD = (...nodes: { element: string; value?: string; attributes?: Record<string, string> }[]) =>
	`<?xml version="1.0" encoding="UTF-8"?><XRD xmlns="http://docs.oasis-open.org/ns/xri/xrd-1.0">${nodes.map(({ element, value, attributes }) =>
		`<${Object.entries(attributes ?? {}).reduce((a, [k, v]) => `${a} ${k}="${escapeAttribute(v)}"`, element)}${typeof value === 'string' ? `>${escapeValue(value)}</${element}` : '/'}>`).join('')}</XRD>`;

@Injectable()
export class WellKnownServerService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		private nodeinfoServerService: NodeinfoServerService,
		private userEntityService: UserEntityService,
		private oauth2ProviderService: OAuth2ProviderService,
		@Optional() @Inject(DI.channelsRepository) private channelsRepository?: ChannelsRepository,
		@Optional() private channelFederationService?: ChannelFederationService,
	) {}

	@bindThis
	public createServer(fastify: FastifyInstance, _options: FastifyPluginOptions, done: (err?: Error) => void) {
		const webFingerPath = '/.well-known/webfinger';
		const jrd = 'application/jrd+json';
		const xrd = 'application/xrd+xml';
		const noFed = (reply: FastifyReply) => { if (this.meta.federation !== 'none') return false; reply.code(403); return true; };
		const lrdd = (type: string) => ({ rel: 'lrdd', type, template: `${this.config.url}${webFingerPath}?resource={uri}` });

		fastify.register(fastifyAccepts);
		fastify.addHook('onRequest', (_request, reply, next) => {
			reply.header('Access-Control-Allow-Headers', 'Accept')
				.header('Access-Control-Allow-Methods', 'GET, OPTIONS')
				.header('Access-Control-Allow-Origin', '*')
				.header('Access-Control-Expose-Headers', 'Vary');
			next();
		});

		fastify.options('/.well-known/*', async (_req, reply) => { reply.code(204); });
		fastify.get('/.well-known/host-meta', async (_req, reply) => {
			if (noFed(reply)) return;
			reply.header('Content-Type', xrd);
			return XRD({ element: 'Link', attributes: lrdd(xrd) });
		});
		fastify.get('/.well-known/host-meta.json', async (_req, reply) => {
			if (noFed(reply)) return;
			reply.header('Content-Type', 'application/json');
			return { links: [lrdd(jrd)] };
		});
		fastify.get('/.well-known/nodeinfo', async (_req, reply) => (noFed(reply) ? undefined : { links: this.nodeinfoServerService.getLinks() }));
		fastify.get('/.well-known/oauth-authorization-server', async () => this.oauth2ProviderService.generateRFC8414());
		fastify.get('/.well-known/change-password', async (_req, reply) => { reply.redirect(new URL('/settings/security', this.config.url).toString(), 302); });

		fastify.get<{ Querystring: { resource: string } }>(webFingerPath, async (request, reply) => {
			if (noFed(reply)) return;
			if (typeof request.query.resource !== 'string') { reply.code(400); return; }

			const resource = request.query.resource.toLowerCase();
			const baseUrl = this.config.url.toLowerCase();
			let query: FindOptionsWhere<MiUser> | number | null = null;
			let channelQuery: FindOptionsWhere<MiChannel> | null = null;
			if (resource.startsWith(`${baseUrl}/users/`)) {
				query = { id: resource.split('/').pop()!, host: IsNull(), isSuspended: false };
			} else if (resource.startsWith(`${baseUrl}/channels/`)) {
				const channelId = this.channelFederationService?.parseLocalChannelIdFromUri(request.query.resource) ?? null;
				if (channelId) {
					channelQuery = { id: channelId, federationEnabled: true, isArchived: false };
				}
			} else {
				const acct = Acct.parse(resource.startsWith(`${baseUrl}/@`) ? resource.split('/').pop()! : resource.startsWith('acct:') ? resource.slice(5) : resource);
				if (!acct.host || acct.host === this.config.host.toLowerCase()) {
					const handleLower = acct.username.toLowerCase();
					query = { usernameLower: handleLower, host: IsNull(), isSuspended: false };
					channelQuery = { handleLower, federationEnabled: true, isArchived: false };
				} else {
					query = 422;
				}
			}
			if (typeof query === 'number') { reply.code(query); return; }

			const user = query ? await this.usersRepository.findOneBy(query) : null;
			if (user != null) {
				const subject = `acct:${user.username}@${this.config.host}`;
				const self = { rel: 'self', type: 'application/activity+json', href: this.userEntityService.genLocalUserUri(user.id) };
				const profilePage = { rel: 'http://webfinger.net/rel/profile-page', type: 'text/html', href: `${this.config.url}/@${user.username}` };
				const subscribe = { rel: 'http://ostatus.org/schema/1.0/subscribe', template: `${this.config.url}/authorize-follow?acct={uri}` };

				vary(reply.raw, 'Accept');
				reply.header('Cache-Control', 'public, max-age=180');

				if (request.accepts().type([jrd, xrd]) === xrd) {
					reply.type(xrd);
					return XRD({ element: 'Subject', value: subject }, { element: 'Link', attributes: self }, { element: 'Link', attributes: profilePage }, { element: 'Link', attributes: subscribe });
				}
				reply.type(jrd);
				return { subject, links: [self, profilePage, subscribe] };
			}

			if (channelQuery && this.channelsRepository && this.channelFederationService?.isGloballyEnabled()) {
				const channel = await this.channelsRepository.findOneBy(channelQuery);
				if (channel != null && channel.handle && this.channelFederationService.isChannelFederatable(channel)) {
					const channelUri = this.channelFederationService.genChannelUri(channel.id);
					const subject = `acct:${channel.handle}@${this.config.host}`;
					const self = { rel: 'self', type: 'application/activity+json', href: channelUri };
					const profilePage = { rel: 'http://webfinger.net/rel/profile-page', type: 'text/html', href: channelUri };

					vary(reply.raw, 'Accept');
					reply.header('Cache-Control', 'public, max-age=180');

					if (request.accepts().type([jrd, xrd]) === xrd) {
						reply.type(xrd);
						return XRD({ element: 'Subject', value: subject }, { element: 'Link', attributes: self }, { element: 'Link', attributes: profilePage });
					}
					reply.type(jrd);
					return { subject, links: [self, profilePage] };
				}
			}

			reply.code(404);
			return;
		});

		done();
	}
}
