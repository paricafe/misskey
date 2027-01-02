/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { parsePakkiJson5, stringifyPakkiJson5 } from '@/runtime/json5-bridge.js';
import tinycolor from 'tinycolor2';
import { host as instanceHost, hostname, instanceName as configInstanceName, isSafeMode, langs, port, url as configUrl } from '@@/js/config.js';
import { sanitizeSameOriginPath } from '@/runtime/safe-url.js';
import type { CornerOptions, QRCodeOptions, QRCodeSVGOptions } from 'etiket/qr';
import type * as Misskey from 'misskey-js';
import type { PakkiPreferencesProfile } from '@/core/pakki-locks.js';
import type {
	PakkiAccountDetails,
	PakkiPushNotificationStatus,
	PakkiQrCodeOptions,
	PakkiSettingsAnchor,
	PakkiSettingsHostBridge,
} from '@/core/settings-context.js';
import type { PakkiMenuItemInput } from '@/overlays/pakki-menu-types.js';
import type {
	PakkiImageFrameParams,
	PakkiImageFramePreset,
	PakkiWatermarkLayers,
	PakkiWatermarkPreset,
} from '@/overlays/pakki-media-renderers.js';
import type { PakkiCropperCtor } from '@/overlays/PakkiCropperDialog.js';
import { setPreferenceSyncEnabled } from '@/host/preference-sync.js';
import { isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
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
	subscribePref,
	subscribePrefMeta,
	subscribeStoreKey,
} from '@/runtime/preferences.js';
import { suggestReload } from '@/runtime/reload-suggest.js';
import {
	fetchAccountWithToken,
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

export async function renderPakkiQrCodeSvg(text: string, options?: PakkiQrCodeOptions): Promise<string> {
	const { qrcode } = await import('etiket/qr');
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
}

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
			setSyncEnabled: setPreferenceSyncEnabled,
			openPerPrefMenu: (key: string, anchor: PakkiSettingsAnchor, isContextMenu = false) => {
				const meta = getPrefMeta(key);
				const hasAccount = getAccount() != null;
				const items: PakkiMenuItemInput[] = [
					{
						icon: 'ti ti-restore',
						text: i18n.ts.default,
						action: () => resetAnyPref(key),
					},
					...(hasAccount && !meta.isSyncEnabled ? [{
						type: 'switch' as const,
						closeOnChange: true,
						icon: 'ti ti-user',
						text: i18n.ts.overrideByAccount,
						checked: meta.isAccountOverrided,
						onChange: (next: boolean) => setAccountOverride(key, next),
					}] : []),
					...(hasAccount ? [{
						type: 'switch' as const,
						closeOnChange: true,
						icon: 'ti ti-cloud-upload',
						text: i18n.ts.syncBetweenDevices,
						checked: meta.isSyncEnabled,
						onChange: (next: boolean) => {
							void setPreferenceSyncEnabled(key, next);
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
		loadSettingsSearchIndex: async () => (await import('@/host/search-indexes.js')).buildSettingsSearchIndex(),
		loadAdminSearchIndex: async () => (await import('@/host/search-indexes.js')).buildAdminSearchIndex(),
		suggestReload: () => {
			suggestReload();
		},
		unisonReload: (path?: string) => {
			const safePath = path ? sanitizeSameOriginPath(path) : null;
			if (safePath) window.location.href = safePath;
			else window.location.reload();
		},
		signout: async () => {
			await signoutPakki();
		},
		authenticate: async () => {
			const { pakkiOpenAuthenticateDialog } = await import('@/overlays/PakkiAuthenticateDialog.js');
			const res = await pakkiOpenAuthenticateDialog();
			if (res.canceled) return { canceled: true };
			return { canceled: false, password: res.password, token: res.token };
		},
		cropImageFile: async (file, opts) => {
			const { pakkiOpenCropperDialog } = await import('@/overlays/PakkiCropperDialog.js');
			return await pakkiOpenCropperDialog({
				imageFile: file,
				aspectRatio: opts.aspectRatio,
				loadCropper: async () => (await import('cropperjs').then((m) => m.default ?? m)) as unknown as PakkiCropperCtor,
			});
		},
		renderQrCodeSvg: renderPakkiQrCodeSvg,
		webauthn: {
			isSupported: () => typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function',
			startRegistration: async (optionsJSON) => {
				const { startRegistration } = await import('@simplewebauthn/browser');
				return await startRegistration({ optionsJSON: optionsJSON as never });
			},
			startAuthentication: async (optionsJSON) => {
				const { startAuthentication } = await import('@simplewebauthn/browser');
				return await startAuthentication({ optionsJSON: optionsJSON as never });
			},
		},
		json5: {
			parse: (text) => parsePakkiJson5(text),
			stringify: (value, space) => stringifyPakkiJson5(value, space),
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
					const { pakkiOpenSigninDialog } = await import('@/overlays/PakkiAuthDialogs.js');
					await pakkiOpenSigninDialog({
						autoSet: false,
						initialUsername: username ?? '',
						onDone: async (res) => {
							const me = await fetchAccountWithToken(res.i);
							await saveStoredAccountEntry(instanceHost, me, res.i);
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
				const { pakkiOpenSigninDialog } = await import('@/overlays/PakkiAuthDialogs.js');
				let done = false;
				await pakkiOpenSigninDialog({
					autoSet: false,
					onDone: async (res) => {
						const me = await fetchAccountWithToken(res.i);
						await saveStoredAccountEntry(instanceHost, me, res.i);
						done = true;
					},
				});
				if (done) await pakkiSuccess();
			},
			createNew: async () => {
				const { pakkiOpenSignupDialog } = await import('@/overlays/PakkiAuthDialogs.js');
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
				if (!swr?.pushManager) {
					return { supported: false, permission: 'unsupported', registered: false, sendReadMessage: false, endpoint: null };
				}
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
				if (typeof window === 'undefined' || navigator.serviceWorker == null || !('PushManager' in window) || !swPublickey) return false;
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
				if (!swr?.pushManager) return false;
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
				if (typeof window === 'undefined' || navigator.serviceWorker == null) return false;
				if (!('PushManager' in window)) return true;
				const swr = await navigator.serviceWorker.ready;
				if (!swr?.pushManager) return true;
				const subscription = await swr.pushManager.getSubscription();
				if (!subscription) return true;
				try {
					const authKey = subscription.getKey('auth');
					const p256dhKey = subscription.getKey('p256dh');
					await pakkiApi('sw/unregister', {
						endpoint: subscription.endpoint,
						auth: authKey ? encodePushKey(authKey) : '',
						publickey: p256dhKey ? encodePushKey(p256dhKey) : '',
					});
					const ok = await subscription.unsubscribe();
					return Boolean(ok);
				} catch {
					return false;
				}
			},
			updateSendReadMessage: async (next: boolean) => {
				if (typeof window === 'undefined' || navigator.serviceWorker == null || !('PushManager' in window)) return false;
				const swr = await navigator.serviceWorker.ready;
				if (!swr?.pushManager) return false;
				const subscription = await swr.pushManager.getSubscription();
				if (!subscription) return false;
				await pakkiApi('sw/update-registration', { endpoint: subscription.endpoint, sendReadMessage: next });
				return true;
			},
		},
		drivePresets: {
			editWatermarkPreset: async (preset) => {
				const { pakkiOpenWatermarkEditor } = await import('@/overlays/PakkiWatermarkEditorDialog.js');
				const typedPreset = (preset ?? null) as PakkiWatermarkPreset | null;
				const res = await pakkiOpenWatermarkEditor({
					presetEditMode: true,
					preset: typedPreset,
					layers: typedPreset?.layers ?? [],
				});
				return (res?.preset ?? null) as Record<string, unknown> | null;
			},
			editImageFramePreset: async (preset) => {
				const { pakkiOpenImageFrameEditor } = await import('@/overlays/PakkiImageFrameEditorDialog.js');
				const typedPreset = (preset ?? null) as PakkiImageFramePreset | null;
				const res = await pakkiOpenImageFrameEditor({
					presetEditMode: true,
					preset: typedPreset,
					params: typedPreset?.params ?? null,
				});
				return (res?.preset ?? null) as Record<string, unknown> | null;
			},
			renderWatermarkPreview: async (canvas, preset) => {
				const [{ renderWatermarkToCanvas }, sampleImg] = await Promise.all([
					import('@/overlays/pakki-media-renderers.js'),
					loadSampleImage(),
				]);
				await renderWatermarkToCanvas({
					image: sampleImg,
					layers: (preset.layers ?? []) as PakkiWatermarkLayers,
					canvas,
					renderWidth: 1500,
					renderHeight: 1000,
				});
			},
			renderImageFramePreview: async (canvas, preset) => {
				const [{ renderImageFrameToCanvas }, sampleImg] = await Promise.all([
					import('@/overlays/pakki-media-renderers.js'),
					loadSampleImage(),
				]);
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
