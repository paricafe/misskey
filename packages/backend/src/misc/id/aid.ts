/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { parseBigInt36 } from '@/misc/bigint.js';

export const aidRegExp = /^[0-9a-z]{10}$/;
const TIME2000 = 946684800000;
let counter = crypto.randomBytes(2).readUInt16LE(0);

export function genAid(t: number): string {
	if (isNaN(t)) throw new Error('Failed to create AID: Invalid Date');
	counter++;
	return Math.max(0, t - TIME2000).toString(36).padStart(8, '0') + counter.toString(36).padStart(2, '0').slice(-2);
}

export const parseAid = (id: string): { date: Date } => ({ date: new Date(parseInt(id.slice(0, 8), 36) + TIME2000) });
export const parseAidFull = (id: string): { date: number; additional: bigint } => ({
	date: parseInt(id.slice(0, 8), 36) + TIME2000,
	additional: parseBigInt36(id.slice(8, 10)),
});
export const isSafeAidT = (t: number): boolean => t > TIME2000;
