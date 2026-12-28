/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import { notePage } from '@@/js/note.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiDriveFileThumbnail } from './PakkiDriveFileThumbnail.js';
import {
	canRevealPakkiFile,
	formatPakkiBytes,
	shouldHidePakkiFileByDefault,
	usePakkiNoteContext,
} from './note-context.js';
import styles from './pakki-note-media.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiNoteMediaGridProps = {
	note: Misskey.entities.Note;
	square?: boolean;
};

export function PakkiNoteMediaGrid({
	note,
	square = false,
}: PakkiNoteMediaGridProps) {
	const bridge = useOptionalPakkiBridge();
	const noteCtx = usePakkiNoteContext();
	const [showingFiles, setShowingFiles] = useState<Set<string>>(() => new Set());
	const dataSaverMedia = noteCtx?.dataSaverMedia ?? false;
	const highlightSensitive = noteCtx?.highlightSensitiveMedia ?? false;

	const isHiding = useCallback((file: Misskey.entities.DriveFile): boolean => {
		if (shouldHidePakkiFileByDefault(file, noteCtx) && !showingFiles.has(file.id)) {
			if (!file.isSensitive && !file.type.startsWith('image/') && !file.type.startsWith('video/')) {
				return false;
			}
			return true;
		}
		return false;
	}, [noteCtx, showingFiles]);

	const reveal = useCallback(async (file: Misskey.entities.DriveFile) => {
		if (!(await canRevealPakkiFile(file, noteCtx))) {
			return;
		}
		setShowingFiles((prev) => {
			if (prev.has(file.id)) return prev;
			const next = new Set(prev);
			next.add(file.id);
			return next;
		});
	}, [noteCtx]);

	const files = note.files ?? [];
	const targetUrl = notePage(note);

	return h(Fragment, null,
		files.map((file) => {
			if (isHiding(file)) {
				return h('div', {
					key: file.id,
					className: cx(styles.filePreview, square && styles.square),
					'data-scroll-anchor': `${note.id}:${file.id}`,
					onClick: (ev: ReactMouseEvent<HTMLDivElement>) => {
						ev.stopPropagation();
						void reveal(file);
					},
				},
				h(PakkiDriveFileThumbnail, {
					file,
					fit: 'cover',
					highlightWhenSensitive: highlightSensitive,
					forceBlurhash: true,
					large: true,
					className: styles.file,
				}),
				h('div', { className: styles.sensitive },
					h('div', null,
						file.isSensitive
							? h('div', null,
								h('i', { className: 'ti ti-eye-exclamation' }),
								' ',
								`${pakkiI18n.ts.sensitive}${dataSaverMedia && file.size ? ` (${formatPakkiBytes(file.size)})` : ''}`,
							)
							: file.type.startsWith('video/')
								? h('div', null,
									h('i', { className: 'ti ti-video' }),
									' ',
									dataSaverMedia && file.size ? formatPakkiBytes(file.size) : pakkiI18n.ts.video,
								)
								: h('div', null,
									h('i', { className: 'ti ti-photo' }),
									' ',
									dataSaverMedia && file.size ? formatPakkiBytes(file.size) : pakkiI18n.ts.image,
								),
						h('div', null, pakkiI18n.ts.clickToShow),
					),
				),
				);
			}

			return h('a', {
				key: file.id,
				href: targetUrl,
				className: cx(styles.filePreview, square && styles.square),
				'data-scroll-anchor': `${note.id}:${file.id}`,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
					ev.stopPropagation();
					if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
						ev.preventDefault();
						if (noteCtx?.onNavigate) {
							noteCtx.onNavigate(targetUrl);
						} else if (bridge) {
							bridge.actions.navigate(targetUrl);
						}
					}
				},
			},
			h(PakkiDriveFileThumbnail, {
				file,
				fit: 'cover',
				highlightWhenSensitive: highlightSensitive,
				large: true,
				className: styles.file,
			}),
			);
		}),
	);
}
