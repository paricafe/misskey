/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type {
	PakkiBridgeActions,
	PakkiCommandItem,
	PakkiNavActionId,
	PakkiNoteVisibility,
	PakkiPollDraft,
	PakkiViewportMode,
} from '@/core/types.js';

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
	'/pages/new',
	'/pages/edit',
	'/channels/new',
	'/gallery/new',
	'/play/new',
	'/reversi',
	'/bubble-game',
	'/theme-editor',
	'/api-console',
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

export const MAX_CW_TEXT_LENGTH = 100;

export function isValidCwState(cwOpen?: boolean, cw?: string | null, maxCwLength = MAX_CW_TEXT_LENGTH): boolean {
	if (!cwOpen) return true;
	return cw != null && cw.trim().length > 0 && cw.length <= maxCwLength;
}

export function canPublishQuickNote(opts: {
	text: string;
	maxLength: number;
	filesCount: number;
	poll: PakkiPollDraft | null;
	submitting: boolean;
	uploading: boolean;
	cwOpen?: boolean;
	cw?: string | null;
	maxCwLength?: number;
}): boolean {
	if (opts.submitting || opts.uploading) return false;
	if (opts.text.length > opts.maxLength) return false;
	if (!isValidCwState(opts.cwOpen, opts.cw, opts.maxCwLength)) return false;
	if (opts.poll != null && !isValidPollDraft(opts.poll)) return false;
	return opts.text.trim().length > 0 || opts.filesCount > 0 || opts.poll != null;
}

export function classifyViewport(width: number, isSmartphoneDevice: boolean): PakkiViewportMode {
	if (isSmartphoneDevice || width < 720) return 'mobile';
	if (width < 1200) return 'compact';
	return 'desktop';
}

export function isRouteActive(currentFullPath: string, targetPath: string, exact = false): boolean {
	const current = stripQueryAndHash(currentFullPath);
	const target = stripQueryAndHash(targetPath);
	if (exact || target === '/') {
		return current === target;
	}
	return current === target || current.startsWith(`${target}/`);
}

export function getPakkiPeerRoutes(isSignedIn: boolean, chatAvailable: boolean): readonly string[] {
	if (!isSignedIn) {
		return ['/', '/explore', '/announcements', '/search'];
	}
	return ['/', '/explore', '/my/notifications', chatAvailable ? '/chat' : '/search'];
}

export function isPakkiPeerRoute(fullPath: string, isSignedIn: boolean, chatAvailable: boolean): boolean {
	const rawPath = stripQueryAndHash(fullPath);
	const normalizedPath = rawPath === '/timeline'
		? '/'
		: rawPath.startsWith('/explore/')
			? '/explore'
			: rawPath;
	return getPakkiPeerRoutes(isSignedIn, chatAvailable).includes(normalizedPath);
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

export function runPakkiNavAction(
	_actionId: PakkiNavActionId,
	actions: PakkiBridgeActions,
	_anchorEl: HTMLElement | null,
): void {
	void actions.clearCache();
}

export function computeInitialPostFormState(opts: {
	initialVisibility?: PakkiNoteVisibility;
	initialLocalOnly?: boolean;
	rememberNoteVisibility: boolean;
	storedVisibility: PakkiNoteVisibility;
	storedLocalOnly: boolean;
	defaultVisibility: PakkiNoteVisibility;
	defaultLocalOnly: boolean;
	isSilenced?: boolean;
	hasChannel?: boolean;
	replyVisibility?: string | null;
	hasSpecified?: boolean;
}): { visibility: PakkiNoteVisibility; localOnly: boolean } {
	let visibility: PakkiNoteVisibility = opts.initialVisibility
		?? (opts.rememberNoteVisibility ? opts.storedVisibility : opts.defaultVisibility);
	let localOnly = opts.initialLocalOnly
		?? (opts.rememberNoteVisibility ? opts.storedLocalOnly : opts.defaultLocalOnly);

	if (opts.isSilenced && visibility === 'public') {
		visibility = 'home';
	}
	if (opts.hasChannel) {
		visibility = 'public';
		localOnly = true;
	}
	if (
		!opts.initialVisibility
		&& (opts.replyVisibility === 'home' || opts.replyVisibility === 'followers' || opts.replyVisibility === 'specified')
	) {
		if (opts.replyVisibility === 'home' && visibility === 'followers') {
			visibility = 'followers';
		} else if ((opts.replyVisibility === 'home' || opts.replyVisibility === 'followers') && visibility === 'specified') {
			visibility = 'specified';
		} else {
			visibility = opts.replyVisibility;
		}
	}
	if (opts.hasSpecified) {
		visibility = 'specified';
	}
	return { visibility, localOnly };
}
