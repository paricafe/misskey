/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { parseBigInt16 } from '@/misc/bigint.js';

const CHARS = '0123456789abcdef';
const MEID_OFFSET = 0x800000000000;
export const meidRegExp = /^[0-9a-f]{24}$/;

const randHex = (len: number) => Array.from({ length: len }, () => CHARS[Math.floor(Math.random() * 16)]).join('');

export const genMeid = (t: number): string =>
	(t <= 0 ? '0' : (t + MEID_OFFSET).toString(16).padStart(12, '0')) + randHex(12);
export const parseMeid = (id: string): { date: Date } => ({ date: new Date(parseInt(id.slice(0, 12), 16) - MEID_OFFSET) });
export const parseMeidFull = (id: string): { date: number; additional: bigint } => ({
	date: parseInt(id.slice(0, 12), 16) - MEID_OFFSET,
	additional: parseBigInt16(id.slice(12, 24)),
});
export const isSafeMeidT = (t: number): boolean => t > 0;
