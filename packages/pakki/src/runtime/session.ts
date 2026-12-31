/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { compareVersions, validate } from 'compare-versions';
import { useSyncExternalStore } from 'react';
import { apiUrl, host, version } from '@@/js/config.js';
import { BACKGROUND_API_TIMEOUT_MS, fetchJsonWithRetry, fetchWithTimeout } from '@@/js/network.js';
import { recordApiResponseParseFailure } from '@@/js/telemetry/index.js';
import { clearNoteReactionOutboxForAccount, pauseNoteReactionOutboxInMemory } from '@@/js/note-reaction-outbox.js';
import {
	clearAllTimelineSnapshots,
	invalidateTimelineSnapshotSession,
	purgeAccountTimelineSnapshots,
} from '@@/js/timeline-snapshot-cache.js';
import { ACCOUNT_DEVICE_STATE_KEY, readLegacyStoredAccounts } from '@@/js/stored-accounts.js';
import { SW_BOOT_DESCRIPTOR_IDB_KEY } from '@@/js/sw-boot-descriptor.js';
import { registerPakkiTimelineCachePurgeHandler } from '@/core/entity-store.js';
import { hideUiSwitchSplash, showUiSwitchSplash } from '@@/js/ui-switch-splash.js';
import type * as Misskey from 'misskey-js';
import type { PakkiStoredAccount, UiMode } from '@/runtime/types.js';
import {
	closeCachedKeyvalDb,
	idbDel,
	idbGet,
	idbSet,
	isSigningOut,
	markSigningOut,
	postReloadSignal,
	registerCrossTabHistoryRewind,
} from '@/runtime/idb.js';
import { flushLegacyDeviceSync, hasPendingLegacyDeviceSync } from '@/runtime/legacy-device-sync.js';
import { commitPref, getPref, hydrateLegacyAccountDeviceStore, reloadPreferencesFromStorage, switchLayoutAccount } from '@/runtime/preferences.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { sanitizeSameOriginPath } from '@/runtime/safe-url.js';

export type AccountWithToken = Misskey.entities.MeDetailed & { token: string };
export type InstanceMetaWithEmojis = Misskey.entities.MetaDetailed & { emojis?: Misskey.entities.EmojiSimple[] };

type StoredAuthEntry = {
	id: string;
	host: string;
	username: string;
	user?: Misskey.entities.MeDetailed | null;
	token: string | null;
};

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

function normalizeAccountNotificationUnread<T extends Partial<AccountWithToken>>(account: T): T {
	if (typeof account.unreadNonDirectNotificationsCount === 'number') {
		const count = Math.max(0, account.unreadNonDirectNotificationsCount);
		return {
			...account,
			unreadNotificationsCount: count,
			hasUnreadNotification: count > 0,
		};
	}
	if (typeof account.unreadNotificationsCount === 'number') {
		return {
			...account,
			unreadNonDirectNotificationsCount: Math.max(0, account.unreadNotificationsCount),
		};
	}
	return account;
}

function readInitialAccount(): AccountWithToken | null {
	const acc = parseJsonObject<AccountWithToken>(pakkiStorage.getItem('account'));
	return acc && typeof acc.id === 'string' && typeof acc.token === 'string'
		? normalizeAccountNotificationUnread(acc)
		: null;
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
			const effectiveFetchedAt = providedAt > 0 ? Math.min(providedAt, Date.now()) : Date.now();
			if (providedAt > 0) pakkiStorage.setItem('instanceHtmlGeneratedAt', String(providedAt));
			pakkiStorage.setItem('instanceApiFetchedAt', String(effectiveFetchedAt));
			return provided;
		}
	}
	return cached ?? ({} as Misskey.entities.MetaDetailed);
}

let currentAccount: AccountWithToken | null = readInitialAccount();
registerPakkiTimelineCachePurgeHandler(() => {
	void purgeAccountTimelineSnapshots(host, currentAccount?.id ?? null);
});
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
	switchLayoutAccount(currentAccount?.id ?? null);
	for (const fn of [...sessionListeners]) fn();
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
	invalidateTimelineSnapshotSession();
	const prevAccountId = currentAccount?.id ?? null;
	currentAccount = null;
	if (prevAccountId) {
		pauseNoteReactionOutboxInMemory(prevAccountId);
	}
	emitSessionChange();
}

export function setAccount(next: AccountWithToken | null): void {
	if (isSigningOut()) return;
	const normalized = next ? normalizeAccountNotificationUnread(next) : null;
	if (normalized === null && currentAccount === null) return;
	const serializedNext = normalized ? JSON.stringify(normalized) : null;
	if (normalized && currentAccount && pakkiStorage.getItem('account') === serializedNext && JSON.stringify(currentAccount) === serializedNext) {
		return;
	}
	const prevAccountId = currentAccount?.id ?? null;
	if (prevAccountId !== (normalized?.id ?? null)) {
		invalidateTimelineSnapshotSession();
	}
	currentAccount = normalized;
	if (serializedNext !== null) {
		pakkiStorage.setItem('account', serializedNext);
	} else {
		pakkiStorage.removeItem('account');
	}
	if (prevAccountId && prevAccountId !== normalized?.id) {
		pauseNoteReactionOutboxInMemory(prevAccountId);
	}
	emitSessionChange();
}

export function patchAccount(partial: Partial<AccountWithToken>): void {
	if (isSigningOut() || !currentAccount) return;
	const normalized = normalizeAccountNotificationUnread(partial);
	const entries = Object.entries(normalized) as [keyof AccountWithToken, AccountWithToken[keyof AccountWithToken]][];
	if (!entries.some(([key, value]) => !Object.is(currentAccount![key], value))) {
		return;
	}
	currentAccount = { ...currentAccount, ...normalized };
	pakkiStorage.setItemAsJson('account', currentAccount);
	emitSessionChange();
}

export function incNotesCount(delta = 1): void {
	if (!currentAccount) return;
	patchAccount({ notesCount: Math.max(0, (currentAccount.notesCount ?? 0) + delta) });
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

function applyCustomEmojisInMemory(emojis: Misskey.entities.EmojiSimple[]): void {
	customEmojisList = emojis;
	customEmojisMap.clear();
	for (const e of emojis) {
		customEmojisMap.set(e.name, e);
	}
	sessionSnapshot = {
		...sessionSnapshot,
		emojiVersion: sessionSnapshot.emojiVersion + 1,
	};
	emitSessionChange();
}

const CUSTOM_EMOJIS_REFRESH_INTERVAL_MS = 1000 * 60 * 60 * 6;

type PakkiEmojiMutation =
	| { type: 'add'; emoji: Misskey.entities.EmojiSimple }
	| { type: 'update'; emojis: Misskey.entities.EmojiSimple[] }
	| { type: 'remove'; emojis: Misskey.entities.EmojiSimple[] };

const activeEmojiFetchMutations = new Set<PakkiEmojiMutation[]>();
const preHydrationEmojiMutations: PakkiEmojiMutation[] = [];
let emojisHydrated = customEmojisList.length > 0;
let hasAuthoritativeEmojiCatalog = customEmojisList.length > 0;
let lastEmojisValidatedAt = 0;
let lastEmojisFullFetchedAt = 0;
let emojisEtagDirty = false;
let emojiFetchGeneration = 0;
const CUSTOM_EMOJIS_FULL_RECONCILE_INTERVAL_MS = 1000 * 60 * 60 * 24;

function applyPakkiEmojiMutation(list: Misskey.entities.EmojiSimple[], mutation: PakkiEmojiMutation): Misskey.entities.EmojiSimple[] {
	switch (mutation.type) {
		case 'add':
			return [mutation.emoji, ...list.filter((e) => e.name !== mutation.emoji.name)];
		case 'update': {
			const byName = new Map(mutation.emojis.map((e) => [e.name, e]));
			return list.map((e) => byName.get(e.name) ?? e);
		}
		case 'remove': {
			const removed = new Set(mutation.emojis.map((e) => e.name));
			return list.filter((e) => !removed.has(e.name));
		}
	}
}

function recordPakkiEmojiMutation(mutation: PakkiEmojiMutation): void {
	if (!emojisHydrated) {
		preHydrationEmojiMutations.push(mutation);
	}
	emojisEtagDirty = true;
	for (const queue of activeEmojiFetchMutations) {
		queue.push(mutation);
	}
}

export function setCustomEmojis(
	emojis: Misskey.entities.EmojiSimple[],
	etag?: string | null,
	opts?: { updateValidatedAt?: boolean },
): void {
	if (isSigningOut()) return;
	const updateValidatedAt = opts?.updateValidatedAt !== false;
	const now = Date.now();
	emojisHydrated = true;
	preHydrationEmojiMutations.length = 0;
	// Persist to IndexedDB (shared with Classic) and evict legacy localStorage copy to stay clear of the 5MB quota.
	pakkiStorage.removeItem('emojis');
	pakkiStorage.removeItem('lastEmojisFetchedAt');
	if (updateValidatedAt) {
		hasAuthoritativeEmojiCatalog = true;
		lastEmojisValidatedAt = now;
	}
	void idbSet('emojis', emojis).then(() => {
		if (updateValidatedAt) {
			void idbSet('lastEmojisFetchedAt', now).catch(() => {});
		}
		if (etag !== undefined) {
			if (etag) {
				void idbSet('emojisEtag', etag).catch(() => {});
			} else {
				void idbDel('emojisEtag').catch(() => {});
			}
		}
	}).catch(() => {
		void idbDel('emojisEtag').catch(() => {});
	});
	applyCustomEmojisInMemory(emojis);
}

export function addCustomEmoji(emoji: Misskey.entities.EmojiSimple): void {
	if (isSigningOut()) return;
	const mutation: PakkiEmojiMutation = { type: 'add', emoji };
	recordPakkiEmojiMutation(mutation);
	const next = applyPakkiEmojiMutation(customEmojisList, mutation);
	if (!emojisHydrated) {
		applyCustomEmojisInMemory(next);
		return;
	}
	setCustomEmojis(next, next.length === 0 ? null : undefined, { updateValidatedAt: false });
}

export function updateCustomEmojis(emojis: Misskey.entities.EmojiSimple[]): void {
	if (isSigningOut() || emojis.length === 0) return;
	const mutation: PakkiEmojiMutation = { type: 'update', emojis };
	recordPakkiEmojiMutation(mutation);
	const next = applyPakkiEmojiMutation(customEmojisList, mutation);
	if (!emojisHydrated) {
		applyCustomEmojisInMemory(next);
		return;
	}
	setCustomEmojis(next, next.length === 0 ? null : undefined, { updateValidatedAt: false });
}

export function removeCustomEmojis(emojis: Misskey.entities.EmojiSimple[]): void {
	if (isSigningOut() || emojis.length === 0) return;
	const mutation: PakkiEmojiMutation = { type: 'remove', emojis };
	recordPakkiEmojiMutation(mutation);
	const next = applyPakkiEmojiMutation(customEmojisList, mutation);
	if (!emojisHydrated) {
		applyCustomEmojisInMemory(next);
		return;
	}
	setCustomEmojis(next, next.length === 0 ? null : undefined, { updateValidatedAt: false });
}

export function getCustomEmojis(): Misskey.entities.EmojiSimple[] {
	return customEmojisList;
}

export function getCustomEmoji(name: string): Misskey.entities.EmojiSimple | undefined {
	return customEmojisMap.get(name);
}

export function getEmojiVersion(): number {
	return sessionSnapshot.emojiVersion;
}

export function getNotesCount(): number {
	return currentAccount?.notesCount ?? 0;
}

export function normalizeUiMode(raw: string | null | undefined): UiMode {
	if (raw === 'deck') return 'deck';
	if (raw === 'pakki' || raw === 'pakki-standalone') return 'pakki';
	return 'default';
}

export function restoreDesktopUiTempIfNeeded(): boolean {
	if (typeof window === 'undefined') return false;
	if (window.innerWidth > 1024) {
		const tempUi = pakkiStorage.getItem('ui_temp');
		if (tempUi) {
			pakkiStorage.setItem('ui', normalizeUiMode(tempUi));
			pakkiStorage.removeItem('ui_temp');
			window.location.reload();
			return true;
		}
	}
	return false;
}

type UiSwitchHistoryRewindHook = (onReady: () => void, isCancelled?: () => boolean) => void;

let uiSwitchHistoryRewindHook: UiSwitchHistoryRewindHook | null = null;
let uiSwitchInFlight = false;
let uiSwitchGeneration = 0;

export function registerUiSwitchHistoryRewind(hook: UiSwitchHistoryRewindHook | null): void {
	uiSwitchHistoryRewindHook = hook;
	registerCrossTabHistoryRewind(hook);
}

function defaultResetHistoryForUiSwitch(onReady: () => void, isCancelled?: () => boolean): void {
	if (isCancelled?.()) return;
	try {
		window.history.replaceState(null, '', '/');
	} catch {
	}
	onReady();
}

function abortUiSwitch(): void {
	uiSwitchGeneration += 1;
	uiSwitchInFlight = false;
	hideUiSwitchSplash();
}

function navigateRootForUiSwitch(): void {
	uiSwitchInFlight = false;
	closeCachedKeyvalDb();
	postReloadSignal('/');
	try {
		if (typeof window.location.replace === 'function') {
			window.location.replace('/');
		} else {
			window.location.reload();
		}
	} catch (err) {
		hideUiSwitchSplash();
		throw err;
	}
}

export function switchUiMode(target: UiMode | 'pakki-standalone'): void {
	if (typeof window === 'undefined' || uiSwitchInFlight) return;
	const generation = ++uiSwitchGeneration;
	uiSwitchInFlight = true;
	const isCancelled = () => generation !== uiSwitchGeneration || !uiSwitchInFlight;
	const finish = () => {
		if (isCancelled()) return;
		const runReset = uiSwitchHistoryRewindHook ?? defaultResetHistoryForUiSwitch;
		try {
			runReset(() => {
				if (isCancelled()) return;
				navigateRootForUiSwitch();
			}, isCancelled);
		} catch (err) {
			if (generation === uiSwitchGeneration) {
				abortUiSwitch();
			}
			throw err;
		}
	};
	try {
		const normalized = normalizeUiMode(target);
		pakkiStorage.removeItem('ui_temp');
		pakkiStorage.setItem('ui', normalized);
		if (normalized === 'default' || normalized === 'deck') {
			pakkiStorage.removeItem('pakkiBootTheme');
			try {
				window.navigator?.serviceWorker?.controller?.postMessage({
					msg: 'clearBootPrefetch',
					deleteDescriptor: true,
				});
			} catch {
			}
			void idbDel(SW_BOOT_DESCRIPTOR_IDB_KEY).catch(() => {});
		}
		showUiSwitchSplash(normalized, () => {
			if (generation === uiSwitchGeneration) {
				uiSwitchGeneration += 1;
				uiSwitchInFlight = false;
			}
		});
		if (hasPendingLegacyDeviceSync()) {
			void flushLegacyDeviceSync().finally(finish);
			return;
		}
		finish();
	} catch (err) {
		abortUiSwitch();
		throw err;
	}
}

let refreshInstanceInFlight: Promise<Misskey.entities.MetaDetailed> | null = null;
let refreshAccountInFlight: Promise<AccountWithToken | null> | null = null;
let refreshEmojisInFlight: Promise<Misskey.entities.EmojiSimple[]> | null = null;

export async function refreshInstanceIfStale(
	forceOrOptions: boolean | { force?: boolean; background?: boolean; signal?: AbortSignal } = false,
): Promise<Misskey.entities.MetaDetailed> {
	const force = typeof forceOrOptions === 'boolean' ? forceOrOptions : Boolean(forceOrOptions.force);
	const signal = typeof forceOrOptions === 'object' ? forceOrOptions.signal : undefined;
	const fetchedAt = Number.parseInt(pakkiStorage.getItem('instanceApiFetchedAt') ?? '0', 10) || 0;
	if (!force && fetchedAt > 0 && Date.now() - fetchedAt < 1000 * 60 * 60 && currentInstance.version) {
		return currentInstance;
	}
	if (!force && refreshInstanceInFlight) return refreshInstanceInFlight;
	const pending = (async () => {
		try {
			const { res, parsed } = await fetchJsonWithRetry(
				`${apiUrl}/meta`,
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ detail: true }),
					signal,
					priority: 'low' as const,
				},
				{
					timeoutMs: BACKGROUND_API_TIMEOUT_MS,
					retryable: false,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);
			if (res.ok && parsed.kind === 'json') {
				if (parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)) {
					setInstance(parsed.data as Misskey.entities.MetaDetailed);
				}
			} else if (parsed.kind === 'invalid-json' || (res.status === 200 && parsed.kind !== 'json')) {
				recordApiResponseParseFailure('meta', res.status, 'invalid_json');
			}
		} catch {
		}
		return currentInstance;
	})().finally(() => {
		if (refreshInstanceInFlight === pending) refreshInstanceInFlight = null;
	});
	if (!force) refreshInstanceInFlight = pending;
	return pending;
}

export async function refreshCurrentAccount(options?: { background?: boolean; signal?: AbortSignal }): Promise<AccountWithToken | null> {
	if (isSigningOut() || !currentAccount?.token) return null;
	if (refreshAccountInFlight) return refreshAccountInFlight;
	const expectedId = currentAccount.id;
	const expectedToken = currentAccount.token;
	const pending = (async () => {
		try {
			const res = await fetchWithTimeout(
				`${apiUrl}/i`,
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ i: expectedToken }),
					signal: options?.signal,
					priority: 'low' as const,
				},
				BACKGROUND_API_TIMEOUT_MS,
				(input, init) => window.fetch(input, init),
			);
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
	})().finally(() => {
		if (refreshAccountInFlight === pending) refreshAccountInFlight = null;
	});
	refreshAccountInFlight = pending;
	return pending;
}

async function hydrateCustomEmojisStorageOnly(): Promise<string | null> {
	const [idbEmojis, idbLastAt, idbEtag] = await Promise.all([
		idbGet('emojis').catch(() => undefined),
		idbGet('lastEmojisFetchedAt').catch(() => undefined),
		idbGet('emojisEtag').catch(() => undefined),
	]);
	let cached: Misskey.entities.EmojiSimple[] | null = Array.isArray(idbEmojis) ? idbEmojis : null;
	let lastAt = typeof idbLastAt === 'number' ? idbLastAt : 0;
	if (!cached || cached.length === 0) {
		const legacy = pakkiStorage.getItemAsJson<Misskey.entities.EmojiSimple[]>('emojis');
		if (Array.isArray(legacy) && legacy.length > 0) {
			cached = legacy;
			lastAt = Number.parseInt(pakkiStorage.getItem('lastEmojisFetchedAt') ?? '0', 10) || 0;
			pakkiStorage.removeItem('emojis');
			pakkiStorage.removeItem('lastEmojisFetchedAt');
			void idbSet('emojis', legacy).catch(() => {});
			if (lastAt > 0) void idbSet('lastEmojisFetchedAt', lastAt).catch(() => {});
		}
	}
	const cachedEtag = typeof idbEtag === 'string' && idbEtag.trim().length > 0 ? idbEtag.trim() : null;
	if (cached && cached.length > 0) {
		if (lastAt > lastEmojisValidatedAt) lastEmojisValidatedAt = lastAt;
		if (!emojisHydrated) {
			let hydrated = cached;
			const pendingEarly = preHydrationEmojiMutations.splice(0);
			for (const m of pendingEarly) hydrated = applyPakkiEmojiMutation(hydrated, m);
			emojisHydrated = true;
			hasAuthoritativeEmojiCatalog = true;
			applyCustomEmojisInMemory(hydrated);
			if (pendingEarly.length > 0) {
				if (hydrated.length === 0) {
					void idbSet('emojis', hydrated).catch(() => {});
					void idbDel('emojisEtag').catch(() => {});
					return null;
				}
				void idbSet('emojis', hydrated).catch(() => {
					void idbDel('emojisEtag').catch(() => {});
				});
			}
		}
	} else if (!emojisHydrated) {
		emojisHydrated = true;
		preHydrationEmojiMutations.length = 0;
	}
	return cachedEtag;
}

export async function hydrateCachedCustomEmojis(): Promise<boolean> {
	await hydrateCustomEmojisStorageOnly();
	return hasAuthoritativeEmojiCatalog && customEmojisList.length > 0;
}

export async function fetchCustomEmojisIfNeeded(
	force = false,
	options?: { foreground?: boolean },
): Promise<Misskey.entities.EmojiSimple[]> {
	if (!force && emojisHydrated && hasAuthoritativeEmojiCatalog && lastEmojisValidatedAt > 0 && Date.now() - lastEmojisValidatedAt < CUSTOM_EMOJIS_REFRESH_INTERVAL_MS) {
		return customEmojisList;
	}
	if (!force && refreshEmojisInFlight) return refreshEmojisInFlight;

	const gen = ++emojiFetchGeneration;
	const mutations: PakkiEmojiMutation[] = [];
	activeEmojiFetchMutations.add(mutations);

	const pending = (async () => {
		try {
			let cachedEtag: string | null = null;
			if (!force) {
				cachedEtag = await hydrateCustomEmojisStorageOnly();
				if (hasAuthoritativeEmojiCatalog && lastEmojisValidatedAt > 0 && Date.now() - lastEmojisValidatedAt < CUSTOM_EMOJIS_REFRESH_INTERVAL_MS) {
					return customEmojisList;
				}
			}

			const now = Date.now();
			const hasCached = hasAuthoritativeEmojiCatalog && customEmojisList.length > 0;
			const baselineFullAt = lastEmojisFullFetchedAt > 0
				? lastEmojisFullFetchedAt
				: (lastEmojisValidatedAt > 0 ? lastEmojisValidatedAt : now);
			const needsFullReconcile = emojisEtagDirty && (now - baselineFullAt) >= CUSTOM_EMOJIS_FULL_RECONCILE_INTERVAL_MS;
			const sendEtag = !force && hasCached && !needsFullReconcile ? cachedEtag : null;
			const { res, parsed } = await fetchJsonWithRetry(
				`${apiUrl}/emojis`,
				{
					method: 'GET',
					credentials: 'omit',
					cache: force ? 'reload' : sendEtag ? 'no-cache' : 'default',
					...(sendEtag ? { headers: { 'If-None-Match': sendEtag } } : {}),
					priority: options?.foreground ? 'auto' : 'low',
				},
				{
					timeoutMs: BACKGROUND_API_TIMEOUT_MS,
					retryable: false,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);
			if (gen !== emojiFetchGeneration) return customEmojisList;
			const nextEtag = res.headers?.get?.('etag') ?? sendEtag;
			if (res.status === 304) {
				if (hasCached) {
					const now = Date.now();
					lastEmojisValidatedAt = now;
					void idbSet('lastEmojisFetchedAt', now).catch(() => {});
					if (nextEtag && nextEtag !== cachedEtag) {
						void idbSet('emojisEtag', nextEtag).catch(() => {});
					}
				}
				return customEmojisList;
			}
			if (res.ok && parsed.kind === 'json') {
				const data = parsed.data as { emojis?: Misskey.entities.EmojiSimple[] } | null;
				if (data && Array.isArray(data.emojis)) {
					let nextEmojis = data.emojis;
					for (const m of mutations) {
						nextEmojis = applyPakkiEmojiMutation(nextEmojis, m);
					}
					hasAuthoritativeEmojiCatalog = true;
					lastEmojisFullFetchedAt = Date.now();
					emojisEtagDirty = mutations.length > 0;
					setCustomEmojis(nextEmojis, nextEmojis.length > 0 ? (nextEtag ?? null) : null, { updateValidatedAt: true });
				}
			} else if (parsed.kind === 'invalid-json' || (res.status === 200 && parsed.kind !== 'json')) {
				recordApiResponseParseFailure('emojis', res.status, 'invalid_json');
			}
		} catch {
		} finally {
			activeEmojiFetchMutations.delete(mutations);
		}
		return customEmojisList;
	})().finally(() => {
		if (refreshEmojisInFlight === pending) refreshEmojisInFlight = null;
	});
	refreshEmojisInFlight = pending;
	return pending;
}

export async function loadAuthAccountEntries(): Promise<StoredAuthEntry[]> {
	const state = (await idbGet(ACCOUNT_DEVICE_STATE_KEY)) as {
		accountTokens?: Record<string, string>;
		accountInfos?: Record<string, Misskey.entities.MeDetailed>;
	} | undefined;
	const legacy = await readLegacyStoredAccounts(idbGet, host);
	const known = getPref('accounts');
	const out: StoredAuthEntry[] = [];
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
			user: info ?? null,
			token: token ?? null,
		});
	}
	for (const leg of legacy) {
		const k = `${host}/${leg.id}`;
		if (seen.has(k)) continue;
		seen.add(k);
		const info = state?.accountInfos?.[k] ?? (currentAccount?.id === leg.id ? currentAccount : null);
		out.push({
			id: leg.id,
			host,
			username: info?.username ?? leg.id,
			user: info ?? null,
			token: leg.token,
		});
	}
	if (currentAccount && !out.some((x) => x.id === currentAccount?.id && x.host === host)) {
		out.unshift({
			id: currentAccount.id,
			host,
			username: currentAccount.username,
			user: currentAccount,
			token: currentAccount.token,
		});
	}
	return out;
}

export async function loadStoredAccounts(): Promise<PakkiStoredAccount[]> {
	const entries = await loadAuthAccountEntries();
	return entries.map((entry) => ({
		id: entry.id,
		host: entry.host,
		username: entry.username,
		name: entry.user?.name ?? null,
		avatarUrl: entry.user?.avatarUrl ?? null,
		isCurrent: Boolean(currentAccount && currentAccount.id === entry.id && entry.host === host),
		needsSignin: !entry.token,
	}));
}

export async function saveStoredAccountEntry(
	accountHost: string,
	me: Misskey.entities.MeDetailed,
	token: string,
): Promise<void> {
	const existingKnown = getPref('accounts');
	const filtered = existingKnown.filter(([h, u]) => !(h === accountHost && u.id === me.id));
	commitPref('accounts', [[accountHost, { id: me.id, username: me.username }], ...filtered]);

	const state = (await idbGet(ACCOUNT_DEVICE_STATE_KEY)) as {
		accountTokens?: Record<string, string>;
		accountInfos?: Record<string, Misskey.entities.MeDetailed>;
	} | undefined;
	const k = `${accountHost}/${me.id}`;
	await idbSet(ACCOUNT_DEVICE_STATE_KEY, {
		...(state ?? {}),
		accountTokens: { ...(state?.accountTokens ?? {}), [k]: token },
		accountInfos: { ...(state?.accountInfos ?? {}), [k]: me },
	});
}

export async function removeStoredAccount(accountHost: string, id: string): Promise<void> {
	const filtered = getPref('accounts').filter(([h, u]) => !(h === accountHost && u.id === id));
	commitPref('accounts', filtered);
	const state = (await idbGet(ACCOUNT_DEVICE_STATE_KEY)) as {
		accountTokens?: Record<string, string>;
		accountInfos?: Record<string, Misskey.entities.MeDetailed>;
	} | undefined;
	if (state) {
		const k = `${accountHost}/${id}`;
		const accountTokens = { ...(state.accountTokens ?? {}) };
		const accountInfos = { ...(state.accountInfos ?? {}) };
		delete accountTokens[k];
		delete accountInfos[k];
		await idbSet(ACCOUNT_DEVICE_STATE_KEY, { ...state, accountTokens, accountInfos });
	}
	if (accountHost === host) {
		clearNoteReactionOutboxForAccount(id);
		void purgeAccountTimelineSnapshots(host, id);
		const legacyAccounts = await idbGet('accounts');
		if (Array.isArray(legacyAccounts)) {
			const filteredLegacy = legacyAccounts.filter(
				(entry) => !(entry && typeof entry === 'object' && (entry as { id?: unknown }).id === id),
			);
			if (filteredLegacy.length !== legacyAccounts.length) {
				await idbSet('accounts', filteredLegacy);
			}
		}
	}
	if (currentAccount && currentAccount.id === id && accountHost === host) {
		setAccount(null);
		const remaining = await loadAuthAccountEntries();
		const fallback = remaining.find((entry) => entry.host === host && entry.id !== id && entry.token);
		if (fallback?.token) {
			await loginWithToken(fallback.token, '/');
		} else {
			postReloadSignal('/');
			window.location.href = '/';
		}
	}
}

export async function fetchAccountWithToken(token: string): Promise<Misskey.entities.MeDetailed> {
	const res = await window.fetch(`${apiUrl}/i`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ i: token }),
	});
	if (!res.ok) {
		throw new Error(`HTTP ${res.status}`);
	}
	return (await res.json()) as Misskey.entities.MeDetailed;
}

export async function loginWithToken(token: string, redirect?: string): Promise<void> {
	const me = await fetchAccountWithToken(token);
	if (isSigningOut()) return;
	setAccount({ ...me, token });
	await saveStoredAccountEntry(host, me, token);
	reloadPreferencesFromStorage();
	await hydrateLegacyAccountDeviceStore(me.id);
	const targetUrl = sanitizeSameOriginPath(redirect);
	postReloadSignal(targetUrl);
	if (targetUrl) {
		window.location.href = targetUrl;
	} else {
		window.location.reload();
	}
}

export async function switchStoredAccount(
	accountHost: string,
	id: string,
	needsSignin?: boolean,
	username?: string,
): Promise<void> {
	if (needsSignin || accountHost !== host) {
		window.location.href = username ? `/signin?username=${encodeURIComponent(username)}` : '/signin';
		return;
	}
	const state = (await idbGet(ACCOUNT_DEVICE_STATE_KEY)) as { accountTokens?: Record<string, string> } | undefined;
	const legacy = await readLegacyStoredAccounts(idbGet, host);
	const token = state?.accountTokens?.[`${accountHost}/${id}`] ?? legacy.find((a) => a.id === id)?.token;
	if (!token) {
		window.location.href = '/signin';
		return;
	}
	await loginWithToken(token);
}

export async function clearClientCache(): Promise<void> {
	pakkiStorage.removeItem('emojis');
	pakkiStorage.removeItem('lastEmojisFetchedAt');
	pakkiStorage.removeItem('instance');
	pakkiStorage.removeItem('instanceApiFetchedAt');
	await Promise.all([
		idbDel('emojis').catch(() => {}),
		idbDel('lastEmojisFetchedAt').catch(() => {}),
		idbDel('emojisEtag').catch(() => {}),
		clearAllTimelineSnapshots().catch(() => {}),
	]);
	if (typeof window !== 'undefined' && 'caches' in window) {
		try {
			const keys = await window.caches.keys();
			await Promise.all(keys.map((k) => window.caches.delete(k)));
		} catch {
		}
	}
	window.location.reload();
}

type ServerContextData = {
	note?: Misskey.entities.Note;
	user?: Misskey.entities.UserDetailed;
	clip?: Misskey.entities.Clip;
};

let parsedServerContext: ServerContextData | null | undefined;

function readServerContext(): ServerContextData | null {
	if (parsedServerContext !== undefined) return parsedServerContext;
	if (typeof window === 'undefined') {
		parsedServerContext = null;
		return null;
	}
	const el = window.document.getElementById('misskey_clientCtx');
	parsedServerContext = parseJsonObject<ServerContextData>(el?.textContent ?? null);
	return parsedServerContext;
}

export function getServerContextNote(noteId: string): Misskey.entities.Note | null {
	const ctx = readServerContext();
	return ctx?.note?.id === noteId ? ctx.note : null;
}

export function getServerContextUser(username: string, acctHost: string | null): Misskey.entities.UserDetailed | null {
	const ctx = readServerContext();
	if (!ctx?.user) return null;
	const sameUsername = ctx.user.username.toLowerCase() === username.toLowerCase();
	const userHost = ctx.user.host ?? null;
	const sameHost = (userHost ?? '').toLowerCase() === (acctHost ?? '').toLowerCase();
	return sameUsername && sameHost ? ctx.user : null;
}

export function getServerContextClip(clipId: string): Misskey.entities.Clip | null {
	const ctx = readServerContext();
	return ctx?.clip?.id === clipId ? ctx.clip : null;
}

export function recordClientVersion(current: string): boolean {
	// Older Pakki builds only cached the instance version.
	const previous = pakkiStorage.getItem('lastVersion') ?? pakkiStorage.getItem('v');
	pakkiStorage.setItem('lastVersion', current);
	return previous != null && previous !== current && validate(previous) && validate(current)
		&& compareVersions(current, previous) > 0;
}

export { version as PAKKI_VERSION };
