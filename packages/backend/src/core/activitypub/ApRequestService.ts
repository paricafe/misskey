/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { URL } from 'node:url';
import { promisify } from 'node:util';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { RsaKeyPair } from 'slacc';
import { isTag } from 'domhandler';
import { findOne } from 'domutils';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { MiUser } from '@/models/User.js';
import type { ChannelsRepository } from '@/models/_.js';
import type { ThinUser } from '@/queue/types.js';
import { UserKeypairService } from '@/core/UserKeypairService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { discardResponseBody, HttpRequestService } from '@/core/HttpRequestService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { bindThis } from '@/decorators.js';
import type Logger from '@/logger.js';
import { validateContentTypeSetAsActivityPub } from '@/core/activitypub/misc/validator.js';
import { assertActivityMatchesUrl, FetchAllowSoftFailMask } from '@/core/activitypub/misc/check-against-url.js';
import { parseUntrustedHtmlStream } from '@/misc/parse-untrusted-html.js';
import type { IObject } from './type.js';

type Request = { url: string; method: string; headers: Record<string, string> };
type Signed = { request: Request; signingString: string; signature: string; signatureHeader: string };
type PrivateKey = { privateKeyPem: string; keyId: string };

export class ApRequestCreator {
	static createSignedPost(args: { key: PrivateKey; url: string; body: string; digest?: string; additionalHeaders: Record<string, string> }): Promise<Signed> {
		const u = new URL(args.url);
		return this.#signToRequest({
			url: u.href,
			method: 'POST',
			headers: this.#objectAssignWithLcKey({
				Date: new Date().toUTCString(),
				Host: u.host,
				'Content-Type': 'application/activity+json',
				Digest: args.digest ?? this.createDigest(args.body),
			}, args.additionalHeaders),
		}, args.key, ['(request-target)', 'date', 'host', 'digest']);
	}

	static createDigest(body: string) {
		return `SHA-256=${crypto.createHash('sha256').update(body).digest('base64')}`;
	}

	static createSignedGet(args: { key: PrivateKey; url: string; additionalHeaders: Record<string, string> }): Promise<Signed> {
		const u = new URL(args.url);
		return this.#signToRequest({
			url: u.href,
			method: 'GET',
			headers: this.#objectAssignWithLcKey({
				Accept: 'application/activity+json, application/ld+json; profile="https://www.w3.org/ns/activitystreams"',
				Date: new Date().toUTCString(),
				Host: u.host,
			}, args.additionalHeaders),
		}, args.key, ['(request-target)', 'date', 'host']);
	}

	static async #signToRequest(request: Request, key: PrivateKey, includeHeaders: string[]): Promise<Signed> {
		const signingString = this.#genSigningString(request, includeHeaders);
		const sign = promisify(RsaKeyPair.prototype.sign).bind(RsaKeyPair.fromPem(key.privateKeyPem));
		const signature = (await sign(Buffer.from(signingString))).toString('base64');
		const signatureHeader = `keyId="${key.keyId}",algorithm="rsa-sha256",headers="${includeHeaders.join(' ')}",signature="${signature}"`;
		request.headers = this.#objectAssignWithLcKey(request.headers, { Signature: signatureHeader });
		delete request.headers['host'];
		return { request, signingString, signature, signatureHeader };
	}

	static #genSigningString(request: Request, includeHeaders: string[]): string {
		request.headers = this.#lcObjectKey(request.headers);
		const url = new URL(request.url);
		const query = url.search || (url.href.split('#', 1)[0].endsWith('?') ? '?' : '');
		return includeHeaders.map(k => k.toLowerCase()).map(key =>
			key === '(request-target)'
				? `(request-target): ${request.method.toLowerCase()} ${url.pathname}${query}`
				: `${key}: ${request.headers[key]}`,
		).join('\n');
	}

	static #lcObjectKey(src: Record<string, string>): Record<string, string> {
		const dst: Record<string, string> = {};
		for (const key of Object.keys(src).filter(x => x !== '__proto__' && typeof src[x] === 'string')) dst[key.toLowerCase()] = src[key];
		return dst;
	}

	static #objectAssignWithLcKey(a: Record<string, string>, b: Record<string, string>): Record<string, string> {
		return Object.assign(this.#lcObjectKey(a), this.#lcObjectKey(b));
	}
}

@Injectable()
export class ApRequestService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		private userKeypairService: UserKeypairService,
		private httpRequestService: HttpRequestService,
		private loggerService: LoggerService,
		private utilityService: UtilityService,
		@Optional() @Inject(DI.channelsRepository) private channelsRepository?: ChannelsRepository,
	) {
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		this.logger = this.loggerService?.getLogger('ap-request');
	}

	private async getKey(user: ThinUser): Promise<PrivateKey> {
		if (user.actorType === 'channel') {
			if (!this.channelsRepository) throw new Error('channelsRepository not available');
			const channel = await this.channelsRepository.findOneOrFail({ where: { id: user.id }, select: { id: true, privateKeyPem: true } });
			if (!channel.privateKeyPem) throw new Error(`Channel ${channel.id} has no privateKeyPem`);
			return { privateKeyPem: channel.privateKeyPem, keyId: `${this.config.url}/channels/${channel.id}#main-key` };
		}
		const keypair = await this.userKeypairService.getUserKeypair(user.id);
		return { privateKeyPem: keypair.privateKey, keyId: `${this.config.url}/users/${user.id}#main-key` };
	}

	@bindThis
	public async signedPost(user: ThinUser, url: string, object: unknown, digest?: string): Promise<void> {
		const body = typeof object === 'string' ? object : JSON.stringify(object);
		const req = await ApRequestCreator.createSignedPost({ key: await this.getKey(user), url, body, digest, additionalHeaders: {} });
		const res = await this.httpRequestService.send(url, { method: req.request.method, headers: req.request.headers, body });
		discardResponseBody(res);
	}

	@bindThis
	public async signedGet(url: string, user: ThinUser, allowSoftfail: FetchAllowSoftFailMask = FetchAllowSoftFailMask.Strict, followAlternate?: boolean): Promise<unknown> {
		const req = await ApRequestCreator.createSignedGet({ key: await this.getKey(user), url, additionalHeaders: {} });
		const res = await this.httpRequestService.send(url, { method: req.request.method, headers: req.request.headers }, { throwErrorWhenResponseNotOk: true });
		const contentType = res.headers.get('content-type');

		if (res.ok && (contentType ?? '').split(';')[0].trimEnd().toLowerCase() === 'text/html' && (followAlternate ?? true) === true) {
			try {
				const document = await parseUntrustedHtmlStream(res.body ?? [], {
					stopAfter: element => element.name === 'head',
				});
				const alternate = findOne(el =>
					el.name === 'link' &&
					el.attribs.rel === 'alternate' &&
					el.attribs.type === 'application/activity+json' &&
					el.parent != null && isTag(el.parent) && el.parent.name === 'head',
				document);
				if (alternate) {
					const href = alternate.attribs.href;
					if (href && this.utilityService.punyHost(url) === this.utilityService.punyHost(href)) {
						return await this.signedGet(href, user, allowSoftfail, false);
					}
				}
			} catch {}
		}

		try {
			validateContentTypeSetAsActivityPub(res);
		} catch (error) {
			discardResponseBody(res);
			throw error;
		}
		const activity = await res.json() as IObject;
		assertActivityMatchesUrl(url, activity, res.url, allowSoftfail);
		return activity;
	}
}
