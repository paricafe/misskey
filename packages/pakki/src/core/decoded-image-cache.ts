/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const MAX_DECODED_IMAGE_CACHE = 512;
const decodedImages = new Set<string>();

export function hasPakkiDecodedImage(src: string | null | undefined): boolean {
	if (!src) return false;
	if (!decodedImages.has(src)) return false;
	decodedImages.delete(src);
	decodedImages.add(src);
	return true;
}

export function markPakkiImageDecoded(src: string | null | undefined): void {
	if (!src) return;
	if (decodedImages.has(src)) {
		decodedImages.delete(src);
	} else if (decodedImages.size >= MAX_DECODED_IMAGE_CACHE) {
		const oldest = decodedImages.values().next().value;
		if (oldest !== undefined) decodedImages.delete(oldest);
	}
	decodedImages.add(src);
}

export function evictPakkiDecodedImage(src: string | null | undefined): void {
	if (!src) return;
	decodedImages.delete(src);
}

export function clearPakkiDecodedImages(): void {
	decodedImages.clear();
}
