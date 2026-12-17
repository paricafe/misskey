/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { cx, h } from '../shell/h.js';
import { PakkiImgWithBlurhash } from './PakkiBlurhash.js';
import { usePakkiNoteContext } from './note-context.js';
import styles from './pakki-note-media.module.scss';
import type * as Misskey from 'misskey-js';

const ARCHIVE_TYPES = [
	'application/zip',
	'application/x-cpio',
	'application/x-bzip',
	'application/x-bzip2',
	'application/java-archive',
	'application/x-rar-compressed',
	'application/x-tar',
	'application/gzip',
	'application/x-7z-compressed',
];

function classifyDriveFileType(mime: string): string {
	if (mime.startsWith('image/')) return 'image';
	if (mime.startsWith('video/')) return 'video';
	if (mime === 'audio/midi') return 'midi';
	if (mime.startsWith('audio/')) return 'audio';
	if (mime.endsWith('/csv')) return 'csv';
	if (mime.endsWith('/pdf')) return 'pdf';
	if (mime.startsWith('text/')) return 'textfile';
	if (ARCHIVE_TYPES.includes(mime)) return 'archive';
	return 'unknown';
}

export type PakkiDriveFileThumbnailProps = {
	file: Misskey.entities.DriveFile;
	fit: 'cover' | 'contain';
	highlightWhenSensitive?: boolean;
	forceBlurhash?: boolean;
	large?: boolean;
	className?: string;
};

export function PakkiDriveFileThumbnail({
	file,
	fit,
	highlightWhenSensitive = false,
	forceBlurhash = false,
	large = false,
	className,
}: PakkiDriveFileThumbnailProps) {
	const noteCtx = usePakkiNoteContext();
	const enableHqPlaceholder = noteCtx?.enableHighQualityImagePlaceholders ?? true;

	const kind = useMemo(() => classifyDriveFileType(file.type), [file.type]);
	const isThumbnailAvailable = Boolean(file.thumbnailUrl && (kind === 'image' || kind === 'video'));

	let inner;
	if (isThumbnailAvailable && enableHqPlaceholder) {
		inner = h(PakkiImgWithBlurhash, {
			hash: file.blurhash,
			src: file.thumbnailUrl,
			alt: file.name,
			title: file.name,
			className: styles.thumbnail,
			cover: fit !== 'contain',
			forceBlurhash,
		});
	} else if (isThumbnailAvailable && file.thumbnailUrl != null) {
		inner = h('img', {
			src: file.thumbnailUrl,
			alt: file.name,
			title: file.name,
			loading: 'lazy',
			decoding: 'async',
			className: styles.thumbnail,
			style: { objectFit: fit },
		});
	} else if (kind === 'image') {
		inner = h('i', { className: cx('ti ti-photo', styles.icon) });
	} else if (kind === 'video') {
		inner = h('i', { className: cx('ti ti-video', styles.icon) });
	} else if (kind === 'audio' || kind === 'midi') {
		inner = h('i', { className: cx('ti ti-file-music', styles.icon) });
	} else if (kind === 'csv' || kind === 'pdf' || kind === 'textfile') {
		inner = h('i', { className: cx('ti ti-file-text', styles.icon) });
	} else if (kind === 'archive') {
		inner = h('i', { className: cx('ti ti-file-zip', styles.icon) });
	} else {
		inner = h('i', { className: cx('ti ti-file', styles.icon) });
	}

	return h('div', {
		className: cx(
			'_panel',
			styles.thumbRoot,
			highlightWhenSensitive && file.isSensitive && styles.sensitiveHighlight,
			large && styles.large,
			className,
		),
	},
	inner,
	isThumbnailAvailable && kind === 'video' && h('i', { className: cx('ti ti-video', styles.iconSub) }),
	);
}
