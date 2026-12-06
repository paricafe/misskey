/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { PakkiCwButton } from '../note/PakkiCwButton.js';
import { PakkiMediaList } from '../note/PakkiMediaList.js';
import { PakkiPoll } from '../note/PakkiPoll.js';
import { PakkiUserName } from '../note/PakkiUserName.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import styles from './pakki-note-preview.module.scss';
import type { PakkiPollEditorValue } from './PakkiPollEditor.js';
import type * as Misskey from 'misskey-js';

export type PakkiNotePreviewProps = {
	text: string;
	files?: Misskey.entities.DriveFile[];
	poll?: PakkiPollEditorValue | null;
	useCw: boolean;
	cw: string | null;
	user: Misskey.entities.UserLite;
	emojiUrls?: Record<string, string>;
	className?: string;
};

export function PakkiNotePreview({
	text,
	files = [],
	poll = null,
	useCw,
	cw,
	user,
	emojiUrls,
	className,
}: PakkiNotePreviewProps) {
	const [showContent, setShowContent] = useState(false);

	const trimmedText = text.trim();

	const previewExpiresAt = useMemo(() => {
		if (!poll) return null;
		if (poll.expiresAt != null) {
			return new Date(poll.expiresAt).toISOString();
		}
		if (poll.expiredAfter != null) {
			return new Date(Date.now() + poll.expiredAfter).toISOString();
		}
		return null;
	}, [poll]);

	return h('div', { className: cx(styles.root, className), 'data-pakki-note-preview': 'true' },
		h(PakkiAvatar, { className: styles.avatar, user }),
		h('div', { className: styles.main },
			h('div', { className: styles.header },
				h(PakkiUserName, { user, nowrap: true }),
			),
			h('div', null,
				useCw && h('p', { className: styles.cw },
					cw != null && cw !== '' && h(PakkiMfm, {
						text: cw,
						author: user,
						nyaize: 'respect',
						emojiUrls,
						className: '_textAutoSpacing',
						style: { marginRight: '8px' },
					}),
					h(PakkiCwButton, {
						modelValue: showContent,
						onUpdateModelValue: setShowContent,
						text: trimmedText,
						files,
						poll,
						style: { margin: '4px 0' },
					}),
				),
				(!useCw || showContent) && h('div', null,
					trimmedText !== '' && h(PakkiMfm, {
						text: trimmedText,
						author: user,
						nyaize: 'respect',
						emojiUrls,
						className: '_textAutoSpacing',
					}),
					files.length > 0 && h('div', { className: styles.filesWrap },
						h(PakkiMediaList, { mediaList: files, user }),
					),
					poll && poll.choices.length > 0 && h('div', { className: styles.pollWrap },
						h(PakkiPoll, {
							noteId: 'preview',
							readOnly: true,
							multiple: poll.multiple,
							expiresAt: previewExpiresAt,
							choices: poll.choices.map((choiceText) => ({
								text: choiceText,
								votes: 0,
								isVoted: false,
							})),
							author: user,
							emojiUrls,
						}),
					),
				),
			),
		),
	);
}
