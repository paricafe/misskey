/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import dns from 'node:dns/promises';
import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import httpLinkHeader from 'http-link-header';
import ipaddr from 'ipaddr.js';
import fastifyCors from '@fastify/cors';
import { verifyChallenge } from 'pkce-challenge';
import { findAll, findOne, textContent } from 'domutils';
import { permissions as kinds } from 'misskey-js';
import { SUPPORTED_SCOPES } from '@pari/mastodon-compat';
import {
	AccessDeniedError, InvalidGrantError, InvalidRequestError, InvalidScopeError,
	OAuthProviderError, UnsupportedGrantTypeError, UnsupportedResponseTypeError,
} from './errors.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import type { AccessTokensRepository, MiAccessToken, UsersRepository } from '@/models/_.js';
import { IdService } from '@/core/IdService.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import type { MiLocalUser } from '@/models/User.js';
import { MemoryKVCache } from '@/misc/cache.js';
import { LoggerService } from '@/core/LoggerService.js';
import Logger from '@/logger.js';
import { StatusError } from '@/misc/status-error.js';
import { hasClass, parseUntrustedHtml, UNTRUSTED_HTML_MAX_LENGTH } from '@/misc/parse-untrusted-html.js';
import { truncate } from '@/misc/truncate.js';
import { getIpHash } from '@/misc/get-ip-hash.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import { HtmlTemplateService } from '@/server/web/HtmlTemplateService.js';
import { OAuthPage } from '@/server/web/views/oauth.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Document } from 'domhandler';

const CLIENT_NAME_MAX_LENGTH = 256;
const CLIENT_LOGO_URL_MAX_LENGTH = 2048;
const AUTHORIZATION_TRANSACTION_CACHE_LIMIT = 10000;

interface ClientInformation { id: string; redirectUris: string[]; name: string; logo: string | null }
type AuthorizationClient = Omit<ClientInformation, 'redirectUris'>;
type OAuthRequestParameters = Record<string, string | string[] | undefined>;
interface AuthorizationRequest { clientId: string; redirectUri: string; state?: string; scopes: string[]; codeChallenge: string; codeChallengeMethod: string }
interface AuthorizationRequestSeed { clientInfo: ClientInformation; clientId: string; redirectUri: string; state?: string; requestedScope: string[]; codeChallenge?: string; codeChallengeMethod?: string }
interface AuthorizationTransaction { client: AuthorizationClient; request: AuthorizationRequest }
interface AuthorizationCodeGrant { clientId: string; userId: string; redirectUri: string; codeChallenge: string; scopes: string[]; grantedToken?: string; revoked?: boolean; used?: boolean }

function validateClientId(raw: string): URL {
	let url: URL;
	try { url = new URL(raw); } catch { throw new InvalidRequestError('client_id must be a valid URL'); }
	const allowedProtocols = process.env.NODE_ENV === 'test' ? ['http:', 'https:'] : ['https:'];
	if (!allowedProtocols.includes(url.protocol)) throw new InvalidRequestError('client_id must be a valid HTTPS URL');
	const segments = url.pathname.split('/');
	if (segments.includes('.') || segments.includes('..')) throw new InvalidRequestError('client_id must not contain dot path segments');
	if (url.hash) throw new InvalidRequestError('client_id must not contain a fragment component');
	if (url.username || url.password) throw new InvalidRequestError('client_id must not contain a username or a password');
	if (!url.hostname.match(/\.\w+$/) && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
		throw new InvalidRequestError('client_id must have a domain name as a host name');
	}
	return url;
}

function parseMicroformats(doc: Document, baseUrl: string, id: string): { name: string | null; logo: string | null } {
	let name: string | null = null;
	let logo: string | null = null;

	const hApp = findOne(el => hasClass(el, 'h-app'), doc);
	if (hApp == null) return { name, logo };

	const nameEl = findOne(el => hasClass(el, 'p-name'), hApp.children);
	if (nameEl != null) {
		const href = nameEl.attribs.href || nameEl.attribs.src;
		if (href != null && new URL(href, baseUrl).toString() === new URL(id).toString()) {
			name = textContent(nameEl).trim();
		}
	}

	const logoEl = findOne(el => hasClass(el, 'u-logo'), hApp.children);
	if (logoEl != null) {
		const href = logoEl.attribs.href || logoEl.attribs.src;
		if (href != null) {
			logo = new URL(href, baseUrl).toString();
		}
	}

	return { name, logo };
}

async function discoverClientInformation(logger: Logger, httpRequestService: HttpRequestService, id: string): Promise<ClientInformation> {
	try {
		const res = await httpRequestService.send(id, { size: UNTRUSTED_HTML_MAX_LENGTH });
		const redirectUris: string[] = [];
		let name = id;
		let logo: string | null = null;

		const linkHeader = res.headers.get('link');
		if (linkHeader) redirectUris.push(...httpLinkHeader.parse(linkHeader).get('rel', 'redirect_uri').map(link => link.uri));

		const mediaType = res.headers.get('content-type')?.split(';')[0].trim() ?? null;
		if (mediaType === 'application/json') {
			const json = await res.json() as { client_id: string; client_name?: string; client_uri: string; logo_uri?: string; redirect_uris?: string[] };
			if (json.client_id !== id) throw new InvalidRequestError('client_id in the document does not match the client_id URL');
			if (!json.client_uri || !id.startsWith(json.client_uri)) throw new InvalidRequestError('client_uri is not a prefix of client_id');
			if (typeof json.client_name === 'string') name = json.client_name;
			if (typeof json.logo_uri === 'string') logo = new URL(json.logo_uri, res.url).toString();
			if (Array.isArray(json.redirect_uris)) redirectUris.push(...json.redirect_uris.filter((u): u is string => typeof u === 'string'));
		} else {
			const text = await res.text();
			const doc = parseUntrustedHtml(text);
			redirectUris.push(...findAll(el => el.name === 'link' && el.attribs.rel === 'redirect_uri' && el.attribs.href != null, doc).map(el => el.attribs.href));
			if (text) {
				const mf = parseMicroformats(doc, res.url, id);
				if (typeof mf.name === 'string') name = mf.name;
				if (typeof mf.logo === 'string') logo = mf.logo;
			}
		}

		return {
			id,
			redirectUris: redirectUris.map(uri => new URL(uri, res.url).toString()),
			name: truncate(typeof name === 'string' ? name : id, CLIENT_NAME_MAX_LENGTH),
			logo: logo != null && logo.length <= CLIENT_LOGO_URL_MAX_LENGTH ? logo : null,
		};
	} catch (err) {
		logger.error('Error while fetching client information', { err });
		if (err instanceof StatusError) throw new InvalidRequestError('Failed to fetch client information');
		if (err instanceof OAuthProviderError) throw err;
		const wrapped = new InvalidRequestError('Failed to parse client information');
		wrapped.status = wrapped.statusCode = 500;
		wrapped.error = 'server_error';
		throw wrapped;
	}
}

const firstValue = (v: unknown) => {
	const first = Array.isArray(v) ? v[0] : v;
	return typeof first === 'string' ? first : undefined;
};

const normalizeScope = (scope: string | string[] | undefined) =>
	(Array.isArray(scope) ? scope : scope != null ? [scope] : []).flatMap(v => v.split(/\s+/)).filter(Boolean);

function parseUrlEncodedParameters(rawBody: string): OAuthRequestParameters {
	const parsed: OAuthRequestParameters = {};
	for (const [k, v] of new URLSearchParams(rawBody).entries()) {
		const cur = parsed[k];
		parsed[k] = cur == null ? v : Array.isArray(cur) ? [...cur, v] : [cur, v];
	}
	return parsed;
}

function toRequestParameters(body: unknown): OAuthRequestParameters {
	if (typeof body === 'string') return parseUrlEncodedParameters(body);
	if (body instanceof URLSearchParams) return parseUrlEncodedParameters(body.toString());
	if (body == null || typeof body !== 'object' || Array.isArray(body)) return {};
	return Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string' || (Array.isArray(v) && v.every(i => typeof i === 'string'))));
}

const applyNoStore = (reply: FastifyReply) => {
	reply.header('Cache-Control', 'no-store');
	reply.header('Pragma', 'no-cache');
};

const withHttpStatus = <T extends OAuthProviderError>(error: T, status: number): T => {
	error.status = error.statusCode = status;
	return error;
};

function createTooManyRequestsError(): OAuthProviderError {
	const error = new OAuthProviderError('temporarily_unavailable', 'Too many requests. Try again later.');
	error.allow_redirect = false;
	error.status = 429;
	error.statusCode = 429;
	return error;
}

function normalizeOAuthProviderError(error: unknown): OAuthProviderError {
	if (error instanceof OAuthProviderError) return error;
	const wrapped = new InvalidRequestError('request is invalid');
	if (error instanceof Error) wrapped.error_description = error.message;
	return wrapped;
}

function sendOAuthProviderError(reply: FastifyReply, error: OAuthProviderError): void {
	applyNoStore(reply);
	reply.code(error.statusCode ?? error.status ?? 400);
	reply.send({ error: error.error, ...(error.expose && error.error_description ? { error_description: error.error_description } : {}) });
}

function redirectWithQuery(reply: FastifyReply, redirectUriString: string, payload: Record<string, string>): void {
	applyNoStore(reply);
	const redirectUri = new URL(redirectUriString);
	for (const [key, value] of Object.entries(payload)) redirectUri.searchParams.set(key, value);
	reply.code(302).redirect(redirectUri.toString());
}

function registerFormBodyParser(fastify: FastifyInstance): void {
	if (fastify.hasContentTypeParser('application/x-www-form-urlencoded')) return;
	fastify.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
		try {
			done(null, parseUrlEncodedParameters(typeof body === 'string' ? body : body.toString('utf8')));
		} catch (error) {
			done(error as Error, undefined);
		}
	});
}

@Injectable()
export class OAuth2ProviderService implements OnApplicationShutdown {
	#authorizationTransactionCache = new MemoryKVCache<AuthorizationTransaction>(1000 * 60 * 5, AUTHORIZATION_TRANSACTION_CACHE_LIMIT);
	#grantCodeCache = new MemoryKVCache<AuthorizationCodeGrant>(1000 * 60 * 5);
	#logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.accessTokensRepository) private accessTokensRepository: AccessTokensRepository,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		private idService: IdService,
		private httpRequestService: HttpRequestService,
		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
		private htmlTemplateService: HtmlTemplateService,
		private rateLimiterService: RateLimiterService,
		loggerService: LoggerService,
	) {
		this.#logger = loggerService.getLogger('oauth');
	}

	async #resolveAuthorizationRequest(params: OAuthRequestParameters): Promise<AuthorizationRequestSeed> {
		const clientId = firstValue(params.client_id);
		const redirectUriValue = firstValue(params.redirect_uri);
		const requestedScope = normalizeScope(params.scope);
		this.#logger.info(`Validating authorization parameters, with client_id: ${clientId}, redirect_uri: ${redirectUriValue}, scope: ${requestedScope.join(' ')}`);

		if (firstValue(params.response_type) !== 'code') throw withHttpStatus(new UnsupportedResponseTypeError(), 501);
		if (!clientId) throw new InvalidRequestError('client_id must be provided');
		const clientUrl = validateClientId(clientId);

		if (process.env.NODE_ENV !== 'test' || process.env.MISSKEY_TEST_CHECK_IP_RANGE === '1') {
			const lookup = await dns.lookup(clientUrl.hostname);
			if (ipaddr.parse(lookup.address).range() !== 'unicast') throw new InvalidRequestError('client_id resolves to disallowed IP range.');
		}

		const clientInfo = await discoverClientInformation(this.#logger, this.httpRequestService, clientUrl.href);
		if (!redirectUriValue || !clientInfo.redirectUris.includes(redirectUriValue)) throw new InvalidRequestError('Invalid redirect_uri');

		return {
			clientInfo,
			clientId: clientInfo.id,
			redirectUri: redirectUriValue,
			state: firstValue(params.state),
			requestedScope,
			codeChallenge: firstValue(params.code_challenge),
			codeChallengeMethod: firstValue(params.code_challenge_method),
		};
	}

	#finalizeAuthorizationRequest(seed: AuthorizationRequestSeed): AuthorizationRequest {
		const scopes = [...new Set(seed.requestedScope)].filter(scope => (<readonly string[]>kinds).includes(scope));
		if (!seed.requestedScope.length || !scopes.length) {
			throw new InvalidScopeError('`scope` parameter has no known scope', seed.requestedScope.join(' '));
		}
		if (typeof seed.codeChallenge !== 'string') throw new InvalidRequestError('`code_challenge` parameter is required');
		if (seed.codeChallengeMethod !== 'S256') throw new InvalidRequestError('`code_challenge_method` parameter must be set as S256');
		return { clientId: seed.clientId, redirectUri: seed.redirectUri, state: seed.state, scopes, codeChallenge: seed.codeChallenge, codeChallengeMethod: seed.codeChallengeMethod };
	}

	async #findUserByLoginToken(loginToken: string): Promise<MiLocalUser> {
		const user = await this.cacheService.localUserByNativeTokenCache.fetch(
			loginToken, () => this.usersRepository.findOneBy({ token: loginToken }) as Promise<MiLocalUser | null>,
		);
		if (!user || user.isDeleted) throw new InvalidRequestError('No such user');
		if (user.isSuspended || user.approved === false) throw withHttpStatus(new AccessDeniedError('User is suspended'), 403);
		return user;
	}

	async #isUserAvailable(userId: MiLocalUser['id']): Promise<boolean> {
		const user = await this.cacheService.localUserByIdCache.fetch(userId,
			() => this.usersRepository.findOneBy({ id: userId }) as Promise<MiLocalUser>);
		return user != null && !user.isDeleted && !user.isSuspended && user.approved !== false;
	}

	async #revokeGrantCode(granted: AuthorizationCodeGrant, code: string): Promise<void> {
		this.#logger.info(`Detected multiple code use from ${granted.clientId} for user ${granted.userId}. Revoking the code.`);
		this.#grantCodeCache.delete(code);
		granted.revoked = true;
		if (granted.grantedToken) await this.#revokeToken(granted.grantedToken);
	}

	async #revokeToken(token: string): Promise<void> {
		const deleted = await this.accessTokensRepository.createQueryBuilder().delete().where({ token }).returning(['id', 'userId']).execute();
		for (const row of deleted.raw as Pick<MiAccessToken, 'id' | 'userId'>[]) {
			await this.globalEventService.publishInternalEvent('accessTokenRevoked', { id: row.id, userId: row.userId });
		}
	}

	public generateRFC8414() {
		const mastodonEnabled = this.config.enableMastodonApi === true;
		return {
			issuer: this.config.url,
			authorization_endpoint: new URL('/oauth/authorize', this.config.url),
			token_endpoint: new URL('/oauth/token', this.config.url),
			...(mastodonEnabled ? {
				app_registration_endpoint: new URL('/api/v1/apps', this.config.url),
				revocation_endpoint: new URL('/oauth/revoke', this.config.url),
			} : {}),
			scopes_supported: mastodonEnabled ? [...new Set([...kinds, ...SUPPORTED_SCOPES])] : kinds,
			response_types_supported: ['code'],
			grant_types_supported: mastodonEnabled ? ['authorization_code', 'client_credentials'] : ['authorization_code'],
			service_documentation: 'https://misskey-hub.net',
			code_challenge_methods_supported: ['S256'],
			authorization_response_iss_parameter_supported: true,
		};
	}

	@bindThis
	public async createServer(fastify: FastifyInstance): Promise<void> {
		registerFormBodyParser(fastify);
		fastify.addHook('onRequest', (_req, reply, done) => {
			reply.header('X-Frame-Options', 'DENY');
			reply.header('Content-Security-Policy', "frame-ancestors 'none'");
			done();
		});

		fastify.get('/authorize', async (request, reply) => {
			let validatedRedirectUri: string | undefined;
			let state: string | undefined;
			try {
				if (this.config.enableIpRateLimit) {
					const rateLimit = await this.rateLimiterService.limit({ key: 'oauth-authorize', duration: 1000 * 60 * 10, max: 30 }, getIpHash(request.ip));
					if (rateLimit != null) {
						throw createTooManyRequestsError();
					}
				}

				const seed = await this.#resolveAuthorizationRequest(request.query as OAuthRequestParameters);
				validatedRedirectUri = seed.redirectUri;
				state = seed.state;
				const authorizationRequest = this.#finalizeAuthorizationRequest(seed);
				const transactionId = secureRndstr(128);
				this.#authorizationTransactionCache.set(transactionId, {
					client: {
						id: seed.clientInfo.id,
						name: seed.clientInfo.name,
						logo: seed.clientInfo.logo,
					},
					request: authorizationRequest,
				});
				this.#logger.info(`Rendering authorization page for "${seed.clientInfo.name}"`);

				applyNoStore(reply);
				return await HtmlTemplateService.replyHtml(reply, OAuthPage({
					...await this.htmlTemplateService.getCommonData(),
					transactionId,
					clientName: seed.clientInfo.name,
					clientLogo: seed.clientInfo.logo ?? undefined,
					scope: authorizationRequest.scopes,
				}));
			} catch (error) {
				const err = normalizeOAuthProviderError(error);
				if (validatedRedirectUri && err.allow_redirect && err.error !== 'unsupported_response_type') {
					redirectWithQuery(reply, validatedRedirectUri, { error: err.error, ...(state ? { state } : {}), iss: this.config.url });
					return;
				}
				sendOAuthProviderError(reply, err);
			}
		});

		fastify.post('/decision', async (request, reply) => {
			try {
				const body = toRequestParameters(request.body);
				const transactionId = firstValue(body.transaction_id);
				if (!transactionId) throw new InvalidRequestError('Missing transaction ID');
				const transaction = this.#authorizationTransactionCache.get(transactionId);
				if (!transaction) throw withHttpStatus(new AccessDeniedError('Invalid or expired transaction ID'), 403);
				this.#authorizationTransactionCache.delete(transactionId);

				const cancel = !!firstValue(body.cancel);
				this.#logger.info(`Received the decision. Cancel: ${cancel}`);
				if (cancel) {
					redirectWithQuery(reply, transaction.request.redirectUri, { error: 'access_denied', ...(transaction.request.state ? { state: transaction.request.state } : {}), iss: this.config.url });
					return;
				}

				const loginToken = firstValue(body.login_token);
				if (!loginToken) throw new InvalidRequestError('No user');
				this.#logger.info(`Checking the user before sending authorization code to ${transaction.client.id}`);
				const user = await this.#findUserByLoginToken(loginToken);

				this.#logger.info(`Sending authorization code on behalf of user ${user.id} to ${transaction.client.id} through ${transaction.request.redirectUri}, with scope: [${transaction.request.scopes}]`);
				const code = secureRndstr(128);
				this.#grantCodeCache.set(code, {
					clientId: transaction.client.id, userId: user.id, redirectUri: transaction.request.redirectUri,
					codeChallenge: transaction.request.codeChallenge, scopes: transaction.request.scopes,
				});
				redirectWithQuery(reply, transaction.request.redirectUri, { code, ...(transaction.request.state ? { state: transaction.request.state } : {}), iss: this.config.url });
			} catch (error) {
				sendOAuthProviderError(reply, normalizeOAuthProviderError(error));
			}
		});

		fastify.all('/*', async (_request, reply) => {
			reply.code(404);
			reply.send({ error: { message: 'Unknown OAuth endpoint.', code: 'UNKNOWN_OAUTH_ENDPOINT', id: 'aa49e620-26cb-4e28-aad6-8cbcb58db147', kind: 'client' } });
		});
	}

	@bindThis
	public async createTokenServer(fastify: FastifyInstance): Promise<void> {
		registerFormBodyParser(fastify);
		fastify.register(fastifyCors);

		fastify.post('', async (request, reply) => {
			applyNoStore(reply);
			try {
				const body = toRequestParameters(request.body);
				const grantType = firstValue(body.grant_type);
				if (!grantType) throw new InvalidRequestError('grant_type is required');
				if (grantType !== 'authorization_code') throw new UnsupportedGrantTypeError();

				const [code, clientId, redirectUriValue, codeVerifier] = [firstValue(body.code), firstValue(body.client_id), firstValue(body.redirect_uri), firstValue(body.code_verifier)];
				this.#logger.info('Checking the received authorization code for the exchange');
				const granted = code ? this.#grantCodeCache.get(code) : undefined;
				if (!code || !granted) throw new InvalidGrantError('grant request is invalid');

				if (granted.used) {
					await this.#revokeGrantCode(granted, code);
					throw new InvalidGrantError('grant request is invalid');
				}
				granted.used = true;

				if (clientId !== granted.clientId || redirectUriValue !== granted.redirectUri || !codeVerifier || !(await verifyChallenge(codeVerifier, granted.codeChallenge))) {
					throw new InvalidGrantError('grant request is invalid');
				}

				if (!(await this.#isUserAvailable(granted.userId))) {
					throw new InvalidGrantError('grant request is invalid');
				}

				const accessToken = secureRndstr(128);
				const now = new Date();
				await this.accessTokensRepository.insert({
					id: this.idService.gen(now.getTime()), lastUsedAt: now, userId: granted.userId,
					token: accessToken, hash: accessToken, name: granted.clientId, permission: granted.scopes,
				});

				if (granted.revoked) {
					this.#logger.info('Canceling the token as the authorization code was revoked in parallel during the process.');
					await this.#revokeToken(accessToken);
					throw new InvalidGrantError('grant request is invalid');
				}

				granted.grantedToken = accessToken;
				this.#logger.info(`Generated access token for ${granted.clientId} for user ${granted.userId}, with scope: [${granted.scopes}]`);
				reply.send({ access_token: accessToken, token_type: 'Bearer', scope: granted.scopes.join(' ') });
			} catch (error) {
				sendOAuthProviderError(reply, normalizeOAuthProviderError(error));
			}
		});
	}

	@bindThis public dispose(): void { this.#authorizationTransactionCache.dispose(); this.#grantCodeCache.dispose(); }
	@bindThis public onApplicationShutdown(_signal?: string): void { this.dispose(); }
}
