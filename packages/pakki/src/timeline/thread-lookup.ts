/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export type PakkiThreadConversationLookup = (noteId: string) => Misskey.entities.Note[] | null;

let threadConversationLookup: PakkiThreadConversationLookup = () => null;

export function setPakkiThreadConversationLookup(fn: PakkiThreadConversationLookup | null): void {
	threadConversationLookup = fn ?? (() => null);
}

export function getPakkiCachedThreadConversation(noteId: string): Misskey.entities.Note[] | null {
	return threadConversationLookup(noteId);
}
