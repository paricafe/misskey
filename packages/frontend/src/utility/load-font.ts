/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { retryDynamicImport } from '@@/js/network.js';

const systemFontIds = new Set([
	'default',
	'roboto',
	'misskey-biz',
	'arial',
	'times',
	'system-ui',
]);

const fontStyleLoaders: Record<string, () => Promise<unknown>> = {
	'maokentangyuan': () => import('@/styles-font/maokentangyuan.scss'),
	'lxgw-wenkai': () => import('@/styles-font/lxgw-wenkai.scss'),
	'lxgw-marker-gothic': () => import('@/styles-font/lxgw-marker-gothic.scss'),
	'clearsans': () => import('@/styles-font/clearsans.scss'),
	'genryomin2': () => import('@/styles-font/genryomin2.scss'),
	'genwanmin2': () => import('@/styles-font/genwanmin2.scss'),
	'jinghualaosong': () => import('@/styles-font/jinghualaosong.scss'),
	'yishanbeizhuan': () => import('@/styles-font/yishanbeizhuan.scss'),
	'chongxiseal': () => import('@/styles-font/chongxiseal.scss'),
	'chillroundgothic_EL': () => import('@/styles-font/chillroundgothic_EL.scss'),
	'chillroundgothic_L': () => import('@/styles-font/chillroundgothic_L.scss'),
	'chillroundgothic_N': () => import('@/styles-font/chillroundgothic_N.scss'),
	'chillroundgothic_R': () => import('@/styles-font/chillroundgothic_R.scss'),
	'chillroundgothic_M': () => import('@/styles-font/chillroundgothic_M.scss'),
	'chillroundgothic_B': () => import('@/styles-font/chillroundgothic_B.scss'),
	'fusion-pixel_8': () => import('@/styles-font/fusion-pixel_8.scss'),
	'fusion-pixel_10': () => import('@/styles-font/fusion-pixel_10.scss'),
	'fusion-pixel_12': () => import('@/styles-font/fusion-pixel_12.scss'),
};

const loadedFontStyles = new Map<string, Promise<void>>();

export function normalizeFontFaceId(fontId: string | null | undefined): string {
	const trimmed = fontId?.trim() ?? '';
	if (!trimmed || trimmed === 'default') {
		return 'default';
	}
	if (trimmed === 'chillroundgothic' || trimmed.startsWith('chillroundgothic_')) {
		return Object.hasOwn(fontStyleLoaders, trimmed) ? trimmed : 'chillroundgothic_N';
	}
	if (trimmed === 'fusion-pixel' || trimmed.startsWith('fusion-pixel_')) {
		return Object.hasOwn(fontStyleLoaders, trimmed) ? trimmed : 'fusion-pixel_12';
	}
	return trimmed;
}

export function resolveFontStyleId(fontId: string): string | null {
	const normalized = normalizeFontFaceId(fontId);
	if (systemFontIds.has(normalized)) {
		return null;
	}
	return normalized;
}

export function resetLoadedFontStyles(): void {
	loadedFontStyles.clear();
}

export async function loadFontStyle(fontId: string): Promise<void> {
	const resolvedId = resolveFontStyleId(fontId);
	if (!resolvedId) return;

	const existing = loadedFontStyles.get(resolvedId);
	if (existing) {
		await existing;
		return;
	}

	const loader = fontStyleLoaders[resolvedId];
	if (!loader) {
		console.warn(`Unknown font style: ${fontId}`);
		return;
	}

	const task = retryDynamicImport(loader)
		.then(() => undefined)
		.catch((err) => {
			loadedFontStyles.delete(resolvedId);
			console.warn(`Failed to load font style: ${resolvedId}`, err);
		});

	loadedFontStyles.set(resolvedId, task);
	await task;
}
