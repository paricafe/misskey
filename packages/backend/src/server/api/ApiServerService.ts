/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ModuleRef } from '@nestjs/core';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import type { Config } from '@/config.js';
import type { AccessTokensRepository, InstancesRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ClientTelemetryService } from '@/core/telemetry/ClientTelemetryService.js';
import { bindThis } from '@/decorators.js';
import endpoints from './endpoints.js';
import { ApiCallService } from './ApiCallService.js';
import { BackendContextProvider } from './endpoint-context.js';
import { SignupApiService } from './SignupApiService.js';
import { SigninApiService } from './SigninApiService.js';
import { SigninWithPasskeyApiService } from './SigninWithPasskeyApiService.js';
import { PARI_WIRE_HEADER } from './pari-wire.js';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';

const MULTIPART_MAX_FIELDS = 16;
const MULTIPART_MAX_FIELD_SIZE = 16 * 1024;

type CaptchaBody = {
	'hcaptcha-response'?: string;
	'g-recaptcha-response'?: string;
	'turnstile-response'?: string;
	'm-captcha-response'?: string;
	'testcaptcha-response'?: string;
};

@Injectable()
export class ApiServerService {
	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.config) private config: Config,
		@Inject(DI.instancesRepository) private instancesRepository: InstancesRepository,
		@Inject(DI.accessTokensRepository) private accessTokensRepository: AccessTokensRepository,
		private userEntityService: UserEntityService,
		private apiCallService: ApiCallService,
		private signupApiService: SignupApiService,
		private signinApiService: SigninApiService,
		private signinWithPasskeyApiService: SigninWithPasskeyApiService,
		private clientTelemetryService: ClientTelemetryService,
	) {}

	@bindThis
	public createServer(fastify: FastifyInstance, _options: FastifyPluginOptions, done: (err?: Error) => void) {
		fastify.register(cors, { origin: '*', exposedHeaders: [PARI_WIRE_HEADER] });
		fastify.register(multipart, {
			limits: {
				fileSize: this.config.maxFileSize,
				files: 1,
				fields: MULTIPART_MAX_FIELDS,
				fieldSize: MULTIPART_MAX_FIELD_SIZE,
				parts: MULTIPART_MAX_FIELDS + 1,
			},
		});
		const requestStartTimes = new WeakMap<object, number>();
		fastify.addHook('onRequest', (request, reply, next) => {
			requestStartTimes.set(request, performance.now());
			reply.header('Cache-Control', 'private, max-age=0, must-revalidate');
			next();
		});
		fastify.addHook('onSend', (request, reply, payload, doneSend) => {
			const startedAt = requestStartTimes.get(request);
			if (startedAt !== undefined) {
				const dur = Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10);
				reply.header('Server-Timing', `app;dur=${dur}`);
				reply.header('Timing-Allow-Origin', '*');
			}
			doneSend(null, payload);
		});

		const ctxProvider = this.moduleRef.get(BackendContextProvider, { strict: false }) as BackendContextProvider | undefined;
		const resolvedCtx = typeof ctxProvider?.ensureInitialized === 'function' ? ctxProvider.ensureInitialized() : undefined;

		for (const endpoint of endpoints) {
			const inst = resolvedCtx && endpoint.create
				? endpoint.create(resolvedCtx)
				: this.moduleRef.get('ep:' + endpoint.name, { strict: false });
			const ep = {
				name: endpoint.name,
				meta: endpoint.meta,
				params: endpoint.params,
				exec: inst.exec,
				getEtag: typeof inst.getEtag === 'function' ? inst.getEtag.bind(inst) : undefined,
			};
			const requireFile = !!endpoint.meta.requireFile;

			fastify.route<{ Params: { endpoint: string }; Body: Record<string, unknown>; Querystring: Record<string, unknown> }>({
				method: ['GET', 'POST'],
				url: '/' + endpoint.name,
				...(requireFile ? {} : { bodyLimit: 1024 * 1024 }),
				handler: async (request, reply) => {
					if (request.method === 'GET' && !endpoint.meta.allowGet) {
						reply.code(405).send();
						return;
					}
					await (requireFile
						? this.apiCallService.handleMultipartRequest(ep, request, reply)
						: this.apiCallService.handleRequest(ep, request, reply));
					return reply;
				},
			});
		}

		fastify.post<{ Body: CaptchaBody & { username: string; password: string; host?: string; invitationCode?: string; emailAddress?: string } }>('/signup', (req, rep) => this.signupApiService.signup(req, rep));
		fastify.post<{ Body: CaptchaBody & { username: string; password?: string; token?: string; credential?: AuthenticationResponseJSON } }>('/signin-flow', (req, rep) => this.signinApiService.signin(req, rep));
		fastify.post<{ Body: { credential?: AuthenticationResponseJSON; context?: string } }>('/signin-with-passkey', (req, rep) => this.signinWithPasskeyApiService.signin(req, rep));
		fastify.post<{ Body: { code: string } }>('/signup-pending', (req, rep) => this.signupApiService.signupPending(req, rep));

		fastify.get('/v1/instance/peers', async () => {
			const instances = await this.instancesRepository.find({ select: { host: true }, where: { suspensionState: 'none' } });
			return instances.map(instance => instance.host);
		});

		fastify.post<{ Params: { session: string } }>('/miauth/:session/check', async request => {
			const token = await this.accessTokensRepository.findOneBy({ session: request.params.session });
			if (token && token.session != null && !token.fetched) {
				const updated = await this.accessTokensRepository.update({ id: token.id, fetched: false }, { fetched: true });
				if (updated.affected === 1) {
					return {
						ok: true,
						token: token.token,
						user: await this.userEntityService.pack(token.userId, null, { schema: 'UserDetailedNotMe' }),
					};
				}
			}
			return { ok: false };
		});

		fastify.post('/telemetry/ingest', {
			bodyLimit: 16 * 1024,
		}, async (request, reply) => {
			let body: unknown = request.body;
			if (typeof body === 'string') {
				try {
					body = JSON.parse(body);
				} catch {
					reply.code(204).send();
					return reply;
				}
			}
			const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
			const referer = typeof request.headers.referer === 'string' ? request.headers.referer : undefined;
			await this.clientTelemetryService.ingest(body, {
				ip: request.ip,
				origin,
				referer,
			}).catch(() => undefined);
			reply.code(204).send();
			return reply;
		});

		fastify.route({
			method: ['GET', 'POST'],
			url: '/clear-browser-cache',
			handler: (request, reply) => {
				if (request.method === 'GET' || request.method === 'POST') {
					reply.header('Clear-Site-Data', '"cache", "prefetchCache", "prerenderCache"').code(204).send();
				} else {
					reply.code(405).send();
				}
			},
		});

		fastify.get('/*', (_request, reply) => {
			reply.code(404).send({
				error: {
					message: 'Unknown API endpoint.',
					code: 'UNKNOWN_API_ENDPOINT',
					id: '2ca3b769-540a-4f08-9dd5-b5a825b6d0f1',
					kind: 'client',
				},
			});
		});

		done();
	}
}
