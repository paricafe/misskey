/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createContext, createElement, useCallback, useContext, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import type { PakkiMenuItemInput } from '../overlays/pakki-menu-types.js';

export type PakkiSettingsSearchIndexItem = {
	id: string;
	parentId?: string;
	path?: string;
	label: string;
	icon?: string;
	keywords: string[];
	texts?: string[];
};

export type PakkiAccountDetails = Omit<Misskey.entities.MeDetailed, 'mutedWords' | 'hardMutedWords'> & {
	mutedWords: ReadonlyArray<string | string[]>;
	hardMutedWords: ReadonlyArray<string | string[]>;
};

export type PakkiSettingsAnchor = HTMLElement | { pageX: number; pageY: number } | null;

export type PakkiSettingsPrefMeta = {
	isAccountOverrided: boolean;
	isSyncEnabled: boolean;
};

export type PakkiPushNotificationStatus = {
	supported: boolean;
	permission: NotificationPermission | 'unsupported';
	registered: boolean;
	sendReadMessage: boolean;
	endpoint: string | null;
};

export type PakkiStoredAccountEntry = {
	id: string;
	host: string;
	token?: string | null;
	user?: Misskey.entities.MeDetailed | null;
};

export type PakkiSettingsInstanceInfo = {
	name: string;
	hostname: string;
	port: string;
	enableEmail: boolean;
	enableUrlPreview: boolean;
	federation: 'all' | 'specified' | 'none';
	swPublickey: string | null;
};

export type PakkiQrCodeOptions = {
	size?: number;
	margin?: number;
	color?: string;
	background?: string;
	themeColor?: string | null;
	logo?: {
		imageUrl?: string | null;
		useInstanceIcon?: boolean;
		size?: number;
		margin?: number;
	};
};

export type PakkiQrScannerHandle = {
	start: () => Promise<void>;
	stop: () => void;
	destroy: () => void;
	setCamera: (cameraId: string) => Promise<void>;
	hasFlash?: () => Promise<boolean>;
	isFlashOn?: () => boolean;
	turnFlashOn?: () => Promise<void>;
	turnFlashOff?: () => Promise<void>;
};

export type PakkiQrScannerBridge = {
	create: (
		videoEl: HTMLVideoElement,
		onDecode: (data: string) => void,
		opts?: { onDecodeError?: (err: unknown) => void; overlay?: HTMLDivElement | null },
	) => Promise<PakkiQrScannerHandle>;
	listCameras: (requestLabels?: boolean) => Promise<Array<{ id: string; label: string }>>;
	scanImage: (file: File | Blob) => Promise<string>;
};

export type PakkiSettingsHostBridge = {
	prefs: {
		get: <T = unknown>(key: string) => T;
		commit: (key: string, value: unknown) => void;
		reset: (key: string) => void;
		getDefault: <T = unknown>(key: string) => T;
		subscribe: (key: string, listener: () => void) => () => void;
		isLocked: (key: string) => boolean;
		getMeta: (key: string) => PakkiSettingsPrefMeta;
		subscribeMeta?: (key: string, listener: () => void) => () => void;
		setAccountOverride: (key: string, enabled: boolean) => void;
		setSyncEnabled: (key: string, enabled: boolean) => Promise<boolean>;
		openPerPrefMenu: (key: string, anchor: PakkiSettingsAnchor, isContextMenu?: boolean) => void;
		openProfileMenu: (anchor: HTMLElement | null) => void;
		enableAutoBackup: () => Promise<void>;
		forceCloudBackup: () => Promise<void>;
		listCloudBackups: () => Promise<Array<{ name: string }>>;
		deleteCloudBackup: (name: string) => Promise<void>;
	};
	store: {
		get: <T = unknown>(key: string) => T;
		set: (key: string, value: unknown) => Promise<void>;
		subscribe: (key: string, listener: () => void) => () => void;
	};
	account: {
		get: () => PakkiAccountDetails | null;
		subscribe: (listener: () => void) => () => void;
		updateLocally: (patch: Partial<PakkiAccountDetails>) => void;
		replaceLocally: (next: Misskey.entities.MeDetailed) => void;
	};
	instanceInfo: PakkiSettingsInstanceInfo;
	isPakkiUi: boolean;
	isSafeMode: boolean;
	langs: readonly (readonly [string, string])[];
	navbarItems: Readonly<Record<string, { title: string; icon: string }>>;
	loadSettingsSearchIndex: () => Promise<readonly PakkiSettingsSearchIndexItem[]>;
	loadAdminSearchIndex?: () => Promise<readonly PakkiSettingsSearchIndexItem[]>;
	suggestReload: () => void;
	unisonReload: (path?: string) => void;
	signout: (showWaiting?: boolean) => Promise<void>;
	authenticate: () => Promise<{ canceled: true; result?: undefined } | { canceled: false; password: string; token: string | null }>;
	cropImageFile: (file: File | Blob, opts: { aspectRatio: number | null }) => Promise<File | Blob>;
	renderQrCodeSvg: (text: string, options?: PakkiQrCodeOptions) => Promise<string>;
	webauthn: {
		isSupported: () => boolean;
		startRegistration: (optionsJSON: unknown) => Promise<unknown>;
		startAuthentication?: (optionsJSON: unknown) => Promise<unknown>;
	};
	json5?: {
		parse: (text: string) => unknown;
		stringify: (value: unknown, space?: string | number) => string;
	};
	qrScanner?: PakkiQrScannerBridge;
	triggerConfetti: (opts?: { duration?: number }) => void;
	claimAchievement: (name: string) => void;
	storagePersistence: {
		supported: boolean;
		getPersisted: () => Promise<boolean>;
		enable: () => Promise<boolean>;
		skip: () => void;
	};
	downloadEmojiIndex: (lang: 'en-US' | 'ja-JP' | 'ja-JP_hira') => Promise<void>;
	removeEmojiIndex: (lang: string) => Promise<void>;
	resetAllTips: () => void;
	hideAllTips: () => void;
	triggerTestNotification: () => void;
	isDeviceDarkMode?: () => boolean;
	previewEmojiPicker?: (anchorEl: HTMLElement | null) => void;
	openMenu?: (items: readonly PakkiMenuItemInput[], anchor: PakkiSettingsAnchor, isContextMenu?: boolean) => void;
	accounts: {
		listStored: () => Promise<PakkiStoredAccountEntry[]>;
		switchAccount: (host: string, id: string, needsSignin?: boolean, username?: string) => Promise<void>;
		removeAccount: (host: string, id: string) => Promise<void>;
		addExisting: () => Promise<void>;
		createNew: () => Promise<void>;
	};
	pushNotification: {
		getStatus: () => Promise<PakkiPushNotificationStatus>;
		subscribe: () => Promise<boolean>;
		unsubscribe: () => Promise<boolean>;
		updateSendReadMessage: (next: boolean) => Promise<boolean>;
	};
	drivePresets: {
		editWatermarkPreset: (preset?: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
		editImageFramePreset: (preset?: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
		renderWatermarkPreview?: (canvas: HTMLCanvasElement, preset: Record<string, unknown>) => Promise<void>;
		renderImageFramePreview?: (canvas: HTMLCanvasElement, preset: Record<string, unknown>) => Promise<void>;
	};
};

const PakkiSettingsContext = createContext<PakkiSettingsHostBridge | null>(null);

export function PakkiSettingsProvider({
	value,
	children,
}: {
	value: PakkiSettingsHostBridge;
	children?: ReactNode;
}) {
	return createElement(PakkiSettingsContext.Provider, { value }, children);
}

export function useOptionalPakkiSettingsBridge(): PakkiSettingsHostBridge | null {
	return useContext(PakkiSettingsContext);
}

export function usePakkiSettingsBridge(): PakkiSettingsHostBridge {
	const bridge = useContext(PakkiSettingsContext);
	if (!bridge) {
		throw new Error('PakkiSettingsProvider is required to render this component');
	}
	return bridge;
}

const noopSubscribe = () => () => {};
const META_FF: PakkiSettingsPrefMeta = Object.freeze({ isAccountOverrided: false, isSyncEnabled: false });
const META_FT: PakkiSettingsPrefMeta = Object.freeze({ isAccountOverrided: false, isSyncEnabled: true });
const META_TF: PakkiSettingsPrefMeta = Object.freeze({ isAccountOverrided: true, isSyncEnabled: false });
const META_TT: PakkiSettingsPrefMeta = Object.freeze({ isAccountOverrided: true, isSyncEnabled: true });

function internPrefMeta(raw: PakkiSettingsPrefMeta): PakkiSettingsPrefMeta {
	if (raw.isAccountOverrided) {
		return raw.isSyncEnabled ? META_TT : META_TF;
	}
	return raw.isSyncEnabled ? META_FT : META_FF;
}

export function usePakkiPref<T>(key: string, fallback: T): readonly [T, (next: T) => void] {
	const bridge = useOptionalPakkiSettingsBridge();
	const subscribe = useCallback(
		(listener: () => void) => (bridge ? bridge.prefs.subscribe(key, listener) : noopSubscribe()),
		[bridge, key],
	);
	const getSnapshot = useCallback(
		() => (bridge ? bridge.prefs.get<T>(key) : fallback),
		[bridge, fallback, key],
	);
	const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
	const commit = useCallback(
		(next: T) => {
			bridge?.prefs.commit(key, next);
		},
		[bridge, key],
	);
	return [value, commit] as const;
}

export function usePakkiPrefMeta(key: string): PakkiSettingsPrefMeta {
	const bridge = useOptionalPakkiSettingsBridge();
	const subscribe = useCallback(
		(listener: () => void) => (bridge?.prefs.subscribeMeta ? bridge.prefs.subscribeMeta(key, listener) : noopSubscribe()),
		[bridge, key],
	);
	const getSnapshot = useCallback(
		() => (bridge ? internPrefMeta(bridge.prefs.getMeta(key)) : META_FF),
		[bridge, key],
	);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function usePakkiStoreValue<T>(key: string, fallback: T): readonly [T, (next: T) => Promise<void>] {
	const bridge = useOptionalPakkiSettingsBridge();
	const subscribe = useCallback(
		(listener: () => void) => (bridge ? bridge.store.subscribe(key, listener) : noopSubscribe()),
		[bridge, key],
	);
	const getSnapshot = useCallback(
		() => (bridge ? bridge.store.get<T>(key) : fallback),
		[bridge, fallback, key],
	);
	const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
	const setValue = useCallback(
		async (next: T) => {
			if (!bridge) return;
			await bridge.store.set(key, next);
		},
		[bridge, key],
	);
	return [value, setValue] as const;
}

export function usePakkiAccountDetails(): PakkiAccountDetails | null {
	const bridge = useOptionalPakkiSettingsBridge();
	const subscribe = useCallback(
		(listener: () => void) => (bridge ? bridge.account.subscribe(listener) : noopSubscribe()),
		[bridge],
	);
	const getSnapshot = useCallback(
		() => (bridge ? bridge.account.get() : null),
		[bridge],
	);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
