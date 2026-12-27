/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/// <reference lib="esnext" />
/// <reference lib="webworker" />

const canvas = globalThis.OffscreenCanvas && new OffscreenCanvas(1, 1);
// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
const ctx = canvas?.getContext('2d');
if (ctx && typeof canvas.transferToImageBitmap === 'function') {
	self.postMessage({ result: true });
} else {
	self.postMessage({ result: false });
}
