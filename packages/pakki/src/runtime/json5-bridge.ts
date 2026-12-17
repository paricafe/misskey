/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { retryDynamicImport } from '@@/js/network.js';

export type PakkiJson5Codec = {
	parse: (text: string) => unknown;
	stringify: (value: unknown, replacer?: null, space?: string | number) => string;
};

let loadedCodec: PakkiJson5Codec | null = null;
let loadPromise: Promise<PakkiJson5Codec> | null = null;

export function registerPakkiJson5(codec: PakkiJson5Codec): void {
	loadedCodec = codec;
}

export function ensurePakkiJson5Loaded(): Promise<PakkiJson5Codec> {
	if (loadedCodec) return Promise.resolve(loadedCodec);
	loadPromise ??= retryDynamicImport(() => import('json5')).then((mod) => {
		loadedCodec = mod.default;
		return mod.default;
	}).catch((err) => {
		loadPromise = null;
		throw err;
	});
	return loadPromise;
}

export function parsePakkiJson5(text: string): unknown {
	if (loadedCodec) {
		return loadedCodec.parse(text);
	}
	void ensurePakkiJson5Loaded().catch(() => {});
	return JSON.parse(text);
}

export function stringifyPakkiJson5(value: unknown, space?: string | number): string {
	if (loadedCodec) {
		return loadedCodec.stringify(value, null, space);
	}
	void ensurePakkiJson5Loaded().catch(() => {});
	return JSON.stringify(value, null, space) ?? 'null';
}
