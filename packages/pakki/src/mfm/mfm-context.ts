/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createContext, createElement, useCallback, useContext, useSyncExternalStore } from 'react';
import * as mfm from 'mfm-js';
import { host as configHost, url as configUrl } from '@@/js/config.js';
import { createVisibilityAwareInterval } from '@@/js/interval.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiToast } from '../overlays/PakkiOverlayHost.js';
import type { PakkiEmojiStyle } from '../emoji/emoji-styles.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiMfmNavigationBehavior = 'window' | 'browser' | null;

export type PakkiMfmLocalInstanceInfo = {
	name?: string | null;
	version?: string | null;
	iconUrl?: string | null;
	themeColor?: string | null;
};

export type PakkiMfmCurrentUser = {
	id?: string;
	username: string;
	isAdmin?: boolean;
	isModerator?: boolean;
};

export type PakkiMfmContextValue = {
	localHost?: string;
	localUrl?: string;
	currentUser?: PakkiMfmCurrentUser | null;
	localInstance?: PakkiMfmLocalInstanceInfo | null;
	advancedMfm?: boolean;
	animatedMfm?: boolean;
	emojiStyle?: PakkiEmojiStyle;
	disableShowingAnimatedImages?: boolean;
	dataSaverAvatar?: boolean;
	dataSaverCode?: boolean;
	getLocalCustomEmojiUrl?: (name: string) => string | null | undefined;
	hasLocalEmoji?: (name: string) => boolean;
	isEmojiMuted?: (key: string) => boolean;
	onMuteEmoji?: (key: string, label: string) => void | Promise<void>;
	onUnmuteEmoji?: (key: string, label: string) => void | Promise<void>;
	onAddToEmojiPalette?: (code: string) => void | Promise<void>;
	onOpenEmojiInfo?: (name: string) => void | Promise<void>;
	onEditEmoji?: (name: string) => void | Promise<void>;
	onEmojiReact?: ((emoji: string) => void) | null;
	getProxiedImageUrl?: (
		url: string,
		type?: 'preview' | 'emoji' | 'avatar',
		mustOrigin?: boolean,
		noFallback?: boolean,
	) => string;
	getStaticImageUrl?: (url: string) => string;
	fetchRemoteInstance?: (host: string) => Promise<Misskey.entities.FederationInstance | null>;
	onNavigate?: (path: string, behavior?: PakkiMfmNavigationBehavior) => void;
	onContextMenuLink?: (to: string, ev: ReactMouseEvent<HTMLElement>) => void;
	onUserPreviewEnter?: (acct: string, el: HTMLElement) => void;
	onUserPreviewLeave?: () => void;
	onUrlPreviewEnter?: (url: string, el: HTMLElement) => void;
	onUrlPreviewLeave?: () => void;
	onCopy?: (text: string) => void;
	renderHighlightedCode?: (
		code: string,
		lang: string,
		options: { darkMode: boolean; withOuterStyle: boolean },
	) => Promise<string | null>;
	subscribeRouteChange?: (cb: () => void) => () => void;
};

const PakkiMfmContext = createContext<PakkiMfmContextValue | null>(null);

export function PakkiMfmProvider({
	value,
	children,
}: {
	value: PakkiMfmContextValue;
	children?: ReactNode;
}) {
	return createElement(PakkiMfmContext.Provider, { value }, children);
}

export function usePakkiMfmContext(): PakkiMfmContextValue | null {
	return useContext(PakkiMfmContext);
}

export function resolveMfmLocalHost(ctx: PakkiMfmContextValue | null): string {
	return ctx?.localHost ?? configHost;
}

export function resolveMfmLocalUrl(ctx: PakkiMfmContextValue | null): string {
	return ctx?.localUrl ?? configUrl;
}

export function usePakkiMfmNavigate(ctx: PakkiMfmContextValue | null) {
	const bridge = useOptionalPakkiBridge();
	return useCallback((path: string, behavior?: PakkiMfmNavigationBehavior) => {
		if (ctx?.onNavigate) {
			ctx.onNavigate(path, behavior);
			return;
		}
		if (behavior === 'browser') {
			if (typeof window !== 'undefined') {
				window.location.href = path;
			}
			return;
		}
		if (bridge) {
			bridge.actions.navigate(path, behavior === 'window' ? { mode: 'peer' } : undefined);
		}
	}, [bridge, ctx]);
}

export function copyMfmText(ctx: PakkiMfmContextValue | null, text: string): void {
	if (!text) return;
	if (ctx?.onCopy) {
		ctx.onCopy(text);
		return;
	}
	if (typeof window !== 'undefined' && window.navigator?.clipboard?.writeText) {
		void window.navigator.clipboard.writeText(text).catch(() => {});
	}
	pakkiToast(pakkiI18n.ts.copiedToClipboard);
}

const MAX_MFM_CACHE_ENTRIES = 400;
const MAX_MFM_SPECULATIVE_CACHE_ENTRIES = 100;
const MAX_MFM_SPECULATIVE_TEXT_LEN = 8192;
const MFM_NODE_COST_WEIGHT = 48;
const MAX_MFM_FOREGROUND_COST = 1_500_000;
const MAX_MFM_SPECULATIVE_COST = 300_000;

type CostedMfmEntry = {
	ast: mfm.MfmNode[];
	cost: number;
};

const mfmParseCache = new Map<string, CostedMfmEntry>();
const mfmSpeculativeParseCache = new Map<string, CostedMfmEntry>();
let foregroundTotalCost = 0;
let speculativeTotalCost = 0;

function countMfmNodes(roots: readonly mfm.MfmNode[]): number {
	let count = 0;
	const stack: mfm.MfmNode[] = [...roots];
	while (stack.length > 0) {
		const node = stack.pop()!;
		count++;
		const children = (node as { children?: mfm.MfmNode[] }).children;
		if (Array.isArray(children)) {
			for (let i = 0; i < children.length; i++) {
				stack.push(children[i]!);
			}
		}
	}
	return count;
}

function insertForegroundMfm(cacheKey: string, text: string, ast: mfm.MfmNode[], knownCost?: number): void {
	const cost = knownCost ?? (text.length + countMfmNodes(ast) * MFM_NODE_COST_WEIGHT);
	if (cost > MAX_MFM_FOREGROUND_COST / 4) return;
	const prev = mfmParseCache.get(cacheKey);
	if (prev) {
		mfmParseCache.delete(cacheKey);
		foregroundTotalCost = Math.max(0, foregroundTotalCost - prev.cost);
	}
	while (mfmParseCache.size >= MAX_MFM_CACHE_ENTRIES || foregroundTotalCost + cost > MAX_MFM_FOREGROUND_COST) {
		const oldest = mfmParseCache.keys().next().value;
		if (oldest == null) break;
		const removed = mfmParseCache.get(oldest)!;
		mfmParseCache.delete(oldest);
		foregroundTotalCost = Math.max(0, foregroundTotalCost - removed.cost);
	}
	mfmParseCache.set(cacheKey, { ast, cost });
	foregroundTotalCost += cost;
}

function insertSpeculativeMfm(cacheKey: string, text: string, ast: mfm.MfmNode[]): void {
	const cost = text.length + countMfmNodes(ast) * MFM_NODE_COST_WEIGHT;
	if (cost > MAX_MFM_SPECULATIVE_COST / 4) return;
	const prev = mfmSpeculativeParseCache.get(cacheKey);
	if (prev) {
		mfmSpeculativeParseCache.delete(cacheKey);
		speculativeTotalCost = Math.max(0, speculativeTotalCost - prev.cost);
	}
	while (mfmSpeculativeParseCache.size >= MAX_MFM_SPECULATIVE_CACHE_ENTRIES || speculativeTotalCost + cost > MAX_MFM_SPECULATIVE_COST) {
		const oldest = mfmSpeculativeParseCache.keys().next().value;
		if (oldest == null) break;
		const removed = mfmSpeculativeParseCache.get(oldest)!;
		mfmSpeculativeParseCache.delete(oldest);
		speculativeTotalCost = Math.max(0, speculativeTotalCost - removed.cost);
	}
	mfmSpeculativeParseCache.set(cacheKey, { ast, cost });
	speculativeTotalCost += cost;
}

export function parseMfmCached(text: string, plain = false): mfm.MfmNode[] {
	if (text.length > MAX_MFM_SPECULATIVE_TEXT_LEN) {
		return plain ? mfm.parseSimple(text) : mfm.parse(text);
	}
	const cacheKey = `${plain ? '1' : '0'}:${text}`;
	const hit = mfmParseCache.get(cacheKey);
	if (hit) {
		mfmParseCache.delete(cacheKey);
		mfmParseCache.set(cacheKey, hit);
		return hit.ast;
	}
	const speculativeHit = mfmSpeculativeParseCache.get(cacheKey);
	if (speculativeHit) {
		mfmSpeculativeParseCache.delete(cacheKey);
		speculativeTotalCost = Math.max(0, speculativeTotalCost - speculativeHit.cost);
		insertForegroundMfm(cacheKey, text, speculativeHit.ast, speculativeHit.cost);
		return speculativeHit.ast;
	}
	const parsed = plain ? mfm.parseSimple(text) : mfm.parse(text);
	insertForegroundMfm(cacheKey, text, parsed);
	return parsed;
}

export function hasPakkiMfmCached(text: string, plain = false): boolean {
	if (text.length === 0 || text.length > MAX_MFM_SPECULATIVE_TEXT_LEN) return false;
	const cacheKey = `${plain ? '1' : '0'}:${text}`;
	return mfmParseCache.has(cacheKey) || mfmSpeculativeParseCache.has(cacheKey);
}

export function warmPakkiMfmCached(text: string, plain = false): void {
	if (text.length === 0 || text.length > MAX_MFM_SPECULATIVE_TEXT_LEN) return;
	const cacheKey = `${plain ? '1' : '0'}:${text}`;
	if (mfmParseCache.has(cacheKey) || mfmSpeculativeParseCache.has(cacheKey)) return;
	const parsed = plain ? mfm.parseSimple(text) : mfm.parse(text);
	insertSpeculativeMfm(cacheKey, text, parsed);
}

export function seedPakkiSpeculativeMfmAstBatch(entries: readonly PakkiCachedMfmAstEntry[]): void {
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i]!;
		if (!entry.text || entry.text.length > MAX_MFM_SPECULATIVE_TEXT_LEN) continue;
		const cacheKey = `${entry.mode === 'simple' ? '1' : '0'}:${entry.text}`;
		if (mfmParseCache.has(cacheKey) || mfmSpeculativeParseCache.has(cacheKey)) continue;
		insertSpeculativeMfm(cacheKey, entry.text, entry.ast);
	}
}

export function clearMfmParseCacheForTest(): void {
	mfmParseCache.clear();
	mfmSpeculativeParseCache.clear();
	foregroundTotalCost = 0;
	speculativeTotalCost = 0;
}

export type PakkiCachedMfmAstEntry = {
	mode: 'full' | 'simple';
	text: string;
	ast: mfm.MfmNode[];
};

export function seedPakkiMfmParseCache(entries: readonly PakkiCachedMfmAstEntry[]): void {
	for (const entry of entries) {
		if (!entry.text || entry.text.length > MAX_MFM_SPECULATIVE_TEXT_LEN) continue;
		const cacheKey = `${entry.mode === 'simple' ? '1' : '0'}:${entry.text}`;
		const specPrev = mfmSpeculativeParseCache.get(cacheKey);
		if (specPrev) {
			mfmSpeculativeParseCache.delete(cacheKey);
			speculativeTotalCost = Math.max(0, speculativeTotalCost - specPrev.cost);
		}
		insertForegroundMfm(cacheKey, entry.text, entry.ast);
	}
}

function collectPakkiNoteMfmAsts(
	note: Misskey.entities.Note,
	seen: Set<string>,
	out: PakkiCachedMfmAstEntry[],
	maxTextLen: number,
	depth = 0,
): void {
	if (depth > 2) return;
	const push = (mode: 'full' | 'simple', text: string | null | undefined) => {
		if (typeof text !== 'string' || text.length === 0 || text.length > maxTextLen) return;
		const key = `${mode === 'simple' ? '1' : '0'}:${text}`;
		if (seen.has(key)) return;
		seen.add(key);
		const cached = mfmParseCache.get(key) ?? mfmSpeculativeParseCache.get(key);
		if (cached) {
			out.push({ mode, text, ast: cached.ast });
		}
	};
	push('full', note.cw);
	push('full', note.text);
	push('simple', note.user?.name);
	if (note.poll?.choices) {
		for (const choice of note.poll.choices) {
			push('full', choice.text);
		}
	}
	if (note.reply) collectPakkiNoteMfmAsts(note.reply, seen, out, maxTextLen, depth + 1);
	if (note.renote) collectPakkiNoteMfmAsts(note.renote, seen, out, maxTextLen, depth + 1);
	if (note.threadRoot) collectPakkiNoteMfmAsts(note.threadRoot, seen, out, maxTextLen, depth + 1);
}

export function collectPakkiMfmAstEntriesForNotes(
	notes: readonly Misskey.entities.Note[],
	maxTextLen = 4096,
): PakkiCachedMfmAstEntry[] {
	const seen = new Set<string>();
	const out: PakkiCachedMfmAstEntry[] = [];
	for (const note of notes) {
		collectPakkiNoteMfmAsts(note, seen, out, maxTextLen, 0);
	}
	return out;
}

const LOWRES_TIME_INTERVAL_MS = 10000;
let lowresNow = Date.now();
const lowresListeners = new Set<() => void>();
let lowresIntervalStop: (() => void) | null = null;

function ensureLowresInterval(): void {
	if (lowresIntervalStop || typeof window === 'undefined') return;
	lowresIntervalStop = createVisibilityAwareInterval(() => {
		lowresNow = Date.now();
		for (const listener of lowresListeners) {
			listener();
		}
	}, LOWRES_TIME_INTERVAL_MS);
}

function subscribeLowresTime(listener: () => void): () => void {
	lowresListeners.add(listener);
	ensureLowresInterval();
	return () => {
		lowresListeners.delete(listener);
		if (lowresListeners.size === 0 && lowresIntervalStop) {
			lowresIntervalStop();
			lowresIntervalStop = null;
		}
	};
}

function getLowresTimeSnapshot(): number {
	return lowresNow;
}

export function usePakkiLowresTime(): number {
	return useSyncExternalStore(
		subscribeLowresTime,
		getLowresTimeSnapshot,
		getLowresTimeSnapshot,
	);
}
