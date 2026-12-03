/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import type { entities } from 'misskey-js';

export function formatRelativeTime(iso: string): string {
	const ts = Date.parse(iso);
	if (!Number.isFinite(ts)) return '';
	const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
	if (diffSec < 45) return `${Math.max(1, diffSec)}s`;
	if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
	if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
	const diffDays = Math.floor(diffSec / 86400);
	if (diffDays < 7) return `${diffDays}d`;
	const d = new Date(ts);
	const now = new Date();
	const month = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	if (d.getFullYear() === now.getFullYear()) {
		return `${month}/${day}`;
	}
	return `${d.getFullYear()}/${month}/${day}`;
}

export function getDayBucketKey(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return 'unknown';
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatDayDividerLabel(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	const now = new Date();
	const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
	const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
	const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`;
	const targetKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

	if (targetKey === todayKey) {
		return typeof window !== 'undefined' && window.navigator.language.startsWith('ja') ? '今日' : 'Today';
	}
	if (targetKey === yesterdayKey) {
		return typeof window !== 'undefined' && window.navigator.language.startsWith('ja') ? '昨日' : 'Yesterday';
	}
	return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
}

export function formatFileSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return '';
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function extractPrimaryPreviewUrl(note: Pick<entities.Note, 'text'>): string | null {
	if (!note.text || !note.text.includes('http')) return null;
	try {
		const nodes = mfm.parse(note.text);
		for (const node of nodes) {
			if (node.type === 'url' && (node.props.url.startsWith('https://') || node.props.url.startsWith('http://'))) {
				return node.props.url;
			}
			if (node.type === 'link' && !node.props.silent && (node.props.url.startsWith('https://') || node.props.url.startsWith('http://'))) {
				return node.props.url;
			}
		}
	} catch {
		return null;
	}
	return null;
}

export function getNotePermalink(noteId: string): string {
	const origin = typeof window !== 'undefined' ? window.location.origin : '';
	return `${origin}/notes/${noteId}`;
}
