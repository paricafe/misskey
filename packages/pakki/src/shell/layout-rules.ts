/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiBridgeActions, PakkiCommandItem, PakkiNavActionId, PakkiNavGroup, PakkiNavItem, PakkiPollDraft } from '../core/types.js';

export { classifyViewport } from '../core/viewport.js';

export const WIDE_ROUTE_PREFIXES = [
	'/admin',
	'/theme-editor',
	'/api-console',
	'/scratchpad',
] as const;

export const HIDE_FAB_ROUTE_PREFIXES = [
	'/chat',
	'/settings',
	'/admin',
	'/notes/create',
	'/my/drive',
] as const;

export function stripQueryAndHash(fullPath: string): string {
	const queryIndex = fullPath.indexOf('?');
	const hashIndex = fullPath.indexOf('#');
	let cut = fullPath.length;
	if (queryIndex >= 0) cut = Math.min(cut, queryIndex);
	if (hashIndex >= 0) cut = Math.min(cut, hashIndex);
	const clean = fullPath.slice(0, cut);
	return clean === '' ? '/' : clean;
}

export function isTimelinePath(fullPath: string): boolean {
	const path = stripQueryAndHash(fullPath);
	return path === '/' || path === '/timeline';
}

export function shouldUseWideLayout(
	fullPath: string,
	needWideArea: boolean,
	userWideOverride: boolean,
): boolean {
	if (needWideArea || userWideOverride) return true;
	const path = stripQueryAndHash(fullPath);
	return WIDE_ROUTE_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

export function shouldHideMobileFab(fullPath: string): boolean {
	const path = stripQueryAndHash(fullPath);
	return HIDE_FAB_ROUTE_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

export function isValidPollDraft(poll: PakkiPollDraft | null): boolean {
	if (!poll) return false;
	const trimmed = poll.choices.map((choice) => choice.trim());
	if (trimmed.length < 2 || trimmed.length > 10) return false;
	if (trimmed.some((choice) => choice.length === 0)) return false;
	return new Set(trimmed).size === trimmed.length;
}

export function canPublishQuickNote(opts: {
	text: string;
	maxLength: number;
	filesCount: number;
	poll: PakkiPollDraft | null;
	submitting: boolean;
	uploading: boolean;
}): boolean {
	if (opts.submitting || opts.uploading) return false;
	if (opts.text.length > opts.maxLength) return false;
	if (opts.poll != null && !isValidPollDraft(opts.poll)) return false;
	return opts.text.trim().length > 0 || opts.filesCount > 0 || opts.poll != null;
}

export function isRouteActive(currentFullPath: string, targetPath: string, exact = false): boolean {
	const current = stripQueryAndHash(currentFullPath);
	const target = stripQueryAndHash(targetPath);
	if (exact || target === '/') {
		return current === target;
	}
	return current === target || current.startsWith(`${target}/`);
}

export function getPakkiPeerRoutes(
	isSignedIn: boolean,
	chatAvailable: boolean,
	selfUsername?: string | null,
): readonly string[] {
	if (!isSignedIn) {
		return ['/', '/explore', '/search', '/announcements', '/about'];
	}
	if (chatAvailable) {
		return ['/', '/explore', '/search', '/my/notifications', '/chat'];
	}
	return selfUsername
		? ['/', '/explore', '/search', '/my/notifications', `/@${selfUsername}`]
		: ['/', '/explore', '/search', '/my/notifications'];
}

export function isPakkiPeerRoute(
	fullPath: string,
	isSignedIn: boolean,
	chatAvailable: boolean,
	selfUsername?: string | null,
): boolean {
	const rawPath = stripQueryAndHash(fullPath);
	const normalizedPath = rawPath === '/timeline' ? '/' : rawPath;
	return getPakkiPeerRoutes(isSignedIn, chatAvailable, selfUsername).includes(normalizedPath);
}

function subsequenceScore(haystack: string, needle: string): number {
	if (needle.length === 0) return 1;
	const exactPos = haystack.indexOf(needle);
	if (exactPos === 0) return 1000 - haystack.length;
	if (exactPos > 0) return 600 - exactPos;

	let needleIdx = 0;
	let consecutive = 0;
	let score = 0;
	for (let i = 0; i < haystack.length && needleIdx < needle.length; i++) {
		if (haystack[i] === needle[needleIdx]) {
			needleIdx++;
			consecutive++;
			score += 10 + consecutive * 4;
		} else {
			consecutive = 0;
		}
	}
	return needleIdx === needle.length ? score : 0;
}

export function filterCommandItems(
	items: readonly PakkiCommandItem[],
	query: string,
): PakkiCommandItem[] {
	const normalized = query.trim().toLowerCase();
	if (normalized.length === 0) {
		return [...items];
	}

	const scored: Array<{ item: PakkiCommandItem; score: number }> = [];
	for (const item of items) {
		const candidates = [item.label, item.subtitle ?? '', ...item.keywords];
		let best = 0;
		for (const raw of candidates) {
			if (!raw) continue;
			const current = subsequenceScore(raw.toLowerCase(), normalized);
			if (current > best) best = current;
		}
		if (best > 0) {
			scored.push({ item, score: best });
		}
	}

	scored.sort((a, b) => b.score - a.score);
	return scored.map(entry => entry.item);
}

export function resolveSearchTarget(
	rawInput: string,
): { kind: 'route'; path: string } {
	const trimmed = rawInput.trim();
	if (trimmed.startsWith('@') && trimmed.length > 1 && !/\s/.test(trimmed)) {
		return { kind: 'route', path: `/${trimmed}` };
	}
	if (trimmed.startsWith('#') && trimmed.length > 1 && !/\s/.test(trimmed)) {
		const tag = trimmed.slice(1);
		return { kind: 'route', path: `/tags/${encodeURIComponent(tag)}` };
	}
	return { kind: 'route', path: `/search?q=${encodeURIComponent(trimmed)}` };
}

const NAV_GROUP_ORDER: readonly PakkiNavGroup[] = ['feeds', 'personal', 'more'];

export function groupSecondaryNavItems(items: readonly PakkiNavItem[]): PakkiNavItem[][] {
	return NAV_GROUP_ORDER
		.map((group) => items.filter((item) => (item.group ?? 'more') === group))
		.filter((bucket) => bucket.length > 0);
}

export function runPakkiNavAction(
	_actionId: PakkiNavActionId,
	actions: PakkiBridgeActions,
	_anchorEl: HTMLElement | null,
): void {
	void actions.clearCache();
}
