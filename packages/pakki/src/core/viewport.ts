/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiViewportMode } from './types.js';

const COMPACT_WIDTH = 720;
const DESKTOP_WIDTH = 1200;

export function classifyViewport(width: number, handheld: boolean): PakkiViewportMode {
	if (handheld || width < COMPACT_WIDTH) return 'mobile';
	return width < DESKTOP_WIDTH ? 'compact' : 'desktop';
}

export function resolveViewportMode(width?: number): PakkiViewportMode {
	if (typeof window === 'undefined') return classifyViewport(width ?? DESKTOP_WIDTH, false);
	// The screen's short side stays stable when rotating or opening the keyboard.
	const shortSide = Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0);
	const handheld = shortSide > 0 && shortSide < COMPACT_WIDTH && Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
	return classifyViewport(width ?? window.innerWidth, handheld);
}

export function isPakkiMobile(viewport?: PakkiViewportMode): boolean {
	return (viewport ?? resolveViewportMode()) === 'mobile';
}
