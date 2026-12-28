/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ModuleRef } from '@nestjs/core';
import { UnknownElementException } from '@nestjs/core/errors/exceptions/unknown-element.exception.js';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import type { FastifyInstance, FastifyPluginOptions, FastifyRequest } from 'fastify';
import type { Config } from '@/config.js';
import type { AccessTokensRepository, InstancesRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { RuntimeDiagnosticsService } from '@/core/telemetry/RuntimeDiagnosticsService.js';
import { ClientTelemetryService } from '@/core/telemetry/ClientTelemetryService.js';
import { bindThis } from '@/decorators.js';
import { endpointRegistry, type EndpointHandler, type RegisteredEndpoint } from './endpoint-registry.js';
import type { IEndpoint } from './endpoints.js';
import { ApiCallService } from './ApiCallService.js';
import { BackendContextProvider, type BackendContext } from './endpoint-context.js';
import { SignupApiService } from './SignupApiService.js';
import { SigninApiService } from './SigninApiService.js';
import { SigninWithPasskeyApiService } from './SigninWithPasskeyApiService.js';
import { PARI_WIRE_HEADER } from './pari-wire.js';

const MULTIPART_MAX_FIELDS = 16;
const MULTIPART_MAX_FIELD_SIZE = 16 * 1024;

const apiStartedAt = Symbol('apiStartedAt');
const apiEndpoint = Symbol('apiEndpoint');

declare module 'fastify' {
	interface FastifyRequest {
		[apiStartedAt]?: number;
		[apiEndpoint]?: string;
	}
}

type CaptchaBody = {
	'hcaptcha-response'?: string;
	'g-recaptcha-response'?: string;
	'turnstile-response'?: string;
	'm-captcha-response'?: string;
	'testcaptcha-response'?: string;
};

function createLazyEndpoint(
	moduleRef: ModuleRef,
	getCtx: () => BackendContext | undefined,
	{ name, meta, params, create, handler }: RegisteredEndpoint,
): IEndpoint & EndpointHandler {
	let initializing: Promise<EndpointHandler> | undefined;
	let initialized: EndpointHandler | undefined;

	const ensureInstance = async (): Promise<EndpointHandler> => {
		if (initialized) return initialized;
		initializing ??= (async () => {
			if (create) {
				const ctx = getCtx();
				if (ctx) return create(ctx) as EndpointHandler;
				if (typeof moduleRef.get === 'function') {
					try {
						const fallback = moduleRef.get('ep:' + name, { strict: false }) as EndpointHandler | undefined;
						if (fallback) return fallback;
					} catch (err) {
						if (!(err instanceof UnknownElementException)) throw err;
					}
				}
			}
			if (handler) {
				return await moduleRef.create(handler);
			}
			throw new Error(`Missing handler factory for API endpoint "${name}"`);
		})().catch(err => {
			initializing = undefined;
			throw err;
		});
		const instance = await initializing;
		initialized = instance;
		initializing = undefined;
		endpoint.exec = instance.exec;
		if (typeof instance.getEtag === 'function') {
			endpoint.getEtag = instance.getEtag.bind(instance);
		}
		return instance;
	};

	const endpoint: IEndpoint & EndpointHandler = {
		name,
		meta,
		params,
		async exec(...args) {
			const instance = await ensureInstance();
			return instance.exec(...args);
		},
		...(meta.cacheSec ? {
			async getEtag() {
				const instance = await ensureInstance();
				return typeof instance.getEtag === 'function' ? instance.getEtag() : null;
			},
		} : {}),
	};
	return endpoint;
}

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
		@Optional() private clientTelemetryService?: ClientTelemetryService,
		@Optional() private runtimeDiagnostics?: RuntimeDiagnosticsService,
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
		const routeOffset = fastify.prefix.length + 1;
		fastify.addHook('onRequest', (request, reply, next) => {
			request[apiStartedAt] = performance.now();
			reply.header('Cache-Control', 'private, max-age=0, must-revalidate');
			next();
		});
		fastify.addHook('onSend', (request, reply, payload, doneSend) => {
			const startedAt = request[apiStartedAt];
			if (startedAt !== undefined) {
				const elapsed = performance.now() - startedAt;
				const dur = Math.max(0, Math.round(elapsed * 10) / 10);
				reply.header('Server-Timing', `app;dur=${dur}`);
				reply.header('Timing-Allow-Origin', '*');
				if (this.runtimeDiagnostics && request.method !== 'OPTIONS') {
					const route = request[apiEndpoint] ?? request.routeOptions.url?.slice(routeOffset);
					if (route === 'telemetry/ingest') {
						if (reply.statusCode >= 400) this.runtimeDiagnostics.count(reply.statusCode === 413 ? 'ingest.too_large' : 'ingest.http_rejected');
					} else {
						const endpoint = route === '*' ? getEndpoint(request)?.name : route;
						this.runtimeDiagnostics.recordApi(endpoint ?? 'other', reply.statusCode, elapsed);
					}
				}
			}
			doneSend(null, payload);
		});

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
					this.runtimeDiagnostics?.count('ingest.invalid_json');
					reply.code(204).send();
					return reply;
				}
			}
			const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
			const referer = typeof request.headers.referer === 'string' ? request.headers.referer : undefined;
			try {
				const result = await this.clientTelemetryService?.ingest(body, { ip: request.ip, origin, referer });
				this.runtimeDiagnostics?.count(result == null ? 'ingest.unavailable' : result.accepted ? 'ingest.accepted' : `ingest.${result.reason}`);
			} catch {
				this.runtimeDiagnostics?.count('ingest.exception');
			}
			reply.code(204).send();
			return reply;
		});

		fastify.route({
			method: ['GET', 'POST'],
			url: '/clear-browser-cache',
			handler: (request, reply) => {
				if (request.method === 'GET' || request.method === 'POST') {
					reply.header('Clear-Site-Data', '"cache", "prefetchCache", "prerenderCache", "executionContexts"').code(204).send();
				} else {
					reply.code(405).send();
				}
			},
		});

		let resolvedCtx: BackendContext | undefined;
		const getCtx = (): BackendContext | undefined => {
			if (resolvedCtx) return resolvedCtx;
			if (typeof this.moduleRef.get !== 'function') return undefined;
			let ctxProvider: BackendContextProvider | undefined;
			try {
				ctxProvider = this.moduleRef.get(BackendContextProvider, { strict: false }) as BackendContextProvider | undefined;
			} catch (err) {
				if (!(err instanceof UnknownElementException)) throw err;
			}
			resolvedCtx = typeof ctxProvider?.ensureInitialized === 'function' ? ctxProvider.ensureInitialized() : undefined;
			return resolvedCtx;
		};

		const endpointsByName = new Map(endpointRegistry.map(endpoint => [
			endpoint.name, createLazyEndpoint(this.moduleRef, getCtx, endpoint),
		]));

		const getEndpoint = (request: FastifyRequest) => {
			if (/^[^?]*%2f/i.test(request.url)) return undefined;
			return endpointsByName.get((request.params as { '*': string })['*']);
		};

		fastify.route<{
			Body: Record<string, unknown>;
			Querystring: Record<string, unknown>;
		}>({
			method: ['GET', 'POST'],
			url: '/*',
			bodyLimit: 1024 * 1024,
			config: {
				getAccessLogRoute: request => {
					const endpoint = request[apiEndpoint] ?? getEndpoint(request)?.name;
					return endpoint && fastify.prefix + '/' + endpoint;
				},
			},
			handler: async (request, reply) => {
				const endpoint = getEndpoint(request);
				if (!endpoint) {
					return reply.code(404).send({
						error: {
							message: 'Unknown API endpoint.',
							code: 'UNKNOWN_API_ENDPOINT',
							id: '2ca3b769-540a-4f08-9dd5-b5a825b6d0f1',
							kind: 'client',
						},
					});
				}

				request[apiEndpoint] = endpoint.name;
				if (request.method === 'GET' && !endpoint.meta.allowGet) {
					return reply.code(405).send();
				}

				if (endpoint.meta.requireFile) {
					await this.apiCallService.handleMultipartRequest(endpoint, request, reply);
				} else {
					await this.apiCallService.handleRequest(endpoint, request, reply);
				}
				return reply;
			},
		});

		done();
	}
}
