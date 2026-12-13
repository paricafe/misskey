/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import * as stream from 'node:stream';
import ipaddr from 'ipaddr.js';
import CacheableLookup from 'cacheable-lookup';
import fetch, { type BodyInit, type Response } from 'node-fetch';
import { HttpProxyAgent, HttpsProxyAgent } from 'hpagent';
import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { proxyForHpagent } from '@/misc/hpagent-proxy.js';
import { StatusError } from '@/misc/status-error.js';
import { bindThis } from '@/decorators.js';
import { validateContentTypeSetAsActivityPub } from '@/core/activitypub/misc/validator.js';
import { assertActivityMatchesUrl, FetchAllowSoftFailMask } from '@/core/activitypub/misc/check-against-url.js';
import type { IObject } from '@/core/activitypub/type.js';
import type { URL } from 'node:url';

export type HttpRequestSendOptions = {
	throwErrorWhenResponseNotOk: boolean;
	validators?: ((res: Response) => void)[];
};

export function discardResponseBody(res: Response): void {
	// node-fetch already listens for body errors. Destroying the body tears down its pipeline.
	if (res.body instanceof stream.Readable) res.body.destroy();
}

function attachSsrfGuard<T extends http.Agent>(agent: T, config: Config): T {
	const superCreate = agent.createConnection.bind(agent) as (opts: http.ClientRequestArgs, cb?: (err: Error | null, s: stream.Duplex) => void) => stream.Duplex;
	agent.createConnection = (options: http.ClientRequestArgs, callback?: (err: Error | null, stream: stream.Duplex) => void): stream.Duplex => {
		const socket = superCreate(options, callback);
		if (socket == null) throw new Error('Failed to create socket');
		socket.on('connect', () => {
			if (!(socket instanceof net.Socket) || process.env.NODE_ENV !== 'production') return;
			const address = socket.remoteAddress;
			if (!address || !ipaddr.isValid(address)) return;
			const parsed = ipaddr.parse(address);
			const allowed = (config.allowedPrivateNetworks ?? []).some(n => {
				const cidr = ipaddr.parseCIDR(n);
				return cidr[0].kind() === parsed.kind() && parsed.match(cidr);
			});
			if (!allowed && parsed.range() !== 'unicast') socket.destroy(new Error(`Blocked address: ${address}`));
		});
		return socket;
	};
	return agent;
}

@Injectable()
export class HttpRequestService {
	private readonly httpNative: http.Agent;
	private readonly httpsNative: https.Agent;
	private readonly http: http.Agent;
	private readonly https: https.Agent;
	public readonly httpAgent: http.Agent;
	public readonly httpsAgent: https.Agent;

	constructor(@Inject(DI.config) private config: Config) {
		const cache = new CacheableLookup({ maxTtl: 3600, errorTtl: 30, lookup: false });
		const agentOption = { keepAlive: true, keepAliveMsecs: 30 * 1000, lookup: cache.lookup as unknown as net.LookupFunction, localAddress: config.outgoingAddress };

		this.httpNative = new http.Agent(agentOption);
		this.httpsNative = new https.Agent(agentOption);
		this.http = attachSsrfGuard(new http.Agent(agentOption), config);
		this.https = attachSsrfGuard(new https.Agent(agentOption), config);

		const maxSockets = Math.max(256, config.deliverJobConcurrency ?? 128);
		const proxy = config.proxy ? proxyForHpagent(config.proxy) as string : undefined;
		const proxyOpts = proxy ? { keepAlive: true, keepAliveMsecs: 30 * 1000, maxSockets, maxFreeSockets: 256, scheduling: 'lifo' as const, proxy, localAddress: config.outgoingAddress } : null;

		this.httpAgent = proxyOpts ? new HttpProxyAgent(proxyOpts) : this.http;
		this.httpsAgent = proxyOpts ? new HttpsProxyAgent(proxyOpts) : this.https;
	}

	@bindThis
	public getAgentByUrl(url: URL, bypassProxy = false, isLocalAddressAllowed = false): http.Agent | https.Agent {
		const isHttp = url.protocol === 'http:';
		if (bypassProxy || (this.config.proxyBypassHosts ?? []).includes(url.hostname)) {
			return isLocalAddressAllowed ? (isHttp ? this.httpNative : this.httpsNative) : (isHttp ? this.http : this.https);
		}
		if (isLocalAddressAllowed && !this.config.proxy) return isHttp ? this.httpNative : this.httpsNative;
		return isHttp ? this.httpAgent : this.httpsAgent;
	}

	@bindThis
	public getAgentForHttp(url: URL, isLocalAddressAllowed = false): http.Agent {
		return (this.config.proxyBypassHosts ?? []).includes(url.hostname) ? (isLocalAddressAllowed ? this.httpNative : this.http) : this.httpAgent;
	}

	@bindThis
	public getAgentForHttps(url: URL, isLocalAddressAllowed = false): https.Agent {
		return (this.config.proxyBypassHosts ?? []).includes(url.hostname) ? (isLocalAddressAllowed ? this.httpsNative : this.https) : this.httpsAgent;
	}

	@bindThis
	public async getActivityJson(url: string, isLocalAddressAllowed = false, allowSoftfail: FetchAllowSoftFailMask = FetchAllowSoftFailMask.Strict): Promise<IObject> {
		const res = await this.send(url, {
			method: 'GET',
			headers: { Accept: 'application/activity+json, application/ld+json; profile="https://www.w3.org/ns/activitystreams"' },
			timeout: 5000,
			size: 1024 * 256,
			isLocalAddressAllowed,
		}, { throwErrorWhenResponseNotOk: true, validators: [validateContentTypeSetAsActivityPub] });
		const activity = await res.json() as IObject;
		assertActivityMatchesUrl(url, activity, res.url, allowSoftfail);
		return activity;
	}

	@bindThis
	public async getJson<T = unknown>(url: string, accept = 'application/json, */*', headers?: Record<string, string>, isLocalAddressAllowed = false): Promise<T> {
		const res = await this.send(url, { method: 'GET', headers: { Accept: accept, ...(headers ?? {}) }, timeout: 5000, size: 1024 * 256, isLocalAddressAllowed });
		return await res.json() as T;
	}

	@bindThis
	public async getHtml(url: string, accept = 'text/html, */*', headers?: Record<string, string>, isLocalAddressAllowed = false): Promise<string> {
		const res = await this.send(url, { method: 'GET', headers: { Accept: accept, ...(headers ?? {}) }, timeout: 5000, isLocalAddressAllowed });
		return await res.text();
	}

	@bindThis
	public async send(
		url: string,
		args: { method?: string; body?: BodyInit; headers?: Record<string, string>; timeout?: number; size?: number; isLocalAddressAllowed?: boolean } = {},
		extra: HttpRequestSendOptions = { throwErrorWhenResponseNotOk: true, validators: [] },
	): Promise<Response> {
		const timeout = args.timeout ?? 5000;

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeout);
		let res: Response | undefined;
		try {
			const isLocalAddressAllowed = args.isLocalAddressAllowed ?? false;

			res = await fetch(url, {
				method: args.method ?? 'GET',
				headers: {
					'User-Agent': this.config.userAgent,
					...(args.headers ?? {}),
				},
				body: args.body,
				size: args.size ?? 10 * 1024 * 1024,
				agent: (url) => this.getAgentByUrl(url, false, isLocalAddressAllowed),
				signal: controller.signal,
			});

			if (!res.ok && extra.throwErrorWhenResponseNotOk) {
				throw new StatusError(`${res.status} ${res.statusText}`, res.status, res.statusText);
			}

			if (res.ok) {
				for (const validator of (extra.validators ?? [])) {
					validator(res);
				}
			}

			// Keep the deadline active while the caller reads the body.
			const body = res.body;
			if (body instanceof stream.Readable && !body.closed) {
				body.once('close', () => clearTimeout(timer));
			} else {
				clearTimeout(timer);
			}

			return res;
		} catch (error) {
			clearTimeout(timer);
			if (res) discardResponseBody(res);
			throw error;
		}
	}
}
