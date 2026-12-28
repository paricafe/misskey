/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { miLocalStorage } from '@/local-storage.js';

export type StoredChatDraftData = {
	text: string;
	file: Misskey.entities.DriveFile | null;
};

export type StoredChatDraftEntry = {
	updatedAt: string;
	data: StoredChatDraftData;
};

export type StoredChatDraftsMap = Record<string, StoredChatDraftEntry>;

export function buildChatDraftStorageKey(viewerId: string): `chatMessageDrafts:${string}` {
	return `chatMessageDrafts:${viewerId}`;
}

export function buildChatConversationDraftKey(opts: {
	directPeerIds?: readonly string[] | null;
	userId?: string | null;
	roomId?: string | null;
}): string {
	if (opts.directPeerIds && opts.directPeerIds.length >= 2) {
		return `direct:${[...opts.directPeerIds].sort().join(',')}`;
	}
	return opts.userId ? `user:${opts.userId}` : `room:${opts.roomId ?? ''}`;
}

function compactChatDraftDriveFile(file: Misskey.entities.DriveFile | null): Misskey.entities.DriveFile | null {
	if (!file || typeof file !== 'object') return null;
	return {
		...file,
		user: null,
		folder: null,
	};
}

function readAccountChatDrafts(viewerId: string): StoredChatDraftsMap {
	if (!viewerId) return {};
	const raw = miLocalStorage.getItem(buildChatDraftStorageKey(viewerId));
	if (!raw) return {};
	try {
		const parsed = JSON.parse(raw);
		if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as StoredChatDraftsMap;
		}
	} catch {
	}
	return {};
}

export function readChatMessageDraft(viewerId: string, draftKey: string): StoredChatDraftData | undefined {
	if (!viewerId || !draftKey) return undefined;
	const entry = readAccountChatDrafts(viewerId)[draftKey];
	if (!entry || typeof entry !== 'object' || !entry.data || typeof entry.data !== 'object') {
		return undefined;
	}
	return {
		text: typeof entry.data.text === 'string' ? entry.data.text : '',
		file: entry.data.file ?? null,
	};
}

export function saveChatMessageDraft(
	viewerId: string,
	draftKey: string,
	data: StoredChatDraftData,
	updatedAt = new Date().toISOString(),
): void {
	if (!viewerId || !draftKey) return;
	const drafts = readAccountChatDrafts(viewerId);
	if (!data.text && !data.file) {
		if (!(draftKey in drafts)) return;
		delete drafts[draftKey];
	} else {
		drafts[draftKey] = {
			updatedAt,
			data: {
				text: data.text,
				file: compactChatDraftDriveFile(data.file),
			},
		};
	}
	miLocalStorage.trySetItem(buildChatDraftStorageKey(viewerId), JSON.stringify(drafts));
}

export function deleteChatMessageDraft(viewerId: string, draftKey: string): void {
	if (!viewerId || !draftKey) return;
	const drafts = readAccountChatDrafts(viewerId);
	if (!(draftKey in drafts)) return;
	delete drafts[draftKey];
	miLocalStorage.trySetItem(buildChatDraftStorageKey(viewerId), JSON.stringify(drafts));
}
