/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { parseDirectParticipantsParam } from '@/core/direct-message.js';
import { isSigningOut } from '@/core/idb.js';
import type { PakkiAttachedFile, PakkiNoteVisibility, PakkiPollDraft, PakkiReactionAcceptance, PostFormProps } from '@/core/types.js';

const CHAT_DRAFTS_KEY = 'chatMessageDrafts';
const POST_DRAFTS_KEY = 'drafts';

export type ChatDraftEntry = {
	updatedAt: string;
	data: {
		text: string;
		file: Misskey.entities.DriveFile | null;
	};
};

export type PostDraftPayload = {
	text: string;
	useCw: boolean;
	cw: string | null;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	files?: PakkiAttachedFile[];
	fileIds?: string[];
	poll: PakkiPollDraft | null;
	visibleUserIds?: string[];
	reactionAcceptance: PakkiReactionAcceptance;
	scheduledAt?: number | null;
};

type PostDraftRecord = {
	updatedAt: string;
	data: PostDraftPayload;
};

function hasActiveSessionStorage(): boolean {
	if (typeof window === 'undefined' || isSigningOut()) return false;
	try {
		return window.localStorage.getItem('account') !== null;
	} catch {
		return false;
	}
}

function readStorageJsonMap<T>(storageKey: string): Record<string, T> {
	if (typeof window === 'undefined') return {};
	try {
		const raw = window.localStorage.getItem(storageKey);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
			? (parsed as Record<string, T>)
			: {};
	} catch {
		return {};
	}
}

function writeStorageJsonMap<T>(storageKey: string, map: Record<string, T>): void {
	if (!hasActiveSessionStorage()) return;
	try {
		window.localStorage.setItem(storageKey, JSON.stringify(map));
	} catch {
	}
}

export function computeChatDraftKey(
	kind: 'user' | 'room' | 'direct' | 'message',
	target: string | undefined,
	meId: string | undefined,
	resolvedPeerId?: string | null,
	resolvedRoomId?: string | null,
): string | null {
	if (!meId) return null;
	if (kind === 'direct') {
		if (!target) return null;
		const peerIds = parseDirectParticipantsParam(target, meId);
		return peerIds.length > 0 ? `${meId}:direct:${peerIds.join(',')}` : null;
	}
	if (kind === 'user') return target ? `${meId}:user:${target}` : null;
	if (kind === 'room') return target ? `${meId}:room:${target}` : null;
	if (resolvedRoomId) return `${meId}:room:${resolvedRoomId}`;
	if (resolvedPeerId) return `${meId}:user:${resolvedPeerId}`;
	return null;
}

export function readChatDraft(draftKey: string | null): ChatDraftEntry['data'] | null {
	if (!draftKey || !hasActiveSessionStorage()) return null;
	const drafts = readStorageJsonMap<ChatDraftEntry>(CHAT_DRAFTS_KEY);
	const entry = drafts[draftKey];
	if (!entry || !entry.data || typeof entry.data !== 'object') return null;
	return {
		text: typeof entry.data.text === 'string' ? entry.data.text : '',
		file: entry.data.file ?? null,
	};
}

export function writeChatDraft(
	draftKey: string | null,
	text: string,
	file: Misskey.entities.DriveFile | null,
): void {
	if (!draftKey || !hasActiveSessionStorage()) return;
	const drafts = readStorageJsonMap<ChatDraftEntry>(CHAT_DRAFTS_KEY);
	if (text === '' && file == null) {
		if (!(draftKey in drafts)) return;
		delete drafts[draftKey];
	} else {
		drafts[draftKey] = {
			updatedAt: new Date().toISOString(),
			data: { text, file },
		};
	}
	writeStorageJsonMap(CHAT_DRAFTS_KEY, drafts);
}

export function deleteChatDraft(draftKey: string | null): void {
	if (!draftKey || !hasActiveSessionStorage()) return;
	const drafts = readStorageJsonMap<ChatDraftEntry>(CHAT_DRAFTS_KEY);
	if (!(draftKey in drafts)) return;
	delete drafts[draftKey];
	writeStorageJsonMap(CHAT_DRAFTS_KEY, drafts);
}

export function isPostDraftEligible(formProps: PostFormProps, accountId: string | null | undefined): boolean {
	if (!accountId) return false;
	if (formProps.initialText != null) return false;
	if (formProps.mentionUsers && formProps.mentionUsers.length > 0) return false;
	if (formProps.specified != null) return false;
	return true;
}

export function computePostDraftKey(formProps: PostFormProps, accountId: string | null | undefined): string | null {
	if (!accountId) return null;
	if (!formProps.channel && !formProps.renote && !formProps.reply) {
		return `note:${accountId}`;
	}
	let key = `${accountId}:`;
	if (formProps.channel) key += `channel:${formProps.channel.id}:`;
	if (formProps.renote) {
		key += `renote:${formProps.renote.id}`;
	} else if (formProps.reply) {
		key += `reply:${formProps.reply.id}`;
	} else {
		key += `note:${accountId}`;
	}
	return key;
}

export function readPostDraft(draftKey: string | null): PostDraftPayload | null {
	if (!draftKey || !hasActiveSessionStorage()) return null;
	const drafts = readStorageJsonMap<PostDraftRecord>(POST_DRAFTS_KEY);
	const entry = drafts[draftKey];
	if (!entry || !entry.data || typeof entry.data !== 'object') return null;
	return entry.data;
}

export function writePostDraft(draftKey: string | null, data: PostDraftPayload): void {
	if (!draftKey || !hasActiveSessionStorage()) return;
	const drafts = readStorageJsonMap<PostDraftRecord>(POST_DRAFTS_KEY);
	const hasFiles = (data.files && data.files.length > 0) || (data.fileIds && data.fileIds.length > 0);
	const isEmpty = data.text === ''
		&& !data.useCw
		&& !hasFiles
		&& data.poll == null
		&& data.scheduledAt == null;
	if (isEmpty) {
		if (!(draftKey in drafts)) return;
		delete drafts[draftKey];
	} else {
		drafts[draftKey] = {
			updatedAt: new Date().toISOString(),
			data,
		};
	}
	writeStorageJsonMap(POST_DRAFTS_KEY, drafts);
}

export function deletePostDraft(draftKey: string | null): void {
	if (!draftKey || !hasActiveSessionStorage()) return;
	const drafts = readStorageJsonMap<PostDraftRecord>(POST_DRAFTS_KEY);
	if (!(draftKey in drafts)) return;
	delete drafts[draftKey];
	writeStorageJsonMap(POST_DRAFTS_KEY, drafts);
}
