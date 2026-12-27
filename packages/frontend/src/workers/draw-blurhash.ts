/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { renderBlurhashToCanvas } from '@@/js/blurhash-pixels.js';

const canvas = new OffscreenCanvas(64, 64);

onmessage = (event) => {
	const data = event.data as { id?: unknown; hash?: unknown } | null | undefined;
	if (!data || typeof data.id !== 'string') {
		return;
	}
	if (typeof data.hash !== 'string') {
		self.postMessage({ id: data.id, bitmap: null });
		return;
	}
	try {
		if (!renderBlurhashToCanvas(data.hash, canvas)) {
			self.postMessage({ id: data.id, bitmap: null });
			return;
		}
		const bitmap = canvas.transferToImageBitmap();
		self.postMessage({ id: data.id, bitmap }, [bitmap]);
	} catch {
		self.postMessage({ id: data.id, bitmap: null });
	}
};
