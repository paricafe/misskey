/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

function parseBigIntChunked(str: string, base: number, chunkSize: number, power: bigint): bigint {
	const chunks: string[] = [];
	for (let s = str; s.length > 0; s = s.slice(0, -chunkSize)) chunks.unshift(s.slice(-chunkSize));
	let result = 0n;
	for (const chunk of chunks) {
		const n = parseInt(chunk, base);
		if (Number.isNaN(n)) throw new Error('Invalid base36 string');
		result = result * power + BigInt(n);
	}
	return result;
}

export const parseBigInt36 = (str: string): bigint => parseBigIntChunked(str, 36, 10, 36n ** 10n);
export const parseBigInt16 = (str: string): bigint => parseBigIntChunked(str, 16, 13, 16n ** 13n);
export const parseBigInt32 = (str: string): bigint => parseBigIntChunked(str, 32, 10, 32n ** 10n);
