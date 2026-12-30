/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isIOSWebKit } from './device-dark-mode.js';

const MAX_IOS_CANVAS_PIXELS = 16_777_216;
const SLICE_WINDOW_BYTES = 256;
const MAX_ANIMATION_CHUNKS = 256;
const MAX_PRIVACY_MARKERS = 512;
const MAX_PRIVACY_CHUNKS = 4096;
const MAX_EXIF_SEGMENT_BYTES = 65_536;
const MAX_IFD_ENTRIES = 512;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

let webpEncodeSupportedCache: boolean | undefined;

export type ImageCompressionBounds = {
	maxWidth: number;
	maxHeight: number;
};

export type ImageFrameExifTagValue = {
	description: string;
};

export type ImageFrameExif = {
	DateTimeOriginal?: ImageFrameExifTagValue;
	Model?: ImageFrameExifTagValue;
	LensModel?: ImageFrameExifTagValue;
	FocalLength?: ImageFrameExifTagValue;
	FocalLengthIn35mmFilm?: ImageFrameExifTagValue;
	ExposureTime?: ImageFrameExifTagValue;
	FNumber?: ImageFrameExifTagValue;
	ISOSpeedRatings?: ImageFrameExifTagValue;
	GPSLatitude?: ImageFrameExifTagValue;
	GPSLongitude?: ImageFrameExifTagValue;
};

export type ImageCompressOptions = {
	maxWidth: number;
	maxHeight: number;
	mimeType: 'image/webp' | 'image/jpeg';
	quality: number;
	jpegFallbackQuality?: number;
	signal?: AbortSignal;
};

export function getImageCompressionSettings(level: 0 | 1 | 2 | 3): ImageCompressionBounds | null {
	if (level === 1) {
		return { maxWidth: 2000, maxHeight: 2000 };
	}
	if (level === 2) {
		return { maxWidth: 2000 * 0.75, maxHeight: 2000 * 0.75 };
	}
	if (level === 3) {
		return { maxWidth: 2000 * 0.75 * 0.75, maxHeight: 2000 * 0.75 * 0.75 };
	}
	return null;
}

export function isWebpEncodeSupported(): boolean {
	if (webpEncodeSupportedCache !== undefined) {
		return webpEncodeSupportedCache;
	}
	if (typeof window === 'undefined' || typeof window.document === 'undefined') {
		return false;
	}
	try {
		const canvas = window.document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		webpEncodeSupportedCache = canvas.toDataURL('image/webp').startsWith('data:image/webp');
		canvas.width = 0;
		canvas.height = 0;
	} catch {
		webpEncodeSupportedCache = false;
	}
	return webpEncodeSupportedCache;
}

export function resetWebpEncodeSupportForTest(): void {
	webpEncodeSupportedCache = undefined;
}

export function getMediaPreprocessConcurrency(): number {
	if (isIOSWebKit()) return 1;
	if (typeof navigator !== 'undefined' && 'deviceMemory' in navigator) {
		const mem = Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory);
		if (Number.isFinite(mem) && mem > 0 && mem <= 4) {
			return 1;
		}
	}
	return 2;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
	if (offset < 0 || offset + length > bytes.byteLength) return '';
	let out = '';
	for (let i = 0; i < length; i++) {
		out += String.fromCharCode(bytes[offset + i]!);
	}
	return out;
}

function matchesPngSignature(bytes: Uint8Array): boolean {
	if (bytes.byteLength < PNG_SIGNATURE.length) return false;
	for (let i = 0; i < PNG_SIGNATURE.length; i++) {
		if (bytes[i] !== PNG_SIGNATURE[i]) return false;
	}
	return true;
}

async function readSlice(blob: Blob, start: number, length: number): Promise<Uint8Array> {
	if (start < 0 || start >= blob.size || length <= 0) {
		return new Uint8Array(0);
	}
	const end = Math.min(blob.size, start + length);
	const buf = await blob.slice(start, end).arrayBuffer();
	return new Uint8Array(buf);
}

export async function isImageBlobAnimated(blob: Blob): Promise<boolean> {
	if (blob.type === 'image/gif') return true;
	if (blob.size < 16) return false;

	try {
		const head = await readSlice(blob, 0, 64);
		const gifMagic = readAscii(head, 0, 6);
		if (gifMagic === 'GIF87a' || gifMagic === 'GIF89a') {
			return true;
		}

		if (
			head.byteLength >= 20
			&& readAscii(head, 0, 4) === 'RIFF'
			&& readAscii(head, 8, 4) === 'WEBP'
		) {
			let offset = 12;
			let chunksScanned = 0;
			while (offset + 8 <= blob.size && chunksScanned < MAX_ANIMATION_CHUNKS) {
				chunksScanned += 1;
				const chunkHeader = offset + 8 <= head.byteLength
					? head.subarray(offset, offset + 8)
					: await readSlice(blob, offset, 8);
				if (chunkHeader.byteLength < 8) return false;
				const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
				const chunkFourCc = readAscii(chunkHeader, 0, 4);
				const chunkSize = chunkView.getUint32(4, true);

				if (chunkFourCc === 'VP8X' && chunkSize >= 1) {
					const flagByte = offset + 9 <= head.byteLength
						? head[offset + 8]!
						: ((await readSlice(blob, offset + 8, 1))[0] ?? 0);
					if ((flagByte & 0x02) !== 0) {
						return true;
					}
				} else if (chunkFourCc === 'ANIM' || chunkFourCc === 'ANMF') {
					return true;
				} else if (chunkFourCc === 'VP8 ' || chunkFourCc === 'VP8L') {
					return false;
				}

				const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) return false;
				offset = nextOffset;
			}
			return false;
		}

		if (!matchesPngSignature(head)) return false;

		let offset = 8;
		let chunksScanned = 0;
		while (offset + 8 <= blob.size && chunksScanned < MAX_ANIMATION_CHUNKS) {
			chunksScanned += 1;
			const chunkHeader = await readSlice(blob, offset, 8);
			if (chunkHeader.byteLength < 8) return false;
			const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
			const chunkLength = chunkView.getUint32(0, false);
			const chunkType = readAscii(chunkHeader, 4, 4);

			if (chunkType === 'acTL') return true;
			if (chunkType === 'IDAT' || chunkType === 'IEND') return false;

			const nextOffset = offset + 8 + chunkLength + 4;
			if (!Number.isFinite(nextOffset) || nextOffset <= offset) return false;
			offset = nextOffset;
		}
	} catch {
		return false;
	}

	return false;
}

export async function hasImagePrivacyMetadata(blob: Blob): Promise<boolean> {
	if (blob.size < 12) return false;

	try {
		let winBytes = await readSlice(blob, 0, SLICE_WINDOW_BYTES);
		let winStart = 0;

		const readByteAt = async (pos: number): Promise<number> => {
			if (pos < 0 || pos >= blob.size) return -1;
			if (pos < winStart || pos >= winStart + winBytes.byteLength) {
				winBytes = await readSlice(blob, pos, SLICE_WINDOW_BYTES);
				winStart = pos;
			}
			const idx = pos - winStart;
			if (idx < 0 || idx >= winBytes.byteLength) return -1;
			return winBytes[idx]!;
		};

		if (winBytes.byteLength >= 4 && winBytes[0] === 0xff && winBytes[1] === 0xd8) {
			let offset = 2;
			let markersScanned = 0;
			while (offset < blob.size && markersScanned < MAX_PRIVACY_MARKERS) {
				markersScanned += 1;
				const first = await readByteAt(offset);
				if (first !== 0xff) break;
				offset += 1;
				let marker = await readByteAt(offset);
				while (marker === 0xff) {
					offset += 1;
					marker = await readByteAt(offset);
				}
				if (marker < 0 || marker === 0x00 || marker === 0xd9 || marker === 0xda) break;
				offset += 1;
				if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
				const lenHi = await readByteAt(offset);
				const lenLo = await readByteAt(offset + 1);
				if (lenHi < 0 || lenLo < 0) break;
				const segLen = (lenHi << 8) | lenLo;
				if (segLen < 2) break;
				if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
					return true;
				}
				offset += segLen;
			}
			return false;
		}

		if (
			winBytes.byteLength >= 20
			&& readAscii(winBytes, 0, 4) === 'RIFF'
			&& readAscii(winBytes, 8, 4) === 'WEBP'
		) {
			let offset = 12;
			let chunksScanned = 0;
			while (offset + 8 <= blob.size && chunksScanned < MAX_PRIVACY_CHUNKS) {
				chunksScanned += 1;
				const chunkHeader = offset + 8 <= winBytes.byteLength
					? winBytes.subarray(offset, offset + 8)
					: await readSlice(blob, offset, 8);
				if (chunkHeader.byteLength < 8) break;
				const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
				const chunkFourCc = readAscii(chunkHeader, 0, 4);
				const chunkSize = chunkView.getUint32(4, true);
				if (chunkFourCc === 'EXIF' || chunkFourCc === 'XMP ') {
					return true;
				}
				const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
				offset = nextOffset;
			}
			return false;
		}

		if (matchesPngSignature(winBytes)) {
			let offset = 8;
			let chunksScanned = 0;
			while (offset + 8 <= blob.size && chunksScanned < MAX_PRIVACY_CHUNKS) {
				chunksScanned += 1;
				const chunkHeader = offset + 8 <= winBytes.byteLength
					? winBytes.subarray(offset, offset + 8)
					: await readSlice(blob, offset, 8);
				if (chunkHeader.byteLength < 8) break;
				const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
				const chunkLen = chunkView.getUint32(0, false);
				const chunkType = readAscii(chunkHeader, 4, 4);
				if (chunkType === 'eXIf' || chunkType === 'tEXt' || chunkType === 'zTXt' || chunkType === 'iTXt') {
					return true;
				}
				if (chunkType === 'IEND') break;
				const nextOffset = offset + 8 + chunkLen + 4;
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
				offset = nextOffset;
			}
		}
	} catch {
		return false;
	}

	return false;
}

function getTiffTypeSize(tagType: number): number {
	switch (tagType) {
		case 1:
		case 2:
		case 6:
		case 7:
			return 1;
		case 3:
		case 8:
			return 2;
		case 4:
		case 9:
		case 13:
			return 4;
		case 5:
		case 10:
			return 8;
		default:
			return 0;
	}
}

function decodeTiffString(bytes: Uint8Array, offset: number, length: number): string {
	const end = Math.min(bytes.byteLength, offset + length);
	let nulIndex = end;
	for (let i = offset; i < end; i++) {
		if (bytes[i] === 0x00) {
			nulIndex = i;
			break;
		}
	}
	const slice = bytes.subarray(offset, nulIndex);
	if (slice.byteLength === 0) return '';
	if (typeof TextDecoder !== 'undefined') {
		try {
			return new TextDecoder('utf-8', { fatal: false }).decode(slice);
		} catch {
		}
	}
	return readAscii(slice, 0, slice.byteLength);
}

function resolveTiffValueOffset(
	view: DataView,
	tagType: number,
	count: number,
	valueFieldOffset: number,
	littleEndian: boolean,
): { offset: number; totalBytes: number } | null {
	const typeSize = getTiffTypeSize(tagType);
	if (typeSize === 0 || count === 0 || count > view.byteLength) return null;
	const totalBytes = typeSize * count;
	if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) return null;
	if (totalBytes <= 4) {
		if (valueFieldOffset + totalBytes > view.byteLength) return null;
		return { offset: valueFieldOffset, totalBytes };
	}
	const ptr = view.getUint32(valueFieldOffset, littleEndian);
	if (ptr > view.byteLength || totalBytes > view.byteLength - ptr) return null;
	return { offset: ptr, totalBytes };
}

function readTiffRational(
	view: DataView,
	offset: number,
	tagType: number,
	littleEndian: boolean,
): [number, number] | null {
	if (offset + 8 > view.byteLength) return null;
	if (tagType === 5) {
		const num = view.getUint32(offset, littleEndian);
		const den = view.getUint32(offset + 4, littleEndian);
		return den === 0 ? null : [num, den];
	}
	if (tagType === 10) {
		const num = view.getInt32(offset, littleEndian);
		const den = view.getInt32(offset + 4, littleEndian);
		return den === 0 ? null : [num, den];
	}
	return null;
}

function readTiffIntegers(
	view: DataView,
	offset: number,
	tagType: number,
	count: number,
	littleEndian: boolean,
): number[] | null {
	const typeSize = getTiffTypeSize(tagType);
	if (typeSize === 0 || count === 0) return null;
	const out: number[] = [];
	for (let i = 0; i < count; i++) {
		const pos = offset + i * typeSize;
		if (pos + typeSize > view.byteLength) return null;
		switch (tagType) {
			case 1:
				out.push(view.getUint8(pos));
				break;
			case 3:
				out.push(view.getUint16(pos, littleEndian));
				break;
			case 4:
			case 13:
				out.push(view.getUint32(pos, littleEndian));
				break;
			case 6:
				out.push(view.getInt8(pos));
				break;
			case 8:
				out.push(view.getInt16(pos, littleEndian));
				break;
			case 9:
				out.push(view.getInt32(pos, littleEndian));
				break;
			default:
				return null;
		}
	}
	return out;
}

function formatExposureTime(num: number, den: number): string | null {
	const ratio = num / den;
	if (!Number.isFinite(ratio) || ratio < 0) return null;
	if (ratio > 0.25) {
		return Number.isInteger(ratio) ? String(ratio) : ratio.toFixed(1);
	}
	if (num !== 0) {
		return `1/${Math.round(den / num)}`;
	}
	return `0/${den}`;
}

function applyCommonExifTag(
	exif: ImageFrameExif,
	tagId: number,
	bytes: Uint8Array,
	view: DataView,
	tagType: number,
	count: number,
	valueFieldOffset: number,
	littleEndian: boolean,
): void {
	const resolved = resolveTiffValueOffset(view, tagType, count, valueFieldOffset, littleEndian);
	if (!resolved) return;

	if (tagId === 0x9003 && (tagType === 2 || tagType === 7)) {
		const value = decodeTiffString(bytes, resolved.offset, resolved.totalBytes);
		if (value !== '') exif.DateTimeOriginal = { description: value };
		return;
	}
	if (tagId === 0xa434 && (tagType === 2 || tagType === 7)) {
		const value = decodeTiffString(bytes, resolved.offset, resolved.totalBytes);
		if (value !== '') exif.LensModel = { description: value };
		return;
	}
	if (tagId === 0x920a && (tagType === 5 || tagType === 10)) {
		const rational = readTiffRational(view, resolved.offset, tagType, littleEndian);
		if (!rational) return;
		const value = rational[0] / rational[1];
		if (Number.isFinite(value)) exif.FocalLength = { description: `${value} mm` };
		return;
	}
	if (tagId === 0xa405) {
		if (tagType === 5 || tagType === 10) {
			const rational = readTiffRational(view, resolved.offset, tagType, littleEndian);
			if (!rational) return;
			const value = rational[0] / rational[1];
			if (Number.isFinite(value) && value > 0) exif.FocalLengthIn35mmFilm = { description: `${value} mm` };
			return;
		}
		const ints = readTiffIntegers(view, resolved.offset, tagType, count, littleEndian);
		if (ints && ints.length > 0 && ints[0]! > 0) {
			exif.FocalLengthIn35mmFilm = { description: `${ints[0]} mm` };
		}
		return;
	}
	if (tagId === 0x829a && (tagType === 5 || tagType === 10)) {
		const rational = readTiffRational(view, resolved.offset, tagType, littleEndian);
		if (!rational) return;
		const formatted = formatExposureTime(rational[0], rational[1]);
		if (formatted !== null) exif.ExposureTime = { description: formatted };
		return;
	}
	if (tagId === 0x829d && (tagType === 5 || tagType === 10)) {
		const rational = readTiffRational(view, resolved.offset, tagType, littleEndian);
		if (!rational) return;
		const value = rational[0] / rational[1];
		if (Number.isFinite(value)) exif.FNumber = { description: `f/${Number(value).toFixed(1)}` };
		return;
	}
	if (tagId === 0x8827) {
		if (tagType === 2 || tagType === 7) {
			const value = decodeTiffString(bytes, resolved.offset, resolved.totalBytes);
			if (value !== '') exif.ISOSpeedRatings = { description: value };
			return;
		}
		const ints = readTiffIntegers(view, resolved.offset, tagType, count, littleEndian);
		if (ints && ints.length > 0) {
			exif.ISOSpeedRatings = { description: ints.join(', ') };
		}
	}
}

function readGpsCoordinate(
	view: DataView,
	tagType: number,
	count: number,
	valueFieldOffset: number,
	littleEndian: boolean,
): string | null {
	if (tagType !== 5 && tagType !== 10) return null;
	const resolved = resolveTiffValueOffset(view, tagType, count, valueFieldOffset, littleEndian);
	if (!resolved) return null;
	if (count >= 3) {
		const deg = readTiffRational(view, resolved.offset, tagType, littleEndian);
		const min = readTiffRational(view, resolved.offset + 8, tagType, littleEndian);
		const sec = readTiffRational(view, resolved.offset + 16, tagType, littleEndian);
		if (!deg || !min || !sec) return null;
		const coord = (deg[0] / deg[1]) + (min[0] / min[1]) / 60 + (sec[0] / sec[1]) / 3600;
		return Number.isFinite(coord) ? String(coord) : null;
	}
	if (count === 1) {
		const single = readTiffRational(view, resolved.offset, tagType, littleEndian);
		if (!single) return null;
		const coord = single[0] / single[1];
		return Number.isFinite(coord) ? String(coord) : null;
	}
	return null;
}

function readIfdPointer(
	view: DataView,
	tagType: number,
	count: number,
	valueFieldOffset: number,
	littleEndian: boolean,
): number | null {
	const resolved = resolveTiffValueOffset(view, tagType, count, valueFieldOffset, littleEndian);
	if (!resolved) return null;
	if (resolved.totalBytes === 4) {
		return view.getUint32(resolved.offset, littleEndian);
	}
	if (resolved.totalBytes === 2) {
		return view.getUint16(resolved.offset, littleEndian);
	}
	return null;
}

function forEachIfdEntry(
	view: DataView,
	ifdOffset: number,
	littleEndian: boolean,
	visitor: (tagId: number, tagType: number, count: number, valueFieldOffset: number) => void,
): void {
	if (ifdOffset < 8 || ifdOffset + 2 > view.byteLength) return;
	const entryCount = Math.min(view.getUint16(ifdOffset, littleEndian), MAX_IFD_ENTRIES);
	const start = ifdOffset + 2;
	for (let i = 0; i < entryCount; i++) {
		const entryOffset = start + i * 12;
		if (entryOffset + 12 > view.byteLength) break;
		const tagId = view.getUint16(entryOffset, littleEndian);
		const tagType = view.getUint16(entryOffset + 2, littleEndian);
		const count = view.getUint32(entryOffset + 4, littleEndian);
		visitor(tagId, tagType, count, entryOffset + 8);
	}
}

function parseTiffFrameExif(tiffBytes: Uint8Array): ImageFrameExif | null {
	if (tiffBytes.byteLength < 8) return null;
	let littleEndian: boolean;
	if (tiffBytes[0] === 0x49 && tiffBytes[1] === 0x49) {
		littleEndian = true;
	} else if (tiffBytes[0] === 0x4d && tiffBytes[1] === 0x4d) {
		littleEndian = false;
	} else {
		return null;
	}

	const view = new DataView(tiffBytes.buffer, tiffBytes.byteOffset, tiffBytes.byteLength);
	if (view.getUint16(2, littleEndian) !== 0x002a) return null;
	const ifd0Offset = view.getUint32(4, littleEndian);
	if (ifd0Offset < 8 || ifd0Offset + 2 > view.byteLength) return null;

	const exif: ImageFrameExif = {};
	let exifIfdOffset: number | null = null;
	let gpsIfdOffset: number | null = null;

	forEachIfdEntry(view, ifd0Offset, littleEndian, (tagId, tagType, count, valueFieldOffset) => {
		if (tagId === 0x0110 && (tagType === 2 || tagType === 7)) {
			const resolved = resolveTiffValueOffset(view, tagType, count, valueFieldOffset, littleEndian);
			if (resolved) {
				const model = decodeTiffString(tiffBytes, resolved.offset, resolved.totalBytes);
				if (model !== '') exif.Model = { description: model };
			}
			return;
		}
		if (tagId === 0x8769) {
			exifIfdOffset = readIfdPointer(view, tagType, count, valueFieldOffset, littleEndian);
			return;
		}
		if (tagId === 0x8825) {
			gpsIfdOffset = readIfdPointer(view, tagType, count, valueFieldOffset, littleEndian);
			return;
		}
		applyCommonExifTag(exif, tagId, tiffBytes, view, tagType, count, valueFieldOffset, littleEndian);
	});

	if (exifIfdOffset !== null && exifIfdOffset >= 8 && exifIfdOffset + 2 <= view.byteLength) {
		forEachIfdEntry(view, exifIfdOffset, littleEndian, (tagId, tagType, count, valueFieldOffset) => {
			applyCommonExifTag(exif, tagId, tiffBytes, view, tagType, count, valueFieldOffset, littleEndian);
		});
	}

	if (gpsIfdOffset !== null && gpsIfdOffset >= 8 && gpsIfdOffset + 2 <= view.byteLength) {
		forEachIfdEntry(view, gpsIfdOffset, littleEndian, (tagId, tagType, count, valueFieldOffset) => {
			if (tagId === 0x0002) {
				const coord = readGpsCoordinate(view, tagType, count, valueFieldOffset, littleEndian);
				if (coord !== null) exif.GPSLatitude = { description: coord };
			} else if (tagId === 0x0004) {
				const coord = readGpsCoordinate(view, tagType, count, valueFieldOffset, littleEndian);
				if (coord !== null) exif.GPSLongitude = { description: coord };
			}
		});
	}

	return exif;
}

function stripOptionalExifPrefix(bytes: Uint8Array, requireNonTiffStart: boolean): Uint8Array {
	if (bytes.byteLength < 14) return bytes;
	if (requireNonTiffStart) {
		const isLittle = bytes[0] === 0x49 && bytes[1] === 0x49;
		const isBig = bytes[0] === 0x4d && bytes[1] === 0x4d;
		if (isLittle || isBig) return bytes;
	}
	if (readAscii(bytes, 0, 4) === 'Exif' && bytes[4] === 0x00) {
		return bytes.subarray(6);
	}
	return bytes;
}

export async function readImageFrameExif(blob: Blob): Promise<ImageFrameExif | null> {
	if (blob.size < 12) return null;

	try {
		let winBytes = await readSlice(blob, 0, SLICE_WINDOW_BYTES);
		let winStart = 0;

		const readByteAt = async (pos: number): Promise<number> => {
			if (pos < 0 || pos >= blob.size) return -1;
			if (pos < winStart || pos >= winStart + winBytes.byteLength) {
				winBytes = await readSlice(blob, pos, SLICE_WINDOW_BYTES);
				winStart = pos;
			}
			const idx = pos - winStart;
			if (idx < 0 || idx >= winBytes.byteLength) return -1;
			return winBytes[idx]!;
		};

		if (winBytes.byteLength >= 4 && winBytes[0] === 0xff && winBytes[1] === 0xd8) {
			let offset = 2;
			let markersScanned = 0;
			while (offset < blob.size && markersScanned < MAX_PRIVACY_MARKERS) {
				markersScanned += 1;
				const first = await readByteAt(offset);
				if (first !== 0xff) break;
				offset += 1;
				let marker = await readByteAt(offset);
				while (marker === 0xff) {
					offset += 1;
					marker = await readByteAt(offset);
				}
				if (marker < 0 || marker === 0x00 || marker === 0xd9 || marker === 0xda) break;
				offset += 1;
				if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
				const lenHi = await readByteAt(offset);
				const lenLo = await readByteAt(offset + 1);
				if (lenHi < 0 || lenLo < 0) break;
				const segLen = (lenHi << 8) | lenLo;
				if (segLen < 2) break;
				if (marker === 0xe1 && segLen >= 16) {
					const header = await readSlice(blob, offset + 2, 6);
					if (header.byteLength >= 6 && readAscii(header, 0, 4) === 'Exif' && header[4] === 0x00) {
						const tiffLen = Math.min(segLen - 8, MAX_EXIF_SEGMENT_BYTES);
						const tiffBytes = await readSlice(blob, offset + 8, tiffLen);
						const parsed = parseTiffFrameExif(tiffBytes);
						if (parsed !== null) return parsed;
					}
				}
				offset += segLen;
			}
			return null;
		}

		const head = winBytes;
		if (
			head.byteLength >= 20
			&& readAscii(head, 0, 4) === 'RIFF'
			&& readAscii(head, 8, 4) === 'WEBP'
		) {
			let offset = 12;
			let chunksScanned = 0;
			while (offset + 8 <= blob.size && chunksScanned < MAX_PRIVACY_CHUNKS) {
				chunksScanned += 1;
				const chunkHeader = offset + 8 <= head.byteLength
					? head.subarray(offset, offset + 8)
					: await readSlice(blob, offset, 8);
				if (chunkHeader.byteLength < 8) break;
				const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
				const chunkFourCc = readAscii(chunkHeader, 0, 4);
				const chunkSize = chunkView.getUint32(4, true);
				if (chunkFourCc === 'EXIF' && chunkSize >= 8) {
					const rawExif = await readSlice(blob, offset + 8, Math.min(chunkSize, MAX_EXIF_SEGMENT_BYTES));
					const parsed = parseTiffFrameExif(stripOptionalExifPrefix(rawExif, false));
					if (parsed !== null) return parsed;
				}
				const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
				offset = nextOffset;
			}
			return null;
		}

		if (matchesPngSignature(head)) {
			let offset = 8;
			let chunksScanned = 0;
			while (offset + 8 <= blob.size && chunksScanned < MAX_PRIVACY_CHUNKS) {
				chunksScanned += 1;
				const chunkHeader = offset + 8 <= head.byteLength
					? head.subarray(offset, offset + 8)
					: await readSlice(blob, offset, 8);
				if (chunkHeader.byteLength < 8) break;
				const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
				const chunkLen = chunkView.getUint32(0, false);
				const chunkType = readAscii(chunkHeader, 4, 4);
				if (chunkType === 'eXIf' && chunkLen >= 8) {
					const rawExif = await readSlice(blob, offset + 8, Math.min(chunkLen, MAX_EXIF_SEGMENT_BYTES));
					const parsed = parseTiffFrameExif(stripOptionalExifPrefix(rawExif, true));
					if (parsed !== null) return parsed;
				}
				if (chunkType === 'IEND') break;
				const nextOffset = offset + 8 + chunkLen + 4;
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
				offset = nextOffset;
			}
		}
	} catch {
		return null;
	}

	return null;
}

export function interpolateImageFrameText(
	text: string,
	opts: {
		caption?: string | null;
		filename?: string | null;
		exif?: Record<string, { description?: string | number } | undefined> | null;
	} = {},
): string {
	const exif = opts.exif ?? null;
	const toDescription = (tag: { description?: string | number } | undefined): string | undefined => (
		tag?.description === undefined ? undefined : String(tag.description)
	);
	let metaDate = exif == null ? '2012:03:04 05:06:07' : (toDescription(exif.DateTimeOriginal) ?? '????:??:?? ??:??:??');
	if (metaDate.includes('T') || metaDate.includes('Z')) {
		const parsed = new Date(metaDate);
		if (!Number.isNaN(parsed.getTime())) {
			const yyyy = parsed.getFullYear().toString().padStart(4, '0');
			const mm = (parsed.getMonth() + 1).toString().padStart(2, '0');
			const dd = parsed.getDate().toString().padStart(2, '0');
			const hh = parsed.getHours().toString().padStart(2, '0');
			const min = parsed.getMinutes().toString().padStart(2, '0');
			const ss = parsed.getSeconds().toString().padStart(2, '0');
			metaDate = `${yyyy}:${mm}:${dd} ${hh}:${min}:${ss}`;
		}
	}
	const [dateRaw = '????:??:??', timeRaw = '??:??:??'] = metaDate.split(' ');
	const datePart = dateRaw.replaceAll(':', '/');
	const [yyyy = '????', mm = '??', dd = '??'] = datePart.split('/');
	const [hh = '??', min = '??', ss = '??'] = timeRaw.split(':');
	const model = exif == null ? 'Example camera' : toDescription(exif.Model);
	const lens = exif == null ? 'Example lens 123mm f/1.23' : toDescription(exif.LensModel);
	const mmVal = (exif == null ? '123mm' : toDescription(exif.FocalLength))?.replace(/\s*mm/i, '');
	const mm35Val = (exif == null ? '123mm' : toDescription(exif.FocalLengthIn35mmFilm))?.replace(/\s*mm/i, '');
	const fVal = (exif == null ? '1.23' : toDescription(exif.FNumber))?.replace('f/', '');
	const sVal = exif == null ? '1/234' : toDescription(exif.ExposureTime);
	const isoVal = exif == null ? '123' : toDescription(exif.ISOSpeedRatings);
	const latVal = exif == null ? '123.000000000000123' : toDescription(exif.GPSLatitude);
	const longVal = exif == null ? '456.000000000000123' : toDescription(exif.GPSLongitude);

	return text.replaceAll(/\{(\w+)\}/g, (_: string, key: string) => {
		switch (key) {
			case 'caption': return opts.caption ?? '?';
			case 'filename': return opts.filename ?? '?';
			case 'filename_without_ext': return opts.filename?.replace(/\.[^/.]+$/, '') ?? '?';
			case 'year': return yyyy;
			case 'month': return mm.replace(/^0/, '');
			case 'day': return dd.replace(/^0/, '');
			case 'hour': return hh.replace(/^0/, '');
			case 'minute': return min.replace(/^0/, '');
			case 'second': return ss.replace(/^0/, '');
			case '0month': return mm;
			case '0day': return dd;
			case '0hour': return hh;
			case '0minute': return min;
			case '0second': return ss;
			case 'camera_model': return model ?? '?';
			case 'camera_lens_model': return lens ?? '?';
			case 'camera_mm': return mmVal ?? '?';
			case 'camera_mm_35': return mm35Val ?? '?';
			case 'camera_f': return fVal ?? '?';
			case 'camera_s': return sVal ?? '?';
			case 'camera_iso': return isoVal ?? '?';
			case 'gps_lat': return latVal ?? '?';
			case 'gps_long': return longVal ?? '?';
			default: return '?';
		}
	});
}

function canvasToBlob(
	canvas: HTMLCanvasElement,
	mimeType: string,
	quality?: number,
): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob == null) {
				reject(new Error('Failed to convert canvas to blob'));
			} else {
				resolve(blob);
			}
		}, mimeType, quality);
	});
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
	canvas.width = 0;
	canvas.height = 0;
}

export async function resizeAndCompressImageSource(
	source: CanvasImageSource & { width: number; height: number },
	options: ImageCompressOptions & { onSourceConsumed?: () => void },
): Promise<Blob> {
	let sourceConsumed = false;
	const consumeSourceOnce = (): void => {
		if (!sourceConsumed) {
			sourceConsumed = true;
			options.onSourceConsumed?.();
		}
	};
	const canvasesToRelease: HTMLCanvasElement[] = [];

	try {
		options.signal?.throwIfAborted();
		const srcW = Math.max(1, source.width);
		const srcH = Math.max(1, source.height);

		const iosWebKit = isIOSWebKit();
		let scale = Math.min(1, options.maxWidth / srcW, options.maxHeight / srcH);
		if (iosWebKit && (srcW * scale) * (srcH * scale) > MAX_IOS_CANVAS_PIXELS) {
			scale = Math.min(scale, Math.sqrt(MAX_IOS_CANVAS_PIXELS / (srcW * srcH)));
		}

		const targetW = Math.max(1, Math.floor(srcW * scale));
		const targetH = Math.max(1, Math.floor(srcH * scale));

		let curSource: CanvasImageSource = source;
		let curW = srcW;
		let curH = srcH;

		if (iosWebKit && curW * curH > MAX_IOS_CANVAS_PIXELS) {
			const capScale = Math.sqrt(MAX_IOS_CANVAS_PIXELS / (curW * curH));
			const cappedCanvas = window.document.createElement('canvas');
			canvasesToRelease.push(cappedCanvas);
			cappedCanvas.width = Math.max(targetW, Math.floor(curW * capScale));
			cappedCanvas.height = Math.max(targetH, Math.floor(curH * capScale));
			const cappedCtx = cappedCanvas.getContext('2d');
			if (!cappedCtx) throw new Error('Canvas 2D context is unavailable');
			cappedCtx.imageSmoothingEnabled = true;
			cappedCtx.imageSmoothingQuality = 'high';
			cappedCtx.drawImage(curSource, 0, 0, cappedCanvas.width, cappedCanvas.height);
			consumeSourceOnce();
			curSource = cappedCanvas;
			curW = cappedCanvas.width;
			curH = cappedCanvas.height;
		}

		while (curW * 0.5 >= targetW && curH * 0.5 >= targetH) {
			options.signal?.throwIfAborted();
			const stepW = Math.max(targetW, Math.floor(curW * 0.5));
			const stepH = Math.max(targetH, Math.floor(curH * 0.5));
			const stepCanvas = window.document.createElement('canvas');
			canvasesToRelease.push(stepCanvas);
			stepCanvas.width = stepW;
			stepCanvas.height = stepH;
			const stepCtx = stepCanvas.getContext('2d');
			if (!stepCtx) throw new Error('Canvas 2D context is unavailable');
			stepCtx.imageSmoothingEnabled = true;
			stepCtx.imageSmoothingQuality = 'high';
			stepCtx.drawImage(curSource, 0, 0, stepW, stepH);
			if (curSource === source) {
				consumeSourceOnce();
			} else if (canvasesToRelease.length > 1) {
				releaseCanvas(canvasesToRelease[canvasesToRelease.length - 2]!);
			}
			curSource = stepCanvas;
			curW = stepW;
			curH = stepH;
		}

		options.signal?.throwIfAborted();
		let encodeCanvas: HTMLCanvasElement;
		if (curSource !== source && curW === targetW && curH === targetH) {
			encodeCanvas = curSource as HTMLCanvasElement;
		} else {
			const destCanvas = window.document.createElement('canvas');
			canvasesToRelease.push(destCanvas);
			destCanvas.width = targetW;
			destCanvas.height = targetH;
			const destCtx = destCanvas.getContext('2d');
			if (!destCtx) throw new Error('Canvas 2D context is unavailable');
			destCtx.imageSmoothingEnabled = true;
			destCtx.imageSmoothingQuality = 'high';
			destCtx.drawImage(curSource, 0, 0, targetW, targetH);
			if (curSource === source) {
				consumeSourceOnce();
			} else {
				releaseCanvas(curSource as HTMLCanvasElement);
			}
			encodeCanvas = destCanvas;
		}

		let blob = await canvasToBlob(encodeCanvas, options.mimeType, options.quality);
		options.signal?.throwIfAborted();
		if (options.mimeType === 'image/webp' && blob.type !== 'image/webp') {
			webpEncodeSupportedCache = false;
			blob = await canvasToBlob(encodeCanvas, 'image/jpeg', options.jpegFallbackQuality ?? 0.8);
			options.signal?.throwIfAborted();
		}
		return blob;
	} finally {
		consumeSourceOnce();
		for (const canvas of canvasesToRelease) {
			releaseCanvas(canvas);
		}
	}
}

export async function resizeAndCompressImageBlob(
	sourceBlob: Blob,
	options: ImageCompressOptions,
): Promise<Blob> {
	options.signal?.throwIfAborted();
	const bitmap = await globalThis.createImageBitmap(sourceBlob);
	return await resizeAndCompressImageSource(bitmap, {
		...options,
		onSourceConsumed: () => bitmap.close(),
	});
}
