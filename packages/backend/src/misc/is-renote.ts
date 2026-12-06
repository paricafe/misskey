/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiNote } from '@/models/Note.js';
import type { Packed } from '@/misc/json-schema.js';

type Renote = MiNote & { renoteId: NonNullable<MiNote['renoteId']> };
type Quote = Renote & ({ text: NonNullable<MiNote['text']> } | { cw: NonNullable<MiNote['cw']> } | { replyId: NonNullable<MiNote['replyId']>; reply: NonNullable<MiNote['reply']> } | { hasPoll: true });
type PackedRenote = Packed<'Note'> & { renoteId: NonNullable<Packed<'Note'>['renoteId']> };
type PackedQuote = PackedRenote & ({ text: NonNullable<Packed<'Note'>['text']> } | { cw: NonNullable<Packed<'Note'>['cw']> } | { replyId: NonNullable<Packed<'Note'>['replyId']> } | { poll: NonNullable<Packed<'Note'>['poll']> } | { fileIds: NonNullable<Packed<'Note'>['fileIds']> });

export const isRenote = (note: MiNote): note is Renote => note.renoteId != null;
export const isQuote = (note: Renote): note is Quote =>
	note.text != null || note.cw != null || note.replyId != null || note.hasPoll || note.fileIds.length > 0;
export const isRenotePacked = (note: Packed<'Note'>): note is PackedRenote => note.renoteId != null;
export const isQuotePacked = (note: PackedRenote): note is PackedQuote =>
	note.text != null || note.cw != null || note.replyId != null || note.poll != null || (note.fileIds != null && note.fileIds.length > 0);
