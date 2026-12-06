/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { parseBigInt16 } from '@/misc/bigint.js';

const CHARS = '0123456789abcdef';
export const meidgRegExp = /^g[0-9a-f]{23}$/;

const randHex = (len: number) => Array.from({ length: len }, () => CHARS[Math.floor(Math.random() * 16)]).join('');

export const genMeidg = (t: number): string =>
	'g' + (t <= 0 ? '0' : t.toString(16).padStart(11, '0')) + randHex(12);
export const parseMeidg = (id: string): { date: Date } => ({ date: new Date(parseInt(id.slice(1, 12), 16)) });
export const parseMeidgFull = (id: string): { date: number; additional: bigint } => ({
	date: parseInt(id.slice(1, 12), 16),
	additional: parseBigInt16(id.slice(12, 24)),
});
export const isSafeMeidgT = (t: number): boolean => t > 0;
