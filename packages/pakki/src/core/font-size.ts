/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiStorage } from './storage.js';

export const MIN_PAKKI_FONT_SIZE = 0;
export const MAX_PAKKI_FONT_SIZE = 10;
export const DEFAULT_PAKKI_FONT_SIZE = 1;

const fontSizeListeners = new Set<() => void>();

export function clampPakkiFontSize(value: unknown): number {
	if (value === null || value === undefined || value === '') {
		return DEFAULT_PAKKI_FONT_SIZE;
	}
	const num = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(num)) {
		return DEFAULT_PAKKI_FONT_SIZE;
	}
	return Math.max(MIN_PAKKI_FONT_SIZE, Math.min(MAX_PAKKI_FONT_SIZE, Math.round(num)));
}

export function getPakkiFontSize(): number {
	return clampPakkiFontSize(pakkiStorage.getItem('fontSize'));
}

function syncHtmlFontSizeClass(size: number): void {
	if (typeof window === 'undefined' || !window.document?.documentElement) return;
	const classList = window.document.documentElement.classList;
	for (const cls of Array.from(classList)) {
		if (/^f-\d+$/.test(cls)) {
			classList.remove(cls);
		}
	}
	classList.add(`f-${size}`);
}

function notifyFontSizeListeners(): void {
	for (const listener of [...fontSizeListeners]) {
		listener();
	}
}

export function hydratePakkiFontSize(): number {
	const size = getPakkiFontSize();
	syncHtmlFontSizeClass(size);
	return size;
}

export function applyPakkiFontSize(next: number): number {
	const size = clampPakkiFontSize(next);
	pakkiStorage.setItem('fontSize', String(size));
	syncHtmlFontSizeClass(size);
	notifyFontSizeListeners();
	return size;
}

export function subscribePakkiFontSize(listener: () => void): () => void {
	fontSizeListeners.add(listener);
	return () => {
		fontSizeListeners.delete(listener);
	};
}
