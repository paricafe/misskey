/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { url as configUrl } from '@@/js/config.js';
import { FILE_TYPE_BROWSERSAFE } from '@@/js/const.js';
import { MediaProxy } from '@@/js/media-proxy.js';
import { playPakkiHaptic } from '@/core/pakki-haptics.js';
import type { PakkiHaptic } from '@/core/pakki-haptics.js';
import type * as Misskey from 'misskey-js';
import type { PakkiDriveContextValue, PakkiUploadItem } from '@/drive/drive-types.js';
import type { PakkiOpenOnRemoteOptions } from '@/pages/auth/PakkiSigninForm.js';
import type {
	PakkiImageFrameParams,
	PakkiWatermarkLayers,
	PakkiWatermarkPreset,
} from '@/overlays/pakki-media-renderers.js';
import type { InstanceMetaWithEmojis } from '@/runtime/session.js';
import type { PakkiCropperCtor } from '@/overlays/PakkiCropperDialog.js';
import {
	pakkiActions,
	pakkiAlert,
	pakkiSelectDialog,
	pakkiSuccess,
} from '@/overlays/PakkiOverlayHost.js';
import { pakkiApi } from '@/runtime/api.js';
import { LruCache } from '@/runtime/caches.js';
import { i18n } from '@/runtime/i18n.js';
import { commitPref, getPref } from '@/runtime/preferences.js';
import { getAccount, getInstance } from '@/runtime/session.js';

let cachedMediaProxyInstance: InstanceMetaWithEmojis | null = null;
let cachedMediaProxy: MediaProxy | null = null;

function resolveMediaProxy(): MediaProxy {
	const current = getInstance();
	if (!cachedMediaProxy || cachedMediaProxyInstance !== current) {
		cachedMediaProxyInstance = current;
		cachedMediaProxy = new MediaProxy(current as ConstructorParameters<typeof MediaProxy>[0], configUrl);
	}
	return cachedMediaProxy;
}

export function getProxiedImageUrl(
	...args: Parameters<MediaProxy['getProxiedImageUrl']>
): string {
	return resolveMediaProxy().getProxiedImageUrl(...args);
}

export function getStaticImageUrl(
	...args: Parameters<MediaProxy['getStaticImageUrl']>
): string {
	return resolveMediaProxy().getStaticImageUrl(...args);
}

export function isPreviewableMedia(mime: string): boolean {
	if (mime === 'image/svg+xml') return true;
	const strippedMime = mime.split(';')[0]?.trim() ?? '';
	return (strippedMime.startsWith('image') || strippedMime.startsWith('video') || strippedMime.startsWith('audio'))
		&& FILE_TYPE_BROWSERSAFE.includes(strippedMime);
}

export function getLightboxMediaType(mime: string): 'image' | 'video' | 'audio' {
	if (mime.startsWith('image')) return 'image';
	if (mime.startsWith('video')) return 'video';
	if (mime.startsWith('audio')) return 'audio';
	throw new Error(`Unsupported file type: ${mime}`);
}

const MAX_INSTANCE_CACHE = 100;
const remoteInstanceCache = new Map<string, Misskey.entities.FederationInstance>();
const remoteInstanceInflight = new Map<string, Promise<Misskey.entities.FederationInstance | null>>();

export async function fetchRemoteInstanceCached(
	remoteHost: string,
): Promise<Misskey.entities.FederationInstance | null> {
	const key = remoteHost.toLowerCase();
	const cached = remoteInstanceCache.get(key);
	if (cached) return cached;

	const inflight = remoteInstanceInflight.get(key);
	if (inflight) return inflight;

	const req = pakkiApi<Misskey.entities.FederationInstance | null>('federation/show-instance', { host: remoteHost })
		.then((res) => {
			if (!res) return null;
			if (remoteInstanceCache.size >= MAX_INSTANCE_CACHE) {
				const oldest = remoteInstanceCache.keys().next().value;
				if (oldest != null) remoteInstanceCache.delete(oldest);
			}
			remoteInstanceCache.set(key, res);
			return res;
		})
		.catch(() => null)
		.finally(() => {
			remoteInstanceInflight.delete(key);
		});

	remoteInstanceInflight.set(key, req);
	return req;
}

const threadConversationCache = new LruCache<string, Misskey.entities.Note[]>(64);

export function getCachedThreadConversation(noteId: string): Misskey.entities.Note[] | null {
	return threadConversationCache.get(noteId) ?? null;
}

export async function fetchThreadConversationCached(noteId: string): Promise<Misskey.entities.Note[]> {
	const cached = threadConversationCache.get(noteId);
	if (cached) return cached;
	const conversation = await pakkiApi<Misskey.entities.Note[]>('notes/conversation', {
		noteId,
		limit: 100,
	});
	threadConversationCache.set(noteId, conversation);
	return conversation;
}

export async function addToEmojiPalette(emoji: string): Promise<void> {
	const palettes = getPref('emojiPalettes');
	const forMain = getPref('emojiPaletteForMain');
	const forReaction = getPref('emojiPaletteForReaction');

	const res = await pakkiSelectDialog<string>({
		title: i18n.ts.chooseEmojiPalette,
		default: forMain ?? forReaction ?? palettes[0]?.id,
		items: palettes.map((palette) => {
			let caption: string | undefined;
			if (forMain === palette.id) {
				caption = i18n.ts._emojiPalette.paletteForMain;
			} else if (forReaction === palette.id) {
				caption = i18n.ts._emojiPalette.paletteForReaction;
			}
			return {
				label: palette.name || `(${i18n.ts.noName})`,
				caption,
				value: palette.id,
			};
		}),
	});
	if (res.canceled || res.result == null) return;

	const targetPalette = getPref('emojiPalettes').find((p) => p.id === res.result);
	if (!targetPalette) return;

	let emojis = [...targetPalette.emojis];
	if (!emojis.includes(emoji)) {
		emojis.push(emoji);
	} else {
		const actionRes = await pakkiActions<'prepend' | 'append' | 'doNothing'>({
			type: 'warning',
			text: i18n.ts.emojiPaletteAlreadyAddedConfirm,
			actions: [{
				value: 'prepend',
				text: i18n.ts.prepend,
			}, {
				value: 'append',
				text: i18n.ts.append,
			}, {
				value: 'doNothing',
				text: i18n.ts.doNothing,
			}],
		});
		if (actionRes.canceled || actionRes.result === 'doNothing') return;
		emojis = emojis.filter((e) => e !== emoji);
		if (actionRes.result === 'append') {
			emojis.push(emoji);
		} else {
			emojis.unshift(emoji);
		}
	}

	commitPref('emojiPalettes', getPref('emojiPalettes').map((p) => (
		p.id === targetPalette.id ? { ...p, emojis } : p
	)));
	await pakkiSuccess();
}

export function triggerHapticFeedback(kind: PakkiHaptic = 'confirm'): void {
	playPakkiHaptic(kind, getPref('experimental.enableHapticFeedback'));
}

export async function openPleaseLogin(opts: {
	path?: string;
	message?: string;
	openOnRemote?: PakkiOpenOnRemoteOptions;
} = {}): Promise<boolean> {
	if (getAccount() != null) return true;
	const inst = getInstance();
	const canRemote = opts.openOnRemote != null
		&& (inst.federation !== 'none' || opts.openOnRemote.type === 'share');
	const openOnRemote = canRemote ? opts.openOnRemote : undefined;

	const { pakkiOpenSigninDialog } = await import('@/overlays/PakkiAuthDialogs.js');
	await pakkiOpenSigninDialog({
		autoSet: true,
		message: opts.message ?? (openOnRemote ? i18n.ts.signinOrContinueOnRemote : i18n.ts.signinRequired),
		openOnRemote,
		onCanceled: () => {
			if (opts.path && typeof window !== 'undefined') {
				window.location.href = opts.path;
			}
		},
	});
	return false;
}

export async function showSuspendedDialog(): Promise<void> {
	await pakkiAlert({
		type: 'error',
		title: i18n.ts.yourAccountSuspendedTitle,
		text: i18n.ts.yourAccountSuspendedDescription,
	});
}

export async function loadCropperCtor(): Promise<PakkiCropperCtor | null> {
	try {
		const mod = await import('cropperjs');
		return mod.default as unknown as PakkiCropperCtor;
	} catch {
		return null;
	}
}

type EditImageResult = NonNullable<Awaited<ReturnType<NonNullable<PakkiDriveContextValue['editImageFile']>>>>;

export async function editUploaderImageFile(
	mode: 'crop' | 'effects' | 'watermark' | 'frame',
	item: PakkiUploadItem,
): Promise<EditImageResult | null> {
	switch (mode) {
		case 'crop': {
			const { pakkiOpenCropperDialog } = await import('@/overlays/PakkiCropperDialog.js');
			const cropped = await pakkiOpenCropperDialog({
				imageFile: item.file,
				aspectRatio: null,
				loadCropper: loadCropperCtor,
			});
			return cropped !== item.file ? { blob: cropped } : null;
		}
		case 'watermark': {
			const { pakkiOpenWatermarkEditor } = await import('@/overlays/PakkiWatermarkEditorDialog.js');
			const res = await pakkiOpenWatermarkEditor({
				image: item.file,
				layers: (item.watermarkLayers ?? null) as PakkiWatermarkLayers | null,
				preset: (item.watermarkPreset ?? null) as PakkiWatermarkPreset | null,
			});
			if (!res) return null;
			return {
				watermarkLayers: res.layers ?? null,
				watermarkPreset: res.preset ?? null,
			};
		}
		case 'frame': {
			const { pakkiOpenImageFrameEditor } = await import('@/overlays/PakkiImageFrameEditorDialog.js');
			const res = await pakkiOpenImageFrameEditor({
				image: item.file,
				params: (item.imageFrameParams ?? null) as PakkiImageFrameParams | null,
				imageCaption: item.caption ?? null,
				imageFilename: item.name,
			});
			if (!res) return null;
			return {
				imageFrameParams: res.params ?? null,
			};
		}
		case 'effects':
			return null;
	}
}
