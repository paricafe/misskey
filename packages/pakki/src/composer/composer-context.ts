/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	createContext,
	createElement,
	useContext,
	useMemo,
	useSyncExternalStore,
} from 'react';
import * as mfm from 'mfm-js';
import { host as configHost, url as configUrl } from '@@/js/config.js';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { usePakkiUploader } from '../drive/use-pakki-uploader.js';
import { toAsciiHost } from './autocomplete.js';
import type { PakkiNoteVisibility, PakkiPostFormAccount, PakkiPostFormOptions, PakkiReactionAcceptance } from '../core/types.js';
import type {
	PakkiDriveContextValue,
	PakkiUploadItem,
	PakkiUploaderController,
} from '../drive/drive-types.js';
import type * as Misskey from 'misskey-js';
import type { ReactNode } from 'react';
import type { PakkiPollEditorValue } from './PakkiPollEditor.js';

export type { PakkiPostFormAccount, PakkiPostFormChannel } from '../core/types.js';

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

export type PakkiPostFormProps = PakkiPostFormOptions & {
	fullscreen?: boolean;
	onToggleFullscreen?: () => void;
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
	returnToQuickComposer: () => void;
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
	keepOriginalFilename?: boolean;
	uploadFolder?: string | null;
	mfmFunctions?: readonly string[];
	postFormActions?: readonly PakkiPostFormPluginAction[];
	notePostInterruptors?: readonly PakkiNotePostInterruptor[];
	recentUsers?: readonly Misskey.entities.User[];
	pinnedUsers?: readonly Misskey.entities.User[];
	driveContext?: PakkiDriveContextValue | null;
	createUploader?: (opts?: { folderId?: string | null; multiple?: boolean }) => PakkiUploaderController;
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

export function usesLocalPostDraft(props: PakkiPostFormProps): boolean {
	return !props.instant && !props.mock && !props.updateMode && !props.mention && !props.specified
		&& !props.initialNote && !props.quickCompose && props.initialText == null && props.initialCw == null && !props.initialFiles?.length;
}

export function computePostFormDraftKey(opts: {
	channelId?: string | null;
	renoteId?: string | null;
	replyId?: string | null;
	userId?: string | null;
}): string {
	const account = opts.userId ?? 'anon';
	let key = opts.channelId ? `channel:${opts.channelId}` : '';
	if (opts.renoteId) {
		key += `renote:${opts.renoteId}:${account}`;
	} else if (opts.replyId) {
		key += `reply:${opts.replyId}:${account}`;
	} else {
		key += `note:${account}`;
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

export function usePakkiComposerUploader(options: {
	driveContext?: PakkiDriveContextValue | null;
	folderId?: string | null;
	keepOriginalFilename?: boolean;
	onItemUploaded?: (file: Misskey.entities.DriveFile, item: PakkiUploadItem) => void;
}): PakkiUploaderController & { reset: () => void } {
	return usePakkiUploader({
		driveContext: options.driveContext,
		folderId: options.folderId,
		keepOriginalFilename: options.keepOriginalFilename,
		defaultKeepOriginalFilename: false,
		multiple: true,
		onItemUploaded: (item) => {
			if (item.uploaded) {
				options.onItemUploaded?.(item.uploaded, item);
			}
		},
	});
}

export { configHost, configUrl };
