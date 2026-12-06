/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	createContext,
	createElement,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import * as mfm from 'mfm-js';
import { host as configHost, url as configUrl } from '@@/js/config.js';
import {
	PakkiUploadAbortedError,
	pakkiUploadFileWithProgress,
} from '../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { toAsciiHost } from './autocomplete.js';
import type { PakkiNoteVisibility, PakkiReactionAcceptance } from '../core/types.js';
import type {
	PakkiDriveContextValue,
	PakkiUploadItem,
	PakkiUploaderController,
	PakkiWatermarkPresetLike,
	PakkiImageFramePresetLike,
} from '../drive/drive-types.js';
import type * as Misskey from 'misskey-js';
import type { ReactNode } from 'react';
import type { PakkiPollEditorValue } from './PakkiPollEditor.js';

export type PakkiPostFormChannel = {
	id: string;
	name: string;
	color: string;
	isSensitive: boolean;
	allowRenoteToExternal: boolean;
	userId: string | null;
};

export type PakkiPostFormUser = Misskey.entities.UserLite & {
	isSilenced?: boolean;
	policies?: {
		scheduledNoteLimit?: number;
		noteDraftLimit?: number;
		watermarkAvailable?: boolean;
		maxFileSizeMb?: number;
		driveCapacityMb?: number;
	};
};

export type PakkiPostFormAccount = Misskey.entities.UserDetailed & {
	token?: string;
};

export type PakkiPostFormPluginAction = {
	title: string;
	handler: (
		form: { text: string; cw: string | null },
		set: (key: string, value: unknown) => void,
	) => void;
};

export type PakkiNotePostInterruptor = {
	handler: (note: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>;
};

export type PakkiPostFormProps = {
	reply?: Misskey.entities.Note | null;
	renote?: Misskey.entities.Note | null;
	channel?: PakkiPostFormChannel | null;
	mention?: Misskey.entities.User;
	specified?: Misskey.entities.UserLite;
	initialText?: string;
	initialCw?: string;
	initialVisibility?: PakkiNoteVisibility;
	initialFiles?: Misskey.entities.DriveFile[];
	initialLocalOnly?: boolean;
	initialVisibleUsers?: Misskey.entities.UserLite[];
	initialNote?: Misskey.entities.Note;
	instant?: boolean;
	updateMode?: boolean;
	fixed?: boolean;
	autofocus?: boolean;
	freezeAfterPosted?: boolean;
	mock?: boolean;
	className?: string;
	onPosted?: (note?: Misskey.entities.Note) => void;
	onCancel?: () => void;
	onEsc?: () => void;
	onFileChangeSensitive?: (fileId: string, to: boolean) => void;
};

export type PakkiPostFormHandle = {
	clear: () => void;
	abortUploader: () => void;
	canClose: () => Promise<boolean>;
	focus: () => void;
};

export type PakkiPostFormRuntime = {
	currentUser?: PakkiPostFormUser | null;
	accounts?: readonly PakkiPostFormAccount[];
	loadAccounts?: () => Promise<PakkiPostFormAccount[]>;
	onSwitchAccount?: (account: PakkiPostFormAccount) => void;
	localHost?: string;
	localUrl?: string;
	maxNoteTextLength?: number;
	maxCwTextLength?: number;
	defaultVisibility?: PakkiNoteVisibility;
	defaultLocalOnly?: boolean;
	rememberNoteVisibility?: boolean;
	keepCw?: boolean;
	reactionAcceptance?: PakkiReactionAcceptance;
	renderEmojiInPostForm?: boolean;
	emojiAutoSpacing?: boolean;
	enableUndoClearPostForm?: boolean;
	enableQuickAddMfmFunction?: boolean;
	devMode?: boolean;
	showPreviewDefault?: boolean;
	keepOriginalFilename?: boolean;
	uploadFolder?: string | null;
	mfmFunctions?: readonly string[];
	postFormActions?: readonly PakkiPostFormPluginAction[];
	notePostInterruptors?: readonly PakkiNotePostInterruptor[];
	recentUsers?: readonly Misskey.entities.User[];
	pinnedUsers?: readonly Misskey.entities.User[];
	driveContext?: PakkiDriveContextValue | null;
	createUploader?: (opts?: { folderId?: string | null; multiple?: boolean }) => PakkiUploaderController;
	tips?: {
		postForm?: boolean;
		postFormUploader?: boolean;
	};
	onCloseTip?: (key: string) => void;
	onHideAllTips?: () => void;
	onSelectUser?: (opts?: { localOnly?: boolean; includeSelf?: boolean }) => Promise<Misskey.entities.UserLite | null>;
	onPosted?: (note: Misskey.entities.Note) => void;
	onUpdated?: (note: Misskey.entities.Note) => void;
	onFileDeleted?: (file: Misskey.entities.DriveFile) => void;
};

export type PakkiStoredDraftData = {
	text: string;
	useCw: boolean;
	cw: string | null;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	files: Misskey.entities.DriveFile[];
	poll: PakkiPollEditorValue | null;
	visibleUserIds?: string[];
	quoteId: string | null;
	reactionAcceptance: PakkiReactionAcceptance;
	scheduledAt: number | null;
};

export type PakkiStoredDrafts = Record<string, {
	updatedAt: string;
	data: PakkiStoredDraftData;
}>;

let runtimeSnapshot: PakkiPostFormRuntime = {};
const runtimeListeners = new Set<() => void>();

function notifyRuntime(): void {
	for (const listener of runtimeListeners) {
		listener();
	}
}

export function getPakkiPostFormRuntime(): PakkiPostFormRuntime {
	return runtimeSnapshot;
}

export function setPakkiPostFormRuntime(
	next: Partial<PakkiPostFormRuntime>,
	options?: { replace?: boolean },
): void {
	if (options?.replace) {
		runtimeSnapshot = { ...next };
	} else {
		runtimeSnapshot = { ...runtimeSnapshot, ...next };
	}
	notifyRuntime();
}

export function resetPakkiPostFormRuntimeForTest(): void {
	runtimeSnapshot = {};
	notifyRuntime();
}

function subscribeRuntime(listener: () => void): () => void {
	runtimeListeners.add(listener);
	return () => {
		runtimeListeners.delete(listener);
	};
}

export const PakkiPostFormContext = createContext<Partial<PakkiPostFormRuntime> | null>(null);

export function PakkiPostFormProvider({
	value,
	children,
}: {
	value: Partial<PakkiPostFormRuntime>;
	children?: ReactNode;
}) {
	return createElement(PakkiPostFormContext.Provider, { value }, children);
}

export function usePakkiPostFormRuntime(): PakkiPostFormRuntime {
	const storeRuntime = useSyncExternalStore(
		subscribeRuntime,
		getPakkiPostFormRuntime,
		getPakkiPostFormRuntime,
	);
	const contextValue = useContext(PakkiPostFormContext);
	const snapshot = useOptionalPakkiSnapshot();

	return useMemo(() => {
		const merged: PakkiPostFormRuntime = { ...storeRuntime };
		if (contextValue) {
			for (const [key, value] of Object.entries(contextValue) as Array<[keyof PakkiPostFormRuntime, unknown]>) {
				if (value !== undefined) {
					(merged as Record<string, unknown>)[key] = value;
				}
			}
		}
		if (merged.currentUser === undefined && snapshot?.user) {
			merged.currentUser = {
				id: snapshot.user.username,
				username: snapshot.user.username,
				name: snapshot.user.name,
				avatarUrl: snapshot.user.avatarUrl,
				avatarBlurhash: null,
				avatarDecorations: [],
				host: null,
				isBot: false,
				isCat: false,
				onlineStatus: 'online',
				badgeRoles: [],
				emojis: {},
			};
		}
		if (merged.maxNoteTextLength === undefined && snapshot) {
			merged.maxNoteTextLength = snapshot.maxNoteTextLength;
		}
		if (merged.defaultVisibility === undefined && snapshot) {
			merged.defaultVisibility = snapshot.defaultVisibility;
		}
		if (merged.defaultLocalOnly === undefined && snapshot) {
			merged.defaultLocalOnly = snapshot.defaultLocalOnly;
		}
		return merged;
	}, [contextValue, snapshot, storeRuntime]);
}

export function extractPostFormMentions(nodes: mfm.MfmNode[]): mfm.MfmMention['props'][] {
	const mentionNodes = mfm.extract(nodes, (node) => node.type === 'mention') as mfm.MfmMention[];
	return mentionNodes.map((node) => node.props);
}

export function isAnnoyingMfmText(text: string): boolean {
	return text.includes('$[x2')
		|| text.includes('$[x3')
		|| text.includes('$[x4')
		|| text.includes('$[scale')
		|| text.includes('$[position');
}

export function computePostFormDraftKey(opts: {
	channelId?: string | null;
	renoteId?: string | null;
	replyId?: string | null;
	userId?: string | null;
}): string {
	let key = opts.channelId ? `channel:${opts.channelId}` : '';
	if (opts.renoteId) {
		key += `renote:${opts.renoteId}`;
	} else if (opts.replyId) {
		key += `reply:${opts.replyId}`;
	} else {
		key += `note:${opts.userId ?? 'anon'}`;
	}
	return key;
}

export function computeInitialReplyText(
	props: Pick<PakkiPostFormProps, 'mention' | 'initialText' | 'reply'>,
	currentUser: Pick<PakkiPostFormUser, 'username'> | null | undefined,
	localHost: string,
): string {
	let result = props.initialText ?? '';

	if (props.mention) {
		const hostPart = props.mention.host ? `@${toAsciiHost(props.mention.host)}` : '';
		result = `@${props.mention.username}${hostPart} `;
	}

	const reply = props.reply;
	if (reply) {
		const isSelf = currentUser != null
			&& reply.user.username === currentUser.username
			&& (reply.user.host == null || reply.user.host === localHost);
		if (!isSelf) {
			const replyHost = reply.user.host != null ? `@${toAsciiHost(reply.user.host)}` : '';
			result = `@${reply.user.username}${replyHost} `;
		}
		if (reply.text != null) {
			const ast = mfm.parse(reply.text);
			const otherHost = reply.user.host;
			for (const x of extractPostFormMentions(ast)) {
				const mention = x.host
					? `@${x.username}@${toAsciiHost(x.host)}`
					: (otherHost == null || otherHost === localHost)
						? `@${x.username}`
						: `@${x.username}@${toAsciiHost(otherHost)}`;
				if (currentUser && currentUser.username === x.username && (x.host == null || x.host === localHost)) {
					continue;
				}
				if (result.includes(`${mention} `)) continue;
				result += `${mention} `;
			}
		}
	}

	return result;
}

const THUMBNAIL_SUPPORTED_TYPES = new Set([
	'image/jpeg',
	'image/png',
	'image/webp',
	'image/svg+xml',
	'image/gif',
]);

function safeCreateObjectUrl(blob: Blob): string {
	if (typeof window === 'undefined' || typeof window.URL?.createObjectURL !== 'function') {
		return '';
	}
	try {
		return window.URL.createObjectURL(blob);
	} catch {
		return '';
	}
}

function safeRevokeObjectUrl(url: string | null | undefined): void {
	if (!url || typeof window === 'undefined' || typeof window.URL?.revokeObjectURL !== 'function') {
		return;
	}
	try {
		window.URL.revokeObjectURL(url);
	} catch {
	}
}

let uploadSeq = 0;

export function usePakkiComposerUploader(options: {
	driveContext?: PakkiDriveContextValue | null;
	folderId?: string | null;
	keepOriginalFilename?: boolean;
	onItemUploaded?: (file: Misskey.entities.DriveFile, item: PakkiUploadItem) => void;
}): PakkiUploaderController & { reset: () => void } {
	const [items, setItems] = useState<PakkiUploadItem[]>([]);
	const itemsRef = useRef<PakkiUploadItem[]>(items);
	itemsRef.current = items;

	const onItemUploadedRef = useRef(options.onItemUploaded);
	onItemUploadedRef.current = options.onItemUploaded;
	const driveContextRef = useRef(options.driveContext);
	driveContextRef.current = options.driveContext;
	const folderIdRef = useRef(options.folderId);
	folderIdRef.current = options.folderId;
	const keepFilenameRef = useRef(options.keepOriginalFilename);
	keepFilenameRef.current = options.keepOriginalFilename;

	const patchItem = useCallback((id: string, updater: (item: PakkiUploadItem) => PakkiUploadItem) => {
		setItems((prev) => {
			const next = prev.map((item) => (item.id === id ? updater(item) : item));
			itemsRef.current = next;
			return next;
		});
	}, []);

	const addFiles = useCallback((newFiles: readonly File[]) => {
		const created: PakkiUploadItem[] = newFiles.map((file) => {
			const id = `pakki-up-${++uploadSeq}`;
			const filename = file.name || 'untitled';
			const extParts = filename.split('.');
			const ext = extParts.length > 1 ? `.${extParts.pop()}` : '';
			const objectUrl = safeCreateObjectUrl(file);
			const keepOriginal = keepFilenameRef.current ?? driveContextRef.current?.keepOriginalFilename ?? false;
			return {
				id,
				name: keepOriginal ? filename : `${id}${ext}`,
				suffix: '',
				progress: null,
				thumbnail: THUMBNAIL_SUPPORTED_TYPES.has(file.type) ? objectUrl : null,
				preprocessing: false,
				preprocessProgress: null,
				uploading: false,
				uploaded: null,
				uploadFailed: false,
				aborted: false,
				compressionLevel: 0,
				file,
				objectUrl,
				watermarkPreset: null,
				watermarkLayers: null,
				imageFrameParams: null,
			};
		});
		setItems((prev) => {
			const next = [...prev, ...created];
			itemsRef.current = next;
			return next;
		});
	}, []);

	const removeItem = useCallback((target: PakkiUploadItem) => {
		target.abortPreprocess?.();
		target.abort?.();
		safeRevokeObjectUrl(target.thumbnail);
		safeRevokeObjectUrl(target.objectUrl);
		setItems((prev) => {
			const next = prev.filter((item) => item.id !== target.id);
			itemsRef.current = next;
			return next;
		});
	}, []);

	const renameItem = useCallback((target: PakkiUploadItem, name: string) => {
		patchItem(target.id, (item) => ({ ...item, name }));
	}, [patchItem]);

	const setItemSensitive = useCallback((target: PakkiUploadItem, isSensitive: boolean) => {
		patchItem(target.id, (item) => ({ ...item, isSensitive }));
	}, [patchItem]);

	const setItemCaption = useCallback((target: PakkiUploadItem, caption: string | null) => {
		patchItem(target.id, (item) => ({ ...item, caption }));
	}, [patchItem]);

	const setItemCompressionLevel = useCallback((target: PakkiUploadItem, compressionLevel: 0 | 1 | 2 | 3) => {
		patchItem(target.id, (item) => ({ ...item, compressionLevel }));
	}, [patchItem]);

	const setItemWatermark = useCallback((
		target: PakkiUploadItem,
		watermarkLayers: unknown | null,
		watermarkPreset?: PakkiWatermarkPresetLike | null,
	) => {
		patchItem(target.id, (item) => ({
			...item,
			watermarkLayers,
			watermarkPreset: watermarkPreset ?? null,
		}));
	}, [patchItem]);

	const setItemFrame = useCallback((target: PakkiUploadItem, imageFrameParams: PakkiImageFramePresetLike['params'] | null) => {
		patchItem(target.id, (item) => ({ ...item, imageFrameParams }));
	}, [patchItem]);

	const uploadOne = useCallback(async (target: PakkiUploadItem): Promise<void> => {
		const live = itemsRef.current.find((i) => i.id === target.id) ?? target;
		if (live.uploaded != null || live.uploading) return;

		const uploadFn = driveContextRef.current?.uploadFile ?? pakkiUploadFileWithProgress;
		const fullName = live.name + (live.name.endsWith(live.suffix) ? '' : live.suffix);

		patchItem(live.id, (item) => ({ ...item, uploadFailed: false, uploading: true }));

		const { filePromise, abort } = uploadFn(live.preprocessedFile ?? live.file, {
			name: fullName,
			folderId: folderIdRef.current ?? driveContextRef.current?.uploadFolder ?? null,
			isSensitive: live.isSensitive ?? false,
			caption: live.caption ?? null,
			onProgress: (progress) => {
				patchItem(live.id, (item) => ({
					...item,
					progress: { max: progress.total, value: progress.loaded },
				}));
			},
		});

		patchItem(live.id, (item) => ({
			...item,
			abort: () => {
				abort();
				patchItem(live.id, (cur) => ({
					...cur,
					abort: null,
					uploading: false,
					uploadFailed: true,
					aborted: true,
				}));
			},
		}));

		try {
			const uploadedFile = await filePromise;
			patchItem(live.id, (item) => ({
				...item,
				uploaded: uploadedFile,
				uploading: false,
				abort: null,
			}));
			driveContextRef.current?.onFileCreated?.(uploadedFile);
			onItemUploadedRef.current?.(uploadedFile, live);
		} catch (err) {
			patchItem(live.id, (item) => ({
				...item,
				uploading: false,
				uploadFailed: true,
				progress: null,
				abort: null,
			}));
			if (!(err instanceof PakkiUploadAbortedError)) {
				throw err;
			}
		}
	}, [patchItem]);

	const upload = useCallback(async (): Promise<void> => {
		const pending = itemsRef.current.filter((item) => item.uploaded == null && !item.aborted);
		for (const item of pending) {
			const latest = itemsRef.current.find((i) => i.id === item.id);
			if (!latest || latest.aborted || latest.uploaded != null) continue;
			await uploadOne(latest);
		}
	}, [uploadOne]);

	const abortAll = useCallback(() => {
		for (const item of itemsRef.current) {
			if (item.uploaded != null) continue;
			item.abortPreprocess?.();
			item.abort?.();
		}
		setItems((prev) => {
			const next = prev.map((item) => (
				item.uploaded != null
					? item
					: { ...item, aborted: true, uploading: false, uploadFailed: true, abort: null }
			));
			itemsRef.current = next;
			return next;
		});
	}, []);

	const reset = useCallback(() => {
		for (const item of itemsRef.current) {
			item.abortPreprocess?.();
			item.abort?.();
			safeRevokeObjectUrl(item.thumbnail);
			safeRevokeObjectUrl(item.objectUrl);
		}
		itemsRef.current = [];
		setItems([]);
	}, []);

	const dispose = useCallback(() => {
		reset();
	}, [reset]);

	useEffect(() => () => {
		for (const item of itemsRef.current) {
			item.abortPreprocess?.();
			item.abort?.();
			safeRevokeObjectUrl(item.thumbnail);
			safeRevokeObjectUrl(item.objectUrl);
		}
	}, []);

	return useMemo(() => ({
		items,
		hasUnuploadedFiles: items.some((i) => i.uploaded == null),
		hasUploadingFiles: items.some((i) => i.uploading),
		hasUploadFailedFiles: items.some((i) => i.uploadFailed),
		allUploaded: items.every((i) => i.uploaded != null),
		addFiles,
		removeItem,
		renameItem,
		setItemSensitive,
		setItemCaption,
		setItemCompressionLevel,
		setItemWatermark,
		setItemFrame,
		upload,
		uploadOne,
		abortAll,
		dispose,
		reset,
	}), [
		abortAll,
		addFiles,
		dispose,
		items,
		removeItem,
		renameItem,
		reset,
		setItemCaption,
		setItemCompressionLevel,
		setItemFrame,
		setItemSensitive,
		setItemWatermark,
		upload,
		uploadOne,
	]);
}

export { configHost, configUrl };
