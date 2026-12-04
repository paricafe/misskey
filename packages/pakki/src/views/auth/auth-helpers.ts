/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { idbGet, idbSet } from '@/core/idb.js';
import { queueLegacyAccountDevicePatch } from '@/core/legacy-device-sync.js';
import { reloadPreferencesFromStorage } from '@/core/preferences.js';
import { setAccount, type AccountWithToken } from '@/core/session.js';
import { pakkiStorage } from '@/core/storage.js';

export type SigninFlowResponse = {
	finished: true;
	id: string;
	i: string;
} | {
	finished: false;
	next: 'password' | 'captcha' | 'totp' | 'passkey' | 'email';
	authRequest?: unknown;
};

type StoredDeviceState = {
	accountHost?: string | null;
	accountTokens?: Record<string, string>;
	accountInfos?: Record<string, Misskey.entities.UserLite>;
};

const PIZZAX_BASE_KEY = 'pizzax::base';

export function tKey(key: string, fallback: string): string {
	return tr((i18n.ts as Record<string, unknown>)[key], fallback);
}

export function isSafeExternalUrl(raw: string): boolean {
	try {
		const url = new URL(raw, window.location.origin);
		return url.protocol === 'http:' || url.protocol === 'https:';
	} catch {
		return false;
	}
}

export function getSearchParams(): URLSearchParams {
	return new URLSearchParams(window.location.search);
}

export async function commitAuthenticatedSession(token: string): Promise<AccountWithToken> {
	const me = await pakkiApi<Misskey.entities.MeDetailed>('i', {}, token);
	const accountWithToken: AccountWithToken = {
		...me,
		token,
	};
	const host = window.location.host;
	const existingState = ((await idbGet(PIZZAX_BASE_KEY)) as StoredDeviceState | undefined) ?? {};
	const nextTokens = {
		...(existingState.accountTokens ?? {}),
		[`${host}/${me.id}`]: token,
	};
	const nextInfos = {
		...(existingState.accountInfos ?? {}),
		[`${host}/${me.id}`]: me,
	};
	await idbSet(PIZZAX_BASE_KEY, {
		...existingState,
		accountHost: host,
		accountTokens: nextTokens,
		accountInfos: nextInfos,
	});

	const prefs = pakkiStorage.getItemAsJson<Record<string, unknown>>('preferences') ?? {};
	const storedAccounts = Array.isArray(prefs.accounts)
		? (prefs.accounts as Array<{ id: string; token: string }>)
		: [];
	const filtered = storedAccounts.filter((item) => item.id !== me.id);
	pakkiStorage.setItemAsJson('preferences', {
		...prefs,
		accounts: [...filtered, { id: me.id, token }],
	});

	setAccount(accountWithToken);
	reloadPreferencesFromStorage();
	queueLegacyAccountDevicePatch(me.id, {});
	return accountWithToken;
}

export async function postSigninFlow(body: Record<string, unknown>): Promise<SigninFlowResponse> {
	const res = await window.fetch('/api/signin-flow', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		credentials: 'omit',
	});
	if (res.status === 404 && typeof body.password === 'string') {
		const fallback = await window.fetch('/api/signin', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			credentials: 'omit',
		});
		const fallbackData = await fallback.json().catch(() => ({})) as Record<string, unknown>;
		if (!fallback.ok) {
			const msg = typeof fallbackData?.error === 'object' && fallbackData.error !== null && 'message' in fallbackData.error
				? String((fallbackData.error as { message: unknown }).message)
				: `HTTP ${fallback.status}`;
			throw new Error(msg);
		}
		return {
			finished: true,
			id: String(fallbackData.id ?? ''),
			i: String(fallbackData.i ?? ''),
		};
	}
	const data = await res.json().catch(() => ({})) as Record<string, unknown>;
	if (!res.ok) {
		const errObj = data?.error as { message?: unknown; code?: unknown } | undefined;
		const message = typeof errObj?.message === 'string'
			? errObj.message
			: typeof data?.message === 'string'
				? data.message
				: `Sign in failed (${res.status})`;
		const err = new Error(message) as Error & { code?: string };
		if (typeof errObj?.code === 'string') err.code = errObj.code;
		throw err;
	}
	return data as SigninFlowResponse;
}
