/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback } from 'react';
import { isLink } from '@@/js/is-link.js';
import { pakkiI18n } from '../core/runtime.js';
import { formatPakkiBytes, getPakkiMediaType, isPakkiPreviewableMime } from '../note/note-context.js';
import { pakkiOpenLightbox } from '../overlays/PakkiOverlayHost.js';
import { PakkiSystemIcon } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiCondensedLine } from '../ui/PakkiCondensedLine.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { getPakkiUploadName, getPakkiUploadNameParts } from './use-pakki-uploader.js';
import styles from './pakki-uploader.module.scss';
import type { PakkiUploadItem } from './drive-types.js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

export type PakkiUploaderItemsProps = {
	items: readonly PakkiUploadItem[];
	onShowMenu?: (item: PakkiUploadItem, ev: ReactMouseEvent<HTMLElement>) => void;
	onShowMenuViaContextmenu?: (item: PakkiUploadItem, ev: ReactMouseEvent<HTMLElement>) => void;
};

export function PakkiUploaderItems({
	items,
	onShowMenu,
	onShowMenuViaContextmenu,
}: PakkiUploaderItemsProps) {
	const handleContextMenu = useCallback((item: PakkiUploadItem, ev: ReactMouseEvent<HTMLDivElement>) => {
		if (ev.target instanceof HTMLElement && isLink(ev.target)) return;
		if (typeof window !== 'undefined' && window.getSelection()?.toString() !== '') return;
		ev.preventDefault();
		ev.stopPropagation();
		onShowMenuViaContextmenu?.(item, ev);
	}, [onShowMenuViaContextmenu]);

	const handleThumbnailClick = useCallback((item: PakkiUploadItem) => {
		if (!isPakkiPreviewableMime(item.file.type)) return;
		const contents = items
			.filter((entry) => isPakkiPreviewableMime(entry.file.type))
			.map((entry) => {
				const mediaType = getPakkiMediaType({ type: entry.file.type });
				return {
					id: entry.id,
					type: (mediaType === 'unknown' ? 'image' : mediaType) as 'image' | 'video' | 'audio',
					url: entry.objectUrl,
					thumbnailUrl: entry.thumbnail,
					filename: getPakkiUploadName(entry),
					comment: entry.caption ?? null,
				};
			});
		const defaultIndex = Math.max(0, contents.findIndex((c) => c.id === item.id));
		pakkiOpenLightbox(contents, { defaultIndex });
	}, [items]);

	return h('div', { className: cx('_gaps_s', styles.itemsRoot) },
		items.map((item) => {
			const nameParts = getPakkiUploadNameParts(item);
			const progressScale = item.progress != null && item.progress.max > 0
				? Math.max(0, Math.min(1, item.progress.value / item.progress.max))
				: 0;
			const preprocessPct = item.preprocessProgress != null
				? `${item.preprocessProgress * 100}%`
				: '100%';

			return h('div', {
				key: item.id,
				'data-upload-item-id': item.id,
				className: cx(
					'_panel',
					styles.item,
					item.preprocessing && styles.itemWaiting,
					item.uploaded != null && styles.itemCompleted,
					item.uploadFailed && styles.itemFailed,
				),
				style: {
					'--p-scale': `${progressScale}`,
					'--pp': preprocessPct,
				} as CSSProperties,
				onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => handleContextMenu(item, ev),
			},
			h('div', { className: styles.itemInner },
				h('div', { className: styles.itemActionWrapper },
					h(PakkiButton, {
						iconOnly: true,
						rounded: true,
						ariaLabel: pakkiI18n.ts.menu,
						dataTestId: `uploader-item-menu-${item.id}`,
						onClick: (ev) => onShowMenu?.(item, ev),
					}, h('i', { className: 'ti ti-dots' })),
				),
				h('div', {
					className: styles.itemThumbnail,
					style: item.thumbnail ? { backgroundImage: `url(${item.thumbnail})` } : undefined,
					onClick: () => handleThumbnailClick(item),
				}),
				h('div', { className: styles.itemBody },
					h('div', null,
						item.isSensitive && h('i', {
							className: 'ti ti-eye-exclamation',
							style: { color: 'var(--MI_THEME-warn)', marginRight: '0.5em' },
						}),
						h(PakkiCondensedLine, { minScale: 2 / 3 },
							h('span', null, nameParts.baseName),
							nameParts.extension != null && h('span', { style: { opacity: 0.5 } }, nameParts.extension),
						),
					),
					h('div', { className: styles.itemInfo },
						h('span', null, item.file.type),
						item.compressedSize != null
							? h('span', null, `(${pakkiI18n.tsx._uploader.compressedToX({ x: formatPakkiBytes(item.compressedSize) })} = ${pakkiI18n.tsx._uploader.savedXPercent({ x: Math.round((1 - item.compressedSize / item.file.size) * 100) })})`)
							: h('span', null, formatPakkiBytes(item.file.size)),
						item.preprocessing && h('span', null,
							pakkiI18n.ts.preprocessing,
							h(PakkiLoading, { inline: true, em: true, style: { marginLeft: '0.5em' } }),
						),
					),
				),
				h('div', { className: styles.itemIconWrapper },
					item.uploading
						? h(PakkiSystemIcon, { className: styles.itemIcon, type: 'waiting' })
						: item.uploaded != null
							? h(PakkiSystemIcon, { className: styles.itemIcon, type: 'success' })
							: item.uploadFailed
								? h(PakkiSystemIcon, { className: styles.itemIcon, type: 'error' })
								: null,
				),
			),
			);
		}),
	);
}
