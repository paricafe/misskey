/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiDrive } from '../../drive/PakkiDrive.js';
import { cx, h } from '../../shell/h.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-my.module.scss';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiDrivePageProps = {
	initialFolderId?: string | null;
	folderId?: string | null;
	className?: string;
	style?: CSSProperties;
};

export function PakkiDrivePage({
	initialFolderId,
	folderId,
	className,
	style,
}: PakkiDrivePageProps) {
	const resolvedInitialFolderId = initialFolderId ?? folderId ?? null;
	const [currentFolder, setCurrentFolder] = useState<Misskey.entities.DriveFolder | null>(null);

	useEffect(() => {
		setCurrentFolder(null);
	}, [resolvedInitialFolderId]);

	const metadata = useMemo(() => ({
		title: currentFolder ? currentFolder.name : pakkiI18n.ts.drive,
		icon: 'ti ti-cloud',
	}), [currentFolder]);
	usePakkiPageMetadata(metadata, [currentFolder?.id, currentFolder?.name]);

	return h('div', {
		className: cx('_pageScrollable', styles.drivePageRoot, className),
		style,
		'data-pakki-my-page': 'drive',
	},
	h(PakkiDrive, {
		key: resolvedInitialFolderId ?? 'root',
		initialFolder: resolvedInitialFolderId,
		onCd: setCurrentFolder,
	}),
	);
}
