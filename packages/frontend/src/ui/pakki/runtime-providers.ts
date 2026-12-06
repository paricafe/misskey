/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { markRaw, ref, shallowRef, unref, watchEffect } from 'vue';
import type * as Misskey from 'misskey-js';
import { host as instanceHost, url as instanceUrl } from '@@/js/config.js';
import { versatileLang } from '@@/js/intl-const.js';
import { PakkiMfmProvider } from '@pakki/mfm/mfm-context.js';
import type { PakkiMfmContextValue, PakkiMfmNavigationBehavior } from '@pakki/mfm/mfm-context.js';
import { PakkiDriveProvider, emitPakkiDriveEvent } from '@pakki/drive/PakkiDriveProvider.js';
import type { PakkiDriveContextValue } from '@pakki/drive/drive-types.js';
import { PakkiNoteProvider } from '@pakki/note/note-context.js';
import type { PakkiNoteContextValue, PakkiUrlPreviewSummary } from '@pakki/note/note-context.js';
import { PakkiPostFormProvider } from '@pakki/composer/composer-context.js';
import type { PakkiPostFormRuntime } from '@pakki/composer/composer-context.js';
import { PakkiSettingsProvider } from '@pakki/core/settings-context.js';
import type { PakkiMenuItemInput, PakkiMenuRadioValue } from '@pakki/overlays/pakki-menu-types.js';
import { createFrontendPakkiSettingsBridge } from './settings-bridge.js';
import type { MenuItem as VueMenuItem } from '@/types/menu.js';
import type { Content as LightboxContent } from '@/components/MkLightbox.item.vue';
import MkReactionEffect from '@/components/MkReactionEffect.vue';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import { customEmojis, customEmojisMap } from '@/custom-emojis.js';
import { globalEvents } from '@/events.js';
import { $i, incNotesCount } from '@/i.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import * as os from '@/os.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import { store } from '@/store.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import {
	extractCustomEmojiHost,
	extractCustomEmojiName,
	makeEmojiMuteKey,
	mute as muteEmoji,
	unmute as unmuteEmoji,
} from '@/utility/emoji-mute.js';
import { addToEmojiPalette } from '@/utility/emoji-palette.js';
import { getNoteClipMenu, getNoteMenu, getRenoteMenu } from '@/utility/get-note-menu.js';
import { fetchRemoteInstanceCached } from '@/utility/instance-info-cache.js';
import { getType, isPreviewable } from '@/utility/lightbox.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/utility/media-proxy.js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import { pleaseLogin } from '@/utility/please-login.js';
import { reactionPicker } from '@/utility/reaction-picker.js';
import { getCachedThreadConversation } from '@/utility/thread-conversation-cache.js';

const MAX_CW_TEXT_LENGTH = 100;

function isPromiseLike(value: unknown): value is Promise<unknown> {
	return value != null && typeof (value as PromiseLike<unknown>).then === 'function';
}

function resolveEmojiMuteKey(rawKey: string): string {
	if (rawKey.startsWith(':') && rawKey.endsWith(':') && rawKey.length >= 2) {
		return makeEmojiMuteKey({
			name: extractCustomEmojiName(rawKey),
			host: extractCustomEmojiHost(rawKey),
		});
	}
	const atIdx = rawKey.indexOf('@');
	if (atIdx > 0 && !/\s/.test(rawKey)) {
		const name = rawKey.slice(0, atIdx);
		const rawHost = rawKey.slice(atIdx + 1);
		const host = rawHost === '' || rawHost === '.' ? null : rawHost;
		return makeEmojiMuteKey({ name, host });
	}
	if (customEmojisMap.has(rawKey) || /^[a-z0-9_+-]+$/i.test(rawKey)) {
		return makeEmojiMuteKey({ name: rawKey, host: null });
	}
	return rawKey;
}

function convertSingleVueMenuItem(
	item: VueMenuItem | { type: 'pending' } | null | undefined,
	helpers?: { translate: () => void },
): PakkiMenuItemInput {
	if (item == null) return null;
	if (isPromiseLike(item)) {
		return item.then((resolved) => convertSingleVueMenuItem(resolved as VueMenuItem | { type: 'pending' } | null | undefined, helpers)) as PakkiMenuItemInput;
	}

	switch (item.type) {
		case 'divider':
			return { type: 'divider' };
		case 'pending':
			return { type: 'pending' };
		case 'label':
			return {
				type: 'label',
				text: unref(item.text),
				caption: item.caption != null ? unref(item.caption) : undefined,
			};
		case 'link':
			return {
				type: 'link',
				text: unref(item.text),
				caption: item.caption != null ? unref(item.caption) : undefined,
				icon: item.icon,
				to: item.to,
				indicate: item.indicate,
				avatar: item.avatar,
			};
		case 'a':
			return {
				type: 'a',
				text: unref(item.text),
				caption: item.caption != null ? unref(item.caption) : undefined,
				icon: item.icon,
				href: item.href,
				target: item.target,
				download: item.download,
				indicate: item.indicate,
			};
		case 'user':
			return {
				type: 'user',
				user: item.user,
				active: item.active,
				indicate: item.indicate,
				action: (ev) => {
					item.action(ev.nativeEvent as unknown as PointerEvent);
				},
			};
		case 'switch':
			return {
				type: 'switch',
				text: unref(item.text),
				caption: item.caption != null ? unref(item.caption) : undefined,
				icon: item.icon,
				checked: item.ref.value,
				disabled: item.disabled != null ? unref(item.disabled) : undefined,
				onChange: (next) => {
					item.ref.value = next;
				},
			};
		case 'radio':
			return {
				type: 'radio',
				text: unref(item.text),
				caption: item.caption != null ? unref(item.caption) : undefined,
				icon: item.icon,
				value: item.ref.value,
				disabled: item.disabled != null ? unref(item.disabled) : undefined,
				options: item.options.map((opt) => ({
					label: opt.label,
					value: opt.value as PakkiMenuRadioValue,
				})),
				onChange: (next) => {
					item.ref.value = next;
				},
			};
		case 'radioOption':
			return {
				type: 'radioOption',
				text: unref(item.text),
				caption: item.caption != null ? unref(item.caption) : undefined,
				active: item.active != null ? unref(item.active) : undefined,
				action: (ev) => {
					item.action(ev.nativeEvent as unknown as PointerEvent);
				},
			};
		case 'parent': {
			const rawChildren = item.children;
			return {
				type: 'parent',
				text: unref(item.text),
				caption: item.caption != null ? unref(item.caption) : undefined,
				icon: item.icon,
				children: typeof rawChildren === 'function'
					? () => Promise.resolve(rawChildren()).then((children) => convertVueMenuToPakkiMenu(children, helpers))
					: convertVueMenuToPakkiMenu(rawChildren, helpers),
			};
		}
		case 'component':
			return null;
		default: {
			const itemText = unref(item.text);
			const isTranslateAction = Boolean(helpers?.translate) && item.icon === 'ti ti-language-hiragana' && itemText === i18n.ts.translate;
			return {
				type: 'button',
				text: itemText,
				caption: item.caption != null ? unref(item.caption) : undefined,
				icon: item.icon,
				indicate: item.indicate,
				danger: item.danger,
				active: item.active != null ? unref(item.active) : undefined,
				avatar: item.avatar,
				action: (ev) => {
					if (isTranslateAction && helpers) {
						helpers.translate();
						return;
					}
					item.action(ev.nativeEvent as unknown as PointerEvent);
				},
			};
		}
	}
}

function convertVueMenuToPakkiMenu(
	items: readonly (VueMenuItem | { type: 'pending' } | null | undefined)[],
	helpers?: { translate: () => void },
): PakkiMenuItemInput[] {
	return items.map((item) => convertSingleVueMenuItem(item, helpers));
}

function subscribeRouterChange(cb: () => void): () => void {
	mainRouter.addListener('change', cb);
	return () => {
		mainRouter.removeListener('change', cb);
	};
}

function trackProviderReactiveDeps(): void {
	void customEmojis.value;
	void customEmojisMap.size;
	void instance.name;
	void instance.version;
	void instance.iconUrl;
	void instance.themeColor;
	void instance.maxNoteTextLength;
	void instance.maxFileSize;
	void instance.enableUrlPreview;
	void instance.translatorAvailable;
	void store.r.like.value;
	void store.r.visibility.value;
	void store.r.localOnly.value;
	void store.r.showPreview.value;
	void prefer.r.advancedMfm.value;
	void prefer.r.animatedMfm.value;
	void prefer.r.emojiStyle.value;
	void prefer.r.disableShowingAnimatedImages.value;
	void prefer.r.dataSaver.value;
	void prefer.r.mutingEmojis.value;
	void prefer.r.nsfw.value;
	void prefer.r.confirmWhenRevealingSensitiveMedia.value;
	void prefer.r.highlightSensitiveMedia.value;
	void prefer.r.expandUrlPreviewAutomatically.value;
	void prefer.r.autoplayEmbededPlayerOfUrlPreview.value;
	void prefer.r.enableHighQualityImagePlaceholders.value;
	void prefer.r.loadRawImages.value;
	void prefer.r.imageNewTab.value;
	void prefer.r.mediaListWithOneImageAppearance.value;
	void prefer.r.showMediaListByGridInWideArea.value;
	void prefer.r.useStickyIcons.value;
	void prefer.r.noteClickToOpen.value;
	void prefer.r.showDetailTimeWhenHover.value;
	void prefer.r.disableReactionsViewer.value;
	void prefer.r.showAvailableReactionsFirstInNote.value;
	void prefer.r.reactionsDisplaySize.value;
	void prefer.r.limitWidthOfReaction.value;
	void prefer.r.confirmOnReact.value;
	void prefer.r.showReactionsCount.value;
	void prefer.r.enableFallbackReactButton.value;
	void prefer.r.defaultLike.value;
	void prefer.r.showClipButtonInNoteFooter.value;
	void prefer.r.enableTranslateButton.value;
	void prefer.r.showSoftWordMutedWord.value;
	void prefer.r.collapseNotesRepliedTo.value;
	void prefer.r.collapseEverything.value;
	void prefer.r.alwaysCollapseRenotes.value;
	void prefer.r.collapseRenotes.value;
	void prefer.r.useReactionPickerForContextMenu.value;
	void prefer.r.useNativeUiForVideoAudioPlayer.value;
	void prefer.r.devMode.value;
	void prefer.r.showNoteActionsOnlyHover.value;
	void prefer.r.skipNoteRender.value;
	void prefer.r.rememberNoteVisibility.value;
	void prefer.r.defaultNoteVisibility.value;
	void prefer.r.defaultNoteLocalOnly.value;
	void prefer.r.keepCw.value;
	void prefer.r.renderEmojiInPostForm.value;
	void prefer.r.emojiAutoSpacing.value;
	void prefer.r.enableUndoClearPostForm.value;
	void prefer.r.enableQuickAddMfmFunction.value;
	void prefer.r.keepOriginalFilename.value;
	void prefer.r.uploadFolder.value;
	void prefer.r.defaultImageCompressionLevel.value;
	void prefer.r.defaultVideoCompressionLevel.value;
	void prefer.r.watermarkPresets.value;
	void prefer.r.defaultWatermarkPresetId.value;
	void prefer.r.imageFramePresets.value;
	if ($i) {
		void $i.id;
		void $i.username;
		void $i.name;
		void $i.avatarUrl;
		void $i.isAdmin;
		void $i.isModerator;
		void $i.isSilenced;
		void $i.mutedWords;
		void $i.hardMutedWords;
		void $i.policies;
		void $i.policies?.canUseTranslator;
		void $i.policies?.watermarkAvailable;
		void $i.policies?.maxFileSizeMb;
		void $i.policies?.driveCapacityMb;
		void $i.policies?.scheduledNoteLimit;
		void $i.policies?.noteDraftLimit;
	}
}

export function PakkiFrontendProviders({ children }: { children?: ReactNode }) {
	const [version, setVersion] = useState(0);
	const suppressHostDriveEchoRef = useRef(false);
	const settingsHandle = useMemo(() => createFrontendPakkiSettingsBridge(), []);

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
		globalEvents.on('driveFileCreated', onCreated);
		globalEvents.on('driveFilesUpdated', onFilesUpdated);
		globalEvents.on('driveFilesDeleted', onFilesDeleted);
		globalEvents.on('driveFoldersUpdated', onFoldersUpdated);
		globalEvents.on('driveFoldersDeleted', onFoldersDeleted);
		return () => {
			globalEvents.off('driveFileCreated', onCreated);
			globalEvents.off('driveFilesUpdated', onFilesUpdated);
			globalEvents.off('driveFilesDeleted', onFilesDeleted);
			globalEvents.off('driveFoldersUpdated', onFoldersUpdated);
			globalEvents.off('driveFoldersDeleted', onFoldersDeleted);
		};
	}, []);

	useEffect(() => {
		let initialized = false;
		const stop = watchEffect(() => {
			trackProviderReactiveDeps();
			if (initialized) {
				setVersion((prev) => prev + 1);
			}
		});
		initialized = true;
		return () => {
			stop();
		};
	}, []);

	const mfmValue = useMemo<PakkiMfmContextValue>(() => {
		void version;
		const dataSaver = prefer.r.dataSaver.value;
		const mutingSet = new Set(prefer.r.mutingEmojis.value);

		return {
			localHost: instanceHost,
			localUrl: instanceUrl,
			currentUser: $i
				? {
					id: $i.id,
					username: $i.username,
					isAdmin: $i.isAdmin,
					isModerator: $i.isModerator,
				}
				: null,
			localInstance: {
				name: instance.name,
				version: instance.version,
				iconUrl: instance.iconUrl,
				themeColor: instance.themeColor,
			},
			advancedMfm: prefer.r.advancedMfm.value,
			animatedMfm: prefer.r.animatedMfm.value,
			emojiStyle: prefer.r.emojiStyle.value,
			disableShowingAnimatedImages: prefer.r.disableShowingAnimatedImages.value,
			dataSaverAvatar: dataSaver.avatar,
			dataSaverCode: dataSaver.code,
			getLocalCustomEmojiUrl: (name: string) => customEmojisMap.get(name)?.url,
			hasLocalEmoji: (name: string) => customEmojisMap.has(name),
			isEmojiMuted: (key: string) => mutingSet.has(key) || mutingSet.has(resolveEmojiMuteKey(key)),
			onMuteEmoji: async (key: string) => {
				const resolvedKey = resolveEmojiMuteKey(key);
				if (!prefer.s.mutingEmojis.includes(resolvedKey)) {
					await muteEmoji(resolvedKey);
				}
			},
			onUnmuteEmoji: (key: string) => {
				unmuteEmoji(resolveEmojiMuteKey(key));
			},
			onAddToEmojiPalette: addToEmojiPalette,
			onEditEmoji: async (name: string) => {
				const detailedEmoji = await misskeyApiGet('emoji', { name });
				const { dispose } = await os.popupAsyncWithDialog(
					import('@/pages/emoji-edit-dialog.vue').then((mod) => mod.default),
					{ emoji: detailedEmoji },
					{ closed: () => dispose() },
				);
			},
			getProxiedImageUrl,
			getStaticImageUrl,
			fetchRemoteInstance: fetchRemoteInstanceCached,
			onNavigate: (path: string, behavior?: PakkiMfmNavigationBehavior) => {
				if (behavior === 'browser') {
					window.location.href = path;
					return;
				}
				if (behavior === 'window') {
					os.pageWindow(path);
					return;
				}
				mainRouter.pushByPath(path);
			},
			onCopy: (text: string) => {
				copyToClipboard(text);
			},
			subscribeRouteChange: subscribeRouterChange,
		};
	}, [version]);

	const driveValue = useMemo<PakkiDriveContextValue>(() => {
		void version;
		return {
			currentUser: $i,
			instance,
			uploadFolder: prefer.r.uploadFolder.value,
			keepOriginalFilename: prefer.r.keepOriginalFilename.value,
			defaultImageCompressionLevel: prefer.r.defaultImageCompressionLevel.value,
			defaultVideoCompressionLevel: prefer.r.defaultVideoCompressionLevel.value,
			watermarkPresets: prefer.r.watermarkPresets.value,
			defaultWatermarkPresetId: prefer.r.defaultWatermarkPresetId.value,
			imageFramePresets: prefer.r.imageFramePresets.value,
			onUploadFolderChanged: (folderId) => {
				prefer.commit('uploadFolder', folderId);
			},
			onFileCreated: (file) => {
				suppressHostDriveEchoRef.current = true;
				try {
					globalEvents.emit('driveFileCreated', file);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
			onFileUpdated: (file) => {
				suppressHostDriveEchoRef.current = true;
				try {
					globalEvents.emit('driveFilesUpdated', [file]);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
			onFileDeleted: (fileId) => {
				suppressHostDriveEchoRef.current = true;
				try {
					globalEvents.emit('driveFilesDeleted', [{ id: fileId } as Misskey.entities.DriveFile]);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
			onFolderUpdated: (folder) => {
				suppressHostDriveEchoRef.current = true;
				try {
					globalEvents.emit('driveFoldersUpdated', [folder]);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
			onFolderDeleted: (folderId) => {
				suppressHostDriveEchoRef.current = true;
				try {
					globalEvents.emit('driveFoldersDeleted', [{ id: folderId } as Misskey.entities.DriveFolder]);
				} finally {
					suppressHostDriveEchoRef.current = false;
				}
			},
		};
	}, [version]);

	const noteValue = useMemo<PakkiNoteContextValue>(() => {
		void version;
		const dataSaver = prefer.r.dataSaver.value;
		const mediaAppearance = prefer.r.mediaListWithOneImageAppearance.value;
		const defaultVisibility = prefer.r.rememberNoteVisibility.value
			? store.r.visibility.value
			: prefer.r.defaultNoteVisibility.value;
		const defaultLocalOnly = prefer.r.rememberNoteVisibility.value
			? store.r.localOnly.value
			: prefer.r.defaultNoteLocalOnly.value;

		return {
			currentUser: $i,
			localHost: instanceHost,
			nsfw: prefer.r.nsfw.value,
			confirmWhenRevealingSensitiveMedia: prefer.r.confirmWhenRevealingSensitiveMedia.value,
			highlightSensitiveMedia: prefer.r.highlightSensitiveMedia.value,
			dataSaverMedia: dataSaver.media,
			dataSaverAvatar: dataSaver.avatar,
			dataSaverUrlPreviewThumbnail: dataSaver.urlPreviewThumbnail,
			disableUrlPreview: dataSaver.disableUrlPreview,
			enableUrlPreview: instance.enableUrlPreview,
			expandUrlPreviewAutomatically: prefer.r.expandUrlPreviewAutomatically.value,
			autoplayEmbededPlayerOfUrlPreview: prefer.r.autoplayEmbededPlayerOfUrlPreview.value,
			enableHighQualityImagePlaceholders: prefer.r.enableHighQualityImagePlaceholders.value,
			loadRawImages: prefer.r.loadRawImages.value,
			disableShowingAnimatedImages: prefer.r.disableShowingAnimatedImages.value,
			imageNewTab: prefer.r.imageNewTab.value,
			mediaListLayout: mediaAppearance === 'expand' ? 'default' : mediaAppearance,
			showMediaListByGridInWideArea: prefer.r.showMediaListByGridInWideArea.value,
			mutedWords: $i?.mutedWords ?? [],
			hardMutedWords: $i?.hardMutedWords ?? [],
			defaultNoteVisibility: defaultVisibility,
			defaultNoteLocalOnly: defaultLocalOnly,
			useStickyIcons: prefer.r.useStickyIcons.value,
			noteClickToOpen: prefer.r.noteClickToOpen.value,
			showDetailTimeWhenHover: prefer.r.showDetailTimeWhenHover.value,
			showReactions: !prefer.r.disableReactionsViewer.value,
			disableReactionsViewer: prefer.r.disableReactionsViewer.value,
			showAvailableReactionsFirstInNote: prefer.r.showAvailableReactionsFirstInNote.value,
			reactionDisplaySize: prefer.r.reactionsDisplaySize.value,
			limitWidthOfReaction: prefer.r.limitWidthOfReaction.value,
			confirmWhenReacting: false,
			confirmOnReact: prefer.r.confirmOnReact.value,
			showReactionsCount: prefer.r.showReactionsCount.value,
			enableFallbackReactButton: prefer.r.enableFallbackReactButton.value,
			defaultLike: store.r.like.value ?? prefer.r.defaultLike.value,
			showClipButtonInNoteFooter: prefer.r.showClipButtonInNoteFooter.value,
			enableTranslateButton: prefer.r.enableTranslateButton.value,
			canTranslate: Boolean($i != null && $i.policies?.canUseTranslator && instance.translatorAvailable),
			showSoftWordMutedWord: prefer.r.showSoftWordMutedWord.value,
			collapseNotesRepliedTo: prefer.r.collapseNotesRepliedTo.value,
			collapseEverything: prefer.r.collapseEverything.value,
			alwaysCollapseRenotes: prefer.r.alwaysCollapseRenotes.value,
			collapseRenotes: prefer.r.collapseRenotes.value,
			useReactionPickerForContextMenu: prefer.r.useReactionPickerForContextMenu.value,
			useNativeVideoAudioControls: prefer.r.useNativeUiForVideoAudioPlayer.value,
			isModerator: Boolean($i?.isModerator),
			devMode: prefer.r.devMode.value,
			lang: versatileLang,
			showNoteActionsOnlyHover: prefer.r.showNoteActionsOnlyHover.value,
			skipNoteRender: prefer.r.skipNoteRender.value,
			isLocalEmojiAvailable: (name: string) => customEmojisMap.has(name),
			resolveStaticImageUrl: getStaticImageUrl,
			onNavigate: (path: string) => {
				mainRouter.pushByPath(path);
			},
			onReply: (note: Misskey.entities.Note) => {
				void os.post({ reply: note, channel: note.channel });
			},
			onQuote: (note: Misskey.entities.Note) => {
				void os.post({ renote: note, channel: note.channel });
			},
			onOpenReactionPicker: (anchorEl, rawNote, onPick) => {
				void reactionPicker.show(anchorEl, rawNote, onPick);
			},
			getNoteMenuItems: (rawNote, helpers) => {
				const { menu } = getNoteMenu({
					note: rawNote,
					translation: ref(null),
					translating: ref(false),
					currentClip: helpers.currentClip ?? null,
				});
				return convertVueMenuToPakkiMenu(menu, helpers);
			},
			onOpenNoteMenu: (anchorEl, rawNote, helpers) => {
				const { menu, cleanup } = getNoteMenu({
					note: rawNote,
					translation: ref(null),
					translating: ref(false),
					currentClip: helpers.currentClip ?? null,
				});
				void os.popupMenu(menu, anchorEl).finally(cleanup);
			},
			onOpenNoteContextMenu: (ev, rawNote, helpers) => {
				const { menu, cleanup } = getNoteMenu({
					note: rawNote,
					translation: ref(null),
					translating: ref(false),
					currentClip: helpers.currentClip ?? null,
				});
				void os.contextMenu(menu, ev.nativeEvent as unknown as PointerEvent).finally(cleanup);
			},
			onOpenClipMenu: (anchorEl, rawNote, currentClip) => {
				void getNoteClipMenu({ note: rawNote, currentClip: currentClip ?? null }).then((menu) => os.popupMenu(menu, anchorEl));
			},
			onOpenRenoteMenu: (anchorEl, rawNote) => {
				const { menu } = getRenoteMenu({
					note: rawNote,
					renoteButton: shallowRef(anchorEl),
				});
				void os.popupMenu(menu, anchorEl);
			},
			onOpenLightbox: (files, index, opts) => {
				const targetFile = files[index];
				const previewable = files.filter((media) => isPreviewable(media.type));
				if (previewable.length === 0) return;

				const contents: LightboxContent[] = previewable.map((media) => {
					const el = opts?.sourceElements?.get(media.id);
					return {
						id: media.id,
						type: getType(media.type),
						url: media.url,
						thumbnailUrl: media.thumbnailUrl,
						width: media.properties.width,
						height: media.properties.height,
						filename: media.name,
						file: media,
						sourceElement: el ? markRaw(el) : null,
					};
				});
				const resolvedIndex = targetFile ? contents.findIndex((item) => item.id === targetFile.id) : index;
				const defaultIndex = resolvedIndex >= 0 ? resolvedIndex : 0;

				void (async () => {
					const { dispose } = await os.popupAsyncWithDialog(
						import('@/components/MkLightbox.vue').then((mod) => mod.default),
						{
							defaultIndex,
							contents,
							initiallyRevealedContentIds: opts?.initiallyRevealedIds,
							user: undefined,
						},
						{
							closed: () => dispose(),
						},
					);
				})();
			},
			fetchThreadConversation: async (noteId: string) => {
				const cached = getCachedThreadConversation(noteId);
				if (cached) return cached;
				return await misskeyApi('notes/conversation', { noteId, limit: 100 });
			},
			fetchUrlPreview: async (targetUrl: string, lang?: string) => {
				try {
					const res = await window.fetch(`/url?url=${encodeURIComponent(targetUrl)}&lang=${encodeURIComponent(lang ?? versatileLang)}`);
					if (!res.ok) return null;
					return await res.json() as PakkiUrlPreviewSummary;
				} catch {
					return null;
				}
			},
			onPlayReactionEffect: (reaction: string, buttonEl: HTMLElement) => {
				if (!prefer.s.animation) return;
				const rect = buttonEl.getBoundingClientRect();
				const { dispose } = os.popup(
					MkReactionEffect,
					{
						reaction,
						x: rect.left + 16,
						y: rect.top + (buttonEl.offsetHeight / 2),
					},
					{
						end: () => dispose(),
					},
				);
			},
			onPlayRipple: (targetEl: HTMLElement) => {
				if (!prefer.s.animation) return;
				const rect = targetEl.getBoundingClientRect();
				const { dispose } = os.popup(
					MkRippleEffect,
					{
						x: rect.left + (targetEl.offsetWidth / 2),
						y: rect.top + (targetEl.offsetHeight / 2),
					},
					{
						end: () => dispose(),
					},
				);
			},
			onNoteDeleted: (noteId: string) => {
				globalEvents.emit('noteDeleted', noteId);
			},
			onRequireLogin: async (noteId: string) => {
				return await pleaseLogin({
					openOnRemote: {
						type: 'lookup',
						url: `${instanceUrl}/notes/${noteId}`,
					},
				});
			},
			subscribeRouteChange: subscribeRouterChange,
		};
	}, [version]);

	const composerValue = useMemo<Partial<PakkiPostFormRuntime>>(() => {
		void version;
		const defaultVisibility = prefer.r.rememberNoteVisibility.value
			? store.r.visibility.value
			: prefer.r.defaultNoteVisibility.value;
		const defaultLocalOnly = prefer.r.rememberNoteVisibility.value
			? store.r.localOnly.value
			: prefer.r.defaultNoteLocalOnly.value;

		return {
			currentUser: $i,
			localHost: instanceHost,
			localUrl: instanceUrl,
			maxNoteTextLength: instance.maxNoteTextLength,
			maxCwTextLength: MAX_CW_TEXT_LENGTH,
			defaultVisibility,
			defaultLocalOnly,
			rememberNoteVisibility: prefer.r.rememberNoteVisibility.value,
			keepCw: prefer.r.keepCw.value,
			renderEmojiInPostForm: prefer.r.renderEmojiInPostForm.value,
			emojiAutoSpacing: prefer.r.emojiAutoSpacing.value,
			enableUndoClearPostForm: prefer.r.enableUndoClearPostForm.value,
			enableQuickAddMfmFunction: prefer.r.enableQuickAddMfmFunction.value,
			devMode: prefer.r.devMode.value,
			showPreviewDefault: store.r.showPreview.value,
			keepOriginalFilename: prefer.r.keepOriginalFilename.value,
			uploadFolder: prefer.r.uploadFolder.value,
			onPosted: (note: Misskey.entities.Note) => {
				incNotesCount();
				globalEvents.emit('notePosted', note);
			},
			onUpdated: (note: Misskey.entities.Note) => {
				globalEvents.emit('noteUpdated', note);
			},
		};
	}, [version]);

	return createElement(
		PakkiSettingsProvider,
		{ value: settingsHandle.bridge },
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
	);
}
