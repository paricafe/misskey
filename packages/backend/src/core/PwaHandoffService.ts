/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import type { MiUser, UsersRepository } from '@/models/_.js';

export const PWA_HANDOFF_TTL_SECONDS = 300;
export const PWA_HANDOFF_TICKET_RE = /^[A-Za-z0-9_-]{32,64}$/;

export type PwaHandoffUi = 'default' | 'pakki';
export type PwaHandoffColorScheme = 'light' | 'dark';

type StoredPwaHandoffPayload = {
	userId: MiUser['id'];
	tokenHash: string;
	ui: PwaHandoffUi | null;
	colorScheme: PwaHandoffColorScheme | null;
};

export type ConsumedPwaHandoff = {
	token: string;
	ui: PwaHandoffUi | null;
	colorScheme: PwaHandoffColorScheme | null;
};

const handoffKey = (ticket: string) => `pwaHandoff:${ticket}`;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function hashSessionToken(token: string): string {
	return crypto.createHash('sha256').update(token).digest('hex');
}

function isTokenHashMatch(storedHex: string, currentToken: string): boolean {
	if (!SHA256_HEX_RE.test(storedHex)) return false;
	const expected = Buffer.from(storedHex, 'hex');
	const actual = crypto.createHash('sha256').update(currentToken).digest();
	return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function isValidPwaHandoffTicket(value: unknown): value is string {
	return typeof value === 'string' && PWA_HANDOFF_TICKET_RE.test(value);
}

@Injectable()
export class PwaHandoffService {
	constructor(
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
	) {}

	@bindThis
	public async createTicket(
		userId: MiUser['id'],
		sessionToken: string,
		options: { ui?: PwaHandoffUi | null; colorScheme?: PwaHandoffColorScheme | null } = {},
	): Promise<{ ticket: string; expiresIn: number }> {
		if (!sessionToken) throw new Error('session token is required');
		const ticket = crypto.randomBytes(32).toString('base64url');
		const payload: StoredPwaHandoffPayload = {
			userId,
			tokenHash: hashSessionToken(sessionToken),
			ui: options.ui === 'pakki' || options.ui === 'default' ? options.ui : null,
			colorScheme: options.colorScheme === 'dark' || options.colorScheme === 'light' ? options.colorScheme : null,
		};
		await this.redisClient.set(handoffKey(ticket), JSON.stringify(payload), 'EX', PWA_HANDOFF_TTL_SECONDS);
		return { ticket, expiresIn: PWA_HANDOFF_TTL_SECONDS };
	}

	@bindThis
	public async consumeTicket(ticket: string): Promise<ConsumedPwaHandoff | null> {
		if (!isValidPwaHandoffTicket(ticket)) return null;
		const raw = await this.redisClient.getdel(handoffKey(ticket));
		if (raw == null) return null;

		let parsed: StoredPwaHandoffPayload;
		try {
			parsed = JSON.parse(raw) as StoredPwaHandoffPayload;
		} catch {
			return null;
		}
		if (typeof parsed.userId !== 'string' || parsed.userId.length === 0 || typeof parsed.tokenHash !== 'string') {
			return null;
		}

		const user = await this.usersRepository.findOneBy({ id: parsed.userId });
		if (user == null || user.host !== null || user.isSuspended || user.isDeleted || !user.token) {
			return null;
		}
		if (!isTokenHashMatch(parsed.tokenHash, user.token)) {
			return null;
		}

		return {
			token: user.token,
			ui: parsed.ui === 'pakki' || parsed.ui === 'default' ? parsed.ui : null,
			colorScheme: parsed.colorScheme === 'dark' || parsed.colorScheme === 'light' ? parsed.colorScheme : null,
		};
	}
}
