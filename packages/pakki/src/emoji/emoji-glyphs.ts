/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { retryDynamicImport } from '@@/js/network.js';
import coverage from './assets/coverage.json';
import type { CSSProperties } from 'react';

const pages = import.meta.glob<string>('./assets/blobmoji/*.webp', { eager: true, query: '?url', import: 'default' });
const columns = 8;
const pageSize = columns * columns;
let blobIndex: Map<string, number> | undefined;
let notoGlyphs: Set<string> | undefined;
let notoFontRequested = false;
let notoFontLoadPromise: Promise<void> | null = null;

export function isPakkiNotoEmojiFontRequested(): boolean {
	return notoFontRequested;
}

export function resetPakkiNotoEmojiFontForTest(): void {
	notoFontRequested = false;
	notoFontLoadPromise = null;
}

export function ensurePakkiNotoEmojiFontLoaded(
	importer: () => Promise<unknown> = () => import('./pakki-noto-emoji-font.css'),
): Promise<void> {
	if (notoFontLoadPromise != null) return notoFontLoadPromise;
	notoFontRequested = true;
	notoFontLoadPromise = retryDynamicImport(importer).then(
		() => undefined,
		() => {
			notoFontRequested = false;
			notoFontLoadPromise = null;
		},
	);
	return notoFontLoadPromise;
}

export function getNotoGlyph(emoji: string): string | null {
	notoGlyphs ??= new Set((coverage.common + ' ' + coverage.noto).split(' '));
	const glyph = emoji.replaceAll('\uFE0F', '');
	return notoGlyphs.has(glyph) ? glyph : null;
}

export function getBlobmojiStyle(emoji: string): CSSProperties | null {
	blobIndex ??= new Map((coverage.common + ' ' + coverage.blobmoji).split(' ').map((glyph, index) => [glyph, index]));
	const index = blobIndex.get(emoji.replaceAll('\uFE0F', ''));
	if (index == null) return null;
	const url = pages[`./assets/blobmoji/${Math.floor(index / pageSize)}.webp`];
	if (!url) return null;
	const x = index % columns;
	const y = Math.floor((index % pageSize) / columns);
	return {
		backgroundImage: `url("${url}")`,
		backgroundSize: `${columns * 100}% ${columns * 100}%`,
		backgroundPosition: `${x * 100 / (columns - 1)}% ${y * 100 / (columns - 1)}%`,
	};
}
