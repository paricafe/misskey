/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const SPECULATIVE_OLDER_NOTE_ENDPOINTS: ReadonlySet<string> = new Set([
	'notes/timeline',
	'notes/local-timeline',
	'notes/hybrid-timeline',
	'notes/global-timeline',
	'notes/user-list-timeline',
	'users/notes',
]);

export function isSpeculativeOlderNoteEndpoint(endpoint: string): boolean {
	return SPECULATIVE_OLDER_NOTE_ENDPOINTS.has(endpoint);
}

function pushTextIfValid(
	value: unknown,
	maxTextLen: number,
	seen: Set<string>,
	out: string[],
): void {
	if (typeof value !== 'string' || value.length === 0 || value.length > maxTextLen) return;
	if (seen.has(value)) return;
	seen.add(value);
	out.push(value);
}

export function extractSpeculativeNoteMfmTexts(
	items: readonly unknown[],
	maxNotes = 20,
	maxTextLen = 8192,
): string[] {
	const limit = Math.min(items.length, Math.max(0, maxNotes));
	const seen = new Set<string>();
	const out: string[] = [];
	for (let i = 0; i < limit; i++) {
		const raw = items[i];
		if (!raw || typeof raw !== 'object') continue;
		const note = raw as {
			cw?: unknown;
			text?: unknown;
			renote?: { cw?: unknown; text?: unknown } | null;
			reply?: { cw?: unknown; text?: unknown } | null;
		};
		pushTextIfValid(note.cw, maxTextLen, seen, out);
		pushTextIfValid(note.text, maxTextLen, seen, out);
		if (note.renote && typeof note.renote === 'object') {
			pushTextIfValid(note.renote.cw, maxTextLen, seen, out);
			pushTextIfValid(note.renote.text, maxTextLen, seen, out);
		}
		if (note.reply && typeof note.reply === 'object') {
			pushTextIfValid(note.reply.cw, maxTextLen, seen, out);
			pushTextIfValid(note.reply.text, maxTextLen, seen, out);
		}
	}
	return out;
}
