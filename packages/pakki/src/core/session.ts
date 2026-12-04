/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import type * as Misskey from 'misskey-js';
import { apiUrl, host, version } from '@@/js/config.js';
import { ACCOUNT_DEVICE_STATE_KEY, readLegacyStoredAccounts } from '@@/js/stored-accounts.js';
import { idbGet, isSigningOut, markSigningOut, postReloadSignal } from '@/core/idb.js';
import { flushLegacyDeviceSync, hasPendingLegacyDeviceSync } from '@/core/legacy-device-sync.js';
import { getPref, hydrateLegacyAccountDeviceStore, reloadPreferencesFromStorage } from '@/core/preferences.js';
import { pakkiStorage } from '@/core/storage.js';
import type { PakkiStoredAccount, UiMode } from '@/core/types.js';

export type AccountWithToken = Misskey.entities.MeDetailed & { token: string };
export type InstanceMetaWithEmojis = Misskey.entities.MetaDetailed & { emojis?: Misskey.entities.EmojiSimple[] };

function parseJsonObject<T>(raw: string | null): T | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as T;
		}
	} catch {
	}
	return null;
}

function readInitialAccount(): AccountWithToken | null {
	const acc = parseJsonObject<AccountWithToken>(pakkiStorage.getItem('account'));
	return acc && typeof acc.id === 'string' && typeof acc.token === 'string' ? acc : null;
}

function readInitialInstance(): Misskey.entities.MetaDetailed {
	const metaEl = typeof window !== 'undefined' ? window.document.getElementById('misskey_meta') : null;
	const cached = parseJsonObject<Misskey.entities.MetaDetailed>(pakkiStorage.getItem('instance'));
	const cachedAt = Number.parseInt(pakkiStorage.getItem('instanceHtmlGeneratedAt') ?? '0', 10) || 0;
	const provided = parseJsonObject<Misskey.entities.MetaDetailed>(metaEl?.textContent ?? null);
	const providedAt = Number.parseInt(metaEl?.dataset.generatedAt ?? '0', 10) || 0;

	if (provided != null) {
		const adopt = cached == null
			|| (cachedAt === 0 && (providedAt > 0 || provided.version !== cached.version))
			|| (providedAt > 0 && providedAt > cachedAt);
		if (adopt) {
			pakkiStorage.setItemAsJson('instance', provided);
			if (providedAt > 0) pakkiStorage.setItem('instanceHtmlGeneratedAt', String(providedAt));
			pakkiStorage.setItem('instanceApiFetchedAt', String(Date.now()));
			return provided;
		}
	}
	return cached ?? ({} as Misskey.entities.MetaDetailed);
}

let currentAccount: AccountWithToken | null = readInitialAccount();
let currentInstance: InstanceMetaWithEmojis = readInitialInstance();
let customEmojisList: Misskey.entities.EmojiSimple[] = Array.isArray(currentInstance.emojis)
	? currentInstance.emojis
	: [];
const customEmojisMap = new Map<string, Misskey.entities.EmojiSimple>();
for (const e of customEmojisList) {
	customEmojisMap.set(e.name, e);
}

const sessionListeners = new Set<() => void>();
let sessionSnapshot = {
	account: currentAccount,
	instance: currentInstance,
	emojiVersion: 0,
};

function emitSessionChange(): void {
	sessionSnapshot = {
		account: currentAccount,
		instance: currentInstance,
		emojiVersion: sessionSnapshot.emojiVersion,
	};
	for (const fn of sessionListeners) fn();
}

export function subscribeSession(listener: () => void): () => void {
	sessionListeners.add(listener);
	return () => sessionListeners.delete(listener);
}

export function useSession() {
	return useSyncExternalStore(
		subscribeSession,
		() => sessionSnapshot,
		() => sessionSnapshot,
	);
}

export function getAccount(): AccountWithToken | null {
	return currentAccount;
}

export function getInstance(): Misskey.entities.MetaDetailed {
	return currentInstance;
}

export function beginSignoutState(): void {
	markSigningOut();
	currentAccount = null;
	emitSessionChange();
}

export function setAccount(next: AccountWithToken | null): void {
	if (isSigningOut()) return;
	currentAccount = next;
	if (next) {
		pakkiStorage.setItemAsJson('account', next);
	} else {
		pakkiStorage.removeItem('account');
	}
	emitSessionChange();
}

export function patchAccount(partial: Partial<AccountWithToken>): void {
	if (isSigningOut() || !currentAccount) return;
	currentAccount = { ...currentAccount, ...partial };
	pakkiStorage.setItemAsJson('account', currentAccount);
	emitSessionChange();
}

export function setInstance(meta: InstanceMetaWithEmojis): void {
	if (isSigningOut()) return;
	currentInstance = { ...currentInstance, ...meta };
	pakkiStorage.setItemAsJson('instance', currentInstance);
	pakkiStorage.setItem('instanceApiFetchedAt', String(Date.now()));
	if (meta.version) pakkiStorage.setItem('v', meta.version);
	if (Array.isArray(meta.emojis) && meta.emojis.length > 0) {
		setCustomEmojis(meta.emojis);
	} else {
		emitSessionChange();
	}
}

export function setCustomEmojis(emojis: Misskey.entities.EmojiSimple[]): void {
	if (isSigningOut()) return;
	customEmojisList = emojis;
	customEmojisMap.clear();
	for (const e of emojis) {
		customEmojisMap.set(e.name, e);
	}
	pakkiStorage.setItemAsJson('emojis', emojis);
	pakkiStorage.setItem('lastEmojisFetchedAt', String(Date.now()));
	sessionSnapshot = {
		...sessionSnapshot,
		emojiVersion: sessionSnapshot.emojiVersion + 1,
	};
	emitSessionChange();
}

export function getCustomEmojis(): Misskey.entities.EmojiSimple[] {
	return customEmojisList;
}

export function getCustomEmoji(name: string): Misskey.entities.EmojiSimple | undefined {
	return customEmojisMap.get(name);
}

export function getNotesCount(): number {
	return currentAccount?.notesCount ?? 0;
}

export function restoreDesktopUiTempIfNeeded(): boolean {
	if (typeof window === 'undefined') return false;
	if (window.innerWidth > 1024) {
		const tempUi = pakkiStorage.getItem('ui_temp');
		if (tempUi) {
			pakkiStorage.setItem('ui', tempUi);
			pakkiStorage.removeItem('ui_temp');
			window.location.reload();
			return true;
		}
	}
	return false;
}

export function switchUiMode(target: UiMode): void {
	if (typeof window === 'undefined') return;
	pakkiStorage.removeItem('ui_temp');
	if (target === 'default') {
		pakkiStorage.setItem('ui', 'default');
		pakkiStorage.removeItem('pakkiBootTheme');
	} else {
		pakkiStorage.setItem('ui', target);
	}
	const url = new URL(window.location.href);
	if (url.searchParams.has('ui')) {
		url.searchParams.delete('ui');
		window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
	}
	if (hasPendingLegacyDeviceSync()) {
		void flushLegacyDeviceSync().finally(() => {
			window.location.reload();
		});
		return;
	}
	window.location.reload();
}

export function openInDefaultUi(path?: string): void {
	if (typeof window === 'undefined') return;
	const target = path ?? `${window.location.pathname}${window.location.search}${window.location.hash}`;
	const url = new URL(target, window.location.origin);
	url.searchParams.set('ui', 'default');
	if (hasPendingLegacyDeviceSync()) {
		void flushLegacyDeviceSync().finally(() => {
			window.location.href = url.toString();
		});
		return;
	}
	window.location.href = url.toString();
}

export async function refreshInstanceIfStale(force = false): Promise<Misskey.entities.MetaDetailed> {
	const fetchedAt = Number.parseInt(pakkiStorage.getItem('instanceApiFetchedAt') ?? '0', 10) || 0;
	if (!force && fetchedAt > 0 && Date.now() - fetchedAt < 1000 * 60 * 60 && currentInstance.version) {
		return currentInstance;
	}
	try {
		const res = await window.fetch(`${apiUrl}/meta`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ detail: true }),
		});
		if (res.ok) {
			const meta = (await res.json()) as Misskey.entities.MetaDetailed;
			setInstance(meta);
		}
	} catch {
	}
	return currentInstance;
}

export async function refreshCurrentAccount(): Promise<AccountWithToken | null> {
	if (isSigningOut() || !currentAccount?.token) return null;
	const expectedId = currentAccount.id;
	const expectedToken = currentAccount.token;
	try {
		const res = await window.fetch(`${apiUrl}/i`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ i: expectedToken }),
		});
		if (!res.ok) return currentAccount;
		const fresh = (await res.json()) as Misskey.entities.MeDetailed;
		const storedNow = readInitialAccount();
		if (
			isSigningOut()
			|| !currentAccount
			|| currentAccount.id !== expectedId
			|| currentAccount.token !== expectedToken
			|| !storedNow
			|| storedNow.id !== expectedId
			|| storedNow.token !== expectedToken
		) {
			return null;
		}
		const merged: AccountWithToken = { ...fresh, token: expectedToken };
		setAccount(merged);
		return merged;
	} catch {
		return isSigningOut() ? null : currentAccount;
	}
}

export async function fetchCustomEmojisIfNeeded(force = false): Promise<Misskey.entities.EmojiSimple[]> {
	if (!force && customEmojisList.length > 0) return customEmojisList;
	if (!force) {
		const cached = pakkiStorage.getItemAsJson<Misskey.entities.EmojiSimple[]>('emojis');
		const lastAt = Number.parseInt(pakkiStorage.getItem('lastEmojisFetchedAt') ?? '0', 10) || 0;
		if (Array.isArray(cached) && cached.length > 0 && Date.now() - lastAt < 1000 * 60 * 60) {
			setCustomEmojis(cached);
			return customEmojisList;
		}
	}
	try {
		const res = await window.fetch(`${apiUrl}/emojis`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({}),
		});
		if (res.ok) {
			const data = (await res.json()) as { emojis?: Misskey.entities.EmojiSimple[] };
			if (Array.isArray(data.emojis)) {
				setCustomEmojis(data.emojis);
			}
		}
	} catch {
	}
	return customEmojisList;
}

export async function loadStoredAccounts(): Promise<PakkiStoredAccount[]> {
	const state = (await idbGet(ACCOUNT_DEVICE_STATE_KEY)) as {
		accountTokens?: Record<string, string>;
		accountInfos?: Record<string, Misskey.entities.MeDetailed>;
	} | undefined;
	const legacy = await readLegacyStoredAccounts(idbGet, host);
	const known = getPref('accounts');
	const out: PakkiStoredAccount[] = [];
	const seen = new Set<string>();

	for (const [accHost, u] of known) {
		const k = `${accHost}/${u.id}`;
		if (seen.has(k)) continue;
		seen.add(k);
		const info = state?.accountInfos?.[k] ?? (currentAccount?.id === u.id ? currentAccount : null);
		const token = state?.accountTokens?.[k] ?? (currentAccount?.id === u.id ? currentAccount.token : null);
		out.push({
			id: u.id,
			host: accHost,
			username: info?.username ?? u.username,
			name: info?.name ?? null,
			avatarUrl: info?.avatarUrl ?? null,
			isCurrent: Boolean(currentAccount && currentAccount.id === u.id && accHost === host),
			needsSignin: !token,
		});
	}
	for (const leg of legacy) {
		const k = `${host}/${leg.id}`;
		if (seen.has(k)) continue;
		seen.add(k);
		out.push({
			id: leg.id,
			host,
			username: currentAccount?.id === leg.id ? currentAccount.username : leg.id,
			name: null,
			avatarUrl: null,
			isCurrent: currentAccount?.id === leg.id,
			needsSignin: false,
		});
	}
	if (currentAccount && !out.some((x) => x.isCurrent)) {
		out.unshift({
			id: currentAccount.id,
			host,
			username: currentAccount.username,
			name: currentAccount.name ?? null,
			avatarUrl: currentAccount.avatarUrl ?? null,
			isCurrent: true,
			needsSignin: false,
		});
	}
	return out;
}

export async function switchStoredAccount(
	accountHost: string,
	id: string,
	needsSignin?: boolean,
	username?: string,
): Promise<void> {
	if (needsSignin || accountHost !== host) {
		openInDefaultUi(username ? `/signin?username=${encodeURIComponent(username)}` : '/signin');
		return;
	}
	const state = (await idbGet(ACCOUNT_DEVICE_STATE_KEY)) as { accountTokens?: Record<string, string> } | undefined;
	const legacy = await readLegacyStoredAccounts(idbGet, host);
	const token = state?.accountTokens?.[`${accountHost}/${id}`] ?? legacy.find((a) => a.id === id)?.token;
	if (!token) {
		openInDefaultUi('/signin');
		return;
	}
	const res = await window.fetch(`${apiUrl}/i`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ i: token }),
	});
	if (!res.ok) {
		openInDefaultUi('/signin');
		return;
	}
	const me = (await res.json()) as Misskey.entities.MeDetailed;
	if (isSigningOut()) return;
	setAccount({ ...me, token });
	reloadPreferencesFromStorage();
	await hydrateLegacyAccountDeviceStore(me.id);
	postReloadSignal(null);
	window.location.reload();
}

export async function clearClientCache(): Promise<void> {
	pakkiStorage.removeItem('emojis');
	pakkiStorage.removeItem('lastEmojisFetchedAt');
	pakkiStorage.removeItem('instance');
	pakkiStorage.removeItem('instanceApiFetchedAt');
	if (typeof window !== 'undefined' && 'caches' in window) {
		try {
			const keys = await window.caches.keys();
			await Promise.all(keys.map((k) => window.caches.delete(k)));
		} catch {
		}
	}
	window.location.reload();
}

export { version as PAKKI_VERSION };
