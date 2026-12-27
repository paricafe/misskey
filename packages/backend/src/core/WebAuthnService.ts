/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
	type AuthenticationResponseJSON,
	type CredentialDeviceType,
	type PublicKeyCredentialCreationOptionsJSON,
	type PublicKeyCredentialRequestOptionsJSON,
	type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { AttestationFormat, isoCBOR, isoUint8Array } from '@simplewebauthn/server/helpers';
type AuthenticatorTransportFuture = NonNullable<Parameters<typeof verifyAuthenticationResponse>[0]['credential']['transports']>[number];
import { DI } from '@/di-symbols.js';
import type { MiMeta, MiUser, UserSecurityKeysRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';

function isValidCredentialId(response: AuthenticationResponseJSON): boolean {
	return typeof response?.id === 'string' && response.id !== '';
}

@Injectable()
export class WebAuthnService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.userSecurityKeysRepository) private userSecurityKeysRepository: UserSecurityKeysRepository,
	) {}

	@bindThis
	public getRelyingParty(): { origin: string; rpId: string; rpName: string; rpIcon?: string } {
		return { origin: this.config.url, rpId: this.config.hostname, rpName: this.meta.name ?? this.config.host, rpIcon: this.meta.iconUrl ?? undefined };
	}

	private async verifyAssertion(challenge: string, key: { id: string; publicKey: string; counter: number; transports: string[] | null }, response: AuthenticationResponseJSON, withErrDetail: boolean) {
		const rp = this.getRelyingParty();
		let verification;
		try {
			verification = await verifyAuthenticationResponse({
				response,
				expectedChallenge: challenge,
				expectedOrigin: rp.origin,
				expectedRPID: rp.rpId,
				credential: { id: key.id, publicKey: Buffer.from(key.publicKey, 'base64url'), counter: key.counter, transports: (key.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined },
				requireUserVerification: true,
			});
		} catch (error) {
			if (!withErrDetail) console.error(error);
			throw new IdentifiableError('b18c89a7-5b5e-4cec-bb5b-0419f332d430', withErrDetail ? `verification failed: ${error}` : 'verification failed');
		}
		return verification;
	}

	@bindThis
	public async initiateRegistration(userId: MiUser['id'], userName: string, userDisplayName?: string): Promise<PublicKeyCredentialCreationOptionsJSON> {
		const rp = this.getRelyingParty();
		const keys = await this.userSecurityKeysRepository.findBy({ userId });
		const opts = await generateRegistrationOptions({
			rpName: rp.rpName, rpID: rp.rpId, userID: isoUint8Array.fromUTF8String(userId), userName, userDisplayName,
			excludeCredentials: keys.map(k => ({ id: k.id, transports: (k.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined })),
			authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
		});
		await this.redisClient.setex(`webauthn:registrationChallenge:${userId}`, 90, opts.challenge);
		return opts;
	}

	@bindThis
	public async verifyRegistration(userId: MiUser['id'], response: RegistrationResponseJSON): Promise<{
		credentialID: string; credentialPublicKey: Uint8Array; attestationObject: Uint8Array; fmt: AttestationFormat;
		counter: number; userVerified: boolean; credentialDeviceType: CredentialDeviceType; credentialBackedUp: boolean; transports?: string[];
	}> {
		const challenge = await this.redisClient.get(`webauthn:registrationChallenge:${userId}`);
		if (!challenge) throw new IdentifiableError('7dbfb66c-9216-4e2b-9c27-cef2ac8efb84', 'challenge not found');
		await this.redisClient.del(`webauthn:registrationChallenge:${userId}`);
		const rp = this.getRelyingParty();

		let verification;
		try {
			verification = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: rp.origin, expectedRPID: rp.rpId, requireUserVerification: true });
		} catch (error) {
			console.error(error);
			throw new IdentifiableError('5c1446f8-8ca7-4d31-9f39-656afe9c5d87', 'verification failed');
		}
		if (!verification.verified || !verification.registrationInfo) throw new IdentifiableError('bb333667-3832-4a80-8bb5-c505be7d710d', 'verification failed');

		const info = verification.registrationInfo;
		return {
			credentialID: info.credential.id, credentialPublicKey: info.credential.publicKey, attestationObject: info.attestationObject, fmt: info.fmt,
			counter: info.credential.counter, userVerified: info.userVerified, credentialDeviceType: info.credentialDeviceType, credentialBackedUp: info.credentialBackedUp,
			transports: response.response.transports,
		};
	}

	@bindThis
	public async initiateAuthentication(userId: MiUser['id']): Promise<PublicKeyCredentialRequestOptionsJSON> {
		const rp = this.getRelyingParty();
		const keys = await this.userSecurityKeysRepository.findBy({ userId });
		if (keys.length === 0) throw new IdentifiableError('f27fd449-9af4-4841-9249-1f989b9fa4a4', 'no keys found');
		const opts = await generateAuthenticationOptions({
			rpID: rp.rpId,
			allowCredentials: keys.map(k => ({ id: k.id, transports: (k.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined })),
			userVerification: 'preferred',
		});
		await this.redisClient.setex(`webauthn:authenticationChallenge:${userId}`, 90, opts.challenge);
		return opts;
	}

	@bindThis
	public async initiateSignInWithPasskeyAuthentication(context: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
		const opts = await generateAuthenticationOptions({ rpID: this.getRelyingParty().rpId, userVerification: 'preferred' });
		await this.redisClient.setex(`webauthn:passkeyChallenge:${context}`, 90, opts.challenge);
		return opts;
	}

	@bindThis
	public async verifySignInWithPasskeyAuthentication(context: string, response: AuthenticationResponseJSON): Promise<MiUser['id'] | null> {
		const challenge = await this.redisClient.getdel(`webauthn:passkeyChallenge:${context}`);
		if (!challenge) throw new IdentifiableError('2d16e51c-007b-4edd-afd2-f7dd02c947f6', `challenge '${context}' not found`);
		if (!isValidCredentialId(response)) throw new IdentifiableError('36b96a7d-b547-412d-aeed-2d611cdc8cdc', 'Unknown Webauthn key');
		const key = await this.userSecurityKeysRepository.findOneBy({ id: response.id });
		if (!key) throw new IdentifiableError('36b96a7d-b547-412d-aeed-2d611cdc8cdc', 'Unknown Webauthn key');
		const { verified, authenticationInfo } = await this.verifyAssertion(challenge, key, response, true);
		if (!verified) return null;
		await this.userSecurityKeysRepository.update({ id: key.id }, {
			lastUsed: new Date(), counter: authenticationInfo.newCounter,
			credentialDeviceType: authenticationInfo.credentialDeviceType, credentialBackedUp: authenticationInfo.credentialBackedUp,
		});
		return key.userId;
	}

	@bindThis
	public async verifyAuthentication(userId: MiUser['id'], response: AuthenticationResponseJSON): Promise<boolean> {
		const challenge = await this.redisClient.getdel(`webauthn:authenticationChallenge:${userId}`);
		if (!challenge) throw new IdentifiableError('2d16e51c-007b-4edd-afd2-f7dd02c947f6', 'challenge not found');
		if (!isValidCredentialId(response)) throw new IdentifiableError('36b96a7d-b547-412d-aeed-2d611cdc8cdc', 'unknown key');
		const key = await this.userSecurityKeysRepository.findOneBy({ id: response.id, userId });
		if (!key) throw new IdentifiableError('36b96a7d-b547-412d-aeed-2d611cdc8cdc', 'unknown key');

		let migratedPublicKey: string | null = null;
		if (key.counter === 0 && key.publicKey.length === 87) {
			const cert = new Uint8Array(Buffer.from(key.publicKey, 'base64url'));
			if (cert[0] === 0x04) {
				const half = (cert.length - 1) / 2;
				const cborMap = new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, cert.slice(1, half + 1)], [-3, cert.slice(half + 1)]]);
				const cborPubKey = Buffer.from(isoCBOR.encode(cborMap)).toString('base64url');
				migratedPublicKey = cborPubKey;
				key.publicKey = cborPubKey;
			}
		}

		const { verified, authenticationInfo } = await this.verifyAssertion(challenge, key, response, false);
		if (!verified) return false;
		await this.userSecurityKeysRepository.update({ id: key.id, userId }, {
			...(migratedPublicKey != null ? { publicKey: migratedPublicKey } : {}),
			lastUsed: new Date(), counter: authenticationInfo.newCounter,
			credentialDeviceType: authenticationInfo.credentialDeviceType, credentialBackedUp: authenticationInfo.credentialBackedUp,
		});
		return verified;
	}
}
