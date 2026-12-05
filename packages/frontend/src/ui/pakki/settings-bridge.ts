/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, isRef, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import { qrcode } from 'etiket/qr';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import { hostname, instanceName as configInstanceName, isSafeMode, langs, port, ui } from '@@/js/config.js';
import { filterSettingsSearchIndexForPakki, isPakkiLockedPrefKey } from '@pakki/core/pakki-locks.js';
import type {
	PakkiAccountDetails,
	PakkiPushNotificationStatus,
	PakkiSettingsAnchor,
	PakkiSettingsHostBridge,
	PakkiSettingsSearchIndexItem,
} from '@pakki/core/settings-context.js';
import {
	getAccountWithSigninDialog,
	getAccountWithSignupDialog,
	getAccounts,
	removeAccount,
	replaceCurrentAccountData,
	switchAccount,
	updateCurrentAccount,
} from '@/accounts.js';
import { globalEvents } from '@/events.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { navbarItemDef } from '@/navbar.js';
import * as os from '@/os.js';
import { prefer } from '@/preferences.js';
import { getInitialPrefValue } from '@/preferences/manager.js';
import type { PREF, ValueOf } from '@/preferences/manager.js';
import {
	cloudBackup,
	deleteCloudBackup,
	enableAutoBackup,
	getPreferencesProfileMenu,
	listCloudBackups,
} from '@/preferences/utility.js';
import { signout } from '@/signout.js';
import { store } from '@/store.js';
import { hideAllTips, resetAllTips } from '@/tips.js';
import { isPakkiUiMode } from '@/ui/ui-modes.js';
import { claimAchievement } from '@/utility/achievements.js';
import type { ACHIEVEMENT_TYPES } from '@/utility/achievements.js';
import { deepClone } from '@/utility/clone.js';
import { confetti } from '@/utility/confetti.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { encodePushSubscriptionKey } from '@/utility/encode-push-subscription-key.js';
import { genSearchIndexes } from '@/utility/inapp-search.js';
import { isDeviceDarkmode } from '@/utility/is-device-darkmode.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { qrOptions } from '@/utility/qr-code.js';
import { suggestReload } from '@/utility/reload-suggest.js';
import {
	enableStoragePersistence,
	getStoragePersistenceStatusRef,
	skipStoragePersistence,
	storagePersistenceSupported,
} from '@/utility/storage.js';
import { unisonReload } from '@/utility/unison-reload.js';
import type { WatermarkLayers, WatermarkPreset } from '@/utility/watermark/WatermarkRenderer.js';
import type { ImageFrameParams, ImageFramePreset } from '@/utility/image-frame-renderer/ImageFrameRenderer.js';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
	const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
	const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
	const rawData = window.atob(base64);
	const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
	for (let i = 0; i < rawData.length; ++i) {
		outputArray[i] = rawData.charCodeAt(i);
	}
	return outputArray;
}

function loadSampleImage(): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = (err) => reject(err);
		img.src = '/client-assets/sample/3-2.jpg';
	});
}

function createSyntheticPointerEvent(anchor: { pageX: number; pageY: number }): PointerEvent {
	return new PointerEvent('contextmenu', {
		bubbles: true,
		cancelable: true,
		clientX: anchor.pageX - window.scrollX,
		clientY: anchor.pageY - window.scrollY,
	});
}

let smashCount = 0;
let smashTimer: number | undefined;

export type FrontendPakkiSettingsBridgeHandle = {
	bridge: PakkiSettingsHostBridge;
	dispose: () => void;
};

export function createFrontendPakkiSettingsBridge(): FrontendPakkiSettingsBridgeHandle {
	const isPakkiUi = isPakkiUiMode(ui);
	const snapshotAccount = (): PakkiAccountDetails | null => {
		if (!$i) return null;
		return {
			...$i,
			mutedWords: $i.mutedWords as ReadonlyArray<string | string[]>,
			hardMutedWords: $i.hardMutedWords as ReadonlyArray<string | string[]>,
		};
	};

	let cachedAccount: PakkiAccountDetails | null = snapshotAccount();
	const accountListeners = new Set<() => void>();
	const metaListeners = new Map<string, Set<() => void>>();

	const notifyAccountListeners = () => {
		cachedAccount = snapshotAccount();
		for (const listener of [...accountListeners]) {
			listener();
		}
	};

	const notifyMetaListeners = (key: string) => {
		const set = metaListeners.get(key);
		if (!set) return;
		for (const listener of [...set]) {
			listener();
		}
	};

	const stopAccountWatch = $i
		? watch(() => $i, () => {
			notifyAccountListeners();
		}, { deep: true })
		: null;

	let cachedSearchIndexPromise: Promise<readonly PakkiSettingsSearchIndexItem[]> | null = null;

	const getNavbarItemsMap = (): Readonly<Record<string, { title: string; icon: string }>> => {
		const mapped: Record<string, { title: string; icon: string }> = {};
		for (const [k, def] of Object.entries(navbarItemDef)) {
			mapped[k] = { title: def.title, icon: def.icon };
		}
		return mapped;
	};

	const bridge: PakkiSettingsHostBridge = {
		prefs: {
			get: <T = unknown>(key: string): T => prefer.s[key as keyof PREF] as unknown as T,
			commit: (key: string, value: unknown) => {
				prefer.commit(key as keyof PREF, value as ValueOf<keyof PREF>);
			},
			reset: (key: string) => {
				const prefKey = key as keyof PREF;
				prefer.commit(prefKey, getInitialPrefValue(prefKey));
			},
			getDefault: <T = unknown>(key: string): T => getInitialPrefValue(key as keyof PREF) as unknown as T,
			subscribe: (key: string, listener: () => void) => {
				const refVal = prefer.r[key as keyof PREF];
				if (!isRef(refVal)) return () => {};
				return watch(refVal, () => {
					listener();
				}, { deep: true });
			},
			isLocked: (key: string) => isPakkiUi && isPakkiLockedPrefKey(key),
			getMeta: (key: string) => {
				const k = key as keyof PREF;
				return {
					isAccountOverrided: prefer.isAccountOverrided(k),
					isSyncEnabled: prefer.isSyncEnabled(k),
				};
			},
			subscribeMeta: (key: string, listener: () => void) => {
				let set = metaListeners.get(key);
				if (!set) {
					set = new Set();
					metaListeners.set(key, set);
				}
				set.add(listener);
				return () => {
					set?.delete(listener);
					if (set && set.size === 0) {
						metaListeners.delete(key);
					}
				};
			},
			setAccountOverride: (key: string, enabled: boolean) => {
				const k = key as keyof PREF;
				if (enabled) {
					prefer.setAccountOverride(k);
				} else {
					prefer.clearAccountOverride(k);
				}
				notifyMetaListeners(key);
			},
			setSyncEnabled: async (key: string, enabled: boolean) => {
				const k = key as keyof PREF;
				if (enabled) {
					const res = await prefer.enableSync(k);
					notifyMetaListeners(key);
					return res == null ? true : res.enabled;
				}
				prefer.disableSync(k);
				notifyMetaListeners(key);
				return false;
			},
			openPerPrefMenu: (key: string, anchor: PakkiSettingsAnchor, isContextMenu = false) => {
				const k = key as keyof PREF;
				const menu = prefer.getPerPrefMenu(k);
				const pollId = window.setInterval(() => {
					notifyMetaListeners(key);
				}, 150);
				const finish = () => {
					window.clearInterval(pollId);
					notifyMetaListeners(key);
				};
				if (isContextMenu && anchor && !(anchor instanceof HTMLElement)) {
					void os.contextMenu(menu, createSyntheticPointerEvent(anchor)).finally(finish);
				} else {
					const el = anchor instanceof HTMLElement ? anchor : null;
					void os.popupMenu(menu, el).finally(finish);
				}
			},
			openProfileMenu: (anchor: HTMLElement | null) => {
				void os.popupMenu(getPreferencesProfileMenu(), anchor);
			},
			enableAutoBackup: async () => {
				await enableAutoBackup();
			},
			forceCloudBackup: async () => {
				await cloudBackup();
			},
			listCloudBackups: async () => {
				return await listCloudBackups();
			},
			deleteCloudBackup: async (name: string) => {
				await deleteCloudBackup(name);
			},
		},
		store: {
			get: <T = unknown>(key: string): T => store.s[key as keyof typeof store.s] as unknown as T,
			set: async (key: string, value: unknown) => {
				await store.set(key as keyof typeof store.s, value as never);
			},
			subscribe: (key: string, listener: () => void) => {
				const refVal = store.r[key as keyof typeof store.r];
				if (!isRef(refVal)) return () => {};
				return watch(refVal, () => {
					listener();
				}, { deep: true });
			},
		},
		account: {
			get: () => cachedAccount,
			subscribe: (listener: () => void) => {
				accountListeners.add(listener);
				return () => {
					accountListeners.delete(listener);
				};
			},
			updateLocally: (patch) => {
				updateCurrentAccount(patch as Partial<Misskey.entities.MeDetailed>);
				notifyAccountListeners();
			},
			replaceLocally: (next) => {
				replaceCurrentAccountData(next);
				notifyAccountListeners();
			},
		},
		instanceInfo: {
			get name() {
				return instance.name ?? configInstanceName;
			},
			hostname,
			port,
			get enableEmail() {
				return Boolean(instance.enableEmail);
			},
			get enableUrlPreview() {
				return Boolean(instance.enableUrlPreview);
			},
			get federation() {
				return instance.federation;
			},
			get swPublickey() {
				return instance.swPublickey ?? null;
			},
		},
		isPakkiUi,
		isSafeMode,
		langs: langs.map(([code, name]) => [code ?? '', name ?? ''] as const),
		get navbarItems() {
			return getNavbarItemsMap();
		},
		loadSettingsSearchIndex: () => {
			if (!cachedSearchIndexPromise) {
				cachedSearchIndexPromise = import('search-index:settings').then(({ searchIndexes }) => {
					const indexed = genSearchIndexes(searchIndexes);
					return isPakkiUi ? filterSettingsSearchIndexForPakki(indexed) : indexed;
				});
			}
			return cachedSearchIndexPromise;
		},
		suggestReload: () => {
			suggestReload();
		},
		unisonReload: (path?: string) => {
			unisonReload(path);
		},
		signout: async (showWaiting = true) => {
			await signout(showWaiting);
		},
		authenticate: async () => {
			const res = await os.authenticateDialog();
			if (res.canceled) {
				return { canceled: true };
			}
			return {
				canceled: false,
				password: res.result.password,
				token: res.result.token,
			};
		},
		cropImageFile: async (file, opts) => {
			return await os.cropImageFile(file, opts);
		},
		renderQrCodeSvg: async (text: string) => {
			return qrcode(text, {
				...qrOptions,
				color: '#000',
				background: 'transparent',
			});
		},
		webauthn: {
			isSupported: () => browserSupportsWebAuthn(),
			startRegistration: async (optionsJSON) => {
				return await startRegistration({ optionsJSON: optionsJSON as never });
			},
		},
		triggerConfetti: (opts) => {
			confetti(opts);
		},
		claimAchievement: (name) => {
			void claimAchievement(name as (typeof ACHIEVEMENT_TYPES)[number]);
		},
		storagePersistence: {
			supported: storagePersistenceSupported,
			getPersisted: async () => {
				const refVal = await getStoragePersistenceStatusRef();
				return refVal.value;
			},
			enable: async () => {
				await enableStoragePersistence();
				const refVal = await getStoragePersistenceStatusRef();
				return refVal.value;
			},
			skip: () => {
				skipStoragePersistence();
			},
		},
		downloadEmojiIndex: async (lang) => {
			const next = { ...store.s.additionalUnicodeEmojiIndexes };
			switch (lang) {
				case 'en-US':
					next[lang] = await import('@misskey-dev/emoji-data/indexes/en-US.json').then((m) => m.default);
					break;
				case 'ja-JP':
					next[lang] = await import('@misskey-dev/emoji-data/indexes/ja-JP.json').then((m) => m.default);
					break;
				case 'ja-JP_hira':
					next[lang] = await import('@misskey-dev/emoji-data/indexes/ja-JP_hira.json').then((m) => m.default);
					break;
			}
			await store.set('additionalUnicodeEmojiIndexes', next);
		},
		removeEmojiIndex: async (lang) => {
			const next = { ...store.s.additionalUnicodeEmojiIndexes };
			delete next[lang];
			await store.set('additionalUnicodeEmojiIndexes', next);
		},
		resetAllTips: () => {
			resetAllTips();
			void os.success();
		},
		hideAllTips: () => {
			hideAllTips();
			void os.success();
		},
		triggerTestNotification: () => {
			globalEvents.emit('clientNotification', {
				id: `test-${Date.now()}`,
				createdAt: new Date().toUTCString(),
				type: 'test',
			} as Misskey.entities.Notification);
			smashCount++;
			if (smashCount >= 10) {
				void claimAchievement('smashTestNotificationButton');
				smashCount = 0;
			}
			if (smashTimer) window.clearTimeout(smashTimer);
			smashTimer = window.setTimeout(() => {
				smashCount = 0;
			}, 300);
		},
		isDeviceDarkMode: () => isDeviceDarkmode(),
		previewEmojiPicker: (anchorEl) => {
			if (!anchorEl) return;
			emojiPicker.show(anchorEl, () => {});
		},
		accounts: {
			listStored: async () => {
				const list = await getAccounts();
				return list.map((acc) => ({
					id: acc.id,
					host: acc.host,
					token: acc.token,
					user: acc.user,
				}));
			},
			switchAccount: async (accountHost, id, needsSignin = false, username) => {
				if (needsSignin) {
					const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkSigninDialog.vue').then((m) => m.default), {
						initialUsername: username ?? '',
					}, {
						done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
							await store.set('accountTokens', { ...store.s.accountTokens, [`${accountHost}/${res.id}`]: res.i });
							await switchAccount(accountHost, res.id);
						},
						closed: () => dispose(),
					});
					return;
				}
				await switchAccount(accountHost, id);
			},
			removeAccount: async (accountHost, id) => {
				await removeAccount(accountHost, id);
			},
			addExisting: async () => {
				const res = await getAccountWithSigninDialog();
				if (res != null) {
					void os.success();
				}
			},
			createNew: async () => {
				const res = await getAccountWithSignupDialog();
				if (res != null) {
					await switchAccount(hostname, res.id);
				}
			},
		},
		pushNotification: {
			getStatus: async (): Promise<PakkiPushNotificationStatus> => {
				if (typeof window === 'undefined' || navigator.serviceWorker == null || !('PushManager' in window)) {
					return {
						supported: false,
						permission: 'unsupported',
						registered: false,
						sendReadMessage: false,
						endpoint: null,
					};
				}
				const permission = 'Notification' in window ? Notification.permission : 'unsupported';
				const swr = await navigator.serviceWorker.ready;
				const sub = await swr.pushManager.getSubscription();
				const supported = Boolean(instance.swPublickey && $i && $i.token);
				if (supported && sub) {
					const reg = await misskeyApi('sw/show-registration', { endpoint: sub.endpoint });
					if (reg) {
						return {
							supported,
							permission,
							registered: true,
							sendReadMessage: Boolean(reg.sendReadMessage),
							endpoint: reg.endpoint,
						};
					}
				}
				return {
					supported,
					permission,
					registered: false,
					sendReadMessage: false,
					endpoint: sub?.endpoint ?? null,
				};
			},
			subscribe: async () => {
				if (navigator.serviceWorker == null || !instance.swPublickey) return false;
				if ('Notification' in window) {
					let permission = Notification.permission;
					if (permission === 'default') {
						permission = await os.promiseDialog(
							Notification.requestPermission(),
							null,
							null,
							i18n.ts.pleaseAllowPushNotification,
						);
					}
					if (permission !== 'granted') {
						void os.alert({
							type: 'error',
							title: i18n.ts.browserPushNotificationDisabled,
							text: i18n.tsx.browserPushNotificationDisabledDescription({ serverName: instance.name ?? configInstanceName }),
						});
						return false;
					}
				}
				const swr = await navigator.serviceWorker.ready;
				try {
					const subscription = await os.promiseDialog(
						swr.pushManager.subscribe({
							userVisibleOnly: true,
							applicationServerKey: urlBase64ToUint8Array(instance.swPublickey),
						}),
						null,
						null,
					);
					await misskeyApi('sw/register', {
						endpoint: subscription.endpoint,
						auth: encodePushSubscriptionKey(subscription.getKey('auth')),
						publickey: encodePushSubscriptionKey(subscription.getKey('p256dh')),
					});
					return true;
				} catch {
					return false;
				}
			},
			unsubscribe: async () => {
				if (navigator.serviceWorker == null) return false;
				const swr = await navigator.serviceWorker.ready;
				const sub = await swr.pushManager.getSubscription();
				if (!sub) return false;
				const params = {
					endpoint: sub.endpoint,
					auth: encodePushSubscriptionKey(sub.getKey('auth')),
					publickey: encodePushSubscriptionKey(sub.getKey('p256dh')),
				};
				const accounts = await getAccounts();
				if ($i && accounts.length >= 2) {
					await os.apiWithDialog('sw/unregister', params, $i.token);
				} else {
					await sub.unsubscribe();
					await os.apiWithDialog('sw/unregister', params, null);
				}
				return true;
			},
			updateSendReadMessage: async (next: boolean) => {
				if (navigator.serviceWorker == null) return false;
				const swr = await navigator.serviceWorker.ready;
				const sub = await swr.pushManager.getSubscription();
				if (!sub) return false;
				const res = await os.apiWithDialog('sw/update-registration', {
					endpoint: sub.endpoint,
					sendReadMessage: next,
				});
				return Boolean(res?.sendReadMessage);
			},
		},
		drivePresets: {
			editWatermarkPreset: async (preset) => {
				return await new Promise<Record<string, unknown> | null>((resolve) => {
					let settled = false;
					const wmPreset = preset as WatermarkPreset | undefined;
					const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkWatermarkEditorDialog.vue')), {
						presetEditMode: true,
						preset: wmPreset ? deepClone(wmPreset) : null,
						layers: wmPreset ? deepClone(wmPreset.layers) : [],
					}, {
						presetOk: (next) => {
							settled = true;
							resolve(next as unknown as Record<string, unknown>);
						},
						closed: () => {
							dispose();
							if (!settled) resolve(null);
						},
					});
				});
			},
			editImageFramePreset: async (preset) => {
				return await new Promise<Record<string, unknown> | null>((resolve) => {
					let settled = false;
					const framePreset = preset as ImageFramePreset | undefined;
					const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkImageFrameEditorDialog.vue')), {
						presetEditMode: true,
						preset: framePreset ? deepClone(framePreset) : null,
						params: framePreset ? deepClone(framePreset.params) : null,
					}, {
						presetOk: (next) => {
							settled = true;
							resolve(next as unknown as Record<string, unknown>);
						},
						closed: () => {
							dispose();
							if (!settled) resolve(null);
						},
					});
				});
			},
			renderWatermarkPreview: async (canvas, preset) => {
				const [{ WatermarkRenderer }, image] = await Promise.all([
					import('@/utility/watermark/WatermarkRenderer.js'),
					loadSampleImage(),
				]);
				const renderer = new WatermarkRenderer({
					canvas,
					renderWidth: 1500,
					renderHeight: 1000,
					image,
				});
				try {
					await renderer.render((preset.layers ?? []) as WatermarkLayers);
				} finally {
					renderer.destroy();
				}
			},
			renderImageFramePreview: async (canvas, preset) => {
				const [{ ImageFrameRenderer }, image] = await Promise.all([
					import('@/utility/image-frame-renderer/ImageFrameRenderer.js'),
					loadSampleImage(),
				]);
				const renderer = new ImageFrameRenderer({
					canvas,
					image,
					exif: null,
					caption: 'Example caption',
					filename: 'example_file_name.jpg',
					renderAsPreview: true,
				});
				try {
					await renderer.render(preset.params as ImageFrameParams);
				} finally {
					renderer.destroy();
				}
			},
		},
	};

	return {
		bridge,
		dispose: () => {
			stopAccountWatch?.();
			accountListeners.clear();
			metaListeners.clear();
		},
	};
}
