/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import JSON5 from 'json5';
import tinycolor from 'tinycolor2';
import { qrcode } from 'etiket/qr';
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { hostname, instanceName as configInstanceName, isSafeMode, langs, port, url as configUrl } from '@@/js/config.js';
import type { CornerOptions, QRCodeOptions, QRCodeSVGOptions } from 'etiket/qr';
import type * as Misskey from 'misskey-js';
import type { PakkiPreferencesProfile } from '@/core/pakki-locks.js';
import type {
	PakkiAccountDetails,
	PakkiPushNotificationStatus,
	PakkiQrCodeOptions,
	PakkiSettingsAnchor,
	PakkiSettingsHostBridge,
	PakkiSettingsSearchIndexItem,
} from '@/core/settings-context.js';
import type { PakkiMenuItemInput } from '@/overlays/pakki-menu-types.js';
import type {
	PakkiImageFrameParams,
	PakkiImageFramePreset,
	PakkiWatermarkLayers,
	PakkiWatermarkPreset,
} from '@/overlays/pakki-media-renderers.js';
import type { PakkiCropperCtor } from '@/overlays/index.js';
import {
	pakkiOpenAuthenticateDialog,
	pakkiOpenCropperDialog,
	pakkiOpenImageFrameEditor,
	pakkiOpenSigninDialog,
	pakkiOpenSignupDialog,
	pakkiOpenWatermarkEditor,
	renderImageFrameToCanvas,
	renderWatermarkToCanvas,
	
} from '@/overlays/index.js';
import { filterSettingsSearchIndexForPakki, isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import {
	pakkiAlert,
	pakkiConfirm,
	pakkiContextMenu,
	pakkiInputText,
	pakkiPopupMenu,
	pakkiPromiseDialog,
	pakkiSelectDialog,
	pakkiSuccess,
} from '@/overlays/PakkiOverlayHost.js';
import { pakkiEmojiPicker } from '@/emoji/emoji-picker-controller.js';
import { getStaticImageUrl } from '@/host/media-and-emoji-helpers.js';
import { claimAchievement } from '@/runtime/achievements.js';
import { pakkiApi } from '@/runtime/api.js';
import { signoutPakki } from '@/runtime/account-ops.js';
import { triggerConfetti } from '@/runtime/confetti.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import { i18n } from '@/runtime/i18n.js';
import {
	cloudBackup,
	commitAnyPref,
	deleteCloudBackup,
	getAnyPref,
	getAnyStoreVal,
	getDefaultAnyPref,
	getPakkiPreferencesProfile,
	getPrefMeta,
	importPakkiPreferencesProfile,
	listCloudBackups,
	renamePakkiPreferencesProfile,
	resetAnyPref,
	resetPakkiPreferencesProfile,
	restoreCloudBackup,
	setAccountOverride,
	setAnyStoreVal,
	setStoreVal,
	setSyncEnabled,
	subscribePref,
	subscribePrefMeta,
	subscribeStoreKey,
} from '@/runtime/preferences.js';
import { suggestReload } from '@/runtime/reload-suggest.js';
import {
	getAccount,
	getInstance,
	loadAuthAccountEntries,
	loginWithToken,
	patchAccount,
	removeStoredAccount,
	saveStoredAccountEntry,
	setAccount,
	subscribeSession,
	switchStoredAccount,
} from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { hideAllTips, resetAllTips } from '@/runtime/tips.js';
import { buildAdminSearchIndex, buildSettingsSearchIndex } from '@/host/search-indexes.js';

const QR_CORNER_OPTIONS: CornerOptions = {
	outerShape: 'extra-rounded',
	innerShape: 'dots',
};

const QR_BASE_OPTIONS: QRCodeOptions & QRCodeSVGOptions = {
	margin: 0,
	size: 300,
	color: 'currentColor',
	dotType: 'dots',
	corners: {
		topLeft: QR_CORNER_OPTIONS,
		topRight: QR_CORNER_OPTIONS,
		bottomLeft: QR_CORNER_OPTIONS,
	},
};

function encodePushKey(buffer: ArrayBuffer | null): string {
	return window.btoa(String.fromCharCode(...(buffer != null ? new Uint8Array(buffer) : [])));
}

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

export type StandaloneSettingsBridgeHandle = {
	bridge: PakkiSettingsHostBridge;
	dispose: () => void;
};

export function createStandalonePakkiSettingsBridge(): StandaloneSettingsBridgeHandle {
	const snapshotAccount = (): PakkiAccountDetails | null => {
		const acc = getAccount();
		if (!acc) return null;
		return {
			...acc,
			mutedWords: (acc.mutedWords ?? []) as ReadonlyArray<string | string[]>,
			hardMutedWords: (acc.hardMutedWords ?? []) as ReadonlyArray<string | string[]>,
		};
	};

	let cachedAccount: PakkiAccountDetails | null = snapshotAccount();
	const accountListeners = new Set<() => void>();

	const notifyAccountListeners = () => {
		cachedAccount = snapshotAccount();
		for (const listener of [...accountListeners]) listener();
	};

	const unsubSession = subscribeSession(notifyAccountListeners);

	const getNavbarItemsMap = (): Readonly<Record<string, { title: string; icon: string }>> => ({
		notifications: { title: i18n.ts.notifications, icon: 'ti ti-bell' },
		chat: { title: i18n.ts.directMessage_short, icon: 'ti ti-messages' },
		drive: { title: i18n.ts.drive, icon: 'ti ti-cloud' },
		followRequests: { title: i18n.ts.followRequests, icon: 'ti ti-user-plus' },
		explore: { title: i18n.ts.explore, icon: 'ti ti-hash' },
		announcements: { title: i18n.ts.announcements, icon: 'ti ti-speakerphone' },
		search: { title: i18n.ts.search, icon: 'ti ti-search' },
		lookup: { title: i18n.ts.lookup, icon: 'ti ti-world-search' },
		lists: { title: i18n.ts.lists, icon: 'ti ti-list' },
		antennas: { title: i18n.ts.antennas, icon: 'ti ti-antenna' },
		clips: { title: i18n.ts.clip, icon: 'ti ti-paperclip' },
		favorites: { title: i18n.ts.favorites, icon: 'ti ti-star' },
		gallery: { title: i18n.ts.gallery, icon: 'ti ti-photo' },
		pages: { title: i18n.ts.pages, icon: 'ti ti-news' },
		play: { title: 'AiScript Play', icon: 'ti ti-player-play' },
		channels: { title: i18n.ts.channel, icon: 'ti ti-device-tv' },
		bubbleGame: { title: i18n.ts.bubbleGame, icon: 'ti ti-circle' },
		reversi: { title: i18n.ts._reversi.reversi, icon: 'ti ti-chess' },
	});

	const bridge: PakkiSettingsHostBridge = {
		prefs: {
			get: <T = unknown>(key: string): T => getAnyPref<T>(key),
			commit: (key: string, value: unknown) => {
				commitAnyPref(key, value);
			},
			reset: (key: string) => {
				resetAnyPref(key);
			},
			getDefault: <T = unknown>(key: string): T => getDefaultAnyPref<T>(key),
			subscribe: (key: string, listener: () => void) => subscribePref(key, listener),
			isLocked: (key: string) => isPakkiLockedPrefKey(key),
			getMeta: (key: string) => getPrefMeta(key),
			subscribeMeta: (key: string, listener: () => void) => subscribePrefMeta(key, listener),
			setAccountOverride: (key: string, enabled: boolean) => {
				setAccountOverride(key, enabled);
			},
			setSyncEnabled: async (key: string, enabled: boolean) => await setSyncEnabled(key, enabled),
			openPerPrefMenu: (key: string, anchor: PakkiSettingsAnchor, isContextMenu = false) => {
				const meta = getPrefMeta(key);
				const hasAccount = getAccount() != null;
				const items: PakkiMenuItemInput[] = [
					{
						icon: 'ti ti-restore',
						text: i18n.ts.default,
						action: () => resetAnyPref(key),
					},
					...(hasAccount ? [{
						type: 'switch' as const,
						icon: 'ti ti-user',
						text: i18n.ts.overrideByAccount,
						checked: meta.isAccountOverrided,
						onChange: (next: boolean) => setAccountOverride(key, next),
					}, {
						type: 'switch' as const,
						icon: 'ti ti-cloud-upload',
						text: i18n.ts.syncBetweenDevices,
						checked: meta.isSyncEnabled,
						onChange: (next: boolean) => {
							void setSyncEnabled(key, next);
						},
					}] : []),
				];
				if (isContextMenu && anchor && !(anchor instanceof HTMLElement)) {
					void pakkiContextMenu(items, createSyntheticPointerEvent(anchor));
				} else {
					void pakkiPopupMenu(items, anchor instanceof HTMLElement ? anchor : null);
				}
			},
			openProfileMenu: (anchor: HTMLElement | null) => {
				const profile = getPakkiPreferencesProfile();
				const items: PakkiMenuItemInput[] = [
					{ type: 'label', text: profile.name || i18n.ts.default },
					{
						icon: 'ti ti-pencil',
						text: i18n.ts.rename,
						action: async () => {
							const res = await pakkiInputText({ title: i18n.ts.name, default: profile.name });
							if (!res.canceled && res.result) renamePakkiPreferencesProfile(res.result);
						},
					},
					{
						icon: 'ti ti-download',
						text: i18n.ts.export,
						action: () => {
							const json = JSON.stringify(getPakkiPreferencesProfile(), null, 2);
							const blob = new Blob([json], { type: 'application/json' });
							const dlUrl = URL.createObjectURL(blob);
							const a = window.document.createElement('a');
							a.href = dlUrl;
							a.download = `${profile.name || 'pakki'}.misskeypreferences`;
							a.click();
							URL.revokeObjectURL(dlUrl);
						},
					},
					{
						icon: 'ti ti-upload',
						text: i18n.ts.import,
						action: () => {
							const input = window.document.createElement('input');
							input.type = 'file';
							input.accept = '.misskeypreferences,application/json';
							input.onchange = async () => {
								const file = input.files?.[0];
								if (!file) return;
								const parsed = JSON.parse(await file.text()) as PakkiPreferencesProfile;
								importPakkiPreferencesProfile(parsed);
								window.location.reload();
							};
							input.click();
						},
					},
					...(getAccount() ? [{
						icon: 'ti ti-cloud-upload',
						text: i18n.ts._preferencesBackup.forceBackup,
						action: async () => {
							await pakkiPromiseDialog(cloudBackup());
							await pakkiSuccess();
						},
					}, {
						icon: 'ti ti-cloud-download',
						text: i18n.ts._preferencesBackup.restoreFromBackup,
						action: async () => {
							const backups = await listCloudBackups();
							if (backups.length === 0) {
								await pakkiAlert({
									type: 'warning',
									title: i18n.ts._preferencesBackup.noBackupsFoundTitle,
									text: i18n.ts._preferencesBackup.noBackupsFoundDescription,
								});
								return;
							}
							const sel = await pakkiSelectDialog<string>({
								title: i18n.ts._preferencesBackup.selectBackupToRestore,
								items: backups.map((b) => ({ label: b.name, value: b.name })),
							});
							if (sel.canceled || !sel.result) return;
							await pakkiPromiseDialog(restoreCloudBackup(sel.result));
							window.location.reload();
						},
					}] : []),
					{ type: 'divider' },
					{
						icon: 'ti ti-trash',
						text: i18n.ts.reset,
						danger: true,
						action: async () => {
							const { canceled } = await pakkiConfirm({ type: 'warning', text: i18n.ts.areYouSure });
							if (canceled) return;
							resetPakkiPreferencesProfile();
							window.location.reload();
						},
					},
				];
				void pakkiPopupMenu(items, anchor);
			},
			enableAutoBackup: async () => {
				if (!getAccount()) return;
				setStoreVal('enablePreferencesAutoCloudBackup', true);
				await cloudBackup();
			},
			forceCloudBackup: async () => {
				await cloudBackup();
			},
			listCloudBackups: async () => await listCloudBackups(),
			deleteCloudBackup: async (name: string) => {
				await deleteCloudBackup(name);
			},
		},
		store: {
			get: <T = unknown>(key: string): T => getAnyStoreVal<T>(key),
			set: async (key: string, value: unknown) => {
				setAnyStoreVal(key, value);
			},
			subscribe: (key: string, listener: () => void) => subscribeStoreKey(key, listener),
		},
		account: {
			get: () => cachedAccount,
			subscribe: (listener: () => void) => {
				accountListeners.add(listener);
				return () => accountListeners.delete(listener);
			},
			updateLocally: (patch) => {
				patchAccount(patch as Partial<Misskey.entities.MeDetailed>);
			},
			replaceLocally: (next) => {
				const prevToken = getAccount()?.token;
				if (!prevToken) return;
				setAccount({ ...next, token: prevToken });
			},
		},
		instanceInfo: {
			get name() {
				return getInstance().name ?? configInstanceName;
			},
			hostname,
			port,
			get enableEmail() {
				return Boolean(getInstance().enableEmail);
			},
			get enableUrlPreview() {
				return Boolean(getInstance().enableUrlPreview);
			},
			get federation() {
				return getInstance().federation ?? 'all';
			},
			get swPublickey() {
				return getInstance().swPublickey ?? null;
			},
		},
		isPakkiUi: true,
		isSafeMode,
		langs: langs.map(([code, name]) => [code ?? '', name ?? ''] as const),
		get navbarItems() {
			return getNavbarItemsMap();
		},
		loadSettingsSearchIndex: async () => filterSettingsSearchIndexForPakki(buildSettingsSearchIndex()),
		loadAdminSearchIndex: async () => buildAdminSearchIndex(),
		suggestReload: () => {
			suggestReload();
		},
		unisonReload: (path?: string) => {
			if (path) window.location.href = path;
			else window.location.reload();
		},
		signout: async () => {
			await signoutPakki();
		},
		authenticate: async () => {
			const res = await pakkiOpenAuthenticateDialog();
			if (res.canceled) return { canceled: true };
			return { canceled: false, password: res.password, token: res.token };
		},
		cropImageFile: async (file, opts) => await pakkiOpenCropperDialog({
			imageFile: file,
			aspectRatio: opts.aspectRatio,
			loadCropper: async () => (await import('cropperjs').then((m) => m.default ?? m)) as unknown as PakkiCropperCtor,
		}),
		renderQrCodeSvg: async (text: string, options?: PakkiQrCodeOptions) => {
			const inst = getInstance();
			if (!options) {
				return qrcode(text, { ...QR_BASE_OPTIONS, color: '#000', background: 'transparent' });
			}
			const baseColor = tinycolor(options.themeColor ?? inst.themeColor ?? '#86b300');
			const hsl = baseColor.toHsl();
			const resolvedColor = options.color ?? tinycolor(`hsl(${hsl.h}, 100, 18)`).toRgbString();
			const resolvedBackground = options.background ?? tinycolor(`hsl(${hsl.h}, 100, 97)`).toRgbString();
			const logoImageUrl = options.logo?.imageUrl
				?? (options.logo?.useInstanceIcon
					? (inst.iconUrl ? getStaticImageUrl(inst.iconUrl) : `${configUrl}/favicon.ico`)
					: undefined);
			return qrcode(text, {
				...QR_BASE_OPTIONS,
				size: options.size ?? QR_BASE_OPTIONS.size,
				margin: options.margin ?? QR_BASE_OPTIONS.margin,
				color: resolvedColor,
				background: resolvedBackground,
				...(logoImageUrl ? {
					logo: {
						imageUrl: logoImageUrl,
						size: options.logo?.size ?? 0.25,
						margin: options.logo?.margin ?? 16,
					},
				} : {}),
			});
		},
		webauthn: {
			isSupported: () => browserSupportsWebAuthn(),
			startRegistration: async (optionsJSON) => await startRegistration({ optionsJSON: optionsJSON as never }),
			startAuthentication: async (optionsJSON) => await startAuthentication({ optionsJSON: optionsJSON as never }),
		},
		json5: {
			parse: (text) => JSON5.parse(text),
			stringify: (value, space) => JSON5.stringify(value, null, space),
		},
		qrScanner: {
			create: async (videoEl, onDecode, opts) => {
				const { default: QrScanner } = await import('qr-scanner');
				const scanner = new QrScanner(
					videoEl,
					(result) => onDecode(typeof result === 'string' ? result : result.data),
					{
						highlightScanRegion: true,
						highlightCodeOutline: true,
						overlay: opts?.overlay ?? undefined,
						onDecodeError: opts?.onDecodeError,
					},
				);
				return {
					start: async () => { await scanner.start(); },
					stop: () => { scanner.stop(); },
					destroy: () => { scanner.destroy(); },
					setCamera: async (cameraId) => { await scanner.setCamera(cameraId); },
					hasFlash: async () => await scanner.hasFlash(),
					isFlashOn: () => scanner.isFlashOn(),
					turnFlashOn: async () => { await scanner.turnFlashOn(); },
					turnFlashOff: async () => { await scanner.turnFlashOff(); },
				};
			},
			listCameras: async (requestLabels = true) => {
				const { default: QrScanner } = await import('qr-scanner');
				return await QrScanner.listCameras(requestLabels);
			},
			scanImage: async (file) => {
				const { default: QrScanner } = await import('qr-scanner');
				const res = await QrScanner.scanImage(file, { returnDetailedScanResult: true });
				return res.data;
			},
		},
		triggerConfetti: (opts) => triggerConfetti(opts),
		claimAchievement: (name) => {
			void claimAchievement(name);
		},
		storagePersistence: {
			supported: typeof navigator !== 'undefined' && navigator.storage != null && typeof navigator.storage.persist === 'function',
			getPersisted: async () => {
				if (typeof navigator === 'undefined' || !navigator.storage?.persisted) return false;
				return await navigator.storage.persisted();
			},
			enable: async () => {
				if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
				return await navigator.storage.persist();
			},
			skip: () => {
				pakkiStorage.setItem('miux:pakki:hideStoragePersist', 'true');
				setStoreVal('showStoragePersistenceSuggestion', false);
			},
		},
		downloadEmojiIndex: async (lang) => {
			const next = { ...getAnyStoreVal<Record<string, Record<string, string[]>>>('additionalUnicodeEmojiIndexes') };
			if (lang === 'en-US') {
				next[lang] = (await import('@misskey-dev/emoji-data/indexes/en-US.json').then((m) => m.default)) as Record<string, string[]>;
			} else if (lang === 'ja-JP') {
				next[lang] = (await import('@misskey-dev/emoji-data/indexes/ja-JP.json').then((m) => m.default)) as Record<string, string[]>;
			} else if (lang === 'ja-JP_hira') {
				next[lang] = (await import('@misskey-dev/emoji-data/indexes/ja-JP_hira.json').then((m) => m.default)) as Record<string, string[]>;
			}
			setStoreVal('additionalUnicodeEmojiIndexes', next);
		},
		removeEmojiIndex: async (lang) => {
			const next = { ...getAnyStoreVal<Record<string, Record<string, string[]>>>('additionalUnicodeEmojiIndexes') };
			delete next[lang];
			setStoreVal('additionalUnicodeEmojiIndexes', next);
		},
		resetAllTips: () => {
			resetAllTips();
			void pakkiSuccess();
		},
		hideAllTips: () => {
			hideAllTips();
			void pakkiSuccess();
		},
		triggerTestNotification: () => {
			emitGlobalEvent('clientNotification', {
				id: `test-${Date.now()}`,
				createdAt: new Date().toUTCString(),
				type: 'test',
			} as Misskey.entities.Notification);
			smashCount += 1;
			if (smashCount >= 10) {
				void claimAchievement('smashTestNotificationButton');
				smashCount = 0;
			}
			if (smashTimer) window.clearTimeout(smashTimer);
			smashTimer = window.setTimeout(() => {
				smashCount = 0;
			}, 300);
		},
		isDeviceDarkMode: () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches,
		previewEmojiPicker: (anchorEl) => {
			if (!anchorEl) return;
			pakkiEmojiPicker.show(anchorEl, () => {});
		},
		openMenu: (items, anchor, isContextMenu) => {
			if (isContextMenu && anchor && !(anchor instanceof HTMLElement)) {
				void pakkiContextMenu(items, createSyntheticPointerEvent(anchor));
			} else {
				void pakkiPopupMenu(items, anchor instanceof HTMLElement ? anchor : null);
			}
		},
		accounts: {
			listStored: async () => await loadAuthAccountEntries(),
			switchAccount: async (accountHost, id, needsSignin = false, username) => {
				if (needsSignin) {
					await pakkiOpenSigninDialog({
						initialUsername: username ?? '',
						onDone: async (res) => {
							await saveStoredAccountEntry(accountHost, res as unknown as Misskey.entities.MeDetailed, res.i);
							await loginWithToken(res.i);
						},
					});
					return;
				}
				await switchStoredAccount(accountHost, id, needsSignin, username);
			},
			removeAccount: async (accountHost, id) => {
				await removeStoredAccount(accountHost, id);
			},
			addExisting: async () => {
				let done = false;
				await pakkiOpenSigninDialog({
					autoSet: false,
					onDone: async (res) => {
						done = true;
						await saveStoredAccountEntry(hostname, res as unknown as Misskey.entities.MeDetailed, res.i);
					},
				});
				if (done) await pakkiSuccess();
			},
			createNew: async () => {
				let newToken: string | null = null;
				await pakkiOpenSignupDialog({
					autoSet: false,
					onDone: (res) => {
						newToken = res.token;
					},
				});
				if (newToken) {
					await loginWithToken(newToken);
				}
			},
		},
		pushNotification: {
			getStatus: async (): Promise<PakkiPushNotificationStatus> => {
				const acc = getAccount();
				const inst = getInstance();
				if (typeof window === 'undefined' || navigator.serviceWorker == null || !('PushManager' in window)) {
					return { supported: false, permission: 'unsupported', registered: false, sendReadMessage: false, endpoint: null };
				}
				const permission = 'Notification' in window ? Notification.permission : 'unsupported';
				const swr = await navigator.serviceWorker.ready;
				const sub = await swr.pushManager.getSubscription();
				const supported = Boolean(inst.swPublickey && acc?.token);
				if (supported && sub) {
					const reg = await pakkiApi<{ sendReadMessage?: boolean; endpoint: string } | null>('sw/show-registration', { endpoint: sub.endpoint }).catch(() => null);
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
				return { supported, permission, registered: false, sendReadMessage: false, endpoint: sub?.endpoint ?? null };
			},
			subscribe: async () => {
				const swPublickey = getInstance().swPublickey;
				if (navigator.serviceWorker == null || !swPublickey) return false;
				if ('Notification' in window) {
					let permission = Notification.permission;
					if (permission === 'default') {
						permission = await pakkiPromiseDialog(
							Notification.requestPermission(),
							i18n.ts.pleaseAllowPushNotification,
						);
					}
					if (permission !== 'granted') {
						await pakkiAlert({
							type: 'error',
							title: i18n.ts.browserPushNotificationDisabled,
							text: i18n.tsx.browserPushNotificationDisabledDescription({ serverName: getInstance().name ?? configInstanceName }),
						});
						return false;
					}
				}
				const swr = await navigator.serviceWorker.ready;
				try {
					const subscription = await pakkiPromiseDialog(
						swr.pushManager.subscribe({
							userVisibleOnly: true,
							applicationServerKey: urlBase64ToUint8Array(swPublickey),
						}),
					);
					await pakkiApi('sw/register', {
						endpoint: subscription.endpoint,
						auth: encodePushKey(subscription.getKey('auth')),
						publickey: encodePushKey(subscription.getKey('p256dh')),
						sendReadMessage: true,
					});
					return true;
				} catch {
					return false;
				}
			},
			unsubscribe: async () => {
				if (navigator.serviceWorker == null) return false;
				const swr = await navigator.serviceWorker.ready;
				const subscription = await swr.pushManager.getSubscription();
				if (!subscription) return true;
				await pakkiApi('sw/unregister', { endpoint: subscription.endpoint }).catch(() => {});
				await subscription.unsubscribe().catch(() => {});
				return true;
			},
			updateSendReadMessage: async (next: boolean) => {
				if (navigator.serviceWorker == null) return false;
				const swr = await navigator.serviceWorker.ready;
				const subscription = await swr.pushManager.getSubscription();
				if (!subscription) return false;
				await pakkiApi('sw/update-registration', { endpoint: subscription.endpoint, sendReadMessage: next });
				return true;
			},
		},
		drivePresets: {
			editWatermarkPreset: async (preset) => {
				const typedPreset = (preset ?? null) as PakkiWatermarkPreset | null;
				const res = await pakkiOpenWatermarkEditor({
					presetEditMode: true,
					preset: typedPreset,
					layers: typedPreset?.layers ?? [],
				});
				return (res?.preset ?? null) as Record<string, unknown> | null;
			},
			editImageFramePreset: async (preset) => {
				const typedPreset = (preset ?? null) as PakkiImageFramePreset | null;
				const res = await pakkiOpenImageFrameEditor({
					presetEditMode: true,
					preset: typedPreset,
					params: typedPreset?.params ?? null,
				});
				return (res?.preset ?? null) as Record<string, unknown> | null;
			},
			renderWatermarkPreview: async (canvas, preset) => {
				const sampleImg = await loadSampleImage();
				await renderWatermarkToCanvas({
					image: sampleImg,
					layers: (preset.layers ?? []) as PakkiWatermarkLayers,
					canvas,
					renderWidth: 1500,
					renderHeight: 1000,
				});
			},
			renderImageFramePreview: async (canvas, preset) => {
				const sampleImg = await loadSampleImage();
				await renderImageFrameToCanvas({
					image: sampleImg,
					params: (preset.params ?? {}) as PakkiImageFrameParams,
					canvas,
					filename: 'sample.jpg',
					exif: null,
					renderAsPreview: true,
				});
			},
		},
	};

	return {
		bridge,
		dispose: () => {
			unsubSession();
			accountListeners.clear();
		},
	};
}
