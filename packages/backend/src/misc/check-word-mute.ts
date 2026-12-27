/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { AhoCorasick } from 'slacc';
import { testRe2 } from '@/misc/re2-cache.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';

type NoteLike = { userId: MiNote['userId']; text: MiNote['text']; cw?: MiNote['cw'] };
const acCache = new Map<string, AhoCorasick>();

export async function checkWordMute(note: NoteLike, me: { id: MiUser['id'] } | null | undefined, mutedWords: Array<string | string[]>): Promise<boolean> {
	if ((me && note.userId === me.id) || mutedWords.length === 0) return false;
	const effectiveMutedWords = mutedWords
		.map(filter => Array.isArray(filter) ? filter.filter(keyword => keyword !== '') : filter)
		.filter(filter => !Array.isArray(filter) || filter.length > 0);
	if (effectiveMutedWords.length === 0) return false;

	const text = ((note.cw ?? '') + '\n' + (note.text ?? '')).trim();
	if (text === '') return false;

	const acable = effectiveMutedWords.filter((f): f is string[] => Array.isArray(f) && f.length === 1).map(f => f[0]).sort();
	const unacable = effectiveMutedWords.filter(f => !Array.isArray(f) || f.length !== 1);
	const key = JSON.stringify(acable);
	const ac = acCache.get(key) ?? AhoCorasick.withPatterns(acable);
	acCache.delete(key);
	for (const k of acCache.keys()) {
		if (acCache.size > 1000) acCache.delete(k);
	}
	acCache.set(key, ac);
	if (ac.isMatch(text)) return true;

	return unacable.some(filter => {
		if (Array.isArray(filter)) return filter.every(kw => text.includes(kw));
		const m = filter.match(/^\/(.+)\/(.*)$/);
		if (!m) return false;
		try {
			return testRe2(m[1], m[2], text);
		} catch {
			return false;
		}
	});
}
