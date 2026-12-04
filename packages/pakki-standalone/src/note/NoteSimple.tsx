/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/core/i18n.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteHeader } from '@/note/NoteHeader.js';
import { Avatar, CwButton } from '@/note/Primitives.js';
import primitiveStyles from '@/note/primitives.module.scss';
import { SubNoteContent } from '@/note/SubNoteContent.js';
import { cx } from '@/shell/h.js';

export const NoteSimple = memo(({
	note,
	className,
	mock = false,
}: {
	note: Misskey.entities.Note | null;
	className?: string;
	mock?: boolean;
}) => {
	const [showContent, setShowContent] = useState(false);

	if (!note) {
		return (
			<div
				className={className}
				style={{
					textAlign: 'center',
					padding: '8px',
					borderRadius: 'var(--pakki-radius-md)',
					background: 'var(--pakki-surface-nested)',
				}}
			>
				{i18n.ts.deletedNote}
			</div>
		);
	}

	return (
		<div className={className} style={{ display: 'flex', fontSize: '0.94em' }}>
			<Avatar
				user={note.user}
				link={!mock}
				className={primitiveStyles.simpleAvatar}
			/>
			<div style={{ flex: 1, minWidth: 0, marginLeft: '10px' }}>
				<div style={{ marginBottom: '2px' }}>
					<NoteHeader note={note} mock={mock} />
				</div>
				{note.cw != null && (
					<p style={{ margin: 0, padding: 0, overflowWrap: 'break-word' }}>
						{note.cw !== '' && (
							<MfmRenderer
								text={note.cw}
								author={note.user}
								nyaize="respect"
								emojiUrls={note.emojis}
								className="_textAutoSpacing"
							/>
						)}
						<span style={{ marginLeft: note.cw !== '' ? '8px' : 0 }}>
							<CwButton
								shown={showContent}
								onToggle={() => setShowContent((v) => !v)}
								text={note.text}
								files={note.files}
								poll={note.poll}
							/>
						</span>
					</p>
				)}
				{(note.cw == null || showContent) && (
					<SubNoteContent note={note} />
				)}
			</div>
		</div>
	);
});
