/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiBridgeActions, PakkiCommandItem, PakkiNavActionId, PakkiPollDraft, PakkiViewportMode } from './types.js';

export const WIDE_ROUTE_PREFIXES = [
	'/settings',
	'/admin',
	'/chat',
	'/my/drive',
	'/theme-editor',
	'/play',
	'/reversi',
	'/bubble-game',
	'/pages/new',
	'/pages/edit',
	'/gallery/new',
	'/api-console',
	'/scratchpad',
] as const;

export const HIDE_FAB_ROUTE_PREFIXES = [
	'/chat',
	'/settings',
	'/admin',
	'/play',
	'/pages/new',
	'/pages/edit',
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
): { kind: 'route'; path: string } | { kind: 'lookup'; query: string } {
	const trimmed = rawInput.trim();
	if (/^https?:\/\//i.test(trimmed)) {
		return { kind: 'lookup', query: trimmed };
	}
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
	actionId: PakkiNavActionId,
	actions: PakkiBridgeActions,
	anchorEl: HTMLElement | null,
): void {
	switch (actionId) {
		case 'lookup':
			void actions.openLookup();
			break;
		case 'tools':
			actions.openToolsMenu(anchorEl);
			break;
		case 'clearCache':
			void actions.clearCache();
			break;
		case 'launchPad':
			void actions.openLaunchPad(anchorEl);
			break;
	}
}
