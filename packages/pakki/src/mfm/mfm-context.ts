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
const mfmParseCache = new Map<string, mfm.MfmNode[]>();
const mfmSpeculativeParseCache = new Map<string, mfm.MfmNode[]>();

export function parseMfmCached(text: string, plain = false): mfm.MfmNode[] {
	const cacheKey = `${plain ? '1' : '0'}:${text}`;
	const hit = mfmParseCache.get(cacheKey);
	if (hit) {
		mfmParseCache.delete(cacheKey);
		mfmParseCache.set(cacheKey, hit);
		return hit;
	}
	const speculativeHit = mfmSpeculativeParseCache.get(cacheKey);
	if (speculativeHit) {
		mfmSpeculativeParseCache.delete(cacheKey);
		if (mfmParseCache.size >= MAX_MFM_CACHE_ENTRIES) {
			const oldest = mfmParseCache.keys().next().value;
			if (oldest != null) mfmParseCache.delete(oldest);
		}
		mfmParseCache.set(cacheKey, speculativeHit);
		return speculativeHit;
	}
	const parsed = plain ? mfm.parseSimple(text) : mfm.parse(text);
	if (mfmParseCache.size >= MAX_MFM_CACHE_ENTRIES) {
		const oldest = mfmParseCache.keys().next().value;
		if (oldest != null) mfmParseCache.delete(oldest);
	}
	mfmParseCache.set(cacheKey, parsed);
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
	if (mfmSpeculativeParseCache.size >= MAX_MFM_SPECULATIVE_CACHE_ENTRIES) {
		const oldest = mfmSpeculativeParseCache.keys().next().value;
		if (oldest != null) mfmSpeculativeParseCache.delete(oldest);
	}
	mfmSpeculativeParseCache.set(cacheKey, parsed);
}

export function seedPakkiSpeculativeMfmAstBatch(entries: readonly PakkiCachedMfmAstEntry[]): void {
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i]!;
		if (!entry.text || entry.text.length > MAX_MFM_SPECULATIVE_TEXT_LEN) continue;
		const cacheKey = `${entry.mode === 'simple' ? '1' : '0'}:${entry.text}`;
		if (mfmParseCache.has(cacheKey) || mfmSpeculativeParseCache.has(cacheKey)) continue;
		if (mfmSpeculativeParseCache.size >= MAX_MFM_SPECULATIVE_CACHE_ENTRIES) {
			const oldest = mfmSpeculativeParseCache.keys().next().value;
			if (oldest != null) mfmSpeculativeParseCache.delete(oldest);
		}
		mfmSpeculativeParseCache.set(cacheKey, entry.ast);
	}
}

export function clearMfmParseCacheForTest(): void {
	mfmParseCache.clear();
	mfmSpeculativeParseCache.clear();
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
		mfmSpeculativeParseCache.delete(cacheKey);
		mfmParseCache.delete(cacheKey);
		if (mfmParseCache.size >= MAX_MFM_CACHE_ENTRIES) {
			const oldest = mfmParseCache.keys().next().value;
			if (oldest != null) mfmParseCache.delete(oldest);
		}
		mfmParseCache.set(cacheKey, entry.ast);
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
		const ast = mfmParseCache.get(key) ?? mfmSpeculativeParseCache.get(key);
		if (ast) {
			out.push({ mode, text, ast });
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
