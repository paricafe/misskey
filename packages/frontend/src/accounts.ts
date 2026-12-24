/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { apiUrl, host } from '@@/js/config.js';
import { PARI_CLIENT_HEADER, resolvePariClientHeader } from '@@/js/client-telemetry.js';
import { fetchWithRetry, parseJsonResponseSafe } from '@@/js/network.js';
import { clearNoteReactionOutboxForAccount } from '@@/js/note-reaction-outbox.js';
import {
	invalidateTimelineSnapshotSession,
	purgeAccountTimelineSnapshots,
} from '@@/js/timeline-snapshot-cache.js';
import { ACCOUNT_DEVICE_STATE_KEY, readLegacyStoredAccounts } from '@@/js/stored-accounts.js';
import { get, del } from '@/utility/idb-proxy.js';
import type { MenuItem } from '@/types/menu.js';
import { showSuspendedDialog } from '@/utility/show-suspended-dialog.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { waiting, popup, popupMenu, success, alert } from '@/os.js';
import { clearClassicSwBootDescriptor } from '@/utility/boot-timeline-prefetch.js';
import { unisonReload, reloadChannel } from '@/utility/unison-reload.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { $i } from '@/i.js';
import { signout } from '@/signout.js';
import { isSigningOut } from '@/signout-state.js';

type AccountWithToken = Misskey.entities.MeDetailed & { token: string };

export async function initializeAccountStorage() {
	await store.ready;
	const state = await get(ACCOUNT_DEVICE_STATE_KEY);
	const rawLegacy = await get('accounts');
	const legacyAccounts = rawLegacy !== undefined
		? await readLegacyStoredAccounts(async () => rawLegacy, host)
		: [];
	const knownIds = new Set(prefer.s.accounts.filter(([accountHost]) => accountHost === host).map(([, user]) => user.id));
	const missingLegacyEntries = legacyAccounts
		.filter(account => state?.accountTokens == null || knownIds.has(account.id))
		.map(account => [host + '/' + account.id, account.token] as const)
		.filter(([key]) => !Object.hasOwn(store.s.accountTokens, key));
	if (state?.accountTokens == null || missingLegacyEntries.length > 0) {
		await store.set('accountTokens', {
			...Object.fromEntries(missingLegacyEntries),
			...store.s.accountTokens,
		});
	}
	if (state?.accountHost !== host) await store.set('accountHost', host);
	if (rawLegacy !== undefined) {
		await del('accounts');
	}
}

export async function getAccounts(): Promise<{
	host: string;
	id: Misskey.entities.User['id'];
	username: Misskey.entities.User['username'];
	user?: Misskey.entities.MeDetailed | null;
	token: string | null;
}[]> {
	const tokens = store.s.accountTokens;
	const accountInfos = store.s.accountInfos;
	const accounts = prefer.s.accounts;
	return accounts.map(([host, user]) => ({
		host,
		id: user.id,
		username: user.username,
		user: accountInfos[host + '/' + user.id],
		token: tokens[host + '/' + user.id] ?? null,
	}));
}

async function addAccount(host: string, user: Misskey.entities.MeDetailed, token: AccountWithToken['token']) {
	await store.set('accountTokens', { ...store.s.accountTokens, [host + '/' + user.id]: token });
	await store.set('accountInfos', { ...store.s.accountInfos, [host + '/' + user.id]: user });
	if (!prefer.s.accounts.some(x => x[0] === host && x[1].id === user.id)) {
		prefer.commit('accounts', [...prefer.s.accounts, [host, { id: user.id, username: user.username }]]);
	}
}

export async function removeAccount(accountHost: string, id: AccountWithToken['id']) {
	if (accountHost === host) {
		clearNoteReactionOutboxForAccount(id);
		void purgeAccountTimelineSnapshots(host, id);
	}
	const tokens = JSON.parse(JSON.stringify(store.s.accountTokens));
	delete tokens[accountHost + '/' + id];
	await store.set('accountTokens', tokens);
	const accountInfos = JSON.parse(JSON.stringify(store.s.accountInfos));
	delete accountInfos[accountHost + '/' + id];
	await store.set('accountInfos', accountInfos);

	prefer.commit('accounts', prefer.s.accounts.filter(x => x[0] !== accountHost || x[1].id !== id));
}

const isAccountDeleted = Symbol('isAccountDeleted');

async function fetchAccount(
	token: string,
	id?: string,
	forceShowDialog?: boolean,
	options?: { background?: boolean; signal?: AbortSignal },
): Promise<Misskey.entities.MeDetailed> {
	const response = await fetchWithRetry(
		`${apiUrl}/i`,
		{
			method: 'POST',
			body: JSON.stringify({
				i: token,
			}),
			headers: {
				'Content-Type': 'application/json',
				...(token ? { [PARI_CLIENT_HEADER]: resolvePariClientHeader('classic') } : {}),
			},
			signal: options?.signal,
			...(options?.background ? { priority: 'low' as const } : {}),
		},
		{
			timeoutMs: 15_000,
			retryable: true,
			maxRetries: 1,
			fetchImpl: (input, init) => window.fetch(input, init),
		},
	);
	if (response.status >= 500 && response.status < 600) {
		throw response;
	}
	const parsed = await parseJsonResponseSafe(response);
	if (parsed.kind !== 'json' || !parsed.data || typeof parsed.data !== 'object') {
		throw response;
	}
	const res = parsed.data as Misskey.entities.MeDetailed | { error: Record<string, any> };
	if ('error' in res) {
		if (res.error.id === 'a8c724b3-6e9c-4b46-b1a8-bc3ed6258370') {
			if (forceShowDialog || $i && (token === $i.token || id === $i.id)) {
				await showSuspendedDialog();
			}
		} else if (res.error.id === 'e5b3b9f0-2b8f-4b9f-9c1f-8c5c1b2e1b1a') {
			if (forceShowDialog || $i && (token === $i.token || id === $i.id)) {
				await alert({
					type: 'error',
					title: i18n.ts.accountDeleted,
					text: i18n.ts.accountDeletedDescription,
				});
			}
		} else if (res.error.id === 'b0a7f5f8-dc2f-4171-b91f-de88ad238e14') {
			if (forceShowDialog || $i && (token === $i.token || id === $i.id)) {
				await alert({
					type: 'error',
					title: i18n.ts.tokenRevoked,
					text: i18n.ts.tokenRevokedDescription,
				});
			}
		} else {
			await alert({
				type: 'error',
				title: i18n.ts.failedToFetchAccountInformation,
				text: JSON.stringify(res.error),
			});
		}

		throw isAccountDeleted;
	}

	return normalizeAccountNotificationUnread(res);
}

function normalizeAccountNotificationUnread<T extends Partial<Misskey.entities.MeDetailed>>(accountData: T): T {
	if (typeof accountData.unreadNonDirectNotificationsCount === 'number') {
		const count = Math.max(0, accountData.unreadNonDirectNotificationsCount);
		return {
			...accountData,
			unreadNotificationsCount: count,
			hasUnreadNotification: count > 0,
		};
	}
	if (typeof accountData.unreadNotificationsCount === 'number') {
		return {
			...accountData,
			unreadNonDirectNotificationsCount: Math.max(0, accountData.unreadNotificationsCount),
		};
	}
	return accountData;
}

function readPersistedAccount(): { id: string; token: string | null } | null {
	const raw = miLocalStorage.getItem('account');
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as { id?: unknown; token?: unknown } | null;
		if (typeof parsed?.id !== 'string') return null;
		return {
			id: parsed.id,
			token: typeof parsed.token === 'string' ? parsed.token : null,
		};
	} catch {
		return null;
	}
}

function canWriteCurrentAccount(expectedId: string, expectedToken: string): boolean {
	if (isSigningOut() || !$i || $i.id !== expectedId || $i.token !== expectedToken) {
		return false;
	}
	const persisted = readPersistedAccount();
	return persisted !== null && persisted.id === expectedId && persisted.token === expectedToken;
}

export function replaceCurrentAccountData(accountData: Misskey.entities.MeDetailed) {
	if (!$i || !canWriteCurrentAccount($i.id, $i.token)) return;
	const normalized = normalizeAccountNotificationUnread(accountData);
	const token = $i.token;
	for (const key of Object.keys($i)) {
		if (key !== 'token' && !Object.prototype.hasOwnProperty.call(normalized, key)) {
			delete $i[key as keyof typeof $i];
		}
	}
	for (const [key, value] of Object.entries(normalized)) {
		const typedKey = key as keyof typeof normalized;
		if (($i[typedKey] as unknown) !== value) {
			($i[typedKey] as any) = value;
		}
	}
	if ($i.token !== token) {
		$i.token = token;
	}
	store.set('accountInfos', { ...store.s.accountInfos, [host + '/' + $i.id]: $i });
	miLocalStorage.setItem('account', JSON.stringify($i));
}

let notificationReadVersion = 0;
let notificationUnreadVersion = 0;

export function clearUnreadNotifications() {
	notificationReadVersion += 1;
	updateCurrentAccount({
		hasUnreadNotification: false,
		unreadNotificationsCount: 0,
	});
}

export function updateCurrentAccount(accountData: Partial<Misskey.entities.MeDetailed>) {
	const normalized = normalizeAccountNotificationUnread(accountData);
	if (normalized.hasUnreadNotification === true) {
		notificationUnreadVersion += 1;
	} else if (normalized.hasUnreadNotification === false) {
		notificationReadVersion += 1;
	}
	if (!$i || !canWriteCurrentAccount($i.id, $i.token)) return;
	let changed = false;
	for (const [key, value] of Object.entries(normalized)) {
		const typedKey = key as keyof typeof normalized;
		if (($i[typedKey] as unknown) !== value) {
			($i[typedKey] as any) = value;
			changed = true;
		}
	}
	if (!changed) return;

	store.set('accountInfos', { ...store.s.accountInfos, [host + '/' + $i.id]: $i });

	miLocalStorage.setItem('account', JSON.stringify($i));
}

let refreshAccountInFlight: Promise<void> | null = null;

export async function refreshCurrentAccount(options?: { background?: boolean; signal?: AbortSignal }) {
	if (!$i || isSigningOut()) return;
	if (refreshAccountInFlight) return refreshAccountInFlight;
	const me = $i;
	const expectedId = me.id;
	const expectedToken = me.token;
	const hadPersistedAccount = readPersistedAccount() !== null;
	const canCommitAccountRefresh = () => {
		if (isSigningOut() || !$i || $i.id !== expectedId || $i.token !== expectedToken) {
			return false;
		}
		if (hadPersistedAccount) {
			const persisted = readPersistedAccount();
			return persisted !== null && persisted.id === expectedId && persisted.token === expectedToken;
		}
		return true;
	};
	const readVersionAtStart = notificationReadVersion;
	const unreadVersionAtStart = notificationUnreadVersion;
	const pending = fetchAccount(expectedToken, expectedId, undefined, options).then((accountData) => {
		if (!canCommitAccountRefresh()) return;
		if (notificationReadVersion !== readVersionAtStart && notificationUnreadVersion === unreadVersionAtStart) {
			replaceCurrentAccountData({
				...accountData,
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				unreadNonDirectNotificationsCount: 0,
			});
			return;
		}
		if (notificationUnreadVersion !== unreadVersionAtStart && $i?.hasUnreadNotification) {
			const nextCount = Math.max(accountData.unreadNotificationsCount, $i.unreadNotificationsCount);
			replaceCurrentAccountData({
				...accountData,
				hasUnreadNotification: true,
				unreadNotificationsCount: nextCount,
				unreadNonDirectNotificationsCount: nextCount,
			});
			return;
		}
		replaceCurrentAccountData(accountData);
	}).catch(async reason => {
		if (!canCommitAccountRefresh()) return;
		if (reason === isAccountDeleted) {
			await removeAccount(host, me.id);
			if (!canCommitAccountRefresh()) return;
			const nextToken = Object.entries(store.s.accountTokens).find(([key]) => key.startsWith(host + '/'))?.[1];
			if (nextToken) {
				await login(nextToken, undefined, canCommitAccountRefresh);
			} else {
				await signout();
			}
		}
	}).finally(() => {
		if (refreshAccountInFlight === pending) {
			refreshAccountInFlight = null;
		}
	});
	refreshAccountInFlight = pending;
	return pending;
}

export async function login(token: AccountWithToken['token'], redirect?: string, canCommit?: () => boolean) {
	const showing = ref(true);
	const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkWaitingDialog.vue')), {
		success: false,
		showing: showing,
	}, {
		closed: () => dispose(),
	});

	let me: Misskey.entities.MeDetailed;
	try {
		me = await fetchAccount(token, undefined, true);
		if (isSigningOut() || (canCommit && !canCommit())) {
			showing.value = false;
			return;
		}
		await addAccount(host, me, token);
	} catch (reason) {
		showing.value = false;
		throw reason;
	}

	if (isSigningOut() || (canCommit && !canCommit())) {
		showing.value = false;
		return;
	}

	invalidateTimelineSnapshotSession();
	await clearClassicSwBootDescriptor();
	if (isSigningOut() || (canCommit && !canCommit())) {
		showing.value = false;
		return;
	}
	miLocalStorage.setItem('account', JSON.stringify({
		...me,
		token,
	}));

	if (redirect) {
		reloadChannel.postMessage(null);
		window.location.href = redirect;
		return;
	}

	unisonReload();
}

export async function switchAccount(accountHost: string, id: string) {
	if (accountHost !== host) throw new Error('Cannot sign in to an account from another host');
	const token = store.s.accountTokens[accountHost + '/' + id];
	if (token) {
		login(token);
	} else {
		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSigninDialog.vue')), {}, {
			done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
				await store.set('accountTokens', { ...store.s.accountTokens, [host + '/' + res.id]: res.i });
				login(res.i);
			},
			closed: () => {
				dispose();
			},
		});
	}
}

export async function getAccountMenu(opts: {
	includeCurrentAccount?: boolean;
	withExtraOperation: boolean;
	active?: Misskey.entities.User['id'];
	onChoose?: (account: Misskey.entities.MeDetailed) => void;
}) {
	if ($i == null) throw new Error('No current account');
	const me = $i;

	const callback = opts.onChoose;

	function createItem(host: string, id: Misskey.entities.User['id'], username: Misskey.entities.User['username'], account: Misskey.entities.MeDetailed | null | undefined, token: string | null): MenuItem {
		if (account) {
			return {
				type: 'user' as const,
				user: account,
				active: opts.active != null ? opts.active === id : false,
				action: async () => {
					if (callback) {
						callback(account);
					} else {
						switchAccount(host, id);
					}
				},
			};
		} else if (token != null) {
			return {
				type: 'button' as const,
				text: username,
				active: opts.active != null ? opts.active === id : false,
				action: async () => {
					if (callback) {
						fetchAccount(token, id).then(account => {
							callback(account);
						});
					} else {
						switchAccount(host, id);
					}
				},
			};
		} else {
			return {
				type: 'button' as const,
				text: username,
				active: opts.active != null ? opts.active === id : false,
				action: async () => {
					const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSigninDialog.vue')), {
						initialUsername: username,
					}, {
						done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
							await store.set('accountTokens', { ...store.s.accountTokens, [host + '/' + res.id]: res.i });

							if (callback) {
								fetchAccount(res.i, id).then(account => {
									callback(account);
								});
							} else {
								switchAccount(host, id);
							}
						},
						closed: () => {
							dispose();
						},
					});
				},
			};
		}
	}

	const menuItems: MenuItem[] = [];

	const accountItems = (await getAccounts().then(accounts => accounts.filter(x => x.host === host && x.id !== me.id))).map(a => createItem(a.host, a.id, a.username, a.user, a.token));

	if (opts.withExtraOperation) {
		menuItems.push({
			type: 'link',
			text: i18n.ts.profile,
			to: `/@${$i.username}`,
			avatar: $i,
		}, {
			type: 'divider',
		});

		if (opts.includeCurrentAccount) {
			menuItems.push(createItem(host, $i.id, $i.username, $i, $i.token));
		}

		menuItems.push(...accountItems);

		menuItems.push({
			type: 'parent',
			icon: 'ti ti-plus',
			text: i18n.ts.addAccount,
			children: [{
				text: i18n.ts.existingAccount,
				action: () => {
					getAccountWithSigninDialog().then(res => {
						if (res != null) {
							success();
						}
					});
				},
			}, {
				text: i18n.ts.createAccount,
				action: () => {
					getAccountWithSignupDialog().then(res => {
						if (res != null) {
							switchAccount(host, res.id);
						}
					});
				},
			}],
		}, {
			type: 'link',
			icon: 'ti ti-users',
			text: i18n.ts.manageAccounts,
			to: '/settings/accounts',
		});
	} else {
		if (opts.includeCurrentAccount) {
			menuItems.push(createItem(host, $i.id, $i.username, $i, $i.token));
		}

		menuItems.push(...accountItems);
	}

	return menuItems;
}

export function getAccountWithSigninDialog(): Promise<{ id: string, token: string } | null> {
	return new Promise((resolve) => {
		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSigninDialog.vue')), {}, {
			done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
				const user = await fetchAccount(res.i, res.id, true);
				await addAccount(host, user, res.i);
				resolve({ id: res.id, token: res.i });
			},
			cancelled: () => {
				resolve(null);
			},
			closed: () => {
				dispose();
			},
		});
	});
}

export function getAccountWithSignupDialog(): Promise<{ id: string, token: string } | null> {
	return new Promise((resolve) => {
		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSignupDialog.vue')), {}, {
			done: async (res: Misskey.entities.SignupResponse) => {
				const user = JSON.parse(JSON.stringify(res));
				delete user.token;
				await addAccount(host, user, res.token);
				resolve({ id: res.id, token: res.token });
			},
			cancelled: () => {
				resolve(null);
			},
			closed: () => {
				dispose();
			},
		});
	});
}
