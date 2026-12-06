/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const CHARS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ulidRegExp = /^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;

const decodeCrockford = (str: string) => [...str].reduce((acc, ch) => acc * 32n + BigInt(CHARS.indexOf(ch)), 0n);

export const parseUlid = (id: string): { date: Date } => ({ date: new Date(Number(decodeCrockford(id.slice(0, 10)))) });
export const parseUlidFull = (id: string): { date: number; additional: bigint } => ({
	date: Number(decodeCrockford(id.slice(0, 10))),
	additional: decodeCrockford(id.slice(10, 26)),
});
