/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomInt } from 'node:crypto';
import { parseBigInt36 } from '@/misc/bigint.js';

export const aidxRegExp = /^[0-9a-z]{16}$/;
const TIME2000 = 946684800000;
const NODE_LENGTH = 4;
const nodeId = randomInt(36 ** NODE_LENGTH).toString(36).padStart(NODE_LENGTH, '0');
let counter = 0;

export function genAidx(t: number): string {
	if (isNaN(t)) throw new Error('Failed to create AIDX: Invalid Date');
	counter++;
	return Math.max(0, t - TIME2000).toString(36).padStart(8, '0').slice(-8)
		+ nodeId + counter.toString(36).padStart(4, '0').slice(-4);
}

export const parseAidx = (id: string): { date: Date } => ({ date: new Date(parseInt(id.slice(0, 8), 36) + TIME2000) });
export const parseAidxFull = (id: string): { date: number; additional: bigint } => ({
	date: parseInt(id.slice(0, 8), 36) + TIME2000,
	additional: parseBigInt36(id.slice(8, 16)),
});
export const isSafeAidxT = (t: number): boolean => t > TIME2000;
