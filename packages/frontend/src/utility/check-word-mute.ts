/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import * as Misskey from 'misskey-js';
import {
	matchNoteWordMute,
	matchWordMute,
	testNoteWordMute,
	testWordMute,
} from '@@/js/word-mute.js';

export type WordMuteResult = Array<string | string[]> | false;

export { testWordMute, testNoteWordMute };

export function checkWordMute(
	note: Pick<Misskey.entities.Note, 'userId' | 'text' | 'cw'>,
	me: Misskey.entities.UserLite | null | undefined,
	mutedWords: Array<string | string[]>,
): WordMuteResult {
	return matchWordMute(note, me, mutedWords);
}

export function checkNoteWordMute(
	noteToCheck: Misskey.entities.Note,
	user: Misskey.entities.UserLite | null | undefined,
	mutedWords: Array<string | string[]> | null,
): WordMuteResult {
	return matchNoteWordMute(noteToCheck, user, mutedWords);
}
