/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { usePakkiNote } from '../core/entity-store.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiCwButton } from './PakkiCwButton.js';
import { renderPakkiCwBody } from './PakkiNoteDisclosure.js';
import { PakkiNoteHeader } from './PakkiNoteHeader.js';
import { PakkiSubNoteContent } from './PakkiSubNoteContent.js';
import { registerPakkiNoteSimpleRenderer, usePakkiNoteContext } from './note-context.js';
import styles from './pakki-note-sub.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiNoteSimpleProps = {
	note: Misskey.entities.Note | null;
	mock?: boolean;
	className?: string;
};

export function PakkiNoteSimple({
	note: propNote,
	mock = false,
	className,
}: PakkiNoteSimpleProps) {
	const noteCtx = usePakkiNoteContext();
	const note = usePakkiNote(mock ? null : propNote?.id, propNote ?? undefined) ?? (mock ? propNote : null);
	const [showContent, setShowContent] = useState(false);

	useEffect(() => {
		setShowContent(false);
	}, [note?.id, note?.cw]);

	if (note == null) {
		return h('div', { className: cx(styles.simpleDeleted, className) }, pakkiI18n.ts.deletedNote);
	}

	return h('div', { className: cx(styles.simpleRoot, className) },
		h(PakkiAvatar, {
			className: styles.simpleAvatar,
			user: note.user,
			link: !mock,
			preview: !mock,
			onPreviewEnter: noteCtx?.onUserPreviewEnter,
			onPreviewLeave: noteCtx?.onUserPreviewLeave,
		}),
		h(PakkiNoteHeader, { note, mini: true, mock }),
		h('div', { className: styles.simpleMain },
			h('div', null,
				note.cw != null && h('p', { className: styles.simpleCw },
					note.cw !== '' && h(PakkiMfm, {
						style: { marginRight: '8px' },
						text: note.cw,
						author: note.user,
						nyaize: 'respect',
						emojiUrls: note.emojis,
						className: '_textAutoSpacing',
						onClick: (ev) => ev.stopPropagation(),
					}),
					h(PakkiCwButton, {
						modelValue: showContent,
						onUpdateModelValue: setShowContent,
						text: note.text,
						files: note.files,
						poll: note.poll,
					}),
				),
				renderPakkiCwBody(note.cw, showContent, () => h('div', null,
					h(PakkiSubNoteContent, { className: styles.simpleText, note, mock }),
				)),
			),
		),
	);
}

registerPakkiNoteSimpleRenderer(({ note, className }) => h(PakkiNoteSimple, { note, className }));
