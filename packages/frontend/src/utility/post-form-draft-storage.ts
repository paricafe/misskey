/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { isStorageQuotaError, miLocalStorage } from '@/local-storage.js';

export type StoredDraftPollValue = {
	choices: string[];
	multiple: boolean;
	expiresAt: number | null;
	expiredAfter: number | null;
};

export type StoredDraftEntryData = {
	text: string;
	useCw: boolean;
	cw: string | null;
	visibility: 'public' | 'home' | 'followers' | 'specified';
	localOnly: boolean;
	files: Misskey.entities.DriveFile[];
	poll: StoredDraftPollValue | null;
	visibleUserIds?: string[];
	quoteId: string | null;
	reactionAcceptance: 'likeOnly' | 'likeOnlyForRemote' | 'nonSensitiveOnly' | 'nonSensitiveOnlyForLocalLikeOnlyForRemote' | null;
	scheduledAt: number | null;
};

export type StoredDraftEntry = {
	updatedAt: string;
	data: StoredDraftEntryData;
};

export type StoredDraftsMap = Record<string, StoredDraftEntry>;

export const MAX_STORED_DRAFTS = 24;
export const MAX_STORED_HASHTAGS = 64;

function compactDraftDriveFile(file: Misskey.entities.DriveFile): Misskey.entities.DriveFile {
	if (!file || typeof file !== 'object') return file;
	return {
		...file,
		user: null,
		folder: null,
	};
}

export function readStoredDrafts(): StoredDraftsMap {
	const raw = miLocalStorage.getItem('drafts');
	if (!raw) return {};
	try {
		const parsed = JSON.parse(raw);
		if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as StoredDraftsMap;
		}
	} catch {
	}
	return {};
}

export function readLocalDraft(draftKey: string): StoredDraftEntry | undefined {
	const drafts = readStoredDrafts();
	const entry = drafts[draftKey];
	if (!entry || typeof entry !== 'object' || !entry.data || typeof entry.data !== 'object') {
		return undefined;
	}
	return entry;
}

function compactDraftEntry(entry: StoredDraftEntry): StoredDraftEntry {
	return {
		updatedAt: entry.updatedAt,
		data: {
			...entry.data,
			files: Array.isArray(entry.data.files) ? entry.data.files.filter(Boolean).map(compactDraftDriveFile) : [],
		},
	};
}

function buildPrunedDrafts(
	source: StoredDraftsMap,
	activeKey: string,
	activeEntry: StoredDraftEntry,
	maxOtherEntries: number,
): StoredDraftsMap {
	const otherEntries = Object.entries(source)
		.filter(([k, v]) => k !== activeKey && v != null && typeof v === 'object' && v.data != null)
		.sort((a, b) => String(b[1].updatedAt ?? '').localeCompare(String(a[1].updatedAt ?? '')))
		.slice(0, Math.max(0, maxOtherEntries));
	const next: StoredDraftsMap = {};
	for (const [k, v] of otherEntries) {
		next[k] = compactDraftEntry(v);
	}
	next[activeKey] = activeEntry;
	return next;
}

export function saveLocalDraft(
	draftKey: string,
	data: StoredDraftEntryData,
	updatedAt = new Date().toISOString(),
): { ok: boolean; quotaExceeded: boolean } {
	const activeEntry = compactDraftEntry({
		updatedAt,
		data,
	});
	const existing = readStoredDrafts();
	const caps = [MAX_STORED_DRAFTS - 1, 8, 2, 0];
	for (const maxOthers of caps) {
		const candidate = buildPrunedDrafts(existing, draftKey, activeEntry, maxOthers);
		try {
			miLocalStorage.setItem('drafts', JSON.stringify(candidate));
			return { ok: true, quotaExceeded: false };
		} catch (err) {
			if (!isStorageQuotaError(err)) {
				throw err;
			}
		}
	}
	return { ok: false, quotaExceeded: true };
}

export function deleteLocalDraft(draftKey: string): void {
	const drafts = readStoredDrafts();
	if (!(draftKey in drafts)) return;
	delete drafts[draftKey];
	miLocalStorage.trySetItem('drafts', JSON.stringify(drafts));
}

export function saveRecentHashtags(newTags: readonly string[]): void {
	if (newTags.length === 0) return;
	let history: string[] = [];
	try {
		const parsed = JSON.parse(miLocalStorage.getItem('hashtags') ?? '[]');
		if (Array.isArray(parsed)) {
			history = parsed.filter((x): x is string => typeof x === 'string' && x.length > 0);
		}
	} catch {
	}
	const seen = new Set<string>();
	const merged: string[] = [];
	for (const tag of [...newTags, ...history]) {
		if (!tag || seen.has(tag)) continue;
		seen.add(tag);
		merged.push(tag);
		if (merged.length >= MAX_STORED_HASHTAGS) break;
	}
	miLocalStorage.trySetItem('hashtags', JSON.stringify(merged));
}
