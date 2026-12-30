/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type * as Misskey from 'misskey-js';
import {
	matchNoteWordMute,
	matchWordMute,
	testNoteWordMute,
	testWordMute,
} from '@@/js/word-mute.js';
import { checkNoteWordMute, checkWordMute } from '@/utility/check-word-mute.js';

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'n1',
		createdAt: '2026-12-30T00:00:00.000Z',
		userId: 'other',
		user: {
			id: 'other',
			username: 'alice',
			host: null,
			name: 'Alice',
			avatarUrl: '',
			avatarBlurhash: null,
			isBot: false,
			isCat: false,
			emojis: {},
			onlineStatus: 'online',
		},
		text: null,
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactionCount: 0,
		reactions: {},
		reactionEmojis: {},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
		...overrides,
	} as Misskey.entities.Note;
}

const me = { id: 'me', username: 'me' } as Misskey.entities.UserLite;

describe('word-mute shared matcher', () => {
	test('escapes regex metacharacters and preserves case sensitivity', () => {
		const rules: Array<string | string[]> = [['c++'], ['[a|b]'], ['$100'], ['\\d+'], ['Spoiler']];

		expect(testWordMute(makeNote({ text: 'learning c++ today' }), me, rules)).toBe(true);
		expect(testWordMute(makeNote({ text: 'c++++' }), me, [['c++']])).toBe(true);
		expect(testWordMute(makeNote({ text: 'ccc' }), me, [['c++']])).toBe(false);
		expect(testWordMute(makeNote({ text: 'literal [a|b] token' }), me, rules)).toBe(true);
		expect(testWordMute(makeNote({ text: 'a' }), me, [['[a|b]']])).toBe(false);
		expect(testWordMute(makeNote({ text: 'price is $100' }), me, rules)).toBe(true);
		expect(testWordMute(makeNote({ text: 'regex \\d+ text' }), me, rules)).toBe(true);
		expect(testWordMute(makeNote({ text: '12345' }), me, [['\\d+']])).toBe(false);
		expect(testWordMute(makeNote({ text: 'spoiler lowercase' }), me, rules)).toBe(false);
		expect(matchWordMute(makeNote({ text: 'price $100 and Spoiler' }), me, rules)).toEqual([rules[2], rules[4]]);
	});

	test('handles multi-keyword AND rules, empty strings, stateful g/y flags, and invalid regexes', () => {
		const rEmpty = [''];
		const rSingleWithEmpty = ['foo', ''];
		const rMulti = ['alpha', 'beta', ''];
		const rGlobal = '/gamma/gi';
		const rSticky = '/delta/y';
		const rInvalid = '[unclosed';
		const rDupFlag = '/foo/gg';
		const rules: Array<string | string[]> = [rEmpty, rSingleWithEmpty, rMulti, rGlobal, rSticky, rInvalid, rDupFlag];

		expect(matchWordMute(makeNote({ text: 'foo only' }), me, rules)).toEqual([rSingleWithEmpty]);
		expect(matchWordMute(makeNote({ text: 'alpha only' }), me, rules)).toBe(false);
		expect(matchWordMute(makeNote({ text: 'beta and alpha' }), me, rules)).toEqual([rMulti]);

		for (let i = 0; i < 4; i++) {
			expect(testWordMute(makeNote({ text: 'GAMMA test' }), me, rules)).toBe(true);
			expect(matchWordMute(makeNote({ text: 'GAMMA test' }), me, rules)).toEqual([rGlobal]);
			expect(testWordMute(makeNote({ text: 'delta start' }), me, rules)).toBe(true);
			expect(matchWordMute(makeNote({ text: 'delta start' }), me, rules)).toEqual([rSticky]);
		}
		expect(testWordMute(makeNote({ text: 'foo' }), me, [rDupFlag])).toBe(false);
		expect(testWordMute(makeNote({ text: '[unclosed' }), me, [rInvalid])).toBe(false);
	});

	test('matches across cw-only, text-only, and combined cw+text without false positives on blank notes', () => {
		const rules: Array<string | string[]> = [['header', 'body'], ['cwonly']];

		expect(testWordMute(makeNote({ cw: null, text: null }), me, rules)).toBe(false);
		expect(testWordMute(makeNote({ cw: '   ', text: '\n  ' }), me, rules)).toBe(false);
		expect(testWordMute(makeNote({ cw: 'cwonly', text: null }), me, rules)).toBe(true);
		expect(testWordMute(makeNote({ cw: null, text: 'cwonly' }), me, rules)).toBe(true);
		expect(matchWordMute(makeNote({ cw: 'header note', text: 'body text' }), me, rules)).toEqual([rules[0]]);
		expect(testWordMute(makeNote({ cw: 'header', text: 'other' }), me, rules)).toBe(false);
	});

	test('preserves self-note exemption, reply/renote matching, rule order, and Classic null-user contract', () => {
		const r1 = ['first'];
		const r2 = ['second'];
		const r3 = '/third/i';
		const rules: Array<string | string[]> = [r1, r2, r3];

		const selfNote = makeNote({ userId: 'me', text: 'first second third' });
		expect(checkWordMute(selfNote, me, rules)).toBe(false);
		expect(testWordMute(selfNote, me, rules)).toBe(false);

		const selfWithMutedReply = makeNote({
			userId: 'me',
			text: 'clean',
			reply: makeNote({ userId: 'other', text: 'second and THIRD' }),
		});
		expect(testNoteWordMute(selfWithMutedReply, me, rules)).toBe(true);
		expect(checkNoteWordMute(selfWithMutedReply, me, rules)).toEqual([r2, r3]);

		const withMutedRenote = makeNote({
			userId: 'other',
			text: 'clean',
			renote: makeNote({ userId: 'other2', text: 'first hit' }),
		});
		expect(testNoteWordMute(withMutedRenote, me, rules)).toBe(true);
		expect(matchNoteWordMute(withMutedRenote, me, rules)).toEqual([r1]);

		const matched = checkWordMute(makeNote({ text: 'THIRD first second' }), me, rules);
		expect(matched).toEqual([r1, r2, r3]);
		expect(Array.isArray(matched) && matched[0] === r1 && matched[1] === r2 && matched[2] === r3).toBe(true);

		expect(checkNoteWordMute(makeNote({ text: 'first' }), null, rules)).toEqual([r1]);
		expect(testNoteWordMute(makeNote({ text: 'first' }), null, rules)).toBe(true);
	});
});
