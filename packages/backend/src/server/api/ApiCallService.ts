/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as stream from 'node:stream/promises';
import { Inject, Injectable, Optional } from '@nestjs/common';
import type { OnApplicationShutdown } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { getIpHash } from '@/misc/get-ip-hash.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import type { MiAccessToken } from '@/models/user-models.js';
import type Logger from '@/logger.js';
import type { MiMeta, UserIpsRepository } from '@/models/_.js';
import { createTemp } from '@/misc/create-temp.js';
import { bindThis } from '@/decorators.js';
import { RoleService } from '@/core/RoleService.js';
import { ClientUsageStatsService } from '@/core/ClientUsageStatsService.js';
import { RuntimeDiagnosticsService, type ApiFailureStage } from '@/core/telemetry/RuntimeDiagnosticsService.js';
import { TelemetryService } from '@/core/telemetry/TelemetryService.js';
import type { Config } from '@/config.js';
import { ApiError } from './error.js';
import { ApiIdempotencyService, computeIdempotencyDigest, parseIdempotencyKeyHeader } from './ApiIdempotencyService.js';
import { RateLimiterService } from './RateLimiterService.js';
import { ApiLoggerService } from './ApiLoggerService.js';
import { AuthenticateService, AuthenticationError } from './AuthenticateService.js';
import { encodePariWirePayload, PARI_WIRE_HEADER, PARI_WIRE_VERSION } from './pari-wire.js';
import type { Readable } from 'node:stream';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { MultipartFile } from '@fastify/multipart';
import type { IEndpointMeta, IEndpoint } from './endpoints.js';

const MAX_USER_IP_HISTORIES = 20_000;
const MAX_IPS_PER_USER = 32;

const accessDenied = { message: 'Access denied.', code: 'ACCESS_DENIED', id: '56f35758-7dd5-468b-8439-5d6fb8ec9b8e' };

const userIsDeleted = {
	message: 'User is deleted.',
	code: 'USER_IS_DELETED',
	id: 'e5b3b9f0-2b8f-4b9f-9c1f-8c5c1b2e1b1a',
	kind: 'permission',
} as const;

function isPariWireExcludedEndpoint(name: string): boolean {
	return name === 'emojis' || name.startsWith('i/registry/') || name.startsWith('pages/') || name.startsWith('flash/');
}

const MULTIPART_LIMIT_ERROR_CODES = new Set(['FST_PARTS_LIMIT', 'FST_FIELDS_LIMIT', 'FST_FILES_LIMIT']);

function getMultipartErrorStatusCode(err: unknown): 400 | 413 {
	const code = typeof err === 'object' && err != null && 'code' in err ? err.code : null;
	return typeof code === 'string' && MULTIPART_LIMIT_ERROR_CODES.has(code) ? 413 : 400;
}

async function writeMultipartFileToTemp(file: Readable, path: string): Promise<Error | null> {
	const dest = fs.createWriteStream(path);
	let failed = false;
	const reading = stream.finished(file, { writable: false }).then(() => null, (err: Error) => (failed ? null : (failed = true, err)));
	const writing = stream.finished(dest, { readable: false }).then(() => null, (err: Error) => (failed ? null : (failed = true, file.destroy(), err)));
	file.pipe(dest, { end: false });

	const readError = await reading;
	if (failed) { file.destroy(); dest.destroy(); } else { dest.end(); }
	const writeError = await writing;
	if (readError != null) return readError;
	if (writeError != null) throw writeError;
	return null;
}

@Injectable()
export class ApiCallService implements OnApplicationShutdown {
	private logger: Logger;
	private userIpHistories = new Map<MiUser['id'], Set<string>>();
	private userIpHistoriesClearIntervalId: NodeJS.Timeout;

	constructor(
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.config) private config: Config,
		@Inject(DI.userIpsRepository) private userIpsRepository: UserIpsRepository,
		private authenticateService: AuthenticateService,
		private rateLimiterService: RateLimiterService,
		private roleService: RoleService,
		private apiLoggerService: ApiLoggerService,
		private telemetryService: TelemetryService,
		@Optional() private apiIdempotencyService?: ApiIdempotencyService,
		@Optional() private clientUsageStatsService?: ClientUsageStatsService,
		@Optional() private runtimeDiagnostics?: RuntimeDiagnosticsService,
	) {
		this.logger = this.apiLoggerService.logger;
		this.userIpHistoriesClearIntervalId = setInterval(() => { this.userIpHistories.clear(); }, 1000 * 60 * 60).unref();
	}

	#sendApiError(reply: FastifyReply, err: ApiError): void {
		let statusCode = err.httpStatusCode;
		if (err.httpStatusCode === 401) {
			reply.header('WWW-Authenticate', 'Bearer realm="Misskey"');
		} else if (err.code === 'RATE_LIMIT_EXCEEDED') {
			const info: unknown = err.info;
			if (typeof info === 'object' && info && 'resetMs' in info && typeof info.resetMs === 'number') {
				reply.header('Retry-After', Math.max(Math.ceil((info.resetMs - Date.now()) / 1000), 0).toString(10));
			} else {
				this.logger.warn(`rate limit information has unexpected type ${typeof err.info?.reset}`);
			}
		} else if (err.code === 'IDEMPOTENCY_IN_PROGRESS') {
			reply.header('Retry-After', '1');
			statusCode ??= 409;
		} else if (err.kind === 'client') {
			reply.header('WWW-Authenticate', `Bearer realm="Misskey", error="invalid_request", error_description="${err.message}"`);
			statusCode ??= 400;
		} else if (err.kind === 'permission') {
			if (err.code === 'PERMISSION_DENIED') {
				reply.header('WWW-Authenticate', `Bearer realm="Misskey", error="insufficient_scope", error_description="${err.message}"`);
			}
			statusCode ??= 403;
		} else if (!statusCode) {
			statusCode = 500;
		}
		this.send(reply, statusCode, err);
	}

	#sendFailure(reply: FastifyReply, err: unknown, endpoint: string, stage: ApiFailureStage): void {
		if (err instanceof ApiError) {
			if (err.httpStatusCode != null ? err.httpStatusCode >= 500 : err.kind === 'server') this.runtimeDiagnostics?.recordApiFailure(endpoint, stage);
			this.#sendApiError(reply, err);
			return;
		}
		if (err instanceof AuthenticationError) {
			const message = 'Authentication failed. Please ensure your token is correct.';
			reply.header('WWW-Authenticate', `Bearer realm="Misskey", error="invalid_token", error_description="${message}"`);
			this.send(reply, 401, new ApiError({ message, code: 'AUTHENTICATION_FAILED', id: 'b0a7f5f8-dc2f-4171-b91f-de88ad238e14' }));
		} else {
			if (this.runtimeDiagnostics?.recordApiFailure(endpoint, stage)) {
				this.logger.write({
					level: 'error',
					eventName: 'api.stage.failed',
					message: `Internal error during ${stage} in ${endpoint}`,
					attributes: { 'api.endpoint': endpoint, 'api.stage': stage },
				});
			}
			this.send(reply, 500, new ApiError());
		}
	}

	#onExecError(ep: IEndpoint, data: any, err: Error, userId?: MiUser['id']): void {
		if (err instanceof ApiError || err instanceof AuthenticationError) throw err;
		const errId = randomUUID();
		this.logger.write({
			level: 'error',
			eventName: 'api.endpoint.failed',
			message: `Internal error occurred in ${ep.name}: ${err.message}`,
			attributes: { 'api.endpoint': ep.name, 'error.id': errId, 'api.params': data },
			error: err,
		});
		this.telemetryService.captureMessage(`Internal error occurred in ${ep.name}: ${err.message}`, {
			level: 'error',
			userId,
			extra: { ep: ep.name, e: { message: err.message, code: err.name, stack: err.stack, id: errId } },
		});
		throw new ApiError(null, { e: { message: err.message, code: err.name, id: errId } });
	}

	private assertAccountActive(user: MiLocalUser): void {
		if (user.isDeleted) {
			throw new ApiError(userIsDeleted);
		}
		if (user.isSuspended) {
			throw new ApiError({ message: 'Your account has been suspended.', code: 'YOUR_ACCOUNT_SUSPENDED', kind: 'permission', id: 'a8c724b3-6e9c-4b46-b1a8-bc3ed6258370' });
		}
	}

	private isIfNoneMatchHit(ifNoneMatch: string | string[] | undefined, etag: string): boolean {
		if (!ifNoneMatch) return false;
		const normalize = (tag: string) => tag.trim().replace(/^W\//, '');
		const target = normalize(etag);
		const raw = Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch;
		return raw.split(',').some(part => {
			const trimmed = part.trim();
			return trimmed === '*' || normalize(trimmed) === target;
		});
	}

	private resolveIdempotencyCandidate(
		ep: IEndpoint,
		user: MiLocalUser | null | undefined,
		request: FastifyRequest,
	): string | null {
		if (this.apiIdempotencyService == null || user == null || request.method !== 'POST' || ep.meta.requireFile) {
			return null;
		}
		return parseIdempotencyKeyHeader(request.headers['idempotency-key']);
	}

	@bindThis
	public handleRequest(
		endpoint: IEndpoint & { exec: any; getEtag?: () => Promise<string | null> | string | null },
		request: FastifyRequest<{ Body: Record<string, unknown> | undefined; Querystring: Record<string, unknown> }>,
		reply: FastifyReply,
	): Promise<void> {
		const data = request.method === 'GET' ? request.query : request.body;
		const token = request.headers.authorization?.startsWith('Bearer ')
			? request.headers.authorization.slice(7)
			: data?.['i'];
		if (token != null && typeof token !== 'string') {
			reply.code(400);
			return Promise.resolve();
		}

		return this.telemetryService.startSpan('API: ' + endpoint.name, () => this.authenticateService.authenticate(token).then(([user, app]) => {
			const allowPariWire = request.method === 'POST'
				&& request.headers['x-pari-wire'] === PARI_WIRE_VERSION
				&& !isPariWireExcludedEndpoint(endpoint.name);

			let stage: ApiFailureStage = 'access';
			const call = (async () => {
				const idempotencyCandidate = this.resolveIdempotencyCandidate(endpoint, user, request);
				await this.checkAccess(endpoint, user, app, request, idempotencyCandidate != null);
				if (request.method === 'GET' && endpoint.meta.cacheSec && !token && !user && endpoint.getEtag) {
					const etag = await endpoint.getEtag();
					if (etag) {
						reply.header('ETag', etag);
						reply.header('Cache-Control', `public, max-age=${endpoint.meta.cacheSec}`);
						if (this.isIfNoneMatchHit(request.headers['if-none-match'], etag)) {
							reply.code(304);
							reply.send();
							return;
						}
					}
				}
				stage = 'execution';
				const res = await this.call(endpoint, user, app, data, null, request, idempotencyCandidate);
				stage = 'response';
				if (request.method === 'GET' && endpoint.meta.cacheSec && !token && !user) {
					reply.header('Cache-Control', `public, max-age=${endpoint.meta.cacheSec}`);
				}
				this.send(reply, res, undefined, allowPariWire);
			})().catch((err: unknown) => {
				this.#sendFailure(reply, err, endpoint.name, stage);
			});

			if (user) {
				this.logIp(request, user);
				this.clientUsageStatsService?.recordRequest(user, app != null, request.headers['x-pari-client']);
			}
			return call;
		}).catch(err => {
			this.#sendFailure(reply, err, endpoint.name, 'authentication');
		}));
	}

	@bindThis
	public async handleMultipartRequest(
		endpoint: IEndpoint & { exec: any },
		request: FastifyRequest<{ Body: Record<string, unknown>; Querystring: Record<string, unknown> }>,
		reply: FastifyReply,
	): Promise<void> {
		const parts = request.parts();
		let multipartData: MultipartFile;
		let formToken: unknown;
		try {
			while (true) {
				const part = await parts.next();
				if (part.done) {
					reply.code(400).send();
					return;
				}
				if (part.value.type === 'file') {
					multipartData = part.value;
					break;
				}
				if (part.value.fieldname === 'i') {
					if (part.value.fieldnameTruncated || part.value.valueTruncated) {
						reply.code(413).send();
						return;
					}
					formToken = part.value.value;
				}
			}
		} catch (err) {
			reply.code(getMultipartErrorStatusCode(err)).send();
			return;
		}

		const bearerToken = request.headers.authorization?.startsWith('Bearer ')
			? request.headers.authorization.slice(7)
			: undefined;
		const token = bearerToken ?? formToken;
		if (token != null && typeof token !== 'string') {
			multipartData.file.resume();
			reply.code(400).send();
			return;
		}

		const handleFile = async (user: MiLocalUser | null, app: MiAccessToken | null) => {
			const [path, cleanup] = await createTemp();
			try {
				const multipartError = await writeMultipartFileToTemp(multipartData.file, path);
				if (multipartError != null) {
					this.logger.debug(`Failed to read the multipart request body: ${multipartError.message}`);
					reply.code(400);
					reply.send();
					return;
				}
				if (multipartData.file.truncated) {
					reply.code(413);
					reply.send();
					return;
				}

				try {
					for await (const part of parts) {
						if (part.type === 'file') {
							part.file.resume();
							reply.code(413).send();
							return;
						}
					}
				} catch (err) {
					reply.code(getMultipartErrorStatusCode(err)).send();
					return;
				}

				if (bearerToken == null && Array.isArray(multipartData.fields.i)) {
					reply.code(400).send();
					return;
				}

				const truncatedField = Object.values(multipartData.fields)
					.flatMap(v => v == null ? [] : Array.isArray(v) ? v : [v])
					.some(v => v.type === 'field' && (v.fieldnameTruncated || v.valueTruncated));
				if (truncatedField) {
					reply.code(413);
					reply.send();
					return;
				}

				const fields: Record<string, unknown> = {};
				for (const [k, v] of Object.entries(multipartData.fields)) {
					fields[k] = typeof v === 'object' && 'value' in v ? v.value : undefined;
				}

				stage = 'execution';
				const res = await this.call(endpoint, user, app, fields, { name: multipartData.filename, path }, request, null);
				stage = 'response';
				this.send(reply, res);
			} finally {
				cleanup();
			}
		};

		let stage: ApiFailureStage = 'authentication';
		const onAccessError = (err: unknown) => {
			multipartData.file.resume();
			this.#sendFailure(reply, err, endpoint.name, stage);
		};

		return await this.telemetryService.startSpan('API: ' + endpoint.name, () => this.authenticateService.authenticate(token).then(([user, app]) => {
			stage = 'access';
			const call = this.checkAccess(endpoint, user, app, request, false).then(() => {
				stage = 'upload';
				return handleFile(user, app);
			}).catch(onAccessError);

			if (user) {
				this.logIp(request, user);
				this.clientUsageStatsService?.recordRequest(user, app != null, request.headers['x-pari-client']);
			}

			return call;
		}, onAccessError));
	}

	@bindThis
	private send(reply: FastifyReply, x?: any, y?: ApiError, allowPariWire = false) {
		if (x == null) {
			reply.code(204);
			reply.send();
		} else if (typeof x === 'number' && y) {
			reply.code(x);
			reply.send({ error: { message: y.message, code: y.code, id: y.id, kind: y.kind, ...(y.info ? { info: y.info } : {}) } });
		} else if (typeof x === 'string') {
			reply.send(JSON.stringify(x));
		} else if (allowPariWire) {
			const wire = encodePariWirePayload(x);
			if (wire.encoded) {
				reply.header(PARI_WIRE_HEADER, PARI_WIRE_VERSION);
				reply.send(wire.body);
				return;
			}
			reply.send(x);
		} else {
			reply.send(x);
		}
	}

	@bindThis
	private logIp(request: FastifyRequest, user: MiLocalUser) {
		if (!this.meta.enableIpLogging) return;
		const ip = request.ip;
		let ips = this.userIpHistories.get(user.id);
		if (ips == null || !ips.has(ip)) {
			if (ips == null) {
				if (this.userIpHistories.size >= MAX_USER_IP_HISTORIES) {
					const oldest = this.userIpHistories.keys().next();
					if (!oldest.done) this.userIpHistories.delete(oldest.value);
				}
				ips = new Set();
				this.userIpHistories.set(user.id, ips);
			} else if (ips.size >= MAX_IPS_PER_USER) {
				const oldest = ips.values().next();
				if (!oldest.done) ips.delete(oldest.value);
			}
			ips.add(ip);
			try {
				this.userIpsRepository.createQueryBuilder().insert().values({ createdAt: new Date(), userId: user.id, ip }).orIgnore(true).execute();
			} catch {}
		}
	}

	private async enforceRateLimit(
		ep: IEndpoint,
		user: MiLocalUser | null | undefined,
		request: FastifyRequest,
	): Promise<void> {
		if (!ep.meta.limit) return;
		let limitActor: string | null = null;
		if (user) {
			limitActor = user.id;
		} else if (this.config.enableIpRateLimit) {
			if (process.env.NODE_ENV === 'production' && (request.ip === '::1' || request.ip === '127.0.0.1')) {
				this.logger.warn('Recieved API request from localhost IP address for rate limiting in production environment. This is likely due to an improper trustProxy setting in the config file.');
			}
			limitActor = getIpHash(request.ip);
		}
		const limit = { ...ep.meta.limit, key: ep.meta.limit.key ?? ep.name } as IEndpointMeta['limit'] & { key: string };
		const factor = user
			? (typeof this.roleService.getUserPolicy === 'function'
				? await this.roleService.getUserPolicy(user.id, 'rateLimitFactor')
				: (await this.roleService.getUserPolicies(user.id)).rateLimitFactor)
			: 1;
		if (limitActor != null && factor > 0) {
			const rateLimit = await this.rateLimiterService.limit(limit, limitActor, factor);
			if (rateLimit != null) {
				throw new ApiError({ message: 'Rate limit exceeded. Please try again later.', code: 'RATE_LIMIT_EXCEEDED', id: 'd5826d14-3982-4d2e-8011-b9e9f02499ef', httpStatusCode: 429 }, rateLimit.info);
			}
		}
	}

	@bindThis
	private async checkAccess(
		ep: IEndpoint,
		user: MiLocalUser | null | undefined,
		token: MiAccessToken | null | undefined,
		request: FastifyRequest,
		deferRateLimit = false,
	): Promise<void> {
		if (user?.isDeleted && ep.meta.allowWhenSuspended !== true) {
			throw new ApiError(userIsDeleted);
		}

		if (ep.meta.secure && !(user != null && token == null)) {
			throw new ApiError(accessDenied);
		}

		if (!deferRateLimit) {
			await this.enforceRateLimit(ep, user, request);
		}

		if (user != null && token != null && ep.meta.allowWhenSuspended !== true) {
			this.assertAccountActive(user);
		}

		if (ep.meta.requireCredential || ep.meta.requireModerator || ep.meta.requireAdmin) {
			if (user == null) {
				throw new ApiError({ message: 'Credential required.', code: 'CREDENTIAL_REQUIRED', id: '1384574d-a912-4b81-8601-c7b1c4085df1', httpStatusCode: 401 });
			}
			this.assertAccountActive(user);
		}

		if (ep.meta.prohibitMoved && user?.movedToUri) {
			throw new ApiError({ message: 'You have moved your account.', code: 'YOUR_ACCOUNT_MOVED', kind: 'permission', id: '56f20ec9-fd06-4fa5-841b-edd6d7d4fa31' });
		}

		if ((ep.meta.requireModerator || ep.meta.requireAdmin) && this.meta.rootUserId !== user!.id) {
			const myRoles = await this.roleService.getUserRoles(user!.id);
			if (ep.meta.requireModerator && !myRoles.some(r => r.isModerator || r.isAdministrator)) {
				throw new ApiError({ message: 'You are not assigned to a moderator role.', code: 'ROLE_PERMISSION_DENIED', kind: 'permission', id: 'd33d5333-db36-423d-a8f9-1a2b9549da41' });
			}
			if (ep.meta.requireAdmin && !myRoles.some(r => r.isAdministrator)) {
				throw new ApiError({ message: 'You are not assigned to an administrator role.', code: 'ROLE_PERMISSION_DENIED', kind: 'permission', id: 'c3d38592-54c0-429d-be96-5636b0431a61' });
			}
		}

		if (ep.meta.requiredRolePolicy != null && (user == null || this.meta.rootUserId !== user.id)) {
			const myRoles = user != null ? await this.roleService.getUserRoles(user.id) : [];
			const allowed = user != null
				? this.roleService.getUserPolicyFromRoles(myRoles, ep.meta.requiredRolePolicy)
				: await this.roleService.getUserPolicy(null, ep.meta.requiredRolePolicy);
			if (!allowed && !myRoles.some(r => r.isAdministrator)) {
				throw new ApiError({ message: 'You are not assigned to a required role.', code: 'ROLE_PERMISSION_DENIED', kind: 'permission', id: '7f86f06f-7e15-4057-8561-f4b6d4ac755a' });
			}
		}

		if (token && ((ep.meta.kind && !token.permission.some(p => p === ep.meta.kind))
			|| (!ep.meta.kind && (ep.meta.requireCredential || ep.meta.requireModerator || ep.meta.requireAdmin)))) {
			throw new ApiError({ message: 'Your app does not have the necessary permissions to use this endpoint.', code: 'PERMISSION_DENIED', kind: 'permission', id: '1370e5b7-d4eb-4566-bb1d-7748ee6a1838' });
		}
	}

	@bindThis
	private async call(
		ep: IEndpoint & { exec: any },
		user: MiLocalUser | null | undefined,
		token: MiAccessToken | null | undefined,
		data: any,
		file: { name: string; path: string } | null,
		request: FastifyRequest<{ Body: Record<string, unknown> | undefined; Querystring: Record<string, unknown> }>,
		idempotencyCandidate: string | null = null,
	) {
		if ((ep.meta.requireFile || request.method === 'GET') && ep.params.properties) {
			for (const k of Object.keys(ep.params.properties)) {
				const param = ep.params.properties[k];
				if (['boolean', 'number', 'integer'].includes(param.type ?? '') && typeof data[k] === 'string') {
					try { data[k] = JSON.parse(data[k]); } catch {
						throw new ApiError({ message: 'Invalid param.', code: 'INVALID_PARAM', id: '0b5f1631-7c1a-41a6-b399-cce335f34d85' }, { param: k, reason: `cannot cast to ${param.type}` });
					}
				}
			}
		}

		if (idempotencyCandidate != null && this.apiIdempotencyService && user) {
			const digest = computeIdempotencyDigest(ep.name, data);
			const existing = await this.apiIdempotencyService.findReplayOrWait(user.id, idempotencyCandidate, digest);
			if (existing.hit) {
				return existing.value;
			}
			const claim = await this.apiIdempotencyService.claimOrReplay(user.id, idempotencyCandidate, digest);
			if (claim.kind === 'replay') {
				return claim.value;
			}
			try {
				await this.enforceRateLimit(ep, user, request);
				const res = await ep.exec(data, user, token, file, request.ip, request.headers)
					.catch((err: Error) => this.#onExecError(ep, data, err, user.id));
				await this.apiIdempotencyService.complete(user.id, idempotencyCandidate, claim.flightRaw, digest, res);
				return res;
			} catch (err) {
				await this.apiIdempotencyService.release(user.id, idempotencyCandidate, claim.flightRaw);
				throw err;
			}
		}

		return await ep.exec(data, user, token, file, request.ip, request.headers)
			.catch((err: Error) => this.#onExecError(ep, data, err, user?.id));
	}

	@bindThis public dispose(): void { clearInterval(this.userIpHistoriesClearIntervalId); }
	@bindThis public onApplicationShutdown(_signal?: string): void { this.dispose(); }
}
