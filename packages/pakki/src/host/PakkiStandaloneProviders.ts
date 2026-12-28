/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { host as instanceHost, url as instanceUrl } from '@@/js/config.js';
import { versatileLang } from '@@/js/intl-const.js';
import { InFlightRequestDeduplicator } from '@@/js/network.js';
import type { ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import type { PakkiDriveContextValue } from '@/drive/drive-types.js';
import type { PakkiEmojiPickerRuntime } from '@/emoji/emoji-catalog.js';
import type { PakkiMfmContextValue, PakkiMfmNavigationBehavior } from '@/mfm/mfm-context.js';
import type { PakkiNoteContextValue, PakkiUrlPreviewSummary } from '@/note/note-context.js';
import type { PakkiLightboxContent } from '@/overlays/PakkiMediaLightbox.js';
import type { PakkiPostFormRuntime } from '@/composer/composer-context.js';
import { pakkiPost } from '@/composer/post-form-controller.js';
import { PakkiPostFormProvider } from '@/composer/composer-context.js';
import { copyPakkiClipboardText } from '@/core/runtime.js';
import { cancelPakkiWarmup } from '@/core/pakki-warmup.js';
import { sanitizeNavigationUrl } from '@/runtime/safe-url.js';
import { PakkiSettingsProvider } from '@/core/settings-context.js';
import { PakkiDriveProvider, emitPakkiDriveEvent } from '@/drive/PakkiDriveProvider.js';
import { selectUser } from '@/drive/drive-launchers.js';
import { preprocessPakkiUploadItem } from '@/drive/upload-preprocess.js';
import {
	PakkiEmojiPickerProvider,
	checkPakkiReactionPermissions,
	readPersistedPakkiRecentlyUsedEmojis,
	setPakkiEmojiPickerRuntime,
} from '@/emoji/emoji-catalog.js';
import {
	pakkiPlayReactionEffect,
	pakkiPlayRippleEffect,
	pakkiReactionPicker,
} from '@/emoji/emoji-picker-controller.js';
import {
	PakkiMfmProvider,
	
} from '@/mfm/mfm-context.js';
import { PakkiNoteProvider } from '@/note/note-context.js';
import {
	pakkiAlert,
	pakkiContextMenu,
	pakkiOpenLightbox,
	pakkiPopupMenu,
} from '@/overlays/PakkiOverlayHost.js';
import {
	runLazyPakkiOverlayExclusive,
	withLazyPakkiLoadingFeedback,
} from '@/overlays/lazy-overlay.js';
import { pakkiApiGet } from '@/runtime/api.js';
import { muteEmoji, resolveEmojiMuteKey, unmuteEmoji } from '@/runtime/emoji-mute.js';
import { emitGlobalEvent, subscribeGlobalEvent } from '@/runtime/global-events.js';
import { getI18nVersion, i18n, subscribeI18n } from '@/runtime/i18n.js';
import {
	commitPref,
	getPref,
	getStoreVal,
	setStoreVal,
	subscribePref,
	subscribeStoreKey,
} from '@/runtime/preferences.js';
import { navigateTo, subscribeRoute } from '@/runtime/router.js';
import {
	fetchCustomEmojisIfNeeded,
	getAccount,
	getCustomEmoji,
	getCustomEmojis,
	getEmojiVersion,
	getInstance,
	incNotesCount,
	subscribeSession,
} from '@/runtime/session.js';
import { createStandalonePakkiSettingsBridge } from '@/host/create-settings-bridge.js';
import {
	addToEmojiPalette,
	editUploaderImageFile,
	fetchRemoteInstanceCached,
	fetchThreadConversationCached,
	getLightboxMediaType,
	getProxiedImageUrl,
	getStaticImageUrl,
	isPreviewableMedia,
	openPleaseLogin,
	triggerHapticFeedback,
} from '@/host/media-and-emoji-helpers.js';
import {
	buildNoteMenuItems,
	buildRenoteMenuItems,
	getNoteClipMenuItems,
} from '@/host/note-and-user-menus.js';

const MAX_CW_TEXT_LENGTH = 100;

type PakkiSliceSubscriptionSpec = {
	prefs?: readonly string[];
	storeKeys?: readonly string[];
	sessionKey?: () => string;
	i18n?: boolean;
};

function roleIdsKey(account: ReturnType<typeof getAccount>): string {
	const roles = (account as { roles?: readonly { id: string }[] } | null)?.roles;
	return Array.isArray(roles) ? roles.map((r) => r.id).join(',') : '';
}

function avatarDecorationsKey(account: ReturnType<typeof getAccount>): string {
	const decos = account?.avatarDecorations;
	return Array.isArray(decos) && decos.length > 0 ? decos.map((d) => `${d.id}:${d.url}`).join(',') : '';
}

type MutedWordEntry = string | readonly string[];

function isMutedWordsEqual(
	a: readonly MutedWordEntry[] | null | undefined,
	b: readonly MutedWordEntry[] | null | undefined,
): boolean {
	if (Object.is(a, b)) return true;
	const arrA = Array.isArray(a) ? a : [];
	const arrB = Array.isArray(b) ? b : [];
	if (arrA.length !== arrB.length) return false;
	for (let i = 0; i < arrA.length; i++) {
		const itemA = arrA[i];
		const itemB = arrB[i];
		if (itemA === itemB) continue;
		if (Array.isArray(itemA) && Array.isArray(itemB)) {
			if (itemA.length !== itemB.length) return false;
			for (let j = 0; j < itemA.length; j++) {
				if (itemA[j] !== itemB[j]) return false;
			}
			continue;
		}
		return false;
	}
	return true;
}

function createMutedWordsVersionReader() {
	let lastValue: readonly MutedWordEntry[] | null | undefined = undefined;
	let version = 0;
	return (nextValue: readonly MutedWordEntry[] | null | undefined): number => {
		if (Object.is(nextValue, lastValue)) return version;
		if (isMutedWordsEqual(lastValue, nextValue)) {
			lastValue = nextValue;
			return version;
		}
		lastValue = nextValue;
		version += 1;
		return version;
	};
}

const readMutedWordsVersion = createMutedWordsVersionReader();
const readHardMutedWordsVersion = createMutedWordsVersionReader();

const EMOJI_SLICE_SPEC: PakkiSliceSubscriptionSpec = {
	sessionKey: () => {
		const acc = getAccount();
		return `${acc?.id ?? ''}|${acc?.isAdmin ? 1 : 0}|${acc?.isModerator ? 1 : 0}|${roleIdsKey(acc)}|${getEmojiVersion()}`;
	},
	prefs: [
		'emojiPalettes',
		'emojiPaletteForMain',
		'emojiPaletteForReaction',
		'emojiPalette',
		'emojiPickerScale',
		'emojiPickerWidth',
		'emojiPickerHeight',
		'emojiPickerStyle',
		'emojiPickerShowRandom',
		'mutingEmojis',
		'animation',
		'experimental.enableHapticFeedback',
	],
	storeKeys: ['recentlyUsedEmojis', 'additionalUnicodeEmojiIndexes'],
};

const MFM_SLICE_SPEC: PakkiSliceSubscriptionSpec = {
	sessionKey: () => {
		const acc = getAccount();
		const inst = getInstance();
		return `${acc?.id ?? ''}|${acc?.username ?? ''}|${acc?.isAdmin ? 1 : 0}|${acc?.isModerator ? 1 : 0}|${inst.name ?? ''}|${inst.version ?? ''}|${inst.iconUrl ?? ''}|${inst.themeColor ?? ''}|${getEmojiVersion()}`;
	},
	prefs: [
		'dataSaver',
		'mutingEmojis',
		'advancedMfm',
		'animatedMfm',
		'emojiStyle',
		'disableShowingAnimatedImages',
	],
};

const DRIVE_SLICE_SPEC: PakkiSliceSubscriptionSpec = {
	sessionKey: () => {
		const acc = getAccount();
		const inst = getInstance();
		return `${acc?.id ?? ''}|${acc?.policies?.maxFileSizeMb ?? ''}|${acc?.policies?.driveCapacityMb ?? ''}|${acc?.policies?.watermarkAvailable ? 1 : 0}|${inst.version ?? ''}|${inst.maxFileSize ?? ''}`;
	},
	prefs: [
		'uploadFolder',
		'keepOriginalFilename',
		'defaultImageCompressionLevel',
		'defaultVideoCompressionLevel',
		'watermarkPresets',
		'defaultWatermarkPresetId',
		'imageFramePresets',
	],
};

const NOTE_SLICE_SPEC: PakkiSliceSubscriptionSpec = {
	sessionKey: () => {
		const acc = getAccount();
		const inst = getInstance();
		const mutedVer = readMutedWordsVersion(acc?.mutedWords);
		const hardMutedVer = readHardMutedWordsVersion(acc?.hardMutedWords);
		return `${acc?.id ?? ''}|${acc?.username ?? ''}|${acc?.name ?? ''}|${acc?.avatarUrl ?? ''}|${acc?.avatarBlurhash ?? ''}|${avatarDecorationsKey(acc)}|${acc?.isAdmin ? 1 : 0}|${acc?.isModerator ? 1 : 0}|${acc?.isCat ? 1 : 0}|${acc?.policies?.canUseTranslator ? 1 : 0}|${roleIdsKey(acc)}|${mutedVer}|${hardMutedVer}|${inst.enableUrlPreview ? 1 : 0}|${inst.translatorAvailable ? 1 : 0}|${getEmojiVersion()}`;
	},
	i18n: true,
	prefs: [
		'dataSaver',
		'mediaListWithOneImageAppearance',
		'rememberNoteVisibility',
		'defaultNoteVisibility',
		'defaultNoteLocalOnly',
		'nsfw',
		'confirmWhenRevealingSensitiveMedia',
		'highlightSensitiveMedia',
		'autoplayEmbededPlayerOfUrlPreview',
		'enableHighQualityImagePlaceholders',
		'loadRawImages',
		'disableShowingAnimatedImages',
		'imageNewTab',
		'showMediaListByGridInWideArea',
		'noteClickToOpen',
		'showDetailTimeWhenHover',
		'disableReactionsViewer',
		'showAvailableReactionsFirstInNote',
		'reactionsDisplaySize',
		'limitWidthOfReaction',
		'confirmOnReact',
		'showReactionsCount',
		'enableFallbackReactButton',
		'defaultLike',
		'showClipButtonInNoteFooter',
		'enableTranslateButton',
		'showSoftWordMutedWord',
		'collapseNotesRepliedTo',
		'collapseEverything',
		'alwaysCollapseRenotes',
		'collapseRenotes',
		'useReactionPickerForContextMenu',
		'useNativeUiForVideoAudioPlayer',
		'devMode',
		'showNoteActionsOnlyHover',
		'skipNoteRender',
		'animation',
	],
	storeKeys: ['visibility', 'localOnly', 'like'],
};

const COMPOSER_SLICE_SPEC: PakkiSliceSubscriptionSpec = {
	sessionKey: () => {
		const acc = getAccount();
		const inst = getInstance();
		return `${acc?.id ?? ''}|${acc?.username ?? ''}|${acc?.name ?? ''}|${acc?.avatarUrl ?? ''}|${acc?.avatarBlurhash ?? ''}|${avatarDecorationsKey(acc)}|${acc?.isSilenced ? 1 : 0}|${acc?.policies?.noteDraftLimit ?? ''}|${acc?.policies?.scheduledNoteLimit ?? ''}|${inst.maxNoteTextLength ?? ''}`;
	},
	prefs: [
		'rememberNoteVisibility',
		'defaultNoteVisibility',
		'defaultNoteLocalOnly',
		'keepCw',
		'renderEmojiInPostForm',
		'emojiAutoSpacing',
		'enableUndoClearPostForm',
		'enableQuickAddMfmFunction',
		'devMode',
		'keepOriginalFilename',
		'uploadFolder',
	],
	storeKeys: ['visibility', 'localOnly'],
};

type PakkiSliceStore = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => number;
};

function createPakkiSliceStore(spec: PakkiSliceSubscriptionSpec): PakkiSliceStore {
	let version = 0;
	let lastNotifiedVersion = 0;
	let hasSnapshot = false;
	let lastSessionKey: string | null = null;
	let lastI18nVersion: number | null = null;
	const lastPrefValues: unknown[] = [];
	const lastStoreValues: unknown[] = [];
	const listeners = new Set<() => void>();
	let unsubs: Array<() => void> = [];

	const syncSnapshot = (): boolean => {
		let changed = false;
		if (spec.sessionKey) {
			const nextSessionKey = spec.sessionKey();
			if (hasSnapshot && nextSessionKey !== lastSessionKey) {
				changed = true;
			}
			lastSessionKey = nextSessionKey;
		}
		if (spec.i18n) {
			const nextI18n = getI18nVersion();
			if (hasSnapshot && nextI18n !== lastI18nVersion) {
				changed = true;
			}
			lastI18nVersion = nextI18n;
		}
		if (spec.prefs) {
			for (let i = 0; i < spec.prefs.length; i++) {
				const nextVal = getPref(spec.prefs[i] as never);
				if (hasSnapshot && !Object.is(lastPrefValues[i], nextVal)) {
					changed = true;
				}
				lastPrefValues[i] = nextVal;
			}
		}
		if (spec.storeKeys) {
			for (let i = 0; i < spec.storeKeys.length; i++) {
				const nextVal = getStoreVal(spec.storeKeys[i] as never);
				if (hasSnapshot && !Object.is(lastStoreValues[i], nextVal)) {
					changed = true;
				}
				lastStoreValues[i] = nextVal;
			}
		}
		hasSnapshot = true;
		if (changed) {
			version += 1;
		}
		return changed;
	};

	const notifyAll = () => {
		for (const listener of [...listeners]) {
			listener();
		}
	};

	const handleExternalBump = () => {
		const alreadyBumped = syncSnapshot();
		if (!alreadyBumped) {
			version += 1;
		}
		lastNotifiedVersion = version;
		notifyAll();
	};

	const handleSessionChange = () => {
		syncSnapshot();
		if (version !== lastNotifiedVersion) {
			lastNotifiedVersion = version;
			notifyAll();
		}
	};

	const attach = () => {
		if (unsubs.length > 0) return;
		if (spec.sessionKey) {
			unsubs.push(subscribeSession(handleSessionChange));
		}
		if (spec.i18n) {
			unsubs.push(subscribeI18n(handleExternalBump));
		}
		for (const prefKey of spec.prefs ?? []) {
			unsubs.push(subscribePref(prefKey, handleExternalBump));
		}
		for (const storeKey of spec.storeKeys ?? []) {
			unsubs.push(subscribeStoreKey(storeKey, handleExternalBump));
		}
	};

	const detach = () => {
		if (unsubs.length === 0) return;
		for (const unsub of unsubs) {
			unsub();
		}
		unsubs = [];
	};

	return {
		subscribe(listener: () => void) {
			listeners.add(listener);
			if (listeners.size === 1) {
				attach();
			}
			return () => {
				listeners.delete(listener);
				if (listeners.size === 0) {
					detach();
				}
			};
		},
		getSnapshot() {
			syncSnapshot();
			return version;
		},
	};
}

const EMOJI_SLICE_STORE = createPakkiSliceStore(EMOJI_SLICE_SPEC);
const MFM_SLICE_STORE = createPakkiSliceStore(MFM_SLICE_SPEC);
const DRIVE_SLICE_STORE = createPakkiSliceStore(DRIVE_SLICE_SPEC);
const NOTE_SLICE_STORE = createPakkiSliceStore(NOTE_SLICE_SPEC);
const COMPOSER_SLICE_STORE = createPakkiSliceStore(COMPOSER_SLICE_SPEC);

function usePakkiSliceVersion(store: PakkiSliceStore): number {
	return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function PakkiStandaloneProviders({ children }: { children?: ReactNode }) {
	const emojiVersion = usePakkiSliceVersion(EMOJI_SLICE_STORE);
	const mfmVersion = usePakkiSliceVersion(MFM_SLICE_STORE);
	const driveVersion = usePakkiSliceVersion(DRIVE_SLICE_STORE);
	const noteVersion = usePakkiSliceVersion(NOTE_SLICE_STORE);
	const composerVersion = usePakkiSliceVersion(COMPOSER_SLICE_STORE);
	const suppressHostDriveEchoRef = useRef(false);
	const settingsHandle = useMemo(() => createStandalonePakkiSettingsBridge(), []);
	const previewRequests = useMemo(() => new InFlightRequestDeduplicator(), []);

	useEffect(() => {
		return () => {
			settingsHandle.dispose();
		};
	}, [settingsHandle]);

	useEffect(() => {
		const onCreated = (file: Misskey.entities.DriveFile) => {
			if (!suppressHostDriveEchoRef.current) emitPakkiDriveEvent('driveFileCreated', file);
		};
		const onFilesUpdated = (files: Misskey.entities.DriveFile[]) => {
			if (!suppressHostDriveEchoRef.current) emitPakkiDriveEvent('driveFilesUpdated', files);
		};
		const onFilesDeleted = (files: Misskey.entities.DriveFile[]) => {
			if (!suppressHostDriveEchoRef.current) emitPakkiDriveEvent('driveFilesDeleted', files);
		};
		const onFoldersUpdated = (folders: Misskey.entities.DriveFolder[]) => {
			if (!suppressHostDriveEchoRef.current) emitPakkiDriveEvent('driveFoldersUpdated', folders);
		};
		const onFoldersDeleted = (folders: Misskey.entities.DriveFolder[]) => {
			if (!suppressHostDriveEchoRef.current) emitPakkiDriveEvent('driveFoldersDeleted', folders);
		};
		const u1 = subscribeGlobalEvent('driveFileCreated', onCreated);
		const u2 = subscribeGlobalEvent('driveFilesUpdated', onFilesUpdated);
		const u3 = subscribeGlobalEvent('driveFilesDeleted', onFilesDeleted);
		const u4 = subscribeGlobalEvent('driveFoldersUpdated', onFoldersUpdated);
		const u5 = subscribeGlobalEvent('driveFoldersDeleted', onFoldersDeleted);
		return () => {
			u1();
			u2();
			u3();
			u4();
			u5();
		};
	}, []);

	const emojiRuntimeValue = useMemo<PakkiEmojiPickerRuntime>(() => {
		void emojiVersion;
		const account = getAccount();
		const palettes = getPref('emojiPalettes');
		const mainPaletteId = getPref('emojiPaletteForMain');
		const reactionPaletteId = getPref('emojiPaletteForReaction');
		const pinnedMain = mainPaletteId == null
			? palettes[0]?.emojis ?? getPref('emojiPalette')
			: palettes.find((p) => p.id === mainPaletteId)?.emojis ?? [];
		const pinnedReaction = reactionPaletteId == null
			? palettes[0]?.emojis ?? getPref('emojiPalette')
			: palettes.find((p) => p.id === reactionPaletteId)?.emojis ?? [];
		const recent = getStoreVal('recentlyUsedEmojis');

		return {
			customEmojis: getCustomEmojis(),
			ensureCustomEmojis: () => {
				cancelPakkiWarmup('boot:emojis-sync');
				return fetchCustomEmojisIfNeeded(false, { foreground: true });
			},
			additionalUnicodeEmojiIndexes: getStoreVal('additionalUnicodeEmojiIndexes'),
			pinnedEmojisForMain: pinnedMain,
			pinnedEmojisForReaction: pinnedReaction,
			recentlyUsedEmojis: recent.length > 0 ? recent : readPersistedPakkiRecentlyUsedEmojis(),
			onUpdateRecentlyUsedEmojis: (next) => {
				setStoreVal('recentlyUsedEmojis', next);
			},
			emojiPickerScale: getPref('emojiPickerScale') as PakkiEmojiPickerRuntime['emojiPickerScale'],
			emojiPickerWidth: getPref('emojiPickerWidth') as PakkiEmojiPickerRuntime['emojiPickerWidth'],
			emojiPickerHeight: getPref('emojiPickerHeight') as PakkiEmojiPickerRuntime['emojiPickerHeight'],
			emojiPickerStyle: getPref('emojiPickerStyle'),
			emojiPickerShowRandom: getPref('emojiPickerShowRandom'),
			mutingEmojis: getPref('mutingEmojis'),
			animation: getPref('animation'),
			enableHapticFeedback: getPref('experimental.enableHapticFeedback'),
			currentUser: account
				? {
					id: account.id,
					isAdmin: account.isAdmin,
					isModerator: account.isModerator,
					roles: (account as { roles?: readonly { id: string }[] }).roles,
				}
				: null,
			onNavigateSettings: (path) => navigateTo(path),
		};
	}, [emojiVersion]);

	useEffect(() => {
		setPakkiEmojiPickerRuntime(emojiRuntimeValue, { replace: true });
	}, [emojiRuntimeValue]);

	const mfmValue = useMemo<PakkiMfmContextValue>(() => {
		void mfmVersion;
		const account = getAccount();
		const inst = getInstance();
		const dataSaver = getPref('dataSaver');
		const mutingSet = new Set(getPref('mutingEmojis'));

		return {
			localHost: instanceHost,
			localUrl: instanceUrl,
			currentUser: account
				? {
					id: account.id,
					username: account.username,
					isAdmin: account.isAdmin,
					isModerator: account.isModerator,
				}
				: null,
			localInstance: {
				name: inst.name,
				version: inst.version,
				iconUrl: inst.iconUrl,
				themeColor: inst.themeColor,
			},
			advancedMfm: getPref('advancedMfm'),
			animatedMfm: getPref('animatedMfm'),
			emojiStyle: getPref('emojiStyle'),
			disableShowingAnimatedImages: getPref('disableShowingAnimatedImages'),
			dataSaverAvatar: dataSaver.avatar,
			dataSaverCode: dataSaver.code,
			getLocalCustomEmojiUrl: (name: string) => getCustomEmoji(name)?.url,
			hasLocalEmoji: (name: string) => getCustomEmoji(name) != null,
			isEmojiMuted: (key: string) => mutingSet.has(key) || mutingSet.has(resolveEmojiMuteKey(key)),
			onMuteEmoji: (key: string) => {
				muteEmoji(key);
			},
			onUnmuteEmoji: (key: string) => {
				unmuteEmoji(key);
			},
			onAddToEmojiPalette: addToEmojiPalette,
			onEditEmoji: (name: string) => runLazyPakkiOverlayExclusive('standalone:editEmoji', async () => {
				try {
					const [detailedEmoji, { showPakkiEmojiEditDialog }] = await withLazyPakkiLoadingFeedback(
						() => Promise.all([
							pakkiApiGet<Misskey.entities.EmojiDetailed>('emoji', { name }),
							import('@/pages/admin/content/PakkiEmojiEditDialog.js'),
						]),
					);
					await showPakkiEmojiEditDialog(detailedEmoji);
				} catch (err) {
					await pakkiAlert({
						type: 'error',
						text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
					});
				}
			}),
			getProxiedImageUrl,
			getStaticImageUrl,
			fetchRemoteInstance: fetchRemoteInstanceCached,
			onNavigate: (path: string, behavior?: PakkiMfmNavigationBehavior) => {
				if (behavior === 'browser') {
					const safeHref = sanitizeNavigationUrl(path, typeof window !== 'undefined' ? window.location.origin : undefined);
					if (safeHref) {
						window.location.href = safeHref;
					}
					return;
				}
				if (behavior === 'window') {
					void runLazyPakkiOverlayExclusive(`bridge:openPageWindow:${path}`, async () => {
						try {
							const m = await withLazyPakkiLoadingFeedback(() => import('@/overlays/PakkiPageWindowDialog.js'));
							await m.pakkiOpenPageWindow(path).closed;
						} catch (err) {
							await pakkiAlert({
								type: 'error',
								text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
							});
						}
					});
					return;
				}
				navigateTo(path);
			},
			onCopy: (text: string) => {
				void copyPakkiClipboardText(text);
			},
			subscribeRouteChange: subscribeRoute,
		};
	}, [mfmVersion]);

	const driveValue = useMemo<PakkiDriveContextValue>(() => {
		void driveVersion;
		const currentAccount = getAccount();
		const profileUrl = currentAccount?.id ? `${instanceUrl}/users/${currentAccount.id}` : instanceUrl;
		return {
			currentUser: currentAccount,
			instance: getInstance(),
			uploadFolder: getPref('uploadFolder'),
			keepOriginalFilename: getPref('keepOriginalFilename'),
			defaultImageCompressionLevel: getPref('defaultImageCompressionLevel'),
			defaultVideoCompressionLevel: getPref('defaultVideoCompressionLevel'),
			watermarkPresets: getPref('watermarkPresets'),
			defaultWatermarkPresetId: getPref('defaultWatermarkPresetId'),
			imageFramePresets: getPref('imageFramePresets'),
			preprocessFile: (item, signal, onProgress) => preprocessPakkiUploadItem(item, signal, onProgress, {
				watermarkAvailable: Boolean(getAccount()?.policies?.watermarkAvailable),
				renderContext: {
					profileUrl,
					renderQrCodeSvg: settingsHandle.bridge.renderQrCodeSvg,
				},
			}),
			editImageFile: editUploaderImageFile,
			onUploadFolderChanged: (folderId) => {
				commitPref('uploadFolder', folderId);
			},
			onFileCreated: (file) => {
				suppressHostDriveEchoRef.current = true;
				try {
					emitGlobalEvent('driveFileCreated', file);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
			onFileUpdated: (file) => {
				suppressHostDriveEchoRef.current = true;
				try {
					emitGlobalEvent('driveFilesUpdated', [file]);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
			onFileDeleted: (fileId) => {
				suppressHostDriveEchoRef.current = true;
				try {
					emitGlobalEvent('driveFilesDeleted', [{ id: fileId } as Misskey.entities.DriveFile]);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
			onFolderUpdated: (folder) => {
				suppressHostDriveEchoRef.current = true;
				try {
					emitGlobalEvent('driveFoldersUpdated', [folder]);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
			onFolderDeleted: (folderId) => {
				suppressHostDriveEchoRef.current = true;
				try {
					emitGlobalEvent('driveFoldersDeleted', [{ id: folderId } as Misskey.entities.DriveFolder]);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
		};
	}, [driveVersion, settingsHandle.bridge.renderQrCodeSvg]);

	const noteValue = useMemo<PakkiNoteContextValue>(() => {
		void noteVersion;
		const account = getAccount();
		const inst = getInstance();
		const dataSaver = getPref('dataSaver');
		const mediaAppearance = getPref('mediaListWithOneImageAppearance');
		const rememberVis = getPref('rememberNoteVisibility');
		const defaultVisibility = rememberVis ? getStoreVal('visibility') : getPref('defaultNoteVisibility');
		const defaultLocalOnly = rememberVis ? getStoreVal('localOnly') : getPref('defaultNoteLocalOnly');

		return {
			currentUser: account,
			localHost: instanceHost,
			nsfw: getPref('nsfw'),
			confirmWhenRevealingSensitiveMedia: getPref('confirmWhenRevealingSensitiveMedia'),
			highlightSensitiveMedia: getPref('highlightSensitiveMedia'),
			dataSaverMedia: dataSaver.media,
			dataSaverAvatar: dataSaver.avatar,
			dataSaverUrlPreviewThumbnail: dataSaver.urlPreviewThumbnail,
			disableUrlPreview: dataSaver.disableUrlPreview,
			enableUrlPreview: inst.enableUrlPreview,
			autoplayEmbededPlayerOfUrlPreview: getPref('autoplayEmbededPlayerOfUrlPreview'),
			enableHighQualityImagePlaceholders: getPref('enableHighQualityImagePlaceholders'),
			loadRawImages: getPref('loadRawImages'),
			disableShowingAnimatedImages: getPref('disableShowingAnimatedImages'),
			imageNewTab: getPref('imageNewTab'),
			mediaListLayout: mediaAppearance === 'expand' ? 'default' : mediaAppearance,
			showMediaListByGridInWideArea: getPref('showMediaListByGridInWideArea'),
			mutedWords: (account?.mutedWords ?? []) as ReadonlyArray<string | string[]>,
			hardMutedWords: (account?.hardMutedWords ?? []) as ReadonlyArray<string | string[]>,
			defaultNoteVisibility: defaultVisibility,
			defaultNoteLocalOnly: defaultLocalOnly,
			noteClickToOpen: getPref('noteClickToOpen'),
			showDetailTimeWhenHover: getPref('showDetailTimeWhenHover'),
			showReactions: !getPref('disableReactionsViewer'),
			disableReactionsViewer: getPref('disableReactionsViewer'),
			showAvailableReactionsFirstInNote: getPref('showAvailableReactionsFirstInNote'),
			reactionDisplaySize: getPref('reactionsDisplaySize'),
			limitWidthOfReaction: getPref('limitWidthOfReaction'),
			confirmWhenReacting: false,
			confirmOnReact: getPref('confirmOnReact'),
			showReactionsCount: getPref('showReactionsCount'),
			enableFallbackReactButton: getPref('enableFallbackReactButton'),
			defaultLike: getStoreVal('like') ?? getPref('defaultLike'),
			showClipButtonInNoteFooter: getPref('showClipButtonInNoteFooter'),
			enableTranslateButton: getPref('enableTranslateButton'),
			canTranslate: Boolean(account != null && account.policies?.canUseTranslator && inst.translatorAvailable),
			showSoftWordMutedWord: getPref('showSoftWordMutedWord'),
			collapseNotesRepliedTo: getPref('collapseNotesRepliedTo'),
			collapseEverything: getPref('collapseEverything'),
			alwaysCollapseRenotes: getPref('alwaysCollapseRenotes'),
			collapseRenotes: getPref('collapseRenotes'),
			useReactionPickerForContextMenu: getPref('useReactionPickerForContextMenu'),
			useNativeVideoAudioControls: getPref('useNativeUiForVideoAudioPlayer'),
			isModerator: Boolean(account?.isModerator),
			devMode: getPref('devMode'),
			lang: versatileLang,
			showNoteActionsOnlyHover: getPref('showNoteActionsOnlyHover'),
			skipNoteRender: getPref('skipNoteRender'),
			isLocalEmojiAvailable: (name, note) => {
				const emoji = getCustomEmoji(name);
				return emoji != null && (!note || checkPakkiReactionPermissions(account, note, emoji));
			},
			resolveStaticImageUrl: getStaticImageUrl,
			onNavigate: (path: string) => {
				navigateTo(path);
			},
			onReply: (note: Misskey.entities.Note) => {
				void pakkiPost({
					reply: note,
					channel: note.channel,
				});
			},
			onQuote: (note: Misskey.entities.Note) => {
				void pakkiPost({
					renote: note,
					channel: note.channel,
				});
			},
			onOpenReactionPicker: (anchorEl, rawNote, onPick) => {
				pakkiReactionPicker.show(anchorEl, rawNote, onPick);
			},
			getNoteMenuItems: (rawNote, helpers) => buildNoteMenuItems(rawNote, helpers),
			onOpenNoteMenu: (anchorEl, rawNote, helpers) => {
				void pakkiPopupMenu(buildNoteMenuItems(rawNote, helpers), anchorEl);
			},
			onOpenNoteContextMenu: (ev, rawNote, helpers) => {
				void pakkiContextMenu(
					buildNoteMenuItems(rawNote, helpers),
					ev.nativeEvent as unknown as PointerEvent,
				);
			},
			onOpenClipMenu: (anchorEl, rawNote, currentClip) => {
				void getNoteClipMenuItems(rawNote, currentClip).then((menu) => pakkiPopupMenu(menu, anchorEl));
			},
			onOpenRenoteMenu: (anchorEl, rawNote, appearNote) => {
				void pakkiPopupMenu(buildRenoteMenuItems(anchorEl, rawNote, appearNote), anchorEl);
			},
			onOpenLightbox: (files, index, opts) => {
				const targetFile = files[index];
				const previewable = files.filter((media) => isPreviewableMedia(media.type));
				if (previewable.length === 0) return;

				const contents: PakkiLightboxContent[] = previewable.map((media) => ({
					id: media.id,
					type: getLightboxMediaType(media.type),
					url: media.url,
					thumbnailUrl: media.thumbnailUrl,
					width: media.properties?.width,
					height: media.properties?.height,
					filename: media.name,
					isSensitive: media.isSensitive,
					blurhash: media.blurhash,
					comment: media.comment,
					sourceElement: opts?.sourceElements?.get(media.id) ?? null,
				}));
				const resolvedIndex = targetFile ? contents.findIndex((item) => item.id === targetFile.id) : index;
				const defaultIndex = resolvedIndex >= 0 ? resolvedIndex : 0;

				pakkiOpenLightbox(contents, {
					defaultIndex,
					initiallyRevealedContentIds: opts?.initiallyRevealedIds,
					highlightSensitiveMedia: getPref('highlightSensitiveMedia'),
					confirmSensitiveReveal: getPref('confirmWhenRevealingSensitiveMedia'),
					useNativeVideoAudioControls: getPref('useNativeUiForVideoAudioPlayer'),
				});
			},
			fetchThreadConversation: fetchThreadConversationCached,
			fetchUrlPreview: (targetUrl, lang = versatileLang) => previewRequests.run(JSON.stringify([targetUrl, lang]), async () => {
				try {
					const res = await window.fetch(`/url?url=${encodeURIComponent(targetUrl)}&lang=${encodeURIComponent(lang)}`);
					if (!res.ok) return null;
					return (await res.json()) as PakkiUrlPreviewSummary;
				} catch {
					return null;
				}
			}),
			onPlayReactionEffect: (reaction: string, buttonEl: HTMLElement) => {
				if (!getPref('animation')) return;
				const rect = buttonEl.getBoundingClientRect();
				const emojiName = reaction.startsWith(':') && reaction.endsWith(':') ? reaction.slice(1, -1) : null;
				const emojiUrl = emojiName ? getCustomEmoji(emojiName)?.url : undefined;
				pakkiPlayReactionEffect(reaction, rect.left + 16, rect.top + (buttonEl.offsetHeight / 2), emojiUrl);
			},
			onReactFeedback: () => {
				triggerHapticFeedback();
			},
			onPlayRipple: (targetEl: HTMLElement) => {
				if (!getPref('animation')) return;
				const rect = targetEl.getBoundingClientRect();
				pakkiPlayRippleEffect(rect.left + (targetEl.offsetWidth / 2), rect.top + (targetEl.offsetHeight / 2));
			},
			onNoteDeleted: (noteId: string) => {
				emitGlobalEvent('noteDeleted', noteId);
			},
			onRequireLogin: async (noteId: string) => {
				return await openPleaseLogin({
					openOnRemote: {
						type: 'lookup',
						url: `${instanceUrl}/notes/${noteId}`,
					},
				});
			},
			subscribeRouteChange: subscribeRoute,
		};
	}, [noteVersion, previewRequests]);

	const composerValue = useMemo<Partial<PakkiPostFormRuntime>>(() => {
		void composerVersion;
		const rememberVis = getPref('rememberNoteVisibility');
		const defaultVisibility = rememberVis ? getStoreVal('visibility') : getPref('defaultNoteVisibility');
		const defaultLocalOnly = rememberVis ? getStoreVal('localOnly') : getPref('defaultNoteLocalOnly');

		return {
			currentUser: getAccount(),
			localHost: instanceHost,
			localUrl: instanceUrl,
			maxNoteTextLength: getInstance().maxNoteTextLength,
			maxCwTextLength: MAX_CW_TEXT_LENGTH,
			defaultVisibility,
			defaultLocalOnly,
			rememberNoteVisibility: rememberVis,
			keepCw: getPref('keepCw'),
			renderEmojiInPostForm: getPref('renderEmojiInPostForm'),
			emojiAutoSpacing: getPref('emojiAutoSpacing'),
			enableUndoClearPostForm: getPref('enableUndoClearPostForm'),
			enableQuickAddMfmFunction: getPref('enableQuickAddMfmFunction'),
			devMode: getPref('devMode'),
			keepOriginalFilename: getPref('keepOriginalFilename'),
			uploadFolder: getPref('uploadFolder'),
			driveContext: driveValue,
			onSelectUser: async (opts) => await selectUser(opts),
			onPosted: (note: Misskey.entities.Note) => {
				incNotesCount();
				emitGlobalEvent('notePosted', note);
			},
			onUpdated: (note: Misskey.entities.Note) => {
				emitGlobalEvent('noteUpdated', note);
			},
		};
	}, [composerVersion, driveValue]);

	return createElement(
		PakkiSettingsProvider,
		{ value: settingsHandle.bridge },
		createElement(
			PakkiEmojiPickerProvider,
			{ value: emojiRuntimeValue },
			createElement(
				PakkiMfmProvider,
				{ value: mfmValue },
				createElement(
					PakkiDriveProvider,
					{ value: driveValue },
					createElement(
						PakkiNoteProvider,
						{ value: noteValue },
						createElement(PakkiPostFormProvider, { value: composerValue }, children),
					),
				),
			),
		),
	);
}
