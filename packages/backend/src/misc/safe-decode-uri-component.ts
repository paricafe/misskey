/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const inRange = (b: Uint8Array, i: number, lo = 0x80, hi = 0xBF) => i < b.length && b[i] >= lo && b[i] <= hi;

function utf8Len(b: Uint8Array, i: number): number {
	const c = b[i];
	if (c <= 0x7F) return 1;
	if (c >= 0xC2 && c <= 0xDF) return inRange(b, i + 1) ? 2 : 0;
	if (c === 0xE0) return inRange(b, i + 1, 0xA0) && inRange(b, i + 2) ? 3 : 0;
	if (c === 0xED) return inRange(b, i + 1, 0x80, 0x9F) && inRange(b, i + 2) ? 3 : 0;
	if (c >= 0xE1 && c <= 0xEF) return inRange(b, i + 1) && inRange(b, i + 2) ? 3 : 0;
	if (c === 0xF0) return inRange(b, i + 1, 0x90) && inRange(b, i + 2) && inRange(b, i + 3) ? 4 : 0;
	if (c >= 0xF1 && c <= 0xF3) return inRange(b, i + 1) && inRange(b, i + 2) && inRange(b, i + 3) ? 4 : 0;
	if (c === 0xF4) return inRange(b, i + 1, 0x80, 0x8F) && inRange(b, i + 2) && inRange(b, i + 3) ? 4 : 0;
	return 0;
}

export function safeDecodeURIComponent(str: string): string {
	try { return decodeURIComponent(str); } catch {}
	return str.replace(/(?:%[0-9A-Fa-f]{2})+/g, run => {
		const bytes = Uint8Array.from({ length: run.length / 3 }, (_, k) => parseInt(run.slice(k * 3 + 1, k * 3 + 3), 16));
		let result = '', validStart = 0;
		for (let i = 0; i < bytes.length;) {
			const len = utf8Len(bytes, i);
			if (len > 0) { i += len; continue; }
			result += decodeURIComponent(run.slice(validStart * 3, i * 3)) + run.slice(i * 3, i * 3 + 3);
			validStart = ++i;
		}
		return result + decodeURIComponent(run.slice(validStart * 3));
	});
}
