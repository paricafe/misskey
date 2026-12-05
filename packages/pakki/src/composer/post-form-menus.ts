/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MutableRefObject } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import type { PakkiBridge, PakkiNoteVisibility, PakkiReactionAcceptance } from '../core/types.js';
import { getDefaultPakkiDriveLaunchers } from '../drive/drive-types.js';
import type { PakkiUploaderController } from '../drive/drive-types.js';
import { pakkiEmojiPicker } from '../emoji/emoji-picker-controller.js';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiConfirm,
	pakkiInputText,
	pakkiPopupMenu,
	pakkiSelectDialog,
} from '../overlays/PakkiOverlayHost.js';
import { h } from '../shell/h.js';
import { PakkiNoteDraftsDialog } from './PakkiNoteDraftsDialog.js';
import { PakkiPostFormTextCounter } from './PakkiPostFormTextCounter.js';
import { PakkiVisibilityPicker } from './PakkiVisibilityPicker.js';
import type {
	PakkiPostFormAccount,
	PakkiPostFormPluginAction,
	PakkiPostFormRuntime,
	PakkiPostFormUser,
} from './composer-context.js';
import type { PakkiPostFormLiveState } from './post-form-submit.js';

export async function pickPostFormUserWithFallback(params: {
	runtime: PakkiPostFormRuntime;
	bridge: PakkiBridge | null;
	localOnly: boolean;
}): Promise<Misskey.entities.UserLite | null> {
	const { runtime, bridge, localOnly } = params;
	if (runtime.onSelectUser) {
		return await runtime.onSelectUser({ localOnly, includeSelf: true });
	}
	const launcher = getDefaultPakkiDriveLaunchers();
	if (launcher?.selectUser) {
		return await launcher.selectUser();
	}
	if (bridge) {
		const picked = await bridge.actions.pickUser();
		if (picked) {
			return {
				id: picked.id,
				username: picked.username,
				host: picked.host,
				name: picked.name,
				avatarUrl: picked.avatarUrl,
				avatarBlurhash: null,
				avatarDecorations: [],
				isBot: false,
				isCat: false,
				onlineStatus: 'online',
				badgeRoles: [],
				emojis: {},
			};
		}
	}
	const { canceled, result } = await pakkiInputText({
		title: pakkiI18n.ts.selectUser,
		placeholder: 'username',
	});
	if (canceled || !result || result.trim() === '') return null;
	const clean = result.trim().replace(/^@/, '');
	const [username, host] = clean.split('@');
	if (!username) return null;
	return await pakkiApi<Misskey.entities.UserDetailed>('users/show', {
		username,
		...(host ? { host } : {}),
	});
}

export function openPostFormVisibilityMenu(params: {
	visibility: PakkiNoteVisibility;
	isSilenced: boolean;
	isReplyVisibilitySpecified: boolean;
	localOnly: boolean;
	rememberNoteVisibility: boolean;
	anchorElement: HTMLElement | null;
	onChangeVisibility: (next: PakkiNoteVisibility) => void;
	onChangeLocalOnly: (next: boolean) => void;
}): void {
	mountPakkiOverlay((dispose) => h(PakkiVisibilityPicker, {
		currentVisibility: params.visibility,
		isSilenced: params.isSilenced,
		isReplyVisibilitySpecified: params.isReplyVisibilitySpecified,
		localOnly: params.localOnly,
		anchorElement: params.anchorElement,
		onChangeVisibility: (next) => {
			params.onChangeVisibility(next);
			if (params.rememberNoteVisibility) {
				pakkiStorage.setJson('postForm:visibility', next);
			}
		},
		onChangeLocalOnly: (next) => {
			params.onChangeLocalOnly(next);
			if (params.rememberNoteVisibility) {
				pakkiStorage.setJson('postForm:localOnly', next);
			}
		},
		onClosed: dispose,
	}));
}

export async function promptReactionAcceptance(
	current: PakkiReactionAcceptance,
	onUpdate: (next: PakkiReactionAcceptance) => void,
): Promise<void> {
	const res = await pakkiSelectDialog<PakkiReactionAcceptance>({
		title: pakkiI18n.ts.reactionAcceptance,
		items: [
			{ value: null, label: pakkiI18n.ts.all },
			{ value: 'likeOnlyForRemote', label: pakkiI18n.ts.likeOnlyForRemote },
			{ value: 'nonSensitiveOnly', label: pakkiI18n.ts.nonSensitiveOnly },
			{ value: 'nonSensitiveOnlyForLocalLikeOnlyForRemote', label: pakkiI18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote },
			{ value: 'likeOnly', label: pakkiI18n.ts.likeOnly },
		],
		default: current,
	});
	if (!res.canceled && res.result !== undefined) {
		onUpdate(res.result);
	}
}

export async function promptSchedulePost(onScheduled: (ts: number) => void): Promise<void> {
	const res = await pakkiInputText({
		type: 'datetime-local',
		title: pakkiI18n.ts.schedulePost,
	});
	if (res.canceled || !res.result) return;
	const ts = new Date(res.result).getTime();
	if (!Number.isFinite(ts) || ts <= Date.now()) return;
	onScheduled(ts);
}

export function openPostFormOtherSettingsMenu(params: {
	anchorElement: HTMLElement | null;
	textLength: number;
	maxTextLength: number;
	updateMode: boolean;
	mock: boolean;
	reactionAcceptance: PakkiReactionAcceptance;
	canSaveAsServerDraft: boolean;
	scheduledNoteLimit?: number;
	showPreview: boolean;
	onToggleReactionAcceptance: () => void;
	onSaveServerDraft: () => void;
	onSchedulePost: () => void;
	onTogglePreview: (next: boolean) => void;
	onReset: () => void;
}): void {
	let reactionIcon = 'ti ti-icons';
	let reactionCaption = pakkiI18n.ts.all;
	if (params.reactionAcceptance === 'likeOnly') {
		reactionIcon = 'ti ti-heart _love';
		reactionCaption = pakkiI18n.ts.likeOnly;
	} else if (params.reactionAcceptance === 'likeOnlyForRemote') {
		reactionIcon = 'ti ti-heart-plus';
		reactionCaption = pakkiI18n.ts.likeOnlyForRemote;
	} else if (params.reactionAcceptance === 'nonSensitiveOnly') {
		reactionCaption = pakkiI18n.ts.nonSensitiveOnly;
	} else if (params.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote') {
		reactionCaption = pakkiI18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote;
	}

	const menuItems: PakkiMenuItemInput[] = [
		{
			type: 'component',
			render: () => h(PakkiPostFormTextCounter, {
				textLength: params.textLength,
				maxLength: params.maxTextLength,
			}),
		},
	];

	if (!params.updateMode) {
		menuItems.push(
			{ type: 'divider' },
			{
				icon: reactionIcon,
				text: pakkiI18n.ts.reactionAcceptance,
				caption: reactionCaption,
				action: params.onToggleReactionAcceptance,
			},
			{ type: 'divider' },
			{
				type: 'button',
				text: pakkiI18n.ts._drafts.saveToDraft,
				icon: 'ti ti-cloud-upload',
				action: () => {
					if (!params.canSaveAsServerDraft) {
						void pakkiAlert({
							type: 'error',
							text: pakkiI18n.ts._drafts.cannotCreateDraft,
						});
						return;
					}
					params.onSaveServerDraft();
				},
			},
		);

		if ((params.scheduledNoteLimit ?? 1) > 0) {
			menuItems.push({
				icon: 'ti ti-calendar-time',
				text: `${pakkiI18n.ts.schedulePost}...`,
				action: params.onSchedulePost,
			});
		}
	}

	menuItems.push(
		{ type: 'divider' },
		{
			type: 'switch',
			icon: 'ti ti-eye',
			text: pakkiI18n.ts.preview,
			checked: params.showPreview,
			onChange: (next) => {
				params.onTogglePreview(next);
				pakkiStorage.setJson('postForm:showPreview', next);
			},
		},
		{
			icon: 'ti ti-trash',
			text: pakkiI18n.ts.reset,
			danger: true,
			action: async () => {
				if (params.mock) return;
				const { canceled } = await pakkiConfirm({
					type: 'question',
					text: pakkiI18n.ts.resetAreYouSure,
				});
				if (!canceled) params.onReset();
			},
		},
	);

	void pakkiPopupMenu(menuItems, params.anchorElement);
}

export async function openPostFormAccountMenu(params: {
	runtime: PakkiPostFormRuntime;
	currentUser: PakkiPostFormUser | null;
	postAccount: PakkiPostFormAccount | null;
	anchorElement: HTMLElement | null;
	onSelectPostAccount: (acc: PakkiPostFormAccount | null) => void;
	onRestoreServerDraft: (draft: Misskey.entities.NoteDraft) => void;
}): Promise<void> {
	const accounts = params.runtime.loadAccounts
		? await params.runtime.loadAccounts()
		: (params.runtime.accounts ?? []);
	const activeId = params.postAccount?.id ?? params.currentUser?.id;

	const accountItems: PakkiMenuItemInput[] = accounts.map((acc) => ({
		type: 'user',
		user: acc,
		active: acc.id === activeId,
		action: () => {
			if (params.currentUser && acc.id === params.currentUser.id) {
				params.onSelectPostAccount(null);
			} else {
				params.onSelectPostAccount(acc);
			}
			params.runtime.onSwitchAccount?.(acc);
		},
	}));

	const openDrafts = (scheduled: boolean) => {
		mountPakkiOverlay((dispose) => h(PakkiNoteDraftsDialog, {
			scheduled,
			noteDraftLimit: params.currentUser?.policies?.noteDraftLimit,
			onRestore: params.onRestoreServerDraft,
			onClosed: dispose,
		}));
	};

	const menuItems: PakkiMenuItemInput[] = [
		{
			type: 'button',
			text: pakkiI18n.ts._drafts.listDrafts,
			icon: 'ti ti-cloud-download',
			action: () => openDrafts(false),
		},
		{
			type: 'button',
			text: pakkiI18n.ts._drafts.listScheduledNotes,
			icon: 'ti ti-clock-down',
			action: () => openDrafts(true),
		},
		...(accountItems.length > 0 ? [{ type: 'divider' as const }, ...accountItems] : []),
	];

	void pakkiPopupMenu(menuItems, params.anchorElement);
}

export function showPostFormEmojiPicker(params: {
	target: HTMLButtonElement;
	requestIdRef: MutableRefObject<number>;
	emojiAutoSpacing: boolean;
	getSelection: () => { start: number; end: number };
	getLatestText: () => string;
	setText: (next: string) => void;
	setTextAreaReadOnly: (next: boolean) => void;
	focusTextEditor: (start?: number, end?: number) => void;
}): void {
	const requestId = ++params.requestIdRef.current;
	params.setTextAreaReadOnly(true);
	let { start: pos, end: posEnd } = params.getSelection();

	const addSpacing = (before: string, after: string, emoji: string) => {
		let result = emoji;
		const needBefore = before.length > 0 && !before.endsWith(' ');
		const needAfter = !after.startsWith(' ');
		if (needBefore) result = ` ${result}`;
		if (needAfter) result = `${result} `;
		return {
			text: result,
			addedSpaces: (needBefore ? 1 : 0) + (needAfter ? 1 : 0),
		};
	};

	pakkiEmojiPicker.show(
		params.target,
		(emoji) => {
			if (requestId !== params.requestIdRef.current) return;
			const cur = params.getLatestText();
			const textBefore = cur.substring(0, pos);
			const textAfter = cur.substring(posEnd);
			const processed = params.emojiAutoSpacing
				? addSpacing(textBefore, textAfter, emoji)
				: { text: `${emoji} `, addedSpaces: 1 };
			params.setText(`${textBefore}${processed.text}${textAfter}`);
			const newPos = pos + emoji.length + processed.addedSpaces;
			pos = newPos;
			posEnd = newPos;
		},
		(superseded = false) => {
			if (requestId !== params.requestIdRef.current) return;
			params.setTextAreaReadOnly(false);
			if (!superseded) {
				window.setTimeout(() => {
					if (requestId !== params.requestIdRef.current) return;
					params.focusTextEditor(pos, posEnd);
				}, 0);
			}
		},
	);
}

export function showPostFormMfmMenu(params: {
	target: HTMLButtonElement;
	mfmFunctions: readonly string[];
	getSelection: () => { start: number; end: number };
	getLatestText: () => string;
	setText: (next: string) => void;
	focusTextEditor: (start?: number, end?: number) => void;
}): void {
	let { start: pos, end: posEnd } = params.getSelection();
	const items: PakkiMenuItemInput[] = [
		{ type: 'label', text: pakkiI18n.ts.addMfmFunction },
		...params.mfmFunctions.map((tag) => ({
			text: tag,
			icon: 'ti ti-icons',
			action: () => {
				const cur = params.getLatestText();
				if (pos === posEnd) {
					params.setText(`${cur.substring(0, pos)}$[${tag} ]${cur.substring(pos)}`);
					pos += tag.length + 3;
					posEnd = pos;
				} else {
					params.setText(`${cur.substring(0, pos)}$[${tag} ${cur.substring(pos, posEnd)}]${cur.substring(posEnd)}`);
					pos += tag.length + 3;
					posEnd = pos;
				}
			},
		})),
	];
	void pakkiPopupMenu(items, params.target, {
		onClosed: () => {
			window.setTimeout(() => params.focusTextEditor(pos, posEnd), 0);
		},
	});
}

export function showPostFormPluginActionsMenu(params: {
	target: HTMLButtonElement;
	actions: readonly PakkiPostFormPluginAction[];
	getLatestState: () => PakkiPostFormLiveState;
	setText: (next: string) => void;
	setUseCw: (next: boolean) => void;
	setCw: (next: string | null) => void;
}): void {
	void pakkiPopupMenu(
		params.actions.map((action) => ({
			text: action.title,
			action: () => {
				const cur = params.getLatestState();
				action.handler(
					{ text: cur.text, cw: cur.cw },
					(key, value) => {
						if (typeof key !== 'string' || typeof value !== 'string') return;
						if (key === 'text') params.setText(value);
						if (key === 'cw') {
							params.setUseCw(true);
							params.setCw(value);
						}
					},
				);
			},
		})),
		params.target,
	);
}

export async function choosePostFormFilesFromPc(params: {
	mock: boolean;
	uploader: PakkiUploaderController;
	fileInput: HTMLInputElement | null;
}): Promise<void> {
	if (params.mock) return;
	const launcher = getDefaultPakkiDriveLaunchers();
	if (launcher?.chooseFileFromPc) {
		const picked = await launcher.chooseFileFromPc({ multiple: true });
		if (picked.length > 0) params.uploader.addFiles(picked);
		return;
	}
	params.fileInput?.click();
}

export async function choosePostFormFilesFromDrive(params: {
	mock: boolean;
	bridge: PakkiBridge | null;
	currentUserId?: string;
	onAppendFiles: (files: Misskey.entities.DriveFile[]) => void;
}): Promise<void> {
	if (params.mock) return;
	const launcher = getDefaultPakkiDriveLaunchers();
	if (launcher?.chooseDriveFile) {
		const picked = await launcher.chooseDriveFile({ multiple: true });
		if (picked.length > 0) {
			params.onAppendFiles(picked);
		}
		return;
	}
	if (params.bridge) {
		const picked = await params.bridge.actions.pickDriveFiles();
		if (picked.length > 0) {
			params.onAppendFiles(picked.map((f) => ({
				...f,
				createdAt: '',
				size: 0,
				md5: '',
				blurhash: null,
				properties: {},
				folderId: null,
				folder: null,
				userId: params.currentUserId ?? '',
				user: null,
			} as unknown as Misskey.entities.DriveFile)));
		}
	}
}
