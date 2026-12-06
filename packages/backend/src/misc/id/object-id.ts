/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { parseBigInt16 } from '@/misc/bigint.js';

const CHARS = '0123456789abcdef';
export const objectIdRegExp = /^[0-9a-f]{24}$/;

const randHex = (len: number) => Array.from({ length: len }, () => CHARS[Math.floor(Math.random() * 16)]).join('');

export const genObjectId = (t: number): string =>
	(t <= 0 ? '0' : Math.floor(t / 1000).toString(16).padStart(8, '0')) + randHex(16);
export const parseObjectId = (id: string): { date: Date } => ({ date: new Date(parseInt(id.slice(0, 8), 16) * 1000) });
export const parseObjectIdFull = (id: string): { date: number; additional: bigint } => ({
	date: parseInt(id.slice(0, 8), 16) * 1000,
	additional: parseBigInt16(id.slice(8, 24)),
});
export const isSafeObjectIdT = (t: number): boolean => t > 0;
