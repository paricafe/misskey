/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import { i18n } from '@/core/i18n.js';

export const PAKKI_DEFAULT_REACTION = '❤️';
export const PAKKI_LONG_PRESS_MS = 450;
export const PAKKI_MOVE_CANCEL_PX = 10;

type Visibility = (typeof Misskey.noteVisibilities)[number];

const myRenotedMap = new Map<string, boolean>();
const myRenoteIdMap = new Map<string, string>();
const renoteListeners = new Map<string, Set<() => void>>();

function notifyRenoteListeners(noteId: string): void {
	const set = renoteListeners.get(noteId);
	if (!set) return;
	for (const fn of set) fn();
}

export function subscribePakkiRenote(noteId: string, listener: () => void): () => void {
	let set = renoteListeners.get(noteId);
	if (!set) {
		set = new Set();
		renoteListeners.set(noteId, set);
	}
	set.add(listener);
	return () => {
		set.delete(listener);
		if (set.size === 0) renoteListeners.delete(noteId);
	};
}

export function getPakkiMyRenoted(noteId: string): boolean | undefined {
	return myRenotedMap.get(noteId);
}

export function setPakkiMyRenoted(noteId: string, value: boolean): void {
	myRenotedMap.set(noteId, value);
	notifyRenoteListeners(noteId);
}

export function getPakkiMyRenoteId(noteId: string): string | undefined {
	return myRenoteIdMap.get(noteId);
}

export function setPakkiMyRenoteId(noteId: string, renoteId: string | null | undefined): void {
	if (renoteId == null) {
		myRenoteIdMap.delete(noteId);
	} else {
		myRenoteIdMap.set(noteId, renoteId);
	}
}

export function resetPakkiRenoteTracker(): void {
	const keys = new Set([...myRenotedMap.keys(), ...myRenoteIdMap.keys()]);
	myRenotedMap.clear();
	myRenoteIdMap.clear();
	for (const k of keys) notifyRenoteListeners(k);
}

export function smallerRenoteVisibility(a: Visibility, b: Visibility): Visibility {
	if (a === 'specified' || b === 'specified') return 'specified';
	if (a === 'followers' || b === 'followers') return 'followers';
	if (a === 'home' || b === 'home') return 'home';
	return 'public';
}

export function isPakkiHeartReaction(reaction: string | null | undefined): boolean {
	if (reaction == null) return false;
	return reaction.replace(/\ufe0f/g, '') === '❤';
}

export function getAppearNote(note: Misskey.entities.Note): Misskey.entities.Note {
	return (Misskey.note.isPureRenote(note) ? note.renote : note) ?? note;
}

export function extractUrlFromMfm(nodes: mfm.MfmNode[], respectSilentFlag = true): string[] {
	const urlNodes = mfm.extract(nodes, (node) => (
		node.type === 'url' || (node.type === 'link' && (!respectSilentFlag || !node.props.silent))
	)) as mfm.MfmUrl[];
	const seen = new Set<string>();
	const seenNoHash = new Set<string>();
	const out: string[] = [];
	for (const node of urlNodes) {
		const url = node.props.url;
		if (seen.has(url)) continue;
		seen.add(url);
		const noHash = url.replace(/#[^#]*$/, '');
		if (seenNoHash.has(noHash)) continue;
		seenNoHash.add(noHash);
		out.push(url);
	}
	return out;
}

export function getNoteSummary(note?: Misskey.entities.Note | null): string {
	if (!note) return '';
	if ('deletedAt' in note && note.deletedAt) return `(${i18n.ts.deletedNote})`;
	if ('isHidden' in note && note.isHidden) return `(${i18n.ts.invisibleNote})`;
	let summary = note.cw != null ? note.cw : (note.text ?? '');
	if ((note.files ?? []).length !== 0) summary += ` (${i18n.tsx.withNFiles({ n: note.files!.length })})`;
	if (note.poll) summary += ` (${i18n.ts.poll})`;
	if (note.replyId) summary += note.reply ? `\n\nRE: ${getNoteSummary(note.reply)}` : '\n\nRE: ...';
	if (note.renoteId) summary += note.renote ? `\n\nRN: ${getNoteSummary(note.renote)}` : '\n\nRN: ...';
	return summary.trim();
}

export type WordMuteResult = Array<string | string[]> | false;
const regexCache = new Map<string, RegExp | null>();

function matchWordMute(
	note: Misskey.entities.Note,
	meId: string | null | undefined,
	mutedWords: Array<string | string[]>,
): WordMuteResult {
	if (meId && note.userId === meId) return false;
	if (!mutedWords || mutedWords.length === 0) return false;
	const text = `${note.cw ?? ''}\n${note.text ?? ''}`.trim();
	if (!text) return false;
	const matched = mutedWords.filter((filter) => {
		if (Array.isArray(filter)) {
			const clean = filter.filter((k) => k !== '');
			return clean.length > 0 && clean.every((k) => text.includes(k));
		}
		let regex = regexCache.get(filter);
		if (regex === undefined) {
			const parts = filter.match(/^\/(.+)\/(.*)$/);
			if (!parts) {
				regex = null;
			} else {
				try {
					regex = new RegExp(parts[1], parts[2]);
				} catch {
					regex = null;
				}
			}
			regexCache.set(filter, regex);
		}
		if (!regex) return false;
		regex.lastIndex = 0;
		return regex.test(text);
	});
	return matched.length > 0 ? matched : false;
}

export function checkNoteWordMute(
	note: Misskey.entities.Note,
	meId: string | null | undefined,
	mutedWords: Array<string | string[]> | null | undefined,
): WordMuteResult {
	if (!mutedWords) return false;
	const r1 = matchWordMute(note, meId, mutedWords);
	if (Array.isArray(r1)) return r1;
	const r2 = note.reply && matchWordMute(note.reply, meId, mutedWords);
	if (Array.isArray(r2)) return r2;
	const r3 = note.renote && matchWordMute(note.renote, meId, mutedWords);
	return Array.isArray(r3) ? r3 : false;
}

export function formatNumberCount(value: number): string {
	return Number.isFinite(value) ? value.toLocaleString() : '0';
}

export function applyMockReactionToNote(cur: Misskey.entities.Note, nextEmoji: string | null): Misskey.entities.Note {
	const nextReactions = { ...(cur.reactions ?? {}) };
	let count = cur.reactionCount ?? 0;
	if (cur.myReaction) {
		nextReactions[cur.myReaction] = Math.max(0, (nextReactions[cur.myReaction] ?? 1) - 1);
		if (nextReactions[cur.myReaction] === 0) delete nextReactions[cur.myReaction];
		count = Math.max(0, count - 1);
	}
	if (nextEmoji) {
		nextReactions[nextEmoji] = (nextReactions[nextEmoji] ?? 0) + 1;
		count += 1;
	}
	return { ...cur, reactions: nextReactions, reactionCount: count, myReaction: nextEmoji };
}
