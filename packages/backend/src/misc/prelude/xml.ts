/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const MAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&apos;' };
const CDATA_END = ']]>';

export function escapeValue(x: string): string {
	let out = '';
	for (let i = 0; i < x.length;) {
		if (x.startsWith(CDATA_END, i)) {
			i += CDATA_END.length;
		} else {
			const c = x[i++];
			out += MAP[c] || c;
		}
	}
	return out;
}

export const escapeAttribute = (x: string): string => Object.entries(MAP).reduce((a, [k, v]) => a.replace(k, v), x);
